#!/usr/bin/env bash
# Pruebas de desplegar.sh, compose.sh y crear-secretos.sh sin un VPS ni Docker: un `docker` de mentira
# registra cada llamada y falla cuando la prueba lo pide. Desde la raíz del repo, en Linux:
#   bash infra/scripts/probar-despliegue.sh
# En Git Bash (Windows), dentro de un contenedor:
#   MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/scripts:/s:ro" node:24-bookworm-slim \
#     bash /s/probar-despliegue.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

FALLAS=0
ok() { echo "  ✔ $*"; }
no() {
  echo "  ✘ $*"
  FALLAS=$((FALLAS + 1))
}
contiene() { grep -qF -- "$2" "$1" && ok "$3" || no "$3 (falta «$2» en $1)"; }
no_contiene() { grep -qF -- "$2" "$1" && no "$3 (sobra «$2» en $1)" || ok "$3"; }
iguales() { [[ "$1" == "$2" ]] && ok "$3" || no "$3 (es «$1», se esperaba «$2»)"; }
falla_con() {
  local desc="$1" texto="$2"
  shift 2
  if "$@" >"$TMP/salida" 2>&1; then
    no "$desc: no falló"
  else
    contiene "$TMP/salida" "$texto" "$desc"
  fi
}
pasa() {
  local desc="$1"
  shift
  if "$@" >"$TMP/salida" 2>&1; then ok "$desc"; else
    no "$desc: falló"
    sed 's/^/      /' "$TMP/salida"
  fi
}

# ── docker de mentira ─────────────────────────────────────────────────────────────────────
# Registra en $LOG. Fallas a pedido con archivos en $DATOS:
#   sin_firma (apps), migra_falla / up_falla (tags), sin_imagen (tags), borradas (refs).
mkdir -p "$TMP/bin" "$TMP/datos"
cat >"$TMP/bin/docker" <<'FALSO'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >>"$LOG"
en() { [[ -f "$DATOS/$1" ]] && grep -qxF -- "$2" "$DATOS/$1"; }
case "$1" in
  pull)
    ref="${*: -1}"; en sin_imagen "${ref##*:}" && exit 1; exit 0 ;;
  image)
    case "$2" in
      inspect)
        ref="${*: -1}"; en borradas "$ref" && exit 1
        if [[ "$*" == *RepoDigests* ]]; then
          repo="${ref%:*}"
          printf '%s@sha256:%064d\n' "otro.registro/x" 1
          printf '%s@sha256:%s\n' "$repo" "$(printf '%s' "$ref" | sha256sum | cut -c1-64)"
        fi
        exit 0 ;;
      rm) echo "${*: -1}" >>"$DATOS/borradas"; exit 0 ;;
    esac ;;
  run)
    # cosign verify … <repo@digest>: falla si la app está en sin_firma.
    ref="${*: -1}"; app="${ref%@*}"; app="${app##*/interoffice-}"
    en sin_firma "$app" && exit 1; exit 0 ;;
  tag | rm) exit 0 ;;
  create) echo c0ffee ;;
  cp)
    [[ -f "$DATOS/sin_archivos" ]] && exit 1
    origen="$3"; destino="$4"
    case "${origen#*:}" in
      /docker-compose.yml) echo "services: {}" >"$destino/docker-compose.yml" ;;
      /caddy) mkdir -p "$destino/caddy" && touch "$destino/caddy/Caddyfile" ;;
      /postgres) mkdir -p "$destino/postgres/init" ;;
    esac ;;
  compose)
    for sub in config run up ps exec logs; do [[ " $* " == *" $sub "* ]] && break; done
    echo "compose $sub TAG=$TAG RANGOS=${RANGOS_CLOUDFLARE:-} CARPETA=$CARPETA" >>"$LOG"
    [[ "$sub" == run ]] && en migra_falla "$TAG" && exit 1
    [[ "$sub" == up ]] && en up_falla "$TAG" && exit 1
    [[ "$sub" == ps ]] && echo "SERVICE STATE HEALTH"
    exit 0 ;;
esac
exit 0
FALSO
chmod +x "$TMP/bin/docker"

C="$TMP/opt"
export LOG="$TMP/log" DATOS="$TMP/datos" CARPETA="$C" RANGOS="$TMP/rangos" DOCKER_CONFIG="$TMP/dc"
export PATH="$TMP/bin:$PATH"
mkdir -p "$C" "$DOCKER_CONFIG"
printf '# comentario\n173.245.48.0/20 2400:cb00::/32\n' >"$RANGOS"
printf 'GHCR_OWNER=dueno\nDOMINIO_WEB=x\n' >"$C/.env"
echo "llave" >"$C/cosign.pub"

desplegar() { env -u SSH_ORIGINAL_COMMAND bash "$DIR/desplegar.sh" "$@"; }
por_ssh() { SSH_ORIGINAL_COMMAND="$1" bash "$DIR/desplegar.sh"; }
A="$(printf 'a%.0s' {1..40})"
B="$(printf 'b%.0s' {1..40})"
actual() { basename "$(readlink "$C/actual" 2>/dev/null || echo ninguna)"; }
anterior() { basename "$(readlink "$C/anterior" 2>/dev/null || echo ninguna)"; }

echo "▶ desplegar.sh: órdenes"
falla_con "sin orden" "Orden no permitida" desplegar
falla_con "orden vacía por SSH" "Orden no permitida" por_ssh ""
falla_con "sha corto" "Orden no permitida" por_ssh "desplegar abc123"
falla_con "sha en mayúsculas" "Orden no permitida" por_ssh "desplegar ${A^^}"
falla_con "orden con algo más" "Orden no permitida" por_ssh "desplegar $A; rm -rf /"
falla_con "orden con salto de línea" "Orden no permitida" por_ssh "desplegar $A"$'\n'"estado"
falla_con "revertir con argumento" "Orden no permitida" por_ssh "revertir $A"
falla_con "otra orden" "Orden no permitida" por_ssh "bash"
no_contiene "$TMP/salida" "bash" "no repite la orden recibida"
[[ ! -s "$LOG" ]] && ok "ninguna orden rechazada llamó a docker" || no "llamó a docker"

echo "▶ desplegar.sh: requisitos"
mv "$C/.env" "$C/.env.x"
falla_con "sin .env" "Falta $C/.env" por_ssh "desplegar $A"
mv "$C/.env.x" "$C/.env"
mv "$C/cosign.pub" "$C/cosign.x"
falla_con "sin llave pública" "cosign.pub" por_ssh "desplegar $A"
mv "$C/cosign.x" "$C/cosign.pub"
mv "$RANGOS" "$RANGOS.x"
falla_con "sin rangos" "corra infra/vps/endurecer.sh" por_ssh "desplegar $A"
echo "0.0.0.0/0 \$(id)" >"$RANGOS"
falla_con "rango inválido" "Rango inválido" por_ssh "desplegar $A"
mv "$RANGOS.x" "$RANGOS"
printf 'GHCR_OWNER=Dueno Malo\n' >"$C/.env.mal"
cp "$C/.env" "$C/.env.bien" && cp "$C/.env.mal" "$C/.env"
falla_con "GHCR_OWNER inválido" "GHCR_OWNER" por_ssh "desplegar $A"
mv "$C/.env.bien" "$C/.env"
[[ ! -s "$LOG" ]] && ok "sin requisitos no llama a docker" || no "llamó a docker"

echo "▶ desplegar.sh: primer despliegue"
pasa "despliega A" por_ssh "desplegar $A"
iguales "$(actual)" "$A" "actual → A"
iguales "$(anterior)" "ninguna" "sin anterior"
iguales "$(grep -c '^docker pull -q ghcr.io/dueno/interoffice-' "$LOG")" 6 "trae las 6 imágenes"
iguales "$(grep -c "^docker run .*verify --key /cosign.pub --insecure-ignore-tlog=true ghcr.io/dueno/interoffice-[a-z]*@sha256:" "$LOG")" 6 \
  "verifica la firma de cada digest del registro (no el de otro)"
iguales "$(grep -c "^docker tag ghcr.io/dueno/interoffice-[a-z]*@sha256:[0-9a-f]* ghcr.io/dueno/interoffice-[a-z]*:$A$" "$LOG")" 6 \
  "la etiqueta local apunta al digest verificado"
contiene "$LOG" "--user $(id -u):$(id -g)" "cosign corre con el usuario de deploy"
contiene "$LOG" "--cap-drop ALL" "cosign sin capacidades"
orden="$(grep -oE '^compose (config|run|up)' "$LOG" | cut -d' ' -f2 | tr '\n' ' ')"
iguales "$orden" "config run up " "valida, migra y después levanta"
contiene "$LOG" "compose up TAG=$A RANGOS=173.245.48.0/20 2400:cb00::/32 CARPETA=$C" \
  "pasa TAG, los rangos en una línea y CARPETA"
contiene "$LOG" "--pull never" "levanta sin volver a traer imágenes"
contiene "$LOG" "--profile migraciones run --rm --pull never migraciones" "migra con su perfil"
[[ -f "$C/versiones/$A/docker-compose.yml" && -f "$C/versiones/$A/caddy/Caddyfile" &&
  -d "$C/versiones/$A/postgres/init" ]] && ok "copia los archivos de la imagen despliegue" ||
  no "faltan archivos en versiones/$A"
contiene "$C/despliegues.log" "ok $A" "deja constancia en despliegues.log"

echo "▶ desplegar.sh: segundo despliegue y fallas"
: >"$LOG"
pasa "despliega B" por_ssh "desplegar $B"
iguales "$(actual)" "$B" "actual → B"
iguales "$(anterior)" "$A" "anterior → A"

S1="$(printf 'c%.0s' {1..40})"
echo worker >"$DATOS/sin_firma"
: >"$LOG"
falla_con "firma inválida" "no tiene una firma válida" por_ssh "desplegar $S1"
contiene "$DATOS/borradas" "ghcr.io/dueno/interoffice-worker:$S1" "borra la imagen sin firma"
no_contiene "$LOG" "compose" "sin firma no llega al compose"
iguales "$(actual)" "$B" "sigue B"
rm "$DATOS/sin_firma"

S2="$(printf 'd%.0s' {1..40})"
echo "$S2" >"$DATOS/migra_falla"
: >"$LOG"
falla_con "migración fallida" "Las migraciones de $S2 fallaron; sigue corriendo $B" por_ssh "desplegar $S2"
no_contiene "$LOG" "compose up" "si la migración falla no levanta"
iguales "$(actual)" "$B" "sigue B"

S3="$(printf 'e%.0s' {1..40})"
echo "$S3" >"$DATOS/up_falla"
: >"$LOG"
falla_con "versión que no queda sana" "sigue $B" por_ssh "desplegar $S3"
contiene "$LOG" "compose up TAG=$B" "vuelve a levantar B"
iguales "$(actual)" "$B" "actual sigue en B"
iguales "$(anterior)" "$A" "anterior sigue en A"

S4="$(printf 'f%.0s' {1..40})"
echo "$S4" >"$DATOS/sin_imagen"
falla_con "imagen que no existe" "No se pudo traer" por_ssh "desplegar $S4"
touch "$DATOS/sin_archivos"
S5="$(printf '1%.0s' {1..40})"
falla_con "imagen despliegue sin archivos" "no trae los archivos esperados" por_ssh "desplegar $S5"
rm "$DATOS/sin_archivos"
[[ ! -d "$C/versiones/$S5" ]] && ok "sin carpeta de versión para la imagen sin archivos" || no "creó versiones/$S5"

echo "▶ desplegar.sh: revertir y estado"
: >"$LOG"
pasa "revertir" por_ssh "revertir"
iguales "$(actual)" "$A" "actual → A"
iguales "$(anterior)" "$B" "anterior → B"
contiene "$LOG" "compose up TAG=$A" "levanta A"
no_contiene "$LOG" "docker pull" "revertir no trae nada"
pasa "revertir otra vez" por_ssh "revertir"
iguales "$(actual)" "$B" "vuelve a B"
echo "ghcr.io/dueno/interoffice-api:$A" >>"$DATOS/borradas"
falla_con "revertir sin la imagen" "Falta la imagen api de $A" por_ssh "revertir"
iguales "$(actual)" "$B" "sin la imagen no cambia nada"
pasa "estado" por_ssh "estado"
contiene "$TMP/salida" "actual:   $B" "estado dice la versión actual"
contiene "$TMP/salida" "SERVICE STATE HEALTH" "estado muestra los contenedores"

echo "▶ desplegar.sh: candado"
exec 8>"$C/.desplegar.lock"
flock -n 8
falla_con "otro despliegue en curso" "Ya hay un despliegue en curso" por_ssh "desplegar $A"
exec 8>&-

echo "▶ desplegar.sh: solo guarda 5 versiones"
: >"$DATOS/borradas"
rm -f "$DATOS/up_falla" "$DATOS/migra_falla" "$DATOS/sin_imagen"
for i in 2 3 4 5 6 7 8; do
  t="$(printf "$i%.0s" {1..40})"
  por_ssh "desplegar $t" >/dev/null 2>&1 || no "falló el despliegue $t"
done
T8="$(printf '8%.0s' {1..40})"
T7="$(printf '7%.0s' {1..40})"
iguales "$(actual)" "$T8" "actual → la última"
iguales "$(anterior)" "$T7" "anterior → la penúltima"
n="$(find "$C/versiones" -mindepth 1 -maxdepth 1 -type d -name '[0-9a-f]*' | wc -l)"
iguales "$n" 5 "quedan 5 carpetas de versión"
contiene "$DATOS/borradas" "ghcr.io/dueno/interoffice-api:$A" "borra las imágenes de una versión vieja"
[[ ! -d "$C/versiones/$A" ]] && ok "borra la carpeta de una versión vieja" || no "quedó versiones/$A"

echo "▶ compose.sh"
componer() { bash "$DIR/compose.sh" "$@"; }
falla_con "sin orden" "Falta la orden" componer
falla_con "up no va por aquí" "interoffice-desplegar" componer up -d
falla_con "down no va por aquí" "interoffice-desplegar" componer down
: >"$LOG"
pasa "exec sobre la versión actual" componer exec api node dist/auth-admin/cli.js
contiene "$LOG" "-f $C/versiones/$(actual)/docker-compose.yml --env-file $C/.env exec api" \
  "usa el compose de la versión actual y el .env"
contiene "$LOG" "compose exec TAG=$(actual) RANGOS=173.245.48.0/20 2400:cb00::/32 CARPETA=$C" \
  "pasa el TAG actual, los rangos y la carpeta"
mv "$C/actual" "$C/actual.x"
falla_con "sin versión desplegada" "Todavía no hay" componer ps
ln -sfn "versiones/../../etc" "$C/actual"
falla_con "enlace que no es una versión" "no apunta a una versión" componer ps
rm "$C/actual"
mv "$C/actual.x" "$C/actual"

echo "▶ crear-secretos.sh"
S="$TMP/sec"
mkdir -p "$S"
falla_con "sin .env" "Falta $S/.env" env CARPETA="$S" SECRETOS_SIN_PREGUNTAR=si bash "$DIR/crear-secretos.sh"
printf 'POSTGRES_USER=duenio\nAPP_DB_USER=duenio\nPOSTGRES_DB=interoffice\n' >"$S/.env"
falla_con "roles iguales" "deben ser distintos" env CARPETA="$S" SECRETOS_SIN_PREGUNTAR=si bash "$DIR/crear-secretos.sh"
printf 'POSTGRES_USER=duenio\nAPP_DB_USER=app; DROP\nPOSTGRES_DB=interoffice\n' >"$S/.env"
falla_con "rol inválido" "APP_DB_USER" env CARPETA="$S" SECRETOS_SIN_PREGUNTAR=si bash "$DIR/crear-secretos.sh"
printf 'POSTGRES_USER=duenio\nAPP_DB_USER=app\nPOSTGRES_DB=interoffice\n' >"$S/.env"
pasa "crea los secretos" env CARPETA="$S" SECRETOS_SIN_PREGUNTAR=si bash "$DIR/crear-secretos.sh"
no_contiene "$TMP/salida" "$(cat "$S/secretos/postgres_clave")" "no muestra la clave"
iguales "$(stat -c %a "$S/secretos")" 700 "carpeta 700"
iguales "$(stat -c %a "$S/secretos/master_key")" 444 "archivos 444"
[[ "$(cat "$S/secretos/postgres_clave")" =~ ^[0-9a-f]{64}$ ]] && ok "clave de 32 bytes en hex" || no "clave mal"
[[ "$(cat "$S/secretos/master_key")" =~ ^[A-Za-z0-9+/]{43}=$ ]] && ok "MASTER_KEY de 32 bytes en base64" ||
  no "MASTER_KEY mal"
iguales "$(cat "$S/secretos/database_url_app")" \
  "postgresql://app:$(cat "$S/secretos/app_db_clave")@postgres:5432/interoffice" "URL de la aplicación"
iguales "$(cat "$S/secretos/database_url_migraciones")" \
  "postgresql://duenio:$(cat "$S/secretos/postgres_clave")@postgres:5432/interoffice" "URL de las migraciones"
[[ ! -e "$S/secretos/smtp_url" ]] && ok "deja pendientes los que se piden" || no "creó smtp_url"
antes="$(cat "$S/secretos/master_key")"
pasa "segunda corrida" env CARPETA="$S" SECRETOS_SIN_PREGUNTAR=si bash "$DIR/crear-secretos.sh"
iguales "$(cat "$S/secretos/master_key")" "$antes" "no sobrescribe"
contiene "$TMP/salida" "master_key ya existe" "avisa que ya existe"
falla_con "sin terminal pide y falla" "Sin terminal" env CARPETA="$S" bash "$DIR/crear-secretos.sh" </dev/null
[[ -z "$(find "$S/secretos" -name '.*')" ]] && ok "sin temporales" || no "quedaron temporales"

echo
if ((FALLAS == 0)); then echo "✔ Todas las pruebas pasan."; else
  echo "✘ $FALLAS falla(s)."
  exit 1
fi
