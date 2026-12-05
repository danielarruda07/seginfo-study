import { http } from './http';
import { mascararAchado, mascararContaAws, type Atividade, type ConsolidadoIn, type ResumoTarefas, type SeveridadeAws, type StatusTarefa, type TipoTarefa } from '@seginfo/shared';

/** Espelho de apps/api/src/seguranca.ts. */
export interface Tarefa {
  id: string; titulo: string; descricao: string; tipo: TipoTarefa; prioridade: SeveridadeAws; status: StatusTarefa;
  achadoChave: string | null; responsavel: string | null; prazo: string | null; concluidoEm: string | null; criadoEm: string;
}
export interface PainelTarefas { tarefas: Tarefa[]; resumo: ResumoTarefas }
export type TipoDocumento = 'relatorio' | 'runbook' | 'analise' | 'referencia' | 'ata';
export interface DocumentoResumo { id: string; titulo: string; tipo: TipoDocumento; tags: string[]; origem: string; tamanho: number; atualizadoEm: string }
export interface Documento extends Omit<DocumentoResumo, 'tamanho'> { conteudo: string }
export interface DocumentoIn { titulo: string; tipo: TipoDocumento; tags: string[]; conteudo: string; origem: string }
export interface ResultadoImportacao { achados: number; tarefas: number; documentos: number }

export const ROT_TIPO_TAREFA: Record<TipoTarefa, string> = { correcao: 'Correção', 'teste-red': 'Teste (red)', 'deteccao-blue': 'Detecção (blue)', processo: 'Processo' };
export const ROT_STATUS_TAREFA: Record<StatusTarefa, string> = { 'a-fazer': 'A fazer', 'em-andamento': 'Em andamento', bloqueada: 'Bloqueada', feita: 'Feita' };
export const ROT_TIPO_DOC: Record<TipoDocumento, string> = { relatorio: 'Relatório', runbook: 'Runbook', analise: 'Análise', referencia: 'Referência', ata: 'Ata' };

export const listarTarefas = () => http.get<PainelTarefas>('/tarefas').then((r) => r.data);
export const criarTarefa = (p: { titulo: string; descricao?: string; tipo?: TipoTarefa; prioridade?: SeveridadeAws; prazo?: string | null }) => http.post<Tarefa>('/tarefas', p).then((r) => r.data);
export const mudarTarefa = (id: string, p: Partial<Pick<Tarefa, 'titulo' | 'descricao' | 'status' | 'prioridade' | 'responsavel' | 'prazo'>>) => http.patch<Tarefa>(`/tarefas/${encodeURIComponent(id)}`, p).then((r) => r.data);
export const apagarTarefa = (id: string) => http.delete(`/tarefas/${encodeURIComponent(id)}`).then(() => undefined);
export const gerarTarefas = (p: { fonte: 'achados' | 'playbook'; ids?: string[] }) => http.post<{ criadas: number; jaExistiam: number }>('/tarefas/gerar', p).then((r) => r.data);

export const listarDocumentos = (f: { q?: string; tipo?: string; tag?: string } = {}) => http.get<DocumentoResumo[]>('/documentos', { params: f }).then((r) => r.data);
export const getDocumento = (id: string) => http.get<Documento>(`/documentos/${encodeURIComponent(id)}`).then((r) => r.data);
export const criarDocumento = (p: DocumentoIn) => http.post<{ id: string }>('/documentos', p).then((r) => r.data);
export const salvarDocumento = (id: string, p: DocumentoIn) => http.put(`/documentos/${encodeURIComponent(id)}`, p).then(() => undefined);
export const apagarDocumento = (id: string) => http.delete(`/documentos/${encodeURIComponent(id)}`).then(() => undefined);
export const importarConsolidado = (p: ConsolidadoIn) => http.post<ResultadoImportacao>('/seguranca/importar', p).then((r) => r.data);

export interface AtividadeLinha extends Atividade { id: string; alvoId: string | null }
export interface Historico { atividades: AtividadeLinha[]; ultimoBackup: string | null }
export const listarAtividades = (f: { desde?: string; ate?: string; alvo?: Atividade['alvo']; limite?: number } = {}) =>
  http.get<Historico>('/seguranca/atividades', { params: f }).then((r) => r.data);

/** Baixa o backup cifrado do módulo (o servidor não consegue abrir; só a sua chave privada). */
export async function baixarBackupModulo(): Promise<{ nome: string; bytes: number }> {
  let r: Awaited<ReturnType<typeof http.get<Blob>>>;
  try {
    r = await http.get<Blob>('/seguranca/backup', { responseType: 'blob' });
  } catch (e) {
    // com responseType blob, o erro JSON do servidor também chega como Blob: lê o texto para mostrar o motivo
    const resp = (e as { response?: { status?: number; data?: unknown } }).response;
    let motivo = '';
    if (resp?.data instanceof Blob) {
      const txt = await resp.data.text().catch(() => '');
      try { motivo = String((JSON.parse(txt) as { error?: string }).error ?? ''); } catch { motivo = txt.slice(0, 200); }
    }
    throw { response: { status: resp?.status, data: { error: motivo || `Não foi possível gerar o backup (HTTP ${resp?.status ?? 'sem resposta'}).` } } };
  }
  const disp = String(r.headers['content-disposition'] ?? '');
  const nome = /filename="([^"]+)"/.exec(disp)?.[1] ?? 'seginfo-achados.sgb';
  const url = URL.createObjectURL(r.data);
  const a = document.createElement('a');
  a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { nome, bytes: r.data.size };
}

/** Aceita o consolidado puro ou o backup decifrado do módulo (que traz o consolidado dentro). Pura. */
export function extrairConsolidado(json: unknown): unknown {
  const o = json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  return o && o.formato === 'seginfo-achados-v1' && o.consolidado ? o.consolidado : json;
}

// ---------------------------------------------------------------- Markdown leve (sem HTML cru)

export type BlocoMd =
  | { tipo: 'titulo'; nivel: 1 | 2 | 3; texto: string }
  | { tipo: 'lista'; itens: string[] }
  | { tipo: 'codigo'; texto: string }
  | { tipo: 'paragrafo'; texto: string };

/** Divide um Markdown simples em blocos. Pura; quem desenha usa elementos React (nunca HTML cru), então não há injeção. */
export function blocosMarkdown(texto: string): BlocoMd[] {
  const out: BlocoMd[] = [];
  let lista: string[] = [];
  let par: string[] = [];
  let cod: string[] | null = null;
  const fecharLista = () => { if (lista.length) { out.push({ tipo: 'lista', itens: lista }); lista = []; } };
  const fecharPar = () => { if (par.length) { out.push({ tipo: 'paragrafo', texto: par.join(' ') }); par = []; } };
  for (const linha of texto.replace(/\r\n/g, '\n').split('\n')) {
    if (linha.trim().startsWith('```')) {
      if (cod) { out.push({ tipo: 'codigo', texto: cod.join('\n') }); cod = null; } else { fecharLista(); fecharPar(); cod = []; }
      continue;
    }
    if (cod) { cod.push(linha); continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(linha);
    if (h) { fecharLista(); fecharPar(); out.push({ tipo: 'titulo', nivel: h[1].length as 1 | 2 | 3, texto: h[2] }); continue; }
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(linha);
    if (li) { fecharPar(); lista.push(li[1]); continue; }
    if (linha.trim() === '') { fecharLista(); fecharPar(); continue; }
    if (linha.trim().startsWith('|')) { fecharLista(); fecharPar(); out.push({ tipo: 'codigo', texto: linha }); continue; }
    fecharLista(); par.push(linha.trim());
  }
  if (cod) out.push({ tipo: 'codigo', texto: cod.join('\n') });
  fecharLista(); fecharPar();
  // junta linhas de tabela vizinhas em um só bloco monoespaçado
  return out.reduce<BlocoMd[]>((acc, b) => {
    const ult = acc[acc.length - 1];
    if (b.tipo === 'codigo' && ult?.tipo === 'codigo' && b.texto.trim().startsWith('|') && ult.texto.trim().startsWith('|')) { ult.texto += `\n${b.texto}`; return acc; }
    acc.push(b); return acc;
  }, []);
}

// ---------------------------------------------------------------- máscaras antes de enviar

/** Aplica as máscaras escolhidas antes de enviar. Pura. */
export function prepararConsolidado(c: ConsolidadoIn, mascararRecursos: boolean, mascararConta: boolean): ConsolidadoIn {
  const conta = (s: string) => (mascararConta ? mascararContaAws(s) : s);
  return {
    ...c,
    achados: c.achados.map((a) => {
      const m = mascararRecursos ? mascararAchado(a) : a;
      return { ...m, recurso: conta(m.recurso), titulo: conta(m.titulo), nota: conta(m.nota) };
    }),
    tarefas: c.tarefas.map((t) => ({ ...t, titulo: conta(t.titulo), descricao: conta(t.descricao) })),
    documentos: c.documentos.map((d) => ({ ...d, titulo: conta(d.titulo), conteudo: conta(d.conteudo) })),
  };
}
