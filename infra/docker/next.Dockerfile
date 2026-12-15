# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# Imagen de las apps Next.js (web, admin) con salida standalone. Uso:
#   docker build -f infra/docker/next.Dockerfile --build-arg APP=web -t interoffice-web .

# Imagen base fijada por versión y digest (Dependabot la actualiza); la etapa final suma los
# parches de Debian del día del build.
FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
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
# turbo se descarga fuera del lockfile (riesgo aceptado: versión exacta fijada, misma que en devDependencies).
RUN pnpm dlx turbo@2.11.13 prune "@interoffice/${APP}" --docker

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

FROM node:24.24.0-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS ejecucion
ARG APP
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    APP=${APP}
WORKDIR /app
# Parches de seguridad de Debian que la imagen base fijada todavía no trae (Trivy frenó la v0.9.1).
# Sin gestores de paquetes de Node en la imagen final (menos superficie tras un RCE).
RUN export DEBIAN_FRONTEND=noninteractive && apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Código de root y solo lectura; solo la caché de Next es escribible por el usuario de la app.
COPY --from=build /repo/apps/${APP}/.next/standalone .
RUN mkdir -p "apps/${APP}/.next/cache" && chown node:node "apps/${APP}/.next/cache"
USER node
CMD ["sh", "-c", "exec node apps/${APP}/server.js"]
