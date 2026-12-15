-- Tarea 7.2 (ADR-026): cada corrida del set dorado guarda la versión del set, para comparar
-- solo corridas del mismo set. Las anteriores quedan en nulo (versión 1).

ALTER TABLE "EvalRun" ADD COLUMN "versionSet" SMALLINT;
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_versionSet_positivo"
  CHECK ("versionSet" IS NULL OR "versionSet" >= 1);

CREATE INDEX "EvalRun_versionSet_createdAt_idx" ON "EvalRun"("versionSet", "createdAt");
