import { describe, expect, it } from 'vitest';
import { relatorioDeAchados, mascararAchado, mascararRecurso, ACEITE_MAX_DIAS, SLA_DIAS, aceitarRisco, chaveAchado, compararVarreduras, expirarAceites, indicadores, iniciarTratamento, meuDia, pontoDeEvolucao, situacaoSla, type AchadoAws, type RegistroAchado } from '@seginfo/shared';

const DIA = 86_400_000;
const T0 = Date.parse('2026-11-01T12:00:00Z');
const ach = (id: string, recurso: string, severidade: AchadoAws['severidade'] = 'alta'): AchadoAws => ({ id, severidade, area: 'WAF', recurso, titulo: `T ${id}`, evidencia: 'e', correcao: 'c' });
const k = (id: string, recurso: string) => chaveAchado({ id, recurso });

describe('comparação de varreduras', () => {
  it('achado novo vira aberto; repetido é persistente; sumido vira corrigido', () => {
    const v1 = compararVarreduras([], [ach('A', 'r1'), ach('B', 'r2')], T0);
    expect(v1.diff.novos).toEqual([k('A', 'r1'), k('B', 'r2')]);
    expect(v1.registros.every((r) => r.status === 'aberto' && r.primeiraVez === new Date(T0).toISOString())).toBe(true);

    const v2 = compararVarreduras(v1.registros, [ach('A', 'r1')], T0 + 7 * DIA);
    expect(v2.diff.persistentes).toEqual([k('A', 'r1')]);
    expect(v2.diff.corrigidos).toEqual([k('B', 'r2')]);
    const b = v2.registros.find((r) => r.chave === k('B', 'r2'))!;
    expect(b.status).toBe('corrigido');
    expect(b.corrigidoEm).toBe(new Date(T0 + 7 * DIA).toISOString());
  });
  it('mesma regra em recursos diferentes são achados diferentes; duplicata na mesma varredura conta uma vez', () => {
    const v = compararVarreduras([], [ach('A', 'r1'), ach('A', 'r2'), ach('A', 'r1')], T0);
    expect(v.registros).toHaveLength(2);
  });
  it('corrigido que volta é reaberto e conta a reabertura', () => {
    const v1 = compararVarreduras([], [ach('A', 'r1')], T0);
    const v2 = compararVarreduras(v1.registros, [], T0 + DIA);
    const v3 = compararVarreduras(v2.registros, [ach('A', 'r1')], T0 + 2 * DIA);
    expect(v3.diff.reabertos).toEqual([k('A', 'r1')]);
    expect(v3.registros[0]).toMatchObject({ status: 'aberto', reaberturas: 1, corrigidoEm: null, primeiraVez: new Date(T0).toISOString() });
  });
  it('em andamento que some vira corrigido; risco aceito não muda por varredura', () => {
    const v1 = compararVarreduras([], [ach('A', 'r1'), ach('B', 'r2')], T0);
    const [a, b] = v1.registros;
    const em = iniciarTratamento(a, 'ana', 'SEC-1').registro!;
    const ac = aceitarRisco(b, T0 + 30 * DIA, 'legado', T0).registro!;
    const v2 = compararVarreduras([em, ac], [], T0 + DIA);
    expect(v2.registros.find((r) => r.chave === a.chave)!.status).toBe('corrigido');
    expect(v2.registros.find((r) => r.chave === b.chave)!.status).toBe('risco-aceito');
  });
});

describe('relatório de acompanhamento', () => {
  it('separa fora do prazo, em aberto, corrigidos e aceitos, sem evidência', () => {
    let regs = compararVarreduras([], [ach('V', 'r1'), ach('N', 'r2', 'baixa'), ach('C', 'r3'), ach('R', 'r4')], T0).registros;
    regs = regs.map((r) => (r.chave === k('V', 'r1') ? { ...r, primeiraVez: new Date(T0 - 40 * DIA).toISOString() } : r));
    regs = compararVarreduras(regs, [ach('V', 'r1'), ach('N', 'r2', 'baixa'), ach('R', 'r4')], T0 + DIA).registros; // C corrigido
    const r4 = regs.find((r) => r.chave === k('R', 'r4'))!;
    regs = regs.map((r) => (r === r4 ? aceitarRisco(r, T0 + 30 * DIA, 'legado', T0 + DIA).registro! : r));
    const rel = relatorioDeAchados(regs, T0 + DIA, [pontoDeEvolucao(regs, T0 + DIA)]);
    const titulos = rel.secoes.map((s) => s.titulo);
    expect(titulos).toEqual(['Situação', 'Fora do prazo (1)', 'Em aberto, dentro do prazo (1)', 'Corrigidos (1)', 'Riscos aceitos (1)', 'Evolução']);
    expect(rel.secoes[1].itens![0].detalhe).toContain('de atraso');
    expect(rel.secoes[4].tabela!.linhas[0]).toContain('legado');
    expect(rel.confidencial).toBe(true);
    expect(rel.resumo).toMatchObject({ alta: 1, baixa: 1 });
    expect(relatorioDeAchados([], T0).secoes.map((s) => s.titulo)).not.toContain('Evolução');
  });
});

describe('máscara de recurso', () => {
  it('esconde o miolo de nomes longos e o número da conta, e é determinística', () => {
    expect(mascararRecurso('multitenant-instance-1')).toBe('mult***-1');
    expect(mascararRecurso('arn:aws:wafv2:us-east-2:123456789012:regional/webacl/WAF_BASIC_PROD/abc')).toBe('arn:aws:wafv2:us-east-2:********9012:regional/webacl/WAF_***OD/abc');
    expect(mascararRecurso('curto')).toBe('curto');
    expect(mascararRecurso('multitenant-instance-1')).toBe(mascararRecurso('multitenant-instance-1'));
  });
  it('mascara também as menções no título', () => {
    const r = mascararAchado({ recurso: 'multitenant-instance-1', titulo: 'RDS multitenant-instance-1 sem criptografia' });
    expect(r).toEqual({ recurso: 'mult***-1', titulo: 'RDS mult***-1 sem criptografia' });
  });
});

describe('varredura parcial', () => {
  it('só corrige o que está nas áreas cobertas', () => {
    const waf = { ...ach('A', 'r1'), area: 'WAF' };
    const rds = { ...ach('B', 'r2'), area: 'RDS' };
    const v1 = compararVarreduras([], [waf, rds], T0);
    const v2 = compararVarreduras(v1.registros, [], T0 + DIA, ['WAF']);
    expect(v2.diff.corrigidos).toEqual([waf].map((a) => k(a.id, a.recurso)));
    expect(v2.registros.find((r) => r.area === 'RDS')!.status).toBe('aberto');
    expect(compararVarreduras(v1.registros, [], T0 + DIA).diff.corrigidos).toHaveLength(2);
  });
});

describe('transições e aceite de risco', () => {
  const base = (): RegistroAchado => compararVarreduras([], [ach('A', 'r1')], T0).registros[0];
  it('iniciar tratamento guarda responsável e referência do chamado', () => {
    expect(iniciarTratamento(base(), ' ana ', 'SEC-9').registro).toMatchObject({ status: 'em-andamento', responsavel: 'ana', ticket: 'SEC-9' });
    expect(iniciarTratamento({ ...base(), status: 'corrigido' }, null, null).ok).toBe(false);
  });
  it('aceite exige motivo, prazo futuro e no máximo 180 dias', () => {
    expect(aceitarRisco(base(), T0 + DIA, '  ', T0).ok).toBe(false);
    expect(aceitarRisco(base(), T0 - DIA, 'x', T0).ok).toBe(false);
    expect(aceitarRisco(base(), T0 + (ACEITE_MAX_DIAS + 1) * DIA, 'x', T0).ok).toBe(false);
    expect(aceitarRisco({ ...base(), status: 'corrigido' }, T0 + DIA, 'x', T0).ok).toBe(false);
    expect(aceitarRisco(base(), T0 + ACEITE_MAX_DIAS * DIA, 'x', T0).ok).toBe(true);
  });
  it('aceite vencido volta a aberto', () => {
    const ac = aceitarRisco(base(), T0 + 10 * DIA, 'legado', T0).registro!;
    expect(expirarAceites([ac], T0 + 5 * DIA)[0].status).toBe('risco-aceito');
    expect(expirarAceites([ac], T0 + 10 * DIA)[0]).toMatchObject({ status: 'aberto', aceitoAte: null });
  });
});

describe('prazo (SLA)', () => {
  it('conta da primeira vez, por severidade, e some quando corrigido ou aceito', () => {
    const r = compararVarreduras([], [ach('A', 'r1', 'critica')], T0).registros[0];
    expect(situacaoSla(r, T0)).toMatchObject({ diasRestantes: SLA_DIAS.critica, vencido: false });
    expect(situacaoSla(r, T0 + 8 * DIA)).toMatchObject({ vencido: true });
    expect(situacaoSla({ ...r, status: 'corrigido' }, T0)).toBeNull();
    expect(situacaoSla({ ...r, status: 'risco-aceito' }, T0)).toBeNull();
  });
});

describe('indicadores', () => {
  it('conta abertos, vencidos, MTTR, reabertura e pontuação', () => {
    let regs = compararVarreduras([], [ach('C', 'r1', 'critica'), ach('H', 'r2', 'alta'), ach('M', 'r3', 'media')], T0).registros;
    regs = compararVarreduras(regs, [ach('C', 'r1', 'critica'), ach('H', 'r2', 'alta')], T0 + 10 * DIA).registros; // M corrigido em 10 dias
    const i = indicadores(regs, T0 + 10 * DIA);
    expect(i.abertosPorSeveridade).toEqual({ critica: 1, alta: 1, media: 0, baixa: 0 });
    expect(i.totalAbertos).toBe(2);
    expect(i.vencidos).toBe(1); // crítico passou de 7 dias
    expect(i.mttrDias.media).toBe(10);
    expect(i.mttrDias.alta).toBeNull();
    expect(i.taxaReabertura).toBe(0);
    expect(i.pontuacao).toBe(100 - (10 * 2 + 5)); // crítico vencido dobra
  });
  it('taxa de reabertura e pontuação nunca ficam negativas', () => {
    let regs = compararVarreduras([], [ach('A', 'r1')], T0).registros;
    regs = compararVarreduras(regs, [], T0 + DIA).registros;
    regs = compararVarreduras(regs, [ach('A', 'r1')], T0 + 2 * DIA).registros;
    expect(indicadores(regs, T0 + 2 * DIA).taxaReabertura).toBe(1);
    const muitos = Array.from({ length: 40 }, (_, n) => ach('X', `r${n}`, 'critica'));
    expect(indicadores(compararVarreduras([], muitos, T0).registros, T0 + 30 * DIA).pontuacao).toBe(0);
    expect(indicadores([], T0)).toMatchObject({ pontuacao: 100, taxaReabertura: null, totalAbertos: 0 });
  });
  it('ponto de evolução resume a varredura', () => {
    const regs = compararVarreduras([], [ach('A', 'r1')], T0).registros;
    expect(pontoDeEvolucao(regs, T0)).toMatchObject({ abertos: { alta: 1 }, vencidos: 0, pontuacao: 95 });
  });
});

describe('Meu dia', () => {
  it('ordena vencido, reaberto, vence em 7 dias, e sem dono crítico/alto; limita a lista', () => {
    let regs = compararVarreduras([], [ach('V', 'r1', 'alta'), ach('R', 'r2', 'media'), ach('S', 'r3', 'media'), ach('N', 'r4', 'alta'), ach('B', 'r5', 'baixa')], T0).registros;
    regs = regs.map((r) => (r.chave === k('V', 'r1') ? { ...r, primeiraVez: new Date(T0 - 40 * DIA).toISOString() } : r)); // alta há 40 dias: vencido
    regs = regs.map((r) => (r.chave === k('S', 'r3') ? { ...r, primeiraVez: new Date(T0 - 85 * DIA).toISOString() } : r)); // média, vence em 5 dias
    regs = regs.map((r) => (r.chave === k('R', 'r2') ? { ...r, reaberturas: 1 } : r));
    const fila = meuDia(regs, T0);
    expect(fila.map((i) => [i.chave, i.motivo])).toEqual([
      [k('V', 'r1'), 'vencido'],
      [k('R', 'r2'), 'reaberto'],
      [k('S', 'r3'), 'vence-em-7-dias'],
      [k('N', 'r4'), 'sem-responsavel'],
    ]);
    expect(meuDia(regs, T0, 2)).toHaveLength(2);
  });
  it('achado com responsável e longe do prazo não entra; corrigido e aceito não entram', () => {
    const [r] = compararVarreduras([], [ach('A', 'r1', 'alta')], T0).registros;
    expect(meuDia([{ ...r, responsavel: 'ana' }], T0)).toEqual([]);
    expect(meuDia([{ ...r, status: 'corrigido' }, { ...r, chave: 'z', status: 'risco-aceito' }], T0)).toEqual([]);
  });
});
