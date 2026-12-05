/**
 * Achados e remediação: ciclo de vida de cada achado entre varreduras, prazo (SLA) por severidade,
 * indicadores e a fila "Meu dia". Funções puras: não acessam banco, rede nem relógio (o `agora` entra por parâmetro).
 * Guarda só metadados mínimos; a evidência bruta fica fora (a coleta local), e o chamado oficial fica na ferramenta da empresa.
 */
import type { AchadoAws, SeveridadeAws } from './awsPostura';
import type { ItemRelatorio, RelatorioExport, SecaoRelatorio } from './relatorioHtml';

export type StatusAchado = 'aberto' | 'em-andamento' | 'corrigido' | 'risco-aceito';

export interface RegistroAchado {
  /** Chave estável entre varreduras: regra + recurso. */
  chave: string;
  severidade: SeveridadeAws;
  area: string;
  recurso: string;
  titulo: string;
  status: StatusAchado;
  primeiraVez: string; // ISO
  ultimaVez: string; // ISO (última varredura em que apareceu)
  corrigidoEm: string | null;
  reaberturas: number;
  responsavel: string | null;
  /** Referência ao chamado na ferramenta da empresa (ex.: um código). Nunca o conteúdo. */
  ticket: string | null;
  aceitoAte: string | null;
  aceitoMotivo: string | null;
  /** Fonte do achado (ex.: nome do pentest). Opcional para manter compatível com varreduras antigas. */
  origem?: string;
  /** Observação curta; nunca evidência bruta. */
  nota?: string;
  /** Referências (ex.: CIS-1.4, T1530). */
  frameworks?: string[];
  /** "a-validar" = hipótese de análise ainda não provada; "descartado" = hipótese derrubada (não conta como aberto). */
  confianca?: Confianca;
  /** Severidade ajustada por análise: a varredura não a sobrescreve. */
  severidadeManual?: boolean;
}

export const CONFIANCAS = ['confirmado', 'a-validar', 'descartado'] as const;
export type Confianca = (typeof CONFIANCAS)[number];
export const ROTULO_CONFIANCA: Record<Confianca, string> = { confirmado: 'Confirmado', 'a-validar': 'A validar', descartado: 'Descartado' };

/** Conta como trabalho em aberto: aberto ou em andamento, e não descartado. */
export const estaAberto = (r: Pick<RegistroAchado, 'status' | 'confianca'>): boolean =>
  (r.status === 'aberto' || r.status === 'em-andamento') && r.confianca !== 'descartado';

const DIA = 86_400_000;
const iso = (t: number) => new Date(t).toISOString();
const ms = (s: string) => Date.parse(s);

export const chaveAchado = (a: Pick<AchadoAws, 'id' | 'recurso'>): string => `${a.id}|${a.recurso}`;

/** Prazo em dias para corrigir, por severidade (referência de mercado para ambiente financeiro; ajuste à política da empresa). */
export const SLA_DIAS: Record<SeveridadeAws, number> = { critica: 7, alta: 30, media: 90, baixa: 180 };
/** Um risco aceito vale no máximo este tempo; depois volta a aberto. */
export const ACEITE_MAX_DIAS = 180;

// ----------------------------------------------------------------------------- máscara de recurso

/**
 * Esconde o miolo dos nomes de recurso e o número da conta, mantendo o suficiente para reconhecer.
 * Determinística: o mesmo recurso gera sempre o mesmo texto, então a chave continua estável entre varreduras.
 * Ex.: `multitenant-instance-1` -> `mult***-1`; conta `123456789012` -> `********9012`.
 */
export function mascararRecurso(texto: string): string {
  return texto.split(/([:/])/).map((p) => {
    if (/^\d{12}$/.test(p)) return `********${p.slice(-4)}`;
    if (p.length >= 10 && !/^[:/]$/.test(p)) return `${p.slice(0, 4)}***${p.slice(-2)}`;
    return p;
  }).join('');
}

/** Aplica a máscara ao recurso e a qualquer menção a ele no título. */
export function mascararAchado<T extends { recurso: string; titulo: string }>(a: T): T {
  const m = mascararRecurso(a.recurso);
  return { ...a, recurso: m, titulo: a.recurso ? a.titulo.split(a.recurso).join(m) : a.titulo };
}

// ----------------------------------------------------------------------------- comparação de varreduras

export interface DiffVarredura { novos: string[]; reabertos: string[]; corrigidos: string[]; persistentes: string[]; }

/**
 * Aplica uma varredura nova sobre o que já se conhece. Quem apareceu e não existia vira "aberto".
 * Quem sumiu e estava aberto vira "corrigido". Quem estava corrigido e voltou é "reaberto" (conta a reabertura).
 * Risco aceito não muda por varredura, só pelo prazo (ver `expirarAceites`).
 * `areas`: se informado, a varredura cobriu só essas áreas e nada fora delas é dado como corrigido.
 * `prefixo`: se informado (ex.: "prowler:"), só achados com chave começando por ele podem ser dados como corrigidos.
 * Sem isso, uma varredura do Prowler "corrigiria" o que veio de um relatório ou de outra ferramenta.
 * Severidade marcada como manual (`severidadeManual`) não é sobrescrita pela varredura.
 */
export function compararVarreduras(atuais: readonly RegistroAchado[], achados: readonly AchadoAws[], agora: number, areas?: readonly string[], prefixo?: string): { registros: RegistroAchado[]; diff: DiffVarredura } {
  const diff: DiffVarredura = { novos: [], reabertos: [], corrigidos: [], persistentes: [] };
  const vistos = new Set<string>();
  const mapa = new Map(atuais.map((r) => [r.chave, r]));

  for (const a of achados) {
    const chave = chaveAchado(a);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const antigo = mapa.get(chave);
    if (!antigo) {
      mapa.set(chave, { chave, severidade: a.severidade, area: a.area, recurso: a.recurso, titulo: a.titulo, status: 'aberto', primeiraVez: iso(agora), ultimaVez: iso(agora), corrigidoEm: null, reaberturas: 0, responsavel: null, ticket: null, aceitoAte: null, aceitoMotivo: null });
      diff.novos.push(chave);
    } else if (antigo.status === 'corrigido') {
      const severidade = antigo.severidadeManual ? antigo.severidade : a.severidade;
      mapa.set(chave, { ...antigo, severidade, titulo: a.titulo, status: 'aberto', ultimaVez: iso(agora), corrigidoEm: null, reaberturas: antigo.reaberturas + 1 });
      diff.reabertos.push(chave);
    } else {
      const severidade = antigo.severidadeManual ? antigo.severidade : a.severidade;
      mapa.set(chave, { ...antigo, severidade, titulo: a.titulo, ultimaVez: iso(agora) });
      diff.persistentes.push(chave);
    }
  }
  for (const [chave, r] of mapa) {
    // Varredura parcial (`areas`): só pode dar como corrigido o que está nas áreas que ela cobriu.
    if (areas && !areas.includes(r.area)) continue;
    // Escopo por fonte: a varredura só fecha o que ela mesma produz.
    if (prefixo && !chave.startsWith(prefixo)) continue;
    if (!vistos.has(chave) && (r.status === 'aberto' || r.status === 'em-andamento')) {
      mapa.set(chave, { ...r, status: 'corrigido', corrigidoEm: iso(agora) });
      diff.corrigidos.push(chave);
    }
  }
  return { registros: [...mapa.values()], diff };
}

// ----------------------------------------------------------------------------- transições manuais

export interface ResultadoTransicao { ok: boolean; erro?: string; registro?: RegistroAchado }

/** Mudança de status feita por uma pessoa. "Corrigido" só vem da varredura (prova), não de um clique. */
export function iniciarTratamento(r: RegistroAchado, responsavel: string | null, ticket: string | null): ResultadoTransicao {
  if (r.status !== 'aberto' && r.status !== 'em-andamento') return { ok: false, erro: 'Só achado aberto entra em andamento.' };
  return { ok: true, registro: { ...r, status: 'em-andamento', responsavel: responsavel?.trim() || r.responsavel, ticket: ticket?.trim() || r.ticket } };
}

export function aceitarRisco(r: RegistroAchado, ate: number, motivo: string, agora: number): ResultadoTransicao {
  if (r.status === 'corrigido') return { ok: false, erro: 'Achado corrigido não precisa de aceite.' };
  if (!motivo.trim()) return { ok: false, erro: 'Aceitar risco exige o motivo.' };
  if (!(ate > agora)) return { ok: false, erro: 'O prazo do aceite precisa estar no futuro.' };
  if (ate - agora > ACEITE_MAX_DIAS * DIA) return { ok: false, erro: `O aceite vale no máximo ${ACEITE_MAX_DIAS} dias.` };
  return { ok: true, registro: { ...r, status: 'risco-aceito', aceitoAte: iso(ate), aceitoMotivo: motivo.trim() } };
}

/** Risco aceito com prazo vencido volta a aberto. */
export function expirarAceites(registros: readonly RegistroAchado[], agora: number): RegistroAchado[] {
  return registros.map((r) => (r.status === 'risco-aceito' && r.aceitoAte !== null && ms(r.aceitoAte) <= agora ? { ...r, status: 'aberto', aceitoAte: null } : r));
}

// ----------------------------------------------------------------------------- prazo

export interface SituacaoSla { prazoEm: string; diasRestantes: number; vencido: boolean }

/** O prazo conta da primeira vez em que o achado foi visto. Não se aplica a corrigido nem a risco aceito. */
export function situacaoSla(r: RegistroAchado, agora: number): SituacaoSla | null {
  if (r.status === 'corrigido' || r.status === 'risco-aceito' || r.confianca === 'descartado') return null;
  const prazo = ms(r.primeiraVez) + SLA_DIAS[r.severidade] * DIA;
  const dias = Math.ceil((prazo - agora) / DIA);
  return { prazoEm: iso(prazo), diasRestantes: dias, vencido: prazo < agora };
}

// ----------------------------------------------------------------------------- indicadores

const SEVS: readonly SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const PESO: Record<SeveridadeAws, number> = { critica: 10, alta: 5, media: 2, baixa: 1 };
const zerar = (): Record<SeveridadeAws, number> => ({ critica: 0, alta: 0, media: 0, baixa: 0 });

export interface Indicadores {
  abertosPorSeveridade: Record<SeveridadeAws, number>;
  totalAbertos: number;
  vencidos: number;
  /** Dias médios entre primeira vez e correção, só dos corrigidos (null sem dados). */
  mttrDias: Record<SeveridadeAws, number | null>;
  /** Corrigidos que voltaram, sobre todos que já foram corrigidos alguma vez. */
  taxaReabertura: number | null;
  /** 0 a 100. Cada achado aberto desconta pelo peso da severidade; vencido desconta o dobro. É relativo ao histórico, não absoluto. */
  pontuacao: number;
  /** Achados em aberto que ainda são hipótese (precisam de teste para confirmar ou descartar). */
  aValidar: number;
}

export function indicadores(registros: readonly RegistroAchado[], agora: number): Indicadores {
  const abertos = zerar();
  let vencidos = 0;
  let penalidade = 0;
  const soma = zerar();
  const cont = zerar();
  let jaCorrigidos = 0;
  let reabertos = 0;
  let aValidar = 0;
  for (const r of registros) {
    if (r.confianca === 'descartado') continue;
    if (r.confianca === 'a-validar' && estaAberto(r)) aValidar++;
    if (r.reaberturas > 0) reabertos++;
    if (r.status === 'corrigido' || r.reaberturas > 0) jaCorrigidos++;
    if (r.status === 'corrigido' && r.corrigidoEm) {
      soma[r.severidade] += (ms(r.corrigidoEm) - ms(r.primeiraVez)) / DIA;
      cont[r.severidade]++;
    }
    if (r.status === 'aberto' || r.status === 'em-andamento') {
      abertos[r.severidade]++;
      const venc = situacaoSla(r, agora)?.vencido === true;
      if (venc) vencidos++;
      penalidade += PESO[r.severidade] * (venc ? 2 : 1);
    }
  }
  const mttr = zerar() as Record<SeveridadeAws, number | null>;
  for (const s of SEVS) mttr[s] = cont[s] === 0 ? null : Math.round((soma[s] / cont[s]) * 10) / 10;
  return {
    abertosPorSeveridade: abertos,
    totalAbertos: SEVS.reduce((n, s) => n + abertos[s], 0),
    vencidos,
    mttrDias: mttr,
    taxaReabertura: jaCorrigidos === 0 ? null : Math.round((reabertos / jaCorrigidos) * 100) / 100,
    pontuacao: Math.max(0, Math.round(100 - penalidade)),
    aValidar,
  };
}

/** Um ponto da linha de evolução (guardado a cada varredura). */
export interface PontoEvolucao { data: string; abertos: Record<SeveridadeAws, number>; vencidos: number; pontuacao: number }
export function pontoDeEvolucao(registros: readonly RegistroAchado[], agora: number): PontoEvolucao {
  const i = indicadores(registros, agora);
  return { data: iso(agora), abertos: i.abertosPorSeveridade, vencidos: i.vencidos, pontuacao: i.pontuacao };
}

// ----------------------------------------------------------------------------- Meu dia

export interface ItemDoDia { chave: string; titulo: string; severidade: SeveridadeAws; motivo: 'vencido' | 'vence-em-7-dias' | 'sem-responsavel' | 'reaberto'; diasRestantes: number | null }

/**
 * Fila de trabalho do dia, em ordem de urgência: vencidos, reabertos, vencendo em até 7 dias, e crítico/alto sem dono.
 * Cada achado aparece uma vez, com o motivo mais urgente.
 */
export function meuDia(registros: readonly RegistroAchado[], agora: number, limite = 10): ItemDoDia[] {
  const rank = { 'vencido': 0, 'reaberto': 1, 'vence-em-7-dias': 2, 'sem-responsavel': 3 } as const;
  const itens: ItemDoDia[] = [];
  for (const r of registros) {
    const sla = situacaoSla(r, agora);
    if (!sla) continue;
    let motivo: ItemDoDia['motivo'] | null = null;
    if (sla.vencido) motivo = 'vencido';
    else if (r.reaberturas > 0) motivo = 'reaberto';
    else if (sla.diasRestantes <= 7) motivo = 'vence-em-7-dias';
    else if ((r.severidade === 'critica' || r.severidade === 'alta') && !r.responsavel) motivo = 'sem-responsavel';
    if (motivo) itens.push({ chave: r.chave, titulo: r.titulo, severidade: r.severidade, motivo, diasRestantes: sla.diasRestantes });
  }
  const sev = { critica: 0, alta: 1, media: 2, baixa: 3 } as const;
  return itens.sort((a, b) => rank[a.motivo] - rank[b.motivo] || sev[a.severidade] - sev[b.severidade] || (a.diasRestantes ?? 0) - (b.diasRestantes ?? 0) || a.chave.localeCompare(b.chave)).slice(0, limite);
}

// ----------------------------------------------------------------------------- relatório

const dataBr = (s: string | null) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');

/**
 * Relatório de acompanhamento (para a gestão ou para anexar a um chamado): onde estamos, o que está fora do prazo,
 * o que foi corrigido e quais riscos foram aceitos e até quando. Só usa os metadados guardados; não tem evidência.
 */
export function relatorioDeAchados(registros: readonly RegistroAchado[], agora: number, evolucao: readonly PontoEvolucao[] = []): RelatorioExport {
  const ind = indicadores(registros, agora);
  const emAberto = registros.filter(estaAberto);
  const item = (r: RegistroAchado, detalhe: string): ItemRelatorio => ({ severidade: r.severidade, titulo: r.titulo, local: `${r.area} · ${r.recurso}`, detalhe });
  const ordem = (a: RegistroAchado, b: RegistroAchado) => SEVS.indexOf(a.severidade) - SEVS.indexOf(b.severidade) || a.chave.localeCompare(b.chave);

  const vencidos = emAberto.filter((r) => situacaoSla(r, agora)?.vencido).sort(ordem);
  const noPrazo = emAberto.filter((r) => !situacaoSla(r, agora)?.vencido).sort(ordem);
  const corrigidos = registros.filter((r) => r.status === 'corrigido').sort((a, b) => (b.corrigidoEm ?? '').localeCompare(a.corrigidoEm ?? ''));
  const aceitos = registros.filter((r) => r.status === 'risco-aceito').sort(ordem);

  const detalheAberto = (r: RegistroAchado) => {
    const sla = situacaoSla(r, agora);
    const prazo = sla ? (sla.vencido ? `${-sla.diasRestantes} dia(s) de atraso` : `${sla.diasRestantes} dia(s) para o prazo`) : '';
    return [prazo, `responsável: ${r.responsavel ?? 'sem responsável'}`, r.ticket ? `chamado: ${r.ticket}` : '', r.reaberturas ? `reaberto ${r.reaberturas}x` : ''].filter(Boolean).join(' · ');
  };

  const secoes: SecaoRelatorio[] = [
    {
      titulo: 'Situação',
      texto: [
        `${ind.totalAbertos} achado(s) em aberto, ${ind.vencidos} fora do prazo. Pontuação ${ind.pontuacao} de 100 (relativa ao histórico, não é nota absoluta).`,
        `Prazos de referência: crítica ${SLA_DIAS.critica} dias, alta ${SLA_DIAS.alta}, média ${SLA_DIAS.media}, baixa ${SLA_DIAS.baixa}, contados da primeira vez em que o achado foi visto.`,
      ],
      tabela: {
        colunas: ['Severidade', 'Em aberto', 'Tempo médio de correção (dias)'],
        linhas: SEVS.map((s) => [s, ind.abertosPorSeveridade[s], ind.mttrDias[s] ?? '—']),
      },
    },
    { titulo: `Fora do prazo (${vencidos.length})`, itens: vencidos.map((r) => item(r, detalheAberto(r))), texto: vencidos.length ? undefined : ['Nenhum achado fora do prazo.'] },
    { titulo: `Em aberto, dentro do prazo (${noPrazo.length})`, itens: noPrazo.map((r) => item(r, detalheAberto(r))), texto: noPrazo.length ? undefined : ['Nenhum.'] },
    { titulo: `Corrigidos (${corrigidos.length})`, tabela: { colunas: ['Achado', 'Severidade', 'Visto em', 'Corrigido em'], linhas: corrigidos.map((r) => [r.titulo, r.severidade, dataBr(r.primeiraVez), dataBr(r.corrigidoEm)]) } },
    { titulo: `Riscos aceitos (${aceitos.length})`, tabela: { colunas: ['Achado', 'Severidade', 'Aceito até', 'Motivo'], linhas: aceitos.map((r) => [r.titulo, r.severidade, dataBr(r.aceitoAte), r.aceitoMotivo ?? '']) } },
  ];
  if (evolucao.length > 0) {
    secoes.push({
      titulo: 'Evolução',
      tabela: { colunas: ['Data', 'Pontuação', 'Críticas', 'Altas', 'Médias', 'Baixas', 'Fora do prazo'], linhas: evolucao.map((p) => [dataBr(p.data), p.pontuacao, p.abertos.critica, p.abertos.alta, p.abertos.media, p.abertos.baixa, p.vencidos]) },
    });
  }
  return {
    titulo: 'Acompanhamento de achados de segurança',
    subtitulo: 'Remediação, prazos e evolução',
    confidencial: true,
    meta: [['Gerado em', new Date(agora).toLocaleString('pt-BR')], ['Total acompanhado', String(registros.length)]],
    resumo: { critica: ind.abertosPorSeveridade.critica, alta: ind.abertosPorSeveridade.alta, media: ind.abertosPorSeveridade.media, baixa: ind.abertosPorSeveridade.baixa },
    secoes,
  };
}
