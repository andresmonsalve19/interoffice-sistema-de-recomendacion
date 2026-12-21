# Decisiones de arquitectura (ADR)

Cada decisión de arquitectura relevante queda registrada con su contexto, las alternativas y sus consecuencias. Un ADR aceptado no se edita: si la decisión cambia, se escribe uno nuevo que lo **reemplaza** y se marca el anterior. Sí se actualizan sus enlaces y su tabla de pendientes, siempre que no cambien la decisión.

| ADR                                              | Título                                                     | Estado   | Fecha      |
| ------------------------------------------------ | ---------------------------------------------------------- | -------- | ---------- |
| [001](001-stack-tecnologico.md)                  | Stack tecnológico y versiones base                         | Aceptada | 2026-12-10 |
| [002](002-estructura-monorepo-y-convenciones.md) | Estructura del monorepo y convenciones de desarrollo       | Aceptada | 2026-12-10 |
| [003](003-modelo-de-datos-y-migraciones.md)      | Modelo de datos y migraciones con Prisma 7                 | Aceptada | 2026-12-10 |
| [004](004-importacion-de-excel.md)               | Importación de Excel: revisión estricta y análisis aislado | Aceptada | 2026-12-11 |
| [005](005-embeddings-del-catalogo.md) | Embeddings del catálogo con OpenAI en una tabla aparte | Aceptada | 2026-12-11 |
| [006](006-autenticacion-del-admin.md) | Autenticación del admin con sesiones en la BD y TOTP propio | Aceptada | 2026-12-11 |
| [007](007-autorizacion-del-admin.md) | Autorización del admin: un solo rol, token CSRF de la sesión y reautenticación | Aceptada | 2026-12-11 |
| [008](008-crud-del-admin-e-imagenes.md) | CRUD del admin: borrar, desactivar o suprimir, e imágenes en un volumen local | Aceptada | 2026-12-11 |
| [009](009-importacion-masiva.md) | Importación masiva por Excel: un job por paso, vista previa con huella y proceso propio | Aceptada | 2026-12-11 |
| [010](010-identificacion-del-cliente.md) | Identificación del cliente: sesión en el servidor, código con HMAC y límites en PostgreSQL | Aceptada | 2026-12-11 |
| [011](011-sesion-del-cliente-y-su-lista.md) | Sesión del cliente revisada en cada uso y precios con la lista de la sesión | Aceptada | 2026-12-11 |
| [012](012-frontend-del-panel-admin.md) | Frontend del panel admin: páginas de cliente, sesión en memoria y vigencia local | Aceptada | 2026-12-11 |
| [013](013-configuracion-de-ia.md) | Configuración de IA en el panel: claves cifradas, modelo por agente y prompts versionados | Propuesta | 2026-12-12 |
| [014](014-tablero-de-gasto-en-vivo.md) | Tablero de gasto de la IA en vivo con SSE y presupuesto mensual | Propuesta | 2026-12-12 |
| [015](015-conversaciones-y-auditoria-en-el-panel.md) | Conversaciones, cotizaciones, retroalimentación y auditoría en el panel | Propuesta | 2026-12-12 |
| [016](016-gateway-de-ia.md) | Gateway de IA multiproveedor con respaldo por agente y uso medido | Propuesta | 2026-12-12 |
| [017](017-herramientas-del-asesor.md) | Herramientas del asesor atadas a la sesión y precios fuera del modelo | Propuesta | 2026-12-13 |
| [018](018-agentes-y-set-dorado.md) | Agentes del asesor, chat del cliente y set dorado | Propuesta | 2026-12-13 |
| [019](019-guardarrailes-del-asesor.md) | Guardarraíles del asesor | Propuesta | 2026-12-13 |
| [020](020-costos-y-tope-de-gasto.md) | Costos de la IA y tope de gasto | Propuesta | 2026-12-13 |
| [021](021-web-del-cliente.md) | Web del cliente: identificación en páginas de cliente y la API como única autoridad | Propuesta | 2026-12-13 |
| [022](022-chat-del-cliente.md) | Chat del cliente: flujo leído en la web y tarjetas con el precio de la sesión | Propuesta | 2026-12-13 |
| [023](023-carrito-y-cotizacion.md) | Carrito y cotización del cliente: precios copiados de la BD, PDF desde la copia y correo por el worker | Propuesta | 2026-12-13 |
| [024](024-retroalimentacion-y-contacto.md) | Retroalimentación del cliente (👍/👎) y «Hablar con un asesor» | Propuesta | 2026-12-13 |
| [025](025-evaluador-asincrono.md) | Evaluador asíncrono de las conversaciones | Propuesta | 2026-12-13 |
| [026](026-set-dorado-v2-y-evaluaciones-en-ci.md) | Set dorado v2 y evaluaciones en GitHub Actions | Propuesta | 2026-12-13 |
| [027](027-optimizador.md) | Optimizador que propone cambios al prompt y los mide con el set dorado | Propuesta | 2026-12-13 |
| [028](028-aprobacion-de-propuestas.md) | Aprobación de las propuestas del optimizador y volver atrás en un clic | Propuesta | 2026-12-13 |
| [029](029-memoria-de-casos.md) | Memoria de casos exitosos aprobados por el admin | Propuesta | 2026-12-13 |
| [030](030-endurecimiento-del-vps.md) | Endurecimiento del VPS | Propuesta | 2026-12-13 |
| [031](031-despliegue-a-produccion.md) | Despliegue a producción | Propuesta | 2026-12-14 |
| [032](032-cloudflare-access-y-origin-pulls.md) | Cloudflare Access validado en la API y Authenticated Origin Pulls por zona | Propuesta | 2026-12-14 |
| [033](033-respaldos-y-prueba-de-restauracion.md) | Respaldos cifrados con restic y prueba mensual de restauración | Propuesta | 2026-12-14 |
| [034](034-monitoreo.md) | Monitoreo con Uptime Kuma, Sentry sin datos y alertas del gasto por correo | Propuesta | 2026-12-14 |
| [035](035-revision-asvs-l2.md) | Revisión ASVS L2: contraseña al enrolar, Pwned Passwords y sesiones abiertas | Propuesta | 2026-12-14 |
| [036](036-contrasena-de-los-clientes.md) | Contraseña de los clientes: documento y contraseña para la lista 1 y la 2 | Propuesta | 2026-12-15 |
| [037](037-conversaciones-guardadas.md) | Conversaciones guardadas y vistas del asesor (Conversaciones y Contacto) | Propuesta | 2026-12-16 |
| [038](038-recuperar-la-contrasena-por-correo.md) | Recuperar la contraseña con un enlace al correo y «Crear una cuenta» en el inicio | Propuesta | 2026-12-16 |
| [039](039-rediseno-del-panel.md) | Rediseño del panel admin con el diseño «Luz del Caribe»: tokens, componentes, menú lateral y cajón en celular | Aceptada | 2026-12-16 |
| [040](040-catalogo-del-panel.md) | Productos y listas del panel rediseñado: precios en el alta y juntos, usos, imagen principal y fotos en el panel | Aceptada | 2026-12-16 |
| [041](041-venta-de-la-cotizacion.md) | Venta de la cotización (en seguimiento, ganada o perdida con motivo), sin la nota en la auditoría, y el cliente en la retroalimentación | Aceptada | 2026-12-16 |
| [042](042-configuracion-en-la-bd.md) | Mi cuenta (correo nuevo por código y cambio de app) y la configuración en la tabla `Ajuste`: topes, auditoría, el `.env` como freno de la IA y el contacto de Offi | Aceptada | 2026-12-17 |
| [043](043-datos-del-tablero.md) | Datos nuevos para el tablero: visitas por pestaña, cambios del carrito, clic en «Hablar con un asesor», búsquedas sin resultado, recomendaciones y cupo de Brevo con clave de solo lectura | Aceptada | 2026-12-17 |
| [044](044-tablero-del-inicio.md) | Tablero del negocio en el Inicio: cifras por periodo, listas de clientes con nombres auditadas, Excel seguro y correos por tipo | Aceptada | 2026-12-17 |
| [045](045-autorizacion-de-datos-y-seguimiento.md) | Autorización de datos definitiva, seguimiento comercial aparte y opcional, aceptación al entrar y política de datos | Aceptada | 2026-12-17 |
| [046](046-gasto-real-de-los-proveedores.md) | Gasto real de la IA leído de las cuentas de OpenAI, Anthropic y Google por el worker, junto al calculado | Aceptada | 2026-12-17 |
| [047](047-conexion-del-gasto-real-desde-el-panel.md) | Conexión del gasto real desde el panel (clave cifrada para el lector), rol propio de la BD y salida solo a los proveedores | Aceptada | 2026-12-17 |
| [048](048-precios-de-referencia-y-modelo-con-buscador.md) | Precios de referencia de los modelos (lista pública de LiteLLM, cada día) que el admin aprueba, y modelo con buscador | Aceptada | 2026-12-18 |
| [049](049-kuma-con-el-tema-del-panel-y-dos-monitores.md) | Uptime Kuma con el tema del panel (archivos montados, sin imagen propia) y los monitores «Chat con la IA» y «Envío de cotizaciones» | Aceptada | 2026-12-18 |
| [050](050-destinatarios-de-los-correos-y-contactar-asesor.md) | Destinatarios de los correos en el panel, «Contactar asesor» y el mensaje de WhatsApp | Aceptada | 2026-12-21 |
| [051](051-asesores-textos-legales-y-listas.md) | Asesores comerciales, textos legales editables, listas sin tope y agentes sin confirmar la identidad | Aceptada | 2026-12-21 |

**Pendientes** (se escriben en la fase donde se implementan; lista en [docs/02 §8](../02-arquitectura.md)): ninguno por ahora.

## Plantilla

```markdown
# ADR-NNN: Título

- **Estado:** Propuesta | Aceptada | Reemplazada por ADR-XXX
- **Fecha:** AAAA-MM-DD

## Contexto

## Decisión

## Alternativas consideradas

## Consecuencias
```
