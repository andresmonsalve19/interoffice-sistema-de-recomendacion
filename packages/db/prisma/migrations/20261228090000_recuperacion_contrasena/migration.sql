-- Recuperación de la contraseña del cliente por correo (ADR-038). Solo agrega una tabla: la
-- versión anterior la ignora, así que revertir el despliegue no exige deshacer esta migración
-- (ADR-031). Se guarda el SHA-256 del token del enlace, nunca el token.
CREATE TABLE "ClientPasswordReset" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientPasswordReset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientPasswordReset_tokenHash_key" ON "ClientPasswordReset"("tokenHash");
CREATE INDEX "ClientPasswordReset_clientId_idx" ON "ClientPasswordReset"("clientId");
CREATE INDEX "ClientPasswordReset_expiresAt_idx" ON "ClientPasswordReset"("expiresAt");

ALTER TABLE "ClientPasswordReset" ADD CONSTRAINT "ClientPasswordReset_clientId_fkey"
  FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- El hash es de SHA-256 en hexadecimal, y el enlace vence después de crearse.
ALTER TABLE "ClientPasswordReset"
  ADD CONSTRAINT "ClientPasswordReset_hash" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ClientPasswordReset_vence_despues" CHECK ("expiresAt" > "createdAt");
