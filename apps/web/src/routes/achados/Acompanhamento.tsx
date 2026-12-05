import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { DataTable } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { Button } from 'primereact/button';
import {
  classificar, estaAberto, FRENTES, relatorioDeAchados, relatorioDeMitigacao, ROTULO_ALVO, ROTULO_FRENTE, DESCRICAO_FRENTE,
  ROTULO_PLATAFORMA, type Atividade, type Frente, type Plataforma, type SeveridadeAws,
} from '@seginfo/shared';
import { ExportarRelatorio } from '@/components/ExportarRelatorio';
import { EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import { getEvolucao, listarAchados, ROT_SEV } from '@/services/achados';
import { baixarBackupModulo, listarAtividades, listarTarefas, type AtividadeLinha } from '@/services/seguranca';
import { getWazuhCategorias } from '@/services/wazuh';

const SEVS: SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const DIA_MS = 86_400_000;
const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const PERIODOS = [{ label: 'Últimos 7 dias', value: 7 }, { label: 'Últimos 30 dias', value: 30 }, { label: 'Últimos 90 dias', value: 90 }];
/** Lembrete de backup depois de tantos dias sem baixar. */
const DIAS_LEMBRETE_BACKUP = 7;

/** Abertos por frente e severidade (o "de quem é" dos achados). */
export function PorFrente() {
  const q = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const linhas = useMemo(() => {
    const cont = new Map<Frente, Record<SeveridadeAws, number>>(FRENTES.map((f) => [f, { critica: 0, alta: 0, media: 0, baixa: 0 }]));
    for (const a of q.data ?? []) {
      if (!estaAberto(a)) continue;
      cont.get(classificar(a).frente)![a.severidade] += 1;
    }
    return FRENTES.map((f) => ({ f, ...cont.get(f)! })).filter((l) => SEVS.some((s) => l[s] > 0));
  }, [q.data]);
  if (linhas.length === 0) return null;
  return (
    <section className="iv-mt">
      <h3 className="iv-section-label">Em aberto por frente</h3>
      <div className="iv-kpis">
        {linhas.map((l) => (
          <Kpi key={l.f} label={ROTULO_FRENTE[l.f]} icon="pi-users" value={SEVS.reduce((n, s) => n + l[s], 0)}
            tone={l.critica > 0 ? 'danger' : l.alta > 0 ? 'warning' : undefined}
            hint={`${SEVS.map((s) => `${l[s]} ${ROT_SEV[s].toLocaleLowerCase()}`).join(' · ')} · ${DESCRICAO_FRENTE[l.f]}`} />
        ))}
      </div>
    </section>
  );
}

/** Alertas do Wazuh nas últimas 24 h agrupados por categoria, com link para a tela de alertas. */
export function AlertasPorCategoria() {
  const q = useQuery({ queryKey: ['wazuh-categorias', 24], queryFn: () => getWazuhCategorias({ horas: 24, nivelMinimo: 3 }), retry: false });
  if (q.isError || !q.data || q.data.categorias.length === 0) return null;
  return (
    <section className="iv-mt">
      <h3 className="iv-section-label">
        Alertas do Wazuh nas últimas 24 h por categoria ({q.data.total}{q.data.truncado ? '+' : ''}
        {q.data.porCriticidade ? ` · ${q.data.porCriticidade.critica} críticos, ${q.data.porCriticidade.alta} altos` : ''})
      </h3>
      <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
        {q.data.categorias.map((c) => (
          <span key={c.id} className="iv-card" style={{ padding: '0.35rem 0.6rem' }}>
            <Pill tone={c.criticas > 0 ? 'danger' : c.altas > 0 ? 'serious' : c.nivelMax >= 7 ? 'warning' : 'info'}
              label={c.criticas + c.altas > 0 ? `${c.criticas + c.altas} altas/críticas` : `nível ${c.nivelMax}`} />{' '}
            <strong>{c.rotulo}</strong> <span className="iv-muted">{c.total} · {ROTULO_FRENTE[c.frente as Frente] ?? c.frente} · {ROTULO_PLATAFORMA[c.plataforma as Plataforma] ?? c.plataforma}</span>
          </span>
        ))}
      </div>
      <p className="iv-muted" style={{ fontSize: '0.85rem' }}>Filtre por categoria e transforme um alerta em tarefa na tela <Link to="/wazuh">Wazuh</Link> (aba de alertas).</p>
    </section>
  );
}

/** Avisa quando o backup do módulo está velho ou nunca foi feito. */
export function LembreteBackup() {
  const q = useQuery({ queryKey: ['seguranca-atividades', 'ultimo'], queryFn: () => listarAtividades({ limite: 1 }), retry: false });
  if (!q.data) return null;
  const ultimo = q.data.ultimoBackup;
  const dias = ultimo ? Math.floor((Date.now() - Date.parse(ultimo)) / DIA_MS) : null;
  if (dias !== null && dias < DIAS_LEMBRETE_BACKUP) return null;
  return (
    <StatusStrip tone="warn" icon="pi-save">
      {dias === null ? 'O módulo ainda não tem backup.' : `Último backup do módulo há ${dias} dias.`} Baixe um na aba Importar e guarde fora do OneDrive.
    </StatusStrip>
  );
}

const TOM_ALVO: Record<Atividade['alvo'], 'info' | 'ok' | 'warning' | 'muted' | 'serious'> = {
  achado: 'warning', tarefa: 'info', documento: 'muted', importacao: 'serious', varredura: 'serious', backup: 'ok',
};

/** Histórico do que foi feito no módulo, por período e tipo. */
export function Historico() {
  const [dias, setDias] = useState(30);
  const [alvo, setAlvo] = useState<Atividade['alvo'] | null>(null);
  const desde = useMemo(() => new Date(Date.now() - dias * DIA_MS).toISOString(), [dias]);
  const q = useQuery({ queryKey: ['seguranca-atividades', dias, alvo], queryFn: () => listarAtividades({ desde, alvo: alvo ?? undefined, limite: 2000 }), retry: false });
  const linhas = q.data?.atividades ?? [];
  return (
    <>
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={dias} onChange={(e) => setDias(e.value as number)} options={PERIODOS} aria-label="Período" />
        <Dropdown value={alvo} onChange={(e) => setAlvo(e.value as Atividade['alvo'] | null)} showClear placeholder="Tudo" aria-label="Tipo"
          options={(Object.keys(ROTULO_ALVO) as Atividade['alvo'][]).map((k) => ({ label: ROTULO_ALVO[k], value: k }))} />
        <span className="iv-muted">{linhas.length} atividades</span>
      </div>
      {q.isError && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar o histórico.</StatusStrip>}
      {!q.isError && q.data && linhas.length === 0 ? (
        <EmptyState icon="pi-history" title="Nada registrado no período" text="Cada mudança em achado, tarefa, documento, importação, varredura e backup entra aqui a partir desta versão." />
      ) : (
        <DataTable value={linhas} className="iv-mt" size="small" dataKey="id" paginator rows={25}>
          <Column header="Quando" body={(a: AtividadeLinha) => new Date(a.quando).toLocaleString('pt-BR')} style={{ width: '11rem' }} />
          <Column header="Tipo" body={(a: AtividadeLinha) => <Pill tone={TOM_ALVO[a.alvo]} label={ROTULO_ALVO[a.alvo]} />} style={{ width: '8rem' }} />
          <Column header="O quê" body={(a: AtividadeLinha) => <strong>{a.titulo}</strong>} />
          <Column header="Ação" body={(a: AtividadeLinha) => (
            <span>{a.acao}{a.de || a.para ? <span className="iv-muted"> ({a.de ?? '—'} → {a.para ?? '—'})</span> : null}{a.detalhe ? <div className="iv-muted" style={{ fontSize: '0.8rem' }}>{a.detalhe}</div> : null}</span>
          )} />
        </DataTable>
      )}
    </>
  );
}

/** Relatório: situação atual (já existente) e mitigação no período escolhido. */
export function RelatorioPeriodo() {
  const [dias, setDias] = useState(30);
  const lista = useQuery({ queryKey: ['achados'], queryFn: listarAchados, retry: false });
  const evo = useQuery({ queryKey: ['achados-evolucao'], queryFn: getEvolucao, retry: false });
  const tarefas = useQuery({ queryKey: ['tarefas'], queryFn: listarTarefas, retry: false });
  const desde = useMemo(() => new Date(Date.now() - dias * DIA_MS).toISOString(), [dias]);
  const hist = useQuery({ queryKey: ['seguranca-atividades', 'relatorio', dias], queryFn: () => listarAtividades({ desde, limite: 2000 }), retry: false });
  if (lista.isError) return <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os achados.</StatusStrip>;
  if (!lista.data) return <p className="iv-muted">Carregando…</p>;
  if (lista.data.length === 0) return <EmptyState icon="pi-file" title="Nada para relatar" text="Importe uma varredura na aba Importar." />;
  const achados = lista.data;
  const montarSituacao = () => relatorioDeAchados(achados, Date.now(), (evo.data ?? []).map((p) => p.ponto));
  const montarMitigacao = () => relatorioDeMitigacao({
    achados, tarefas: tarefas.data?.tarefas ?? [], atividades: hist.data?.atividades ?? [], evolucao: evo.data ?? [],
    desde: Date.parse(desde), ate: Date.now(),
  });
  return (
    <div className="iv-col" style={{ gap: '0.8rem' }}>
      <h3 className="iv-section-label" style={{ margin: 0 }}>Situação atual</h3>
      <p className="iv-muted" style={{ margin: 0 }}>
        Situação, o que está fora do prazo, o que foi corrigido, os riscos aceitos e a evolução. Usa só o que está guardado aqui (sem evidência) e sai marcado como confidencial.
      </p>
      <ExportarRelatorio montar={montarSituacao} nome="acompanhamento_achados" />
      <h3 className="iv-section-label iv-mt" style={{ marginBottom: 0 }}>Mitigação no período (report)</h3>
      <p className="iv-muted" style={{ margin: 0 }}>
        O que foi corrigido, as tarefas concluídas, as hipóteses resolvidas, a situação por frente e o que vence a seguir. Bom para o report semanal ou mensal.
      </p>
      <div className="iv-row" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={dias} onChange={(e) => setDias(e.value as number)} options={PERIODOS} aria-label="Período do relatório" />
        {(tarefas.isError || hist.isError) && <span className="iv-muted">Sem tarefas ou histórico: o relatório sai só com os achados.</span>}
      </div>
      <ExportarRelatorio montar={montarMitigacao} nome={`mitigacao_${dias}d`} />
    </div>
  );
}

/** Backup cifrado do módulo, baixado pelo navegador (o servidor não consegue abrir o arquivo). */
export function BackupModulo() {
  const [ok, setOk] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: baixarBackupModulo,
    onSuccess: (r) => { setErro(null); setOk(`Baixado ${r.nome} (${Math.round(r.bytes / 1024)} KB).`); },
    onError: (e) => { setOk(null); setErro(erroDe(e, 'Não foi possível gerar o backup.')); },
  });
  return (
    <section className="iv-card iv-mt">
      <h3 className="iv-section-label" style={{ marginTop: 0 }}>Backup do módulo</h3>
      <p className="iv-muted" style={{ marginTop: 0 }}>
        Achados, tarefas, documentos, riscos aceitos, histórico e evolução num arquivo <code>.sgb</code> cifrado com a chave pública do backup.
        Guarde fora do OneDrive (é material da empresa). Para restaurar: decifre com a chave privada
        (<code>npx tsx src/tools/decrypt-backup.ts backup.sgb chave-privada.pem saida.json</code> em <code>apps/api</code>) e importe o JSON em “Importar consolidado”.
      </p>
      <Button label="Baixar backup cifrado" icon="pi pi-download" onClick={() => m.mutate()} loading={m.isPending} />
      {ok && <StatusStrip tone="ok" icon="pi-check">{ok}</StatusStrip>}
      {erro && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{erro}</StatusStrip>}
    </section>
  );
}
