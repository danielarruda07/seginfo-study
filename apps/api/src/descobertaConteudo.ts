import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { ipNaoPublico } from './osint.js';

/**
 * Descoberta de conteúdo — fuzzing de caminhos com wordlist, para achar rotas/arquivos que não
 * estão linkados (admin, backups, .env, APIs antigas). Roda a partir do servidor (atrás do
 * Cloudflare Access), só GET, ESCOPO TRAVADO na origem do alvo digitado (um candidato que caia em
 * outro host é descartado). Uso restrito a alvos que o operador tem autorização para testar.
 *
 * Guard-rails: só http/https, limite de caminhos por varredura, concorrência limitada, timeout, não
 * baixa o corpo (lê só status/tamanho pelo content-length), detecção de soft-404 (quando o site
 * responde 200 para tudo) para não encher de falso-positivo.
 */

const UA = 'seginfo-descoberta/1.0';
const TIMEOUT = 8_000;
const MAX_CAMINHOS = 250;
const CONCORRENCIA = 8;

export const WORDLIST_PADRAO = [
  'admin', 'administrator', 'login', 'logout', 'register', 'signup', 'account', 'dashboard', 'console',
  'manager', 'cpanel', 'api', 'api/v1', 'api/v2', 'api/docs', 'swagger', 'swagger.json', 'openapi.json',
  'graphql', 'graphiql', 'actuator', 'actuator/health', 'metrics', 'health', 'healthz', 'status', 'info',
  'version', 'debug', 'test', 'dev', 'staging', 'config', 'config.json', 'settings', 'backup', 'backups',
  'db', 'database', 'dump.sql', 'logs', 'log', 'error.log', 'access.log', 'uploads', 'files', 'storage',
  'static', 'assets', 'old', 'tmp', 'private', 'secret', 'secrets', 'token', 'auth', 'oauth', 'sso',
  'users', 'user', 'wp-admin', 'wp-login.php', 'phpmyadmin', 'server-status', 'robots.txt', 'sitemap.xml',
  '.env', '.git/config', '.git/HEAD', '.DS_Store', '.htaccess', 'web.config', 'package.json',
  'composer.json', '.well-known/security.txt', 'readme', 'README.md', 'LICENSE', '.vscode', '.idea',
];

export type ClasseAchado = 'encontrado' | 'protegido' | 'redireciona';

export interface AchadoDescoberta {
  caminho: string;
  url: string;
  status: number;
  tamanho: number; // -1 = desconhecido (sem content-length)
  contentType: string | null;
  classe: ClasseAchado;
  local?: string; // destino do redirect
}

export interface ResultadoDescoberta {
  base: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  autenticado: boolean;
  testados: number;
  encontrados: AchadoDescoberta[];
  total404: number;
  soft404: boolean;
}

// ---------- funções puras (testáveis) ----------

/** Junta a palavra à base mantendo a MESMA origem (escopo travado). null se escapar. Pura. */
export function resolverUrl(base: string, caminho: string): string | null {
  try {
    const b = new URL(base);
    const baseDir = b.href.endsWith('/') ? b.href : `${b.href}/`;
    const u = new URL(caminho.replace(/^\/+/, ''), baseDir);
    return u.origin === b.origin ? u.href : null;
  } catch {
    return null;
  }
}

/** Monta a lista de caminhos candidatos (dedup + extensões), limitada a `max`. Pura. */
export function montarCaminhos(palavras: string[], extensoes: string[], max = MAX_CAMINHOS): string[] {
  const exts = extensoes.map((e) => e.trim().replace(/^\./, '')).filter(Boolean);
  const set = new Set<string>();
  for (const raw of palavras) {
    const p = raw.trim().replace(/^\/+/, '');
    if (!p || p.startsWith('#')) continue;
    set.add(p);
    if (!p.includes('.')) for (const e of exts) set.add(`${p}.${e}`);
    if (set.size >= max) break;
  }
  return [...set].slice(0, max);
}

/** Classifica o status: o que interessa na descoberta. null = ignorar (404, erro, etc). Pura. */
export function classificarAchado(status: number): ClasseAchado | null {
  if (status >= 200 && status < 300) return 'encontrado';
  if ([301, 302, 303, 307, 308].includes(status)) return 'redireciona';
  if (status === 401 || status === 403) return 'protegido';
  return null;
}

// ---------- coleta (I/O) ----------

async function classificarEscopo(hostname: string): Promise<{ escopo: ResultadoDescoberta['escopo']; ip: string | null }> {
  try {
    const ip = isIP(hostname) ? hostname : (await dns.lookup(hostname)).address;
    return { escopo: ipNaoPublico(ip) ? 'interno' : 'externo', ip };
  } catch {
    return { escopo: 'desconhecido', ip: null };
  }
}

interface Resposta { status: number; tamanho: number; contentType: string | null; local: string | null }

async function sondar(url: string, headers: Record<string, string>): Promise<Resposta | null> {
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'manual', headers, signal: AbortSignal.timeout(TIMEOUT) });
    const cl = r.headers.get('content-length');
    r.body?.cancel().catch(() => {}); // não baixa o corpo
    return { status: r.status, tamanho: cl ? Number(cl) : -1, contentType: r.headers.get('content-type'), local: r.headers.get('location') };
  } catch {
    return null;
  }
}

/** Roda `tarefas` com no máximo `limite` em paralelo. */
async function pool<T>(itens: T[], limite: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const trabalhadores = Array.from({ length: Math.min(limite, itens.length) }, async () => {
    while (i < itens.length) {
      const idx = i++;
      await fn(itens[idx]);
    }
  });
  await Promise.all(trabalhadores);
}

export function registerDescobertaConteudoRoutes(app: FastifyInstance) {
  const Body = z.object({
    base: z.string().url(),
    palavras: z.array(z.string().max(256)).max(MAX_CAMINHOS).optional(),
    extensoes: z.array(z.string().max(16)).max(10).optional(),
    usarPadrao: z.boolean().optional(),
    auth: z.object({ nome: z.string().trim().min(1).max(128), valor: z.string().max(8192) }).optional(),
  });

  app.post('/api/descoberta', async (req, reply) => {
    const b = Body.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'Informe uma URL base http/https válida e, se quiser, palavras e extensões.' });
    const { base, palavras = [], extensoes = [], usarPadrao = true, auth } = b.data;

    let u: URL;
    try { u = new URL(base); } catch { return reply.status(400).send({ error: 'URL base inválida.' }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reply.status(400).send({ error: 'Só http/https são permitidos.' });

    const listaBruta = montarCaminhos([...(usarPadrao ? WORDLIST_PADRAO : []), ...palavras], extensoes);
    if (listaBruta.length === 0) return reply.status(400).send({ error: 'Nenhum caminho para testar: ative a lista padrão ou informe palavras.' });

    const { escopo, ip } = await classificarEscopo(u.hostname);
    const headers = auth?.nome ? { 'User-Agent': UA, Accept: '*/*', [auth.nome]: auth.valor } : { 'User-Agent': UA, Accept: '*/*' };

    // baseline: caminho improvável para detectar soft-404 (site que responde 200 para tudo)
    const baselineUrl = resolverUrl(base, `seginfo-nao-existe-${Date.now().toString(36)}`);
    const baseline = baselineUrl ? await sondar(baselineUrl, headers) : null;
    const soft404 = !!baseline && classificarAchado(baseline.status) === 'encontrado';

    const encontrados: AchadoDescoberta[] = [];
    let testados = 0;
    let total404 = 0;

    const candidatos = listaBruta.map((c) => ({ caminho: c, url: resolverUrl(base, c) })).filter((x): x is { caminho: string; url: string } => !!x.url);

    await pool(candidatos, CONCORRENCIA, async ({ caminho, url }) => {
      const r = await sondar(url, headers);
      if (!r) return;
      testados++;
      const classe = classificarAchado(r.status);
      if (!classe) { total404++; return; }
      // sob soft-404, um 200 com tamanho igual ao baseline é provável falso-positivo: ignora
      if (soft404 && classe === 'encontrado' && baseline && r.tamanho === baseline.tamanho) { total404++; return; }
      encontrados.push({ caminho, url, status: r.status, tamanho: r.tamanho, contentType: r.contentType, classe, local: r.local ?? undefined });
    });

    encontrados.sort((a, b2) => a.status - b2.status || a.caminho.localeCompare(b2.caminho));

    const resultado: ResultadoDescoberta = {
      base, escopo, ipResolvido: ip, autenticado: !!auth?.nome,
      testados, encontrados, total404, soft404,
    };
    return resultado;
  });
}
