#!/usr/bin/env bash
# Backups cifrados fuera del VPS y prueba de restauración (tarea 8.4, docs/05 §8, ADR-033).
#
# Instalar, una vez, en el VPS (después de endurecer.sh y del primer despliegue), con la carpeta
# infra/vps copiada a la de deploy (no a /tmp, que todos pueden escribir):
#   sudo bash ~/vps/respaldos.sh instalar
# Instala restic (de Ubuntu), pide el repositorio y sus llaves, genera la contraseña de restic,
# se copia a /usr/local/sbin/interoffice-respaldos y deja dos timers de systemd:
#   - interoffice-respaldo.timer: todos los días a las 02:00 (hora de Colombia), `respaldar`.
#   - interoffice-prueba-restauracion.timer: el día 1 de cada mes a las 03:30, `probar`.
#
# Órdenes (como root):
#   interoffice-respaldos respaldar   pg_dump de la BD + imágenes + .env → restic, y retención
#   interoffice-respaldos probar      restaura el último backup en una BD desechable y la revisa
#   interoffice-respaldos estado      últimos backups, último éxito y última falla de cada orden
#   interoffice-respaldos aviso       guarda la ficha del monitor push de Uptime Kuma (8.5): cada
#                                     respaldo y cada prueba le avisan si salieron bien
#   interoffice-respaldos restaurar <carpeta> [instantánea]
#                                     solo extrae los archivos de un backup en <carpeta> (vacía);
#                                     cargarlos en producción es a mano (docs/05 §8)
#
# Qué va al backup: el volcado de la BD (pg_dump -Fc, con el esquema de pg-boss), un manifiesto
# (migraciones y filas por tabla), /opt/interoffice/data/uploads, el .env y cosign.pub. Qué no va:
# secretos/ (con la MASTER_KEY), certs/ (llaves de TLS) e importaciones/ (archivos de paso con
# datos personales). La contraseña de restic no está en el backup: sin ella no se lee nada, así que
# va también en el gestor de contraseñas de la empresa.
#
# Pruebas sin un VPS: probar-respaldos.sh, con docker, restic y systemctl de mentira. Las rutas
# se cambian con variables (CONF, TRABAJO, CARPETA, UNIDADES, BINARIO).
set -euo pipefail
export LC_ALL=C
PATH="$PATH:/usr/sbin:/sbin"
umask 077

CARPETA="${CARPETA:-/opt/interoffice}"
CONF="${CONF:-/etc/interoffice/respaldos}"
TRABAJO="${TRABAJO:-/var/lib/interoffice-respaldos}"
CACHE="${CACHE:-/var/cache/interoffice-respaldos}"
UNIDADES="${UNIDADES:-/etc/systemd/system}"
BINARIO="${BINARIO:-/usr/local/sbin/interoffice-respaldos}"
PROYECTO=interoffice
HOST_RESTIC=interoffice
ETIQUETA=interoffice
# Retención (docs/05 §8): 7 diarios, 4 semanales y 6 mensuales.
RETENCION=(--keep-daily 7 --keep-weekly 4 --keep-monthly 6)
# Los domingos se leen y se comprueban de verdad datos del repositorio, no solo su índice.
LEER_LOS_DOMINGOS=10%
ESPERA_BD_S="${ESPERA_BD_S:-120}"
# Si el backup y la prueba coinciden (Persistent=true después de un apagado, o un backup largo),
# el segundo espera al primero en vez de fallar.
ESPERA_CANDADO_S="${ESPERA_CANDADO_S:-10800}"
# La prueba restaura el backup en el disco del VPS y lo carga en una BD: pide 3 veces su tamaño
# libre y este margen, en la carpeta de trabajo y en la de Docker, para no llenar producción.
MARGEN_DISCO_BYTES="${MARGEN_DISCO_BYTES:-5368709120}"
DIR_DOCKER="${DIR_DOCKER:-/var/lib/docker}"
CONTENEDOR_PRUEBA=interoffice-prueba-restauracion
SCRIPT="$(readlink -f "${BASH_SOURCE[0]}")"

# Si respaldar o probar fallan, queda anotado en $ANOTAR_FALLA (lo muestra `estado`): sin eso, la
# revisión semanal solo vería el último éxito.
ANOTAR_FALLA=""
fallar() {
  echo "✖ $*" >&2
  if [[ -n "$ANOTAR_FALLA" && -d "$TRABAJO" ]]; then
    printf '%s falla: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >"$ANOTAR_FALLA" 2>/dev/null || true
  fi
  if ((AVISAR_KUMA)); then avisar_kuma down "$*" || true; fi
  exit 1
}
aviso() { echo "· $*"; }
bien() { echo "✔ $*"; }

# Aviso a Uptime Kuma (8.5, ADR-034). Cada respaldo y cada prueba le dicen a un monitor «push» de
# Kuma si salieron bien; si en un día no llega un aviso bueno, Kuma alerta, y así se nota también
# un timer que no corrió. La ficha del monitor (la parte final de su URL de push) va en
# $ARCHIVO_AVISO, solo para root. El aviso sale desde dentro del contenedor de Kuma, con la ficha
# por la entrada estándar: sin un puerto publicado y sin la ficha en la línea de órdenes (ps).
ARCHIVO_AVISO="$CONF/aviso-kuma"
AVISAR_KUMA=0
AVISO_JS='let d="";process.stdin.setEncoding("utf8");process.stdin.on("data",(c)=>{d+=c;});
process.stdin.on("end",async()=>{const [ficha,status,msg]=d.split("\n");
const url="http://127.0.0.1:3001/api/push/"+encodeURIComponent(ficha)+"?"+new URLSearchParams({status,msg});
try{const r=await fetch(url,{signal:AbortSignal.timeout(10000)});const j=await r.json();
process.exit(j&&j.ok===true?0:1);}catch{process.exit(1);}});'

ficha_valida() { [[ "$1" =~ ^[A-Za-z0-9_-]{8,128}$ ]]; }

# avisar_kuma up|down <mensaje>. Sin la ficha no hace nada; si Kuma no recibe el aviso, lo dice y
# devuelve 1, pero nunca hace fallar el respaldo ni la prueba.
avisar_kuma() {
  local estado="$1" mensaje="${2//$'\n'/ }" ficha contenedor
  [[ -f "$ARCHIVO_AVISO" ]] || return 0
  ficha="$(tr -d '[:space:]' <"$ARCHIVO_AVISO")"
  if ! ficha_valida "$ficha"; then
    aviso "La ficha de $ARCHIVO_AVISO no es válida: no se avisó a Uptime Kuma."
    return 1
  fi
  contenedor="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter "label=com.docker.compose.service=kuma" --filter status=running 2>/dev/null | head -n 1)" || true
  if [[ -z "$contenedor" ]]; then
    aviso "Uptime Kuma no está corriendo: no se le avisó."
    return 1
  fi
  if ! printf '%s\n%s\n%s\n' "$ficha" "$estado" "${mensaje:0:250}" |
    timeout 30 docker exec -i "$contenedor" node -e "$AVISO_JS"; then
    aviso "Uptime Kuma no recibió el aviso: revise que el monitor push exista y esté activo."
    return 1
  fi
}

# Una variable de un archivo KEY=valor, sin ejecutarlo.
leer_de() {
  grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2- || true
}

# Carga el repositorio y sus llaves de $CONF/restic.env, solo las variables conocidas. La
# contraseña es $CONF/clave, o la de $1 (la nueva de `instalar`, antes de crear el repositorio).
cargar_restic() {
  local archivo="$CONF/restic.env" clave="${1:-$CONF/clave}" variable valor
  [[ -f "$archivo" ]] || fallar "Falta $archivo: corra 'respaldos.sh instalar'."
  [[ -f "$clave" ]] || fallar "Falta $clave, la contraseña de restic."
  for variable in RESTIC_REPOSITORY AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION; do
    valor="$(leer_de "$archivo" "$variable")"
    if [[ -n "$valor" ]]; then export "$variable=$valor"; else unset "$variable"; fi
  done
  [[ -n "${RESTIC_REPOSITORY:-}" ]] || fallar "Falta RESTIC_REPOSITORY en $archivo."
  export RESTIC_PASSWORD_FILE="$clave" RESTIC_CACHE_DIR="$CACHE"
  unset RESTIC_PASSWORD RESTIC_PASSWORD_COMMAND
}

# Un solo respaldo, prueba o restauración a la vez. Con $1 segundos, espera a que termine el otro.
candado() {
  local espera="${1:-0}"
  mkdir -p "$TRABAJO"
  chmod 700 "$TRABAJO"
  exec 9>"$TRABAJO/.candado"
  if ((espera > 0)); then
    flock -w "$espera" 9 || fallar "Hay un respaldo o una prueba en curso desde hace más de $espera s."
  else
    flock -n 9 || fallar "Ya hay un respaldo o una prueba en curso."
  fi
}

# El contenedor de PostgreSQL que está corriendo en el proyecto.
contenedor_bd() {
  local ids
  ids="$(docker ps -q --filter "label=com.docker.compose.project=$PROYECTO" \
    --filter "label=com.docker.compose.service=postgres" --filter status=running)"
  [[ -n "$ids" ]] || fallar "No hay un contenedor de PostgreSQL corriendo en el proyecto $PROYECTO."
  [[ "$(wc -l <<<"$ids")" == 1 ]] || fallar "Hay más de un contenedor de PostgreSQL en $PROYECTO."
  printf '%s' "$ids"
}

# Migraciones aplicadas y filas por tabla (fuera de los esquemas del sistema), ordenadas.
CONSULTA_MANIFIESTO="SELECT 'migracion ' || migration_name FROM _prisma_migrations
  WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1;
SELECT 'tabla ' || table_schema || '.' || table_name || ' ' ||
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I',
    table_schema, table_name), false, true, '')))[1]::text
  FROM information_schema.tables WHERE table_type = 'BASE TABLE'
  AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1;"

manifiesto_de() {
  local contenedor="$1" usuario="$2" bd="$3"
  docker exec "$contenedor" psql -X -v ON_ERROR_STOP=1 -U "$usuario" -d "$bd" -At \
    -c "$CONSULTA_MANIFIESTO"
}

# Cuántos archivos hay en una carpeta (0 si no existe).
contar_archivos() {
  if [[ -d "$1" ]]; then find "$1" -type f | wc -l | tr -d ' '; else echo 0; fi
}

# Espera a que PostgreSQL acepte conexiones: después de un reinicio, el timer (Persistent=true)
# puede correr con el contenedor en marcha pero todavía arrancando.
esperar_bd() {
  local contenedor="$1" usuario="$2" bd="$3" i
  for ((i = 0; i < ESPERA_BD_S; i++)); do
    docker exec "$contenedor" pg_isready -q -U "$usuario" -d "$bd" && return 0
    sleep 1
  done
  fallar "PostgreSQL no responde después de $ESPERA_BD_S s."
}

respaldar() {
  local contenedor usuario bd volcado manifiesto rutas=() salida instantanea codigo=0 nota=""
  ANOTAR_FALLA="$TRABAJO/ultima-falla-respaldo"
  AVISAR_KUMA=1
  [[ -f "$CARPETA/.env" ]] || fallar "Falta $CARPETA/.env."
  usuario="$(leer_de "$CARPETA/.env" POSTGRES_USER)"
  bd="$(leer_de "$CARPETA/.env" POSTGRES_DB)"
  [[ "$usuario" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || fallar "POSTGRES_USER en $CARPETA/.env no es válido."
  [[ "$bd" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || fallar "POSTGRES_DB en $CARPETA/.env no es válido."
  cargar_restic
  candado "$ESPERA_CANDADO_S"
  contenedor="$(contenedor_bd)"
  esperar_bd "$contenedor" "$usuario" "$bd"
  volcado="$TRABAJO/bd.dump"
  manifiesto="$TRABAJO/manifiesto.txt"
  rm -f "$volcado" "$manifiesto"
  trap 'rm -f "$TRABAJO/bd.dump" "$TRABAJO/manifiesto.txt"' EXIT

  # Por el socket del contenedor (confianza local de la imagen): no hace falta la contraseña.
  docker exec "$contenedor" pg_dump -U "$usuario" -d "$bd" -Fc >"$volcado" ||
    fallar "pg_dump falló."
  [[ -s "$volcado" ]] || fallar "El volcado quedó vacío."
  docker exec -i "$contenedor" pg_restore --list <"$volcado" >/dev/null ||
    fallar "El volcado no se puede leer con pg_restore."
  {
    echo "# Manifiesto del backup de Interoffice ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
    echo "# Las filas se cuentan justo después del volcado: pueden diferir un poco."
    manifiesto_de "$contenedor" "$usuario" "$bd" || fallar "No se pudo leer el manifiesto de la BD."
    echo "imagenes $(contar_archivos "$CARPETA/data/uploads")"
  } >"$manifiesto"

  rutas=("$volcado" "$manifiesto" "$CARPETA/.env")
  [[ -d "$CARPETA/data/uploads" ]] && rutas+=("$CARPETA/data/uploads")
  [[ -f "$CARPETA/cosign.pub" ]] && rutas+=("$CARPETA/cosign.pub")
  # restic sale con 3 si no pudo leer algún archivo (p. ej. una imagen borrada a mitad del backup):
  # la instantánea queda, sin ese archivo.
  salida="$(restic backup --json --quiet --host "$HOST_RESTIC" --tag "$ETIQUETA" "${rutas[@]}")" ||
    codigo=$?
  ((codigo == 0 || codigo == 3)) || fallar "restic backup falló."
  instantanea="$(grep -o '"snapshot_id":"[0-9a-f]*"' <<<"$salida" | tail -n 1 | cut -d'"' -f4)"
  [[ -n "$instantanea" ]] || fallar "restic no devolvió la instantánea."
  if ((codigo == 3)); then
    nota=" incompleto"
    aviso "restic no pudo leer algunos archivos: el backup $instantanea quedó sin ellos."
  fi
  # Se anota ya: si la retención o el check fallan, el backup igual existe.
  printf '%s %s%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$instantanea" "$nota" >"$TRABAJO/ultimo-respaldo"
  bien "Backup $instantanea"

  restic forget --quiet --host "$HOST_RESTIC" --tag "$ETIQUETA" --group-by host,tags \
    "${RETENCION[@]}" --prune || fallar "restic forget falló (el backup sí quedó)."
  if [[ "${DIA_SEMANA:-$(date +%u)}" == 7 ]]; then
    restic check --read-data-subset "$LEER_LOS_DOMINGOS" || fallar "restic check encontró problemas."
  else
    restic check || fallar "restic check encontró problemas."
  fi
  bien "Retención aplicada y repositorio revisado."
  # Mientras la última prueba de restauración siga fallando, el monitor queda caído. Un backup
  # incompleto también lo baja: falta algo y hay que mirarlo (revisión de la 8.5).
  if [[ -n "$nota" ]]; then
    avisar_kuma down "Backup $instantanea incompleto: restic no pudo leer algunos archivos." || true
  elif ultima_fallo ultima-prueba ultima-falla-prueba; then
    avisar_kuma down "Backup $instantanea$nota bien, pero la última prueba de restauración falló." || true
  else
    avisar_kuma up "Backup $instantanea$nota" || true
  fi
}

# Lo que cambió entre dos manifiestos: las migraciones y las tablas tienen que coincidir; las
# filas pueden diferir un poco (se cuentan después del volcado) y solo se avisan.
comparar_manifiestos() {
  local esperado="$1" obtenido="$2" problemas=0
  if ! diff <(grep '^migracion ' "$esperado") <(grep '^migracion ' "$obtenido") >/dev/null; then
    echo "✘ Las migraciones de la BD restaurada no son las del backup."
    problemas=1
  fi
  if ! diff <(grep '^tabla ' "$esperado" | cut -d' ' -f2) \
    <(grep '^tabla ' "$obtenido" | cut -d' ' -f2) >/dev/null; then
    echo "✘ Las tablas de la BD restaurada no son las del backup."
    problemas=1
  fi
  if ((problemas == 0)) && ! diff <(grep '^tabla ' "$esperado") <(grep '^tabla ' "$obtenido") >/dev/null; then
    aviso "Algunas tablas tienen otro número de filas (se contaron después del volcado):"
    diff <(grep '^tabla ' "$esperado") <(grep '^tabla ' "$obtenido") | grep '^[<>]' | sed 's/^/    /' || true
  fi
  return "$problemas"
}

# Bytes libres en el sistema de archivos de una carpeta.
libre_en() {
  df -P -B1 "$1" | awk 'NR == 2 { print $4 }'
}

# ¿Cabe la prueba? El último backup restaurado, más la BD cargada (que ocupa más que el volcado).
revisar_espacio() {
  local salida tamano necesario carpeta libre
  salida="$(restic stats latest --host "$HOST_RESTIC" --tag "$ETIQUETA" --mode restore-size --json)" ||
    fallar "No se pudo medir el último backup."
  tamano="$(grep -o '"total_size":[0-9]*' <<<"$salida" | head -n 1 | cut -d: -f2)"
  [[ "$tamano" =~ ^[0-9]+$ ]] || fallar "restic no dijo el tamaño del último backup."
  necesario=$((tamano * 3 + MARGEN_DISCO_BYTES))
  for carpeta in "$TRABAJO" "$DIR_DOCKER"; do
    [[ -d "$carpeta" ]] || continue
    libre="$(libre_en "$carpeta")"
    [[ "$libre" =~ ^[0-9]+$ ]] || fallar "No se pudo leer el espacio libre de $carpeta."
    ((libre >= necesario)) ||
      fallar "No hay espacio para la prueba en $carpeta: hay $libre bytes libres y pide $necesario."
  done
}

limpiar_prueba() {
  docker rm -f -v "$CONTENEDOR_PRUEBA" >/dev/null 2>&1 || true
  [[ -n "${DESTINO_PRUEBA:-}" ]] && rm -rf "$DESTINO_PRUEBA"
}

probar() {
  local imagen contenedor destino volcado esperado obtenido i esperadas restauradas
  ANOTAR_FALLA="$TRABAJO/ultima-falla-prueba"
  cargar_restic
  candado "$ESPERA_CANDADO_S"
  # Se avisa a Kuma solo después del candado: si espera a un respaldo en curso, no baja el monitor
  # (el respaldo avisa lo suyo). Si la prueba no corre, el monitor se cae solo sin latidos.
  AVISAR_KUMA=1
  # Lo que dejó una prueba que murió sin limpiar (SIGKILL, falta de memoria o un reinicio).
  find "$TRABAJO" -maxdepth 1 -name 'prueba.*' -exec rm -rf {} +
  # La misma imagen de PostgreSQL que corre en producción; sin ella, la de IMAGEN_BD.
  imagen="${IMAGEN_BD:-}"
  if [[ -z "$imagen" ]]; then
    contenedor="$(contenedor_bd)"
    imagen="$(docker inspect -f '{{.Image}}' "$contenedor")"
  fi
  [[ "$imagen" =~ ^(sha256:[0-9a-f]{64}|[a-z0-9./_-]+(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64})$ ]] ||
    fallar "La imagen de PostgreSQL debe ir por digest: $imagen"
  revisar_espacio

  DESTINO_PRUEBA="$(mktemp -d "$TRABAJO/prueba.XXXXXX")"
  destino="$DESTINO_PRUEBA"
  trap limpiar_prueba EXIT
  docker rm -f -v "$CONTENEDOR_PRUEBA" >/dev/null 2>&1 || true

  restic restore latest --quiet --host "$HOST_RESTIC" --tag "$ETIQUETA" --target "$destino" ||
    fallar "restic restore falló."
  volcado="$destino$TRABAJO/bd.dump"
  esperado="$destino$TRABAJO/manifiesto.txt"
  [[ -s "$volcado" ]] || fallar "El backup no trae el volcado de la BD."
  [[ -s "$esperado" ]] || fallar "El backup no trae el manifiesto."
  bien "Backup restaurado en $destino"

  # Una BD desechable: sin red, sin capacidades, disco de solo lectura salvo un volumen anónimo
  # que se borra con el contenedor. Confianza local porque nadie más llega a ella.
  docker run -d --name "$CONTENEDOR_PRUEBA" --network none --user 999:999 --cap-drop ALL \
    --security-opt no-new-privileges --read-only \
    --tmpfs /var/run/postgresql:size=1m,uid=999,gid=999,mode=0775 \
    --tmpfs /tmp:size=64m,uid=999,gid=999,mode=0700 \
    -v /var/lib/postgresql/data --memory 1g --cpus 1 --pids-limit 256 --shm-size 256m \
    -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=prueba "$imagen" >/dev/null ||
    fallar "No se pudo levantar la BD de prueba."
  # Por TCP: mientras corren los scripts de inicio, PostgreSQL solo escucha en el socket.
  for ((i = 0; i < ESPERA_BD_S; i++)); do
    docker exec "$CONTENEDOR_PRUEBA" pg_isready -q -h 127.0.0.1 -U postgres -d prueba && break
    sleep 1
  done
  ((i < ESPERA_BD_S)) || fallar "La BD de prueba no arrancó en $ESPERA_BD_S s."

  docker exec -i "$CONTENEDOR_PRUEBA" pg_restore -U postgres -d prueba --no-owner --no-privileges \
    --exit-on-error <"$volcado" || fallar "pg_restore falló: el backup no se puede cargar."
  obtenido="$destino/manifiesto-restaurado.txt"
  manifiesto_de "$CONTENEDOR_PRUEBA" postgres prueba >"$obtenido" ||
    fallar "No se pudo leer la BD restaurada."
  grep -q '^migracion ' "$obtenido" || fallar "La BD restaurada no tiene migraciones aplicadas."
  comparar_manifiestos "$esperado" "$obtenido" || fallar "La BD restaurada no coincide con el backup."
  bien "BD restaurada: $(grep -c '^migracion ' "$obtenido") migraciones y $(grep -c '^tabla ' "$obtenido") tablas."

  esperadas="$(grep '^imagenes ' "$esperado" | cut -d' ' -f2)"
  restauradas="$(contar_archivos "$destino$CARPETA/data/uploads")"
  if [[ "$esperadas" == "$restauradas" ]]; then
    bien "Imágenes restauradas: $restauradas."
  else
    aviso "Imágenes restauradas: $restauradas; el manifiesto dice ${esperadas:-?} (se contaron aparte)."
  fi
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ok >"$TRABAJO/ultima-prueba"
  bien "Prueba de restauración superada."
  if ultima_fallo ultimo-respaldo ultima-falla-respaldo; then
    avisar_kuma down "Prueba de restauración bien, pero el último respaldo falló." || true
  else
    avisar_kuma up "Prueba de restauración superada." || true
  fi
}

# ¿La última corrida de una orden falló? <archivo del éxito> <archivo de la falla>. Fechas ISO en
# UTC: se comparan como texto. Un backup que quedó pero cuyo check falló anota los dos en el mismo
# segundo: el empate cuenta como falla.
ultima_fallo() {
  local exito falla
  exito="$(cat "$TRABAJO/$1" 2>/dev/null || true)"
  falla="$(cat "$TRABAJO/$2" 2>/dev/null || true)"
  [[ -n "$falla" ]] && ! [[ "${exito%% *}" > "${falla%% *}" ]]
}

# El último éxito y la última falla de una orden; avisa si la falla es la más reciente.
mostrar_resultado() {
  local nombre="$1" exito falla
  exito="$(cat "$TRABAJO/$2" 2>/dev/null || true)"
  falla="$(cat "$TRABAJO/$3" 2>/dev/null || true)"
  echo "$nombre, último éxito: ${exito:-ninguno}"
  [[ -z "$falla" ]] && return 0
  echo "$nombre, última falla: $falla"
  if ultima_fallo "$2" "$3"; then
    echo "⚠ $nombre: la última corrida falló. Detalle: journalctl -u $4 -n 100"
  fi
}

estado() {
  cargar_restic
  # Espera si la retención o el check tienen el repositorio tomado.
  restic snapshots --retry-lock 5m --host "$HOST_RESTIC" --tag "$ETIQUETA" --compact ||
    fallar "No se pudo leer el repositorio."
  mostrar_resultado "Respaldo" ultimo-respaldo ultima-falla-respaldo interoffice-respaldo.service
  mostrar_resultado "Prueba de restauración" ultima-prueba ultima-falla-prueba \
    interoffice-prueba-restauracion.service
  if [[ -f "$ARCHIVO_AVISO" ]]; then
    echo "Aviso a Uptime Kuma: configurado."
  else
    echo "Aviso a Uptime Kuma: sin configurar (interoffice-respaldos aviso, docs/05 §9)."
  fi
}

# Guarda la ficha del monitor push de Kuma (docs/05 §9) y manda un aviso de prueba.
configurar_aviso() {
  local entrada ficha
  ((EUID == 0)) || [[ "${RESPALDOS_SIN_ROOT:-0}" == 1 ]] || fallar "Corra 'aviso' con sudo."
  echo "Pegue la URL de push del monitor de Uptime Kuma, o solo su ficha (no se verá):"
  IFS= read -rs entrada || true
  echo
  ficha="${entrada##*/api/push/}"
  ficha="${ficha%%\?*}"
  ficha="$(tr -d '[:space:]' <<<"$ficha")"
  ficha_valida "$ficha" || fallar "Eso no es una URL de push de Uptime Kuma ni su ficha."
  mkdir -p "$CONF"
  chmod 700 "$CONF"
  rm -f "$ARCHIVO_AVISO"
  (umask 277 && printf '%s\n' "$ficha" >"$ARCHIVO_AVISO")
  avisar_kuma up "Aviso de los respaldos configurado." ||
    fallar "La ficha quedó en $ARCHIVO_AVISO, pero Kuma no recibió el aviso de prueba."
  bien "Uptime Kuma recibió el aviso de prueba. Los respaldos y las pruebas le avisarán."
}

restaurar() {
  local destino="${1:-}" instantanea="${2:-latest}"
  [[ -n "$destino" ]] || fallar "Uso: interoffice-respaldos restaurar <carpeta vacía> [instantánea]"
  [[ "$instantanea" =~ ^(latest|[0-9a-f]{8,64})$ ]] || fallar "Instantánea no válida: $instantanea"
  if [[ -e "$destino" ]]; then
    [[ -d "$destino" && -z "$(ls -A "$destino")" ]] || fallar "$destino existe y no está vacía."
  fi
  case "$(readlink -m "$destino")" in
    / | "$CARPETA" | "$CARPETA"/*) fallar "No se restaura sobre $CARPETA: hágalo en otra carpeta." ;;
  esac
  cargar_restic
  candado 0
  restic restore "$instantanea" --host "$HOST_RESTIC" --tag "$ETIQUETA" --target "$destino" ||
    fallar "restic restore falló."
  bien "Archivos en $destino (el volcado en $destino$TRABAJO/bd.dump). Cargarlo es a mano: docs/05 §8."
}

# ── Instalación ───────────────────────────────────────────────────────────────────────────

escribir_unidades() {
  cat >"$UNIDADES/interoffice-respaldo.service" <<EOF
[Unit]
Description=Backup de Interoffice (BD e imágenes) con restic
Wants=network-online.target
After=network-online.target docker.service
Requires=docker.service
# Con un fallo pasajero (la red, el bucket) se reintenta: hasta 3 corridas en 12 h.
StartLimitIntervalSec=12h
StartLimitBurst=3

[Service]
Type=oneshot
ExecStart=$BINARIO respaldar
Restart=on-failure
RestartSec=15min
Nice=10
IOSchedulingClass=idle
PrivateTmp=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
UMask=0077
# Lo que nunca va al backup, ni aunque un cambio en las rutas lo pida (el - si no existe).
InaccessiblePaths=-$CARPETA/secretos -$CARPETA/certs -$CARPETA/data/importaciones
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
StateDirectory=interoffice-respaldos
StateDirectoryMode=0700
CacheDirectory=interoffice-respaldos
CacheDirectoryMode=0700
TimeoutStartSec=3h
EOF
  cat >"$UNIDADES/interoffice-respaldo.timer" <<'EOF'
[Unit]
Description=Backup diario de Interoffice

[Timer]
OnCalendar=*-*-* 02:00:00
RandomizedDelaySec=10m
Persistent=true

[Install]
WantedBy=timers.target
EOF
  sed -e 's/^Description=.*/Description=Prueba de restauración del backup de Interoffice/' \
    -e "s#^ExecStart=.*#ExecStart=$BINARIO probar#" \
    -e 's/^After=.*/& interoffice-respaldo.service/' \
    "$UNIDADES/interoffice-respaldo.service" >"$UNIDADES/interoffice-prueba-restauracion.service"
  cat >"$UNIDADES/interoffice-prueba-restauracion.timer" <<'EOF'
[Unit]
Description=Prueba mensual de restauración del backup de Interoffice

[Timer]
OnCalendar=*-*-01 03:30:00
RandomizedDelaySec=10m
Persistent=true

[Install]
WantedBy=timers.target
EOF
  chmod 644 "$UNIDADES"/interoffice-respaldo.{service,timer} \
    "$UNIDADES"/interoffice-prueba-restauracion.{service,timer}
}

# Pide el repositorio y sus llaves (sin mostrarlas) y escribe restic.env.
pedir_repositorio() {
  local repositorio llave secreto region=""
  echo "Repositorio de restic, compatible con S3, con el bucket al final. Por ejemplo:"
  echo "  s3:https://<cuenta>.r2.cloudflarestorage.com/<bucket>    (Cloudflare R2)"
  echo "  s3:https://s3.<región>.backblazeb2.com/<bucket>          (Backblaze B2)"
  read -r -p "RESTIC_REPOSITORY: " repositorio
  [[ "$repositorio" =~ ^s3:https://[a-z0-9.-]+(:[0-9]+)?/[a-z0-9][a-z0-9._-]{1,62}(/[A-Za-z0-9._-]+)*$ ]] ||
    fallar "El repositorio debe ser s3:https://<host>/<bucket>[/carpeta]."
  read -r -p "Llave de acceso (AWS_ACCESS_KEY_ID): " llave
  read -r -s -p "Llave secreta (AWS_SECRET_ACCESS_KEY, no se muestra): " secreto
  echo
  [[ "$llave" =~ ^[A-Za-z0-9]{8,128}$ ]] || fallar "La llave de acceso no parece válida."
  [[ "$secreto" =~ ^[A-Za-z0-9/+=]{16,128}$ ]] || fallar "La llave secreta no parece válida."
  # R2 no la necesita (us-east-1, la de restic por defecto, equivale a su «auto»); B2 usa la de su
  # endpoint, s3.<región>.backblazeb2.com.
  if [[ "$repositorio" =~ ^s3:https://s3\.([a-z0-9-]+)\.backblazeb2\.com/ ]]; then
    region="${BASH_REMATCH[1]}"
  fi
  {
    printf 'RESTIC_REPOSITORY=%s\nAWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' \
      "$repositorio" "$llave" "$secreto"
    [[ -z "$region" ]] || printf 'AWS_DEFAULT_REGION=%s\n' "$region"
  } >"$CONF/restic.env.nuevo"
  chmod 600 "$CONF/restic.env.nuevo"
  mv "$CONF/restic.env.nuevo" "$CONF/restic.env"
}

instalar() {
  ((EUID == 0)) || [[ "${RESPALDOS_SIN_ROOT:-0}" == 1 ]] || fallar "Corra 'instalar' con sudo."
  if ! command -v restic >/dev/null; then
    apt-get update -qq >/dev/null || fallar "No se pudo actualizar la lista de paquetes."
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq restic >/dev/null || fallar "No se pudo instalar restic."
  fi
  bien "restic: $(restic version | head -n 1)"
  mkdir -p "$CONF" "$TRABAJO" "$CACHE"
  chmod 700 "$CONF" "$TRABAJO" "$CACHE"
  if [[ -f "$CONF/restic.env" ]]; then
    aviso "Ya existe $CONF/restic.env: se deja. Para cambiarlo, bórrelo y vuelva a instalar."
  else
    pedir_repositorio
  fi
  if [[ -f "$CONF/clave" ]]; then
    aviso "Ya existe $CONF/clave: se deja."
    cargar_restic
    if restic cat config >/dev/null 2>&1; then
      bien "El repositorio ya existe y la contraseña lo abre."
    else
      restic init || fallar "restic init falló: revise el repositorio, las llaves o la contraseña."
      bien "Repositorio creado."
    fi
  else
    # La contraseña nueva solo queda si crea el repositorio: si ya existía, esta no lo abre y la
    # que sirve es la del gestor (una recuperación, docs/05 §8).
    rm -f "$CONF/clave.nueva"
    openssl rand -base64 48 | tr -d '\n' >"$CONF/clave.nueva"
    chmod 400 "$CONF/clave.nueva"
    cargar_restic "$CONF/clave.nueva"
    if ! restic init; then
      rm -f "$CONF/clave.nueva"
      fallar "restic init falló. Si el repositorio ya existe, ponga su contraseña del gestor en $CONF/clave (docs/05 §8); si no, revise el repositorio y las llaves."
    fi
    mv "$CONF/clave.nueva" "$CONF/clave"
    cargar_restic
    bien "Repositorio creado."
    echo "⚠ Contraseña de restic nueva en $CONF/clave. Sin ella los backups no se pueden leer:"
    echo "  guárdela YA en el gestor de contraseñas de la empresa (docs/05 §8)."
  fi
  if [[ "$SCRIPT" != "$(readlink -m "$BINARIO")" ]]; then
    install -o "${DUENO_BINARIO:-root}" -g "${DUENO_BINARIO:-root}" -m 755 "$SCRIPT" "$BINARIO"
  fi
  escribir_unidades
  systemctl daemon-reload
  systemctl enable --now interoffice-respaldo.timer interoffice-prueba-restauracion.timer
  bien "Timers activos. Primer backup ahora: sudo systemctl start interoffice-respaldo.service"
  echo "  y revíselo con: journalctl -u interoffice-respaldo.service -n 50"
  [[ -f "$ARCHIVO_AVISO" ]] ||
    echo "  Con Uptime Kuma arriba, conecte el aviso: sudo interoffice-respaldos aviso (docs/05 §9)."
}

uso() {
  echo "Uso: $0 instalar | respaldar | probar | estado | aviso | restaurar <carpeta> [instantánea]" >&2
  exit 2
}

principal() {
  (($# > 0)) || uso
  case "$1" in
    instalar) instalar ;;
    respaldar) respaldar ;;
    probar) probar ;;
    estado) estado ;;
    aviso) configurar_aviso ;;
    restaurar) shift; restaurar "$@" ;;
    *) uso ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  if ((EUID != 0)) && [[ "${RESPALDOS_SIN_ROOT:-0}" != 1 ]]; then
    fallar "Corra el script con sudo: lee $CONF y usa Docker."
  fi
  principal "$@"
fi
