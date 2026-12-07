import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { BIB_ROTULOS } from '@seginfo/shared';
import { EmptyState, Kpi, Pill, StatusStrip } from '@/components/InfraKit';
import { PageHeader } from '@/components/ui/PageHeader';
import { useDebounce } from '@/hooks/useDebounce';
import { blocosMarkdown } from '@/services/seguranca';
import {
  BIB_ASSUNTOS, BIB_SISTEMAS, BIB_TIPOS, apagarAcervo, editarAcervo, editarLoteAcervo, enviarLoteAcervo, getAcervo, listarAcervo,
  partesTrecho, resumoAcervo, urlArquivoAcervo, type DocAcervo, type EdicaoAcervo, type ResultadoEnvio,
} from '@/services/acervo';

type Rotulos = Record<string, string>;
const ROT = BIB_ROTULOS as unknown as { sistema: Rotulos; assunto: Rotulos; tipo: Rotulos };
const opcoes = (chaves: readonly string[], rot: Rotulos) => chaves.map((c) => ({ label: rot[c] ?? c, value: c }));
const OP_SISTEMA = opcoes(BIB_SISTEMAS, ROT.sistema);
const OP_ASSUNTO = opcoes(BIB_ASSUNTOS, ROT.assunto);
const OP_TIPO = opcoes(BIB_TIPOS, ROT.tipo);
const tamanho = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const tomConf = (c: string) => (c === 'alta' ? 'ok' : c === 'media' ? 'warning' : 'danger') as 'ok' | 'warning' | 'danger';

function Visualizacao({ id, onFechar }: { id: string; onFechar: () => void }) {
  const doc = useQuery({ queryKey: ['acervo', id], queryFn: () => getAcervo(id) });
  const blocos = useMemo(() => blocosMarkdown(doc.data?.texto.slice(0, 200_000) ?? ''), [doc.data?.texto]);
  return (
    <Dialog visible onHide={onFechar} header={doc.data?.titulo ?? 'Documento'} style={{ width: 'min(900px, 96vw)' }} dismissableMask>
      {doc.isLoading && <p>Carregando…</p>}
      {doc.data && (
        <>
          <p style={{ opacity: 0.75, fontSize: '0.85rem' }}>{doc.data.nomeArquivo} · {tamanho(doc.data.tamanho)}{doc.data.caminho ? ` · ${doc.data.caminho}` : ''}</p>
          <div style={{ margin: '0.5rem 0' }}><Button size="small" icon="pi pi-download" label="Baixar original" onClick={() => { window.location.href = urlArquivoAcervo(id); }} /></div>
          {doc.data.extracao !== 'ok' && <StatusStrip tone="warn" icon="pi-exclamation-triangle">Não foi possível extrair texto deste arquivo ({doc.data.extracao}). Ele fica guardado e pode ser baixado, mas não entra na busca por conteúdo.</StatusStrip>}
          <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
            {blocos.map((b, i) => {
              if (b.tipo === 'titulo') return b.nivel === 1 ? <h2 key={i}>{b.texto}</h2> : b.nivel === 2 ? <h3 key={i}>{b.texto}</h3> : <h4 key={i}>{b.texto}</h4>;
              if (b.tipo === 'lista') return <ul key={i}>{b.itens.map((it, j) => <li key={j}>{it}</li>)}</ul>;
              if (b.tipo === 'codigo') return <pre key={i} style={{ overflowX: 'auto', fontSize: '0.82rem' }}>{b.texto}</pre>;
              return <p key={i}>{b.texto}</p>;
            })}
          </div>
        </>
      )}
    </Dialog>
  );
}

function Enviar({ onConcluido }: { onConcluido: () => void }) {
  const [feitos, setFeitos] = useState(0);
  const [total, setTotal] = useState(0);
  const [resultados, setResultados] = useState<ResultadoEnvio[]>([]);
  const [enviando, setEnviando] = useState(false);
  const arqRef = useRef<HTMLInputElement>(null);
  const pastaRef = useRef<HTMLInputElement>(null);

  async function enviar(lista: File[]) {
    if (!lista.length || enviando) return;
    setEnviando(true); setTotal(lista.length); setFeitos(0); setResultados([]);
    const r = await enviarLoteAcervo(lista, (n) => setFeitos(n));
    setResultados(r); setEnviando(false); onConcluido();
  }
  const aoEscolher = (e: ChangeEvent<HTMLInputElement>) => { void enviar(Array.from(e.target.files ?? [])); e.target.value = ''; };
  const aoSoltar = (e: DragEvent) => { e.preventDefault(); void enviar(Array.from(e.dataTransfer.files)); };
  const novos = resultados.filter((r) => r.estado === 'novo').length;
  const dups = resultados.filter((r) => r.estado === 'duplicado').length;
  const erros = resultados.filter((r) => r.estado === 'erro');

  return (
    <div onDragOver={(e) => e.preventDefault()} onDrop={aoSoltar} style={{ border: '2px dashed var(--surface-border, #bbb)', borderRadius: 8, padding: '1rem', marginBottom: '1rem', textAlign: 'center' }}>
      <p style={{ margin: '0 0 0.6rem' }}><i className="pi pi-upload" /> Solte aqui os arquivos (.md, .docx, .pdf, .txt, .csv, .json, .html) ou escolha:</p>
      <Button size="small" icon="pi pi-file" label="Arquivos" disabled={enviando} onClick={() => arqRef.current?.click()} style={{ marginRight: 8 }} />
      <Button size="small" outlined icon="pi pi-folder-open" label="Pasta inteira" disabled={enviando} onClick={() => pastaRef.current?.click()} />
      <input ref={arqRef} type="file" multiple hidden onChange={aoEscolher} />
      <input ref={pastaRef} type="file" hidden onChange={aoEscolher} {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} />
      {enviando && <p style={{ marginTop: 8 }}>Enviando {feitos} de {total}…</p>}
      {!enviando && resultados.length > 0 && (
        <div style={{ marginTop: 8, textAlign: 'left' }}>
          <StatusStrip tone={erros.length ? 'warn' : 'ok'} icon="pi-check">{novos} novos, {dups} já existiam (ignorados), {erros.length} com erro.</StatusStrip>
          {erros.slice(0, 10).map((r, i) => <div key={i} style={{ fontSize: '0.85rem' }}>{r.nome}: {r.erro}</div>)}
        </div>
      )}
    </div>
  );
}

export function BibliotecaDocumentos() {
  const qc = useQueryClient();
  const [buscaRaw, setBuscaRaw] = useState('');
  const q = useDebounce(buscaRaw, 350);
  const [sistema, setSistema] = useState<string | null>(null);
  const [assunto, setAssunto] = useState<string | null>(null);
  const [tipo, setTipo] = useState<string | null>(null);
  const [soRevisar, setSoRevisar] = useState(false);
  const [page, setPage] = useState(1);
  const [aberto, setAberto] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [lote, setLote] = useState<EdicaoAcervo>({});

  const filtros = { q: q || undefined, sistema: sistema ?? undefined, assunto: assunto ?? undefined, tipo: tipo ?? undefined, revisao: soRevisar ? ('a-revisar' as const) : undefined, page, limit: 30 };
  const resumo = useQuery({ queryKey: ['acervo', 'resumo'], queryFn: resumoAcervo });
  const lista = useQuery({ queryKey: ['acervo', 'lista', filtros], queryFn: () => listarAcervo(filtros), placeholderData: (p) => p });
  const refrescar = () => { void qc.invalidateQueries({ queryKey: ['acervo'] }); };

  const confirmar = useMutation({ mutationFn: (d: DocAcervo) => editarAcervo(d.id, { revisao: 'confirmado' }), onSuccess: refrescar });
  const trocar = useMutation({ mutationFn: (v: { id: string; dados: EdicaoAcervo }) => editarAcervo(v.id, v.dados), onSuccess: refrescar });
  const remover = useMutation({ mutationFn: apagarAcervo, onSuccess: refrescar });
  const aplicarLote = useMutation({
    mutationFn: () => editarLoteAcervo([...sel], { ...lote, ...(Object.keys(lote).length === 0 ? { revisao: 'confirmado' as const } : {}) }),
    onSuccess: () => { setSel(new Set()); setLote({}); refrescar(); },
  });

  const filtrar = (fn: () => void) => { fn(); setPage(1); };
  const itens = lista.data?.itens ?? [];
  const paginas = Math.max(1, Math.ceil((lista.data?.total ?? 0) / 30));
  const alternar = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div>
      <PageHeader title="Biblioteca de documentos" subtitle="Relatórios, achados, runbooks e decisões da Ether, com busca por assunto e palavra-chave." />
      <Enviar onConcluido={refrescar} />

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: '1rem' }}>
        <Kpi label="Documentos" value={resumo.data?.total ?? '–'} icon="pi-folder-open" />
        <Kpi label="A revisar" value={resumo.data?.aRevisar ?? '–'} tone="warning" icon="pi-eye" active={soRevisar} onClick={() => filtrar(() => setSoRevisar((v) => !v))} />
        <Kpi label="Sem texto extraído" value={resumo.data?.semTexto ?? '–'} icon="pi-file" hint="Guardados, mas fora da busca por conteúdo" />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: '1rem' }}>
        <span className="p-input-icon-left" style={{ flex: '1 1 260px' }}>
          <i className="pi pi-search" />
          <InputText value={buscaRaw} onChange={(e) => filtrar(() => setBuscaRaw(e.target.value))} placeholder="Buscar por palavra, assunto ou expressão…" style={{ width: '100%' }} />
        </span>
        <Dropdown value={sistema} options={OP_SISTEMA} onChange={(e) => filtrar(() => setSistema(e.value))} placeholder="Sistema" showClear />
        <Dropdown value={assunto} options={OP_ASSUNTO} onChange={(e) => filtrar(() => setAssunto(e.value))} placeholder="Assunto" showClear />
        <Dropdown value={tipo} options={OP_TIPO} onChange={(e) => filtrar(() => setTipo(e.value))} placeholder="Tipo" showClear />
      </div>

      {sel.size > 0 && (
        <StatusStrip tone="ok" icon="pi-check-square">
          {sel.size} selecionados.{' '}
          <Dropdown value={lote.sistema ?? null} options={OP_SISTEMA} onChange={(e) => setLote((l) => ({ ...l, sistema: e.value ?? undefined }))} placeholder="Sistema" showClear />{' '}
          <Dropdown value={lote.assunto ?? null} options={OP_ASSUNTO} onChange={(e) => setLote((l) => ({ ...l, assunto: e.value ?? undefined }))} placeholder="Assunto" showClear />{' '}
          <Dropdown value={lote.tipo ?? null} options={OP_TIPO} onChange={(e) => setLote((l) => ({ ...l, tipo: e.value ?? undefined }))} placeholder="Tipo" showClear />{' '}
          <Button size="small" label={Object.keys(lote).length ? 'Aplicar e confirmar' : 'Confirmar sugestões'} onClick={() => aplicarLote.mutate()} loading={aplicarLote.isPending} />
        </StatusStrip>
      )}

      {lista.isError && <StatusStrip tone="crit" icon="pi-times-circle">Não foi possível carregar a biblioteca.</StatusStrip>}
      {lista.data && itens.length === 0 && <EmptyState icon="pi-folder-open" title="Nenhum documento" text="Envie arquivos acima ou ajuste os filtros." />}

      {itens.map((d) => (
        <div key={d.id} style={{ display: 'flex', gap: 10, padding: '0.6rem 0', borderBottom: '1px solid var(--surface-border, #ddd)' }}>
          <input type="checkbox" checked={sel.has(d.id)} onChange={() => alternar(d.id)} aria-label={`Selecionar ${d.titulo}`} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <a href="#" onClick={(e) => { e.preventDefault(); setAberto(d.id); }} style={{ fontWeight: 600 }}>{d.titulo}</a>
            <div style={{ fontSize: '0.8rem', opacity: 0.7, overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.caminho || d.nomeArquivo} · {tamanho(d.tamanho)}{d.dataDocumento ? ` · ${d.dataDocumento}` : ''}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '4px 0' }}>
              <Pill label={ROT.sistema[d.sistema] ?? d.sistema} />
              <Pill label={ROT.assunto[d.assunto] ?? d.assunto} />
              <Pill label={ROT.tipo[d.tipo] ?? d.tipo} />
              {d.revisao === 'a-revisar' && <Pill label={`a revisar · confiança ${d.confianca}`} tone={tomConf(d.confianca)} />}
              {d.extracao !== 'ok' && <Pill label="sem texto" tone="warning" />}
            </div>
            {d.trecho && <div style={{ fontSize: '0.85rem' }}>{partesTrecho(d.trecho).map((p, i) => (p.destaque ? <mark key={i}>{p.texto}</mark> : <span key={i}>{p.texto}</span>))}</div>}
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
            {d.revisao === 'a-revisar' && <Button size="small" text icon="pi pi-check" tooltip="Confirmar classificação" onClick={() => confirmar.mutate(d)} />}
            <Dropdown value={d.sistema} options={OP_SISTEMA} onChange={(e) => trocar.mutate({ id: d.id, dados: { sistema: e.value, revisao: 'confirmado' } })} style={{ width: 130 }} />
            <Button size="small" text severity="danger" icon="pi pi-trash" tooltip="Apagar" onClick={() => { if (window.confirm(`Apagar "${d.titulo}"?`)) remover.mutate(d.id); }} />
          </div>
        </div>
      ))}

      {paginas > 1 && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: '1rem' }}>
          <Button size="small" outlined label="Anterior" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} />
          <span style={{ alignSelf: 'center' }}>{page} / {paginas} ({lista.data?.total} documentos)</span>
          <Button size="small" outlined label="Próxima" disabled={page >= paginas} onClick={() => setPage((p) => p + 1)} />
        </div>
      )}
      {aberto && <Visualizacao id={aberto} onFechar={() => setAberto(null)} />}
    </div>
  );
}
