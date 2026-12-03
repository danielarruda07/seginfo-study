import { useState } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { InputNumber } from 'primereact/inputnumber';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pill, StatusStrip, EmptyState } from '@/components/InfraKit';
import { ComoUsar } from '@/components/ComoUsar';
import { rodarTestesApi, type ResultadoApiTests, type Severidade } from '@/services/apiTests';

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
