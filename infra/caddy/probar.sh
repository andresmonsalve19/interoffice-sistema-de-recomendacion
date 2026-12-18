#!/usr/bin/env bash
# Prueba el Caddyfile de producción con Caddy de verdad (auditoría de la 8.6): levanta un Caddy
# desechable con certificados internos y sin la API detrás, y revisa que:
#   - un error que genera Caddy (502) salga con HSTS y nosniff y sin la cabecera Server;
#   - TRACE responda 405;
#   - ni el log de acceso ni el de errores guarden la consulta, el Referer, el JWT ni el correo de
#     Cloudflare Access (ASVS 14.2.1), también sin el `handle_errors` de los sitios;
#   - el puerto del aviso del worker a Kuma (8080) solo pase GET /api/push/<ficha> y no deje la
#     ficha en el log, y en el compose la red `aviso-kuma` sea solo de Caddy (en la IP que usa el
#     worker) y del worker, Kuma no esté en ella y solo Caddy publique puertos;
#   - Caddy y la API compartan solo `borde-api`: con dos redes, el DNS de Docker puede darle a
#     Caddy la IP de la API en la otra, la API no reconoce a Caddy como proxy y pierde la IP de
#     cada cliente (sus límites por IP serían uno solo para todos, ADR-049).
# Uso: bash infra/caddy/probar.sh   (CADDY_IMAGEN cambia la imagen; por defecto, la del compose)
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
IMAGEN="${CADDY_IMAGEN:-$(sed -n 's/^ *image: *\(caddy:[^ ]*\)$/\1/p' "$RAIZ/infra/docker-compose.yml" | head -1)}"
[[ -n "$IMAGEN" ]] || { echo "no encontré la imagen de Caddy en infra/docker-compose.yml" >&2; exit 1; }
PUERTO="${CADDY_PUERTO:-18443}"
PUERTO_AVISO="${CADDY_PUERTO_AVISO:-18080}"
NOMBRE="caddy-prueba-$$"
TMP="$(mktemp -d)"
FALLAS=0
trap 'docker rm -f "$NOMBRE" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

ok() { echo "  ok  $1"; }
no() {
  echo "  FALLA  $1" >&2
  FALLAS=$((FALLAS + 1))
}

# En Git Bash (Windows), Docker necesita la ruta de Windows de la carpeta temporal.
ruta_docker() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }

# $1: carpeta con el Caddyfile. Deja el contenedor corriendo.
levantar() {
  docker rm -f "$NOMBRE" >/dev/null 2>&1 || true
  MSYS_NO_PATHCONV=1 docker run -d --name "$NOMBRE" -p "127.0.0.1:$PUERTO:443" \
    -p "127.0.0.1:$PUERTO_AVISO:8080" \
    -v "$(ruta_docker "$1"):/etc/caddy:ro" -e MODO_TLS=interno -e RANGOS_CLOUDFLARE=0.0.0.0/0 \
    -e IP_AVISO_KUMA=0.0.0.0 \
    -e DOMINIO_WEB=web.prueba.test -e DOMINIO_ADMIN=admin.prueba.test \
    -e DOMINIO_MONITOREO=mon.prueba.test "$IMAGEN" >/dev/null
}

# Solicitud al panel con todo lo que no debe quedar en el log. Reintenta mientras Caddy arranca.
# $1: archivo para las cabeceras de la respuesta.
pedir_panel() {
  for _ in $(seq 1 20); do
    if curl -sk --max-time 10 --resolve "admin.prueba.test:$PUERTO:127.0.0.1" -D "$1" -o /dev/null \
      -H "Cf-Access-Jwt-Assertion: JWT-SECRETO-DE-PRUEBA" \
      -H "Cf-Access-Authenticated-User-Email: persona@ejemplo.co" \
      -H "Referer: https://admin.prueba.test/clientes?q=Referer-Secreto" \
      "https://admin.prueba.test:$PUERTO/admin-api/clientes?q=Juana%20Perez%201234567890"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

sin_fugas() {
  local log
  log="$(docker logs "$NOMBRE" 2>&1)"
  if grep -q 'Juana\|1234567890\|Referer-Secreto\|JWT-SECRETO\|persona@ejemplo' <<<"$log"; then
    no "$1: el log guarda la consulta, el Referer o datos de Access"
  else
    ok "$1: el log no guarda la consulta, el Referer ni datos de Access"
  fi
  grep -q '"uri":"/admin-api/clientes"' <<<"$log" && ok "$1: la URI queda sin la consulta" ||
    no "$1: no aparece la URI sin consulta en el log"
}

echo "Caddyfile con $IMAGEN"
mkdir -p "$TMP/completo" "$TMP/sin_errores"
cp "$RAIZ/infra/caddy/Caddyfile" "$TMP/completo/Caddyfile"

levantar "$TMP/completo"
pedir_panel "$TMP/cab" || {
  docker logs "$NOMBRE" 2>&1 | tail -5 >&2
  no "Caddy no respondió"
  exit 1
}
grep -q '^HTTP/[0-9.]* 502' "$TMP/cab" && ok "sin API, 502" || no "esperaba 502: $(head -1 "$TMP/cab")"
grep -qi '^Strict-Transport-Security: max-age=31536000; includeSubDomains' "$TMP/cab" &&
  ok "el 502 lleva HSTS" || no "el 502 no lleva HSTS"
grep -qi '^X-Content-Type-Options: nosniff' "$TMP/cab" && ok "el 502 lleva nosniff" || no "el 502 sin nosniff"
grep -qi '^Server:' "$TMP/cab" && no "el 502 lleva Server" || ok "el 502 no lleva Server"
codigo="$(curl -sk --max-time 10 --resolve "web.prueba.test:$PUERTO:127.0.0.1" -X TRACE -o /dev/null \
  -w '%{http_code}' "https://web.prueba.test:$PUERTO/")"
[[ "$codigo" == 405 ]] && ok "TRACE responde 405" || no "TRACE respondió $codigo"
sin_fugas "con handle_errors"

# El aviso a Kuma: sin Kuma detrás, la ficha válida llega al proxy (502) y lo demás no pasa.
FICHA_PRUEBA="FichaDePrueba_123"
aviso() { curl -s --max-time 15 -o /dev/null -w '%{http_code}' "$@"; }
codigo="$(aviso "http://127.0.0.1:$PUERTO_AVISO/api/push/$FICHA_PRUEBA?status=up&msg=OK&ping=")"
[[ "$codigo" == 502 ]] && ok "aviso: GET /api/push/<ficha> va a Kuma (502 sin Kuma)" ||
  no "aviso: /api/push respondió $codigo"
for ruta in / /dashboard /api/status-page/x /api/push/corta "/api/push/$FICHA_PRUEBA/x" /metrics; do
  codigo="$(aviso "http://127.0.0.1:$PUERTO_AVISO$ruta")"
  [[ "$codigo" == 404 ]] && ok "aviso: $ruta responde 404" || no "aviso: $ruta respondió $codigo"
done
codigo="$(aviso -X POST "http://127.0.0.1:$PUERTO_AVISO/api/push/$FICHA_PRUEBA")"
[[ "$codigo" == 404 ]] && ok "aviso: POST responde 404" || no "aviso: POST respondió $codigo"
# Rutas que, ya limpias, son /api/push/<ficha>, pero que Kuma recibiría crudas (a su Socket.IO o
# a /metrics): Caddy mira la URI tal como llega.
for ruta in "/dashboard/../api/push/$FICHA_PRUEBA" "//api/push/$FICHA_PRUEBA" \
  "/api/%70ush/$FICHA_PRUEBA" "/socket.io/../api/push/$FICHA_PRUEBA?EIO=4&transport=websocket" \
  "/metrics/../api/push/$FICHA_PRUEBA" "/api/push/./$FICHA_PRUEBA"; do
  codigo="$(aviso --path-as-is "http://127.0.0.1:$PUERTO_AVISO$ruta")"
  [[ "$codigo" == 404 ]] && ok "aviso: $ruta responde 404" || no "aviso: $ruta respondió $codigo"
done
codigo="$(aviso -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  "http://127.0.0.1:$PUERTO_AVISO/api/push/$FICHA_PRUEBA")"
[[ "$codigo" == 404 ]] && ok "aviso: con Upgrade responde 404" || no "aviso: con Upgrade respondió $codigo"
codigo="$(aviso --request-target 'http://kuma:3001/socket.io/?EIO=4' "http://127.0.0.1:$PUERTO_AVISO/")"
[[ "$codigo" == 404 ]] && ok "aviso: destino absoluto al Socket.IO responde 404" ||
  no "aviso: destino absoluto al Socket.IO respondió $codigo"
sin_ficha() {
  if grep -q "$FICHA_PRUEBA" <<<"$(docker logs "$NOMBRE" 2>&1)"; then
    no "aviso, $1: el log guarda la ficha"
  else
    ok "aviso, $1: el log no guarda la ficha"
  fi
}
sin_ficha "con handle_errors"

# Sin el handle_errors de los sitios, el error cae en el log por defecto: también filtrado.
grep -v '^[[:space:]]*import errores$' "$RAIZ/infra/caddy/Caddyfile" >"$TMP/sin_errores/Caddyfile"
levantar "$TMP/sin_errores"
pedir_panel "$TMP/cab2" || { no "Caddy no respondió (sin handle_errors)"; exit 1; }
grep -q '"logger":"http.log.error' <<<"$(docker logs "$NOMBRE" 2>&1)" && ok "sin handle_errors hay log de error" ||
  no "sin handle_errors no apareció el log de error"
sin_fugas "sin handle_errors"
aviso "http://127.0.0.1:$PUERTO_AVISO/api/push/$FICHA_PRUEBA?status=up&msg=OK" >/dev/null || true
sin_ficha "sin handle_errors"
grep -q '"uri":"/api/push/"' <<<"$(docker logs "$NOMBRE" 2>&1)" &&
  ok "aviso, sin handle_errors: el error queda en el log sin la ficha" ||
  no "aviso, sin handle_errors: no apareció el error del aviso sin la ficha"

# Las redes del compose, con valores de mentira para las variables obligatorias.
echo "Redes del compose"
compose_json="$(
  for v in ACCESS_AUD ACCESS_AUD_MONITOREO ACCESS_EQUIPO APP_DB_USER ARCHIVOS_CADDY \
    ARCHIVOS_POSTGRES CORREO_REMITENTE DOMINIO_ADMIN DOMINIO_MONITOREO DOMINIO_WEB IMAGEN_ADMIN \
    IMAGEN_API IMAGEN_MIGRACIONES IMAGEN_WEB IMAGEN_WORKER POSTGRES_DB POSTGRES_USER \
    RANGOS_CLOUDFLARE TURNSTILE_SITE_KEY; do
    export "$v=prueba"
  done
  export ARCHIVOS_CADDY=/prueba/caddy ARCHIVOS_POSTGRES=/prueba/postgres
  docker compose -f "$RAIZ/infra/docker-compose.yml" config --format json
)" || { no "docker compose config falló"; compose_json='{}'; }
URL_WORKER="$(sed -n "s/^export const URL_AVISO_KUMA = '\(.*\)';$/\1/p" "$RAIZ/apps/worker/src/aviso-kuma.ts")"
while IFS= read -r linea; do
  case "$linea" in ok:*) ok "${linea#ok:}" ;; *) no "${linea#no:}" ;; esac
done < <(URL_WORKER="$URL_WORKER" node -e '
  const c = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const s = c.services ?? {};
  const redes = (n) => Object.keys(s[n]?.networks ?? {}).sort();
  const dar = (bien, texto) => console.log((bien ? "ok:" : "no:") + texto);
  const enAviso = Object.keys(s).filter((n) => redes(n).includes("aviso-kuma")).sort();
  dar(enAviso.join() === "caddy,worker", `aviso-kuma es de caddy y worker (${enAviso.join()})`);
  dar(redes("kuma").join() === "monitoreo", `kuma solo en monitoreo (${redes("kuma").join()})`);
  const conApi = redes("caddy").filter((r) => redes("api").includes(r));
  dar(conApi.join() === "borde-api", `Caddy y la API comparten solo borde-api (${conApi.join()})`);
  const ipApi = s.caddy?.networks?.["borde-api"]?.ipv4_address;
  dar(ipApi && s.api?.environment?.PROXY_CONFIABLE === ipApi, `la API confía en Caddy por borde-api (${ipApi})`);
  dar(c.networks?.["aviso-kuma"]?.internal === true, "aviso-kuma es interna");
  const ip = s.caddy?.networks?.["aviso-kuma"]?.ipv4_address;
  dar(ip && s.caddy?.environment?.IP_AVISO_KUMA === ip, `Caddy escucha el aviso en su IP fija (${ip})`);
  dar(process.env.URL_WORKER === `http://${ip}:8080`, `el worker avisa a ${process.env.URL_WORKER}`);
  const conPuertos = Object.keys(s).filter((n) => (s[n].ports ?? []).length > 0);
  dar(conPuertos.join() === "caddy", `solo Caddy publica puertos (${conPuertos.join()})`);
' <<<"$compose_json")

if ((FALLAS > 0)); then
  echo "$FALLAS falla(s)" >&2
  exit 1
fi
echo "Caddyfile: todo bien"
