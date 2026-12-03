import { http } from './http';

/** Descoberta de conteúdo / fuzzing de caminhos (espelho de POST /api/descoberta). */

export type ClasseAchado = 'encontrado' | 'protegido' | 'redireciona';

export interface AchadoDescoberta {
  caminho: string;
  url: string;
  status: number;
  tamanho: number;
  contentType: string | null;
  classe: ClasseAchado;
  local?: string;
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

export interface PedidoDescoberta {
  base: string;
  palavras: string[];
  extensoes: string[];
  usarPadrao: boolean;
  auth?: { nome: string; valor: string };
}

export function rodarDescoberta(p: PedidoDescoberta) {
  return http
    .post<ResultadoDescoberta>('/descoberta', {
      base: p.base.trim(),
      palavras: p.palavras,
      extensoes: p.extensoes,
      usarPadrao: p.usarPadrao,
      auth: p.auth?.valor ? p.auth : undefined,
    }, { timeout: 120_000 })
    .then((r) => r.data);
}

/** Quebra um texto (uma palavra por linha) em lista limpa. */
export const linhasParaLista = (texto: string): string[] =>
  texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Quebra "zip, bak, old" em lista de extensões. */
export const textoParaExtensoes = (texto: string): string[] =>
  texto.split(/[,\s]+/).map((e) => e.trim()).filter(Boolean);
