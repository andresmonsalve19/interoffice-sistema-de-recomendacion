-- AlterTable
ALTER TABLE "AdminUser" ADD COLUMN     "totpUltimoPaso" INTEGER;

-- ═════════════════════════════════════════════════════════════════════════════
-- Agregado a mano (tarea 3.2): reglas que Prisma no expresa. Si se agregan o renombran,
-- actualizar scripts/db/verificar-permisos.sh.
-- ═════════════════════════════════════════════════════════════════════════════
ALTER TABLE "AdminUser"
  ADD CONSTRAINT "AdminUser_intentos_no_negativos" CHECK ("failedAttempts" >= 0),
  -- Un TOTP activo siempre tiene secreto (no se puede "activar" un TOTP vacío).
  ADD CONSTRAINT "AdminUser_totp_activo_con_secreto"
    CHECK ("totpActivadoAt" IS NULL OR "totpSecretEnc" IS NOT NULL),
  ADD CONSTRAINT "AdminUser_totp_paso_no_negativo"
    CHECK ("totpUltimoPaso" IS NULL OR "totpUltimoPaso" >= 0);
