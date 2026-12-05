import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import {
  aceitarRisco, chaveAchado, compararVarreduras, CONFIANCAS, expirarAceites, indicadores, iniciarTratamento, meuDia, pontoDeEvolucao, ROTULO_CONFIANCA, situacaoSla,
  type AchadoAws, type Confianca, type RegistroAchado, type SeveridadeAws,
} from '@seginfo/shared';
import type { AuthedRequest } from './auth.js';
import { prisma } from './db.js';
import { registrarAtividade } from './atividades.js';

/**
 * Achados e remediação. Guarda só metadados mínimos (regra, recurso, severidade, datas, responsável, referência do
 * chamado). A evidência bruta e a correção detalhada NÃO entram: o esquema abaixo as descarta.
 * A lógica de ciclo de vida, prazo e indicadores está em packages/shared/src/achados.ts (pura e testada).
 */

const Sev = z.enum(['critica', 'alta', 'media', 'baixa']);
const AchadoIn = z.object({
  id: z.string().trim().min(1).max(120),
  severidade: Sev,
  area: z.string().trim().min(1).max(60),
  recurso: z.string().trim().min(1).max(200),
  titulo: z.string().trim().min(1).max(300),
  /** Só vai para achado novo ou reaberto (ou sem nota): a nota de um achado em acompanhamento não é sobrescrita. */
  nota: z.string().trim().max(2000).optional(),
  frameworks: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});
/** Cada varredura só fecha o que a própria fonte produz: o id de todo achado começa por "<fonte>:". */
const FONTES_VARREDURA = ['coleta', 'prowler'] as const;
const VarreduraIn = z.object({
  fonte: z.enum(FONTES_VARREDURA).default('coleta'),
  origem: z.string().trim().min(1).max(40).default('aws'),
  /** Áreas que esta varredura cobriu. Sem isto, tudo que não aparecer é dado como corrigido. */
  areas: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  achados: z.array(AchadoIn).max(5_000),
  /** Varredura sem nenhum achado só vale se for dita de propósito (evita apagar tudo por uma coleta que falhou). */
  confirmarVazio: z.boolean().default(false),
});
const TratarIn = z.object({ responsavel: z.string().trim().max(80).nullish(), ticket: z.string().trim().max(80).nullish() });
const ConfiancaIn = z.object({ confianca: z.enum(CONFIANCAS), nota: z.string().trim().max(500).optional() });
const AceitarIn = z.object({ ate: z.string().datetime(), motivo: z.string().trim().min(1).max(500) });

type Linha = {
  chave: string; severidade: string; area: string; recurso: string; titulo: string; status: string;
  primeiraVez: Date; ultimaVez: Date; corrigidoEm: Date | null; reaberturas: number;
  responsavel: string | null; ticket: string | null; aceitoAte: Date | null; aceitoMotivo: string | null;
  origem?: string; nota?: string; frameworks?: string[]; confianca?: string; severidadeManual?: boolean;
};
const confiancaDe = (v: string | undefined): Confianca => ((CONFIANCAS as readonly string[]).includes(v ?? '') ? (v as Confianca) : 'confirmado');
const d = (x: Date | null) => (x ? x.toISOString() : null);

export const paraRegistro = (l: Linha): RegistroAchado => ({
  chave: l.chave, severidade: l.severidade as SeveridadeAws, area: l.area, recurso: l.recurso, titulo: l.titulo, status: l.status as RegistroAchado['status'],
  primeiraVez: l.primeiraVez.toISOString(), ultimaVez: l.ultimaVez.toISOString(), corrigidoEm: d(l.corrigidoEm), reaberturas: l.reaberturas,
  responsavel: l.responsavel, ticket: l.ticket, aceitoAte: d(l.aceitoAte), aceitoMotivo: l.aceitoMotivo,
  origem: l.origem ?? '', nota: l.nota ?? '', frameworks: l.frameworks ?? [],
  confianca: confiancaDe(l.confianca), severidadeManual: l.severidadeManual ?? false,
});

export const paraDados = (r: RegistroAchado) => ({
  severidade: r.severidade, area: r.area, recurso: r.recurso, titulo: r.titulo, status: r.status,
  primeiraVez: new Date(r.primeiraVez), ultimaVez: new Date(r.ultimaVez), corrigidoEm: r.corrigidoEm ? new Date(r.corrigidoEm) : null,
  reaberturas: r.reaberturas, responsavel: r.responsavel, ticket: r.ticket,
  aceitoAte: r.aceitoAte ? new Date(r.aceitoAte) : null, aceitoMotivo: r.aceitoMotivo,
  origem: r.origem ?? '', nota: r.nota ?? '', frameworks: r.frameworks ?? [],
  confianca: r.confianca ?? 'confirmado', severidadeManual: r.severidadeManual ?? false,
});

const carregar = async (usuarioId: string): Promise<RegistroAchado[]> =>
  (await prisma.achadoRemediacao.findMany({ where: { usuarioId } })).map(paraRegistro);

/** Registra as rotas. Chamar DENTRO de registerStateRoutes (requireUser + CSRF). */
export function registerAchadosRoutes(app: FastifyInstance) {
  app.post('/api/achados/varredura', { bodyLimit: 5 * 1_048_576 }, async (req, reply) => {
    const b = VarreduraIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Varredura inválida.' });
    if (b.data.achados.length === 0 && !b.data.confirmarVazio) {
      return reply.code(400).send({ error: 'A varredura veio sem achados. Se é isso mesmo, confirme; senão a coleta pode ter falhado.' });
    }
    const prefixo = `${b.data.fonte}:`;
    if (b.data.achados.some((a) => !a.id.startsWith(prefixo))) {
      return reply.code(400).send({ error: `Todo achado desta varredura precisa ter id começando por "${prefixo}".` });
    }
    const usuarioId = (req as AuthedRequest).usuarioId;
    const agora = Date.now();
    const achados: AchadoAws[] = b.data.achados.map(({ nota: _n, frameworks: _f, ...a }) => ({ ...a, evidencia: '', correcao: '' }));
    const antes = expirarAceites(await carregar(usuarioId), agora);
    const comparado = compararVarreduras(antes, achados, agora, b.data.areas, prefixo);
    const { diff } = comparado;
    // Nota e referências da varredura entram só no que é novo, reaberto ou ainda sem nota.
    const extra = new Map(b.data.achados.map((a) => [chaveAchado(a), a]));
    const recebemNota = new Set([...diff.novos, ...diff.reabertos]);
    const registros = comparado.registros.map((r) => {
      const e = extra.get(r.chave);
      if (!e || (!recebemNota.has(r.chave) && r.nota)) return r;
      return { ...r, nota: e.nota ?? r.nota, frameworks: e.frameworks?.length ? e.frameworks : r.frameworks, origem: r.origem || b.data.origem };
    });
    const ponto = pontoDeEvolucao(registros, agora);
    await prisma.$transaction([
      ...registros.map((r) => prisma.achadoRemediacao.upsert({
        where: { usuarioId_chave: { usuarioId, chave: r.chave } },
        create: { usuarioId, chave: r.chave, ...paraDados(r) },
        update: paraDados(r),
      })),
      prisma.varreduraAchados.create({
        data: { usuarioId, origem: b.data.origem, novos: diff.novos.length, reabertos: diff.reabertos.length, corrigidos: diff.corrigidos.length, persistentes: diff.persistentes.length, ponto: ponto as unknown as Prisma.InputJsonValue },
      }),
    ]);
    const titulos = new Map(registros.map((x) => [x.chave, x.titulo]));
    const quando = new Date(agora).toISOString();
    await registrarAtividade(usuarioId, {
      quando, alvo: 'varredura', titulo: b.data.fonte === 'prowler' ? 'Prowler' : 'Coleta AWS', acao: 'importada',
      detalhe: `${diff.novos.length} novos, ${diff.persistentes.length} continuam, ${diff.corrigidos.length} corrigidos, ${diff.reabertos.length} reabertos`,
    }, req.log);
    // Cada achado corrigido ou reaberto pela varredura também fica no histórico (é o que prova a mitigação).
    for (const [lista, acao, de, para] of [[diff.corrigidos, 'corrigido pela varredura', 'aberto', 'corrigido'], [diff.reabertos, 'reaberto pela varredura', 'corrigido', 'aberto']] as const) {
      for (const chave of lista.slice(0, 500)) await registrarAtividade(usuarioId, { quando, alvo: 'achado', titulo: titulos.get(chave) ?? chave, acao, de, para, detalhe: b.data.fonte }, req.log);
    }
    return reply.code(201).send({ novos: diff.novos.length, reabertos: diff.reabertos.length, corrigidos: diff.corrigidos.length, persistentes: diff.persistentes.length, ponto });
  });

  app.get('/api/achados', async (req) => {
    const usuarioId = (req as AuthedRequest).usuarioId;
    const agora = Date.now();
    const linhas = await prisma.achadoRemediacao.findMany({ where: { usuarioId }, orderBy: [{ primeiraVez: 'desc' }, { chave: 'asc' }] });
    return linhas.map((l) => { const r = paraRegistro(l); return { id: l.id, ...r, sla: situacaoSla(r, agora) }; });
  });

  app.get('/api/achados/painel', async (req) => {
    const usuarioId = (req as AuthedRequest).usuarioId;
    const agora = Date.now();
    const regs = expirarAceites(await carregar(usuarioId), agora);
    return { indicadores: indicadores(regs, agora), meuDia: meuDia(regs, agora) };
  });

  app.get('/api/achados/evolucao', async (req) => {
    const usuarioId = (req as AuthedRequest).usuarioId;
    const linhas = await prisma.varreduraAchados.findMany({ where: { usuarioId }, orderBy: { criadoEm: 'desc' }, take: 90 });
    return linhas.reverse().map((l) => ({ id: l.id, origem: l.origem, criadoEm: l.criadoEm.toISOString(), novos: l.novos, reabertos: l.reabertos, corrigidos: l.corrigidos, persistentes: l.persistentes, ponto: l.ponto }));
  });

  /** Atualiza um registro aplicando uma transição pura; o `where` com usuarioId garante o dono. */
  const mudar = async (
    usuarioId: string, id: string, f: (r: RegistroAchado) => { ok: boolean; erro?: string; registro?: RegistroAchado },
    historico?: (antes: RegistroAchado, depois: RegistroAchado) => { acao: string; de?: string | null; para?: string | null; detalhe?: string | null },
    log?: { warn: (o: unknown, m: string) => void },
  ) => {
    const linha = await prisma.achadoRemediacao.findFirst({ where: { id, usuarioId } });
    if (!linha) return { codigo: 404, corpo: { error: 'Achado não encontrado.' } };
    const antes = paraRegistro(linha);
    const t = f(antes);
    if (!t.ok || !t.registro) return { codigo: 409, corpo: { error: t.erro ?? 'Transição não permitida.' } };
    await prisma.achadoRemediacao.updateMany({ where: { id, usuarioId }, data: paraDados(t.registro) });
    if (historico) await registrarAtividade(usuarioId, { quando: new Date().toISOString(), alvo: 'achado', alvoId: id, titulo: antes.titulo, ...historico(antes, t.registro) }, log);
    return { codigo: 200, corpo: { ...t.registro, sla: situacaoSla(t.registro, Date.now()) } };
  };

  app.post('/api/achados/:id/tratar', async (req, reply) => {
    const b = TratarIn.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: 'Pedido inválido.' });
    const { id } = req.params as { id: string };
    const r = await mudar((req as AuthedRequest).usuarioId, id, (x) => iniciarTratamento(x, b.data.responsavel ?? null, b.data.ticket ?? null),
      (a, d) => ({ acao: 'tratamento', de: a.status, para: d.status, detalhe: [d.responsavel ? `responsável: ${d.responsavel}` : '', d.ticket ? `chamado: ${d.ticket}` : ''].filter(Boolean).join(' · ') || null }), req.log);
    return reply.code(r.codigo).send(r.corpo);
  });

  app.post('/api/achados/:id/aceitar', async (req, reply) => {
    const b = AceitarIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Informe o prazo (data e hora) e o motivo.' });
    const { id } = req.params as { id: string };
    const r = await mudar((req as AuthedRequest).usuarioId, id, (x) => aceitarRisco(x, Date.parse(b.data.ate), b.data.motivo, Date.now()),
      (a, d) => ({ acao: 'risco aceito', de: a.status, para: d.status, detalhe: `até ${new Date(b.data.ate).toLocaleDateString('pt-BR')}: ${b.data.motivo}` }), req.log);
    return reply.code(r.codigo).send(r.corpo);
  });

  /** Hipótese confirmada ou descartada depois do teste. A justificativa vai para a nota do achado. */
  app.post('/api/achados/:id/confianca', async (req, reply) => {
    const b = ConfiancaIn.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Escolha confirmado, a validar ou descartado.' });
    const { id } = req.params as { id: string };
    const quando = new Date().toLocaleDateString('pt-BR');
    const r = await mudar((req as AuthedRequest).usuarioId, id, (x) => ({
      ok: true,
      registro: { ...x, confianca: b.data.confianca, nota: b.data.nota ? `${x.nota ? `${x.nota}\n` : ''}${ROTULO_CONFIANCA[b.data.confianca]} em ${quando}: ${b.data.nota}`.slice(-2000) : x.nota },
    }), (a) => ({ acao: 'confiança', de: ROTULO_CONFIANCA[a.confianca ?? 'confirmado'], para: ROTULO_CONFIANCA[b.data.confianca], detalhe: b.data.nota ?? null }), req.log);
    return reply.code(r.codigo).send(r.corpo);
  });

  app.delete('/api/achados/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const usuarioId = (req as AuthedRequest).usuarioId;
    const linha = await prisma.achadoRemediacao.findFirst({ where: { id, usuarioId } });
    const r = await prisma.achadoRemediacao.deleteMany({ where: { id, usuarioId } });
    if (!r.count) return reply.code(404).send({ error: 'Achado não encontrado.' });
    await registrarAtividade(usuarioId, { quando: new Date().toISOString(), alvo: 'achado', alvoId: id, titulo: linha?.titulo ?? id, acao: 'apagado', de: linha?.status ?? null }, req.log);
    return { ok: true };
  });
}
