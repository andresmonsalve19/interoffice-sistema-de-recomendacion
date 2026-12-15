-- Carrito de cotización por sesión (tarea 5.2, ADR-017): lo llena la herramienta agregar_a_cotizacion.
-- Sin precios: se leen de la lista de la sesión al mostrarlo y al cotizar.
-- CreateTable
CREATE TABLE "CartItem" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "productId" UUID,
    "bundleId" UUID,
    "cantidad" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CartItem_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "CartItem_productId_idx" ON "CartItem"("productId");
-- CreateIndex
CREATE INDEX "CartItem_bundleId_idx" ON "CartItem"("bundleId");
-- CreateIndex
CREATE UNIQUE INDEX "CartItem_sessionId_productId_key" ON "CartItem"("sessionId", "productId");
-- CreateIndex
CREATE UNIQUE INDEX "CartItem_sessionId_bundleId_key" ON "CartItem"("sessionId", "bundleId");
-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ClientSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "CartItem" ADD CONSTRAINT "CartItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ProductBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Producto o paquete, uno solo.
ALTER TABLE "CartItem"
  ADD CONSTRAINT "CartItem_producto_o_paquete"
  CHECK (("productId" IS NULL) <> ("bundleId" IS NULL));

-- Cantidad entre 1 y 9999 (cero borra la línea en la herramienta).
ALTER TABLE "CartItem"
  ADD CONSTRAINT "CartItem_cantidad_rango"
  CHECK ("cantidad" BETWEEN 1 AND 9999);
