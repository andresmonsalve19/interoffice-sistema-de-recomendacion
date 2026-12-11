# Changelog

Todos los cambios relevantes del proyecto se documentan aquí.
Formato: [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Versionado: [SemVer](https://semver.org/lang/es/). Flujo: [docs/08](docs/08-flujo-git-y-versionado.md).

## [Unreleased]

### Agregado
- Flujo de Git: ramas `main` (protegida), `dev` y ramas de trabajo; hooks de formato de commits, protección de `main` y detección de secretos; scripts de ramas, integración y release; agente `git-github`.
- Memoria del proyecto en `context/`: empresa, reunión, catálogo (87 productos con imagen), condiciones, garantía, advertencias, listas de precios, clientes e inventario ficticios, requerimientos, glosario, pendientes y mapeo catálogo ↔ lista.
- Planeación en `docs/`: plan maestro por fases, arquitectura, seguridad, agentes de IA, guía de despliegue en Hostinger, alternativas de hosting y checklist de cuentas.
- Agentes de desarrollo en `.claude/agents/`, skills del proyecto y `CLAUDE.md`.
- Monorepo pnpm + Turborepo: `apps/web`, `apps/admin` (Next.js 16), `apps/api` (NestJS 12 + Fastify, `GET /api/health`), `apps/worker` (pg-boss) y `packages/shared` (DV del NIT), `db` y `ai`.
- Calidad: TypeScript estricto, ESLint con tipos, Prettier, Vitest y lint-staged en el hook `pre-commit`.
- CI en GitHub Actions: formato, lint, tipos, pruebas, build, `pnpm audit`, integración con PostgreSQL + pgvector y gitleaks; Dependabot para npm, acciones e imágenes Docker.
- Entorno Docker de desarrollo: PostgreSQL + pgvector, Mailpit, API, worker, web y admin con healthchecks.
- ADR-001 (stack) y ADR-002 (estructura y convenciones).
- Esquema de datos con Prisma 7 (`packages/db`) y migración inicial: admin, clientes, catálogo, listas, cotizaciones, IA e importación (ADR-003). Scripts `pnpm db:migrate`, `db:deploy` y `db:status`.
- Seed de datos ficticios (`pnpm db:semilla`): 156 productos, 87 imágenes, 7 paquetes, listas 1 y 2, 474 compatibilidades de context/13 y 65 clientes, todo `esPrueba`. Solo corre con `NODE_ENV=development|test` contra una base local, y se niega si hay datos reales. Nuevo `context/data/catalogo.csv` derivado de context/03 + 13 (sin las notas editoriales).
- `@interoffice/db` exporta la normalización de claves naturales (`normalizarEspacios`, `slug`, `normalizarCodigo`, `claveProducto`, `clavePaquete`) para el seed y los importadores.
- CI verifica los conteos del seed y sus guardas (`scripts/db/verificar-semilla.sh`).
- Paquete `@interoffice/importacion` con el parser del Excel actual de listas de precios: celdas combinadas → secciones y paquetes, encabezado "RFERENCIA", duplicados y precios inválidos como errores por fila. Usa la misma clave natural que la BD (`@interoffice/db/normalizacion`) para los duplicados. Con los 2 Excel de `assets/` produce exactamente `context/data/listas-precios.csv` (`pnpm --filter @interoffice/importacion listas:csv`).
- Lector de la plantilla de clientes (`leerClientes`): tipo, documento, DV del NIT (algoritmo DIAN), nombre, correo y lista, con errores y avisos por fila. El documento repetido es un error; el mismo número con otro tipo o un correo compartido, un aviso.
- Plantillas descargables de clientes, lista de precios y stock (`crearPlantilla`), con lista desplegable, formato de texto para documentos y códigos, y una hoja INSTRUCCIONES con ejemplos ficticios. CLI `plantillas <carpeta>` y `clientes:revisar <archivo>`.
- La lista de precios se busca en la hoja que tiene el encabezado; las demás hojas se ignoran (con un aviso si tienen contenido).
- `@interoffice/shared` normaliza el documento (`normalizarDocumento`: sin puntos, espacios ni ceros a la izquierda) y valida el correo (`esCorreoValido`); la importación de clientes usa esas reglas.
- `plantillaClientes(listas)`: la plantilla de clientes ofrece solo las listas de precios que existen.
- `leerClientesAislado` y `leerListaPreciosAislado`: el análisis corre en un `worker_thread` con tope de memoria y tiempo límite (60 s).
- Lector de la plantilla de stock (`leerStock`, tarea 2.5): código y referencia con la clave de la BD, estado de context/09 coherente con el stock (las mismas reglas que los CHECK de la BD), DISPONIBLE DESDE para PROXIMAMENTE (con otro estado se importa con un aviso, context/12 B18) y aviso si la fecha ya pasó o falta (B19). Sin fórmulas ni celdas combinadas. Versión aislada `leerStockAislado` y CLI `stock:revisar <stock> [lista]`.
- `cruzarStock`: cada fila de stock debe corresponder a un producto (de la lista o de la BD); los productos sin fila se avisan.
- Embeddings del catálogo (tarea 2.6, ADR-005): tabla `ProductEmbedding` con `vector(1536)` de OpenAI `text-embedding-3-small`, recálculo solo de lo que cambió (hash del texto y del modelo), búsqueda exacta por distancia coseno de los productos activos y comando `pnpm --filter @interoffice/worker embeddings productos | buscar | aceptacion`.
- ADR-004: importación de Excel con revisión estricta y análisis aislado.
- Plantillas llenas con datos ficticios (`pnpm --filter @interoffice/importacion plantillas:llenas`) para guardarlas en Excel de escritorio, y una prueba que exige que se lean igual que las que arma el código (tarea 2.7, context/12 B17).
- Autenticación del admin (tarea 3.2, ADR-006): `/admin-api/auth/*` (login, TOTP, códigos de recuperación, enrolamiento, sesión y logout), sesiones en la BD con cookie `__Host-`, guardia global que protege `/admin-api` por defecto y consola `pnpm --filter @interoffice/api admin crear|restablecer`. Migraciones `totp_ultimo_paso` e `intentos_y_enrolamiento`. La API exige `MASTER_KEY` y Node ≥ 24.7.
- Autorización del admin (tarea 3.3, ADR-007): `POST /admin-api/auth/reautenticar` y `@Reautenticacion()` para acciones sensibles; `POST /admin-api/cuenta/contrasena` y `/cuenta/codigos-recuperacion`; `AuditoriaService` con antes y después filtrados y `GET /admin-api/auditoria` con filtros y cursor; token CSRF en las respuestas del login y de `GET /auth/sesion`.
- Base de la API (tarea 3.1): validación con Zod (`ValidacionZod`, mensajes en español), formato único de error (`ErrorApi`, `FiltroErrores`), logs JSON de pino con una línea por solicitud e id propio, y cabeceras de seguridad.

### Cambiado
- El admin tiene un solo rol con acceso completo (decisión del usuario, 3.3): se quitan `AdminUser.rol` y el tipo `RolAdmin` (migración `sin_roles_admin`) y la opción `--rol` de la consola. Las respuestas de la sesión ya no traen el rol.
- La revisión del .xlsx de `packages/importacion` queda partida en módulos (zip, libro, hoja, textos, estilos, paquete, XML, topes y presupuesto), con un solo parser de saxes, la decodificación UTF-8 estricta en todas las partes y una sola conversión de columnas (tarea 2.7, sin cambio de comportamiento).

### Seguridad
- Rol de base de datos de la app sin privilegios; imágenes fijadas por digest, sin root ni gestores de paquetes; dependencias con 7 días de madurez.
- Migraciones solo con el rol dueño; `AuditLog` de solo inserción y `_prisma_migrations` inaccesible para el rol de la app; reglas CHECK de integridad, verificadas en CI.
- `minimatch` 11.0.10 forzado en `@nestjs/cli` (GHSA-3924-r96c-gp9w, baja).
- `effect` 3.22.1 forzado en `@prisma/config` (ReDoS, Dependabot #2).
- Los Excel se revisan antes de abrirlos (docs/03 §9): ZIP estricto, descompresión real con topes y CRC, lista blanca de partes (sin macros, ActiveX ni objetos OLE), XML leído con saxes (el mismo parser de exceljs), topes del libro entero (hojas, filas, celdas, rangos combinados o validados, columnas y elementos) contra bombas de memoria, nombres definidos eliminados y un ZIP rearmado solo con lo revisado. Las fórmulas nunca se evalúan, y el CSV neutraliza los textos que Excel abriría como fórmula.
- La importación de clientes no repite documentos, nombres ni correos en sus mensajes ni en la salida del CLI (Ley 1581): solo fila y columna. La CLI tampoco imprime el nombre de la hoja.
- Revisión de seguridad de la importación (2.4, seis rondas; decisión en ADR-004). Estado final:
  - **Paquete:** relaciones y tipos de contenido canónicos (cada relación con su tipo y su parte de nombre fijo, también con ruta absoluta `/xl/...`), partes en UTF-8 válido, sin CDATA ni DOCTYPE.
  - **XML:** el libro, las hojas, los textos compartidos y los estilos con la estructura de ECMA-376 (elementos en su lugar y una vez, sin espacios de nombres cambiados ni `mc:AlternateContent` con datos), porque exceljs los leía distinto que Excel.
  - **Celdas:** filas y celdas numeradas en orden, tipos de celda de Excel, números limpios, lógicos `0`/`1`/`true`/`false`, `_xHHHH_` solo en los textos compartidos y en mayúsculas, y fórmulas sin textos compartidos ni en línea.
  - **Estilos y formatos:** estilo Normal en General, formatos integrados o definidos una vez, sin `\` que oculte dígitos. Precio por **lista cerrada** de formatos; código y referencia solo General o Texto, enteros de hasta 11 cifras. Clientes: solo General, Texto, `0` y `#,##0`.
  - **Topes:** texto del libro medido por celda como lo arma exceljs (cada uso de un texto compartido y cada tramo con formato), textos acotados antes de leerlos, también en celdas combinadas.
  - **Lectores:** encabezados con columnas repetidas, ocultas o sin ancho rechazados; en clientes, fórmulas (vistas en el XML, también con hipervínculo) y celdas combinadas rechazadas.
  - **Aislamiento:** como mucho dos análisis a la vez y 8 en espera.
- El nombre del cliente y la nota del stock rechazan los caracteres de formato invisibles (`\p{Cf}`: inversión bidi, ancho cero), además de los de control.
- Un fallo inesperado en el hilo de análisis informa solo el tipo de error nativo (`TypeError`…) en `cause`, para el log interno.
- Auditoría de la importación de stock (2.5): se rechaza el sistema de fechas 1904 y un `<workbookPr>` fuera de su lugar (la fecha se veía 4 años corrida); un formato propio `mm-dd-yy` (exceljs lo confunde con la fecha corta regional, que se acepta con aviso); errores de Excel (`#N/A`) y tipos de dato que no corresponden; caracteres invisibles en código y referencia (stock y lista) y en grupo, descripción y sección de la lista (la descripción llega a la IA); el prefijo de idioma de las fechas va por lista cerrada. Los CLI neutralizan los caracteres de control antes de escribir en la terminal.
- Embeddings: a OpenAI solo va el texto de los productos; la clave llega por `OPENAI_API_KEY` al worker, y los errores del generador no llevan la clave, los textos ni la respuesta del proveedor.
- Mantenimiento de la importación (2.7): se rechaza una hoja que oculta los ceros (`showZeros="0"`: un stock 0 se veía vacío); `claveProducto` va como JSON, porque con `|` en el código dos productos distintos daban la misma clave; el CSV de `listas:csv` sale sin caracteres de control (un ESC escondido borraba líneas de la terminal) y cita el `;`, separador de Excel en Colombia.
- Auditoría de la 2.7 (alto, ya estaba en `dev`): un comentario en `xl/workbook.xml` engañaba la limpieza de los nombres definidos y se importaba una hoja oculta en vez de la que muestra Excel. Las partes de SpreadsheetML ya no aceptan comentarios ni instrucciones de procesamiento, y la limpieza se comprueba con el parser.
- `normalizarDocumento` no acepta coma decimal, separadores mezclados ni saltos de línea: "10.203.040,00" ya no se convierte en otro número.
- Admin (3.3, ADR-007, con revisión de código y de seguridad): CSRF con `Sec-Fetch-Site` en todo `/admin-api`, el `Origin` exacto del panel (`ADMIN_ORIGEN`, obligatoria en producción) y un token HMAC de la sesión en `X-CSRF-Token`; reautenticación (contraseña + TOTP, 5 min) que rota la sesión, cuenta para el bloqueo y no expulsa si la cuenta ya estaba bloqueada; cambiar la contraseña pide la actual, y ella y los códigos nuevos gastan la reautenticación en la misma sentencia; la auditoría guarda solo campos de una lista permitida y compara antes de recortar; los logs ocultan contraseñas y el token CSRF (docs/03 §12).
- Admin (3.2, con revisión de código y de seguridad): Argon2id (64 MiB, t = 3) con tope de cálculos y cola (503), TOTP obligatorio cifrado con AES-256-GCM y AAD, un código TOTP o de recuperación sirve una sola vez, bloqueo progresivo que una ráfaga no salta y que olvida los fallos de más de 24 h, el mismo 401 para toda credencial inválida, plazo de 24 h para el primer ingreso, rotación del token al pasar el segundo factor y auditoría sin correos ni secretos (docs/03 §11).
- API (3.1, con revisión de código y de seguridad): los errores no devuelven mensajes del framework, causas ni valores o claves recibidos, tampoco los del router ni las solicitudes ilegibles; un 5xx solo trae el id de la solicitud, y el `statusCode` de otra librería es un 500. Solo se acepta JSON (sin formularios ni texto plano: CSRF) con tope de 64 KB. Los logs llevan el patrón de la ruta, un error con lista blanca de propiedades y ocultan cabeceras de sesión, claves, documentos, correos, nombres y teléfonos. Todas las respuestas van con `no-store` (docs/03 §10).
- `unzipper` 0.12.5 forzado en `exceljs` (Zip Slip, alta). Quedan 2 avisos moderados (`uuid` y `glob`, dependencias de `exceljs`) cuyo parche es de versión mayor; no aplican al uso actual (uuid v4 sin búfer y glob sin rutas con llaves).
