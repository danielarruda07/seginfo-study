-- Confiança do achado (hipótese a validar ou descartada) e severidade ajustada por análise.
ALTER TABLE "AchadoRemediacao" ADD COLUMN "confianca" TEXT NOT NULL DEFAULT 'confirmado';
ALTER TABLE "AchadoRemediacao" ADD COLUMN "severidadeManual" BOOLEAN NOT NULL DEFAULT false;
