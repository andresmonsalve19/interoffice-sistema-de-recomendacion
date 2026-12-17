-- Datos nuevos para el tablero del Inicio (docs/11 etapa 8, ADR-043). Tablas nuevas: la versión
-- anterior no las lee y revertir el despliegue no exige deshacerlas (ADR-031). Lo que toca a un
-- cliente se borra a los 90 días (con su conversación o por su fecha, en la retención nocturna);
-- las visitas y el cupo del correo son contadores sin datos de nadie.

-- CreateEnum
CREATE TYPE "TipoEventoCarrito" AS ENUM ('AGREGAR', 'QUITAR', 'CANTIDAD');

-- CreateEnum
CREATE TYPE "OrigenEventoCarrito" AS ENUM ('CLIENTE', 'ASESOR');

-- CreateTable
CREATE TABLE "CartEvent" (
    "id" UUID NOT NULL,
    "conversationId" UUID,
    "clientId" UUID,
    "productId" UUID,
    "bundleId" UUID,
    "tipo" "TipoEventoCarrito" NOT NULL,
    "origen" "OrigenEventoCarrito" NOT NULL,
    "cantidadAntes" SMALLINT NOT NULL,
    "cantidadDespues" SMALLINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CartEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactClick" (
    "id" UUID NOT NULL,
    "clientId" UUID,
    "conversationId" UUID,
    "valorCarrito" DECIMAL(14,2) NOT NULL,
    "lineasCarrito" SMALLINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactClick_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchMiss" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "texto" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchMiss_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyVisit" (
    "dia" DATE NOT NULL,
    "visitas" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "DailyVisit_pkey" PRIMARY KEY ("dia")
);

-- CreateTable
CREATE TABLE "EmailQuota" (
    "dia" DATE NOT NULL,
    "restantes" INTEGER NOT NULL,
    "cupo" INTEGER NOT NULL,
    "leidoAt" TIMESTAMP(3) NOT NULL,
    "avisadoAt" TIMESTAMP(3),

    CONSTRAINT "EmailQuota_pkey" PRIMARY KEY ("dia")
);

-- CreateIndex
CREATE INDEX "CartEvent_createdAt_idx" ON "CartEvent"("createdAt");

-- CreateIndex
CREATE INDEX "CartEvent_conversationId_idx" ON "CartEvent"("conversationId");

-- CreateIndex
CREATE INDEX "CartEvent_clientId_idx" ON "CartEvent"("clientId");

-- CreateIndex
CREATE INDEX "ContactClick_createdAt_idx" ON "ContactClick"("createdAt");

-- CreateIndex
CREATE INDEX "ContactClick_clientId_idx" ON "ContactClick"("clientId");

-- CreateIndex
CREATE INDEX "SearchMiss_createdAt_idx" ON "SearchMiss"("createdAt");

-- CreateIndex
CREATE INDEX "SearchMiss_conversationId_idx" ON "SearchMiss"("conversationId");

-- AddForeignKey
ALTER TABLE "CartEvent" ADD CONSTRAINT "CartEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartEvent" ADD CONSTRAINT "CartEvent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartEvent" ADD CONSTRAINT "CartEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CartEvent" ADD CONSTRAINT "CartEvent_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ProductBundle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactClick" ADD CONSTRAINT "ContactClick_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactClick" ADD CONSTRAINT "ContactClick_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchMiss" ADD CONSTRAINT "SearchMiss_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reglas de los datos (scripts/db/verificar-permisos.sh las exige).
ALTER TABLE "CartEvent"
  -- A lo sumo uno de los dos: un producto o un paquete (los dos nulos si se borró el artículo).
  ADD CONSTRAINT "CartEvent_un_articulo" CHECK (num_nonnulls("productId", "bundleId") <= 1),
  ADD CONSTRAINT "CartEvent_cantidades" CHECK (
    "cantidadAntes" BETWEEN 0 AND 9999 AND "cantidadDespues" BETWEEN 0 AND 9999),
  ADD CONSTRAINT "CartEvent_tipo_coherente" CHECK (
    ("tipo" = 'AGREGAR' AND "cantidadAntes" = 0 AND "cantidadDespues" > 0) OR
    ("tipo" = 'QUITAR' AND "cantidadAntes" > 0 AND "cantidadDespues" = 0) OR
    ("tipo" = 'CANTIDAD' AND "cantidadAntes" > 0 AND "cantidadDespues" > 0
      AND "cantidadAntes" <> "cantidadDespues"));

ALTER TABLE "ContactClick"
  ADD CONSTRAINT "ContactClick_valor_no_negativo" CHECK ("valorCarrito" >= 0),
  ADD CONSTRAINT "ContactClick_lineas_rango" CHECK ("lineasCarrito" BETWEEN 0 AND 100);

ALTER TABLE "SearchMiss"
  ADD CONSTRAINT "SearchMiss_texto_no_vacio" CHECK (length(btrim("texto")) > 0);

ALTER TABLE "DailyVisit"
  ADD CONSTRAINT "DailyVisit_visitas_no_negativas" CHECK ("visitas" >= 0);

ALTER TABLE "EmailQuota"
  ADD CONSTRAINT "EmailQuota_valores" CHECK ("restantes" >= 0 AND "cupo" > 0);
