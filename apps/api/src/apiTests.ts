import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';
import type { Achado } from './scanEndpoint.js';

/**
 * Testes de API autenticados — checagens específicas de API que precisam de credencial e que o
 * Scanner (não destrutivo, sem login) não cobre: introspecção de GraphQL, sinal de IDOR/BOLA
 * (troca de id) e rate limiting. Roda a partir do servidor (atrás do Cloudflare Access), só contra
 * alvos que o operador tem autorização para testar.
 *
 * Tudo é somente leitura: GET para o IDOR/rate-limit e uma query de introspecção (não muta dados)
 * para o GraphQL. Os achados saem como "a confirmar": são sinais para reproduzir à mão, não prova.
 */

const UA = 'seginfo-apitest/1.0';
const TIMEOUT = 10_000;
const RAJADA = 10; // requisições do teste de rate limit

export interface ResultadoApiTests {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  autenticado: boolean;
  achados: Achado[];
  executados: string[];
}

// ---------- funções puras (testáveis) ----------

/** Query mínima de introspecção do GraphQL (só leitura). */
export const QUERY_INTROSPECCAO = '{"query":"query{__schema{queryType{name} types{name}}}"}';

/** A resposta expõe o schema do GraphQL? (introspecção habilitada). Pura. */
export function respostaExpoeSchema(corpo: string): boolean {
  try {
    const j = JSON.parse(corpo) as { data?: { __schema?: { types?: unknown[] } } };
    return Array.isArray(j.data?.__schema?.types) && j.data!.__schema!.types!.length > 0;
  } catch {
    return false;
  }
}

/** Acha um id numérico no caminho ou numa query, e devolve a URL com o id vizinho. Pura. */
export function alvoDeTroca(url: string): { tamperUrl: string; onde: string; de: string; para: string } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const vizinho = (n: string) => String(Math.max(0, Number(n) + (Number(n) > 0 ? -1 : 1)));

  // 1) parâmetro de query numérico (id, userId, ...)
  for (const [k, v] of u.searchParams) {
    if (/^\d{1,18}$/.test(v)) {
      const t = new URL(u.toString());
      const novo = vizinho(v);
      if (novo === v) continue;
      t.searchParams.set(k, novo);
      return { tamperUrl: t.toString(), onde: `parâmetro "${k}"`, de: v, para: novo };
    }
  }
  // 2) último segmento numérico do caminho (/users/123)
  const partes = u.pathname.split('/');
  for (let i = partes.length - 1; i >= 0; i--) {
    if (/^\d{1,18}$/.test(partes[i])) {
      const novo = vizinho(partes[i]);
      if (novo === partes[i]) continue;
      const de = partes[i];
      const copia = [...partes];
      copia[i] = novo;
      const t = new URL(u.toString());
      t.pathname = copia.join('/');
      return { tamperUrl: t.toString(), onde: 'segmento do caminho', de, para: novo };
    }
  }
  return null;
}

const ehSucesso = (s: number) => s >= 200 && s < 300;

/** Veredito de IDOR/BOLA a partir das três respostas (autenticada, vizinha, sem auth). Pura. */
export function avaliarIdor(
  base: { status: number; tamanho: number },
  vizinho: { status: number; tamanho: number },
  semAuth: { status: number; tamanho: number } | null,
  troca: { onde: string; de: string; para: string },
  autenticado: boolean,
): Achado[] {
  const out: Achado[] = [];
  if (autenticado && semAuth && ehSucesso(semAuth.status) && semAuth.tamanho > 0) {
    out.push({
      id: 'idor-sem-auth', severidade: 'alta', titulo: 'Recurso respondeu SEM autenticação',
      detalhe: `A mesma URL retornou ${semAuth.status} mesmo sem a credencial: o recurso pode estar aberto.`,
      recomendacao: 'Exigir autenticação neste endpoint.',
    });
  }
  // só é sinal de IDOR se o original (autenticado) deu certo e o vizinho também respondeu com conteúdo
  if (ehSucesso(base.status) && ehSucesso(vizinho.status) && vizinho.tamanho > 0) {
    const parecido = base.tamanho > 0 && Math.min(base.tamanho, vizinho.tamanho) / Math.max(base.tamanho, vizinho.tamanho) > 0.5;
    out.push({
      id: 'idor-vizinho', severidade: 'media', titulo: `Possível IDOR/BOLA no ${troca.onde}`,
      detalhe: `Trocando o id de ${troca.de} para ${troca.para}, a resposta também foi ${vizinho.status} com conteúdo${parecido ? ' de tamanho parecido' : ''}. A confirmar: pode ser um objeto de outro usuário acessível. Compare o conteúdo à mão.`,
      recomendacao: 'Verificar a autorização por objeto (o dono do recurso) no servidor, não só a autenticação.',
    });
  }
  return out;
}

/** Veredito de rate limiting a partir dos status e cabeçalhos de uma rajada. Pura. */
export function avaliarRateLimit(statuses: number[], temCabecalhoLimite: boolean): Achado[] {
  const bloqueadas = statuses.filter((s) => s === 429).length;
  if (bloqueadas > 0 || temCabecalhoLimite) return []; // há rate limit (ou sinal dele)
  const ok = statuses.filter(ehSucesso).length;
  if (ok >= Math.ceil(statuses.length * 0.8)) {
    return [{
      id: 'sem-rate-limit', severidade: 'media', titulo: 'Sem rate limiting observado',
      detalhe: `${statuses.length} requisições rápidas: nenhuma 429 e nenhum cabeçalho RateLimit/Retry-After. A confirmar: o endpoint pode aceitar força bruta e abuso.`,
      recomendacao: 'Aplicar rate limiting (por IP/token) e lockout progressivo nas rotas sensíveis.',
    }];
  }
  return [];
}

// ---------- coleta (I/O) ----------

async function classificarEscopo(hostname: string): Promise<{ escopo: ResultadoApiTests['escopo']; ip: string | null }> {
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

async function pegar(url: string, headers: Record<string, string>): Promise<{ status: number; tamanho: number; headers: Headers } | null> {
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'manual', headers, signal: AbortSignal.timeout(TIMEOUT) });
    const corpo = await r.arrayBuffer().catch(() => new ArrayBuffer(0));
    return { status: r.status, tamanho: corpo.byteLength, headers: r.headers };
  } catch {
    return null;
  }
}

export function registerApiTestsRoutes(app: FastifyInstance) {
  const Body = z.object({
    url: z.string().url(),
    auth: z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(8192) }).optional(),
    graphql: z.boolean().optional(),
    idor: z.boolean().optional(),
    ratelimit: z.boolean().optional(),
  });

  app.post('/api/api-tests', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'Informe uma URL http/https válida e, se quiser, um cabeçalho de autenticação.' });
    const { url, auth, graphql, idor, ratelimit } = b.data;

    let u: URL;
    try { u = new URL(url); } catch { return reply.status(400).send({ error: 'URL inválida.' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });

    const { escopo, ip } = await classificarEscopo(u.hostname);
    const headersBase = comAuth({ 'User-Agent': UA, Accept: 'application/json, */*' }, auth);
    const achados: Achado[] = [];
    const executados: string[] = [];

    // GraphQL: introspecção
    if (graphql) {
      executados.push('GraphQL (introspecção)');
      try {
        const r = await fetch(url, {
          method: 'POST', redirect: 'manual',
          headers: comAuth({ 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' }, auth),
          body: QUERY_INTROSPECCAO, signal: AbortSignal.timeout(TIMEOUT),
        });
        const corpo = await r.text();
        if (respostaExpoeSchema(corpo)) {
          achados.push({
            id: 'graphql-introspeccao', severidade: 'media', titulo: 'Introspecção de GraphQL habilitada',
            detalhe: 'A query de introspecção devolveu o schema completo (tipos e queries). Facilita o mapeamento da API por um atacante.',
            recomendacao: 'Desabilitar a introspecção em produção (ou restringi-la a ambientes internos).',
          });
        }
      } catch { /* não é GraphQL ou não respondeu */ }
    }

    // IDOR/BOLA: troca de id
    if (idor) {
      executados.push('IDOR/BOLA (troca de id)');
      const troca = alvoDeTroca(url);
      if (!troca) {
        achados.push({ id: 'idor-sem-id', severidade: 'info', titulo: 'IDOR: sem id para testar', detalhe: 'Não achei um id numérico no caminho nem na query desta URL. Aponte para algo como /recurso/123 ou ?id=123.' });
      } else {
        const base = await pegar(url, headersBase);
        const vizinho = await pegar(troca.tamperUrl, headersBase);
        const semAuth = auth?.nome ? await pegar(url, { 'User-Agent': UA, Accept: 'application/json, */*' }) : null;
        if (base && vizinho) {
          achados.push(...avaliarIdor(base, vizinho, semAuth, troca, !!auth?.nome));
        }
      }
    }

    // Rate limit: rajada
    if (ratelimit) {
      executados.push('Rate limiting (rajada)');
      const reqs = await Promise.all(Array.from({ length: RAJADA }, () => pegar(url, headersBase)));
      const validas = reqs.filter((r): r is NonNullable<typeof r> => !!r);
      if (validas.length) {
        const statuses = validas.map((r) => r.status);
        const temCab = validas.some((r) => r.headers.has('retry-after') || r.headers.has('ratelimit-limit') || r.headers.has('x-ratelimit-limit'));
        achados.push(...avaliarRateLimit(statuses, temCab));
      }
    }

    const resultado: ResultadoApiTests = { url, escopo, ipResolvido: ip, autenticado: !!auth?.nome, achados, executados };
    return resultado;
  });
}
