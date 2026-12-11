# syntax=docker/dockerfile:1
# Imagen de las apps Node sin frontend (api, worker). Uso:
#   docker build -f infra/docker/node.Dockerfile --build-arg APP=api -t interoffice-api .
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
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
RUN pnpm dlx turbo@2.11.14 prune "@interoffice/${APP}" --docker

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
FROM node:${NODE_VERSION}-bookworm-slim AS ejecucion
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /salida .
USER node
CMD ["node", "dist/main.js"]
