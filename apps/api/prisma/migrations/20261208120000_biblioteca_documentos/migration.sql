-- Biblioteca de documentos (segundo cerebro): arquivo original + texto extraido, com busca de texto completo.
CREATE TABLE "BibliotecaDocumento" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "nomeArquivo" TEXT NOT NULL,
    "caminho" TEXT NOT NULL DEFAULT '',
    "mime" TEXT NOT NULL DEFAULT '',
    "tamanho" INTEGER NOT NULL,
    "arquivo" BYTEA NOT NULL,
    "texto" TEXT NOT NULL DEFAULT '',
    "extracao" TEXT NOT NULL DEFAULT 'ok',
    "titulo" TEXT NOT NULL,
    "empresa" TEXT NOT NULL DEFAULT 'ether',
    "sistema" TEXT NOT NULL DEFAULT 'geral',
    "assunto" TEXT NOT NULL DEFAULT 'outros',
    "tipo" TEXT NOT NULL DEFAULT 'referencia',
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dataDocumento" TEXT,
    "confianca" TEXT NOT NULL DEFAULT 'baixa',
    "revisao" TEXT NOT NULL DEFAULT 'a-revisar',
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BibliotecaDocumento_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BibliotecaDocumento_usuarioId_sha256_key" ON "BibliotecaDocumento"("usuarioId", "sha256");
CREATE INDEX "BibliotecaDocumento_usuarioId_revisao_idx" ON "BibliotecaDocumento"("usuarioId", "revisao");
CREATE INDEX "BibliotecaDocumento_usuarioId_sistema_assunto_tipo_idx" ON "BibliotecaDocumento"("usuarioId", "sistema", "assunto", "tipo");

ALTER TABLE "BibliotecaDocumento" ADD CONSTRAINT "BibliotecaDocumento_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Busca de texto completo em portugues sobre titulo, nome do arquivo e conteudo.
CREATE INDEX "BibliotecaDocumento_busca_idx" ON "BibliotecaDocumento"
  USING GIN (to_tsvector('portuguese', coalesce("titulo",'') || ' ' || coalesce("nomeArquivo",'') || ' ' || coalesce("texto",'')));
