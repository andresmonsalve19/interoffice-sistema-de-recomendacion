-- CreateTable
CREATE TABLE "RateLimitHit" (
    "id" UUID NOT NULL,
    "clave" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RateLimitHit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RateLimitHit_clave_createdAt_idx" ON "RateLimitHit"("clave", "createdAt");

-- CreateIndex
CREATE INDEX "RateLimitHit_createdAt_idx" ON "RateLimitHit"("createdAt");

-- ADR-010: una sesión con el código verificado es de un cliente.
ALTER TABLE "ClientSession"
  ADD CONSTRAINT "ClientSession_otp_con_cliente"
    CHECK ("otpVerificadoAt" IS NULL OR "clientId" IS NOT NULL);
