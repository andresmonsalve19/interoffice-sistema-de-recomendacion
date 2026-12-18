# 02 · Arquitectura

## 1. Stack
| Capa | Tecnología | Razón |
|---|---|---|
| Monorepo | **pnpm + Turborepo** | Un solo repo de GitHub, apps separadas y tipos compartidos. |
| App cliente (`apps/web`) | **Next.js (App Router) + Tailwind + shadcn/ui** | Chat con streaming, SSR y buen rendimiento móvil. |
| App admin (`apps/admin`) | **Next.js separada** | El código del admin nunca se sirve al público; despliegue y acceso independientes. |
| API (`apps/api`) | **NestJS sobre Fastify** | Módulos, guards, validación y throttling; estructura clara para trabajar con varios agentes. |
| Worker (`apps/worker`) | Node + **pg-boss** | Correos, PDF, importaciones, embeddings y evaluaciones, sin Redis. Las importaciones de Excel usan solo los lectores aislados de `@interoffice/importacion` (`leerClientesAislado`, `leerListaPreciosAislado`, `leerStockAislado`: hilo con tiempo y memoria limitados, que necesita `dist/aislado/hilo.js`), en el contenedor `worker-importaciones` (`dist/importaciones.js`), con límite de memoria, sin salida a internet y aparte de los correos ([ADR-004](adr/004-importacion-de-excel.md), [ADR-009](adr/009-importacion-masiva.md), [docs/03 §9 y §14](03-seguridad.md)). El gasto real de la IA lo lee `worker-costos` (`dist/costos.js`), con su propio rol de la BD, su red con PostgreSQL y sin internet salvo por `salida-costos` (`dist/salida-costos.js`), un proxy que solo deja pasar a los proveedores ([ADR-046](adr/046-gasto-real-de-los-proveedores.md), [ADR-047](adr/047-conexion-del-gasto-real-desde-el-panel.md)). Cada día a las 5:00 el worker lee la lista pública de precios de los modelos (LiteLLM, en GitHub) y la guarda en `PrecioReferencia`: solo sugiere precios en el panel ([ADR-048](adr/048-precios-de-referencia-y-modelo-con-buscador.md)). |
| IA (`packages/ai`) | **Vercel AI SDK** (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`) | Una interfaz para los 3 proveedores; herramientas y streaming. |
| Base de datos | **PostgreSQL 16 + pgvector** | Datos relacionales y búsqueda semántica en el mismo motor. |
| ORM (`packages/db`) | **Prisma** | Migraciones versionadas y tipos. |
| Validación (`packages/shared`) | **Zod** | Los mismos esquemas en frontend, API e importadores. |
| Excel | **exceljs** 4.4.0 (`packages/importacion`) | Leer el formato actual (celdas combinadas) y generar plantillas. Sin mantenimiento activo. `xlsx.load` lee el ZIP con JSZip: por eso cada archivo se revisa, se descomprime con topes y se rearma antes de abrirlo ([docs/03 §9](03-seguridad.md)). Los atributos se revisan con **saxes** 5.0.1, el mismo parser que usa exceljs, fijado como dependencia directa. Se fuerza `unzipper` 0.12.5, que solo usa el lector por *streaming* (no se usa). Si aparece una vulnerabilidad alta sin parche, se evalúa un lector propio con saxes y dejar exceljs solo para las plantillas. |
| PDF | **@react-pdf/renderer** | Cotización. |
| Correo | **Resend o Brevo** (API) + Mailpit en desarrollo | OTP y cotizaciones; SPF, DKIM y DMARC. |
| Imágenes | Volumen del VPS + **sharp** (recodificar a WebP) | Barato; se puede migrar a R2. |
| Borde | **Cloudflare** (DNS, proxy, WAF, Turnstile, Access) + **Caddy** | TLS automático y protección gratuita. |
| CI/CD | **GitHub Actions → GHCR → SSH** | Hacer merge a `main` despliega. |
| Observabilidad | **pino** (logs JSON), **Sentry**, **Uptime Kuma** | — |

## 2. Diagrama
```
                    ┌──────────────── Cloudflare (DNS · WAF · Turnstile) ────────────────┐
 Cliente ──HTTPS──▶ │ asesor.<dominio>                       <panel-no-obvio>.<dominio>  │ ◀── Admin
                    │                                        + Cloudflare Access (SSO/OTP)│
                    └───────────────┬──────────────────────────────────┬─────────────────┘
                                    ▼                                  ▼
 VPS Hostinger KVM 2 ┌──────────────────────── Caddy (TLS, headers) ─────────────────────┐
 (Docker Compose)    │                                                                  │
                     │  web (Next.js)      admin (Next.js)        api (NestJS/Fastify)   │
                     │      │                  │   /api/*  ─────────▶  │                 │
                     │      └──── /api/* ──────┴─────────────────────▶ │                 │
                     │                                                 ├─▶ LLM (OpenAI / │
                     │                                                 │   Anthropic /    │
                     │  worker (pg-boss) ◀───── jobs ──────────────────┤   Gemini)        │
                     │      │  PDF · correo · import · embeddings · evals                 │
                     │      ▼                                          ▼                  │
                     │  postgres + pgvector (red interna, sin puerto público)            │
                     │  volumen /data/uploads (imágenes)   uptime-kuma                   │
                     └──────────────────────────────────────────────────────────────────┘
                                    │ backup diario cifrado (restic) ──▶ Backblaze B2 / R2
```
- La API escucha **solo en la red interna** de Docker; Caddy enruta `/api/*` de cada dominio.
- El admin usa un **prefijo de API distinto** (`/admin-api/*`) con su propio guard y cookie.

## 3. Estructura del repositorio
```
/
├─ apps/
│  ├─ web/            # cliente: identificación, chat, cotización
│  ├─ admin/          # panel admin
│  ├─ api/            # NestJS: módulos auth-admin, clients, catalog, pricing, stock, import, chat, quotes, ai-admin, audit
│  └─ worker/         # jobs: email, pdf, import, embeddings, eval, optimizer
├─ packages/
│  ├─ db/             # schema.prisma, migraciones, seed (lee context/data)
│  ├─ shared/         # esquemas Zod, tipos, utilidades (DV NIT, dinero COP)
│  ├─ importacion/    # lectura y validación de los Excel del admin (listas, clientes)
│  └─ ai/             # gateway de proveedores, agentes, herramientas, prompts, evals
├─ infra/
│  ├─ docker-compose.yml / docker-compose.dev.yml
│  ├─ Caddyfile
│  └─ scripts/        # backup, restore, hardening
├─ context/           # memoria del proyecto (no se despliega)
├─ docs/
└─ .github/workflows/ # ci.yml, deploy.yml
```

## 4. Modelo de datos (Prisma, resumen)
> Fuente de verdad: [`packages/db/prisma/schema.prisma`](../packages/db/prisma/schema.prisma) ([ADR-003](adr/003-modelo-de-datos-y-migraciones.md)). Diferencias con este resumen:
> - `Product.familia` + `atributos` reemplazan a `ProductOption`;
> - `Product.activo` reemplaza al estado `INACTIVO`;
> - `PriceList` tiene `numero` y `requiereOtp` y no tiene `ivaIncluido`;
> - las sesiones usan `tokenHash` (y `mfaVerificadaAt` / `otpVerificadoAt`);
> - `Client.tipo` es `PERSONA_NATURAL | EMPRESA`, con el origen `SEED` y `habeasDataVersion`;
> - cotizaciones e importaciones guardan copias para trazabilidad.
> Los embeddings van en `ProductEmbedding` (tarea 2.6, [ADR-005](adr/005-embeddings-del-catalogo.md)).

```
// Seguridad
AdminUser(id, email, nombre, passwordHash, totpSecretEnc, recoveryCodesHash[], failedAttempts, lockedUntil, activo)
AdminSession(id, adminId, createdAt, lastSeenAt, expiresAt, ip, userAgent, reauthAt)
AuditLog(id, actorId, accion, entidad, entidadId, antes Json, despues Json, ip, createdAt)

// Clientes
Client(id, tipo[NATURAL|JURIDICA], tipoDoc[CC|NIT|CE], documento, dv, nombre, email, priceListId, origen[IMPORT|REGISTRO|ADMIN], habeasDataAt, esPrueba)
  @@unique([tipoDoc, documento])
OtpCode(id, clientId, codeHash, expiresAt, attempts, usedAt)
ClientSession(id, clientId?, priceListId, createdAt, expiresAt, ipHash)

// Catálogo
Category(id, slug, nombre, orden)
Product(id, codigo?, referencia, nombre, alias[], tipo[SILLA|PARTE|KIT|TAPIZADO|ADICIONAL], categoryId,
        descripcion, atributos Json {mecanismo, brazos, base, rodachina, columna, material, espaldar, ...},
        estado[DISPONIBLE|AGOTADO|PROXIMAMENTE|NO_APLICA|INACTIVO], disponibleDesde?, stock Int?, esPrueba)
  // codigo NO es único (hay duplicados en la fuente); se indexa
ProductEmbedding(productId, modelo, hashTexto, vector vector(1536))   // ADR-005: OpenAI text-embedding-3-small
ProductImage(id, productId, path, alt, orden)
ProductOption(id, productId, grupo[MECANISMO|BRAZO], valor, varianteProductId?)
ProductCompatibility(id, parteId, productoId, fuente, verificado)
ProductBundle(id, clave, nombre)  BundleItem(bundleId, productId)

// Precios e inventario
PriceList(id, nombre, descripcion, esDefault, vigencia, ivaIncluido=false)
PriceListItem(id, priceListId, productId?, bundleId?, precio Int)   // COP sin IVA
StockMovement(id, productId, delta, motivo, actorId, importJobId?, createdAt)

// Conversación y cotización
Conversation(id, clientSessionId, estado, createdAt, resumen, puntaje?)
Message(id, conversationId, rol, contenido, toolCalls Json, tokensIn, tokensOut)
Recommendation(id, conversationId, productId, motivo, aceptada?)
Quote(id, numero, conversationId, clientId?, subtotal, iva, total, pdfPath, enviadaA[], createdAt)
QuoteItem(id, quoteId, productId?, bundleId?, cantidad, precioUnit, descripcion)
Feedback(id, conversationId, messageId?, valor[UP|DOWN], comentario)

// IA
AIProviderConfig(id, proveedor[OPENAI|ANTHROPIC|GOOGLE], apiKeyEnc, last4, activo, createdBy)
AgentConfig(id, agente, proveedor, modelo, temperatura, promptVersionId, maxTokens)
PromptVersion(id, agente, version, contenido, estado[BORRADOR|PROPUESTA|ACTIVA|ARCHIVADA|DESCARTADA], autor[HUMANO|OPTIMIZADOR], evalRunId?)
ImprovementProposal(id, tipo[PROMPT|REGLA|FAQ|EJEMPLO], agente?, promptVersionId?, basePromptVersionId?, diff, justificacion, evidencia Json, estado, revisadoPor, revisadoAt)
EvalCase(id, nombre, conversacion Json, esperado Json, tags[])
EvalRun(id, promptVersionId, resultados Json, puntaje, createdAt)
UsageEvent(id, agente, proveedor, modelo, tokensIn, tokensOut, costoUsd, conversationId?, createdAt)
ModelPricing(proveedor, modelo, usdPorMTokIn, usdPorMTokOut, vigenteDesde)
BudgetConfig(topeMensualUsd, alertaPct, accionAlTope[DEGRADAR|BLOQUEAR])

// Importación
ImportJob(id, tipo[CLIENTES|LISTA|PRODUCTOS|STOCK], archivoPath, modo[SIMULACION|UPSERT|REEMPLAZO], estado, preview Json, errores Json, resultado Json, actorId)
```

## 5. API (resumen)
**Cliente (`/api`)**: límites de intentos, Turnstile y origen de la web en la identificación ([ADR-010](adr/010-identificacion-del-cliente.md), [docs/03 §15](03-seguridad.md)).
| Método | Ruta | Descripción |
|---|---|---|
| ✅ POST | `/cliente/identificar` | `{tipoDoc, documento, dv?, turnstile}` → `{estado: ACCESO \| CODIGO_ENVIADO(correo enmascarado) \| NO_REGISTRADO}`, con un tiempo mínimo de respuesta |
| ✅ POST | `/cliente/registro` | Alta con correo y autorización de datos → sesión con la lista por defecto |
| ✅ POST | `/cliente/codigo/verificar` | Código → sesión nueva con la lista del cliente |
| ✅ POST | `/cliente/codigo/reenviar` | Otro código (1 por minuto y 5 por hora) |
| ✅ POST/GET | `/cliente/salir`, `/cliente/sesion` | Cierra la sesión / dice su estado |
| POST | `/chat` | Mensaje → streaming (SSE) con texto y bloques estructurados (tarjetas) |
| GET/POST/DELETE | `/cart/items` | Carrito de cotización |
| POST | `/quotes` | Genera el PDF y lo envía por correo |
| POST | `/feedback` | 👍/👎 |

**Admin (`/admin-api`)**: sesión, CSRF, reautenticación en acciones sensibles y auditoría; un solo rol con acceso completo ([ADR-007](adr/007-autorizacion-del-admin.md)).
- ✅ `auth/*` (login, totp, recuperacion, sesion, reautenticar, logout), `cuenta` y `auditoria` (3.2 y 3.3)
- ✅ `categorias`, `productos` (`:id/inventario`, `:id/movimientos`, `:id/imagenes`), `paquetes`, `listas` (`:id/precios`, `:id/productos/:productoId`, `:id/paquetes/:paqueteId`) y `clientes` (3.4, [ADR-008](adr/008-crud-del-admin-e-imagenes.md))
- ✅ `importaciones` (subir, listar, detalle, aplicar, cancelar) y `importaciones/plantillas/:tipo` (3.5, [ADR-009](adr/009-importacion-masiva.md))
- `ai/providers`, `ai/agents`, `ai/prompts`, `ai/proposals`, `ai/evals`, `ai/usage/stream` (SSE)
- `conversations`, `quotes`, `audit`

## 6. Flujo de recomendación
```
Cliente ─▶ /chat ─▶ Asesor (orquestador)
                     ├─ ¿falta información? → pregunta (uso, piso, horas, ajustes, brazos, material, cantidad, ciudad)
                     ├─ buscar_productos(filtros + texto) → candidatos (SQL + pgvector)
                     ├─ disponibilidad(ids) → descarta AGOTADO y marca PROXIMAMENTE
                     ├─ ¿repuesto o reparación? → Experto en repuestos → compatibilidad_partes
                     ├─ politicas(tema) → Guardián (garantía, advertencias, condiciones)
                     └─ respuesta: recomendación principal + alternativa + complementos + justificación
                            └─ tarjetas = {productId} → el FRONT pide el precio a la API (precio_para_cliente con la lista de la sesión)
Cliente "agregar" ─▶ Cotizador: valida stock y paquetes → carrito → /quotes → PDF + correo
Después ─▶ Evaluador (job) → puntaje → Optimizador (semanal) → propuesta → Admin aprueba
```
**Regla clave:** el modelo de IA **nunca escribe precios**. Las tarjetas y la cotización los obtienen del servidor con la lista atada a la sesión.

## 7. Entornos
| Entorno | Dónde | Datos |
|---|---|---|
| Desarrollo | Docker Compose local + Mailpit | Seed ficticio |
| Staging (opcional) | Mismo VPS, otro compose project y subdominio | Ficticio |
| Producción | VPS KVM 2 | Ficticio hasta la fase 9; luego real |

## 8. Decisiones de arquitectura (ADR)
Registradas en [`docs/adr/`](adr/README.md):
- ✅ [ADR-001](adr/001-stack-tecnologico.md): stack y versiones. Incluye monorepo TypeScript, NestJS frente a las rutas API de Next y pg-boss en lugar de Redis/BullMQ.
- ✅ [ADR-002](adr/002-estructura-monorepo-y-convenciones.md): estructura del monorepo, rutas `/api` y `/healthz`, calidad y contenedores.
- ✅ [ADR-003](adr/003-modelo-de-datos-y-migraciones.md): Prisma 7, convenciones del modelo, CHECK y permisos en la migración, y quién migra.
- ✅ [ADR-004](adr/004-importacion-de-excel.md): importación de Excel con revisión estricta antes de exceljs, lo que se ve es lo que se importa, análisis aislado y proceso propio para las importaciones.
- ✅ [ADR-005](adr/005-embeddings-del-catalogo.md): embeddings del catálogo con OpenAI en una tabla aparte.
- ✅ [ADR-006](adr/006-autenticacion-del-admin.md): autenticación del admin con sesiones en la BD y TOTP propio.
- ✅ [ADR-007](adr/007-autorizacion-del-admin.md): un solo rol en el admin, token CSRF derivado de la sesión, reautenticación de 5 min y auditoría con lista permitida.
- ✅ [ADR-008](adr/008-crud-del-admin-e-imagenes.md): CRUD del admin (desactivar, borrar o suprimir) e imágenes en un volumen local, recodificadas con sharp.
- ✅ [ADR-009](adr/009-importacion-masiva.md): importación masiva con un job por paso, vista previa con huella del plan y el contenedor `worker-importaciones`.
- 🟡 [ADR-016](adr/016-gateway-de-ia.md) (propuesta): gateway multiproveedor con el Vercel AI SDK, respaldo por agente, reintentos propios y uso medido con `ModelPricing`.
- 🟡 [ADR-017](adr/017-herramientas-del-asesor.md) (propuesta): herramientas del asesor con la sesión atada en el servidor, precios fuera del modelo, búsqueda híbrida y carrito por sesión.
