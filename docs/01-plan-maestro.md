# 01 · Plan maestro

> Proyecto: **Asesor IA de Comercializadora Interoffice**. La memoria del negocio está en [`context/`](../context/README.md) y los requerimientos en [`context/10`](../context/10-requerimientos-sistema.md).
> Estado: **Fase 0 completada.** **Fase 1:** tareas 1.1–1.4 y 1.6 completas; la 1.5 (cuentas) depende del usuario. **Fase 2:** 2.1–2.5 completas (falta la plantilla de productos, context/12 B14).

## 1. Visión
Un asesor comercial con IA, disponible 24/7, que reemplace el ir y venir de catálogos por WhatsApp (20–30 consultas diarias). El asesor:
- hace las preguntas correctas;
- recomienda sillas, partes, kits y tapizados del catálogo real;
- muestra el precio de la lista del cliente (1 o 2, según su NIT o cédula);
- envía la cotización por correo.

El administrador controla catálogo, precios, clientes, inventario, la IA y su costo, con seguridad alta.

## 2. Alcance
| Incluido (v1) | Futuro |
|---|---|
| App cliente: identificación, registro, OTP para lista 2, chat asesor, tarjetas de producto, carrito, cotización PDF por correo | Botón y bot de WhatsApp |
| App admin: CRUD completo, importación por Excel, inventario, gestión de IA, gasto en vivo, auditoría | Estado de pedidos |
| IA multiagente agnóstica de proveedor (OpenAI, Anthropic, Gemini) | Aprendizaje con historial de pedidos |
| Bucle de mejora: los agentes proponen y el admin aprueba | Pagos en línea |
| Despliegue en Hostinger VPS KVM 2 con CI/CD desde GitHub | Migración del WordPress |

**MVP demostrable = fases 1 a 6.** Las fases 7 a 9 completan la v1.

> ⚠️ En la reunión se mencionó un **SLA de 20 días** ([context/12 B7](../context/12-pendientes-y-preguntas.md)). El alcance pedido es mayor. Hay que acordar con el usuario si los 20 días aplican al MVP.

## 3. Cómo se trabaja cada tarea
1. **Planear:** `arquitecto-planificador` divide la tarea y la valida contra `context/`.
2. **Implementar:** el agente dueño implementa en cortes pequeños y verificables (skill `agent-skills:incremental-implementation`), con pruebas primero cuando hay lógica (`agent-skills:test-driven-development`).
3. **Revisar (obligatorio antes de integrar):**
   - siempre `revisor-codigo` (o `agent-skills:code-reviewer`);
   - si hay UI: `revisor-ui` + `agent-skills:accessibility-auditor`;
   - si toca autenticación, datos, secretos, IA o infraestructura: `auditor-seguridad` (o `agent-skills:security-auditor`);
   - si cambia un flujo de usuario: `qa-e2e`.
4. **Integrar:** merge `--no-ff` (o PR) a `dev` con CI en verde (lint, typecheck, tests y build). `main` solo recibe releases autorizados por el dueño ([docs/08](08-flujo-git-y-versionado.md)).
5. **Dudas:** van a `context/12-pendientes-y-preguntas.md` y se consultan al usuario. **No se inventan datos.**

### Definición de terminado (DoD)
- Cumple los criterios de aceptación de la tarea.
- Tests en verde y CI en verde.
- Revisiones obligatorias aprobadas, sin hallazgos críticos abiertos.
- Sin secretos en el código, con los `.env.example` actualizados.
- Documentación actualizada (`docs/` y ADR si hubo una decisión de arquitectura).

## 4. Fases y tareas

### Fase 0 · Planeación y contexto ✅
| Tarea | Resultado |
|---|---|
| 0.1 Extraer el contexto de la reunión, el catálogo, las listas y los clientes | `context/01–13` |
| 0.2 Extraer las 87 imágenes del catálogo y verificarlas | `context/catalogo/` |
| 0.3 Generar datos ficticios (NIT con DV, cédulas, correos, stock) | `context/data/*.csv` |
| 0.4 Plan, arquitectura, seguridad, agentes y despliegue | `docs/01–07` |
| 0.5 Agentes de desarrollo y `CLAUDE.md` | `.claude/agents/`, `CLAUDE.md` |

### Fase 1 · Fundaciones
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 1.1 Repo privado en GitHub; monorepo pnpm + Turborepo (`apps/web`, `apps/admin`, `apps/api`, `apps/worker`, `packages/db`, `packages/shared`, `packages/ai`, `infra/`) | `pnpm i && pnpm build` funciona desde cero | devops-hostinger |
| ✅ 1.2 TypeScript estricto, ESLint, Prettier, Vitest; lint-staged en el hook `pre-commit` de `.githooks/` (sin Husky: ver ADR-002) | `pnpm lint typecheck test` en verde | arquitecto-planificador |
| ✅ 1.3 CI en GitHub Actions (lint, typecheck, test, build) + Dependabot + escaneo de secretos | El PR muestra los checks | devops-hostinger |
| ✅ 1.4 Docker Compose de desarrollo: Postgres + pgvector, Mailpit, API, web, admin y worker | `docker compose up` levanta todo y hay un healthcheck en verde | devops-hostinger |
| ⏳ 1.5 Checklist de cuentas ([07](07-checklist-cuentas-y-requisitos.md)): dominio, Cloudflare, VPS, correo y clave de IA | Cuentas creadas por el usuario | usuario + devops |
| ✅ 1.6 ADR-001 stack y ADR-002 estructura | Archivos en `docs/adr/` | arquitecto-planificador |

### Fase 2 · Datos
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 2.1 Esquema Prisma ([02 §4](02-arquitectura.md)) y migraciones | Migración inicial aplicada y revisada | backend-api |
| ✅ 2.2 Seed ficticio desde `context/data/*.csv` + imágenes + atributos del catálogo + mapeo [13](../context/13-mapeo-catalogo-lista.md) | 156 ítems, 87 productos con imagen, 65 clientes y 2 listas; todo marcado `esPrueba` | datos-importacion |
| ✅ 2.3 Parser del **Excel actual de Interoffice** (listas 1 y 2, celdas combinadas → paquetes, encabezado "RFERENCIA") | Con los 2 Excel de `assets/` produce exactamente `listas-precios.csv` | datos-importacion |
| ✅ 2.4 Parser del Excel de clientes y **plantillas descargables** (clientes, listas y stock; productos espera context/12 B14) | Pruebas con archivos válidos, inválidos y duplicados | datos-importacion |
| ✅ 2.5 Validaciones que faltan: lector de la plantilla de stock (estado ↔ stock de context/09, fecha DISPONIBLE DESDE, repetidos) y cruce del stock con los productos. Ya están en 2.3–2.4: DV del NIT, precios > 0, (código, referencia) repetido = **error** (ADR-003) y código repetido con otra referencia = aviso | Pruebas unitarias; el stock ficticio de `context/data` se lee y cruza sin errores | datos-importacion |
| ✅ 2.6 Embeddings de productos (pgvector) para búsqueda semántica, con OpenAI `text-embedding-3-small` ([ADR-005](adr/005-embeddings-del-catalogo.md)): tabla `ProductEmbedding`, recálculo por hash y comando `embeddings` del worker | "silla para cajero con apoyo de pies" devuelve DC-* (`embeddings aceptacion`): con la clave real, los 10 primeros son sillas DC-* (2026-12-11) | ingeniero-ia |
| ✅ 2.7 Mantenimiento de `packages/importacion` (revisión de la 2.4): partir `xlsx/archivo.ts` (zip, xml, estilos, textos, hoja), una sola conversión de columnas, `TextDecoder` estricto y una configuración de saxes compartida; `showZeros="0"` (Excel oculta los ceros que se importan); `claveProducto` sin colisiones con `|` en el código; el CSV de `listas:csv` por stdout sin caracteres de control; plantillas guardadas en Excel como prueba de regresión (context/12 B17) | Sin cambio de comportamiento: las pruebas actuales pasan; revisión de auditor-seguridad. Resultado (2026-12-11): las pruebas pasan y el CSV de las listas reales sale igual; los únicos cambios de comportamiento son los rechazos nuevos (`showZeros`, comentarios en el libro, hallazgo alto de la auditoría) y la salida del CSV. Las plantillas llenas esperan que el usuario las guarde en Excel (B17) | datos-importacion + auditor-seguridad |

### Fase 3 · API y seguridad del admin
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 3.1 NestJS (Fastify): módulos, validación con Zod, manejo de errores, logs estructurados, `/health` | — Resultado (2026-12-11): `apps/api/src/comun` con `ValidacionZod`, `ErrorApi` y `FiltroErrores` (formato único en español), logs JSON de pino con id propio y lista blanca de errores, solo JSON con tope de 64 KB y cabeceras de seguridad ([docs/03 §10](03-seguridad.md)); revisión de código y de seguridad atendidas | backend-api |
| ✅ 3.2 Autenticación del admin: Argon2id, TOTP obligatorio, códigos de recuperación, sesiones en servidor, bloqueo progresivo | — Resultado (2026-12-11): `/admin-api/auth/*` con sesión pendiente y completa, TOTP propio (RFC 6238), códigos de un solo uso, bloqueo con el intento reservado antes de verificar, guardia global y consola para crear y restablecer cuentas ([ADR-006](adr/006-autenticacion-del-admin.md), [docs/03 §11](03-seguridad.md)); pruebas de cada rama y de carreras contra PostgreSQL; revisión de código y de seguridad atendidas | backend-api + auditor-seguridad |
| ✅ 3.3 Autorización del admin: ~~RBAC (superadmin, comercial, lector)~~ un solo rol (decisión del usuario), CSRF, reautenticación en acciones sensibles, auditoría con antes y después | — Resultado (2026-12-11): sin roles (se quitaron `AdminUser.rol` y `RolAdmin`; cuentas solo por consola); CSRF con `Origin` del panel y token HMAC de la sesión; `POST /admin-api/auth/reautenticar` (5 min, rota la sesión, `@Reautenticacion()`); cambio de contraseña (pide la actual) y códigos nuevos en `/admin-api/cuenta`, que gastan la reautenticación; `AuditoriaService` con lista permitida y `GET /admin-api/auditoria`. Pruebas HTTP y con PostgreSQL; revisión de código y de seguridad ([ADR-007](adr/007-autorizacion-del-admin.md), [docs/03 §12](03-seguridad.md)) | backend-api |
| ✅ 3.4 CRUD de productos, imágenes (sharp), categorías, listas, ítems, clientes y stock | Pruebas e2e de la API — Resultado (2026-12-11): `/admin-api/categorias`, `productos` (inventario con movimientos e imágenes recodificadas a WebP), `paquetes` (CRUD completo), `listas` con sus precios y `clientes` (desactivar o suprimir); borrar y suprimir con reautenticación; decisiones de context/12 B21–B24. Pruebas de punta a punta con la app completa contra PostgreSQL en una transacción que se deshace ([ADR-008](adr/008-crud-del-admin-e-imagenes.md), [docs/03 §13](03-seguridad.md)). Falta el CRUD de compatibilidades (A17) | backend-api |
| ✅ 3.5 Importación masiva: subir → vista previa → simulación → aplicar (upsert o reemplazo) → reporte; como job en pg-boss | Archivo de 5.000 filas sin bloquear la API — Resultado (2026-12-11): `/admin-api/importaciones` sube el .xlsx sin leerlo y responde 202; el contenedor `worker-importaciones` (sin red de salida, con tope de memoria) analiza, guarda la vista previa con la huella del plan y aplica solo si nada cambió. Clientes (upsert o reemplazo), stock (upsert) y listas de precios (upsert o reemplazo, solo precios); productos espera B14. Revisión de código y de seguridad sin hallazgos bloqueantes; sus correcciones quedan en ADR-009 y docs/03 §14. Decisiones de context/12 B28–B31 ([ADR-009](adr/009-importacion-masiva.md), [docs/03 §14](03-seguridad.md)). Probado en Docker de punta a punta | backend-api + datos-importacion |
| ✅ 3.6 Identificación del cliente: documento → lista; registro; OTP por correo (6 dígitos, 10 min, 5 intentos); Turnstile; límite de intentos por IP y documento | Pruebas de enumeración y fuerza bruta — Resultado (2026-12-11): `/api/cliente` (identificar, registro, código, salir y sesión) con la lista atada a la sesión del servidor; la sesión que espera el código no tiene la lista 2 y verificarlo rota el token. Código con HMAC atado a su sesión, 5 intentos reservados en la BD y un solo uso; límites en PostgreSQL (`RateLimitHit`) por IP, documento y cliente; Turnstile que falla cerrado; correo por SMTP. Pruebas de enumeración y fuerza bruta contra la BD. Valores provisionales en context/12 B32 ([ADR-010](adr/010-identificacion-del-cliente.md), [docs/03 §15](03-seguridad.md)). El endurecimiento del login del admin pendiente de §11 va aparte | backend-api + auditor-seguridad |
| ✅ 3.7 Sesión del cliente ~~firmada~~ (token al azar con hash, sin firma: ADR-011) y atada a la lista **en el servidor** | Cambiar cookies o el body no cambia la lista — Resultado (2026-12-11): `GuardiaCliente` y `sesionValidada` revisan la sesión contra la BD en cada uso y cierran la incoherente; `POST /api/cliente/precios` toma la lista solo de la sesión, con esquema estricto. Pruebas contra PostgreSQL con cookie alterada, campos de más y cambios por fuera del CRUD ([ADR-011](adr/011-sesion-del-cliente-y-su-lista.md), [docs/03 §16](03-seguridad.md)); valores en context/12 B35 | auditor-seguridad |

### Fase 4 · Panel admin
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 4.1 App Next.js admin: login, TOTP, reautenticación, cambio de contraseña, layout y navegación; `/admin-api` en el mismo origen y token CSRF ([docs/03 §12](03-seguridad.md)) | Revisión de revisor-ui y accesibilidad — Resultado (2026-12-11): ingreso con Turnstile, enrolamiento con QR y códigos de recuperación, segundo paso con la app o un código, diálogo de reautenticación que repite la acción, Mi cuenta (contraseña, códigos nuevos, cerrar todas las sesiones) y marco con navegación. Token CSRF solo en memoria, avisos antes de que venza la sesión y CSP con nonce ([ADR-012](adr/012-frontend-del-panel-admin.md), [docs/03 §17](03-seguridad.md)); probado en el navegador, también la compilación de producción; valores en context/12 B36 y B37 | frontend-admin |
| ✅ 4.2 Tablas de productos, listas, clientes y stock (filtros, edición en línea, paginación) | Revisión de revisor-ui y revisor-codigo — Resultado (2026-12-12): listados con filtros y paginación, ficha de producto (catálogo, inventario y movimientos), listas con edición en línea de sus precios y ficha del cliente (edición, tope de códigos equivocados y supresión). La API suma ver y poner en cero el tope de códigos y el aviso de B33 ([docs/03 §18](03-seguridad.md)); decisiones en context/12 B38 | frontend-admin |
| ✅ 4.3 Asistente de importación Excel: plantilla, vista previa con errores por fila, confirmar y reporte | Flujo e2e con un archivo inválido y uno válido — Resultado (2026-12-12): listado de importaciones con filtros, nueva importación (tipo, lista, modo, plantilla y archivo revisado antes de subir), ficha que sigue el avance con errores por fila, avisos y cambios, aplicar con confirmación y reautenticación, descartar y reporte. Revisión de seguridad, código y UI corregida ([docs/03 §19](03-seguridad.md)); decisiones en context/12 B39. **La prueba e2e espera** la imagen Docker de la API reconstruida | frontend-admin + qa-e2e |
| ✅ 4.4 IA: proveedores y claves (solo últimos 4 caracteres), modelo por agente, prompts versionados | La clave nunca llega al navegador — Resultado (2026-12-12): la clave se cifra con la llave maestra y solo se ven sus últimos 4; al reemplazarla o quitarla se borra; modelo, temperatura y tope por agente; prompts por versión con borradores, activar (con reautenticación) y volver a una archivada; la auditoría guarda la huella del texto, no el texto. Revisión de seguridad, código y UI ([docs/03 §20](03-seguridad.md), [ADR-013](adr/013-configuracion-de-ia.md)); decisiones en context/12 B40 | frontend-admin + auditor-seguridad |
| ✅ 4.5 Tablero de gasto en vivo (SSE): hoy, mes, por agente y por conversación; tope y alertas | Se actualiza sin recargar — Resultado (2026-12-12): `/ia/gasto` muestra hoy, el mes, la proyección, el promedio por conversación, el gasto por agente, por modelo y las 10 conversaciones más costosas, en dólares y con el día de Colombia; un flujo SSE lo actualiza en unos 5 s sin recargar y sin mantener viva la sesión; el presupuesto mensual (tope, alertas y acción al tope) se guarda con reautenticación y el tablero muestra las alertas alcanzadas. Aplicar el tope queda para la 5.5 y los correos de alerta para la 8.5. Revisión de seguridad, código y UI ([docs/03 §21](03-seguridad.md), [ADR-014](adr/014-tablero-de-gasto-en-vivo.md)); decisiones en context/12 B41 | frontend-admin |
| ✅ 4.6 Conversaciones, cotizaciones, retroalimentación y auditoría | Resultado (2026-12-12): `/conversaciones`, `/cotizaciones` y `/retroalimentacion` listan con filtros por fecha (día de Colombia), estado, lista, calificación y cliente; el detalle de una conversación muestra la transcripción como texto plano, las recomendaciones, las cotizaciones, las calificaciones y el costo por agente; el de una cotización, sus ítems, el IVA y a quién se envió; `/auditoria` muestra cada registro con sus cambios, filtros y «Ver 50 más». Abrir una conversación o una cotización y cada página de retroalimentación queda en la auditoría, y suprimir un cliente anonimiza el texto de sus conversaciones. Revisión de seguridad, código y UI ([docs/03 §22](03-seguridad.md), [ADR-015](adr/015-conversaciones-y-auditoria-en-el-panel.md)); decisiones en context/12 B42 | frontend-admin |

### Fase 5 · Capa de IA
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 5.1 `packages/ai`: gateway con Vercel AI SDK (OpenAI, Anthropic, Google), selección por agente, reintentos y respaldo | Cambiar de proveedor desde el admin sin desplegar — Resultado (2026-12-12): el gateway lee el modelo, el respaldo y el prompt activo del agente en cada llamada, así que un cambio en el panel vale desde la siguiente sin reiniciar (lo comprueba una prueba contra la BD); reintenta 2 veces los errores pasajeros y luego pasa al modelo de respaldo, que se elige por agente en el panel con reautenticación; cada llamada queda en `UsageEvent` con el precio vigente de `ModelPricing`; el panel prueba el modelo de un agente con un mensaje fijo y dice quién respondió. Revisión de seguridad y código ([docs/03 §23](03-seguridad.md), [ADR-016](adr/016-gateway-de-ia.md)); decisiones en context/12 B43 | ingeniero-ia |
| ✅ 5.2 Herramientas: `buscar_productos`, `obtener_producto`, `precio_para_cliente`, `disponibilidad`, `compatibilidad_partes`, `politicas`, `agregar_a_cotizacion` | Ninguna herramienta acepta la lista como parámetro: sale de la sesión — Resultado (2026-12-13): los esquemas son estrictos y una prueba revisa que ninguna propiedad se llame como lista, precio, cliente, sesión, NIT o cédula; la API ata la sesión al crear las herramientas de cada conversación, y una prueba contra la BD muestra que el mismo producto vale distinto en una sesión de lista 1 y en una de lista 2 sin que el modelo vea el valor. La búsqueda mezcla palabras (códigos exactos primero) y significado (pgvector), y sigue solo por palabras sin la clave de OpenAI. Disponibilidad sin cantidades, compatibilidades solo verificadas, políticas literales y un carrito por sesión (`CartItem`) que rechaza lo agotado, lo que está por llegar y lo que no tiene precio en la lista. Revisión de seguridad y código ([docs/03 §24](03-seguridad.md), [ADR-017](adr/017-herramientas-del-asesor.md)); decisiones en context/12 B44 | ingeniero-ia + auditor-seguridad |
| ✅ 5.3 Agentes asesor, experto en repuestos, cotizador y guardián de políticas ([04](04-agentes-ia.md)) | Set dorado inicial de 30 casos ≥ 85% — Resultado (2026-12-13): el asesor delega en repuestos y en el cotizador, cada uno con su modelo y su prompt activo; chat del cliente con streaming, un turno a la vez por sesión y el turno guardado con sus herramientas; `store: false` en OpenAI. El set dorado tiene 30 casos con las trampas de docs/04 §6 y un calificador en código. Con gpt-5.4-mini (provisional) y el catálogo ficticio, las corridas dieron entre 83 % y 100 %; la guardada en `EvalRun`, 100 %. Revisión de seguridad y código ([docs/03 §25](03-seguridad.md), [ADR-018](adr/018-agentes-y-set-dorado.md)); decisiones en context/12 B46 y B47 | ingeniero-ia |
| ✅ 5.4 Guardarraíles: precios y stock solo desde datos estructurados, defensa contra prompt injection, límites de tokens y mensajes | Pruebas adversariales — Resultado (2026-12-13): guardián de la salida en código que cambia los precios escritos por el modelo, corta una fuga del prompt y suma la política literal a una promesa; al proveedor no van correos ni números largos del cliente; los intentos de inyección quedan en el log. Set dorado con 5 casos adversariales (35 en total): 91,43 %, 94,29 % y 94,29 % ([docs/03 §26](03-seguridad.md), [ADR-019](adr/019-guardarrailes-del-asesor.md)); decisiones en context/12 B49 | ingeniero-ia |
| ✅ 5.5 Medición: `UsageEvent` por llamada, tabla `ModelPricing` y tope de presupuesto que degrada o corta | El gasto coincide con el panel del proveedor (±5%) — Resultado (2026-12-13): cada llamada se mide con sus tokens de entrada, salida y caché, y los embeddings de las búsquedas del asesor también; los precios se registran en `/ia/precios` con reautenticación, solo hacia adelante, y el panel avisa los modelos en uso sin precio; al tope, el gateway detiene la IA o pasa todos los agentes al modelo económico del presupuesto, y el cliente lee que el asesor no está disponible con el contacto de comercial. El ±5 % queda por comprobar con los precios reales y el panel de cada proveedor ([docs/03 §27](03-seguridad.md), [ADR-020](adr/020-costos-y-tope-de-gasto.md)); decisiones en context/12 B50 | ingeniero-ia |

### Fase 6 · App cliente
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 6.1 Identificación, registro (con correo y Habeas Data) y pantalla OTP | Flujo e2e con lista 1, lista 2 y no registrado — Resultado (2026-12-13): la web pide la cédula o el NIT (con DV) y Turnstile; la lista 1 entra directo, la lista 2 recibe un código en el correo registrado (enmascarado en pantalla, otro código a los 60 s) y quien no está registrado se registra con nombre, correo y la autorización de datos (borrador, B5), sin que la web conozca la lista. Errores junto a cada campo, foco al paso y al primer error, móvil primero, CSP con nonce y salida de respaldo. El e2e de Playwright pasa las 4 rutas (lista 1 en celular, lista 2 con el código de Mailpit, no registrado y sin sesión); corre a mano, fuera de CI. Revisión de código, seguridad y UI ([docs/03 §28](03-seguridad.md), [ADR-021](adr/021-web-del-cliente.md)); decisiones en context/12 B52–B56 | frontend-cliente + qa-e2e |
| ✅ 6.2 Chat con streaming, tarjetas de producto, comparación y "ver otra opción" | Móvil primero; LCP < 2,5 s — Resultado (2026-12-13): `/asesor` es el chat, con la respuesta en vivo, lo que está haciendo el asesor y la opción de detenerla; las tarjetas son los productos que el asesor pasó por `precio_para_cliente`, con foto, estado, características y el precio de la lista de la sesión sin IVA y con IVA, pedidos a `POST /api/cliente/tarjetas`; comparación de hasta 3 en un diálogo con tabla y «ver otra opción». Con el build de producción en un celular emulado (red 4G lenta y CPU ×4), el LCP fue 0,8 s en la entrada y entre 0,8 y 1,4 s en `/asesor`. El e2e del chat en celular pasa con la respuesta de la IA simulada. Revisión de código, seguridad y UI ([docs/03 §29](03-seguridad.md), [ADR-022](adr/022-chat-del-cliente.md)); decisiones en context/12 B58–B60 | frontend-cliente + revisor-ui |
| ✅ 6.3 Carrito y cotización: subtotal, IVA 19%, total; PDF con condiciones comerciales; envío por correo | El PDF coincide con los precios de la BD — Resultado (2026-12-13): un carrito por sesión para la web y el asesor, con los precios de la lista de la sesión y los totales de `totalesDe`; la cotización copia los precios de la BD y el PDF (`packages/cotizacion`) se arma desde esa copia, con las condiciones literales de context/04; el worker lo envía por correo con reintentos; destino según el código verificado y topes por sesión, conexión y destino ([ADR-023](adr/023-carrito-y-cotizacion.md), [docs/03 §30](03-seguridad.md)). Prueba contra la BD de que el PDF tiene los precios y totales de la BD, y prueba a mano con Mailpit (975.000 + 185.250 = 1.160.250 en la web, el PDF y el correo) | frontend-cliente + backend-api |
| ✅ 6.4 Retroalimentación 👍/👎 y "hablar con un asesor" (teléfonos y correo) | Resultado (2026-12-13): cada respuesta terminada se califica con 👍 o 👎, con un comentario opcional tras 👎; un voto por respuesta (votar otra vez lo cambia) y solo desde la sesión dueña; el id de la respuesta viaja en la metadata del flujo; «Hablar con un asesor» muestra los teléfonos y el correo de comercial ([ADR-024](adr/024-retroalimentacion-y-contacto.md), [docs/03 §31](03-seguridad.md), B64). Pruebas contra la BD y e2e de Playwright | frontend-cliente |
| ✅ 6.5 Auditoría de accesibilidad y rendimiento | Resultado (2026-12-13): WCAG 2.2 AA sin errores críticos; axe sin violaciones en 24 estados; corregidos los altos (foco al cancelar, aviso y borrador al terminar la sesión) y los medios y bajos sin decisión pendiente. En Slow 4G y CPU 4x: LCP de 1,6 s en el inicio y en `/asesor` (antes 2,9 s), CLS de 0 en el inicio (antes 0,13) e INP de 152 ms ([docs/03 §32](03-seguridad.md), B66). Playwright y Vitest | revisor-ui + agent-skills:web-performance-auditor |

### Fase 7 · Aprendizaje
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| ✅ 7.1 Evaluador asíncrono: califica cada conversación | Rúbrica en `docs/04` — Resultado (2026-12-13): con `EVALUADOR_ACTIVO=si`, la API califica cada 5 minutos las conversaciones inactivas hace más de 30 minutos con los 7 criterios de docs/04 §6 (0 a 5), el puntaje global de 0 a 100 en código y las señales; toma atómica para varias instancias, datos personales ocultos al proveedor, reintentos y supresión que gana. El gasto queda como `EVALUADOR` dentro del tope y fuera del cupo del cliente; el panel muestra la rúbrica por criterio. Comando `calificar`. Pruebas contra la BD ([ADR-025](adr/025-evaluador-asincrono.md), [docs/03 §33](03-seguridad.md), B67) | ingeniero-ia |
| ✅ 7.2 Set dorado versionado (≥ 60 casos) y runner de evaluaciones en CI | Reporte comparativo — Resultado (2026-12-13): set dorado v2 de 62 casos con versión y huella fijadas por una prueba, y cada referencia esperada revisada contra el catálogo; `EvalRun.versionSet`; `evaluar --reporte` escribe el reporte en JSON y markdown y compara caso por caso con otra corrida de la misma versión; flujo manual `evaluaciones.yml` con BD desechable, seed ficticio y la clave cifrada por `ia preparar-evaluacion`. Corrida con los casos corregidos tras la revisión, con gpt-5.4-mini (provisional): 88,71 % (55 de 62) y 1,02 millones de tokens (la anterior, con la huella vieja: 85,48 % y 1,09 millones); los paquetes que se piden por sus piezas (D39, D40) fallan en todas las corridas, y los demás fallos cambian entre corridas. El flujo usa el environment `evaluaciones` con aprobación y un tope de tokens por corrida ([ADR-026](adr/026-set-dorado-v2-y-evaluaciones-en-ci.md), [docs/03 §34](03-seguridad.md), B69) | evaluador-recomendaciones |
| ✅ 7.3 Optimizador: agrupa fallas y **propone** cambios de prompt o reglas | La propuesta muestra las diferencias y las métricas del set dorado — Resultado (2026-12-13): agente `OPTIMIZADOR` con prompt v1 que lee la evidencia de 30 días sin datos personales (rúbrica del evaluador, votos 👎 y casos fallidos del set; los comentarios solo con `OPTIMIZADOR_COMENTARIOS=si` y de clientes con autorización de datos) y propone de 1 a 5 cambios `buscar → reemplazar` al prompt de un agente; el código rechaza tocar las reglas intocables o el contacto, agregar precios, porcentajes, correos, enlaces, números o códigos, y abrir excepciones o dictar qué decir sobre las políticas; el set dorado corre con la base y con el candidato sin activarlo (prompt sustituto por contexto en el gateway) y solo queda la propuesta `PENDIENTE` si sube el puntaje en al menos 2 casos netos sin más fallas críticas, con el diff y las dos corridas; si no, la versión queda `DESCARTADA` (no se puede activar). No corre pasado el 80 % del tope del mes. Consola `optimizar`; nada se publica hasta la 7.4 ([ADR-027](adr/027-optimizador.md), [docs/03 §35](03-seguridad.md), B70) | ingeniero-ia |
| ✅ 7.4 Aprobación en el admin, publicación de `PromptVersion` y opción de volver atrás | Volver atrás en un clic — Resultado (2026-12-13): el panel lista las propuestas por estado y muestra cada una con el diff en texto plano (las líneas agregadas que tocan las políticas, marcadas con etiqueta), las métricas del prompt activo y del candidato, los casos que mejoraron y empeoraron, y la evidencia; aprobar pide confirmación, reautenticación y la huella del texto, y solo procede si la base sigue activa y la medición vale (30 días, mismos modelos, prompts y set dorado), con los mismos candados que el optimizador; rechazar deja la versión `DESCARTADA`. «Volver a la versión N» en la página del agente activa la archivada más reciente (`archivadaAt`) comprobando la activa y la anterior; un segundo clic lo deshace. Todo auditado y probado contra la BD ([ADR-028](adr/028-aprobacion-de-propuestas.md), [docs/03 §36](03-seguridad.md), B71) | frontend-admin |
| 7.5 Memoria de casos exitosos (pgvector) aprobados por el admin | — | ingeniero-ia |

### Fase 8 · Endurecimiento y salida a producción
| Tarea | Criterios de aceptación | Agente |
|---|---|---|
| 8.1 VPS endurecido: usuario sin root, solo llaves, UFW, fail2ban, actualizaciones automáticas | Checklist en [05](05-guia-despliegue-hostinger.md) | devops-hostinger |
| 8.2 Cloudflare: DNS, proxy, WAF, Turnstile y Access para el admin | El admin no abre sin pasar por Access | devops-hostinger |
| 8.3 CD: GHCR → SSH → `docker compose pull && up -d` + migraciones | Desplegar es hacer merge a `main` | devops-hostinger |
| 8.4 Backups cifrados fuera del VPS + **prueba de restauración** | Restauración documentada | devops-hostinger |
| 8.5 Monitoreo: Uptime Kuma, Sentry, alertas de gasto | — | devops-hostinger |
| 8.6 Pentest con checklist OWASP ASVS L2 + revisión final | Cero críticos o altos abiertos | auditor-seguridad |
| 8.7 Piloto con datos ficticios junto a Interoffice | Retroalimentación registrada | usuario |

> Además, el endurecimiento de contenedores y CI que la auditoría de la fase 1 dejó para esta fase: ver [03 §8](03-seguridad.md).

### Fase 9 · Entrega
| Tarea | Agente |
|---|---|
| 9.1 Manual del admin (cargar Excel, gestionar IA, aprobar mejoras) | arquitecto-planificador |
| 9.2 Borrar los datos `esPrueba` y cargar los reales por Excel | usuario + datos-importacion |
| 9.3 Migrar a interoffice.com.co (subdominio `asesor.`) | devops-hostinger |
| 9.4 Resolver los pendientes de `context/12` | usuario + Interoffice |

## 5. Riesgos
| Riesgo | Mitigación |
|---|---|
| La IA inventa precios o especificaciones | Precios y stock solo por herramientas; guardián de políticas; set dorado con casos trampa |
| Costo de IA descontrolado | Tope mensual, límites por sesión, modelos baratos para tareas simples, tablero en vivo |
| Enumeración de NIT para ver la lista 2 | OTP, Turnstile, límites por IP y documento, mensajes genéricos |
| Datos de catálogo incompletos (peso, medidas, compatibilidades) | Pendientes con Interoffice; la IA remite a comercial |
| Un VPS único es punto de falla | Backups probados, monitoreo y una guía de recuperación |
| El alcance supera el SLA de 20 días | El MVP por fases se acuerda con el usuario |
