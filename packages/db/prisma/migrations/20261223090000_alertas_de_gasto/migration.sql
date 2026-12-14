-- Tarea 8.5 (ADR-034): umbrales de alerta del gasto ya alcanzados, uno por mes, porcentaje y
-- tope: si el admin cambia el tope a mitad de mes, los umbrales del tope nuevo avisan otra vez.
-- CreateTable
CREATE TABLE "BudgetAlert" (
    "id" UUID NOT NULL,
    "mes" TEXT NOT NULL,
    "pct" SMALLINT NOT NULL,
    "gastoUsd" DECIMAL(12,6) NOT NULL,
    "topeUsd" DECIMAL(12,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enviadaAt" TIMESTAMP(3),

    CONSTRAINT "BudgetAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BudgetAlert_mes_pct_topeUsd_key" ON "BudgetAlert"("mes", "pct", "topeUsd");


-- El mes es el de Colombia en `AAAA-MM`; el umbral, el de la configuración (1 a 100 %) o 200,
-- el techo con `DEGRADAR` (TECHO_DEGRADAR veces el tope), donde la IA se detiene.
ALTER TABLE "BudgetAlert" ADD CONSTRAINT "BudgetAlert_mes_formato"
  CHECK ("mes" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "BudgetAlert" ADD CONSTRAINT "BudgetAlert_pct_rango"
  CHECK ("pct" BETWEEN 1 AND 100 OR "pct" = 200);
