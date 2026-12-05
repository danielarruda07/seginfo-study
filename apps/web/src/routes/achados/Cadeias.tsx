import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from 'primereact/button';
import { avaliarCadeias, type CadeiaAvaliada, type SeveridadeAws } from '@seginfo/shared';
import { EmptyState, Pill, StatusStrip } from '@/components/InfraKit';
import { listarAchados, ROT_SEV } from '@/services/achados';

const TOM_SEV: Record<SeveridadeAws, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };

function Cadeia({ c }: { c: CadeiaAvaliada }) {
  const [aberta, setAberta] = useState(c.viavel);
  return (
    <article className="iv-card" style={{ marginBottom: '0.7rem' }}>
      <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between' }}>
        <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <Pill tone={c.viavel ? 'danger' : c.passosComAchado > 0 ? 'warning' : 'ok'} label={c.viavel ? 'Caminho aberto' : c.passosComAchado > 0 ? `${c.passosComAchado} de ${c.passos.length} passos` : 'Quebrada'} />
          {c.severidadeMax && <Pill tone={TOM_SEV[c.severidadeMax]} label={ROT_SEV[c.severidadeMax]} />}
          <strong>{c.cadeia.titulo}</strong>
        </div>
        <Button text size="small" icon={aberta ? 'pi pi-chevron-up' : 'pi pi-chevron-down'} label={aberta ? 'Recolher' : 'Ver passos'} onClick={() => setAberta(!aberta)} />
      </div>
      <p className="iv-muted" style={{ margin: '0.3rem 0' }}>{c.cadeia.impacto} <span className="mono">{c.cadeia.attack.join(', ')}</span></p>
      {aberta && (
        <ol style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
          {c.passos.map((p, i) => (
            <li key={p.nome} style={{ marginBottom: '0.6rem' }}>
              <div className="iv-row iv-wrap" style={{ gap: '0.4rem', alignItems: 'center' }}>
                <strong>{p.nome}</strong>
                <Pill tone={p.achados.length ? 'warning' : 'ok'} label={p.achados.length ? `${p.achados.length} achado(s) em aberto` : 'sem achado aberto'} />
                {c.eloMaisFraco === i && <Pill tone="info" label="Elo mais fraco: corrigir aqui quebra a cadeia" />}
              </div>
              <div className="iv-muted">Como quebrar: {p.quebra}</div>
              {p.achados.length > 0 && (
                <ul style={{ margin: '0.3rem 0 0', paddingLeft: '1rem' }}>
                  {p.achados.slice(0, 6).map((a) => (
                    <li key={a.chave}>
                      <Pill tone={TOM_SEV[a.severidade]} label={ROT_SEV[a.severidade]} /> {a.titulo}{a.aValidar && <> <Pill tone="muted" label="a validar" /></>}
                    </li>
                  ))}
                  {p.achados.length > 6 && <li className="iv-muted">… e mais {p.achados.length - 6}</li>}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
      {aberta && <p className="iv-muted" style={{ margin: '0.2rem 0 0' }}><strong>Detectar a cadeia:</strong> {c.cadeia.deteccao}</p>}
    </article>
  );
}

/** Cadeias de ataque: junta achados soltos no caminho que um invasor seguiria e mostra onde cortar. */
export function Cadeias() {
  const q = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const cadeias = useMemo(() => avaliarCadeias(q.data ?? []), [q.data]);
  if (q.isError) return <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os achados.</StatusStrip>;
  if (!q.data) return <p className="iv-muted">Carregando…</p>;
  if (q.data.length === 0) return <EmptyState icon="pi-sitemap" title="Sem achados" text="Importe achados para ver os caminhos de ataque." />;
  const abertas = cadeias.filter((c) => c.viavel).length;
  return (
    <div>
      <StatusStrip tone={abertas ? 'crit' : 'ok'} icon="pi-sitemap">
        {abertas ? `${abertas} caminho(s) de ataque com todos os passos em aberto.` : 'Nenhum caminho com todos os passos em aberto.'} A ligação é feita por palavras da área e do título:
        confira cada achado listado. Corrigir o elo mais fraco quebra a cadeia com menos trabalho; a severidade sozinha não mostra isso.
      </StatusStrip>
      <div className="iv-mt">{cadeias.map((c) => <Cadeia key={c.cadeia.id} c={c} />)}</div>
    </div>
  );
}
