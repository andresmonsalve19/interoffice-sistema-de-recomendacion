-- Cotización del cliente (tarea 6.3, ADR-023): la sesión que la pidió, el estado del correo
-- que envía el worker y el motivo de las líneas que comercial confirma.
-- CreateEnum
CREATE TYPE "EstadoEnvioCotizacion" AS ENUM ('PENDIENTE', 'ENVIADA', 'FALLIDA');
-- CreateEnum
CREATE TYPE "MotivoConfirmacion" AS ENUM ('AGOTADO', 'PROXIMAMENTE', 'SOBRE_STOCK');
-- AlterTable
ALTER TABLE "Quote" ADD COLUMN "sessionId" UUID,
ADD COLUMN "envioEstado" "EstadoEnvioCotizacion" NOT NULL DEFAULT 'PENDIENTE',
ADD COLUMN "enviadaAt" TIMESTAMP(3);
-- AlterTable
ALTER TABLE "QuoteItem" ADD COLUMN "motivoConfirmacion" "MotivoConfirmacion",
ADD COLUMN "orden" SMALLINT NOT NULL DEFAULT 0;
-- CreateIndex
CREATE INDEX "Quote_sessionId_idx" ON "Quote"("sessionId");
-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClientSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

