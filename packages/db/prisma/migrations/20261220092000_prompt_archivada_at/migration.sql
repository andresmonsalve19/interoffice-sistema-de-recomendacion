-- Tarea 7.4 (ADR-028): cuándo una versión dejó de ser la activa, para «volver atrás».
ALTER TABLE "PromptVersion" ADD COLUMN "archivadaAt" TIMESTAMP(3);
