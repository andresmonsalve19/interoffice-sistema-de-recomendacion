-- Tarea 2.6 (ADR-005): embeddings de los productos para la búsqueda semántica.
-- La extensión ya la crea infra/postgres/init en Docker; aquí queda para cualquier otra base
-- (CI, restauraciones). Requiere un rol que pueda crearla: lo corre el rol dueño.
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateTable
CREATE TABLE "ProductEmbedding" (
    "productId" UUID NOT NULL,
    "modelo" TEXT NOT NULL,
    "hashTexto" TEXT NOT NULL,
    "vector" vector(1536) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductEmbedding_pkey" PRIMARY KEY ("productId")
);

-- AddForeignKey
ALTER TABLE "ProductEmbedding" ADD CONSTRAINT "ProductEmbedding_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lo que Prisma no expresa: el hash es un SHA-256 en hexadecimal y el modelo dice proveedor y
-- nombre ("openai:text-embedding-3-small"). Las dimensiones las fija el tipo vector(1536), y
-- pgvector rechaza NaN e infinitos.
ALTER TABLE "ProductEmbedding"
  ADD CONSTRAINT "ProductEmbedding_hash_sha256" CHECK ("hashTexto" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ProductEmbedding_modelo_con_proveedor" CHECK ("modelo" ~ '^[a-z]+:[A-Za-z0-9._-]+$');
