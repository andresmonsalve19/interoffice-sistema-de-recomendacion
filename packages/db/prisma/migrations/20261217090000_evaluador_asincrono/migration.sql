-- Evaluador asíncrono (tarea 7.1, ADR-025): una calificación por conversación terminada.
-- CreateEnum
CREATE TYPE "EstadoEvaluacion" AS ENUM ('EN_CURSO', 'CALIFICADA', 'FALLIDA');

-- CreateTable
CREATE TABLE "ConversationEval" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "estado" "EstadoEvaluacion" NOT NULL,
    "intentos" SMALLINT NOT NULL DEFAULT 0,
    "tomadaAt" TIMESTAMP(3),
    "hastaMensajeAt" TIMESTAMP(3),
    "error" TEXT,
    "entendimiento" SMALLINT,
    "pertinencia" SMALLINT,
    "completitud" SMALLINT,
    "exactitud" SMALLINT,
    "politicas" SMALLINT,
    "claridad" SMALLINT,
    "eficiencia" SMALLINT,
    "puntaje" DECIMAL(5,2),
    "motivos" JSONB,
    "senales" JSONB,
    "promptVersionId" UUID,
    "proveedor" "ProveedorIA",
    "modelo" TEXT,
    "calificadaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationEval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConversationEval_conversationId_key" ON "ConversationEval"("conversationId");

-- CreateIndex
CREATE INDEX "ConversationEval_estado_idx" ON "ConversationEval"("estado");

-- CreateIndex
CREATE INDEX "ConversationEval_calificadaAt_idx" ON "ConversationEval"("calificadaAt");

-- CreateIndex
CREATE INDEX "ConversationEval_promptVersionId_idx" ON "ConversationEval"("promptVersionId");

-- AddForeignKey
ALTER TABLE "ConversationEval" ADD CONSTRAINT "ConversationEval_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationEval" ADD CONSTRAINT "ConversationEval_promptVersionId_fkey" FOREIGN KEY ("promptVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- La rúbrica va de 0 a 5 por criterio y el puntaje de 0 a 100 (docs/04 §6).
ALTER TABLE "ConversationEval" ADD CONSTRAINT "ConversationEval_rubrica_0_a_5" CHECK (
  ("entendimiento" IS NULL OR "entendimiento" BETWEEN 0 AND 5) AND
  ("pertinencia" IS NULL OR "pertinencia" BETWEEN 0 AND 5) AND
  ("completitud" IS NULL OR "completitud" BETWEEN 0 AND 5) AND
  ("exactitud" IS NULL OR "exactitud" BETWEEN 0 AND 5) AND
  ("politicas" IS NULL OR "politicas" BETWEEN 0 AND 5) AND
  ("claridad" IS NULL OR "claridad" BETWEEN 0 AND 5) AND
  ("eficiencia" IS NULL OR "eficiencia" BETWEEN 0 AND 5) AND
  ("puntaje" IS NULL OR "puntaje" BETWEEN 0 AND 100)
);
