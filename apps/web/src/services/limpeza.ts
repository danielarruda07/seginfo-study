import { http } from './http';

/** Espelho de apps/api/src/limpeza.ts. */
export type CategoriaLimpeza = 'eventos-laboratorio' | 'eventos-nao-classificado' | 'laudos' | 'artefatos';

export interface PreviaLimpeza {
  eventos: { ambiente: string; fonte: string; total: number; maisAntigo: string | null; maisRecente: string | null }[];
  laudos: { total: number; maisAntigo: string | null; maisRecente: string | null };
  artefatos: { total: number; favoritos: number; ocorrencias: number };
  palavraDeConfirmacao: string;
}
export interface PedidoLimpeza {
  categorias: CategoriaLimpeza[];
  antesDe?: string;
  fontes?: string[];
  manterFavoritos: boolean;
  confirmacao: string;
}
export interface ResultadoLimpeza { removidos: { eventos: number; laudos: number; artefatos: number } }

export const getPreviaLimpeza = () => http.get<PreviaLimpeza>('/limpeza/previa').then((r) => r.data);
export const executarLimpeza = (p: PedidoLimpeza) => http.post<ResultadoLimpeza>('/limpeza/executar', p).then((r) => r.data);

/** Quantos eventos a categoria apagaria com as fontes escolhidas (sem filtro de data: a prévia do servidor não conhece a data). Pura. */
export function totalDeEventos(p: PreviaLimpeza, ambiente: 'laboratorio' | 'nao_classificado', fontes: readonly string[]): number {
  return p.eventos.filter((e) => e.ambiente === ambiente && (fontes.length === 0 || fontes.includes(e.fonte))).reduce((n, e) => n + e.total, 0);
}
