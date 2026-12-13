-- Tarea 7.5 (ADR-029): memoria de casos exitosos del asesor, con su vector (pgvector).
-- CreateEnum
CREATE TYPE "EstadoCaso" AS ENUM ('ACTIVO', 'RETIRADO');

-- CreateTable
CREATE TABLE "SuccessCase" (
    "id" UUID NOT NULL,
    "agente" "AgenteIA" NOT NULL DEFAULT 'ASESOR',
    "conversationId" UUID,
    "consulta" TEXT NOT NULL,
    "respuesta" TEXT NOT NULL,
    "estado" "EstadoCaso" NOT NULL DEFAULT 'ACTIVO',
    "creadoPorId" UUID,
    "retiradoPorId" UUID,
    "retiradoAt" TIMESTAMP(3),
    "modelo" TEXT NOT NULL,
    "vector" vector(1536),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuccessCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SuccessCase_agente_estado_idx" ON "SuccessCase"("agente", "estado");

-- CreateIndex
CREATE INDEX "SuccessCase_conversationId_idx" ON "SuccessCase"("conversationId");

-- CreateIndex
CREATE INDEX "SuccessCase_creadoPorId_idx" ON "SuccessCase"("creadoPorId");

-- CreateIndex
CREATE INDEX "SuccessCase_retiradoPorId_idx" ON "SuccessCase"("retiradoPorId");

-- AddForeignKey
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_creadoPorId_fkey" FOREIGN KEY ("creadoPorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_retiradoPorId_fkey" FOREIGN KEY ("retiradoPorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Un caso activo siempre tiene su vector (lo escribe la API en la misma transacción), y el
-- retiro lleva su fecha. Los topes de largo son los de la API: el texto va al proveedor.
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_activo_con_vector"
  CHECK ("estado" <> 'ACTIVO' OR "vector" IS NOT NULL);
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_retiro_con_fecha"
  CHECK (("estado" = 'RETIRADO') = ("retiradoAt" IS NOT NULL));
ALTER TABLE "SuccessCase" ADD CONSTRAINT "SuccessCase_largos"
  CHECK (char_length("consulta") BETWEEN 1 AND 600 AND char_length("respuesta") BETWEEN 1 AND 1500);
