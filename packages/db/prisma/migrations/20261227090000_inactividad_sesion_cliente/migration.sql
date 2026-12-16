-- Sesión del cliente con tiempo de inactividad (context/12 B91): sin uso por 30 minutos ya no
-- sirve. Solo agrega una columna con valor por defecto: la versión anterior la ignora, así que
-- revertir el despliegue no exige deshacer esta migración (ADR-031). Las sesiones abiertas
-- cuentan su inactividad desde que se aplica.
ALTER TABLE "ClientSession" ADD COLUMN "ultimoUsoAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
