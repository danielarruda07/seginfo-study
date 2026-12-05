# Operação do Wazuh e do monitoramento da AWS (fluxo Kiro × Claude)

Este documento explica **quem faz o quê**, **o que o Claude pode e não pode tocar**, **como pedir uma mudança**
e **o que já existe** no monitoramento de produção (Wazuh + AWS). A versão com endereços e nomes reais é privada
e fica fora do repositório. Pendências: [WAZUH_BACKLOG.md](WAZUH_BACKLOG.md). Painel do app: [WAZUH.md](WAZUH.md).

> **Sem dados reais aqui.** Este arquivo está num repositório público: nada de IPs, contas, nomes de recursos,
> domínios, parceiros ou credenciais. Use `<VM_WAZUH>`, `<CONTA_AWS>` etc.

## 1. Divisão de trabalho

| Quem | Faz | Não faz |
|---|---|---|
| **Kiro** (IA que codifica) | Código do app (`apps/web`, `apps/api`, `packages/shared`), testes, telas, rotas, `sensor/wazuh-forwarder`, aumento de `VERSAO`, `VERSOES.md`, diário, PRs | Não mexe na VM do Wazuh nem na AWS; não recebe credenciais |
| **Claude** (IA que opera) | Regras, decoders, coletores, cron, Active Response e dashboards **dentro da VM do Wazuh**; leitura da AWS; diagnóstico e relatórios; instala na VM o que o repo define | Não escreve na AWS; não publica na `main`; não escreve código do app, **salvo instrução expressa** |
| **Daniel** | Decide, aprova, executa qualquer **escrita na AWS** (perfil administrador), faz o merge e a publicação | — |

Regra de ouro: **o repositório é a fonte do código; a VM é a fonte da configuração do Wazuh.** Quando algo
muda no código que roda na VM (ex.: o forwarder), o Claude compara o arquivo ativo com a `main` antes de
substituir e preserva o estado.

## 2. Acessos e permissões do Claude

| Sistema | Tipo de acesso | Pode | Não pode |
|---|---|---|---|
| **AWS** (conta única) | Usuário IAM **somente leitura**, usado pelo perfil `default` da VM do Wazuh e pela ferramenta de execução AWS do Claude | Ler CloudTrail, CloudWatch Logs/Insights e métricas; listar Cognito e eventos de autenticação; WAF (listar, ler IP sets, amostras); atributos de filas SQS; descrever ECS, EC2, RDS e Lambda; custo (Cost Explorer); ler objetos de S3 de logs | **Qualquer escrita** (negada por política: WAF, IAM, S3, Cognito, Firehose, subscription de logs); ler o **valor** de segredos; invocar Lambda |
| **VM do Wazuh** | SSH por chave, usuário com `sudo` (root efetivo) | Editar regras, decoders, `ossec.conf`, coletores, cron e Active Response; reiniciar o manager; criar/alterar dashboards pela API do indexador | Imprimir credenciais do indexador; apagar dados de produção sem autorização |
| **Indexador/Dashboards** | Credencial administradora do indexador (arquivo root na VM, nunca exibida) | Consultas e objetos salvos | Expor a credencial |
| **Homelab (Proxmox, range)** | Token de API e SSH root, conforme a documentação privada do range | Operar as VMs do **range** | Usar a VM do app/Coolify para teste, snapshot ou energia |
| **GitHub** | Credencial Git do Daniel na máquina | `git push` de **branch nova** | **Push forçado, merge e publicação na `main`** sem autorização explícita (há bloqueio automático) |
| **App SegInfo (API/banco)** | Nenhum | — | Escrever no banco; o dado chega pelo forwarder e pelo indexador |

**Atenção ao próprio usuário de leitura.** Ele é mais amplo do que o nome sugere: lê parâmetros do SSM, objetos
do S3 e variáveis de ambiente de funções Lambda (onde pode haver segredos). Não lê o valor de segredos nem
escreve. Por regra, o Claude **nunca imprime** esses valores. Reduzir esse escopo é item do backlog (AWS).

**Como uma escrita na AWS acontece:** o Claude descreve a mudança e entrega o script/comando; o **Daniel executa
com o perfil administrador**; o Claude verifica depois, só em leitura.

## 3. Como pedir uma mudança ao Claude

Peça no formato abaixo (quanto mais objetivo, menos idas e vindas):

```text
Contexto:   o que mudou no app ou o que se quer enxergar
Pedido:     o que o Wazuh/AWS deve passar a fazer (detecção, coleta, painel, correção)
Fonte:      de onde vem o dado (log group, fila, rota do app, arquivo)
Campos:     o que precisa estar no evento (sem dado pessoal)
Aceite:     como saber que ficou certo (alerta X dispara, painel Y mostra Z)
Limites:    o que não pode acontecer (ex.: não bloquear, não coletar corpo)
```

**O que o Claude entrega sempre:** arquivos tocados e IDs de regra, backup usado, como desfazer, evidência do teste
(alerta real ou sintético marcado como teste) e atualização do registro privado de mudanças. Se a mudança alterar
o inventário da seção 5, ele atualiza também este documento.

**Contratos entre o app e o Wazuh** (não mudar sem avisar o Claude):
- Forwarder → `POST /api/ingest`: formato dos eventos, `fonte`, `acao`, `ambiente` e `detalhes` (precisa de `sensor` e `regra`).
- Indexador (`/wazuh-alerts-*`): campos `rule.level`, `rule.id`, `rule.description`, `agent.name`, `timestamp`. O ambiente
  no painel é inferido pelo prefixo do nome do agente (`prod-`).
- Grupos que o forwarder reconhece como monitoramento da AWS: `waf_block`, `cognito_faixas`, `cognito_tenant`.

## 4. Arquitetura

```text
 AWS (leitura)                 VM do Wazuh                                    SegInfo
 ───────────────               ─────────────────────────────────────────      ─────────────────────────
 CloudTrail (S3) ──wodle──────▶ manager (regras, decoders, listas)
 CloudWatch Logs ─┐
 Insights/Métricas├─coletores─▶ /var/ossec/logs/*.json(l) ─▶ alerts.json ─┬─▶ seginfo-forwarder ─▶ /api/ingest ─▶ Radar/tabela
 SQS / ECS        │  (cron)                                              │
 S3 (logs app/VPN)┘                                                      └─▶ indexador ─▶ painel do Wazuh (dashboards)
                                                                                      └─▶ /api/wazuh/resumo|tendencia ─▶ tela
 Regra dispara ─▶ Active Response ─▶ waf-block-ip.py (SIMULAÇÃO) ─▶ decisão em JSON ─▶ alerta
```

## 5. O que existe hoje

### 5.1 Coletores (todos somente leitura na AWS)

| Script (`/var/ossec/integrations/`) | Fonte | Frequência | Observação de privacidade |
|---|---|---|---|
| `dex_app_s3_to_jsonl.py` | Logs do app web (entrega via Firehose/S3) | 5 min | Login do usuário mascarado; guarda só o identificador |
| `dex_pipeline.py` + `dex_monitor/` | Monitor do app (Insights + leitor SQL) | 30 min | Só leitura; leitor SQL limitado a 500 linhas |
| `dex_app_markers.py` | Marcadores críticos nos logs do app (Insights) | 5 min | Só contagens |
| `cognito_risco.py` | Eventos de autenticação com risco do pool de usuários | 5 min | E-mail mascarado; spray com sucesso (janela de 1 h) |
| `cognito_faixas.py` | Falhas e usuários por IP (janela de 5 min) | 1 min | Só IP e contagens; ignora IPs conhecidos |
| `cognito_backfill.py` | Histórico de 90 dias do CloudTrail do pool | única | Já executado |
| `backend_corpx.py` | Integração com o provedor de contas nominais (filtrada) | 10 min | Número de conta só com 4 últimos dígitos |
| `backend_http.py` | Respostas HTTP 4xx/5xx do backend | 5 min | Sem corpo de requisição |
| `aws_metricas.py` | Profundidade de filas SQS (inclui DLQ) e tarefas ECS | 5 min | Sem conteúdo de mensagens |
| `waf_metricas.py` | Métricas do WAF por regra e amostras | 5 min | Descarta cabeçalhos (inclusive `Authorization`) |
| `vpn_sessoes.py` | Sessões e volumes da VPN | 5 min | **Sem navegação/destinos** (decisão deliberada) |
| `finops_coletor.py` | Custo diário e recursos ociosos | — | **Sem agendamento ainda** (ver backlog) |

### 5.2 Regras próprias (IDs)

| Faixa | Tema |
|---|---|
| 100500–100580 | Correlação de CloudTrail (negados, AssumeRole, S3 público, segredos, SSM, root) |
| 100600–100634 | Monitor do app, transações e comportamento (IDOR, webhooks, localhost) |
| 100640–100683 | Cognito: cadastros, senha, login, password spray |
| 100690–100691, 100503 | IP externo desconhecido (lista de IPs conhecidos) |
| 100700 | WAF (métricas) |
| 100710–100718 | Ações sensíveis na AWS (IAM, DNS, auditoria, segredos) |
| 100750 | VPN |
| 100760–100762 | Risco de login do pool de usuários (bloqueio 7, credencial vazada 10) |
| 100770–100771 | Integração com o provedor de contas (403 de autenticação 6) |
| 100780–100781 | HTTP do backend (5xx 7) |
| 100790–100793 | Saúde: DLQ com mensagens 7, backlog 5, serviço ECS abaixo do desejado 7 |
| 100870–100880 | Marcadores de log e spray com sucesso |
| 100890, 100896–100898 | Decisões do `waf-block-ip` (bloqueio 7, decisão humana 9, falha 10, informativas 4) |
| 100891–100895 | **Faixas por IP**: falhas ≥10 alerta / ≥20 bloqueio; usuários ≥3 alerta / ≥5 bloqueio; login aprovado após spray (decisão humana) |

As faixas de 100200–100361 pertencem ao range/laboratório (honeypot, iscas), fora deste documento.

### 5.3 Active Response (`waf-block-ip.py`) — **em simulação**

- Dispara só pelas regras 100892, 100894, 100895 e 100762. Decide e registra; **não escreve no WAF**.
- Ordem de decisão: IP inválido/privado → lista "nunca bloquear" e IPs conhecidos → faixa de CDN (decisão humana) →
  regra que exige humano → já bloqueado → regra automática (com disjuntor por hora) → qualquer outra regra
  (decisão humana: o que não está mapeado nunca bloqueia sozinho).
- Para aplicar de verdade são necessárias **duas travas ao mesmo tempo** (`"modo": "aplicar"` na configuração e a
  variável `WAF_BLOCK_CONFIRMA=SIM`) e um perfil AWS próprio, só com `wafv2:GetIPSet` e `wafv2:UpdateIPSet`
  nos IP sets. Esses pré-requisitos **não existem ainda** (backlog AWS).
- O prazo de 1 h fica em arquivo e é varrido por cron: sobrevive a reinício do Wazuh.

### 5.4 Listas e dashboards

- Listas em `/var/ossec/etc/lists/`: IPs conhecidos (CDB, usada por regras), `cdn-faixas.txt` (Cloudflare; **conferir**
  periodicamente nas faixas oficiais) e `nunca-bloquear` (a preencher com donos confirmados).
- 19 dashboards no Wazuh: identidade e acesso; Cognito (cadastros, visão completa, login e spray); app (ataques,
  correlação IP × usuário, correlação por nome mascarado); infraestrutura; financeiro; WAF (métricas e bloqueios);
  cruzamento de IPs; alertas por prioridade; ações sensíveis; sede; endpoints e webhooks; VPN; painel Blue Team; geral.
- Consulta sob demanda `buscar-cliente` (na VM): dado e-mail ou identificador, mostra atividade e risco de login do
  cliente. Usa o e-mail só para consultar o Cognito e não o grava.

### 5.5 No app

- **Publicado (v0.80.0):** menus SEGINFO, RedTeam e AppSec; telas do ambiente antigo removidas.
- **Publicado (v0.74.0):** painel do Wazuh com filtro de nível, top regras/agentes, tendência e linhas críticas. Consome
  `/api/wazuh/resumo` e `/api/wazuh/tendencia`; só aparece com `WAZUH_INDEXER_*` configurado. Os números vêm do indexador
  (todos os alertas) e **não** coincidem com a tabela "Alertas encaminhados" (só o recorte do forwarder).
- **Pronto, aguardando merge (PR do forwarder):** o forwarder encaminha ao Radar os alertas de monitoramento da AWS
  (nível mínimo 7), como produção, sem dado pessoal. **Já está instalado na VM**, então a VM está à frente da `main`
  até o merge.
- **Pronto, aguardando publicação (branch local, sem push):** retirada de "Meu Ambiente" e "Investigações" do menu e da
  Central. Nada foi apagado: telas, rotas, serviços e dados continuam no código.

## 6. Privacidade e limites (valem para tudo)

- E-mail mascarado antes de gravar (mantém a maior parte; esconde o final). Conta bancária: 4 últimos dígitos.
- **Nunca** coletar corpo de requisição, token, cabeçalho `Authorization`, senha ou navegação da VPN.
- Coletar **por filtro** (padrão, status, marcador), não grupos de logs inteiros.
- Dados de cliente são confidenciais: relatórios com nomes reais ficam em pasta local privada, nunca no repositório.
- Valores de segredos e credenciais do indexador não são impressos nem enviados a serviços externos.

## 7. Armadilhas conhecidas do Wazuh (aprendidas na prática)

- **Ordem dos arquivos de regra é alfabética:** o pai (`if_sid`) precisa estar no mesmo arquivo ou em um que carregue antes.
- **Nível 0 não é indexado**; só níveis ≥3 aparecem nos dashboards.
- **Nunca** use `if_group` amplo (explodiu a árvore para milhões de regras); ancore no pai certo.
- **`frequency` com `different_field` é pouco confiável** com ruído de outros IPs na janela; o atributo **`ignore` é global**,
  não por IP. Por isso a contagem por IP foi para o coletor e as regras só comparam campos.
- **No Wazuh, só o primeiro filho que casa vence:** uma regra de risco pode "roubar" o evento de uma regra de contagem.
- **Decoder filho do `json` quebra as regras** que usam `decoded_as json`; o decoder padrão já extrai os campos.
- **Regex precisa de `type="pcre2"`**; campos `status` e `level` são reservados (use `http_status` e `log_level`).
- **Truncar um arquivo lido pelo logcollector** faz ele reler só o final: para testar, **anexe** linhas, nunca regrave o arquivo.
- **Validar antes de reiniciar:** `wazuh-analysisd -t` com `ulimit -v` (sem limite já consumiu 5,8 GB). O `wazuh-logtest`
  desta VM não devolve saída: valide com evento real.
- Heredoc sem aspas deixa o shell expandir `$(campo)` das descrições das regras: use sempre `<<'EOF'`.

## 8. Checklist de uma mudança na VM

1. Backup do arquivo (`ossec.conf`, regra, script) com carimbo de data.
2. Alterar e validar (`analysisd -t` com limite de memória; reversão automática se falhar).
3. Reiniciar só o necessário.
4. Provar com evento real ou sintético **marcado como teste** (e anotar o resíduo no índice).
5. Registrar no log privado (o quê, backup, como desfazer) e atualizar a seção 5 se o inventário mudou.
6. Para mudanças em arquivos que o repo versiona: comparar com a `main` antes de instalar.
