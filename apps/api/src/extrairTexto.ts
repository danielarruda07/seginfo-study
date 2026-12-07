import { inflateRawSync } from 'node:zlib';

/** Extracao local de texto (sem IA, sem rede). */
export type Extracao = { texto: string; extracao: 'ok' | 'vazia' | 'falhou' | 'nao_suportado' };

const TEXTO = new Set(['md', 'markdown', 'txt', 'csv', 'json', 'yaml', 'yml', 'log', 'xml', 'tsv', 'ini', 'conf', 'sh', 'ps1', 'py', 'js', 'ts', 'sql', 'tf']);
const MAX_SAIDA = 8 * 1024 * 1024; // limite do descompactado (anti zip-bomb)
const MAX_TEXTO = 2_000_000; // caracteres guardados para busca

export function extensao(nome: string): string {
  const m = nome.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function limpar(s: string): string {
  return s.replace(/\0/g, '').replace(/\r\n?/g, '\n').slice(0, MAX_TEXTO);
}

function htmlParaTexto(h: string): string {
  return h
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ');
}

/** Le uma entrada de um ZIP pelo diretorio central (suficiente para .docx). */
export function lerEntradaZip(buf: Buffer, nomeAlvo: string): Buffer | null {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) return null;
  const total = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < total; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) return null;
    const metodo = buf.readUInt16LE(pos + 10);
    const tamComp = buf.readUInt32LE(pos + 20);
    const nomeLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const comLen = buf.readUInt16LE(pos + 32);
    const offLocal = buf.readUInt32LE(pos + 42);
    const nome = buf.toString('utf8', pos + 46, pos + 46 + nomeLen);
    if (nome === nomeAlvo) {
      if (offLocal + 30 > buf.length) return null;
      const lNome = buf.readUInt16LE(offLocal + 26);
      const lExtra = buf.readUInt16LE(offLocal + 28);
      const ini = offLocal + 30 + lNome + lExtra;
      const dados = buf.subarray(ini, ini + tamComp);
      if (metodo === 0) return dados;
      if (metodo === 8) return inflateRawSync(dados, { maxOutputLength: MAX_SAIDA });
      return null;
    }
    pos += 46 + nomeLen + extraLen + comLen;
  }
  return null;
}

function docxParaTexto(buf: Buffer): string {
  const xml = lerEntradaZip(buf, 'word/document.xml');
  if (!xml) throw new Error('document.xml ausente');
  return xml.toString('utf8')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<\/w:p>|<w:br\/>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

async function pdfParaTexto(buf: Buffer): Promise<string> {
  const { getDocumentProxy, extractText } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const r = await extractText(pdf, { mergePages: true });
  return Array.isArray(r.text) ? r.text.join('\n') : r.text;
}

export async function extrairTexto(nome: string, buf: Buffer): Promise<Extracao> {
  const ext = extensao(nome);
  try {
    let bruto: string;
    if (ext === 'docx') bruto = docxParaTexto(buf);
    else if (ext === 'pdf') bruto = await pdfParaTexto(buf);
    else if (ext === 'html' || ext === 'htm') bruto = htmlParaTexto(buf.toString('utf8'));
    else if (TEXTO.has(ext)) bruto = buf.toString('utf8');
    else return { texto: '', extracao: 'nao_suportado' };
    const texto = limpar(bruto);
    return { texto, extracao: texto.trim() ? 'ok' : 'vazia' };
  } catch {
    return { texto: '', extracao: 'falhou' };
  }
}
