import { describe, expect, it } from 'vitest';
import { ConsolidadoInSchema, PLAYBOOK, areaDoPlaybook, areasDoPlaybook, mascararContaAws, ordenarTarefas, resumoDeTarefas, sugerirTestes, tarefaDoAchado, tarefaDoTeste, testePorId, type RegistroAchado } from '@seginfo/shared';

const DIA = 86_400_000;
const T0 = Date.parse('2026-12-05T12:00:00Z');
const reg = (p: Partial<RegistroAchado> = {}): RegistroAchado => ({
  chave: 'x|r1', severidade: 'alta', area: 'WAF', recurso: 'r1', titulo: 'Regra Allow por cabeçalho', status: 'aberto',
  primeiraVez: new Date(T0).toISOString(), ultimaVez: new Date(T0).toISOString(), corrigidoEm: null, reaberturas: 0,
  responsavel: null, ticket: null, aceitoAte: null, aceitoMotivo: null, ...p,
});

describe('playbook', () => {
  it('ids únicos, passos e critério preenchidos, nada de dado de cliente', () => {
    const ids = PLAYBOOK.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const x of PLAYBOOK) {
      expect(x.como.length, x.id).toBeGreaterThanOrEqual(2);
      expect(x.criterioSucesso.length, x.id).toBeGreaterThan(10);
      expect(x.deteccaoEsperada.length, x.id).toBeGreaterThan(10);
    }
    const texto = JSON.stringify(PLAYBOOK);
    expect(texto).not.toMatch(/\b\d{12}\b/); // número de conta
    expect(texto.replace(/0\.0\.0\.0\/0/g, '')).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/); // IPv4 (0.0.0.0/0 é só o "mundo todo")
  });
  it('testes com risco ativo-com-janela dizem isso no texto da tarefa', () => {
    const t = tarefaDoTeste(testePorId('lambda-url-sem-auth')!);
    expect(t.descricao).toContain('ativo-com-janela');
    expect(t.tipo).toBe('teste-red');
    expect(t.origemChave).toBe('playbook:lambda-url-sem-auth');
  });
  it('mapeia áreas dos achados e sempre inclui detecção', () => {
    expect(areaDoPlaybook('API Gateway')).toBe('apigw');
    expect(areaDoPlaybook('Detecção')).toBe('deteccao');
    expect(areaDoPlaybook('inexistente')).toBeNull();
    expect(areasDoPlaybook('dados')).toEqual(['s3', 'rds']);
    expect(areasDoPlaybook('Dev local')).toEqual(['dev-local']);
    expect(areasDoPlaybook('auditoria')).toEqual(['deteccao']);
    const ids = sugerirTestes(['WAF', 'Cognito']).map((x) => x.id);
    expect(ids).toContain('waf-bypass-cabecalho');
    expect(ids).toContain('cognito-spray');
    expect(ids).toContain('det-correlacao-wazuh');
    expect(ids).not.toContain('s3-publico');
    expect(sugerirTestes(['WAF'])[0].prioridade).toBe('critica');
  });
});

describe('tarefas', () => {
  it('tarefa do achado segue o SLA e não existe para corrigido ou aceito', () => {
    const t = tarefaDoAchado(reg({ severidade: 'critica' }))!;
    expect(t).toMatchObject({ tipo: 'correcao', prioridade: 'critica', origemChave: 'achado:x|r1', achadoChave: 'x|r1' });
    expect(Date.parse(t.prazo!)).toBe(T0 + 7 * DIA);
    expect(tarefaDoAchado(reg({ status: 'corrigido' }))).toBeNull();
    expect(tarefaDoAchado(reg({ status: 'risco-aceito' }))).toBeNull();
  });
  it('ordena: feitas por último, prazo mais próximo primeiro, depois prioridade', () => {
    const l = [
      { titulo: 'a', prioridade: 'baixa', status: 'a-fazer', prazo: null },
      { titulo: 'b', prioridade: 'alta', status: 'feita', prazo: new Date(T0).toISOString() },
      { titulo: 'c', prioridade: 'media', status: 'a-fazer', prazo: new Date(T0 + DIA).toISOString() },
      { titulo: 'd', prioridade: 'critica', status: 'a-fazer', prazo: null },
    ];
    expect(ordenarTarefas(l).map((x) => x.titulo)).toEqual(['c', 'd', 'a', 'b']);
  });
  it('resumo conta abertas, feitas e atrasadas por tipo', () => {
    const r = resumoDeTarefas([
      { tipo: 'correcao', status: 'a-fazer', prazo: new Date(T0 - DIA).toISOString() },
      { tipo: 'correcao', status: 'feita', prazo: new Date(T0 - DIA).toISOString() },
      { tipo: 'teste-red', status: 'em-andamento', prazo: null },
    ], T0);
    expect(r).toMatchObject({ total: 3, abertas: 2, feitas: 1, atrasadas: 1 });
    expect(r.porTipo).toMatchObject({ correcao: 2, 'teste-red': 1 });
  });
});

describe('importação consolidada', () => {
  it('aplica padrões e recusa dado inválido', () => {
    const ok = ConsolidadoInSchema.safeParse({ origem: 'pentest', achados: [{ id: 'a', severidade: 'alta', area: 'WAF', recurso: 'r', titulo: 't' }], tarefas: [{ titulo: 'x' }], documentos: [{ titulo: 'd', conteudo: '# oi' }] });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.achados[0]).toMatchObject({ status: 'aberto', nota: '', frameworks: [] });
      expect(ok.data.tarefas[0]).toMatchObject({ tipo: 'correcao', prioridade: 'media', status: 'a-fazer' });
      expect(ok.data.documentos[0].tipo).toBe('relatorio');
    }
    expect(ConsolidadoInSchema.safeParse({ origem: 'p', achados: [{ id: 'a', severidade: 'urgente', area: 'x', recurso: 'r', titulo: 't' }] }).success).toBe(false);
    expect(ConsolidadoInSchema.safeParse({ origem: '' }).success).toBe(false);
  });
  it('mascara número de conta nos textos', () => {
    expect(mascararContaAws('conta 123456789012 e arn:aws:iam::123456789012:root')).toBe('conta ********9012 e arn:aws:iam::********9012:root');
    expect(mascararContaAws('1234567890123')).toBe('1234567890123');
  });
});
