# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Archivos del despliegue (tarea 8.3, ADR-031): el compose, el Caddyfile y los scripts de inicio
# de PostgreSQL, en una imagen firmada como las demás. Así el VPS solo recibe archivos que firmó
# la CI: quien robe la llave SSH del despliegue no puede mandarle un compose propio (con un
# volumen de / del servidor, por ejemplo). Nunca se ejecuta: desplegar.sh copia los archivos.
# Contexto de build: la raíz del repo.

# Tema «Luz del Caribe» de Uptime Kuma (ADR-049). Se arma con la MISMA imagen de Kuma que usa el
# compose (infra/kuma/probar.sh revisa que el digest sea igual): sus colores se generan desde el
# CSS de esa versión y su index.html recibe el <link> al tema. Kuma no se reconstruye ni se
# modifica: el compose le monta estos archivos de solo lectura. Va dentro de caddy/ para viajar
# con los archivos de Caddy sin cambiar desplegar.sh.
FROM louislam/uptime-kuma:2.5.13-slim-rootless@sha256:fcd08ebd043fbd3ab05a5d58d908d64fe72d05afab67aa0616aa7e623c4bd227 AS tema-kuma
COPY --chown=node:node infra/kuma/tema/ /tmp/tema/
COPY --chown=node:node apps/admin/src/app/fuentes/figtree-latin.woff2 apps/admin/src/app/fuentes/poppins-600-latin.woff2 apps/admin/src/app/fuentes/poppins-700-latin.woff2 apps/admin/public/marca/logo-interoffice.webp /tmp/kuma/interoffice/
# Sin red: solo lee el CSS de la imagen y escribe archivos.
RUN --network=none node /tmp/tema/armar.mjs /app/dist /tmp/tema /tmp/kuma

FROM scratch
COPY infra/docker-compose.yml /docker-compose.yml
COPY infra/caddy/Caddyfile /caddy/Caddyfile
COPY infra/postgres/init/ /postgres/init/
COPY --from=tema-kuma --chown=0:0 /tmp/kuma/ /caddy/kuma/
