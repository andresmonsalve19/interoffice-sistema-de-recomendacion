#!/usr/bin/env bash
# Crea los secretos de Docker del despliegue (tarea 8.3, docs/05 §5, ADR-031) en
# /opt/interoffice/secretos: carpeta 700 de deploy y archivos 444 (los contenedores corren con
# otros UID y Docker los monta tal cual en /run/secrets).
#
# Uso, en el VPS y como deploy, una vez:   bash crear-secretos.sh
#   - Las claves de PostgreSQL y la MASTER_KEY se generan al azar aquí: nadie las escribe ni
#     las ve. Las URL de conexión se arman con ellas y con el .env del servidor.
#   - El secreto de Turnstile, la URL del SMTP y (opcionales) la clave de OpenAI y la de la API
#     de Brevo se piden sin eco. Sin la de Brevo queda la marca «ninguna» (el worker no lee el
#     cupo del correo); para ponerla después, borre secretos/brevo_api_key y corra el script.
#   - Nunca sobrescribe: si un archivo ya existe lo deja. Para rotar uno, bórrelo y vuelva a
#     correr el script; ojo, las claves de PostgreSQL solo valen al crear el volumen: después se
#     cambian también con ALTER ROLE (docs/05 §7) y la MASTER_KEY con su rotación (ADR-013).
#
# CARPETA cambia la carpeta base (para las pruebas); SECRETOS_SIN_PREGUNTAR=si deja vacíos los
# que se piden (Turnstile, SMTP y OpenAI) para llenarlos después.
set -euo pipefail
umask 077

CARPETA="${CARPETA:-/opt/interoffice}"
DESTINO="$CARPETA/secretos"
ENTORNO="$CARPETA/.env"

fallar() {
  echo "✖ $*" >&2
  exit 1
}

# Una variable del .env del servidor, sin ejecutarlo (`source` correría lo que tenga).
leer_env() {
  local nombre="$1" valor
  valor="$(grep -E "^${nombre}=" "$ENTORNO" | tail -n 1 | cut -d= -f2-)" || true
  [[ "$valor" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] ||
    fallar "$nombre en $ENTORNO falta o no es un identificador de PostgreSQL (minúsculas, números y _)."
  printf '%s' "$valor"
}

# 32 bytes al azar en hexadecimal: sin caracteres que haya que escapar en una URL.
al_azar_hex() {
  head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n'
}

# Escribe un secreto si no existe. El contenido llega por stdin, nunca como argumento (los
# argumentos se ven en `ps`).
escribir() {
  local nombre="$1" archivo="$DESTINO/$1" temporal
  if [[ -e "$archivo" ]]; then
    echo "· $nombre ya existe: no se toca."
    cat >/dev/null
    return
  fi
  temporal="$(mktemp "$DESTINO/.$nombre.XXXXXX")"
  cat >"$temporal"
  [[ -s "$temporal" ]] || {
    rm -f "$temporal"
    fallar "$nombre quedó vacío."
  }
  chmod 444 "$temporal"
  # -n: si otro proceso lo creó entretanto, gana el suyo (y el temporal sigue ahí).
  # coreutils 9.2 a 9.4 terminan con error cuando -n no mueve nada: lo que manda es el temporal.
  mv -n "$temporal" "$archivo" || true
  if [[ -e "$temporal" ]]; then
    rm -f "$temporal"
    echo "· $nombre ya existía: no se tocó."
  else
    echo "✔ $nombre creado."
  fi
}

# Lee un secreto del archivo (para armar las URL con las claves que ya existen).
contenido() {
  local valor
  valor="$(<"$DESTINO/$1")"
  printf '%s' "$valor"
}

# Pide un valor sin mostrarlo. Vacío solo si es opcional o con SECRETOS_SIN_PREGUNTAR=si.
pedir() {
  local nombre="$1" pregunta="$2" patron="$3" opcional="${4:-no}" valor=""
  [[ -e "$DESTINO/$nombre" ]] && {
    echo "· $nombre ya existe: no se toca."
    return
  }
  if [[ "${SECRETOS_SIN_PREGUNTAR:-}" == si ]]; then
    echo "· $nombre queda pendiente: vuelva a correr el script sin SECRETOS_SIN_PREGUNTAR."
    return
  fi
  [[ -t 0 ]] || fallar "Sin terminal no se puede pedir $nombre."
  read -rs -p "$pregunta: " valor || valor=""
  echo
  if [[ -z "$valor" ]]; then
    [[ "$opcional" == si ]] && {
      echo "· $nombre omitido."
      return
    }
    fallar "$nombre es obligatorio."
  fi
  [[ "$valor" =~ $patron ]] || fallar "$nombre no tiene el formato esperado."
  printf '%s' "$valor" | escribir "$nombre"
}

[[ -f "$ENTORNO" ]] || fallar "Falta $ENTORNO: cópielo de infra/.env.example y llénelo primero."
POSTGRES_USER="$(leer_env POSTGRES_USER)"
APP_DB_USER="$(leer_env APP_DB_USER)"
POSTGRES_DB="$(leer_env POSTGRES_DB)"
[[ "$POSTGRES_USER" != "$APP_DB_USER" ]] || fallar "POSTGRES_USER y APP_DB_USER deben ser distintos."

if [[ -e "$DESTINO" && ! -O "$DESTINO" ]]; then
  fallar "$DESTINO no es de $(id -un): corra el script como deploy."
fi
install -d -m 700 "$DESTINO"

al_azar_hex | escribir postgres_clave
al_azar_hex | escribir app_db_clave
printf 'postgresql://%s:%s@postgres:5432/%s' \
  "$POSTGRES_USER" "$(contenido postgres_clave)" "$POSTGRES_DB" | escribir database_url_migraciones
printf 'postgresql://%s:%s@postgres:5432/%s' \
  "$APP_DB_USER" "$(contenido app_db_clave)" "$POSTGRES_DB" | escribir database_url_app
# 32 bytes en base64, el formato que pide la API (AES-256-GCM, ADR-013).
head -c 32 /dev/urandom | base64 -w0 | escribir master_key

pedir turnstile_secret 'Secreto de Turnstile (Cloudflare → Turnstile → el sitio)' '^[^[:space:]]{20,}$'
pedir smtp_url 'URL del SMTP con TLS (smtps://usuario:clave@servidor:465)' '^smtps?://[^[:space:]]+$'
pedir openai_api_key 'Clave de OpenAI solo para los embeddings (Enter para omitir)' '^[^[:space:]]{20,}$' si
pedir brevo_api_key 'Clave de la API de Brevo, para el cupo del correo (Enter para omitir)' '^[^[:space:]]{20,500}$' si
# Gasto real de la IA (ADR-046): las claves de administrador de OpenAI y de Anthropic.
pedir openai_costos_key 'Clave de administrador de OpenAI, para el gasto real (Enter para omitir)' '^[^[:space:]]{20,500}$' si
pedir anthropic_costos_key 'Clave de administrador de Anthropic, para el gasto real (Enter para omitir)' '^[^[:space:]]{20,500}$' si
# La cuenta de servicio de Google es un JSON de varias líneas: se guarda en base64. Llega por la
# entrada estándar (GOOGLE_COSTOS_JSON=-, sin copiarla al disco del VPS) o desde un archivo
# (GOOGLE_COSTOS_JSON=/ruta/clave.json), que este script no borra.
if [[ -n "${GOOGLE_COSTOS_JSON:-}" ]]; then
  [[ ! -e "$DESTINO/google_costos_cuenta" ]] ||
    fallar "google_costos_cuenta ya existe (quizá con «ninguna»): bórrelo primero y repita."
  cuenta_google="$(mktemp)"
  trap 'rm -f "$cuenta_google"' EXIT
  if [[ "$GOOGLE_COSTOS_JSON" == - ]]; then
    head -c 20000 >"$cuenta_google"
  else
    [[ -f "$GOOGLE_COSTOS_JSON" ]] || fallar "No existe $GOOGLE_COSTOS_JSON."
    head -c 20000 "$GOOGLE_COSTOS_JSON" >"$cuenta_google"
  fi
  grep -q '"type": *"service_account"' "$cuenta_google" ||
    fallar "Lo recibido no es la clave de una cuenta de servicio de Google."
  base64 -w0 "$cuenta_google" | escribir google_costos_cuenta
  rm -f "$cuenta_google"
fi
# Sin clave, la marca: el compose monta el secreto siempre y el worker arranca sin usarlo.
# Con SECRETOS_SIN_PREGUNTAR=si quedan pendientes (y las pone desplegar.sh), como dice `pedir`.
if [[ "${SECRETOS_SIN_PREGUNTAR:-}" != si ]]; then
  for opcional in brevo_api_key openai_costos_key anthropic_costos_key google_costos_cuenta; do
    [[ -e "$DESTINO/$opcional" ]] || printf 'ninguna' | escribir "$opcional"
  done
fi

echo "Listo: $DESTINO. Los valores no se muestran; para revisarlos, ls -l $DESTINO."
