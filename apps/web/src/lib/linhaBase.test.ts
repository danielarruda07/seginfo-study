import { describe, expect, it } from 'vitest';
import {
  avaliar, calibrarLimite, chaveSazonal, construirBaseline, estatisticas, persistente, quantil, type PontoSerie,
} from '@seginfo/shared';

const HORA = 3_600_000;
const INICIO = Date.UTC(2026, 9, 5, 3); // meia-noite em Brasília
let semente = 42;
const aleatorio = () => (semente = (semente * 1664525 + 1013904223) % 4294967296) / 4294967296;
const fimDeSemana = (t: number) => ['0', '6'].includes(chaveSazonal(t).split('-')[0]);

/** 28 dias de contagem por hora: ritmo diário, fim de semana mais baixo e um pouco de ruído. */
function historico(): PontoSerie[] {
  semente = 42;
  return Array.from({ length: 28 * 24 }, (_, i) => {
    const t = INICIO + i * HORA;
    const hora = (i % 24);
    const ritmo = 100 + 200 * Math.max(0, Math.sin(((hora - 6) / 24) * 2 * Math.PI)); // pico no meio do dia
    return { t, v: Math.round(ritmo * (fimDeSemana(t) ? 0.4 : 1) + (aleatorio() - 0.5) * 20) };
  });
}
const proximo = (dias: number, horaLocal: number) => INICIO + (28 + dias) * 24 * HORA + horaLocal * HORA;

describe('quantis e estatísticas', () => {
  it('quantil interpola', () => {
    expect(quantil([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(quantil([1, 2, 3, 4, 5], 0.95)).toBeCloseTo(4.8);
    expect(quantil([], 0.5)).toBe(0);
  });
  it('mediana e MAD ignoram um valor absurdo', () => {
    const e = estatisticas([10, 10, 10, 10, 1000]);
    expect(e.mediana).toBe(10);
    expect(e.mad).toBe(0);
    expect(e.media).toBeGreaterThan(100); // a média é enganada, a mediana não
  });
  it('calibra um limite a partir do histórico', () => {
    expect(calibrarLimite([1, 2, 3, 4, 100], 1, 1.5)).toBe(150);
  });
});

describe('baseline sazonal', () => {
  const modelo = construirBaseline(historico());

  it('um valor típico do horário é normal', () => {
    const t = proximo(0, 12);
    const esperado = modelo.sazonal[chaveSazonal(t)].mediana;
    expect(avaliar({ t, v: esperado }, modelo).nivel).toBe('normal');
  });

  it('um pico muito acima é crítico', () => {
    const t = proximo(0, 12);
    const a = avaliar({ t, v: modelo.sazonal[chaveSazonal(t)].mediana * 5 }, modelo);
    expect(a.nivel).toBe('critico');
    expect(a.base).toBe('sazonal');
  });

  it('o mesmo valor é normal em dia útil e anormal no fim de semana', () => {
    const util = Array.from({ length: 7 }, (_, d) => proximo(d, 12)).find((t) => !fimDeSemana(t)) as number;
    const folga = Array.from({ length: 7 }, (_, d) => proximo(d, 12)).find((t) => fimDeSemana(t)) as number;
    const valorDeDiaUtil = modelo.sazonal[chaveSazonal(util)].mediana;
    expect(avaliar({ t: util, v: valorDeDiaUtil }, modelo).nivel).toBe('normal');
    expect(['alto', 'critico']).toContain(avaliar({ t: folga, v: valorDeDiaUtil }, modelo).nivel);
  });

  it('queda só importa quando a direção pedida inclui a queda', () => {
    const t = proximo(0, 12);
    expect(avaliar({ t, v: 0 }, modelo).nivel).toBe('normal');
    expect(avaliar({ t, v: 0 }, modelo, { direcao: 'baixa' }).nivel).toBe('critico');
  });
});

describe('séries quase sempre zero e histórico curto', () => {
  const zeros: PontoSerie[] = Array.from({ length: 28 * 24 }, (_, i) => ({ t: INICIO + i * HORA, v: 0 }));
  const modelo = construirBaseline(zeros);

  it('0 para 2 não alarma com mínimo absoluto; 0 para 40 sim', () => {
    expect(avaliar({ t: proximo(0, 3), v: 2 }, modelo, { minimoAbsoluto: 5 }).nivel).toBe('normal');
    expect(avaliar({ t: proximo(0, 3), v: 40 }, modelo, { minimoAbsoluto: 5 }).nivel).toBe('critico');
  });

  it('sem histórico suficiente não inventa anomalia', () => {
    const curto = construirBaseline(zeros.slice(0, 3));
    const a = avaliar({ t: proximo(0, 3), v: 999 }, curto);
    expect(a.base).toBe('sem-historico');
    expect(a.nivel).toBe('normal');
  });
});

describe('janelas excluídas e persistência', () => {
  it('ignora no treino a janela do ataque', () => {
    const h = historico();
    const ataque: [number, number] = [INICIO + 5 * 24 * HORA, INICIO + 8 * 24 * HORA - 1]; // 3 dias = 72 pontos
    expect(construirBaseline(h, { excluir: [ataque] }).global.n).toBe(h.length - 72);
  });

  it('só confirma com k de n avaliações altas', () => {
    const modelo = construirBaseline(historico());
    const t = (h: number) => proximo(0, h);
    const alto = (h: number) => avaliar({ t: t(h), v: modelo.sazonal[chaveSazonal(t(h))].mediana * 5 }, modelo);
    const normal = (h: number) => avaliar({ t: t(h), v: modelo.sazonal[chaveSazonal(t(h))].mediana }, modelo);
    expect(persistente([alto(10), normal(11), normal(12)], 2, 3)).toBe(false);
    expect(persistente([alto(10), alto(11), normal(12)], 2, 3)).toBe(true);
  });
});
