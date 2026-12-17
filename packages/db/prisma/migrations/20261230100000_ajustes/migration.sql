-- Ajustes de «Configuración» del panel (docs/11 etapa 7, ADR-042). Tabla nueva: la versión
-- anterior no la lee y revertir el despliegue no exige deshacerla (ADR-031). Sin filas, el
-- sistema usa los valores originales.
CREATE TABLE "Ajuste" (
    "clave" VARCHAR(40) NOT NULL,
    "valor" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedPorId" UUID,

    CONSTRAINT "Ajuste_pkey" PRIMARY KEY ("clave")
);

ALTER TABLE "Ajuste" ADD CONSTRAINT "Ajuste_updatedPorId_fkey" FOREIGN KEY ("updatedPorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Solo las claves que el sistema conoce, y siempre un objeto JSON de tamaño acotado.
ALTER TABLE "Ajuste"
  ADD CONSTRAINT "Ajuste_clave_conocida" CHECK ("clave" IN (
    'empresa', 'cotizacion', 'clientes', 'seguridad', 'ia', 'importaciones',
    'correo.contrasena_creada', 'correo.enlace_recuperacion', 'correo.contrasena_cambiada',
    'correo.cotizacion', 'correo.alerta_gasto')),
  ADD CONSTRAINT "Ajuste_valor_objeto" CHECK (jsonb_typeof("valor") = 'object'),
  ADD CONSTRAINT "Ajuste_valor_tamano" CHECK (octet_length("valor"::text) <= 20000);
