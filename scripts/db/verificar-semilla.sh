#!/usr/bin/env bash
# Verifica el seed ficticio (`pnpm db:semilla`) contra la BD real, conectado como el rol de la
# aplicación. Se corre después de cargarlo (dos veces, para probar la idempotencia):
#  - los conteos esperados (si el seed duplicara imágenes, precios o compatibilidades, falla);
#  - las listas: la 1 por defecto sin OTP, la 2 con OTP (de la migración, no de prueba), y 23
#    clientes en la 2;
#  - la auditoría guarda solo conteos;
#  - las guardas: se niega con NODE_ENV=production, con un host remoto y con datos reales.
#
# Uso:  DATABASE_URL=postgresql://<rol_app>:...@localhost:5432/db bash scripts/db/verificar-semilla.sh
# Requiere psql y pnpm. Corre en CI (job Integración).
set -euo pipefail
: "${DATABASE_URL:?Falta DATABASE_URL (rol de la aplicación)}"

fallos=0
ok() { printf '  ✓ %s\n' "$1"; }
mal() { printf '  ✗ %s\n' "$1"; fallos=$((fallos + 1)); }
valor() { psql "$DATABASE_URL" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }

esperar() { # descripción, consulta, valor esperado
  local real
  real="$(valor "$2")"
  if [[ "$real" == "$3" ]]; then ok "$1 = $3"; else mal "$1: se esperaba $3 y hay $real"; fi
}

echo 'Conteos del seed:'
esperar 'productos' 'SELECT count(*) FROM "Product" WHERE "esPrueba" AND "activo"' 156
esperar 'productos con imagen' 'SELECT count(DISTINCT "productId") FROM "ProductImage"' 136
esperar 'imágenes' 'SELECT count(*) FROM "ProductImage"' 136
esperar 'imágenes distintas' 'SELECT count(DISTINCT "path") FROM "ProductImage"' 87
esperar 'paquetes' 'SELECT count(*) FROM "ProductBundle" WHERE "esPrueba"' 7
esperar 'ítems de paquete' 'SELECT count(*) FROM "BundleItem"' 17
esperar 'precios' 'SELECT count(*) FROM "PriceListItem"' 292
esperar 'compatibilidades' 'SELECT count(*) FROM "ProductCompatibility"' 474
esperar 'compatibilidades verificadas' \
  'SELECT count(*) FROM "ProductCompatibility" WHERE "verificado"' 332
esperar 'categorías' 'SELECT count(*) FROM "Category"' 23
esperar 'clientes' 'SELECT count(*) FROM "Client" WHERE "esPrueba"' 65
esperar 'datos que no son de prueba' \
  'SELECT (SELECT count(*) FROM "Client" WHERE NOT "esPrueba")
        + (SELECT count(*) FROM "Product" WHERE NOT "esPrueba")' 0

echo 'Listas y clientes:'
esperar 'listas 1 y 2 de base (migración listas_base, no son de prueba)' \
  "SELECT string_agg(numero::text, ',' ORDER BY numero) FROM \"PriceList\" WHERE NOT \"esPrueba\"" '1,2'
esperar 'lista 1 (defecto, sin OTP)' \
  'SELECT "esDefault" AND NOT "requiereOtp" FROM "PriceList" WHERE numero = 1' t
esperar 'lista 2 (con OTP)' \
  'SELECT NOT "esDefault" AND "requiereOtp" FROM "PriceList" WHERE numero = 2' t
esperar 'clientes en la lista 2' \
  'SELECT count(*) FROM "Client" c JOIN "PriceList" l ON l.id = c."priceListId" WHERE l.numero = 2' 23

echo 'Auditoría (solo conteos, sin datos personales):'
esperar 'claves de la auditoría del seed' \
  "SELECT DISTINCT string_agg(k, ',' ORDER BY k) FROM \"AuditLog\" a,
     jsonb_object_keys(a.despues) k WHERE a.accion = 'SEED_FICTICIO' GROUP BY a.id" \
  'categorias,clientes,compatibilidades,paquetes,precios,productos'
esperar 'auditorías del seed con actor o IP' \
  "SELECT count(*) FROM \"AuditLog\" WHERE accion = 'SEED_FICTICIO'
     AND (\"actorId\" IS NOT NULL OR ip IS NOT NULL OR antes IS NOT NULL)" 0

echo 'Guardas (cada intento debe fallar sin tocar la BD):'
rechaza() { # descripción, patrón del error, comando...
  local desc="$1" patron="$2" salida
  shift 2
  if salida="$("$@" 2>&1)"; then
    mal "$desc: el seed corrió"
  elif grep -q -- "$patron" <<<"$salida"; then
    ok "$desc"
  else
    mal "$desc: falló por otra razón: $(tail -n 3 <<<"$salida")"
  fi
}
rechaza 'NODE_ENV=production' 'NODE_ENV' env NODE_ENV=production pnpm --silent db:semilla
remoto="$(sed -E 's#@[^:/]+#@db.ejemplo.com#' <<<"$DATABASE_URL")"
rechaza 'host remoto' 'base local' env NODE_ENV=test DATABASE_URL="$remoto" pnpm --silent db:semilla

valor "INSERT INTO \"Product\" (id, referencia, nombre, tipo, \"categoryId\", descripcion, estado,
                                \"esPrueba\", \"updatedAt\")
       SELECT '00000000-0000-7000-8000-000000000001', 'PRODUCTO REAL', 'PRODUCTO REAL', 'PARTE',
              id, 'prueba de la guarda', 'NO_APLICA', false, now() FROM \"Category\" LIMIT 1" >/dev/null
rechaza 'con datos reales' 'Hay datos reales' env NODE_ENV=test pnpm --silent db:semilla
valor "DELETE FROM \"Product\" WHERE id = '00000000-0000-7000-8000-000000000001'" >/dev/null
esperar 'el intento con datos reales no cambió nada (productos)' \
  'SELECT count(*) FROM "Product"' 156

if ((fallos > 0)); then
  echo "✗ ${fallos} verificación(es) del seed fallaron."
  exit 1
fi
echo '✓ Seed ficticio verificado.'
