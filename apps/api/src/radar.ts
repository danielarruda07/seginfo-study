import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AtaqueFonte, AmbienteFiltroSchema, CATEGORIAS_ALERTA, categoriaAlertaPorId, categoriaDoAlerta, CRITICIDADES, criticidadeDoAlerta, type AmbienteFiltro, type CriticidadeAlerta } from '@seginfo/shared';
import { prisma } from './db.js';
import type { AuthedRequest } from './auth.js';
import { isIP } from 'node:net';
import { classificarIp, deCache, type ClassificacaoGreynoise } from './greynoise.js';
import { ipNaoPublico } from './osint.js';
import { wazuhAlertasPorTecnica, wazuhIndexadorFaltando } from './wazuhIndexador.js';

/**
 * Análise dos eventos de ataque. Registrada DENTRO do plugin de rotas de estado
 * (routes.ts), então herda o hook que exige identidade verificada do Cloudflare Access.
 *
 * O resumo é agregado no PostgreSQL (GROUP BY), não em memória: o honeypot exposto gera
 * centenas de milhares de eventos por dia, e carregar as linhas limitaria a janela às
 * últimas horas. Cada consulta usa o índice (usuarioId, escopo, ocorridoEm).
 */

/** Eventos devolvidos por sessão (um bot que roda um script longo gera centenas de comandos). */
const LIMITE_SESSAO = 1000;

/** Senhas tentadas só são armazenadas e exibidas com RADAR_GUARDAR_SENHAS=true. */
export const guardarSenhas = () => process.env.RADAR_GUARDAR_SENHAS === 'true';

/** Técnica por ação, usada quando o coletor não mandou `detalhes.mitre`. */
export const MITRE_POR_ACAO: Record<string, { id: string; nome: string }> = {
  login_falha: { id: 'T1110', nome: 'Brute Force' },
  lockout: { id: 'T1110', nome: 'Brute Force' },
  scan: { id: 'T1046', nome: 'Network Service Discovery' },
  login_ok: { id: 'T1078', nome: 'Valid Accounts' },
  comando: { id: 'T1059', nome: 'Command and Scripting Interpreter' },
  download: { id: 'T1105', nome: 'Ingress Tool Transfer' },
  tunel: { id: 'T1090', nome: 'Proxy' },
  reflexao: { id: 'T1498.002', nome: 'Reflection Amplification' },
};

/** Ações cujo mapeamento casa com a técnica pedida (compara pelo id base, ex.: T1498 ~ T1498.002). */
export const acoesDaTecnica = (tecnica: string): string[] => {
  const base = tecnica.split('.')[0];
  return Object.entries(MITRE_POR_ACAO)
    .filter(([, m]) => m.id === tecnica || m.id.split('.')[0] === base)
    .map(([acao]) => acao);
};

export type Escopo = 'internet' | 'interno' | 'todos';
const EscopoQuery = z.enum(['internet', 'interno', 'todos']).default('todos');

type Tecnica = { id: string; nome: string; eventos: number };

/**
 * Junta as técnicas que vieram do coletor (regra do Wazuh, em `detalhes.mitre`) com as dos
 * eventos sem técnica válida, mapeadas pela ação. Ordena por eventos (desc) e depois por id.
 */
export function combinarMitre(doColetor: Tecnica[], semTecnicaPorAcao: { acao: string; total: number }[]): Tecnica[] {
  const mapa = new Map<string, Tecnica>();
  const somar = (t: Tecnica) => {
    const cur = mapa.get(t.id);
    if (cur) cur.eventos += t.eventos;
    else mapa.set(t.id, { ...t });
  };
  doColetor.forEach(somar);
  for (const { acao, total } of semTecnicaPorAcao) {
    const m = MITRE_POR_ACAO[acao];
    if (m && total > 0) somar({ ...m, eventos: total });
  }
  return [...mapa.values()].sort((a, b) => b.eventos - a.eventos || a.id.localeCompare(b.id));
}

/**
 * Retenção: apaga eventos mais antigos que ATAQUES_RETENCAO_DIAS (padrão 90) e as conexões
 * simples (acao = conexao: sem login, comando nem download) mais antigas que
 * ATAQUES_RETENCAO_CONEXAO_DIAS (padrão 14). As conexões são a maior parte do volume e pouco
 * dizem depois de alguns dias. Roda ao subir (após 1 min) e a cada 6 h. Não faz nada sem DATABASE_URL.
 */
export function iniciarRetencao(app: FastifyInstance) {
  if (!process.env.DATABASE_URL) return;
  const dias = Number(process.env.ATAQUES_RETENCAO_DIAS ?? 90);
  const diasConexao = Number(process.env.ATAQUES_RETENCAO_CONEXAO_DIAS ?? 14);
  if (!Number.isFinite(dias) || dias <= 0) return;

  const limpar = async () => {
    try {
      const corte = new Date(Date.now() - dias * 86_400_000);
      const r = await prisma.ataqueEvento.deleteMany({ where: { ocorridoEm: { lt: corte } } });
      let conexoes = 0;
      if (Number.isFinite(diasConexao) && diasConexao > 0 && diasConexao < dias) {
        const corteConexao = new Date(Date.now() - diasConexao * 86_400_000);
        conexoes = (await prisma.ataqueEvento.deleteMany({ where: { acao: 'conexao', ocorridoEm: { lt: corteConexao } } })).count;
      }
      if (r.count + conexoes > 0) app.log.info({ removidos: r.count, conexoes, dias, diasConexao }, 'radar: retenção aplicada');
    } catch (e) {
      app.log.warn({ err: (e as Error).message }, 'radar: falha ao aplicar retenção');
    }
  };

  const intervalo = setInterval(limpar, 6 * 3_600_000);
  const inicial = setTimeout(limpar, 60_000);
  intervalo.unref();
  inicial.unref();
  app.addHook('onClose', async () => {
    clearInterval(intervalo);
    clearTimeout(inicial);
  });
}

// ---------- SQL ----------

/** Colunas agrupáveis no resumo (lista fechada: nunca vem do usuário). */
const COLUNA = {
  servico: Prisma.raw('"servico"'),
  usuarioTentado: Prisma.raw('"usuarioTentado"'),
  senhaTentada: Prisma.raw('"senhaTentada"'),
  paisOrigem: Prisma.raw('"paisOrigem"'),
  acao: Prisma.raw('"acao"'),
} as const;

/** Elementos de detalhes.mitre (vazio quando não é array) e o que conta como técnica válida. */
const ELEMENTOS_MITRE = Prisma.raw(
  `jsonb_array_elements(CASE WHEN jsonb_typeof("detalhes"->'mitre') = 'array' THEN "detalhes"->'mitre' ELSE '[]'::jsonb END)`,
);
const MITRE_VALIDA = Prisma.raw(
  `(m->>'id') ~ '^T[0-9]{4}(\\.[0-9]{3})?$' AND jsonb_typeof(m->'nome') = 'string' AND length(m->>'nome') <= 120`,
);

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

function filtro(usuarioId: string, desde: Date, escopo: Escopo, ambiente: AmbienteFiltro) {
  return Prisma.sql`"usuarioId" = ${usuarioId} AND "ocorridoEm" >= ${desde}${
    escopo === 'todos' ? Prisma.empty : Prisma.sql` AND "escopo" = ${escopo}`}${ambiente === 'todos' ? Prisma.empty : Prisma.sql` AND "ambiente" = ${ambiente}`}`;
}

async function topPor(coluna: keyof typeof COLUNA, where: Prisma.Sql, limite: number) {
  const col = COLUNA[coluna];
  const rows = await prisma.$queryRaw<{ nome: string; total: bigint }[]>`
    SELECT ${col} AS nome, count(*) AS total FROM "AtaqueEvento"
    WHERE ${where} AND ${col} IS NOT NULL
    GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${limite}`;
  return rows.map((r) => ({ nome: r.nome, total: n(r.total) }));
}

/** Colunas ordenáveis dos alertas Wazuh: fragmentos fixos do SQL (o usuário só escolhe a chave). */
const ORDENS_WAZUH: Record<'ocorridoEm' | 'nivel' | 'regra' | 'sensor', Prisma.Sql> = {
  ocorridoEm: Prisma.sql`"ocorridoEm"`,
  nivel: Prisma.sql`NULLIF(regexp_replace("detalhes"->>'nivel', '[^0-9]', '', 'g'), '')::int`,
  regra: Prisma.sql`("detalhes"->>'regra')`,
  sensor: Prisma.sql`("detalhes"->>'sensor')`,
};

/** Colunas que a tabela de eventos pode ordenar (lista fixa: nada de texto livre vai para o banco). */
export const ORDENS_EVENTOS = ['ocorridoEm', 'ipOrigem', 'acao', 'servico', 'fonte', 'usuarioTentado'] as const;
export type OrdemEvento = (typeof ORDENS_EVENTOS)[number];
export function ordemDeEventos(campo: OrdemEvento, direcao: 'asc' | 'desc') {
  // desempate pelo mais recente, para a ordem ser estável entre páginas
  return campo === 'ocorridoEm' ? [{ ocorridoEm: direcao }] : [{ [campo]: direcao }, { ocorridoEm: 'desc' as const }];
}

export async function registerRadarRoutes(app: FastifyInstance) {
  const uid = (req: unknown) => (req as AuthedRequest).usuarioId;

  // tz = Date.getTimezoneOffset() do navegador (minutos; 180 em UTC-3): a linha do tempo agrupa no horário local
  const ResumoQuery = z.object({
    dias: z.coerce.number().int().min(1).max(90).default(7),
    tz: z.coerce.number().int().min(-840).max(840).default(0),
    escopo: EscopoQuery,
    ambiente: AmbienteFiltroSchema,
  });

  app.get('/api/radar/resumo', async (req, reply) => {
    const q = ResumoQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'parâmetros inválidos' });

    const { dias, tz, escopo, ambiente } = q.data;
    const desde = new Date(Date.now() - dias * 86_400_000);
    const senhas = guardarSenhas();
    const where = filtro(uid(req), desde, escopo, ambiente);
    // granularidade: hora para janelas curtas, dia para janelas longas
    const porHora = dias <= 3;
    const unidade = porHora ? 'hour' : 'day';
    const formato = porHora ? 'YYYY-MM-DD"T"HH24' : 'YYYY-MM-DD';

    const [totais, topIps, topServicos, topUsuarios, topSenhas, topPaises, porAcao, timeline, mitreColetor, semTecnica] = await Promise.all([
      prisma.$queryRaw<{ total: bigint; ips: bigint; falhas: bigint; lockouts: bigint }[]>`
        SELECT count(*) AS total, count(DISTINCT "ipOrigem") AS ips,
               count(*) FILTER (WHERE "acao" = 'login_falha') AS falhas,
               count(*) FILTER (WHERE "acao" = 'lockout') AS lockouts
        FROM "AtaqueEvento" WHERE ${where}`,
      prisma.$queryRaw<{ ip: string; pais: string | null; total: bigint }[]>`
        SELECT "ipOrigem" AS ip, max("paisOrigem") AS pais, count(*) AS total FROM "AtaqueEvento"
        WHERE ${where} AND "ipOrigem" IS NOT NULL
        GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 10`,
      topPor('servico', where, 8),
      topPor('usuarioTentado', where, 10),
      senhas ? topPor('senhaTentada', where, 10) : Promise.resolve([]),
      topPor('paisOrigem', where, 8),
      topPor('acao', where, 10),
      prisma.$queryRaw<{ bucket: string; total: bigint }[]>`
        SELECT to_char(date_trunc(${unidade}, "ocorridoEm" - make_interval(mins => ${tz}::int)), ${formato}) AS bucket,
               count(*) AS total
        FROM "AtaqueEvento" WHERE ${where}
        GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<{ id: string; nome: string; eventos: bigint }[]>`
        SELECT m->>'id' AS id, max(m->>'nome') AS nome, count(*) AS eventos
        FROM "AtaqueEvento", ${ELEMENTOS_MITRE} AS m
        WHERE ${where} AND ${MITRE_VALIDA}
        GROUP BY 1`,
      prisma.$queryRaw<{ acao: string; total: bigint }[]>`
        SELECT "acao" AS acao, count(*) AS total FROM "AtaqueEvento"
        WHERE ${where} AND NOT EXISTS (SELECT 1 FROM ${ELEMENTOS_MITRE} AS m WHERE ${MITRE_VALIDA})
        GROUP BY 1`,
    ]);

    const t = totais[0];
    return {
      dias,
      escopo,
      ambiente,
      total: n(t?.total),
      /** Mantido por compatibilidade: a agregação no banco não tem limite de linhas. */
      truncado: false,
      ipsUnicos: n(t?.ips),
      falhasLogin: n(t?.falhas),
      lockouts: n(t?.lockouts),
      granularidade: porHora ? 'hora' : 'dia',
      topIps: topIps.map((r) => ({ ip: r.ip, pais: r.pais, total: n(r.total) })),
      topServicos,
      topUsuarios,
      senhasHabilitadas: senhas,
      topSenhas,
      topPaises,
      porAcao,
      mitre: combinarMitre(
        mitreColetor.map((r) => ({ id: r.id, nome: r.nome, eventos: n(r.eventos) })),
        semTecnica.map((r) => ({ acao: r.acao, total: n(r.total) })),
      ),
      timeline: timeline.map((r) => ({ bucket: r.bucket, total: n(r.total) })),
    };
  });

const EventosQuery = z.object({
  ordem: z.enum(ORDENS_EVENTOS).default('ocorridoEm'),
  direcao: z.enum(['asc', 'desc']).default('desc'),
    ip: z.string().max(45).optional(),
    servico: z.string().max(32).optional(),
    acao: z.string().max(16).optional(),
    tecnica: z.string().max(16).optional(),
    fonte: AtaqueFonte.optional(),
    ambiente: AmbienteFiltroSchema,
    pais: z.string().length(2).optional(),
    escopo: EscopoQuery,
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  });

  app.get('/api/radar/eventos', async (req, reply) => {
    const q = EventosQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'parâmetros inválidos' });

    const { ip, servico, acao, tecnica, fonte, pais, escopo, ambiente, q: texto, page, limit } = q.data;
    const where = {
      usuarioId: uid(req),
      ...(ip ? { ipOrigem: ip } : {}),
      ...(servico ? { servico } : {}),
      ...(acao ? { acao } : !acao && tecnica ? { acao: { in: acoesDaTecnica(tecnica) } } : {}),
      ...(fonte ? { fonte } : {}),
      ...(pais ? { paisOrigem: pais } : {}),
      ...(escopo !== 'todos' ? { escopo } : {}),
      ...(ambiente !== 'todos' ? { ambiente } : {}),
      ...(texto ? { OR: [
        { ipOrigem: { contains: texto, mode: 'insensitive' as const } },
        { servico: { contains: texto, mode: 'insensitive' as const } },
        { usuarioTentado: { contains: texto, mode: 'insensitive' as const } },
        { alvo: { contains: texto, mode: 'insensitive' as const } },
      ] } : {}),
    };

    const [total, items] = await Promise.all([
      prisma.ataqueEvento.count({ where }),
      prisma.ataqueEvento.findMany({
        where,
        orderBy: ordemDeEventos(q.data.ordem, q.data.direcao),
        skip: page * limit,
        take: limit,
        select: {
          id: true, fonte: true, ocorridoEm: true, ipOrigem: true, paisOrigem: true, portaDestino: true,
          servico: true, protocolo: true, acao: true, usuarioTentado: true, alvo: true, detalhes: true, escopo: true, ambiente: true,
        },
      }),
    ]);
    return { total, items };
  });

  // Alertas encaminhados pelo Wazuh. São o recorte normalizado do forwarder,
  // não o arquivo bruto alerts.json nem todos os eventos do manager.
  const WazuhAlertQuery = z.object({
    ambiente: AmbienteFiltroSchema,
    dias: z.coerce.number().int().min(1).max(30).default(7),
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    ordem: z.enum(['ocorridoEm', 'nivel', 'regra', 'sensor']).default('ocorridoEm'),
    direcao: z.enum(['asc', 'desc']).default('desc'),
    nivelMinimo: z.coerce.number().int().min(1).max(15).default(3),
    /** Filtra por categoria (ver CATEGORIAS_ALERTA). A categoria sai da regra e da descrição, então o filtro roda depois da consulta, com teto. */
    categoria: z.string().max(40).refine((v) => !!categoriaAlertaPorId(v), 'categoria desconhecida').optional(),
    /** Criticidade revista (nível do Wazuh mais o contexto do evento); também filtrada depois da consulta. */
    criticidade: z.enum(CRITICIDADES as unknown as [CriticidadeAlerta, ...CriticidadeAlerta[]]).optional(),
  });
  /** Teto de linhas lidas para categoria e criticidade (calculadas aqui). Só os campos usados no cálculo, então é leve. */
  const TETO_CATEGORIA = 50_000;
  /** Só o que categoriaDoAlerta e criticidadeDoAlerta leem: evita trazer o JSON inteiro de dezenas de milhares de alertas. */
  const DETALHES_LEVES = Prisma.sql`jsonb_build_object('regra', "detalhes"->'regra', 'nivel', "detalhes"->'nivel', 'descricao', "detalhes"->'descricao',
    'rota', "detalhes"->'rota', 'status', "detalhes"->'status', 'decisao', "detalhes"->'decisao', 'agrupados', "detalhes"->'agrupados') AS "detalhes"`;

  /** Resumo dos alertas recebidos do Wazuh por categoria, para o Meu dia e a tela do Wazuh. */
  const CategoriasQuery = z.object({ horas: z.coerce.number().int().min(1).max(720).default(24), ambiente: AmbienteFiltroSchema, nivelMinimo: z.coerce.number().int().min(1).max(15).default(3) });
  app.get('/api/wazuh/categorias', async (req, reply) => {
    const q = CategoriasQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'parâmetros inválidos' });
    const desde = new Date(Date.now() - q.data.horas * 3_600_000);
    const rows = await prisma.$queryRaw<{ detalhes: Prisma.JsonValue; ipOrigem: string | null; acao: string; ocorridoEm: Date }[]>`
      SELECT ${DETALHES_LEVES}, "ipOrigem", "acao", "ocorridoEm"
      FROM "AtaqueEvento"
      WHERE "usuarioId" = ${uid(req)} AND "ocorridoEm" >= ${desde} AND "detalhes" ? 'sensor' AND "detalhes" ? 'regra'
        AND COALESCE(${ORDENS_WAZUH.nivel}, 0) >= ${q.data.nivelMinimo}
        ${q.data.ambiente === 'todos' ? Prisma.empty : Prisma.sql`AND "ambiente" = ${q.data.ambiente}`}
      ORDER BY "ocorridoEm" DESC LIMIT ${TETO_CATEGORIA}`;
    const porCat = new Map<string, { total: number; nivelMax: number; ultimo: string; criticas: number; altas: number }>();
    const porCriticidade: Record<CriticidadeAlerta, number> = { critica: 0, alta: 0, media: 0, baixa: 0 };
    for (const r of rows) {
      const d = (r.detalhes && typeof r.detalhes === 'object' && !Array.isArray(r.detalhes) ? r.detalhes : {}) as Record<string, unknown>;
      const c = categoriaDoAlerta(d);
      const crit = criticidadeDoAlerta(d, { ipOrigem: r.ipOrigem, acao: r.acao }).nivel;
      porCriticidade[crit]++;
      const atual = porCat.get(c.id) ?? { total: 0, nivelMax: 0, ultimo: r.ocorridoEm.toISOString(), criticas: 0, altas: 0 };
      atual.total++;
      atual.nivelMax = Math.max(atual.nivelMax, Number(d.nivel ?? 0));
      if (crit === 'critica') atual.criticas++;
      if (crit === 'alta') atual.altas++;
      porCat.set(c.id, atual);
    }
    const categorias = CATEGORIAS_ALERTA.filter((c) => porCat.has(c.id)).map((c) => ({ id: c.id, rotulo: c.rotulo, frente: c.frente, plataforma: c.plataforma, ...porCat.get(c.id)! }))
      .sort((a, b) => b.criticas - a.criticas || b.altas - a.altas || b.nivelMax - a.nivelMax || b.total - a.total);
    return { horas: q.data.horas, total: rows.length, truncado: rows.length === TETO_CATEGORIA, porCriticidade, categorias };
  });

  app.get('/api/wazuh/alertas', async (req, reply) => {
    const parsed = WazuhAlertQuery.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ error: 'parâmetros inválidos' });
    const { dias, ambiente, q: texto, page, limit, ordem, direcao, nivelMinimo, categoria, criticidade } = parsed.data;
    const colunaOrdem = ORDENS_WAZUH[ordem];
    const sentido = direcao === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
    const desde = new Date(Date.now() - dias * 86_400_000);
    const where = Prisma.sql`"usuarioId" = ${uid(req)} AND "ocorridoEm" >= ${desde}
      AND "detalhes" ? 'sensor' AND "detalhes" ? 'regra'
      AND COALESCE(${ORDENS_WAZUH.nivel}, 0) >= ${nivelMinimo}
      ${ambiente === 'todos' ? Prisma.empty : Prisma.sql`AND "ambiente" = ${ambiente}`}
      ${texto ? Prisma.sql`AND ("detalhes"->>'sensor' ILIKE ${`%${texto}%`} OR "detalhes"->>'regra' ILIKE ${`%${texto}%`} OR "detalhes"->>'descricao' ILIKE ${`%${texto}%`} OR "alvo" ILIKE ${`%${texto}%`}
        OR "detalhes"->>'rota' ILIKE ${`%${texto}%`} OR "detalhes"->>'app' ILIKE ${`%${texto}%`} OR "detalhes"->>'reqId' ILIKE ${`%${texto}%`}
        OR COALESCE("ipOrigem"::text, '') ILIKE ${`%${texto}%`})` : Prisma.empty}`;
    type LinhaAlerta = {
      id: string; fonte: string; ocorridoEm: Date; ipOrigem: string | null; paisOrigem: string | null;
      servico: string | null; acao: string; alvo: string | null; detalhes: Prisma.JsonValue; ambiente: string;
    };
    const det = (d: Prisma.JsonValue) => (d && typeof d === 'object' && !Array.isArray(d) ? (d as Record<string, unknown>) : {});
    let totais: { total: bigint }[];
    let rows: LinhaAlerta[];
    const critDe = (r: LinhaAlerta) => criticidadeDoAlerta(det(r.detalhes), { ipOrigem: r.ipOrigem, acao: r.acao });
    if (categoria || criticidade) {
      // categoria e criticidade saem da regra e do contexto: lê a janela (só campos leves, com teto), filtra aqui
      // e depois busca completas só as linhas da página
      const leves = await prisma.$queryRaw<LinhaAlerta[]>`
        SELECT "id", "ocorridoEm", "ipOrigem", "acao", ${DETALHES_LEVES}
        FROM "AtaqueEvento" WHERE ${where}
        ORDER BY ${colunaOrdem} ${sentido}, "ocorridoEm" DESC LIMIT ${TETO_CATEGORIA}`;
      const filtradas = leves.filter((r) => (!categoria || categoriaDoAlerta(det(r.detalhes)).id === categoria) && (!criticidade || critDe(r).nivel === criticidade));
      totais = [{ total: BigInt(filtradas.length) }];
      const ids = filtradas.slice(page * limit, page * limit + limit).map((r) => r.id);
      const completas = ids.length === 0 ? [] : await prisma.$queryRaw<LinhaAlerta[]>`
        SELECT "id", "fonte", "ocorridoEm", "ipOrigem", "paisOrigem", "servico", "acao", "alvo", "detalhes", "ambiente"
        FROM "AtaqueEvento" WHERE "usuarioId" = ${uid(req)} AND "id" IN (${Prisma.join(ids)})`;
      const porId = new Map(completas.map((r) => [r.id, r]));
      rows = ids.map((i) => porId.get(i)).filter((r): r is LinhaAlerta => !!r);
    } else {
      [totais, rows] = await Promise.all([
        prisma.$queryRaw<{ total: bigint }[]>`SELECT count(*) AS total FROM "AtaqueEvento" WHERE ${where}`,
        prisma.$queryRaw<LinhaAlerta[]>`
          SELECT "id", "fonte", "ocorridoEm", "ipOrigem", "paisOrigem", "servico", "acao", "alvo", "detalhes", "ambiente"
          FROM "AtaqueEvento" WHERE ${where}
          ORDER BY ${colunaOrdem} ${sentido}, "ocorridoEm" DESC LIMIT ${limit} OFFSET ${page * limit}`,
      ]);
    }
    const redigirTexto = (v: string): string => v
      .replace(/(\b(?:password|passwd|senha|token|secret|api[_-]?key|authorization)\b\s*[:=]\s*)([^\s,;]+)/gi, '$1[redigido]')
      .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[credenciais]@')
      .replace(/([?&](?:token|key|secret|password|auth)=)[^&\s]+/gi, '$1[redigido]');
    const redigir = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(redigir);
      if (typeof v === 'string') return redigirTexto(v);
      if (!v || typeof v !== 'object') return v;
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, value]) =>
        [k, /(senha|password|passwd|secret|token|authorization|credential|cookie)/i.test(k) ? '[redigido]' : redigir(value)]));
    };
    return {
      total: n(totais[0]?.total), page, limit, dias,
      items: rows.map((r) => ({
        id: r.id, fonte: r.fonte, ocorridoEm: r.ocorridoEm.toISOString(), ipOrigem: r.ipOrigem,
        paisOrigem: r.paisOrigem, servico: r.servico, acao: r.acao, alvo: r.alvo,
        ambiente: r.ambiente,
        categoria: categoriaDoAlerta(det(r.detalhes)).id,
        criticidade: critDe(r),
        detalhes: redigir(r.detalhes),
      })),
    };
  });

  // Sessão do atacante: todos os eventos com o mesmo detalhes.sessao (Cowrie), em ordem.
  // O IP é obrigatório para a busca usar o índice (usuarioId, ipOrigem) em vez de varrer a tabela.
  const SessaoQuery = z.object({
    ambiente: AmbienteFiltroSchema,
    id: z.string().trim().min(4).max(32).regex(/^[\w-]+$/),
    ip: z.string().trim().min(3).max(45),
  });

  app.get('/api/radar/sessao', async (req, reply) => {
    const q = SessaoQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'parâmetros inválidos' });
    const items = await prisma.ataqueEvento.findMany({
      where: { usuarioId: uid(req), ipOrigem: q.data.ip, ...(q.data.ambiente === 'todos' ? {} : { ambiente: q.data.ambiente }), detalhes: { path: ['sessao'], equals: q.data.id } },
      orderBy: { ocorridoEm: 'asc' },
      take: LIMITE_SESSAO,
      select: {
        id: true, fonte: true, ocorridoEm: true, ipOrigem: true, paisOrigem: true, portaDestino: true,
        servico: true, protocolo: true, acao: true, usuarioTentado: true, alvo: true, detalhes: true,
      },
    });
    return { sessao: q.data.id, truncado: items.length === LIMITE_SESSAO, items };
  });

  // GreyNoise: separa o ruído de fundo da internet (scanners conhecidos) dos atacantes que só
  // aparecem aqui. Sob demanda: a cota da API comunitária é pequena.
  const ipValido = (ip: string) => isIP(ip) !== 0 && !ipNaoPublico(ip);

  app.get('/api/radar/greynoise/:ip', async (req, reply) => {
    const ip = String((req.params as { ip?: string }).ip ?? '').trim();
    if (!ipValido(ip)) return reply.status(400).send({ error: 'informe um IP público' });
    return classificarIp(ip);
  });

  // Matriz ATT&CK: alertas reais do Wazuh agrupados por rule.mitre.id (a regra disparou = camada "alerta").
  const TecnicasWazuhQuery = z.object({ dias: z.coerce.number().int().min(1).max(90).default(30), ambiente: AmbienteFiltroSchema });
  app.get('/api/radar/wazuh-tecnicas', async (req, reply) => {
    const q = TecnicasWazuhQuery.safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: 'parâmetros inválidos' });
    const faltando = wazuhIndexadorFaltando();
    if (faltando.length) return { configurado: false, faltando, total: 0, tecnicas: [] };
    // agente sem ambiente não existe no Wazuh: o nome diz se é produção (prod-*) ou laboratório
    if (q.data.ambiente === 'nao_classificado') return { configurado: true, total: 0, tecnicas: [] };
    try {
      return { configurado: true, ...(await wazuhAlertasPorTecnica(q.data.dias, q.data.ambiente)) };
    } catch (e) {
      return { configurado: true, erro: (e as Error).message, total: 0, tecnicas: [] };
    }
  });

  const LoteGreynoise = z.object({ ips: z.array(z.string().trim().max(45)).min(1).max(20) });
  app.post('/api/radar/greynoise', async (req, reply) => {
    const b = LoteGreynoise.safeParse(req.body);
    if (!b.success) return reply.status(400).send({ error: 'envie { ips: [...] } com 1 a 20 IPs' });
    const ips = [...new Set(b.data.ips)].filter(ipValido);
    const itens: ClassificacaoGreynoise[] = [];
    // primeiro o que já está em cache; depois um por vez (a fila do módulo garante o intervalo)
    const faltam: string[] = [];
    for (const ip of ips) {
      const c = deCache(ip);
      if (c) itens.push(c); else faltam.push(ip);
    }
    for (const ip of faltam) {
      const v = await classificarIp(ip);
      itens.push(v);
      if (v.estado === 'limite') {
        // sem cota: os demais voltam como limite sem gastar chamadas
        for (const resto of faltam.slice(faltam.indexOf(ip) + 1)) itens.push({ ...v, ip: resto, link: `https://viz.greynoise.io/ip/${encodeURIComponent(resto)}` });
        break;
      }
    }
    return { itens, ignorados: b.data.ips.length - ips.length };
  });
}
