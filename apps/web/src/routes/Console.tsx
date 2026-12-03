import { useMemo, useState } from 'react';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pill, StatusStrip, EmptyState } from '@/components/InfraKit';
import { ComoUsar } from '@/components/ComoUsar';
import {
  METODOS, enviarRequisicao, listarSalvos, salvar, removerSalvo, formatarCorpo, ehJson,
  type Metodo, type HeaderKV, type RespostaConsole, type ItemSalvo,
} from '@/services/console';

const erroDe = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? 'Não foi possível enviar a requisição.';

function tomStatus(status: number): 'ok' | 'info' | 'warning' | 'danger' {
  if (status >= 200 && status < 300) return 'ok';
  if (status >= 300 && status < 400) return 'info';
  if (status >= 400 && status < 500) return 'warning';
  return 'danger';
}

const semCorpo = (m: Metodo) => m === 'GET' || m === 'HEAD';

export function Console() {
  const [metodo, setMetodo] = useState<Metodo>('GET');
  const [url, setUrl] = useState('');
  const [headers, setHeaders] = useState<HeaderKV[]>([{ nome: '', valor: '' }]);
  const [bearer, setBearer] = useState('');
  const [corpo, setCorpo] = useState('');
  const [seguirRedirect, setSeguirRedirect] = useState(false);

  const [resp, setResp] = useState<RespostaConsole | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [salvos, setSalvos] = useState<ItemSalvo[]>(() => listarSalvos());

  const corpoFmt = useMemo(() => (resp ? formatarCorpo(resp.corpo, resp.contentType) : ''), [resp]);

  function setHeader(i: number, campo: keyof HeaderKV, v: string) {
    setHeaders((hs) => hs.map((h, n) => (n === i ? { ...h, [campo]: v } : h)));
  }
  const addHeader = () => setHeaders((hs) => [...hs, { nome: '', valor: '' }]);
  const delHeader = (i: number) => setHeaders((hs) => (hs.length === 1 ? [{ nome: '', valor: '' }] : hs.filter((_, n) => n !== i)));

  function montarHeaders(): HeaderKV[] {
    const hs = headers.filter((h) => h.nome.trim());
    if (bearer.trim() && !hs.some((h) => h.nome.toLowerCase() === 'authorization')) {
      hs.push({ nome: 'Authorization', valor: `Bearer ${bearer.trim()}` });
    }
    return hs;
  }

  async function enviar() {
    if (!url.trim()) { setErro('Informe uma URL http/https.'); return; }
    setErro(null); setEnviando(true); setResp(null);
    try {
      const r = await enviarRequisicao({ metodo, url, headers: montarHeaders(), corpo, seguirRedirect });
      setResp(r);
    } catch (e) {
      setErro(erroDe(e));
    } finally {
      setEnviando(false);
    }
  }

  function salvarAtual() {
    const nome = window.prompt('Nome para salvar esta requisição:', `${metodo} ${url}`);
    if (nome === null) return;
    setSalvos(salvar(nome, { metodo, url, headers: montarHeaders(), corpo, seguirRedirect }));
  }

  function carregar(i: ItemSalvo) {
    setMetodo(i.metodo); setUrl(i.url);
    setHeaders(i.headers.length ? i.headers : [{ nome: '', valor: '' }]);
    setCorpo(i.corpo); setSeguirRedirect(i.seguirRedirect); setBearer('');
    setResp(null); setErro(null);
  }

  return (
    <div>
      <PageHeader title="Console de requisições"
        subtitle="Monte a requisição à mão — método, cabeçalhos, corpo e token — dispare pelo servidor e inspecione a resposta. É o Repeater/Postman da plataforma, para testar endpoints e APIs seus ou autorizados." />

      <StatusStrip tone="warn" icon="pi-info-circle">
        Roda a partir do servidor do homelab (atrás do Cloudflare Access): alcança APIs externas e internas. Use só contra alvos que você tem autorização para testar.
      </StatusStrip>

      <section className="iv-card iv-mt">
        <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <Dropdown value={metodo} options={METODOS as unknown as string[]} onChange={(e) => setMetodo(e.value)} aria-label="Método HTTP" style={{ minWidth: 120 }} />
          <InputText value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.exemplo.com/recurso"
            onKeyDown={(e) => { if (e.key === 'Enter') void enviar(); }} style={{ flex: 1, minWidth: 240 }} aria-label="URL" />
          <Button label="Enviar" icon="pi pi-send" loading={enviando} onClick={() => void enviar()} />
        </div>

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Autenticação rápida (Bearer)</label>
        <InputText value={bearer} onChange={(e) => setBearer(e.target.value)} placeholder="cole um token — vira o header Authorization: Bearer …"
          className="iv-w100" aria-label="Token Bearer" />

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Cabeçalhos</label>
        {headers.map((h, i) => (
          <div key={i} className="iv-row" style={{ gap: '0.4rem', marginBottom: '0.35rem' }}>
            <InputText value={h.nome} onChange={(e) => setHeader(i, 'nome', e.target.value)} placeholder="Nome (ex.: Content-Type)" style={{ flex: 1 }} aria-label={`Nome do cabeçalho ${i + 1}`} />
            <InputText value={h.valor} onChange={(e) => setHeader(i, 'valor', e.target.value)} placeholder="Valor" style={{ flex: 2 }} aria-label={`Valor do cabeçalho ${i + 1}`} />
            <Button icon="pi pi-times" text severity="danger" aria-label="Remover cabeçalho" onClick={() => delHeader(i)} />
          </div>
        ))}
        <Button label="Adicionar cabeçalho" icon="pi pi-plus" text size="small" onClick={addHeader} />

        {!semCorpo(metodo) && (
          <>
            <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Corpo</label>
            <InputTextarea value={corpo} onChange={(e) => setCorpo(e.target.value)} rows={6} className="iv-w100"
              placeholder='{"exemplo": "corpo da requisição"}' aria-label="Corpo da requisição" />
          </>
        )}

        <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.75rem', alignItems: 'center' }}>
          <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <Checkbox checked={seguirRedirect} onChange={(e) => setSeguirRedirect(!!e.checked)} inputId="segue" />
            <span>Seguir redirecionamentos</span>
          </label>
          <Button label="Salvar na coleção" icon="pi pi-bookmark" text size="small" onClick={salvarAtual} disabled={!url.trim()} style={{ marginLeft: 'auto' }} />
        </div>
      </section>

      {erro && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erro}</StatusStrip>}

      {resp && (
        <section className="iv-card iv-mt" aria-label="Resposta">
          <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Pill tone={tomStatus(resp.status)} label={`HTTP ${resp.status} ${resp.statusText}`} />
            <Pill tone="muted" label={`${resp.tempoMs} ms`} />
            <Pill tone="muted" label={`${(resp.tamanhoBytes / 1024).toFixed(1)} KB`} />
            <Pill tone={resp.escopo === 'interno' ? 'warning' : resp.escopo === 'externo' ? 'info' : 'muted'}
              label={`Escopo: ${resp.escopo}${resp.ipResolvido ? ` (${resp.ipResolvido})` : ''}`} />
            {resp.contentType && <Pill tone="muted" label={resp.contentType.split(';')[0]} />}
          </div>

          {resp.ignorados.length > 0 && (
            <StatusStrip tone="warn" icon="pi-info-circle">Cabeçalhos ignorados (reservados pelo navegador/servidor): {resp.ignorados.join(', ')}.</StatusStrip>
          )}
          {resp.redirects.length > 0 && (
            <p className="in-muted-p">Redirecionou → {resp.redirects.map((r) => `${r.status} ${r.para}`).join(' · ')} (marque "Seguir redirecionamentos" para acompanhar).</p>
          )}

          <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Cabeçalhos da resposta</label>
          <div className="iv-tabela-wrap" style={{ maxHeight: '12rem' }}>
            <table className="iv-tabela" style={{ width: '100%' }}>
              <tbody>
                {resp.headers.map((h, i) => (
                  <tr key={i}><td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{h.nome}</td><td style={{ overflowWrap: 'anywhere' }}>{h.valor}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="iv-section-label iv-mt" style={{ display: 'block' }}>
            Corpo da resposta {ehJson(resp.contentType) && <span className="in-muted-p">(JSON formatado)</span>}
          </label>
          <pre className="iv-pre" style={{ maxHeight: '28rem', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{corpoFmt || '(corpo vazio)'}</pre>
          {resp.truncado && <p className="in-muted-p">Resposta truncada em 512 KB.</p>}
        </section>
      )}

      <section className="iv-card iv-mt" aria-labelledby="col">
        <h3 id="col" className="iv-section-label">Coleção salva</h3>
        {salvos.length === 0 ? (
          <EmptyState icon="pi-bookmark" title="Nada salvo ainda" text='Monte uma requisição e clique em "Salvar na coleção". Fica no seu navegador.' />
        ) : (
          <ul className="iv-lista-limpa" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
            {salvos.map((i) => (
              <li key={i.id} className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
                <Pill tone="muted" label={i.metodo} />
                <button type="button" className="iv-linkbtn" onClick={() => carregar(i)} style={{ textAlign: 'left', flex: 1, overflowWrap: 'anywhere' }}>
                  <strong>{i.nome}</strong>{i.nome !== i.url && <span className="in-muted-p"> · {i.url}</span>}
                </button>
                <Button icon="pi pi-trash" text size="small" severity="danger" aria-label={`Remover ${i.nome}`} onClick={() => setSalvos(removerSalvo(i.id))} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <ComoUsar rota="/console" />
    </div>
  );
}
