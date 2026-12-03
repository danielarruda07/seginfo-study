import { describe, expect, it } from 'vitest';
import { respostaExpoeSchema, alvoDeTroca, avaliarIdor, avaliarRateLimit } from './apiTests.js';

describe('respostaExpoeSchema', () => {
  it('detecta schema de introspecção', () => {
    expect(respostaExpoeSchema('{"data":{"__schema":{"types":[{"name":"User"}]}}}')).toBe(true);
  });
  it('não marca resposta sem schema nem lixo não-JSON', () => {
    expect(respostaExpoeSchema('{"data":{"__schema":{"types":[]}}}')).toBe(false);
    expect(respostaExpoeSchema('{"errors":[{"message":"introspection disabled"}]}')).toBe(false);
    expect(respostaExpoeSchema('<html>404</html>')).toBe(false);
  });
});

describe('alvoDeTroca', () => {
  it('troca id numérico do caminho pelo vizinho', () => {
    const t = alvoDeTroca('https://api.x/users/123');
    expect(t?.tamperUrl).toBe('https://api.x/users/122');
    expect(t?.de).toBe('123');
    expect(t?.para).toBe('122');
  });
  it('prefere parâmetro de query numérico', () => {
    const t = alvoDeTroca('https://api.x/conta?id=10&nome=a');
    expect(t?.tamperUrl).toContain('id=9');
    expect(t?.onde).toContain('id');
  });
  it('devolve null quando não há id numérico', () => {
    expect(alvoDeTroca('https://api.x/users/me')).toBeNull();
  });
});

describe('avaliarIdor', () => {
  const troca = { onde: 'segmento do caminho', de: '123', para: '122' };
  it('acusa recurso aberto quando responde sem auth', () => {
    const a = avaliarIdor({ status: 200, tamanho: 500 }, { status: 404, tamanho: 0 }, { status: 200, tamanho: 500 }, troca, true);
    expect(a.some((x) => x.id === 'idor-sem-auth' && x.severidade === 'alta')).toBe(true);
  });
  it('sinaliza IDOR quando o id vizinho também retorna conteúdo', () => {
    const a = avaliarIdor({ status: 200, tamanho: 500 }, { status: 200, tamanho: 480 }, null, troca, true);
    expect(a.some((x) => x.id === 'idor-vizinho' && x.severidade === 'media')).toBe(true);
  });
  it('não sinaliza quando o vizinho é negado', () => {
    const a = avaliarIdor({ status: 200, tamanho: 500 }, { status: 403, tamanho: 0 }, null, troca, true);
    expect(a).toHaveLength(0);
  });
});

describe('avaliarRateLimit', () => {
  it('nada a dizer quando houve 429', () => {
    expect(avaliarRateLimit([200, 200, 429, 429], false)).toHaveLength(0);
  });
  it('nada a dizer quando há cabeçalho de limite', () => {
    expect(avaliarRateLimit([200, 200, 200], true)).toHaveLength(0);
  });
  it('acusa ausência de rate limit quando tudo passou sem sinal', () => {
    const a = avaliarRateLimit(Array(10).fill(200), false);
    expect(a.some((x) => x.id === 'sem-rate-limit')).toBe(true);
  });
});
