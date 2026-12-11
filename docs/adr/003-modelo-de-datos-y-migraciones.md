# ADR-003: Modelo de datos y migraciones con Prisma 7
- **Estado:** Aceptada
- **Fecha:** 2026-12-10
- **Relacionado:** [ADR-001](001-stack-tecnologico.md), [ADR-002](002-estructura-monorepo-y-convenciones.md), [docs/02 §4](../02-arquitectura.md), [docs/03](../03-seguridad.md)

## Contexto
La tarea 2.1 crea el esquema de la base de datos. Ese esquema guarda la lista de precios 2 y datos personales, así que la seguridad cuenta tanto como la comodidad. La fuente de los datos trae anomalías, como códigos duplicados o sin código ([context/12 A1–A3](../../context/12-pendientes-y-preguntas.md)), y el esquema no puede romperse por ellas.

## Decisión

### Herramienta
- **Prisma 7.10** (la última estable; la 8 sigue en RC):
  - El cliente se genera en `packages/db/src/generated/` con el generador `prisma-client` (ESM) y no se versiona.
  - Turborepo corre `generate` antes de `build`, `lint`, `typecheck` y `test`.
  - El cliente usa el adaptador `@prisma/adapter-pg` sobre `pg`, el mismo driver del healthcheck.
- **Sin scripts de instalación:** `prisma` y `@prisma/engines` están en `allowBuilds: false`. El CLI descarga el *schema engine* la primera vez que lo necesita y verifica su checksum.

### Fuente de verdad y convenciones
- La fuente de verdad del modelo es [`packages/db/prisma/schema.prisma`](../../packages/db/prisma/schema.prisma). `docs/02 §4` es solo un resumen.
- **Identificadores** UUIDv7: se ordenan por tiempo, pero dejan ver la fecha de creación y no reemplazan la verificación de permisos. Toda lectura comprueba que el recurso pertenece a la sesión, y `Quote.numero` solo se muestra.
- **Dinero** en COP, sin decimales y sin IVA: el precio unitario es `Int` y los totales de cotización son `BigInt`; la API necesitará un serializador para `BigInt`. El costo de IA es `Decimal(12,6)` en USD. No existe un campo "IVA incluido": la cotización copia la tasa que aplicó.
- **Producto = una fila vendible de la lista.**
  - Clave natural `(codigo, referencia)`. Para las filas sin código (adicionales, context/12 A3), la referencia es única.
  - `codigo` solo no es único (duplicados A1 y A2): se indexa y el importador avisa en vez de fallar.
  - `familia` agrupa las variantes de un modelo del catálogo (p. ej. las 15 de EVO EJ-260), y `atributos` distingue mecanismo × brazo. Reemplaza al `ProductOption` del borrador de docs/02.
- **Estado de inventario** con las definiciones de context/09, verificado contra `stock` (CHECK). `activo` (visible o no) va aparte, para no perder el estado al ocultar un producto.
- **Paquetes:**
  - cada `PriceListItem` apunta a un producto **o** a un paquete, nunca a los dos;
  - la clave del paquete se deriva de los códigos que lo forman, no de las filas del Excel;
  - el importador en modo UPSERT debe cerrar los paquetes que desaparecen.
- **Índices únicos parciales** (vista previa `partialIndexes`): una lista por defecto, un prompt ACTIVO por agente y una clave de IA activa por proveedor.
- **Listas y OTP:** `requiereOtp` vale `true` por defecto, y un CHECK exige que toda lista que no es la de defecto lo pida y que la de defecto no lo pida. Una lista nueva nunca queda abierta por olvido.
- **Secretos:**
  - los tokens de sesión se guardan como hash;
  - el OTP y la IP, como HMAC con un *pepper* del entorno;
  - el TOTP y las claves de IA, cifrados con la versión de `MASTER_KEY`.
  - `crearClientePrisma()` **omite por defecto** todas esas columnas. Una prueba falla si aparece una columna secreta nueva sin omitir.
- **Datos personales (Ley 1581):**
  - un registro propio exige `habeasDataAt`, y se guarda la versión del texto aceptado;
  - `Conversation` sobrevive al borrado de la sesión, que pasa a nulo;
  - `AuditLog` no guarda datos personales ni secretos en `antes` y `despues`.
- `esPrueba` marca los datos ficticios para poder borrarlos antes de la carga real.
- Los embeddings (pgvector) entran con la tarea 2.6, en su propia migración.

### Reglas en SQL dentro de la migración
Prisma no expresa CHECK, triggers ni permisos, así que van a mano al final de la migración. Prisma no los borra en migraciones futuras.
- **33 CHECK de integridad:** documento, DV, correos en minúsculas, TOTP con versión de clave, Habeas Data (fecha y versión), intentos de OTP (≤ 5), estado ↔ stock, ruta de imagen relativa (lista blanca), OTP por lista, precios > 0, totales que cuadran, tasa de IVA, fila única de presupuesto, destino de la importación y SHA-256.
- **`AuditLog` inmutable para cualquier rol:** triggers que rechazan UPDATE, DELETE y TRUNCATE. Así, un GRANT futuro o una restauración sin privilegios no reabren la tabla.
- **Revocaciones:** sobre la ACL completa (`pg_class.relacl`), comparando contra el dueño de cada tabla e incluyendo `PUBLIC`:
  - UPDATE, DELETE y TRUNCATE de `AuditLog`;
  - todo acceso a `_prisma_migrations`.

### Quién migra y cómo se verifica
- Las migraciones las aplica el **rol dueño** (`MIGRATION_DATABASE_URL`), solo desde el CLI.
- La API y el worker usan `DATABASE_URL`, el rol de la aplicación, que solo tiene DML.
- En CI (job Integración):
  - `pnpm db:deploy` y `pnpm db:deriva`, que falla si el esquema tiene cambios sin migración;
  - `scripts/db/verificar-permisos.sh`, conectado como el rol de la aplicación, comprueba:
    - que no es superusuario ni dueño de tablas;
    - los permisos;
    - que existen **exactamente** los CHECK y triggers esperados;
    - el comportamiento de las reglas sensibles.

## Alternativas consideradas
- **Prisma 8 (RC):** se descartó para no depender de una versión que no es estable.
- **`codigo` como clave única:** rompería la carga con los duplicados reales de la fuente.
- **Migraciones con el rol de la aplicación:** obligaría a darle CREATE. Así, un RCE en la API podría alterar el esquema o borrar la auditoría.
- **Ejecutar los postinstall de Prisma:** no aportan nada que el CLI no haga al primer uso, y agregan superficie de cadena de suministro. El checksum que verifica el CLI viene del mismo servidor: protege contra corrupción, no contra un origen comprometido (ver fase 8).
- **`ProductOption` por opción:** una opción no identifica una variante, porque esta depende de la combinación mecanismo × brazo. `familia` + `atributos` lo resuelve sin tablas extra.

## Consecuencias
- Cambiar el modelo exige una migración nueva, revisada y aplicada por el dueño. La API nunca puede alterar el esquema.
- Una migración que agregue o renombre CHECK o triggers debe actualizar `verificar-permisos.sh`. Si recrea una columna, Prisma borra sus CHECK y el script lo detecta.
- Las fechas se guardan como `timestamp(3)` en UTC (convención de Prisma).

## Pendientes por fase (de la revisión de código y la auditoría de seguridad de la 2.1)
| Fase | Pendiente |
|---|---|
| 2.2–2.4 | Importadores idempotentes por la clave natural; derivar la clave de paquete de los códigos; cerrar paquetes que desaparecen. El `estado` del stock no se calcula: lo trae la plantilla y se valida contra el stock (tarea 2.5), porque con el stock solo no se distingue PROXIMAMENTE de AGOTADO ni NO_APLICA. |
| 2.3–5 | Normalizar el brazo de cada variante: la lista usa `BR006PP` y el catálogo `BR006 AJU…` (equivalencia en context/13). Hacerlo antes de los filtros y la búsqueda del asesor. |
| 8 | Marcador de entorno en la BD (`produccion`/`piloto`/…) que el seed respete: única defensa si se corre por un túnel SSH (context/12 C7). |
| 3 | Consumir OTP y códigos de recuperación de forma atómica; invalidar los OTP anteriores; HMAC con `OTP_PEPPER` e `IP_PEPPER`. **Hecho en la 3.2:** códigos de recuperación (`array_remove` condicional, [ADR-006](006-autenticacion-del-admin.md)). El OTP queda para la 3.6. |
| 3 | En **cada** solicitud: si la lista de la sesión exige OTP, `clientId` y `otpVerificadoAt` deben existir y la lista debe coincidir con la del cliente (si no, se revoca la sesión). |
| 3 | Sesión de admin válida solo con `mfaVerificadaAt`; AAD en AES-GCM (`tabla:columna:id`); revocar las sesiones del cliente al cambiarle la lista. **Hecho en la 3.2:** las dos primeras ([ADR-006](006-autenticacion-del-admin.md)). Las sesiones del cliente quedan para la 3.7. |
| 3 | Redacción con lista permitida en `AuditLog`; anonimización para la supresión (Ley 1581); serializador de `BigInt`. |
| 3 | Decidir si se separan roles de BD (API pública vs admin/worker) o si se revoca SELECT por columna; la API se niega a arrancar si su rol es superusuario o dueño. |
| 8 | Rol dueño **sin superusuario** (hoy migra `POSTGRES_USER`, que es superusuario) y CODEOWNERS sobre `packages/db/prisma/migrations/`. |
| 8 | Ejecutar las migraciones en el VPS desde una imagen con el schema engine incluido (fijada por digest), sin descargas al desplegar. Correr `verificar-permisos.sh` después de cada despliegue y de cada prueba de restauración. |
