import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

const db = vi.hoisted(() => ({
  evDelete: vi.fn(async (_: unknown) => ({ count: 7 })),
  pDelete: vi.fn(async (_: unknown) => ({ count: 2 })),
  aDelete: vi.fn(async (_: unknown) => ({ count: 3 })),
  groupBy: vi.fn(async () => [{ ambiente: 'laboratorio', fonte: 'cowrie', _count: { _all: 10 }, _min: { ocorridoEm: new Date('2026-01-01') }, _max: { ocorridoEm: new Date('2026-02-01') } }]),
}));
vi.mock('./db.js', () => ({
  prisma: {
    ataqueEvento: { groupBy: db.groupBy, deleteMany: db.evDelete },
    pericia: { aggregate: async () => ({ _count: { _all: 4 }, _min: { janelaFim: null }, _max: { janelaFim: null } }), deleteMany: db.pDelete },
    artefatoAtaque: { count: async () => 5, deleteMany: db.aDelete },
    artefatoOcorrencia: { count: async () => 9 },
  },
}));
import { registerLimpezaRoutes } from './limpeza.js';

const montar = async (dono = 'dono') => {
  const app = Fastify();
  app.addHook('preHandler', async (r) => { (r as any).usuarioId = dono; });
  registerLimpezaRoutes(app);
  return app;
};
const executar = (app: Awaited<ReturnType<typeof montar>>, payload: object) => app.inject({ method: 'POST', url: '/api/limpeza/executar', payload });
beforeEach(() => vi.clearAllMocks());

describe('limpeza: prévia', () => {
  it('conta por ambiente e fonte, laudos e artefatos, só do usuário', async () => {
    const app = await montar('u1');
    const r = (await app.inject('/api/limpeza/previa')).json();
    expect(r.eventos[0]).toMatchObject({ ambiente: 'laboratorio', fonte: 'cowrie', total: 10 });
    expect(r.laudos.total).toBe(4);
    expect(r.artefatos).toEqual({ total: 5, favoritos: 5, ocorrencias: 9 });
    expect(db.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { usuarioId: 'u1' } }));
    await app.close();
  });
});

describe('limpeza: execução', () => {
  it('exige a palavra de confirmação e não apaga nada sem ela', async () => {
    const app = await montar();
    expect((await executar(app, { categorias: ['laudos'], confirmacao: 'apagar' })).statusCode).toBe(400);
    expect((await executar(app, { categorias: ['laudos'], confirmacao: '' })).statusCode).toBe(400);
    expect(db.pDelete).not.toHaveBeenCalled();
    await app.close();
  });
  it('recusa categoria fora do catálogo (produção não existe) e lista vazia', async () => {
    const app = await montar();
    expect((await executar(app, { categorias: ['eventos-producao'], confirmacao: 'APAGAR' })).statusCode).toBe(400);
    expect((await executar(app, { categorias: [], confirmacao: 'APAGAR' })).statusCode).toBe(400);
    expect(db.evDelete).not.toHaveBeenCalled();
    await app.close();
  });
  it('apaga eventos só do usuário, só dos ambientes escolhidos, nunca produção', async () => {
    const app = await montar('u1');
    const r = await executar(app, { categorias: ['eventos-laboratorio', 'eventos-nao-classificado'], confirmacao: 'APAGAR', fontes: ['cowrie'], antesDe: '2026-06-01T00:00:00.000Z' });
    expect(r.json()).toEqual({ removidos: { eventos: 7, laudos: 0, artefatos: 0 } });
    const where = (db.evDelete.mock.calls[0][0] as any).where;
    expect(where.usuarioId).toBe('u1');
    expect(where.ambiente.in.sort()).toEqual(['laboratorio', 'nao_classificado']);
    expect(where.ambiente.in).not.toContain('producao');
    expect(where.fonte).toEqual({ in: ['cowrie'] });
    expect(where.ocorridoEm.lt).toEqual(new Date('2026-06-01T00:00:00.000Z'));
    await app.close();
  });
  it('categoria só de laudos não toca em eventos nem artefatos', async () => {
    const app = await montar();
    const r = await executar(app, { categorias: ['laudos'], confirmacao: 'APAGAR' });
    expect(r.json().removidos).toEqual({ eventos: 0, laudos: 2, artefatos: 0 });
    expect(db.evDelete).not.toHaveBeenCalled();
    expect(db.aDelete).not.toHaveBeenCalled();
    await app.close();
  });
  it('artefatos: favoritos ficam por padrão e só saem se pedir', async () => {
    const app = await montar('u1');
    await executar(app, { categorias: ['artefatos'], confirmacao: 'APAGAR' });
    expect((db.aDelete.mock.calls[0][0] as any).where).toEqual({ usuarioId: 'u1', favorito: false });
    await executar(app, { categorias: ['artefatos'], confirmacao: 'APAGAR', manterFavoritos: false });
    expect((db.aDelete.mock.calls[1][0] as any).where).toEqual({ usuarioId: 'u1' });
    await app.close();
  });
});
