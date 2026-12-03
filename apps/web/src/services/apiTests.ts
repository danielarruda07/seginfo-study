import { http } from './http';

/** Testes de API autenticados (espelho de POST /api/api-tests). */

export type Severidade = 'alta' | 'media' | 'baixa' | 'info';

export interface Achado {
  id: string;
  severidade: Severidade;
  titulo: string;
  detalhe: string;
  recomendacao?: string;
}

export interface ResultadoApiTests {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  autenticado: boolean;
  achados: Achado[];
  executados: string[];
}

export interface PedidoApiTests {
  url: string;
  auth?: { nome: string; valor: string };
  graphql: boolean;
  idor: boolean;
  ratelimit: boolean;
}

export function rodarTestesApi(p: PedidoApiTests) {
  return http
    .post<ResultadoApiTests>('/api-tests', {
      url: p.url.trim(),
      auth: p.auth?.valor ? p.auth : undefined,
      graphql: p.graphql,
      idor: p.idor,
      ratelimit: p.ratelimit,
    })
    .then((r) => r.data);
}
