-- Tarea 7.3 (ADR-027): el prompt activo sobre el que se hizo la propuesta queda atado por llave
-- foránea, para que la 7.4 compare con una versión que existe (si se borra, queda en NULL).

CREATE INDEX "ImprovementProposal_basePromptVersionId_idx" ON "ImprovementProposal"("basePromptVersionId");

ALTER TABLE "ImprovementProposal" ADD CONSTRAINT "ImprovementProposal_basePromptVersionId_fkey" FOREIGN KEY ("basePromptVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
