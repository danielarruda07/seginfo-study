import { describe, expect, it } from 'vitest';
import { analisarColeta, resumoAchados, type ColetaBruta } from '@seginfo/shared';

const AGORA = Date.parse('2026-12-05T12:00:00Z');
const ids = (c: ColetaBruta) => analisarColeta(c, AGORA).map((a) => a.id);

const aclComBypass = {
  WebACL: {
    Name: 'api-prod',
    DefaultAction: { Allow: {} },
    Rules: [
      { Name: 'Allow-CI', Priority: 0, Action: { Allow: {} }, Statement: { ByteMatchStatement: { SearchString: 'x', FieldToMatch: { SingleHeader: { Name: 'x-ci-key' } } } } },
      { Name: 'Comum', Priority: 10, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: { Name: 'AWSManagedRulesCommonRuleSet' } } },
      { Name: 'XSS', Priority: 20, Action: { Count: {} }, Statement: { XssMatchStatement: {} } },
    ],
  },
};

describe('analisarColeta: WAF', () => {
  it('acha bypass por cabeçalho, Count, falta de taxa e de log', () => {
    const r = ids({ wafAcls: [{ escopo: 'REGIONAL', regiao: 'us-east-2', acl: aclComBypass, logging: null }] });
    expect(r).toContain('waf-bypass-api-prod-Allow-CI');
    expect(r).toContain('waf-count-api-prod');
    expect(r).toContain('waf-sem-taxa-api-prod');
    expect(r).toContain('waf-sem-log-api-prod');
    expect(analisarColeta({ wafAcls: [{ escopo: 'REGIONAL', regiao: 'us-east-2', acl: aclComBypass, logging: null }] }, AGORA)[0].severidade).toBe('critica');
  });

  it('ACL bem montada não gera achado de WAF', () => {
    const boa = { WebACL: { Name: 'ok', Rules: [
      { Name: 'Comum', Priority: 0, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: {} } },
      { Name: 'Taxa', Priority: 1, Action: { Block: {} }, Statement: { RateBasedStatement: { Limit: 100 } } },
    ] } };
    expect(ids({ wafAcls: [{ escopo: 'REGIONAL', regiao: 'r', acl: boa, logging: { LoggingConfiguration: {} } }] })).toEqual([]);
  });

  it('regra que lê rótulo antes do grupo que o cria nunca dispara', () => {
    const xss = (prio: number) => ({ Name: 'Block-XSS', Priority: prio, Action: { Block: {} }, Statement: { AndStatement: { Statements: [{ LabelMatchStatement: { Scope: 'LABEL', Key: 'awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body' } }, { NotStatement: { Statement: { ByteMatchStatement: {} } } }] } } });
    const grupo = (prio: number) => ({ Name: 'Comum', Priority: prio, OverrideAction: { None: {} }, Statement: { ManagedRuleGroupStatement: { Name: 'AWSManagedRulesCommonRuleSet' } } });
    const taxa = { Name: 'Taxa', Priority: 99, Action: { Block: {} }, Statement: { RateBasedStatement: {} } };
    const monta = (rs: unknown[]) => [{ escopo: 'REGIONAL', regiao: 'r', acl: { WebACL: { Name: 'A', Rules: [...rs, taxa] } }, logging: {} }];
    expect(ids({ wafAcls: monta([xss(3), grupo(7)]) })).toContain('waf-rotulo-antes-A-Block-XSS'); // ordem errada
    expect(ids({ wafAcls: monta([grupo(2), xss(3)]) })).toEqual([]); // ordem certa
  });

  it('distribuição sem WAF', () => {
    const r = ids({ cloudfront: { DistributionList: { Items: [{ Id: 'E1', DomainName: 'a.example', WebACLId: '' }, { Id: 'E2', DomainName: 'b.example', WebACLId: 'arn:x' }] } } });
    expect(r).toEqual(['waf-sem-E1']);
  });
});

describe('analisarColeta: IAM', () => {
  const csv = [
    'user,password_enabled,mfa_active,access_key_1_active,access_key_1_last_rotated,access_key_1_last_used_date,access_key_2_active',
    '<root_account>,not_supported,false,true,2020-01-01T00:00:00+00:00,N/A,false',
    'maria,true,false,true,2026-01-01T00:00:00+00:00,2026-12-01T00:00:00+00:00,false',
    'robo,false,false,true,2026-11-20T00:00:00+00:00,2026-12-04T00:00:00+00:00,false',
  ].join('\n');
  it('raiz sem MFA e com chave, usuário sem MFA e chave velha', () => {
    const r = ids({ iamRelatorioCsv: csv });
    expect(r).toEqual(expect.arrayContaining(['iam-root-sem-mfa', 'iam-root-com-chave', 'iam-sem-mfa-maria', 'iam-chave-velha-maria-1']));
    expect(r.some((i) => i.includes('robo'))).toBe(false);
  });
});

describe('analisarColeta: auditoria, rede, dados, identidade', () => {
  it('CloudTrail ausente e GuardDuty desligado', () => {
    const r = ids({ cloudtrail: { trilhas: { trailList: [] }, status: {} }, deteccao: [{ regiao: 'us-east-2', guardduty: [], securityhub: false, config: null }] });
    expect(r).toEqual(expect.arrayContaining(['cloudtrail-ausente', 'guardduty-off-us-east-2', 'securityhub-off-us-east-2']));
    expect(r).not.toContain('config-off-us-east-2'); // null = não verificado, não é achado
  });

  it('porta sensível aberta e tudo aberto', () => {
    const dados = { SecurityGroups: [
      { GroupId: 'sg-1', GroupName: 'db', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, IpRanges: [{ CidrIp: '0.0.0.0/0' }], Ipv6Ranges: [] }] },
      { GroupId: 'sg-2', GroupName: 'web', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }], Ipv6Ranges: [] }] },
      { GroupId: 'sg-3', GroupName: 'tudo', IpPermissions: [{ IpProtocol: '-1', IpRanges: [{ CidrIp: '0.0.0.0/0' }], Ipv6Ranges: [] }] },
    ] };
    const r = ids({ gruposSeguranca: [{ regiao: 'us-east-2', dados }] });
    expect(r).toContain('sg-sg-1-5432-5432');
    expect(r).toContain('sg-tudo-sg-3');
    expect(r.some((i) => i.includes('sg-2'))).toBe(false); // 443 é esperado
  });

  it('bucket sem bloqueio, banco público e Cognito sem MFA', () => {
    const r = ids({
      s3: [{ nome: 'dados', bloqueio: null }, { nome: 'ok', bloqueio: { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } } }],
      rds: [{ regiao: 'us-east-2', dados: { DBInstances: [{ DBInstanceIdentifier: 'dex', PubliclyAccessible: true, StorageEncrypted: true, BackupRetentionPeriod: 14, DeletionProtection: true }] } }],
      cognito: [{ UserPool: { Id: 'p1', Name: 'DEX', MfaConfiguration: 'OFF', UserPoolAddOns: { AdvancedSecurityMode: 'AUDIT' }, Policies: { PasswordPolicy: { MinimumLength: 8 } } } }],
    });
    expect(r).toEqual(expect.arrayContaining(['s3-sem-bloqueio-dados', 'rds-publico-dex', 'cognito-sem-mfa-p1', 'cognito-protecao-p1', 'cognito-senha-p1']));
    expect(r).not.toContain('s3-sem-bloqueio-ok');
  });

  it('segredo em variável e logs de segurança com retenção curta', () => {
    const r = ids({
      variaveis: [{ recurso: 'apprunner:api', chaves: ['PORT', 'WEBHOOK_SECRET', 'DB_PASSWORD'] }],
      logGroups: [{ regiao: 'us-east-2', dados: { logGroups: [{ logGroupName: '/aws/apprunner/api/application', retentionInDays: 14 }, { logGroupName: '/aws/outro', retentionInDays: 7 }] } }],
    });
    expect(r).toEqual(expect.arrayContaining(['segredo-em-variavel-apprunner:api', 'logs-retencao-us-east-2']));
  });

  it('resumo conta por severidade e ordena do mais grave', () => {
    const a = analisarColeta({ s3: [{ nome: 'b', bloqueio: null }], rds: [{ regiao: 'r', dados: { DBInstances: [{ DBInstanceIdentifier: 'x', PubliclyAccessible: true, StorageEncrypted: true, BackupRetentionPeriod: 14, DeletionProtection: true }] } }] }, AGORA);
    expect(a[0].severidade).toBe('critica');
    expect(resumoAchados(a)).toEqual({ critica: 1, alta: 1, media: 0, baixa: 0 });
  });
});
