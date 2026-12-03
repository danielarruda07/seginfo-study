import { describe, expect, it } from 'vitest';
import { resolverUrl, montarCaminhos, classificarAchado } from './descobertaConteudo.js';

describe('resolverUrl (escopo travado)', () => {
  it('junta a palavra à base na mesma origem', () => {
    expect(resolverUrl('https://host/app', 'admin')).toBe('https://host/app/admin');
    expect(resolverUrl('https://host/app/', '/admin')).toBe('https://host/app/admin');
    expect(resolverUrl('https://host', 'robots.txt')).toBe('https://host/robots.txt');
  });
  it('descarta candidato absoluto que escapa para outra origem', () => {
    expect(resolverUrl('https://host/app', 'http://evil.com/x')).toBeNull();
  });
  it('neutraliza protocolo-relativo: vira caminho na própria origem, nunca em outra', () => {
    const r = resolverUrl('https://host/app', '//evil.com/x');
    expect(r).not.toBeNull();
    expect(new URL(r!).origin).toBe('https://host');
  });
});

describe('montarCaminhos', () => {
  it('dedup, ignora comentários e aplica extensões só em palavras sem ponto', () => {
    const c = montarCaminhos(['admin', 'admin', '# comentário', 'backup', 'robots.txt'], ['.bak', 'zip']);
    expect(c).toContain('admin');
    expect(c).toContain('backup.bak');
    expect(c).toContain('backup.zip');
    expect(c).not.toContain('robots.txt.bak'); // já tem ponto
    expect(c.filter((x) => x === 'admin')).toHaveLength(1);
  });
  it('respeita o limite máximo', () => {
    const muitas = Array.from({ length: 500 }, (_, i) => `p${i}`);
    expect(montarCaminhos(muitas, [], 250)).toHaveLength(250);
  });
});

describe('classificarAchado', () => {
  it('encontrado / protegido / redireciona / ignora', () => {
    expect(classificarAchado(200)).toBe('encontrado');
    expect(classificarAchado(204)).toBe('encontrado');
    expect(classificarAchado(301)).toBe('redireciona');
    expect(classificarAchado(302)).toBe('redireciona');
    expect(classificarAchado(401)).toBe('protegido');
    expect(classificarAchado(403)).toBe('protegido');
    expect(classificarAchado(404)).toBeNull();
    expect(classificarAchado(500)).toBeNull();
  });
});
