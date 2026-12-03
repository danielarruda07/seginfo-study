import { describe, expect, it } from 'vitest';
import { respostaExpoeSchema, alvoDeTroca, avaliarIdor, avaliarRateLimit, avaliarBolaDoisTokens, analisarJwt } from './apiTests.js';

/** Monta um JWT de teste a partir de header/payload (assinatura fake). */
function jwtDe(header: object, payload: object, assinatura = 'sig'): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b(header)}.${b(payload)}.${assinatura}`;
}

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
  it('reporta rate limit observado quando houve 429', () => {
    const a = avaliarRateLimit([200, 200, 429, 429], false);
    expect(a.some((x) => x.id === 'rate-limit-ok' && x.severidade === 'info')).toBe(true);
  });
  it('reporta cabeçalho de limite presente', () => {
    const a = avaliarRateLimit([200, 200, 200], true);
    expect(a.some((x) => x.id === 'rate-limit-header' && x.severidade === 'info')).toBe(true);
  });
  it('acusa ausência de rate limit quando tudo passou sem sinal', () => {
    const a = avaliarRateLimit(Array(10).fill(200), false);
    expect(a.some((x) => x.id === 'sem-rate-limit' && x.severidade === 'media')).toBe(true);
  });
});

describe('avaliarBolaDoisTokens', () => {
  it('acusa BOLA quando B lê o objeto de A com tamanho parecido', () => {
    const a = avaliarBolaDoisTokens({ status: 200, tamanho: 1000 }, { status: 200, tamanho: 980 });
    expect(a.some((x) => x.id === 'bola-dois-tokens' && x.severidade === 'alta')).toBe(true);
  });
  it('marca possível BOLA quando B recebe 2xx de tamanho diferente', () => {
    const a = avaliarBolaDoisTokens({ status: 200, tamanho: 1000 }, { status: 200, tamanho: 50 });
    expect(a.some((x) => x.id === 'bola-dois-tokens-parcial' && x.severidade === 'media')).toBe(true);
  });
  it('considera protegido quando B é negado', () => {
    const a = avaliarBolaDoisTokens({ status: 200, tamanho: 1000 }, { status: 403, tamanho: 0 });
    expect(a.some((x) => x.id === 'bola-protegido')).toBe(true);
  });
  it('não opina sem base de A', () => {
    expect(avaliarBolaDoisTokens({ status: 404, tamanho: 0 }, { status: 200, tamanho: 500 })).toHaveLength(0);
  });
});

describe('analisarJwt', () => {
  it('sinaliza alg:none como alta', () => {
    const r = analisarJwt(jwtDe({ alg: 'none', typ: 'JWT' }, { sub: '1', exp: Math.floor(Date.now() / 1000) + 3600 }, ''));
    expect(r.decodificou).toBe(true);
    expect(r.achados.some((x) => x.id === 'jwt-alg-none' && x.severidade === 'alta')).toBe(true);
  });
  it('sinaliza falta de exp e claim de autorização', () => {
    const r = analisarJwt(jwtDe({ alg: 'HS256' }, { sub: '1', role: 'admin' }));
    expect(r.achados.some((x) => x.id === 'jwt-sem-exp')).toBe(true);
    expect(r.achados.some((x) => x.id === 'jwt-claim-autz')).toBe(true);
    expect(r.achados.some((x) => x.id === 'jwt-hs')).toBe(true);
  });
  it('aceita Bearer e detecta vida longa', () => {
    const iat = Math.floor(Date.now() / 1000);
    const r = analisarJwt('Bearer ' + jwtDe({ alg: 'RS256' }, { iat, exp: iat + 7 * 86400 }));
    expect(r.decodificou).toBe(true);
    expect(r.expiraEm).not.toBeNull();
    expect(r.achados.some((x) => x.id === 'jwt-vida-longa')).toBe(true);
  });
  it('não quebra com token que não é JWT', () => {
    const r = analisarJwt('abc123');
    expect(r.decodificou).toBe(false);
    expect(r.achados.some((x) => x.id === 'jwt-formato')).toBe(true);
  });
});
