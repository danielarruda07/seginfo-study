import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Dialog } from 'primereact/dialog';
import { Button } from 'primereact/button';
import { EmptyState, Pill, StatusStrip } from '@/components/InfraKit';
import {
  ROT_TIPO_DOC, apagarDocumento, blocosMarkdown, criarDocumento, getDocumento, listarDocumentos, salvarDocumento,
  type DocumentoIn, type TipoDocumento,
} from '@/services/seguranca';
import { useDebounce } from '@/hooks/useDebounce';

const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const dia = (s: string) => new Date(s).toLocaleDateString('pt-BR');
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;
const VAZIO: DocumentoIn = { titulo: '', tipo: 'relatorio', tags: [], conteudo: '', origem: '' };

function Leitor({ texto }: { texto: string }) {
  const blocos = useMemo(() => blocosMarkdown(texto), [texto]);
  return (
    <div style={{ lineHeight: 1.5 }}>
      {blocos.map((b, i) => {
        if (b.tipo === 'titulo') return b.nivel === 1 ? <h2 key={i}>{b.texto}</h2> : b.nivel === 2 ? <h3 key={i}>{b.texto}</h3> : <h4 key={i}>{b.texto}</h4>;
        if (b.tipo === 'lista') return <ul key={i}>{b.itens.map((it, j) => <li key={j}>{it}</li>)}</ul>;
        if (b.tipo === 'codigo') return <pre key={i} style={{ background: 'var(--surface-ground, #f4f6f8)', padding: '0.6rem', overflowX: 'auto', fontSize: '0.82rem' }}>{b.texto}</pre>;
        return <p key={i}>{b.texto}</p>;
      })}
    </div>
  );
}

export function Conhecimento() {
  const qc = useQueryClient();
  const [buscaRaw, setBuscaRaw] = useState('');
  const busca = useDebounce(buscaRaw, 300);
  const [tipo, setTipo] = useState<TipoDocumento | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [edicao, setEdicao] = useState<{ id: string | null; doc: DocumentoIn; tagsTxt: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);

  const lista = useQuery({ queryKey: ['documentos', busca, tipo, tag], queryFn: () => listarDocumentos({ q: busca || undefined, tipo: tipo ?? undefined, tag: tag ?? undefined }), retry: false });
  const todos = useQuery({ queryKey: ['documentos', '', null, null], queryFn: () => listarDocumentos(), retry: false });
  const doc = useQuery({ queryKey: ['documento', aberto], queryFn: () => getDocumento(aberto!), enabled: aberto !== null, retry: false });
  const tags = useMemo(() => [...new Set((todos.data ?? []).flatMap((d) => d.tags))].sort(), [todos.data]);
  const refrescar = () => { void qc.invalidateQueries({ queryKey: ['documentos'] }); void qc.invalidateQueries({ queryKey: ['documento'] }); };

  const salvar = useMutation({
    mutationFn: () => {
      const d = { ...edicao!.doc, tags: edicao!.tagsTxt.split(',').map((t) => t.trim()).filter(Boolean) };
      return edicao!.id ? salvarDocumento(edicao!.id, d) : criarDocumento(d).then(() => undefined);
    },
    onSuccess: () => { setEdicao(null); setErro(null); refrescar(); },
    onError: (e) => setErro(erroDe(e, 'Não foi possível salvar.')),
  });
  const apagar = useMutation({ mutationFn: apagarDocumento, onSuccess: () => { setAberto(null); refrescar(); }, onError: (e) => setErro(erroDe(e, 'Não foi possível apagar.')) });

  const lerArquivo = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f || !edicao) return;
    if (f.size > 2 * 1_048_576) { setErro('Arquivo grande demais (máximo 2 MB). Use .md ou .txt.'); return; }
    const texto = await f.text();
    setEdicao({ ...edicao, doc: { ...edicao.doc, conteudo: texto, titulo: edicao.doc.titulo || f.name.replace(/\.[^.]+$/, ''), origem: edicao.doc.origem || f.name } });
  };
  const abrirEdicao = (id: string | null, d: DocumentoIn) => { setErro(null); setEdicao({ id, doc: d, tagsTxt: d.tags.join(', ') }); };

  return (
    <>
      <StatusStrip tone="warn" icon="pi-lock">
        Base de conhecimento <strong>corporativa</strong>: fica só neste servidor e <strong>não entra no backup externo</strong>. Guarde relatórios, runbooks e análises; evite colar senhas, chaves ou valores de segredo.
      </StatusStrip>
      <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <InputText value={buscaRaw} onChange={(e) => setBuscaRaw(e.target.value)} placeholder="Buscar no título e no texto" aria-label="Buscar documentos" style={{ minWidth: '16rem' }} />
        <Dropdown value={tipo} onChange={(e) => setTipo(e.value as TipoDocumento | null)} showClear placeholder="Todo tipo" aria-label="Filtrar por tipo" options={Object.entries(ROT_TIPO_DOC).map(([value, label]) => ({ label, value }))} />
        <Dropdown value={tag} onChange={(e) => setTag(e.value as string | null)} showClear placeholder="Toda etiqueta" aria-label="Filtrar por etiqueta" options={tags} />
        <Button label="Novo documento" icon="pi pi-plus" size="small" onClick={() => abrirEdicao(null, VAZIO)} />
      </div>
      {lista.isError && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível carregar os documentos.</StatusStrip>}
      {lista.data && lista.data.length === 0 && <EmptyState icon="pi-book" title="Nenhum documento" text="Crie um, ou importe o consolidado na aba Importar (relatórios, runbooks e análises entram juntos)." />}
      <ul style={{ listStyle: 'none', padding: 0, margin: '0.8rem 0 0' }}>
        {(lista.data ?? []).map((d) => (
          <li key={d.id} className="iv-card" style={{ marginBottom: '0.5rem', cursor: 'pointer' }} onClick={() => setAberto(d.id)}>
            <div className="iv-row iv-wrap" style={{ gap: '0.4rem', alignItems: 'center' }}>
              <Pill label={ROT_TIPO_DOC[d.tipo]} />
              <strong>{d.titulo}</strong>
              {d.tags.map((t) => <Pill key={t} tone="muted" label={t} />)}
              <span className="iv-muted" style={{ marginLeft: 'auto' }}>{kb(d.tamanho)} · {dia(d.atualizadoEm)}{d.origem ? ` · ${d.origem}` : ''}</span>
            </div>
          </li>
        ))}
      </ul>

      <Dialog header={doc.data?.titulo ?? 'Documento'} visible={aberto !== null} onHide={() => setAberto(null)} style={{ width: 'min(60rem, 96vw)' }} maximizable>
        {doc.isLoading && <p className="iv-muted">Carregando…</p>}
        {doc.data && (
          <>
            <div className="iv-row iv-wrap" style={{ gap: '0.4rem', alignItems: 'center', marginBottom: '0.6rem' }}>
              <Pill label={ROT_TIPO_DOC[doc.data.tipo]} />
              {doc.data.tags.map((t) => <Pill key={t} tone="muted" label={t} />)}
              <span style={{ flex: 1 }} />
              <Button label="Editar" icon="pi pi-pencil" size="small" outlined onClick={() => { abrirEdicao(doc.data.id, { titulo: doc.data.titulo, tipo: doc.data.tipo, tags: doc.data.tags, conteudo: doc.data.conteudo, origem: doc.data.origem }); setAberto(null); }} />
              <Button label="Apagar" icon="pi pi-trash" size="small" severity="danger" text onClick={() => { if (window.confirm('Apagar este documento?')) apagar.mutate(doc.data.id); }} />
            </div>
            <Leitor texto={doc.data.conteudo} />
          </>
        )}
      </Dialog>

      <Dialog header={edicao?.id ? 'Editar documento' : 'Novo documento'} visible={edicao !== null} onHide={() => setEdicao(null)} style={{ width: 'min(60rem, 96vw)' }}>
        {edicao && (
          <div className="iv-col" style={{ gap: '0.6rem' }}>
            <InputText value={edicao.doc.titulo} onChange={(e) => setEdicao({ ...edicao, doc: { ...edicao.doc, titulo: e.target.value } })} placeholder="Título" maxLength={200} aria-label="Título" />
            <div className="iv-row iv-wrap" style={{ gap: '0.6rem' }}>
              <Dropdown value={edicao.doc.tipo} onChange={(e) => setEdicao({ ...edicao, doc: { ...edicao.doc, tipo: e.value as TipoDocumento } })} aria-label="Tipo" options={Object.entries(ROT_TIPO_DOC).map(([value, label]) => ({ label, value }))} />
              <InputText value={edicao.tagsTxt} onChange={(e) => setEdicao({ ...edicao, tagsTxt: e.target.value })} placeholder="Etiquetas separadas por vírgula (waf, iam, pentest)" aria-label="Etiquetas" style={{ flex: 1, minWidth: '14rem' }} />
              <input ref={arquivo} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={(e) => void lerArquivo(e)} />
              <Button label="Carregar .md ou .txt" icon="pi pi-upload" size="small" outlined onClick={() => arquivo.current?.click()} />
            </div>
            <InputTextarea value={edicao.doc.conteudo} onChange={(e) => setEdicao({ ...edicao, doc: { ...edicao.doc, conteudo: e.target.value } })} rows={18} placeholder="Texto em Markdown" aria-label="Conteúdo" style={{ fontFamily: 'monospace' }} />
            {erro && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{erro}</StatusStrip>}
            <Button label="Salvar" icon="pi pi-check" onClick={() => salvar.mutate()} loading={salvar.isPending} disabled={!edicao.doc.titulo.trim()} />
          </div>
        )}
      </Dialog>
    </>
  );
}
