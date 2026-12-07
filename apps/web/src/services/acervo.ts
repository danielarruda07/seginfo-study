import { BIB_ASSUNTOS, BIB_SISTEMAS, BIB_TIPOS } from '@seginfo/shared';
import { http } from './http';

/** Biblioteca de documentos (acervo): cliente das rotas /api/acervo. */

export interface DocAcervo {
  id: string;
  nomeArquivo: string;
  caminho: string;
  mime: string;
  tamanho: number;
  extracao: 'ok' | 'vazia' | 'falhou' | 'nao_suportado';
  titulo: string;
  empresa: string;
  sistema: string;
  assunto: string;
  tipo: string;
  tags: string[];
  dataDocumento: string | null;
  confianca: 'alta' | 'media' | 'baixa';
  revisao: 'a-revisar' | 'confirmado';
  criadoEm: string;
  atualizadoEm: string;
  trecho?: string | null;
}
export interface DocAcervoCompleto extends DocAcervo { texto: string }
export interface FiltrosAcervo {
  q?: string; empresa?: string; sistema?: string; assunto?: string; tipo?: string; tag?: string;
  revisao?: 'a-revisar' | 'confirmado'; extracao?: string; page?: number; limit?: number;
}
export interface ListaAcervo { total: number; page: number; limit: number; itens: DocAcervo[] }
export interface ResumoAcervo {
  total: number; aRevisar: number; semTexto: number;
  sistema: Record<string, number>; assunto: Record<string, number>; tipo: Record<string, number>; empresa: Record<string, number>;
}
export type EdicaoAcervo = Partial<Pick<DocAcervo, 'titulo' | 'empresa' | 'sistema' | 'assunto' | 'tipo' | 'tags' | 'dataDocumento' | 'revisao'>>;

export { BIB_ASSUNTOS, BIB_SISTEMAS, BIB_TIPOS };

export async function listarAcervo(f: FiltrosAcervo): Promise<ListaAcervo> {
  const params = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== ''));
  return (await http.get<ListaAcervo>('/acervo', { params })).data;
}
export async function resumoAcervo(): Promise<ResumoAcervo> {
  return (await http.get<ResumoAcervo>('/acervo/resumo')).data;
}
export async function getAcervo(id: string): Promise<DocAcervoCompleto> {
  return (await http.get<DocAcervoCompleto>(`/acervo/${id}`)).data;
}
export async function editarAcervo(id: string, dados: EdicaoAcervo): Promise<DocAcervo> {
  return (await http.patch<DocAcervo>(`/acervo/${id}`, dados)).data;
}
export async function editarLoteAcervo(ids: string[], dados: EdicaoAcervo): Promise<{ atualizados: number }> {
  return (await http.post<{ atualizados: number }>('/acervo/lote', { ids, dados })).data;
}
export async function apagarAcervo(id: string): Promise<void> {
  await http.delete(`/acervo/${id}`);
}
export function urlArquivoAcervo(id: string): string {
  return `${http.defaults.baseURL ?? '/api'}/acervo/${id}/arquivo`;
}

function paraBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const LIMITE_ARQUIVO = 15 * 1024 * 1024;

export type ResultadoEnvio = { nome: string; estado: 'novo' | 'duplicado' | 'erro'; erro?: string };

/** Envia um arquivo (1 requisição por arquivo). `caminho` usa a pasta relativa quando o envio vem de uma pasta. */
export async function enviarArquivoAcervo(arq: File, empresa?: string): Promise<ResultadoEnvio> {
  const caminho = (arq as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  if (arq.size > LIMITE_ARQUIVO) return { nome: arq.name, estado: 'erro', erro: 'maior que 15 MB' };
  if (arq.size === 0) return { nome: arq.name, estado: 'erro', erro: 'arquivo vazio' };
  try {
    const base64 = paraBase64(await arq.arrayBuffer());
    const r = await http.post<{ duplicado: boolean }>('/acervo/arquivos', { nome: arq.name, caminho, mime: arq.type, base64, empresa }, { timeout: 120_000 });
    return { nome: arq.name, estado: r.data.duplicado ? 'duplicado' : 'novo' };
  } catch (e) {
    const msg = (e as { response?: { data?: { error?: string } }; message?: string }).response?.data?.error ?? (e as Error).message;
    return { nome: arq.name, estado: 'erro', erro: msg };
  }
}

/** Envia vários arquivos com concorrência limitada. */
export async function enviarLoteAcervo(arquivos: File[], onProgresso: (feitos: number, r: ResultadoEnvio) => void, empresa?: string, concorrencia = 3): Promise<ResultadoEnvio[]> {
  const resultados: ResultadoEnvio[] = [];
  let i = 0;
  async function worker() {
    while (i < arquivos.length) {
      const arq = arquivos[i++];
      const r = await enviarArquivoAcervo(arq, empresa);
      resultados.push(r);
      onProgresso(resultados.length, r);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concorrencia, arquivos.length) }, worker));
  return resultados;
}

/** Divide o trecho do servidor (destaques entre [[ e ]]) em partes para desenhar com <mark>. */
export function partesTrecho(trecho: string): Array<{ texto: string; destaque: boolean }> {
  return trecho.split(/(\[\[.*?\]\])/g).filter(Boolean).map((p) => (
    p.startsWith('[[') && p.endsWith(']]') ? { texto: p.slice(2, -2), destaque: true } : { texto: p, destaque: false }
  ));
}
