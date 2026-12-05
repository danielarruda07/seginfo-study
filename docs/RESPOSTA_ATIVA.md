# Resposta Ativa (Active Response) com aprovação humana

O Wazuh detecta, o script **propõe**, um humano **aprova**. Nesta fase nada é bloqueado sozinho. Custo na AWS: zero.

## O que a segurança pode fazer (só tecnologia)
A segurança não movimenta valores. O catálogo tem apenas controles técnicos, em `packages/shared/src/respostaAtiva.ts`:

| Ação | Onde atua | Desfazer | Autonomia máxima |
|---|---|---|---|
| `notificar` | equipe | nada | automático |
| `waf-bloquear-ip` | WAF (IP set, com prazo) | remover o IP do IP set; expira sozinho | automático (confiança alta) |
| `cognito-revogar-sessoes` | Cognito `AdminUserGlobalSignOut` | o usuário entra de novo | automático (confiança alta) |
| `cognito-desabilitar-usuario` | Cognito `AdminDisableUser` | `AdminEnableUser` | aprovar (sempre humano) |

Saque, estorno e bloqueio de conta financeira ficam com a operação do negócio. A segurança só avisa (`notificar`).

## Fluxo
1. Uma regra com grupo `acao_*` (`acao_notificar`, `acao_waf_bloquear_ip`, `acao_cognito_revogar_sessoes`, `acao_cognito_desabilitar_usuario`) dispara.
2. O Active Response `seginfo-propor.py` grava uma linha JSON em `/var/ossec/logs/seginfo-propostas.json`.
3. O Wazuh lê esse arquivo de volta (`localfile`) e a regra 100800 gera um alerta de proposta.
4. O painel do app mostra a proposta. Aprovação e execução são a próxima etapa.

## Execução (próxima etapa, ainda não implementada)
- **WAF:** atualizar um IP set dedicado (`wafv2:UpdateIPSet`) com uma regra de bloqueio já existente apontando para ele. Precisa de uma role de **escrita mínima**, só nesse IP set. A role de leitura atual não serve.
- **Cognito:** `cognito-idp:AdminUserGlobalSignOut` e `AdminDisableUser`/`AdminEnableUser`, restritas ao user pool alvo.
- **Autorização:** as roles de escrita na conta da empresa precisam de aprovação do responsável por ela. O desenho recomendado é um executor pequeno (Lambda) que aceita só essas ações, com os parâmetros validados.

## Níveis de autonomia
`observar` < `sugerir` < `aprovar` < `automatico`. O padrão de qualquer ação é `sugerir`.

- Ação que tira acesso de cliente (`afetaCliente`) nunca é automática, mesmo que a configuração peça.
- Automático exige confiança alta. Acima do limite por hora (disjuntor), volta a pedir aprovação.
- Proteções: allowlist de IPs, usuários protegidos (contas de serviço e da equipe), kill switch, IP público validado, usuário e user pool validados por formato.

## Segurança do script
Os campos do alerta vêm de quem ataca. O script valida IP (`ipaddress`, só público), usuário e pool (regex fechada), não usa shell, não copia o log bruto e termina sempre com código 0.

## Instalação (manager)
1. Copiar `infra/wazuh/active-response/seginfo-propor.py` para `/var/ossec/active-response/bin/` (dono `root:wazuh`, modo 750).
2. Mesclar `ossec-resposta-ativa.xml` em `ossec.conf` e `regras-resposta-ativa.xml` em `/var/ossec/etc/rules/`. Confirme que os IDs 100800-100819 estão livres.
3. Reiniciar o manager em janela combinada: `systemctl restart wazuh-manager`.

## Teste
```bash
echo '{"command":"add","parameters":{"alert":{"rule":{"id":"100681","level":12,"groups":["acao_waf_bloquear_ip"]},"data":{"srcip":"8.8.8.8"}}}}' \
  | SEGINFO_PROPOSTAS=/tmp/p.json python3 seginfo-propor.py && cat /tmp/p.json
```
IP privado ou texto malicioso não geram proposta. Valide as regras com `wazuh-logtest`.

## Reverter
Remover o bloco do `ossec.conf` e o arquivo de regras, e reiniciar o manager.
