#!/usr/bin/env bash
# `docker compose` sobre la versión desplegada, para el operador (docs/05 §7). Pone el proyecto,
# el compose de la versión actual, el .env, su despliegue.env (imágenes por digest) y los rangos
# de Cloudflare, igual que desplegar.sh. No es el comando de la llave de la CI: esa solo corre
# desplegar.sh.
#   sudo install -o root -g root -m 755 compose.sh /usr/local/bin/interoffice-compose
#   interoffice-compose ps
#   interoffice-compose logs -f api
#   interoffice-compose exec api node dist/auth-admin/cli.js crear --correo … --nombre "…"
# Para desplegar o volver atrás se usa interoffice-desplegar, que verifica las firmas. Rechazar
# up, down y compañía es una ayuda contra errores, no un control: quien está en el grupo docker
# puede hacer cualquier cosa.
set -euo pipefail
export LC_ALL=C

CARPETA="${CARPETA:-/opt/interoffice}"
RANGOS="${RANGOS:-/etc/interoffice/rangos-cloudflare}"
ENTORNO="$CARPETA/.env"

fallar() {
  echo "✖ $*" >&2
  exit 1
}

(($# > 0)) || fallar "Falta la orden de docker compose (por ejemplo: ps, logs -f api)."
# En cualquier posición: `--profile herramientas up` también es un up.
for argumento in "$@"; do
  case "$argumento" in
    up | down | pull | build | rm | create)
      fallar "«$argumento» no va por aquí: use interoffice-desplegar (desplegar <sha>, revertir o estado)." ;;
  esac
done
[[ -f "$ENTORNO" ]] || fallar "Falta $ENTORNO."
[[ -L "$CARPETA/actual" ]] || fallar "Todavía no hay una versión desplegada."
TAG="$(readlink "$CARPETA/actual")"
TAG="${TAG##*/}"
VERSION="$CARPETA/versiones/$TAG"
[[ "$TAG" =~ ^[0-9a-f]{40}$ && -f "$VERSION/docker-compose.yml" && -f "$VERSION/despliegue.env" ]] ||
  fallar "El enlace $CARPETA/actual no apunta a una versión válida."
[[ -f "$RANGOS" ]] || fallar "Falta $RANGOS."
RANGOS_CLOUDFLARE="$(grep -v '^[[:space:]]*#' "$RANGOS" | tr -s '[:space:]' ' ' | sed 's/^ //; s/ $//')"
[[ -n "$RANGOS_CLOUDFLARE" ]] || fallar "$RANGOS no tiene rangos."

RANGOS_CLOUDFLARE="$RANGOS_CLOUDFLARE" CARPETA="$CARPETA" \
  exec docker compose -p interoffice --project-directory "$VERSION" -f "$VERSION/docker-compose.yml" \
  --env-file "$ENTORNO" --env-file "$VERSION/despliegue.env" "$@"
