/**
 * ARTEX — framework ofensivo agêntico adotado por atacantes (ex.: Storm-3358).
 *
 * Este módulo é DEFENSIVO: descreve como DETECTAR e CAÇAR o uso do ARTEX contra
 * um alvo, mapeado à Matriz ATT&CK. Não contém e não embute o framework ofensivo.
 *
 * Consenso das fontes: caçar por COMPORTAMENTO, não por nome nem por IOC fixo —
 * os operadores trocam IP e User-Agent. Os marcadores abaixo servem para busca
 * retroativa, com cautela, nunca como blocklist viva.
 */

export type CamadaArtex = 'web' | 'identidade' | 'host' | 'nuvem' | 'comportamento';
export type ConfiancaArtex = 'alta' | 'media' | 'indicio';

export interface SinalArtex {
  id: string;
  titulo: string;
  camada: CamadaArtex;
  /** O que o ARTEX faz / como o rastro aparece. */
  descricao: string;
  /** Dica de caça: o que procurar e como. */
  comoCacar: string;
  /** Técnicas ATT&CK relacionadas (resolvem em data/attack.ts). */
  mitreIds: string[];
  confianca: ConfiancaArtex;
}

export interface MarcadorArtex {
  tipo: 'User-Agent' | 'Header' | 'Infra' | 'Porta' | 'Arquivo' | 'Banco' | 'Auditoria' | 'Ambiente';
  valor: string;
  nota: string;
  /** 'alvo' = visível no tráfego que chega ao alvo; 'forense' = num host onde o ARTEX rodou. */
  visao: 'alvo' | 'forense';
  /** Confiança do indicador isolado. */
  confianca: ConfiancaArtex;
  /** Arquivo-fonte do ARTEX que fundamenta o indicador (quando confirmado em código). */
  baseadoEm?: string;
}

/** Família de regra/consulta implantável, descrita em texto (não embute o código AGPL do ARTEX). */
export interface RegraArtex {
  id: string;
  formato: 'Sigma' | 'Sigma (correlação)' | 'Suricata' | 'MISP/CSV' | 'ATT&CK' | 'Triagem';
  titulo: string;
  logica: string;
  mitreIds: string[];
}

export const CAMADA_ARTEX: Record<CamadaArtex, { label: string; icone: string; tone: 'info' | 'ok' | 'warning' | 'serious' | 'muted' }> = {
  comportamento: { label: 'Comportamento (loop do agente)', icone: 'pi-sync', tone: 'serious' },
  web: { label: 'Web / aplicação', icone: 'pi-globe', tone: 'info' },
  identidade: { label: 'Identidade / login', icone: 'pi-id-card', tone: 'warning' },
  host: { label: 'Host / endpoint', icone: 'pi-server', tone: 'warning' },
  nuvem: { label: 'Nuvem', icone: 'pi-cloud', tone: 'info' },
};

export const CONFIANCA_ARTEX: Record<ConfiancaArtex, { label: string; tone: 'ok' | 'warning' | 'muted' }> = {
  alta: { label: 'Sinal forte', tone: 'ok' },
  media: { label: 'Sinal médio', tone: 'warning' },
  indicio: { label: 'Indício (confirmar)', tone: 'muted' },
};

export const ARTEX_RESUMO =
  'O ARTEX é um framework de pentest com IA (planner + workers) que trata cada ferramenta (nmap, nuclei, ' +
  'navegador) como um servidor MCP e roda o ciclo explorar → decidir → executar de forma autônoma. Foi ' +
  'publicado como código aberto e adaptado por atacantes (a Microsoft/FBI atribuem parte da infraestrutura ao ' +
  'Storm-3358). Como o agente age em velocidade de máquina, ele deixa uma assinatura volumétrica e sequencial ' +
  'em vários logs — é por aí que se caça, não pelo nome.';

export const ARTEX_SINAIS: SinalArtex[] = [
  {
    id: 'loop-agentico',
    titulo: 'Loop explorar → decidir → executar em velocidade de máquina',
    camada: 'comportamento',
    descricao: 'O mesmo ator percorre recon, exploração e exfiltração em minutos, encadeando estágios rápido demais para ser humano.',
    comoCacar: 'Correlacione, por IP/identidade, eventos de estágios diferentes (varredura → tentativa de exploit → acesso a credencial) dentro de uma janela curta (ex.: < 10 min). O encadeamento é o sinal, não cada evento isolado.',
    mitreIds: ['T1595', 'T1190', 'T1552'],
    confianca: 'alta',
  },
  {
    id: 'web-40x-burst',
    titulo: 'Rajada de respostas 40x de um único IP',
    camada: 'web',
    descricao: 'O worker varre caminhos e parâmetros muito rápido, gerando um pico de 401/403/404 de uma mesma origem.',
    comoCacar: 'Agrupe status 4xx por IP de origem em janelas de 1–5 min; alerte acima de um limite (ex.: > 100). Compare com a linha de base do endpoint.',
    mitreIds: ['T1595', 'T1190'],
    confianca: 'alta',
  },
  {
    id: 'web-injecao',
    titulo: 'Padrões de path traversal, LFI e command injection',
    camada: 'web',
    descricao: 'As sondas do agente incluem travessia de diretório, inclusão de arquivo e injeção de comando contra parâmetros.',
    comoCacar: 'Procure nos logs de acesso/WAF por sequências como "../", "/etc/passwd", "php://filter", ";id", "|whoami" nos parâmetros. Casado com o 40x-burst, sobe a confiança.',
    mitreIds: ['T1190', 'T1059'],
    confianca: 'media',
  },
  {
    id: 'id-spray',
    titulo: 'Rajada de login falho entre provedores de identidade',
    camada: 'identidade',
    descricao: 'Password spraying e tentativas automatizadas contra Okta, Entra ID, Cognito e afins.',
    comoCacar: 'Conte falhas de autenticação por origem cruzando MUITAS contas (spraying) em janela curta; some eventos dos vários IdPs. Observe também abuso de fluxos de recuperação de conta.',
    mitreIds: ['T1110', 'T1078'],
    confianca: 'alta',
  },
  {
    id: 'id-conta-nova',
    titulo: 'Conta nova seguida de sessões múltiplas',
    camada: 'identidade',
    descricao: 'Criação de conta (ou auto-cadastro, ex.: Cognito) seguida de logins de várias sessões em sequência.',
    comoCacar: 'Alerta para criação de conta seguida, em minutos, de sign-ins de múltiplas sessões/fingerprints. Revise anomalias de auto-cadastro.',
    mitreIds: ['T1136', 'T1078'],
    confianca: 'media',
  },
  {
    id: 'host-credenciais',
    titulo: 'Leitura rápida de arquivos sensíveis e de credenciais',
    camada: 'host',
    descricao: 'Pós-acesso, o agente lê /etc/shadow, .env, chaves privadas e arquivos de credencial de nuvem em rajada.',
    comoCacar: 'FIM/auditd no Wazuh: alerte acesso a /etc/shadow, **/.env, id_rsa, ~/.aws/credentials, ~/.config/gcloud em curto intervalo pelo mesmo processo/usuário.',
    mitreIds: ['T1552', 'T1005'],
    confianca: 'alta',
  },
  {
    id: 'host-exfil',
    titulo: 'Reverse shell e saída para webhook/file-sharing',
    camada: 'host',
    descricao: 'Execução de shell reverso e envio de dados para serviços de webhook ou compartilhamento de arquivos.',
    comoCacar: 'Monitore conexões de saída para domínios de webhook/transfer (webhook.site, pipedream, transfer.sh, requestbin) e shells saindo de processos de serviço web.',
    mitreIds: ['T1071', 'T1567'],
    confianca: 'media',
  },
  {
    id: 'enrich-fanout',
    titulo: 'Enriquecimento: GET "só título" em leque para vários ativos',
    camada: 'web',
    descricao: 'Antes do ataque, o ARTEX enriquece cada ativo com um GET que NÃO segue redirect, desliga keep-alive e lê só o início da resposta para pegar o <title> (UA artex-enrich/1.0, concorrência 4, sem rate limit). Confirmado em enrich/enrich.go.',
    comoCacar: 'Procure uma origem abrindo conexões curtas (um GET, lê o título, desconecta) contra MUITOS hosts distintos em janela curta. O leque (largura), não só o volume, é o sinal. O UA ajuda mas pode ser trocado.',
    mitreIds: ['T1595', 'T1592'],
    confianca: 'media',
  },
  {
    id: 'host-proxy-ca',
    titulo: 'Host: processo com proxy + CA do mitmproxy injetados juntos',
    camada: 'host',
    descricao: 'Para gravar tudo, o ARTEX injeta HTTP(S)_PROXY junto das vars de CA (SSL_CERT_FILE, REQUESTS_CA_BUNDLE, CURL_CA_BUNDLE, GIT_SSL_CAINFO, NODE_EXTRA_CA_CERTS) em cada ferramenta que dispara (agent/worker.go), apontando para a CA que ele mesmo gerou. É um MITM local de gravação.',
    comoCacar: 'Na triagem de host (/proc ou dump forense): processo carregando var de proxy E uma var de CA-trust do mitmproxy ao mesmo tempo. Mais específico que a porta :8787/:8788 sozinha.',
    mitreIds: ['T1557', 'T1552'],
    confianca: 'media',
  },
  {
    id: 'nuvem-aws-probe',
    titulo: 'AWS: rajada de probing de permissão',
    camada: 'nuvem',
    descricao: 'Muitas respostas DryRunOperation/UnauthorizedOperation/AccessDenied do mesmo identity em segundos, mapeando o que pode fazer.',
    comoCacar: 'CloudTrail: conte errorCode UnauthorizedOperation/AccessDenied por principal por minuto; alerte acima de um limite. É mapeamento de permissão automatizado.',
    mitreIds: ['T1087', 'T1069'],
    confianca: 'alta',
  },
  {
    id: 'nuvem-azure-blob',
    titulo: 'Azure: PutBlob seguido de DeleteBlob em ~1s',
    camada: 'nuvem',
    descricao: 'Escrita e remoção do mesmo blob quase instantânea — teste automatizado de permissão de escrita em storage.',
    comoCacar: 'Logs de Storage: pares PutBlob→DeleteBlob no mesmo blob com diferença < ~2s pelo mesmo ator.',
    mitreIds: ['T1552'],
    confianca: 'media',
  },
];

/**
 * Marcadores aterrados no código-fonte da edição global do ARTEX (artex-global,
 * AGPL-3.0), lido localmente em 28/11/2026. Cada `baseadoEm` cita o arquivo que
 * fundamenta o indicador — não é mais "a comunidade diz", é o que o código emite.
 * Mesmo assim: indicador estático se troca; priorize os SINAIS de comportamento.
 */
export const ARTEX_MARCADORES: MarcadorArtex[] = [
  // Visão do ALVO — o que aparece no tráfego que chega até você.
  { tipo: 'User-Agent', valor: 'artex-enrich/1.0', visao: 'alvo', confianca: 'media', baseadoEm: 'enrich/enrich.go',
    nota: 'CONFIRMADO no código: o enriquecimento de ativo (DNS/HTTP) manda um GET com esse UA, sem seguir redirect, sem keep-alive, lendo só o início da resposta para extrair o <title>. Concorrência 4. É gerado pelo próprio ARTEX (independe do LLM), mas o operador pode trocar — ausência não é segurança.' },
  { tipo: 'User-Agent', valor: 'norma/0.4', visao: 'alvo', confianca: 'indicio', baseadoEm: 'SDK norma (WebFetch)',
    nota: 'CONFIRMADO: a ferramenta WebFetch do worker usa o UA padrão do SDK norma na fase de ataque. NÃO é exclusivo do ARTEX (outras ferramentas sobre o mesmo SDK compartilham). Visível só em HTTP claro ou ponto que termina TLS. Indício, não prova.' },
  // Visão FORENSE — num host onde o ARTEX foi instalado/rodou (ex.: relay comprometido).
  { tipo: 'Porta', valor: ':8787 (servidor) e 127.0.0.1:8788 (proxy MITM)', visao: 'forense', confianca: 'media', baseadoEm: 'cmd/artex/main.go',
    nota: 'Porta HTTP padrão do servidor/UI (dashboard, tasks, grafo). 8788 é o proxy de gravação local (loopback) que intercepta e grava toda execução Bash/HTTP do worker. UI interna servindo nessa porta = suspeita de instância ARTEX.' },
  { tipo: 'Arquivo', valor: 'mitmproxy-ca-cert.pem', visao: 'forense', confianca: 'media', baseadoEm: 'traffic/traffic.go',
    nota: 'O proxy de gravação gera a própria CA para decifrar e gravar TLS. Procure uma CA confiável instalada por essa via. O nome é compartilhado com o mitmproxy avulso — é lead de caça, não prova sozinha.' },
  { tipo: 'Ambiente', valor: 'HTTP_PROXY/HTTPS_PROXY + *_CA_* injetados no subprocesso', visao: 'forense', confianca: 'alta', baseadoEm: 'agent/worker.go',
    nota: 'O ARTEX injeta a var de proxy JUNTO com a de CA (SSL_CERT_FILE, REQUESTS_CA_BUNDLE, CURL_CA_BUNDLE, GIT_SSL_CAINFO, NODE_EXTRA_CA_CERTS) em cada ferramenta que dispara. Processo carregando proxy + CA-trust do mitmproxy ao mesmo tempo é bem mais específico que a porta. A triagem de host procura essa combinação em /proc.' },
  { tipo: 'User-Agent', valor: 'artex-selfupdate', visao: 'forense', confianca: 'media', baseadoEm: 'selfupdate/github.go',
    nota: 'UA do auto-atualizador ao consultar releases no GitHub. Egress saindo para host de repositório de código com esse UA sugere binário ARTEX presente.' },
  { tipo: 'Auditoria', valor: '【ARTEX 平台管控·非目标防御】', visao: 'forense', confianca: 'alta', baseadoEm: 'guard/guard.go',
    nota: 'Moldura de controle gravada no log de auditoria quando o guard do ARTEX bloqueia uma chamada de ferramenta. Essa string nos registros de um host comprometido sustenta a conclusão de que o ARTEX rodou ali.' },
  { tipo: 'Banco', valor: 'exploration_nodes, assets, companies, activity, agent_prompts (PostgreSQL)', visao: 'forense', confianca: 'alta', baseadoEm: 'db/assets.go, db/config.go',
    nota: 'O grafo duplo (ativos + exploração) e o seed de prompts ficam nessas tabelas. Esse schema no Postgres de um host é característico do data store do ARTEX.' },
  { tipo: 'Infra', valor: 'IPs de C2 do Storm-3358 (jul–nov/2026)', visao: 'forense', confianca: 'indicio',
    nota: 'Atribuídos por Microsoft/FBI. Vários pontuam limpo nos feeds (saídas de VPN/WARP/cloud). Só para busca retroativa com janela de tempo, nunca como blocklist viva.' },
];

/**
 * Regras IMPLANTÁVEIS que o próprio repositório artex-global publica em detections/
 * (Sigma, Suricata, MISP/CSV, camada ATT&CK, triagem). Aqui ficam descritas em texto
 * para guiar a caça; os arquivos prontos ficam no repo ARGPL — converta-os para o seu
 * SIEM/EDR. A lição do defense doc: assinatura estática falha, ancore no comportamento.
 */
export const ARTEX_REGRAS_PRONTAS: RegraArtex[] = [
  { id: 'sig-enrich-ua', formato: 'Sigma', titulo: 'UA de enriquecimento na entrada', logica: 'UA artex-enrich/1.0 chegando a um ativo (enrich/enrich.go). Lado alvo, indício de apoio.', mitreIds: ['T1595'] },
  { id: 'sig-enrich-velocidade', formato: 'Sigma (correlação)', titulo: 'Velocidade/fan-out do enriquecimento', logica: 'Rajada do UA artex-enrich/1.0 de uma origem em janela curta, ou uma origem batendo em muitos hosts distintos (concorrência 4, sem rate limit). A velocidade que a regra de requisição única não pega.', mitreIds: ['T1595'] },
  { id: 'sig-guard-destrutivo', formato: 'Sigma (correlação)', titulo: 'Moldura do guard + comando destrutivo', logica: 'A string de controle do guard e um comando destrutivo (rm -rf, DROP DATABASE, FLUSHALL…) co-ocorrendo no mesmo host numa janela. Cruzar o marcador específico do ARTEX com o sinal (genérico) de destruição sobe a especificidade.', mitreIds: ['T1059'] },
  { id: 'sur-ua', formato: 'Suricata', titulo: 'UAs observáveis no fio', logica: 'artex-enrich/1.0 (presença + variante de enumeração em alta taxa) e prefixo norma/ da WebFetch. Rede fica de propósito estreita a esses dois UAs; demais ferramentas usam UA próprio.', mitreIds: ['T1595', 'T1071'] },
  { id: 'misp-ioc', formato: 'MISP/CSV', titulo: 'Lista de indicadores atômicos', logica: 'UAs, porta :8787/:8788, CA do proxy, schema do Postgres, moldura de auditoria — cada linha com o arquivo-fonte. Os backed-por-regra marcados to_ids; portas/schema forenses, não.', mitreIds: [] },
  { id: 'att-layer', formato: 'ATT&CK', titulo: 'Camada Navigator do ARTEX', logica: 'Oito técnicas em seis táticas (Reconhecimento, C2, Execução, Impacto, Acesso a credencial, Coleta), pontuadas por força de detecção (assinatura específica vs. lead genérico).', mitreIds: ['T1595', 'T1071', 'T1059', 'T1552', 'T1005'] },
  { id: 'triagem-host', formato: 'Triagem', titulo: 'Triagem de host (/proc)', logica: 'Script que procura, num host vivo ou dump forense, a combinação proxy+CA-trust do mitmproxy nos processos, a porta e o schema — o sinal forense mais específico.', mitreIds: [] },
];

export const ARTEX_FONTES: { nome: string; url: string }[] = [
  { nome: 'Microsoft — What defenders need to know about ARTEX', url: 'https://www.microsoft.com/en-us/security/blog/2026/11/25/what-defenders-need-to-know-artex-agentic-ai-framework-threat-actors-abuse/' },
  { nome: 'Elastic Security Labs — Agentic offensive frameworks', url: 'https://www.elastic.co/security-labs/threat-command/agentic-offensive-frameworks-detection-artex' },
  { nome: 'ReversingLabs — Detection strategies for ARTEX and forks', url: 'https://www.reversinglabs.com/blog/threat-researchers-notebook-detection-strategies-for-artex-and-related-forks' },
  { nome: 'SOC Prime — Hunting agentic AI attack activity', url: 'https://socprime.com/blog/artex-detection-hunting-the-ai-pentest-framework-turned-attack-platform/' },
  { nome: 'Phoenix Security — ARTEX agentic offensive frameworks', url: 'https://phoenix.security/artex-agentic-offensive-frameworks-machine-speed-intrusions/' },
  { nome: 'ThreatDefence — Detection, IOCs and hunting', url: 'https://threatdefence.com/article/artex-agentic-attack-framework-detection-hunting' },
  { nome: 'artex-global — docs/defense-en.md (guia de defesa do próprio repo)', url: 'https://github.com/jiwoochris/artex-global/blob/main/docs/defense-en.md' },
  { nome: 'artex-global — detections/ (Sigma, Suricata, MISP, ATT&CK, triagem)', url: 'https://github.com/jiwoochris/artex-global/tree/main/detections' },
];

export const getSinalArtex = (id: string): SinalArtex | undefined => ARTEX_SINAIS.find((s) => s.id === id);

export const getMarcadoresArtex = (visao: 'alvo' | 'forense'): MarcadorArtex[] =>
  ARTEX_MARCADORES.filter((m) => m.visao === visao);
