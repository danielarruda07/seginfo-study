import { describe, expect, it } from 'vitest';
import { hostInterno, analisarWebhookSaida, avaliarWebhookEntrada } from './webhookTests.js';

describe('hostInterno', () => {
  it('marca metadata, localhost e faixas privadas', () => {
    expect(hostInterno('169.254.169.254')).toBe(true);
    expect(hostInterno('localhost')).toBe(true);
    expect(hostInterno('10.1.2.3')).toBe(true);
    expect(hostInterno('192.168.0.5')).toBe(true);
    expect(hostInterno('172.16.0.1')).toBe(true);
  });
  it('não marca host público', () => {
    expect(hostInterno('api.exemplo.com')).toBe(false);
    expect(hostInterno('8.8.8.8')).toBe(false);
    expect(hostInterno('172.32.0.1')).toBe(false);
  });
});

describe('analisarWebhookSaida', () => {
  it('acusa segredo na URL', () => {
    const a = analisarWebhookSaida('https://hook.x/cb?token=abc123', [{ nome: 'X-Signature', valor: 's' }], '{}');
    expect(a.some((x) => x.id === 'wh-segredo-url' && x.severidade === 'alta')).toBe(true);
  });
  it('acusa destino interno e falta de assinatura', () => {
    const a = analisarWebhookSaida('https://169.254.169.254/latest', [], '{}');
    expect(a.some((x) => x.id === 'wh-destino-interno')).toBe(true);
    expect(a.some((x) => x.id === 'wh-sem-assinatura-saida')).toBe(true);
  });
  it('acusa dado sensível no corpo', () => {
    const a = analisarWebhookSaida('https://hook.x/cb', [{ nome: 'X-Hub-Signature-256', valor: 's' }], '{"senha":"123"}');
    expect(a.some((x) => x.id === 'wh-dado-sensivel')).toBe(true);
  });
  it('acusa HTTP sem TLS', () => {
    const a = analisarWebhookSaida('http://hook.x/cb', [{ nome: 'X-Signature', valor: 's' }], '{}');
    expect(a.some((x) => x.id === 'wh-saida-http')).toBe(true);
  });
  it('diz que nada acendeu quando está tudo certo', () => {
    const a = analisarWebhookSaida('https://hook.x/cb', [{ nome: 'X-Hub-Signature-256', valor: 's' }], '{"id":1}');
    expect(a.some((x) => x.id === 'wh-saida-ok')).toBe(true);
  });
});

describe('avaliarWebhookEntrada', () => {
  it('acusa aceitação sem assinatura e com assinatura errada', () => {
    const a = avaliarWebhookEntrada(200, 200, null);
    expect(a.some((x) => x.id === 'wh-aceita-sem-assinatura' && x.severidade === 'alta')).toBe(true);
    expect(a.some((x) => x.id === 'wh-aceita-assinatura-errada' && x.severidade === 'alta')).toBe(true);
  });
  it('acusa falta de proteção de replay', () => {
    expect(avaliarWebhookEntrada(401, 401, 200).some((x) => x.id === 'wh-sem-replay')).toBe(true);
  });
  it('diz que validou quando tudo foi negado', () => {
    expect(avaliarWebhookEntrada(401, 403, null).some((x) => x.id === 'wh-entrada-ok')).toBe(true);
  });
});
