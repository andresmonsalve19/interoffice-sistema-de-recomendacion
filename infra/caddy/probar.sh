#!/usr/bin/env bash
# Prueba el Caddyfile de producción con Caddy de verdad (auditoría de la 8.6): levanta un Caddy
# desechable con certificados internos y sin la API detrás, y revisa que:
#   - un error que genera Caddy (502) salga con HSTS y nosniff y sin la cabecera Server;
#   - TRACE responda 405;
#   - ni el log de acceso ni el de errores guarden la consulta, el Referer, el JWT ni el correo de
#     Cloudflare Access (ASVS 14.2.1), también sin el `handle_errors` de los sitios.
# Uso: bash infra/caddy/probar.sh   (CADDY_IMAGEN cambia la imagen; por defecto, la del compose)
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
IMAGEN="${CADDY_IMAGEN:-$(sed -n 's/^ *image: *\(caddy:[^ ]*\)$/\1/p' "$RAIZ/infra/docker-compose.yml" | head -1)}"
[[ -n "$IMAGEN" ]] || { echo "no encontré la imagen de Caddy en infra/docker-compose.yml" >&2; exit 1; }
PUERTO="${CADDY_PUERTO:-18443}"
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
    -v "$(ruta_docker "$1"):/etc/caddy:ro" -e MODO_TLS=interno -e RANGOS_CLOUDFLARE=0.0.0.0/0 \
    -e DOMINIO_WEB=web.prueba.test -e DOMINIO_ADMIN=admin.prueba.test \
    -e DOMINIO_MONITOREO=mon.prueba.test "$IMAGEN" >/dev/null
}

# Solicitud al panel con todo lo que no debe quedar en el log. Reintenta mientras Caddy arranca.
# $1: archivo para las cabeceras de la respuesta.
pedir_panel() {
  local i
  for i in $(seq 1 20); do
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

# Sin el handle_errors de los sitios, el error cae en el log por defecto: también filtrado.
grep -v '^[[:space:]]*import errores$' "$RAIZ/infra/caddy/Caddyfile" >"$TMP/sin_errores/Caddyfile"
levantar "$TMP/sin_errores"
pedir_panel "$TMP/cab2" || { no "Caddy no respondió (sin handle_errors)"; exit 1; }
docker logs "$NOMBRE" 2>&1 | grep -q '"logger":"http.log.error' && ok "sin handle_errors hay log de error" ||
  no "sin handle_errors no apareció el log de error"
sin_fugas "sin handle_errors"

if ((FALLAS > 0)); then
  echo "$FALLAS falla(s)" >&2
  exit 1
fi
echo "Caddyfile: todo bien"
