/**
 * Biblioteca de documentos: taxonomia e classificador local (sem IA).
 * Taxonomia: empresa -> sistema -> assunto -> tipo.
 * A classificacao usa caminho/nome do arquivo (peso maior) e o texto (peso menor).
 */

export const BIB_SISTEMAS = ['fabric', 'dex', 'cryptobrokers', 'exchange', 'logs', 'aws', 'wazuh', 'vpn', 'geral'] as const;
export const BIB_ASSUNTOS = ['finops', 'devops', 'secops', 'ciberseguranca', 'governanca', 'outros'] as const;
export const BIB_TIPOS = ['relatorio', 'runbook', 'achado', 'decisao', 'analise', 'ata', 'referencia'] as const;
export const BIB_CONFIANCA = ['alta', 'media', 'baixa'] as const;

export type BibSistema = (typeof BIB_SISTEMAS)[number];
export type BibAssunto = (typeof BIB_ASSUNTOS)[number];
export type BibTipo = (typeof BIB_TIPOS)[number];
export type BibConfianca = (typeof BIB_CONFIANCA)[number];

export const BIB_ROTULOS = {
  sistema: { fabric: 'Fabric', dex: 'DEX', cryptobrokers: 'CryptoBrokers', exchange: 'Exchange', logs: 'Logs', aws: 'AWS', wazuh: 'Wazuh', vpn: 'VPN', geral: 'Geral' },
  assunto: { finops: 'FinOps', devops: 'DevOps', secops: 'SecOps', ciberseguranca: 'Cibersegurança', governanca: 'Governança', outros: 'Outros' },
  tipo: { relatorio: 'Relatório', runbook: 'Runbook', achado: 'Achado', decisao: 'Decisão', analise: 'Análise', ata: 'Ata', referencia: 'Referência' },
} as const;

export interface BibClassificacao {
  empresa: string;
  sistema: BibSistema;
  assunto: BibAssunto;
  tipo: BibTipo;
  titulo: string;
  dataDocumento: string | null;
  tags: string[];
  confianca: BibConfianca;
}

type Regras<T extends string> = Array<[T, RegExp]>;

const SISTEMAS: Regras<BibSistema> = [
  ['fabric', /\bfabric\b/],
  ['dex', /\bdex\b/],
  ['cryptobrokers', /crypto\s*-?brokers?/],
  ['exchange', /\bexchange\b/],
  ['wazuh', /\bwazuh\b/],
  ['vpn', /\b(vpn|openvpn|split[\s-]?tunnel)\b/],
  ['logs', /\b(logs?|cloudtrail|cloudwatch)\b/],
  ['aws', /\b(aws|iam|s3|ec2|rds|aurora|waf|vpc)\b/],
];

const ASSUNTOS: Regras<BibAssunto> = [
  ['finops', /\b(finops|custo|custos|cost|billing|fatura|economia|savings?|orcamento|budget)\b/],
  ['devops', /\b(devops|deploy|pipeline|ci\/cd|cicd|terraform|docker|kubernetes|k8s|infra(estrutura)?)\b/],
  ['secops', /\b(secops|incidente|alerta|soc|siem|resposta|deteccao|monitoramento)\b/],
  ['ciberseguranca', /\b(ciberseguranca|seguranca|vulnerabilidade|cve|mfa|pentest|risco|exposicao|porta\s*22|certificado|revogacao)\b/],
  ['governanca', /\b(governanca|compliance|politica|lgpd|auditoria|iso\s*27001)\b/],
];

const TIPOS: Regras<BibTipo> = [
  ['runbook', /\b(runbook|playbook|procedimento|passo\s*a\s*passo|how[\s-]?to)\b/],
  ['achado', /\b(achados?|finding|vulnerabilidade|nao\s*conformidade)\b/],
  ['decisao', /\b(decisao|adr|decisoes)\b/],
  ['ata', /\b(ata|reuniao|meeting)\b/],
  ['analise', /\b(analise|investigacao|diagnostico)\b/],
  ['relatorio', /\b(relatorio|report|sumario|resumo\s*executivo|gerencial|tecnico\s*final)\b/],
  ['referencia', /\b(referencia|guia|manual|documentacao|readme)\b/],
];

export function normalizarBib(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function pontuar<T extends string>(regras: Regras<T>, forte: string, fraco: string): Array<[T, number]> {
  const out: Array<[T, number]> = [];
  for (const [chave, re] of regras) {
    let p = 0;
    if (re.test(forte)) p += 3;
    const m = fraco.match(new RegExp(re.source, 'g'));
    if (m) p += Math.min(m.length, 5);
    if (p > 0) out.push([chave, p]);
  }
  return out.sort((a, b) => b[1] - a[1]);
}

function extrairTitulo(nome: string, texto: string): string {
  const linhas = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 15);
  const h1 = linhas.find((l) => /^#\s+\S/.test(l));
  if (h1) return h1.replace(/^#+\s*/, '').slice(0, 200);
  const primeira = linhas.find((l) => l.length >= 4 && l.length <= 140 && !/^[|\-=`*]/.test(l));
  if (primeira) return primeira.replace(/^#+\s*/, '').slice(0, 200);
  return nome.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Sem título';
}

function extrairData(nome: string): string | null {
  const iso = nome.match(/(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/** Sugere classificacao a partir do caminho relativo (pasta/arquivo) e do texto extraido. */
export function classificarDocumento(caminho: string, texto: string, empresaPadrao = 'ether'): BibClassificacao {
  const partes = caminho.replace(/\\/g, '/').split('/').filter(Boolean);
  const nome = partes[partes.length - 1] ?? caminho;
  const forte = normalizarBib(partes.join(' '));
  const fraco = normalizarBib(texto.slice(0, 20000));

  const s = pontuar(SISTEMAS, forte, fraco);
  const a = pontuar(ASSUNTOS, forte, fraco);
  const t = pontuar(TIPOS, forte, fraco);

  const sistema = s[0]?.[0] ?? 'geral';
  const assunto = a[0]?.[0] ?? 'outros';
  const tipo = t[0]?.[0] ?? 'referencia';

  const acertos = [s[0]?.[1] ?? 0, a[0]?.[1] ?? 0, t[0]?.[1] ?? 0];
  const fortes = acertos.filter((p) => p >= 3).length;
  const confianca: BibConfianca = fortes === 3 ? 'alta' : fortes >= 1 ? 'media' : 'baixa';

  const tags = Array.from(new Set([
    ...s.slice(0, 2).map(([k]) => k),
    ...a.slice(0, 2).map(([k]) => k),
  ] as string[]));

  return {
    empresa: empresaPadrao,
    sistema,
    assunto,
    tipo,
    titulo: extrairTitulo(nome, texto),
    dataDocumento: extrairData(nome),
    tags,
    confianca,
  };
}
