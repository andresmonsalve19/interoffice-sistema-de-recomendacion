-- Tarea 7.4 (ADR-028): las versiones archivadas antes de la columna toman la hora de su último
-- archivo en la auditoría, para que «volver atrás» ofrezca la que de verdad estuvo activa al
-- final y no la de número más alto. Las que no aparecen en la auditoría quedan nulas.
UPDATE "PromptVersion" AS pv
SET "archivadaAt" = a.ultima
FROM (
  SELECT "entidadId", MAX("createdAt") AS ultima
  FROM "AuditLog"
  WHERE accion = 'prompt.archivado' AND entidad = 'PromptVersion'
  GROUP BY "entidadId"
) AS a
WHERE a."entidadId" = pv.id::text
  AND pv.estado = 'ARCHIVADA'
  AND pv."archivadaAt" IS NULL;
