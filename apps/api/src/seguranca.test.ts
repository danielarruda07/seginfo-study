import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

type Linha = Record<string, any>;
const mem = vi.hoisted(() => ({ achados: new Map<string, Record<string, any>>(), tarefas: new Map<string, Record<string, any>>(), docs: new Map<string, Record<string, any>>(), ativ: [] as Record<string, any>[], n: 0 }));

vi.mock('./db.js', () => {
  const id = () => `id${++mem.n}`;
  const lista = (m: Map<string, Record<string, any>>, usuarioId: string) => [...m.values()].filter((l) => l.usuarioId === usuarioId);
  const achadoRemediacao = {
    findMany: async ({ where }: any) => lista(mem.achados, where.usuarioId),
    upsert: async ({ where, create, update }: any) => {
      const k = `${where.usuarioId_chave.usuarioId}|${where.usuarioId_chave.chave}`;
      const a = mem.achados.get(k);
      mem.achados.set(k, a ? { ...a, ...update } : { id: id(), reaberturas: 0, ...create });
    },
  };
  const tarefaSeguranca = {
    findMany: async ({ where }: any) => lista(mem.tarefas, where.usuarioId),
    findFirst: async ({ where }: any) => lista(mem.tarefas, where.usuarioId).find((t) => (where.id ? t.id === where.id : true) && (where.titulo ? t.titulo === where.titulo : true)) ?? null,
    create: async ({ data }: any) => { const t = { id: id(), status: 'a-fazer', concluidoEm: null, criadoEm: new Date(), descricao: '', ...data }; mem.tarefas.set(t.id, t); return t; },
    createMany: async ({ data }: any) => {
      let count = 0;
      for (const d of data) {
        if (d.origemChave && lista(mem.tarefas, d.usuarioId).some((t) => t.origemChave === d.origemChave)) continue;
        const t = { id: id(), status: 'a-fazer', concluidoEm: null, criadoEm: new Date(), responsavel: null, ...d }; mem.tarefas.set(t.id, t); count++;
      }
      return { count };
    },
    updateMany: async ({ where, data }: any) => { const t = mem.tarefas.get(where.id); if (t && t.usuarioId === where.usuarioId) mem.tarefas.set(where.id, { ...t, ...data }); return { count: t && t.usuarioId === where.usuarioId ? 1 : 0 }; },
    deleteMany: async ({ where }: any) => { const t = mem.tarefas.get(where.id); if (t && t.usuarioId === where.usuarioId) { mem.tarefas.delete(where.id); return { count: 1 }; } return { count: 0 }; },
    upsert: async ({ where, create, update }: any) => {
      const w = where.usuarioId_origemChave;
      const t = lista(mem.tarefas, w.usuarioId).find((x) => x.origemChave === w.origemChave);
      if (t) mem.tarefas.set(t.id, { ...t, ...update }); else { const n = { id: id(), criadoEm: new Date(), ...create }; mem.tarefas.set(n.id, n); }
    },
  };
  const documentoSeguranca = {
    findMany: async ({ where }: any) => lista(mem.docs, where.usuarioId).map((d) => ({ ...d, atualizadoEm: d.atualizadoEm ?? new Date() })),
    findFirst: async ({ where }: any) => lista(mem.docs, where.usuarioId).find((d) => (where.id ? d.id === where.id : true) && (where.titulo ? d.titulo === where.titulo : true)) ?? null,
    create: async ({ data }: any) => { const d = { id: id(), atualizadoEm: new Date(), ...data }; mem.docs.set(d.id, d); return d; },
    updateMany: async ({ where, data }: any) => { const d = mem.docs.get(where.id); if (d && d.usuarioId === where.usuarioId) mem.docs.set(where.id, { ...d, ...data }); return { count: d && d.usuarioId === where.usuarioId ? 1 : 0 }; },
    deleteMany: async ({ where }: any) => { const d = mem.docs.get(where.id); if (d && d.usuarioId === where.usuarioId) { mem.docs.delete(where.id); return { count: 1 }; } return { count: 0 }; },
    upsert: async ({ where, create, update }: any) => {
      const w = where.usuarioId_titulo;
      const d = lista(mem.docs, w.usuarioId).find((x) => x.titulo === w.titulo);
      if (d) mem.docs.set(d.id, { ...d, ...update }); else { const n = { id: id(), atualizadoEm: new Date(), ...create }; mem.docs.set(n.id, n); }
    },
  };
  const atividadeSeguranca = { create: async ({ data }: any) => { mem.ativ.push(data); return data; } };
  return { prisma: { achadoRemediacao, tarefaSeguranca, documentoSeguranca, atividadeSeguranca, $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops) } };
});
import { registerSegurancaRoutes } from './seguranca.js';

const montar = async (dono = 'dono') => {
  const app = Fastify();
  app.addHook('preHandler', async (r) => { (r as any).usuarioId = dono; });
  registerSegurancaRoutes(app);
  return app;
};
type App = Awaited<ReturnType<typeof montar>>;
const post = (app: App, url: string, payload: unknown) => app.inject({ method: 'POST', url, payload: payload as object });
const achado = (id: string, extra: Linha = {}) => ({ id, severidade: 'alta', area: 'WAF', recurso: `r-${id}`, titulo: `T ${id}`, ...extra });

beforeEach(() => { mem.achados.clear(); mem.tarefas.clear(); mem.docs.clear(); mem.ativ = []; mem.n = 0; });

describe('tarefas', () => {
  it('cria, muda status (feita grava a data), lista com resumo e apaga', async () => {
    const app = await montar();
    const c = await post(app, '/api/tarefas', { titulo: 'Fechar bucket', prioridade: 'critica' });
    expect(c.statusCode).toBe(201);
    const { id } = c.json();
    const p = await app.inject({ method: 'PATCH', url: `/api/tarefas/${id}`, payload: { status: 'feita' } });
    expect(p.json()).toMatchObject({ status: 'feita' });
    expect(p.json().concluidoEm).not.toBeNull();
    const l = (await app.inject('/api/tarefas')).json();
    expect(l.resumo).toMatchObject({ total: 1, feitas: 1, abertas: 0 });
    const volta = await app.inject({ method: 'PATCH', url: `/api/tarefas/${id}`, payload: { status: 'em-andamento' } });
    expect(volta.json().concluidoEm).toBeNull();
    expect((await app.inject({ method: 'DELETE', url: `/api/tarefas/${id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/api/tarefas/${id}` })).statusCode).toBe(404);
    // histórico: criada, concluída, voltou para em andamento, apagada
    expect(mem.ativ.map((a) => a.acao)).toEqual(['criada', 'concluída', 'status', 'apagada']);
    expect(mem.ativ[1]).toMatchObject({ usuarioId: 'dono', alvo: 'tarefa', titulo: 'Fechar bucket', de: 'a-fazer', para: 'feita' });
    await app.close();
  });
  it('recusa tarefa e alteração inválidas', async () => {
    const app = await montar();
    expect((await post(app, '/api/tarefas', { titulo: '' })).statusCode).toBe(400);
    expect((await post(app, '/api/tarefas', { titulo: 'x', prioridade: 'urgente' })).statusCode).toBe(400);
    const { id } = (await post(app, '/api/tarefas', { titulo: 'ok' })).json();
    expect((await app.inject({ method: 'PATCH', url: `/api/tarefas/${id}`, payload: { status: 'qualquer' } })).statusCode).toBe(400);
    await app.close();
  });
  it('gera tarefas dos achados abertos e é idempotente; corrigido não gera', async () => {
    const app = await montar();
    await post(app, '/api/seguranca/importar', { origem: 'teste', achados: [achado('A', { severidade: 'critica' }), achado('B'), achado('C', { status: 'corrigido' })] });
    const g1 = await post(app, '/api/tarefas/gerar', { fonte: 'achados' });
    expect(g1.json()).toEqual({ criadas: 2, jaExistiam: 0 });
    const g2 = await post(app, '/api/tarefas/gerar', { fonte: 'achados' });
    expect(g2.json()).toEqual({ criadas: 0, jaExistiam: 2 });
    const l = (await app.inject('/api/tarefas')).json().tarefas;
    expect(l.map((t: Linha) => t.prioridade).sort()).toEqual(['alta', 'critica']);
    expect(l.every((t: Linha) => t.prazo)).toBe(true);
    await app.close();
  });
  it('gera tarefas do playbook (sugeridas pelas áreas ou escolhidas) e ignora id desconhecido', async () => {
    const app = await montar();
    await post(app, '/api/seguranca/importar', { origem: 'teste', achados: [achado('A', { area: 'Cognito' })] });
    const sug = await post(app, '/api/tarefas/gerar', { fonte: 'playbook' });
    expect(sug.json().criadas).toBeGreaterThan(3);
    const tipos = new Set((await app.inject('/api/tarefas')).json().tarefas.map((t: Linha) => t.tipo));
    expect(tipos.has('teste-red') || tipos.has('deteccao-blue')).toBe(true);
    const esc = await post(app, '/api/tarefas/gerar', { fonte: 'playbook', ids: ['s3-publico', 'nao-existe'] });
    expect(esc.json().criadas).toBe(1);
    await app.close();
  });
  it('outro usuário não vê nem altera', async () => {
    const dono = await montar('dono'); const outro = await montar('outro');
    const { id } = (await post(dono, '/api/tarefas', { titulo: 'minha' })).json();
    expect((await outro.inject('/api/tarefas')).json().tarefas).toEqual([]);
    expect((await outro.inject({ method: 'PATCH', url: `/api/tarefas/${id}`, payload: { status: 'feita' } })).statusCode).toBe(404);
    expect((await outro.inject({ method: 'DELETE', url: `/api/tarefas/${id}` })).statusCode).toBe(404);
    await dono.close(); await outro.close();
  });
});

describe('documentos', () => {
  it('cria, lista sem o conteúdo, lê, edita e apaga; título repetido dá 409', async () => {
    const app = await montar();
    const c = await post(app, '/api/documentos', { titulo: 'Relatório', tipo: 'relatorio', tags: ['aws'], conteudo: '# Olá' });
    expect(c.statusCode).toBe(201);
    const { id } = c.json();
    expect((await post(app, '/api/documentos', { titulo: 'Relatório', conteudo: 'x' })).statusCode).toBe(409);
    const lista = (await app.inject('/api/documentos')).json();
    expect(lista[0]).toMatchObject({ titulo: 'Relatório', tamanho: 5 });
    expect(lista[0].conteudo).toBeUndefined();
    expect((await app.inject(`/api/documentos/${id}`)).json().conteudo).toBe('# Olá');
    expect((await app.inject({ method: 'PUT', url: `/api/documentos/${id}`, payload: { titulo: 'Relatório', conteudo: '# Novo' } })).statusCode).toBe(200);
    expect((await app.inject(`/api/documentos/${id}`)).json().conteudo).toBe('# Novo');
    expect((await app.inject({ method: 'DELETE', url: `/api/documentos/${id}` })).statusCode).toBe(200);
    expect((await app.inject(`/api/documentos/${id}`)).statusCode).toBe(404);
    await app.close();
  });
  it('documento de outro usuário é invisível', async () => {
    const dono = await montar('dono'); const outro = await montar('outro');
    const { id } = (await post(dono, '/api/documentos', { titulo: 'D', conteudo: 'segredo' })).json();
    expect((await outro.inject(`/api/documentos/${id}`)).statusCode).toBe(404);
    expect((await outro.inject('/api/documentos')).json()).toEqual([]);
    await dono.close(); await outro.close();
  });
});

describe('importação consolidada', () => {
  it('importa achados, tarefas e documentos; reimportar não duplica e não apaga o que ficou de fora', async () => {
    const app = await montar();
    const arq = {
      origem: 'pentest-teste',
      achados: [achado('A'), achado('B', { status: 'corrigido', corrigidoEm: '2026-12-03T12:00:00.000Z' })],
      tarefas: [{ titulo: 'Rotacionar chave', origemChave: 'manual:rotacao', prioridade: 'alta' }, { titulo: 'Sem chave' }],
      documentos: [{ titulo: 'Doc 1', conteudo: '# a', tags: ['x'] }],
    };
    const r1 = await post(app, '/api/seguranca/importar', arq);
    expect(r1.json()).toEqual({ achados: 2, tarefas: 2, documentos: 1 });
    const r2 = await post(app, '/api/seguranca/importar', { ...arq, achados: [achado('A')] });
    expect(r2.statusCode).toBe(201);
    expect(mem.achados.size).toBe(2); // B continua lá
    expect(mem.tarefas.size).toBe(2); // sem duplicar
    expect(mem.docs.size).toBe(1);
    const b = [...mem.achados.values()].find((x) => x.recurso === 'r-B')!;
    expect(b.status).toBe('corrigido');
    expect(b.origem).toBe('pentest-teste');
    await app.close();
  });
  it('reimportar não desfaz o trabalho feito no app (status, responsável, chamado, tarefa em andamento)', async () => {
    const app = await montar();
    const arq = { origem: 'p', achados: [achado('A')], tarefas: [{ titulo: 'T', origemChave: 'plano:t', prazo: '2026-12-20T00:00:00.000Z' }] };
    await post(app, '/api/seguranca/importar', arq);
    const a = [...mem.achados.values()][0];
    mem.achados.set([...mem.achados.keys()][0], { ...a, status: 'em-andamento', responsavel: 'ana', ticket: 'SEC-9' });
    const t = [...mem.tarefas.values()][0];
    mem.tarefas.set(t.id, { ...t, status: 'em-andamento', responsavel: 'bia', prazo: new Date('2026-12-10T00:00:00.000Z') });
    await post(app, '/api/seguranca/importar', { ...arq, achados: [achado('A', { titulo: 'T A revisado', confianca: 'a-validar', severidadeManual: true })] });
    const depois = [...mem.achados.values()][0];
    expect(depois).toMatchObject({ status: 'em-andamento', responsavel: 'ana', ticket: 'SEC-9', titulo: 'T A revisado', confianca: 'a-validar', severidadeManual: true });
    expect([...mem.tarefas.values()][0]).toMatchObject({ status: 'em-andamento', responsavel: 'bia', prazo: new Date('2026-12-10T00:00:00.000Z') });
    // estado explícito no arquivo (diferente do neutro) é aplicado
    await post(app, '/api/seguranca/importar', { ...arq, achados: [achado('A', { status: 'corrigido' })], tarefas: [{ titulo: 'T', origemChave: 'plano:t', status: 'feita' }] });
    expect([...mem.achados.values()][0].status).toBe('corrigido');
    expect([...mem.tarefas.values()][0].status).toBe('feita');
    await app.close();
  });
  it('arquivo inválido é recusado sem gravar nada', async () => {
    const app = await montar();
    expect((await post(app, '/api/seguranca/importar', { origem: 'x', achados: [{ ...achado('A'), severidade: 'urgente' }] })).statusCode).toBe(400);
    expect((await post(app, '/api/seguranca/importar', { achados: [] })).statusCode).toBe(400);
    expect(mem.achados.size).toBe(0);
    await app.close();
  });
});
