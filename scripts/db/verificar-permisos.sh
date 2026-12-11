#!/usr/bin/env bash
# Verifica, conectado como el ROL DE LA APLICACIÓN, que las migraciones dejaron los permisos
# de docs/03 §5: AuditLog de solo inserción, sin acceso a _prisma_migrations, sin DDL, y que
# las reglas CHECK de integridad están activas.
#
# Uso:  DATABASE_URL=postgresql://<rol_app>:...@host:5432/db bash scripts/db/verificar-permisos.sh
# Requiere psql. Corre en CI (job Integración) y sirve en local tras `pnpm db:migrate`.
set -euo pipefail
: "${DATABASE_URL:?Falta DATABASE_URL (rol de la aplicación)}"

fallos=0

# Ejecuta SQL que DEBE fallar con el error esperado. Todo dentro de una transacción que se
# deshace, para no dejar rastro aunque algo pase inesperadamente.
debe_fallar() {
  local descripcion="$1" sql="$2" esperado="$3" salida
  if salida=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAt -c "BEGIN; ${sql}; ROLLBACK;" 2>&1); then
    echo "✗ ${descripcion}: se permitió y no debía" >&2
    fallos=$((fallos + 1))
  elif grep -q -- "$esperado" <<<"$salida"; then
    echo "✓ ${descripcion}"
  else
    echo "✗ ${descripcion}: falló por otra razón: ${salida}" >&2
    fallos=$((fallos + 1))
  fi
}

debe_funcionar() {
  local descripcion="$1" sql="$2" salida
  if salida=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qAt -c "BEGIN; ${sql}; ROLLBACK;" 2>&1); then
    echo "✓ ${descripcion}"
  else
    echo "✗ ${descripcion}: ${salida}" >&2
    fallos=$((fallos + 1))
  fi
}

echo "Permisos del rol de la aplicación:"
debe_funcionar 'Puede insertar en AuditLog' \
  "INSERT INTO \"AuditLog\" (id, accion, entidad) VALUES (gen_random_uuid(), 'prueba', 'prueba')"
debe_fallar 'No puede modificar AuditLog' 'UPDATE "AuditLog" SET accion = accion' 'permission denied'
debe_fallar 'No puede borrar de AuditLog' 'DELETE FROM "AuditLog"' 'permission denied'
debe_fallar 'No puede vaciar AuditLog' 'TRUNCATE "AuditLog"' 'permission denied'
debe_fallar 'No puede leer _prisma_migrations' 'SELECT 1 FROM "_prisma_migrations"' 'permission denied'
debe_fallar 'No puede crear tablas en public' 'CREATE TABLE public.intruso (id int)' 'permission denied'
debe_fallar 'No puede alterar tablas' 'ALTER TABLE "Product" ADD COLUMN intruso int' 'must be owner'

echo "Reglas de integridad:"
debe_fallar 'Precio en cero' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"updatedAt\") VALUES ('00000000-0000-7000-8000-000000000001', 99, 'p', now());
   INSERT INTO \"ProductBundle\" (id, clave, nombre) VALUES ('00000000-0000-7000-8000-000000000003', 'PAQ-PRUEBA', 'p');
   INSERT INTO \"PriceListItem\" (id, \"priceListId\", \"bundleId\", precio, \"updatedAt\") VALUES (gen_random_uuid(), '00000000-0000-7000-8000-000000000001', '00000000-0000-7000-8000-000000000003', 0, now())" \
  'PriceListItem_precio_positivo'
debe_fallar 'Dos listas por defecto' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"esDefault\", \"updatedAt\") VALUES (gen_random_uuid(), 98, 'a', true, now()), (gen_random_uuid(), 97, 'b', true, now())" \
  'PriceList_unica_por_defecto'
debe_fallar 'NIT sin DV' \
  "INSERT INTO \"PriceList\" (id, numero, nombre, \"updatedAt\") VALUES ('00000000-0000-7000-8000-000000000002', 96, 'p', now());
   INSERT INTO \"Client\" (id, tipo, \"tipoDoc\", documento, nombre, email, \"priceListId\", origen, \"updatedAt\")
   VALUES (gen_random_uuid(), 'EMPRESA', 'NIT', '999000001', 'x', 'x@example.com', '00000000-0000-7000-8000-000000000002', 'ADMIN', now())" \
  'Client_dv_solo_nit'

if ((fallos > 0)); then
  echo "${fallos} verificación(es) fallaron." >&2
  exit 1
fi
echo 'Permisos e integridad: todo en orden.'
