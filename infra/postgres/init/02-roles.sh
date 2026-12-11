#!/usr/bin/env bash
# Rol de aplicación sin privilegios (docs/03-seguridad.md):
#  - POSTGRES_USER (superusuario) queda solo para migraciones y administración.
#  - APP_DB_USER es el que usan la API y el worker: NOSUPERUSER, sin CREATE en la base,
#    solo DML sobre las tablas que creen las migraciones. En la fase 3 la migración de
#    AuditLog le revoca UPDATE/DELETE (tabla de solo inserción).
#  - pg-boss vive en su propio esquema, propiedad del rol de aplicación.
#
# Lo ejecuta la imagen de PostgreSQL al crear el volumen por primera vez. También sirve
# en CI con PGHOST/PGPASSWORD definidos (psql toma la conexión del entorno).
set -euo pipefail
: "${APP_DB_USER:?Falta APP_DB_USER}"
: "${APP_DB_PASSWORD:?Falta APP_DB_PASSWORD}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_user="$APP_DB_USER" -v app_password="$APP_DB_PASSWORD" -v db="$POSTGRES_DB" \
  -v owner="$POSTGRES_USER" <<'SQL'
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- Nadie crea objetos en public salvo el dueño (migraciones).
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"db" TO :"app_user";
GRANT USAGE ON SCHEMA public TO :"app_user";

-- Tablas y secuencias que creen las migraciones (rol dueño): solo DML. Sin TRUNCATE.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_user";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_user";

-- Colas de pg-boss en su propio esquema.
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION :"app_user";
SQL
echo "Rol de aplicación '${APP_DB_USER}' creado."
