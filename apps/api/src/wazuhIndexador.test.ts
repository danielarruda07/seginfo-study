import { describe, expect, it } from 'vitest';
import {
  agruparPorTecnica, consultaDeAlertas, consultaDeTendencia, consultaPorTecnica, intervaloDaTendencia, intervalosDaResposta, rotaDoIndexador, tecnicaMae,
} from './wazuhIndexador.js';

describe('rota até o indexador', () => {
  it('direto na 9200 por padrão', () => {
    expect(rotaDoIndexador(new URL('https://manager:9200'))).toEqual({ porta: 9200, caminho: '/wazuh-alerts-*/_search', cabecalhos: {} });
    expect(rotaDoIndexador(new URL('https://manager')).porta).toBe(9200);
  });

  it('pelo proxy de console do dashboard na 443, com osd-xsrf', () => {
    const r = rotaDoIndexador(new URL('https://manager/api/console/proxy'));
    expect(r.porta).toBe(443);
    expect(r.caminho).toBe('/api/console/proxy?path=%2Fwazuh-alerts-*%2F_search&method=POST');
    expect(r.cabecalhos).toEqual({ 'osd-xsrf': 'true' });
  });
});

describe('alertas do Wazuh por técnica ATT&CK', () => {
  it('consulta só alertas com rule.mitre.id na janela pedida, sem documentos', () => {
    const c = consultaPorTecnica(30) as { size: number; query: { bool: { filter: unknown[] } } };
    expect(c.size).toBe(0);
    expect(JSON.stringify(c.query)).toContain('now-30d');
    expect(JSON.stringify(c.query)).toContain('rule.mitre.id');
  });

  it('separa produção (agentes prod-*) do laboratório', () => {
    const prod = JSON.stringify(consultaPorTecnica(30, 'producao'));
    const lab = consultaPorTecnica(30, 'laboratorio') as { query: { bool: { must_not: unknown[] } } };
    expect(prod).toContain('"prefix":{"agent.name":"prod-"}');
    expect(JSON.stringify(lab.query.bool.must_not)).toContain('prod-');
    expect((consultaPorTecnica(30) as { query: { bool: { must_not: unknown[] } } }).query.bool.must_not).toEqual([]);
  });

  it('subtécnica conta para a técnica-mãe', () => {
    expect(tecnicaMae('t1110.001')).toBe('T1110');
    expect(tecnicaMae('T1046')).toBe('T1046');
  });

  it('junta subtécnicas, soma regras repetidas e ignora IDs inválidos', () => {
    const regra = (id: string, n: number, desc: string, nivel: number) =>
      ({ key: id, doc_count: n, descricao: { buckets: [{ key: desc, doc_count: n }] }, nivel: { value: nivel } });
    const r = agruparPorTecnica({
      aggregations: {
        tecnicas: {
          buckets: [
            { key: 'T1110.001', doc_count: 40, ultimo: { value_as_string: '2026-11-15T10:00:00.000Z' }, agentes: { buckets: [{ key: 'range-honeypot', doc_count: 40 }] },
              regras: { buckets: [regra('5712', 30, 'sshd: brute force', 10), regra('5710', 10, 'sshd: usuário inexistente', 5)] } },
            { key: 'T1110', doc_count: 5, ultimo: { value_as_string: '2026-11-15T12:00:00.000Z' }, agentes: { buckets: [{ key: 'win-vitima', doc_count: 5 }] },
              regras: { buckets: [regra('5712', 5, 'sshd: brute force', 10)] } },
            { key: 'T1046', doc_count: 3, ultimo: { value_as_string: '2026-11-14T00:00:00.000Z' }, agentes: { buckets: [] }, regras: { buckets: [regra('40101', 3, 'scan', 6)] } },
            { key: 'lixo', doc_count: 99 },
          ],
        },
      },
    });
    expect(r.map((t) => t.id)).toEqual(['T1110', 'T1046']);
    const t1110 = r[0];
    expect(t1110.alertas).toBe(45);
    expect(t1110.ultimo).toBe('2026-11-15T12:00:00.000Z');
    expect(t1110.agentes).toEqual(['range-honeypot', 'win-vitima']);
    expect(t1110.regras[0]).toEqual({ id: '5712', descricao: 'sshd: brute force', nivel: 10, alertas: 35 });
  });

  it('resposta sem agregações vira lista vazia', () => {
    expect(agruparPorTecnica({})).toEqual([]);
  });
});

describe('alertas do Wazuh: nível e ambiente', () => {
  it('filtra pelo nível mínimo e devolve só os agregados quando limite é 0', () => {
    const c = consultaDeAlertas({ horas: 24, nivelMinimo: 12, limite: 0 }) as { size: number; query: { bool: { filter: unknown[] } }; aggs: Record<string, unknown> };
    expect(c.size).toBe(0);
    expect(JSON.stringify(c.query.bool.filter)).toContain('"rule.level":{"gte":12}');
    expect(Object.keys(c.aggs)).toEqual(['por_regra', 'por_agente']);
  });

  it('produção filtra por prefixo prod-; laboratório exclui; todos não filtra', () => {
    const prod = JSON.stringify(consultaDeAlertas({ horas: 24, nivelMinimo: 3, limite: 0, ambiente: 'producao' }));
    const lab = consultaDeAlertas({ horas: 24, nivelMinimo: 3, limite: 0, ambiente: 'laboratorio' }) as { query: { bool: { must_not?: unknown[] } } };
    const todos = consultaDeAlertas({ horas: 24, nivelMinimo: 3, limite: 0 }) as { query: { bool: { must_not?: unknown[] } } };
    expect(prod).toContain('"prefix":{"agent.name":"prod-"}');
    expect(JSON.stringify(lab.query.bool.must_not)).toContain('prod-');
    expect(todos.query.bool.must_not).toBeUndefined();
  });
});

describe('tendência de alertas por intervalo', () => {
  const AGORA = Date.UTC(2026, 10, 15, 12, 0, 0);

  it('até 48 h é por hora; acima disso, por dia', () => {
    expect(intervaloDaTendencia(24)).toBe('1h');
    expect(intervaloDaTendencia(48)).toBe('1h');
    expect(intervaloDaTendencia(168)).toBe('1d');
    expect(intervaloDaTendencia(720)).toBe('1d');
  });

  it('monta date_histogram com intervalos vazios preenchidos e sem documentos', () => {
    const c = consultaDeTendencia(24, 7, 'todos', AGORA) as {
      size: number;
      query: { bool: { filter: unknown[] } };
      aggs: { por_intervalo: { date_histogram: { fixed_interval: string; min_doc_count: number; extended_bounds: { min: number; max: number } } } };
    };
    expect(c.size).toBe(0);
    const h = c.aggs.por_intervalo.date_histogram;
    expect(h.fixed_interval).toBe('1h');
    expect(h.min_doc_count).toBe(0);
    expect(h.extended_bounds).toEqual({ min: AGORA - 24 * 3_600_000, max: AGORA });
    expect(JSON.stringify(c.query.bool.filter)).toContain('"rule.level":{"gte":7}');
  });

  it('respeita o ambiente', () => {
    expect(JSON.stringify(consultaDeTendencia(24, 3, 'producao', AGORA))).toContain('"prefix":{"agent.name":"prod-"}');
    const lab = consultaDeTendencia(24, 3, 'laboratorio', AGORA) as { query: { bool: { must_not?: unknown[] } } };
    expect(JSON.stringify(lab.query.bool.must_not)).toContain('prod-');
  });

  it('converte a chave em milissegundos para ISO e mantém intervalos com zero', () => {
    const r = intervalosDaResposta({
      aggregations: { por_intervalo: { buckets: [
        { key: Date.UTC(2026, 10, 15, 10), doc_count: 14 },
        { key: Date.UTC(2026, 10, 15, 11), doc_count: 0 },
        { key: 'sem-data', doc_count: 9 },
      ] } },
    });
    expect(r).toEqual([
      { inicio: '2026-11-15T10:00:00.000Z', total: 14 },
      { inicio: '2026-11-15T11:00:00.000Z', total: 0 },
    ]);
  });

  it('resposta sem agregação vira lista vazia', () => {
    expect(intervalosDaResposta({})).toEqual([]);
  });
});
