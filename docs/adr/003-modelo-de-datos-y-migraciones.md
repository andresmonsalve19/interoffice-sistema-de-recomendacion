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
- **Identificadores** UUIDv7: se ordenan por tiempo y no se pueden adivinar.
- **Dinero** en COP, sin decimales y sin IVA: el precio unitario es `Int` y los totales de cotización son `BigInt`. El costo de IA es `Decimal(12,6)` en USD.
- **`Product.codigo` no es único** porque la fuente trae duplicados. Se indexa, y el importador avisa los duplicados en vez de fallar.
- **Paquetes:** cada `PriceListItem` apunta a un producto **o** a un paquete (`ProductBundle`), nunca a los dos.
- **Una sola lista por defecto** y **una sola versión de prompt ACTIVA por agente**, garantizadas con índices únicos parciales (vista previa `partialIndexes`).
- **Los tokens de sesión se guardan como hash** (`tokenHash`), tanto en el admin como en el cliente. Un volcado de la base no permite secuestrar sesiones.
- `esPrueba` marca los datos ficticios para poder borrarlos antes de la carga real.
- Los embeddings (pgvector) entran con la tarea 2.6, en su propia migración.

### Reglas en SQL dentro de la migración
Prisma no expresa CHECK ni permisos, así que se agregan a mano al final de la migración. Prisma no los borra en migraciones futuras.
- **CHECK:**
  - documento de cliente solo con dígitos;
  - DV obligatorio solo para NIT;
  - correo en minúsculas;
  - precios > 0;
  - stock ≥ 0;
  - el total de la cotización cuadra con subtotal + IVA;
  - fila única en `BudgetConfig`.
- **Permisos:**
  - se revoca UPDATE, DELETE y TRUNCATE sobre `AuditLog`, que queda de solo inserción;
  - se revoca todo acceso a `_prisma_migrations`.
  - Las revocaciones aplican a todo rol distinto del dueño, sin depender del nombre del rol de la aplicación.

### Quién migra
- Las migraciones las aplica el **rol dueño** (`MIGRATION_DATABASE_URL`), solo desde el CLI.
- La API y el worker usan `DATABASE_URL`, el rol de la aplicación, que solo tiene DML.
- `scripts/db/verificar-permisos.sh` comprueba en CI, conectado como el rol de la aplicación, que los permisos y las reglas de integridad están activos.

## Alternativas consideradas
- **Prisma 8 (RC):** se descartó para no depender de una versión que no es estable.
- **`codigo` como clave única:** rompería la carga con los duplicados reales de la fuente.
- **Migraciones con el rol de la aplicación:** obligaría a darle CREATE. Así, un RCE en la API podría alterar el esquema o borrar la auditoría.
- **Ejecutar los postinstall de Prisma:** no aportan nada que el CLI no haga al primer uso, y agregan superficie de cadena de suministro.

## Consecuencias
- Cambiar el modelo exige una migración nueva, revisada y aplicada por el dueño. La API nunca puede alterar el esquema.
- Si una migración futura crea tablas de solo lectura o solo inserción, debe agregar sus propias revocaciones y una verificación en el script.
- Las fechas se guardan como `timestamp(3)` en UTC (convención de Prisma).
