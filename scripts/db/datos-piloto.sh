#!/usr/bin/env bash
# Arma el paquete de DATOS FICTICIOS para el piloto en producción (tarea 8.7, context/12 C7).
# Producción no tiene tsx, el seed ni context/: aquí se corre el seed de siempre en un
# PostgreSQL desechable y se saca de él un archivo SQL y uno de imágenes.
#
# Uso:  bash scripts/db/datos-piloto.sh [carpeta-de-salida]     (por defecto, ./datos-piloto)
# Requiere Docker, pnpm y GNU tar (Git Bash o Linux). No toca la BD de desarrollo ni la de
# producción. Se arma desde el mismo tag que está desplegado (`git checkout vX.Y.Z`): con otra
# versión del esquema, la carga falla y no cambia nada.
#
# Deja dos archivos:
#  - datos-piloto.sql: categorías, productos, paquetes, precios de las listas 1 y 2,
#    compatibilidades, imágenes y 65 clientes, todo `esPrueba`. Va en una transacción y se
#    niega si la BD ya tiene catálogo o clientes ficticios. Los clientes reales (no `esPrueba`)
#    se quedan.
#    Las listas no van: las crea la migración `listas_base` (ADR-008) y aquí se buscan por
#    número, porque sus id son otros en cada BD.
#  - imagenes-piloto.tar: las fotos del catálogo (context/catalogo/imagenes), con las rutas
#    `catalogo/imagenes/<categoría>/<archivo>` que guarda la BD.
# Cómo se suben y se cargan: docs/05 §7.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SALIDA="${1:-$RAIZ/datos-piloto}"
# La misma imagen que producción (infra/docker-compose.yml): el pg_dump y el psql coinciden.
IMAGEN="$(sed -nE '/^[[:space:]]*image:[[:space:]]*pgvector\/pgvector:/{s/^[[:space:]]*image:[[:space:]]*([^[:space:]]+).*/\1/p;q;}' \
  "$RAIZ/infra/docker-compose.yml")"
[[ -n "$IMAGEN" ]] || { echo "✗ No encontré la imagen de PostgreSQL en infra/docker-compose.yml." >&2; exit 1; }

CONTENEDOR="interoffice-datos-piloto-$$"
PUERTO="${DATOS_PILOTO_PUERTO:-55432}"
CLAVE="piloto-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
URL="postgresql://postgres:${CLAVE}@127.0.0.1:${PUERTO}/piloto"

ARCHIVO=''
limpiar() {
  docker rm -f "$CONTENEDOR" >/dev/null 2>&1 || true
  [[ -z "$ARCHIVO" ]] || rm -f "$ARCHIVO.tmp"
}
trap limpiar EXIT

echo "→ PostgreSQL desechable ($IMAGEN) en 127.0.0.1:$PUERTO"
docker run -d --rm --name "$CONTENEDOR" -e POSTGRES_PASSWORD="$CLAVE" -e POSTGRES_DB=piloto \
  -p "127.0.0.1:${PUERTO}:5432" "$IMAGEN" >/dev/null
listo=no
for _ in $(seq 1 60); do
  # pg_isready por el socket da sí durante el arranque temporal de initdb: se espera el TCP.
  if docker exec "$CONTENEDOR" pg_isready -q -h 127.0.0.1 -U postgres -d piloto; then
    listo=si
    break
  fi
  sleep 1
done
[[ "$listo" == si ]] || { echo '✗ PostgreSQL no respondió en 60 s.' >&2; exit 1; }
docker exec "$CONTENEDOR" psql -qX -v ON_ERROR_STOP=1 -U postgres -d piloto \
  -c 'CREATE EXTENSION IF NOT EXISTS vector' >/dev/null

echo '→ Migraciones y seed ficticio'
(
  cd "$RAIZ"
  export MIGRATION_DATABASE_URL="$URL" DATABASE_URL="$URL" NODE_ENV=test
  pnpm --silent db:deploy >/dev/null
  pnpm --silent db:semilla | tail -n 1
)

sql() { docker exec "$CONTENEDOR" psql -XAtq -v ON_ERROR_STOP=1 -U postgres -d piloto -c "$1"; }
LISTA1="$(sql 'SELECT id FROM "PriceList" WHERE numero = 1')"
LISTA2="$(sql 'SELECT id FROM "PriceList" WHERE numero = 2')"
VIGENCIA="$(sql 'SELECT vigencia FROM "PriceList" WHERE numero = 1')"
CONTEOS="$(sql "SELECT json_build_object(
  'categorias', (SELECT count(*) FROM \"Category\"),
  'productos', (SELECT count(*) FROM \"Product\"),
  'paquetes', (SELECT count(*) FROM \"ProductBundle\"),
  'precios', (SELECT count(*) FROM \"PriceListItem\"),
  'compatibilidades', (SELECT count(*) FROM \"ProductCompatibility\"),
  'clientes', (SELECT count(*) FROM \"Client\"))")"
# Todo lo que entra al SQL se valida: ids de lista, vigencia y conteos.
UUID='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
[[ "$LISTA1" =~ $UUID && "$LISTA2" =~ $UUID ]] || { echo '✗ No encontré las listas 1 y 2.' >&2; exit 1; }
[[ "$VIGENCIA" =~ ^[A-Z0-9\ ]+$ ]] || { echo "✗ Vigencia inesperada: $VIGENCIA" >&2; exit 1; }
[[ "$CONTEOS" =~ ^\{[\"a-z:,\ 0-9]+\}$ ]] || { echo "✗ Conteos inesperados: $CONTEOS" >&2; exit 1; }

mkdir -p "$SALIDA"
ARCHIVO="$SALIDA/datos-piloto.sql"
echo "→ $ARCHIVO"
rm -f "$ARCHIVO"
{
  cat <<'SQL'
-- DATOS FICTICIOS del piloto (scripts/db/datos-piloto.sh). Todo va marcado esPrueba.
-- Se carga una sola vez, en una BD sin catálogo ni clientes ficticios (docs/05 §7). Los clientes
-- reales (no esPrueba: registrados en la web, creados en el panel o por Excel) se quedan; si alguno tiene el mismo
-- documento que uno ficticio, la carga falla entera y no cambia nada.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('interoffice_semilla'));
  IF EXISTS (SELECT 1 FROM public."Category") OR EXISTS (SELECT 1 FROM public."Product")
     OR EXISTS (SELECT 1 FROM public."ProductBundle") OR EXISTS (SELECT 1 FROM public."Client" WHERE "esPrueba")
     OR EXISTS (SELECT 1 FROM public."PriceListItem") THEN
    RAISE EXCEPTION 'La BD ya tiene catálogo o clientes ficticios (¿ya se cargó el piloto?). No se cambió nada.';
  END IF;
  IF (SELECT count(*) FROM public."PriceList" WHERE numero IN (1, 2)) <> 2 THEN
    RAISE EXCEPTION 'Faltan las listas 1 y 2 (migración listas_base). No se cambió nada.';
  END IF;
END $$;
SQL
  # El \restrict de pg_dump queda: producción carga con el psql de la misma imagen.
  docker exec "$CONTENEDOR" pg_dump -U postgres -d piloto --data-only --column-inserts \
    --no-owner --no-privileges \
    -t 'public."Category"' -t 'public."Product"' -t 'public."ProductImage"' \
    -t 'public."ProductBundle"' -t 'public."BundleItem"' -t 'public."PriceListItem"' \
    -t 'public."ProductCompatibility"' -t 'public."Client"' |
    sed -e "s/^SELECT pg_catalog.set_config('search_path', '', false);$/SET search_path = '';/" \
      -e "s/'${LISTA1}'/(SELECT id FROM public.\"PriceList\" WHERE numero = 1)/g" \
      -e "s/'${LISTA2}'/(SELECT id FROM public.\"PriceList\" WHERE numero = 2)/g"
  cat <<SQL
UPDATE public."PriceList" SET vigencia = '${VIGENCIA}', "updatedAt" = now()
  WHERE numero IN (1, 2) AND vigencia IS NULL;
INSERT INTO public."AuditLog" (id, accion, entidad, despues)
  VALUES (gen_random_uuid(), 'SEED_FICTICIO', 'Semilla',
          '${CONTEOS}'::jsonb || jsonb_build_object('vigenciaListas', '${VIGENCIA}'));
COMMIT;
SQL
} >"$ARCHIVO.tmp"

# Ningún id de lista de esta BD desechable puede quedar en el archivo.
if grep -qE "${LISTA1}|${LISTA2}" "$ARCHIVO.tmp"; then
  echo '✗ Quedó un id de lista de la BD desechable en el SQL.' >&2
  exit 1
fi
mv "$ARCHIVO.tmp" "$ARCHIVO"

TAR="$SALIDA/imagenes-piloto.tar"
echo "→ $TAR"
tar -cf "$TAR" --owner=0 --group=0 --mode='u=rwX,go=rX' -C "$RAIZ/context" catalogo/imagenes

echo "✓ Listo: $CONTEOS"
