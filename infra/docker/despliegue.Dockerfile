# Archivos del despliegue (tarea 8.3, ADR-031): el compose, el Caddyfile y los scripts de inicio
# de PostgreSQL, en una imagen firmada como las demás. Así el VPS solo recibe archivos que firmó
# la CI: quien robe la llave SSH del despliegue no puede mandarle un compose propio (con un
# volumen de / del servidor, por ejemplo). Nunca se ejecuta: desplegar.sh copia los archivos.
# Contexto de build: la raíz del repo.
FROM scratch
COPY infra/docker-compose.yml /docker-compose.yml
COPY infra/caddy/Caddyfile /caddy/Caddyfile
COPY infra/postgres/init/ /postgres/init/
