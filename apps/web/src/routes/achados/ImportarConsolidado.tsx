import { useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox } from 'primereact/checkbox';
import { Button } from 'primereact/button';
import { ConsolidadoInSchema, type ConsolidadoIn } from '@seginfo/shared';
import { StatusStrip } from '@/components/InfraKit';
import { extrairConsolidado, importarConsolidado, prepararConsolidado, type ResultadoImportacao } from '@/services/seguranca';

const erroDe = (e: unknown, padrao: string) => (e as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;

export function ImportarConsolidado() {
  const qc = useQueryClient();
  const entrada = useRef<HTMLInputElement>(null);
  const [arq, setArq] = useState<ConsolidadoIn | null>(null);
  const [nome, setNome] = useState('');
  const [mascRec, setMascRec] = useState(false);
  const [mascConta, setMascConta] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [res, setRes] = useState<ResultadoImportacao | null>(null);

  const aoEscolher = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setRes(null); setArq(null);
    if (f.size > 20 * 1_048_576) { setErro('Arquivo grande demais (máximo 20 MB).'); return; }
    let json: unknown;
    try { json = JSON.parse(await f.text()); } catch { setErro('O arquivo não é um JSON válido.'); return; }
    const v = ConsolidadoInSchema.safeParse(extrairConsolidado(json));
    if (!v.success) { setErro(`Formato inválido: ${v.error.issues[0]?.path.join('.') || 'raiz'}: ${v.error.issues[0]?.message ?? ''}`); return; }
    setNome(f.name); setErro(null); setArq(v.data);
  };

  const enviar = useMutation({
    mutationFn: () => importarConsolidado(prepararConsolidado(arq!, mascRec, mascConta)),
    onSuccess: (r) => { setRes(r); setErro(null); setArq(null); for (const k of ['achados', 'achados-painel', 'tarefas', 'documentos']) void qc.invalidateQueries({ queryKey: [k] }); },
    onError: (e) => setErro(erroDe(e, 'Não foi possível importar.')),
  });

  return (
    <section className="iv-card iv-mt">
      <h3 style={{ marginTop: 0 }}>Importar consolidado (achados, tarefas e documentos)</h3>
      <p className="iv-muted" style={{ marginTop: 0 }}>
        Arquivo JSON preparado por você (ou pelo Claude) com tudo o que já se sabe: achados de relatórios anteriores, tarefas e os textos dos documentos.
        A importação só <strong>acrescenta e atualiza</strong>: nada some por faltar no arquivo, e reimportar não duplica.
      </p>
      <div className="iv-row iv-wrap" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <input ref={entrada} type="file" accept=".json,application/json" hidden onChange={(e) => void aoEscolher(e)} />
        <Button label="Escolher arquivo consolidado (.json)" icon="pi pi-upload" onClick={() => entrada.current?.click()} />
        {nome && arq && <span className="iv-muted">{nome}</span>}
      </div>
      {erro && <StatusStrip tone="warn" icon="pi-exclamation-triangle">{erro}</StatusStrip>}
      {arq && (
        <div className="iv-mt">
          <strong>{arq.achados.length} achados · {arq.tarefas.length} tarefas · {arq.documentos.length} documentos</strong> <span className="iv-muted">(fonte: {arq.origem})</span>
          <label className="iv-row iv-mt" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Checkbox inputId="cm1" checked={mascConta} onChange={(e) => setMascConta(!!e.checked)} /> Mascarar número de conta AWS (12 dígitos) em tudo
          </label>
          <label className="iv-row" style={{ gap: '0.5rem', alignItems: 'center' }}>
            <Checkbox inputId="cm2" checked={mascRec} onChange={(e) => setMascRec(!!e.checked)} /> Mascarar também os nomes de recurso dos achados (dificulta saber qual é)
          </label>
          <Button className="iv-mt" label="Importar" icon="pi pi-check" onClick={() => enviar.mutate()} loading={enviar.isPending} />
        </div>
      )}
      {res && <StatusStrip tone="ok" icon="pi-check-circle">Importado: {res.achados} achados, {res.tarefas} tarefas e {res.documentos} documentos.</StatusStrip>}
    </section>
  );
}
