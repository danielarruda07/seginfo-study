-- Histórico do módulo de achados (quem mudou o quê e quando).
CREATE TABLE "AtividadeSeguranca" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "quando" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alvo" TEXT NOT NULL,
    "alvoId" TEXT,
    "titulo" TEXT NOT NULL,
    "acao" TEXT NOT NULL,
    "de" TEXT,
    "para" TEXT,
    "detalhe" TEXT,

    CONSTRAINT "AtividadeSeguranca_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AtividadeSeguranca_usuarioId_quando_idx" ON "AtividadeSeguranca"("usuarioId", "quando");

ALTER TABLE "AtividadeSeguranca" ADD CONSTRAINT "AtividadeSeguranca_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
