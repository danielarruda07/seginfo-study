-- Base de conhecimento e lista de tarefas de segurança; achados ganham origem, nota e frameworks.
ALTER TABLE "AchadoRemediacao" ADD COLUMN "origem" TEXT NOT NULL DEFAULT '',
ADD COLUMN "nota" TEXT NOT NULL DEFAULT '',
ADD COLUMN "frameworks" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "TarefaSeguranca" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "descricao" TEXT NOT NULL DEFAULT '',
    "tipo" TEXT NOT NULL DEFAULT 'correcao',
    "prioridade" TEXT NOT NULL DEFAULT 'media',
    "status" TEXT NOT NULL DEFAULT 'a-fazer',
    "achadoChave" TEXT,
    "origemChave" TEXT,
    "responsavel" TEXT,
    "prazo" TIMESTAMP(3),
    "concluidoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TarefaSeguranca_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentoSeguranca" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'relatorio',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "conteudo" TEXT NOT NULL DEFAULT '',
    "origem" TEXT NOT NULL DEFAULT '',
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentoSeguranca_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TarefaSeguranca_usuarioId_origemChave_key" ON "TarefaSeguranca"("usuarioId", "origemChave");
CREATE INDEX "TarefaSeguranca_usuarioId_status_idx" ON "TarefaSeguranca"("usuarioId", "status");
CREATE INDEX "TarefaSeguranca_usuarioId_achadoChave_idx" ON "TarefaSeguranca"("usuarioId", "achadoChave");
CREATE UNIQUE INDEX "DocumentoSeguranca_usuarioId_titulo_key" ON "DocumentoSeguranca"("usuarioId", "titulo");
CREATE INDEX "DocumentoSeguranca_usuarioId_tipo_idx" ON "DocumentoSeguranca"("usuarioId", "tipo");

ALTER TABLE "TarefaSeguranca" ADD CONSTRAINT "TarefaSeguranca_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentoSeguranca" ADD CONSTRAINT "DocumentoSeguranca_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;