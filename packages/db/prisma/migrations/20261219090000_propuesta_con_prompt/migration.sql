-- Tarea 7.3 (ADR-027): cada propuesta del optimizador dice qué agente cambia y apunta a su prompt
-- candidato (una PromptVersion en PROPUESTA, autor OPTIMIZADOR), el que se publica al aprobarla.

ALTER TABLE "ImprovementProposal" ADD COLUMN "agente" "AgenteIA",
ADD COLUMN "promptVersionId" UUID;

CREATE INDEX "ImprovementProposal_promptVersionId_idx" ON "ImprovementProposal"("promptVersionId");

ALTER TABLE "ImprovementProposal" ADD CONSTRAINT "ImprovementProposal_promptVersionId_fkey" FOREIGN KEY ("promptVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
