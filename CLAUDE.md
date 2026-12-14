# CLAUDE.md: Asesor IA de Comercializadora Interoffice

Sitio web con IA que asesora a los clientes de **Comercializadora Interoffice S.A.S.** (Barranquilla), importadora de sillas de oficina y partes que vende a distribuidores de todo el país y a personas naturales. La IA pregunta, entiende la necesidad, recomienda productos del catálogo y muestra el precio de la lista del cliente (1 o 2, según su NIT o cédula). También envía la cotización por correo. El panel admin es muy protegido y gestiona catálogo, precios, clientes, stock, IA y costos.

## Leer primero
- **Memoria del proyecto:** [`context/README.md`](context/README.md). Cuando el usuario dice "memoria" se refiere a la carpeta `context/`, con un `.md` por tema.
- **Plan y fases:** [`docs/01-plan-maestro.md`](docs/01-plan-maestro.md) · Arquitectura: [`docs/02`](docs/02-arquitectura.md) · Seguridad: [`docs/03`](docs/03-seguridad.md) · Agentes IA: [`docs/04`](docs/04-agentes-ia.md) · Despliegue: [`docs/05`](docs/05-guia-despliegue-hostinger.md).
- **Pendientes:** [`context/12-pendientes-y-preguntas.md`](context/12-pendientes-y-preguntas.md).

## Reglas
1. **No inventar nada. Validar con el usuario antes.** Si un dato no está en `context/`, se agrega a `context/12` y se pregunta.
2. **Datos ficticios hasta la carga real.** Todo lo de `assets/` es falso (lo confirmó el usuario). Los NIT, cédulas, correos y stock fueron inventados y van marcados `esPrueba`. Los datos reales se cargarán por Excel desde el admin.
3. `assets/` es **solo lectura**. Los datos normalizados están en `context/data/`.
4. **Un precio nunca sale del texto del LLM:** siempre de la BD, con la lista atada a la sesión en el servidor.
5. Precios en COP **más IVA 19%**. La lista 1 es la de defecto; la lista 2 exige OTP al correo registrado.
6. Las políticas (condiciones, garantía, advertencias) se citan **literalmente** desde `context/04–06`.
7. Seguridad alta: ver `docs/03`. No se ponen secretos en el repo.
8. Idioma: español de Colombia, en el código de dominio, la UI y la documentación.
9. **Git** (detalle en [`docs/08`](docs/08-flujo-git-y-versionado.md), agente `git-github`):
   - **`main` es intocable sin autorización explícita del usuario en ese momento.** Eso incluye commit, merge, push y tag.
   - Todo trabajo va en una rama `feature/…`, `fix/…`, `docs/…`, `build/…`, etc., creada desde `dev`, y se integra en `dev` con `merge --no-ff` (`scripts/git/integrar.sh`).
   - **Commit después de cada cambio lógico** (código, docs o configuración), sin que haga falta pedirlo, con el formato `tipo(alcance): resumen` + viñetas `- `. Tipos: `feat`, `fix`, `perf`, `build`, `ci`, `docs`, `refactor`, `style`, `test`.
   - Se puede hacer push de `dev` y de las ramas de trabajo cuando exista el remoto. Nunca `--force` en `dev` o `main`, nunca `--no-verify`.

## Stack
Monorepo pnpm + Turborepo con estas piezas:
- `apps/web` (Next.js, cliente) y `apps/admin` (Next.js separado)
- `apps/api` (NestJS + Fastify) y `apps/worker` (pg-boss)
- `packages/db` (Prisma + PostgreSQL/pgvector), `packages/shared` (Zod) y `packages/ai` (Vercel AI SDK: OpenAI, Anthropic o Google)
- `infra/` (Docker Compose, Caddy)

Se despliega en **Hostinger VPS KVM 2** vía GitHub Actions → GHCR → SSH, detrás de Cloudflare.

## Qué agente usar
| Tarea | Agente |
|---|---|
| Planear, dividir tareas, ADR | `arquitecto-planificador` |
| Ramas, commits, integración a dev, releases, PRs | `git-github` |
| API, auth, OTP, CRUD, jobs | `backend-api` |
| App del cliente (chat, cotización) | `frontend-cliente` |
| Panel admin | `frontend-admin` |
| Gateway IA, agentes, prompts, costos | `ingeniero-ia` |
| Excel, seeds, mapeo de catálogo | `datos-importacion` |
| Docker, CI/CD, VPS, Cloudflare, backups | `devops-hostinger` |
| **Revisión obligatoria antes de integrar** | `revisor-codigo` (o `agent-skills:code-reviewer`) |
| Revisión de UI y accesibilidad | `revisor-ui` + `agent-skills:accessibility-auditor` |
| Revisión de seguridad | `auditor-seguridad` + `agent-skills:security-auditor` |
| Pruebas e2e | `qa-e2e` (+ `agent-skills:test-engineer`) |
| Calidad de recomendaciones y set dorado | `evaluador-recomendaciones` |
| Rendimiento web | `agent-skills:web-performance-auditor` |

Skills útiles:
- `frontend-design`, `web-design-guidelines`, `vercel-react-best-practices`, `vercel-composition-patterns`
- `agent-skills:incremental-implementation`, `agent-skills:test-driven-development`, `agent-skills:security-and-hardening`, `agent-skills:documentation-and-adrs`

## Estado
- **Fase 0 completa** (contexto, planeación y agentes).
- **Fase 1, Fundaciones:** 1.1–1.4 y 1.6 completas (monorepo, calidad, CI, Docker y ADR). Falta la 1.5: cuentas que crea el usuario ([docs/07](docs/07-checklist-cuentas-y-requisitos.md)).
- **Fase 2, Datos:** 2.1 completa (esquema Prisma y migración inicial, [ADR-003](docs/adr/003-modelo-de-datos-y-migraciones.md)). 2.2 completa (seed ficticio: `pnpm db:semilla`). 2.3 completa (parser del Excel de listas en `packages/importacion`). 2.4 completa (lector de clientes y plantillas de clientes, lista y stock); la plantilla de productos espera context/12 B14. Importación de Excel: [ADR-004](docs/adr/004-importacion-de-excel.md). 2.5 completa (lector de stock y cruce con los productos). 2.6 completa (embeddings con OpenAI `text-embedding-3-small`, [ADR-005](docs/adr/005-embeddings-del-catalogo.md)). 2.7 completa (mantenimiento de la importación); las plantillas llenas esperan que alguien las guarde en Excel (context/12 B17), antes de la 3.5.
- **Fase 3, API y seguridad del admin:** 3.1 completa (base de la API: validación, errores, logs y cabeceras, [docs/03 §10](docs/03-seguridad.md)). 3.2 completa (autenticación del admin con TOTP, [ADR-006](docs/adr/006-autenticacion-del-admin.md), [docs/03 §11](docs/03-seguridad.md)). 3.3 completa (un solo rol de admin, CSRF, reautenticación y auditoría con antes y después, [ADR-007](docs/adr/007-autorizacion-del-admin.md), [docs/03 §12](docs/03-seguridad.md)). 3.4 completa (CRUD de categorías, productos, inventario, imágenes, paquetes, listas, precios y clientes, [ADR-008](docs/adr/008-crud-del-admin-e-imagenes.md), [docs/03 §13](docs/03-seguridad.md)). 3.5 completa (importación masiva por Excel con vista previa, simulación con huella y el contenedor `worker-importaciones`, [ADR-009](docs/adr/009-importacion-masiva.md), [docs/03 §14](docs/03-seguridad.md)). 3.6 completa (identificación del cliente: documento → lista, registro, código al correo, Turnstile y límites de intentos, [ADR-010](docs/adr/010-identificacion-del-cliente.md), [docs/03 §15](docs/03-seguridad.md)). 3.7 completa (la sesión del cliente se revisa en cada uso y los precios salen solo de su lista, [ADR-011](docs/adr/011-sesion-del-cliente-y-su-lista.md), [docs/03 §16](docs/03-seguridad.md)).
- **Fase 4, Panel admin:** 4.1 completa (acceso: ingreso con Turnstile y TOTP, enrolamiento, reautenticación, Mi cuenta, CSRF en memoria, avisos de vigencia y CSP con nonce, [ADR-012](docs/adr/012-frontend-del-panel-admin.md), [docs/03 §17](docs/03-seguridad.md)). 4.2 completa (tablas de productos, listas y clientes con filtros, paginación y edición en línea; tope de códigos equivocados, [docs/03 §18](docs/03-seguridad.md)). 4.3 completa (asistente de importación de Excel: plantilla, vista previa con errores por fila, aplicar o descartar y reporte, [docs/03 §19](docs/03-seguridad.md)); su prueba e2e espera la imagen Docker de la API reconstruida. 4.4 completa (claves de los proveedores de IA cifradas y vistas solo por sus últimos 4, modelo por agente y prompts versionados con activación bajo reautenticación, [ADR-013](docs/adr/013-configuracion-de-ia.md), [docs/03 §20](docs/03-seguridad.md)). 4.5 completa (tablero de gasto de la IA en vivo por SSE y presupuesto mensual con alertas, [ADR-014](docs/adr/014-tablero-de-gasto-en-vivo.md), [docs/03 §21](docs/03-seguridad.md)). 4.6 completa (conversaciones, cotizaciones, retroalimentación y visor de la auditoría, con lecturas auditadas y anonimización al suprimir, [ADR-015](docs/adr/015-conversaciones-y-auditoria-en-el-panel.md), [docs/03 §22](docs/03-seguridad.md)). **Fase 4 completa.**
- **Fase 5, IA:** 5.1 completa (gateway multiproveedor con reintentos, modelo de respaldo por agente, uso medido en `UsageEvent` y prueba del agente desde el panel, [ADR-016](docs/adr/016-gateway-de-ia.md), [docs/03 §23](docs/03-seguridad.md)). 5.2 completa (herramientas del asesor con la sesión atada en el servidor, precios fuera del modelo, búsqueda híbrida y carrito por sesión, [ADR-017](docs/adr/017-herramientas-del-asesor.md), [docs/03 §24](docs/03-seguridad.md)). 5.3 completa (asesor que delega en repuestos y cotizador, chat del cliente con streaming y set dorado de 30 casos con `pnpm --filter @interoffice/api evaluar`, [ADR-018](docs/adr/018-agentes-y-set-dorado.md), [docs/03 §25](docs/03-seguridad.md)). 5.4 completa (guardián de la salida en código: precios, fugas del prompt y promesas; datos personales ocultos al proveedor y 5 casos adversariales, [ADR-019](docs/adr/019-guardarrailes-del-asesor.md), [docs/03 §26](docs/03-seguridad.md)). 5.5 completa (gasto medido con caché y embeddings, precios de los modelos en el panel y tope que detiene la IA o la pasa al modelo económico, [ADR-020](docs/adr/020-costos-y-tope-de-gasto.md), [docs/03 §27](docs/03-seguridad.md)); el ±5 % frente al proveedor espera los precios reales (context/12 B50). **Fase 5 completa.**
- **Fase 6, App cliente:** 6.1 completa (identificación con documento y Turnstile, registro con autorización de datos, código al correo y e2e de Playwright con lista 1, lista 2 y no registrado, [ADR-021](docs/adr/021-web-del-cliente.md), [docs/03 §28](docs/03-seguridad.md)). 6.2 completa (chat con la respuesta en vivo, tarjetas con el precio de la lista de la sesión, comparación y «ver otra opción»; LCP de 0,8 a 1,4 s en celular, [ADR-022](docs/adr/022-chat-del-cliente.md), [docs/03 §29](docs/03-seguridad.md)). 6.3 completa (carrito por sesión, cotización con los precios copiados de la BD, PDF con las condiciones literales y correo por el worker con reintentos, [ADR-023](docs/adr/023-carrito-y-cotizacion.md), [docs/03 §30](docs/03-seguridad.md)). 6.4 completa (👍/👎 por respuesta con comentario opcional, un voto por respuesta y solo desde la sesión dueña, y «Hablar con un asesor» con los teléfonos y el correo, [ADR-024](docs/adr/024-retroalimentacion-y-contacto.md), [docs/03 §31](docs/03-seguridad.md)). 6.5 completa (WCAG 2.2 AA sin críticos y axe sin violaciones; aviso y borrador al terminar la sesión; LCP de 1,6 s, CLS de 0 e INP de 152 ms en Slow 4G, [docs/03 §32](docs/03-seguridad.md), B66). **Fase 6 completa.**
- **Fase 7, Mejora continua:** 7.1 completa (evaluador asíncrono que califica las conversaciones terminadas con la rúbrica de 7 criterios, apagado por defecto con `EVALUADOR_ACTIVO`, datos personales ocultos al proveedor y rúbrica en el panel, [ADR-025](docs/adr/025-evaluador-asincrono.md), [docs/03 §33](docs/03-seguridad.md), B67; no se activa en producción hasta B68). 7.2 completa (set dorado v2 de 62 casos con versión y huella, reporte comparativo y flujo manual `evaluaciones.yml` con BD desechable, [ADR-026](docs/adr/026-set-dorado-v2-y-evaluaciones-en-ci.md), [docs/03 §34](docs/03-seguridad.md), B69). 7.3 completa (optimizador que propone cambios pequeños al prompt de un agente, revisados en código y medidos con el set dorado contra el prompt activo sin activarlos; solo deja la propuesta PENDIENTE si mejora, [ADR-027](docs/adr/027-optimizador.md), [docs/03 §35](docs/03-seguridad.md), B70). 7.4 completa (el panel aprueba o rechaza las propuestas con el diff, las métricas y las líneas que tocan las políticas marcadas; aprobar exige reautenticación, la huella y una medición vigente; «Volver a la versión N» en un clic, [ADR-028](docs/adr/028-aprobacion-de-propuestas.md), [docs/03 §36](docs/03-seguridad.md), B71). 7.5 completa (memoria de casos exitosos que crea el admin, a mano o desde una conversación, sin datos personales, precios ni promesas; el asesor recibe hasta 2 parecidos como ejemplos y la memoria entra en la firma de las mediciones, [ADR-029](docs/adr/029-memoria-de-casos.md), [docs/03 §37](docs/03-seguridad.md), B72). **Fase 7 completa.**
- **Fase 8, Endurecimiento y salida:** 8.1 preparada (`infra/vps/endurecer.sh` en dos pasos, filtro de Cloudflare en `DOCKER-USER`, `verificar.sh` con el checklist y `probar.sh` en la CI, [ADR-030](docs/adr/030-endurecimiento-del-vps.md), [docs/05 §3](docs/05-guia-despliegue-hostinger.md), B73); se aplica cuando exista el VPS (1.5).
