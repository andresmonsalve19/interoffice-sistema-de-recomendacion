# 09 · Checklist OWASP ASVS 5.0.0, nivel 2

Revisión de la tarea 8.6 (2026-12-14) contra los requisitos **L1 y L2** de [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/tree/v5.0.0/5.0/en), capítulos V1 a V16. Las descripciones son paráfrasis cortas en español, no el texto del estándar: para el texto exacto, el capítulo de cada sección.

Lo que la revisión corrigió va en [docs/03 §41](03-seguridad.md) y las decisiones de diseño en [ADR-035](adr/035-revision-asvs-l2.md). Los riesgos aceptados están en [context/12 B78](../context/12-pendientes-y-preguntas.md).

**Estados:**

- **Cumple:** hay código, configuración o prueba que lo demuestra (columna «Evidencia»).
- **No aplica:** el sistema no tiene esa pieza (LDAP, GraphQL, OAuth propio…).
- **Riesgo aceptado:** no se cumple del todo, se sabe por qué y queda en B78 (o en la entrada que se cite).
- **Pendiente de producción:** depende del VPS o de Cloudflare, que crea el usuario (1.5). Se revisa con el escaneo externo (§ final).
- **Pendiente del usuario:** espera una decisión de Interoffice en context/12.

Rutas cortas: `api/` es `apps/api/src/`, `web/` es `apps/web/src/`, `admin/` es `apps/admin/src/` e `imp/` es `packages/importacion/src/`.

## V1. Codificación y saneamiento

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 1.1.1 | L2 | La entrada se decodifica una sola vez y antes de procesarla | Cumple | Fastify decodifica la URL una vez y el cuerpo es solo JSON (docs/03 §10); `access-http.test.ts` prueba `..` crudo y codificado |
| 1.1.2 | L2 | La salida se codifica justo antes del intérprete | Cumple | React escapa al renderizar; Prisma parametriza al consultar |
| 1.2.1 | L1 | Salida codificada según el contexto (HTML, atributos, cabeceras) | Cumple | React; sin `dangerouslySetInnerHTML` (`web/componentes/texto-asesor.tsx`) |
| 1.2.2 | L1 | URLs construidas con datos codificados y protocolos seguros | Cumple | El texto del asesor no lleva enlaces; las URLs de imágenes las arma el servidor |
| 1.2.3 | L1 | JavaScript o JSON dinámico escapado | Cumple | Las respuestas se serializan con JSON; no se arma JavaScript con datos |
| 1.2.4 | L1 | Consultas parametrizadas u ORM | Cumple | Prisma; las consultas raw solo llevan constantes y parámetros |
| 1.2.5 | L1 | Sin inyección de comandos del sistema | Cumple | La API y el worker no usan `child_process` |
| 1.2.6 | L2 | Inyección LDAP | No aplica | Sin LDAP |
| 1.2.7 | L2 | Inyección XPath | No aplica | Sin XPath |
| 1.2.8 | L2 | LaTeX seguro | No aplica | Sin LaTeX; el PDF se arma con `@react-pdf/renderer` desde datos (`packages/cotizacion`) |
| 1.2.9 | L2 | Metacaracteres escapados al armar expresiones regulares | Cumple | `packages/ai/src/agentes/delegacion.ts` escapa la referencia; las demás expresiones son constantes o patrones del set dorado (repo) |
| 1.3.1 | L1 | HTML de editores WYSIWYG saneado | No aplica | No hay editores de HTML |
| 1.3.2 | L1 | Sin `eval` ni ejecución dinámica | Cumple | Sin `eval` ni `new Function` en el código |
| 1.3.3 | L2 | Datos saneados antes de contextos peligrosos | Cumple | Al proveedor de IA van sin datos personales y con la salida revisada por el guardián (docs/03 §26) |
| 1.3.4 | L2 | SVG saneado | No aplica | Solo se aceptan JPEG, PNG y WebP, recodificados con sharp (docs/03 §13) |
| 1.3.5 | L2 | Markdown y similares saneados o desactivados | Cumple | `texto-asesor.tsx` reconoce solo párrafos, listas y negrita, sin HTML ni enlaces |
| 1.3.6 | L2 | SSRF: listas de protocolos, hosts y puertos | Cumple | Nadie pasa una URL: las llamadas salientes van a hosts fijos (inventario de comunicaciones, abajo) |
| 1.3.7 | L2 | Sin plantillas con entrada no confiable | Cumple | Los correos y el PDF usan plantillas del código con los datos como valores |
| 1.3.8 | L2 | JNDI | No aplica | Sin Java |
| 1.3.9 | L2 | Memcache | No aplica | Sin memcache |
| 1.3.10 | L2 | Cadenas de formato saneadas | Cumple | Los logs usan objetos de pino; no hay `printf` con datos del usuario |
| 1.3.11 | L2 | Entrada saneada antes del correo | Cumple | Texto plano, sin el nombre del cliente; el destino sale de la BD (`api/identificacion/correo.ts`) |
| 1.4.1 | L2 | Memoria y punteros seguros | No aplica | Node.js con memoria gestionada; sin código nativo propio |
| 1.4.2 | L2 | Validación de signo y rango contra desbordamientos | Cumple | Zod con enteros y rangos en toda entrada (docs/03 §10) |
| 1.4.3 | L2 | Liberar memoria y recursos | No aplica | Memoria gestionada; las conexiones se cierran en `OnApplicationShutdown` |
| 1.5.1 | L1 | Parsers XML sin entidades externas | Cumple | El `.xlsx` se revisa con saxes sin DOCTYPE ni CDATA antes de exceljs (`imp/xlsx/xml.ts`, `paquete.ts`) |
| 1.5.2 | L2 | Deserialización con tipos permitidos | Cumple | Solo JSON validado con Zod; sin deserializar clases |

## V2. Validación y lógica de negocio

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 2.1.1 | L1 | Reglas de formato documentadas por dato | Cumple | Esquemas Zod de `packages/shared` y de cada controlador; docs/03 §10 |
| 2.1.2 | L2 | Coherencia entre datos combinados documentada | Cumple | Tipo de documento con su número y dígito de verificación del NIT (ADR-004, ADR-010) |
| 2.1.3 | L2 | Límites de negocio por usuario y globales documentados | Cumple | docs/03 §11, §15, §25 y §27; valores provisionales en context/12 B34 |
| 2.2.1 | L1 | Entradas con listas, patrones y rangos | Cumple | `ValidacionZod` en todo `@Body`, `@Query` y `@Param` |
| 2.2.2 | L1 | Validación en el servidor | Cumple | La API valida aunque el panel o la web ya lo hagan |
| 2.2.3 | L2 | Combinaciones de datos razonables | Cumple | Igual que 2.1.2; la importación valida cada fila con sus pares (docs/03 §14) |
| 2.3.1 | L1 | Flujos en el orden esperado | Cumple | Sesión pendiente del admin solo para el segundo paso (docs/03 §11); lista 2 solo tras el código (§15); cotización solo desde el carrito (§30) |
| 2.3.2 | L2 | Límites de negocio aplicados | Cumple | Limitador en `RateLimitHit` (docs/03 §15) y tope de gasto de la IA (§27) |
| 2.3.3 | L2 | Transacciones de negocio completas o revertidas | Cumple | Importación, cotización y aprobación de propuestas en transacción; las excepciones del ingreso del admin están en docs/03 §11 y §12 |
| 2.3.4 | L2 | Bloqueos contra doble uso de recursos limitados | Cumple | Intentos reservados antes de verificar, con bloqueo por clave (docs/03 §11 y §15) |
| 2.4.1 | L2 | Anti-automatización en funciones sensibles | Cumple | Turnstile en el ingreso del admin y del cliente, más los límites de 2.3.2 |

## V3. Seguridad del frontend web

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 3.2.1 | L1 | El navegador no interpreta recursos en otro contexto | Cumple | CSP `default-src 'none'`, `nosniff` y `Content-Disposition` en la API (docs/03 §10 y §13) |
| 3.2.2 | L1 | Texto mostrado como texto, no como HTML | Cumple | React; sin `innerHTML` |
| 3.3.1 | L1 | Cookies `Secure` con prefijo `__Host-` | Cumple | `__Host-interoffice-admin` y `__Host-interoffice-cliente` (`api/auth-admin/galleta.ts`) |
| 3.3.2 | L2 | `SameSite` según el propósito | Cumple | `SameSite=Strict` en las dos |
| 3.3.3 | L2 | Prefijo `__Host-` | Cumple | Igual que 3.3.1 |
| 3.3.4 | L2 | `HttpOnly` | Cumple | Las dos cookies; el CSRF del panel vive en memoria (docs/03 §17) |
| 3.4.1 | L1 | HSTS de al menos un año en toda respuesta | Cumple | `max-age=31536000; includeSubDomains` en Caddy (`infra/caddy/Caddyfile`), también en sus propios errores (`handle_errors`); sin `preload`. La CI lo prueba con Caddy de verdad (`infra/caddy/probar.sh`) |
| 3.4.2 | L1 | `Access-Control-Allow-Origin` fijo o validado | Cumple | No se envían cabeceras CORS: la web y el panel llaman a su API en el mismo host |
| 3.4.3 | L2 | CSP global con `object-src` y `base-uri` en `'none'` y nonce | Cumple | `web/lib/csp.ts` y `admin/lib/csp.ts` |
| 3.4.4 | L2 | `nosniff` en toda respuesta | Cumple | Caddy (también en sus errores, `infra/caddy/probar.sh`), Next y la API |
| 3.4.5 | L2 | Política de Referrer | Cumple | `strict-origin-when-cross-origin` en la web; `no-referrer` en el panel y en Caddy (Kuma) |
| 3.4.6 | L2 | `frame-ancestors` en la CSP | Cumple | `frame-ancestors 'none'` en las tres |
| 3.5.1 | L1 | Solicitudes de otro origen a funciones sensibles validadas | Cumple | `Origin` exacto y token CSRF en todo cambio del panel; `Sec-Fetch-Site` de otro sitio rechazado (docs/03 §12) |
| 3.5.2 | L1 | Funciones sensibles sin solicitudes «simples» sin preflight | Cumple | Solo JSON: formularios y texto plano responden 415 (docs/03 §10) |
| 3.5.3 | L1 | Cambios por POST, PUT, PATCH o DELETE | Cumple | Ningún GET cambia datos; salir es POST |
| 3.5.4 | L2 | Aplicaciones separadas en hosts distintos | Cumple | `DOMINIO_WEB`, `DOMINIO_ADMIN` y `DOMINIO_MONITOREO` (docs/05 §4) |
| 3.5.5 | L2 | `postMessage` con origen validado | No aplica | El código propio no escucha `postMessage` (solo el widget de Turnstile, de Cloudflare) |
| 3.7.1 | L2 | Solo tecnologías de cliente vigentes | Cumple | React 19 y Next; sin plugins |
| 3.7.2 | L2 | Redirecciones externas solo a una lista | Cumple | No hay redirecciones a URLs que vengan del usuario |

## V4. API y servicios web

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 4.1.1 | L1 | `Content-Type` con charset en toda respuesta con cuerpo | Cumple | Fastify responde `application/json; charset=utf-8`; PDF y XLSX con su tipo |
| 4.1.2 | L2 | HTTP → HTTPS solo en lo que ve el usuario | Pendiente de producción | Caddy no redirige (`auto_https disable_redirects`) y el origen solo recibe de Cloudflare; la redirección la hace Cloudflare y se revisa en el escaneo |
| 4.1.3 | L2 | Cabeceras de intermediarios no sobrescribibles | Cumple | Caddy toma la IP de `CF-Connecting-IP` solo de Cloudflare, reescribe `X-Forwarded-For` y quita `True-Client-IP` y `X-Real-IP`; la API confía solo en Caddy (`PROXY_CONFIABLE`) |
| 4.2.1 | L2 | Límites de mensajes HTTP sin contrabando | Cumple | Caddy delante de Fastify (parser estricto de Node); cuerpo con tope de 64 KB (docs/03 §10) |
| 4.3.1 | L2 | GraphQL: profundidad o costo | No aplica | Sin GraphQL |
| 4.3.2 | L2 | GraphQL: introspección | No aplica | Sin GraphQL |
| 4.4.1 | L1 | WebSocket sobre TLS | No aplica | Sin WebSocket; el chat y el tablero usan SSE sobre HTTPS |
| 4.4.2 | L2 | `Origin` en el saludo WebSocket | No aplica | Sin WebSocket |

## V5. Manejo de archivos

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 5.1.1 | L2 | Tipos, extensiones y tamaño descomprimido documentados | Cumple | Excel ≤ 10 MB con topes de descompresión, entradas, filas y celdas (docs/03 §9 y §14); imágenes ≤ 5 MB (§13) |
| 5.2.1 | L1 | Solo archivos de tamaño procesable | Cumple | Topes de Caddy y de la API; el Excel se lee en un hilo aislado (`imp/aislado/hilo.ts`) |
| 5.2.2 | L1 | Contenido acorde con la extensión | Cumple | Magic bytes; las imágenes se recodifican con sharp |
| 5.2.3 | L2 | Comprimidos revisados antes de extraer | Cumple | Cada parte del ZIP se descomprime con tope real (`imp/xlsx/zip.ts`, `limites.ts`) |
| 5.3.1 | L1 | Archivos subidos no se ejecutan | Cumple | Nombres aleatorios fuera de la web; se sirven por la API con `nosniff` |
| 5.3.2 | L1 | Rutas con datos internos | Cumple | El nombre que manda el usuario no forma la ruta |
| 5.4.1 | L2 | Nombre de descarga fijado por el servidor en `Content-Disposition` | Cumple | Cotizaciones e importaciones (`api/cotizaciones/cotizaciones.controller.ts`, `api/importaciones/importaciones.controller.ts`) |
| 5.4.2 | L2 | Nombres de archivo en cabeceras saneados | Cumple | Los arma el servidor, en ASCII |
| 5.4.3 | L2 | Antivirus para archivos de fuentes no confiables | Riesgo aceptado | B78: sin antivirus; los archivos los suben solo admins, el Excel se rearma y las imágenes se recodifican |

## V6. Autenticación

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 6.1.1 | L1 | Anti-automatización documentada sin bloqueos maliciosos | Cumple | docs/03 §11 (sin bloquear la cuenta en el login) y §15; riesgo del tope diario en B34 |
| 6.1.2 | L2 | Lista de palabras del contexto documentada | Cumple | `PALABRAS_DEL_CONTEXTO` en `api/auth-admin/contrasena-segura.ts`; docs/03 §41 |
| 6.1.3 | L2 | Todas las vías de autenticación documentadas | Cumple | Admin (docs/03 §11), cliente (§15), Access (§38) y consola (§11 y §41) |
| 6.2.1 | L1 | Contraseñas de al menos 8 caracteres | Cumple | Mínimo 12 (`api/auth-admin/contrasenas.ts`) |
| 6.2.2 | L1 | El usuario cambia su contraseña cuando quiere | Cumple | Mi cuenta (docs/03 §12 y §17) |
| 6.2.3 | L1 | El cambio pide la actual y la nueva | Cumple | `cambiarContrasena` en `api/auth-admin/auth-admin.service.ts` |
| 6.2.4 | L1 | Contra al menos las 3000 más comunes | Cumple | Pwned Passwords (`contrasena-segura.ts`) |
| 6.2.5 | L1 | Sin reglas de composición | Cumple | Solo largo mínimo y máximo |
| 6.2.6 | L1 | Campos `type=password` | Cumple | Formularios del panel |
| 6.2.7 | L1 | Se puede pegar y usar gestores | Cumple | Sin bloqueo de pegado; `autocomplete` correcto |
| 6.2.8 | L1 | Se verifica tal como llegó | Cumple | Sin truncar ni normalizar |
| 6.2.9 | L2 | Al menos 64 caracteres | Cumple | Hasta 256 |
| 6.2.10 | L2 | Sin rotación periódica | Cumple | No vence |
| 6.2.11 | L2 | Palabras del contexto aplicadas al crear | Cumple | `contrasena-segura.ts`, con sustituciones típicas; docs/03 §41 |
| 6.2.12 | L2 | Contra contraseñas filtradas | Cumple | Pwned Passwords por k-anonimato con relleno; falla cerrado (503, B78) |
| 6.3.1 | L1 | Controles contra credential stuffing y fuerza bruta | Cumple | Límites por conexión, correo y conexión y correo; bloqueo progresivo (docs/03 §11). Al activar el TOTP, 10 contraseñas nuevas por cuenta cada 15 min (docs/03 §41) |
| 6.3.2 | L1 | Sin cuentas por defecto | Cumple | Las cuentas solo las crea la consola, con contraseña al azar que vence en 24 h |
| 6.3.3 | L2 | MFA o justificación documentada | Riesgo aceptado | Admin: contraseña + TOTP detrás de Access (cumple). Cliente: la lista 2 se abre con el documento y el código al correo, un solo factor, por decisión del negocio (CLAUDE.md regla 5, ADR-010, B78) |
| 6.3.4 | L2 | Sin vías no documentadas | Cumple | `GuardiaAdmin` global protege toda ruta nueva; el JWT de Access se exige en todo `/admin-api` (ADR-032) |
| 6.4.1 | L1 | Secretos iniciales al azar y de vida corta | Cumple | Contraseña de la consola de 144 bits, 24 h para enrolar y cambio obligatorio al activar el TOTP (docs/03 §41) |
| 6.4.2 | L1 | Sin pistas ni preguntas secretas | Cumple | No existen |
| 6.4.3 | L2 | El restablecimiento no salta el MFA | Cumple | Solo por consola en el servidor; obliga a enrolar el TOTP de nuevo |
| 6.4.4 | L2 | Recuperar un factor con verificación como la del alta | Cumple | `restablecer` por consola, igual que `crear`. Desde la 0.20, en Mi cuenta se cambia la app sin la vieja con la contraseña y un código de recuperación (un factor de respaldo que se gasta); al activarla se cierran las demás sesiones y llega un aviso al correo (ADR-042) |
| 6.5.1 | L2 | Códigos de respaldo, fuera de banda y TOTP de un solo uso | Cumple | `totpUltimoPaso`; los códigos de recuperación se consumen; el código al correo es de un uso |
| 6.5.2 | L2 | Respaldo de menos de 112 bits con hash y sal | Cumple | Códigos de 120 bits con SHA-256 (`api/auth-admin/codigos.ts`, docs/03 §11) |
| 6.5.3 | L2 | Generados con CSPRNG | Cumple | `randomBytes` |
| 6.5.4 | L2 | Al menos 20 bits | Cumple | Código al correo de 6 dígitos (unos 20 bits; anotado en B78) |
| 6.5.5 | L2 | Fuera de banda 10 min; TOTP 30 s | Riesgo aceptado | `VIGENCIA_CODIGO_MS` de 10 min (cumple). TOTP de 30 s con ±1 paso por el reloj del celular: un código vale hasta unos 90 s, una sola vez (`totpUltimoPaso`, B78) |
| 6.6.1 | L2 | SMS o voz con teléfono validado | No aplica | Sin SMS ni voz |
| 6.6.2 | L2 | Código atado a su solicitud y de un uso | Cumple | HMAC del código atado a su sesión (docs/03 §15) |
| 6.6.3 | L2 | Códigos con límite de intentos | Cumple | 5 intentos reservados y límite por IP (docs/03 §15) |
| 6.8.1 | L2 | Sin suplantación entre proveedores de identidad | Cumple | Un solo IdP (Access); la identidad sale de la sesión propia (`correoAccess` solo va a la auditoría) |
| 6.8.2 | L2 | Firmas de aserciones validadas | Cumple | RS256 contra el JWKS del equipo (`api/auth-admin/access.ts`) |
| 6.8.3 | L2 | SAML de un solo uso | No aplica | Sin SAML |
| 6.8.4 | L2 | Fuerza del IdP verificada o respaldo documentado | Cumple | La API no confía en el método de Access: exige su propio TOTP (ADR-032) |

## V7. Sesiones

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 7.1.1 | L2 | Inactividad y vida máxima documentadas | Cumple | Admin 30 min y 8 h (docs/03 §11 y §17); cliente 12 h sin inactividad, a decidir en B32 |
| 7.1.2 | L2 | Sesiones simultáneas documentadas | Cumple | Sin tope: el admin las ve y las cierra en Mi cuenta (hasta 50 en la lista) y la consola cierra todas (docs/03 §41) |
| 7.1.3 | L2 | SSO con vida y cierre documentados | Cumple | La sesión de Access es aparte de la del panel (ADR-032, docs/05 §4) |
| 7.2.1 | L1 | Token verificado en el servidor | Cumple | Sesión en la BD; solo el SHA-256 del token |
| 7.2.2 | L1 | Tokens dinámicos | Cumple | `nuevoToken` por sesión |
| 7.2.3 | L1 | Tokens de 128 bits o más con CSPRNG | Cumple | 256 bits con `randomBytes(32)` |
| 7.2.4 | L1 | Token nuevo al autenticarse | Cumple | Rotación al ingresar y al reautenticar (docs/03 §11 y §12) |
| 7.3.1 | L2 | Vencimiento por inactividad | Cumple / Pendiente del usuario | Admin: 30 min. Cliente: B32 |
| 7.3.2 | L2 | Vida máxima absoluta | Cumple | Admin 8 h; cliente 12 h |
| 7.4.1 | L1 | Al salir, el token deja de servir | Cumple | `revokedAt` en la BD |
| 7.4.2 | L1 | Al desactivar una cuenta se cierran sus sesiones | Cumple | Cliente: `clientes.service.ts` llama a `cerrarSesionesDe`. Admin: no hay baja; se retira de Access y con `restablecer`, que cierra sus sesiones |
| 7.4.3 | L2 | Tras cambiar un factor, cerrar las demás sesiones | Cumple | El cambio de contraseña las cierra sin preguntar; `restablecer` también. Desde la 0.20, cambiar la app autenticadora o el correo en Mi cuenta también las cierra (ADR-042) |
| 7.4.4 | L2 | Salir visible | Cumple | Salir desde el marco del panel (`admin/componentes/marco-panel.tsx`) y desde el chat (`web/app/asesor/asesor.tsx`) |
| 7.4.5 | L2 | El admin cierra sesiones de una cuenta o de todas | Cumple | `cerrar-sesiones --correo` y `--todas --confirmar` (`api/auth-admin/cli.ts`) |
| 7.5.1 | L2 | Reautenticación antes de cambiar datos sensibles | Cumple | `@Reautenticacion` en contraseña, códigos, claves de IA y lo demás de docs/03 §12 |
| 7.5.2 | L2 | Ver y cerrar sesiones propias con reautenticación | Cumple | «Sesiones abiertas» en Mi cuenta (`admin/app/(panel)/cuenta/page.tsx`), también las pendientes, marcadas sin el código de la app (ADR-035). «Cerrar la sesión en todos los equipos» no pide reautenticación: solo cierra las propias, incluida la actual |
| 7.6.1 | L2 | Vida entre la app y el IdP documentada | Cumple | ADR-032 |
| 7.6.2 | L2 | Crear una sesión exige una acción del usuario | Cumple | Ingreso explícito; Access no abre la sesión del panel |

## V8. Autorización

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 8.1.1 | L1 | Reglas de acceso documentadas | Cumple | Un solo rol de admin (ADR-007); el cliente solo ve su sesión y su lista (ADR-011) |
| 8.1.2 | L2 | Restricciones por campo documentadas | Cumple | Esquemas de edición por entidad (ADR-008); el cliente nunca recibe otra lista |
| 8.2.1 | L1 | Funciones solo con permiso explícito | Cumple | `GuardiaAdmin` y guardia de la sesión del cliente |
| 8.2.2 | L1 | Datos de cada elemento con permiso | Cumple | Carrito, cotizaciones y votos filtrados por la sesión dueña (docs/03 §30 y §31) |
| 8.2.3 | L2 | Campos con permiso | Cumple | Precios solo de la lista atada a la sesión (docs/03 §16 y §24) |
| 8.3.1 | L1 | Autorización en el servidor | Cumple | Toda decisión en la API |
| 8.4.1 | L2 | Aislamiento entre inquilinos | No aplica | Un solo inquilino |

## V9. Tokens autocontenidos

Solo el JWT de Cloudflare Access ([ADR-032](adr/032-cloudflare-access-y-origin-pulls.md), `api/auth-admin/access.ts`).

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 9.1.1 | L1 | Firma validada antes de usar el contenido | Cumple | Verificación RS256 primero |
| 9.1.2 | L1 | Solo algoritmos permitidos; nunca `none` | Cumple | Solo RS256; `crit` se rechaza |
| 9.1.3 | L1 | Claves solo de fuentes preconfiguradas | Cumple | JWKS de `ACCESS_EQUIPO`; `jku`, `x5u` y `jwk` se ignoran |
| 9.2.1 | L1 | Ventana de validez (`nbf`, `exp`) | Cumple | Con holgura corta (`access.test.ts`) |
| 9.2.2 | L2 | Tipo y propósito correctos | Cumple | `iss` y `aud` |
| 9.2.3 | L2 | Audiencia propia | Cumple | `ACCESS_AUD` |
| 9.2.4 | L2 | Audiencia exacta si se comparte la clave | Cumple | El panel y Kuma tienen `aud` distintos |

## V10. OAuth y OIDC

El sistema no es cliente, servidor de autorización ni proveedor OAuth u OIDC. Cloudflare Access hace de IdP externo delante del panel y su JWT se trata en V6.8 y V9.

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 10.1.1 | L2 | Tokens solo a quien los necesita | Cumple | El JWT de Access solo llega a la API; Caddy no lo guarda en el log |
| 10.1.2 | L2 | Respuestas de autorización de la misma sesión | No aplica | Sin flujo OAuth propio |
| 10.2.1–10.2.2 | L2 | Cliente OAuth: PKCE o `state`; mix-up | No aplica | Sin cliente OAuth |
| 10.3.1 | L2 | El recurso acepta solo tokens de su audiencia | Cumple | `ACCESS_AUD` |
| 10.3.2 | L2 | Autorización por claims delegados | No aplica | La autorización sale de la sesión propia |
| 10.3.3 | L2 | Usuario por `iss` y `sub` | Cumple | El correo de Access solo va a la auditoría |
| 10.3.4 | L2 | Fuerza de autenticación (`acr`, `amr`) | No aplica | La API exige su propio TOTP (6.8.4) |
| 10.4.1–10.4.11 | L1–L2 | Servidor de autorización | No aplica | No lo hay |
| 10.5.1–10.5.5 | L2 | Cliente OIDC | No aplica | No lo hay |
| 10.6.1–10.6.2 | L2 | Proveedor OIDC | No aplica | No lo hay |
| 10.7.1–10.7.3 | L2 | Consentimiento OAuth | No aplica | No lo hay |

## V11. Criptografía

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 11.1.1 | L2 | Política de gestión de claves | Cumple | Inventario de abajo y docs/05 §5 (secretos); la rotación de `MASTER_KEY` con recifrado está pendiente (docs/03 §11) |
| 11.1.2 | L2 | Inventario criptográfico | Cumple | Abajo |
| 11.2.1 | L2 | Implementaciones validadas | Cumple | `node:crypto` (OpenSSL); restic |
| 11.2.2 | L2 | Diseño para cambiar algoritmos y claves | Riesgo aceptado | Los secretos guardan la versión de la clave (`MASTER_KEY_VERSION`), pero falta el recifrado (docs/03 §11) |
| 11.2.3 | L2 | Al menos 128 bits de seguridad | Cumple | AES-256, SHA-256 y RS256. HMAC-SHA1 solo en el TOTP (RFC 6238); SHA-1 solo para el prefijo de Pwned Passwords, que no protege nada |
| 11.3.1 | L1 | Sin ECB ni rellenos débiles | Cumple | AES-256-GCM (`api/comun/cifrado.ts`) |
| 11.3.2 | L1 | Cifrados y modos aprobados | Cumple | AES-256-GCM |
| 11.3.3 | L2 | Cifrado autenticado | Cumple | GCM con etiqueta de 16 bytes y datos asociados |
| 11.4.1 | L1 | Solo hashes aprobados; sin MD5 | Cumple | Sin MD5 |
| 11.4.2 | L2 | Contraseñas con KDF costosa | Cumple | Argon2id m = 64 MiB, t = 3, p = 1 |
| 11.4.3 | L2 | Hashes de integridad de 256 bits | Cumple | SHA-256 |
| 11.4.4 | L2 | Claves derivadas de contraseñas con KDF | Cumple | Solo restic (scrypt); la app no deriva claves de contraseñas |
| 11.5.1 | L2 | Valores no adivinables con CSPRNG y 128 bits | Cumple | Tokens de 256 bits; los UUID nunca hacen de secreto; `Math.random` solo decide la limpieza del limitador |
| 11.6.1 | L2 | Claves y firmas con algoritmos aprobados | Cumple | RS256 de Access; firmas de cosign con llave propia en el despliegue (ADR-031) |

### Inventario criptográfico (11.1.2)

| Uso | Algoritmo | Clave o secreto | Dónde vive | Rotación |
| --- | --- | --- | --- | --- |
| Contraseñas del admin | Argon2id (m = 64 MiB, t = 3, p = 1), formato PHC | — | Columna `passwordHash` | Al cambiar la contraseña |
| Secreto TOTP y claves de IA | AES-256-GCM, nonce de 12 bytes y datos asociados | `MASTER_KEY` (32 bytes) | Secreto de Docker en el VPS (docs/05 §5) | Pendiente: recifrado (docs/03 §11) |
| TOTP | HMAC-SHA1, 6 dígitos y 30 s (RFC 6238) | Secreto de 160 bits por admin | Cifrado en la BD | Al restablecer |
| Tokens de sesión (admin y cliente) | 256 bits de `randomBytes`; en la BD su SHA-256 | — | Cookie `__Host-` | En cada ingreso y reautenticación |
| Token CSRF del panel | HMAC-SHA-256 con el token de sesión como clave | Token de sesión | Memoria del panel | Con la sesión |
| Código al correo, limitador y etiqueta del cliente | HMAC-SHA-256 con una subclave por propósito (HKDF-SHA-256) | Derivadas de `MASTER_KEY` (`api/identificacion/huellas.ts`) | Memoria de la API | Con `MASTER_KEY` |
| Códigos de recuperación | 120 bits; SHA-256 | — | Columna `recoveryCodesHash` | Al regenerarlos |
| JWT de Cloudflare Access | RS256 (verificación) | Claves de Cloudflare (JWKS) | Cloudflare | Cloudflare |
| TLS Cloudflare → origen | Certificado de origen de Cloudflare y Authenticated Origin Pulls por zona | Clave del certificado y CA propia | Secretos de Caddy (docs/05 §4) | Manual (docs/05 §4) |
| TLS del visitante | El de Cloudflare | Cloudflare | Cloudflare | Cloudflare |
| Respaldos | restic (AES-256 con Poly1305; scrypt para la contraseña) | Contraseña del repositorio | Archivo de root en el VPS y copia del usuario (docs/05 §8) | Manual |
| Imágenes del despliegue | Firma de cosign con llave propia, sin registro público | `COSIGN_PRIVATE_KEY` y su contraseña | Secretos de GitHub; `cosign.pub` en el VPS (docs/05 §5 y §6) | Manual |
| Contraseñas filtradas | SHA-1 de la contraseña, solo los 5 primeros caracteres salen (k-anonimato) | — | — | — |

## V12. Comunicación segura

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 12.1.1 | L1 | Solo versiones de TLS recomendadas | Pendiente de producción | Mínimo de TLS de Cloudflare y de Caddy; se revisa con SSL Labs |
| 12.1.2 | L2 | Solo suites recomendadas | Pendiente de producción | Igual que 12.1.1 |
| 12.1.3 | L2 | Certificados de cliente mTLS validados | Cumple | Caddy exige el certificado de Authenticated Origin Pulls de la zona (ADR-032) |
| 12.2.1 | L1 | TLS hacia los servicios externos | Cumple | HTTPS a los proveedores; SMTP con TLS 1.2 o más (`api/identificacion/correo.ts`) |
| 12.2.2 | L1 | Certificados públicos en servicios externos | Cumple | Cloudflare en el borde |
| 12.3.1 | L2 | TLS en todas las conexiones internas | Riesgo aceptado | B78: Caddy → API y API → PostgreSQL van sin TLS dentro de redes de Docker separadas |
| 12.3.2 | L2 | Los clientes TLS validan el certificado | Cumple | Node valida por defecto; no se desactiva en ningún lado |
| 12.3.3 | L2 | TLS en servicios HTTP internos | Riesgo aceptado | Igual que 12.3.1 |
| 12.3.4 | L2 | Certificados internos de confianza acotada | Cumple | El certificado de origen solo lo acepta Cloudflare; la CA de Origin Pulls solo existe para esto |

## V13. Configuración

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 13.1.1 | L2 | Comunicaciones documentadas | Cumple | Inventario de abajo |
| 13.2.1 | L2 | Comunicaciones del backend autenticadas sin credenciales fijas | Riesgo aceptado | B78: PostgreSQL usa una contraseña en un secreto de Docker |
| 13.2.2 | L2 | Cuentas del backend con mínimo privilegio | Cumple | Usuario de la app sin DDL; dueño aparte para migrar (`infra/postgres/init/02-roles.sh`) |
| 13.2.3 | L2 | Sin credenciales por defecto | Cumple | `infra/scripts/crear-secretos.sh` las genera al azar |
| 13.2.4 | L2 | Lista de sistemas externos permitidos | Riesgo aceptado | B78: sin filtro de salida; el código solo llama a los hosts del inventario |
| 13.2.5 | L2 | Lista de salida en el servidor web | Riesgo aceptado | Igual que 13.2.4 |
| 13.3.1 | L2 | Secretos en un gestor dedicado | Riesgo aceptado | B78: secretos de Docker con permisos 600 y secretos de GitHub, sin bóveda |
| 13.3.2 | L2 | Mínimo privilegio sobre los secretos | Cumple | Cada contenedor recibe solo los suyos (ADR-031) |
| 13.4.1 | L1 | Sin `.git` accesible | Cumple | `.dockerignore`; Caddy solo enruta `/api/cliente/*`, `/api/health` y `/admin-api/*` |
| 13.4.2 | L2 | Sin modo de depuración en producción | Cumple | `NODE_ENV=production` en las imágenes |
| 13.4.3 | L2 | Sin listados de carpetas | Cumple | Caddy no sirve archivos |
| 13.4.4 | L2 | TRACE desactivado | Cumple | TRACE y TRACK responden 405 en Caddy |
| 13.4.5 | L2 | Documentación y monitoreo no expuestos | Cumple | Sin Swagger; Kuma detrás de Access; la ruta interna no se alcanza con `..` (`access-http.test.ts`) |

### Inventario de comunicaciones (13.1.1)

| Origen | Destino | Para qué | Protocolo |
| --- | --- | --- | --- |
| Visitante | Cloudflare → Caddy (443) | Web, panel y Kuma | HTTPS; origen con certificado de Cloudflare y Origin Pulls |
| Caddy | web, admin, API (red `borde-*`) | Proxy | HTTP interno (12.3.1) |
| API y worker | PostgreSQL (red `datos`) | BD | TCP interno (12.3.1) |
| API y worker | `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com` | Modelos y embeddings, según el agente | HTTPS sin seguir redirecciones |
| API | `challenges.cloudflare.com` | Turnstile | HTTPS sin seguir redirecciones |
| API | `api.pwnedpasswords.com` | Contraseñas filtradas | HTTPS; falla cerrado |
| API | `<ACCESS_EQUIPO>/cdn-cgi/access/certs` | JWKS de Access | HTTPS |
| API y worker | Servidor de `SMTP_URL` (por definir, docs/07) | Código al correo, cotizaciones y alertas de gasto | SMTP con TLS 1.2 o más |
| API y worker | Sentry (`SENTRY_DSN`, opcional) | Errores sin datos personales | HTTPS |
| Worker | Caddy :8080 en `aviso-kuma` → Kuma | Avisos del borrado de cada noche, del correo y del chat con la IA, que revisa la API (solo `GET /api/push/<ficha>`, ADR-049) | HTTP interno sin redirecciones |
| Respaldos (host) | Kuma (interno) y B2 o R2 | Aviso y copia cifrada | HTTP interno; HTTPS |
| VPS | GHCR | Imágenes firmadas (se verifican con `cosign.pub`) | HTTPS |
| VPS | Repositorios del sistema | Actualizaciones | HTTPS |

## V14. Protección de datos

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 14.1.1 | L2 | Datos sensibles clasificados | Cumple | docs/03 §1 |
| 14.1.2 | L2 | Requisitos por nivel (cifrado, retención) | Pendiente del usuario | Cifrado y acceso en docs/03 §2 y §4; la retención espera la política de datos (B31) |
| 14.2.1 | L1 | Datos sensibles nunca en la URL | Riesgo aceptado | Documento, correo y código van en el cuerpo; Caddy y la API no guardan la consulta. Queda en B78 la `q` de búsqueda del panel en el historial del navegador |
| 14.2.2 | L2 | Sin caché de datos sensibles en el servidor | Cumple | `Cache-Control: no-store` en la API |
| 14.2.3 | L2 | Sin datos sensibles a terceros no confiables | Cumple | Sin analítica; a la IA y a Sentry no van datos personales (docs/03 §26 y §40) |
| 14.2.4 | L2 | Controles según el nivel | Cumple | docs/03 §2 |
| 14.3.1 | L1 | Datos del cliente borrados al terminar la sesión | Riesgo aceptado | La web solo guarda en `sessionStorage` el borrador del mensaje, atado al cliente y con vigencia (docs/03 §32); el panel no guarda nada |
| 14.3.2 | L2 | Cabeceras anti-caché | Cumple | `no-store` |

## V15. Codificación y arquitectura seguras

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 15.1.1 | L1 | Plazos de remediación documentados | Cumple | Propuesta de abajo |
| 15.1.2 | L2 | SBOM | Cumple | `sbom: true` y `provenance: true` en `deploy.yml`; `pnpm-lock.yaml` |
| 15.1.3 | L2 | Funciones costosas documentadas | Cumple | Argon2 con tope de concurrencia (docs/03 §11), Excel en hilo aislado (§14), IA con tope de gasto (§27) |
| 15.2.1 | L1 | Componentes al día según los plazos | Cumple | Dependabot, `pnpm audit` en la CI y Trivy en el despliegue |
| 15.2.2 | L2 | Defensas contra funciones costosas | Cumple | Igual que 15.1.3, más los límites por sesión e IP |
| 15.2.3 | L2 | Sin código de prueba en producción | Cumple | `pnpm deploy --prod` (`infra/docker/node.Dockerfile`); las pruebas no se compilan a `dist` |
| 15.3.1 | L1 | Solo los campos necesarios | Cumple | `select` explícito y objetos de respuesta armados a mano |
| 15.3.2 | L2 | Sin seguir redirecciones en llamadas salientes | Cumple | `redirect: 'error'` en los proveedores de IA, Turnstile, Pwned Passwords y el JWKS de Access |
| 15.3.3 | L2 | Contra asignación masiva | Cumple | Objetos estrictos de Zod |
| 15.3.4 | L2 | IP original de una fuente confiable | Cumple | Igual que 4.1.3 |
| 15.3.5 | L2 | Tipos verificados y comparaciones estrictas | Cumple | TypeScript estricto y Zod |
| 15.3.6 | L2 | Sin contaminación de prototipos | Cumple | Fastify parsea con `secure-json-parse`; Zod rechaza claves desconocidas |
| 15.3.7 | L2 | Sin contaminación de parámetros HTTP | Cumple | Un parámetro repetido llega como lista y Zod lo rechaza |

### Plazos de remediación (15.1.1)

**Propuesta, a validar con Interoffice (context/12 B78):**

| Severidad (CVSS o Dependabot) | Plazo desde que se conoce |
| --- | --- |
| Crítica | 7 días |
| Alta | 30 días |
| Media | 90 días |
| Baja | En la siguiente actualización de dependencias |

Las fuentes son Dependabot, `pnpm audit` en la CI y Trivy en `deploy.yml`, que detiene el despliegue con una vulnerabilidad crítica o alta que tenga arreglo (`--severity HIGH,CRITICAL --ignore-unfixed`). Si no hay versión arreglada, se anota el riesgo en context/12 con la fecha y la mitigación, como se hizo con los overrides de `glob` y `uuid`.

## V16. Registro de eventos y errores

| ID | Nivel | Requisito (paráfrasis) | Estado | Evidencia |
| --- | --- | --- | --- | --- |
| 16.1.1 | L2 | Inventario de registros | Cumple | Abajo |
| 16.2.1 | L2 | Cuándo, dónde, quién y qué | Cumple | Logs de pino con hora, ruta, estado e id; `AuditLog` con actor, IP, acción, entidad, antes y después |
| 16.2.2 | L2 | Relojes sincronizados y UTC | Cumple | `timedatectl set-ntp true` (`infra/vps/endurecer.sh`); hora en epoch ms; las columnas son `TIMESTAMP(3)` sin zona, siempre en UTC por convención (Prisma escribe las fechas en UTC) |
| 16.2.3 | L2 | Solo destinos del inventario | Cumple | Abajo |
| 16.2.4 | L2 | Formato común | Cumple | JSON en la API, el worker y Caddy |
| 16.3.1 | L2 | Autenticación exitosa y fallida con el factor | Cumple | `admin.login` con el método y `admin.login_fallido` con el motivo (docs/03 §11); intentos del cliente en §15 |
| 16.3.2 | L2 | Fallas de autorización | Cumple | 401 y 403, incluidos los rechazos de Access, en el log de cada solicitud |
| 16.3.3 | L2 | Intentos de saltar validación o anti-automatización | Cumple | Regla de cada 429, Turnstile fallido y CSRF rechazado (docs/03 §12 y §15) |
| 16.3.4 | L2 | Errores inesperados y fallas de controles | Cumple | 5xx al log y a Sentry (docs/03 §40) |
| 16.4.1 | L2 | Datos codificados contra inyección en logs | Cumple | JSON de pino |
| 16.4.2 | L2 | Logs protegidos contra acceso y cambios | Cumple | Driver `local` de Docker solo para root; la app solo inserta en `AuditLog` |
| 16.4.3 | L2 | Logs a un sistema separado | Riesgo aceptado | B78: quedan en el VPS; solo los errores salen a Sentry |
| 16.5.1 | L2 | Mensaje genérico ante errores | Cumple | Formato único con el id de la solicitud (docs/03 §10) |
| 16.5.2 | L2 | Seguir operando si falla algo externo | Cumple | Reintentos y modelo de respaldo de la IA (ADR-016); correo con reintentos en el worker. Turnstile y Pwned Passwords fallan cerrado a propósito |
| 16.5.3 | L2 | Fallar de forma segura | Cumple | Sin transacción a medias cuando la validación falla |

### Inventario de registros (16.1.1)

| Capa | Qué registra | Formato | Dónde | Quién lo ve | Retención |
| --- | --- | --- | --- | --- | --- |
| Caddy | Acceso y errores: método, URI **sin la consulta**, estado, duración e IP; sin cookies, `Authorization`, `Referer` ni cabeceras de Access. El filtro va en el log por defecto, así que también cubre el de errores (`infra/caddy/probar.sh` lo prueba) | JSON | Logs de Docker (driver `local`, 5 × 10 MB) | root del VPS | Rotación de Docker |
| API | Una línea por solicitud con el **patrón** de la ruta, estado, duración e id; errores con lista blanca; datos sensibles ocultos (docs/03 §10 y §11) | JSON de pino | Logs de Docker | root del VPS | Rotación de Docker |
| Worker | Trabajos de pg-boss, importaciones, correo y evaluador | JSON de pino | Logs de Docker | root del VPS | Rotación de Docker |
| Auditoría | Acciones del admin y de la consola con antes y después; lecturas sensibles (docs/03 §5, §12 y §22) | Filas de `AuditLog` | PostgreSQL | Admins, en el visor | Pendiente (B31) |
| Errores | Tipo, código y pila, sin datos personales | Evento de Sentry | Sentry (opcional) | Cuenta del usuario | La de Sentry |
| Respaldos | Resultado y prueba de restauración | journal de systemd y aviso a Kuma | VPS | root del VPS | La del journal |
| Disponibilidad | Estado de las URL | Uptime Kuma | VPS | Detrás de Access | La de Kuma |

## Escaneo externo (pendiente de producción)

Cuando exista el VPS (1.5), antes de abrir el sitio:

- **SSL Labs** en `DOMINIO_WEB` y `DOMINIO_ADMIN`: nota A o más (12.1.1, 12.1.2).
- **securityheaders.com** en los dos: A o más (3.4.x).
- **nmap** contra la IP del VPS desde afuera: solo 443 (80 si se deja) y SSH restringido (`infra/vps/verificar.sh`).
- Revisar que Cloudflare redirija HTTP a HTTPS (4.1.2) y que el mínimo de TLS sea 1.2.

El resultado se anota en este archivo con la fecha.
