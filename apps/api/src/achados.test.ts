import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

type Linha = Record<string, any>;
const mem = vi.hoisted(() => ({ achados: new Map<string, Record<string, any>>(), pontos: [] as Record<string, any>[], n: 0 }));

vi.mock('./db.js', () => {
  const achadoRemediacao = {
    findMany: async ({ where }: any) => [...mem.achados.values()].filter((l) => l.usuarioId === where.usuarioId),
    findFirst: async ({ where }: any) => [...mem.achados.values()].find((l) => l.id === where.id && l.usuarioId === where.usuarioId) ?? null,
    upsert: async ({ where, create, update }: any) => {
      const k = `${where.usuarioId_chave.usuarioId}|${where.usuarioId_chave.chave}`;
      const atual = mem.achados.get(k);
      mem.achados.set(k, atual ? { ...atual, ...update } : { id: `id${++mem.n}`, ...create });
    },
    updateMany: async ({ where, data }: any) => {
      for (const [k, l] of mem.achados) if (l.id === where.id && l.usuarioId === where.usuarioId) mem.achados.set(k, { ...l, ...data });
    },
    deleteMany: async ({ where }: any) => {
      let count = 0;
      for (const [k, l] of mem.achados) if (l.id === where.id && l.usuarioId === where.usuarioId) { mem.achados.delete(k); count++; }
      return { count };
    },
  };
  const varreduraAchados = {
    create: async ({ data }: any) => { mem.pontos.push({ id: `p${mem.pontos.length}`, criadoEm: new Date(), ...data }); },
    findMany: async ({ where }: any) => mem.pontos.filter((p) => p.usuarioId === where.usuarioId).reverse(),
  };
  return { prisma: { achadoRemediacao, varreduraAchados, $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops) } };
});
import { registerAchadosRoutes } from './achados.js';

const a = (id: string, recurso: string, severidade = 'alta', area = 'WAF') => ({ id: id.includes(':') ? id : `coleta:${id}`, severidade, area, recurso, titulo: `T ${id}` });
const montar = async (dono = 'dono') => {
  const app = Fastify();
  app.addHook('preHandler', async (r) => { (r as any).usuarioId = dono; });
  registerAchadosRoutes(app);
  return app;
};
const importar = (app: Awaited<ReturnType<typeof montar>>, payload: unknown) => app.inject({ method: 'POST', url: '/api/achados/varredura', payload: payload as object });

beforeEach(() => { mem.achados.clear(); mem.pontos.length = 0; mem.n = 0; });

describe('achados: varredura', () => {
  it('importa, compara com a anterior e grava a evolução', async () => {
    const app = await montar();
    const r1 = await importar(app, { achados: [a('A', 'r1'), a('B', 'r2')] });
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toMatchObject({ novos: 2, corrigidos: 0 });
    const r2 = await importar(app, { achados: [a('A', 'r1')] });
    expect(r2.json()).toMatchObject({ novos: 0, persistentes: 1, corrigidos: 1 });
    const lista = (await app.inject('/api/achados')).json();
    expect(lista.find((x: Linha) => x.chave === 'coleta:B|r2').status).toBe('corrigido');
    expect((await app.inject('/api/achados/evolucao')).json()).toHaveLength(2);
    await app.close();
  });
  it('recusa varredura vazia sem confirmação e descarta evidência enviada', async () => {
    const app = await montar();
    expect((await importar(app, { achados: [] })).statusCode).toBe(400);
    await importar(app, { achados: [{ ...a('A', 'r1'), evidencia: 'SEGREDO', correcao: 'x' }] });
    expect(JSON.stringify([...mem.achados.values()])).not.toContain('SEGREDO');
    expect((await importar(app, { achados: [], confirmarVazio: true, areas: ['WAF'] })).statusCode).toBe(201);
    await app.close();
  });
  it('varredura parcial por área não corrige o resto', async () => {
    const app = await montar();
    await importar(app, { achados: [a('A', 'r1'), a('B', 'r2', 'alta', 'RDS')] });
    const r = await importar(app, { achados: [a('A', 'r1')], areas: ['WAF'] });
    expect(r.json().corrigidos).toBe(0);
    expect((await importar(app, { achados: [], areas: ['WAF'], confirmarVazio: true })).json().corrigidos).toBe(1);
    await app.close();
  });
  it('severidade inválida é recusada', async () => {
    const app = await montar();
    expect((await importar(app, { achados: [a('A', 'r1', 'urgente')] })).statusCode).toBe(400);
    await app.close();
  });
});

describe('achados: tratamento e dono dos dados', () => {
  it('tratar e aceitar risco, com validação', async () => {
    const app = await montar();
    await importar(app, { achados: [a('A', 'r1')] });
    const id = (await app.inject('/api/achados')).json()[0].id;
    const t = await app.inject({ method: 'POST', url: `/api/achados/${id}/tratar`, payload: { responsavel: 'ana', ticket: 'SEC-1' } });
    expect(t.json()).toMatchObject({ status: 'em-andamento', responsavel: 'ana', ticket: 'SEC-1' });
    const sem = await app.inject({ method: 'POST', url: `/api/achados/${id}/aceitar`, payload: { ate: new Date(Date.now() + 864e5).toISOString() } });
    expect(sem.statusCode).toBe(400);
    const longe = await app.inject({ method: 'POST', url: `/api/achados/${id}/aceitar`, payload: { ate: new Date(Date.now() + 400 * 864e5).toISOString(), motivo: 'x' } });
    expect(longe.statusCode).toBe(409);
    const ok = await app.inject({ method: 'POST', url: `/api/achados/${id}/aceitar`, payload: { ate: new Date(Date.now() + 30 * 864e5).toISOString(), motivo: 'legado' } });
    expect(ok.json()).toMatchObject({ status: 'risco-aceito', aceitoMotivo: 'legado' });
    await app.close();
  });
  it('outro usuário não vê nem altera', async () => {
    const dono = await montar('dono');
    await importar(dono, { achados: [a('A', 'r1')] });
    const id = (await dono.inject('/api/achados')).json()[0].id;
    const outro = await montar('outro');
    expect((await outro.inject('/api/achados')).json()).toEqual([]);
    expect((await outro.inject({ method: 'POST', url: `/api/achados/${id}/tratar`, payload: {} })).statusCode).toBe(404);
    expect((await outro.inject({ method: 'DELETE', url: `/api/achados/${id}` })).statusCode).toBe(404);
    expect((await dono.inject({ method: 'DELETE', url: `/api/achados/${id}` })).statusCode).toBe(200);
    await dono.close(); await outro.close();
  });
  it('painel traz indicadores e a fila do dia', async () => {
    const app = await montar();
    await importar(app, { achados: [a('A', 'r1', 'critica'), a('B', 'r2', 'baixa')] });
    const p = (await app.inject('/api/achados/painel')).json();
    expect(p.indicadores.abertosPorSeveridade).toMatchObject({ critica: 1, baixa: 1 });
    expect(p.meuDia.map((i: Linha) => i.motivo)).toEqual(['vence-em-7-dias']); // crítico tem prazo de 7 dias; o baixo não entra
    await app.close();
  });
});

describe('achados: cada fonte só fecha o que é dela', () => {
  it('recusa achado cujo id não começa pela fonte', async () => {
    const app = await montar();
    const r = await importar(app, { fonte: 'prowler', achados: [a('coleta:X', 'r1')] });
    expect(r.statusCode).toBe(400);
    await app.close();
  });
  it('Prowler completo não corrige achado da coleta nem de documento', async () => {
    const app = await montar();
    await importar(app, { fonte: 'coleta', achados: [a('coleta:A', 'r1')] });
    await importar(app, { fonte: 'prowler', achados: [a('prowler:P', 'r9')] });
    const r = await importar(app, { fonte: 'prowler', achados: [a('prowler:Q', 'r8')] });
    expect(r.json()).toMatchObject({ novos: 1, corrigidos: 1 });
    const lista = (await app.inject('/api/achados')).json();
    expect(lista.find((x: Linha) => x.chave === 'coleta:A|r1').status).toBe('aberto');
    expect(lista.find((x: Linha) => x.chave === 'prowler:P|r9').status).toBe('corrigido');
    await app.close();
  });
  it('guarda a nota só em achado novo; não sobrescreve a de quem já está em acompanhamento', async () => {
    const app = await montar();
    await importar(app, { fonte: 'prowler', achados: [{ ...a('prowler:P', 'r1'), nota: 'primeira', frameworks: ['T1530'] }] });
    await importar(app, { fonte: 'prowler', achados: [{ ...a('prowler:P', 'r1'), nota: 'segunda' }] });
    const [x] = (await app.inject('/api/achados')).json() as Linha[];
    expect(x).toMatchObject({ nota: 'primeira', frameworks: ['T1530'] });
    await app.close();
  });
});

describe('achados: confiança (hipótese)', () => {
  it('marca descartado com justificativa na nota; valor fora da lista é recusado', async () => {
    const app = await montar();
    await importar(app, { achados: [a('A', 'r1')] });
    const id = (await app.inject('/api/achados')).json()[0].id;
    expect((await app.inject({ method: 'POST', url: `/api/achados/${id}/confianca`, payload: { confianca: 'talvez' } })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: `/api/achados/${id}/confianca`, payload: { confianca: 'descartado', nota: 'código valida HMAC' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ confianca: 'descartado', sla: null });
    expect(r.json().nota).toContain('Descartado em');
    expect(r.json().nota).toContain('código valida HMAC');
    const p = (await app.inject('/api/achados/painel')).json();
    expect(p.indicadores.totalAbertos).toBe(0);
    await app.close();
  });
  it('outro usuário não muda a confiança', async () => {
    const dono = await montar('dono');
    await importar(dono, { achados: [a('A', 'r1')] });
    const id = (await dono.inject('/api/achados')).json()[0].id;
    const outro = await montar('outro');
    expect((await outro.inject({ method: 'POST', url: `/api/achados/${id}/confianca`, payload: { confianca: 'descartado' } })).statusCode).toBe(404);
    await dono.close(); await outro.close();
  });
});
