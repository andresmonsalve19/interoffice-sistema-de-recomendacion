-- Copia de cada cotización al correo de comercial que fija el admin (context/12 B4, ADR-023).
CREATE TABLE "SalesConfig" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "correoCopiaCotiza" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalesConfig_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SalesConfig_fila_unica" CHECK ("id" = 1)
);

ALTER TABLE "Quote" ADD COLUMN "copiaA" TEXT;
