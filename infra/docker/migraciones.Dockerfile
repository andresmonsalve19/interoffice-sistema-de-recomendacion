# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Imagen que aplica las migraciones de Prisma (`prisma migrate deploy`) en el despliegue (8.3).
# La API no lleva el CLI de Prisma (solo dependencias de producción): esta imagen sí, y nada más.
# Corre con el rol DUEÑO de las tablas (MIGRATION_DATABASE_URL), nunca con el de la aplicación.
#   docker build -f infra/docker/migraciones.Dockerfile -t interoffice-migraciones .

FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable pnpm
WORKDIR /repo

# 1) Poda: solo el paquete de la base de datos y sus dependencias.
FROM base AS poda
COPY . .
# turbo se descarga fuera del lockfile (riesgo aceptado: versión exacta fijada, misma que en devDependencies).
RUN pnpm dlx turbo@2.11.13 prune "@interoffice/db" --docker

# 2) Dependencias, con las de desarrollo: ahí está el CLI de Prisma.
FROM base AS build
# Prisma elige el schema engine según la versión de OpenSSL del sistema: la misma aquí y al correr.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=poda /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=poda /repo/out/full/ .
# Carpeta autocontenida solo con las dependencias del paquete (sin las de la raíz del monorepo),
# más el esquema, las migraciones y la configuración del CLI, que no van en "files".
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter "@interoffice/db" deploy --legacy /salida \
 && cp -r packages/db/prisma packages/db/prisma.config.ts /salida/
# El CLI baja el schema engine (verificando el checksum) la primera vez que lo necesita: se baja
# aquí, en el build, porque al desplegar el contenedor es de solo lectura y puede no tener red.
RUN cd /salida && node_modules/.bin/prisma --version

# 3) Ejecución: sin gestores de paquetes, archivos de root y usuario sin privilegios.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS ejecucion
ENV NODE_ENV=production \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    CHECKPOINT_DISABLE=1
# Parches de seguridad de Debian que la imagen base fijada todavía no trae (Trivy frenó la v0.9.1).
RUN export DEBIAN_FRONTEND=noninteractive && apt-get update && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /salida .
USER node
ENTRYPOINT ["node_modules/.bin/prisma"]
CMD ["migrate", "deploy"]
