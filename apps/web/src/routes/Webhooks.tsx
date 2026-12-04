import { useState } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { Panel } from 'primereact/panel';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pill, StatusStrip, EmptyState } from '@/components/InfraKit';
import { ComoUsar } from '@/components/ComoUsar';
import { rodarTestesWebhook, type ResultadoWebhook } from '@/services/webhookTests';
import type { Severidade } from '@/services/apiTests';

const erroDe = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? 'Não foi possível rodar os testes.';

const TOM: Record<Severidade, 'danger' | 'warning' | 'info' | 'muted'> = {
  alta: 'danger', media: 'warning', baixa: 'info', info: 'muted',
};

/** "Nome: valor" por linha → [{nome,valor}] */
function parseHeaders(texto: string): { nome: string; valor: string }[] {
  return texto.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf(':');
    return i < 0 ? { nome: l, valor: '' } : { nome: l.slice(0, i).trim(), valor: l.slice(i + 1).trim() };
  }).filter((h) => h.nome);
}

function Achados({ res }: { res: ResultadoWebhook }) {
  return (
    <section className="iv-card iv-mt" aria-label="Resultado">
      <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
        {res.executados.map((t) => <Pill key={t} tone="muted" label={t} />)}
        {res.escopo !== 'local' && (
          <Pill tone={res.escopo === 'interno' ? 'warning' : res.escopo === 'externo' ? 'info' : 'muted'}
            label={`Escopo: ${res.escopo}${res.ipResolvido ? ` (${res.ipResolvido})` : ''}`} />
        )}
      </div>
      <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Achados</label>
      {res.achados.length === 0 ? (
        <EmptyState icon="pi-check-circle" title="Nada acendeu" text="Nenhum sinal nos testes." />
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
    </section>
  );
}

export function Webhooks() {
  // Saída (análise pura)
  const [sUrl, setSUrl] = useState('');
  const [sHeaders, setSHeaders] = useState('');
  const [sCorpo, setSCorpo] = useState('');
  const [resSaida, setResSaida] = useState<ResultadoWebhook | null>(null);
  const [erroSaida, setErroSaida] = useState<string | null>(null);
  const [rodandoSaida, setRodandoSaida] = useState(false);

  // Entrada (ativa, gated)
  const [permitir, setPermitir] = useState(false);
  const [eUrl, setEUrl] = useState('');
  const [eCorpo, setECorpo] = useState('{\n  "evento": "teste"\n}');
  const [eAuthNome, setEAuthNome] = useState('Authorization');
  const [eAuthValor, setEAuthValor] = useState('');
  const [eSigNome, setESigNome] = useState('X-Signature');
  const [eSigValor, setESigValor] = useState('');
  const [resEntrada, setResEntrada] = useState<ResultadoWebhook | null>(null);
  const [erroEntrada, setErroEntrada] = useState<string | null>(null);
  const [rodandoEntrada, setRodandoEntrada] = useState(false);

  async function analisarSaida() {
    if (!sUrl.trim()) { setErroSaida('Informe a URL de destino do webhook.'); return; }
    setErroSaida(null); setRodandoSaida(true); setResSaida(null);
    try {
      const r = await rodarTestesWebhook({ saida: { url: sUrl.trim(), headers: parseHeaders(sHeaders), corpo: sCorpo } });
      setResSaida(r);
    } catch (e) { setErroSaida(erroDe(e)); } finally { setRodandoSaida(false); }
  }

  async function rodarEntrada() {
    if (!eUrl.trim()) { setErroEntrada('Informe a URL do endpoint que recebe o webhook.'); return; }
    setErroEntrada(null); setRodandoEntrada(true); setResEntrada(null);
    try {
      const r = await rodarTestesWebhook({
        entrada: {
          url: eUrl.trim(), corpo: eCorpo,
          auth: eAuthValor.trim() ? { nome: eAuthNome.trim() || 'Authorization', valor: eAuthValor.trim() } : undefined,
          cabecalhoAssinatura: eSigValor.trim() ? { nome: eSigNome.trim() || 'X-Signature', valor: eSigValor.trim() } : undefined,
        },
      });
      setResEntrada(r);
    } catch (e) { setErroEntrada(erroDe(e)); } finally { setRodandoEntrada(false); }
  }

  return (
    <div>
      <PageHeader title="Testes de webhook"
        subtitle="Dois sentidos: analisar um webhook de SAÍDA (segredo na URL, destino interno/SSRF, falta de assinatura, dado sensível) e testar um endpoint de ENTRADA (aceita sem assinatura? com assinatura errada? replay?)." />

      <Panel header="Como executar (passo a passo)" toggleable collapsed className="iv-mt">
        <ol style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <li><strong>Saída</strong> (a app dispara): cole a URL de destino, os cabeçalhos (<code>Nome: valor</code> por linha) e o corpo; clique em <strong>Analisar saída</strong>. É análise local — nada é enviado.</li>
          <li>Leia os achados de saída: segredo na URL, destino interno/metadata (SSRF), HTTP sem TLS, falta de assinatura HMAC, dado sensível no corpo.</li>
          <li><strong>Entrada</strong> (a app recebe): marque <strong>permitir</strong> — isso envia eventos REAIS ao receptor. Use só em QA/homologação autorizado.</li>
          <li>Informe a URL do receptor e o corpo do evento; a ferramenta manda sem assinatura, com assinatura errada e replay.</li>
          <li>Para o <strong>replay</strong>: forneça o cabeçalho de assinatura com um valor VÁLIDO (assinatura real capturada de um evento).</li>
        </ol>
        <p className="in-muted-p" style={{ margin: '0.5rem 0 0' }}>
          Saída não faz rede; entrada é ativa (sai pelo IP do homelab). Guia completa no “Como usar” ao final da página.
        </p>
      </Panel>

      <section className="iv-card iv-mt">
        <label className="iv-section-label" style={{ display: 'block' }}>Saída — a app dispara (análise, não envia nada)</label>
        <p className="in-muted-p" style={{ margin: '0 0 0.5rem' }}>Cole o destino, cabeçalhos e corpo de um webhook que a aplicação envia. A análise é local — nenhuma requisição é feita.</p>
        <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <InputText value={sUrl} onChange={(e) => setSUrl(e.target.value)} placeholder="https://destino.exemplo.com/webhook?token=…" style={{ flex: 1, minWidth: 260 }} aria-label="URL de destino" />
          <Button label="Analisar saída" icon="pi pi-search" loading={rodandoSaida} onClick={() => void analisarSaida()} />
        </div>
        <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'stretch', marginTop: '0.4rem' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label className="iv-section-label" style={{ display: 'block' }}>Cabeçalhos (Nome: valor por linha)</label>
            <InputTextarea value={sHeaders} onChange={(e) => setSHeaders(e.target.value)} rows={4} placeholder={'X-Signature: sha256=…\nContent-Type: application/json'} style={{ width: '100%', fontFamily: 'monospace' }} aria-label="Cabeçalhos de saída" />
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label className="iv-section-label" style={{ display: 'block' }}>Corpo</label>
            <InputTextarea value={sCorpo} onChange={(e) => setSCorpo(e.target.value)} rows={4} placeholder='{"evento":"pagamento","id":123}' style={{ width: '100%', fontFamily: 'monospace' }} aria-label="Corpo de saída" />
          </div>
        </div>
      </section>

      {erroSaida && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erroSaida}</StatusStrip>}
      {resSaida && <Achados res={resSaida} />}

      <section className="iv-card iv-mt">
        <label className="iv-row" style={{ gap: '0.4rem', alignItems: 'center' }}>
          <Checkbox checked={permitir} onChange={(e) => setPermitir(!!e.checked)} inputId="wh-permitir" />
          <strong>Entrada — a app recebe (testes ATIVOS, disparam eventos reais)</strong>
        </label>
        <p className="in-muted-p" style={{ margin: '0.3rem 0 0' }}>
          Desligado por padrão. Envia payloads reais ao endpoint receptor (sem assinatura, com assinatura errada, replay), o que dispara o processamento do evento. Use só em QA/homologação autorizado.
        </p>

        {permitir && (
          <>
            <StatusStrip tone="crit" icon="pi-exclamation-triangle">
              Atenção: ao rodar, eventos de webhook REAIS são entregues ao endpoint abaixo e podem ser processados (criar/alterar dados). Confirme que é ambiente descartável/autorizado.
            </StatusStrip>
            <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.5rem', alignItems: 'center' }}>
              <InputText value={eUrl} onChange={(e) => setEUrl(e.target.value)} placeholder="https://alvo.exemplo.com/webhooks/stripe" style={{ flex: 1, minWidth: 260 }} aria-label="URL de entrada" />
              <Button label="Rodar testes de entrada" icon="pi pi-exclamation-triangle" severity="danger" loading={rodandoEntrada} onClick={() => void rodarEntrada()} />
            </div>
            <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Corpo do evento (payload)</label>
            <InputTextarea value={eCorpo} onChange={(e) => setECorpo(e.target.value)} rows={3} style={{ width: '100%', fontFamily: 'monospace' }} aria-label="Corpo do evento" />
            <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Autenticação (opcional)</label>
            <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
              <InputText value={eAuthNome} onChange={(e) => setEAuthNome(e.target.value)} placeholder="Cabeçalho" style={{ flex: 1, minWidth: 160 }} aria-label="Nome do cabeçalho de auth" />
              <InputText value={eAuthValor} onChange={(e) => setEAuthValor(e.target.value)} placeholder="Valor" style={{ flex: 2, minWidth: 200 }} aria-label="Valor do cabeçalho de auth" />
            </div>
            <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Cabeçalho de assinatura (opcional — valor VÁLIDO habilita o teste de replay)</label>
            <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
              <InputText value={eSigNome} onChange={(e) => setESigNome(e.target.value)} placeholder="X-Signature / X-Hub-Signature-256" style={{ flex: 1, minWidth: 160 }} aria-label="Nome do cabeçalho de assinatura" />
              <InputText value={eSigValor} onChange={(e) => setESigValor(e.target.value)} placeholder="Assinatura real de um evento (para replay)" style={{ flex: 2, minWidth: 200 }} aria-label="Valor da assinatura" />
            </div>
          </>
        )}
      </section>

      {erroEntrada && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erroEntrada}</StatusStrip>}
      {resEntrada && <Achados res={resEntrada} />}

      <ComoUsar rota="/webhooks" />
    </div>
  );
}
