-- Gasto real de la IA leído de las cuentas de los proveedores (ADR-046).
CREATE TABLE "CostoProveedor" (
    "proveedor" "ProveedorIA" NOT NULL,
    "dia" DATE NOT NULL,
    "servicio" VARCHAR(200) NOT NULL DEFAULT '',
    "monto" DECIMAL(18,6) NOT NULL,
    "moneda" VARCHAR(3) NOT NULL,
    "leidoAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostoProveedor_pkey" PRIMARY KEY ("proveedor","dia","servicio","moneda")
);

CREATE INDEX "CostoProveedor_dia_idx" ON "CostoProveedor"("dia");

CREATE TABLE "LecturaCosto" (
    "proveedor" "ProveedorIA" NOT NULL,
    "leidoAt" TIMESTAMP(3),
    "cubreDesde" DATE,
    "datosHasta" DATE,
    "errorAt" TIMESTAMP(3),
    "error" VARCHAR(80),

    CONSTRAINT "LecturaCosto_pkey" PRIMARY KEY ("proveedor")
);

-- La moneda es un código ISO de tres letras en mayúsculas.
ALTER TABLE "CostoProveedor" ADD CONSTRAINT "CostoProveedor_moneda" CHECK ("moneda" ~ '^[A-Z]{3}$');

