# Wazuh na SegInfo Study

## O que a aplicação mostra

O seletor **Ambiente monitorado** nas telas Wazuh, Radar e Matriz ATT&CK permite **Todos**, **Laboratório**, **Produção** ou **Não classificado**. A preferência acompanha a navegação; os filtros são aplicados no servidor antes dos totais e da paginação. O manager é compartilhado; a lista de agentes e os alertas respeitam o ambiente selecionado. As técnicas observadas na matriz seguem esse filtro; estudo, exercícios e validações manuais continuam sendo registros de aprendizagem pessoais. Laudos e biblioteca forense seguem dedicados ao laboratório.

Cada evento possui `ambiente`, independente de `escopo` (origem pública, privada ou ausente). O coletor usa `agent.labels.environment` e reconhece nomes `prod-*` / `range-*` como compatibilidade; a consulta de agentes também reconhece grupos `prod-*` / `range-*`. O agente local do manager e eventos genéricos do FortiGate não herdam ambiente pelo nome do servidor. Eventos antigos com evidência suficiente são classificados pela migration; os ambíguos ficam em **Não classificado**. Isso organiza as visões e não é uma separação de permissões ou de infraestrutura SIEM.

Alertas de produção chegam como fonte `wazuh`, a partir do nível 3, sem exigir MITRE ou IP remoto. IP ausente não é preenchido com o endereço do agente. A lista `IGNORAR_IPS`, usada para reduzir testes do laboratório, não é aplicada a alertas identificados como produção. A coleta conserva metadados da regra, agente, canal e caminhos de FIM; não encaminha comandos, diffs, senhas ou corpos completos de eventos de produção. A biblioteca não arquiva automaticamente comandos de produção.

Os alertas do monitoramento da AWS de produção (grupos `waf_block`, `cognito_faixas` e `cognito_tenant`) são gerados por regras do próprio manager, então o agente é o `000` e o ambiente nunca seria inferido como produção. O forwarder os reconhece pelo grupo, marca-os como `producao`, fonte `wazuh`, e usa nível mínimo próprio (`MONITOR_AWS_NIVEL_MIN`, padrão 7), porque abaixo disso é ruído de coleta. `INCLUIR_MONITOR_AWS=false` desliga. Só seguem decisão, motivo, modo, faixa, contagens, país e o IP de origem; e-mail, identificador de usuário, cidade, dispositivo e corpo de requisição não são encaminhados.

Atualizar o app não atualiza o forwarder da VM do Wazuh. Instale a versão publicada de `sensor/wazuh-forwarder/forwarder.py`, comparando o arquivo ativo antes de substituir e preservando seu estado. A mudança não reprocessa automaticamente alertas antigos já ultrapassados pelo cursor do coletor.

A página **Blue Team e honeypot → Wazuh** reúne duas fontes diferentes:

- **Manager e agentes:** consulta à API REST do Wazuh para exibir versão, estado dos serviços e agentes cadastrados/ativos/desconectados. No Playground, ferramentas aprovadas também podem solicitar reinício de agentes específicos ou do manager.
- **Alertas encaminhados:** eventos que o forwarder já normalizou e enviou a `POST /api/ingest`. A tela filtra esse recorte salvo no banco por período, regra, agente e alvo. Ela não consulta `alerts.json` diretamente nem representa todos os eventos do SIEM.

O Radar continua sendo a visão de investigação dos eventos normalizados; a página Wazuh acrescenta a saúde do manager/agentes e um recorte focado nas regras Wazuh. O endpoint de alertas exige a sessão autenticada da aplicação e filtra pelo usuário dono dos eventos. Campos cujo nome sugere senha, token, segredo, cookie ou credencial são redigidos antes de serem enviados ao navegador.

## Configuração no Coolify

Defina estas variáveis no serviço `seginfo-api` e faça redeploy:

| Variável | Uso |
| --- | --- |
| `WAZUH_API_URL` | Endereço HTTPS do manager, por exemplo `https://10.10.10.20:55000` |
| `WAZUH_API_USERNAME` | Usuário dedicado da API com somente os escopos necessários |
| `WAZUH_API_PASSWORD` | Senha desse usuário (Secret no Coolify) |
| `WAZUH_API_CA_B64` | Opcional: certificado/CA PEM codificado em Base64 quando não for confiado pelo sistema |
| `WAZUH_API_TLS_INSEGURO` | Opcional, padrão `false`; `true` desativa validação TLS e deve ficar restrito ao laboratório |

O contêiner da API precisa alcançar o manager pela rede privada na porta 55000/TCP. Não exponha essa porta à Internet. Prefira certificado válido ou instale a CA do manager no contêiner; use TLS inseguro apenas temporariamente em rede isolada.

Crie no Wazuh uma identidade dedicada, com leitura dos endpoints de informação do manager e agentes. Se quiser habilitar as ferramentas de reinício, conceda também somente as permissões exigidas pelos endpoints `PUT /agents/restart` e `PUT /manager/restart`; evite usar a conta administrativa geral. A API recebe as credenciais somente no servidor e obtém um token de sessão; navegador e modelo nunca recebem a senha ou o JWT.

No catálogo dos agentes, `wazuh-escrita` contém apenas reinício de agentes e manager. Edição/criação de regras, decoders e arquivos de configuração ainda não está implementada: essas mudanças exigem validação de regras e um canal controlado para os arquivos do manager.

Se as variáveis estiverem ausentes, o painel ainda lista os alertas que já chegaram pelo forwarder e informa que a consulta direta não foi configurada. Erros de rede, TLS e autenticação aparecem como estado de integração, não como contagens zeradas.

## Fluxo existente de alertas

O forwarder no manager lê `/var/ossec/logs/alerts/alerts.json`, transforma fontes suportadas e envia lotes à API com Cloudflare Access Service Token e `X-Ingest-Token`. A API valida as credenciais, normaliza e deduplica os eventos no PostgreSQL. Esse pipeline é separado da consulta REST de saúde acima. A rota `/api/ingest/pericia` também recebe relatórios de perícia dos alvos antes do reset, exibidos em **Laudos dos alvos**.

**Blue Team e honeypot → Investigações** reúne os laudos por janela e correlaciona eventos significativos do Radar pelo sensor e horário. O dossiê apresenta linha do tempo, arquivos e hashes, persistência, processos, conexões e invasores correlacionados, com filtros por alvo e sistema. A **Matriz ATT&CK** mantém separadas as técnicas vindas dos eventos do Radar e as sugeridas pelos tipos de persistência dos laudos (últimos 90 dias); o segundo mapeamento é uma pista para revisão, não confirmação automática de execução. Amostras continuam na VM do Wazuh; o app guarda metadados e hashes.

Como a origem é `alerts.json`, a cobertura depende das regras e do limiar de alerta do Wazuh e do que o forwarder sabe normalizar. Para investigação completa ou busca de eventos abaixo desse limiar, use o Wazuh Indexer/Dashboard; esta página não substitui essas ferramentas.

## Fonte nova: prompt honeypot HTTP

O experimento opcional está descrito em [`docs/RANGE.md`](RANGE.md#prompt-honeypot-http-observar-automa%C3%A7%C3%A3o-que-l%C3%AA-a-p%C3%A1gina).
O agente do grupo `range-honeypot` lê seu JSONL, regras 100281-100290 alertam sinais selecionados e
o forwarder normaliza esses alertas como `prompt_honeypot` para o Radar. O coletor não encaminha
valores de formulário. Canário seguido, troca de User-Agent e padrão temporal são indicadores para
investigação, não prova de que o visitante é uma IA.

## Categorias dos alertas e tarefa de investigação
Cada alerta encaminhado ganha uma categoria (`CATEGORIAS_ALERTA` em `packages/shared/src/classificacao.ts`): primeiro pela faixa da regra local (resposta ativa 100800-100819, transações 100600-100612, login em massa 100681-100683, login e contas 100640-100680 (100680 é a falha de login do Cognito, pai do spray), aplicação 100620-100639, WAF 100700-100709, atividade na conta AWS 100500-100580, exposição 100300-100303), depois por palavras da descrição para as regras padrão do Wazuh (acesso remoto, integridade de arquivos, vulnerabilidades, identidade na AWS). O que não casar vai para Outros. Cada categoria tem frente e plataforma, como os achados.

- Tela Wazuh: coluna Categoria e filtro (`GET /api/wazuh/alertas?categoria=`; o filtro roda depois da consulta, sobre no máximo 5000 alertas da janela).
- Meu dia (Achados): resumo das últimas 24 h por categoria (`GET /api/wazuh/categorias?horas=24`).
- Detalhe do alerta: **Criar tarefa de investigação** gera uma tarefa do tipo detecção (blue) com regra, nível, agente, horário, MITRE e categoria; a prioridade sai do nível (12+ crítica, 10+ alta, 7+ média). Vira tarefa e não achado porque achado só fecha quando uma varredura prova a correção.

## Logs de aplicação e criticidade revista (v0.83.0)
O forwarder encaminha também os alertas das regras locais sobre logs de aplicação e da conta gerados pelo manager (agente `000`), nas faixas de `APP_LOGS_REGRAS` (padrão `100300-100303,100500-100899`) e com nível a partir de `APP_LOGS_NIVEL_MIN` (padrão 3). Só seguem alertas com algum campo de log (`path`, `method`, `app`, `logGroup`, `eventName`...) ou do grupo `resposta_ativa`. Se o decoder não extraiu os campos, o forwarder tenta o JSON do `full_log`.

Campos encaminhados: app, estágio (produção ou não produção, pelo nome do app/log group), método, rota (sem query, com UUID, números longos e e-mails trocados por `:uuid`, `:n` e `:email`), status HTTP, tempo, só os **nomes** dos parâmetros da query, nível e mensagem do log (e-mails mascarados), req id, user agent, X-Forwarded-For diferente do IP, ASN, país, log group, evento e quantos eventos a regra agrupou (`previous_output`). Os valores ficam no Wazuh.

**Criticidade revista** (`criticidadeDoAlerta` em `packages/shared/src/classificacao.ts`): começa no nível da regra (12+ crítica, 10+ alta, 7+ média) e sobe quando o contexto pede, sempre com o motivo: rota sensível (admin, internal, debug, actuator, swagger, graphql, config, export...) respondendo 2xx para IP externo (alta; média se o IP for interno), login em massa (alta; crítica com sucesso), transações (alta), proposta de resposta ativa (alta), mudança de root/chave/MFA (alta), desligamento de log ou detecção (crítica), WAF só contando (média) e 20 ou mais eventos agrupados (um degrau). Nunca rebaixa o nível do Wazuh. O ajuste definitivo dos níveis deve ser feito nas regras do manager; a revista mostra onde.

Regras locais de nível `APP_LOGS_NIVEL_SEM_CAMPOS` (padrão 8) ou mais seguem mesmo sem campos de log (caso de alertas do Cognito tenant e do WAF que chegam sem `rule.groups`). Para excluir uma regra ruidosa, quebre a faixa em `APP_LOGS_REGRAS` (ex.: `100500-100630,100632-100899` exclui a 100631). Uma regra que dispara a cada requisição autenticada não deve ir para o painel; use uma regra filha para o caso que importa (ex.: rota `/admin` respondendo 2xx, nível 10).

### Falhas conhecidas (v0.84.0)
A faixa `101000-101499` é reservada para regras que vigiam a exploração de falhas já conhecidas (achados de revisão de código ainda abertos). No app elas caem na categoria **Exploração de falha conhecida** e a criticidade revista é no mínimo Alta. Inclua a faixa em `APP_LOGS_REGRAS` (ex.: `100300-100303,100500-100630,100632-100899,101000-101499`) para os alertas chegarem ao painel. As regras e os dados reais ficam fora do repositório.

O estágio (produção ou não) sai do nome do app e do log group. Quando um app de produção tem nome com hml, dev ou staging, liste-o em `APP_PRODUCAO` no `/etc/seginfo-forwarder.env`.
