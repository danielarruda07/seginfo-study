/**
 * Análise de postura de segurança da AWS a partir de uma COLETA SOMENTE LEITURA (script `infra/aws-scan/coletar.ps1`).
 * Funções puras: recebem a saída bruta dos comandos `aws ... --output json` e devolvem achados com evidência e correção.
 * Nada aqui fala com a AWS. A coleta nunca guarda valores de variáveis de ambiente, só os nomes.
 */

export type SeveridadeAws = 'critica' | 'alta' | 'media' | 'baixa';
export interface AchadoAws {
  id: string;
  severidade: SeveridadeAws;
  area: string;
  recurso: string;
  titulo: string;
  evidencia: string;
  correcao: string;
}

export interface ColetaBruta {
  geradoEm?: string;
  regioes?: string[];
  /** CSV do relatório de credenciais do IAM, já decodificado. */
  iamRelatorioCsv?: string;
  /** Saída de `cloudfront list-distributions`. */
  cloudfront?: unknown;
  /** `acl` é a saída de `wafv2 get-web-acl`; `logging` a de `get-logging-configuration` (null se não houver). */
  wafAcls?: { escopo: string; regiao: string; acl: unknown; logging: unknown | null }[];
  cloudtrail?: { trilhas: unknown; status: Record<string, unknown> };
  /** null = não foi possível verificar (sem permissão). */
  deteccao?: { regiao: string; guardduty: string[] | null; securityhub: boolean | null; config: boolean | null }[];
  gruposSeguranca?: { regiao: string; dados: unknown }[];
  s3?: { nome: string; bloqueio: unknown | null }[];
  /** Saídas de `cognito-idp describe-user-pool`. */
  cognito?: unknown[];
  rds?: { regiao: string; dados: unknown }[];
  logGroups?: { regiao: string; dados: unknown }[];
  /** Só os NOMES das variáveis de ambiente de cada recurso. */
  variaveis?: { recurso: string; chaves: string[] }[];
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const DIA = 86_400_000;

export const ORDEM_SEVERIDADE: Record<SeveridadeAws, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };

const PORTAS_SENSIVEIS: Record<number, string> = {
  22: 'SSH', 3389: 'RDP', 445: 'SMB', 1433: 'SQL Server', 3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 27017: 'MongoDB', 9200: 'Elasticsearch', 5900: 'VNC',
};
/** Grupo gerenciado -> espaço de nomes dos rótulos que ele cria (awswaf:managed:aws:<espaço>:...). */
const ROTULO_DO_GRUPO: Record<string, string> = {
  AWSManagedRulesCommonRuleSet: 'core-rule-set', AWSManagedRulesSQLiRuleSet: 'sql-database', AWSManagedRulesKnownBadInputsRuleSet: 'known-bad-inputs',
  AWSManagedRulesAmazonIpReputationList: 'amazon-ip-list', AWSManagedRulesAnonymousIpList: 'anonymous-ip-list', AWSManagedRulesPHPRuleSet: 'php-app',
  AWSManagedRulesWordPressRuleSet: 'wordpress-app', AWSManagedRulesLinuxRuleSet: 'linux-os', AWSManagedRulesUnixRuleSet: 'posix-os',
  AWSManagedRulesWindowsRuleSet: 'windows-os', AWSManagedRulesBotControlRuleSet: 'bot-control',
};
const NOME_DE_SEGREDO = /(secret|passw(or)?d|passwd|token|api[_-]?key|private[_-]?key|credential)/i;
const LOG_DE_SEGURANCA = /(apprunner|cognito|waf|cloudtrail|audit|rds|api-?gateway|lambda)/i;

// ----------------------------------------------------------------------------- IAM

function analisarIam(csv: string | undefined, agora: number): AchadoAws[] {
  if (!csv?.trim()) return [];
  const [cab, ...linhas] = csv.trim().split(/\r?\n/);
  const cols = cab.split(',');
  const idx = (n: string) => cols.indexOf(n);
  const out: AchadoAws[] = [];
  const dias = (iso: string) => (iso && iso !== 'N/A' && iso !== 'no_information' && !Number.isNaN(Date.parse(iso)) ? (agora - Date.parse(iso)) / DIA : null);
  for (const l of linhas) {
    const c = l.split(',');
    const g = (n: string) => c[idx(n)] ?? '';
    const user = g('user');
    const raiz = user === '<root_account>';
    if (raiz && g('mfa_active') !== 'true') out.push({ id: 'iam-root-sem-mfa', severidade: 'critica', area: 'iam', recurso: 'conta raiz', titulo: 'Conta raiz sem MFA', evidencia: 'mfa_active=false na conta raiz', correcao: 'Ativar MFA (de preferência chave física) na conta raiz.' });
    if (raiz && (g('access_key_1_active') === 'true' || g('access_key_2_active') === 'true')) out.push({ id: 'iam-root-com-chave', severidade: 'critica', area: 'iam', recurso: 'conta raiz', titulo: 'Conta raiz com chave de acesso ativa', evidencia: 'access_key_*_active=true na conta raiz', correcao: 'Apagar as chaves da conta raiz e usar usuários e papéis.' });
    if (!raiz && g('password_enabled') === 'true' && g('mfa_active') !== 'true') out.push({ id: `iam-sem-mfa-${user}`, severidade: 'alta', area: 'iam', recurso: user, titulo: 'Usuário com senha de console e sem MFA', evidencia: 'password_enabled=true, mfa_active=false', correcao: 'Exigir MFA (política com condição aws:MultiFactorAuthPresent).' });
    for (const k of ['1', '2']) {
      if (g(`access_key_${k}_active`) !== 'true') continue;
      const idade = dias(g(`access_key_${k}_last_rotated`));
      const uso = dias(g(`access_key_${k}_last_used_date`));
      if (idade !== null && idade > 90) out.push({ id: `iam-chave-velha-${user}-${k}`, severidade: 'media', area: 'iam', recurso: user, titulo: 'Chave de acesso sem rotação há mais de 90 dias', evidencia: `${Math.floor(idade)} dias desde a criação ou rotação`, correcao: 'Rotacionar a chave e preferir credenciais temporárias (papéis).' });
      if (!raiz && (uso === null ? (idade ?? 0) > 30 : uso > 90)) out.push({ id: `iam-chave-parada-${user}-${k}`, severidade: 'media', area: 'iam', recurso: user, titulo: 'Chave de acesso ativa e sem uso', evidencia: uso === null ? 'nunca foi usada' : `último uso há ${Math.floor(uso)} dias`, correcao: 'Desativar e apagar a chave que ninguém usa.' });
    }
  }
  return out;
}

// ----------------------------------------------------------------------------- WAF

function acharStatements(st: unknown, chave: string): Obj[] {
  const s = obj(st);
  const aqui = s[chave] ? [obj(s[chave])] : [];
  const filhos = [
    ...arr(obj(s.AndStatement).Statements), ...arr(obj(s.OrStatement).Statements),
    ...(s.NotStatement ? [obj(s.NotStatement).Statement] : []),
    ...(s.RateBasedStatement ? [obj(s.RateBasedStatement).ScopeDownStatement] : []),
  ];
  return [...aqui, ...filhos.flatMap((f) => (f ? acharStatements(f, chave) : []))];
}

function analisarWaf(c: ColetaBruta): AchadoAws[] {
  const out: AchadoAws[] = [];
  for (const d of arr(obj(c.cloudfront).DistributionList ? obj(obj(c.cloudfront).DistributionList).Items : [])) {
    const x = obj(d);
    if (!str(x.WebACLId)) out.push({ id: `waf-sem-${str(x.Id)}`, severidade: 'alta', area: 'waf', recurso: `${str(x.Id)} (${str(x.DomainName)})`, titulo: 'Distribuição CloudFront sem WAF', evidencia: 'WebACLId vazio', correcao: 'Associar uma Web ACL com regras gerenciadas e limite de taxa.' });
  }
  for (const w of c.wafAcls ?? []) {
    const acl = obj(obj(w.acl).WebACL);
    const nome = `${str(acl.Name)} (${w.escopo}/${w.regiao})`;
    const regras = arr(acl.Rules).map(obj);
    const acao = (r: Obj) => Object.keys(obj(r.Action))[0] ?? (obj(r.OverrideAction).Count ? 'ManagedCount' : 'Managed');
    const permitir = regras.filter((r) => acao(r) === 'Allow');
    const bloqueios = regras.filter((r) => ['Block', 'Managed'].includes(acao(r)));
    for (const r of permitir) {
      const cab = acharStatements(r.Statement, 'ByteMatchStatement').filter((b) => obj(obj(b.FieldToMatch).SingleHeader).Name);
      const antes = bloqueios.filter((b) => Number(b.Priority) > Number(r.Priority));
      if (cab.length) out.push({ id: `waf-bypass-${str(acl.Name)}-${str(r.Name)}`, severidade: 'critica', area: 'waf', recurso: nome, titulo: 'Regra Allow por cabeçalho pula o WAF inteiro', evidencia: `regra "${str(r.Name)}" (prioridade ${r.Priority}) permite por cabeçalho "${str(obj(obj(cab[0].FieldToMatch).SingleHeader).Name)}" e antecede ${antes.length} regra(s) de bloqueio`, correcao: 'Remover o bypass ou restringir também por IP de origem do CI; rotacionar o valor do cabeçalho.' });
      else if (antes.length) out.push({ id: `waf-allow-antes-${str(acl.Name)}-${str(r.Name)}`, severidade: 'alta', area: 'waf', recurso: nome, titulo: 'Regra Allow avaliada antes de regras de bloqueio', evidencia: `"${str(r.Name)}" (prioridade ${r.Priority}) encerra a avaliação e as ${antes.length} regra(s) seguinte(s) nunca rodam para esse tráfego`, correcao: 'Reordenar: regras de bloqueio primeiro, Allow específico depois.' });
    }
    // Regra que lê um RÓTULO de grupo gerenciado só funciona se o grupo rodar ANTES dela (menor prioridade).
    const produtores = new Map<string, number>();
    for (const r of regras) for (const g of acharStatements(r.Statement, 'ManagedRuleGroupStatement')) { const ns = ROTULO_DO_GRUPO[str(g.Name)]; if (ns) produtores.set(ns, Number(r.Priority)); }
    for (const r of regras) {
      for (const l of acharStatements(r.Statement, 'LabelMatchStatement')) {
        const ns = /^awswaf:managed:aws:([a-z0-9-]+):/.exec(str(l.Key))?.[1];
        const prioDoGrupo = ns ? produtores.get(ns) : undefined;
        if (ns && prioDoGrupo !== undefined && prioDoGrupo > Number(r.Priority)) {
          out.push({ id: `waf-rotulo-antes-${str(acl.Name)}-${str(r.Name)}`, severidade: 'alta', area: 'waf', recurso: nome, titulo: 'Regra lê um rótulo que só é criado depois dela: nunca dispara', evidencia: `"${str(r.Name)}" (prioridade ${r.Priority}) casa o rótulo do grupo "${ns}", que roda na prioridade ${prioDoGrupo}`, correcao: 'Colocar a regra DEPOIS do grupo gerenciado (prioridade maior) e testar com uma requisição que deveria ser bloqueada.' });
          break;
        }
      }
    }
    const contando = regras.filter((r) => ['Count', 'ManagedCount'].includes(acao(r))).map((r) => str(r.Name));
    if (contando.length) out.push({ id: `waf-count-${str(acl.Name)}`, severidade: 'media', area: 'waf', recurso: nome, titulo: 'Regras em modo Count (só observam, não bloqueiam)', evidencia: contando.join(', '), correcao: 'Revisar as métricas em Count e promover a Block o que já tem confiança.' });
    if (!regras.some((r) => acharStatements(r.Statement, 'RateBasedStatement').length)) out.push({ id: `waf-sem-taxa-${str(acl.Name)}`, severidade: 'media', area: 'waf', recurso: nome, titulo: 'Web ACL sem regra de limite de taxa', evidencia: 'nenhuma RateBasedStatement', correcao: 'Adicionar limite por IP em login, recuperação de senha e emissão de chave de API.' });
    if (!w.logging) out.push({ id: `waf-sem-log-${str(acl.Name)}`, severidade: 'media', area: 'waf', recurso: nome, titulo: 'Web ACL sem log', evidencia: 'get-logging-configuration não retornou configuração', correcao: 'Ativar log para o Firehose (filtrando para BLOCK e COUNT) e redigir cabeçalhos sensíveis.' });
  }
  return out;
}

// ----------------------------------------------------------------------------- auditoria e detecção

function analisarAuditoria(c: ColetaBruta): AchadoAws[] {
  const out: AchadoAws[] = [];
  if (c.cloudtrail) {
    const trilhas = arr(obj(c.cloudtrail.trilhas).trailList).map(obj);
    const logando = trilhas.filter((t) => obj(c.cloudtrail?.status[str(t.Name)]).IsLogging === true);
    if (logando.length === 0) out.push({ id: 'cloudtrail-ausente', severidade: 'critica', area: 'auditoria', recurso: 'CloudTrail', titulo: 'Nenhuma trilha do CloudTrail em funcionamento', evidencia: `${trilhas.length} trilha(s) encontrada(s), nenhuma registrando`, correcao: 'Criar trilha multirregião com validação de arquivos, em bucket com Object Lock; sem ela, o histórico se perde em 90 dias.' });
    else if (!logando.some((t) => t.IsMultiRegionTrail === true)) out.push({ id: 'cloudtrail-regional', severidade: 'media', area: 'auditoria', recurso: 'CloudTrail', titulo: 'Trilha do CloudTrail só de uma região', evidencia: 'nenhuma trilha ativa é multirregião', correcao: 'Tornar a trilha multirregião.' });
  }
  for (const d of c.deteccao ?? []) {
    if (d.guardduty !== null && d.guardduty.length === 0) out.push({ id: `guardduty-off-${d.regiao}`, severidade: 'alta', area: 'deteccao', recurso: d.regiao, titulo: 'GuardDuty desligado', evidencia: 'list-detectors vazio', correcao: 'Ativar o GuardDuty (com proteção de S3) na região.' });
    if (d.securityhub === false) out.push({ id: `securityhub-off-${d.regiao}`, severidade: 'media', area: 'deteccao', recurso: d.regiao, titulo: 'Security Hub desligado ou sem acesso', evidencia: 'describe-hub não respondeu', correcao: 'Ativar com o padrão FSBP e confirmar a permissão de leitura.' });
    if (d.config === false) out.push({ id: `config-off-${d.regiao}`, severidade: 'media', area: 'deteccao', recurso: d.regiao, titulo: 'AWS Config não está gravando', evidencia: 'nenhum recorder em gravação', correcao: 'Ativar o recorder para todos os recursos.' });
  }
  for (const reg of c.logGroups ?? []) {
    const curtos = arr(obj(reg.dados).logGroups).map(obj).filter((g) => LOG_DE_SEGURANCA.test(str(g.logGroupName)) && typeof g.retentionInDays === 'number' && (g.retentionInDays as number) < 30);
    if (curtos.length) out.push({ id: `logs-retencao-${reg.regiao}`, severidade: 'media', area: 'auditoria', recurso: reg.regiao, titulo: 'Logs de segurança com retenção curta', evidencia: `${curtos.length} grupo(s) com menos de 30 dias, p. ex. ${str(curtos[0].logGroupName)} (${curtos[0].retentionInDays} dias)`, correcao: 'Subir a retenção (90 dias ou mais) ou exportar para o S3: o ataque de ontem some do log antes da investigação terminar.' });
  }
  return out;
}

// ----------------------------------------------------------------------------- rede, dados e identidade

function analisarRede(c: ColetaBruta): AchadoAws[] {
  const out: AchadoAws[] = [];
  for (const r of c.gruposSeguranca ?? []) {
    for (const g of arr(obj(r.dados).SecurityGroups).map(obj)) {
      for (const p of arr(g.IpPermissions).map(obj)) {
        const aberto = [...arr(p.IpRanges).map((x) => str(obj(x).CidrIp)), ...arr(p.Ipv6Ranges).map((x) => str(obj(x).CidrIpv6))].some((x) => x === '0.0.0.0/0' || x === '::/0');
        if (!aberto) continue;
        const de = typeof p.FromPort === 'number' ? p.FromPort : 0;
        const ate = typeof p.ToPort === 'number' ? p.ToPort : 65535;
        const todas = str(p.IpProtocol) === '-1' || (de === 0 && ate >= 65535);
        const sensiveis = Object.keys(PORTAS_SENSIVEIS).map(Number).filter((n) => n >= de && n <= ate);
        if (todas) out.push({ id: `sg-tudo-${str(g.GroupId)}`, severidade: 'critica', area: 'rede', recurso: `${str(g.GroupId)} (${r.regiao})`, titulo: 'Security group aberto para a internet em todas as portas', evidencia: `${str(g.GroupName)}: ${str(p.IpProtocol)} de 0.0.0.0/0`, correcao: 'Restringir a origens conhecidas e às portas necessárias.' });
        else if (sensiveis.length) out.push({ id: `sg-${str(g.GroupId)}-${de}-${ate}`, severidade: 'alta', area: 'rede', recurso: `${str(g.GroupId)} (${r.regiao})`, titulo: `Porta sensível aberta para a internet (${sensiveis.map((n) => PORTAS_SENSIVEIS[n]).join(', ')})`, evidencia: `${str(g.GroupName)}: portas ${de}-${ate} de 0.0.0.0/0 ou ::/0`, correcao: 'Fechar para a internet; acesso administrativo por VPN ou Session Manager.' });
      }
    }
  }
  return out;
}

function analisarDados(c: ColetaBruta): AchadoAws[] {
  const out: AchadoAws[] = [];
  for (const b of c.s3 ?? []) {
    const cfg = obj(obj(b.bloqueio).PublicAccessBlockConfiguration);
    const campos = ['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'];
    if (!b.bloqueio) out.push({ id: `s3-sem-bloqueio-${b.nome}`, severidade: 'alta', area: 'dados', recurso: b.nome, titulo: 'Bucket sem bloqueio de acesso público', evidencia: 'sem PublicAccessBlockConfiguration (confirme se a conta tem bloqueio global)', correcao: 'Ativar os 4 bloqueios no bucket e na conta.' });
    else if (campos.some((k) => cfg[k] !== true)) out.push({ id: `s3-bloqueio-parcial-${b.nome}`, severidade: 'media', area: 'dados', recurso: b.nome, titulo: 'Bloqueio de acesso público incompleto', evidencia: campos.filter((k) => cfg[k] !== true).join(', ') + ' desligado(s)', correcao: 'Ligar os 4 bloqueios.' });
  }
  for (const r of c.rds ?? []) {
    for (const i of arr(obj(r.dados).DBInstances).map(obj)) {
      const rec = `${str(i.DBInstanceIdentifier)} (${r.regiao})`;
      if (i.PubliclyAccessible === true) out.push({ id: `rds-publico-${str(i.DBInstanceIdentifier)}`, severidade: 'critica', area: 'dados', recurso: rec, titulo: 'Banco acessível pela internet', evidencia: 'PubliclyAccessible=true', correcao: 'Colocar em sub-rede privada e abrir só para a aplicação.' });
      if (i.StorageEncrypted === false) out.push({ id: `rds-sem-cripto-${str(i.DBInstanceIdentifier)}`, severidade: 'alta', area: 'dados', recurso: rec, titulo: 'Banco sem criptografia em repouso', evidencia: 'StorageEncrypted=false', correcao: 'Restaurar um snapshot criptografado e trocar.' });
      if (Number(i.BackupRetentionPeriod) < 7) out.push({ id: `rds-backup-${str(i.DBInstanceIdentifier)}`, severidade: 'media', area: 'dados', recurso: rec, titulo: 'Retenção de backup menor que 7 dias', evidencia: `BackupRetentionPeriod=${i.BackupRetentionPeriod}`, correcao: 'Subir a retenção e testar a restauração.' });
      if (i.DeletionProtection === false) out.push({ id: `rds-sem-protecao-${str(i.DBInstanceIdentifier)}`, severidade: 'baixa', area: 'dados', recurso: rec, titulo: 'Banco sem proteção contra exclusão', evidencia: 'DeletionProtection=false', correcao: 'Ligar a proteção.' });
    }
  }
  return out;
}

function analisarIdentidade(c: ColetaBruta): AchadoAws[] {
  const out: AchadoAws[] = [];
  for (const p of c.cognito ?? []) {
    const pool = obj(obj(p).UserPool);
    const rec = `${str(pool.Name)} (${str(pool.Id)})`;
    const mfa = str(pool.MfaConfiguration);
    if (mfa === 'OFF') out.push({ id: `cognito-sem-mfa-${str(pool.Id)}`, severidade: 'alta', area: 'identidade', recurso: rec, titulo: 'Pool do Cognito sem MFA', evidencia: 'MfaConfiguration=OFF', correcao: 'Exigir MFA ao menos para operações sensíveis e para contas de equipe.' });
    else if (mfa === 'OPTIONAL') out.push({ id: `cognito-mfa-opcional-${str(pool.Id)}`, severidade: 'media', area: 'identidade', recurso: rec, titulo: 'MFA opcional no Cognito', evidencia: 'MfaConfiguration=OPTIONAL', correcao: 'Tornar obrigatório para saque e troca de dados sensíveis.' });
    if (str(obj(pool.UserPoolAddOns).AdvancedSecurityMode) !== 'ENFORCED') out.push({ id: `cognito-protecao-${str(pool.Id)}`, severidade: 'media', area: 'identidade', recurso: rec, titulo: 'Proteção avançada do Cognito não está em modo ENFORCED', evidencia: `AdvancedSecurityMode=${str(obj(pool.UserPoolAddOns).AdvancedSecurityMode) || 'OFF'}`, correcao: 'Ligar em ENFORCED (bloqueio de credencial vazada e de login de risco alto).' });
    if (Number(obj(obj(pool.Policies).PasswordPolicy).MinimumLength) < 10) out.push({ id: `cognito-senha-${str(pool.Id)}`, severidade: 'baixa', area: 'identidade', recurso: rec, titulo: 'Senha mínima menor que 10 caracteres', evidencia: `MinimumLength=${obj(obj(pool.Policies).PasswordPolicy).MinimumLength}`, correcao: 'Subir para 12 ou mais e checar contra senhas vazadas.' });
  }
  for (const v of c.variaveis ?? []) {
    const suspeitas = v.chaves.filter((k) => NOME_DE_SEGREDO.test(k));
    if (suspeitas.length) out.push({ id: `segredo-em-variavel-${v.recurso}`, severidade: 'alta', area: 'identidade', recurso: v.recurso, titulo: 'Segredo provável em variável de ambiente', evidencia: `nomes: ${suspeitas.join(', ')} (valores não foram coletados)`, correcao: 'Mover para o Secrets Manager ou SSM Parameter Store e ler em tempo de execução; rotacionar o valor.' });
  }
  return out;
}

// ----------------------------------------------------------------------------- entrada

export function analisarColeta(c: ColetaBruta, agora = Date.now()): AchadoAws[] {
  return [...analisarIam(c.iamRelatorioCsv, agora), ...analisarWaf(c), ...analisarAuditoria(c), ...analisarRede(c), ...analisarDados(c), ...analisarIdentidade(c)]
    .sort((a, b) => ORDEM_SEVERIDADE[a.severidade] - ORDEM_SEVERIDADE[b.severidade] || a.id.localeCompare(b.id));
}

export function resumoAchados(a: readonly AchadoAws[]): Record<SeveridadeAws, number> {
  const r: Record<SeveridadeAws, number> = { critica: 0, alta: 0, media: 0, baixa: 0 };
  for (const x of a) r[x.severidade]++;
  return r;
}
