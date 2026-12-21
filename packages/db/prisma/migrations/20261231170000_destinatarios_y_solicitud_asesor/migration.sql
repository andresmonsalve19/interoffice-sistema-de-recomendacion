-- Destinatarios de los correos y «Contactar asesor» (ADR-050). Solo agrega: la versión anterior
-- sigue funcionando con esto y revertir el despliegue no exige deshacerla (ADR-031).

ALTER TYPE "TipoCorreo" ADD VALUE 'SOLICITUD_ASESOR';

-- A quién más salió cada cotización: los otros de «Para», la copia y la copia oculta.
ALTER TABLE "Quote"
  ADD COLUMN "otrosPara" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "cc" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "cco" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Las claves nuevas. No hay `destinos.enlace_recuperacion`: ese correo lleva el enlace con que se
-- entra a la cuenta del cliente y nadie más lo recibe.
ALTER TABLE "Ajuste" DROP CONSTRAINT "Ajuste_clave_conocida";
ALTER TABLE "Ajuste" ADD CONSTRAINT "Ajuste_clave_conocida" CHECK ("clave" IN (
  'empresa', 'cotizacion', 'clientes', 'seguridad', 'ia', 'importaciones',
  'correo.contrasena_creada', 'correo.enlace_recuperacion', 'correo.contrasena_cambiada',
  'correo.cotizacion', 'correo.alerta_gasto', 'correo.solicitud_asesor',
  'destinos.contrasena_creada', 'destinos.contrasena_cambiada', 'destinos.cotizacion',
  'destinos.alerta_gasto', 'destinos.solicitud_asesor'));

-- El correo que ya recibía copia oculta de cada cotización pasa a su lugar nuevo.
INSERT INTO "Ajuste" ("clave", "valor", "updatedAt")
SELECT 'destinos.cotizacion',
       jsonb_build_object('para', '[]'::jsonb, 'cc', '[]'::jsonb,
                          'cco', jsonb_build_array("correoCopiaCotiza")),
       CURRENT_TIMESTAMP
FROM "SalesConfig"
WHERE "id" = 1 AND "correoCopiaCotiza" IS NOT NULL AND "correoCopiaCotiza" <> ''
ON CONFLICT ("clave") DO NOTHING;

CREATE TABLE "SolicitudAsesor" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "sessionId" UUID,
    "quoteId" UUID,
    "comentario" VARCHAR(500),
    "productos" JSONB NOT NULL,
    "envioEstado" "EstadoEnvioCotizacion" NOT NULL DEFAULT 'PENDIENTE',
    "enviadaAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SolicitudAsesor_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SolicitudAsesor_clientId_idx" ON "SolicitudAsesor"("clientId");
CREATE INDEX "SolicitudAsesor_sessionId_idx" ON "SolicitudAsesor"("sessionId");
CREATE INDEX "SolicitudAsesor_quoteId_idx" ON "SolicitudAsesor"("quoteId");
CREATE INDEX "SolicitudAsesor_createdAt_idx" ON "SolicitudAsesor"("createdAt");

ALTER TABLE "SolicitudAsesor" ADD CONSTRAINT "SolicitudAsesor_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SolicitudAsesor" ADD CONSTRAINT "SolicitudAsesor_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClientSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SolicitudAsesor" ADD CONSTRAINT "SolicitudAsesor_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SolicitudAsesor"
  ADD CONSTRAINT "SolicitudAsesor_productos_lista" CHECK (
    jsonb_typeof("productos") = 'array' AND octet_length("productos"::text) <= 20000);
