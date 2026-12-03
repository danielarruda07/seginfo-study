import { http } from './http';
import { read, write } from './store';

/** Console de requisições (espelho de POST /api/console/requisicao). As coleções ficam no navegador. */

export const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type Metodo = (typeof METODOS)[number];

export interface HeaderKV { nome: string; valor: string }

export interface Requisicao {
  metodo: Metodo;
  url: string;
  headers: HeaderKV[];
  corpo: string;
  seguirRedirect: boolean;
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
  headers: HeaderKV[];
  corpo: string;
  redirects: { status: number; para: string }[];
  ignorados: string[];
}

export function enviarRequisicao(req: Requisicao) {
  const headers = req.headers.filter((h) => h.nome.trim());
  return http
    .post<RespostaConsole>('/console/requisicao', {
      metodo: req.metodo,
      url: req.url.trim(),
      headers,
      corpo: req.corpo || undefined,
      seguirRedirect: req.seguirRedirect,
    })
    .then((r) => r.data);
}

// ---------- coleção (navegador) ----------

export interface ItemSalvo extends Requisicao { id: string; nome: string; criadoEm: string }
const CHAVE = 'console:colecao';

export const listarSalvos = (): ItemSalvo[] => read<ItemSalvo[]>(CHAVE, []);

export function salvar(nome: string, req: Requisicao): ItemSalvo[] {
  const lista = listarSalvos();
  const item: ItemSalvo = { ...req, id: crypto.randomUUID(), nome: nome.trim() || req.url, criadoEm: new Date().toISOString() };
  const nova = [item, ...lista].slice(0, 100);
  write(CHAVE, nova);
  return nova;
}

export function removerSalvo(id: string): ItemSalvo[] {
  const nova = listarSalvos().filter((i) => i.id !== id);
  write(CHAVE, nova);
  return nova;
}

/** Content-Type é JSON? (para formatar a resposta). */
export const ehJson = (ct: string | null) => !!ct && /\b(application|text)\/(.*\+)?json\b/i.test(ct);

/** Tenta formatar JSON; devolve o texto original se não for JSON válido. */
export function formatarCorpo(corpo: string, contentType: string | null): string {
  if (!ehJson(contentType)) return corpo;
  try { return JSON.stringify(JSON.parse(corpo), null, 2); } catch { return corpo; }
}
