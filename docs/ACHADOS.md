# Achados, tarefas e base de conhecimento de segurança

Tela `/achados` (menu "Achados e remediação"). Um só lugar para o que foi achado, o que precisa ser feito e o que se sabe.

## Abas
| Aba | Para quê |
|---|---|
| Meu dia | Indicadores, o que está fora do prazo e a fila de hoje. |
| Achados | Lista com status, prazo (SLA), responsável e referência do chamado. Aceitar risco por até 180 dias, com motivo. |
| Tarefas | Lista de trabalho: correções, testes red, detecções blue e processos. Gera tarefas dos achados em aberto e do playbook (sem duplicar). |
| Testes red/blue | Catálogo genérico de testes e detecções (WAF, Cognito, IAM, S3, Lambda, webhooks, API, custódia, SIEM, FinOps). Cada item traz passos, detecção esperada, critério de sucesso e risco. |
| Conhecimento | Relatórios, runbooks e análises (Markdown). Busca por texto, tipo e etiqueta. |
| Evolução | Um ponto por varredura: pontuação, abertos por severidade, novos, corrigidos e reabertos. |
| Relatório | HTML/PDF de acompanhamento (confidencial). |
| Importar | Coleta da AWS (`coleta-aws.json`, lida no navegador) e **arquivo consolidado** (achados + tarefas + documentos). |

## Regras
- **Corrigido** só vem de uma varredura em que o achado sumiu. Concluir uma tarefa não altera o achado.
- A importação consolidada só **acrescenta e atualiza**; reimportar não duplica (chave do achado = regra + recurso; tarefa = `origemChave`; documento = título).
- Tarefas e documentos são **material corporativo**: ficam só no PostgreSQL do servidor e **não entram no backup externo** (o `backup.ts` usa lista explícita de tabelas).
- Nada de dado real no repositório. O playbook é genérico e tem teste que rejeita conta, IP, nome de cliente e de ferramenta de custódia.
- Testes ativos exigem autorização escrita e janela. O playbook marca o risco de cada um (`leitura`, `ativo-leve`, `ativo-com-janela`).

## Formato do arquivo consolidado (JSON)
```json
{
  "origem": "pentest-2026-12",
  "achados": [{ "id": "s3-publico", "severidade": "critica", "area": "S3", "recurso": "nome-do-bucket",
                "titulo": "...", "status": "aberto", "primeiraVez": "2026-12-03T15:00:00.000Z", "nota": "...", "frameworks": ["T1530"] }],
  "tarefas": [{ "origemChave": "manual:rotacionar-chave", "titulo": "...", "tipo": "correcao", "prioridade": "alta", "prazo": null }],
  "documentos": [{ "titulo": "Relatório X", "tipo": "relatorio", "tags": ["aws"], "conteudo": "# Markdown" }]
}
```
Severidade: `critica|alta|media|baixa`. Tipo de tarefa: `correcao|teste-red|deteccao-blue|processo`. Status de tarefa: `a-fazer|em-andamento|bloqueada|feita`.
Na tela, as caixas de máscara trocam números de conta AWS (12 dígitos) e, se marcado, nomes de recurso, antes de enviar.

## API
`GET/POST /api/tarefas`, `PATCH/DELETE /api/tarefas/:id`, `POST /api/tarefas/gerar`; `GET/POST /api/documentos`, `GET/PUT/DELETE /api/documentos/:id`; `POST /api/seguranca/importar`. Todas restritas ao dono dos dados.
