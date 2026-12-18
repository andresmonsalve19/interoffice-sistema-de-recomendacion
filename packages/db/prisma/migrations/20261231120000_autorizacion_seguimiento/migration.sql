-- Autorización de datos del 2026-12-18 (context/12 B5 y B94 puntos 20 y 21): el seguimiento
-- comercial pasa a una casilla aparte y opcional, y se deja de usar con nombre lo guardado con el
-- riesgo asumido (ADR-044 punto 1).

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "seguimientoAt" TIMESTAMP(3),
ADD COLUMN     "seguimientoVersion" TEXT;

-- La fecha y la versión van juntas: o las dos o ninguna.
ALTER TABLE "Client" ADD CONSTRAINT "Client_seguimiento_completo"
  CHECK (("seguimientoAt" IS NULL) = ("seguimientoVersion" IS NULL));

-- Nadie ha aceptado todavía la casilla del seguimiento: lo guardado con el cliente y la
-- conversación mientras el usuario asumía el riesgo queda solo como cifras.
UPDATE "CartEvent" SET "clientId" = NULL, "conversationId" = NULL
  WHERE "clientId" IS NOT NULL OR "conversationId" IS NOT NULL;
UPDATE "ContactClick" SET "clientId" = NULL, "conversationId" = NULL
  WHERE "clientId" IS NOT NULL OR "conversationId" IS NOT NULL;
