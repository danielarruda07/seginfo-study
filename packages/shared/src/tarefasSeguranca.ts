/**
 * Lista de tarefas de segurança e importação consolidada (achados + tarefas + documentos).
 * Funções puras e esquemas zod compartilhados por API e web. Nenhum dado de cliente fica aqui.
 */
import { z } from 'zod';
import { SLA_DIAS, type RegistroAchado } from './achados';
import type { SeveridadeAws } from './awsPostura';
import type { TesteSeguranca } from './playbookSeguranca';

export const TIPOS_TAREFA = ['correcao', 'teste-red', 'deteccao-blue', 'processo'] as const;
export const STATUS_TAREFA = ['a-fazer', 'em-andamento', 'bloqueada', 'feita'] as const;
export const PRIORIDADES = ['critica', 'alta', 'media', 'baixa'] as const;
export type TipoTarefa = (typeof TIPOS_TAREFA)[number];
export type StatusTarefa = (typeof STATUS_TAREFA)[number];

export interface NovaTarefa {
  titulo: string;
  descricao: string;
  tipo: TipoTarefa;
  prioridade: SeveridadeAws;
  achadoChave: string | null;
  origemChave: string;
  prazo: string | null;
}

const DIA = 86_400_000;

/** Tarefa de correção de um achado em aberto. O prazo segue o SLA da severidade, contado da primeira vez que foi visto. */
export function tarefaDoAchado(r: RegistroAchado): NovaTarefa | null {
  if (r.status === 'corrigido' || r.status === 'risco-aceito' || r.confianca === 'descartado') return null;
  // Hipótese ainda não provada: a primeira tarefa é validar, não corrigir.
  const hipotese = r.confianca === 'a-validar';
  return {
    titulo: `${hipotese ? 'Validar hipótese' : 'Corrigir'}: ${r.titulo}`.slice(0, 300),
    descricao: `${hipotese ? 'Hipótese de análise: provar ou descartar antes de corrigir. Ao concluir, marque a confiança do achado como confirmado ou descartado.\n' : ''}${r.area} · ${r.recurso}${r.nota ? `\n${r.nota}` : ''}`.slice(0, 2000),
    tipo: hipotese ? 'teste-red' : 'correcao',
    prioridade: r.severidade,
    achadoChave: r.chave,
    origemChave: `achado:${r.chave}`,
    prazo: new Date(Date.parse(r.primeiraVez) + SLA_DIAS[r.severidade] * DIA).toISOString(),
  };
}

/** Tarefa de teste ou de detecção a partir de um item do playbook. O prazo é opcional (decisão de quem prioriza). */
export function tarefaDoTeste(x: TesteSeguranca): NovaTarefa {
  const passos = x.como.map((c, i) => `${i + 1}. ${c}`).join('\n');
  const quem = x.lado === 'red' ? 'teste-red' : 'deteccao-blue';
  return {
    titulo: `${x.lado === 'red' ? 'Testar' : x.lado === 'blue' ? 'Fortalecer' : 'Validar (purple)'}: ${x.titulo}`.slice(0, 300),
    descricao: `${x.objetivo}\n\nComo:\n${passos}\n\nDetecção esperada: ${x.deteccaoEsperada}\nCritério de sucesso: ${x.criterioSucesso}\nRisco do teste: ${x.risco}${x.tecnica ? `\nATT&CK: ${x.tecnica}` : ''}`.slice(0, 4000),
    tipo: quem,
    prioridade: x.prioridade,
    achadoChave: null,
    origemChave: `playbook:${x.id}`,
    prazo: null,
  };
}

const ORDEM_PRIORIDADE: Record<SeveridadeAws, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };

export interface TarefaOrdenavel { prioridade: string; status: string; prazo: string | null; titulo: string }

/** Fila de trabalho: o que está feito vai para o fim; depois prazo mais próximo e prioridade. */
export function ordenarTarefas<T extends TarefaOrdenavel>(l: readonly T[]): T[] {
  const pri = (x: string) => ORDEM_PRIORIDADE[x as SeveridadeAws] ?? 9;
  return [...l].sort((a, b) =>
    Number(a.status === 'feita') - Number(b.status === 'feita')
    || (a.prazo ? Date.parse(a.prazo) : Infinity) - (b.prazo ? Date.parse(b.prazo) : Infinity)
    || pri(a.prioridade) - pri(b.prioridade)
    || a.titulo.localeCompare(b.titulo));
}

export interface ResumoTarefas { total: number; abertas: number; feitas: number; atrasadas: number; porTipo: Record<TipoTarefa, number> }
export function resumoDeTarefas(l: readonly { tipo: string; status: string; prazo: string | null }[], agora: number): ResumoTarefas {
  const porTipo = { correcao: 0, 'teste-red': 0, 'deteccao-blue': 0, processo: 0 } as Record<TipoTarefa, number>;
  let feitas = 0; let atrasadas = 0;
  for (const t of l) {
    if (t.tipo in porTipo) porTipo[t.tipo as TipoTarefa]++;
    if (t.status === 'feita') feitas++;
    else if (t.prazo && Date.parse(t.prazo) < agora) atrasadas++;
  }
  return { total: l.length, abertas: l.length - feitas, feitas, atrasadas, porTipo };
}

// ----------------------------------------------------------------------------- importação consolidada

const Sev = z.enum(PRIORIDADES);
const Data = z.string().datetime();

export const ConsolidadoInSchema = z.object({
  /** Nome curto da fonte (ex.: pentest-2026-12). Vai para o campo `origem` dos itens. */
  origem: z.string().trim().min(1).max(60),
  achados: z.array(z.object({
    id: z.string().trim().min(1).max(120),
    severidade: Sev,
    area: z.string().trim().min(1).max(60),
    recurso: z.string().trim().min(1).max(200),
    titulo: z.string().trim().min(1).max(300),
    status: z.enum(['aberto', 'em-andamento', 'corrigido', 'risco-aceito']).default('aberto'),
    primeiraVez: Data.optional(),
    corrigidoEm: Data.optional(),
    responsavel: z.string().trim().max(80).nullish(),
    ticket: z.string().trim().max(80).nullish(),
    nota: z.string().trim().max(2000).default(''),
    frameworks: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
    /** Sem o campo, a confiança atual é mantida (ou "confirmado" para achado novo). */
    confianca: z.enum(['confirmado', 'a-validar', 'descartado']).optional(),
    severidadeManual: z.boolean().optional(),
  })).max(2000).default([]),
  tarefas: z.array(z.object({
    titulo: z.string().trim().min(1).max(300),
    descricao: z.string().max(4000).default(''),
    tipo: z.enum(TIPOS_TAREFA).default('correcao'),
    prioridade: Sev.default('media'),
    status: z.enum(STATUS_TAREFA).default('a-fazer'),
    achadoChave: z.string().max(400).nullish(),
    origemChave: z.string().trim().min(1).max(200).optional(),
    responsavel: z.string().trim().max(80).nullish(),
    prazo: Data.nullish(),
  })).max(2000).default([]),
  documentos: z.array(z.object({
    titulo: z.string().trim().min(1).max(200),
    tipo: z.enum(['relatorio', 'runbook', 'analise', 'referencia', 'ata']).default('relatorio'),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    conteudo: z.string().max(400_000),
    origem: z.string().trim().max(200).default(''),
  })).max(300).default([]),
});
export type ConsolidadoIn = z.infer<typeof ConsolidadoInSchema>;

/** Troca números de conta AWS (12 dígitos) por uma forma mascarada, em qualquer texto. */
export const mascararContaAws = (texto: string): string => texto.replace(/\b\d{12}\b/g, (m) => `********${m.slice(-4)}`);
