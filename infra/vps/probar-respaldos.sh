#!/usr/bin/env bash
# Pruebas de respaldos.sh sin un VPS, Docker ni restic: comandos de mentira registran cada
# llamada y fallan cuando la prueba lo pide. Si restic está instalado (en la CI, el de Ubuntu),
# al final corre también con el restic de verdad y un repositorio local. Desde la raíz del repo,
# en Linux:
#   bash infra/vps/probar-respaldos.sh
# En Git Bash (Windows), dentro de un contenedor:
#   MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/vps:/v:ro" node:24-bookworm-slim \
#     bash /v/probar-respaldos.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
RESTIC_REAL="$(command -v restic || true)"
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

# ── Comandos de mentira ───────────────────────────────────────────────────────────────────
# Registran en $LOG. Fallas a pedido con archivos en $DATOS: sin_bd, dos_bd, dump_falla,
# backup_falla, forget_falla, restore_falla, pg_restore_falla, no_arranca, otra_migracion,
# otra_tabla, otras_filas, stats_falla, check_falla, backup_incompleto (sale con 3), bd_arrancando
# (pg_isready falla en la BD de producción) y repo_existe (cat config; init falla si ya existe).
# Uptime Kuma: sin_kuma (no corre), aviso_falla (no recibe el aviso) y kuma_de_verdad (el aviso
# corre con el node de verdad). Cada aviso queda en $DATOS/aviso: ficha, estado y mensaje.
# Con RESTIC_DE_VERDAD, el restic de mentira registra la llamada y le pasa todo al de verdad.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/docker" <<'FALSO'
#!/usr/bin/env bash
set -euo pipefail
echo "docker $*" >>"$LOG"
hay() { [[ -f "$DATOS/$1" ]]; }
manifiesto() {
  local migracion=20261201000000_inicial tabla=public.Producto filas=2
  if [[ "$1" == prueba ]]; then
    hay otra_migracion && migracion=20261202000000_otra
    hay otra_tabla && tabla=public.Otra
    hay otras_filas && filas=3
  fi
  printf 'migracion %s\ntabla %s %s\ntabla public._prisma_migrations 1\n' "$migracion" "$tabla" "$filas"
}
case "$1" in
  ps)
    if [[ "$*" == *service=kuma* ]]; then
      hay sin_kuma || echo kuma1
      exit 0
    fi
    hay sin_bd && exit 0
    echo bd1
    hay dos_bd && echo bd2
    exit 0 ;;
  inspect) echo "sha256:$(printf 'a%.0s' {1..64})"; exit 0 ;;
  run) touch "$DATOS/prueba_corriendo"; echo contenedor; exit 0 ;;
  rm) rm -f "$DATOS/prueba_corriendo"; exit 0 ;;
  exec)
    shift
    [[ "$1" == -i ]] && shift
    contenedor="$1"
    shift
    case "$1" in
      node)
        [[ "$contenedor" == kuma1 ]] || exit 1
        hay kuma_de_verdad && exec "$@"
        cat >"$DATOS/aviso"
        hay aviso_falla && exit 1
        exit 0 ;;
      pg_dump)
        hay dump_falla && exit 1
        hay dump_vacio && exit 0
        if hay dump_malo; then printf 'BASURA'; else printf 'VOLCADO'; fi
        exit 0 ;;
      pg_restore)
        entrada="$(cat)"
        [[ "$entrada" == VOLCADO ]] || exit 1
        [[ "$*" == *--list* ]] && exit 0
        hay pg_restore_falla && exit 1
        exit 0 ;;
      pg_isready)
        if [[ "$contenedor" == interoffice-prueba-restauracion ]]; then hay no_arranca && exit 1
        else hay bd_arrancando && exit 1; fi
        exit 0 ;;
      psql)
        if [[ "$contenedor" == interoffice-prueba-restauracion ]]; then manifiesto prueba; else manifiesto bd; fi
        exit 0 ;;
    esac ;;
esac
echo "docker de mentira: no sé hacer «$*»" >&2
exit 1
FALSO

cat >"$TMP/bin/restic" <<'FALSO'
#!/usr/bin/env bash
set -euo pipefail
echo "restic $* | repo=${RESTIC_REPOSITORY:-} clave=${RESTIC_PASSWORD_FILE:-} llave=${AWS_ACCESS_KEY_ID:-} cache=${RESTIC_CACHE_DIR:-} otra=${RESTIC_PASSWORD:-}${PATH_MALO:-} |" >>"$LOG"
[[ -n "${RESTIC_DE_VERDAD:-}" ]] && exec "$RESTIC_DE_VERDAD" "$@"
hay() { [[ -f "$DATOS/$1" ]]; }
case "$1" in
  version) echo "restic 0.0.0 de mentira"; exit 0 ;;
  cat) hay repo_existe && exit 0; exit 1 ;;
  init) hay repo_existe && exit 1; touch "$DATOS/repo_existe"; exit 0 ;;
  stats) hay stats_falla && exit 1; echo '{"total_size":1000,"total_file_count":5}'; exit 0 ;;
  backup)
    hay backup_falla && exit 1
    destino="$DATOS/repo"
    rm -rf "$destino"
    mkdir -p "$destino"
    for ruta in "$@"; do
      # Desde /: con una ruta absoluta, cp --parents falla si la carpeta actual es otra.
      [[ "$ruta" == /* ]] && (cd / && cp -a --parents "${ruta#/}" "$destino/")
    done
    echo '{"message_type":"summary","files_new":3,"snapshot_id":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}'
    hay backup_incompleto && exit 3
    exit 0 ;;
  restore)
    hay restore_falla && exit 1
    destino=""
    while (($# > 0)); do [[ "$1" == --target ]] && destino="$2"; shift; done
    cp -a "$DATOS/repo/." "$destino/"
    exit 0 ;;
  forget) hay forget_falla && exit 1; exit 0 ;;
  check) hay check_falla && exit 1; exit 0 ;;
  snapshots) echo "instantáneas de mentira"; exit 0 ;;
esac
echo "restic de mentira: no sé hacer «$*»" >&2
exit 1
FALSO

for comando in systemctl apt-get; do
  printf '#!/usr/bin/env bash\necho "%s $*" >>"$LOG"\n' "$comando" >"$TMP/bin/$comando"
done
printf '#!/usr/bin/env bash\necho "openssl $*" >>"$LOG"\nprintf "clave-de-mentira\\n"\n' >"$TMP/bin/openssl"
# install sin cambiar el dueño (las pruebas no corren como root).
cat >"$TMP/bin/install" <<'FALSO'
#!/usr/bin/env bash
echo "install $*" >>"$LOG"
args=()
while (($# > 0)); do
  case "$1" in -o | -g | -m) shift 2 ;; *) args+=("$1"); shift ;; esac
done
cp "${args[@]}"
FALSO
chmod +x "$TMP/bin"/*

# Un escenario limpio: carpetas de la app, configuración de restic y registro vacío.
nuevo() {
  ESC="$TMP/esc$RANDOM$RANDOM"
  mkdir -p "$ESC"/{datos,app/data/uploads/imagenes,app/data/importaciones,app/secretos,app/certs,conf,trabajo,cache,unidades,sbin,docker}
  export LOG="$ESC/log" DATOS="$ESC/datos" CARPETA="$ESC/app" CONF="$ESC/conf" TRABAJO="$ESC/trabajo"
  export CACHE="$ESC/cache" UNIDADES="$ESC/unidades" BINARIO="$ESC/sbin/interoffice-respaldos"
  export RESPALDOS_SIN_ROOT=1 ESPERA_BD_S=3 ESPERA_CANDADO_S=1 MARGEN_DISCO_BYTES=0
  export DIR_DOCKER="$ESC/docker" DIA_SEMANA=3
  # Si el script no las quitara, restic las vería (el registro dice otra=).
  export RESTIC_PASSWORD=no-debe-pasar RESTIC_PASSWORD_COMMAND=no-debe-pasar
  [[ ":$PATH:" == *":$TMP/bin:"* ]] || export PATH="$TMP/bin:$PATH"
  unset IMAGEN_BD RESTIC_DE_VERDAD
  : >"$LOG"
  printf 'POSTGRES_USER=dueno\nPOSTGRES_DB=interoffice\nGHCR_OWNER=x\n' >"$CARPETA/.env"
  echo llave-publica >"$CARPETA/cosign.pub"
  echo imagen >"$CARPETA/data/uploads/imagenes/a.webp"
  echo imagen >"$CARPETA/data/uploads/imagenes/b.webp"
  echo excel >"$CARPETA/data/importaciones/clientes.xlsx"
  echo MASTER >"$CARPETA/secretos/master_key"
  echo LLAVE-TLS >"$CARPETA/certs/origen.key"
  printf 'RESTIC_REPOSITORY=s3:https://cuenta.r2.cloudflarestorage.com/respaldos\nAWS_ACCESS_KEY_ID=llave1234\nAWS_SECRET_ACCESS_KEY=secreto1234567890\nRESTIC_PASSWORD=no-debe-pasar\nPATH_MALO=no-debe-pasar\n' >"$CONF/restic.env"
  echo clave >"$CONF/clave"
  touch "$DATOS/repo_existe"
}
R="$DIR/respaldos.sh"

echo "respaldar"
nuevo
pasa "un backup completo" bash "$R" respaldar
contiene "$LOG" "pg_dump -U dueno -d interoffice -Fc" "vuelca la BD del .env con pg_dump -Fc"
contiene "$LOG" "pg_restore --list" "revisa que el volcado se pueda leer"
contiene "$LOG" "restic backup --json --quiet --host interoffice --tag interoffice" "sube con host y etiqueta fijos"
contiene "$LOG" "$CARPETA/data/uploads" "las imágenes van al backup"
contiene "$LOG" "$CARPETA/.env" "el .env va al backup"
contiene "$LOG" "$CARPETA/cosign.pub" "cosign.pub va al backup"
no_contiene "$LOG" "secretos" "secretos/ no va al backup"
no_contiene "$LOG" "importaciones" "importaciones/ no va al backup"
no_contiene "$LOG" "certs" "certs/ no va al backup"
contiene "$LOG" "--group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune" "retención 7/4/6"
contiene "$LOG" "restic check |" "revisa el índice del repositorio entre semana"
no_contiene "$LOG" "--read-data-subset" "entre semana no lee los datos"
contiene "$LOG" "repo=s3:https://cuenta.r2.cloudflarestorage.com/respaldos clave=$CONF/clave llave=llave1234 cache=$CACHE otra= |" \
  "restic recibe el repositorio, la contraseña por archivo, la llave y la caché; nada más del archivo"
contiene "$TRABAJO/ultimo-respaldo" "0123456789abcdef" "anota la última instantánea"
[[ ! -e "$TRABAJO/bd.dump" && ! -e "$TRABAJO/manifiesto.txt" ]] && ok "borra el volcado local al terminar" ||
  no "el volcado local quedó en $TRABAJO"
contiene "$DATOS/repo$TRABAJO/manifiesto.txt" "migracion 20261201000000_inicial" "el manifiesto lleva las migraciones"
contiene "$DATOS/repo$TRABAJO/manifiesto.txt" "tabla public.Producto 2" "el manifiesto lleva las filas por tabla"
contiene "$DATOS/repo$TRABAJO/manifiesto.txt" "imagenes 2" "el manifiesto lleva cuántas imágenes hay"
[[ "$(stat -c %a "$TRABAJO")" == 700 ]] && ok "la carpeta de trabajo queda en 700" || no "la carpeta de trabajo no es 700"
contiene "$LOG" "pg_isready -q -U dueno -d interoffice" "espera a que PostgreSQL responda antes del volcado"
pasa "estado después de un backup" bash "$R" estado
contiene "$LOG" "restic snapshots --retry-lock 5m --host interoffice --tag interoffice --compact" \
  "estado espera si el repositorio está tomado"
contiene "$TMP/salida" "Respaldo, último éxito: " "estado muestra el último respaldo"
contiene "$TMP/salida" "Prueba de restauración, último éxito: ninguno" "estado dice que aún no hay prueba"
no_contiene "$TMP/salida" "⚠" "estado sin fallas no avisa"
touch "$DATOS/check_falla"
falla_con "si el check falla" "restic check encontró problemas" bash "$R" respaldar
contiene "$TRABAJO/ultimo-respaldo" "0123456789abcdef" "el backup que sí quedó se anota igual"
contiene "$TRABAJO/ultima-falla-respaldo" "restic check encontró problemas" "anota la falla"
bash "$R" estado >"$TMP/salida" 2>&1 || true
contiene "$TMP/salida" "⚠ Respaldo: la última corrida falló" "estado avisa que la última corrida falló"
rm "$DATOS/check_falla"
sleep 1
bash "$R" respaldar >/dev/null 2>&1
bash "$R" estado >"$TMP/salida" 2>&1 || true
no_contiene "$TMP/salida" "⚠" "un éxito después de la falla ya no avisa"

nuevo
: >"$LOG"
pasa "un domingo" env DIA_SEMANA=7 bash "$R" respaldar
contiene "$LOG" "restic check --read-data-subset 10%" "los domingos lee el 10 % de los datos"
nuevo
touch "$DATOS/backup_incompleto"
pasa "si restic no pudo leer algún archivo (sale con 3)" bash "$R" respaldar
contiene "$TMP/salida" "quedó sin ellos" "avisa que el backup quedó incompleto"
contiene "$TRABAJO/ultimo-respaldo" "incompleto" "lo anota como incompleto"
nuevo
touch "$DATOS/bd_arrancando"
falla_con "con PostgreSQL arrancando" "PostgreSQL no responde después de 3 s" bash "$R" respaldar
no_contiene "$LOG" "pg_dump" "no vuelca una BD que no responde"

nuevo
touch "$DATOS/sin_bd"
falla_con "sin PostgreSQL corriendo" "No hay un contenedor de PostgreSQL" bash "$R" respaldar
no_contiene "$LOG" "restic backup" "sin BD no sube nada"
nuevo
touch "$DATOS/dos_bd"
falla_con "con dos PostgreSQL" "más de un contenedor" bash "$R" respaldar
nuevo
touch "$DATOS/dump_falla"
falla_con "si pg_dump falla" "pg_dump falló" bash "$R" respaldar
no_contiene "$LOG" "restic backup" "sin volcado no sube nada"
nuevo
touch "$DATOS/dump_vacio"
falla_con "con el volcado vacío" "quedó vacío" bash "$R" respaldar
nuevo
touch "$DATOS/dump_malo"
falla_con "con un volcado ilegible" "no se puede leer con pg_restore" bash "$R" respaldar
no_contiene "$LOG" "restic backup" "un volcado ilegible no se sube"
nuevo
printf '$(touch %s)\nRESTIC_REPOSITORY=s3:https://cuenta.r2.cloudflarestorage.com/r\nAWS_ACCESS_KEY_ID=x$(touch %s)\n' \
  "$DATOS/ejecutado" "$DATOS/ejecutado" >"$CONF/restic.env"
bash "$R" respaldar >"$TMP/salida" 2>&1 || true
[[ ! -e "$DATOS/ejecutado" ]] && ok "restic.env no se ejecuta" || no "se ejecutó código de restic.env"
nuevo
touch "$DATOS/backup_falla"
falla_con "si restic backup falla" "restic backup falló" bash "$R" respaldar
[[ ! -e "$TRABAJO/ultimo-respaldo" ]] && ok "sin backup no anota el último" || no "anotó un backup que falló"
nuevo
touch "$DATOS/forget_falla"
falla_con "si la retención falla" "restic forget falló" bash "$R" respaldar
contiene "$TRABAJO/ultimo-respaldo" "0123456789abcdef" "si la retención falla, el backup se anota igual"
nuevo
rm "$CONF/restic.env"
falla_con "sin restic.env" "Falta $CONF/restic.env" bash "$R" respaldar
nuevo
rm "$CONF/clave"
falla_con "sin la contraseña de restic" "Falta $CONF/clave" bash "$R" respaldar
nuevo
printf 'POSTGRES_USER=due;no\nPOSTGRES_DB=interoffice\n' >"$CARPETA/.env"
falla_con "con un POSTGRES_USER raro" "POSTGRES_USER" bash "$R" respaldar
nuevo
exec 8>"$TRABAJO/.candado"
flock -n 8
falla_con "con otro respaldo en curso, espera y luego falla" "en curso desde hace más de 1 s" \
  bash "$R" respaldar
falla_con "restaurar no espera al respaldo en curso" "Ya hay un respaldo" bash "$R" restaurar "$ESC/r"
exec 8>&-

echo "probar"
nuevo
bash "$R" respaldar >/dev/null
: >"$LOG"
pasa "la prueba de restauración" bash "$R" probar
contiene "$LOG" "restic restore latest --quiet --host interoffice --tag interoffice --target $TRABAJO/prueba." "restaura el último backup en la carpeta de trabajo"
contiene "$LOG" "docker run -d --name interoffice-prueba-restauracion --network none --user 999:999 --cap-drop ALL" \
  "la BD de prueba va sin red, sin root y sin capacidades"
contiene "$LOG" "--read-only" "la BD de prueba con disco de solo lectura"
contiene "$LOG" "--memory 1g --cpus 1 --pids-limit 256 --shm-size 256m" \
  "la BD de prueba con topes de memoria, CPU y procesos, y la memoria compartida de producción"
contiene "$LOG" "-v /var/lib/postgresql/data " "la BD de prueba en un volumen anónimo"
contiene "$LOG" "restic stats latest --host interoffice --tag interoffice --mode restore-size --json" \
  "mide el último backup antes de restaurarlo"
contiene "$LOG" "sha256:aaaa" "con la misma imagen que corre en producción (por digest)"
contiene "$LOG" "pg_restore -U postgres -d prueba --no-owner --no-privileges --exit-on-error" "carga el volcado y frena al primer error"
contiene "$LOG" "docker rm -f -v interoffice-prueba-restauracion" "borra la BD de prueba y su volumen"
[[ ! -e "$DATOS/prueba_corriendo" ]] && ok "no deja la BD de prueba corriendo" || no "la BD de prueba quedó corriendo"
[[ -z "$(find "$TRABAJO" -maxdepth 1 -name 'prueba.*')" ]] && ok "borra lo restaurado" || no "lo restaurado quedó en $TRABAJO"
contiene "$TRABAJO/ultima-prueba" "ok" "anota la última prueba"
contiene "$TMP/salida" "Imágenes restauradas: 2" "cuenta las imágenes restauradas"

nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/otras_filas"
pasa "con otro número de filas solo avisa" bash "$R" probar
contiene "$TMP/salida" "otro número de filas" "avisa las filas distintas"
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/otra_migracion"
falla_con "con otras migraciones" "no coincide con el backup" bash "$R" probar
[[ ! -e "$TRABAJO/ultima-prueba" ]] && ok "una prueba fallida no cuenta como éxito" || no "anotó una prueba fallida"
contiene "$TRABAJO/ultima-falla-prueba" "no coincide con el backup" "anota la falla de la prueba"
bash "$R" estado >"$TMP/salida" 2>&1 || true
contiene "$TMP/salida" "⚠ Prueba de restauración: la última corrida falló" "estado avisa la prueba fallida"
[[ ! -e "$DATOS/prueba_corriendo" ]] && ok "también borra la BD de prueba si falla" || no "la BD de prueba quedó corriendo"
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/otra_tabla"
falla_con "con otras tablas" "Las tablas de la BD restaurada" bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/pg_restore_falla"
falla_con "si pg_restore falla" "pg_restore falló" bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/no_arranca"
falla_con "si la BD de prueba no arranca" "no arrancó" bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
falla_con "con una imagen sin digest" "por digest" env IMAGEN_BD=postgres:16 bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/sin_bd"
pasa "sin PostgreSQL corriendo, con la imagen por digest" \
  env IMAGEN_BD="pgvector/pgvector:1.0.0-pg16@sha256:$(printf 'b%.0s' {1..64})" bash "$R" probar
nuevo
mkdir -p "$DATOS/repo"
falla_con "un backup sin volcado" "no trae el volcado" bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
: >"$LOG"
falla_con "sin espacio para la prueba" "No hay espacio para la prueba" \
  env MARGEN_DISCO_BYTES=999999999999999999 bash "$R" probar
no_contiene "$LOG" "restic restore" "sin espacio no restaura nada"
nuevo
bash "$R" respaldar >/dev/null
touch "$DATOS/stats_falla"
falla_con "si no se puede medir el backup" "No se pudo medir" bash "$R" probar
nuevo
bash "$R" respaldar >/dev/null
mkdir -p "$TRABAJO/prueba.viejo1/var" && echo VOLCADO >"$TRABAJO/prueba.viejo1/var/bd.dump"
pasa "con restos de una prueba que murió" bash "$R" probar
[[ ! -e "$TRABAJO/prueba.viejo1" ]] && ok "borra los restos de la prueba anterior" ||
  no "quedaron los restos de la prueba anterior"

echo "restaurar"
nuevo
bash "$R" respaldar >/dev/null
pasa "en una carpeta nueva" bash "$R" restaurar "$ESC/restaurado"
[[ -s "$ESC/restaurado$TRABAJO/bd.dump" ]] && ok "extrae el volcado" || no "no extrajo el volcado"
mkdir -p "$ESC/lleno" && touch "$ESC/lleno/x"
falla_con "en una carpeta con archivos" "no está vacía" bash "$R" restaurar "$ESC/lleno"
falla_con "sobre la carpeta de la app" "No se restaura sobre" bash "$R" restaurar "$CARPETA/data/nuevo"
falla_con "con una instantánea rara" "Instantánea no válida" bash "$R" restaurar "$ESC/otro" "latest;rm"
falla_con "sin carpeta" "Uso:" bash "$R" restaurar

echo "instalar"
nuevo
pasa "con todo ya creado" bash "$R" instalar
no_contiene "$LOG" "restic init" "no crea un repositorio que ya existe"
no_contiene "$LOG" "apt-get" "no reinstala restic"
contiene "$LOG" "systemctl enable --now interoffice-respaldo.timer interoffice-prueba-restauracion.timer" "activa los dos timers"
contiene "$UNIDADES/interoffice-respaldo.service" "ExecStart=$BINARIO respaldar" "el servicio corre el script instalado"
contiene "$UNIDADES/interoffice-respaldo.service" "ProtectSystem=strict" "el servicio con el sistema de solo lectura"
contiene "$UNIDADES/interoffice-respaldo.service" \
  "InaccessiblePaths=-$CARPETA/secretos -$CARPETA/certs -$CARPETA/data/importaciones" \
  "el servicio no ve secretos/, certs/ ni importaciones/"
contiene "$UNIDADES/interoffice-respaldo.service" "UMask=0077" "el servicio crea archivos solo para root"
contiene "$UNIDADES/interoffice-respaldo.service" "SystemCallFilter=@system-service" "el servicio con filtro de llamadas"
contiene "$UNIDADES/interoffice-prueba-restauracion.service" "InaccessiblePaths=" "la prueba con el mismo endurecimiento"
contiene "$UNIDADES/interoffice-respaldo.service" "Restart=on-failure" "reintenta un fallo pasajero"
contiene "$UNIDADES/interoffice-respaldo.service" "StartLimitBurst=3" "con un tope de reintentos"
contiene "$UNIDADES/interoffice-prueba-restauracion.service" \
  "After=network-online.target docker.service interoffice-respaldo.service" \
  "la prueba espera al respaldo si los dos arrancan juntos"
no_contiene "$UNIDADES/interoffice-respaldo.service" "interoffice-respaldo.service" "el respaldo no se espera a sí mismo"
contiene "$UNIDADES/interoffice-respaldo.timer" "OnCalendar=*-*-* 02:00:00" "backup diario a las 02:00"
contiene "$UNIDADES/interoffice-prueba-restauracion.service" "ExecStart=$BINARIO probar" "la prueba corre 'probar'"
contiene "$UNIDADES/interoffice-prueba-restauracion.timer" "OnCalendar=*-*-01 03:30:00" "prueba el día 1 de cada mes"
cmp -s "$R" "$BINARIO" && ok "se copia como interoffice-respaldos" || no "no se copió el script"
contiene "$CONF/clave" "clave" "deja la contraseña que ya existía"

nuevo
rm "$DATOS/repo_existe" "$CONF/clave" "$CONF/restic.env"
printf 's3:https://s3.us-west-004.backblazeb2.com/interoffice-respaldos\nllave1234\nsecreto1234567890abc\n' >"$ESC/entrada"
if bash "$R" instalar <"$ESC/entrada" >"$TMP/salida" 2>&1; then ok "desde cero"; else
  no "desde cero: falló"
  sed 's/^/      /' "$TMP/salida"
fi
contiene "$LOG" "restic init" "crea el repositorio"
contiene "$CONF/restic.env" "RESTIC_REPOSITORY=s3:https://s3.us-west-004.backblazeb2.com/interoffice-respaldos" "guarda el repositorio"
contiene "$CONF/restic.env" "AWS_DEFAULT_REGION=us-west-004" "con B2, la región de su endpoint"
[[ "$(stat -c %a "$CONF/restic.env")" == 600 ]] && ok "restic.env en 600" || no "restic.env no es 600"
[[ "$(stat -c %a "$CONF/clave")" == 400 ]] && ok "la contraseña en 400" || no "la contraseña no es 400"
contiene "$TMP/salida" "gestor de contraseñas" "pide guardar la contraseña en el gestor"
no_contiene "$TMP/salida" "secreto1234567890abc" "no muestra la llave secreta"
[[ ! -e "$CONF/clave.nueva" ]] && ok "no deja la contraseña a medio crear" || no "quedó clave.nueva"
contiene "$LOG" "restic init | repo=s3:https://s3.us-west-004.backblazeb2.com/interoffice-respaldos clave=$CONF/clave.nueva" \
  "crea el repositorio con la contraseña nueva"

nuevo
rm "$CONF/clave"
falla_con "sin la contraseña y con el repositorio ya creado" "ponga su contraseña del gestor" \
  bash "$R" instalar
[[ ! -e "$CONF/clave" && ! -e "$CONF/clave.nueva" ]] && ok "no deja una contraseña que no abre el repositorio" ||
  no "dejó una contraseña que no abre el repositorio"
no_contiene "$TMP/salida" "guárdela YA" "no pide guardar una contraseña que no sirve"
no_contiene "$LOG" "systemctl enable" "no activa los timers"

nuevo
rm "$CONF/restic.env"
printf 's3:https://cuenta.r2.cloudflarestorage.com/respaldos\nllave1234\nsecreto1234567890abc\n' >"$ESC/entrada"
pasa "con R2" bash "$R" instalar <"$ESC/entrada"
no_contiene "$CONF/restic.env" "AWS_DEFAULT_REGION" "con R2, sin región"

nuevo
rm "$CONF/restic.env"
printf 'http://inseguro.example/x\n' >"$ESC/entrada"
falla_con "un repositorio sin https" "s3:https://" bash "$R" instalar <"$ESC/entrada"
nuevo
rm "$CONF/restic.env"
printf 's3:https://cuenta.r2.cloudflarestorage.com/respaldos\nllave con espacios\nsecreto1234567890abc\n' >"$ESC/entrada"
falla_con "una llave de acceso inválida" "llave de acceso no parece válida" bash "$R" instalar <"$ESC/entrada"
[[ ! -e "$CONF/restic.env" ]] && ok "no guarda una llave inválida" || no "guardó una llave inválida"
nuevo
rm "$CONF/restic.env"
printf 's3:https://cuenta.r2.cloudflarestorage.com/respaldos\nllave1234\ncorto\n' >"$ESC/entrada"
falla_con "una llave secreta inválida" "llave secreta no parece válida" bash "$R" instalar <"$ESC/entrada"
nuevo
rm "$CONF/restic.env"
printf 's3:https://cuenta.r2.cloudflarestorage.com/respaldos\nllave1234\nsecreto1234567890abc\n' >"$ESC/entrada"
# Como si restic no estuviera instalado (en la CI sí lo está): `command -v restic` falla.
# shellcheck disable=SC2317
command() { [[ "$*" == "-v restic" ]] && return 1; builtin command "$@"; }
export -f command
bash "$R" instalar <"$ESC/entrada" >"$TMP/salida" 2>&1 || true
unset -f command
contiene "$LOG" "apt-get update -qq" "sin restic, actualiza la lista de paquetes"
contiene "$LOG" "apt-get install -y -qq restic" "y lo instala de Ubuntu"

echo "aviso a Uptime Kuma"
FICHA=AbCdEf123456
export FICHA
# aviso_es <estado> <texto> <descripción>: el último aviso a Kuma.
aviso_es() {
  local f="$DATOS/aviso"
  if [[ -f "$f" && "$(sed -n 1p "$f")" == "$FICHA" && "$(sed -n 2p "$f")" == "$1" ]] &&
    grep -qF -- "$2" "$f"; then
    ok "$3"
  else
    no "$3 (último aviso: $(tr '\n' '|' <"$f" 2>/dev/null || echo ninguno))"
  fi
}
con_ficha() { printf '%s\n' "$FICHA" >"$CONF/aviso-kuma"; }

nuevo
pasa "un backup sin el aviso configurado" bash "$R" respaldar
no_contiene "$LOG" "service=kuma" "sin la ficha no busca a Kuma"
pasa "estado sin el aviso" bash "$R" estado
contiene "$TMP/salida" "Aviso a Uptime Kuma: sin configurar" "estado dice que falta el aviso"

nuevo
con_ficha
pasa "un backup con el aviso" bash "$R" respaldar
aviso_es up "Backup 0123456789abcdef" "avisa a Kuma que el backup salió bien"
contiene "$LOG" "label=com.docker.compose.service=kuma --filter status=running" "busca el Kuma del proyecto"
contiene "$LOG" "exec -i kuma1 node -e" "el aviso sale desde el contenedor de Kuma"
no_contiene "$LOG" "$FICHA" "la ficha no va en la línea de órdenes"
pasa "estado con el aviso" bash "$R" estado
contiene "$TMP/salida" "Aviso a Uptime Kuma: configurado" "estado dice que el aviso está configurado"
touch "$DATOS/dump_falla"
falla_con "un backup que falla" "pg_dump falló" bash "$R" respaldar
aviso_es down "pg_dump falló." "avisa a Kuma la falla y su motivo"
rm "$DATOS/dump_falla"
touch "$DATOS/pg_restore_falla"
falla_con "una prueba que falla" "pg_restore falló" bash "$R" probar
aviso_es down "pg_restore falló" "avisa a Kuma que la prueba falló"
rm "$DATOS/pg_restore_falla"
sleep 1
pasa "un backup después de la prueba fallida" bash "$R" respaldar
aviso_es down "pero la última prueba de restauración falló" "el monitor sigue caído mientras la prueba falle"
sleep 1
pasa "una prueba que vuelve a pasar" bash "$R" probar
aviso_es up "Prueba de restauración superada." "la prueba buena levanta el monitor"
touch "$DATOS/forget_falla"
falla_con "un backup cuya retención falla" "restic forget falló" bash "$R" respaldar
rm "$DATOS/forget_falla"
sleep 1
pasa "una prueba después del backup fallido" bash "$R" probar
aviso_es down "pero el último respaldo falló" "una prueba buena no tapa un respaldo fallido"

touch "$DATOS/backup_incompleto"
pasa "un backup incompleto con el aviso" bash "$R" respaldar
aviso_es down "incompleto: restic no pudo leer algunos archivos" "un backup incompleto baja el monitor"
rm "$DATOS/backup_incompleto"
rm -f "$DATOS/aviso"
exec 8>"$TRABAJO/.candado"
flock -n 8
falla_con "una prueba que espera a un respaldo en curso" "en curso desde hace más de 1 s" \
  bash "$R" probar
[[ ! -f "$DATOS/aviso" ]] && ok "esperar el candado no baja el monitor" ||
  no "esperar el candado avisó a Kuma: $(tr '\n' '|' <"$DATOS/aviso")"
exec 8>&-

nuevo
con_ficha
touch "$DATOS/sin_kuma"
pasa "un backup con Kuma apagado" bash "$R" respaldar
contiene "$TMP/salida" "Uptime Kuma no está corriendo" "dice que Kuma no está corriendo"
rm "$DATOS/sin_kuma"
touch "$DATOS/aviso_falla"
pasa "un backup que Kuma no recibe" bash "$R" respaldar
contiene "$TMP/salida" "Uptime Kuma no recibió el aviso" "dice que Kuma no recibió el aviso"
rm "$DATOS/aviso_falla"
echo 'ficha mala!' >"$CONF/aviso-kuma"
: >"$LOG"
pasa "un backup con una ficha inválida" bash "$R" respaldar
contiene "$TMP/salida" "no es válida" "avisa que la ficha no es válida"
no_contiene "$LOG" "exec -i kuma1" "no manda una ficha inválida"

nuevo
rm -f "$DATOS/aviso"
pasa "aviso con la URL de push" bash -c 'printf "https://estado.x/api/push/%s?status=up&msg=OK&ping=\n" "$FICHA" | bash "$1" aviso' _ "$R"
[[ "$(cat "$CONF/aviso-kuma")" == "$FICHA" ]] && ok "guarda solo la ficha" || no "guardó «$(cat "$CONF/aviso-kuma")»"
[[ "$(stat -c %a "$CONF/aviso-kuma")" == 400 ]] && ok "la ficha queda en 400" ||
  no "la ficha quedó en $(stat -c %a "$CONF/aviso-kuma")"
aviso_es up "Aviso de los respaldos configurado." "manda un aviso de prueba"
no_contiene "$TMP/salida" "$FICHA" "no muestra la ficha"
pasa "aviso con solo la ficha" bash -c 'printf "%s\n" "$FICHA" | bash "$1" aviso' _ "$R"
falla_con "aviso con otra cosa" "no es una URL de push" bash -c 'echo "https://x/otra cosa" | bash "$1" aviso' _ "$R"
touch "$DATOS/aviso_falla"
falla_con "aviso que Kuma no recibe" "Kuma no recibió el aviso de prueba" \
  bash -c 'printf "%s\n" "$FICHA" | bash "$1" aviso' _ "$R"
rm "$DATOS/aviso_falla"

if command -v node >/dev/null; then
  # El aviso con el node de verdad contra un Kuma de mentira en 127.0.0.1:3001, que responde como
  # Kuma: {"ok":true} si la ficha existe, 404 con {"ok":false} si no, y HTML mientras Kuma no
  # está configurado (también con 200).
  nuevo
  con_ficha
  touch "$DATOS/kuma_de_verdad"
  node -e '
    const fs = require("fs");
    require("http").createServer((q, s) => {
      fs.appendFileSync(process.argv[1], q.url + "\n");
      const modo = fs.existsSync(process.argv[2]) ? fs.readFileSync(process.argv[2], "utf8").trim() : "";
      if (modo === "html") { s.writeHead(200, { "content-type": "text/html" }); return s.end("<html></html>"); }
      const bien = q.url.startsWith("/api/push/" + process.env.FICHA + "?");
      s.writeHead(bien ? 200 : 404, { "content-type": "application/json" });
      s.end(JSON.stringify(bien ? { ok: true } : { ok: false, msg: "Monitor not found or not active." }));
    }).listen(3001, "127.0.0.1");
  ' "$DATOS/peticiones" "$DATOS/modo" &
  KUMA_FALSO=$!
  for _ in $(seq 50); do node -e 'require("net").connect(3001,"127.0.0.1").on("connect",()=>process.exit(0)).on("error",()=>process.exit(1))' && break; sleep 0.1; done
  pasa "un backup con el aviso de verdad" bash "$R" respaldar
  contiene "$DATOS/peticiones" "/api/push/$FICHA?status=up&msg=Backup+0123456789abcdef" \
    "el aviso llega a Kuma con la ficha, el estado y el mensaje"
  no_contiene "$TMP/salida" "no recibió" "Kuma lo recibe"
  echo otra-ficha-1234 >"$CONF/aviso-kuma"
  pasa "un backup con una ficha que Kuma no tiene" bash "$R" respaldar
  contiene "$TMP/salida" "Uptime Kuma no recibió el aviso" "una ficha que Kuma no conoce no cuenta como recibido"
  con_ficha
  echo html >"$DATOS/modo"
  pasa "un backup con Kuma sin configurar" bash "$R" respaldar
  contiene "$TMP/salida" "Uptime Kuma no recibió el aviso" "una página HTML no cuenta como recibido"
  kill "$KUMA_FALSO" 2>/dev/null || true
  wait "$KUMA_FALSO" 2>/dev/null || true
else
  echo "  (node no está instalado: el aviso de verdad se salta)"
fi

echo "con restic de verdad"
if [[ -n "$RESTIC_REAL" ]]; then
  echo "  $("$RESTIC_REAL" version | head -n 1)"
  nuevo
  export RESTIC_DE_VERDAD="$RESTIC_REAL"
  printf 'RESTIC_REPOSITORY=%s\n' "$ESC/repo" >"$CONF/restic.env"
  pasa "instalar crea el repositorio" bash "$R" instalar
  pasa "un backup" bash "$R" respaldar
  grep -Eq '^[0-9TZ:-]+ [0-9a-f]{8,64}$' "$TRABAJO/ultimo-respaldo" && ok "saca el id de la instantánea" ||
    no "no sacó el id de la instantánea ($(cat "$TRABAJO/ultimo-respaldo" 2>/dev/null))"
  id_de() { awk '{print $2}' "$TRABAJO/ultimo-respaldo"; }
  primero="$(id_de)"
  pasa "un segundo backup, con la retención y el check" bash "$R" respaldar
  medio="$(id_de)"
  pasa "un tercer backup el mismo día" bash "$R" respaldar
  ultimo="$(id_de)"
  instantaneas() {
    env -u RESTIC_PASSWORD -u RESTIC_PASSWORD_COMMAND "$RESTIC_REAL" -r "$ESC/repo" \
      --password-file "$CONF/clave" snapshots "$@"
  }
  # Se compara el campo "id": el de "parent" del tercero nombra al intermedio.
  # restic 0.16.4 (verificado en snapshot_policy.go) guarda el más reciente de cada día y, mientras
  # a --keep-daily le queden cupos, también el más antiguo del grupo: quedan el primero y el último.
  # Si cambia la versión de restic del runner, revisar esta regla. Si los backups cruzan la
  # medianoche UTC quedarían 3; tardan segundos, así que no se cubre.
  json="$(instantaneas --json)"
  if [[ -n "$primero" && -n "$medio" && -n "$ultimo" ]] &&
    (($(grep -o '"short_id"' <<<"$json" | wc -l) == 2)) && grep -qF "\"id\":\"$primero" <<<"$json" &&
    grep -qF "\"id\":\"$ultimo" <<<"$json" && ! grep -qF "\"id\":\"$medio" <<<"$json"; then
    ok "la retención borra los backups intermedios del día"
  else
    no "la retención no borró el backup intermedio del día"
    echo "esperados: primero=$primero y último=$ultimo; borrado: intermedio=$medio" >&2
    instantaneas --compact >&2 || true
  fi
  pasa "la prueba de restauración" bash "$R" probar
  contiene "$TMP/salida" "Imágenes restauradas: 2" "restaura las imágenes"
  if grep -q -- --retry-lock <<<"$("$RESTIC_REAL" snapshots --help 2>/dev/null)"; then
    pasa "estado" bash "$R" estado
    contiene "$TMP/salida" "Prueba de restauración, último éxito: " "estado con el restic de verdad"
  else
    echo "  (este restic no tiene --retry-lock, que llegó en la 0.16: estado se salta)"
  fi
  pasa "restaurar en una carpeta nueva" bash "$R" restaurar "$ESC/restaurado"
  contiene "$ESC/restaurado$TRABAJO/bd.dump" "VOLCADO" "extrae el volcado"
  [[ ! -e "$ESC/restaurado$CARPETA/secretos" && ! -e "$ESC/restaurado$CARPETA/data/importaciones" ]] &&
    ok "el backup no trae secretos/ ni importaciones/" || no "el backup trae secretos/ o importaciones/"
  unset RESTIC_DE_VERDAD
else
  echo "  (restic no está instalado: se salta)"
fi

echo
if ((FALLAS)); then
  echo "✘ $FALLAS pruebas fallaron"
  exit 1
fi
echo "✔ Todas las pruebas de respaldos.sh pasaron"
