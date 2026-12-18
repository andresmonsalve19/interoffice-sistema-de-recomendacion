-- Precios de referencia de los modelos, leídos cada día de la lista pública de LiteLLM, y los
-- sugeridos que el admin descartó (ADR-048). Solo sugieren: el gasto sigue con "ModelPricing".
CREATE TYPE "TipoModeloReferencia" AS ENUM ('CHAT', 'EMBEDDINGS');

CREATE TABLE "PrecioReferencia" (
    "proveedor" "ProveedorIA" NOT NULL,
    "modelo" VARCHAR(100) NOT NULL,
    "tipo" "TipoModeloReferencia" NOT NULL,
    "usdPorMTokIn" DECIMAL(12,6) NOT NULL,
    "usdPorMTokOut" DECIMAL(12,6) NOT NULL,
    "usdPorMTokCacheLectura" DECIMAL(12,6),
    "usdPorMTokCacheEscritura" DECIMAL(12,6),
    "leidoAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrecioReferencia_pkey" PRIMARY KEY ("proveedor","modelo")
);

CREATE TABLE "PrecioDescartado" (
    "proveedor" "ProveedorIA" NOT NULL,
    "modelo" VARCHAR(100) NOT NULL,
    "huella" VARCHAR(200) NOT NULL,
    "descartadoAt" TIMESTAMP(3) NOT NULL,
    "descartadoPorId" UUID,

    CONSTRAINT "PrecioDescartado_pkey" PRIMARY KEY ("proveedor","modelo")
);

-- Precios sin negativos, como los de "ModelPricing".
ALTER TABLE "PrecioReferencia" ADD CONSTRAINT "PrecioReferencia_no_negativos" CHECK (
  "usdPorMTokIn" >= 0 AND "usdPorMTokOut" >= 0
  AND ("usdPorMTokCacheLectura" IS NULL OR "usdPorMTokCacheLectura" >= 0)
  AND ("usdPorMTokCacheEscritura" IS NULL OR "usdPorMTokCacheEscritura" >= 0)
);
