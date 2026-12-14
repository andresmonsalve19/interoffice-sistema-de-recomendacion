#!/usr/bin/env bash
# Despliegue en el VPS (tarea 8.3, docs/05 §6, ADR-031). Es el comando forzado de la llave SSH de
# la CI: en ~deploy/.ssh/authorized_keys,
#   restrict,command="/usr/local/bin/interoffice-desplegar" ssh-ed25519 AAAA… ci-despliegue
# así esa llave no abre una terminal ni puede correr otra cosa. La orden llega en
# SSH_ORIGINAL_COMMAND (o como argumentos, a mano):
#   desplegar <sha>   trae las imágenes de ese commit, revisa sus firmas, migra y levanta
#   revertir          vuelve a la versión anterior (sin deshacer migraciones)
#   estado            versión actual, anterior y contenedores
#
# Qué protege: la CI firma cada imagen con cosign (llave propia, sin registro público porque el
# repositorio es privado) y aquí se verifica con la llave pública antes de usarla. El compose y
# el Caddyfile vienen en la imagen `despliegue`, firmada igual. Quien robe la llave SSH o el token
# de GHCR no puede levantar nada que la CI no haya firmado; sí una versión firmada más vieja.
#
# Se instala como root (deploy no puede cambiarlo):
#   sudo install -o root -g root -m 755 desplegar.sh /usr/local/bin/interoffice-desplegar
# Necesita /opt/interoffice/.env (infra/.env.example), los secretos (crear-secretos.sh), la llave
# pública en /opt/interoffice/cosign.pub, los rangos de endurecer.sh y `docker login ghcr.io`
# hecho por deploy con un token de solo lectura de paquetes (docs/05 §5).
set -euo pipefail
umask 027

# CARPETA, RANGOS y DOCKER_CONFIG solo cambian en las pruebas (probar-despliegue.sh): por SSH,
# sshd no deja que el cliente ponga variables (PermitUserEnvironment no).
CARPETA="${CARPETA:-/opt/interoffice}"
RANGOS="${RANGOS:-/etc/interoffice/rangos-cloudflare}"
CONFIG_DOCKER="${DOCKER_CONFIG:-$HOME/.docker}"
VERSIONES="$CARPETA/versiones"
ENTORNO="$CARPETA/.env"
LLAVE_PUBLICA="$CARPETA/cosign.pub"
REGISTRO="$CARPETA/despliegues.log"
PROYECTO=interoffice
# Imágenes de cada versión; `despliegue` trae el compose (infra/docker/despliegue.Dockerfile).
APPS=(api worker web admin migraciones despliegue)
# Versiones que se guardan (carpetas e imágenes) para poder volver.
GUARDAR=5
ESPERA_SEGUNDOS=300
# cosign 2.6.6, fijado por digest (ghcr.io/sigstore/cosign/cosign). Al cambiarlo, el mismo en
# .github/workflows/deploy.yml.
COSIGN_IMAGEN=ghcr.io/sigstore/cosign/cosign:v2.6.6@sha256:c0a27beac000421ab241a3e6e5a26e2abf4a1b33b984303f32712903a120b9d5

fallar() {
  echo "✖ $*" >&2
  registrar "FALLA: $*"
  exit 1
}

aviso() { echo "· $*"; }

registrar() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$REGISTRO" 2>/dev/null || true
}

# Una variable del .env sin ejecutarlo.
leer_env() {
  grep -E "^$1=" "$ENTORNO" | tail -n 1 | cut -d= -f2- || true
}

# Los rangos que instaló endurecer.sh (archivo de root, ya validado allí) en una línea.
leer_rangos() {
  local rangos rango
  [[ -f "$RANGOS" ]] || fallar "Falta $RANGOS: corra infra/vps/endurecer.sh primero."
  rangos="$(grep -v '^[[:space:]]*#' "$RANGOS" | tr -s '[:space:]' ' ' | sed 's/^ //; s/ $//')"
  [[ -n "$rangos" ]] || fallar "$RANGOS no tiene rangos."
  for rango in $rangos; do
    [[ "$rango" =~ ^[0-9a-f.:]+/[0-9]{1,3}$ ]] || fallar "Rango inválido en $RANGOS: $rango"
  done
  printf '%s' "$rangos"
}

preparar() {
  [[ -f "$ENTORNO" ]] || fallar "Falta $ENTORNO (infra/.env.example)."
  [[ -f "$LLAVE_PUBLICA" ]] || fallar "Falta $LLAVE_PUBLICA, la llave pública de cosign (docs/05 §6)."
  GHCR_OWNER="$(leer_env GHCR_OWNER)"
  [[ "$GHCR_OWNER" =~ ^[a-z0-9][a-z0-9-]{0,38}$ ]] ||
    fallar "GHCR_OWNER en $ENTORNO falta o no es un usuario de GitHub en minúsculas."
  RANGOS_CLOUDFLARE="$(leer_rangos)"
  mkdir -p "$VERSIONES"
  # Un despliegue a la vez (la CI puede reintentar mientras otro sigue).
  exec 9>"$CARPETA/.desplegar.lock"
  flock -n 9 || fallar "Ya hay un despliegue en curso."
}

imagen() { printf 'ghcr.io/%s/interoffice-%s' "$GHCR_OWNER" "$1"; }

compose() {
  local carpeta="$1" tag="$2"
  shift 2
  TAG="$tag" RANGOS_CLOUDFLARE="$RANGOS_CLOUDFLARE" CARPETA="$CARPETA" \
    docker compose -p "$PROYECTO" --project-directory "$carpeta" \
    -f "$carpeta/docker-compose.yml" --env-file "$ENTORNO" "$@"
}

# ¿La imagen con este digest la firmó la CI? cosign corre en su contenedor, sin privilegios.
verificar_firma() {
  docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges:true \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:size=16m -e HOME=/tmp -e DOCKER_CONFIG=/docker \
    -v "$CONFIG_DOCKER:/docker:ro" -v "$LLAVE_PUBLICA:/cosign.pub:ro" \
    "$COSIGN_IMAGEN" verify --key /cosign.pub --insecure-ignore-tlog=true "$1" >/dev/null 2>&1
}

# Trae una imagen, verifica la firma del digest que llegó y deja la etiqueta local apuntando a
# ese contenido: el compose levanta con --pull never, así que usa justo lo verificado.
traer() {
  local app="$1" tag="$2" ref digest
  ref="$(imagen "$app"):$tag"
  docker pull -q "$ref" >/dev/null || fallar "No se pudo traer $ref."
  digest="$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" |
    grep -m 1 -E "^$(imagen "$app")@sha256:[0-9a-f]{64}$" || true)"
  [[ -n "$digest" ]] || fallar "$ref no tiene digest del registro."
  if ! verificar_firma "$digest"; then
    docker image rm "$ref" >/dev/null 2>&1 || true
    fallar "$ref no tiene una firma válida de la CI: no se despliega."
  fi
  docker tag "$digest" "$ref"
  aviso "$app: firma verificada (${digest##*@})."
}

# Copia los archivos de la imagen `despliegue` a versiones/<tag>.
extraer() {
  local tag="$1" destino="$VERSIONES/$1" nuevo="$VERSIONES/.$1.nuevo" id
  rm -rf "$nuevo"
  mkdir -p "$nuevo"
  id="$(docker create "$(imagen despliegue):$tag" ninguno)"
  docker cp -q "$id:/docker-compose.yml" "$nuevo/" &&
    docker cp -q "$id:/caddy" "$nuevo/" &&
    docker cp -q "$id:/postgres" "$nuevo/" || {
    docker rm "$id" >/dev/null
    fallar "La imagen despliegue de $tag no trae los archivos esperados."
  }
  docker rm "$id" >/dev/null
  rm -rf "$destino"
  mv "$nuevo" "$destino"
}

# El tag al que apunta un enlace (actual o anterior), o nada.
version_de() {
  local enlace="$CARPETA/$1" destino
  [[ -L "$enlace" ]] || return 0
  destino="$(readlink "$enlace")"
  destino="${destino##*/}"
  [[ "$destino" =~ ^[0-9a-f]{40}$ && -d "$VERSIONES/$destino" ]] && printf '%s' "$destino"
  return 0
}

# Cambia un enlace sin dejar un instante sin él.
enlazar() {
  ln -sfn "versiones/$2" "$CARPETA/.$1.tmp"
  mv -Tf "$CARPETA/.$1.tmp" "$CARPETA/$1"
}

levantar() {
  compose "$VERSIONES/$1" "$1" up -d --wait --wait-timeout "$ESPERA_SEGUNDOS" \
    --remove-orphans --pull never
}

# Borra las versiones más viejas (carpeta e imágenes), salvo la actual y la anterior.
podar() {
  local actual anterior n=0 tag app
  actual="$(version_de actual)"
  anterior="$(version_de anterior)"
  while read -r tag; do
    [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || continue
    n=$((n + 1))
    [[ $n -le $GUARDAR || "$tag" == "$actual" || "$tag" == "$anterior" ]] && continue
    for app in "${APPS[@]}"; do
      docker image rm "$(imagen "$app"):$tag" >/dev/null 2>&1 || true
    done
    rm -rf "${VERSIONES:?}/$tag"
    aviso "Versión $tag borrada."
  done < <(find "$VERSIONES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' | sort -rn | cut -d' ' -f2)
}

desplegar() {
  local tag="$1" previa app
  preparar
  previa="$(version_de actual)"
  registrar "desplegar $tag (actual: ${previa:-ninguna})"
  for app in "${APPS[@]}"; do traer "$app" "$tag"; done
  extraer "$tag"
  compose "$VERSIONES/$tag" "$tag" config -q || fallar "El compose de $tag no es válido."
  # Antes de levantar: la versión que sigue corriendo tiene que tolerar el esquema nuevo
  # (cambios que solo agregan; docs/05 §6).
  compose "$VERSIONES/$tag" "$tag" --profile migraciones run --rm --pull never migraciones ||
    fallar "Las migraciones de $tag fallaron; sigue corriendo ${previa:-nada}."
  if levantar "$tag"; then
    if [[ -n "$previa" && "$previa" != "$tag" ]]; then enlazar anterior "$previa"; fi
    enlazar actual "$tag"
    touch "$VERSIONES/$tag"
    podar
    registrar "ok $tag"
    aviso "Versión $tag desplegada."
    return 0
  fi
  if [[ -n "$previa" && "$previa" != "$tag" ]]; then
    echo "✖ La versión $tag no quedó sana: se vuelve a $previa." >&2
    levantar "$previa" || fallar "Tampoco levantó $previa: revise con 'estado' y los logs."
    fallar "La versión $tag no quedó sana; sigue $previa."
  fi
  fallar "La versión $tag no quedó sana y no hay una anterior a la cual volver."
}

revertir() {
  local actual anterior app
  preparar
  actual="$(version_de actual)"
  anterior="$(version_de anterior)"
  [[ -n "$anterior" ]] || fallar "No hay una versión anterior guardada."
  for app in "${APPS[@]}"; do
    docker image inspect "$(imagen "$app"):$anterior" >/dev/null 2>&1 ||
      fallar "Falta la imagen $app de $anterior."
  done
  registrar "revertir a $anterior (actual: ${actual:-ninguna})"
  levantar "$anterior" || fallar "La versión $anterior no quedó sana."
  enlazar actual "$anterior"
  if [[ -n "$actual" ]]; then enlazar anterior "$actual"; fi
  registrar "ok revertir $anterior"
  aviso "Se volvió a $anterior. Las migraciones no se deshacen."
}

estado() {
  local actual
  GHCR_OWNER="$(leer_env GHCR_OWNER)"
  RANGOS_CLOUDFLARE="$(leer_rangos)"
  actual="$(version_de actual)"
  echo "actual:   ${actual:-ninguna}"
  echo "anterior: $(version_de anterior)"
  [[ -n "$actual" ]] || return 0
  compose "$VERSIONES/$actual" "$actual" ps --format 'table {{.Service}}\t{{.State}}\t{{.Health}}'
}

orden="${SSH_ORIGINAL_COMMAND-$*}"
if [[ "$orden" =~ ^desplegar\ ([0-9a-f]{40})$ ]]; then
  desplegar "${BASH_REMATCH[1]}"
elif [[ "$orden" == revertir ]]; then
  revertir
elif [[ "$orden" == estado ]]; then
  estado
else
  # Sin repetir la orden: puede traer cualquier cosa.
  fallar "Orden no permitida. Use: desplegar <sha de 40>, revertir o estado."
fi
