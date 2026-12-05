-- Achados de segurança em acompanhamento e a evolução por varredura.
CREATE TABLE "AchadoRemediacao" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "severidade" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "recurso" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'aberto',
    "primeiraVez" TIMESTAMP(3) NOT NULL,
    "ultimaVez" TIMESTAMP(3) NOT NULL,
    "corrigidoEm" TIMESTAMP(3),
    "reaberturas" INTEGER NOT NULL DEFAULT 0,
    "responsavel" TEXT,
    "ticket" TEXT,
    "aceitoAte" TIMESTAMP(3),
    "aceitoMotivo" TEXT,

    CONSTRAINT "AchadoRemediacao_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "VarreduraAchados" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "origem" TEXT NOT NULL,
    "novos" INTEGER NOT NULL,
    "reabertos" INTEGER NOT NULL,
    "corrigidos" INTEGER NOT NULL,
    "persistentes" INTEGER NOT NULL,
    "ponto" JSONB NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VarreduraAchados_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AchadoRemediacao_usuarioId_chave_key" ON "AchadoRemediacao"("usuarioId", "chave");
CREATE INDEX "AchadoRemediacao_usuarioId_status_idx" ON "AchadoRemediacao"("usuarioId", "status");
CREATE INDEX "VarreduraAchados_usuarioId_criadoEm_idx" ON "VarreduraAchados"("usuarioId", "criadoEm");

ALTER TABLE "AchadoRemediacao" ADD CONSTRAINT "AchadoRemediacao_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VarreduraAchados" ADD CONSTRAINT "VarreduraAchados_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;