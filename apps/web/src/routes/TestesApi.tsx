import { useState } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { InputNumber } from 'primereact/inputnumber';
import { Dropdown } from 'primereact/dropdown';
import { Panel } from 'primereact/panel';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pill, StatusStrip, EmptyState } from '@/components/InfraKit';
import { ComoUsar } from '@/components/ComoUsar';
import { rodarTestesApi, type ResultadoApiTests, type Severidade } from '@/services/apiTests';
import { rodarTestesEscrita, type ResultadoEscrita } from '@/services/apiTestsEscrita';

/** "role=admin" por linha → [{nome:'role',valor:'admin'}] */
function parseCampos(texto: string): { nome: string; valor: string }[] {
  return texto.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf('=');
    return i < 0 ? { nome: l, valor: '' } : { nome: l.slice(0, i).trim(), valor: l.slice(i + 1).trim() };
  }).filter((c) => c.nome);
}

const erroDe = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? 'Não foi possível rodar os testes.';

const TOM: Record<Severidade, 'danger' | 'warning' | 'info' | 'muted'> = {
  alta: 'danger', media: 'warning', baixa: 'info', info: 'muted',
};

export function TestesApi() {
  const [url, setUrl] = useState('');
  const [authNome, setAuthNome] = useState('Authorization');
  const [authValor, setAuthValor] = useState('');
  const [authBNome, setAuthBNome] = useState('Authorization');
  const [authBValor, setAuthBValor] = useState('');
  const [graphql, setGraphql] = useState(true);
  const [idor, setIdor] = useState(true);
  const [ratelimit, setRatelimit] = useState(true);
  const [rajada, setRajada] = useState<number>(10);
  const [jwt, setJwt] = useState(false);
  const [jwtToken, setJwtToken] = useState('');

  const [res, setRes] = useState<ResultadoApiTests | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodando, setRodando] = useState(false);

  // Testes de escrita (mutam dados) — opt-in explícito
  const [permitirEscrita, setPermitirEscrita] = useState(false);
  const [bflaOn, setBflaOn] = useState(true);
  const [bflaMetodo, setBflaMetodo] = useState('DELETE');
  const [bflaCorpo, setBflaCorpo] = useState('');
  const [maOn, setMaOn] = useState(true);
  const [maMetodo, setMaMetodo] = useState('PATCH');
  const [maCorpoBase, setMaCorpoBase] = useState('{\n  "nome": "teste"\n}');
  const [maCampos, setMaCampos] = useState('role=admin\nisAdmin=true');
  const [resEscrita, setResEscrita] = useState<ResultadoEscrita | null>(null);
  const [erroEscrita, setErroEscrita] = useState<string | null>(null);
  const [rodandoEscrita, setRodandoEscrita] = useState(false);

  async function rodarEscrita() {
    if (!url.trim()) { setErroEscrita('Informe a URL do endpoint de escrita.'); return; }
    if (!bflaOn && !maOn) { setErroEscrita('Escolha ao menos um teste de escrita.'); return; }
    setErroEscrita(null); setRodandoEscrita(true); setResEscrita(null);
    try {
      const r = await rodarTestesEscrita({
        url,
        auth: authValor.trim() ? { nome: authNome.trim() || 'Authorization', valor: authValor.trim() } : undefined,
        bfla: bflaOn ? { metodo: bflaMetodo, corpo: bflaCorpo.trim() || undefined } : undefined,
        massAssignment: maOn ? { metodo: maMetodo, corpoBase: maCorpoBase, campos: parseCampos(maCampos) } : undefined,
      });
      setResEscrita(r);
    } catch (e) {
      setErroEscrita(erroDe(e));
    } finally {
      setRodandoEscrita(false);
    }
  }

  async function rodar() {
    if (!jwt && !url.trim()) { setErro('Informe uma URL http/https (ou marque só a análise de JWT).'); return; }
    if (!graphql && !idor && !ratelimit && !jwt) { setErro('Escolha ao menos um teste.'); return; }
    if ((graphql || idor || ratelimit) && !url.trim()) { setErro('Os testes de GraphQL/IDOR/rate-limit precisam de uma URL.'); return; }
    setErro(null); setRodando(true); setRes(null);
    try {
      const r = await rodarTestesApi({
        url: url.trim() || 'https://exemplo.invalid/jwt', // JWT é local; a URL só importa para os testes de rede
        auth: authValor.trim() ? { nome: authNome.trim() || 'Authorization', valor: authValor.trim() } : undefined,
        authB: authBValor.trim() ? { nome: authBNome.trim() || 'Authorization', valor: authBValor.trim() } : undefined,
        graphql: graphql && !!url.trim(), idor: idor && !!url.trim(), ratelimit: ratelimit && !!url.trim(),
        jwt, jwtToken: jwtToken.trim() || undefined, rajada,
      });
      setRes(r);
    } catch (e) {
      setErro(erroDe(e));
    } finally {
      setRodando(false);
    }
  }

  return (
    <div>
      <PageHeader title="Testes de API"
        subtitle="Checagens de API que precisam de credencial e que o Scanner não faz: introspecção de GraphQL, IDOR/BOLA (troca de id e dois tokens A vs B), análise de JWT e rate limiting medido. Só leitura, a partir do servidor." />

      <StatusStrip tone="warn" icon="pi-exclamation-triangle">
        Testes ativos disparam requisições reais ao alvo (só leitura/GET): o IDOR troca o id e o BOLA tenta ler o objeto de A com o token de B. A análise de JWT é 100% local (não envia nada). Use apenas contra alvos que você tem autorização para testar. Os achados são "a confirmar" — reproduza à mão.
      </StatusStrip>

      <Panel header="Como executar (passo a passo)" toggleable collapsed className="iv-mt">
        <ol style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <li><strong>URL</strong>: cole o endpoint (ex.: <code>https://api.exemplo.com/v1/recurso/123</code> para IDOR, <code>/graphql</code> para introspecção).</li>
          <li><strong>Usuário A</strong>: preencha o cabeçalho de login (ex.: <code>Authorization</code> = <code>Bearer eyJ…</code>). É a credencial principal.</li>
          <li><strong>Usuário B</strong> (opcional): token de OUTRO usuário — habilita o <strong>BOLA A vs B</strong> (lê o objeto de A com o token de B).</li>
          <li><strong>Analisar JWT</strong>: marque e cole o token (ou use o de A) — análise 100% local, nada é enviado.</li>
          <li><strong>Rate limiting</strong>: comece com rajada baixa (10) e aumente devagar; num WAF, o bloqueio pode vir como 429 <em>ou</em> 403.</li>
          <li>Clique em <strong>Rodar testes</strong> e leia os achados (severidade + mitigação). São indícios — confirme à mão.</li>
          <li><strong>Testes de escrita</strong> (BFLA / mass assignment): MUTAM dados. Só marque “permitir escrita” em QA/homologação autorizado e use objeto descartável.</li>
        </ol>
        <p className="in-muted-p" style={{ margin: '0.5rem 0 0' }}>
          Roda no servidor (sai pelo IP do homelab). Guia completa no “Como usar” ao final da página.
        </p>
      </Panel>

      <section className="iv-card iv-mt">
        <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <InputText value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.exemplo.com/recurso/123 ou /graphql"
            onKeyDown={(e) => { if (e.key === 'Enter') void rodar(); }} style={{ flex: 1, minWidth: 260 }} aria-label="URL" />
          <Button label="Rodar testes" icon="pi pi-play" loading={rodando} onClick={() => void rodar()} />
        </div>

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Usuário A — autenticação (opcional, para testar atrás do login)</label>
        <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
          <InputText value={authNome} onChange={(e) => setAuthNome(e.target.value)} placeholder="Cabeçalho (ex.: Authorization, Cookie, X-API-Key)" style={{ flex: 1, minWidth: 180 }} aria-label="Nome do cabeçalho de auth A" />
          <InputText value={authValor} onChange={(e) => setAuthValor(e.target.value)} placeholder="Valor (ex.: Bearer eyJ…)" style={{ flex: 2, minWidth: 220 }} aria-label="Valor do cabeçalho de auth A" />
        </div>

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Usuário B — segundo token (opcional, para BOLA A vs B)</label>
        <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
          <InputText value={authBNome} onChange={(e) => setAuthBNome(e.target.value)} placeholder="Cabeçalho do usuário B" style={{ flex: 1, minWidth: 180 }} aria-label="Nome do cabeçalho de auth B" />
          <InputText value={authBValor} onChange={(e) => setAuthBValor(e.target.value)} placeholder="Token de OUTRO usuário — tenta ler o objeto de A" style={{ flex: 2, minWidth: 220 }} aria-label="Valor do cabeçalho de auth B" />
        </div>

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Testes</label>
        <div className="iv-row iv-wrap" style={{ gap: '1rem', alignItems: 'center' }}>
          <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <Checkbox checked={graphql} onChange={(e) => setGraphql(!!e.checked)} inputId="t-gql" />
            <span>Introspecção GraphQL</span>
          </label>
          <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <Checkbox checked={idor} onChange={(e) => setIdor(!!e.checked)} inputId="t-idor" />
            <span>IDOR/BOLA (troca de id + 2 tokens)</span>
          </label>
          <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <Checkbox checked={ratelimit} onChange={(e) => setRatelimit(!!e.checked)} inputId="t-rl" />
            <span>Rate limiting</span>
          </label>
          <span className="iv-row" style={{ gap: '0.3rem', alignItems: 'center' }}>
            <span className="in-muted-p">rajada</span>
            <InputNumber value={rajada} onValueChange={(e) => setRajada(e.value ?? 10)} min={1} max={30} showButtons
              inputStyle={{ width: 64 }} disabled={!ratelimit} aria-label="Tamanho da rajada" />
          </span>
          <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
            <Checkbox checked={jwt} onChange={(e) => setJwt(!!e.checked)} inputId="t-jwt" />
            <span>Analisar JWT (local)</span>
          </label>
        </div>

        {jwt && (
          <>
            <label className="iv-section-label iv-mt" style={{ display: 'block' }}>JWT a analisar (fica no servidor só durante a análise; nada é enviado ao alvo)</label>
            <InputTextarea value={jwtToken} onChange={(e) => setJwtToken(e.target.value)} rows={2}
              placeholder="Cole o token eyJhbGciOi… (ou deixe vazio para usar o token do usuário A)" style={{ width: '100%', fontFamily: 'monospace' }} aria-label="JWT a analisar" />
          </>
        )}
      </section>

      {erro && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erro}</StatusStrip>}

      <section className="iv-card iv-mt">
        <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
          <Checkbox checked={permitirEscrita} onChange={(e) => setPermitirEscrita(!!e.checked)} inputId="t-escrita" />
          <strong>Testes de escrita (BFLA e mass assignment) — MUTAM dados</strong>
        </label>
        <p className="in-muted-p" style={{ margin: '0.3rem 0 0' }}>
          Desligado por padrão. Estes testes enviam PUT/PATCH/DELETE/POST reais e podem alterar ou apagar dados.
          Use só em ambiente de QA/homologação que você tem autorização para testar. A autenticação é a do usuário A, acima.
        </p>

        {permitirEscrita && (
          <>
            <StatusStrip tone="crit" icon="pi-exclamation-triangle">
              Atenção: ao rodar, requisições de escrita REAIS são disparadas contra a URL acima. Confirme que é um ambiente descartável/autorizado.
            </StatusStrip>

            <label className="iv-row iv-mt" style={{ gap: '0.4rem', alignItems: 'center' }}>
              <Checkbox checked={bflaOn} onChange={(e) => setBflaOn(!!e.checked)} inputId="t-bfla" />
              <span><strong>BFLA</strong> — chama um método sensível direto e vê se exige privilégio</span>
            </label>
            {bflaOn && (
              <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'flex-start', marginTop: '0.3rem' }}>
                <Dropdown value={bflaMetodo} onChange={(e) => setBflaMetodo(e.value)} options={['POST', 'PUT', 'PATCH', 'DELETE']} aria-label="Método BFLA" style={{ width: 120 }} />
                <InputTextarea value={bflaCorpo} onChange={(e) => setBflaCorpo(e.target.value)} rows={2} placeholder="Corpo opcional (JSON), se o método precisar" style={{ flex: 1, minWidth: 220, fontFamily: 'monospace' }} aria-label="Corpo BFLA" />
              </div>
            )}

            <label className="iv-row iv-mt" style={{ gap: '0.4rem', alignItems: 'center' }}>
              <Checkbox checked={maOn} onChange={(e) => setMaOn(!!e.checked)} inputId="t-ma" />
              <span><strong>Mass assignment</strong> — injeta campos privilegiados e vê se foram aceitos</span>
            </label>
            {maOn && (
              <div style={{ marginTop: '0.3rem' }}>
                <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
                  <Dropdown value={maMetodo} onChange={(e) => setMaMetodo(e.value)} options={['POST', 'PUT', 'PATCH']} aria-label="Método mass assignment" style={{ width: 120 }} />
                  <span className="in-muted-p">método de escrita do recurso</span>
                </div>
                <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'stretch', marginTop: '0.4rem' }}>
                  <div style={{ flex: 2, minWidth: 220 }}>
                    <label className="iv-section-label" style={{ display: 'block' }}>Corpo base (JSON legítimo)</label>
                    <InputTextarea value={maCorpoBase} onChange={(e) => setMaCorpoBase(e.target.value)} rows={4} style={{ width: '100%', fontFamily: 'monospace' }} aria-label="Corpo base" />
                  </div>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <label className="iv-section-label" style={{ display: 'block' }}>Campos a injetar (nome=valor por linha)</label>
                    <InputTextarea value={maCampos} onChange={(e) => setMaCampos(e.target.value)} rows={4} style={{ width: '100%', fontFamily: 'monospace' }} aria-label="Campos a injetar" />
                  </div>
                </div>
              </div>
            )}

            <div className="iv-mt">
              <Button label="Rodar testes de escrita" icon="pi pi-exclamation-triangle" severity="danger" loading={rodandoEscrita} onClick={() => void rodarEscrita()} />
            </div>
          </>
        )}
      </section>

      {erroEscrita && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erroEscrita}</StatusStrip>}

      {resEscrita && (
        <section className="iv-card iv-mt" aria-label="Resultado dos testes de escrita">
          <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Pill tone="danger" label="Escrita" />
            <Pill tone={resEscrita.escopo === 'interno' ? 'warning' : resEscrita.escopo === 'externo' ? 'info' : 'muted'}
              label={`Escopo: ${resEscrita.escopo}${resEscrita.ipResolvido ? ` (${resEscrita.ipResolvido})` : ''}`} />
            {resEscrita.executados.map((t) => <Pill key={t} tone="muted" label={t} />)}
          </div>

          <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Achados</label>
          {resEscrita.achados.length === 0 ? (
            <EmptyState icon="pi-check-circle" title="Nada acendeu" text="Nenhum sinal nos testes de escrita." />
          ) : (
            <ul className="iv-lista-limpa" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {resEscrita.achados.map((a) => (
                <li key={a.id} className="iv-card" style={{ padding: '0.75rem' }}>
                  <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
                    <Pill tone={TOM[a.severidade]} label={a.severidade} />
                    <strong>{a.titulo}</strong>
                  </div>
                  <p style={{ margin: '0.4rem 0 0' }}>{a.detalhe}</p>
                  {a.recomendacao && <p className="in-muted-p" style={{ margin: '0.25rem 0 0' }}><strong>Mitigação:</strong> {a.recomendacao}</p>}
                </li>
              ))}
            </ul>
          )}

          {resEscrita.respostas.length > 0 && (
            <>
              <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Respostas (evidência)</label>
              {resEscrita.respostas.map((r, i) => (
                <div key={i} className="iv-card" style={{ padding: '0.6rem', marginTop: '0.4rem' }}>
                  <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
                    <Pill tone="muted" label={`${r.teste} · ${r.metodo}`} />
                    <Pill tone={r.status >= 200 && r.status < 300 ? 'danger' : 'info'} label={`HTTP ${r.status}`} />
                  </div>
                  {r.trecho && <pre style={{ margin: '0.3rem 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.85em' }}>{r.trecho}</pre>}
                </div>
              ))}
            </>
          )}
        </section>
      )}

      {res && (
        <section className="iv-card iv-mt" aria-label="Resultado">
          <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Pill tone={res.autenticado ? 'info' : 'muted'} label={res.autenticado ? 'Autenticado' : 'Sem credencial'} />
            <Pill tone={res.escopo === 'interno' ? 'warning' : res.escopo === 'externo' ? 'info' : 'muted'}
              label={`Escopo: ${res.escopo}${res.ipResolvido ? ` (${res.ipResolvido})` : ''}`} />
            {res.executados.map((t) => <Pill key={t} tone="muted" label={t} />)}
          </div>

          <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Achados</label>
          {res.achados.length === 0 ? (
            <EmptyState icon="pi-check-circle" title="Nada suspeito" text="Os testes executados não acenderam nenhum sinal. Lembre que é um indício, não garantia." />
          ) : (
            <ul className="iv-lista-limpa" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {res.achados.map((a) => (
                <li key={a.id} className="iv-card" style={{ padding: '0.75rem' }}>
                  <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
                    <Pill tone={TOM[a.severidade]} label={a.severidade} />
                    <strong>{a.titulo}</strong>
                  </div>
                  <p style={{ margin: '0.4rem 0 0' }}>{a.detalhe}</p>
                  {a.recomendacao && <p className="in-muted-p" style={{ margin: '0.25rem 0 0' }}><strong>Mitigação:</strong> {a.recomendacao}</p>}
                </li>
              ))}
            </ul>
          )}

          {res.jwt?.decodificou && (
            <>
              <label className="iv-section-label iv-mt" style={{ display: 'block' }}>JWT decodificado {res.jwt.expiraEm && <span className="in-muted-p">· expira em {res.jwt.expiraEm}</span>}</label>
              <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'stretch' }}>
                <div className="iv-card" style={{ padding: '0.6rem', flex: 1, minWidth: 240 }}>
                  <strong>header</strong>
                  <pre style={{ margin: '0.3rem 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.85em' }}>{JSON.stringify(res.jwt.header, null, 2)}</pre>
                </div>
                <div className="iv-card" style={{ padding: '0.6rem', flex: 2, minWidth: 240 }}>
                  <strong>payload</strong>
                  <pre style={{ margin: '0.3rem 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.85em' }}>{JSON.stringify(res.jwt.payload, null, 2)}</pre>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      <ComoUsar rota="/testes-api" />
    </div>
  );
}
