# syntax=docker/dockerfile:1
# Imagen de las apps Next.js (web, admin) con salida standalone. Uso:
#   docker build -f infra/docker/next.Dockerfile --build-arg APP=web -t interoffice-web .
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1 \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable pnpm
WORKDIR /repo

FROM base AS poda
ARG APP
COPY . .
RUN pnpm dlx turbo@2.11.14 prune "@interoffice/${APP}" --docker

FROM base AS build
ARG APP
COPY --from=poda /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=poda /repo/out/full/ .
# turbo prune no incluye la configuración compartida de TypeScript de la raíz.
COPY --from=poda /repo/tsconfig.base.json ./
RUN pnpm turbo run build --filter="@interoffice/${APP}..."
# Los estáticos no van dentro de standalone: se copian a su lugar.
RUN mkdir -p "apps/${APP}/public" \
 && cp -r "apps/${APP}/.next/static" "apps/${APP}/.next/standalone/apps/${APP}/.next/static" \
 && cp -r "apps/${APP}/public" "apps/${APP}/.next/standalone/apps/${APP}/public"

FROM node:${NODE_VERSION}-bookworm-slim AS ejecucion
ARG APP
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    APP=${APP}
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/${APP}/.next/standalone .
USER node
CMD ["sh", "-c", "exec node apps/${APP}/server.js"]
