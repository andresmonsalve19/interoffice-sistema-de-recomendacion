-- Contraseña del cliente (context/12 B88, ADR-036): el documento solo ya no basta para entrar.
-- Hash argon2id en formato PHC; nunca la contraseña. La tabla OtpCode y `requiereOtp` quedan
-- hasta la fase de contracción (context/12 B89).
ALTER TABLE "Client" ADD COLUMN "contrasenaHash" TEXT;
ALTER TABLE "Client" ADD COLUMN "contrasenaAt" TIMESTAMP(3);

-- Las dos van juntas: hay contraseña con su fecha, o ninguna de las dos.
ALTER TABLE "Client" ADD CONSTRAINT "Client_contrasena_con_fecha"
  CHECK (("contrasenaHash" IS NULL) = ("contrasenaAt" IS NULL));
