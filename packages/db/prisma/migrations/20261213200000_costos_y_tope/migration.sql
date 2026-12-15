-- Costos y tope de presupuesto (tarea 5.5, ADR-020).

-- Tokens de la caché del proveedor: se cobran a otro precio.
ALTER TABLE "UsageEvent" ADD COLUMN "tokensCacheLectura" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "tokensCacheEscritura" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "UsageEvent"
  ADD CONSTRAINT "UsageEvent_cache_valida"
  CHECK ("tokensCacheLectura" >= 0 AND "tokensCacheEscritura" >= 0
    AND "tokensCacheLectura" + "tokensCacheEscritura" <= "tokensIn");

ALTER TABLE "ModelPricing" ADD COLUMN "usdPorMTokCacheLectura" DECIMAL(12,6),
ADD COLUMN "usdPorMTokCacheEscritura" DECIMAL(12,6);

ALTER TABLE "ModelPricing"
  ADD CONSTRAINT "ModelPricing_cache_no_negativa"
  CHECK (("usdPorMTokCacheLectura" IS NULL OR "usdPorMTokCacheLectura" >= 0)
    AND ("usdPorMTokCacheEscritura" IS NULL OR "usdPorMTokCacheEscritura" >= 0));

-- El modelo económico al tope: los dos o ninguno.
ALTER TABLE "BudgetConfig" ADD COLUMN "modeloEconomico" TEXT,
ADD COLUMN "proveedorEconomico" "ProveedorIA";

ALTER TABLE "BudgetConfig"
  ADD CONSTRAINT "BudgetConfig_economico_completo"
  CHECK (("proveedorEconomico" IS NULL) = ("modeloEconomico" IS NULL));
