import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import {
  ConsolidadoInSchema, PRIORIDADES, STATUS_TAREFA, TIPOS_TAREFA, chaveAchado, ordenarTarefas, resumoDeTarefas, sugerirTestes, tarefaDoAchado, tarefaDoTeste, testePorId,
  type NovaTarefa, type RegistroAchado,
} from '@seginfo/shared';
import type { AuthedRequest } from './auth.js';
import { prisma } from './db.js';
import { paraRegistro } from './achados.js';
import { registrarAtividade } from './atividades.js';

/**
 * Lista de tarefas e base de conhecimento de segurança, ligadas aos achados.
 * Material corporativo: não entra no backup externo (backup.ts usa lista explícita de tabelas).
 * Tudo é filtrado pelo dono; mudar status de tarefa nunca altera o status de um achado (corrigido só vem de varredura).
 */

const Prioridade = z.enum(PRIORIDADES);
const TarefaIn = z.object({
  titulo: z.string().trim().min(1).max(300),
  descricao: z.string().max(4000).default(''),
  tipo: z.enum(TIPOS_TAREFA).default('correcao'),
  prioridade: Prioridade.default('media'),
  achadoChave: z.string().max(400).nullish(),
  responsavel: z.string().trim().max(80).nullish(),
  prazo: z.string().datetime().nullish(),
});
const TarefaPatch = z.object({
  titulo: z.string().trim().min(1).max(300).optional(),
  descricao: z.string().max(4000).optional(),
  status: z.enum(STATUS_TAREFA).optional(),
  prioridade: Prioridade.optional(),
  responsavel: z.string().trim().max(80).nullable().optional(),
  prazo: z.string().datetime().nullable().optional(),
});
const Gerar = z.object({
  fonte: z.enum(['achados', 'playbook']),
  /** Só para playbook: ids escolhidos. Sem lista, usa os testes sugeridos pelas áreas dos achados. */
  ids: z.array(z.string().max(80)).max(100).optional(),
});
const DocumentoIn = z.object({
  titulo: z.string().trim().min(1).max(200),
  tipo: z.enum(['relatorio', 'runbook', 'analise', 'referencia', 'ata']).default('relatorio'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  conteudo: z.string().max(400_000).default(''),
  origem: z.string().trim().max(200).default(''),
});

const dado = (t: NovaTarefa) => ({
  titulo: t.titulo, descricao: t.descricao, tipo: t.tipo, prioridade: t.prioridade,
  achadoChave: t.achadoChave, origemChave: t.origemChave, prazo: t.prazo ? new Date(t.prazo) : null,
});

const publica = (t: { id: string; titulo: string; descricao: string; tipo: string; prioridade: string; status: string; achadoChave: string | null; responsavel: string | null; prazo: Date | null; concluidoEm: Date | null; criadoEm: Date }) => ({
  id: t.id, titulo: t.titulo, descricao: t.descricao, tipo: t.tipo, prioridade: t.prioridade, status: t.status, achadoChave: t.achadoChave,
  responsavel: t.responsavel, prazo: t.prazo?.toISOString() ?? null, concluidoEm: t.concluidoEm?.toISOString() ?? null, criadoEm: t.criadoEm.toISOString(),
});

/** Registra as rotas. Chamar DENTRO de registerStateRoutes (requireUser + CSRF). */
export function registerSegurancaRoutes(app: FastifyInstance) {
  const uid = (req: unknown) => (req as AuthedRequest).usuarioId;

  // ---------------------------------------------------------------- tarefas
  app.get('/api/tarefas', async (req) => {
    const linhas = (await prisma.tarefaSeguranca.findMany({ where: { usuarioId: uid(req) } })).map(publica);
    return { tarefas: ordenarTarefas(linhas), resumo: resumoDeTarefas(linhas, Date.now()) };
  });

  app.post('/api/tarefas', async (req, reply) => {
    const b = TarefaIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Tarefa inválida.' });
    const t = await prisma.tarefaSeguranca.create({
      data: { usuarioId: uid(req), titulo: b.data.titulo, descricao: b.data.descricao, tipo: b.data.tipo, prioridade: b.data.prioridade, achadoChave: b.data.achadoChave ?? null, responsavel: b.data.responsavel ?? null, prazo: b.data.prazo ? new Date(b.data.prazo) : null },
    });
    await registrarAtividade(uid(req), { quando: new Date().toISOString(), alvo: 'tarefa', alvoId: t.id, titulo: t.titulo, acao: 'criada', para: t.status }, req.log);
    return reply.code(201).send(publica(t));
  });

  app.patch('/api/tarefas/:id', async (req, reply) => {
    const b = TarefaPatch.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Alteração inválida.' });
    const { id } = req.params as { id: string };
    const usuarioId = uid(req);
    const atual = await prisma.tarefaSeguranca.findFirst({ where: { id, usuarioId } });
    if (!atual) return reply.code(404).send({ error: 'Tarefa não encontrada.' });
    const { prazo, status, ...resto } = b.data;
    await prisma.tarefaSeguranca.updateMany({
      where: { id, usuarioId },
      data: {
        ...resto,
        ...(prazo !== undefined ? { prazo: prazo ? new Date(prazo) : null } : {}),
        ...(status ? { status, concluidoEm: status === 'feita' ? new Date() : null } : {}),
      },
    });
    const nova = await prisma.tarefaSeguranca.findFirst({ where: { id, usuarioId } });
    const quando = new Date().toISOString();
    const base = { quando, alvo: 'tarefa' as const, alvoId: id, titulo: atual.titulo };
    if (status && status !== atual.status) await registrarAtividade(usuarioId, { ...base, acao: status === 'feita' ? 'concluída' : 'status', de: atual.status, para: status }, req.log);
    if (b.data.responsavel !== undefined && b.data.responsavel !== atual.responsavel) await registrarAtividade(usuarioId, { ...base, acao: 'responsável', de: atual.responsavel, para: b.data.responsavel }, req.log);
    if (prazo !== undefined && (prazo ? new Date(prazo).toISOString() : null) !== (atual.prazo ? atual.prazo.toISOString() : null)) {
      await registrarAtividade(usuarioId, { ...base, acao: 'prazo', de: atual.prazo ? atual.prazo.toISOString().slice(0, 10) : null, para: prazo ? prazo.slice(0, 10) : null }, req.log);
    }
    if (resto.titulo && resto.titulo !== atual.titulo) await registrarAtividade(usuarioId, { ...base, acao: 'renomeada', de: atual.titulo, para: resto.titulo }, req.log);
    return publica(nova!);
  });

  app.delete('/api/tarefas/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const tarefa = await prisma.tarefaSeguranca.findFirst({ where: { id, usuarioId: uid(req) } });
    const r = await prisma.tarefaSeguranca.deleteMany({ where: { id, usuarioId: uid(req) } });
    if (!r.count) return reply.code(404).send({ error: 'Tarefa não encontrada.' });
    await registrarAtividade(uid(req), { quando: new Date().toISOString(), alvo: 'tarefa', alvoId: id, titulo: tarefa?.titulo ?? id, acao: 'apagada', de: tarefa?.status ?? null }, req.log);
    return { ok: true };
  });

  /** Gera tarefas a partir dos achados em aberto ou do playbook. Idempotente: a `origemChave` é única por usuário. */
  app.post('/api/tarefas/gerar', async (req, reply) => {
    const b = Gerar.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const usuarioId = uid(req);
    const registros: RegistroAchado[] = (await prisma.achadoRemediacao.findMany({ where: { usuarioId } })).map(paraRegistro);
    let novas: NovaTarefa[];
    if (b.data.fonte === 'achados') {
      novas = registros.map(tarefaDoAchado).filter((x): x is NovaTarefa => x !== null);
    } else {
      const testes = b.data.ids?.length
        ? b.data.ids.map(testePorId).filter((x): x is NonNullable<typeof x> => x !== undefined)
        : sugerirTestes(registros.filter((r) => r.status !== 'corrigido').map((r) => r.area));
      novas = testes.map(tarefaDoTeste);
    }
    if (novas.length === 0) return { criadas: 0, jaExistiam: 0 };
    const r = await prisma.tarefaSeguranca.createMany({ data: novas.map((t) => ({ usuarioId, ...dado(t) })), skipDuplicates: true });
    await registrarAtividade(usuarioId, { quando: new Date().toISOString(), alvo: 'tarefa', titulo: b.data.fonte === 'achados' ? 'Geração a partir dos achados' : 'Geração a partir do playbook', acao: 'geradas', detalhe: `${r.count} criadas, ${novas.length - r.count} já existiam` }, req.log);
    return reply.code(201).send({ criadas: r.count, jaExistiam: novas.length - r.count });
  });

  // ---------------------------------------------------------------- documentos
  app.get('/api/documentos', async (req) => {
    const q = z.object({ q: z.string().trim().max(100).optional(), tipo: z.string().max(20).optional(), tag: z.string().max(40).optional() }).safeParse(req.query);
    const f = q.success ? q.data : {};
    const linhas = await prisma.documentoSeguranca.findMany({
      where: {
        usuarioId: uid(req),
        ...(f.tipo ? { tipo: f.tipo } : {}),
        ...(f.tag ? { tags: { has: f.tag } } : {}),
        ...(f.q ? { OR: [{ titulo: { contains: f.q, mode: 'insensitive' as const } }, { conteudo: { contains: f.q, mode: 'insensitive' as const } }] } : {}),
      },
      orderBy: { atualizadoEm: 'desc' },
      take: 300,
      select: { id: true, titulo: true, tipo: true, tags: true, origem: true, atualizadoEm: true, conteudo: true },
    });
    return linhas.map((d) => ({ id: d.id, titulo: d.titulo, tipo: d.tipo, tags: d.tags, origem: d.origem, tamanho: d.conteudo.length, atualizadoEm: d.atualizadoEm.toISOString() }));
  });

  app.get('/api/documentos/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const d = await prisma.documentoSeguranca.findFirst({ where: { id, usuarioId: uid(req) } });
    if (!d) return reply.code(404).send({ error: 'Documento não encontrado.' });
    return { id: d.id, titulo: d.titulo, tipo: d.tipo, tags: d.tags, origem: d.origem, conteudo: d.conteudo, atualizadoEm: d.atualizadoEm.toISOString() };
  });

  app.post('/api/documentos', { bodyLimit: 2 * 1_048_576 }, async (req, reply) => {
    const b = DocumentoIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Documento inválido.' });
    const usuarioId = uid(req);
    const ja = await prisma.documentoSeguranca.findFirst({ where: { usuarioId, titulo: b.data.titulo } });
    if (ja) return reply.code(409).send({ error: 'Já existe um documento com esse título.' });
    const d = await prisma.documentoSeguranca.create({ data: { usuarioId, ...b.data } });
    await registrarAtividade(usuarioId, { quando: new Date().toISOString(), alvo: 'documento', alvoId: d.id, titulo: b.data.titulo, acao: 'criado' }, req.log);
    return reply.code(201).send({ id: d.id });
  });

  app.put('/api/documentos/:id', { bodyLimit: 2 * 1_048_576 }, async (req, reply) => {
    const b = DocumentoIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Documento inválido.' });
    const { id } = req.params as { id: string };
    const r = await prisma.documentoSeguranca.updateMany({ where: { id, usuarioId: uid(req) }, data: b.data });
    if (!r.count) return reply.code(404).send({ error: 'Documento não encontrado.' });
    await registrarAtividade(uid(req), { quando: new Date().toISOString(), alvo: 'documento', alvoId: id, titulo: b.data.titulo, acao: 'editado' }, req.log);
    return { ok: true };
  });

  app.delete('/api/documentos/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const doc = await prisma.documentoSeguranca.findFirst({ where: { id, usuarioId: uid(req) } });
    const r = await prisma.documentoSeguranca.deleteMany({ where: { id, usuarioId: uid(req) } });
    if (!r.count) return reply.code(404).send({ error: 'Documento não encontrado.' });
    await registrarAtividade(uid(req), { quando: new Date().toISOString(), alvo: 'documento', alvoId: id, titulo: doc?.titulo ?? id, acao: 'apagado' }, req.log);
    return { ok: true };
  });

  // ---------------------------------------------------------------- importação consolidada
  /**
   * Importa de uma vez achados, tarefas e documentos (arquivo JSON preparado pelo operador). Só ACRESCENTA e atualiza:
   * nada some por estar ausente do arquivo, e "corrigido" só entra se o arquivo disser. Reimportar é seguro.
   */
  app.post('/api/seguranca/importar', { bodyLimit: 25 * 1_048_576 }, async (req, reply) => {
    const b = ConsolidadoInSchema.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Arquivo consolidado inválido.' });
    const usuarioId = uid(req);
    const agora = new Date();
    const r = { achados: 0, tarefas: 0, documentos: 0 };

    for (let i = 0; i < b.data.achados.length; i += 100) {
      const lote = b.data.achados.slice(i, i + 100);
      await prisma.$transaction(lote.map((a) => {
        const chave = chaveAchado(a);
        const primeira = a.primeiraVez ? new Date(a.primeiraVez) : agora;
        const conteudo = {
          severidade: a.severidade, area: a.area, recurso: a.recurso, titulo: a.titulo, ultimaVez: agora, origem: b.data.origem, nota: a.nota, frameworks: a.frameworks,
          ...(a.confianca ? { confianca: a.confianca } : {}), ...(a.severidadeManual !== undefined ? { severidadeManual: a.severidadeManual } : {}),
        };
        const situacao = { status: a.status, corrigidoEm: a.status === 'corrigido' ? (a.corrigidoEm ? new Date(a.corrigidoEm) : agora) : null };
        // Reimportar não desfaz o trabalho feito no app: "aberto" no arquivo é o valor neutro e não muda o status atual;
        // responsável e chamado só mudam se o arquivo trouxer um valor.
        const atualizacao = {
          ...conteudo,
          ...(a.status !== 'aberto' ? situacao : {}),
          ...(a.responsavel ? { responsavel: a.responsavel } : {}),
          ...(a.ticket ? { ticket: a.ticket } : {}),
        };
        return prisma.achadoRemediacao.upsert({
          where: { usuarioId_chave: { usuarioId, chave } },
          create: { usuarioId, chave, primeiraVez: primeira, ...conteudo, ...situacao, responsavel: a.responsavel ?? null, ticket: a.ticket ?? null },
          update: atualizacao,
        });
      }));
      r.achados += lote.length;
    }

    for (const t of b.data.tarefas) {
      const dados = {
        titulo: t.titulo, descricao: t.descricao, tipo: t.tipo, prioridade: t.prioridade, status: t.status, achadoChave: t.achadoChave ?? null,
        responsavel: t.responsavel ?? null, prazo: t.prazo ? new Date(t.prazo) : null, concluidoEm: t.status === 'feita' ? agora : null,
      };
      if (t.origemChave) {
        // Na atualização, "a-fazer" é o valor neutro: não desfaz andamento nem conclusão feitos no app; prazo e responsável editados no app ficam.
        const { status, concluidoEm, responsavel, prazo, ...conteudo } = dados;
        const atualizacao = { ...conteudo, ...(t.status !== 'a-fazer' ? { status, concluidoEm } : {}), ...(t.responsavel ? { responsavel } : {}) };
        void prazo;
        await prisma.tarefaSeguranca.upsert({ where: { usuarioId_origemChave: { usuarioId, origemChave: t.origemChave } }, create: { usuarioId, origemChave: t.origemChave, ...dados }, update: atualizacao });
        r.tarefas++;
      } else if (!(await prisma.tarefaSeguranca.findFirst({ where: { usuarioId, titulo: t.titulo } }))) {
        await prisma.tarefaSeguranca.create({ data: { usuarioId, ...dados } });
        r.tarefas++;
      }
    }

    for (const d of b.data.documentos) {
      const dados = { tipo: d.tipo, tags: d.tags, conteudo: d.conteudo, origem: d.origem || b.data.origem } satisfies Prisma.DocumentoSegurancaUpdateInput;
      await prisma.documentoSeguranca.upsert({ where: { usuarioId_titulo: { usuarioId, titulo: d.titulo } }, create: { usuarioId, titulo: d.titulo, ...dados }, update: dados });
      r.documentos++;
    }
    req.log.info({ usuarioId, origem: b.data.origem, ...r }, 'seguranca: importação consolidada');
    await registrarAtividade(usuarioId, { quando: agora.toISOString(), alvo: 'importacao', titulo: `Consolidado: ${b.data.origem}`, acao: 'importado', detalhe: `${r.achados} achados, ${r.tarefas} tarefas, ${r.documentos} documentos` }, req.log);
    return reply.code(201).send(r);
  });
}
