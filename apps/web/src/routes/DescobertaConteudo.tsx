import { useState } from 'react';
import { InputText } from 'primereact/inputtext';
import { InputTextarea } from 'primereact/inputtextarea';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { PageHeader } from '@/components/ui/PageHeader';
import { Pill, StatusStrip, EmptyState, Kpi } from '@/components/InfraKit';
import { ComoUsar } from '@/components/ComoUsar';
import {
  rodarDescoberta, linhasParaLista, textoParaExtensoes,
  type ResultadoDescoberta, type ClasseAchado,
} from '@/services/descobertaConteudo';

const erroDe = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? 'Não foi possível rodar a descoberta.';

const TOM: Record<ClasseAchado, 'ok' | 'warning' | 'info'> = {
  encontrado: 'ok', protegido: 'warning', redireciona: 'info',
};
const ROTULO: Record<ClasseAchado, string> = {
  encontrado: 'encontrado', protegido: 'protegido (existe)', redireciona: 'redireciona',
};
const tam = (n: number) => (n < 0 ? '—' : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

export function DescobertaConteudo() {
  const [base, setBase] = useState('');
  const [usarPadrao, setUsarPadrao] = useState(true);
  const [palavras, setPalavras] = useState('');
  const [extensoes, setExtensoes] = useState('');
  const [authNome, setAuthNome] = useState('Authorization');
  const [authValor, setAuthValor] = useState('');

  const [res, setRes] = useState<ResultadoDescoberta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodando, setRodando] = useState(false);

  async function rodar() {
    if (!base.trim()) { setErro('Informe a URL base http/https.'); return; }
    setErro(null); setRodando(true); setRes(null);
    try {
      const r = await rodarDescoberta({
        base,
        usarPadrao,
        palavras: linhasParaLista(palavras),
        extensoes: textoParaExtensoes(extensoes),
        auth: authValor.trim() ? { nome: authNome.trim() || 'Authorization', valor: authValor.trim() } : undefined,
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
      <PageHeader title="Descoberta de conteúdo"
        subtitle="Fuzzing de caminhos: testa uma lista de nomes comuns (admin, backups, .env, APIs antigas) contra a URL base e mostra o que responde. Escopo travado na origem do alvo." />

      <StatusStrip tone="warn" icon="pi-exclamation-triangle">
        Dispara muitas requisições GET ao alvo (lista embutida + suas palavras), só na MESMA origem da URL base. Use apenas contra alvos que você tem autorização para testar.
      </StatusStrip>

      <section className="iv-card iv-mt">
        <div className="iv-row iv-wrap" style={{ gap: '0.5rem', alignItems: 'center' }}>
          <InputText value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://alvo.exemplo.com (ou .../app)"
            onKeyDown={(e) => { if (e.key === 'Enter') void rodar(); }} style={{ flex: 1, minWidth: 260 }} aria-label="URL base" />
          <Button label="Descobrir" icon="pi pi-search" loading={rodando} onClick={() => void rodar()} />
        </div>

        <label className="iv-row iv-mt" style={{ gap: '0.4rem', alignItems: 'center' }}>
          <Checkbox checked={usarPadrao} onChange={(e) => setUsarPadrao(!!e.checked)} inputId="padrao" />
          <span>Usar a lista embutida de caminhos comuns (~80)</span>
        </label>

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Palavras extras (uma por linha)</label>
        <InputTextarea value={palavras} onChange={(e) => setPalavras(e.target.value)} rows={4} className="iv-w100"
          placeholder={'painel\napi/interna\nv2/usuarios'} aria-label="Palavras extras" />

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Extensões (vírgula) — aplicadas às palavras sem ponto</label>
        <InputText value={extensoes} onChange={(e) => setExtensoes(e.target.value)} placeholder="bak, old, zip, json" className="iv-w100" aria-label="Extensões" />

        <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Autenticação (opcional — para descobrir atrás do login)</label>
        <div className="iv-row iv-wrap" style={{ gap: '0.4rem' }}>
          <InputText value={authNome} onChange={(e) => setAuthNome(e.target.value)} placeholder="Cabeçalho (Authorization, Cookie…)" style={{ flex: 1, minWidth: 180 }} aria-label="Nome do cabeçalho de auth" />
          <InputText value={authValor} onChange={(e) => setAuthValor(e.target.value)} placeholder="Valor (ex.: Bearer eyJ…)" style={{ flex: 2, minWidth: 220 }} aria-label="Valor do cabeçalho de auth" />
        </div>
      </section>

      {erro && <StatusStrip tone="crit" icon="pi-exclamation-triangle">{erro}</StatusStrip>}

      {res && (
        <section className="iv-card iv-mt" aria-label="Resultado">
          <div className="iv-row iv-wrap" style={{ gap: '0.75rem', alignItems: 'center' }}>
            <Kpi label="Testados" value={String(res.testados)} />
            <Kpi label="Encontrados" value={String(res.encontrados.length)} />
            <Kpi label="404/ignorados" value={String(res.total404)} />
            <Pill tone={res.escopo === 'interno' ? 'warning' : res.escopo === 'externo' ? 'info' : 'muted'}
              label={`Escopo: ${res.escopo}${res.ipResolvido ? ` (${res.ipResolvido})` : ''}`} />
            {res.autenticado && <Pill tone="info" label="Autenticado" />}
          </div>

          {res.soft404 && (
            <StatusStrip tone="warn" icon="pi-info-circle">
              O alvo respondeu 200 a um caminho inexistente (soft-404): filtrei os 200 de tamanho igual ao baseline, mas confira os "encontrados" à mão.
            </StatusStrip>
          )}

          <label className="iv-section-label iv-mt" style={{ display: 'block' }}>Encontrados</label>
          {res.encontrados.length === 0 ? (
            <EmptyState icon="pi-search" title="Nada encontrado" text="Nenhum caminho da lista respondeu diferente de 404. Tente outra lista base ou palavras específicas do alvo." />
          ) : (
            <div className="iv-tabela-wrap">
              <table className="iv-tabela" style={{ width: '100%' }}>
                <thead><tr><th>Status</th><th>Caminho</th><th>Tamanho</th><th>Tipo</th></tr></thead>
                <tbody>
                  {res.encontrados.map((a) => (
                    <tr key={a.url}>
                      <td style={{ whiteSpace: 'nowrap' }}><Pill tone={TOM[a.classe]} label={`${a.status} · ${ROTULO[a.classe]}`} /></td>
                      <td style={{ overflowWrap: 'anywhere' }}>
                        <a href={a.url} target="_blank" rel="noreferrer">/{a.caminho}</a>
                        {a.local && <span className="in-muted-p"> → {a.local}</span>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{tam(a.tamanho)}</td>
                      <td style={{ overflowWrap: 'anywhere' }}>{a.contentType?.split(';')[0] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ComoUsar rota="/descoberta-conteudo" />
    </div>
  );
}
