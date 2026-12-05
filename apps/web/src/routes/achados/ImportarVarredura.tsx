import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { SelectButton } from 'primereact/selectbutton';
import { MultiSelect } from 'primereact/multiselect';
import { Checkbox } from 'primereact/checkbox';
import { Button } from 'primereact/button';
import { analisarColeta, chaveAchado, mascaraPadrao, type SeveridadeAws } from '@seginfo/shared';
import { Pill, StatusStrip } from '@/components/InfraKit';
import {
  achadosDaColeta, achadosDoCsvProwler, importarVarredura, prepararParaFonte, ROT_SEV,
  type AchadoEnvio, type AchadoLinha, type FonteVarredura, type ResultadoVarredura,
} from '@/services/achados';

const TOM_SEV: Record<SeveridadeAws, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };
const SEVS: SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;
const FONTES = [
  { label: 'Prowler (CSV)', value: 'prowler' },
  { label: 'Coleta AWS (coleta-aws.json)', value: 'coleta' },
];

/** Prévia do que a varredura vai fazer, só com as chaves (a decisão final é do servidor). */
function previa(novos: readonly AchadoEnvio[], existentes: readonly AchadoLinha[], prefixo: string, areas: readonly string[] | null) {
  const chegam = new Set(novos.map(chaveAchado));
  const daFonte = existentes.filter((e) => e.chave.startsWith(prefixo));
  const conhecidas = new Set(daFonte.map((e) => e.chave));
  const abertos = daFonte.filter((e) => (e.status === 'aberto' || e.status === 'em-andamento') && (!areas || areas.includes(e.area)));
  return {
    novos: [...chegam].filter((k) => !conhecidas.has(k)).length,
    continuam: [...chegam].filter((k) => conhecidas.has(k)).length,
    corrigidos: abertos.filter((e) => !chegam.has(e.chave)).length,
  };
}

export function ImportarVarredura({ existentes, onFeito }: { existentes: readonly AchadoLinha[]; onFeito: () => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [fonte, setFonte] = useState<FonteVarredura>('prowler');
  const [brutos, setBrutos] = useState<AchadoEnvio[] | null>(null);
  const [nome, setNome] = useState('');
  const padrao = mascaraPadrao(existentes, `${fonte}:`);
  const [mascarar, setMascarar] = useState<boolean | null>(null);
  const masc = mascarar ?? (padrao === 'mascarado' || (padrao === 'indefinido' && fonte === 'coleta'));
  const [completa, setCompleta] = useState(true);
  const [areas, setAreas] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [res, setRes] = useState<ResultadoVarredura | null>(null);

  const achados = useMemo(() => (brutos ? prepararParaFonte(brutos, fonte, masc) : null), [brutos, fonte, masc]);
  const prefixo = `${fonte}:`;
  const areasDaFonte = useMemo(() => [...new Set([...existentes.filter((e) => e.chave.startsWith(prefixo)).map((e) => e.area), ...(achados ?? []).map((a) => a.area)])].sort(), [existentes, achados, prefixo]);
  const p = achados ? previa(achados, existentes, prefixo, completa ? null : areas) : null;
  const divergeMascara = padrao !== 'indefinido' && masc !== (padrao === 'mascarado');

  const trocarFonte = (f: FonteVarredura) => { setFonte(f); setBrutos(null); setNome(''); setRes(null); setErro(null); setMascarar(null); setAreas([]); };
  const aoEscolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setRes(null);
    if (f.size > 30 * 1_048_576) { setErro('Arquivo grande demais (máximo 30 MB).'); return; }
    const texto = await f.text();
    const r = fonte === 'prowler'
      ? achadosDoCsvProwler(texto, existentes)
      : achadosDaColeta(texto, (c) => analisarColeta(c as Parameters<typeof analisarColeta>[0]), null);
    setNome(f.name);
    setErro(r.erro ?? null);
    setBrutos(r.erro ? null : r.achados);
  };

  const enviar = useMutation({
    mutationFn: () => importarVarredura({
      fonte, origem: fonte === 'prowler' ? 'prowler' : 'aws', achados: achados ?? [], areas: completa ? undefined : areas,
      confirmarVazio: (achados ?? []).length === 0 && !completa && areas.length > 0,
    }),
    onSuccess: (r) => { setRes(r); setErro(null); setBrutos(null); onFeito(); },
    onError: (e) => setErro(erroDe(e, 'Não foi possível importar.')),
  });
  const resumo = SEVS.map((s) => [s, (achados ?? []).filter((a) => a.severidade === s).length] as const);

  return (
    <section className="iv-card iv-col" style={{ gap: '0.8rem' }}>
      <h3 style={{ margin: 0 }}>Nova varredura (mede o que foi corrigido)</h3>
      <StatusStrip tone="warn" icon="pi-lock">
        O arquivo é lido <strong>aqui no navegador</strong> e não sobe inteiro. Vão para o servidor: regra, área, recurso, título, severidade e a explicação curta da regra.
        Cada fonte só fecha os próprios achados: um Prowler novo não mexe no que veio de relatório, análise ou outra ferramenta.
      </StatusStrip>
      <SelectButton value={fonte} options={FONTES} onChange={(e) => e.value && trocarFonte(e.value as FonteVarredura)} allowEmpty={false} aria-label="Fonte da varredura" />
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <input ref={entrada} type="file" accept={fonte === 'prowler' ? '.csv,text/csv' : '.json,application/json'} onChange={(e) => void aoEscolher(e)} hidden />
        <Button label={fonte === 'prowler' ? 'Escolher CSV do Prowler' : 'Escolher coleta-aws.json'} icon="pi pi-upload" onClick={() => entrada.current?.click()} />
        {nome && <span className="iv-muted">{nome}</span>}
      </div>
      <label className="iv-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
        <Checkbox inputId="masc" checked={masc} onChange={(e) => setMascarar(!!e.checked)} />
        Mascarar nomes de recurso (o número da conta sai mascarado sempre)
      </label>
      {padrao !== 'indefinido' && (
        <p className="iv-muted" style={{ margin: '-0.4rem 0 0' }}>Os achados já guardados desta fonte estão {padrao === 'mascarado' ? 'com' : 'sem'} máscara de nome.</p>
      )}
      {divergeMascara && (
        <StatusStrip tone="crit" icon="pi-exclamation-triangle">
          Máscara diferente da usada antes: a chave de cada achado muda, então tudo apareceria como novo e o antigo como corrigido. Volte para a opção anterior.
        </StatusStrip>
      )}
      <label className="iv-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
        <Checkbox inputId="completa" checked={completa} onChange={(e) => setCompleta(!!e.checked)} />
        Varredura completa: o que desta fonte sumiu desde a última conta como corrigido
      </label>
      {!completa && (
        <div>
          <MultiSelect value={areas} onChange={(e) => setAreas(e.value as string[])} options={areasDaFonte} placeholder="Áreas que esta varredura cobriu" display="chip" style={{ width: 'min(32rem, 100%)' }} aria-label="Áreas cobertas" />
          <p className="iv-muted" style={{ margin: '0.3rem 0 0' }}>Só os achados desta fonte e dessas áreas podem ser dados como corrigidos.</p>
        </div>
      )}
      {erro && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{erro}</StatusStrip>}
      {achados && p && (
        <div className="iv-card">
          <strong>{achados.length} achados no arquivo</strong>
          <div className="iv-row iv-wrap" style={{ gap: '0.4rem', margin: '0.4rem 0' }}>{resumo.map(([s, n]) => <Pill key={s} tone={TOM_SEV[s]} label={`${ROT_SEV[s]}: ${n}`} />)}</div>
          <p style={{ margin: '0.3rem 0' }}>Prévia: <strong>{p.novos}</strong> novos, <strong>{p.continuam}</strong> continuam, <strong>{p.corrigidos}</strong> seriam dados como corrigidos.</p>
          {p.corrigidos > 0 && p.continuam === 0 && <StatusStrip tone="crit" icon="pi-exclamation-triangle">Nenhum achado coincide com os anteriores desta fonte. Confira a máscara e se o arquivo é da mesma conta antes de importar.</StatusStrip>}
          <Button className="iv-mt" label="Importar e comparar com a anterior" icon="pi pi-check" onClick={() => enviar.mutate()} loading={enviar.isPending} disabled={(!completa && areas.length === 0) || divergeMascara} />
          {!completa && areas.length === 0 && <span className="iv-muted"> Escolha as áreas cobertas.</span>}
        </div>
      )}
      {res && (
        <StatusStrip tone="ok" icon="pi-check-circle">
          Importado: {res.novos} novos, {res.persistentes} continuam, {res.corrigidos} corrigidos, {res.reabertos} reabertos. Pontuação {res.ponto.pontuacao}.
        </StatusStrip>
      )}
    </section>
  );
}
