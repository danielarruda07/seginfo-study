import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthedRequest } from './auth.js';
import { prisma } from './db.js';

/**
 * Limpeza de dados antigos do laboratório (eventos do Radar, laudos e biblioteca de artefatos).
 *
 * Só apaga o que é DO USUÁRIO LOGADO e NUNCA eventos de produção: o catálogo de categorias é fechado.
 * Duas etapas: a prévia só conta; a execução exige a palavra de confirmação e devolve o que removeu.
 * Não toca no Wazuh nem no indexador (isso é feito do lado do Wazuh) e não apaga backups já enviados.
 */

export const CATEGORIAS = ['eventos-laboratorio', 'eventos-nao-classificado', 'laudos', 'artefatos'] as const;
export type CategoriaLimpeza = (typeof CATEGORIAS)[number];
export const PALAVRA_CONFIRMACAO = 'APAGAR';

const Execucao = z.object({
  categorias: z.array(z.enum(CATEGORIAS)).min(1).max(CATEGORIAS.length),
  /** Só apaga o que for anterior a esta data. Sem data, apaga tudo da categoria. */
  antesDe: z.string().datetime().optional(),
  /** Restringe os eventos a estas fontes (ex.: cowrie, fortigate). Sem lista, vale para todas as fontes da categoria. */
  fontes: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  /** Artefatos marcados como favoritos ficam, a menos que isto seja desligado. */
  manterFavoritos: z.boolean().default(true),
  confirmacao: z.string(),
});

const AMBIENTE_DA_CATEGORIA = { 'eventos-laboratorio': 'laboratorio', 'eventos-nao-classificado': 'nao_classificado' } as const;

/** Registra as rotas. Chamar DENTRO de registerStateRoutes (requireUser + CSRF). */
export function registerLimpezaRoutes(app: FastifyInstance) {
  app.get('/api/limpeza/previa', async (req) => {
    const usuarioId = (req as AuthedRequest).usuarioId;
    const [eventos, pericias, artefatos, favoritos, ocorrencias] = await Promise.all([
      prisma.ataqueEvento.groupBy({
        by: ['ambiente', 'fonte'], where: { usuarioId },
        _count: { _all: true }, _min: { ocorridoEm: true }, _max: { ocorridoEm: true },
      }),
      prisma.pericia.aggregate({ where: { usuarioId }, _count: { _all: true }, _min: { janelaFim: true }, _max: { janelaFim: true } }),
      prisma.artefatoAtaque.count({ where: { usuarioId } }),
      prisma.artefatoAtaque.count({ where: { usuarioId, favorito: true } }),
      prisma.artefatoOcorrencia.count({ where: { artefato: { usuarioId } } }),
    ]);
    return {
      eventos: eventos.map((e) => ({
        ambiente: e.ambiente, fonte: e.fonte, total: e._count._all,
        maisAntigo: e._min.ocorridoEm?.toISOString() ?? null, maisRecente: e._max.ocorridoEm?.toISOString() ?? null,
      })),
      laudos: { total: pericias._count._all, maisAntigo: pericias._min.janelaFim?.toISOString() ?? null, maisRecente: pericias._max.janelaFim?.toISOString() ?? null },
      artefatos: { total: artefatos, favoritos, ocorrencias },
      palavraDeConfirmacao: PALAVRA_CONFIRMACAO,
    };
  });

  app.post('/api/limpeza/executar', async (req, reply) => {
    const b = Execucao.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    if (b.data.confirmacao !== PALAVRA_CONFIRMACAO) return reply.code(400).send({ error: `Digite ${PALAVRA_CONFIRMACAO} para confirmar.` });
    const usuarioId = (req as AuthedRequest).usuarioId;
    const antes = b.data.antesDe ? new Date(b.data.antesDe) : null;
    const cats = new Set<CategoriaLimpeza>(b.data.categorias);
    const removidos = { eventos: 0, laudos: 0, artefatos: 0 };

    // Eventos: só laboratório e não classificado. Produção não existe neste catálogo.
    const ambientes = (['eventos-laboratorio', 'eventos-nao-classificado'] as const).filter((c) => cats.has(c)).map((c) => AMBIENTE_DA_CATEGORIA[c]);
    if (ambientes.length) {
      const r = await prisma.ataqueEvento.deleteMany({
        where: {
          usuarioId, ambiente: { in: [...ambientes] },
          ...(antes ? { ocorridoEm: { lt: antes } } : {}),
          ...(b.data.fontes?.length ? { fonte: { in: b.data.fontes } } : {}),
        },
      });
      removidos.eventos = r.count;
    }
    if (cats.has('laudos')) {
      removidos.laudos = (await prisma.pericia.deleteMany({ where: { usuarioId, ...(antes ? { janelaFim: { lt: antes } } : {}) } })).count;
    }
    if (cats.has('artefatos')) {
      // as ocorrências saem em cascata junto com o artefato
      removidos.artefatos = (await prisma.artefatoAtaque.deleteMany({
        where: { usuarioId, ...(b.data.manterFavoritos ? { favorito: false } : {}), ...(antes ? { criadoEm: { lt: antes } } : {}) },
      })).count;
    }
    req.log.info({ usuarioId, categorias: b.data.categorias, antesDe: b.data.antesDe ?? null, fontes: b.data.fontes ?? null, removidos }, 'limpeza: dados apagados pelo usuário');
    return { removidos };
  });
}
