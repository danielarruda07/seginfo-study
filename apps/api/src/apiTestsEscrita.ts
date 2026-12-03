import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';
import type { Achado } from './scanEndpoint.js';

/**
 * Testes de API que ESCREVEM/mutam dados — BFLA (autorização de nível de função) e mass assignment.
 * Separados do /api/api-tests (que é só leitura) de propósito: são destrutivos e ficam atrás de uma
 * trava dupla. O endpoint só aceita `permitirEscrita: true`; a tela só os habilita com um opt-in
 * explícito e com aviso. Use SOMENTE em ambiente de QA/homologação que você tem autorização para testar.
 */

const UA = 'seginfo-apitest-escrita/1.0';
const TIMEOUT = 12_000;
export const METODOS_ESCRITA = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;
const MAX_CORPO = 100_000;

export interface RespostaCurta {
  teste: string;
  metodo: string;
  status: number;
  trecho: string; // início do corpo da resposta, para evidência
}

export interface ResultadoEscrita {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  executados: string[];
  achados: Achado[];
  respostas: RespostaCurta[];
}

const ehSucesso = (s: number) => s >= 200 && s < 300;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- funções puras (testáveis) ----------

/** Veredito de BFLA: método sensível chamado direto com token de baixo privilégio. Pura. */
export function avaliarBfla(metodo: string, status: number): Achado[] {
  if (ehSucesso(status)) {
    return [{
      id: 'bfla-executou', severidade: 'alta', titulo: `Método ${metodo} executou sem privilégio adequado`,
      detalhe: `A chamada ${metodo} direta respondeu ${status} com o token informado (de baixo privilégio). A função sensível pode não exigir autorização de nível de função (BFLA), só autenticação.`,
      recomendacao: 'Checar privilégio de função no servidor para cada método sensível (PUT/PATCH/DELETE), não confiar no OPTIONS nem só na sessão.',
    }];
  }
  if (status === 401 || status === 403) {
    return [{ id: 'bfla-negado', severidade: 'info', titulo: `Método ${metodo} negado (${status})`, detalhe: `Bom sinal: ${metodo} foi recusado para este token.` }];
  }
  return [{ id: 'bfla-inconclusivo', severidade: 'info', titulo: `Método ${metodo} respondeu ${status}`, detalhe: 'Nem 2xx nem 401/403 — pode ser 404/405/400. Avalie manualmente.' }];
}

/** Monta o corpo com os campos privilegiados injetados sobre um JSON base. Pura. */
export function montarCorpoInjetado(
  corpoBase: string,
  campos: { nome: string; valor: string }[],
): { corpo: string | null; injetados: { nome: string; valor: string }[]; erro?: string } {
  let obj: unknown;
  try {
    obj = corpoBase.trim() ? JSON.parse(corpoBase) : {};
  } catch {
    return { corpo: null, injetados: [], erro: 'O corpo base não é JSON válido.' };
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    return { corpo: null, injetados: [], erro: 'O corpo base precisa ser um objeto JSON ({ ... }).' };
  }
  const alvo = obj as Record<string, unknown>;
  const injetados: { nome: string; valor: string }[] = [];
  for (const c of campos) {
    const nome = c.nome.trim();
    if (!nome) continue;
    let v: unknown = c.valor;
    if (c.valor === 'true') v = true;
    else if (c.valor === 'false') v = false;
    else if (/^-?\d+(\.\d+)?$/.test(c.valor)) v = Number(c.valor);
    alvo[nome] = v;
    injetados.push({ nome, valor: c.valor });
  }
  return { corpo: JSON.stringify(alvo), injetados };
}

/** Quais campos injetados a resposta reflete (indício de que foram aceitos/persistidos). Pura. */
export function respostaRefleteInjecao(corpoResp: string, injetados: { nome: string; valor: string }[]): string[] {
  let obj: unknown;
  try { obj = JSON.parse(corpoResp); } catch { return []; }
  const texto = JSON.stringify(obj);
  return injetados
    .filter((c) => new RegExp(`"${escapeRe(c.nome)}"\\s*:\\s*"?${escapeRe(c.valor)}"?`).test(texto))
    .map((c) => c.nome);
}

/** Veredito de mass assignment a partir do status e dos campos refletidos. Pura. */
export function avaliarMassAssignment(status: number, refletidos: string[]): Achado[] {
  if (ehSucesso(status) && refletidos.length) {
    return [{
      id: 'mass-assignment', severidade: 'alta', titulo: 'Mass assignment: campo privilegiado aceito',
      detalhe: `A API respondeu ${status} e a resposta reflete o(s) campo(s) injetado(s): ${refletidos.join(', ')}. Indica que propriedades internas foram aceitas (provavelmente persistidas).`,
      recomendacao: 'Usar allowlist de campos (DTO) na desserialização; nunca ligar o corpo da requisição direto ao modelo.',
    }];
  }
  if (ehSucesso(status)) {
    return [{
      id: 'mass-assignment-aceito', severidade: 'media', titulo: 'Escrita aceita com campos extras',
      detalhe: `A API respondeu ${status} com os campos privilegiados no corpo, mas a resposta não os reflete. A confirmar: releia o objeto para ver se os campos internos persistiram silenciosamente.`,
      recomendacao: 'Confirmar se os campos internos foram ignorados de verdade ou gravados sem aparecer na resposta.',
    }];
  }
  return [{ id: 'mass-assignment-negado', severidade: 'info', titulo: `Escrita recusada (${status})`, detalhe: 'A API não aceitou o corpo com campos extras (ou exigiu outra coisa).' }];
}

// ---------- coleta (I/O) ----------

async function classificarEscopo(hostname: string): Promise<{ escopo: ResultadoEscrita['escopo']; ip: string | null }> {
  try {
    const ip = isIP(hostname) ? hostname : (await dns.lookup(hostname)).address;
    return { escopo: ipNaoPublico(ip) ? 'interno' : 'externo', ip };
  } catch {
    return { escopo: 'desconhecido', ip: null };
  }
}

function comAuth(h: Record<string, string>, auth: { nome: string; valor: string } | undefined): Record<string, string> {
  return auth?.nome ? { ...h, [auth.nome]: auth.valor } : h;
}

async function enviar(url: string, metodo: string, headers: Record<string, string>, corpo: string | undefined): Promise<{ status: number; corpo: string } | null> {
  try {
    const r = await fetch(url, { method: metodo, redirect: 'manual', headers, body: corpo, signal: AbortSignal.timeout(TIMEOUT) });
    const texto = await r.text().catch(() => '');
    return { status: r.status, corpo: texto };
  } catch {
    return null;
  }
}

const trecho = (s: string) => s.slice(0, 300);

export function registerApiTestsEscritaRoutes(app: FastifyInstance) {
  const Cabecalho = z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(8192) });
  const Campo = z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(2048) });
  const Body = z.object({
    url: z.string().url(),
    auth: Cabecalho.optional(),
    permitirEscrita: z.literal(true), // trava dupla: o servidor só roda se vier true
    bfla: z.object({ metodo: z.enum(METODOS_ESCRITA), corpo: z.string().max(MAX_CORPO).optional() }).optional(),
    massAssignment: z.object({
      metodo: z.enum(['POST', 'PUT', 'PATCH']),
      corpoBase: z.string().max(MAX_CORPO),
      campos: z.array(Campo).min(1).max(10),
    }).optional(),
  });

  app.post('/api/api-tests/escrita', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) {
      return reply.status(400).send({ error: 'Testes de escrita exigem permitirEscrita:true e ao menos um teste (BFLA ou mass assignment) com URL http/https válida.' });
    }
    const { url, auth, bfla, massAssignment } = b.data;
    if (!bfla && !massAssignment) return reply.status(400).send({ error: 'Escolha ao menos um teste de escrita (BFLA ou mass assignment).' });

    let u: URL;
    try { u = new URL(url); } catch { return reply.status(400).send({ error: 'URL inválida.' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });

    const { escopo, ip } = await classificarEscopo(u.hostname);
    const achados: Achado[] = [];
    const executados: string[] = [];
    const respostas: RespostaCurta[] = [];

    // BFLA: chama o método sensível direto
    if (bfla) {
      executados.push(`BFLA (${bfla.metodo})`);
      const headers = comAuth(bfla.corpo ? { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: '*/*' } : { 'User-Agent': UA, Accept: '*/*' }, auth);
      const r = await enviar(url, bfla.metodo, headers, bfla.corpo);
      if (r) {
        achados.push(...avaliarBfla(bfla.metodo, r.status));
        respostas.push({ teste: 'BFLA', metodo: bfla.metodo, status: r.status, trecho: trecho(r.corpo) });
      } else {
        achados.push({ id: 'bfla-sem-resposta', severidade: 'info', titulo: 'BFLA: alvo não respondeu', detalhe: 'A requisição não completou (timeout/erro de rede).' });
      }
    }

    // Mass assignment: injeta campos privilegiados e observa
    if (massAssignment) {
      executados.push(`Mass assignment (${massAssignment.metodo})`);
      const { corpo, injetados, erro } = montarCorpoInjetado(massAssignment.corpoBase, massAssignment.campos);
      if (erro || !corpo) {
        achados.push({ id: 'mass-assignment-corpo', severidade: 'info', titulo: 'Mass assignment: corpo base inválido', detalhe: erro ?? 'Não foi possível montar o corpo.' });
      } else {
        const headers = comAuth({ 'User-Agent': UA, 'Content-Type': 'application/json', Accept: '*/*' }, auth);
        const r = await enviar(url, massAssignment.metodo, headers, corpo);
        if (r) {
          achados.push(...avaliarMassAssignment(r.status, respostaRefleteInjecao(r.corpo, injetados)));
          respostas.push({ teste: 'Mass assignment', metodo: massAssignment.metodo, status: r.status, trecho: trecho(r.corpo) });
        } else {
          achados.push({ id: 'mass-assignment-sem-resposta', severidade: 'info', titulo: 'Mass assignment: alvo não respondeu', detalhe: 'A requisição não completou (timeout/erro de rede).' });
        }
      }
    }

    const resultado: ResultadoEscrita = { url, escopo, ipResolvido: ip, executados, achados, respostas };
    return resultado;
  });
}
