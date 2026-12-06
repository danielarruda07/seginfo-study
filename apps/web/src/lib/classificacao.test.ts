import { describe, expect, it } from 'vitest';
import {
  CATEGORIAS_ALERTA, categoriaAlertaPorId, categoriaDoAlerta, classificar, criticidadeDoAlerta, frenteDaTarefa, prioridadeDoNivel, relatorioDeMitigacao,
  type Atividade, type RegistroAchado, type TarefaRelatorio,
} from '@seginfo/shared';
import { extrairConsolidado } from '@/services/seguranca';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const DIA = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const reg = (chave: string, p: Partial<RegistroAchado> = {}): RegistroAchado => ({
  chave, severidade: 'alta', area: 'IAM', recurso: 'r', titulo: chave, status: 'aberto', primeiraVez: iso(T0), ultimaVez: iso(T0),
  corrigidoEm: null, reaberturas: 0, responsavel: null, ticket: null, aceitoAte: null, aceitoMotivo: null, ...p,
});
const tarefa = (titulo: string, p: Partial<TarefaRelatorio> = {}): TarefaRelatorio => ({
  titulo, tipo: 'correcao', prioridade: 'alta', status: 'a-fazer', responsavel: null, prazo: null, concluidoEm: null, achadoChave: null, ...p,
});

describe('classificar achados e tarefas', () => {
  it('usa a área como ponto de partida', () => {
    expect(classificar({ area: 'IAM', titulo: 'Usuário sem MFA' })).toMatchObject({ frente: 'identidade', plataforma: 'aws', assunto: 'Contas, MFA e chaves' });
    expect(classificar({ area: 'Detecção e logs', titulo: 'CloudTrail sem validação' })).toMatchObject({ frente: 'secops', assunto: 'Logs e detecção' });
    expect(classificar({ area: 'S3', titulo: 'Bucket sem versionamento' })).toMatchObject({ frente: 'devops', plataforma: 'aws' });
    expect(classificar({ area: 'Webhooks', titulo: 'Listener sem autenticação' })).toMatchObject({ frente: 'appops', assunto: 'Webhooks' });
  });

  it('palavras do título refinam assunto e plataforma', () => {
    expect(classificar({ area: 'Lambda', titulo: 'Segredo hardcoded na variável de ambiente' }).assunto).toBe('Segredos e tokens');
    expect(classificar({ area: 'Rede/EC2', titulo: 'Porta 22 aberta no gateway da VPN' }).plataforma).toBe('rede-vpn');
    expect(classificar({ area: 'IAM', titulo: 'Papel OIDC do GitHub sem condição de branch' })).toMatchObject({ frente: 'devops', plataforma: 'github' });
  });

  it('sem área conhecida decide pelas palavras e nunca falha', () => {
    expect(classificar({ titulo: 'Criar alerta no Wazuh para troca de senha' }).frente).toBe('identidade');
    expect(classificar({ titulo: 'Definir política de aviso prévio com o RH' }).frente).toBe('governanca');
    expect(classificar({ titulo: 'xyz' })).toEqual({ frente: 'secops', plataforma: 'outros', assunto: 'Outros' });
  });

  it('tarefa herda a frente do achado ligado', () => {
    const porChave = new Map([['k1', 'appops' as const]]);
    expect(frenteDaTarefa({ titulo: 'Corrigir MFA', achadoChave: 'k1' }, porChave)).toBe('appops');
    expect(frenteDaTarefa({ titulo: 'Corrigir MFA', achadoChave: null }, porChave)).toBe('identidade');
  });
});

describe('categorias dos alertas do Wazuh', () => {
  it('faixa da regra local vence a palavra', () => {
    expect(categoriaDoAlerta({ regra: '100805', descricao: 'qualquer coisa' }).id).toBe('resposta-ativa');
    expect(categoriaDoAlerta({ regra: 100681, descricao: 'cognito' }).id).toBe('login-massa');
    expect(categoriaDoAlerta({ regra: '100650' }).id).toBe('login-contas');
    expect(categoriaDoAlerta({ regra: '100705' }).id).toBe('waf');
    expect(categoriaDoAlerta({ regra: '100520' }).id).toBe('aws-conta');
  });

  it('regras padrão caem pela descrição; o resto vai para outros', () => {
    expect(categoriaDoAlerta({ regra: '5710', descricao: 'sshd: Attempt to login using a non-existent user' }).id).toBe('acesso-remoto');
    expect(categoriaDoAlerta({ regra: '550', descricao: 'Integrity checksum changed.' }).id).toBe('integridade');
    expect(categoriaDoAlerta({ regra: '23505', descricao: 'CVE-2026-0001 affects openssl' }).id).toBe('vulnerabilidade');
    expect(categoriaDoAlerta({ regra: '1', descricao: 'algo sem palavra' }).id).toBe('outros');
    expect(categoriaDoAlerta({}).id).toBe('outros');
  });

  it('catálogo genérico: ids únicos, sem IP ou domínio', () => {
    const ids = CATEGORIAS_ALERTA.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(categoriaAlertaPorId('waf')?.rotulo).toBe('WAF e borda');
    const txt = JSON.stringify(CATEGORIAS_ALERTA);
    expect(txt).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(txt).not.toMatch(/\.(com|local|internal)\b/);
  });

  it('prioridade pela severidade do nível', () => {
    expect([prioridadeDoNivel(13), prioridadeDoNivel('10'), prioridadeDoNivel(7), prioridadeDoNivel(3)]).toEqual(['critica', 'alta', 'media', 'baixa']);
  });
});

describe('criticidade revista dos alertas', () => {
  it('rota sensível com 200 para IP externo sobe para alta; IP interno, média', () => {
    const det = { regra: '100625', nivel: 5, descricao: 'Rota acessada', rota: '/admin/fees/revenue', status: 200 };
    expect(criticidadeDoAlerta(det, { ipOrigem: '203.0.113.7' })).toMatchObject({ nivel: 'alta', base: 'baixa' });
    expect(criticidadeDoAlerta(det, { ipOrigem: '10.0.0.5' }).nivel).toBe('media');
    expect(criticidadeDoAlerta({ ...det, status: 403 }, { ipOrigem: '203.0.113.7' }).nivel).toBe('baixa');
  });
  it('spray, fraude, resposta ativa e desligamento de log', () => {
    expect(criticidadeDoAlerta({ regra: '100681', nivel: 6 }).nivel).toBe('alta');
    expect(criticidadeDoAlerta({ regra: '100681', nivel: 6 }, { acao: 'login_ok' }).nivel).toBe('critica');
    expect(criticidadeDoAlerta({ regra: '100605', nivel: 4 }).nivel).toBe('alta');
    expect(criticidadeDoAlerta({ regra: '100801', nivel: 3 }).nivel).toBe('alta');
    expect(criticidadeDoAlerta({ regra: '100510', nivel: 5, descricao: 'CloudTrail StopLogging' }).nivel).toBe('critica');
  });
  it('regras de falha conhecida (101000-101499) viram categoria própria e no mínimo alta', () => {
    expect(categoriaDoAlerta({ regra: '101205', descricao: 'WAF' }).id).toBe('falha-conhecida');
    expect(categoriaDoAlerta({ regra: '101500' }).id).not.toBe('falha-conhecida');
    expect(criticidadeDoAlerta({ regra: '101310', nivel: 7 }).nivel).toBe('alta');
    expect(criticidadeDoAlerta({ regra: '101101', nivel: 13 }).nivel).toBe('critica');
  });
  it('nunca rebaixa o nível do Wazuh e explica cada aumento', () => {
    const r = criticidadeDoAlerta({ regra: '100705', nivel: 13, decisao: 'bloqueado' });
    expect(r).toEqual({ nivel: 'critica', base: 'critica', motivos: [] });
    const v = criticidadeDoAlerta({ regra: '1', nivel: 3, agrupados: 40 });
    expect(v.nivel).toBe('media');
    expect(v.motivos[0]).toMatch(/40 eventos/);
  });
});

describe('relatório de mitigação', () => {
  const desde = T0;
  const ate = T0 + 30 * DIA;
  const achados = [
    reg('a1', { severidade: 'critica', status: 'corrigido', corrigidoEm: iso(T0 + 5 * DIA) }),
    reg('a2', { status: 'corrigido', corrigidoEm: iso(T0 - 5 * DIA) }),
    reg('a3', { area: 'Webhooks', titulo: 'Webhook sem assinatura' }),
  ];
  const tarefas = [
    tarefa('Remover admin', { status: 'feita', concluidoEm: iso(T0 + 2 * DIA), achadoChave: 'a1' }),
    tarefa('Antiga', { status: 'feita', concluidoEm: iso(T0 - 2 * DIA) }),
    tarefa('Assinar webhooks', { status: 'em-andamento', achadoChave: 'a3' }),
  ];
  const atividades: Atividade[] = [
    { quando: iso(T0 + DIA), alvo: 'achado', titulo: 'a3', acao: 'confiança', de: 'A validar', para: 'Confirmado', detalhe: 'teste' },
    { quando: iso(T0 - DIA), alvo: 'tarefa', titulo: 'fora', acao: 'criada' },
  ];
  const r = relatorioDeMitigacao({ achados, tarefas, atividades, evolucao: [], desde, ate });
  const secao = (prefixo: string) => r.secoes.find((s) => s.titulo.startsWith(prefixo));

  it('conta só o que aconteceu no período', () => {
    expect(secao('Corrigidos no período')?.titulo).toBe('Corrigidos no período (1)');
    expect(secao('Tarefas concluídas')?.titulo).toBe('Tarefas concluídas (1)');
    expect(secao('Hipóteses resolvidas')?.titulo).toBe('Hipóteses resolvidas (1)');
    expect(secao('Registro de atividades')?.titulo).toBe('Registro de atividades (1)');
    expect(r.confidencial).toBe(true);
  });

  it('situação por frente usa a classificação', () => {
    const linhas = secao('Situação por frente')?.tabela?.linhas ?? [];
    const appops = linhas.find((l) => l[0] === 'AppOps');
    expect(appops?.[2]).toBe(1); // um alto aberto (a3)
    const ident = linhas.find((l) => l[0] === 'Identidade e acesso');
    expect(ident?.[5]).toBe(1); // a1 corrigido no período
    expect(ident?.[6]).toBe(1); // tarefa feita ligada a a1
  });
});

describe('backup do módulo', () => {
  it('o importador aceita o backup decifrado e o consolidado puro', () => {
    const consolidado = { origem: 'x', achados: [] };
    expect(extrairConsolidado({ formato: 'seginfo-achados-v1', consolidado, extras: {} })).toBe(consolidado);
    expect(extrairConsolidado(consolidado)).toBe(consolidado);
  });
});
