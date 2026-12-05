import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TabView, TabPanel } from 'primereact/tabview';
import { DataTable } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { MultiSelect } from 'primereact/multiselect';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { InputNumber } from 'primereact/inputnumber';
import { Checkbox } from 'primereact/checkbox';
import { Dialog } from 'primereact/dialog';
import { Button } from 'primereact/button';
import { analisarColeta, mascararAchado, relatorioDeAchados, SLA_DIAS, type SeveridadeAws } from '@seginfo/shared';
import { ExportarRelatorio } from '@/components/ExportarRelatorio';
import { Tarefas } from './achados/Tarefas';
import { Playbook } from './achados/Playbook';
import { Conhecimento } from './achados/Conhecimento';
import { ImportarConsolidado } from './achados/ImportarConsolidado';
import { PageHeader } from '@/components/ui/PageHeader';
import { Bar, EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import {
  aceitarAchado, achadosDaColeta, apagarAchado, getEvolucao, getPainel, importarVarredura, listarAchados, tratarAchado,
  ROT_MOTIVO, ROT_SEV, ROT_STATUS, type AchadoEnvio, type AchadoLinha, type ResultadoVarredura,
} from '@/services/achados';

const TOM_SEV: Record<SeveridadeAws, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };
const TOM_STATUS = { aberto: 'warning', 'em-andamento': 'info', corrigido: 'ok', 'risco-aceito': 'muted' } as const;
const SEVS: SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const dia = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');

function MeuDia() {
  const q = useQuery({ queryKey: ['achados-painel'], queryFn: getPainel, retry: false });
  if (q.isError) return <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar o painel.</StatusStrip>;
  const p = q.data;
  if (!p) return <p className="iv-muted">Carregando…</p>;
  const i = p.indicadores;
  return (
    <>
      <div className="iv-kpis">
        {SEVS.map((s) => <Kpi key={s} label={`${ROT_SEV[s]} abertas`} icon="pi-flag" value={i.abertosPorSeveridade[s]} tone={i.abertosPorSeveridade[s] > 0 && s !== 'baixa' ? (s === 'media' ? 'warning' : 'danger') : undefined} hint={i.mttrDias[s] === null ? `prazo ${SLA_DIAS[s]} d` : `prazo ${SLA_DIAS[s]} d · corrigidas em ${i.mttrDias[s]} d`} />)}
        <Kpi label="Fora do prazo" icon="pi-clock" value={i.vencidos} tone={i.vencidos > 0 ? 'danger' : undefined} />
        <Kpi label="Pontuação" icon="pi-chart-line" value={i.pontuacao} hint={i.taxaReabertura === null ? 'sem reabertura medida' : `reabertura ${Math.round(i.taxaReabertura * 100)}%`} />
      </div>
      <h3 className="iv-section-label iv-mt">Para hoje ({p.meuDia.length})</h3>
      {p.meuDia.length === 0 ? <EmptyState icon="pi-check-circle" title="Nada urgente" text="Sem prazo vencido, reabertura ou achado grave sem responsável." /> : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {p.meuDia.map((m) => (
            <li key={m.chave} className="iv-card" style={{ marginBottom: '0.5rem' }}>
              <div className="iv-row iv-wrap" style={{ gap: '0.4rem', alignItems: 'center' }}>
                <Pill tone={TOM_SEV[m.severidade]} label={ROT_SEV[m.severidade]} />
                <strong>{m.titulo}</strong>
                <Pill tone={m.motivo === 'vencido' ? 'danger' : 'warning'} label={ROT_MOTIVO[m.motivo]} />
                {m.diasRestantes !== null && <span className="iv-muted">{m.diasRestantes < 0 ? `${-m.diasRestantes} d de atraso` : `${m.diasRestantes} d restantes`}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Lista() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const [status, setStatus] = useState<string | null>('abertos');
  const [sev, setSev] = useState<SeveridadeAws | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tratar, setTratar] = useState<AchadoLinha | null>(null);
  const [aceitar, setAceitar] = useState<AchadoLinha | null>(null);
  const [resp, setResp] = useState('');
  const [ticket, setTicket] = useState('');
  const [dias, setDias] = useState<number | null>(30);
  const [motivo, setMotivo] = useState('');
  const refrescar = () => { void qc.invalidateQueries({ queryKey: ['achados'] }); void qc.invalidateQueries({ queryKey: ['achados-painel'] }); };

  const mTratar = useMutation({
    mutationFn: () => tratarAchado(tratar!.id, { responsavel: resp || undefined, ticket: ticket || undefined }),
    onSuccess: () => { setTratar(null); setMsg(null); refrescar(); },
    onError: (e) => setMsg(erroDe(e, 'Não foi possível salvar.')),
  });
  const mAceitar = useMutation({
    mutationFn: () => aceitarAchado(aceitar!.id, { ate: new Date(Date.now() + (dias ?? 0) * 86_400_000).toISOString(), motivo }),
    onSuccess: () => { setAceitar(null); setMsg(null); refrescar(); },
    onError: (e) => setMsg(erroDe(e, 'Não foi possível aceitar o risco.')),
  });
  const mApagar = useMutation({ mutationFn: apagarAchado, onSuccess: refrescar, onError: (e) => setMsg(erroDe(e, 'Não foi possível apagar.')) });

  const linhas = useMemo(() => (q.data ?? []).filter((a) => {
    if (status === 'abertos' && !(a.status === 'aberto' || a.status === 'em-andamento')) return false;
    if (status && status !== 'abertos' && a.status !== status) return false;
    return !sev || a.severidade === sev;
  }).sort((x, y) => SEVS.indexOf(x.severidade) - SEVS.indexOf(y.severidade) || (x.sla?.diasRestantes ?? 9999) - (y.sla?.diasRestantes ?? 9999)), [q.data, status, sev]);

  return (
    <>
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={status} onChange={(e) => setStatus(e.value as string | null)} aria-label="Filtrar por status" showClear placeholder="Todos os status"
          options={[{ label: 'Em aberto (abertos e em andamento)', value: 'abertos' }, ...Object.entries(ROT_STATUS).map(([value, label]) => ({ label, value }))]} />
        <Dropdown value={sev} onChange={(e) => setSev(e.value as SeveridadeAws | null)} aria-label="Filtrar por severidade" showClear placeholder="Toda severidade"
          options={SEVS.map((s) => ({ label: ROT_SEV[s], value: s }))} />
        <span className="iv-muted">{linhas.length} de {q.data?.length ?? 0}</span>
      </div>
      {msg && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{msg}</StatusStrip>}
      {q.isError && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os achados.</StatusStrip>}
      <DataTable value={linhas} className="iv-mt" emptyMessage="Nenhum achado. Importe uma varredura na aba Importar." size="small" dataKey="id" paginator rows={20}>
        <Column header="Severidade" body={(a: AchadoLinha) => <Pill tone={TOM_SEV[a.severidade]} label={ROT_SEV[a.severidade]} />} style={{ width: '7rem' }} />
        <Column header="Achado" body={(a: AchadoLinha) => <div><strong>{a.titulo}</strong><div className="iv-muted" style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{a.area} · {a.recurso}</div></div>} />
        <Column header="Status" body={(a: AchadoLinha) => <Pill tone={TOM_STATUS[a.status]} label={ROT_STATUS[a.status] + (a.reaberturas ? ` (reaberto ${a.reaberturas}x)` : '')} />} style={{ width: '11rem' }} />
        <Column header="Prazo" body={(a: AchadoLinha) => a.sla ? <span className={a.sla.vencido ? 'iv-danger' : undefined}>{a.sla.vencido ? `${-a.sla.diasRestantes} d de atraso` : `${a.sla.diasRestantes} d`}</span> : a.status === 'risco-aceito' ? `até ${dia(a.aceitoAte)}` : '—'} style={{ width: '8rem' }} />
        <Column header="Responsável" body={(a: AchadoLinha) => <span>{a.responsavel ?? '—'}{a.ticket ? <span className="iv-muted"> · {a.ticket}</span> : null}</span>} style={{ width: '10rem' }} />
        <Column header="" style={{ width: '9rem' }} body={(a: AchadoLinha) => (
          <div className="iv-row" style={{ gap: '0.2rem' }}>
            <Button icon="pi pi-user-edit" text size="small" aria-label="Tratar" tooltip="Assumir / chamado" disabled={a.status === 'corrigido' || a.status === 'risco-aceito'}
              onClick={() => { setTratar(a); setResp(a.responsavel ?? ''); setTicket(a.ticket ?? ''); setMsg(null); }} />
            <Button icon="pi pi-pause" text size="small" aria-label="Aceitar risco" tooltip="Aceitar o risco por prazo" disabled={a.status === 'corrigido'}
              onClick={() => { setAceitar(a); setMotivo(''); setDias(30); setMsg(null); }} />
            <Button icon="pi pi-trash" text size="small" severity="danger" aria-label="Apagar" tooltip="Apagar do acompanhamento" onClick={() => { if (window.confirm('Apagar este achado do acompanhamento?')) mApagar.mutate(a.id); }} />
          </div>
        )} />
      </DataTable>

      <Dialog header="Assumir o achado" visible={!!tratar} onHide={() => setTratar(null)} style={{ width: 'min(30rem, 95vw)' }}>
        <p className="iv-muted" style={{ marginTop: 0 }}>{tratar?.titulo}</p>
        <div className="iv-col" style={{ gap: '0.6rem' }}>
          <InputText value={resp} onChange={(e) => setResp(e.target.value)} placeholder="Responsável" maxLength={80} aria-label="Responsável" />
          <InputText value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="Código do chamado (só a referência)" maxLength={80} aria-label="Código do chamado" />
          {msg && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{msg}</StatusStrip>}
          <Button label="Marcar em andamento" icon="pi pi-check" onClick={() => mTratar.mutate()} loading={mTratar.isPending} />
        </div>
      </Dialog>
      <Dialog header="Aceitar o risco por prazo" visible={!!aceitar} onHide={() => setAceitar(null)} style={{ width: 'min(30rem, 95vw)' }}>
        <p className="iv-muted" style={{ marginTop: 0 }}>{aceitar?.titulo}. O aceite vale no máximo 180 dias; depois o achado volta a aberto.</p>
        <div className="iv-col" style={{ gap: '0.6rem' }}>
          <InputNumber value={dias} onValueChange={(e) => setDias(e.value ?? null)} min={1} max={180} suffix=" dias" aria-label="Prazo do aceite" />
          <InputTextarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} maxLength={500} placeholder="Motivo e controle compensatório" aria-label="Motivo" />
          {msg && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{msg}</StatusStrip>}
          <Button label="Aceitar o risco" icon="pi pi-check" onClick={() => mAceitar.mutate()} loading={mAceitar.isPending} disabled={!motivo.trim() || !dias} />
        </div>
      </Dialog>
    </>
  );
}

function Evolucao() {
  const q = useQuery({ queryKey: ['achados-evolucao'], queryFn: getEvolucao, retry: false });
  const pontos = q.data ?? [];
  if (q.isError) return <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar a evolução.</StatusStrip>;
  if (pontos.length === 0) return <EmptyState icon="pi-chart-line" title="Sem varreduras ainda" text="Cada importação grava um ponto. Importe a primeira na aba Importar." />;
  return (
    <DataTable value={[...pontos].reverse()} size="small" dataKey="id" paginator rows={15}>
      <Column header="Data" body={(p: (typeof pontos)[number]) => new Date(p.criadoEm).toLocaleString('pt-BR')} style={{ width: '11rem' }} />
      <Column header="Pontuação" body={(p: (typeof pontos)[number]) => <div style={{ minWidth: '8rem' }}><Bar pct={p.ponto.pontuacao} tone={p.ponto.pontuacao < 50 ? 'crit' : p.ponto.pontuacao < 80 ? 'warn' : 'ok'} /><span className="iv-muted">{p.ponto.pontuacao}</span></div>} />
      <Column header="Abertos (C/A/M/B)" body={(p: (typeof pontos)[number]) => `${p.ponto.abertos.critica}/${p.ponto.abertos.alta}/${p.ponto.abertos.media}/${p.ponto.abertos.baixa}`} />
      <Column header="Fora do prazo" field="ponto.vencidos" />
      <Column header="Novos" field="novos" />
      <Column header="Corrigidos" field="corrigidos" />
      <Column header="Reabertos" field="reabertos" />
      <Column header="Origem" field="origem" />
    </DataTable>
  );
}

function Importar({ areasConhecidas, onFeito }: { areasConhecidas: string[]; onFeito: () => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [achados, setAchados] = useState<AchadoEnvio[] | null>(null);
  const [nome, setNome] = useState('');
  const [mascarar, setMascarar] = useState(true);
  const [completa, setCompleta] = useState(true);
  const [areas, setAreas] = useState<string[]>([]);
  const [textoBruto, setTextoBruto] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [res, setRes] = useState<ResultadoVarredura | null>(null);

  const processar = (texto: string, masc: boolean) => {
    const r = achadosDaColeta(texto, (c) => analisarColeta(c as Parameters<typeof analisarColeta>[0]), masc ? (a) => mascararAchado(a) : null);
    setErro(r.erro ?? null);
    setAchados(r.erro ? null : r.achados);
  };
  const aoEscolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setRes(null);
    if (f.size > 20 * 1_048_576) { setErro('Arquivo grande demais (máximo 20 MB).'); return; }
    const texto = await f.text();
    setNome(f.name); setTextoBruto(texto);
    processar(texto, mascarar);
  };
  const areasDaColeta = useMemo(() => [...new Set([...areasConhecidas, ...(achados ?? []).map((a) => a.area)])].sort(), [areasConhecidas, achados]);

  const enviar = useMutation({
    mutationFn: () => importarVarredura({ origem: 'aws', achados: achados ?? [], areas: completa ? undefined : areas, confirmarVazio: (achados ?? []).length === 0 && !completa && areas.length > 0 }),
    onSuccess: (r) => { setRes(r); setErro(null); setAchados(null); setTextoBruto(null); onFeito(); },
    onError: (e) => setErro(erroDe(e, 'Não foi possível importar.')),
  });
  const resumo = SEVS.map((s) => [s, (achados ?? []).filter((a) => a.severidade === s).length] as const);

  return (
    <div className="iv-col" style={{ gap: '0.8rem' }}>
      <StatusStrip tone="warn" icon="pi-lock">
        O arquivo da coleta é lido <strong>aqui no navegador</strong> e não sobe inteiro. Só vão para o servidor: regra, área, recurso, título e severidade. A evidência e a correção detalhada ficam fora.
      </StatusStrip>
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <input ref={entrada} type="file" accept=".json,application/json" onChange={(e) => void aoEscolher(e)} hidden />
        <Button label="Escolher coleta-aws.json" icon="pi pi-upload" onClick={() => entrada.current?.click()} />
        {nome && <span className="iv-muted">{nome}</span>}
      </div>
      <label className="iv-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
        <Checkbox inputId="masc" checked={mascarar} onChange={(e) => { setMascarar(!!e.checked); if (textoBruto) processar(textoBruto, !!e.checked); }} />
        Mascarar nomes de recurso e número da conta antes de enviar (recomendado)
      </label>
      <label className="iv-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
        <Checkbox inputId="completa" checked={completa} onChange={(e) => setCompleta(!!e.checked)} />
        Coleta completa: o que sumiu desde a última varredura conta como corrigido
      </label>
      {!completa && (
        <div>
          <MultiSelect value={areas} onChange={(e) => setAreas(e.value as string[])} options={areasDaColeta} placeholder="Áreas que esta coleta cobriu" display="chip" style={{ width: 'min(32rem, 100%)' }} aria-label="Áreas cobertas" />
          <p className="iv-muted" style={{ margin: '0.3rem 0 0' }}>Só os achados dessas áreas podem ser dados como corrigidos. O resto fica como está.</p>
        </div>
      )}
      {erro && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{erro}</StatusStrip>}
      {achados && (
        <div className="iv-card">
          <strong>{achados.length} achados na coleta</strong>
          <div className="iv-row iv-wrap" style={{ gap: '0.4rem', margin: '0.4rem 0' }}>{resumo.map(([s, n]) => <Pill key={s} tone={TOM_SEV[s]} label={`${ROT_SEV[s]}: ${n}`} />)}</div>
          {achados.slice(0, 3).map((a) => <div key={a.id + a.recurso} className="iv-muted" style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{a.titulo} · {a.recurso}</div>)}
          <Button className="iv-mt" label="Importar e comparar com a anterior" icon="pi pi-check" onClick={() => enviar.mutate()} loading={enviar.isPending} disabled={!completa && areas.length === 0} />
          {!completa && areas.length === 0 && <span className="iv-muted"> Escolha as áreas cobertas.</span>}
        </div>
      )}
      {res && (
        <StatusStrip tone="ok" icon="pi-check-circle">
          Importado: {res.novos} novos, {res.persistentes} persistentes, {res.corrigidos} corrigidos, {res.reabertos} reabertos. Pontuação {res.ponto.pontuacao}.
        </StatusStrip>
      )}
    </div>
  );
}

function Relatorio() {
  const lista = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const evo = useQuery({ queryKey: ['achados-evolucao'], queryFn: getEvolucao, retry: false });
  if (lista.isError) return <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os achados.</StatusStrip>;
  if (!lista.data) return <p className="iv-muted">Carregando…</p>;
  if (lista.data.length === 0) return <EmptyState icon="pi-file" title="Nada para relatar" text="Importe uma varredura na aba Importar." />;
  const montar = () => relatorioDeAchados(lista.data, Date.now(), (evo.data ?? []).map((p) => p.ponto));
  return (
    <div className="iv-col" style={{ gap: '0.8rem' }}>
      <p className="iv-muted" style={{ margin: 0 }}>
        Relatório de acompanhamento com a situação, o que está fora do prazo, o que foi corrigido, os riscos aceitos e a evolução.
        Usa só o que está guardado aqui (sem evidência) e sai marcado como confidencial.
      </p>
      <ExportarRelatorio montar={montar} nome="acompanhamento_achados" />
    </div>
  );
}

export function Achados() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const areas = useMemo(() => [...new Set((lista.data ?? []).map((a) => a.area))], [lista.data]);
  const feito = () => { for (const k of ['achados', 'achados-painel', 'achados-evolucao']) void qc.invalidateQueries({ queryKey: [k] }); };
  return (
    <div>
      <PageHeader title="Achados, tarefas e conhecimento"
        subtitle="Um só lugar para o que foi achado, o que precisa ser feito (correções, testes red/blue, detecções), os documentos de referência e a evolução da mitigação. O chamado oficial fica na ferramenta da empresa." />
      <TabView>
        <TabPanel header="Meu dia" leftIcon="pi pi-sun mr-2"><MeuDia /></TabPanel>
        <TabPanel header="Achados" leftIcon="pi pi-list mr-2"><Lista /></TabPanel>
        <TabPanel header="Tarefas" leftIcon="pi pi-check-square mr-2"><Tarefas /></TabPanel>
        <TabPanel header="Testes red/blue" leftIcon="pi pi-flag mr-2"><Playbook /></TabPanel>
        <TabPanel header="Conhecimento" leftIcon="pi pi-book mr-2"><Conhecimento /></TabPanel>
        <TabPanel header="Evolução" leftIcon="pi pi-chart-line mr-2"><Evolucao /></TabPanel>
        <TabPanel header="Relatório" leftIcon="pi pi-file mr-2"><Relatorio /></TabPanel>
        <TabPanel header="Importar" leftIcon="pi pi-upload mr-2"><Importar areasConhecidas={areas} onFeito={feito} /><ImportarConsolidado /></TabPanel>
      </TabView>
    </div>
  );
}
