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
# Registra en $LOG. Las imágenes «locales» están en $DATOS/locales (pull agrega, image rm quita).
# Fallas a pedido con archivos en $DATOS: sin_firma, dos_digests y pull_falla (apps); sin_imagen
# (tags); migra_falla, up_falla, inestable, kuma_falla, tercero_sin_digest y politica_mala
# (versiones);
# sin_archivos y con_enlace (cualquiera). caddyfile cambia el contenido del Caddyfile.
mkdir -p "$TMP/bin" "$TMP/datos"
cat >"$TMP/bin/docker" <<'FALSO'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >>"$LOG"
en() { [[ -f "$DATOS/$1" ]] && grep -qxF -- "$2" "$DATOS/$1"; }
huella() { printf '%s' "$1" | sha256sum | cut -c1-64; }
case "$1" in
  pull)
    ref="${*: -1}"; app="${ref%@*}"; app="${app##*/interoffice-}"
    en pull_falla "$app" && exit 1
    echo "$ref" >>"$DATOS/locales"; exit 0 ;;
  image)
    ref="${*: -1}"
    case "$2" in
      inspect) en locales "$ref" && exit 0; exit 1 ;;
      rm)
        grep -vxF -- "$ref" "$DATOS/locales" >"$DATOS/locales.x" || true
        mv "$DATOS/locales.x" "$DATOS/locales"
        echo "$ref" >>"$DATOS/borradas"; exit 0 ;;
    esac ;;
  run)
    # cosign verify … -a app=<app> -a sha=<sha> <repo:tag o repo@digest>
    ref="${*: -1}"
    if [[ "$ref" == *@* ]]; then repo="${ref%@*}"; digest="${ref#*@}"; else
      repo="${ref%:*}"
      en sin_imagen "${ref##*:}" && { echo "MANIFEST_UNKNOWN" >&2; exit 1; }
      digest="sha256:$(huella "$ref")"
    fi
    app="${repo##*/interoffice-}"
    en sin_firma "$app" && { echo "no matching signatures" >&2; exit 1; }
    printf '[{"critical":{"image":{"docker-manifest-digest":"%s"}}}' "$digest"
    en dos_digests "$app" && printf ',{"critical":{"image":{"docker-manifest-digest":"sha256:%064d"}}}' 7
    echo "]"; exit 0 ;;
  rm) exit 0 ;;
  create) echo c0ffee ;;
  cp)
    [[ -f "$DATOS/sin_archivos" ]] && exit 1
    origen="$3"; destino="$4"
    case "${origen#*:}" in
      /docker-compose.yml) echo "services: {}" >"$destino/docker-compose.yml" ;;
      /caddy)
        mkdir -p "$destino/caddy"
        cat "$DATOS/caddyfile" >"$destino/caddy/Caddyfile" 2>/dev/null || echo base >"$destino/caddy/Caddyfile"
        [[ -f "$DATOS/con_enlace" ]] && ln -s /etc "$destino/caddy/fuera"
        exit 0 ;;
      /postgres) mkdir -p "$destino/postgres/init" && echo '#!/bin/sh' >"$destino/postgres/init/02-roles.sh" ;;
    esac ;;
  compose)
    args=("$@"); ver=""
    for ((i = 0; i < ${#args[@]}; i++)); do
      [[ "${args[i]}" == --project-directory ]] && ver="$(basename "${args[i + 1]}")"
    done
    for sub in config run up ps exec logs; do [[ " $* " == *" $sub "* ]] && break; done
    echo "compose $sub VER=$ver RANGOS=${RANGOS_CLOUDFLARE:-} CARPETA=$CARPETA" >>"$LOG"
    # Lo que llega por la entrada estándar a un exec -T (la clave del rol del gasto real).
    [[ "$sub" == exec && " $* " == *" -T "* ]] && cat >>"$DATOS/entrada_exec"
    case "$sub" in
      config)
        if [[ " $* " == *" --services "* ]]; then
          printf '%s\n' caddy api worker web admin kuma
        elif [[ " $* " == *" --images "* ]]; then
          if en tercero_sin_digest "$ver"; then echo "caddy:2.11.9-alpine"; else
            printf 'caddy:2@sha256:%064d\n' 1
          fi
          printf 'pgvector/pgvector:pg16@sha256:%064d\n' 2
          echo "ghcr.io/dueno/interoffice-api@sha256:$(huella x)"
        else
          printf 'services:\n  api:\n    read_only: true\n'
          en politica_mala "$ver" && printf '    privileged: true\n'
        fi ;;
      run) en migra_falla "$ver" && exit 1 ;;
      up)
        if [[ " $* " == *" kuma "* ]]; then en kuma_falla "$ver" && exit 1
        else en up_falla "$ver" && exit 1; fi ;;
      ps)
        if [[ " $* " == *table* ]]; then echo "SERVICE STATE HEALTH"; else
          echo "api running"
          if en inestable "$ver"; then echo "worker restarting"; else echo "worker running"; fi
          if en kuma_falla "$ver"; then echo "kuma exited"; else echo "kuma running"; fi
        fi ;;
    esac
    exit 0 ;;
esac
exit 0
FALSO
chmod +x "$TMP/bin/docker"

C="$TMP/opt"
export LOG="$TMP/log" DATOS="$TMP/datos" CARPETA="$C" RANGOS="$TMP/rangos" DOCKER_CONFIG="$TMP/dc"
export PATH="$TMP/bin:$PATH" ESPERA_ESTABLE=0
mkdir -p "$C" "$DOCKER_CONFIG"
touch "$DATOS/locales"
printf '# comentario\n173.245.48.0/20 2400:cb00::/32\n' >"$RANGOS"
printf 'GHCR_OWNER=dueno\nDOMINIO_WEB=x\nPOSTGRES_USER=duenio\nPOSTGRES_DB=interoffice\n' >"$C/.env"
echo "llave" >"$C/cosign.pub"

desplegar() { env -u SSH_ORIGINAL_COMMAND bash "$DIR/desplegar.sh" "$@"; }
por_ssh() { SSH_ORIGINAL_COMMAND="$1" bash "$DIR/desplegar.sh"; }
A="$(printf 'a%.0s' {1..40})"
B="$(printf 'b%.0s' {1..40})"
actual() { basename "$(readlink "$C/actual" 2>/dev/null || echo ninguna)"; }
anterior() { basename "$(readlink "$C/anterior" 2>/dev/null || echo ninguna)"; }
digest_de() { printf 'sha256:%s' "$(printf '%s' "ghcr.io/dueno/interoffice-$1:$2" | sha256sum | cut -c1-64)"; }
de_version() { grep "^$2=" "$C/versiones/$1/despliegue.env" | cut -d= -f2-; }

echo "▶ desplegar.sh: órdenes"
falla_con "sin orden" "Orden no permitida" desplegar
falla_con "orden vacía por SSH" "Orden no permitida" por_ssh ""
falla_con "sha corto" "Orden no permitida" por_ssh "desplegar abc123"
falla_con "sha en mayúsculas" "Orden no permitida" por_ssh "desplegar ${A^^}"
falla_con "orden con algo más" "Orden no permitida" por_ssh "desplegar $A; rm -rf /"
falla_con "orden con salto de línea" "Orden no permitida" por_ssh "desplegar $A"$'\n'"estado"
falla_con "revertir con argumento" "Orden no permitida" por_ssh "revertir $A"
falla_con "la orden interna no va por SSH" "Orden no permitida" por_ssh "__separado desplegar $A"
falla_con "orden interna mal formada" "Orden interna no permitida" desplegar __separado desplegar "$A" x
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
mkdir -p "$C/secretos"
pasa "despliega A" por_ssh "desplegar $A"
iguales "$(cat "$C/secretos/brevo_api_key")" "ninguna" "sin clave de Brevo deja la marca «ninguna»"
iguales "$(stat -c %a "$C/secretos/brevo_api_key")" 444 "la marca con permisos 444"
clave_costos="$(cat "$C/secretos/costos_db_clave")"
[[ "$clave_costos" =~ ^[0-9a-f]{64}$ ]] && ok "crea la clave del rol del gasto real" || no "clave del gasto real mal"
iguales "$(cat "$C/secretos/database_url_costos")" \
  "postgresql://interoffice_costos:$clave_costos@postgres:5432/interoffice" "URL del rol del gasto real"
contiene "$C/secretos/costos_llave_privada" "PRIVATE KEY" "crea la llave privada del gasto real"
contiene "$C/secretos/costos_llave_publica" "PUBLIC KEY" "y su llave pública"
iguales "$(openssl pkey -in "$C/secretos/costos_llave_privada" -pubout)" "$(cat "$C/secretos/costos_llave_publica")" \
  "la pública es la de la privada"
iguales "$(stat -c %a "$C/secretos/costos_llave_privada")" 444 "la llave con permisos 444"
contiene "$DATOS/entrada_exec" "\\set clave '$clave_costos'" "pone la clave del rol tras las migraciones"
contiene "$DATOS/entrada_exec" "CONNECTION LIMIT 3 PASSWORD :'clave'" "con pocas conexiones"
contiene "$DATOS/entrada_exec" "GRANT CONNECT ON DATABASE :\"bd\" TO interoffice_costos" \
  "y le vuelve a dar sus permisos (sirve tras restaurar)"
contiene "$DATOS/entrada_exec" "SET log_min_error_statement = 'panic'" "sin registrar la sentencia aunque falle"
no_contiene "$LOG" "$clave_costos" "la clave del rol no va en ningún argumento"
iguales "$(grep -n 'compose run\|compose exec' "$LOG" | head -2 | sed 's/^[0-9]*:compose \([a-z]*\).*/\1/' | tr '\n' ' ')" \
  "run exec " "primero las migraciones (crean el rol), luego la clave"
llave_antes="$(cat "$C/secretos/costos_llave_privada")"
iguales "$(actual)" "$A" "actual → A"
iguales "$(anterior)" "ninguna" "sin anterior"
iguales "$(grep -c "^docker run .*verify --key /cosign.pub --insecure-ignore-tlog=true -a app=\([a-z]*\) -a sha=$A ghcr.io/dueno/interoffice-\1:$A$" "$LOG")" 6 \
  "verifica la firma de cada app, atada a la app y al commit"
iguales "$(grep -c '^docker pull -q ghcr.io/dueno/interoffice-[a-z]*@sha256:[0-9a-f]\{64\}$' "$LOG")" 6 \
  "trae por digest las 6 imágenes verificadas"
contiene "$LOG" "docker pull -q ghcr.io/dueno/interoffice-api@$(digest_de api "$A")" \
  "trae justo el digest que firmó la CI"
no_contiene "$LOG" "docker tag" "no usa etiquetas locales"
contiene "$LOG" "--user $(id -u):$(id -g)" "cosign corre con el usuario de deploy"
contiene "$LOG" "--cap-drop ALL" "cosign sin capacidades"
E="$C/versiones/$A/despliegue.env"
iguales "$(grep -c '^IMAGEN_[A-Z]*=ghcr.io/dueno/interoffice-[a-z]*@sha256:[0-9a-f]\{64\}$' "$E")" 6 \
  "despliegue.env con las 6 imágenes por digest"
iguales "$(de_version "$A" IMAGEN_API)" "ghcr.io/dueno/interoffice-api@$(digest_de api "$A")" \
  "el digest de despliegue.env es el verificado"
CADDY_A="$(de_version "$A" ARCHIVOS_CADDY)"
PG_A="$(de_version "$A" ARCHIVOS_POSTGRES)"
[[ "$CADDY_A" =~ ^$C/archivos/caddy-[0-9a-f]{16}$ && -f "$CADDY_A/Caddyfile" ]] &&
  ok "el Caddyfile queda en una carpeta con la huella del contenido" || no "ARCHIVOS_CADDY mal: $CADDY_A"
[[ "$PG_A" =~ ^$C/archivos/postgres-[0-9a-f]{16}$ && -f "$PG_A/02-roles.sh" ]] &&
  ok "los scripts de PostgreSQL también" || no "ARCHIVOS_POSTGRES mal: $PG_A"
contiene "$LOG" "--env-file $C/.env --env-file $C/versiones/$A/despliegue.env" \
  "compose con el .env y el despliegue.env de la versión"
contiene "$LOG" "docker pull -q caddy:2@sha256:" "trae Caddy por digest"
contiene "$LOG" "docker pull -q pgvector/pgvector:pg16@sha256:" "trae PostgreSQL por digest"
orden="$(grep -oE '^compose (config|run|up|ps)' "$LOG" | cut -d' ' -f2 | tr '\n' ' ')"
iguales "$orden" "config config run config up up ps " "revisa, migra, levanta y mira que siga corriendo"
contiene "$LOG" "--profile migraciones --profile herramientas config" "revisa el compose con todos los perfiles"
contiene "$LOG" "compose up VER=$A RANGOS=173.245.48.0/20 2400:cb00::/32 CARPETA=$C" \
  "pasa los rangos en una línea y CARPETA"
contiene "$LOG" "--pull never" "levanta sin volver a traer imágenes"
contiene "$LOG" "--remove-orphans --pull never caddy api worker web admin" \
  "espera a todo menos a Kuma"
contiene "$LOG" "up -d --no-deps --pull never kuma" "y levanta Kuma aparte"
contiene "$LOG" "--profile migraciones run --rm --pull never migraciones" "migra con su perfil"
[[ -f "$C/versiones/$A/docker-compose.yml" && -f "$C/versiones/$A/caddy/Caddyfile" ]] &&
  ok "copia los archivos de la imagen despliegue" || no "faltan archivos en versiones/$A"
contiene "$C/despliegues.log" "ok $A" "deja constancia en despliegues.log"
[[ -n "$(grep -lF "Versión $A desplegada" "$C"/registros/*-desplegar.log 2>/dev/null)" ]] &&
  ok "la salida queda en registros/" || no "sin bitácora en registros/"

echo "▶ desplegar.sh: segundo despliegue"
: >"$LOG"
rm -f "$C/secretos/brevo_api_key" && printf 'clave-de-prueba-brevo-0001' >"$C/secretos/brevo_api_key"
pasa "despliega B" por_ssh "desplegar $B"
iguales "$(cat "$C/secretos/brevo_api_key")" "clave-de-prueba-brevo-0001" "no pisa una clave de Brevo que existe"
iguales "$(cat "$C/secretos/costos_llave_privada")" "$llave_antes" "no cambia la llave del gasto real"
rm -f "$C/secretos/costos_db_clave"
: >"$LOG"
pasa "despliega B otra vez sin la clave del rol" por_ssh "desplegar $B"
iguales "$(cat "$C/secretos/database_url_costos")" \
  "postgresql://interoffice_costos:$(cat "$C/secretos/costos_db_clave")@postgres:5432/interoffice" \
  "con una clave nueva rehace la URL del rol"
iguales "$(actual)" "$B" "actual → B"
iguales "$(anterior)" "$A" "anterior → A"
iguales "$(de_version "$B" ARCHIVOS_CADDY)" "$CADDY_A" "mismo Caddyfile, misma carpeta (Caddy no se recrea)"
iguales "$(de_version "$B" ARCHIVOS_POSTGRES)" "$PG_A" "mismos scripts, misma carpeta (PostgreSQL no se recrea)"
no_contiene "$LOG" "docker pull -q caddy" "no vuelve a traer la imagen de Caddy"

echo "▶ desplegar.sh: fallas"
S1="$(printf 'c%.0s' {1..40})"
echo worker >"$DATOS/sin_firma"
: >"$LOG"
falla_con "firma inválida" "no tiene una firma válida de la CI para worker" por_ssh "desplegar $S1"
contiene "$TMP/salida" "no matching signatures" "muestra por qué falló cosign"
no_contiene "$LOG" "docker pull -q ghcr.io/dueno/interoffice-worker" "sin firma no trae esa imagen"
no_contiene "$LOG" "compose" "sin firma no llega al compose"
iguales "$(actual)" "$B" "sigue B"
rm "$DATOS/sin_firma"

echo api >"$DATOS/dos_digests"
falla_con "firma con dos digests" "no dice un único digest" por_ssh "desplegar $S1"
rm "$DATOS/dos_digests"
echo web >"$DATOS/pull_falla"
falla_con "no se puede traer" "No se pudo traer ghcr.io/dueno/interoffice-web@sha256:" por_ssh "desplegar $S1"
rm "$DATOS/pull_falla"
S4="$(printf 'f%.0s' {1..40})"
echo "$S4" >"$DATOS/sin_imagen"
falla_con "imagen que no existe" "MANIFEST_UNKNOWN" por_ssh "desplegar $S4"

S5="$(printf '1%.0s' {1..40})"
touch "$DATOS/sin_archivos"
falla_con "imagen despliegue sin archivos" "no trae los archivos esperados" por_ssh "desplegar $S5"
rm "$DATOS/sin_archivos"
touch "$DATOS/con_enlace"
falla_con "imagen despliegue con un enlace" "trae enlaces" por_ssh "desplegar $S5"
rm "$DATOS/con_enlace"
[[ ! -d "$C/versiones/$S5" ]] && ok "sin carpeta de versión si los archivos no sirven" || no "creó versiones/$S5"

echo "$S5" >"$DATOS/tercero_sin_digest"
: >"$LOG"
falla_con "imagen de terceros sin digest" "caddy:2.11.9-alpine del compose de $S5 no va fijada por digest" \
  por_ssh "desplegar $S5"
no_contiene "$LOG" "compose run" "sin digest no migra ni levanta"
S6="$(printf '2%.0s' {1..40})"
echo "$S6" >"$DATOS/politica_mala"
falla_con "compose con privilegios" "pide privilegios" por_ssh "desplegar $S6"
iguales "$(actual)" "$B" "sigue B"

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
contiene "$LOG" "compose up VER=$B" "vuelve a levantar B"
contiene "$LOG" "-a app=api -a sha=$B ghcr.io/dueno/interoffice-api@$(digest_de api "$B")" \
  "antes de volver, verifica otra vez las firmas de B"
iguales "$(actual)" "$B" "actual sigue en B"
iguales "$(anterior)" "$A" "anterior sigue en A"

S7="$(printf '3%.0s' {1..40})"
echo "$S7" >"$DATOS/inestable"
falla_con "contenedor que se reinicia en bucle" "worker restarting" por_ssh "desplegar $S7"
contiene "$TMP/salida" "sigue $B" "y vuelve a B"
iguales "$(actual)" "$B" "actual sigue en B"

echo "▶ desplegar.sh: revertir y estado"
: >"$LOG"
pasa "revertir" por_ssh "revertir"
iguales "$(actual)" "$A" "actual → A"
iguales "$(anterior)" "$B" "anterior → B"
contiene "$LOG" "compose up VER=$A" "levanta A"
contiene "$LOG" "-a app=worker -a sha=$A ghcr.io/dueno/interoffice-worker@$(digest_de worker "$A")" \
  "revertir verifica otra vez las firmas"
no_contiene "$LOG" "docker pull" "revertir no trae nada"
[[ -n "$(find "$C/registros" -name '*-revertir.log')" ]] && ok "revertir también deja bitácora" ||
  no "revertir sin bitácora"
pasa "revertir otra vez" por_ssh "revertir"
iguales "$(actual)" "$B" "vuelve a B"

printf '%s\n%s\n' "$S3" "$B" >"$DATOS/up_falla"
falla_con "volver a desplegar B y que no quede sana" "sigue $A" por_ssh "desplegar $B"
iguales "$(actual)" "$A" "vuelve a la anterior, A"
iguales "$(anterior)" "$B" "y B queda de anterior"
echo "$S3" >"$DATOS/up_falla"
pasa "revertir a B" por_ssh "revertir"
iguales "$(actual)" "$B" "actual → B"

echo worker >"$DATOS/sin_firma"
falla_con "revertir sin firma válida" "La imagen worker de $A no tiene una firma válida" por_ssh "revertir"
rm "$DATOS/sin_firma"
cp "$C/versiones/$A/despliegue.env" "$TMP/env.A"
sed -i 's|^IMAGEN_WEB=.*|IMAGEN_WEB=ghcr.io/otro/interoffice-web:latest|' "$C/versiones/$A/despliegue.env"
falla_con "revertir con un despliegue.env cambiado" "no trae la imagen web por digest" por_ssh "revertir"
cp "$TMP/env.A" "$C/versiones/$A/despliegue.env"
REF_API_A="$(de_version "$A" IMAGEN_API)"
grep -vxF "$REF_API_A" "$DATOS/locales" >"$DATOS/locales.x" || true
mv "$DATOS/locales.x" "$DATOS/locales"
falla_con "revertir sin la imagen" "Falta la imagen api de $A" por_ssh "revertir"
iguales "$(actual)" "$B" "si no se puede volver, no cambia nada"
pasa "estado" por_ssh "estado"
contiene "$TMP/salida" "actual:   $B" "estado dice la versión actual"
contiene "$TMP/salida" "SERVICE STATE HEALTH" "estado muestra los contenedores"

echo "▶ desplegar.sh: candado"
exec 8>"$C/.desplegar.lock"
flock -n 8
falla_con "otro despliegue en curso" "Ya hay un despliegue en curso" por_ssh "desplegar $A"
exec 8>&-

echo "▶ desplegar.sh: si se corta la conexión"
X="$(printf '9%.0s' {1..40})"
SSH_ORIGINAL_COMMAND="desplegar $X" ESPERA_ESTABLE=2 setsid bash "$DIR/desplegar.sh" >"$TMP/corte" 2>&1 &
padre=$!
for _ in $(seq 100); do grep -q "firma verificada" "$TMP/corte" && break; sleep 0.1; done
# Muere la sesión SSH (el script y su tail), como cuando se cae la conexión o la CI se rinde.
kill -TERM -- -"$padre" 2>/dev/null || true
wait "$padre" 2>/dev/null || true
flock -w 30 "$C/.desplegar.lock" true
iguales "$(actual)" "$X" "el despliegue termina aunque se corte la conexión"
contiene "$C/despliegues.log" "ok $X" "y queda en despliegues.log"

echo "▶ desplegar.sh: Kuma no frena el despliegue"
K="$(printf '0%.0s' {1..40})"
echo "$K" >"$DATOS/kuma_falla"
pasa "Kuma que no arranca no frena ni revierte el despliegue" por_ssh "desplegar $K"
contiene "$TMP/salida" "Uptime Kuma no arrancó" "avisa que Kuma no arrancó"
contiene "$TMP/salida" "Uptime Kuma no quedó corriendo" "y que no quedó corriendo"
iguales "$(actual)" "$K" "actual → la versión nueva"
rm -f "$DATOS/kuma_falla"

echo "▶ desplegar.sh: solo guarda 5 versiones"
: >"$DATOS/borradas"
rm -f "$DATOS"/{up_falla,migra_falla,sin_imagen,inestable,politica_mala,tercero_sin_digest}
REF_API_B="$(de_version "$B" IMAGEN_API)"
echo otro >"$DATOS/caddyfile"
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
contiene "$DATOS/borradas" "$REF_API_B" "borra por digest las imágenes de una versión vieja"
[[ ! -d "$C/versiones/$A" ]] && ok "borra la carpeta de una versión vieja" || no "quedó versiones/$A"
[[ ! -d "$CADDY_A" ]] && ok "borra la carpeta del Caddyfile que ya nadie usa" || no "quedó $CADDY_A"
[[ -d "$(de_version "$T8" ARCHIVOS_CADDY)" && -d "$PG_A" ]] && ok "deja las que se usan" ||
  no "borró una carpeta en uso"
n="$(find "$C/registros" -name '*.log' | wc -l)"
((n <= 20)) && ok "guarda a lo sumo 20 bitácoras ($n)" || no "quedaron $n bitácoras"

echo "▶ compose.sh"
componer() { bash "$DIR/compose.sh" "$@"; }
falla_con "sin orden" "Falta la orden" componer
falla_con "up no va por aquí" "interoffice-desplegar" componer up -d
falla_con "down no va por aquí" "interoffice-desplegar" componer down
falla_con "up después de opciones tampoco" "«up» no va por aquí" componer --profile herramientas up -d
: >"$LOG"
pasa "exec sobre la versión actual" componer exec api node dist/auth-admin/cli.js
contiene "$LOG" "-f $C/versiones/$(actual)/docker-compose.yml --env-file $C/.env --env-file $C/versiones/$(actual)/despliegue.env exec api" \
  "usa el compose, el .env y el despliegue.env de la versión actual"
contiene "$LOG" "compose exec VER=$(actual) RANGOS=173.245.48.0/20 2400:cb00::/32 CARPETA=$C" \
  "pasa los rangos y la carpeta"
pasa "logs -f pasa" componer logs -f api
mv "$C/versiones/$(actual)/despliegue.env" "$TMP/env.x"
falla_con "versión sin despliegue.env" "no apunta a una versión válida" componer ps
mv "$TMP/env.x" "$C/versiones/$(actual)/despliegue.env"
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
contiene "$TMP/salida" "master_key creado" "dice lo que creó"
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
[[ ! -e "$S/secretos/brevo_api_key" ]] && ok "sin preguntar deja pendiente la clave de Brevo" ||
  no "escribió brevo_api_key sin preguntar"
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
