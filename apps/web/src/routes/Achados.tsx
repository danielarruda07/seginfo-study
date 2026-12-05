import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { TabView, TabPanel } from 'primereact/tabview';
import { DataTable } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { InputNumber } from 'primereact/inputnumber';
import { Dialog } from 'primereact/dialog';
import { Button } from 'primereact/button';
import {
  classificar, CONFIANCAS, FRENTES, metasDeSeguranca, PLATAFORMAS, ROTULO_CONFIANCA, ROTULO_FRENTE, ROTULO_PLATAFORMA, SLA_DIAS,
  type Confianca, type Frente, type Plataforma, type SeveridadeAws,
} from '@seginfo/shared';
import { AlertasPorCategoria, BackupModulo, Historico, LembreteBackup, PorFrente, RelatorioPeriodo } from './achados/Acompanhamento';
import { Tarefas } from './achados/Tarefas';
import { Playbook } from './achados/Playbook';
import { Conhecimento } from './achados/Conhecimento';
import { ImportarConsolidado } from './achados/ImportarConsolidado';
import { ImportarVarredura } from './achados/ImportarVarredura';
import { Cadeias } from './achados/Cadeias';
import { PageHeader } from '@/components/ui/PageHeader';
import { Bar, EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import {
  aceitarAchado, apagarAchado, definirConfianca, getEvolucao, getPainel, listarAchados, tratarAchado,
  ROT_MOTIVO, ROT_SEV, ROT_STATUS, type AchadoLinha,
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
        <Kpi label="Hipóteses a validar" icon="pi-question-circle" value={i.aValidar ?? 0} tone={(i.aValidar ?? 0) > 0 ? 'warning' : undefined} hint="provar ou descartar antes de corrigir" />
      </div>
      <LembreteBackup />
      <Metas />
      <PorFrente />
      <AlertasPorCategoria />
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

/** Metas de mitigação calculadas dos achados (base: primeira vez em que algum achado foi visto). */
function Metas() {
  const q = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const metas = useMemo(() => metasDeSeguranca(q.data ?? [], Date.now()), [q.data]);
  if (!q.data || q.data.length === 0) return null;
  const agora = Date.now();
  return (
    <section className="iv-mt">
      <h3 className="iv-section-label">Metas ({metas.filter((m) => m.atingida).length} de {metas.length} atingidas)</h3>
      <div className="iv-row iv-wrap" style={{ gap: '0.5rem' }}>
        {metas.map((m) => {
          const vencida = !m.atingida && m.prazo !== null && Date.parse(m.prazo) < agora;
          return (
            <div key={m.id} className="iv-card" style={{ flex: '1 1 16rem', minWidth: '14rem' }}>
              <div className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
                <Pill tone={m.atingida ? 'ok' : vencida ? 'danger' : 'warning'} label={m.atingida ? 'Atingida' : vencida ? 'Prazo vencido' : 'Em curso'} />
                <strong>{m.titulo}</strong>
              </div>
              <div style={{ margin: '0.3rem 0' }}><strong>{m.atual}</strong> <span className="iv-muted">hoje · meta {m.alvo}{m.prazo ? ` até ${dia(m.prazo)}` : ''}</span></div>
              <div className="iv-muted" style={{ fontSize: '0.85rem' }}>{m.detalhe}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const TOM_CONFIANCA: Record<Confianca, 'warning' | 'muted' | 'ok'> = { confirmado: 'ok', 'a-validar': 'warning', descartado: 'muted' };

function Lista() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const [status, setStatus] = useState<string | null>('abertos');
  const [sev, setSev] = useState<SeveridadeAws | null>(null);
  const [conf, setConf] = useState<Confianca | null>(null);
  const [busca, setBusca] = useState('');
  const [frente, setFrente] = useState<Frente | null>(null);
  const [plataforma, setPlataforma] = useState<Plataforma | null>(null);
  const [assunto, setAssunto] = useState<string | null>(null);
  const [validar, setValidar] = useState<AchadoLinha | null>(null);
  const [novaConf, setNovaConf] = useState<Confianca>('confirmado');
  const [porque, setPorque] = useState('');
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
  const mConf = useMutation({
    mutationFn: () => definirConfianca(validar!.id, { confianca: novaConf, nota: porque.trim() || undefined }),
    onSuccess: () => { setValidar(null); setMsg(null); refrescar(); },
    onError: (e) => setMsg(erroDe(e, 'Não foi possível salvar a confiança.')),
  });

  const cls = useMemo(() => new Map((q.data ?? []).map((a) => [a.id, classificar(a)])), [q.data]);
  const assuntos = useMemo(() => [...new Set([...cls.values()].map((c) => c.assunto))].sort(), [cls]);
  const linhas = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase();
    return (q.data ?? []).filter((a) => {
      const c = cls.get(a.id);
      if (frente && c?.frente !== frente) return false;
      if (plataforma && c?.plataforma !== plataforma) return false;
      if (assunto && c?.assunto !== assunto) return false;
      if (status === 'abertos' && !((a.status === 'aberto' || a.status === 'em-andamento') && a.confianca !== 'descartado')) return false;
      if (status && status !== 'abertos' && a.status !== status) return false;
      if (conf && (a.confianca ?? 'confirmado') !== conf) return false;
      if (termo && !`${a.titulo} ${a.area} ${a.recurso} ${a.nota ?? ''}`.toLocaleLowerCase().includes(termo)) return false;
      return !sev || a.severidade === sev;
    }).sort((x, y) => SEVS.indexOf(x.severidade) - SEVS.indexOf(y.severidade) || (x.sla?.diasRestantes ?? 9999) - (y.sla?.diasRestantes ?? 9999));
  }, [q.data, cls, status, sev, conf, busca, frente, plataforma, assunto]);

  return (
    <>
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={status} onChange={(e) => setStatus(e.value as string | null)} aria-label="Filtrar por status" showClear placeholder="Todos os status"
          options={[{ label: 'Em aberto (abertos e em andamento)', value: 'abertos' }, ...Object.entries(ROT_STATUS).map(([value, label]) => ({ label, value }))]} />
        <Dropdown value={sev} onChange={(e) => setSev(e.value as SeveridadeAws | null)} aria-label="Filtrar por severidade" showClear placeholder="Toda severidade"
          options={SEVS.map((s) => ({ label: ROT_SEV[s], value: s }))} />
        <Dropdown value={conf} onChange={(e) => setConf(e.value as Confianca | null)} aria-label="Filtrar por confiança" showClear placeholder="Toda confiança"
          options={CONFIANCAS.map((c) => ({ label: ROTULO_CONFIANCA[c], value: c }))} />
        <Dropdown value={frente} onChange={(e) => setFrente(e.value as Frente | null)} aria-label="Filtrar por frente" showClear placeholder="Toda frente"
          options={FRENTES.map((f) => ({ label: ROTULO_FRENTE[f], value: f }))} />
        <Dropdown value={plataforma} onChange={(e) => setPlataforma(e.value as Plataforma | null)} aria-label="Filtrar por plataforma" showClear placeholder="Toda plataforma"
          options={PLATAFORMAS.map((p) => ({ label: ROTULO_PLATAFORMA[p], value: p }))} />
        <Dropdown value={assunto} onChange={(e) => setAssunto(e.value as string | null)} aria-label="Filtrar por assunto" showClear placeholder="Todo assunto"
          options={assuntos.map((s) => ({ label: s, value: s }))} />
        <InputText value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar no título, recurso ou nota" aria-label="Buscar achados" />
        <span className="iv-muted">{linhas.length} de {q.data?.length ?? 0}</span>
      </div>
      {msg && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{msg}</StatusStrip>}
      {q.isError && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os achados.</StatusStrip>}
      <DataTable value={linhas} className="iv-mt" emptyMessage="Nenhum achado. Importe uma varredura na aba Importar." size="small" dataKey="id" paginator rows={20}>
        <Column header="Severidade" body={(a: AchadoLinha) => <Pill tone={TOM_SEV[a.severidade]} label={ROT_SEV[a.severidade]} />} style={{ width: '7rem' }} />
        <Column header="Achado" body={(a: AchadoLinha) => (
          <div>
            <strong>{a.titulo}</strong>
            {a.confianca && a.confianca !== 'confirmado' && <> <Pill tone={TOM_CONFIANCA[a.confianca]} label={ROTULO_CONFIANCA[a.confianca]} /></>}
            <div className="iv-muted" style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{a.area} · {a.recurso}</div>
            {a.nota && <details><summary className="iv-muted" style={{ fontSize: '0.8rem', cursor: 'pointer' }}>Detalhes</summary><div style={{ whiteSpace: 'pre-wrap', fontSize: '0.85rem' }}>{a.nota}</div>{a.frameworks && a.frameworks.length > 0 && <div className="mono iv-muted" style={{ fontSize: '0.8rem' }}>{a.frameworks.join(' · ')}</div>}</details>}
          </div>
        )} />
        <Column header="Frente · assunto" style={{ width: '10rem' }} body={(a: AchadoLinha) => {
          const c = cls.get(a.id);
          return c ? <div><Pill tone="info" label={ROTULO_FRENTE[c.frente]} /><div className="iv-muted" style={{ fontSize: '0.8rem' }}>{ROTULO_PLATAFORMA[c.plataforma]} · {c.assunto}</div></div> : null;
        }} />
        <Column header="Status" body={(a: AchadoLinha) => <Pill tone={TOM_STATUS[a.status]} label={ROT_STATUS[a.status] + (a.reaberturas ? ` (reaberto ${a.reaberturas}x)` : '')} />} style={{ width: '11rem' }} />
        <Column header="Prazo" body={(a: AchadoLinha) => a.sla ? <span className={a.sla.vencido ? 'iv-danger' : undefined}>{a.sla.vencido ? `${-a.sla.diasRestantes} d de atraso` : `${a.sla.diasRestantes} d`}</span> : a.status === 'risco-aceito' ? `até ${dia(a.aceitoAte)}` : '—'} style={{ width: '8rem' }} />
        <Column header="Responsável" body={(a: AchadoLinha) => <span>{a.responsavel ?? '—'}{a.ticket ? <span className="iv-muted"> · {a.ticket}</span> : null}</span>} style={{ width: '10rem' }} />
        <Column header="" style={{ width: '11rem' }} body={(a: AchadoLinha) => (
          <div className="iv-row" style={{ gap: '0.2rem' }}>
            <Button icon="pi pi-question-circle" text size="small" aria-label="Confiança" tooltip="Confirmar ou descartar (hipótese)"
              onClick={() => { setValidar(a); setNovaConf(a.confianca === 'a-validar' ? 'confirmado' : (a.confianca ?? 'confirmado')); setPorque(''); setMsg(null); }} />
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
      <Dialog header="Confiança do achado" visible={!!validar} onHide={() => setValidar(null)} style={{ width: 'min(32rem, 95vw)' }}>
        <p className="iv-muted" style={{ marginTop: 0 }}>{validar?.titulo}</p>
        <div className="iv-col" style={{ gap: '0.6rem' }}>
          <Dropdown value={novaConf} onChange={(e) => setNovaConf(e.value as Confianca)} aria-label="Confiança"
            options={CONFIANCAS.map((c) => ({ label: c === 'confirmado' ? 'Confirmado (provado por teste ou evidência)' : c === 'a-validar' ? 'A validar (hipótese)' : 'Descartado (hipótese derrubada; sai das contas)', value: c }))} />
          <InputTextarea value={porque} onChange={(e) => setPorque(e.target.value)} rows={3} maxLength={500} placeholder="Como foi provado ou derrubado (vai para os detalhes do achado)" aria-label="Justificativa" />
          {msg && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{msg}</StatusStrip>}
          <Button label="Salvar" icon="pi pi-check" onClick={() => mConf.mutate()} loading={mConf.isPending} disabled={novaConf !== 'a-validar' && !porque.trim()} />
          {novaConf !== 'a-validar' && !porque.trim() && <span className="iv-muted">Escreva como foi provado ou derrubado.</span>}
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

export function Achados() {
  const qc = useQueryClient();
  const lista = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const feito = () => { for (const k of ['achados', 'achados-painel', 'achados-evolucao']) void qc.invalidateQueries({ queryKey: [k] }); };
  return (
    <div>
      <PageHeader title="Achados, tarefas e conhecimento"
        subtitle="Um só lugar para o que foi achado, o que precisa ser feito (correções, testes red/blue, detecções), os documentos de referência e a evolução da mitigação. O chamado oficial fica na ferramenta da empresa." />
      <TabView>
        <TabPanel header="Meu dia" leftIcon="pi pi-sun mr-2"><MeuDia /></TabPanel>
        <TabPanel header="Achados" leftIcon="pi pi-list mr-2"><Lista /></TabPanel>
        <TabPanel header="Cadeias de ataque" leftIcon="pi pi-sitemap mr-2"><Cadeias /></TabPanel>
        <TabPanel header="Tarefas" leftIcon="pi pi-check-square mr-2"><Tarefas /></TabPanel>
        <TabPanel header="Testes red/blue" leftIcon="pi pi-flag mr-2"><Playbook /></TabPanel>
        <TabPanel header="Conhecimento" leftIcon="pi pi-book mr-2"><Conhecimento /></TabPanel>
        <TabPanel header="Evolução" leftIcon="pi pi-chart-line mr-2"><Evolucao /></TabPanel>
        <TabPanel header="Histórico" leftIcon="pi pi-history mr-2"><Historico /></TabPanel>
        <TabPanel header="Relatório" leftIcon="pi pi-file mr-2"><RelatorioPeriodo /></TabPanel>
        <TabPanel header="Importar" leftIcon="pi pi-upload mr-2"><ImportarVarredura existentes={lista.data ?? []} onFeito={feito} /><ImportarConsolidado /><BackupModulo /></TabPanel>
      </TabView>
    </div>
  );
}
