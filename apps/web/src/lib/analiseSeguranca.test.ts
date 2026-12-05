import { describe, expect, it } from 'vitest';
import {
  CADEIAS, achadosDoProwler, avaliarCadeias, compararVarreduras, indicadores, linhasPorCabecalho, mascaraPadrao, metasDeSeguranca, situacaoSla, tarefaDoAchado,
  type RegistroAchado,
} from '@seginfo/shared';
import { prepararParaFonte } from '@/services/achados';

const T0 = Date.parse('2026-12-03T00:00:00Z');
const DIA = 86_400_000;
const linha = (check: string, sev: string, nome: string, extra: Record<string, string> = {}) => ({
  STATUS: 'FAIL', CHECK_ID: check, SEVERITY: sev, RESOURCE_NAME: nome, CHECK_TITLE: `Titulo ${check}`, SERVICE_NAME: 's3', REGION: 'us-east-2',
  DESCRIPTION: 'desc', RISK: 'risco', REMEDIATION_RECOMMENDATION_TEXT: 'corrigir', TIMESTAMP: '2026-12-03T14:08:31Z', COMPLIANCE: 'CIS-1.4: 2.1 | NIST-800-53: AC-3', ...extra,
});
const reg = (chave: string, p: Partial<RegistroAchado> = {}): RegistroAchado => ({
  chave, severidade: 'alta', area: 'IAM', recurso: chave.split('|')[1] ?? 'r', titulo: chave, status: 'aberto', primeiraVez: new Date(T0).toISOString(), ultimaVez: new Date(T0).toISOString(),
  corrigidoEm: null, reaberturas: 0, responsavel: null, ticket: null, aceitoAte: null, aceitoMotivo: null, ...p,
});

describe('Prowler para achados', () => {
  it('só FAIL; crítico por recurso; alto até 6 por recurso; o resto agrupado; chave estável', () => {
    const l = [
      linha('s3_publico', 'critical', 'b1'), linha('s3_publico', 'critical', 'b2'),
      ...Array.from({ length: 7 }, (_, i) => linha('rds_cripto', 'high', `db${i}`)),
      linha('iam_mfa', 'high', 'u1'),
      linha('log_ret', 'medium', 'g1'), linha('log_ret', 'medium', 'g2'),
      { ...linha('ok', 'high', 'x'), STATUS: 'PASS' },
    ];
    const r = achadosDoProwler(l);
    const k = r.map((a) => `${a.id}|${a.recurso}`);
    expect(k).toEqual(['prowler:s3_publico|b1', 'prowler:s3_publico|b2', 'prowler:iam_mfa|u1', 'prowler:rds_cripto|conta inteira', 'prowler:log_ret|conta inteira']);
    expect(r.find((a) => a.id === 'prowler:rds_cripto')!.titulo).toBe('Titulo rds_cripto (7)');
    expect(r[0]).toMatchObject({ severidade: 'critica', area: 'S3' });
    expect(r[0].nota).toContain('Fonte: Prowler (03/12/2026), verificação s3_publico');
    expect(r[0].frameworks).toEqual(['T1530', 'CIS-1.4', 'NIST-800-53']);
  });
  it('mantém a granularidade de antes: a mesma falha não vira "nova" porque mudou o número de recursos', () => {
    const l = Array.from({ length: 7 }, (_, i) => linha('iam_x', 'high', `u${i}`));
    expect(achadosDoProwler(l, [{ chave: 'prowler:iam_x|u0' }])).toHaveLength(7);
    const poucos = [linha('iam_y', 'high', 'u1')];
    expect(achadosDoProwler(poucos, [{ chave: 'prowler:iam_y|conta inteira' }]).map((a) => a.recurso)).toEqual(['conta inteira']);
  });
  it('mascara o número da conta no recurso e usa o fim do UID quando falta o nome', () => {
    const r = achadosDoProwler([linha('c', 'critical', '', { RESOURCE_UID: 'arn:aws:iam::123456789012:user/compliance' })]);
    expect(r[0].recurso).toBe('compliance');
    expect(achadosDoProwler([linha('c', 'critical', 'conta-123456789012')])[0].recurso).toBe('conta-************');
  });
  it('lê a tabela pelo cabeçalho em maiúsculas', () => {
    expect(linhasPorCabecalho([['status', 'check_id'], ['FAIL', 'a']])).toEqual([{ STATUS: 'FAIL', CHECK_ID: 'a' }]);
  });
});

describe('preparar para a fonte e máscara', () => {
  it('põe o prefixo da fonte e mascara a conta sempre; a máscara de nome é opcional', () => {
    const [a] = prepararParaFonte([{ id: 'waf-x', severidade: 'alta', area: 'waf', recurso: 'arn:aws:wafv2::123456789012:acl/MinhaRegraLonga', titulo: 't' }], 'coleta', false);
    expect(a.id).toBe('coleta:waf-x');
    expect(a.recurso).toBe('arn:aws:wafv2::************:acl/MinhaRegraLonga');
    expect(prepararParaFonte([a], 'coleta', true)[0].id).toBe('coleta:waf-x');
    expect(prepararParaFonte([a], 'coleta', true)[0].recurso).toContain('***');
  });
  it('detecta a máscara já usada pela fonte', () => {
    expect(mascaraPadrao([{ chave: 'prowler:a|nome-real' }], 'prowler:')).toBe('sem-mascara');
    expect(mascaraPadrao([{ chave: 'coleta:a|mult***-1' }], 'coleta:')).toBe('mascarado');
    expect(mascaraPadrao([{ chave: 'doc:a|x' }], 'prowler:')).toBe('indefinido');
  });
});

describe('escopo, severidade manual e hipóteses', () => {
  it('varredura com prefixo só corrige achados da própria fonte', () => {
    const atuais = [reg('prowler:a|1'), reg('doc:b|2'), reg('coleta:c|3')];
    const { diff } = compararVarreduras(atuais, [], T0 + DIA, undefined, 'prowler:');
    expect(diff.corrigidos).toEqual(['prowler:a|1']);
  });
  it('severidade manual não é sobrescrita pela varredura', () => {
    const atuais = [reg('prowler:a|1', { severidade: 'alta', severidadeManual: true })];
    const { registros } = compararVarreduras(atuais, [{ id: 'prowler:a', recurso: '1', severidade: 'critica', area: 'Lambda', titulo: 't', evidencia: '', correcao: '' }], T0 + DIA, undefined, 'prowler:');
    expect(registros[0].severidade).toBe('alta');
  });
  it('descartado sai das contas e do prazo; a validar conta e vira tarefa de validação', () => {
    const regs = [reg('doc:a|1', { confianca: 'descartado', severidade: 'critica' }), reg('doc:b|2', { confianca: 'a-validar' })];
    const i = indicadores(regs, T0);
    expect(i.totalAbertos).toBe(1);
    expect(i.aValidar).toBe(1);
    expect(situacaoSla(regs[0], T0)).toBeNull();
    expect(tarefaDoAchado(regs[0])).toBeNull();
    expect(tarefaDoAchado(regs[1])).toMatchObject({ tipo: 'teste-red' });
    expect(tarefaDoAchado(regs[1])!.titulo).toMatch(/^Validar hipótese/);
  });
});

describe('cadeias de ataque', () => {
  it('cadeia viável quando todos os passos têm achado aberto; aponta o elo mais fraco', () => {
    const regs = [
      reg('x:1|a', { area: 'IAM', titulo: 'Usuário sem MFA' }), reg('x:2|b', { area: 'IAM', titulo: 'Usuário sem MFA (2)' }),
      reg('x:3|c', { area: 'IAM', titulo: 'Política com AdministratorAccess' }),
      reg('x:4|d', { area: 'Rede/EC2', titulo: 'VPC sem Flow Logs' }), reg('x:5|e', { area: 'Logs', titulo: 'Retenção de logs curta' }),
    ];
    const c = avaliarCadeias(regs).find((x) => x.cadeia.id === 'credencial-admin-evasao')!;
    expect(c.viavel).toBe(true);
    expect(c.eloMaisFraco).toBe(1);
    expect(c.severidadeMax).toBe('alta');
  });
  it('achado corrigido ou descartado não sustenta a cadeia', () => {
    const regs = [reg('x:1|a', { titulo: 'Usuário sem MFA', status: 'corrigido' }), reg('x:2|b', { titulo: 'AdministratorAccess', confianca: 'descartado' })];
    const c = avaliarCadeias(regs).find((x) => x.cadeia.id === 'credencial-admin-evasao')!;
    expect(c.viavel).toBe(false);
    expect(c.passosComAchado).toBe(0);
  });
  it('catálogo genérico: sem conta, IP nem nome de cliente ou fornecedor', () => {
    const txt = JSON.stringify(CADEIAS).toLowerCase();
    expect(txt).not.toMatch(/\b\d{12}\b|\b\d{1,3}(\.\d{1,3}){3}\b|ether|fireblocks|dexkey|cryptobrokers|criptomate|yativo/);
    expect(new Set(CADEIAS.map((c) => c.id)).size).toBe(CADEIAS.length);
    for (const c of CADEIAS) expect(c.passos.length, c.id).toBeGreaterThanOrEqual(3);
  });
});

describe('metas', () => {
  it('críticos zero, altas pela metade e hipóteses validadas, com prazo a partir da base', () => {
    const regs = [
      reg('a|1', { severidade: 'critica' }), reg('a|2'), reg('a|3'), reg('a|4', { status: 'corrigido', corrigidoEm: new Date(T0 + DIA).toISOString() }),
      reg('a|5', { confianca: 'a-validar', titulo: 'Usuário sem MFA' }),
    ];
    const m = Object.fromEntries(metasDeSeguranca(regs, T0 + 2 * DIA).map((x) => [x.id, x]));
    expect(m.criticas).toMatchObject({ atual: 1, alvo: 0, atingida: false, prazo: new Date(T0 + 30 * DIA).toISOString() });
    expect(m.altas).toMatchObject({ atual: 3, alvo: 2, atingida: false });
    expect(m.hipoteses).toMatchObject({ atual: 1, atingida: false });
    expect(m.mfa.atual).toBe(1);
    expect(m.borda).toMatchObject({ atual: 0, atingida: true });
  });
  it('sem achados não quebra', () => {
    expect(metasDeSeguranca([], T0).every((x) => x.atual === 0)).toBe(true);
  });
});
