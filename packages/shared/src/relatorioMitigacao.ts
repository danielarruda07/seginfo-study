/**
 * Histórico de atividades e relatório de mitigação por período (para o report à gestão).
 * Funções puras: recebem achados, tarefas, atividades e pontos de evolução e devolvem o relatório.
 */
import type { SeveridadeAws } from './awsPostura';
import { estaAberto, situacaoSla, SLA_DIAS, type PontoEvolucao, type RegistroAchado } from './achados';
import { classificar, FRENTES, ROTULO_FRENTE, type Frente } from './classificacao';
import { metasDeSeguranca } from './analiseSeguranca';
import type { ItemRelatorio, RelatorioExport, SecaoRelatorio } from './relatorioHtml';

/** Uma linha do histórico: o que mudou, em quê, de que valor para qual. */
export interface Atividade {
  quando: string; // ISO
  alvo: 'achado' | 'tarefa' | 'documento' | 'importacao' | 'varredura' | 'backup';
  titulo: string;
  acao: string;
  de?: string | null;
  para?: string | null;
  detalhe?: string | null;
}
export const ROTULO_ALVO: Record<Atividade['alvo'], string> = {
  achado: 'Achado', tarefa: 'Tarefa', documento: 'Documento', importacao: 'Importação', varredura: 'Varredura', backup: 'Backup',
};

export interface TarefaRelatorio { titulo: string; tipo: string; prioridade: SeveridadeAws; status: string; responsavel: string | null; prazo: string | null; concluidoEm: string | null; achadoChave: string | null }
export interface PontoComData { criadoEm: string; ponto: PontoEvolucao }

const SEVS: readonly SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const dataBr = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');
const dentro = (s: string | null | undefined, desde: number, ate: number) => !!s && Date.parse(s) >= desde && Date.parse(s) <= ate;
const PESO: Record<SeveridadeAws, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };

/** Frente de uma tarefa: a do achado ligado, se houver; senão pelo título. */
export function frenteDaTarefa(t: Pick<TarefaRelatorio, 'titulo' | 'achadoChave'>, porChave: ReadonlyMap<string, Frente>): Frente {
  return (t.achadoChave && porChave.get(t.achadoChave)) || classificar({ titulo: t.titulo }).frente;
}

export interface EntradaRelatorioMitigacao {
  achados: readonly RegistroAchado[];
  tarefas: readonly TarefaRelatorio[];
  atividades: readonly Atividade[];
  evolucao: readonly PontoComData[];
  desde: number;
  ate: number;
}

/**
 * Relatório de mitigação no período: o que foi corrigido, o trabalho concluído, as hipóteses resolvidas, a situação por
 * frente, a evolução dos números e o que vence a seguir. Só usa o que o app guarda (sem evidência).
 */
export function relatorioDeMitigacao(e: EntradaRelatorioMitigacao): RelatorioExport {
  const { desde, ate } = e;
  const cls = new Map(e.achados.map((a) => [a.chave, classificar(a)]));
  const frenteDe = (a: RegistroAchado) => cls.get(a.chave)?.frente ?? 'secops';
  const porChave = new Map([...cls].map(([k, c]) => [k, c.frente]));

  const corrigidos = e.achados.filter((a) => a.status === 'corrigido' && dentro(a.corrigidoEm, desde, ate))
    .sort((a, b) => PESO[a.severidade] - PESO[b.severidade] || (b.corrigidoEm ?? '').localeCompare(a.corrigidoEm ?? ''));
  const novos = e.achados.filter((a) => dentro(a.primeiraVez, desde, ate));
  const feitas = e.tarefas.filter((t) => t.status === 'feita' && dentro(t.concluidoEm, desde, ate));
  const andamento = e.tarefas.filter((t) => t.status === 'em-andamento');
  const atrasadas = e.tarefas.filter((t) => t.status !== 'feita' && t.prazo && Date.parse(t.prazo) < ate);
  const confiancas = e.atividades.filter((x) => x.alvo === 'achado' && x.acao === 'confiança' && dentro(x.quando, desde, ate));
  const abertos = e.achados.filter(estaAberto);
  const pontos = e.evolucao.filter((p) => dentro(p.criadoEm, desde, ate));
  const ini = pontos[0]?.ponto;
  const fim = pontos[pontos.length - 1]?.ponto;
  const conta = (p: PontoEvolucao | undefined, s: SeveridadeAws) => (p ? p.abertos[s] : null);
  const metas = metasDeSeguranca(e.achados, ate);

  const resumo: string[] = [
    `Período de ${dataBr(new Date(desde).toISOString())} a ${dataBr(new Date(ate).toISOString())}.`,
    `${corrigidos.length} achado(s) corrigido(s), ${novos.length} novo(s) no período e ${abertos.length} em aberto hoje.`,
    `${feitas.length} tarefa(s) concluída(s), ${andamento.length} em andamento e ${atrasadas.length} atrasada(s).`,
    ini && fim ? `Críticos abertos: ${conta(ini, 'critica')} → ${conta(fim, 'critica')}; altos: ${conta(ini, 'alta')} → ${conta(fim, 'alta')} (primeira e última varredura do período).` : 'Sem duas varreduras no período para comparar a evolução.',
    `Metas atingidas: ${metas.filter((m) => m.atingida).length} de ${metas.length}.`,
  ];

  const porFrente = FRENTES.map((f) => {
    const ab = abertos.filter((a) => frenteDe(a) === f);
    return [ROTULO_FRENTE[f], ...SEVS.map((s) => ab.filter((a) => a.severidade === s).length), corrigidos.filter((a) => frenteDe(a) === f).length, feitas.filter((t) => frenteDaTarefa(t, porChave) === f).length];
  });

  const itemAchado = (a: RegistroAchado): ItemRelatorio => {
    const c = cls.get(a.chave);
    return { severidade: a.severidade, titulo: a.titulo, local: `${c ? `${ROTULO_FRENTE[c.frente]} · ${c.assunto} · ` : ''}${a.area} · ${a.recurso}`, detalhe: `Visto em ${dataBr(a.primeiraVez)}, corrigido em ${dataBr(a.corrigidoEm)}${a.responsavel ? ` · ${a.responsavel}` : ''}${a.ticket ? ` · chamado ${a.ticket}` : ''}` };
  };

  const proximos = abertos.map((a) => ({ a, sla: situacaoSla(a, ate) })).filter((x) => x.sla && x.sla.diasRestantes <= 14)
    .sort((x, y) => (x.sla!.diasRestantes - y.sla!.diasRestantes) || PESO[x.a.severidade] - PESO[y.a.severidade]).slice(0, 20);

  const secoes: SecaoRelatorio[] = [
    { titulo: 'Resumo do período', texto: resumo },
    { titulo: 'Situação por frente', tabela: { colunas: ['Frente', 'Críticos', 'Altos', 'Médios', 'Baixos', 'Corrigidos no período', 'Tarefas concluídas'], linhas: porFrente } },
    {
      titulo: `Corrigidos no período (${corrigidos.length})`,
      itens: corrigidos.slice(0, 200).map(itemAchado),
      texto: corrigidos.length ? (corrigidos.length > 200 ? [`Mostrando 200 de ${corrigidos.length}.`] : undefined) : ['Nenhum achado corrigido no período. A correção só conta quando uma nova varredura mostra que o achado sumiu.'],
    },
    {
      titulo: `Tarefas concluídas (${feitas.length})`,
      tabela: { colunas: ['Tarefa', 'Frente', 'Prioridade', 'Responsável', 'Concluída em'], linhas: feitas.map((t) => [t.titulo, ROTULO_FRENTE[frenteDaTarefa(t, porChave)], t.prioridade, t.responsavel ?? '—', dataBr(t.concluidoEm)]) },
    },
    {
      titulo: `Em andamento (${andamento.length}) e atrasadas (${atrasadas.length})`,
      tabela: { colunas: ['Tarefa', 'Frente', 'Status', 'Responsável', 'Prazo'], linhas: [...andamento, ...atrasadas.filter((t) => t.status !== 'em-andamento')].map((t) => [t.titulo, ROTULO_FRENTE[frenteDaTarefa(t, porChave)], t.status, t.responsavel ?? '—', dataBr(t.prazo)]) },
    },
    {
      titulo: `Hipóteses resolvidas (${confiancas.length})`,
      tabela: { colunas: ['Achado', 'De', 'Para', 'Quando', 'Justificativa'], linhas: confiancas.map((x) => [x.titulo, x.de ?? '—', x.para ?? '—', dataBr(x.quando), x.detalhe ?? '']) },
    },
    {
      titulo: 'Metas',
      tabela: { colunas: ['Meta', 'Hoje', 'Meta', 'Prazo', 'Situação'], linhas: metas.map((m) => [m.titulo, m.atual, m.alvo, dataBr(m.prazo), m.atingida ? 'Atingida' : 'Em curso']) },
    },
    {
      titulo: 'Próximos vencimentos (até 14 dias)',
      itens: proximos.map(({ a, sla }) => ({ severidade: a.severidade, titulo: a.titulo, local: `${ROTULO_FRENTE[frenteDe(a)]} · ${a.area}`, detalhe: sla!.vencido ? `${-sla!.diasRestantes} dia(s) de atraso` : `${sla!.diasRestantes} dia(s) para o prazo (SLA ${SLA_DIAS[a.severidade]} d)` })),
      texto: proximos.length ? undefined : ['Nada vence nos próximos 14 dias.'],
    },
  ];
  if (pontos.length) {
    secoes.push({ titulo: 'Evolução no período', tabela: { colunas: ['Data', 'Pontuação', 'Críticos', 'Altos', 'Médios', 'Baixos', 'Fora do prazo'], linhas: pontos.map((p) => [dataBr(p.criadoEm), p.ponto.pontuacao, p.ponto.abertos.critica, p.ponto.abertos.alta, p.ponto.abertos.media, p.ponto.abertos.baixa, p.ponto.vencidos]) } });
  }
  const atividadesPeriodo = e.atividades.filter((x) => dentro(x.quando, desde, ate));
  secoes.push({
    titulo: `Registro de atividades (${atividadesPeriodo.length})`,
    tabela: { colunas: ['Quando', 'Onde', 'Item', 'Ação', 'De', 'Para'], linhas: atividadesPeriodo.slice(0, 300).map((x) => [new Date(x.quando).toLocaleString('pt-BR'), ROTULO_ALVO[x.alvo], x.titulo, x.acao, x.de ?? '', x.para ?? '']) },
    texto: atividadesPeriodo.length > 300 ? [`Mostrando 300 de ${atividadesPeriodo.length}.`] : undefined,
  });

  return {
    titulo: 'Relatório de mitigação de segurança',
    subtitulo: `${dataBr(new Date(desde).toISOString())} a ${dataBr(new Date(ate).toISOString())}`,
    confidencial: true,
    meta: [['Gerado em', new Date().toLocaleString('pt-BR')], ['Achados acompanhados', String(e.achados.length)], ['Tarefas', String(e.tarefas.length)]],
    resumo: { critica: abertos.filter((a) => a.severidade === 'critica').length, alta: abertos.filter((a) => a.severidade === 'alta').length, media: abertos.filter((a) => a.severidade === 'media').length, baixa: abertos.filter((a) => a.severidade === 'baixa').length },
    secoes,
  };
}
