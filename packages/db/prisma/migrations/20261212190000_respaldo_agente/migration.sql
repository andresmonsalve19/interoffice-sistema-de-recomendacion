-- Modelo de respaldo por agente (tarea 5.1, ADR-016): el gateway lo usa si el principal falla.
ALTER TABLE "AgentConfig" ADD COLUMN "modeloRespaldo" TEXT,
ADD COLUMN "proveedorRespaldo" "ProveedorIA";

-- Los dos o ninguno.
ALTER TABLE "AgentConfig"
  ADD CONSTRAINT "AgentConfig_respaldo_completo"
  CHECK (("proveedorRespaldo" IS NULL) = ("modeloRespaldo" IS NULL));
