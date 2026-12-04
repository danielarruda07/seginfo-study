import type { WazuhContagem, WazuhIntervalo } from '@/services/wazuh';

/**
 * Gráficos do painel do Wazuh em CSS puro (sem biblioteca): barras horizontais para os rankings
 * e colunas verticais para a linha do tempo. O número ao lado de cada barra é o dado; a barra só ajuda a comparar.
 */

/** Barras horizontais proporcionais ao maior valor da lista. */
export function BarrasHorizontais({ itens, vazio }: { itens: WazuhContagem[]; vazio: string }) {
  if (itens.length === 0) return <p className="in-muted-p">{vazio}</p>;
  const maior = Math.max(...itens.map((i) => i.total), 1);
  return (
    <ul className="wazuh-barras" role="list">
      {itens.map((i) => (
        <li key={i.valor} className="wazuh-barras__linha">
          <span className="wazuh-barras__rotulo" title={i.valor}>{i.valor}</span>
          <span className="wazuh-barras__trilho" aria-hidden="true">
            <span className="wazuh-barras__barra" style={{ width: `${Math.max((i.total / maior) * 100, 2)}%` }} />
          </span>
          <span className="wazuh-barras__valor mono">{i.total.toLocaleString('pt-BR')}</span>
        </li>
      ))}
    </ul>
  );
}

const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Colunas verticais, uma por intervalo (hora ou dia). A altura é proporcional ao maior total da janela. */
export function LinhaDoTempo({ intervalos, porDia }: { intervalos: WazuhIntervalo[]; porDia: boolean }) {
  if (intervalos.length === 0) return <p className="in-muted-p">Sem dados no período.</p>;
  const rotulo = (i: WazuhIntervalo) => (porDia ? dia(i.inicio) : hora(i.inicio));
  const maior = Math.max(...intervalos.map((i) => i.total), 1);
  const soma = intervalos.reduce((s, i) => s + i.total, 0);
  const meio = intervalos[Math.floor(intervalos.length / 2)];
  const primeiro = intervalos[0];
  const ultimo = intervalos[intervalos.length - 1];
  return (
    <figure className="wazuh-tempo" aria-label={`Alertas por ${porDia ? 'dia' : 'hora'}: ${soma.toLocaleString('pt-BR')} no período, pico de ${maior.toLocaleString('pt-BR')}`}>
      <div className="wazuh-tempo__colunas">
        {intervalos.map((i) => (
          <div key={i.inicio} className="wazuh-tempo__coluna" title={`${porDia ? dia(i.inicio) : `${dia(i.inicio)} ${hora(i.inicio)}`}: ${i.total.toLocaleString('pt-BR')} alerta(s)`}>
            <span className="wazuh-tempo__barra" data-vazio={i.total === 0 ? 'true' : undefined}
              style={{ height: i.total === 0 ? undefined : `${Math.max((i.total / maior) * 100, 4)}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="wazuh-tempo__eixo" aria-hidden="true">
        <span>{rotulo(primeiro)}</span>
        <span>{rotulo(meio)}</span>
        <span>{rotulo(ultimo)}</span>
      </figcaption>
    </figure>
  );
}
