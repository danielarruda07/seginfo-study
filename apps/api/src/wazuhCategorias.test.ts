import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
const db = vi.hoisted(() => ({ raw: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []) }));
vi.mock('./db.js', () => ({ prisma: { $queryRaw: db.raw, ataqueEvento: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) } } }));
import { registerRadarRoutes } from './radar.js';

const montar = async () => {
  const app = Fastify(); app.addHook('preHandler', async (r) => { (r as any).usuarioId = 'dono'; }); await registerRadarRoutes(app);
  return app;
};
const alerta = (id: string, regra: string, descricao: string, nivel = 5) => ({
  id, fonte: 'wazuh', ocorridoEm: new Date('2026-12-07T10:00:00Z'), ipOrigem: null, paisOrigem: null, servico: null, acao: 'outro', alvo: 'h',
  detalhes: { regra, descricao, nivel, sensor: 'agente' }, ambiente: 'producao',
});
beforeEach(() => vi.clearAllMocks());

describe('categorias dos alertas do Wazuh', () => {
  it('agrupa por categoria com total e nível máximo', async () => {
    db.raw.mockResolvedValueOnce([
      { regra: '100705', descricao: 'WAF bloqueou', nivel: 10, ocorridoEm: new Date() },
      { regra: '100701', descricao: 'WAF', nivel: 6, ocorridoEm: new Date() },
      { regra: '5710', descricao: 'sshd: tentativa', nivel: 5, ocorridoEm: new Date() },
    ]);
    const app = await montar();
    const r = await app.inject('/api/wazuh/categorias?horas=24');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.total).toBe(3);
    expect(b.categorias[0]).toMatchObject({ id: 'waf', total: 2, nivelMax: 10, frente: 'secops' });
    expect(b.categorias[1]).toMatchObject({ id: 'acesso-remoto', total: 1 });
    expect((await app.inject('/api/wazuh/categorias?horas=0')).statusCode).toBe(400);
    await app.close();
  }, 20_000);

  it('filtra a lista por categoria, pagina e devolve a categoria de cada alerta', async () => {
    db.raw.mockResolvedValueOnce([alerta('1', '100705', 'WAF'), alerta('2', '5710', 'sshd'), alerta('3', '100702', 'WAF')]);
    const app = await montar();
    const r = await app.inject('/api/wazuh/alertas?categoria=waf&limit=1&page=0');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.total).toBe(2);
    expect(b.items).toHaveLength(1);
    expect(b.items[0].categoria).toBe('waf');
    expect((await app.inject('/api/wazuh/alertas?categoria=inventada')).statusCode).toBe(400);
    await app.close();
  });
});
