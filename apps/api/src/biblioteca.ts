import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { BIB_ASSUNTOS, BIB_SISTEMAS, BIB_TIPOS, classificarDocumento } from '@seginfo/shared';
import type { AuthedRequest } from './auth.js';
import { prisma } from './db.js';
import { registrarAtividade } from './atividades.js';
import { extensao, extrairTexto } from './extrairTexto.js';

/**
 * Biblioteca de documentos (material corporativo): guarda o arquivo original e o texto extraido no PostgreSQL.
 * Nao entra no backup externo (backup.ts usa lista explicita de tabelas). Tudo filtrado pelo dono.
 */

const MAX_ARQUIVO = 15 * 1024 * 1024;
const MAX_BODY = 24 * 1024 * 1024;

const Upload = z.object({
  nome: z.string().trim().min(1).max(300),
  /** Caminho relativo (pasta/arquivo) quando o envio vem de uma pasta; usado na classificacao. */
  caminho: z.string().trim().max(600).default(''),
  mime: z.string().max(120).default(''),
  base64: z.string().min(1),
  empresa: z.string().trim().min(1).max(60).optional(),
});

const Campos = {
  titulo: z.string().trim().min(1).max(200),
  empresa: z.string().trim().min(1).max(60),
  sistema: z.enum(BIB_SISTEMAS),
  assunto: z.enum(BIB_ASSUNTOS),
  tipo: z.enum(BIB_TIPOS),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  dataDocumento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  revisao: z.enum(['a-revisar', 'confirmado']),
};
const Patch = z.object(Campos).partial();
const Lote = z.object({ ids: z.array(z.string().max(40)).min(1).max(500), dados: Patch });

const Filtros = z.object({
  q: z.string().trim().max(200).optional(),
  empresa: z.string().max(60).optional(),
  sistema: z.string().max(40).optional(),
  assunto: z.string().max(40).optional(),
  tipo: z.string().max(40).optional(),
  tag: z.string().max(40).optional(),
  revisao: z.enum(['a-revisar', 'confirmado']).optional(),
  extracao: z.string().max(20).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

const SELECAO = {
  id: true, nomeArquivo: true, caminho: true, mime: true, tamanho: true, extracao: true, titulo: true, empresa: true, sistema: true,
  assunto: true, tipo: true, tags: true, dataDocumento: true, confianca: true, revisao: true, criadoEm: true, atualizadoEm: true,
} satisfies Prisma.BibliotecaDocumentoSelect;

/** Tipos que o navegador pode tentar interpretar como pagina (XSS): sempre baixados como binario. */
const MIME_SEGURO: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
};

const escLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const nomeSeguro = (s: string) => s.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'arquivo';

export function registerBibliotecaRoutes(app: FastifyInstance) {
  const uid = (req: unknown) => (req as AuthedRequest).usuarioId;

  app.post('/api/acervo/arquivos', { bodyLimit: MAX_BODY }, async (req, reply) => {
    const b = Upload.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Envio inválido.' });
    const usuarioId = uid(req);
    const buf = Buffer.from(b.data.base64, 'base64');
    if (buf.length === 0) return reply.code(400).send({ error: 'Arquivo vazio.' });
    if (buf.length > MAX_ARQUIVO) return reply.code(413).send({ error: 'Arquivo maior que 15 MB.' });

    const sha256 = createHash('sha256').update(buf).digest('hex');
    const existente = await prisma.bibliotecaDocumento.findUnique({ where: { usuarioId_sha256: { usuarioId, sha256 } }, select: SELECAO });
    if (existente) return { duplicado: true, documento: existente };

    const { texto, extracao } = await extrairTexto(b.data.nome, buf);
    const c = classificarDocumento(b.data.caminho || b.data.nome, texto, b.data.empresa ?? 'ether');
    const doc = await prisma.bibliotecaDocumento.create({
      data: {
        usuarioId, sha256, nomeArquivo: b.data.nome, caminho: b.data.caminho, mime: b.data.mime, tamanho: buf.length,
        arquivo: new Uint8Array(buf), texto, extracao, titulo: c.titulo, empresa: c.empresa, sistema: c.sistema, assunto: c.assunto,
        tipo: c.tipo, tags: c.tags, dataDocumento: c.dataDocumento, confianca: c.confianca, revisao: 'a-revisar',
      },
      select: SELECAO,
    });
    return reply.code(201).send({ duplicado: false, documento: doc });
  });

  app.get('/api/acervo', async (req, reply) => {
    const f = Filtros.safeParse(req.query);
    if (!f.success) return reply.code(400).send({ error: 'Filtro inválido.' });
    const usuarioId = uid(req);
    const { q, page, limit } = f.data;
    const skip = (page - 1) * limit;

    if (!q) {
      const where: Prisma.BibliotecaDocumentoWhereInput = { usuarioId };
      if (f.data.empresa) where.empresa = f.data.empresa;
      if (f.data.sistema) where.sistema = f.data.sistema;
      if (f.data.assunto) where.assunto = f.data.assunto;
      if (f.data.tipo) where.tipo = f.data.tipo;
      if (f.data.revisao) where.revisao = f.data.revisao;
      if (f.data.extracao) where.extracao = f.data.extracao;
      if (f.data.tag) where.tags = { has: f.data.tag };
      const [total, itens] = await Promise.all([
        prisma.bibliotecaDocumento.count({ where }),
        prisma.bibliotecaDocumento.findMany({ where, select: SELECAO, orderBy: { criadoEm: 'desc' }, skip, take: limit }),
      ]);
      return { total, page, limit, itens: itens.map((i) => ({ ...i, trecho: null })) };
    }

    const conds: Prisma.Sql[] = [Prisma.sql`"usuarioId" = ${usuarioId}`];
    if (f.data.empresa) conds.push(Prisma.sql`"empresa" = ${f.data.empresa}`);
    if (f.data.sistema) conds.push(Prisma.sql`"sistema" = ${f.data.sistema}`);
    if (f.data.assunto) conds.push(Prisma.sql`"assunto" = ${f.data.assunto}`);
    if (f.data.tipo) conds.push(Prisma.sql`"tipo" = ${f.data.tipo}`);
    if (f.data.revisao) conds.push(Prisma.sql`"revisao" = ${f.data.revisao}`);
    if (f.data.extracao) conds.push(Prisma.sql`"extracao" = ${f.data.extracao}`);
    if (f.data.tag) conds.push(Prisma.sql`${f.data.tag} = ANY("tags")`);
    const like = `%${escLike(q)}%`;
    const vetor = Prisma.sql`to_tsvector('portuguese', coalesce("titulo",'') || ' ' || coalesce("nomeArquivo",'') || ' ' || coalesce("texto",''))`;
    const consulta = Prisma.sql`websearch_to_tsquery('portuguese', ${q})`;
    conds.push(Prisma.sql`(${vetor} @@ ${consulta} OR "titulo" ILIKE ${like} OR "nomeArquivo" ILIKE ${like} OR EXISTS (SELECT 1 FROM unnest("tags") t WHERE t ILIKE ${like}))`);
    const where = Prisma.join(conds, ' AND ');

    const [contagem, itens] = await Promise.all([
      prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "BibliotecaDocumento" WHERE ${where}`,
      prisma.$queryRaw<Array<Record<string, unknown>>>`
        SELECT "id","nomeArquivo","caminho","mime","tamanho","extracao","titulo","empresa","sistema","assunto","tipo","tags","dataDocumento","confianca","revisao","criadoEm","atualizadoEm",
          ts_headline('portuguese', "texto", ${consulta}, 'StartSel=[[,StopSel=]],MaxFragments=2,MaxWords=30,MinWords=10,FragmentDelimiter= … ') AS trecho,
          ts_rank(${vetor}, ${consulta}) AS rank
        FROM "BibliotecaDocumento" WHERE ${where}
        ORDER BY rank DESC, "criadoEm" DESC LIMIT ${limit} OFFSET ${skip}`,
    ]);
    return { total: Number(contagem[0]?.n ?? 0), page, limit, itens: itens.map(({ rank: _r, ...i }) => i) };
  });

  app.get('/api/acervo/resumo', async (req) => {
    const usuarioId = uid(req);
    const por = async (campo: 'sistema' | 'assunto' | 'tipo' | 'revisao' | 'empresa') => {
      const g = await prisma.bibliotecaDocumento.groupBy({ by: [campo], where: { usuarioId }, _count: { _all: true } });
      return Object.fromEntries(g.map((x) => [x[campo] as string, x._count._all]));
    };
    const [total, sistema, assunto, tipo, revisao, empresa, semTexto] = await Promise.all([
      prisma.bibliotecaDocumento.count({ where: { usuarioId } }),
      por('sistema'), por('assunto'), por('tipo'), por('revisao'), por('empresa'),
      prisma.bibliotecaDocumento.count({ where: { usuarioId, extracao: { not: 'ok' } } }),
    ]);
    return { total, aRevisar: revisao['a-revisar'] ?? 0, semTexto, sistema, assunto, tipo, empresa };
  });

  app.get('/api/acervo/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const d = await prisma.bibliotecaDocumento.findFirst({ where: { id, usuarioId: uid(req) }, select: { ...SELECAO, texto: true } });
    if (!d) return reply.code(404).send({ error: 'Documento não encontrado.' });
    return d;
  });

  app.get('/api/acervo/:id/arquivo', async (req, reply) => {
    const { id } = req.params as { id: string };
    const d = await prisma.bibliotecaDocumento.findFirst({ where: { id, usuarioId: uid(req) }, select: { nomeArquivo: true, arquivo: true } });
    if (!d) return reply.code(404).send({ error: 'Documento não encontrado.' });
    return reply
      .header('Content-Type', MIME_SEGURO[extensao(d.nomeArquivo)] ?? 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${nomeSeguro(d.nomeArquivo)}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .send(Buffer.from(d.arquivo));
  });

  app.patch('/api/acervo/:id', async (req, reply) => {
    const b = Patch.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Alteração inválida.' });
    const { id } = req.params as { id: string };
    const usuarioId = uid(req);
    const r = await prisma.bibliotecaDocumento.updateMany({ where: { id, usuarioId }, data: b.data });
    if (r.count === 0) return reply.code(404).send({ error: 'Documento não encontrado.' });
    const d = await prisma.bibliotecaDocumento.findFirst({ where: { id, usuarioId }, select: SELECAO });
    return d;
  });

  app.post('/api/acervo/lote', async (req, reply) => {
    const b = Lote.safeParse(req.body);
    if (!b.success || Object.keys(b.data.dados).length === 0) return reply.code(400).send({ error: 'Lote inválido.' });
    const r = await prisma.bibliotecaDocumento.updateMany({ where: { id: { in: b.data.ids }, usuarioId: uid(req) }, data: b.data.dados });
    return { atualizados: r.count };
  });

  app.delete('/api/acervo/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const usuarioId = uid(req);
    const d = await prisma.bibliotecaDocumento.findFirst({ where: { id, usuarioId }, select: { titulo: true } });
    if (!d) return reply.code(404).send({ error: 'Documento não encontrado.' });
    await prisma.bibliotecaDocumento.deleteMany({ where: { id, usuarioId } });
    await registrarAtividade(usuarioId, { quando: new Date().toISOString(), alvo: 'documento', alvoId: id, titulo: d.titulo, acao: 'removida' }, req.log);
    return reply.code(204).send();
  });
}
