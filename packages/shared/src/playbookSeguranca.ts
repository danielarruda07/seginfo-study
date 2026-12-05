/**
 * Playbook de testes de segurança (red, blue e purple) para ambientes de nuvem de uma fintech.
 * É conhecimento GENÉRICO: não cita cliente, conta, recurso nem endereço. Serve para o app sugerir, a partir das áreas
 * dos achados, o que testar e o que a detecção deveria ver. Todo teste ativo exige autorização escrita e janela.
 */
import type { SeveridadeAws } from './awsPostura';

export type LadoTeste = 'red' | 'blue' | 'purple';
/** leitura = só APIs Describe/Get/List; ativo-leve = tráfego benigno; ativo-com-janela = pode afetar o serviço ou escrever. */
export type RiscoTeste = 'leitura' | 'ativo-leve' | 'ativo-com-janela';

export interface TesteSeguranca {
  id: string;
  area: string;
  lado: LadoTeste;
  titulo: string;
  objetivo: string;
  como: string[];
  /** Técnica MITRE ATT&CK (vazio se não se aplica). */
  tecnica: string;
  frameworks: string[];
  risco: RiscoTeste;
  /** O que a equipe azul deveria ver (log, alerta, regra). */
  deteccaoEsperada: string;
  criterioSucesso: string;
  prioridade: SeveridadeAws;
}

const t = (x: TesteSeguranca): TesteSeguranca => x;

export const PLAYBOOK: readonly TesteSeguranca[] = [
  // ---------------------------------------------------------------- WAF e borda
  t({ id: 'waf-bypass-cabecalho', area: 'waf', lado: 'red', prioridade: 'critica', risco: 'ativo-leve', tecnica: 'T1562', frameworks: ['OWASP-API8'],
    titulo: 'Regra Allow por cabeçalho fixo (bypass do WAF)',
    objetivo: 'Verificar se alguma regra de prioridade alta libera tráfego só por um cabeçalho que o atacante pode forjar.',
    como: ['Listar as regras do Web ACL por prioridade e achar ações Allow antes dos grupos gerenciados.', 'Sem enviar o segredo, avaliar se o valor do cabeçalho é adivinhável, vazou em repositório ou é compartilhado com CI.', 'Em janela, enviar uma requisição de teste benigna com o cabeçalho e confirmar se os grupos gerenciados deixam de avaliar.'],
    deteccaoEsperada: 'Métrica de regra Allow acima do normal e requisições com o cabeçalho vindas de IPs fora do CI.', criterioSucesso: 'Nenhuma ação Allow sem condição de origem (IP set do CI) e o segredo rotacionado.' }),
  t({ id: 'waf-ordem-regras', area: 'waf', lado: 'red', prioridade: 'alta', risco: 'leitura', tecnica: 'T1562', frameworks: ['OWASP-A05'],
    titulo: 'Regra que lê rótulo antes do grupo gerenciado',
    objetivo: 'Regras que dependem de um rótulo (label) só funcionam se o grupo que o gera tiver prioridade menor (rodar antes).',
    como: ['Mapear cada regra LabelMatch e o grupo que emite o rótulo.', 'Conferir que o emissor tem prioridade numérica menor que quem consome.', 'Corrigir a ordem em ambiente de teste e comparar as contagens de bloqueio.'],
    deteccaoEsperada: 'Bloqueios por XSS/SQLi iguais a zero em ACL que deveria bloqueá-los.', criterioSucesso: 'Regra consumidora com prioridade maior que a do emissor, validada com requisição de teste em Count.' }),
  t({ id: 'waf-xff-spoof', area: 'waf', lado: 'red', prioridade: 'alta', risco: 'ativo-leve', tecnica: 'T1090', frameworks: ['OWASP-API4'],
    titulo: 'Falsificar X-Forwarded-For para escapar do limite por IP',
    objetivo: 'Regras de taxa e de bloqueio por IP podem ser contornadas se confiarem no primeiro valor de X-Forwarded-For.',
    como: ['Ver se a regra usa o IP de origem da conexão ou o cabeçalho encaminhado (e qual posição).', 'Com autorização, enviar rajada pequena com cabeçalho variando e observar se o limite é contado por valor forjado.', 'Para o aplicativo, usar o IP anexado pelo proxy confiável (o mais à direita que não seja de proxy conhecido).'],
    deteccaoEsperada: 'Muitos valores distintos de X-Forwarded-For vindos da mesma conexão.', criterioSucesso: 'Limite aplicado ao IP real; um único cliente não consegue mudar de identidade mudando o cabeçalho.' }),
  t({ id: 'waf-limite-por-usuario', area: 'waf', lado: 'purple', prioridade: 'media', risco: 'ativo-leve', tecnica: 'T1499', frameworks: ['OWASP-API4'],
    titulo: 'Limite por IP derruba uma sede inteira (NAT compartilhado)',
    objetivo: 'Um único aparelho defeituoso atrás do mesmo IP bloqueia todos. Limites precisam considerar também identidade.',
    como: ['Medir requisições por minuto por IP e por usuário autenticado.', 'Criar regra de taxa agregada por token/usuário em modo Count e comparar.', 'Aplicar limite específico por rota ruidosa (ex.: registro de notificações).'],
    deteccaoEsperada: 'Alerta de bloqueios em massa do mesmo IP com muitos usuários distintos.', criterioSucesso: 'Aparelho com defeito é limitado sozinho; os demais usuários seguem.' }),
  t({ id: 'borda-cloudfront-sem-waf', area: 'cloudfront', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: '', frameworks: ['CIS-AWS'],
    titulo: 'Distribuições CloudFront sem WAF',
    objetivo: 'Toda borda pública de produção deve ter Web ACL associado.',
    como: ['Listar distribuições e o WebACL de cada uma.', 'Associar ACL com regras gerenciadas, começando em Count.', 'Comparar tráfego bloqueado antes de passar para Block.'],
    deteccaoEsperada: 'Métricas de WAF por distribuição; alerta se uma distribuição ficar sem ACL.', criterioSucesso: 'Zero distribuição de produção sem ACL.' }),

  // ---------------------------------------------------------------- Identidade (Cognito e IAM)
  t({ id: 'cognito-enumeracao', area: 'cognito', lado: 'red', prioridade: 'media', risco: 'ativo-leve', tecnica: 'T1589', frameworks: ['OWASP-API2'],
    titulo: 'Enumeração de usuários no login e na recuperação de senha',
    objetivo: 'Respostas diferentes para usuário existente e inexistente permitem montar lista de contas.',
    como: ['Comparar mensagem, código e tempo de resposta para e-mail existente e inexistente.', 'Conferir se PreventUserExistenceErrors está ligado no app client.', 'Testar também cadastro e reenvio de código.'],
    deteccaoEsperada: 'Rajada de InitiateAuth/ForgotPassword com muitos usernames distintos do mesmo IP.', criterioSucesso: 'Resposta idêntica nos dois casos.' }),
  t({ id: 'cognito-spray', area: 'cognito', lado: 'purple', prioridade: 'alta', risco: 'ativo-com-janela', tecnica: 'T1110.003', frameworks: ['OWASP-API2'],
    titulo: 'Password spraying contra o user pool (e a detecção)',
    objetivo: 'Verificar se o ambiente percebe poucas senhas testadas contra muitos usuários.',
    como: ['Em janela e com contas de teste, tentar 3 senhas comuns em 50 usuários de teste.', 'Medir quanto tempo até o alerta de login em massa disparar.', 'Conferir bloqueio do IP e proteção adaptativa (advanced security).'],
    deteccaoEsperada: 'Regra de login em massa por IP e por faixa; alerta em minutos.', criterioSucesso: 'Alerta em menos de 5 minutos e IP bloqueado por controle técnico.' }),
  t({ id: 'cognito-mfa-sessao', area: 'cognito', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1078', frameworks: ['CIS-AWS'],
    titulo: 'MFA, tokens e revogação de sessão',
    objetivo: 'Reduzir o dano de conta tomada.',
    como: ['Ligar MFA (TOTP) para operadores e para operações sensíveis.', 'Reduzir a validade dos tokens de acesso e revisar o refresh token.', 'Testar o global sign-out e a desabilitação de usuário como resposta a incidente.'],
    deteccaoEsperada: 'Login sem MFA em usuário que deveria ter; troca de senha seguida de saque.', criterioSucesso: 'Conta suspeita é desconectada e desabilitada em minutos, com trilha no CloudTrail.' }),
  t({ id: 'iam-privesc', area: 'iam', lado: 'red', prioridade: 'critica', risco: 'leitura', tecnica: 'T1098', frameworks: ['CIS-AWS'],
    titulo: 'Caminhos de escalonamento de privilégio no IAM',
    objetivo: 'Achar quem vira administrador (iam:PassRole, edição de trust, CreatePolicyVersion, AttachRolePolicy).',
    como: ['Rodar análise de grafo (PMapper) e IAM Access Analyzer.', 'Revisar roles com sts:AssumeRole em * e trust sem condição.', 'Priorizar caminhos que chegam a custódia ou a dados de clientes.'],
    deteccaoEsperada: 'Eventos CreatePolicyVersion, AttachRolePolicy, UpdateAssumeRolePolicy fora de janela de mudança.', criterioSucesso: 'Nenhum caminho de pré-produção para produção ou para custódia.' }),
  t({ id: 'iam-mfa-chaves', area: 'iam', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1078.004', frameworks: ['CIS-1.4', 'CIS-1.10'],
    titulo: 'MFA obrigatório e chaves de acesso antigas',
    objetivo: 'Eliminar usuários com console sem MFA e chaves longas esquecidas.',
    como: ['Relatório de credenciais: senha ativa sem MFA, chave com mais de 90 dias, chave sem uso.', 'Política de negação sem MFA e SCP de guarda.', 'Trocar usuários de serviço por roles (OIDC no CI).'],
    deteccaoEsperada: 'ConsoleLogin com MFAUsed=No; uso de chave em IP novo.', criterioSucesso: 'Zero usuário humano sem MFA e zero chave com mais de 90 dias.' }),
  t({ id: 'iam-ci-oidc', area: 'iam', lado: 'blue', prioridade: 'media', risco: 'leitura', tecnica: 'T1552', frameworks: ['CIS-AWS'],
    titulo: 'CI com chave de longa duração em vez de OIDC',
    objetivo: 'Chave de repositório vazada dá acesso permanente.',
    como: ['Identificar usuários IAM usados por pipeline.', 'Trocar por role assumida via OIDC do provedor de CI com condição de repositório e branch.', 'Remover a chave antiga depois da troca.'],
    deteccaoEsperada: 'Uso da chave antiga após a troca deve alertar.', criterioSucesso: 'Pipeline sem credencial estática.' }),

  // ---------------------------------------------------------------- Dados e segredos
  t({ id: 's3-publico', area: 's3', lado: 'red', prioridade: 'critica', risco: 'ativo-leve', tecnica: 'T1530', frameworks: ['CIS-2.1'],
    titulo: 'Buckets públicos e listáveis',
    objetivo: 'Confirmar se dado sensível pode ser lido ou listado sem credencial.',
    como: ['Listar buckets com acesso público (ACL, policy, Public Access Block).', 'Testar GET e LIST anônimos apenas nos buckets autorizados, sem baixar conteúdo sensível.', 'Corrigir com Public Access Block e CloudFront com OAC.'],
    deteccaoEsperada: 'GuardDuty S3 e data events: leitura anônima, PutBucketPolicy/PutBucketAcl que abre acesso.', criterioSucesso: 'Nenhum bucket público; mudança de política que abra acesso gera alerta crítico.' }),
  t({ id: 'segredos-codigo-env', area: 'lambda', lado: 'red', prioridade: 'critica', risco: 'leitura', tecnica: 'T1552.001', frameworks: ['CIS-AWS', 'OWASP-A02'],
    titulo: 'Segredos em código e variáveis de ambiente',
    objetivo: 'Achar credenciais embutidas que dão acesso a banco, provedores e custódia.',
    como: ['Listar nomes de variáveis suspeitas (nunca o valor) e rodar detecção de segredos no pacote e no repositório.', 'Para cada achado, trocar por Secrets Manager e rotacionar (criar novo, trocar consumidores, invalidar o antigo).', 'Limpar o histórico do repositório.'],
    deteccaoEsperada: 'GetSecretValue em volume anormal; uso do segredo antigo depois da rotação.', criterioSucesso: 'Zero segredo em código ou em variável; rotação registrada.' }),
  t({ id: 'rds-criptografia-ssl', area: 'rds', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1530', frameworks: ['CIS-2.3', 'PCI-3.5'],
    titulo: 'Bancos sem criptografia em repouso e sem TLS obrigatório',
    objetivo: 'Proteger dado de cliente em disco, snapshot e rede.',
    como: ['Listar clusters sem StorageEncrypted.', 'Plano: snapshot, cópia com KMS, restauração e cutover em janela.', 'Parameter group com force_ssl e clientes com verificação de certificado.'],
    deteccaoEsperada: 'Snapshot compartilhado ou tornado público; conexão sem TLS.', criterioSucesso: 'Todos os clusters criptografados e com TLS exigido.' }),

  // ---------------------------------------------------------------- Lambda, API Gateway e webhooks
  t({ id: 'lambda-url-sem-auth', area: 'lambda', lado: 'red', prioridade: 'critica', risco: 'ativo-com-janela', tecnica: 'T1190', frameworks: ['OWASP-API2', 'OWASP-API8'],
    titulo: 'Function URLs sem autenticação',
    objetivo: 'Chamar funções públicas sem credencial pode expor banco, proxies e notificações.',
    como: ['Listar URLs com AuthType NONE e a resource policy.', 'Com janela, testar o que cada URL aceita sem credencial (método, formato, erros), sem payload destrutivo.', 'Trocar por AWS_IAM ou API Gateway com authorizer; para webhook, validar assinatura HMAC.'],
    deteccaoEsperada: 'Invocação de URL por IP novo; pico de invocações; erro 4xx em massa.', criterioSucesso: 'Nenhuma URL pública sem verificação de identidade ou assinatura.' }),
  t({ id: 'webhook-assinatura-replay', area: 'webhooks', lado: 'red', prioridade: 'alta', risco: 'ativo-com-janela', tecnica: 'T1190', frameworks: ['OWASP-API2'],
    titulo: 'Webhook sem assinatura, com replay ou sem idempotência',
    objetivo: 'Um webhook de pagamento forjado ou repetido pode creditar saldo duas vezes.',
    como: ['Verificar a assinatura HMAC e a comparação em tempo constante.', 'Reenviar o mesmo evento e conferir idempotência pelo identificador do provedor.', 'Enviar evento com timestamp antigo e conferir a janela de tolerância (replay).', 'Staging apenas: nunca contra transação real de produção.'],
    deteccaoEsperada: 'Webhook com assinatura inválida, repetido ou fora de ordem.', criterioSucesso: 'Assinatura inválida rejeitada, evento repetido ignorado, timestamp antigo recusado.' }),
  t({ id: 'proxy-ssrf', area: 'webhooks', lado: 'red', prioridade: 'alta', risco: 'ativo-com-janela', tecnica: 'T1090', frameworks: ['OWASP-API7'],
    titulo: 'SSRF em funções que fazem proxy',
    objetivo: 'Proxies que repassam URL controlada pelo chamador podem alcançar metadados e rede interna.',
    como: ['Ver se o destino é fixo ou vem do pedido.', 'Testar destinos internos (loopback, link-local, metadados) em ambiente de teste.', 'Allowlist de destinos e bloqueio de faixas privadas.'],
    deteccaoEsperada: 'Requisição de saída para faixa privada ou de metadados.', criterioSucesso: 'Destino fixo ou allowlist; faixas privadas bloqueadas.' }),
  t({ id: 'apigw-authz-bola', area: 'apigw', lado: 'red', prioridade: 'alta', risco: 'ativo-com-janela', tecnica: 'T1190', frameworks: ['OWASP-API1', 'OWASP-API5'],
    titulo: 'BOLA e falta de autorização por função nas APIs',
    objetivo: 'Trocar identificadores e chamar rotas administrativas com token comum.',
    como: ['Com dois usuários de teste, acessar o recurso do outro pelo identificador.', 'Chamar rotas administrativas com token de usuário comum.', 'Conferir throttling, usage plan e CORS restritivo.'],
    deteccaoEsperada: '403/404 repetidos para identificadores sequenciais; mesmo token acessando muitos donos.', criterioSucesso: 'Acesso negado a recursos de outro dono e a rotas sem permissão.' }),
  t({ id: 'apigw-edge-privada', area: 'apigw', lado: 'blue', prioridade: 'media', risco: 'leitura', tecnica: '', frameworks: ['CIS-AWS'],
    titulo: 'API marcada como privada exposta como endpoint EDGE',
    objetivo: 'Alinhar o tipo de endpoint com a intenção.',
    como: ['Listar APIs e o tipo de endpoint.', 'Migrar para PRIVATE com VPC endpoint ou colocar WAF e authorizer na frente.'],
    deteccaoEsperada: 'Chamadas externas a APIs que deveriam ser internas.', criterioSucesso: 'Nenhuma API interna acessível pela internet.' }),

  // ---------------------------------------------------------------- Rede, custódia e ambientes
  t({ id: 'rede-ssh-imds', area: 'rede', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1021', frameworks: ['CIS-5.2'],
    titulo: 'SSH aberto ao mundo e IMDSv1',
    objetivo: 'Fechar administração remota exposta e o roubo de credencial por SSRF.',
    como: ['Listar security groups com 22/3389 em 0.0.0.0/0.', 'Exigir IMDSv2 nas instâncias e como padrão da conta.', 'Administração por Session Manager ou VPN.'],
    deteccaoEsperada: 'Tentativas de SSH vindas da internet; uso de IMDSv1.', criterioSucesso: 'Nenhuma porta de administração aberta; IMDSv2 obrigatório.' }),
  t({ id: 'custodia-segregacao', area: 'custodia', lado: 'purple', prioridade: 'critica', risco: 'ativo-com-janela', tecnica: 'T1651', frameworks: ['CIS-AWS'],
    titulo: 'Pré-produção alcançando a custódia (SSM e roles)',
    objetivo: 'Um comprometimento de pré-produção não pode chegar à assinatura de transações.',
    como: ['Listar quem pode ssm:SendCommand/StartSession em instâncias que carregam roles de custódia.', 'Restringir por tag e condição; separar contas ou VPCs.', 'Em janela, tentar a ação com o papel de pré-produção e confirmar o bloqueio e o alerta.'],
    deteccaoEsperada: 'Qualquer sessão SSM em instância de custódia fora do grupo autorizado.', criterioSucesso: 'Ação negada e alerta de severidade máxima.' }),
  t({ id: 'dev-local-producao', area: 'dev-local', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1078', frameworks: ['OWASP-A05'],
    titulo: 'Ambientes locais de desenvolvimento acessando a autenticação de produção',
    objetivo: 'Máquinas de desenvolvimento usando serviços e contas reais ampliam o risco.',
    como: ['Identificar requisições com origem localhost nos logs do WAF e da aplicação.', 'Descobrir máquinas e donos; separar autenticação de teste.', 'Bloquear origens de desenvolvimento em produção.'],
    deteccaoEsperada: 'Referer ou origem localhost em tráfego de produção.', criterioSucesso: 'Desenvolvimento usa ambiente próprio e contas de teste.' }),

  // ---------------------------------------------------------------- Detecção e SIEM
  t({ id: 'det-cloudtrail-guardduty', area: 'deteccao', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1562.008', frameworks: ['CIS-3.1'],
    titulo: 'Trilha de auditoria e detecção gerenciada ativas em todas as regiões',
    objetivo: 'Sem registro não há investigação.',
    como: ['CloudTrail multirregião com validação e Object Lock; data events de S3 e Lambda nos recursos sensíveis.', 'GuardDuty com proteções de S3, Lambda e RDS.', 'Security Hub e Config conforme custo e necessidade.'],
    deteccaoEsperada: 'StopLogging, DeleteTrail, DeleteDetector geram alerta de severidade máxima.', criterioSucesso: 'Todas as regiões cobertas e tentativa de desligar logging alerta na hora.' }),
  t({ id: 'det-correlacao-wazuh', area: 'deteccao', lado: 'blue', prioridade: 'alta', risco: 'leitura', tecnica: 'T1087.004', frameworks: ['MITRE-ATTCK'],
    titulo: 'Regras de correlação no SIEM (AccessDenied, enumeração, root, console sem MFA)',
    objetivo: 'O nativo não correlaciona sinais de fontes diferentes.',
    como: ['Regras: rajada de AccessDenied, enumeração de IAM, uso de root, ConsoleLogin sem MFA, bucket que vira público, GetSecretValue em volume, SSM em instância sensível, desligar logging.', 'Validar cada regra com evento de teste e com logtest antes de recarregar.', 'Medir ruído e ajustar limites com linha de base.'],
    deteccaoEsperada: 'Cada regra dispara com o evento de teste correspondente.', criterioSucesso: 'Todas as regras validadas e com taxa de falso positivo conhecida.' }),
  t({ id: 'det-purple-stratus', area: 'deteccao', lado: 'purple', prioridade: 'media', risco: 'ativo-com-janela', tecnica: '', frameworks: ['MITRE-ATTCK'],
    titulo: 'Emular técnicas de nuvem e medir a detecção (Stratus Red Team)',
    objetivo: 'Provar que o azul pega o vermelho, técnica por técnica.',
    como: ['Em conta de teste, executar técnicas atômicas (ex.: criar chave de acesso, abrir bucket, desligar CloudTrail).', 'Registrar o horário e comparar com o alerta recebido.', 'Anotar o que passou batido e transformar em regra.'],
    deteccaoEsperada: 'Cada técnica produz alerta em tempo conhecido.', criterioSucesso: 'Tabela técnica x alerta x tempo, com lacunas viradas em tarefas.' }),
  t({ id: 'det-resposta-ativa', area: 'deteccao', lado: 'purple', prioridade: 'media', risco: 'ativo-com-janela', tecnica: '', frameworks: ['NIST-IR'],
    titulo: 'Resposta técnica: bloquear IP no WAF e derrubar sessão no Cognito',
    objetivo: 'Conter por tecnologia, sem mexer em dinheiro.',
    como: ['Simular o alerta e conferir a proposta de bloqueio.', 'Executar com aprovação: IP set do WAF com prazo e global sign-out do usuário.', 'Medir o tempo entre alerta e contenção e testar o desfazer.'],
    deteccaoEsperada: 'Proposta de resposta registrada; ação aprovada e auditada.', criterioSucesso: 'Contenção em minutos, reversível e com trilha.' }),

  // ---------------------------------------------------------------- Custo e processo
  t({ id: 'finops-anomalia', area: 'finops', lado: 'blue', prioridade: 'media', risco: 'leitura', tecnica: 'T1496', frameworks: ['AWS-WAF-Cost'],
    titulo: 'Anomalia de custo como sinal de segurança (cryptojacking e abuso)',
    objetivo: 'Pico de custo pode ser o primeiro sinal de uso indevido.',
    como: ['Ligar Cost Anomaly Detection e orçamentos com alerta.', 'Reduzir polling e retentativas sem pausa nos aplicativos (também reduz custo e bloqueios).', 'Revisar concorrência reservada de funções públicas.'],
    deteccaoEsperada: 'Alerta de anomalia de custo por serviço e região.', criterioSucesso: 'Anomalia investigada em até um dia útil.' }),
  t({ id: 'proc-janela-testes', area: 'processo', lado: 'blue', prioridade: 'media', risco: 'leitura', tecnica: '', frameworks: ['NIST-CSF'],
    titulo: 'Testes de aplicativos novos com aviso prévio e rede separada',
    objetivo: 'Um teste defeituoso não pode derrubar o acesso de toda a empresa.',
    como: ['Exigir aviso à Segurança antes de testar app novo.', 'Usar rede e ambiente separados e contas de teste.', 'Aplicar limite por rota para a rota ruidosa.'],
    deteccaoEsperada: 'Bloqueios em massa do mesmo IP geram alerta com contexto.', criterioSucesso: 'Teste novo não afeta o restante da empresa.' }),
];

const sem = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Sinônimos das áreas dos achados (como saem do analisador e dos relatórios) para as áreas do playbook. */
const SINONIMOS: Record<string, readonly string[]> = {
  waf: ['waf'], cloudfront: ['cloudfront'], cognito: ['cognito'], iam: ['iam'], s3: ['s3'], lambda: ['lambda'], rds: ['rds'], aurora: ['rds'],
  apigateway: ['apigw'], apigw: ['apigw'], ec2: ['rede'], sg: ['rede'], rede: ['rede'],
  cloudtrail: ['deteccao'], guardduty: ['deteccao'], securityhub: ['deteccao'], config: ['deteccao'], deteccao: ['deteccao'], auditoria: ['deteccao'], wazuh: ['deteccao'], siem: ['deteccao'],
  amplify: ['lambda'], secrets: ['lambda'], segredos: ['lambda'], webhook: ['webhooks'], webhooks: ['webhooks'], custodia: ['custodia'], ssm: ['custodia'],
  finops: ['finops'], processo: ['processo'], devlocal: ['dev-local'], dados: ['s3', 'rds'], identidade: ['cognito', 'iam'],
};

/** Áreas do playbook que cobrem uma área de achado (vazio se não houver). */
export const areasDoPlaybook = (area: string): string[] => {
  const k = sem(area).replace(/[^a-z0-9]/g, '');
  return [...(SINONIMOS[k] ?? [])];
};
/** Primeira área do playbook para a área do achado, ou null. */
export const areaDoPlaybook = (area: string): string | null => areasDoPlaybook(area)[0] ?? null;
/** Testes sugeridos para as áreas presentes nos achados; a detecção entra sempre (é o que mede o resto). */
export function sugerirTestes(areas: readonly string[]): TesteSeguranca[] {
  const alvo = new Set<string>(['deteccao']);
  for (const a of areas) for (const p of areasDoPlaybook(a)) alvo.add(p);
  const ordem: Record<SeveridadeAws, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };
  return PLAYBOOK.filter((x) => alvo.has(x.area)).sort((a, b) => ordem[a.prioridade] - ordem[b.prioridade] || a.id.localeCompare(b.id));
}

export const testePorId = (id: string): TesteSeguranca | undefined => PLAYBOOK.find((x) => x.id === id);
