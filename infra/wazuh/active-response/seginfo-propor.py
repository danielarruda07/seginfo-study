#!/usr/bin/env python3
"""Active Response do Wazuh que SÓ PROPÕE: não bloqueia, não apaga, não chama nenhum serviço.

Para cada alerta de uma regra marcada com um grupo `acao_*`, grava UMA linha JSON em
/var/ossec/logs/seginfo-propostas.json. O Wazuh lê esse arquivo de volta (localfile), a proposta vira
um alerta próprio e aparece no painel do app, onde um humano aprova ou recusa.

Segurança:
  - Os campos do alerta vêm de quem ataca: o IP é validado com `ipaddress` e só IP público passa.
  - Não usa shell nem subprocess. Não copia o texto bruto do log (pode ter dado pessoal).
  - Qualquer erro termina em silêncio com código 0: um erro aqui nunca pode derrubar o manager.
"""
import ipaddress
import json
import os
import re
import sys
from datetime import datetime, timezone

SAIDA = os.environ.get("SEGINFO_PROPOSTAS", "/var/ossec/logs/seginfo-propostas.json")
TTL_PADRAO_MIN = 60

# grupo na regra -> ação do catálogo (packages/shared/src/respostaAtiva.ts)
ACOES = {
    "acao_notificar": "notificar",
    "acao_waf_bloquear_ip": "waf-bloquear-ip",
    "acao_cognito_revogar_sessoes": "cognito-revogar-sessoes",
    "acao_cognito_desabilitar_usuario": "cognito-desabilitar-usuario",
}
ACOES_COM_USUARIO = ("cognito-revogar-sessoes", "cognito-desabilitar-usuario")
RE_USUARIO = re.compile(r"^[A-Za-z0-9_.@+-]{1,128}$")
RE_POOL = re.compile(r"^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]{4,32}$")


def texto_valido(valor, padrao):
    return valor if isinstance(valor, str) and padrao.match(valor) else None


def ip_publico(texto):
    try:
        ip = ipaddress.ip_address(str(texto).strip())
    except ValueError:
        return None
    return str(ip) if ip.is_global else None


def primeiro(dados, *chaves):
    for chave in chaves:
        valor = dados.get(chave)
        if isinstance(valor, str) and valor:
            return valor
    return None


def montar(alerta):
    regra = alerta.get("rule") or {}
    grupos = regra.get("groups") or []
    acao = next((ACOES[g] for g in grupos if g in ACOES), None)
    if acao is None:
        return None
    dados = alerta.get("data") or {}
    dex = dados.get("dex") if isinstance(dados.get("dex"), dict) else {}
    ip = ip_publico(primeiro(dados, "srcip", "ip", "src_ip") or primeiro(dex, "ip") or "")
    if acao == "waf-bloquear-ip" and ip is None:
        return None  # sem IP público válido não há o que propor
    usuario = pool = None
    if acao in ACOES_COM_USUARIO:
        usuario = texto_valido(primeiro(dex, "user_id", "username") or primeiro(dados, "user_id", "username", "userName"), RE_USUARIO)
        pool = texto_valido(primeiro(dex, "user_pool_id") or primeiro(dados, "userPoolId", "user_pool_id"), RE_POOL)
        if usuario is None:
            return None  # sem usuário válido não há o que propor
    return {
        "seginfo_resposta": {
            "estado": "proposta",
            "acao": acao,
            "ip": ip,
            "usuario": usuario,
            "pool_id": pool,
            "regra_id": str(regra.get("id", "")),
            "regra_nivel": regra.get("level"),
            "descricao": str(regra.get("description", ""))[:200],
            "agente": str((alerta.get("agent") or {}).get("name", ""))[:80],
            "ttl_min": TTL_PADRAO_MIN if acao == "waf-bloquear-ip" else None,
            "quando": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
    }


def main():
    try:
        mensagem = json.loads(sys.stdin.readline())
        if mensagem.get("command") != "add":
            return
        proposta = montar((mensagem.get("parameters") or {}).get("alert") or {})
        if proposta is None:
            return
        with open(SAIDA, "a", encoding="utf-8") as f:
            f.write(json.dumps(proposta, ensure_ascii=False) + "\n")
    except Exception:
        return


if __name__ == "__main__":
    main()
    sys.exit(0)
