# Achados, tarefas e base de conhecimento de segurança

Tela `/achados` (menu "Achados e remediação"). Um só lugar para o que foi achado, o que precisa ser feito e o que se sabe.

## Abas
| Aba | Para quê |
|---|---|
| Meu dia | Indicadores, hipóteses a validar, **metas** (zero críticos em 30 dias, altas pela metade em 60, toda hipótese confirmada ou descartada, e metas por tema: MFA, segredos, exposição pública, WAF, chaves antigas), o que está fora do prazo e a fila de hoje. |
| Achados | Lista com status, **confiança** (confirmado, a validar, descartado), prazo (SLA), responsável e chamado. Busca no título, recurso e nota; detalhes com a nota e as referências. Aceitar risco por até 180 dias, com motivo. |
| Cadeias de ataque | Liga achados soltos no caminho que um invasor seguiria (8 cadeias genéricas: credencial fraca até apagar o rastro, pré-produção até ativo sensível, segredo em função até o banco, webhook falso, CI/OIDC até produção, borda contornada, gateway de VPN, token em log). Mostra se o caminho está aberto e o **elo mais fraco**, onde uma correção quebra a cadeia inteira. |
| Tarefas | Lista de trabalho: correções, testes red, detecções blue e processos. Gera tarefas dos achados em aberto e do playbook (sem duplicar). |
| Testes red/blue | Catálogo genérico de testes e detecções (WAF, Cognito, IAM, S3, Lambda, webhooks, API, custódia, SIEM, FinOps). Cada item traz passos, detecção esperada, critério de sucesso e risco. |
| Conhecimento | Relatórios, runbooks e análises (Markdown). Busca por texto, tipo e etiqueta. |
| Evolução | Um ponto por varredura: pontuação, abertos por severidade, novos, corrigidos e reabertos. |
| Histórico | Tudo o que foi feito no módulo (achado tratado, risco aceito, confiança, tarefa criada/concluída/reatribuída, documento, importação, varredura, backup), com período e tipo. Começa a contar na v0.82.0. |
| Relatório | HTML/PDF confidencial: **situação atual** e **mitigação no período** (7, 30 ou 90 dias: corrigidos, tarefas concluídas, hipóteses resolvidas, situação por frente, metas, próximos vencimentos e registro de atividades). |
| Importar | **Nova varredura** (CSV do Prowler ou `coleta-aws.json`, lidos no navegador, com prévia de novos, continuam e corrigidos) e **arquivo consolidado** (achados + tarefas + documentos). |

## Classificação (frente, plataforma, assunto)
Cada achado, tarefa e alerta do Wazuh ganha três rótulos calculados (`packages/shared/src/classificacao.ts`), sem coluna no banco:
- **Frente** (quem cuida): DevOps (infra, rede, dados, IaC, CI/CD, backup, custo), SecOps (detecção, logs, SIEM, WAF, resposta), AppOps (código, APIs, webhooks, funções), Identidade e acesso (contas, MFA, permissões, chaves), Governança (processo, compliance, terceiros).
- **Plataforma** (onde está): AWS, GitHub, aplicação, rede e VPN, SIEM, outros.
- **Assunto**: segredos e tokens, exposição pública, logs e detecção, dados e criptografia etc.
A área do achado dá o ponto de partida e palavras do título e do id refinam. AWS e "segurança" não são frentes: AWS é plataforma e segurança é tudo. A tarefa herda a frente do achado ligado; sem achado, decide pelo título.

## Backup do módulo
Aba Importar → **Baixar backup cifrado** (`GET /api/seguranca/backup`). O arquivo `.sgb` sai cifrado com a chave pública do backup geral (`BACKUP_PUBLIC_KEY_B64`; sem ela a rota responde 503) e o servidor não consegue abri-lo. Guarde fora do OneDrive. Conteúdo (`formato: seginfo-achados-v1`): `consolidado` (achados, tarefas e documentos no formato do "Importar consolidado") e `extras` (riscos aceitos, notas longas completas, histórico e evolução).
Restaurar: em `apps/api`, `npx tsx src/tools/decrypt-backup.ts backup.sgb chave-privada.pem saida.json` e importe `saida.json` em "Importar consolidado" (a tela reconhece o formato do backup). O Meu dia avisa quando o último backup tem mais de 7 dias.

## Regras
- **Corrigido** só vem de uma varredura em que o achado sumiu. Concluir uma tarefa não altera o achado.
- **Cada fonte só fecha os próprios achados.** O id leva o prefixo da fonte (`prowler:`, `coleta:`; relatórios e análises usam `doc:`) e a API recusa varredura com id de outra fonte. Um Prowler novo nunca dá como corrigido um achado de relatório.
- A varredura do Prowler usa a mesma chave do consolidado (crítico por recurso, alto por recurso até 6 ocorrências, o resto agrupado por verificação) e mantém a granularidade já usada por cada verificação. A máscara de nome de recurso precisa ser a mesma das importações anteriores; a tela avisa quando não é.
- **Hipótese** (`a validar`) conta nos indicadores, vira "Validar hipótese" na geração de tarefas e só passa a confirmada ou descartada com justificativa. **Descartado** sai das contas, do prazo e das cadeias.
- **Severidade manual** (ajustada por análise) não é sobrescrita pela varredura.
- Reimportar o consolidado não desfaz o trabalho do app: `aberto` (achado) e `a-fazer` (tarefa) no arquivo são neutros e não mudam o status atual; responsável, chamado e prazo editados no app ficam.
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
`GET/POST /api/tarefas`, `PATCH/DELETE /api/tarefas/:id`, `POST /api/tarefas/gerar`; `GET/POST /api/documentos`, `GET/PUT/DELETE /api/documentos/:id`; `POST /api/seguranca/importar`; `POST /api/achados/varredura` (com `fonte`: `prowler` ou `coleta`) e `POST /api/achados/:id/confianca`. Todas restritas ao dono dos dados.
`GET /api/seguranca/atividades?desde&ate&alvo&limite` (histórico e data do último backup); `GET /api/seguranca/backup` (arquivo cifrado).
