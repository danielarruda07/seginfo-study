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
    const linha = (detalhes: Record<string, unknown>, ipOrigem: string | null = null) => ({ detalhes, ipOrigem, acao: 'outro', ocorridoEm: new Date() });
    db.raw.mockResolvedValueOnce([
      linha({ regra: '100705', descricao: 'WAF bloqueou', nivel: 10 }),
      linha({ regra: '100701', descricao: 'WAF', nivel: 6 }),
      linha({ regra: '5710', descricao: 'sshd: tentativa', nivel: 5 }),
    ]);
    const app = await montar();
    const r = await app.inject('/api/wazuh/categorias?horas=24');
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.total).toBe(3);
    expect(b.categorias[0]).toMatchObject({ id: 'waf', total: 2, nivelMax: 10, frente: 'secops' });
    expect(b.categorias[1]).toMatchObject({ id: 'acesso-remoto', total: 1 });
    expect(b.porCriticidade).toEqual({ critica: 0, alta: 1, media: 0, baixa: 2 });
    expect((await app.inject('/api/wazuh/categorias?horas=0')).statusCode).toBe(400);
    await app.close();
  }, 20_000);

  it('filtra a lista por categoria, pagina e devolve a categoria de cada alerta', async () => {
    const lista = [alerta('1', '100705', 'WAF'), alerta('2', '5710', 'sshd'), alerta('3', '100702', 'WAF')];
    db.raw.mockResolvedValueOnce(lista).mockResolvedValueOnce(lista);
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

  it('revê a criticidade pelo contexto e filtra por ela', async () => {
    const admin = { ...alerta('9', '100625', 'Rota administrativa acessada', 5), ipOrigem: '203.0.113.7' };
    admin.detalhes = { ...admin.detalhes, rota: '/admin/fees/revenue', status: 200, metodo: 'GET' } as typeof admin.detalhes;
    db.raw.mockResolvedValueOnce([admin, alerta('2', '5710', 'sshd')]).mockResolvedValueOnce([admin]);
    const app = await montar();
    const b = (await app.inject('/api/wazuh/alertas?criticidade=alta')).json();
    expect(b.total).toBe(1);
    expect(b.items[0].criticidade).toMatchObject({ nivel: 'alta', base: 'baixa' });
    expect(b.items[0].criticidade.motivos[0]).toMatch(/respondeu 200 para IP externo/);
    expect((await app.inject('/api/wazuh/alertas?criticidade=urgente')).statusCode).toBe(400);
    await app.close();
  });
});
