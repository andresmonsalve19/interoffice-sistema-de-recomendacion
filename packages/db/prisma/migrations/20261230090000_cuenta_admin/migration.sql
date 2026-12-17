-- Mi cuenta del panel (docs/11 etapa 7): cambio de correo con código al correo nuevo y cambio
-- de app autenticadora, los dos pendientes hasta confirmarse. Solo agrega columnas nulas (o con
-- valor por defecto): la versión anterior las ignora y revertir el despliegue no exige deshacer
-- esta migración (ADR-031). Del código se guarda su SHA-256, nunca el código.
ALTER TABLE "AdminUser"
  ADD COLUMN "correoNuevo" TEXT,
  ADD COLUMN "correoNuevoCodigo" TEXT,
  ADD COLUMN "correoNuevoVence" TIMESTAMP(3),
  ADD COLUMN "correoNuevoFallos" SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN "totpNuevoEnc" BYTEA,
  ADD COLUMN "totpNuevoKeyVersion" SMALLINT,
  ADD COLUMN "totpNuevoVence" TIMESTAMP(3);

-- Cada pendiente va completo o no va; el correo en minúsculas como el de entrar.
ALTER TABLE "AdminUser"
  ADD CONSTRAINT "AdminUser_correo_nuevo_completo" CHECK (
    ("correoNuevo" IS NULL) = ("correoNuevoCodigo" IS NULL)
    AND ("correoNuevo" IS NULL) = ("correoNuevoVence" IS NULL)),
  ADD CONSTRAINT "AdminUser_correo_nuevo_minusculas" CHECK ("correoNuevo" = lower("correoNuevo")),
  ADD CONSTRAINT "AdminUser_correo_nuevo_codigo" CHECK ("correoNuevoCodigo" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "AdminUser_correo_nuevo_fallos" CHECK ("correoNuevoFallos" >= 0),
  ADD CONSTRAINT "AdminUser_totp_nuevo_completo" CHECK (
    ("totpNuevoEnc" IS NULL) = ("totpNuevoKeyVersion" IS NULL)
    AND ("totpNuevoEnc" IS NULL) = ("totpNuevoVence" IS NULL));
