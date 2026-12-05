import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { TabView, TabPanel } from 'primereact/tabview';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from 'primereact/button';
import { CATEGORIAS_ALERTA, categoriaAlertaPorId, CRITICIDADES, prioridadeDoNivel, ROTULO_CRITICIDADE, ROTULO_FRENTE, type CriticidadeAlerta } from '@seginfo/shared';
import { criarTarefa } from '@/services/seguranca';
import { DataTable } from 'primereact/datatable';
import { Column } from 'primereact/column';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { Message } from 'primereact/message';
import { SelectButton } from 'primereact/selectbutton';
import { PageHeader } from '@/components/ui/PageHeader';
import { AmbienteSelector } from '@/components/ui/AmbienteSelector';
import { useAmbiente, rotuloAmbiente } from '@/services/ambiente';
import { DetailDrawer } from '@/components/ui/DetailDrawer';
import { DetailFields } from '@/components/ui/Detail';
import { ClickCard } from '@/components/ui/ClickCard';
import { Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import { useDrawerSelection } from '@/hooks/useDrawerSelection';
import { getWazuhAlerts, getWazuhCategorias, getWazuhResumo, getWazuhStatus, getWazuhTendencia, NIVEL_PADRAO, type WazuhAlert } from '@/services/wazuh';
import { BarrasHorizontais, LinhaDoTempo } from '@/components/WazuhGraficos';
import { useDebounce } from '@/hooks/useDebounce';
import '@/styles/telas/inteligencia.css';

const PAGE_SIZE = 20;
const DIAS = [1, 7, 30].map((value) => ({ value, label: value === 1 ? '24 horas' : `${value} dias` }));
const NIVEIS = [
  { value: NIVEL_PADRAO, label: `Todos (${NIVEL_PADRAO}+)` },
  { value: 7, label: 'Médio (7+)' },
  { value: 10, label: 'Alto (10+)' },
  { value: 12, label: 'Crítico (12+)' },
];
/** Alertas deste nível em diante ganham destaque vermelho na tabela. */
const NIVEL_CRITICO = 12;
const ehCritico = (a: WazuhAlert) => Number(a.detalhes.nivel) >= NIVEL_CRITICO || a.criticidade?.nivel === 'critica';
const TOM_CRIT: Record<CriticidadeAlerta, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };
const OPCOES_CRIT = CRITICIDADES.map((c) => ({ value: c, label: `Criticidade ${ROTULO_CRITICIDADE[c].toLocaleLowerCase()}` }));
/** Campos do log de aplicação que o forwarder encaminha, na ordem em que aparecem no detalhe. */
const CAMPOS_EVENTO: [string, string][] = [
  ['app', 'Aplicação'], ['estagio', 'Estágio'], ['metodo', 'Método'], ['rota', 'Rota (sem valores)'], ['status', 'Status HTTP'], ['tempoMs', 'Tempo (ms)'],
  ['queryChaves', 'Parâmetros da query'], ['mensagem', 'Mensagem'], ['nivelLog', 'Nível do log'], ['reqId', 'ID da requisição'], ['ua', 'User agent'],
  ['xffDiferente', 'X-Forwarded-For diferente do IP'], ['asn', 'ASN'], ['pais', 'País (log)'], ['logGroup', 'Log group'], ['evento', 'Evento'],
  ['agrupados', 'Eventos agrupados na regra'], ['decisao', 'Decisão'], ['motivo', 'Motivo'], ['modo', 'Modo'], ['falhas', 'Falhas'], ['usuarios', 'Usuários'],
];
const valorCampo = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'sim' : 'não') : campo(v));
const hora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
const campo = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v) : '—';

const CATEGORIAS = CATEGORIAS_ALERTA.map((c) => ({ value: c.id, label: c.rotulo }));
const mitreDe = (a: WazuhAlert) => (Array.isArray(a.detalhes.mitre) ? a.detalhes.mitre.map((x) => campo((x as Record<string, unknown>).id)).join(', ') : '—');

const idDoAgente = (a: { id?: string | null; name?: string | null }) => String(a.id ?? a.name ?? '');
const toneDoAgente = (status?: string | null): 'ok' | 'danger' | 'warning' => (status === 'active' ? 'ok' : status === 'disconnected' ? 'danger' : 'warning');

export function Wazuh() {
  const [ambiente, setAmbiente] = useAmbiente();
  const [dias, setDias] = useState(7);
  const [nivelMinimo, setNivelMinimo] = useState(NIVEL_PADRAO);
  const [buscaRaw, setBuscaRaw] = useState('');
  const [page, setPage] = useState(0);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [criticidade, setCriticidade] = useState<CriticidadeAlerta | null>(null);
  const [tarefaMsg, setTarefaMsg] = useState<string | null>(null);
  const qc = useQueryClient();
  const [ordem, setOrdem] = useState<{ campo: string; direcao: 'asc' | 'desc' }>({ campo: 'ocorridoEm', direcao: 'desc' });
  const [aba, setAba] = useState(0);
  const [filtroAgente, setFiltroAgente] = useState<'todos' | 'active' | 'disconnected'>('todos');
  const busca = useDebounce(buscaRaw, 300);
  const status = useQuery({ queryKey: ['wazuh', 'status', ambiente], queryFn: () => getWazuhStatus(ambiente), refetchInterval: 60_000, retry: false });
  const alertas = useQuery({
    queryKey: ['wazuh', 'alertas', dias, busca, page, ambiente, ordem, nivelMinimo, categoria, criticidade],
    queryFn: () => getWazuhAlerts({ dias, q: busca || undefined, page, limit: PAGE_SIZE, ambiente, ordem: ordem.campo, direcao: ordem.direcao, nivelMinimo, categoria: categoria ?? undefined, criticidade: criticidade ?? undefined }),
    refetchInterval: 60_000, retry: false,
  });
  const visao = useQuery({
    queryKey: ['wazuh', 'categorias', dias, nivelMinimo, ambiente],
    queryFn: () => getWazuhCategorias({ horas: dias * 24, nivelMinimo, ambiente }),
    refetchInterval: 60_000, retry: false,
  });
  // Painel do indexador: mesma janela e nível da tabela. Sem indexador configurado, o painel não aparece.
  const horas = dias * 24;
  const resumo = useQuery({
    queryKey: ['wazuh', 'resumo', horas, nivelMinimo, ambiente],
    queryFn: () => getWazuhResumo({ horas, nivelMinimo, ambiente }),
    refetchInterval: 60_000, retry: false,
  });
  const tendencia = useQuery({
    queryKey: ['wazuh', 'tendencia', horas, nivelMinimo, ambiente],
    queryFn: () => getWazuhTendencia({ horas, nivelMinimo, ambiente }),
    refetchInterval: 60_000, retry: false,
  });
  const indexadorConfigurado = Boolean(resumo.data?.configurado || tendencia.data?.configurado);
  const erroIndexador = resumo.data?.erro ?? tendencia.data?.erro ?? (resumo.isError || tendencia.isError ? 'Não foi possível consultar o indexador do Wazuh.' : null);
  const sel = useDrawerSelection(alertas.data?.items ?? []);
  const novaTarefa = useMutation({
    mutationFn: (a: WazuhAlert) => {
      const cat = a.categoria ? categoriaAlertaPorId(a.categoria) : undefined;
      return criarTarefa({
        titulo: `Investigar alerta: ${campo(a.detalhes.regra)} ${campo(a.detalhes.descricao)}`.slice(0, 200),
        tipo: 'deteccao-blue', prioridade: a.criticidade?.nivel ?? prioridadeDoNivel(a.detalhes.nivel),
        descricao: [`Regra ${campo(a.detalhes.regra)} (nível ${campo(a.detalhes.nivel)})`, `Agente ${campo(a.detalhes.sensor)} · ${rotuloAmbiente(a.ambiente)}`, `Quando ${hora(a.ocorridoEm)}`,
          `MITRE ${mitreDe(a)}`, `Categoria ${cat?.rotulo ?? '—'} (${cat ? ROTULO_FRENTE[cat.frente] : '—'})`, `Descrição ${campo(a.detalhes.descricao)}`,
          ...(a.detalhes.rota || a.detalhes.app ? [`App ${campo(a.detalhes.app)} · ${campo(a.detalhes.metodo)} ${campo(a.detalhes.rota)} · status ${campo(a.detalhes.status)} · req ${campo(a.detalhes.reqId)}`] : []),
          ...(a.criticidade ? [`Criticidade revista ${ROTULO_CRITICIDADE[a.criticidade.nivel]}: ${a.criticidade.motivos.join(' ') || 'nível da regra'}`] : [])].join('\n'),
      });
    },
    onSuccess: () => { setTarefaMsg('Tarefa criada. Acompanhe em Achados > Tarefas.'); void qc.invalidateQueries({ queryKey: ['tarefas'] }); },
    onError: () => setTarefaMsg('Não foi possível criar a tarefa.'),
  });
  const s = status.data;
  const agentesFiltrados = useMemo(() => (s?.agentes?.items ?? []).filter((a) => filtroAgente === 'todos' || a.status === filtroAgente), [s, filtroAgente]);
  const agSel = useDrawerSelection(agentesFiltrados, idDoAgente);

  return (
    <div>
      <PageHeader title="Wazuh" subtitle="Saúde do manager e agentes, mais os alertas selecionados que chegam ao Radar." />
      <AmbienteSelector value={ambiente} onChange={(v) => { setAmbiente(v); setPage(0); setBuscaRaw(''); sel.close(); }} />

      {status.isError && <Message severity="warn" text="Não foi possível consultar o estado do Wazuh." />}
      {!s?.configurado && !status.isLoading && (
        <StatusStrip tone="warn" icon="pi-info-circle">
          A API do Wazuh ainda não está configurada no servidor. Defina {s?.faltando.join(', ') || 'as variáveis WAZUH_API_*'} no Coolify.
          O painel de alertas abaixo continua mostrando o recorte que o forwarder já enviou ao Radar.
        </StatusStrip>
      )}
      {s?.erro && <StatusStrip tone="crit" icon="pi-exclamation-triangle">Integração configurada, mas sem consulta: {s.erro}</StatusStrip>}
      {s?.configurado && !s.erro && (
        <StatusStrip tone="ok" icon="pi-shield">
          Consulta somente leitura · manager {s.manager?.hostname ?? 'Wazuh'} · API {s.manager?.versao ?? 'versão indisponível'}
          {s.consultadoEm && <span className="iv-muted"> · atualizado {hora(s.consultadoEm)}</span>}
        </StatusStrip>
      )}

      {ambiente !== 'producao' && (
        <StatusStrip tone="warn" icon="pi-filter">
          Você está vendo <strong>{rotuloAmbiente(ambiente)}</strong>, não só produção. Para esconder o laboratório antigo, escolha Produção acima;
          para apagar o que sobrou dele, use <Link to="/limpeza">Limpar dados antigos</Link>.
        </StatusStrip>
      )}

      <TabView activeIndex={aba} onTabChange={(e) => setAba(e.index)} className="iv-mt">
      <TabPanel header="Visão geral" leftIcon="pi pi-chart-bar mr-2">
      {s?.manager?.daemons && s.manager.daemons.length > 0 && (
        <section className="iv-card iv-mt" aria-labelledby="wazuh-manager">
          <div className="iv-row iv-wrap" style={{ justifyContent: 'space-between' }}>
            <h3 id="wazuh-manager" style={{ margin: 0 }}>Serviços do manager</h3>
            <span className="iv-muted">Estado informado pela API do Wazuh</span>
          </div>
          <div className="wazuh-daemons iv-mt">
            {s.manager.daemons.map((d) => (
              <div className="wazuh-daemon" key={d.nome ?? 'serviço'}>
                <span>{d.nome ?? 'Serviço sem nome'}</span>
                <Pill label={d.estado ?? 'desconhecido'} tone={d.estado === 'running' ? 'ok' : 'warning'} />
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="iv-kpis iv-mt">
        <Kpi label="Agentes cadastrados" value={s?.agentes?.total ?? '—'} icon="pi-server" active={filtroAgente === 'todos'} onClick={() => { setFiltroAgente('todos'); setAba(2); }} />
        <Kpi label="Ativos" value={s?.agentes?.contagens.active ?? '—'} icon="pi-check-circle" active={filtroAgente === 'active'}
          onClick={() => { setFiltroAgente(filtroAgente === 'active' ? 'todos' : 'active'); setAba(2); }} />
        <Kpi label="Desconectados" value={s?.agentes?.contagens.disconnected ?? '—'} icon="pi-times-circle" tone={(s?.agentes?.contagens.disconnected ?? 0) > 0 ? 'warning' : undefined} active={filtroAgente === 'disconnected'}
          hint={(s?.agentes?.contagens.disconnected ?? 0) > 0 ? 'agente antigo? veja a aba Agentes' : undefined}
          onClick={() => { setFiltroAgente(filtroAgente === 'disconnected' ? 'todos' : 'disconnected'); setAba(2); }} />
        <Kpi label="Alertas encaminhados ao Radar" value={alertas.data?.total ?? '—'} icon="pi-bell" hint={`últimos ${dias} dia(s)`} onClick={() => setAba(1)} />
      </div>

      {indexadorConfigurado && (
        <section className="iv-card iv-mt" aria-labelledby="wazuh-painel-titulo">
          <div className="iv-row iv-wrap" style={{ justifyContent: 'space-between' }}>
            <h3 id="wazuh-painel-titulo" style={{ margin: 0 }}>Visão do indexador</h3>
            <span className="iv-muted">
              Todos os alertas do SIEM com nível {nivelMinimo}+ · {(resumo.data?.total ?? 0).toLocaleString('pt-BR')} nos últimos {dias === 1 ? '24 horas' : `${dias} dias`}
            </span>
          </div>
          {erroIndexador && <Message severity="warn" text={erroIndexador} />}
          <div className="wazuh-painel iv-mt">
            <div className="wazuh-painel__largo">
              <h4>Alertas por {horas > 48 ? 'dia' : 'hora'}</h4>
              <LinhaDoTempo intervalos={tendencia.data?.intervalos ?? []} porDia={horas > 48} />
            </div>
            <div>
              <h4>Regras que mais dispararam</h4>
              <BarrasHorizontais itens={(resumo.data?.principaisRegras ?? []).slice(0, 5)} vazio="Nenhuma regra disparou neste período." />
            </div>
            <div>
              <h4>Agentes com mais alertas</h4>
              <BarrasHorizontais itens={(resumo.data?.principaisAgentes ?? []).slice(0, 3)} vazio="Nenhum agente com alertas neste período." />
            </div>
          </div>
          <p className="in-muted-p">
            Os números vêm direto do indexador e podem ser maiores que os da aba Alertas, que mostra só o recorte encaminhado ao Radar.
            O indexador separa apenas produção (agentes <code>prod-*</code>): "Laboratório" e "Não classificado" mostram o mesmo conjunto, o resto.
          </p>
        </section>
      )}
      </TabPanel>

      <TabPanel header={`Agentes${s?.agentes?.total != null ? ` (${s.agentes.total})` : ''}`} leftIcon="pi pi-server mr-2">
      {s?.agentes?.items && s.agentes.items.length > 0 && (
        <section className="iv-card iv-mt" aria-labelledby="wazuh-agentes">
          <div className="iv-row iv-wrap" style={{ justifyContent: 'space-between' }}>
            <h3 id="wazuh-agentes" style={{ margin: 0 }}>Agentes monitorados</h3>
            <span className="iv-muted">Visão de saúde consultada diretamente no manager</span>
          </div>
          <div className="wazuh-agent-list iv-mt">
            {filtroAgente !== 'todos' && (
              <p className="iv-muted" style={{ margin: 0 }}>
                Mostrando {filtroAgente === 'active' ? 'agentes ativos' : 'agentes desconectados'} · <button type="button" className="iv-linkbtn" onClick={() => setFiltroAgente('todos')}>mostrar todos</button>
              </p>
            )}
            {agentesFiltrados.length === 0 && <p className="iv-muted">Nenhum agente com este status.</p>}
            {agentesFiltrados.map((a) => (
              <ClickCard as="article" key={a.id ?? a.name} className="wazuh-agent" tone={toneDoAgente(a.status)} selected={agSel.isOpen(idDoAgente(a))}
                onOpen={() => agSel.open(idDoAgente(a))} label={`Abrir ficha de ${a.name ?? `agente ${a.id ?? ''}`}`}>
                <div className="iv-row iv-wrap" style={{ justifyContent: 'space-between' }}>
                  <strong>{a.name ?? `Agente ${a.id ?? 'sem ID'}`}</strong>
                  <Pill label={rotuloAmbiente(a.ambiente)} />
                  <Pill label={a.status} tone={a.status === 'active' ? 'ok' : a.status === 'disconnected' ? 'danger' : 'warning'} />
                </div>
                <small className="iv-muted">ID {a.id ?? '—'} · {a.ip ?? 'IP não informado'} · {a.os ?? 'SO não informado'}</small>
                <small className="iv-muted">Versão {a.version ?? '—'} · último contato {a.lastKeepAlive ? hora(a.lastKeepAlive) : '—'}</small>
              </ClickCard>
            ))}
          </div>
        </section>
      )}
      {!(s?.agentes?.items && s.agentes.items.length > 0) && <p className="iv-muted iv-mt">Nenhum agente para mostrar neste ambiente.</p>}
      </TabPanel>

      <TabPanel header={`Alertas${alertas.data?.total != null ? ` (${alertas.data.total.toLocaleString('pt-BR')})` : ''}`} leftIcon="pi pi-bell mr-2">
      <section id="wazuh-alertas" className="iv-card iv-mt" aria-labelledby="wazuh-alertas-titulo">
        <div className="iv-row iv-wrap" style={{ justifyContent: 'space-between', marginBottom: '.75rem' }}>
          <div><h3 id="wazuh-alertas-titulo" style={{ margin: 0 }}>Alertas encaminhados</h3>
            <p className="iv-muted" style={{ margin: '.25rem 0 0' }}>Recorte normalizado pelo forwarder a partir de regras do Wazuh; não é o arquivo bruto nem todos os eventos do SIEM.</p></div>
          <div className="iv-row iv-wrap">
            <SelectButton value={nivelMinimo} options={NIVEIS} allowEmpty={false} aria-label="Nível mínimo da regra"
              onChange={(e) => { if (e.value) { setNivelMinimo(e.value); setPage(0); sel.close(); } }} />
            <Dropdown value={dias} options={DIAS} onChange={(e) => { setDias(e.value); setPage(0); }} aria-label="Período dos alertas" />
            <Dropdown value={categoria} options={CATEGORIAS} onChange={(e) => { setCategoria(e.value as string | null); setPage(0); sel.close(); }} showClear placeholder="Toda categoria" aria-label="Categoria dos alertas" />
            <Dropdown value={criticidade} options={OPCOES_CRIT} onChange={(e) => { setCriticidade(e.value as CriticidadeAlerta | null); setPage(0); sel.close(); }} showClear placeholder="Toda criticidade" aria-label="Criticidade revista" />
            <InputText value={buscaRaw} onChange={(e) => { setBuscaRaw(e.target.value); setPage(0); }} placeholder="Buscar regra, agente, rota, app ou IP" aria-label="Buscar alertas Wazuh" />
          </div>
        </div>
        {visao.data && visao.data.total > 0 && (
          <>
            <div className="iv-kpis">
              {CRITICIDADES.map((c) => (
                <Kpi key={c} label={`Criticidade ${ROTULO_CRITICIDADE[c].toLocaleLowerCase()}`} icon="pi-exclamation-circle" value={visao.data!.porCriticidade?.[c] ?? 0}
                  tone={(visao.data!.porCriticidade?.[c] ?? 0) > 0 && (c === 'critica' || c === 'alta') ? 'danger' : undefined} active={criticidade === c}
                  onClick={() => { setCriticidade(criticidade === c ? null : c); setPage(0); sel.close(); }} />
              ))}
            </div>
            <div className="iv-row iv-wrap iv-mt" style={{ gap: '.4rem', marginBottom: '.75rem' }}>
              {visao.data.categorias.map((c) => (
                <Button key={c.id} size="small" outlined={categoria !== c.id} severity={c.criticas > 0 ? 'danger' : c.altas > 0 ? 'warning' : 'secondary'}
                  label={`${c.rotulo} · ${c.total}${c.criticas + c.altas > 0 ? ` (${c.criticas + c.altas} altas/críticas)` : ''}`}
                  onClick={() => { setCategoria(categoria === c.id ? null : c.id); setPage(0); sel.close(); }} />
              ))}
            </div>
            <p className="iv-muted" style={{ marginTop: 0, fontSize: '.85rem' }}>
              Criticidade revista: parte do nível da regra do Wazuh e sobe com o contexto (rota sensível respondendo 200 para IP externo, spray, fraude, desligamento de log, proposta de resposta ativa, volume). Nunca rebaixa o nível do Wazuh.
            </p>
          </>
        )}
        {alertas.isError && <Message severity="warn" text="Não foi possível carregar os alertas encaminhados." />}
        <DataTable value={alertas.data?.items ?? []} dataKey="id" lazy paginator rows={PAGE_SIZE}
          first={page * PAGE_SIZE} totalRecords={alertas.data?.total ?? 0} onPage={(e) => setPage(e.page ?? 0)}
          className="iv-ordenavel" sortMode="single" sortField={ordem.campo} sortOrder={ordem.direcao === 'asc' ? 1 : -1}
          onSort={(e) => { setOrdem({ campo: String(e.sortField), direcao: e.sortOrder === 1 ? 'asc' : 'desc' }); setPage(0); }}
          selectionMode="single" onSelectionChange={(e) => sel.open((e.value as WazuhAlert).id)}
          rowClassName={(a: WazuhAlert) => (ehCritico(a) ? 'wazuh-linha-critica' : '')}
          emptyMessage="Nenhum alerta encaminhado nesse período." rowHover>
          <Column field="ocorridoEm" header="Quando" sortable sortField="ocorridoEm" body={(a: WazuhAlert) => hora(a.ocorridoEm)} />
          <Column header="Criticidade" body={(a: WazuhAlert) => a.criticidade ? (
            <span title={a.criticidade.motivos.join(' ')}><Pill tone={TOM_CRIT[a.criticidade.nivel]} label={ROTULO_CRITICIDADE[a.criticidade.nivel]} />
              {a.criticidade.nivel !== a.criticidade.base && <div className="iv-muted" style={{ fontSize: '.75rem' }}>revista (Wazuh: {ROTULO_CRITICIDADE[a.criticidade.base].toLocaleLowerCase()})</div>}</span>
          ) : '—'} />
          <Column header="Rota / status" body={(a: WazuhAlert) => a.detalhes.rota || a.detalhes.status ? <span className="mono" style={{ fontSize: '.8rem' }}>{campo(a.detalhes.metodo) !== '—' ? `${campo(a.detalhes.metodo)} ` : ''}{campo(a.detalhes.rota)} · {campo(a.detalhes.status)}</span> : '—'} />
          <Column header="Nível" sortable sortField="nivel" body={(a: WazuhAlert) => <Pill label={campo(a.detalhes.nivel)} tone={Number(a.detalhes.nivel) >= 10 ? 'danger' : Number(a.detalhes.nivel) >= 7 ? 'warning' : undefined} />} />
          <Column header="Regra" sortable sortField="regra" body={(a: WazuhAlert) => <span className="mono">{campo(a.detalhes.regra)}</span>} />
          <Column header="Agente / ambiente" sortable sortField="sensor" body={(a: WazuhAlert) => <>{campo(a.detalhes.sensor)}<div className="iv-muted">{rotuloAmbiente(a.ambiente)}</div></>} />
          <Column header="Categoria" body={(a: WazuhAlert) => { const c = a.categoria ? categoriaAlertaPorId(a.categoria) : undefined; return c ? <><span>{c.rotulo}</span><div className="iv-muted">{ROTULO_FRENTE[c.frente]}</div></> : '—'; }} />
          <Column header="Alvo / fonte" body={(a: WazuhAlert) => `${a.alvo ?? '—'} · ${a.fonte}`} />
          <Column header="Técnicas" body={(a: WazuhAlert) => {
            const mitre = Array.isArray(a.detalhes.mitre) ? a.detalhes.mitre.map((x) => campo((x as Record<string, unknown>).id)).join(', ') : '—';
            return <span className="mono">{mitre}</span>;
          }} />
        </DataTable>
      </section>

      </TabPanel>
      </TabView>

      {agSel.item && (
        <DetailDrawer {...agSel.nav} ariaLabel="Ficha do agente Wazuh" kind={{ icon: 'pi-server', label: 'Agente monitorado' }}
          status={<Pill label={agSel.item.status ?? 'desconhecido'} tone={toneDoAgente(agSel.item.status)} />}
          title={agSel.item.name ?? `Agente ${agSel.item.id ?? 'sem ID'}`}
          subtitle={`ID ${agSel.item.id ?? '—'} · ${rotuloAmbiente(agSel.item.ambiente)}`}>
          <DetailFields items={[
            ['Status', agSel.item.status ?? '—'], ['Ambiente', rotuloAmbiente(agSel.item.ambiente)],
            ['Endereço IP', agSel.item.ip ?? 'não informado'], ['Sistema operacional', agSel.item.os ?? 'não informado'],
            ['Versão do agente', agSel.item.version ?? '—'], ['Último contato', agSel.item.lastKeepAlive ? hora(agSel.item.lastKeepAlive) : '—'],
          ]} />
        </DetailDrawer>
      )}

      {sel.item && (
        <DetailDrawer {...sel.nav} wide ariaLabel="Detalhe do alerta Wazuh"
          kind={{ icon: 'pi-bell', label: 'Alerta encaminhado' }}
          status={sel.item.criticidade
            ? <Pill label={`${ROTULO_CRITICIDADE[sel.item.criticidade.nivel]} · nível ${campo(sel.item.detalhes.nivel)}`} tone={TOM_CRIT[sel.item.criticidade.nivel]} />
            : <Pill label={`Nível ${campo(sel.item.detalhes.nivel)}`} tone={Number(sel.item.detalhes.nivel) >= 10 ? 'danger' : 'warning'} />}
          title={`${campo(sel.item.detalhes.regra)} · ${campo(sel.item.detalhes.sensor)}`}
          subtitle={`${hora(sel.item.ocorridoEm)} · ${sel.item.fonte} · ${sel.item.alvo ?? 'alvo não informado'}`}>
          <DetailFields items={[
            ['Descrição da regra', campo(sel.item.detalhes.descricao)],
            ['Ação normalizada', sel.item.acao], ['Origem', sel.item.ipOrigem ?? '—'],
            ['Serviço', sel.item.servico ?? '—'], ['MITRE', Array.isArray(sel.item.detalhes.mitre) ? sel.item.detalhes.mitre.map((x) => campo((x as Record<string, unknown>).id)).join(', ') : '—'],
          ]} />
          {sel.item.criticidade && sel.item.criticidade.motivos.length > 0 && (
            <div className="iv-mt">
              <h4 style={{ margin: '0 0 .3rem' }}>Por que a criticidade subiu</h4>
              <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>{sel.item.criticidade.motivos.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {CAMPOS_EVENTO.some(([k]) => sel.item!.detalhes[k] !== undefined) && (
            <div className="iv-mt">
              <h4 style={{ margin: '0 0 .3rem' }}>Campos do evento</h4>
              <DetailFields items={CAMPOS_EVENTO.filter(([k]) => sel.item!.detalhes[k] !== undefined).map(([k, rotulo]) => [rotulo, valorCampo(sel.item!.detalhes[k])] as [string, string])} />
            </div>
          )}
          <div className="iv-row iv-mt" style={{ gap: '.5rem', alignItems: 'center' }}>
            <Button label="Criar tarefa de investigação" icon="pi pi-plus" size="small" onClick={() => { setTarefaMsg(null); novaTarefa.mutate(sel.item!); }} loading={novaTarefa.isPending} />
            {tarefaMsg && <span className="iv-muted">{tarefaMsg}</span>}
          </div>
          <details className="iv-mt"><summary>Detalhes encaminhados (JSON)</summary><pre className="wazuh-json">{JSON.stringify(sel.item.detalhes, null, 2)}</pre></details>
        </DetailDrawer>
      )}
    </div>
  );
}
