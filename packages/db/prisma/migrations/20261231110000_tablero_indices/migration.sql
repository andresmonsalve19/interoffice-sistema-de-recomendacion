-- Tablero del Inicio (etapa 9, ADR-044): índices para las consultas por fecha de las sesiones
-- y las recomendaciones. El de `clientId` de la sesión pasa a (`clientId`, `ultimoUsoAt`): sirve
-- igual para buscar por cliente y además para «No vuelven».

-- DropIndex
DROP INDEX "ClientSession_clientId_idx";

-- CreateIndex
CREATE INDEX "ClientSession_clientId_ultimoUsoAt_idx" ON "ClientSession"("clientId", "ultimoUsoAt");

-- CreateIndex
CREATE INDEX "ClientSession_createdAt_idx" ON "ClientSession"("createdAt");

-- CreateIndex
CREATE INDEX "ClientSession_ultimoUsoAt_idx" ON "ClientSession"("ultimoUsoAt");

-- CreateIndex
CREATE INDEX "Recommendation_createdAt_idx" ON "Recommendation"("createdAt");
