# Backlog do Wazuh e do monitoramento da AWS

Pendências e ideias, separadas por **quem executa**. Contexto, acessos e inventário: [OPERACAO_WAZUH_AWS.md](OPERACAO_WAZUH_AWS.md).
Prioridade: **P1** destrava algo ou reduz risco; **P2** amplia a visão; **P3** limpeza e melhorias.
Estado em **04/12/2026** (app na v0.74.0).

> Sem dados reais: IPs, contas e nomes de parceiros estão só no documento privado.

## A. Aplicação (Kiro)

| # | Pri | Item | Observação |
|---|---|---|---|
| A1 | P1 | ~~Mesclar o PR do forwarder~~ | **Feito (v0.76.0).** Encaminhador com alertas de monitoramento da AWS publicado na `main` |
| A2 | P1 | ~~Publicar a branch de menu~~ | **Feito (v0.78.0).** Telas de ambiente antigo removidas do menu e do app; menu SEGINFO |
| A3 | P2 | **Decisões pendentes de aprovação humana no app** | Tela para aprovar/rejeitar as decisões `aprovacao_humana` e rota segura que dispare o bloqueio real (ou fluxo por mensageiro). Hoje elas só aparecem como alerta |
| A4 | P2 | **Alertas AWS na tabela "Alertas encaminhados"** | Filtro/coluna por origem (WAF, Cognito). Os alertas entram como produção; o painel do indexador mostra o agente do manager em "Laboratório" (filtro por prefixo): inconsistência a corrigir pelo grupo da regra |
| A5 | P2 | **Consulta de cliente na interface** | Hoje é um comando na VM. Uma rota na API precisaria consultar o Cognito só em leitura, sem gravar e-mail, com acesso restrito (dado pessoal) |
| A6 | P3 | Atualizar `docs/WAZUH.md` | Painel v0.74 e alertas da AWS no forwarder |
| A7 | P3 | **Destino dos módulos tirados do menu** | **Parcial (v0.78.0).** Telas Meu Ambiente, Investigações e Laudos saíram do app. Os serviços compartilhados (inventário, perícia) continuam, porque outros módulos usam. Falta limpar os textos e links que ainda citam essas telas (guias, README, docs de ambiente) |
| A8 | P3 | Textos e docs que ainda citam "Meu Ambiente" | README, `docs/AMBIENTE.md`, `docs/UI_GUIDE.md`, `docs/AGENTS.md` e telas de Range/Labs |

## B. AWS (escrita: administrador; o Claude descreve, o Daniel executa e o Claude verifica em leitura)

| # | Pri | Item | Observação |
|---|---|---|---|
| B1 | P1 | **Redigir `Authorization` nos logs do WAF** | Configuração de *redacted fields*: o token completo está sendo registrado |
| B2 | P1 | **Preparar o bloqueio real no WAF** | 4 IP sets (IPv4/IPv6 × CloudFront/regional); usuário/papel **só** com `GetIPSet` e `UpdateIPSet` nesses conjuntos; perfil dedicado na VM |
| B3 | P1 | **Reduzir o escopo do usuário de leitura** | Hoje lê parâmetros do SSM, objetos do S3 e variáveis de ambiente de Lambda. Separar perfis ou restringir recursos |
| B4 | P2 | **Pipeline de logs do WAF** (amostras de bloqueio) e **logs de entrega de webhook de saída** | Sem isso, o painel de bloqueios por amostra e o monitoramento de entregas a parceiros ficam vazios |
| B5 | P2 | **Leitor SQL (Fase B)** | Usuário dedicado com permissão de invocar a Lambda de leitura (negada hoje); administrador do banco confere os grants dos usuários `ro`; rotação dos segredos de leitura |
| B6 | P2 | Remover a associação de perfil IAM indevida da instância da VPN | Criada durante a configuração dos logs |
| B7 | P2 | **Política de risco do Cognito (tenant)** | Avaliar trocar "bloquear" por "exigir MFA" no risco alto (MFA hoje opcional); ligar o aviso ao usuário; marcar como legítimos os eventos de clientes bloqueados por engano |
| B8 | P3 | Retenção: CloudWatch 14 dias, S3 90 dias (Wazuh 180 dias) | Aprovação pendente |
| B9 | P3 | Rate limit por IP do WAF para a sede | Allowlist ou chave por usuário |
| B10 | P3 | Logs de autenticação dos demais pools, TokenRefresh, VPC Flow Logs | Hoje sem entrega |
| B11 | P3 | Investigar o volume de tentativas de SSH na VPN | Só em janela autorizada |

## C. Wazuh e scripts (Claude)

| # | Pri | Item | Observação |
|---|---|---|---|
| C1 | P1 | **Preencher `nunca-bloquear` e conferir `cdn-faixas.txt`** | Depende dos donos confirmados pelo Daniel; conferir as faixas nas fontes oficiais |
| C2 | P1 | **Modo real do `waf-block-ip`** | Só depois de B2 e da decisão. Hoje só a simulação foi testada; testar a escrita com IP set de teste |
| C3 | P1 | **Filas com backlog** | Fila de ingestão do CloudTrail (~1.600) e fila de alertas de segurança (~180): confirmar se há consumidor e se a ingestão está atrasada |
| C4 | P2 | Texto da recusa de limite do provedor de contas | Não está nos grupos coletados; achar o log. Entrega de webhook de saída depende de B4 |
| C5 | P2 | `finops_coletor.py` | Agendar cron e criar o dashboard de custo e recursos ociosos; dashboard de ciclos de pentest (antes/depois) |
| C6 | P2 | Cobertura de métricas | Latência P99 (o dado já existe), TokenRefresh, tokens sem MFA, chamadas por IP no client, mudanças de Security Group, reinício de tarefas ECS |
| C7 | P2 | Contagem por IP para o pool do app principal e para o rate limit do WAF | Hoje as faixas cobrem só o pool do tenant; o WAF depende de B4 |
| C8 | P2 | Investigar perda de eventos 404 | O arquivo de origem tem bem mais linhas que o índice |
| C9 | P2 | Reprocessar o período antigo com o nome mascarado | Decisão do Daniel |
| C10 | P3 | Consolidar dashboards duplicadas e restringir as com dados pessoais | Cognito (2 e 12), identidade (1 e 9), tirar resíduos de laboratório da dashboard geral |
| C11 | P3 | **Limpeza do laboratório antigo no índice** (~412 mil documentos) | **Só com autorização explícita**; o classificador de ações já bloqueou uma vez |
| C12 | P3 | Erros preexistentes | Permissão do `remoted` em arquivos compartilhados de agente; arquivo de financeiro ausente para o logcollector; `wazuh-logtest` sem saída |
| C13 | P3 | Resíduos de teste | Eventos marcados como teste e IPs fictícios no índice; fluxo antigo de login (órfão) em `dex-monitor/` |

## D. Decisões do Daniel

1. Dono dos IPs internos de operação ainda sem identificação (lista privada) e dos parceiros que devem entrar em `nunca-bloquear`.
2. Liberar o bloqueio real do WAF depois de B2, e o limite de bloqueios automáticos por hora.
3. Política de risco do Cognito (B7) e retenção (B8).
4. Destino de "Meu Ambiente" e "Investigações" (A7) e se a branch antiga `feat/wazuh-painel` do GitHub pode ser apagada.
5. Reprocessar nomes antigos (C9) e autorizar a limpeza do laboratório (C11).

## E. Já entregue (resumo)

Atualizado em **05/12/2026**. Estado da `main`: v0.80.0.

- **Menus (app):** secao SEGINFO (v0.78.0); RedTeam e AppSec separados, com Minha exposição na SEGINFO e Caça ao ARTEX no Blue Team (v0.79.0).
- **Remoção do histórico do ambiente antigo de honeypot:** eventos e laudos do Radar, ocorrências e artefatos ligados ao range apagados do banco do app, com cópia de segurança prévia; índice do Wazuh limpo dos agentes do honeypot.
- **Agentes do Wazuh:** o agente do host de produção foi descadastrado e o histórico de dois agentes de produção saiu do índice; o manager e os dados AWS foram preservados.
- **Acesso de leitura ao banco:** usuário somente leitura criado no banco do app, com `SELECT` apenas.
- **Encaminhador:** versão da VM idêntica à da `main`; procedimento de atualização registrado em `OPERACAO_WAZUH_AWS.md`.


- Coletores de Cognito (risco, faixas por IP, histórico), app, WAF, VPN, backend (HTTP e integração bancária), filas e ECS.
- 19 dashboards no Wazuh e consulta de cliente na VM; regras de faixa **determinísticas** (contagem no coletor).
- `waf-block-ip` em **simulação** com duas travas para o modo real; varredura de prazo por cron.
- Painel do Wazuh no app (v0.74.0); forwarder com alertas da AWS (PR) instalado na VM.
