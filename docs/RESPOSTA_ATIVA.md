# Resposta Ativa (Active Response) com aprovação humana

O Wazuh detecta, o script **propõe**, um humano **aprova**. Nada é bloqueado sozinho nesta fase. Custo na AWS: zero.

## Fluxo
1. Uma regra com grupo `acao_*` (`acao_notificar`, `acao_bloquear_ip`, `acao_encerrar_sessoes`, `acao_reter_saque`) dispara.
2. O Active Response `seginfo-propor.py` grava uma linha JSON em `/var/ossec/logs/seginfo-propostas.json`.
3. O Wazuh lê esse arquivo de volta (`localfile`) e a regra 100800 gera um alerta de proposta.
4. O painel do app mostra a proposta. A aprovação e a execução (`PUT /active-response` na API do Wazuh) são a próxima etapa.

## Níveis de autonomia
`observar` < `sugerir` < `aprovar` < `automatico`. Definidos em `packages/shared/src/respostaAtiva.ts` (`decidir`, `POLITICA_SEGURA`).

- Ações que mexem em dinheiro (`reter-saque`, `bloquear-conta`, `estornar`) nunca são automáticas. `estornar` fica no máximo em `sugerir`.
- Automático só para `notificar` e `bloquear-ip` (reversível, com TTL), com confiança alta.
- Proteções: allowlist de IPs, disjuntor por hora, kill switch, validação de IP público (`validarIpBloqueio`).

## Segurança do script
Os campos do alerta vêm de quem ataca. O script valida o IP com `ipaddress` (só IP público), não usa shell, não copia o log bruto e termina sempre com código 0.

## Instalação (manager)
1. Copiar `infra/wazuh/active-response/seginfo-propor.py` para `/var/ossec/active-response/bin/` (dono `root:wazuh`, modo 750).
2. Mesclar `ossec-resposta-ativa.xml` em `ossec.conf` e `regras-resposta-ativa.xml` em `/var/ossec/etc/rules/`.
3. Reiniciar o manager: `systemctl restart wazuh-manager`.

## Teste
```bash
echo '{"command":"add","parameters":{"alert":{"rule":{"id":"100681","level":12,"groups":["acao_bloquear_ip"]},"data":{"srcip":"8.8.8.8"}}}}' \
  | SEGINFO_PROPOSTAS=/tmp/p.json python3 seginfo-propor.py && cat /tmp/p.json
```
IP privado ou texto malicioso não geram proposta. Use `wazuh-logtest` para validar as regras.

## Reverter
Remover o bloco do `ossec.conf` e o arquivo de regras, e reiniciar o manager.
