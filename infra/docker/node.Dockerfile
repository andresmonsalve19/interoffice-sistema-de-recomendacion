# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Imagen de las apps Node sin frontend (api, worker). Uso:
#   docker build -f infra/docker/node.Dockerfile --build-arg APP=api -t interoffice-api .

# Imagen base fijada por versión y digest (Dependabot la actualiza); la etapa final suma los
# parches de Debian del día del build.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable pnpm
WORKDIR /repo

# 1) Poda: solo la app y sus paquetes internos.
FROM base AS poda
ARG APP
COPY . .
# turbo se descarga fuera del lockfile (riesgo aceptado: versión exacta fijada, misma que en devDependencies).
RUN pnpm dlx turbo@2.11.13 prune "@interoffice/${APP}" --docker

# 2) Dependencias (capa cacheable) y build.
FROM base AS build
ARG APP
COPY --from=poda /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=poda /repo/out/full/ .
# turbo prune no incluye la configuración compartida de TypeScript de la raíz.
COPY --from=poda /repo/tsconfig.base.json ./
RUN pnpm turbo run build --filter="@interoffice/${APP}..."
# Carpeta autocontenida con dependencias de producción (incluye paquetes del workspace ya compilados).
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter "@interoffice/${APP}" deploy --prod --legacy /salida

# 3) Ejecución: sin herramientas de build, usuario sin privilegios.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS ejecucion
# Más hilos de libuv: argon2 (login del admin) ocupa hasta 2 y no debe frenar DNS, fs ni sharp.
ENV NODE_ENV=production \
    UV_THREADPOOL_SIZE=8
WORKDIR /app
# Parches de seguridad de Debian que la imagen base fijada todavía no trae (Trivy frenó la v0.9.1).
# Sin gestores de paquetes de Node en la imagen final (menos superficie tras un RCE).
RUN export DEBIAN_FRONTEND=noninteractive && apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Archivos de root y solo lectura para el usuario de la app: un RCE no puede reescribir el código.
COPY --from=build /salida .
# Puntos de montaje de los volúmenes de imágenes (docs/02) y de los Excel por importar
# (ADR-009): un volumen nuevo hereda este dueño.
RUN mkdir -p /data/uploads /data/importaciones && chown node:node /data/uploads /data/importaciones
USER node
# El commit de la versión (deploy.yml): Sentry la usa como release (8.5, ADR-034). Al final para no
# invalidar la caché de las capas de arriba.
ARG VERSION=local
ENV VERSION_APP=$VERSION
CMD ["node", "dist/main.js"]
