/**
 * Política de resposta ativa: dado um evento de segurança, decide O QUE pode ser feito e COM QUE AUTONOMIA.
 * Funções puras. Não executa nada: quem executa (Wazuh, agente do app) consulta esta política antes.
 *
 * Princípio: a segurança só opera controles técnicos (WAF, Cognito). Automatize só o que é reversível e não
 * tira acesso de cliente real; o resto fica em "aprovar" (um humano decide). Cada trava abaixo é testada.
 */

export type NivelResposta = 'observar' | 'sugerir' | 'aprovar' | 'automatico';
const ORDEM: readonly NivelResposta[] = ['observar', 'sugerir', 'aprovar', 'automatico'];
export const minNivel = (a: NivelResposta, b: NivelResposta): NivelResposta => (ORDEM.indexOf(a) <= ORDEM.indexOf(b) ? a : b);

/**
 * Só controles de TECNOLOGIA que a segurança pode operar: WAF e Cognito. Nada aqui mexe em saldo, saque,
 * estorno ou cadastro financeiro; isso é da operação do negócio e a segurança apenas AVISA (`notificar`).
 */
export type AcaoResposta = 'notificar' | 'waf-bloquear-ip' | 'cognito-revogar-sessoes' | 'cognito-desabilitar-usuario';

export interface DefAcao {
  rotulo: string;
  /** Como desfazer. */
  desfazer: string;
  /** Tira o acesso de um cliente real (pode ser falso positivo): nunca roda sem aprovação humana. */
  afetaCliente: boolean;
  /** Teto de autonomia, não importa o que a configuração peça. */
  nivelMaximo: NivelResposta;
  /** Duração máxima em minutos (null = não se aplica). */
  ttlMaxMin: number | null;
}

export const ACOES: Record<AcaoResposta, DefAcao> = {
  'notificar': { rotulo: 'Avisar a equipe', desfazer: 'Nada a desfazer.', afetaCliente: false, nivelMaximo: 'automatico', ttlMaxMin: null },
  'waf-bloquear-ip': { rotulo: 'Bloquear IP no WAF por tempo limitado', desfazer: 'Remover o IP do IP set do WAF (some sozinho no fim do prazo).', afetaCliente: false, nivelMaximo: 'automatico', ttlMaxMin: 1440 },
  'cognito-revogar-sessoes': { rotulo: 'Derrubar as sessões do usuário no Cognito (global sign-out)', desfazer: 'O usuário entra de novo com a senha.', afetaCliente: false, nivelMaximo: 'automatico', ttlMaxMin: null },
  'cognito-desabilitar-usuario': { rotulo: 'Desabilitar o usuário no Cognito', desfazer: 'AdminEnableUser reativa o usuário.', afetaCliente: true, nivelMaximo: 'aprovar', ttlMaxMin: null },
};

/** Ações que exigem um IP público válido. */
export const ACOES_COM_IP: readonly AcaoResposta[] = ['waf-bloquear-ip'];
/** Ações que exigem um usuário Cognito válido. */
export const ACOES_COM_USUARIO: readonly AcaoResposta[] = ['cognito-revogar-sessoes', 'cognito-desabilitar-usuario'];

/** Id de user pool do Cognito, ex.: us-east-2_AbC123xyz. */
export const validarPoolId = (s: string): boolean => /^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]{4,32}$/.test(s);
/** Nome de usuário do Cognito: sub (UUID) ou texto simples. Sem espaço, aspas, barra ou caractere de shell. */
export const validarUsuarioCognito = (s: string): boolean => /^[A-Za-z0-9_.@+-]{1,128}$/.test(s);

// ----------------------------------------------------------------------------- validação de IP

const v4 = (s: string): number | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.some((n) => n > 255) ? null : ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3];
};
const mascara = (bits: number) => (bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0);
const dentroV4 = (ip: number, base: string, bits: number) => ((ip & mascara(bits)) >>> 0) === (((v4(base) as number) & mascara(bits)) >>> 0);

/** Faixas IPv4 que nunca devem ser bloqueadas por serem internas, reservadas ou de documentação. */
const NAO_PUBLICAS_V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** IPv6 normalizado pelo parser de URL (rejeita lixo); só 2000::/3 e fora de 2001:db8 conta como público. */
function normalizarV6(s: string): string | null {
  if (!s.includes(':') || s.length > 45 || !/^[0-9a-f:.]+$/i.test(s)) return null;
  try { return new URL(`http://[${s}]/`).hostname; } catch { return null; }
}
const v6Publico = (n: string) => /^\[[23][0-9a-f]{0,3}:/.test(n) && !n.startsWith('[2001:db8:');

export interface ValidacaoIp { ok: boolean; motivo?: 'formato-invalido' | 'nao-publico' | 'ip-protegido' }

/** Confere se um IP pode ser alvo de bloqueio. Rejeita texto estranho (inclusive tentativa de injeção de comando). */
export function validarIpBloqueio(ip: string, protegidos: readonly string[] = []): ValidacaoIp {
  const s = ip.trim();
  const n4 = v4(s);
  if (n4 !== null) {
    if (NAO_PUBLICAS_V4.some(([b, bits]) => dentroV4(n4, b, bits))) return { ok: false, motivo: 'nao-publico' };
    for (const p of protegidos) {
      const [base, bitsTxt] = p.split('/');
      const bits = bitsTxt === undefined ? 32 : Number(bitsTxt);
      if (v4(base) !== null && Number.isInteger(bits) && bits >= 0 && bits <= 32 && dentroV4(n4, base, bits)) return { ok: false, motivo: 'ip-protegido' };
    }
    return { ok: true };
  }
  const n6 = normalizarV6(s);
  if (n6 === null) return { ok: false, motivo: 'formato-invalido' };
  if (!v6Publico(n6)) return { ok: false, motivo: 'nao-publico' };
  if (protegidos.some((p) => normalizarV6(p) === n6)) return { ok: false, motivo: 'ip-protegido' };
  return { ok: true };
}

// ----------------------------------------------------------------------------- decisão

export interface PoliticaResposta {
  /** Autonomia que o administrador liberou por ação. O padrão de quem não está aqui é "sugerir". */
  nivelPorAcao: Partial<Record<AcaoResposta, NivelResposta>>;
  /** IPs ou CIDRs IPv4 que nunca são bloqueados (equipe, parceiros, a própria infraestrutura). */
  ipsProtegidos: readonly string[];
  /** Usuários do Cognito que nunca são derrubados nem desabilitados (contas de serviço, de teste, da equipe). */
  usuariosProtegidos?: readonly string[];
  /** Disjuntor: acima disso por hora, o automático volta a pedir aprovação. */
  maxBloqueiosPorHora: number;
  ttlPadraoMin: number;
  /** Chave geral: ligada, tudo vira só observação. */
  killSwitch: boolean;
}

export interface EventoResposta {
  acao: AcaoResposta;
  ip?: string;
  /** Usuário Cognito (sub ou username) e o pool dele, para as ações cognito-*. */
  usuario?: string;
  poolId?: string;
  confianca: 'baixa' | 'media' | 'alta';
}

export interface Decisao {
  acao: AcaoResposta;
  nivel: NivelResposta;
  exigeAprovacao: boolean;
  executaSozinho: boolean;
  ttlMin: number | null;
  motivos: string[];
  recusadoPor: string[];
}

export const POLITICA_SEGURA: PoliticaResposta = { nivelPorAcao: {}, ipsProtegidos: [], maxBloqueiosPorHora: 20, ttlPadraoMin: 60, killSwitch: false };

export function decidir(ev: EventoResposta, pol: PoliticaResposta, bloqueiosNaUltimaHora = 0): Decisao {
  const def = ACOES[ev.acao];
  const motivos: string[] = [];
  const montar = (nivel: NivelResposta, recusadoPor: string[] = []): Decisao => ({
    acao: ev.acao, nivel, exigeAprovacao: nivel === 'aprovar', executaSozinho: nivel === 'automatico',
    ttlMin: def.ttlMaxMin === null ? null : Math.min(pol.ttlPadraoMin, def.ttlMaxMin), motivos, recusadoPor,
  });
  if (pol.killSwitch) { motivos.push('Chave geral desligada: só observa.'); return montar('observar', ['kill-switch']); }

  let nivel = minNivel(pol.nivelPorAcao[ev.acao] ?? 'sugerir', def.nivelMaximo);
  if (def.afetaCliente && nivel === 'automatico') nivel = 'aprovar'; // nunca automático se tira acesso de cliente, mesmo que o teto mude
  if (ACOES_COM_IP.includes(ev.acao)) {
    const v = validarIpBloqueio(ev.ip ?? '', pol.ipsProtegidos);
    if (!v.ok) { motivos.push(`IP não pode ser bloqueado (${v.motivo}).`); return montar('observar', [v.motivo as string]); }
  }
  if (ACOES_COM_USUARIO.includes(ev.acao)) {
    const u = ev.usuario ?? '';
    if (!validarUsuarioCognito(u)) { motivos.push('Usuário inválido para a ação.'); return montar('observar', ['usuario-invalido']); }
    if (ev.poolId !== undefined && !validarPoolId(ev.poolId)) { motivos.push('Id do user pool inválido.'); return montar('observar', ['pool-invalido']); }
    if ((pol.usuariosProtegidos ?? []).some((p) => p.toLowerCase() === u.toLowerCase())) { motivos.push('Usuário protegido: não é alvo de resposta.'); return montar('observar', ['usuario-protegido']); }
  }
  if (nivel === 'automatico') {
    if (ev.confianca !== 'alta') { nivel = 'aprovar'; motivos.push('Confiança não é alta: um humano decide.'); }
    else if (bloqueiosNaUltimaHora >= pol.maxBloqueiosPorHora) { nivel = 'aprovar'; motivos.push('Limite por hora atingido (disjuntor): um humano decide.'); }
  }
  motivos.push(`Autonomia final: ${nivel}.`);
  return montar(nivel);
}
