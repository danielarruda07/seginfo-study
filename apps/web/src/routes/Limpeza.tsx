import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Checkbox } from 'primereact/checkbox';
import { InputText } from 'primereact/inputtext';
import { Button } from 'primereact/button';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import { executarLimpeza, getPreviaLimpeza, totalDeEventos, type CategoriaLimpeza, type ResultadoLimpeza } from '@/services/limpeza';
import { rotuloAmbiente } from '@/services/ambiente';

const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const dia = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');
const num = (n: number) => n.toLocaleString('pt-BR');

export function Limpeza() {
  const qc = useQueryClient();
  const previa = useQuery({ queryKey: ['limpeza-previa'], queryFn: getPreviaLimpeza, retry: false });
  const [cats, setCats] = useState<Set<CategoriaLimpeza>>(new Set());
  const [fontes, setFontes] = useState<Set<string>>(new Set());
  const [antesDe, setAntesDe] = useState('');
  const [manterFavoritos, setManterFavoritos] = useState(true);
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [res, setRes] = useState<ResultadoLimpeza | null>(null);

  const p = previa.data;
  const alternar = <T,>(s: Set<T>, v: T, fn: (n: Set<T>) => void) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); fn(n); };
  const fontesDosEventos = useMemo(() => [...new Set((p?.eventos ?? []).filter((e) => e.ambiente !== 'producao').map((e) => e.fonte))].sort(), [p]);
  const lista = [...fontes];

  const nLab = p ? totalDeEventos(p, 'laboratorio', lista) : 0;
  const nNao = p ? totalDeEventos(p, 'nao_classificado', lista) : 0;
  const estimativa = (cats.has('eventos-laboratorio') ? nLab : 0) + (cats.has('eventos-nao-classificado') ? nNao : 0)
    + (cats.has('laudos') ? p?.laudos.total ?? 0 : 0) + (cats.has('artefatos') ? (p?.artefatos.total ?? 0) - (manterFavoritos ? p?.artefatos.favoritos ?? 0 : 0) : 0);
  const prontoParaApagar = cats.size > 0 && p !== undefined && confirmacao === p.palavraDeConfirmacao;

  const apagar = useMutation({
    mutationFn: () => executarLimpeza({
      categorias: [...cats], antesDe: antesDe ? new Date(`${antesDe}T00:00:00`).toISOString() : undefined,
      fontes: lista.length ? lista : undefined, manterFavoritos, confirmacao,
    }),
    onSuccess: (r) => { setRes(r); setErro(null); setConfirmacao(''); setCats(new Set()); void qc.invalidateQueries(); },
    onError: (e) => setErro(erroDe(e, 'Não foi possível apagar.')),
  });

  const linha = ({ id, titulo, texto, total }: { id: CategoriaLimpeza; titulo: string; texto: string; total: number }) => (
    <label key={id} className="iv-row" style={{ gap: '0.6rem', alignItems: 'flex-start', padding: '0.4rem 0' }}>
      <Checkbox inputId={id} checked={cats.has(id)} onChange={() => alternar(cats, id, setCats)} disabled={total === 0} />
      <span><strong>{titulo}</strong> <Pill label={num(total)} /><div className="iv-muted">{texto}</div></span>
    </label>
  );

  return (
    <div>
      <PageHeader title="Limpar dados do laboratório antigo"
        subtitle="Apaga do app os eventos, laudos e artefatos do laboratório antigo para que a visão de produção não fique poluída. Os eventos de produção nunca entram nesta limpeza." />
      <StatusStrip tone="warn" icon="pi-exclamation-triangle">
        <strong>Não tem como desfazer pelo app.</strong> Antes de apagar, faça um backup (Meu Ambiente, Armazenamento). Backups já enviados continuam com os dados antigos,
        e esta tela <strong>não toca no Wazuh</strong> nem no indexador: agentes e índices antigos de lá são limpos do lado do Wazuh.
      </StatusStrip>

      {previa.isError && <StatusStrip tone="crit" icon="pi-times-circle">Não foi possível consultar o que existe. Verifique se a API está no ar.</StatusStrip>}
      {!p && !previa.isError && <p className="iv-muted">Contando…</p>}

      {p && (
        <>
          <div className="iv-kpis iv-mt">
            <Kpi label="Eventos de laboratório" icon="pi-bug" value={num(p.eventos.filter((e) => e.ambiente === 'laboratorio').reduce((n, e) => n + e.total, 0))} />
            <Kpi label="Eventos não classificados" icon="pi-question-circle" value={num(p.eventos.filter((e) => e.ambiente === 'nao_classificado').reduce((n, e) => n + e.total, 0))} />
            <Kpi label="Eventos de produção (protegidos)" icon="pi-shield" value={num(p.eventos.filter((e) => e.ambiente === 'producao').reduce((n, e) => n + e.total, 0))} />
            <Kpi label="Laudos" icon="pi-file-check" value={num(p.laudos.total)} />
            <Kpi label="Artefatos" icon="pi-folder-open" value={num(p.artefatos.total)} hint={`${p.artefatos.favoritos} favoritos · ${p.artefatos.ocorrencias} ocorrências`} />
          </div>

          <section className="iv-card iv-mt">
            <h3 style={{ marginTop: 0 }}>De onde vêm os eventos</h3>
            {p.eventos.length === 0 ? <EmptyState icon="pi-check-circle" title="Nenhum evento guardado" /> : (
              <table className="iv-table" style={{ width: '100%' }}>
                <thead><tr><th>Ambiente</th><th>Fonte</th><th>Eventos</th><th>Mais antigo</th><th>Mais recente</th></tr></thead>
                <tbody>
                  {p.eventos.map((e) => (
                    <tr key={`${e.ambiente}|${e.fonte}`}>
                      <td><Pill label={rotuloAmbiente(e.ambiente)} tone={e.ambiente === 'producao' ? 'ok' : undefined} /></td>
                      <td>{e.fonte}</td><td>{num(e.total)}</td><td>{dia(e.maisAntigo)}</td><td>{dia(e.maisRecente)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="iv-muted" style={{ marginBottom: 0 }}>
              Eventos "não classificados" incluem, por exemplo, o firewall (o FortiGate não diz de que ambiente é). Confira a fonte antes de apagar.
            </p>
          </section>

          <section className="iv-card iv-mt">
            <h3 style={{ marginTop: 0 }}>O que apagar</h3>
            {linha({ id: 'eventos-laboratorio', titulo: 'Eventos do laboratório', total: nLab, texto: 'Honeypots e agentes do range (Radar e alertas do Wazuh).' })}
            {linha({ id: 'eventos-nao-classificado', titulo: 'Eventos não classificados', total: nNao, texto: 'Sem ambiente definido (inclui o firewall).' })}
            {linha({ id: 'laudos', titulo: 'Laudos e investigações', total: p.laudos.total, texto: 'Dossiês dos alvos do laboratório (arquivos, persistência, processos, conexões).' })}
            {linha({ id: 'artefatos', titulo: 'Biblioteca de artefatos', total: p.artefatos.total, texto: 'Amostras, hashes e ocorrências guardadas das investigações.' })}

            {(cats.has('eventos-laboratorio') || cats.has('eventos-nao-classificado')) && fontesDosEventos.length > 0 && (
              <div className="iv-mt">
                <strong>Só estas fontes de evento</strong> <span className="iv-muted">(nada marcado = todas)</span>
                <div className="iv-row iv-wrap" style={{ gap: '0.8rem', marginTop: '0.3rem' }}>
                  {fontesDosEventos.map((f) => (
                    <label key={f} className="iv-row" style={{ gap: '0.3rem', alignItems: 'center' }}>
                      <Checkbox inputId={`f-${f}`} checked={fontes.has(f)} onChange={() => alternar(fontes, f, setFontes)} />{f}
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className="iv-row iv-wrap iv-mt" style={{ gap: '1rem', alignItems: 'center' }}>
              <label>Apagar só o que for anterior a <input type="date" value={antesDe} onChange={(e) => setAntesDe(e.target.value)} aria-label="Apagar anterior a" /></label>
              <span className="iv-muted">{antesDe ? '' : 'sem data = tudo da categoria'}</span>
            </div>
            {cats.has('artefatos') && (
              <label className="iv-row iv-mt" style={{ gap: '0.5rem', alignItems: 'center' }}>
                <Checkbox inputId="fav" checked={manterFavoritos} onChange={(e) => setManterFavoritos(!!e.checked)} /> Manter os artefatos favoritos
              </label>
            )}
            {antesDe && <p className="iv-muted">Com data, a contagem acima mostra o total da categoria; a quantidade apagada será menor.</p>}
          </section>

          <section className="iv-card iv-mt">
            <h3 style={{ marginTop: 0 }}>Confirmar</h3>
            <p style={{ marginTop: 0 }}>{cats.size === 0 ? 'Escolha o que apagar.' : <>Vai apagar até <strong>{num(estimativa)}</strong> registros.</>}</p>
            <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
              <InputText value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} placeholder={`Digite ${p.palavraDeConfirmacao}`} aria-label="Palavra de confirmação" />
              <Button label={apagar.isPending ? 'Apagando…' : 'Apagar definitivamente'} icon="pi pi-trash" severity="danger" disabled={!prontoParaApagar} loading={apagar.isPending} onClick={() => apagar.mutate()} />
            </div>
            {erro && <StatusStrip tone="crit" icon="pi-times-circle">{erro}</StatusStrip>}
            {res && (
              <StatusStrip tone="ok" icon="pi-check-circle">
                Apagado: {num(res.removidos.eventos)} eventos, {num(res.removidos.laudos)} laudos e {num(res.removidos.artefatos)} artefatos.
              </StatusStrip>
            )}
          </section>
        </>
      )}
    </div>
  );
}
