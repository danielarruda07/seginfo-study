import { describe, expect, it } from 'vitest';
import { ACOES, POLITICA_SEGURA, decidir, validarIpBloqueio, type PoliticaResposta } from '@seginfo/shared';

const pol = (p: Partial<PoliticaResposta> = {}): PoliticaResposta => ({ ...POLITICA_SEGURA, ...p });

describe('validação de IP para bloqueio', () => {
  it('aceita IP público e recusa interno, reservado e documentação', () => {
    expect(validarIpBloqueio('8.8.4.4').ok).toBe(true);
    for (const ip of ['10.0.0.5', '192.168.1.1', '172.20.1.1', '127.0.0.1', '169.254.169.254', '100.64.1.1', '0.0.0.0', '224.0.0.1', '203.0.113.9']) {
      expect(validarIpBloqueio(ip), ip).toEqual({ ok: false, motivo: 'nao-publico' });
    }
  });
  it('recusa texto estranho, inclusive tentativa de injeção de comando', () => {
    for (const ip of ['', 'abc', '1.2.3.4; rm -rf /', '1.2.3.4 && id', '$(whoami)', '999.1.1.1', '1.2.3']) {
      expect(validarIpBloqueio(ip).motivo, ip).toBe('formato-invalido');
    }
  });
  it('IPv6: só global unicast público', () => {
    expect(validarIpBloqueio('2606:4700:4700::1111').ok).toBe(true);
    expect(validarIpBloqueio('::1').motivo).toBe('nao-publico');
    expect(validarIpBloqueio('fe80::1').motivo).toBe('nao-publico');
    expect(validarIpBloqueio('fc00::1').motivo).toBe('nao-publico');
    expect(validarIpBloqueio('2001:db8::1').motivo).toBe('nao-publico');
  });
  it('respeita a lista de protegidos (IP e faixa)', () => {
    expect(validarIpBloqueio('8.8.4.4', ['8.8.4.0/24']).motivo).toBe('ip-protegido');
    expect(validarIpBloqueio('8.8.4.4', ['8.8.4.4']).motivo).toBe('ip-protegido');
    expect(validarIpBloqueio('8.8.5.4', ['8.8.4.0/24']).ok).toBe(true);
  });
});

describe('decisão de autonomia', () => {
  const ev = { acao: 'bloquear-ip' as const, ip: '8.8.4.4', confianca: 'alta' as const };

  it('sem configuração, tudo é só sugestão', () => {
    const d = decidir(ev, pol());
    expect(d.nivel).toBe('sugerir');
    expect(d.executaSozinho).toBe(false);
  });
  it('bloqueio de IP automático só com confiança alta', () => {
    const p = pol({ nivelPorAcao: { 'bloquear-ip': 'automatico' } });
    expect(decidir(ev, p).executaSozinho).toBe(true);
    const d = decidir({ ...ev, confianca: 'media' }, p);
    expect(d.nivel).toBe('aprovar');
    expect(d.exigeAprovacao).toBe(true);
  });
  it('disjuntor: acima do limite por hora volta a pedir aprovação', () => {
    const p = pol({ nivelPorAcao: { 'bloquear-ip': 'automatico' }, maxBloqueiosPorHora: 5 });
    expect(decidir(ev, p, 4).executaSozinho).toBe(true);
    expect(decidir(ev, p, 5).nivel).toBe('aprovar');
  });
  it('IP interno ou protegido nunca é bloqueado, nem manualmente', () => {
    const p = pol({ nivelPorAcao: { 'bloquear-ip': 'automatico' }, ipsProtegidos: ['8.8.4.0/24'] });
    expect(decidir({ ...ev, ip: '10.1.1.1' }, p).nivel).toBe('observar');
    const d = decidir(ev, p);
    expect(d.nivel).toBe('observar');
    expect(d.recusadoPor).toEqual(['ip-protegido']);
  });
  it('ação que mexe em dinheiro nunca é automática, mesmo configurada', () => {
    const tudo: PoliticaResposta = pol({ nivelPorAcao: { 'reter-saque': 'automatico', 'bloquear-conta': 'automatico', estornar: 'automatico', 'encerrar-sessoes': 'automatico' } });
    expect(decidir({ acao: 'reter-saque', confianca: 'alta' }, tudo).nivel).toBe('aprovar');
    expect(decidir({ acao: 'bloquear-conta', confianca: 'alta' }, tudo).nivel).toBe('aprovar');
    expect(decidir({ acao: 'estornar', confianca: 'alta' }, tudo).nivel).toBe('sugerir');
    expect(decidir({ acao: 'encerrar-sessoes', confianca: 'alta' }, tudo).nivel).toBe('aprovar');
  });
  it('chave geral desliga tudo', () => {
    const p = pol({ nivelPorAcao: { 'bloquear-ip': 'automatico' }, killSwitch: true });
    const d = decidir(ev, p);
    expect(d.nivel).toBe('observar');
    expect(d.recusadoPor).toEqual(['kill-switch']);
  });
  it('o tempo do bloqueio nunca passa do teto da ação', () => {
    expect(decidir(ev, pol({ ttlPadraoMin: 99999 })).ttlMin).toBe(ACOES['bloquear-ip'].ttlMaxMin);
    expect(decidir({ acao: 'notificar', confianca: 'baixa' }, pol()).ttlMin).toBeNull();
  });
  it('nenhuma ação que toca dinheiro tem teto automático', () => {
    for (const a of Object.values(ACOES)) if (a.tocaDinheiro) expect(a.nivelMaximo).not.toBe('automatico');
  });
});
