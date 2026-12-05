import { describe, expect, it } from 'vitest';
import { ConsolidadoInSchema } from '@seginfo/shared';
import { blocosMarkdown, prepararConsolidado } from './seguranca';

describe('markdown leve', () => {
  it('separa títulos, listas, código, tabelas e parágrafos', () => {
    const b = blocosMarkdown(['# Título', '', 'linha um', 'linha dois', '', '- a', '- b', '1. c', '', '```', 'x = 1', '```', '| a | b |', '|---|---|', '| 1 | 2 |'].join('\n'));
    expect(b[0]).toEqual({ tipo: 'titulo', nivel: 1, texto: 'Título' });
    expect(b[1]).toEqual({ tipo: 'paragrafo', texto: 'linha um linha dois' });
    expect(b[2]).toEqual({ tipo: 'lista', itens: ['a', 'b', 'c'] });
    expect(b[3]).toEqual({ tipo: 'codigo', texto: 'x = 1' });
    expect(b[4]).toMatchObject({ tipo: 'codigo' });
    expect((b[4] as { texto: string }).texto.split('\n')).toHaveLength(3); // tabela inteira num bloco só
    expect(b).toHaveLength(5);
  });
  it('não interpreta HTML: o texto fica como texto', () => {
    const b = blocosMarkdown('<script>alert(1)</script>');
    expect(b).toEqual([{ tipo: 'paragrafo', texto: '<script>alert(1)</script>' }]);
  });
  it('bloco de código sem fechar não perde o texto', () => {
    expect(blocosMarkdown('```\nabc')).toEqual([{ tipo: 'codigo', texto: 'abc' }]);
  });
});

describe('preparar o consolidado antes de enviar', () => {
  const base = ConsolidadoInSchema.parse({
    origem: 'p',
    achados: [{ id: 'a', severidade: 'alta', area: 'RDS', recurso: 'multitenant-instance-1', titulo: 'RDS multitenant-instance-1 sem criptografia na conta 123456789012', nota: 'arn:aws:iam::123456789012:root' }],
    tarefas: [{ titulo: 'Conta 123456789012', descricao: 'ver 123456789012' }],
    documentos: [{ titulo: 'Doc 123456789012', conteudo: 'conta 123456789012' }],
  });
  it('mascara a conta em tudo e, se pedido, os nomes de recurso', () => {
    const r = prepararConsolidado(base, false, true);
    expect(JSON.stringify(r)).not.toMatch(/\b\d{12}\b/);
    expect(r.achados[0].recurso).toBe('multitenant-instance-1');
    const m = prepararConsolidado(base, true, true);
    expect(m.achados[0].recurso).toBe('mult***-1');
    expect(m.achados[0].titulo).toContain('mult***-1');
  });
  it('sem máscara, devolve o conteúdo como está', () => {
    expect(prepararConsolidado(base, false, false)).toEqual(base);
  });
});
