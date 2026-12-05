import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DataTable } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { Button } from 'primereact/button';
import { classificar, FRENTES, frenteDaTarefa, ROTULO_FRENTE, type Frente, type SeveridadeAws, type StatusTarefa, type TipoTarefa } from '@seginfo/shared';
import { EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import { listarAchados, ROT_SEV } from '@/services/achados';
import { ROT_STATUS_TAREFA, ROT_TIPO_TAREFA, apagarTarefa, criarTarefa, gerarTarefas, listarTarefas, mudarTarefa, type Tarefa } from '@/services/seguranca';

const TOM_SEV: Record<SeveridadeAws, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };
const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const dia = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');

export function Tarefas() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['tarefas'], queryFn: listarTarefas, retry: false });
  const [status, setStatus] = useState<string | null>('abertas');
  const [tipo, setTipo] = useState<TipoTarefa | null>(null);
  const [frente, setFrente] = useState<Frente | null>(null);
  const achados = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const porChave = useMemo(() => new Map((achados.data ?? []).map((a) => [a.chave, classificar(a).frente])), [achados.data]);
  const [novo, setNovo] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const refrescar = () => void qc.invalidateQueries({ queryKey: ['tarefas'] });
  const falha = (e: unknown) => setMsg(erroDe(e, 'Não foi possível concluir.'));

  const criar = useMutation({ mutationFn: () => criarTarefa({ titulo: novo.trim(), tipo: 'processo' }), onSuccess: () => { setNovo(''); setMsg(null); refrescar(); }, onError: falha });
  const mudar = useMutation({ mutationFn: (p: { id: string; status?: StatusTarefa; responsavel?: string | null }) => mudarTarefa(p.id, { ...(p.status ? { status: p.status } : {}), ...(p.responsavel !== undefined ? { responsavel: p.responsavel } : {}) }), onSuccess: refrescar, onError: falha });
  const apagar = useMutation({ mutationFn: apagarTarefa, onSuccess: refrescar, onError: falha });
  const gerar = useMutation({
    mutationFn: gerarTarefas,
    onSuccess: (r) => { setMsg(`${r.criadas} tarefa(s) criada(s), ${r.jaExistiam} já existiam.`); refrescar(); },
    onError: falha,
  });

  const linhas = useMemo(() => (q.data?.tarefas ?? []).filter((t) => {
    if (status === 'abertas' && t.status === 'feita') return false;
    if (status && status !== 'abertas' && t.status !== status) return false;
    if (frente && frenteDaTarefa(t, porChave) !== frente) return false;
    return !tipo || t.tipo === tipo;
  }), [q.data, status, tipo, frente, porChave]);
  const r = q.data?.resumo;

  return (
    <>
      {r && (
        <div className="iv-kpis">
          <Kpi label="Abertas" icon="pi-list" value={r.abertas} />
          <Kpi label="Atrasadas" icon="pi-clock" value={r.atrasadas} tone={r.atrasadas > 0 ? 'danger' : undefined} />
          <Kpi label="Feitas" icon="pi-check-circle" value={r.feitas} />
          <Kpi label="Correção" icon="pi-wrench" value={r.porTipo.correcao} />
          <Kpi label="Testes e detecção" icon="pi-shield" value={r.porTipo['teste-red'] + r.porTipo['deteccao-blue']} />
        </div>
      )}
      <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Button label="Gerar dos achados em aberto" icon="pi pi-bolt" size="small" onClick={() => gerar.mutate({ fonte: 'achados' })} loading={gerar.isPending} />
        <Button label="Gerar testes sugeridos (red/blue)" icon="pi pi-flag" size="small" outlined onClick={() => gerar.mutate({ fonte: 'playbook' })} loading={gerar.isPending} />
        <span className="iv-muted">Não duplica: cada achado e cada teste gera uma tarefa só.</span>
      </div>
      <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={status} onChange={(e) => setStatus(e.value as string | null)} showClear placeholder="Todos os status" aria-label="Filtrar por status"
          options={[{ label: 'Em aberto', value: 'abertas' }, ...Object.entries(ROT_STATUS_TAREFA).map(([value, label]) => ({ label, value }))]} />
        <Dropdown value={tipo} onChange={(e) => setTipo(e.value as TipoTarefa | null)} showClear placeholder="Todo tipo" aria-label="Filtrar por tipo"
          options={Object.entries(ROT_TIPO_TAREFA).map(([value, label]) => ({ label, value }))} />
        <Dropdown value={frente} onChange={(e) => setFrente(e.value as Frente | null)} showClear placeholder="Toda frente" aria-label="Filtrar por frente"
          options={FRENTES.map((f) => ({ label: ROTULO_FRENTE[f], value: f }))} />
        <InputText value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Nova tarefa manual…" aria-label="Nova tarefa" style={{ minWidth: '16rem' }}
          onKeyDown={(e) => { if (e.key === 'Enter' && novo.trim()) criar.mutate(); }} />
        <Button icon="pi pi-plus" size="small" aria-label="Adicionar tarefa" disabled={!novo.trim()} onClick={() => criar.mutate()} />
        <span className="iv-muted">{linhas.length} de {q.data?.tarefas.length ?? 0}</span>
      </div>
      {msg && <StatusStrip tone="ok" icon="pi-info-circle">{msg}</StatusStrip>}
      {q.isError && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar as tarefas.</StatusStrip>}
      {q.data && q.data.tarefas.length === 0 ? (
        <EmptyState icon="pi-list" title="Nenhuma tarefa ainda" text="Gere a partir dos achados e do playbook, ou importe o consolidado na aba Importar." />
      ) : (
        <DataTable value={linhas} className="iv-mt" size="small" dataKey="id" paginator rows={20} emptyMessage="Nada com esses filtros." expandedRows={undefined}>
          <Column header="Prioridade" style={{ width: '7rem' }} body={(t: Tarefa) => <Pill tone={TOM_SEV[t.prioridade]} label={ROT_SEV[t.prioridade]} />} />
          <Column header="Tarefa" body={(t: Tarefa) => (
            <details>
              <summary><strong>{t.titulo}</strong> <span className="iv-muted">· {ROT_TIPO_TAREFA[t.tipo]}</span></summary>
              {t.descricao && <pre style={{ whiteSpace: 'pre-wrap', margin: '0.4rem 0 0', fontFamily: 'inherit', fontSize: '0.85rem' }}>{t.descricao}</pre>}
            </details>
          )} />
          <Column header="Frente" style={{ width: '9rem' }} body={(t: Tarefa) => <Pill tone="info" label={ROTULO_FRENTE[frenteDaTarefa(t, porChave)]} />} />
        <Column header="Prazo" style={{ width: '8rem' }} body={(t: Tarefa) => {
            const atrasada = t.status !== 'feita' && t.prazo !== null && Date.parse(t.prazo) < Date.now();
            return <span className={atrasada ? 'iv-danger' : undefined}>{dia(t.prazo)}{atrasada ? ' (atrasada)' : ''}</span>;
          }} />
          <Column header="Status" style={{ width: '11rem' }} body={(t: Tarefa) => (
            <Dropdown value={t.status} aria-label="Status da tarefa" options={Object.entries(ROT_STATUS_TAREFA).map(([value, label]) => ({ label, value }))}
              onChange={(e) => mudar.mutate({ id: t.id, status: e.value as StatusTarefa })} style={{ width: '100%' }} />
          )} />
          <Column header="" style={{ width: '4rem' }} body={(t: Tarefa) => (
            <Button icon="pi pi-trash" text size="small" severity="danger" aria-label="Apagar tarefa" onClick={() => { if (window.confirm('Apagar esta tarefa?')) apagar.mutate(t.id); }} />
          )} />
        </DataTable>
      )}
    </>
  );
}
