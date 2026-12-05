/**
 * Análise sobre os achados: reimportar o Prowler no ciclo dos achados, cadeias de ataque e metas de mitigação.
 * Funções puras, sem rede nem banco. O catálogo de cadeias é genérico: não tem conta, IP nem nome de cliente.
 */
import type { SeveridadeAws } from './awsPostura';
import { estaAberto, type RegistroAchado } from './achados';

// ----------------------------------------------------------------------------- utilidades

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Corta como o gerador do consolidado (mesmo resultado, para a chave ficar estável). */
export const cortar = (s: string | undefined, n: number): string => {
  const t = (s ?? '').trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};
/** Número de conta AWS (12 dígitos) sempre sai mascarado, em qualquer importação. */
export const mascararConta12 = (s: string): string => s.replace(/\b\d{12}\b/g, '************');

const SEVS: readonly SeveridadeAws[] = ['critica', 'alta', 'media', 'baixa'];
const PESO: Record<SeveridadeAws, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };

// ----------------------------------------------------------------------------- Prowler para achados

export interface AchadoVarredura { id: string; severidade: SeveridadeAws; area: string; recurso: string; titulo: string; nota: string; frameworks: string[] }

export const PREFIXO_PROWLER = 'prowler:';
export const PREFIXO_COLETA = 'coleta:';
export const RECURSO_AGRUPADO = 'conta inteira';

const SEV_PROWLER: Record<string, SeveridadeAws> = { critical: 'critica', high: 'alta', medium: 'media', low: 'baixa' };
const AREAS: Record<string, string> = {
  awslambda: 'Lambda', s3: 'S3', iam: 'IAM', rds: 'RDS', ec2: 'Rede/EC2', vpc: 'Rede/EC2', cloudfront: 'CloudFront/WAF', wafv2: 'CloudFront/WAF',
  guardduty: 'Detecção e logs', securityhub: 'Detecção e logs', cloudtrail: 'Detecção e logs', config: 'Detecção e logs', secretsmanager: 'Segredos',
  amplify: 'Amplify', apigateway: 'API Gateway', apigatewayv2: 'API Gateway', ecs: 'Contêineres', ecr: 'Contêineres', cloudwatch: 'Logs', kms: 'KMS',
  sns: 'Mensageria', sqs: 'Mensageria', organizations: 'Organização', cognito: 'Cognito', bedrock: 'IA/Bedrock', bedrockagentcore: 'IA/Bedrock',
};
const ATTACK: readonly [RegExp, string[]][] = [
  [/no_secrets|secrets_in/, ['T1552.001']], [/secretsmanager/, ['T1552']], [/s3_.*public|public_list|public_access/, ['T1530']],
  [/privilege_escalation|administrator|administrative|iam_policy|permissive_role/, ['T1098', 'T1078.004']], [/mfa|temporary_credentials|access_key/, ['T1078.004']],
  [/guardduty|cloudtrail|securityhub|^config_/, ['T1562.008']], [/rds_.*(encrypt|transport|snapshot)/, ['T1530', 'T1040']],
  [/lambda.*(url|publicly)/, ['T1190']], [/securitygroup|networkacl|subnet|vpc_endpoint/, ['T1190', 'T1021']], [/imdsv2/, ['T1552.005']],
  [/cloudfront|waf/, ['T1190']],
];

const titulo1 = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);
const areaDe = (servico: string) => AREAS[servico.toLowerCase()] ?? (titulo1(servico || 'Outros')).slice(0, 60);
const attackDe = (check: string) => ATTACK.find(([re]) => re.test(check))?.[1] ?? [];

function frameworksDe(compliance: string, check: string): string[] {
  const out = [...attackDe(check)];
  for (const parte of (compliance || '').split('|')) {
    const nome = parte.split(':')[0].trim();
    if (/^(CIS|PCI|NIST|ISO|SOC|AWS-Well|AWS-Foundational)/.test(nome) && !out.includes(nome.slice(0, 40))) out.push(nome.slice(0, 40));
    if (out.length >= 8) break;
  }
  return out.slice(0, 12).map((f) => cortar(f, 40));
}

function nomeRecurso(r: Record<string, string>): string {
  let n = (r.RESOURCE_NAME ?? '').trim();
  if (!n) {
    const uid = (r.RESOURCE_UID ?? '').trim().replace(/\/+$/, '');
    n = uid ? (uid.split(/[/:]/).pop() ?? '') : '';
  }
  return mascararConta12(n).slice(0, 200) || RECURSO_AGRUPADO;
}

const dataBr = (s: string | undefined) => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '';
};

/**
 * Converte as linhas de um CSV do Prowler (cabeçalho em maiúsculas, como o Prowler grava) em achados com chave estável.
 * Mesma regra do gerador do consolidado: crítico sempre por recurso; alto por recurso se tiver até 6 ocorrências; o resto
 * agrupado por verificação. Se a verificação já existe no acompanhamento, mantém a granularidade de antes, para a mesma
 * falha não virar "nova" (e a antiga "corrigida") só porque o número de recursos mudou.
 */
export function achadosDoProwler(linhas: readonly Record<string, string>[], existentes: readonly { chave: string }[] = []): AchadoVarredura[] {
  const porCheck = new Map<string, Record<string, string>[]>();
  for (const r of linhas) {
    if ((r.STATUS ?? '').toUpperCase() !== 'FAIL' || !r.CHECK_ID) continue;
    const l = porCheck.get(r.CHECK_ID) ?? [];
    l.push(r);
    porCheck.set(r.CHECK_ID, l);
  }
  const granularidade = new Map<string, 'recurso' | 'grupo'>();
  for (const e of existentes) {
    if (!e.chave.startsWith(PREFIXO_PROWLER)) continue;
    const [id, recurso] = [e.chave.slice(0, e.chave.indexOf('|')), e.chave.slice(e.chave.indexOf('|') + 1)];
    granularidade.set(id, recurso === RECURSO_AGRUPADO ? 'grupo' : 'recurso');
  }
  const out: AchadoVarredura[] = [];
  const vistos = new Set<string>();
  for (const [check, rs] of porCheck) {
    const r0 = rs[0];
    const sev = SEV_PROWLER[(r0.SEVERITY ?? '').toLowerCase()] ?? 'baixa';
    const id = cortar(PREFIXO_PROWLER + check, 120);
    const area = cortar(areaDe(r0.SERVICE_NAME ?? ''), 60);
    const frameworks = frameworksDe(r0.COMPLIANCE ?? '', check);
    const quando = dataBr(r0.TIMESTAMP);
    const nota = [
      ['Necessidade: ', cortar(r0.DESCRIPTION, 380)], ['Risco: ', cortar(r0.RISK, 380)],
      ['Correção: ', cortar(r0.REMEDIATION_RECOMMENDATION_TEXT, 380)], ['Fonte: ', `Prowler${quando ? ` (${quando})` : ''}, verificação ${check}`],
    ].filter(([, v]) => v).map(([k, v]) => k + v).join('\n');
    const titulo = r0.CHECK_TITLE || check;
    const anterior = granularidade.get(id);
    const individual = anterior ? anterior === 'recurso' : sev === 'critica' || (sev === 'alta' && rs.length <= 6);
    const add = (a: AchadoVarredura) => { const k = `${a.id}|${a.recurso}`; if (!vistos.has(k)) { vistos.add(k); out.push(a); } };
    if (individual) {
      for (const r of rs) add({ id, severidade: sev, area, recurso: cortar(nomeRecurso(r), 200), titulo: cortar(titulo, 300), nota: cortar(nota, 2000), frameworks });
    } else {
      const nomes = [...new Set(rs.map(nomeRecurso))].sort();
      const regioes = new Set(rs.map((r) => r.REGION).filter(Boolean));
      const lista = nomes.slice(0, 25).join(', ') + (nomes.length > 25 ? ` … (+${nomes.length - 25})` : '');
      const escopo = `${rs.length} ocorrência(s)${regioes.size > 1 ? ` em ${regioes.size} região(ões)` : ''}`;
      add({ id, severidade: sev, area, recurso: RECURSO_AGRUPADO, titulo: cortar(`${titulo} (${rs.length})`, 300), nota: cortar(`${escopo}. Afetados: ${lista}\n${nota}`, 2000), frameworks });
    }
  }
  return out.sort((a, b) => PESO[a.severidade] - PESO[b.severidade] || a.id.localeCompare(b.id) || a.recurso.localeCompare(b.recurso));
}

/** Converte uma tabela (primeira linha = cabeçalho) em objetos por nome de coluna. */
export function linhasPorCabecalho(tabela: readonly string[][]): Record<string, string>[] {
  if (tabela.length < 2) return [];
  const cab = tabela[0].map((h) => h.trim().toUpperCase());
  return tabela.slice(1).filter((l) => l.length > 1).map((l) => Object.fromEntries(cab.map((h, i) => [h, (l[i] ?? '').trim()])));
}

/**
 * Qual máscara os achados já guardados de uma fonte usam. Importar com outra máscara muda a chave de tudo:
 * cada achado viraria "novo" e o antigo "corrigido".
 */
export function mascaraPadrao(existentes: readonly { chave: string }[], prefixo: string): 'mascarado' | 'sem-mascara' | 'indefinido' {
  const da = existentes.filter((e) => e.chave.startsWith(prefixo));
  if (da.length === 0) return 'indefinido';
  return da.some((e) => e.chave.slice(e.chave.indexOf('|') + 1).includes('***')) ? 'mascarado' : 'sem-mascara';
}

// ----------------------------------------------------------------------------- cadeias de ataque

export interface PassoCadeia { nome: string; casa: string[]; quebra: string }
export interface CadeiaAtaque { id: string; titulo: string; impacto: string; attack: string[]; deteccao: string; passos: PassoCadeia[] }

export const CADEIAS: readonly CadeiaAtaque[] = [
  {
    id: 'credencial-admin-evasao', titulo: 'Credencial humana fraca vira administrador e apaga o rastro',
    impacto: 'Controle total da conta e investigação impossível depois.', attack: ['T1078.004', 'T1098', 'T1562.008'],
    deteccao: 'Login de console sem MFA, uso de chave antiga de origem nova, e StopLogging ou DeleteTrail com nível máximo.',
    passos: [
      { nome: 'Acesso inicial: usuário sem MFA ou chave de longa duração', casa: ['mfa', 'longa duracao', 'chave de acesso', 'access key', 'credencial de longa', 'chave exposta'], quebra: 'MFA obrigatório por política de negação; trocar chaves por SSO e papéis temporários.' },
      { nome: 'Privilégio: administrador direto ou política que escala', casa: ['administratoraccess', 'administrador', 'privilege escalation', 'escalonamento', '*:*', 'administrative'], quebra: 'Tirar administrador direto; administrador humano só por SSO com sessão curta.' },
      { nome: 'Evasão: registro e detecção que dá para desligar ou que não existem', casa: ['cloudtrail', 'guardduty', 'flow logs', 'trilha', 'sem registro', 'retencao', 'security hub'], quebra: 'Trilha da organização com Object Lock e alerta de desligamento.' },
    ],
  },
  {
    id: 'preprod-para-ativo-sensivel', titulo: 'Pré-produção alcança o ativo mais sensível',
    impacto: 'Um comprometimento de homologação pivota para custódia, VPN ou produção.', attack: ['T1651', 'T1021'],
    deteccao: 'SendCommand ou StartSession por papel de pré-produção; acesso a instância sensível fora da janela.',
    passos: [
      { nome: 'Entrada: ambiente de pré-produção ou preview', casa: ['pre-prod', 'pre-producao', 'preview', 'homolog'], quebra: 'Separar pré-produção e produção em contas diferentes.' },
      { nome: 'Movimento lateral: execução remota (SSM)', casa: ['ssm', 'sendcommand', 'session manager'], quebra: 'Condição por tag nas permissões de SSM.' },
      { nome: 'Alvo: papel de custódia, VPN ou dado de produção', casa: ['custodia', 'cosigner', 'vpn', 'dados reais', 'dado de producao'], quebra: 'Papel sensível só alcançável a partir do ambiente de produção.' },
    ],
  },
  {
    id: 'segredo-para-dados', titulo: 'Segredo embutido na função leva ao banco e aos provedores',
    impacto: 'Acesso silencioso a banco, provedor financeiro ou custódia com uma credencial que não expira.', attack: ['T1190', 'T1552.001', 'T1530'],
    deteccao: 'GetFunction por principal incomum; uso da credencial de origem nova; segredo isca lido.',
    passos: [
      { nome: 'Acesso ao pacote ou à configuração (URL pública, repositório, permissão de leitura ampla)', casa: ['function url', 'lambda url', 'url publica', 'acesso publico', 'resource policy', 'secret scanning', 'readonlyaccess', 'repositorio'], quebra: 'Fechar URLs públicas, ligar secret scanning e limitar GetFunction.' },
      { nome: 'Segredo no código, variável ou build', casa: ['segredo', 'secret', 'hardcoded', 'variavel de ambiente', 'amplify'], quebra: 'Mover para o Secrets Manager e rotacionar.' },
      { nome: 'Dado sem proteção extra', casa: ['rds', 'aurora', 'banco', 'efs', 'criptograf'], quebra: 'Criptografia em repouso, TLS obrigatório e autenticação por IAM no banco.' },
    ],
  },
  {
    id: 'webhook-evento-falso', titulo: 'Evento financeiro falso por webhook sem autenticação',
    impacto: 'Crédito, liquidação ou mudança de estado sem que o parceiro tenha enviado nada.', attack: ['T1190', 'T1565'],
    deteccao: 'POST no receptor de webhook vindo de IP fora da lista do parceiro; evento sem assinatura válida.',
    passos: [
      { nome: 'Receptor de webhook alcançável da internet', casa: ['webhook', 'listener', 'receptor'], quebra: 'Allowlist de IP do parceiro no WAF e corpo máximo por rota.' },
      { nome: 'Sem autenticação, assinatura fraca ou repasse cego', casa: ['sem autenticacao', 'sem assinatura', 'repasse', 'passthrough', 'query string', 'assinatura'], quebra: 'HMAC sobre o corpo cru, tolerância de tempo e idempotência.' },
      { nome: 'Efeito financeiro', casa: ['pagamento', 'financeir', 'pix', 'deposito', 'cartao', 'liquidacao'], quebra: 'Conferir no parceiro antes de efetivar o evento.' },
    ],
  },
  {
    id: 'ci-para-producao', titulo: 'Repositório ou workflow comprometido assume produção',
    impacto: 'Alterar infraestrutura e dados de produção a partir de qualquer branch ou dependência maliciosa.', attack: ['T1195', 'T1078.004', 'T1098'],
    deteccao: 'AssumeRoleWithWebIdentity de repositório, branch ou ambiente fora do esperado.',
    passos: [
      { nome: 'Cadeia de software sem controle (segredos, dependências, revisão)', casa: ['secret scanning', 'dependabot', 'code scanning', 'github', 'workflow'], quebra: 'Secret scanning com push protection, Dependabot e branch protegida.' },
      { nome: 'Confiança OIDC ampla (qualquer repositório ou branch)', casa: ['oidc'], quebra: 'Trust restrito a repositório, branch e ambiente com aprovação.' },
      { nome: 'Permissão total no destino', casa: ['*:*', 'action *', 'permissoes amplas', 'administratoraccess'], quebra: 'Papel por função, com só as ações necessárias.' },
    ],
  },
  {
    id: 'borda-contornada', titulo: 'Borda contornada: a origem responde sem WAF e sem autorização',
    impacto: 'Abuso direto da API, enumeração de dados e indisponibilidade.', attack: ['T1190', 'T1499'],
    deteccao: 'Tráfego direto na origem (sem passar pelo CloudFront ou gateway); 4xx em rajada.',
    passos: [
      { nome: 'Origem pública alcançável direto', casa: ['app runner', 'execute-api', 'origem publica', 'function url', 'edge', 'contorna'], quebra: 'Origem privada ou cabeçalho secreto exigido só da borda.' },
      { nome: 'Sem WAF ou WAF desviável', casa: ['waf', 'bypass', 'allow', 'limite por ip', 'forwarded'], quebra: 'WebACL em toda borda pública; liberação por assinatura, não por cabeçalho fixo.' },
      { nome: 'Rota sem autorização na camada da API', casa: ['authorization none', 'sem autorizacao', 'sem autenticacao', 'bola', 'idor', '/admin', 'metrics'], quebra: 'Authorizer em toda rota não pública; publicar só os caminhos necessários.' },
    ],
  },
  {
    id: 'gateway-vpn-rede-interna', titulo: 'Gateway de VPN exposto abre a rede interna',
    impacto: 'Quem controla o gateway usa um IP confiável e alcança os bancos pela rede interna.', attack: ['T1133', 'T1021', 'T1557'],
    deteccao: 'Login SSH aceito de origem externa; tráfego do gateway para portas de banco fora do padrão.',
    passos: [
      { nome: 'Serviço administrativo exposto no gateway (SSH)', casa: ['ssh', 'porta 22', 'tcp_port_22'], quebra: 'Sem SSH pela internet: administração por Session Manager.' },
      { nome: 'IP do gateway tratado como confiável', casa: ['vpn', 'ip confiavel', 'allowlist', 'tunel'], quebra: 'Não liberar regras sensíveis só pelo IP da VPN; túnel dividido.' },
      { nome: 'Rede interna alcança dados', casa: ['5432', 'rds', 'aurora', 'rede interna', 'nfs'], quebra: 'Grupos de segurança por origem (SG), não por faixa inteira da VPC.' },
    ],
  },
  {
    id: 'token-em-log', titulo: 'Sessão de administrador reaproveitada a partir de logs',
    impacto: 'Quem lê os logs age como administrador enquanto o token for válido.', attack: ['T1552', 'T1550.001'],
    deteccao: 'Mesmo token usado de dois IPs; leitura de log group sensível por principal incomum.',
    passos: [
      { nome: 'Token ou segredo gravado em log', casa: ['authorization', 'token', 'segredo de webhook', 'cabecalho'], quebra: 'Mascarar Authorization e cookie em todas as ACLs e coletores.' },
      { nome: 'Muita gente lê os logs', casa: ['leitura', 'readonlyaccess', 'retencao', 'logs'], quebra: 'Permissão de leitura de logs só para quem precisa; retenção definida.' },
      { nome: 'Conta de administrador sem segundo fator', casa: ['admin', 'administrador', 'mfa'], quebra: 'MFA obrigatório nos grupos administrativos e token curto.' },
    ],
  },
];

export interface PassoAvaliado { nome: string; quebra: string; achados: { chave: string; titulo: string; severidade: SeveridadeAws; aValidar: boolean }[] }
export interface CadeiaAvaliada { cadeia: CadeiaAtaque; viavel: boolean; passosComAchado: number; eloMaisFraco: number | null; severidadeMax: SeveridadeAws | null; passos: PassoAvaliado[] }

/**
 * Liga cada passo das cadeias aos achados em aberto. Uma cadeia é viável quando todos os passos têm pelo menos um achado aberto.
 * O elo mais fraco é o passo com menos achados: corrigir ali quebra a cadeia inteira com menos trabalho.
 */
export function avaliarCadeias(registros: readonly RegistroAchado[]): CadeiaAvaliada[] {
  const abertos = registros.filter(estaAberto).map((r) => ({ r, txt: semAcento(`${r.area} ${r.titulo} ${r.recurso}`) }));
  const lista = CADEIAS.map((cadeia) => {
    const passos: PassoAvaliado[] = cadeia.passos.map((p) => {
      const chaves = p.casa.map(semAcento);
      const achados = abertos.filter((a) => chaves.some((c) => a.txt.includes(c))).map(({ r }) => ({ chave: r.chave, titulo: r.titulo, severidade: r.severidade, aValidar: r.confianca === 'a-validar' }))
        .sort((x, y) => PESO[x.severidade] - PESO[y.severidade] || x.titulo.localeCompare(y.titulo));
      return { nome: p.nome, quebra: p.quebra, achados };
    });
    const com = passos.filter((p) => p.achados.length > 0).length;
    const viavel = com === passos.length;
    let elo: number | null = null;
    if (viavel) passos.forEach((p, i) => { if (elo === null || p.achados.length < passos[elo].achados.length) elo = i; });
    const sevs = passos.flatMap((p) => p.achados.map((a) => a.severidade));
    const severidadeMax = sevs.length ? sevs.reduce((m, s) => (PESO[s] < PESO[m] ? s : m)) : null;
    return { cadeia, viavel, passosComAchado: com, eloMaisFraco: elo, severidadeMax, passos };
  });
  return lista.sort((a, b) => Number(b.viavel) - Number(a.viavel) || (a.severidadeMax === null ? 9 : PESO[a.severidadeMax]) - (b.severidadeMax === null ? 9 : PESO[b.severidadeMax]) || b.passosComAchado - a.passosComAchado);
}

// ----------------------------------------------------------------------------- metas

export interface Meta { id: string; titulo: string; atual: number; alvo: number; prazo: string | null; atingida: boolean; detalhe: string }

const DIA = 86_400_000;
const TEMAS: readonly { id: string; titulo: string; casa: string[] }[] = [
  { id: 'mfa', titulo: 'Achados de MFA em aberto', casa: ['mfa'] },
  { id: 'segredos', titulo: 'Achados de segredo exposto em aberto', casa: ['segredo', 'secret', 'hardcoded', 'token', 'chave exposta'] },
  { id: 'exposicao', titulo: 'Exposição pública em aberto (bucket, URL, porta ou rota sem autenticação)', casa: ['publico', 'publica', 'public', '0.0.0.0', 'sem autenticacao', 'authorization none', 'ssh'] },
  { id: 'borda', titulo: 'Bordas sem WAF ou com WAF desviável', casa: ['waf'] },
  { id: 'chaves', titulo: 'Chaves e credenciais de longa duração', casa: ['longa duracao', 'chave de acesso', 'access key', 'credencial de longa', 'chaves antigas'] },
];

/**
 * Metas de mitigação calculadas dos achados. A base é a primeira vez em que algum achado foi visto (ou `inicio`).
 * Altas: reduzir pela metade em 60 dias, em relação ao que estava aberto na base.
 */
export function metasDeSeguranca(registros: readonly RegistroAchado[], agora: number, inicio?: number): Meta[] {
  const validos = registros.filter((r) => r.confianca !== 'descartado');
  const base = inicio ?? (validos.length ? Math.min(...validos.map((r) => Date.parse(r.primeiraVez))) : agora);
  const abertos = validos.filter(estaAberto);
  const conta = (s: SeveridadeAws) => abertos.filter((r) => r.severidade === s).length;
  const altasBase = validos.filter((r) => r.severidade === 'alta' && Date.parse(r.primeiraVez) <= base + DIA).length;
  const prazo = (d: number) => new Date(base + d * DIA).toISOString();
  const metas: Meta[] = [
    { id: 'criticas', titulo: 'Zero achados críticos em aberto', atual: conta('critica'), alvo: 0, prazo: prazo(30), atingida: conta('critica') === 0, detalhe: '30 dias a partir da base.' },
    { id: 'altas', titulo: 'Altas pela metade', atual: conta('alta'), alvo: Math.floor(altasBase / 2), prazo: prazo(60), atingida: conta('alta') <= Math.floor(altasBase / 2), detalhe: `Base: ${altasBase} altas vistas no início.` },
    { id: 'hipoteses', titulo: 'Toda hipótese confirmada ou descartada', atual: abertos.filter((r) => r.confianca === 'a-validar').length, alvo: 0, prazo: prazo(30), atingida: !abertos.some((r) => r.confianca === 'a-validar'), detalhe: 'Hipótese aberta não deve virar correção sem prova.' },
  ];
  for (const t of TEMAS) {
    const chaves = t.casa.map(semAcento);
    const n = abertos.filter((r) => chaves.some((c) => semAcento(`${r.area} ${r.titulo}`).includes(c))).length;
    metas.push({ id: t.id, titulo: t.titulo, atual: n, alvo: 0, prazo: prazo(t.id === 'exposicao' || t.id === 'segredos' ? 30 : 60), atingida: n === 0, detalhe: 'Contagem por palavras do título e da área.' });
  }
  return metas;
}

export const SEVERIDADES_ORDENADAS = SEVS;
