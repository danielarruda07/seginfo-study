import { describe, expect, it } from 'vitest';
import { cabecalhoProibido, separarCabecalhos } from './consoleRequisicao.js';

describe('cabecalhoProibido', () => {
  it('barra os reservados pelo fetch (host, content-length, connection, sec-/proxy-)', () => {
    for (const n of ['Host', 'content-length', 'Connection', 'Sec-Fetch-Mode', 'proxy-authorization', 'Transfer-Encoding']) {
      expect(cabecalhoProibido(n)).toBe(true);
    }
  });
  it('permite cabeçalhos comuns de teste de API', () => {
    for (const n of ['Authorization', 'Content-Type', 'Accept', 'X-API-Key', 'Cookie']) {
      expect(cabecalhoProibido(n)).toBe(false);
    }
  });
});

describe('separarCabecalhos', () => {
  it('aplica os válidos e junta os ignorados', () => {
    const { aplicar, ignorados } = separarCabecalhos([
      { nome: 'Authorization', valor: 'Bearer x' },
      { nome: 'Host', valor: 'evil' },
      { nome: 'Content-Type', valor: 'application/json' },
      { nome: 'Sec-Fetch-Site', valor: 'none' },
    ]);
    expect(aplicar.map((h) => h.nome)).toEqual(['Authorization', 'Content-Type']);
    expect(ignorados).toEqual(['Host', 'Sec-Fetch-Site']);
  });
});
