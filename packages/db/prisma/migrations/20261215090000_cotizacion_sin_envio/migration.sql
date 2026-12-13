-- Cotización guardada sin correo porque el destino o el total del día llegaron a su tope
-- (ADR-023): el cliente igual la descarga; el correo no se encola.
-- AlterEnum
ALTER TYPE "EstadoEnvioCotizacion" ADD VALUE 'NO_ENVIADA';
