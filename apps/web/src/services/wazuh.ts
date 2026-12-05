import { http } from './http';
import type { AmbienteFiltro, CriticidadeRevista, CriticidadeAlerta } from '@seginfo/shared';

export interface WazuhAgent {
  id: string | null; name: string | null; ip: string | null; status: string;
  version: string | null; lastKeepAlive: string | null; os: string | null;
  ambiente: string;
}
export interface WazuhStatus {
  configurado: boolean; faltando: string[]; erro: string | null; consultadoEm: string | null;
  manager: { versao: string | null; hostname: string | null; timestamp: string | null; daemons: { nome: string | null; estado: string | null }[] } | null;
  agentes: { total: number; contagens: Record<string, number>; items: WazuhAgent[] } | null;
}
export interface WazuhAlert {
  id: string; fonte: string; ocorridoEm: string; ipOrigem: string | null; paisOrigem: string | null;
  servico: string | null; acao: string; alvo: string | null; detalhes: Record<string, unknown>;
  ambiente: string; categoria?: string; criticidade?: CriticidadeRevista;
}

/** Contagem de um valor (regra ou agente) no indexador. */
export interface WazuhContagem { valor: string; total: number }
/** Totais e top regras/agentes do indexador; `configurado: false` esconde o painel. */
export interface WazuhResumo {
  configurado: boolean; faltando?: string[]; erro?: string;
  total: number; principaisRegras: WazuhContagem[]; principaisAgentes: WazuhContagem[];
}
export interface WazuhIntervalo { inicio: string; total: number }
export interface WazuhTendencia { configurado: boolean; erro?: string; intervalos: WazuhIntervalo[] }

/** Nível mínimo da regra para os filtros da tela. */
export const NIVEL_PADRAO = 3;

export const getWazuhStatus = (ambiente: AmbienteFiltro = 'todos') => http.get<WazuhStatus>('/wazuh/status', { params: { ambiente } }).then((r) => r.data);
export const getWazuhAlerts = (params: { dias: number; q?: string; page: number; limit: number; ambiente?: AmbienteFiltro; ordem?: string; direcao?: 'asc' | 'desc'; nivelMinimo?: number; categoria?: string; criticidade?: CriticidadeAlerta }) =>
  http.get<{ total: number; page: number; limit: number; dias: number; items: WazuhAlert[] }>('/wazuh/alertas', { params }).then((r) => r.data);
export const getWazuhResumo = (params: { horas: number; nivelMinimo: number; ambiente?: AmbienteFiltro }) =>
  http.get<WazuhResumo>('/wazuh/resumo', { params }).then((r) => r.data);
export const getWazuhTendencia = (params: { horas: number; nivelMinimo: number; ambiente?: AmbienteFiltro }) =>
  http.get<WazuhTendencia>('/wazuh/tendencia', { params }).then((r) => r.data);

/** Alertas agrupados por categoria (frente, plataforma e assunto) no período. */
export interface WazuhCategoriaContagem { id: string; rotulo: string; frente: string; plataforma: string; total: number; nivelMax: number; ultimo: string | null; criticas: number; altas: number }
export const getWazuhCategorias = (params: { horas: number; nivelMinimo?: number; ambiente?: AmbienteFiltro }) =>
  http.get<{ horas: number; total: number; truncado: boolean; porCriticidade: Record<CriticidadeAlerta, number>; categorias: WazuhCategoriaContagem[] }>('/wazuh/categorias', { params }).then((r) => r.data);
