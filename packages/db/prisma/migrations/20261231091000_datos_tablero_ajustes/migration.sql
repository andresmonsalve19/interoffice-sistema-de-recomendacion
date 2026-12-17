-- Ajustes de la revisión de la etapa 8 (ADR-043), antes de publicar la 0.21.

-- El valor del carrito en pesos enteros, como los montos de la cotización (CLAUDE.md regla 5).
ALTER TABLE "ContactClick"
  ALTER COLUMN "valorCarrito" SET DATA TYPE BIGINT USING round("valorCarrito")::bigint;

-- Índices en las claves foráneas: borrar una conversación o un producto no recorre la tabla, y el
-- tablero agrupa por producto.
CREATE INDEX "CartEvent_productId_idx" ON "CartEvent"("productId");
CREATE INDEX "CartEvent_bundleId_idx" ON "CartEvent"("bundleId");
CREATE INDEX "ContactClick_conversationId_idx" ON "ContactClick"("conversationId");
