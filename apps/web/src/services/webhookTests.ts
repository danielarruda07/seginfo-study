import { http } from './http';
import type { Achado } from './apiTests';

/** Testes de webhook (espelho de POST /api/webhook-tests). */

export interface ResultadoWebhook {
  escopo: 'interno' | 'externo' | 'desconhecido' | 'local';
  ipResolvido: string | null;
  executados: string[];
  achados: Achado[];
}

export interface PedidoWebhook {
  saida?: { url: string; headers?: { nome: string; valor: string }[]; corpo?: string };
  entrada?: {
    url: string;
    corpo: string;
    auth?: { nome: string; valor: string };
    cabecalhoAssinatura?: { nome: string; valor: string };
  };
}

export function rodarTestesWebhook(p: PedidoWebhook) {
  const body: Record<string, unknown> = {};
  if (p.saida) body.saida = p.saida;
  if (p.entrada) body.entrada = { ...p.entrada, permitirEscrita: true };
  return http.post<ResultadoWebhook>('/webhook-tests', body).then((r) => r.data);
}
