import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';

/**
 * Console de requisições — um "Repeater/Postman" do lado do servidor, para o operador autenticado
 * testar endpoints e APIs à mão. Fica atrás do Cloudflare Access (só o usuário autenticado dispara)
 * e alcança alvos externos e internos do homelab. Diferente do Scanner (que faz só GET/HEAD/OPTIONS
 * não destrutivos), aqui o operador escolhe método, cabeçalhos e corpo — é a ferramenta de teste
 * manual de API, equivalente ao Repeater do Burp ou ao Postman.
 *
 * Guard-rails: só http/https, timeout e tamanho de resposta limitados, cabeçalhos proibidos pelo
 * fetch são ignorados (não derrubam a chamada). Nada é persistido no servidor — as coleções ficam
 * no navegador do usuário, para não guardar tokens aqui. Uso restrito a alvos que o próprio
 * operador tem autorização para testar.
 */

export const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type Metodo = (typeof METODOS)[number];

const TIMEOUT_PADRAO = 15_000;
const TIMEOUT_MAX = 30_000;
const MAX_CORPO_RESP = 512 * 1024; // 512 KB lidos da resposta
const MAX_CORPO_REQ = 1024 * 1024; // 1 MB de corpo na requisição
const MAX_HEADERS = 40;

/** Cabeçalhos que o fetch não deixa o cliente definir: avisamos em vez de falhar. */
const HEADER_PROIBIDO = /^(host|content-length|connection|keep-alive|transfer-encoding|upgrade|proxy-|sec-|cookie2$)/i;

/** True quando o nome é um cabeçalho reservado que o fetch recusa (pura, testável). */
export const cabecalhoProibido = (nome: string): boolean => HEADER_PROIBIDO.test(nome.trim());

/** Separa os cabeçalhos aplicáveis dos ignorados (reservados). Pura. */
export function separarCabecalhos(headers: { nome: string; valor: string }[]): { aplicar: { nome: string; valor: string }[]; ignorados: string[] } {
  const aplicar: { nome: string; valor: string }[] = [];
  const ignorados: string[] = [];
  for (const { nome, valor } of headers) {
    if (cabecalhoProibido(nome)) ignorados.push(nome);
    else aplicar.push({ nome, valor });
  }
  return { aplicar, ignorados };
}

export interface RespostaConsole {
  ok: boolean;
  status: number;
  statusText: string;
  tempoMs: number;
  tamanhoBytes: number;
  truncado: boolean;
  contentType: string | null;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  headers: { nome: string; valor: string }[];
  corpo: string;
  redirects: { status: number; para: string }[];
  ignorados: string[];
}

async function classificarEscopo(hostname: string): Promise<{ escopo: RespostaConsole['escopo']; ip: string | null }> {
  try {
    const ip = isIP(hostname) ? hostname : (await dns.lookup(hostname)).address;
    return { escopo: ipNaoPublico(ip) ? 'interno' : 'externo', ip };
  } catch {
    return { escopo: 'desconhecido', ip: null };
  }
}

export function registerConsoleRoutes(app: FastifyInstance) {
  const Body = z.object({
    metodo: z.enum(METODOS).default('GET'),
    url: z.string().url(),
    headers: z.array(z.object({ nome: z.string().trim().min(1).max(256), valor: z.string().max(8192) })).max(MAX_HEADERS).optional(),
    corpo: z.string().max(MAX_CORPO_REQ).optional(),
    seguirRedirect: z.boolean().optional(),
    timeoutMs: z.number().int().min(1000).max(TIMEOUT_MAX).optional(),
  });

  app.post('/api/console/requisicao', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'Requisição inválida: informe método, URL http/https e cabeçalhos/corpo dentro dos limites.' });
    const { metodo, url, headers = [], corpo, seguirRedirect, timeoutMs } = b.data;

    let u: URL;
    try { u = new URL(url); } catch { return reply.status(400).send({ error: 'URL inválida.' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });

    const { aplicar, ignorados } = separarCabecalhos(headers);
    const h = new Headers();
    for (const { nome, valor } of aplicar) {
      try { h.append(nome, valor); } catch { ignorados.push(nome); }
    }
    if (!h.has('user-agent')) h.set('User-Agent', 'seginfo-console/1.0');

    const temCorpo = corpo != null && corpo !== '' && metodo !== 'GET' && metodo !== 'HEAD';
    const { escopo, ip } = await classificarEscopo(u.hostname);

    const inicio = Date.now();
    let r: Response;
    try {
      r = await fetch(u, {
        method: metodo,
        headers: h,
        body: temCorpo ? corpo : undefined,
        redirect: seguirRedirect ? 'follow' : 'manual',
        signal: AbortSignal.timeout(timeoutMs ?? TIMEOUT_PADRAO),
      });
    } catch (e) {
      const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'A requisição excedeu o tempo limite.' : e.message) : 'falha na requisição';
      return reply.status(502).send({ error: msg, escopo, ipResolvido: ip });
    }
    const tempoMs = Date.now() - inicio;

    const buf = await r.arrayBuffer().catch(() => new ArrayBuffer(0));
    const bytes = new Uint8Array(buf);
    const truncado = bytes.byteLength > MAX_CORPO_RESP;
    const corpoTexto = new TextDecoder('utf-8', { fatal: false }).decode(truncado ? bytes.slice(0, MAX_CORPO_RESP) : bytes);

    const headersResp: { nome: string; valor: string }[] = [];
    r.headers.forEach((valor, nome) => headersResp.push({ nome, valor }));

    const redirects: { status: number; para: string }[] = [];
    if (!seguirRedirect && r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (loc) redirects.push({ status: r.status, para: loc });
    }

    const resposta: RespostaConsole = {
      ok: r.ok, status: r.status, statusText: r.statusText, tempoMs,
      tamanhoBytes: bytes.byteLength, truncado, contentType: r.headers.get('content-type'),
      escopo, ipResolvido: ip, headers: headersResp, corpo: corpoTexto, redirects, ignorados,
    };
    return resposta;
  });
}
