-- Etapa 9 del rediseño: datos del tablero del Inicio (ADR-044).

-- La primera vez que una sesión agregó algo al carrito: el paso «Agregan al carrito» del embudo.
ALTER TABLE "ClientSession" ADD COLUMN "carritoAt" TIMESTAMP(3);

-- Cada correo que sale, por tipo, sin destinatario ni texto: reparte el cupo de Brevo del día.
CREATE TYPE "TipoCorreo" AS ENUM (
  'COTIZACION', 'CONTRASENA_CLIENTE', 'RECUPERACION', 'CUENTA_ADMIN', 'AVISO_ADMIN'
);

CREATE TABLE "EmailSent" (
    "id" UUID NOT NULL,
    "tipo" "TipoCorreo" NOT NULL,
    "destinatarios" SMALLINT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailSent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailSent_createdAt_idx" ON "EmailSent"("createdAt");

ALTER TABLE "EmailSent"
  ADD CONSTRAINT "EmailSent_destinatarios_rango" CHECK ("destinatarios" BETWEEN 1 AND 500);
