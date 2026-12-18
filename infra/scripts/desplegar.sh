#!/usr/bin/env bash
# Despliegue en el VPS (tarea 8.3, docs/05 §6, ADR-031). Es el comando forzado de la llave SSH de
# la CI: en ~deploy/.ssh/authorized_keys,
#   restrict,command="/usr/local/bin/interoffice-desplegar" ssh-ed25519 AAAA… ci-despliegue
# así esa llave no abre una terminal ni puede correr otra cosa. La orden llega en
# SSH_ORIGINAL_COMMAND (o como argumentos, a mano):
#   desplegar <sha>   verifica las firmas de las imágenes de ese commit, las trae, migra y levanta
#   revertir          vuelve a la versión anterior, verificada otra vez (sin deshacer migraciones)
#   estado            versión actual, anterior y contenedores
#
# Qué protege: la CI firma cada imagen con cosign (llave propia, sin registro público porque el
# repositorio es privado), con la app y el commit como anotaciones, y aquí se verifica con la
# llave pública antes de usarla. Se trae justo el digest que firmó la CI y el compose lo usa por
# digest (versiones/<sha>/despliegue.env): mover una etiqueta después no cambia nada. El compose
# y el Caddyfile vienen en la imagen `despliegue`, firmada igual. Quien robe la llave SSH o el
# token de GHCR no puede levantar nada que la CI no haya firmado; sí una versión firmada más vieja.
#
# desplegar y revertir corren en su propia sesión, con la salida en registros/: si se cae la
# conexión SSH o la CI se rinde, terminan igual (incluida la vuelta atrás) en vez de quedar a
# medias. Depende de KillUserProcesses=no en logind, lo normal en Ubuntu.
#
# Se instala como root (deploy no puede cambiarlo):
#   sudo install -o root -g root -m 755 desplegar.sh /usr/local/bin/interoffice-desplegar
# Necesita /opt/interoffice/.env (infra/.env.example), los secretos (crear-secretos.sh), la llave
# pública en /opt/interoffice/cosign.pub, los rangos de endurecer.sh y `docker login ghcr.io`
# hecho por deploy con un token de solo lectura de paquetes (docs/05 §5).
set -euo pipefail
umask 027
export LC_ALL=C

# CARPETA, RANGOS, DOCKER_CONFIG y ESPERA_ESTABLE solo cambian en las pruebas
# (probar-despliegue.sh): por SSH, sshd no deja que el cliente ponga variables
# (PermitUserEnvironment no).
CARPETA="${CARPETA:-/opt/interoffice}"
RANGOS="${RANGOS:-/etc/interoffice/rangos-cloudflare}"
CONFIG_DOCKER="${DOCKER_CONFIG:-$HOME/.docker}"
VERSIONES="$CARPETA/versiones"
ARCHIVOS="$CARPETA/archivos"
BITACORAS="$CARPETA/registros"
ENTORNO="$CARPETA/.env"
LLAVE_PUBLICA="$CARPETA/cosign.pub"
REGISTRO="$CARPETA/despliegues.log"
PROYECTO=interoffice
# Imágenes de cada versión; `despliegue` trae el compose (infra/docker/despliegue.Dockerfile).
APPS=(api worker web admin migraciones despliegue)
# Versiones (carpetas e imágenes) y bitácoras que se guardan.
GUARDAR=5
GUARDAR_BITACORAS=20
ESPERA_SEGUNDOS=300
# Tras levantar, cuánto esperar para ver que nada quedó reiniciándose en bucle.
ESPERA_ESTABLE="${ESPERA_ESTABLE:-20}"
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

# Una variable de un archivo de entorno, sin ejecutarlo.
leer_de() {
  grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2- || true
}
leer_env() { leer_de "$ENTORNO" "$1"; }
leer_version() { leer_de "$VERSIONES/$1/despliegue.env" "$2"; }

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

cargar() {
  [[ -f "$ENTORNO" ]] || fallar "Falta $ENTORNO (infra/.env.example)."
  GHCR_OWNER="$(leer_env GHCR_OWNER)"
  [[ "$GHCR_OWNER" =~ ^[a-z0-9][a-z0-9-]{0,38}$ ]] ||
    fallar "GHCR_OWNER en $ENTORNO falta o no es un usuario de GitHub en minúsculas."
  RANGOS_CLOUDFLARE="$(leer_rangos)"
}

preparar() {
  [[ -f "$ENTORNO" ]] || fallar "Falta $ENTORNO (infra/.env.example)."
  [[ -f "$LLAVE_PUBLICA" ]] || fallar "Falta $LLAVE_PUBLICA, la llave pública de cosign (docs/05 §6)."
  cargar
  mkdir -p "$VERSIONES" "$ARCHIVOS"
  # La clave opcional de Brevo (ADR-043): sin ella, la marca «ninguna» deja arrancar al worker sin
  # leer el cupo. crear-secretos.sh no la pisa; para ponerla, borre el archivo y córralo.
  if [[ -d "$CARPETA/secretos" && ! -e "$CARPETA/secretos/brevo_api_key" ]]; then
    printf 'ninguna' | secreto_nuevo brevo_api_key
    aviso "Sin secretos/brevo_api_key: queda la marca «ninguna» (el worker no lo usa)."
  fi
  # Un despliegue a la vez (la CI puede reintentar mientras otro sigue).
  exec 9>"$CARPETA/.desplegar.lock"
  flock -n 9 || fallar "Ya hay un despliegue en curso."
  secretos_costos
}

# Escribe secretos/<nombre> con lo que llega por stdin, 444, si no existe. Nunca pisa uno.
secreto_nuevo() {
  local archivo="$CARPETA/secretos/$1"
  if [[ -e "$archivo" ]]; then
    cat >/dev/null
    return 0
  fi
  (umask 077 && cat >"$archivo.nuevo" && [[ -s "$archivo.nuevo" ]] && chmod 444 "$archivo.nuevo" &&
    mv -n "$archivo.nuevo" "$archivo") || fallar "No se pudo crear secretos/$1."
  rm -f "$archivo.nuevo"
}

# Lo del gasto real de la IA (ADR-047), que se crea solo la primera vez: la clave del rol
# interoffice_costos (y su URL) y el par de llaves con que el panel cifra las credenciales para
# worker-costos (la API solo monta la pública). Nadie las escribe ni las ve.
secretos_costos() {
  local s="$CARPETA/secretos" bd url
  [[ -d "$s" ]] || return 0
  bd="$(leer_env POSTGRES_DB)"
  [[ "$bd" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || fallar "POSTGRES_DB inválido en $ENTORNO."
  if [[ ! -e "$s/costos_db_clave" ]]; then
    head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n' | secreto_nuevo costos_db_clave
    aviso "Creada la clave del rol de la BD del gasto real."
  fi
  [[ "$(<"$s/costos_db_clave")" =~ ^[0-9a-f]{64}$ ]] || fallar "secretos/costos_db_clave no es válida."
  url="postgresql://interoffice_costos:$(<"$s/costos_db_clave")@postgres:5432/$bd"
  # Si cambió la clave o la base, la URL vieja no serviría: se rehace.
  if [[ -e "$s/database_url_costos" && "$(<"$s/database_url_costos")" != "$url" ]]; then
    rm -f "$s/database_url_costos"
  fi
  printf '%s' "$url" | secreto_nuevo database_url_costos
  if [[ ! -e "$s/costos_llave_privada" ]]; then
    command -v openssl >/dev/null || fallar "Falta openssl para crear la llave del gasto real."
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2>/dev/null |
      secreto_nuevo costos_llave_privada
    # Una pública vieja no serviría con la privada nueva.
    rm -f "$s/costos_llave_publica"
    aviso "Creado el par de llaves del gasto real."
  fi
  [[ -e "$s/costos_llave_publica" ]] ||
    openssl pkey -in "$s/costos_llave_privada" -pubout 2>/dev/null | secreto_nuevo costos_llave_publica
}

# El rol interoffice_costos (ADR-047), en cada despliegue y sin depender de que la migración haya
# corrido en esta base (una restauración la trae ya aplicada): lo crea si falta, le pone la
# contraseña del secreto, sus permisos (solo las tablas del gasto real) y el cierre de lo que PUBLIC
# ejecuta por defecto (migración costos_endurecer). Todo es idempotente.
# La contraseña va por la entrada estándar (no queda en ningún argumento), sin registrar la
# sentencia ni aunque falle, y la salida de error de psql se descarta (podría repetirla).
clave_rol_costos() {
  local usuario bd clave
  usuario="$(leer_env POSTGRES_USER)"
  bd="$(leer_env POSTGRES_DB)"
  clave="$(<"$CARPETA/secretos/costos_db_clave")"
  [[ "$clave" =~ ^[0-9a-f]{64}$ ]] || fallar "secretos/costos_db_clave no es válida."
  {
    printf "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\n"
    printf "\\set clave '%s'\n" "$clave"
    cat <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'interoffice_costos') THEN
    CREATE ROLE interoffice_costos LOGIN;
  END IF;
END
$$;
ALTER ROLE interoffice_costos LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  CONNECTION LIMIT 3 PASSWORD :'clave';
\unset clave
GRANT CONNECT ON DATABASE :"bd" TO interoffice_costos;
GRANT USAGE ON SCHEMA public TO interoffice_costos;
GRANT SELECT ON "CredencialCosto" TO interoffice_costos;
GRANT SELECT, INSERT, UPDATE, DELETE ON "CostoProveedor", "LecturaCosto" TO interoffice_costos;
DO $$
DECLARE
  funcion regprocedure;
  rol text;
BEGIN
  FOR funcion IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'pg_catalog'::regnamespace
      AND (p.proname LIKE 'pg\_advisory\_%' OR p.proname LIKE 'pg\_try\_advisory\_%')
      AND p.proname NOT LIKE '%unlock%'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funcion);
    FOR rol IN
      SELECT DISTINCT a.grantee::regrole::text FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'public."Product"'::regclass AND a.privilege_type = 'SELECT'
        AND a.grantee <> 0 AND a.grantee <> c.relowner
        AND a.grantee <> 'interoffice_costos'::regrole
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s', funcion, rol);
    END LOOP;
  END LOOP;
  FOR funcion IN
    SELECT p.oid::regprocedure FROM pg_proc p
    WHERE p.pronamespace = 'pg_catalog'::regnamespace
      AND p.proname IN ('lo_create', 'lo_creat', 'lo_from_bytea', 'lowrite', 'lo_put')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', funcion);
  END LOOP;
END
$$;
SQL
  } | compose "$1" exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -v bd="$bd" -U "$usuario" -d "$bd" \
    >/dev/null 2>&1
}

imagen() { printf 'ghcr.io/%s/interoffice-%s' "$GHCR_OWNER" "$1"; }

# docker compose sobre una versión: su compose, el .env y su despliegue.env (imágenes por digest
# y carpetas de configuración), que va de último y manda.
compose() {
  local carpeta="$VERSIONES/$1"
  shift
  RANGOS_CLOUDFLARE="$RANGOS_CLOUDFLARE" CARPETA="$CARPETA" \
    docker compose -p "$PROYECTO" --project-directory "$carpeta" -f "$carpeta/docker-compose.yml" \
    --env-file "$ENTORNO" --env-file "$carpeta/despliegue.env" "$@"
}

# ¿La CI firmó `ref` como esta app y este commit? cosign corre en su contenedor, sin privilegios;
# deja su salida (JSON con el digest firmado) en FIRMA y, si falla, muestra por qué.
verificar_firma() {
  local ref="$1" app="$2" sha="$3" errores codigo=0
  errores="$(mktemp)"
  FIRMA="$(docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges:true \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:size=16m -e HOME=/tmp -e DOCKER_CONFIG=/docker \
    -v "$CONFIG_DOCKER:/docker:ro" -v "$LLAVE_PUBLICA:/cosign.pub:ro" \
    "$COSIGN_IMAGEN" verify --key /cosign.pub --insecure-ignore-tlog=true \
    -a "app=$app" -a "sha=$sha" "$ref" 2>"$errores")" || codigo=$?
  if ((codigo != 0)); then
    echo "  cosign terminó con el código $codigo:" >&2
    tail -n 5 "$errores" | sed 's/^/    /' >&2
  fi
  rm -f "$errores"
  return "$codigo"
}

# Verifica la firma de la etiqueta <sha> de una app, toma el digest que firmó la CI y trae justo
# ese contenido por digest: lo que se usa es lo verificado, aunque alguien mueva la etiqueta.
traer() {
  local app="$1" tag="$2" repo digest
  repo="$(imagen "$app")"
  verificar_firma "$repo:$tag" "$app" "$tag" ||
    fallar "$repo:$tag no tiene una firma válida de la CI para $app en $tag: no se despliega."
  digest="$(grep -oE '"docker-manifest-digest": ?"sha256:[0-9a-f]{64}"' <<<"$FIRMA" |
    grep -oE 'sha256:[0-9a-f]{64}' | sort -u)"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fallar "La firma de $repo:$tag no dice un único digest."
  docker pull -q "$repo@$digest" >/dev/null || fallar "No se pudo traer $repo@$digest."
  REFS[$app]="$repo@$digest"
  aviso "$app: firma verificada ($digest)."
}

# Copia los archivos de la imagen `despliegue` a versiones/.<tag>.nuevo.
extraer() {
  local tag="$1" nuevo="$VERSIONES/.$1.nuevo" id
  rm -rf "$nuevo"
  mkdir -p "$nuevo"
  id="$(docker create "${REFS[despliegue]}" ninguno)" ||
    fallar "No se pudo abrir la imagen despliegue de $tag."
  if ! { docker cp -q "$id:/docker-compose.yml" "$nuevo/" &&
    docker cp -q "$id:/caddy" "$nuevo/" && docker cp -q "$id:/postgres" "$nuevo/"; }; then
    docker rm "$id" >/dev/null 2>&1 || true
    fallar "La imagen despliegue de $tag no trae los archivos esperados."
  fi
  docker rm "$id" >/dev/null 2>&1 || true
  [[ -f "$nuevo/docker-compose.yml" && -f "$nuevo/caddy/Caddyfile" && -d "$nuevo/postgres/init" ]] ||
    fallar "La imagen despliegue de $tag no trae los archivos esperados."
  # Solo archivos y carpetas: un enlace o un dispositivo podría apuntar fuera de la versión.
  [[ -z "$(find "$nuevo" ! -type f ! -type d -print -quit)" ]] ||
    fallar "La imagen despliegue de $tag trae enlaces u otros tipos de archivo."
}

# Deja una carpeta de configuración en archivos/<nombre>-<huella del contenido> y dice la ruta. La
# ruta solo cambia si cambia el contenido: así Caddy y PostgreSQL no se recrean en cada versión.
fijar() {
  local origen="$1" nombre="$2" huella destino temporal
  huella="$(cd "$origen" && find . -type f -print0 | sort -z | xargs -0 -r sha256sum |
    sha256sum | cut -c1-16)"
  destino="$ARCHIVOS/$nombre-$huella"
  if [[ ! -d "$destino" ]]; then
    temporal="$ARCHIVOS/.$nombre-$huella.nuevo"
    rm -rf "$temporal"
    cp -a "$origen" "$temporal"
    mv -T "$temporal" "$destino"
  fi
  printf '%s' "$destino"
}

# El compose de una versión no puede pedir privilegios, y las imágenes de terceros (Caddy y
# PostgreSQL) tienen que ir fijadas por digest; se traen así antes de levantar con --pull never.
revisar_compose() {
  local tag="$1" config imagenes ref
  config="$(compose "$tag" --profile migraciones --profile herramientas config)" ||
    fallar "El compose de $tag no es válido."
  if grep -nE '^[[:space:]]*(privileged: true|(network_mode|pid|ipc|userns_mode|cgroup): "?host"?|cap_add:|devices:)|docker\.sock' \
    <<<"$config" >&2; then
    fallar "El compose de $tag pide privilegios que el despliegue no permite."
  fi
  imagenes="$(compose "$tag" --profile migraciones config --images)" ||
    fallar "El compose de $tag no es válido."
  while read -r ref; do
    [[ -z "$ref" || "$ref" == "ghcr.io/$GHCR_OWNER/interoffice-"* ]] && continue
    [[ "$ref" =~ ^[a-z0-9./_:-]+@sha256:[0-9a-f]{64}$ ]] ||
      fallar "La imagen $ref del compose de $tag no va fijada por digest."
    docker image inspect "$ref" >/dev/null 2>&1 || docker pull -q "$ref" >/dev/null ||
      fallar "No se pudo traer $ref."
  done <<<"$imagenes"
}

# Antes de volver a una versión guardada: su despliegue.env sigue diciendo imágenes por digest con
# la firma de la CI para ese commit, y siguen aquí.
verificar_version() {
  local tag="$1" app ref variable ruta
  [[ -f "$VERSIONES/$tag/despliegue.env" ]] || fallar "La versión $tag no tiene despliegue.env."
  for app in "${APPS[@]}"; do
    ref="$(leer_version "$tag" "IMAGEN_${app^^}")"
    [[ "$ref" == "$(imagen "$app")@sha256:"* && "${ref##*@sha256:}" =~ ^[0-9a-f]{64}$ ]] ||
      fallar "El despliegue.env de $tag no trae la imagen $app por digest."
    docker image inspect "$ref" >/dev/null 2>&1 || fallar "Falta la imagen $app de $tag."
    verificar_firma "$ref" "$app" "$tag" || fallar "La imagen $app de $tag no tiene una firma válida."
  done
  for variable in ARCHIVOS_CADDY ARCHIVOS_POSTGRES; do
    ruta="$(leer_version "$tag" "$variable")"
    [[ "$ruta" == "$ARCHIVOS/"* && "${ruta##*/}" =~ ^(caddy|postgres)-[0-9a-f]{16}$ && -d "$ruta" ]] ||
      fallar "Falta la carpeta $variable de $tag."
  done
  revisar_compose "$tag"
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
  local tag="$1" estados mal servicios servicio
  local -a principales=()
  # Uptime Kuma (8.5) es un aviso, no parte de la versión: si no arranca, el despliegue sigue y
  # no se revierte (revisión de la 8.5). Lo demás se levanta y se espera primero.
  servicios="$(compose "$tag" config --services)" || return 1
  while read -r servicio; do
    [[ -n "$servicio" && "$servicio" != kuma ]] && principales+=("$servicio")
  done <<<"$servicios"
  [[ ${#principales[@]} -gt 0 ]] || return 1
  compose "$tag" up -d --wait --wait-timeout "$ESPERA_SEGUNDOS" --remove-orphans --pull never \
    "${principales[@]}" || return 1
  if grep -qx kuma <<<"$servicios" && ! compose "$tag" up -d --no-deps --pull never kuma; then
    aviso "⚠ Uptime Kuma no arrancó; la web y el panel siguen. Vea «interoffice-compose logs kuma»."
  fi
  # Un worker que muere y se reinicia en bucle pasa el --wait (no tiene healthcheck): se mira
  # otra vez al rato.
  sleep "$ESPERA_ESTABLE"
  estados="$(compose "$tag" ps -a --format '{{.Service}} {{.State}}')" || return 1
  if grep -q '^kuma ' <<<"$estados" && ! grep -qx 'kuma running' <<<"$estados"; then
    aviso "⚠ Uptime Kuma no quedó corriendo; la web y el panel siguen."
  fi
  mal="$(grep -v ' running$' <<<"$estados" | grep -v '^kuma ' || true)"
  [[ -z "$mal" ]] && return 0
  echo "✖ Contenedores que no quedaron corriendo:" >&2
  sed 's/^/    /' <<<"$mal" >&2
  return 1
}

# ¿Alguna versión que se queda usa esta línea (IMAGEN_…=ref o ARCHIVOS_…=ruta)?
en_uso() { grep -qxF -- "$1" <<<"$EN_USO"; }

# Borra las versiones más viejas (carpeta e imágenes), salvo la actual y la anterior, las carpetas
# de configuración que ya nadie usa y las bitácoras viejas.
podar() {
  local actual anterior n=0 tag app ref ruta variable
  local -a borrar=() guardar=()
  actual="$(version_de actual)"
  anterior="$(version_de anterior)"
  while read -r tag; do
    [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || continue
    n=$((n + 1))
    if [[ $n -le $GUARDAR || "$tag" == "$actual" || "$tag" == "$anterior" ]]; then
      guardar+=("$tag")
    else
      borrar+=("$tag")
    fi
  done < <(find "$VERSIONES" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' | sort -rn | cut -d' ' -f2)
  # Una imagen o una carpeta puede repetirse entre versiones: solo se borra si nadie la usa.
  EN_USO=""
  for tag in "${guardar[@]}"; do EN_USO+="$(cat "$VERSIONES/$tag/despliegue.env" 2>/dev/null || true)"$'\n'; done
  for tag in "${borrar[@]}"; do
    for app in "${APPS[@]}"; do
      ref="$(leer_version "$tag" "IMAGEN_${app^^}")"
      if [[ -n "$ref" ]] && ! en_uso "IMAGEN_${app^^}=$ref"; then
        docker image rm "$ref" >/dev/null 2>&1 || true
      fi
    done
    rm -rf "${VERSIONES:?}/$tag"
    aviso "Versión $tag borrada."
  done
  while read -r ruta; do
    [[ -n "$ruta" ]] || continue
    variable="ARCHIVOS_CADDY"
    [[ "${ruta##*/}" == postgres-* ]] && variable="ARCHIVOS_POSTGRES"
    en_uso "$variable=$ruta" || rm -rf "$ruta"
  done < <(find "$ARCHIVOS" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/(caddy|postgres)-[0-9a-f]{16}')
  find "$BITACORAS" -maxdepth 1 -name '*.log' -printf '%T@ %p\n' 2>/dev/null | sort -rn |
    tail -n +$((GUARDAR_BITACORAS + 1)) | cut -d' ' -f2- | xargs -r rm -f
}

desplegar() {
  local tag="$1" previa volver app caddy postgres nuevo="$VERSIONES/.$1.nuevo"
  preparar
  previa="$(version_de actual)"
  registrar "desplegar $tag (actual: ${previa:-ninguna})"
  declare -gA REFS=()
  for app in "${APPS[@]}"; do traer "$app" "$tag"; done
  extraer "$tag"
  caddy="$(fijar "$nuevo/caddy" caddy)"
  postgres="$(fijar "$nuevo/postgres/init" postgres)"
  {
    for app in "${APPS[@]}"; do printf 'IMAGEN_%s=%s\n' "${app^^}" "${REFS[$app]}"; done
    printf 'ARCHIVOS_CADDY=%s\nARCHIVOS_POSTGRES=%s\n' "$caddy" "$postgres"
  } >"$nuevo/despliegue.env"
  rm -rf "${VERSIONES:?}/$tag"
  mv -T "$nuevo" "$VERSIONES/$tag"
  revisar_compose "$tag"
  # Antes de levantar: la versión que sigue corriendo tiene que tolerar el esquema nuevo
  # (cambios que solo agregan; docs/05 §6).
  compose "$tag" --profile migraciones run --rm --pull never migraciones ||
    fallar "Las migraciones de $tag fallaron; sigue corriendo ${previa:-nada}."
  clave_rol_costos "$tag" ||
    fallar "No se pudo poner la clave del rol del gasto real; sigue corriendo ${previa:-nada}."
  if levantar "$tag"; then
    if [[ -n "$previa" && "$previa" != "$tag" ]]; then enlazar anterior "$previa"; fi
    enlazar actual "$tag"
    touch "$VERSIONES/$tag"
    podar
    registrar "ok $tag"
    aviso "Versión $tag desplegada."
    return 0
  fi
  # A cuál volver: la que corría o, si se volvió a desplegar la misma, la anterior.
  volver="$previa"
  [[ "$volver" == "$tag" ]] && volver="$(version_de anterior)"
  if [[ -n "$volver" && "$volver" != "$tag" ]]; then
    echo "✖ La versión $tag no quedó sana: se vuelve a $volver." >&2
    verificar_version "$volver"
    levantar "$volver" || fallar "Tampoco levantó $volver: revise con 'estado' y los logs."
    if [[ "$volver" != "$previa" ]]; then
      enlazar actual "$volver"
      enlazar anterior "$tag"
    fi
    fallar "La versión $tag no quedó sana; sigue $volver."
  fi
  fallar "La versión $tag no quedó sana y no hay una anterior a la cual volver."
}

revertir() {
  local actual anterior
  preparar
  actual="$(version_de actual)"
  anterior="$(version_de anterior)"
  [[ -n "$anterior" ]] || fallar "No hay una versión anterior guardada."
  registrar "revertir a $anterior (actual: ${actual:-ninguna})"
  verificar_version "$anterior"
  levantar "$anterior" || fallar "La versión $anterior no quedó sana."
  enlazar actual "$anterior"
  if [[ -n "$actual" ]]; then enlazar anterior "$actual"; fi
  registrar "ok revertir $anterior"
  aviso "Se volvió a $anterior. Las migraciones no se deshacen."
}

estado() {
  local actual
  cargar
  actual="$(version_de actual)"
  echo "actual:   ${actual:-ninguna}"
  echo "anterior: $(version_de anterior)"
  [[ -n "$actual" ]] || return 0
  compose "$actual" ps --format 'table {{.Service}}\t{{.State}}\t{{.Health}}'
}

# Corre la orden en su propia sesión, con la salida en una bitácora que se va mostrando: si se
# cae la conexión, la orden sigue hasta el final; si no, el código de salida es el suyo.
separado() {
  local bitacora pid codigo=0
  mkdir -p "$BITACORAS"
  bitacora="$BITACORAS/$(date -u +%Y%m%dT%H%M%SZ)-$$-$1.log"
  setsid -w env -u SSH_ORIGINAL_COMMAND bash "${BASH_SOURCE[0]}" __separado "$@" \
    >"$bitacora" 2>&1 </dev/null &
  pid=$!
  tail -n +1 -s 0.5 -f --pid="$pid" "$bitacora" 2>/dev/null || true
  wait "$pid" || codigo=$?
  return "$codigo"
}

# La sesión separada (nunca por SSH: allí la orden viene en SSH_ORIGINAL_COMMAND).
if [[ -z "${SSH_ORIGINAL_COMMAND+x}" && "${1:-}" == __separado ]]; then
  if [[ "${2:-}" == desplegar && "${3:-}" =~ ^[0-9a-f]{40}$ && $# -eq 3 ]]; then
    desplegar "$3"
  elif [[ "${2:-}" == revertir && $# -eq 2 ]]; then
    revertir
  else
    fallar "Orden interna no permitida."
  fi
  exit 0
fi

orden="${SSH_ORIGINAL_COMMAND-$*}"
if [[ "$orden" =~ ^desplegar\ ([0-9a-f]{40})$ ]]; then
  separado desplegar "${BASH_REMATCH[1]}"
elif [[ "$orden" == revertir ]]; then
  separado revertir
elif [[ "$orden" == estado ]]; then
  estado
else
  # Sin repetir la orden: puede traer cualquier cosa.
  fallar "Orden no permitida. Use: desplegar <sha de 40>, revertir o estado."
fi
