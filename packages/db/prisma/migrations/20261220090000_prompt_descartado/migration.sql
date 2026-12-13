-- Tarea 7.3 (ADR-027), tras la revisión: el candidato del optimizador que no mejora ya no se
-- borra, queda DESCARTADO con su evaluación (la auditoría apunta a algo que existe y el número de
-- versión no se repite). La propuesta guarda el prompt activo sobre el que se hizo el cambio.

ALTER TYPE "EstadoPrompt" ADD VALUE 'DESCARTADA';

ALTER TABLE "ImprovementProposal" ADD COLUMN "basePromptVersionId" UUID;
