import { http } from './http';
import type { Achado } from './apiTests';

/** Testes de API que ESCREVEM (espelho de POST /api/api-tests/escrita). Mutam dados — opt-in. */

export interface RespostaCurta {
  teste: string;
  metodo: string;
  status: number;
  trecho: string;
}

export interface ResultadoEscrita {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  executados: string[];
  achados: Achado[];
  respostas: RespostaCurta[];
}

export interface PedidoEscrita {
  url: string;
  auth?: { nome: string; valor: string };
  bfla?: { metodo: string; corpo?: string };
  massAssignment?: { metodo: string; corpoBase: string; campos: { nome: string; valor: string }[] };
}

export function rodarTestesEscrita(p: PedidoEscrita) {
  return http
    .post<ResultadoEscrita>('/api-tests/escrita', {
      url: p.url.trim(),
      auth: p.auth?.valor ? p.auth : undefined,
      permitirEscrita: true,
      bfla: p.bfla,
      massAssignment: p.massAssignment,
    })
    .then((r) => r.data);
}
