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

### Seguridad
- Rol de base de datos de la app sin privilegios; imágenes fijadas por digest, sin root ni gestores de paquetes; dependencias con 7 días de madurez.
- Migraciones solo con el rol dueño; `AuditLog` de solo inserción y `_prisma_migrations` inaccesible para el rol de la app; reglas CHECK de integridad, verificadas en CI.
- `minimatch` 11.0.10 forzado en `@nestjs/cli` (GHSA-3924-r96c-gp9w, baja).
- `effect` 3.22.1 forzado en `@prisma/config` (ReDoS, Dependabot #2).
- Los Excel se revisan antes de abrirlos (docs/03 §9): ZIP estricto, descompresión real con topes y CRC, lista blanca de partes (sin macros, ActiveX ni objetos OLE), XML leído con saxes (el mismo parser de exceljs), topes del libro entero (hojas, filas, celdas, rangos combinados o validados, columnas y elementos) contra bombas de memoria, nombres definidos eliminados y un ZIP rearmado solo con lo revisado. Las fórmulas nunca se evalúan, y el CSV neutraliza los textos que Excel abriría como fórmula.
- La importación de clientes no repite documentos, nombres ni correos en sus mensajes ni en la salida del CLI (Ley 1581): solo fila y columna. La CLI tampoco imprime el nombre de la hoja.
- Revisión de seguridad de la importación (2.4, seis rondas): formato del precio por lista cerrada, formatos sin `\` que oculten dígitos, números de estilo canónicos, `_xHHHH_` y lógicos como los lee exceljs, UTF-8 estricto, ruta absoluta de las relaciones (openpyxl) y códigos de hasta 11 cifras; relaciones y tipos de contenido canónicos (Excel abría otra hoja u otros textos que los que leía exceljs), estilo Normal en General y formatos conocidos y únicos, filas y celdas numeradas en orden, fórmulas sin textos compartidos ni en línea, código y referencia de las listas solo General o Texto y enteros, y precios sin signos visibles; el libro, las hojas, los textos y los estilos deben tener la estructura de ECMA-376 (sin CDATA, espacios de nombres cambiados, `mc:AlternateContent` con datos, elementos repetidos o fuera de lugar, tipos de celda desconocidos ni números sucios), porque exceljs los leía distinto que Excel; formato del precio solo con número y `$`, y código y referencia sin formatos que cambien el texto; como mucho 8 análisis en espera; celdas y textos compartidos con la estructura de ECMA-376, porque exceljs juntaba valores y una celda podía mostrar en Excel un correo, documento o precio e importar otro; formatos que muestran otro valor rechazados (clientes: solo General, Texto, 0 y #,##0; precios sin textos con dígitos, escala ni porcentaje); como mucho dos análisis aislados a la vez; tope de texto del libro medido por celda como lo arma exceljs, con cada uso de un texto compartido y cada tramo con formato (archivos de 6 a 85 KB tardaban de 15 s a más de 5 min); textos acotados antes de leerlos, también en celdas combinadas; encabezados con columnas repetidas, ocultas o sin ancho rechazados; en clientes, fórmulas (vistas en el XML, también con hipervínculo), celdas combinadas y formatos que ocultan el valor rechazados.
- `normalizarDocumento` no acepta coma decimal, separadores mezclados ni saltos de línea: "10.203.040,00" ya no se convierte en otro número.
- `unzipper` 0.12.5 forzado en `exceljs` (Zip Slip, alta). Quedan 2 avisos moderados (`uuid` y `glob`, dependencias de `exceljs`) cuyo parche es de versión mayor; no aplican al uso actual (uuid v4 sin búfer y glob sin rutas con llaves).
