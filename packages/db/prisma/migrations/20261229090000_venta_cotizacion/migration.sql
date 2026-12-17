-- Estado de venta de la cotización (docs/11 etapa 6, context/12 B94 punto 15). Solo agrega
-- columnas nulas: la versión anterior las ignora, así que revertir el despliegue no exige
-- deshacer esta migración (ADR-031). Todas las cotizaciones empiezan sin marcar (NULL).
CREATE TYPE "EstadoVenta" AS ENUM ('EN_SEGUIMIENTO', 'GANADA', 'PERDIDA');
CREATE TYPE "MotivoPerdida" AS ENUM ('PRECIO', 'OTRO_PROVEEDOR', 'STOCK_O_ENTREGA', 'YA_NO_LO_NECESITA', 'OTRO');

ALTER TABLE "Quote"
  ADD COLUMN "ventaEstado" "EstadoVenta",
  ADD COLUMN "ventaMotivo" "MotivoPerdida",
  ADD COLUMN "ventaNota" TEXT,
  ADD COLUMN "ventaAt" TIMESTAMP(3),
  ADD COLUMN "ventaPorId" UUID;

CREATE INDEX "Quote_ventaEstado_idx" ON "Quote"("ventaEstado");
CREATE INDEX "Quote_ventaPorId_idx" ON "Quote"("ventaPorId");

ALTER TABLE "Quote" ADD CONSTRAINT "Quote_ventaPorId_fkey"
  FOREIGN KEY ("ventaPorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- El motivo va solo con «perdida»; la nota solo con el motivo «otro», y entonces es obligatoria
-- y corta (de 1 a 200 caracteres). Sin marcar no lleva nada.
ALTER TABLE "Quote"
  ADD CONSTRAINT "Quote_venta_motivo" CHECK (COALESCE("ventaEstado" = 'PERDIDA', false) = ("ventaMotivo" IS NOT NULL)),
  ADD CONSTRAINT "Quote_venta_nota" CHECK (COALESCE("ventaMotivo" = 'OTRO', false) = ("ventaNota" IS NOT NULL)),
  ADD CONSTRAINT "Quote_venta_nota_largo" CHECK ("ventaNota" IS NULL OR char_length("ventaNota") BETWEEN 1 AND 200),
  ADD CONSTRAINT "Quote_venta_fecha" CHECK (("ventaEstado" IS NULL) = ("ventaAt" IS NULL));
