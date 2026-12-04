/**
 * Linha de base e detecção de anomalia para séries de contagem (logins falhos por hora, saques por conta,
 * leituras de usuários distintos por token...). Funções puras, sem dependência.
 *
 * Ideia central: comparar cada ponto com o que é NORMAL para aquele dia da semana e hora, e não com um
 * limite fixo. Usa mediana e MAD (desvio absoluto da mediana), que quase não se deixam contaminar por
 * dias de ataque no próprio histórico. Escore robusto > 3,5 é o corte clássico (Iglewicz e Hoaglin).
 *
 * Ponto de partida, não verdade: calibre os limites com 2 a 4 semanas do seu histórico real antes de alertar.
 */

export interface PontoSerie { t: number; v: number }

export interface Estatisticas { n: number; media: number; desvio: number; mediana: number; mad: number; p95: number; p99: number }

/** Torna o MAD comparável a um desvio padrão (para dados aproximadamente normais). */
export const ESCALA_MAD = 1.4826;

/** Quantil com interpolação linear (q de 0 a 1). Lista vazia devolve 0. */
export function quantil(valores: readonly number[], q: number): number {
  if (valores.length === 0) return 0;
  const s = [...valores].sort((a, b) => a - b);
  const pos = (s.length - 1) * Math.min(Math.max(q, 0), 1);
  const i = Math.floor(pos);
  return i + 1 < s.length ? s[i] + (pos - i) * (s[i + 1] - s[i]) : s[i];
}

export function estatisticas(valores: readonly number[]): Estatisticas {
  const v = valores.filter(Number.isFinite);
  const n = v.length;
  if (n === 0) return { n: 0, media: 0, desvio: 0, mediana: 0, mad: 0, p95: 0, p99: 0 };
  const media = v.reduce((s, x) => s + x, 0) / n;
  const desvio = n > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - media) ** 2, 0) / (n - 1)) : 0;
  const mediana = quantil(v, 0.5);
  return { n, media, desvio, mediana, mad: quantil(v.map((x) => Math.abs(x - mediana)), 0.5), p95: quantil(v, 0.95), p99: quantil(v, 0.99) };
}

/**
 * Quantos "desvios robustos" o valor está acima (ou abaixo, se negativo) da mediana.
 * `piso` evita escore infinito quando o MAD é zero (séries que quase sempre valem 0): para contagens, 1 é um bom piso.
 */
export function escoreRobusto(x: number, e: Estatisticas, piso = 1): number {
  return (x - e.mediana) / Math.max(ESCALA_MAD * e.mad, piso);
}

/** Corte fixo derivado da própria história: percentil escolhido mais uma folga. Serve de ponto de partida. */
export function calibrarLimite(valores: readonly number[], percentil = 0.99, folga = 1.2): number {
  return quantil(valores, percentil) * folga;
}

// ----------------------------------------------------------------------------- sazonalidade

export interface OpcoesBaseline {
  /** Deslocamento do fuso em minutos em relação ao UTC (Brasília = -180, o padrão). */
  fusoMin?: number;
  /** Amostras mínimas num grupo para confiar nele; abaixo disso cai para um grupo mais amplo. Padrão 4. */
  minAmostras?: number;
  /** Janelas [início, fim] em ms a ignorar no treino (por exemplo, os dias do ataque). */
  excluir?: readonly (readonly [number, number])[];
  /** Menor escala aceita no escore (ver `escoreRobusto`). Padrão 1. */
  piso?: number;
}

export interface ModeloBaseline {
  /** Chave "diaDaSemana-hora" (0 = domingo), no fuso configurado. */
  sazonal: Record<string, Estatisticas>;
  /** Chave "hora", juntando todos os dias da semana. */
  porHora: Record<string, Estatisticas>;
  global: Estatisticas;
  fusoMin: number;
  minAmostras: number;
  piso: number;
}

const FUSO_BRASILIA = -180;
const noFuso = (t: number, fusoMin: number) => new Date(t + fusoMin * 60_000);
export const chaveSazonal = (t: number, fusoMin = FUSO_BRASILIA): string => {
  const d = noFuso(t, fusoMin);
  return `${d.getUTCDay()}-${d.getUTCHours()}`;
};
const chaveHora = (t: number, fusoMin: number): string => String(noFuso(t, fusoMin).getUTCHours());

export function construirBaseline(pontos: readonly PontoSerie[], opcoes: OpcoesBaseline = {}): ModeloBaseline {
  const fusoMin = opcoes.fusoMin ?? FUSO_BRASILIA;
  const fora = opcoes.excluir ?? [];
  const bons = pontos.filter((p) => Number.isFinite(p.v) && !fora.some(([a, b]) => p.t >= a && p.t <= b));
  const agrupar = (chave: (p: PontoSerie) => string): Record<string, Estatisticas> => {
    const m = new Map<string, number[]>();
    for (const p of bons) {
      const k = chave(p);
      const lista = m.get(k);
      if (lista) lista.push(p.v); else m.set(k, [p.v]);
    }
    return Object.fromEntries([...m].map(([k, v]) => [k, estatisticas(v)]));
  };
  return {
    sazonal: agrupar((p) => chaveSazonal(p.t, fusoMin)),
    porHora: agrupar((p) => chaveHora(p.t, fusoMin)),
    global: estatisticas(bons.map((p) => p.v)),
    fusoMin, minAmostras: opcoes.minAmostras ?? 4, piso: opcoes.piso ?? 1,
  };
}

// ----------------------------------------------------------------------------- avaliação

export type NivelAnomalia = 'normal' | 'atencao' | 'alto' | 'critico';
export interface LimitesEscore { atencao: number; alto: number; critico: number }
export const LIMITES_PADRAO: LimitesEscore = { atencao: 3.5, alto: 5, critico: 8 };

export interface Avaliacao {
  escore: number;
  nivel: NivelAnomalia;
  /** Mediana do grupo usado como referência. */
  esperado: number;
  base: 'sazonal' | 'hora' | 'global' | 'sem-historico';
  amostras: number;
  motivo: string;
}

export interface OpcoesAvaliar {
  limites?: LimitesEscore;
  /** Diferença mínima (na unidade da série) para considerar anomalia: evita alarme em 0 -> 2. Padrão 0. */
  minimoAbsoluto?: number;
  /** Que lado importa: picos (padrão), quedas (monitor parou de receber dados) ou os dois. */
  direcao?: 'alta' | 'baixa' | 'ambas';
}

export function avaliar(ponto: PontoSerie, modelo: ModeloBaseline, op: OpcoesAvaliar = {}): Avaliacao {
  const sazonal = modelo.sazonal[chaveSazonal(ponto.t, modelo.fusoMin)];
  const hora = modelo.porHora[chaveHora(ponto.t, modelo.fusoMin)];
  let base: Avaliacao['base'];
  let est: Estatisticas;
  if (sazonal && sazonal.n >= modelo.minAmostras) { base = 'sazonal'; est = sazonal; }
  else if (hora && hora.n >= modelo.minAmostras) { base = 'hora'; est = hora; }
  else if (modelo.global.n >= modelo.minAmostras) { base = 'global'; est = modelo.global; }
  else return { escore: 0, nivel: 'normal', esperado: 0, base: 'sem-historico', amostras: modelo.global.n, motivo: 'Histórico insuficiente para comparar.' };

  const limites = op.limites ?? LIMITES_PADRAO;
  const direcao = op.direcao ?? 'alta';
  const minimo = op.minimoAbsoluto ?? 0;
  const escore = escoreRobusto(ponto.v, est, modelo.piso);
  const diferenca = ponto.v - est.mediana;
  const magnitude = direcao === 'ambas' ? Math.abs(escore) : direcao === 'alta' ? escore : -escore;
  const diferencaNoLado = direcao === 'ambas' ? Math.abs(diferenca) : direcao === 'alta' ? diferenca : -diferenca;
  const nivel: NivelAnomalia = diferencaNoLado < minimo ? 'normal'
    : magnitude >= limites.critico ? 'critico'
    : magnitude >= limites.alto ? 'alto'
    : magnitude >= limites.atencao ? 'atencao' : 'normal';
  return {
    escore, nivel, esperado: est.mediana, base, amostras: est.n,
    motivo: `${ponto.v} contra ${Number(est.mediana.toFixed(1))} esperado (escore ${escore.toFixed(1)}, base ${base}, ${est.n} amostras)`,
  };
}

const ORDEM: readonly NivelAnomalia[] = ['normal', 'atencao', 'alto', 'critico'];
export const nivelAtingido = (a: Avaliacao, minimo: NivelAnomalia): boolean => ORDEM.indexOf(a.nivel) >= ORDEM.indexOf(minimo);

/** Só confirma o alerta se `k` das últimas `janela` avaliações atingiram o nível: corta o pico isolado. */
export function persistente(avaliacoes: readonly Avaliacao[], k: number, janela: number, minimo: NivelAnomalia = 'atencao'): boolean {
  return avaliacoes.slice(-janela).filter((a) => nivelAtingido(a, minimo)).length >= k;
}
