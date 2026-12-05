import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { generateKeyPairSync } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { ConsolidadoInSchema } from '@seginfo/shared';

const mem = vi.hoisted(() => ({ atividades: [] as Record<string, any>[], n: 0, falhar: false }));
vi.mock('./db.js', () => {
  const doUsuario = (where: any) => mem.atividades.filter((a) => a.usuarioId === where.usuarioId && (!where.alvo || a.alvo === where.alvo)
    && (!where.quando?.gte || a.quando >= where.quando.gte) && (!where.quando?.lte || a.quando <= where.quando.lte));
  const desc = (l: Record<string, any>[]) => [...l].sort((a, b) => b.quando.getTime() - a.quando.getTime());
  return {
    prisma: {
      atividadeSeguranca: {
        create: async ({ data }: any) => { if (mem.falhar) throw new Error('banco fora'); const a = { id: `a${++mem.n}`, quando: new Date(), alvoId: null, de: null, para: null, detalhe: null, ...data }; mem.atividades.push(a); return a; },
        findMany: async ({ where, take }: any) => desc(doUsuario(where)).slice(0, take ?? 10_000),
        findFirst: async ({ where }: any) => desc(doUsuario(where))[0] ?? null,
      },
      achadoRemediacao: {
        findMany: async () => [{
          usuarioId: 'dono', chave: 'prowler:iam_mfa|u1', severidade: 'alta', area: 'IAM', recurso: 'u1', titulo: 'Sem MFA', status: 'risco-aceito',
          primeiraVez: new Date('2026-12-01T00:00:00Z'), corrigidoEm: null, responsavel: null, ticket: null, nota: 'x'.repeat(2500), frameworks: [],
          confianca: null, severidadeManual: null, aceitoAte: new Date('2027-01-01T00:00:00Z'), aceitoMotivo: 'compensado',
        }],
      },
      tarefaSeguranca: { findMany: async () => [{ id: 't1', origemChave: null, titulo: 'Tarefa', descricao: '', tipo: 'processo', prioridade: 'media', status: 'feita', achadoChave: null, responsavel: null, prazo: null }] },
      documentoSeguranca: { findMany: async () => [] },
      varreduraAchados: { findMany: async () => [] },
    },
  };
});
import { registerAtividadesRoutes, registrarAtividade } from './atividades.js';
import { decifrarBackup } from './storage-crypto.js';

const montar = async (dono = 'dono') => {
  const app = Fastify();
  app.addHook('preHandler', async (r) => { (r as any).usuarioId = dono; });
  registerAtividadesRoutes(app);
  return app;
};
const chaveAntes = process.env.BACKUP_PUBLIC_KEY_B64;

beforeEach(() => { mem.atividades = []; mem.n = 0; mem.falhar = false; });
afterEach(() => { if (chaveAntes === undefined) delete process.env.BACKUP_PUBLIC_KEY_B64; else process.env.BACKUP_PUBLIC_KEY_B64 = chaveAntes; });

describe('histórico de atividades', () => {
  it('registra, filtra por tipo e período e isola por usuário', async () => {
    await registrarAtividade('dono', { quando: '2026-12-01T10:00:00Z', alvo: 'tarefa', titulo: 'T', acao: 'concluída', de: 'a-fazer', para: 'feita' });
    await registrarAtividade('dono', { quando: '2026-12-05T10:00:00Z', alvo: 'achado', titulo: 'A', acao: 'confiança' });
    await registrarAtividade('outro', { quando: '2026-12-05T10:00:00Z', alvo: 'achado', titulo: 'B', acao: 'apagado' });
    const app = await montar();
    const tudo = (await app.inject({ url: '/api/seguranca/atividades' })).json();
    expect(tudo.atividades.map((a: any) => a.titulo)).toEqual(['A', 'T']);
    expect(tudo.ultimoBackup).toBeNull();
    const so = (await app.inject({ url: '/api/seguranca/atividades?alvo=tarefa' })).json();
    expect(so.atividades).toHaveLength(1);
    const periodo = (await app.inject({ url: '/api/seguranca/atividades?desde=2026-12-03T00:00:00.000Z' })).json();
    expect(periodo.atividades.map((a: any) => a.titulo)).toEqual(['A']);
    expect((await app.inject({ url: '/api/seguranca/atividades?alvo=xpto' })).statusCode).toBe(400);
  }, 20_000);

  it('falha ao gravar o histórico não derruba a operação', async () => {
    mem.falhar = true;
    const warn = vi.fn();
    await expect(registrarAtividade('dono', { quando: new Date().toISOString(), alvo: 'tarefa', titulo: 'T', acao: 'criada' }, { warn })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe('backup do módulo', () => {
  it('sem chave pública responde 503 e não registra backup', async () => {
    delete process.env.BACKUP_PUBLIC_KEY_B64;
    const app = await montar();
    const r = await app.inject({ url: '/api/seguranca/backup' });
    expect(r.statusCode).toBe(503);
    expect(mem.atividades).toHaveLength(0);
  });

  it('sai cifrado, abre com a chave privada, é importável e registra o backup', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    process.env.BACKUP_PUBLIC_KEY_B64 = Buffer.from(publicKey).toString('base64');
    const app = await montar();
    const r = await app.inject({ url: '/api/seguranca/backup' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/seginfo-achados-\d+\.sgb/);
    expect(r.rawPayload.toString('utf8')).not.toContain('Sem MFA');
    const json = JSON.parse(gunzipSync(decifrarBackup(r.rawPayload, privateKey)).toString('utf8'));
    expect(json.formato).toBe('seginfo-achados-v1');
    expect(ConsolidadoInSchema.safeParse(json.consolidado).success).toBe(true);
    expect(json.consolidado.achados[0].id).toBe('prowler:iam_mfa');
    expect(json.extras.riscosAceitos).toHaveLength(1);
    expect(json.extras.notasCompletas[0].nota).toHaveLength(2500);
    const h = (await app.inject({ url: '/api/seguranca/atividades?alvo=backup' })).json();
    expect(h.atividades).toHaveLength(1);
    expect(h.ultimoBackup).not.toBeNull();
  });
});
