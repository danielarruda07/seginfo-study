/**
 * Classificação de achados, tarefas e alertas do Wazuh em três eixos, para saber de que se trata e quem trata:
 *  - frente: quem cuida (DevOps, SecOps, AppOps, Identidade e acesso, Governança);
 *  - plataforma: onde está (AWS, GitHub, aplicação, rede/VPN, SIEM);
 *  - assunto: do que se trata (segredos, exposição pública, logs e detecção...).
 * Funções puras e genéricas: sem conta, IP ou nome de cliente. A regra usa área, título e id.
 */

export const FRENTES = ['devops', 'secops', 'appops', 'identidade', 'governanca'] as const;
export type Frente = (typeof FRENTES)[number];
export const ROTULO_FRENTE: Record<Frente, string> = {
  devops: 'DevOps', secops: 'SecOps', appops: 'AppOps', identidade: 'Identidade e acesso', governanca: 'Governança',
};
export const DESCRICAO_FRENTE: Record<Frente, string> = {
  devops: 'Infraestrutura, rede, dados, IaC, CI/CD, backup e custo.',
  secops: 'Detecção, logs, SIEM, WAF, resposta a incidente e monitoramento.',
  appops: 'Código, APIs, webhooks, funções, dependências e aplicativos.',
  identidade: 'Contas, MFA, permissões, chaves de acesso e papéis.',
  governanca: 'Processo, compliance, retenção, terceiros e contas da organização.',
};

export const PLATAFORMAS = ['aws', 'github', 'aplicacao', 'rede-vpn', 'siem', 'outros'] as const;
export type Plataforma = (typeof PLATAFORMAS)[number];
export const ROTULO_PLATAFORMA: Record<Plataforma, string> = {
  aws: 'AWS', github: 'GitHub', aplicacao: 'Aplicação', 'rede-vpn': 'Rede e VPN', siem: 'SIEM (Wazuh)', outros: 'Outros',
};

export interface Classificacao { frente: Frente; plataforma: Plataforma; assunto: string }

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const tem = (txt: string, palavras: readonly string[]) => palavras.some((p) => txt.includes(p));

/** Área (como vem do Prowler, da coleta ou dos relatórios) para frente, plataforma e assunto padrão. */
const POR_AREA: readonly [string[], Classificacao][] = [
  [['webhooks'], { frente: 'appops', plataforma: 'aplicacao', assunto: 'Webhooks' }],
  [['github'], { frente: 'appops', plataforma: 'github', assunto: 'Código e CI/CD' }],
  [['processo'], { frente: 'governanca', plataforma: 'outros', assunto: 'Processo e governança' }],
  [['organizacao'], { frente: 'governanca', plataforma: 'aws', assunto: 'Processo e governança' }],
  [['finops'], { frente: 'devops', plataforma: 'aws', assunto: 'Custo' }],
  [['operacao'], { frente: 'secops', plataforma: 'siem', assunto: 'Logs e detecção' }],
  [['ssm/privesc'], { frente: 'identidade', plataforma: 'aws', assunto: 'Permissões e escalonamento' }],
  [['iam'], { frente: 'identidade', plataforma: 'aws', assunto: 'Contas, MFA e chaves' }],
  [['identidade', 'cognito'], { frente: 'identidade', plataforma: 'aws', assunto: 'Login e contas dos apps' }],
  [['deteccao e logs', 'deteccao', 'auditoria', 'logs'], { frente: 'secops', plataforma: 'aws', assunto: 'Logs e detecção' }],
  [['cloudfront/waf', 'waf'], { frente: 'secops', plataforma: 'aws', assunto: 'WAF e borda' }],
  [['api gateway', 'aplicacao'], { frente: 'appops', plataforma: 'aws', assunto: 'APIs e aplicação' }],
  [['lambda', 'amplify', 'conteineres', 'ia/bedrock', 'mensageria'], { frente: 'appops', plataforma: 'aws', assunto: 'Funções e serviços' }],
  [['segredos'], { frente: 'devops', plataforma: 'aws', assunto: 'Segredos e tokens' }],
  [['rds', 'dados', 'armazenamento', 'kms', 'dynamodb'], { frente: 'devops', plataforma: 'aws', assunto: 'Dados e criptografia' }],
  [['s3'], { frente: 'devops', plataforma: 'aws', assunto: 'Armazenamento (S3)' }],
  [['rede/ec2', 'rede', 'ec2', 'vpc'], { frente: 'devops', plataforma: 'aws', assunto: 'Rede e exposição' }],
];

/**
 * Classifica um achado ou tarefa. A área dá o ponto de partida; palavras do título e do id refinam o assunto
 * (e, em poucos casos, a frente). Sem área conhecida, decide só pelas palavras.
 */
export function classificar(a: { area?: string; titulo: string; id?: string; recurso?: string }): Classificacao {
  const area = semAcento(a.area ?? '').trim();
  const txt = semAcento(`${a.titulo} ${a.id ?? ''} ${a.recurso ?? ''}`);
  const base = POR_AREA.find(([areas]) => areas.includes(area))?.[1];
  let c: Classificacao = base ? { ...base } : porPalavras(txt);

  // assunto por palavra (o mais específico primeiro)
  if (tem(txt, ['oidc'])) c = { frente: 'devops', plataforma: 'github', assunto: 'Código e CI/CD' };
  else if (tem(txt, ['secret scanning', 'dependabot', 'code scanning', 'repositorio'])) c = { ...c, frente: 'appops', plataforma: 'github', assunto: 'Código e CI/CD' };
  else if (tem(txt, ['webhook', 'listener'])) c = { ...c, assunto: 'Webhooks', frente: c.frente === 'devops' ? 'appops' : c.frente };
  else if (tem(txt, ['hardcoded', 'no_secrets', 'segredo', 'secret', 'token', 'authorization', 'chave exposta'])) c = { ...c, assunto: 'Segredos e tokens' };
  else if (tem(txt, ['mfa', 'senha', 'administrator', 'administrador', 'privilege', 'escalonamento', 'access key', 'chave de acesso', 'credencial', 'organograma', 'grupo admin', 'contas compartilhadas'])) {
    c = { ...c, frente: c.frente === 'governanca' ? 'governanca' : 'identidade', assunto: c.assunto === 'Login e contas dos apps' ? c.assunto : 'Contas, MFA e chaves' };
  } else if (tem(txt, ['cript', 'encrypt', 'kms', 'snapshot'])) c = { ...c, frente: c.frente === 'secops' ? 'secops' : 'devops', assunto: 'Dados e criptografia' };
  else if (tem(txt, ['backup', 'restaura', 'exclusao'])) c = { ...c, frente: 'devops', assunto: 'Backup e resiliência' };
  else if (tem(txt, ['public', 'publico', 'publica', 'function url', '0.0.0.0', 'aberto a', 'aberta a', 'sem autenticacao', 'authorization none', 'contorna'])) c = { ...c, assunto: 'Exposição pública' };
  else if (tem(txt, ['cloudtrail', 'guardduty', 'security hub', 'flow logs', 'access analyzer', 'retencao', 'alerta', 'evidencia'])) c = { ...c, frente: 'secops', assunto: 'Logs e detecção' };
  else if (tem(txt, ['custo', 'orcamento', 'savings', 'fatura'])) c = { ...c, frente: 'devops', assunto: 'Custo' };

  if (tem(txt, ['vpn', 'gateway da vpn', 'tunel', 'openvpn', 'porta 22', 'ssh'])) c = { ...c, plataforma: 'rede-vpn' };
  if (tem(txt, ['wazuh', 'siem', 'monitor financeiro'])) c = { ...c, plataforma: 'siem' };
  return c;
}

function porPalavras(txt: string): Classificacao {
  if (tem(txt, ['webhook'])) return { frente: 'appops', plataforma: 'aplicacao', assunto: 'Webhooks' };
  if (tem(txt, ['github', 'repositorio', 'dependabot', 'workflow'])) return { frente: 'appops', plataforma: 'github', assunto: 'Código e CI/CD' };
  if (tem(txt, ['mfa', 'senha', 'acesso', 'conta', 'usuario', 'identity center', 'cognito', 'papel', 'permiss'])) return { frente: 'identidade', plataforma: 'aws', assunto: 'Contas, MFA e chaves' };
  if (tem(txt, ['log', 'alerta', 'deteccao', 'siem', 'wazuh', 'guardduty', 'cloudtrail', 'evidencia', 'purple'])) return { frente: 'secops', plataforma: 'siem', assunto: 'Logs e detecção' };
  if (tem(txt, ['waf', 'cloudfront', 'borda'])) return { frente: 'secops', plataforma: 'aws', assunto: 'WAF e borda' };
  if (tem(txt, ['processo', 'politica', 'decisao', 'rh', 'compliance', 'aviso previo'])) return { frente: 'governanca', plataforma: 'outros', assunto: 'Processo e governança' };
  if (tem(txt, ['api', 'aplicativo', 'painel', 'localhost', 'backend', 'app'])) return { frente: 'appops', plataforma: 'aplicacao', assunto: 'APIs e aplicação' };
  if (tem(txt, ['custo', 'orcamento', 'finops'])) return { frente: 'devops', plataforma: 'aws', assunto: 'Custo' };
  if (tem(txt, ['rede', 'porta', 'ssh', 'vpn', 'bucket', 'rds', 'banco', 'ec2', 'aws', 'prowler'])) return { frente: 'devops', plataforma: 'aws', assunto: 'Rede e exposição' };
  return { frente: 'secops', plataforma: 'outros', assunto: 'Outros' };
}

// ----------------------------------------------------------------------------- alertas do Wazuh

export interface CategoriaAlerta extends Classificacao { id: string; rotulo: string; faixas: readonly [number, number][]; palavras: readonly string[] }

/**
 * Categorias dos alertas do Wazuh. A ordem importa: a primeira que casar vence (faixa de regra primeiro, depois palavra
 * da descrição). As faixas são as regras locais do projeto; regras padrão do Wazuh caem pelas palavras.
 */
export const CATEGORIAS_ALERTA: readonly CategoriaAlerta[] = [
  { id: 'resposta-ativa', rotulo: 'Resposta ativa (propostas)', frente: 'secops', plataforma: 'siem', assunto: 'Resposta ativa', faixas: [[100800, 100819]], palavras: ['resposta ativa'] },
  // Regras locais que vigiam falhas já conhecidas (achados de revisão de código ainda não corrigidos).
  { id: 'falha-conhecida', rotulo: 'Exploração de falha conhecida', frente: 'appops', plataforma: 'aplicacao', assunto: 'APIs e aplicação', faixas: [[101000, 101499]], palavras: [] },
  { id: 'transacoes', rotulo: 'Transações e fraude', frente: 'secops', plataforma: 'aplicacao', assunto: 'Fraude e transações', faixas: [[100600, 100612]], palavras: ['pix', 'saque', 'deposito', 'transac'] },
  { id: 'login-massa', rotulo: 'Login em massa (spray)', frente: 'identidade', plataforma: 'aws', assunto: 'Login e contas dos apps', faixas: [[100681, 100683]], palavras: ['spray', 'login em massa'] },
  { id: 'login-contas', rotulo: 'Login e contas (Cognito)', frente: 'identidade', plataforma: 'aws', assunto: 'Login e contas dos apps', faixas: [[100640, 100680]], palavras: ['cognito', 'cadastro', 'troca de senha'] },
  { id: 'aplicacao', rotulo: 'Ataques à aplicação', frente: 'appops', plataforma: 'aplicacao', assunto: 'APIs e aplicação', faixas: [[100620, 100639]], palavras: ['idor', 'varredura', 'localhost', '401', '403'] },
  { id: 'waf', rotulo: 'WAF e borda', frente: 'secops', plataforma: 'aws', assunto: 'WAF e borda', faixas: [[100700, 100709]], palavras: ['waf'] },
  { id: 'aws-identidade', rotulo: 'AWS: identidade e permissões', frente: 'identidade', plataforma: 'aws', assunto: 'Contas, MFA e chaves', faixas: [], palavras: ['mfa', 'root', 'assumerole', 'iam', 'access key', 'consolelogin', 'enumeracao'] },
  { id: 'aws-conta', rotulo: 'AWS: atividade na conta', frente: 'secops', plataforma: 'aws', assunto: 'Logs e detecção', faixas: [[100500, 100580]], palavras: ['cloudtrail', 'aws', 'accessdenied', 'bucket', 'stoplogging', 'guardduty'] },
  { id: 'exposicao', rotulo: 'Exposição externa', frente: 'devops', plataforma: 'outros', assunto: 'Rede e exposição', faixas: [[100300, 100303]], palavras: ['exposicao'] },
  { id: 'acesso-remoto', rotulo: 'Acesso remoto (SSH e logon)', frente: 'devops', plataforma: 'rede-vpn', assunto: 'Rede e exposição', faixas: [], palavras: ['sshd', 'ssh', 'logon', 'authentication', 'brute force', 'pam'] },
  { id: 'integridade', rotulo: 'Integridade de arquivos', frente: 'secops', plataforma: 'siem', assunto: 'Integridade de arquivos', faixas: [], palavras: ['integrity', 'integridade', 'checksum', 'file added', 'file deleted', 'syscheck'] },
  { id: 'vulnerabilidade', rotulo: 'Vulnerabilidades e configuração', frente: 'devops', plataforma: 'siem', assunto: 'Vulnerabilidades e configuração', faixas: [], palavras: ['vulnerab', 'cve', 'sca', 'policy', 'benchmark'] },
  { id: 'outros', rotulo: 'Outros alertas', frente: 'secops', plataforma: 'siem', assunto: 'Outros', faixas: [], palavras: [] },
];

const numeroDaRegra = (regra: unknown): number | null => {
  const n = Number(String(regra ?? '').replace(/[^0-9]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Categoria de um alerta pelo número da regra e pela descrição. */
export function categoriaDoAlerta(a: { regra?: unknown; descricao?: unknown }): CategoriaAlerta {
  const n = numeroDaRegra(a.regra);
  const d = semAcento(String(a.descricao ?? ''));
  const porFaixa = n === null ? undefined : CATEGORIAS_ALERTA.find((c) => c.faixas.some(([x, y]) => n >= x && n <= y));
  if (porFaixa) return porFaixa;
  return CATEGORIAS_ALERTA.find((c) => c.palavras.length > 0 && tem(d, c.palavras)) ?? CATEGORIAS_ALERTA[CATEGORIAS_ALERTA.length - 1];
}

export const categoriaAlertaPorId = (id: string): CategoriaAlerta | undefined => CATEGORIAS_ALERTA.find((c) => c.id === id);

/** Prioridade de uma tarefa aberta a partir de um alerta, pelo nível da regra. */
export const prioridadeDoNivel = (nivel: unknown): 'critica' | 'alta' | 'media' | 'baixa' => {
  const n = Number(nivel);
  return n >= 12 ? 'critica' : n >= 10 ? 'alta' : n >= 7 ? 'media' : 'baixa';
};

// ----------------------------------------------------------------------------- criticidade revista dos alertas

export type CriticidadeAlerta = 'critica' | 'alta' | 'media' | 'baixa';
export const CRITICIDADES: readonly CriticidadeAlerta[] = ['critica', 'alta', 'media', 'baixa'];
export const ROTULO_CRITICIDADE: Record<CriticidadeAlerta, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const PESO_CRIT: Record<CriticidadeAlerta, number> = { baixa: 0, media: 1, alta: 2, critica: 3 };

export interface CriticidadeRevista { nivel: CriticidadeAlerta; base: CriticidadeAlerta; motivos: string[] }

/** Rotas que não deveriam responder com sucesso para qualquer um. */
const ROTA_SENSIVEL = /(^|\/)(admin|internal|interno|backoffice|manage|management|debug|actuator|swagger|graphql|config|fees|revenue|export|relatorio)(\/|$|\?)/i;
const ehIpPublico = (ip: unknown): boolean => {
  const s = String(ip ?? '');
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(s);
  if (!m) return s.includes(':') && !/^(fc|fd|fe80|::1)/i.test(s);
  const [a, b] = [Number(m[1]), Number(m[2])];
  return !(a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0);
};

/**
 * Criticidade revista de um alerta: parte do nível da regra do Wazuh e sobe quando o contexto pede
 * (rota administrativa respondendo 200 para IP externo, spray com sucesso, desligamento de log, proposta de resposta ativa...).
 * Nunca rebaixa o nível do Wazuh; cada aumento vem com o motivo, para a decisão ficar explicável.
 */
export function criticidadeDoAlerta(det: Record<string, unknown>, extra: { ipOrigem?: string | null; acao?: string } = {}): CriticidadeRevista {
  const base = prioridadeDoNivel(det.nivel) as CriticidadeAlerta;
  let nivel = base;
  const motivos: string[] = [];
  const subir = (n: CriticidadeAlerta, motivo: string) => {
    if (PESO_CRIT[n] > PESO_CRIT[nivel]) { nivel = n; motivos.push(motivo); }
  };
  const cat = categoriaDoAlerta(det);
  const desc = semAcento(String(det.descricao ?? ''));
  const status = Number(det.status ?? det.http_status ?? NaN);
  const sucesso = status >= 200 && status < 300;
  const rota = String(det.rota ?? det.path ?? '');
  const ip = extra.ipOrigem ?? det.ip;
  const agrupados = Number(det.agrupados ?? 0);

  if (cat.id === 'resposta-ativa') subir('alta', 'Proposta de resposta ativa aguardando decisão.');
  if (cat.id === 'falha-conhecida') subir('alta', 'Tentativa contra falha conhecida que ainda não foi corrigida.');
  if (cat.id === 'login-massa') subir(extra.acao === 'login_ok' || tem(desc, ['sucesso', 'success', 'aprovad']) ? 'critica' : 'alta',
    extra.acao === 'login_ok' || tem(desc, ['sucesso', 'success', 'aprovad']) ? 'Login em massa com pelo menos um acesso bem-sucedido.' : 'Login em massa (spray) contra os apps.');
  if (cat.id === 'transacoes') subir('alta', 'Sinal de fraude em transação: impacto financeiro direto.');
  if (cat.id === 'aws-identidade' && tem(desc, ['root', 'access key', 'mfa'])) subir('alta', 'Mudança em credencial sensível da AWS (root, chave de acesso ou MFA).');
  if (tem(desc, ['stoplogging', 'deletetrail', 'delete trail', 'guardduty desativ', 'disable guardduty', 'apagou log', 'desligou log'])) subir('critica', 'Desligamento de log ou detecção: típico de quem quer apagar o rastro.');
  if (rota && ROTA_SENSIVEL.test(rota) && sucesso) {
    subir(ehIpPublico(ip) ? 'alta' : 'media', ehIpPublico(ip) ? `Rota sensível (${rota.slice(0, 60)}) respondeu ${status} para IP externo.` : `Rota sensível (${rota.slice(0, 60)}) respondeu ${status}.`);
  }
  if (cat.id === 'aplicacao' && sucesso && tem(desc, ['idor', 'enumera', 'varredura'])) subir('alta', `Tentativa de acesso indevido que recebeu ${status} (pode ter funcionado).`);
  if (cat.id === 'waf' && tem(semAcento(String(det.decisao ?? '')), ['bloquearia', 'count'])) subir('media', 'WAF só contou a requisição (modo contagem): não bloqueou.');
  if (agrupados >= 20) {
    const prox: CriticidadeAlerta = nivel === 'baixa' ? 'media' : nivel === 'media' ? 'alta' : nivel;
    subir(prox, `Volume alto: ${agrupados} eventos agrupados nesta regra.`);
  }
  return { nivel, base, motivos };
}
