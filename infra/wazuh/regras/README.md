# Regras locais do Wazuh (cópia do manager)

Cópia dos arquivos de `/var/ossec/etc/rules/` da VM 810 (Wazuh 4.14.10), feita em 2026-12-06 para versionamento.

- A VM é a fonte da configuração em produção. Esta pasta é só cópia de referência.
- Não inclui `local_rules.xml` (template padrão do Wazuh) nem `zz_teste_ar.xml` (teste).
- Para aplicar uma mudança: editar aqui, validar com `wazuh-analysisd -t` na VM e só então copiar, com backup do arquivo atual.
- Regra sem fonte de log fica bloqueada (ver docs/ETHER).
