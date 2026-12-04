import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BarrasHorizontais, LinhaDoTempo } from './WazuhGraficos';

const barras = (itens: { valor: string; total: number }[], vazio = 'nada') => renderToStaticMarkup(h(BarrasHorizontais, { itens, vazio }));
const tempo = (totais: number[], porDia = false) => renderToStaticMarkup(h(LinhaDoTempo, {
  porDia, intervalos: totais.map((total, i) => ({ inicio: new Date(Date.UTC(2026, 10, 15, i)).toISOString(), total })),
}));

describe('BarrasHorizontais', () => {
  it('a maior barra ocupa 100% e as outras são proporcionais, com o número ao lado', () => {
    const html = barras([{ valor: 'sshd: brute force', total: 200 }, { valor: 'scan', total: 50 }]);
    expect(html).toContain('width:100%');
    expect(html).toContain('width:25%');
    expect(html).toContain('sshd: brute force');
    expect(html).toContain('>200<');
  });

  it('valor muito pequeno ainda aparece (largura mínima) e lista vazia mostra a mensagem', () => {
    expect(barras([{ valor: 'a', total: 1000 }, { valor: 'b', total: 1 }])).toContain('width:2%');
    const vazio = barras([], 'Nenhuma regra disparou.');
    expect(vazio).toContain('Nenhuma regra disparou.');
    expect(vazio).not.toContain('wazuh-barras__barra');
  });
});

describe('LinhaDoTempo', () => {
  it('uma coluna por intervalo, pico em 100% e intervalos sem alerta marcados como vazios', () => {
    const html = tempo([0, 14, 7, 0]);
    expect(html.match(/wazuh-tempo__coluna"/g)).toHaveLength(4);
    expect(html).toContain('height:100%');
    expect(html).toContain('height:50%');
    expect(html.match(/data-vazio="true"/g)).toHaveLength(2);
  });

  it('o rótulo acessível resume total e pico, e informa a unidade', () => {
    expect(tempo([2, 3])).toContain('Alertas por hora: 5 no período, pico de 3');
    expect(tempo([2, 3], true)).toContain('Alertas por dia');
  });

  it('sem intervalos mostra a mensagem em vez de um gráfico vazio', () => {
    const html = tempo([]);
    expect(html).toContain('Sem dados no período.');
    expect(html).not.toContain('wazuh-tempo__coluna');
  });
});
