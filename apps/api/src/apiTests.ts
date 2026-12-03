import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';
import type { Achado } from './scanEndpoint.js';

/**
 * Testes de API autenticados — checagens específicas de API que precisam de credencial e que o
 * Scanner (não destrutivo, sem login) não cobre: introspecção de GraphQL, sinal de IDOR/BOLA
 * (troca de id), BOLA com dois tokens (A vs B), análise de JWT e rate limiting. Roda a partir do
 * servidor (atrás do Cloudflare Access), só contra alvos que o operador tem autorização para testar.
 *
 * Tudo é somente leitura: GET para IDOR/BOLA/rate-limit, uma query de introspecção (não muta dados)
 * para o GraphQL e a análise de JWT é 100% local (decodifica, não envia nada). Os achados saem como
 * "a confirmar": são sinais para reproduzir à mão, não prova.
 */

const UA = 'seginfo-apitest/1.0';
const TIMEOUT = 10_000;
const RAJADA_PADRAO = 10; // requisições do teste de rate limit
const RAJADA_MAX = 30;

export interface JwtAnalise {
  decodificou: boolean;
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  expiraEm: string | null; // ISO, quando há exp
  achados: Achado[];
}

export interface ResultadoApiTests {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  autenticado: boolean;
  achados: Achado[];
  executados: string[];
  jwt?: JwtAnalise;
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

/**
 * Veredito de BOLA usando dois tokens: a URL aponta para um objeto do usuário A; comparamos a
 * resposta do token A (dono) com a do token B (outro usuário) para a MESMA URL. Pura.
 */
export function avaliarBolaDoisTokens(
  comA: { status: number; tamanho: number } | null,
  comB: { status: number; tamanho: number } | null,
): Achado[] {
  if (!comA || !comB) return [];
  if (!ehSucesso(comA.status)) return []; // sem A respondendo, não há base de comparação
  if (ehSucesso(comB.status) && comB.tamanho > 0) {
    const parecido = comA.tamanho > 0 && Math.min(comA.tamanho, comB.tamanho) / Math.max(comA.tamanho, comB.tamanho) > 0.8;
    if (parecido) {
      return [{
        id: 'bola-dois-tokens', severidade: 'alta', titulo: 'BOLA: usuário B leu o objeto do usuário A',
        detalhe: `Com o token B, a MESMA URL (objeto do usuário A) respondeu ${comB.status} com conteúdo de tamanho praticamente igual ao de A. Forte indício de acesso a recurso de outro usuário.`,
        recomendacao: 'Autorização por objeto no servidor: conferir se o dono do recurso é o usuário autenticado, não só se há sessão válida.',
      }];
    }
    return [{
      id: 'bola-dois-tokens-parcial', severidade: 'media', titulo: 'Possível BOLA (2 tokens): B também recebeu 2xx',
      detalhe: `Com o token B a URL de A respondeu ${comB.status} (tamanho diferente do de A). A confirmar à mão: compare se o conteúdo pertence ao usuário A.`,
      recomendacao: 'Verificar a autorização por objeto no servidor.',
    }];
  }
  return [{
    id: 'bola-protegido', severidade: 'info', titulo: 'Objeto protegido entre usuários',
    detalhe: `Com o token B, a URL do usuário A respondeu ${comB.status} — aparenta negar acesso cruzado (bom sinal).`,
  }];
}

/** Decodifica um segmento base64url de JWT em objeto, ou null. Pura. */
function b64urlParaObjeto(seg: string): Record<string, unknown> | null {
  try {
    const o = JSON.parse(Buffer.from(seg, 'base64url').toString('utf8')) as unknown;
    return o && typeof o === 'object' ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Analisa um JWT (sem verificar assinatura — não temos o segredo): decodifica header/payload e
 * sinaliza alg:none, HMAC (risco de confusão), assinatura vazia, falta de exp, vida longa e claims
 * de autorização embutidos. 100% local, não envia nada. Pura. Nunca ecoa valores de claims.
 */
export function analisarJwt(tokenBruto: string): JwtAnalise {
  const token = tokenBruto.trim().replace(/^Bearer\s+/i, '');
  const out: JwtAnalise = { decodificou: false, header: null, payload: null, expiraEm: null, achados: [] };
  const partes = token.split('.');
  if (partes.length !== 3) {
    out.achados.push({ id: 'jwt-formato', severidade: 'info', titulo: 'Não parece um JWT', detalhe: 'O token não tem as 3 partes (header.payload.assinatura) de um JWT.' });
    return out;
  }
  out.header = b64urlParaObjeto(partes[0]);
  out.payload = b64urlParaObjeto(partes[1]);
  out.decodificou = !!(out.header && out.payload);
  if (!out.decodificou) {
    out.achados.push({ id: 'jwt-decode', severidade: 'info', titulo: 'JWT não decodificou', detalhe: 'As partes header/payload não são base64url/JSON válidos.' });
    return out;
  }
  const alg = String(out.header!.alg ?? '').toLowerCase();
  if (alg === 'none') {
    out.achados.push({ id: 'jwt-alg-none', severidade: 'alta', titulo: 'JWT com alg "none"', detalhe: 'O header declara alg:none (sem assinatura). Se o servidor aceitar, dá para forjar qualquer token.', recomendacao: 'Rejeitar alg:none e fixar o algoritmo esperado na verificação.' });
  } else if (alg.startsWith('hs')) {
    out.achados.push({ id: 'jwt-hs', severidade: 'baixa', titulo: `JWT HMAC (${String(out.header!.alg)})`, detalhe: 'Algoritmo simétrico (HS*). A confirmar: teste segredo fraco e confusão de algoritmo (RS→HS usando a chave pública como segredo HMAC).', recomendacao: 'Segredo forte e aleatório; fixar o algoritmo na verificação.' });
  }
  if (partes[2] === '') {
    out.achados.push({ id: 'jwt-sem-assinatura', severidade: 'alta', titulo: 'JWT com assinatura vazia', detalhe: 'A terceira parte (assinatura) está vazia.', recomendacao: 'Exigir assinatura válida no servidor.' });
  }
  const exp = typeof out.payload!.exp === 'number' ? (out.payload!.exp as number) : null;
  const iat = typeof out.payload!.iat === 'number' ? (out.payload!.iat as number) : null;
  if (exp === null) {
    out.achados.push({ id: 'jwt-sem-exp', severidade: 'media', titulo: 'JWT sem expiração (exp)', detalhe: 'O token não declara exp: pode valer indefinidamente se não houver revogação do lado do servidor.', recomendacao: 'Definir exp curto, com refresh/revogação.' });
  } else {
    out.expiraEm = new Date(exp * 1000).toISOString();
    const agora = Math.floor(Date.now() / 1000);
    if (exp < agora) {
      out.achados.push({ id: 'jwt-expirado', severidade: 'info', titulo: 'JWT expirado', detalhe: `O token expirou em ${out.expiraEm}.` });
    }
    if (iat !== null && exp - iat > 86_400) {
      out.achados.push({ id: 'jwt-vida-longa', severidade: 'baixa', titulo: 'JWT de vida longa', detalhe: `Validade de ~${Math.round((exp - iat) / 3600)}h. Tokens longos ampliam a janela de abuso se vazarem.`, recomendacao: 'Reduzir a validade e usar refresh tokens.' });
    }
  }
  for (const c of ['role', 'roles', 'isadmin', 'admin', 'scope', 'scopes', 'authorities', 'permissions']) {
    const chave = Object.keys(out.payload!).find((k) => k.toLowerCase() === c);
    if (chave) {
      out.achados.push({ id: `jwt-claim-autz`, severidade: 'info', titulo: `Autorização embutida no token (claim "${chave}")`, detalhe: `O payload traz "${chave}". Se a autorização confiar só neste claim e o algoritmo for fraco, dá para escalar privilégio forjando o token.`, recomendacao: 'Validar autorização no servidor, não confiar apenas no claim do JWT.' });
      break;
    }
  }
  return out;
}

/** Veredito de rate limiting a partir dos status e cabeçalhos de uma rajada. Pura. */
export function avaliarRateLimit(statuses: number[], temCabecalhoLimite: boolean): Achado[] {
  const total = statuses.length;
  const bloqueadas = statuses.filter((s) => s === 429).length;
  const ok = statuses.filter(ehSucesso).length;
  if (bloqueadas > 0) {
    return [{
      id: 'rate-limit-ok', severidade: 'info', titulo: 'Rate limiting observado',
      detalhe: `De ${total} requisições rápidas, ${bloqueadas} responderam 429 (bloqueadas). O endpoint limita rajadas.`,
    }];
  }
  if (temCabecalhoLimite) {
    return [{
      id: 'rate-limit-header', severidade: 'info', titulo: 'Cabeçalho de rate limit presente',
      detalhe: `Nenhuma 429 em ${total} requisições, mas há cabeçalho RateLimit/Retry-After: existe controle declarado.`,
    }];
  }
  if (ok >= Math.ceil(total * 0.8)) {
    return [{
      id: 'sem-rate-limit', severidade: 'media', titulo: 'Sem rate limiting observado',
      detalhe: `${ok}/${total} requisições rápidas passaram (2xx), nenhuma 429 e nenhum cabeçalho RateLimit/Retry-After. A confirmar: o endpoint pode aceitar força bruta e abuso.`,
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
  const Cabecalho = z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(8192) });
  const Body = z.object({
    url: z.string().url(),
    auth: Cabecalho.optional(),
    authB: Cabecalho.optional(), // segundo usuário, para BOLA com 2 tokens
    graphql: z.boolean().optional(),
    idor: z.boolean().optional(),
    ratelimit: z.boolean().optional(),
    jwt: z.boolean().optional(),
    jwtToken: z.string().max(8192).optional(), // token a analisar (senão usa o de auth)
    rajada: z.number().int().min(1).max(RAJADA_MAX).optional(),
  });

  app.post('/api/api-tests', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'Informe uma URL http/https válida e, se quiser, um cabeçalho de autenticação.' });
    const { url, auth, authB, graphql, idor, ratelimit, jwt, jwtToken, rajada } = b.data;

    let u: URL;
    try { u = new URL(url); } catch { return reply.status(400).send({ error: 'URL inválida.' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });

    const { escopo, ip } = await classificarEscopo(u.hostname);
    const headersBase = comAuth({ 'User-Agent': UA, Accept: 'application/json, */*' }, auth);
    const achados: Achado[] = [];
    const executados: string[] = [];
    let jwtAnalise: JwtAnalise | undefined;

    // JWT: análise local (não envia nada)
    if (jwt) {
      executados.push('Análise de JWT');
      const token = (jwtToken ?? auth?.valor ?? '').trim();
      if (!token) {
        achados.push({ id: 'jwt-sem-token', severidade: 'info', titulo: 'JWT: nenhum token informado', detalhe: 'Cole o JWT no campo do token (ou preencha a autenticação com um Bearer).' });
      } else {
        jwtAnalise = analisarJwt(token);
        achados.push(...jwtAnalise.achados);
      }
    }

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
      // BOLA com dois tokens: A (dono) vs B (outro usuário) na MESMA URL
      if (auth?.nome && authB?.nome) {
        executados.push('BOLA (2 tokens A vs B)');
        const comA = await pegar(url, headersBase);
        const comB = await pegar(url, comAuth({ 'User-Agent': UA, Accept: 'application/json, */*' }, authB));
        achados.push(...avaliarBolaDoisTokens(comA, comB));
      }
    }

    // Rate limit: rajada
    if (ratelimit) {
      const n = rajada ?? RAJADA_PADRAO;
      executados.push(`Rate limiting (rajada de ${n})`);
      const reqs = await Promise.all(Array.from({ length: n }, () => pegar(url, headersBase)));
      const validas = reqs.filter((r): r is NonNullable<typeof r> => !!r);
      if (validas.length) {
        const statuses = validas.map((r) => r.status);
        const temCab = validas.some((r) => r.headers.has('retry-after') || r.headers.has('ratelimit-limit') || r.headers.has('x-ratelimit-limit'));
        achados.push(...avaliarRateLimit(statuses, temCab));
      }
    }

    const resultado: ResultadoApiTests = { url, escopo, ipResolvido: ip, autenticado: !!auth?.nome, achados, executados, jwt: jwtAnalise };
    return resultado;
  });
}
