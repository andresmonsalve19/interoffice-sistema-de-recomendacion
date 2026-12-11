-- CreateEnum
CREATE TYPE "RolAdmin" AS ENUM ('SUPERADMIN', 'COMERCIAL', 'LECTOR');

-- CreateEnum
CREATE TYPE "TipoCliente" AS ENUM ('PERSONA_NATURAL', 'EMPRESA');

-- CreateEnum
CREATE TYPE "TipoDocumento" AS ENUM ('CC', 'NIT', 'CE');

-- CreateEnum
CREATE TYPE "OrigenCliente" AS ENUM ('IMPORTACION', 'REGISTRO', 'ADMIN', 'SEED');

-- CreateEnum
CREATE TYPE "TipoProducto" AS ENUM ('SILLA', 'PARTE', 'KIT', 'TAPIZADO', 'ADICIONAL');

-- CreateEnum
CREATE TYPE "EstadoProducto" AS ENUM ('DISPONIBLE', 'AGOTADO', 'PROXIMAMENTE', 'NO_APLICA', 'INACTIVO');

-- CreateEnum
CREATE TYPE "GrupoOpcion" AS ENUM ('MECANISMO', 'BRAZO');

-- CreateEnum
CREATE TYPE "EstadoConversacion" AS ENUM ('ACTIVA', 'CERRADA', 'ESCALADA');

-- CreateEnum
CREATE TYPE "RolMensaje" AS ENUM ('USUARIO', 'ASISTENTE', 'HERRAMIENTA', 'SISTEMA');

-- CreateEnum
CREATE TYPE "ValorFeedback" AS ENUM ('UP', 'DOWN');

-- CreateEnum
CREATE TYPE "ProveedorIA" AS ENUM ('OPENAI', 'ANTHROPIC', 'GOOGLE');

-- CreateEnum
CREATE TYPE "AgenteIA" AS ENUM ('ASESOR', 'REPUESTOS', 'COTIZADOR', 'GUARDIAN', 'EVALUADOR', 'OPTIMIZADOR');

-- CreateEnum
CREATE TYPE "EstadoPrompt" AS ENUM ('BORRADOR', 'PROPUESTA', 'ACTIVA', 'ARCHIVADA');

-- CreateEnum
CREATE TYPE "AutorPrompt" AS ENUM ('HUMANO', 'OPTIMIZADOR');

-- CreateEnum
CREATE TYPE "TipoPropuesta" AS ENUM ('PROMPT', 'REGLA', 'FAQ', 'EJEMPLO');

-- CreateEnum
CREATE TYPE "EstadoPropuesta" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA');

-- CreateEnum
CREATE TYPE "AccionTope" AS ENUM ('DEGRADAR', 'BLOQUEAR');

-- CreateEnum
CREATE TYPE "TipoImportacion" AS ENUM ('CLIENTES', 'LISTA', 'PRODUCTOS', 'STOCK');

-- CreateEnum
CREATE TYPE "ModoImportacion" AS ENUM ('SIMULACION', 'UPSERT', 'REEMPLAZO');

-- CreateEnum
CREATE TYPE "EstadoImportacion" AS ENUM ('PENDIENTE', 'VALIDANDO', 'VISTA_PREVIA', 'APLICANDO', 'COMPLETADA', 'FALLIDA', 'CANCELADA');

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "rol" "RolAdmin" NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "totpSecretEnc" BYTEA,
    "totpActivadoAt" TIMESTAMP(3),
    "recoveryCodesHash" TEXT[],
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "ultimoLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminSession" (
    "id" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "reauthAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "ip" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL,

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "accion" TEXT NOT NULL,
    "entidad" TEXT NOT NULL,
    "entidadId" TEXT,
    "antes" JSONB,
    "despues" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Client" (
    "id" UUID NOT NULL,
    "tipo" "TipoCliente" NOT NULL,
    "tipoDoc" "TipoDocumento" NOT NULL,
    "documento" TEXT NOT NULL,
    "dv" SMALLINT,
    "nombre" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "priceListId" UUID NOT NULL,
    "origen" "OrigenCliente" NOT NULL,
    "habeasDataAt" TIMESTAMP(3),
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OtpCode" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientSession" (
    "id" UUID NOT NULL,
    "clientId" UUID,
    "priceListId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "ipHash" TEXT NOT NULL,

    CONSTRAINT "ClientSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" UUID NOT NULL,
    "codigo" TEXT,
    "referencia" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "alias" TEXT[],
    "tipo" "TipoProducto" NOT NULL,
    "categoryId" UUID NOT NULL,
    "descripcion" TEXT NOT NULL,
    "atributos" JSONB NOT NULL DEFAULT '{}',
    "estado" "EstadoProducto" NOT NULL,
    "stock" INTEGER,
    "disponibleDesde" DATE,
    "notaStock" TEXT,
    "filaOrigen" INTEGER,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductImage" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductOption" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "grupo" "GrupoOpcion" NOT NULL,
    "valor" TEXT NOT NULL,
    "varianteProductId" UUID,

    CONSTRAINT "ProductOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCompatibility" (
    "id" UUID NOT NULL,
    "parteId" UUID NOT NULL,
    "productoId" UUID NOT NULL,
    "fuente" TEXT NOT NULL,
    "verificado" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ProductCompatibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductBundle" (
    "id" UUID NOT NULL,
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ProductBundle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BundleItem" (
    "bundleId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BundleItem_pkey" PRIMARY KEY ("bundleId","productId")
);

-- CreateTable
CREATE TABLE "PriceList" (
    "id" UUID NOT NULL,
    "numero" SMALLINT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "esDefault" BOOLEAN NOT NULL DEFAULT false,
    "vigencia" TEXT,
    "ivaIncluido" BOOLEAN NOT NULL DEFAULT false,
    "requiereOtp" BOOLEAN NOT NULL DEFAULT false,
    "esPrueba" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceListItem" (
    "id" UUID NOT NULL,
    "priceListId" UUID NOT NULL,
    "productId" UUID,
    "bundleId" UUID,
    "precio" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceListItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "delta" INTEGER NOT NULL,
    "motivo" TEXT NOT NULL,
    "actorId" UUID,
    "importJobId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "clientSessionId" UUID NOT NULL,
    "estado" "EstadoConversacion" NOT NULL DEFAULT 'ACTIVA',
    "resumen" TEXT,
    "puntaje" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "rol" "RolMensaje" NOT NULL,
    "contenido" TEXT NOT NULL,
    "toolCalls" JSONB,
    "tokensIn" INTEGER NOT NULL DEFAULT 0,
    "tokensOut" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "motivo" TEXT NOT NULL,
    "aceptada" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quote" (
    "id" UUID NOT NULL,
    "numero" SERIAL NOT NULL,
    "conversationId" UUID,
    "clientId" UUID,
    "priceListNumero" SMALLINT NOT NULL,
    "subtotal" BIGINT NOT NULL,
    "iva" BIGINT NOT NULL,
    "total" BIGINT NOT NULL,
    "pdfPath" TEXT,
    "enviadaA" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuoteItem" (
    "id" UUID NOT NULL,
    "quoteId" UUID NOT NULL,
    "productId" UUID,
    "bundleId" UUID,
    "cantidad" INTEGER NOT NULL,
    "precioUnit" INTEGER NOT NULL,
    "descripcion" TEXT NOT NULL,

    CONSTRAINT "QuoteItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Feedback" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "messageId" UUID,
    "valor" "ValorFeedback" NOT NULL,
    "comentario" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIProviderConfig" (
    "id" UUID NOT NULL,
    "proveedor" "ProveedorIA" NOT NULL,
    "apiKeyEnc" BYTEA NOT NULL,
    "keyVersion" SMALLINT NOT NULL DEFAULT 1,
    "last4" VARCHAR(4) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AIProviderConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentConfig" (
    "id" UUID NOT NULL,
    "agente" "AgenteIA" NOT NULL,
    "proveedor" "ProveedorIA" NOT NULL,
    "modelo" TEXT NOT NULL,
    "temperatura" DECIMAL(3,2) NOT NULL DEFAULT 0.3,
    "maxTokens" INTEGER NOT NULL,
    "promptVersionId" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AgentConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromptVersion" (
    "id" UUID NOT NULL,
    "agente" "AgenteIA" NOT NULL,
    "version" INTEGER NOT NULL,
    "contenido" TEXT NOT NULL,
    "estado" "EstadoPrompt" NOT NULL DEFAULT 'BORRADOR',
    "autor" "AutorPrompt" NOT NULL,
    "evalRunId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromptVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImprovementProposal" (
    "id" UUID NOT NULL,
    "tipo" "TipoPropuesta" NOT NULL,
    "diff" TEXT NOT NULL,
    "justificacion" TEXT NOT NULL,
    "evidencia" JSONB NOT NULL,
    "estado" "EstadoPropuesta" NOT NULL DEFAULT 'PENDIENTE',
    "revisadoPorId" UUID,
    "revisadoAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImprovementProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvalCase" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "conversacion" JSONB NOT NULL,
    "esperado" JSONB NOT NULL,
    "tags" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EvalCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvalRun" (
    "id" UUID NOT NULL,
    "promptVersionId" UUID NOT NULL,
    "resultados" JSONB NOT NULL,
    "puntaje" DECIMAL(5,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvalRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageEvent" (
    "id" UUID NOT NULL,
    "agente" "AgenteIA" NOT NULL,
    "proveedor" "ProveedorIA" NOT NULL,
    "modelo" TEXT NOT NULL,
    "tokensIn" INTEGER NOT NULL,
    "tokensOut" INTEGER NOT NULL,
    "costoUsd" DECIMAL(12,6) NOT NULL,
    "conversationId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelPricing" (
    "id" UUID NOT NULL,
    "proveedor" "ProveedorIA" NOT NULL,
    "modelo" TEXT NOT NULL,
    "usdPorMTokIn" DECIMAL(12,6) NOT NULL,
    "usdPorMTokOut" DECIMAL(12,6) NOT NULL,
    "vigenteDesde" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModelPricing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BudgetConfig" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "topeMensualUsd" DECIMAL(12,2) NOT NULL,
    "alertasPct" INTEGER[],
    "accionAlTope" "AccionTope" NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BudgetConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" UUID NOT NULL,
    "tipo" "TipoImportacion" NOT NULL,
    "archivoPath" TEXT NOT NULL,
    "nombreOriginal" TEXT NOT NULL,
    "modo" "ModoImportacion" NOT NULL,
    "estado" "EstadoImportacion" NOT NULL DEFAULT 'PENDIENTE',
    "preview" JSONB,
    "errores" JSONB,
    "resultado" JSONB,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AdminSession_tokenHash_key" ON "AdminSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AdminSession_adminId_idx" ON "AdminSession"("adminId");

-- CreateIndex
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AuditLog_entidad_entidadId_idx" ON "AuditLog"("entidad", "entidadId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "Client_priceListId_idx" ON "Client"("priceListId");

-- CreateIndex
CREATE UNIQUE INDEX "Client_tipoDoc_documento_key" ON "Client"("tipoDoc", "documento");

-- CreateIndex
CREATE INDEX "OtpCode_clientId_createdAt_idx" ON "OtpCode"("clientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ClientSession_tokenHash_key" ON "ClientSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ClientSession_clientId_idx" ON "ClientSession"("clientId");

-- CreateIndex
CREATE INDEX "ClientSession_expiresAt_idx" ON "ClientSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Category_slug_key" ON "Category"("slug");

-- CreateIndex
CREATE INDEX "Product_codigo_idx" ON "Product"("codigo");

-- CreateIndex
CREATE INDEX "Product_referencia_idx" ON "Product"("referencia");

-- CreateIndex
CREATE INDEX "Product_categoryId_idx" ON "Product"("categoryId");

-- CreateIndex
CREATE INDEX "Product_tipo_estado_idx" ON "Product"("tipo", "estado");

-- CreateIndex
CREATE INDEX "ProductImage_productId_orden_idx" ON "ProductImage"("productId", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "ProductOption_productId_grupo_valor_key" ON "ProductOption"("productId", "grupo", "valor");

-- CreateIndex
CREATE INDEX "ProductCompatibility_productoId_idx" ON "ProductCompatibility"("productoId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCompatibility_parteId_productoId_key" ON "ProductCompatibility"("parteId", "productoId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductBundle_clave_key" ON "ProductBundle"("clave");

-- CreateIndex
CREATE INDEX "BundleItem_productId_idx" ON "BundleItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceList_numero_key" ON "PriceList"("numero");

-- CreateIndex
CREATE UNIQUE INDEX "PriceList_unica_por_defecto" ON "PriceList"("esDefault") WHERE ("esDefault");

-- CreateIndex
CREATE INDEX "PriceListItem_productId_idx" ON "PriceListItem"("productId");

-- CreateIndex
CREATE INDEX "PriceListItem_bundleId_idx" ON "PriceListItem"("bundleId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListItem_priceListId_productId_key" ON "PriceListItem"("priceListId", "productId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListItem_priceListId_bundleId_key" ON "PriceListItem"("priceListId", "bundleId");

-- CreateIndex
CREATE INDEX "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "Conversation_clientSessionId_idx" ON "Conversation"("clientSessionId");

-- CreateIndex
CREATE INDEX "Conversation_createdAt_idx" ON "Conversation"("createdAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Recommendation_conversationId_idx" ON "Recommendation"("conversationId");

-- CreateIndex
CREATE INDEX "Recommendation_productId_idx" ON "Recommendation"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "Quote_numero_key" ON "Quote"("numero");

-- CreateIndex
CREATE INDEX "Quote_clientId_idx" ON "Quote"("clientId");

-- CreateIndex
CREATE INDEX "Quote_createdAt_idx" ON "Quote"("createdAt");

-- CreateIndex
CREATE INDEX "QuoteItem_quoteId_idx" ON "QuoteItem"("quoteId");

-- CreateIndex
CREATE INDEX "Feedback_conversationId_idx" ON "Feedback"("conversationId");

-- CreateIndex
CREATE INDEX "AIProviderConfig_proveedor_activo_idx" ON "AIProviderConfig"("proveedor", "activo");

-- CreateIndex
CREATE UNIQUE INDEX "AgentConfig_agente_key" ON "AgentConfig"("agente");

-- CreateIndex
CREATE UNIQUE INDEX "PromptVersion_agente_version_key" ON "PromptVersion"("agente", "version");

-- CreateIndex
CREATE UNIQUE INDEX "PromptVersion_una_activa_por_agente" ON "PromptVersion"("agente") WHERE (estado = 'ACTIVA');

-- CreateIndex
CREATE INDEX "ImprovementProposal_estado_createdAt_idx" ON "ImprovementProposal"("estado", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EvalCase_nombre_key" ON "EvalCase"("nombre");

-- CreateIndex
CREATE INDEX "EvalRun_promptVersionId_idx" ON "EvalRun"("promptVersionId");

-- CreateIndex
CREATE INDEX "UsageEvent_createdAt_idx" ON "UsageEvent"("createdAt");

-- CreateIndex
CREATE INDEX "UsageEvent_agente_createdAt_idx" ON "UsageEvent"("agente", "createdAt");

-- CreateIndex
CREATE INDEX "UsageEvent_conversationId_idx" ON "UsageEvent"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ModelPricing_proveedor_modelo_vigenteDesde_key" ON "ModelPricing"("proveedor", "modelo", "vigenteDesde");

-- CreateIndex
CREATE INDEX "ImportJob_estado_createdAt_idx" ON "ImportJob"("estado", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Client" ADD CONSTRAINT "Client_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OtpCode" ADD CONSTRAINT "OtpCode_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientSession" ADD CONSTRAINT "ClientSession_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientSession" ADD CONSTRAINT "ClientSession_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductImage" ADD CONSTRAINT "ProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOption" ADD CONSTRAINT "ProductOption_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductOption" ADD CONSTRAINT "ProductOption_varianteProductId_fkey" FOREIGN KEY ("varianteProductId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCompatibility" ADD CONSTRAINT "ProductCompatibility_parteId_fkey" FOREIGN KEY ("parteId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCompatibility" ADD CONSTRAINT "ProductCompatibility_productoId_fkey" FOREIGN KEY ("productoId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ProductBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BundleItem" ADD CONSTRAINT "BundleItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListItem" ADD CONSTRAINT "PriceListItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ProductBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_importJobId_fkey" FOREIGN KEY ("importJobId") REFERENCES "ImportJob"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_clientSessionId_fkey" FOREIGN KEY ("clientSessionId") REFERENCES "ClientSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ProductBundle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Feedback" ADD CONSTRAINT "Feedback_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Feedback" ADD CONSTRAINT "Feedback_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIProviderConfig" ADD CONSTRAINT "AIProviderConfig_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentConfig" ADD CONSTRAINT "AgentConfig_promptVersionId_fkey" FOREIGN KEY ("promptVersionId") REFERENCES "PromptVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PromptVersion" ADD CONSTRAINT "PromptVersion_evalRunId_fkey" FOREIGN KEY ("evalRunId") REFERENCES "EvalRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImprovementProposal" ADD CONSTRAINT "ImprovementProposal_revisadoPorId_fkey" FOREIGN KEY ("revisadoPorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvalRun" ADD CONSTRAINT "EvalRun_promptVersionId_fkey" FOREIGN KEY ("promptVersionId") REFERENCES "PromptVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- Agregado a mano: reglas que Prisma no expresa en el esquema.
-- ═════════════════════════════════════════════════════════════════════════════

-- Integridad de datos (CHECK). Prisma no las gestiona ni las borra en migraciones futuras.
ALTER TABLE "Client"
  ADD CONSTRAINT "Client_documento_solo_digitos" CHECK ("documento" ~ '^[0-9]{3,15}$'),
  ADD CONSTRAINT "Client_dv_solo_nit" CHECK (("tipoDoc" = 'NIT') = ("dv" IS NOT NULL)),
  ADD CONSTRAINT "Client_dv_rango" CHECK ("dv" IS NULL OR "dv" BETWEEN 0 AND 9),
  ADD CONSTRAINT "Client_email_minusculas" CHECK ("email" = lower("email"));

ALTER TABLE "OtpCode"
  ADD CONSTRAINT "OtpCode_intentos" CHECK ("attempts" >= 0);

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_stock_no_negativo" CHECK ("stock" IS NULL OR "stock" >= 0);

ALTER TABLE "PriceList"
  ADD CONSTRAINT "PriceList_numero_positivo" CHECK ("numero" > 0);

-- Cada precio es de un producto O de un paquete, y siempre mayor que cero.
ALTER TABLE "PriceListItem"
  ADD CONSTRAINT "PriceListItem_producto_o_paquete" CHECK (num_nonnulls("productId", "bundleId") = 1),
  ADD CONSTRAINT "PriceListItem_precio_positivo" CHECK ("precio" > 0);

ALTER TABLE "Quote"
  ADD CONSTRAINT "Quote_montos_no_negativos" CHECK ("subtotal" >= 0 AND "iva" >= 0),
  ADD CONSTRAINT "Quote_total_cuadra" CHECK ("total" = "subtotal" + "iva");

-- Si se borra el producto o paquete, el ítem conserva la descripción y el precio copiados.
ALTER TABLE "QuoteItem"
  ADD CONSTRAINT "QuoteItem_cantidad_positiva" CHECK ("cantidad" > 0),
  ADD CONSTRAINT "QuoteItem_precio_positivo" CHECK ("precioUnit" > 0),
  ADD CONSTRAINT "QuoteItem_producto_o_paquete" CHECK (num_nonnulls("productId", "bundleId") <= 1);

ALTER TABLE "AIProviderConfig"
  ADD CONSTRAINT "AIProviderConfig_last4" CHECK (char_length("last4") BETWEEN 1 AND 4);

ALTER TABLE "AgentConfig"
  ADD CONSTRAINT "AgentConfig_temperatura" CHECK ("temperatura" BETWEEN 0 AND 2),
  ADD CONSTRAINT "AgentConfig_max_tokens" CHECK ("maxTokens" > 0);

ALTER TABLE "PromptVersion"
  ADD CONSTRAINT "PromptVersion_version_positiva" CHECK ("version" > 0);

ALTER TABLE "UsageEvent"
  ADD CONSTRAINT "UsageEvent_no_negativos" CHECK ("tokensIn" >= 0 AND "tokensOut" >= 0 AND "costoUsd" >= 0);

ALTER TABLE "ModelPricing"
  ADD CONSTRAINT "ModelPricing_no_negativos" CHECK ("usdPorMTokIn" >= 0 AND "usdPorMTokOut" >= 0);

ALTER TABLE "BudgetConfig"
  ADD CONSTRAINT "BudgetConfig_fila_unica" CHECK ("id" = 1),
  ADD CONSTRAINT "BudgetConfig_tope_no_negativo" CHECK ("topeMensualUsd" >= 0);

-- Permisos (docs/03 §5). 02-roles.sh da DML por defecto al rol de la aplicación sobre todo lo
-- que crea el dueño; aquí se recorta. Se revoca a todo rol distinto del dueño (el que migra),
-- sin depender del nombre del rol de la aplicación.
DO $$
DECLARE
  r record;
BEGIN
  -- AuditLog es de solo inserción.
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = 'AuditLog' AND grantee <> current_user
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public."AuditLog" FROM %I', r.grantee);
  END LOOP;

  -- El historial de migraciones solo lo toca el dueño.
  FOR r IN
    SELECT DISTINCT grantee FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name = '_prisma_migrations' AND grantee <> current_user
  LOOP
    EXECUTE format('REVOKE ALL ON public."_prisma_migrations" FROM %I', r.grantee);
  END LOOP;
END
$$;
