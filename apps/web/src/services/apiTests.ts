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

export interface JwtAnalise {
  decodificou: boolean;
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
  expiraEm: string | null;
  achados: Achado[];
}

export interface ResultadoApiTests {
  url: string;
  escopo: 'interno' | 'externo' | 'desconhecido';
  ipResolvido: string | null;
  autenticado: boolean;
  achados: Achado[];
  executados: string[];
  jwt?: JwtAnalise;
}

export interface PedidoApiTests {
  url: string;
  auth?: { nome: string; valor: string };
  authB?: { nome: string; valor: string };
  graphql: boolean;
  idor: boolean;
  ratelimit: boolean;
  jwt: boolean;
  jwtToken?: string;
  rajada?: number;
}

export function rodarTestesApi(p: PedidoApiTests) {
  return http
    .post<ResultadoApiTests>('/api-tests', {
      url: p.url.trim(),
      auth: p.auth?.valor ? p.auth : undefined,
      authB: p.authB?.valor ? p.authB : undefined,
      graphql: p.graphql,
      idor: p.idor,
      ratelimit: p.ratelimit,
      jwt: p.jwt,
      jwtToken: p.jwtToken?.trim() || undefined,
      rajada: p.rajada,
    })
    .then((r) => r.data);
}
