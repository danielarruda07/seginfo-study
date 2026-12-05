import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Dropdown } from 'primereact/dropdown';
import { Button } from 'primereact/button';
import { PLAYBOOK, type LadoTeste, type RiscoTeste, type SeveridadeAws } from '@seginfo/shared';
import { Pill, StatusStrip } from '@/components/InfraKit';
import { ROT_SEV } from '@/services/achados';
import { gerarTarefas } from '@/services/seguranca';

const TOM_SEV: Record<SeveridadeAws, 'danger' | 'serious' | 'warning' | 'info'> = { critica: 'danger', alta: 'serious', media: 'warning', baixa: 'info' };
const ROT_LADO: Record<LadoTeste, string> = { red: 'Red team', blue: 'Blue team', purple: 'Purple team' };
const ROT_RISCO: Record<RiscoTeste, string> = { leitura: 'Só leitura', 'ativo-leve': 'Ativo leve', 'ativo-com-janela': 'Ativo, exige janela e autorização' };
const AREAS = [...new Set(PLAYBOOK.map((x) => x.area))].sort();

export function Playbook() {
  const qc = useQueryClient();
  const [lado, setLado] = useState<LadoTeste | null>(null);
  const [area, setArea] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const criar = useMutation({
    mutationFn: (ids: string[]) => gerarTarefas({ fonte: 'playbook', ids }),
    onSuccess: (r) => { setMsg(r.criadas > 0 ? `${r.criadas} tarefa(s) criada(s) na aba Tarefas.` : 'Já estava na lista de tarefas.'); void qc.invalidateQueries({ queryKey: ['tarefas'] }); },
    onError: () => setMsg('Não foi possível criar a tarefa.'),
  });
  const itens = useMemo(() => PLAYBOOK.filter((x) => (!lado || x.lado === lado) && (!area || x.area === area)), [lado, area]);

  return (
    <>
      <StatusStrip tone="warn" icon="pi-shield">
        Catálogo de testes e de detecções (genérico, sem dados do cliente). Teste ativo só com <strong>autorização escrita e janela</strong>; nunca contra transação real de produção.
        Cada item vira uma tarefa com os passos, a detecção esperada e o critério de sucesso.
      </StatusStrip>
      <div className="iv-row iv-wrap iv-mt" style={{ gap: '0.6rem', alignItems: 'center' }}>
        <Dropdown value={lado} onChange={(e) => setLado(e.value as LadoTeste | null)} showClear placeholder="Todos os lados" aria-label="Filtrar por lado"
          options={(Object.keys(ROT_LADO) as LadoTeste[]).map((v) => ({ label: ROT_LADO[v], value: v }))} />
        <Dropdown value={area} onChange={(e) => setArea(e.value as string | null)} showClear placeholder="Todas as áreas" aria-label="Filtrar por área" options={AREAS} />
        <span className="iv-muted">{itens.length} de {PLAYBOOK.length}</span>
        <Button label="Criar tarefas de tudo que está filtrado" icon="pi pi-plus" size="small" outlined loading={criar.isPending}
          onClick={() => { if (window.confirm(`Criar ${itens.length} tarefa(s)?`)) criar.mutate(itens.map((x) => x.id)); }} />
      </div>
      {msg && <StatusStrip tone="ok" icon="pi-info-circle">{msg}</StatusStrip>}
      <ul style={{ listStyle: 'none', padding: 0, margin: '0.8rem 0 0' }}>
        {itens.map((x) => (
          <li key={x.id} className="iv-card" style={{ marginBottom: '0.6rem' }}>
            <div className="iv-row iv-wrap" style={{ gap: '0.4rem', alignItems: 'center' }}>
              <Pill tone={TOM_SEV[x.prioridade]} label={ROT_SEV[x.prioridade]} />
              <Pill label={ROT_LADO[x.lado]} />
              <Pill label={x.area} />
              <strong>{x.titulo}</strong>
              {x.tecnica && <Pill label={x.tecnica} />}
              <span style={{ flex: 1 }} />
              <Button label="Criar tarefa" icon="pi pi-plus" size="small" text onClick={() => criar.mutate([x.id])} />
            </div>
            <p style={{ margin: '0.4rem 0' }}>{x.objetivo}</p>
            <details>
              <summary>Como fazer, detecção e critério</summary>
              <ol style={{ margin: '0.4rem 0' }}>{x.como.map((c) => <li key={c}>{c}</li>)}</ol>
              <p style={{ margin: '0.2rem 0' }}><strong>Detecção esperada:</strong> {x.deteccaoEsperada}</p>
              <p style={{ margin: '0.2rem 0' }}><strong>Critério de sucesso:</strong> {x.criterioSucesso}</p>
              <p className="iv-muted" style={{ margin: '0.2rem 0' }}>Risco: {ROT_RISCO[x.risco]}{x.frameworks.length ? ` · ${x.frameworks.join(', ')}` : ''}</p>
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}
