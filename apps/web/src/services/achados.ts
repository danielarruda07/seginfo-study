import { http } from './http';
import { parseCsv } from './pentestAws';
import {
  achadosDoProwler, linhasPorCabecalho, mascararAchado, mascararConta12,
  type Confianca, type Indicadores, type ItemDoDia, type PontoEvolucao, type RegistroAchado, type SeveridadeAws, type SituacaoSla,
} from '@seginfo/shared';

/** Espelho de apps/api/src/achados.ts. */
export interface AchadoLinha extends RegistroAchado { id: string; sla: SituacaoSla | null }
export interface PainelAchados { indicadores: Indicadores; meuDia: ItemDoDia[] }
export interface PontoSalvo { id: string; origem: string; criadoEm: string; novos: number; reabertos: number; corrigidos: number; persistentes: number; ponto: PontoEvolucao }
export interface AchadoEnvio { id: string; severidade: SeveridadeAws; area: string; recurso: string; titulo: string; nota?: string; frameworks?: string[] }
export type FonteVarredura = 'coleta' | 'prowler';
export interface ResultadoVarredura { novos: number; reabertos: number; corrigidos: number; persistentes: number; ponto: PontoEvolucao }

export const ROT_SEV: Record<SeveridadeAws, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };
export const ROT_STATUS: Record<RegistroAchado['status'], string> = { aberto: 'Aberto', 'em-andamento': 'Em andamento', corrigido: 'Corrigido', 'risco-aceito': 'Risco aceito' };
export const ROT_MOTIVO: Record<ItemDoDia['motivo'], string> = { vencido: 'Prazo vencido', reaberto: 'Reaberto', 'vence-em-7-dias': 'Vence em até 7 dias', 'sem-responsavel': 'Sem responsável' };

export const definirConfianca = (id: string, p: { confianca: Confianca; nota?: string }) =>
  http.post<AchadoLinha>(`/achados/${encodeURIComponent(id)}/confianca`, p).then((r) => r.data);

/**
 * Prepara os achados de uma coleta para enviar: prefixo da fonte no id (a varredura só fecha o que é dela) e número de
 * conta sempre mascarado. A máscara de nome de recurso é opcional e precisa seguir a dos achados já guardados. Pura.
 */
export function prepararParaFonte(achados: readonly AchadoEnvio[], fonte: FonteVarredura, mascararNomes: boolean): AchadoEnvio[] {
  const prefixo = `${fonte}:`;
  return achados.map((a) => {
    const base = { ...a, id: a.id.startsWith(prefixo) ? a.id : `${prefixo}${a.id}`, recurso: mascararConta12(a.recurso), titulo: mascararConta12(a.titulo) };
    return mascararNomes ? mascararAchado(base) : base;
  });
}

/** Lê um CSV do Prowler no navegador e devolve os achados no formato do acompanhamento (só FAIL). Pura. */
export function achadosDoCsvProwler(texto: string, existentes: readonly { chave: string }[]): { achados: AchadoEnvio[]; erro?: string } {
  const tabela = parseCsv(texto.replace(/^\uFEFF/, ''), ';');
  const cab = (tabela[0] ?? []).map((h) => h.trim().toUpperCase());
  if (!cab.includes('CHECK_ID') || !cab.includes('STATUS')) return { achados: [], erro: 'Não parece um CSV do Prowler (faltam as colunas CHECK_ID e STATUS).' };
  return { achados: achadosDoProwler(linhasPorCabecalho(tabela), existentes) };
}

export const importarVarredura = (p: { fonte: FonteVarredura; origem?: string; areas?: string[]; achados: AchadoEnvio[]; confirmarVazio?: boolean }) =>
  http.post<ResultadoVarredura>('/achados/varredura', p).then((r) => r.data);
export const listarAchados = () => http.get<AchadoLinha[]>('/achados').then((r) => r.data);
export const getPainel = () => http.get<PainelAchados>('/achados/painel').then((r) => r.data);
export const getEvolucao = () => http.get<PontoSalvo[]>('/achados/evolucao').then((r) => r.data);
export const tratarAchado = (id: string, p: { responsavel?: string; ticket?: string }) =>
  http.post<AchadoLinha>(`/achados/${encodeURIComponent(id)}/tratar`, p).then((r) => r.data);
export const aceitarAchado = (id: string, p: { ate: string; motivo: string }) =>
  http.post<AchadoLinha>(`/achados/${encodeURIComponent(id)}/aceitar`, p).then((r) => r.data);
export const apagarAchado = (id: string) => http.delete(`/achados/${encodeURIComponent(id)}`).then(() => undefined);

/** Lê um coleta-aws.json no navegador e devolve os achados prontos para enviar (sem evidência e sem correção). Pura. */
export function achadosDaColeta(
  texto: string,
  analisar: (c: unknown) => { id: string; severidade: SeveridadeAws; area: string; recurso: string; titulo: string }[],
  mascarar: ((a: AchadoEnvio) => AchadoEnvio) | null,
): { achados: AchadoEnvio[]; erro?: string } {
  let json: unknown;
  try { json = JSON.parse(texto); } catch { return { achados: [], erro: 'O arquivo não é um JSON válido.' }; }
  if (!json || typeof json !== 'object') return { achados: [], erro: 'O arquivo não parece uma coleta (esperado um objeto JSON).' };
  const enxutos = analisar(json).map((a) => ({ id: a.id, severidade: a.severidade, area: a.area, recurso: a.recurso, titulo: a.titulo }));
  return { achados: mascarar ? enxutos.map(mascarar) : enxutos };
}
