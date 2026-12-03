import { describe, expect, it } from 'vitest';
import { avaliarBfla, montarCorpoInjetado, respostaRefleteInjecao, avaliarMassAssignment } from './apiTestsEscrita.js';

describe('avaliarBfla', () => {
  it('acusa BFLA quando o método executa (2xx)', () => {
    const a = avaliarBfla('DELETE', 200);
    expect(a.some((x) => x.id === 'bfla-executou' && x.severidade === 'alta')).toBe(true);
  });
  it('considera negado quando 403', () => {
    expect(avaliarBfla('PUT', 403).some((x) => x.id === 'bfla-negado')).toBe(true);
  });
  it('fica inconclusivo em 404/405', () => {
    expect(avaliarBfla('PATCH', 404).some((x) => x.id === 'bfla-inconclusivo')).toBe(true);
  });
});

describe('montarCorpoInjetado', () => {
  it('injeta campos sobre um objeto JSON, convertendo bool/número', () => {
    const r = montarCorpoInjetado('{"nome":"a"}', [{ nome: 'role', valor: 'admin' }, { nome: 'isAdmin', valor: 'true' }, { nome: 'nivel', valor: '9' }]);
    expect(r.erro).toBeUndefined();
    const o = JSON.parse(r.corpo!);
    expect(o).toEqual({ nome: 'a', role: 'admin', isAdmin: true, nivel: 9 });
    expect(r.injetados).toHaveLength(3);
  });
  it('começa do zero quando o corpo base é vazio', () => {
    const r = montarCorpoInjetado('', [{ nome: 'isAdmin', valor: 'true' }]);
    expect(JSON.parse(r.corpo!)).toEqual({ isAdmin: true });
  });
  it('recusa corpo base que não é objeto JSON', () => {
    expect(montarCorpoInjetado('[1,2]', [{ nome: 'x', valor: '1' }]).erro).toBeTruthy();
    expect(montarCorpoInjetado('nao-json', [{ nome: 'x', valor: '1' }]).erro).toBeTruthy();
  });
});

describe('respostaRefleteInjecao', () => {
  it('detecta campo string e booleano refletidos', () => {
    const resp = '{"id":5,"nome":"a","role":"admin","isAdmin":true}';
    const r = respostaRefleteInjecao(resp, [{ nome: 'role', valor: 'admin' }, { nome: 'isAdmin', valor: 'true' }]);
    expect(r).toContain('role');
    expect(r).toContain('isAdmin');
  });
  it('não marca o que não voltou', () => {
    const r = respostaRefleteInjecao('{"id":5,"nome":"a"}', [{ nome: 'role', valor: 'admin' }]);
    expect(r).toHaveLength(0);
  });
  it('não quebra com resposta não-JSON', () => {
    expect(respostaRefleteInjecao('<html>', [{ nome: 'role', valor: 'admin' }])).toHaveLength(0);
  });
});

describe('avaliarMassAssignment', () => {
  it('acusa mass assignment quando 2xx e reflete campo', () => {
    expect(avaliarMassAssignment(201, ['role']).some((x) => x.id === 'mass-assignment' && x.severidade === 'alta')).toBe(true);
  });
  it('marca aceito-a-confirmar quando 2xx sem reflexo', () => {
    expect(avaliarMassAssignment(200, []).some((x) => x.id === 'mass-assignment-aceito')).toBe(true);
  });
  it('considera negado quando não-2xx', () => {
    expect(avaliarMassAssignment(403, []).some((x) => x.id === 'mass-assignment-negado')).toBe(true);
  });
});
