# syntax=docker/dockerfile:1
# Imagen de las apps Node sin frontend (api, worker). Uso:
#   docker build -f infra/docker/node.Dockerfile --build-arg APP=api -t interoffice-api .

# Imagen base fijada por versión y digest (builds reproducibles; Dependabot la actualiza).
FROM node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS base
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
FROM node:26.14.0-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS ejecucion
ENV NODE_ENV=production
WORKDIR /app
# Sin gestores de paquetes en la imagen final (menos superficie tras un RCE).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Archivos de root y solo lectura para el usuario de la app: un RCE no puede reescribir el código.
COPY --from=build /salida .
USER node
CMD ["node", "dist/main.js"]
