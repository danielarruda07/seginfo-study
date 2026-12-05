import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import type { Atividade } from '@seginfo/shared';
import type { AuthedRequest } from './auth.js';
import { prisma } from './db.js';
import { chavePublica, cifrarBackup } from './storage-crypto.js';

/**
 * Histórico do módulo de achados e backup cifrado do módulo.
 * O histórico nunca derruba a operação principal: se gravar falhar, a mudança já feita fica e o erro vai para o log.
 * O backup sai cifrado com a mesma chave pública do backup geral (o servidor não consegue abrir) e é baixado pelo navegador:
 * não vai para o OneDrive, porque é material corporativo.
 */

const corta = (s: string | null | undefined, n: number) => (s == null ? null : String(s).slice(0, n));

export async function registrarAtividade(usuarioId: string, a: Atividade & { alvoId?: string | null }, log?: { warn: (o: unknown, m: string) => void }) {
  try {
    await prisma.atividadeSeguranca.create({
      data: {
        usuarioId, alvo: a.alvo, alvoId: corta(a.alvoId, 64), titulo: corta(a.titulo, 300) ?? '', acao: corta(a.acao, 60) ?? '',
        de: corta(a.de, 300), para: corta(a.para, 300), detalhe: corta(a.detalhe, 1000), ...(a.quando ? { quando: new Date(a.quando) } : {}),
      },
    });
  } catch (e) {
    log?.warn({ err: (e as Error).message }, 'atividades: não foi possível registrar');
  }
}

const Filtro = z.object({
  desde: z.string().datetime().optional(),
  ate: z.string().datetime().optional(),
  alvo: z.enum(['achado', 'tarefa', 'documento', 'importacao', 'varredura', 'backup']).optional(),
  limite: z.coerce.number().int().min(1).max(2000).default(500),
});

/** Formato do backup: o mesmo do "Importar consolidado" (restaura pela própria tela) mais o histórico e a evolução. */
export async function exportarModulo(usuarioId: string) {
  const [achados, tarefas, documentos, atividades, evolucao] = await Promise.all([
    prisma.achadoRemediacao.findMany({ where: { usuarioId } }),
    prisma.tarefaSeguranca.findMany({ where: { usuarioId } }),
    prisma.documentoSeguranca.findMany({ where: { usuarioId } }),
    prisma.atividadeSeguranca.findMany({ where: { usuarioId }, orderBy: { quando: 'asc' } }),
    prisma.varreduraAchados.findMany({ where: { usuarioId }, orderBy: { criadoEm: 'asc' } }),
  ]);
  // O consolidado tem limites de tamanho; o texto completo fica também em extras (restauração manual, se precisar).
  const idDe = (chave: string) => (chave.includes('|') ? chave.slice(0, chave.indexOf('|')) : chave).slice(0, 120);
  return {
    formato: 'seginfo-achados-v1',
    geradoEm: new Date().toISOString(),
    consolidado: {
      origem: 'backup-do-modulo',
      achados: achados.map((a) => ({
        id: idDe(a.chave), severidade: a.severidade, area: a.area, recurso: a.recurso, titulo: a.titulo, status: a.status,
        primeiraVez: a.primeiraVez.toISOString(), ...(a.corrigidoEm ? { corrigidoEm: a.corrigidoEm.toISOString() } : {}),
        responsavel: a.responsavel, ticket: a.ticket, nota: (a.nota ?? '').slice(0, 2000), frameworks: (a.frameworks ?? []).slice(0, 12).map((f) => f.slice(0, 40)),
        confianca: a.confianca ?? undefined, severidadeManual: a.severidadeManual ?? undefined,
      })),
      tarefas: tarefas.map((t) => ({
        origemChave: t.origemChave ?? `manual:${t.id}`, titulo: t.titulo, descricao: (t.descricao ?? '').slice(0, 4000), tipo: t.tipo, prioridade: t.prioridade, status: t.status,
        achadoChave: t.achadoChave, responsavel: t.responsavel, prazo: t.prazo ? t.prazo.toISOString() : null,
      })),
      documentos: documentos.map((d) => ({ titulo: d.titulo, tipo: d.tipo, tags: d.tags, conteudo: d.conteudo, origem: d.origem })),
    },
    extras: {
      notasCompletas: achados.filter((a) => (a.nota ?? '').length > 2000).map((a) => ({ chave: a.chave, nota: a.nota })),
      riscosAceitos: achados.filter((a) => a.aceitoAte).map((a) => ({ chave: a.chave, aceitoAte: a.aceitoAte!.toISOString(), aceitoMotivo: a.aceitoMotivo })),
      atividades: atividades.map(({ usuarioId: _u, ...x }) => x),
      evolucao: evolucao.map(({ usuarioId: _u, ...x }) => x),
    },
  };
}

/** Registra as rotas. Chamar DENTRO de registerStateRoutes (requireUser + CSRF). */
export function registerAtividadesRoutes(app: FastifyInstance) {
  app.get('/api/seguranca/atividades', async (req, reply) => {
    const q = Filtro.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'Filtro inválido.' });
    const usuarioId = (req as AuthedRequest).usuarioId;
    const quando = { ...(q.data.desde ? { gte: new Date(q.data.desde) } : {}), ...(q.data.ate ? { lte: new Date(q.data.ate) } : {}) };
    const linhas = await prisma.atividadeSeguranca.findMany({
      where: { usuarioId, ...(q.data.alvo ? { alvo: q.data.alvo } : {}), ...(Object.keys(quando).length ? { quando } : {}) },
      orderBy: { quando: 'desc' }, take: q.data.limite,
    });
    const ultimoBackup = await prisma.atividadeSeguranca.findFirst({ where: { usuarioId, alvo: 'backup' }, orderBy: { quando: 'desc' } });
    return {
      atividades: linhas.map((l) => ({ id: l.id, quando: l.quando.toISOString(), alvo: l.alvo, alvoId: l.alvoId, titulo: l.titulo, acao: l.acao, de: l.de, para: l.para, detalhe: l.detalhe })),
      ultimoBackup: ultimoBackup?.quando.toISOString() ?? null,
    };
  });

  app.get('/api/seguranca/backup', async (req, reply: FastifyReply) => {
    const usuarioId = (req as AuthedRequest).usuarioId;
    let pub: string;
    try { pub = chavePublica(); } catch (e) {
      return reply.code(503).send({ error: `Backup cifrado indisponível: ${(e as Error).message}. Configure a chave pública no servidor (a mesma do backup geral).` });
    }
    const dados = await exportarModulo(usuarioId);
    const blob = cifrarBackup(gzipSync(Buffer.from(JSON.stringify(dados), 'utf8')), pub);
    const sha256 = createHash('sha256').update(blob).digest('hex');
    const nome = `seginfo-achados-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.sgb`;
    await registrarAtividade(usuarioId, {
      quando: new Date().toISOString(), alvo: 'backup', titulo: nome, acao: 'baixado',
      detalhe: `${dados.consolidado.achados.length} achados, ${dados.consolidado.tarefas.length} tarefas, ${dados.consolidado.documentos.length} documentos, ${dados.extras.atividades.length} atividades. SHA-256 ${sha256.slice(0, 16)}…`,
    }, req.log);
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', `attachment; filename="${nome}"`)
      .header('X-Backup-Sha256', sha256)
      .header('Cache-Control', 'no-store')
      .send(blob);
  });
}
