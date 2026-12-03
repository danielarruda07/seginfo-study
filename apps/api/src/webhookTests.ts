import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';
import type { Achado } from './scanEndpoint.js';

/**
 * Testes de webhook nos dois sentidos:
 *  - SAÍDA (a app dispara): analisador PURO — você cola a URL de destino, cabeçalhos e corpo de um
 *    webhook de saída e ele aponta segredo na URL, destino interno/metadata (SSRF), falta de
 *    assinatura HMAC e dado sensível no corpo. Não faz rede, não precisa de trava.
 *  - ENTRADA (a app recebe): testes ATIVOS contra o endpoint receptor — manda payload sem assinatura,
 *    com assinatura inválida e replay. Isso dispara o processamento do evento no alvo, então fica
 *    atrás da trava dupla (permitirEscrita:true). Só em QA/homologação autorizado.
 */

const UA = 'seginfo-webhook/1.0';
const TIMEOUT = 10_000;
const MAX_CORPO = 100_000;

const REGEX_SEGREDO_PARAM = /(token|key|secret|signature|sig|senha|password|pwd|apikey|access)/i;
const REGEX_CAB_ASSINATURA = /(signature|hmac|x-hub-signature|x-signature|x-webhook-signature|x-sign)/i;
const REGEX_DADO_SENSIVEL = /("?(cpf|senha|password|secret|token|ssn|cvv|card[_-]?number|cartao)"?\s*[:=])/i;

const ehSucesso = (s: number) => s >= 200 && s < 300;

export interface ResultadoWebhook {
  escopo: 'interno' | 'externo' | 'desconhecido' | 'local';
  ipResolvido: string | null;
  executados: string[];
  achados: Achado[];
}

// ---------- funções puras (testáveis) ----------

/** É um host interno/privado/metadata de nuvem? Pura. */
export function hostInterno(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === 'metadata.google.internal' || h.endsWith('.internal') || h.endsWith('.local')) return true;
  if (h === '169.254.169.254') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  return false;
}

/** Analisa um webhook de SAÍDA (destino + cabeçalhos + corpo). Pura, sem rede. */
export function analisarWebhookSaida(urlStr: string, headers: { nome: string; valor: string }[], corpo: string): Achado[] {
  const out: Achado[] = [];
  let u: URL | null = null;
  try { u = new URL(urlStr); } catch { /* url livre */ }

  if (u) {
    for (const [k] of u.searchParams) {
      if (REGEX_SEGREDO_PARAM.test(k)) {
        out.push({
          id: 'wh-segredo-url', severidade: 'alta', titulo: `Segredo na URL do webhook (parâmetro "${k}")`,
          detalhe: 'A URL de destino carrega o que parece ser um segredo em query string: ela aparece em logs de servidor, proxies e históricos.',
          recomendacao: 'Mover o segredo para um cabeçalho ou, melhor, assinar o corpo com HMAC. Nunca na URL.',
        });
        break;
      }
    }
    if (hostInterno(u.hostname)) {
      out.push({
        id: 'wh-destino-interno', severidade: 'media', titulo: 'Webhook aponta para destino interno/metadata',
        detalhe: `O destino (${u.hostname}) é um endereço interno, privado ou de metadados de nuvem. Se o destino do webhook for configurável pelo usuário, é um vetor de SSRF.`,
        recomendacao: 'Validar o host de destino por allowlist; bloquear IPs privados e 169.254.169.254.',
      });
    }
    if (u.protocol === 'http:') {
      out.push({ id: 'wh-saida-http', severidade: 'media', titulo: 'Webhook de saída em HTTP (sem TLS)', detalhe: 'O destino usa http://: o corpo (e eventuais segredos) trafega em claro.', recomendacao: 'Usar https:// no destino.' });
    }
  }

  const temAssinatura = headers.some((h) => REGEX_CAB_ASSINATURA.test(h.nome));
  if (!temAssinatura) {
    out.push({
      id: 'wh-sem-assinatura-saida', severidade: 'media', titulo: 'Webhook de saída sem cabeçalho de assinatura',
      detalhe: 'Nenhum cabeçalho de assinatura (HMAC) foi informado. O receptor não tem como garantir que a mensagem veio de você e não foi adulterada.',
      recomendacao: 'Assinar o corpo com HMAC e enviar a assinatura num cabeçalho; documentar a verificação para o receptor.',
    });
  }
  if (REGEX_DADO_SENSIVEL.test(corpo)) {
    out.push({
      id: 'wh-dado-sensivel', severidade: 'baixa', titulo: 'Possível dado sensível no corpo do webhook',
      detalhe: 'O corpo parece conter campos sensíveis (senha/token/CPF/cartão). Webhooks trafegam e costumam ficar em logs de terceiros.',
      recomendacao: 'Enviar só o mínimo necessário; preferir referências (ids) a dados sensíveis.',
    });
  }
  if (!out.length) {
    out.push({ id: 'wh-saida-ok', severidade: 'info', titulo: 'Nada acendeu no webhook de saída', detalhe: 'Sem segredo na URL, com TLS e assinatura, e sem dado sensível óbvio. Confirme que o receptor valida o HMAC.' });
  }
  return out;
}

/** Veredito dos testes de ENTRADA a partir dos status observados. Pura. */
export function avaliarWebhookEntrada(semAssinatura: number | null, assinaturaErrada: number | null, replay: number | null): Achado[] {
  const out: Achado[] = [];
  const aceitou = (s: number | null): s is number => s !== null && ehSucesso(s);
  if (aceitou(semAssinatura)) {
    out.push({ id: 'wh-aceita-sem-assinatura', severidade: 'alta', titulo: 'Webhook aceito SEM assinatura', detalhe: `O endpoint respondeu ${semAssinatura} a um payload sem cabeçalho de assinatura. Qualquer um pode injetar eventos falsos.`, recomendacao: 'Exigir e validar assinatura HMAC (ou mTLS) em todo webhook de entrada.' });
  }
  if (aceitou(assinaturaErrada)) {
    out.push({ id: 'wh-aceita-assinatura-errada', severidade: 'alta', titulo: 'Webhook aceito com assinatura inválida', detalhe: `O endpoint respondeu ${assinaturaErrada} a um payload com assinatura propositalmente errada: a verificação não está barrando.`, recomendacao: 'Rejeitar quando a assinatura não bate; comparar em tempo constante.' });
  }
  if (aceitou(replay)) {
    out.push({ id: 'wh-sem-replay', severidade: 'media', titulo: 'Sem proteção de replay', detalhe: `O mesmo payload (com o cabeçalho fornecido) foi aceito de novo (${replay}). Sem nonce/timestamp, um evento capturado pode ser reenviado.`, recomendacao: 'Rejeitar timestamps antigos e ids de evento já vistos (idempotência/nonce).' });
  }
  if (!out.length) {
    out.push({ id: 'wh-entrada-ok', severidade: 'info', titulo: 'Entrada aparentou validar', detalhe: 'Nos testes, o endpoint não aceitou payload sem assinatura nem com assinatura errada. Bom sinal — confirme à mão.' });
  }
  return out;
}

// ---------- coleta (I/O) ----------

async function classificarEscopo(hostname: string): Promise<{ escopo: ResultadoWebhook['escopo']; ip: string | null }> {
  try {
    const ip = isIP(hostname) ? hostname : (await dns.lookup(hostname)).address;
    return { escopo: ipNaoPublico(ip) ? 'interno' : 'externo', ip };
  } catch {
    return { escopo: 'desconhecido', ip: null };
  }
}

async function postar(url: string, headers: Record<string, string>, corpo: string): Promise<number | null> {
  try {
    const r = await fetch(url, { method: 'POST', redirect: 'manual', headers, body: corpo, signal: AbortSignal.timeout(TIMEOUT) });
    r.body?.cancel().catch(() => {});
    return r.status;
  } catch {
    return null;
  }
}

export function registerWebhookTestsRoutes(app: FastifyInstance) {
  const Cabecalho = z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(8192) });
  const Body = z.object({
    saida: z.object({
      url: z.string().max(2048),
      headers: z.array(Cabecalho).max(40).optional(),
      corpo: z.string().max(MAX_CORPO).optional(),
    }).optional(),
    entrada: z.object({
      url: z.string().url(),
      corpo: z.string().max(MAX_CORPO),
      auth: Cabecalho.optional(),
      cabecalhoAssinatura: Cabecalho.optional(), // nome + valor VÁLIDO (para o teste de replay)
      permitirEscrita: z.literal(true),
    }).optional(),
  });

  app.post('/api/webhook-tests', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'Informe a análise de saída (url/headers/corpo) e/ou os testes de entrada (url, corpo e permitirEscrita:true).' });
    const { saida, entrada } = b.data;
    if (!saida && !entrada) return reply.status(400).send({ error: 'Nada para testar: informe saída e/ou entrada.' });

    const achados: Achado[] = [];
    const executados: string[] = [];
    let escopo: ResultadoWebhook['escopo'] = 'local';
    let ipResolvido: string | null = null;

    // SAÍDA: análise pura (sem rede)
    if (saida) {
      executados.push('Webhook de saída (análise)');
      achados.push(...analisarWebhookSaida(saida.url, saida.headers ?? [], saida.corpo ?? ''));
    }

    // ENTRADA: testes ativos contra o receptor (gated por permitirEscrita no schema)
    if (entrada) {
      executados.push('Webhook de entrada (assinatura/replay)');
      let u: URL;
      try { u = new URL(entrada.url); } catch { return reply.status(400).send({ error: 'URL de entrada inválida.' }); }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });
      const esc = await classificarEscopo(u.hostname);
      escopo = esc.escopo; ipResolvido = esc.ip;

      const base: Record<string, string> = { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: '*/*' };
      if (entrada.auth?.nome) base[entrada.auth.nome] = entrada.auth.valor;
      const nomeSig = entrada.cabecalhoAssinatura?.nome || 'X-Signature';

      const semAssinatura = await postar(entrada.url, base, entrada.corpo);
      const assinaturaErrada = await postar(entrada.url, { ...base, [nomeSig]: 'sha256=0000000000invalida0000000000' }, entrada.corpo);
      let replay: number | null = null;
      if (entrada.cabecalhoAssinatura?.valor) {
        const comSig = { ...base, [nomeSig]: entrada.cabecalhoAssinatura.valor };
        await postar(entrada.url, comSig, entrada.corpo); // 1ª
        replay = await postar(entrada.url, comSig, entrada.corpo); // 2ª (replay)
      } else {
        achados.push({ id: 'wh-replay-sem-sig', severidade: 'info', titulo: 'Replay não testado', detalhe: 'Para testar replay, informe o cabeçalho de assinatura com um valor VÁLIDO (assinatura real de um evento).' });
      }
      achados.push(...avaliarWebhookEntrada(semAssinatura, assinaturaErrada, replay));
    }

    const resultado: ResultadoWebhook = { escopo, ipResolvido, executados, achados };
    return resultado;
  });
}
