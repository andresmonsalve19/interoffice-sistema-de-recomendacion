#!/usr/bin/env bash
# Pruebas del tema de Uptime Kuma (ADR-049). Desde la raíz del repo, con Node y Docker:
#   bash infra/kuma/probar.sh
# 1) El compose y infra/docker/despliegue.Dockerfile usan la MISMA imagen de Kuma: el tema se
#    arma con el CSS y el index.html de esa versión, y Kuma recibe ese index.html montado.
# 2) El generador de colores (las tablas del claro y del oscuro, más peso, @media y transparencias).
# 3) La imagen `despliegue` trae el tema completo, y el Kuma oficial, con esos archivos montados
#    de solo lectura y sin root, los sirve (sin Docker, con SIN_DOCKER=1 se salta).
set -euo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

FALLAS=0
ok() { echo "  ✔ $*"; }
no() {
  echo "  ✘ $*"
  FALLAS=$((FALLAS + 1))
}

echo "▶ Misma imagen de Kuma en el compose y en la imagen despliegue"
patron='louislam/uptime-kuma:[^ ]*@sha256:[0-9a-f]{64}'
en_compose="$(grep -oE "image: $patron" infra/docker-compose.yml | sed 's/^image: //' | sort -u)"
en_dockerfile="$(grep -oE "^FROM $patron" infra/docker/despliegue.Dockerfile | sed 's/^FROM //' | sort -u)"
[[ -n "$en_compose" && "$(wc -l <<<"$en_compose")" -eq 1 ]] && ok "el compose fija una imagen de Kuma" ||
  no "el compose no fija una sola imagen de Kuma por digest"
[[ "$en_compose" == "$en_dockerfile" ]] && ok "es la misma en los dos" ||
  no "el compose usa «$en_compose» y despliegue.Dockerfile «$en_dockerfile»"

echo "▶ Generador de colores"
if node --input-type=module -e "
import { generar, conMasPeso, cambiarColores, partirSelectores, esOscuro } from './infra/kuma/tema/generar.mjs';
const css = [
  '.btn-primary{color:#000;background-color:#5cdd8b;border-color:#5cdd8b}',
  '.dark .btn-primary{background-color:#5cdd8b;color:#123456}',
  '.y,.dark .y{color:#dc3545;background-color:#0d1117}',
  ':root{--bs-primary:#5cdd8b}',
  '.x{color:#123456}',
  '.f:focus{box-shadow:0 0 0 .25rem #5cdd8b40}',
  '@media (min-width:768px){.m{color:#dc3545}}',
  '@keyframes k{0%{color:#5cdd8b}}',
  '/* .c{color:#5cdd8b} */',
].join('');
const conCharset = generar('@charset \"UTF-8\";:root{--bs-primary:#5cdd8b}.b{color:#dc3545}');
const salida = generar(css);
const esperar = (cond, texto) => { if (!cond) { console.error('falla: ' + texto + '\n' + salida); process.exit(1); } };
esperar(salida.includes('html .btn-primary{background-color:#00843f;border-color:#00843f}'), 'cambia el verde y deja fuera lo que no cambia');
esperar(salida.includes('html .dark .btn-primary{background-color:#00a551}'), 'el modo oscuro con su tabla');
esperar(!salida.includes('#123456'), 'no copia un color oscuro que no está en la tabla');
esperar(esOscuro('.dark .a') && esOscuro('.dp__theme_dark') && !esOscuro('.dark-calendar .a') && !esOscuro(':not(.dark) .a'), 'reconoce el modo oscuro (no .dark-calendar ni :not(.dark))');
esperar(salida.includes('html .y{color:#b3261e}') && salida.includes('html .dark .y{color:#ff7a70;background-color:#1a1d3d}'), 'parte una lista clara y oscura');
esperar(salida.includes('html:root{--bs-primary:#00843f}'), ':root con más peso');
esperar(!salida.includes('.x{'), 'no copia reglas sin colores de la tabla');
esperar(salida.includes('#00843f40'), 'conserva la transparencia');
esperar(salida.includes('@media (min-width:768px){html .m{color:#b3261e}}'), 'conserva el @media');
esperar(!salida.includes('@keyframes') && !salida.includes('.c{'), 'omite animaciones y comentarios');
esperar(conMasPeso('html .a, body') === 'html:root .a,html body', 'más peso con html y body');
esperar(cambiarColores('#FFF #5CDD8B') === '#FFF #00843f', 'sin importar mayúsculas');
esperar(conCharset.includes('html:root{--bs-primary:#00843f}'), 'no pierde la primera regla tras @charset');
esperar(partirSelectores('.a:is(.b,.c),.d[x=\"1,2\"]').length === 2, 'no parte en las comas de :is() ni de [ ]');
esperar(conMasPeso('.a:is(.b,.c),.d') === 'html .a:is(.b,.c),html .d', 'más peso con :is()');
"; then ok "cambia los colores del claro y del oscuro, con más peso y con sus @media"; else no "el generador"; fi

if [[ "${SIN_DOCKER:-}" == 1 ]]; then
  echo "▶ Imagen despliegue: se salta (SIN_DOCKER=1)"
else
  echo "▶ La imagen despliegue trae el tema"
  salida="$(mktemp -d)"
  trap 'rm -rf "$salida"' EXIT
  # En Git Bash (Windows) Docker necesita la ruta de Windows; en Linux queda igual.
  origen() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
  if docker build -q -f infra/docker/despliegue.Dockerfile --output "type=local,dest=$(origen "$salida")" . >/dev/null; then
    ok "se construye"
    k="$salida/caddy/kuma"
    for archivo in index.html index.html.br index.html.gz interoffice/tema.css interoffice/logo-interoffice.webp \
      interoffice/figtree-latin.woff2 interoffice/poppins-600-latin.woff2 interoffice/poppins-700-latin.woff2; do
      [[ -s "$k/$archivo" ]] && ok "trae $archivo" || no "falta $archivo"
    done
    grep -qF '<link rel="stylesheet" href="/interoffice/tema.css">' "$k/index.html" &&
      ok "el index.html enlaza el tema" || no "el index.html no enlaza el tema"
    if node -e "
      const z = require('node:zlib'), fs = require('node:fs'), d = process.argv[1];
      const html = fs.readFileSync(d + '/index.html');
      if (!z.gunzipSync(fs.readFileSync(d + '/index.html.gz')).equals(html)) process.exit(1);
      if (!z.brotliDecompressSync(fs.readFileSync(d + '/index.html.br')).equals(html)) process.exit(2);
    " "$k"; then ok "las copias .gz y .br son el mismo index.html"; else no "las copias comprimidas no coinciden"; fi
    [[ "$(grep -c '^html' "$k/interoffice/tema.css")" -gt 100 ]] && ok "el tema trae las reglas de color" ||
      no "el tema trae muy pocas reglas de color"
    grep -qF 'Tema «Luz del Caribe» para Uptime Kuma' "$k/interoffice/tema.css" && ok "y la base" ||
      no "al tema le falta la base"
    [[ -z "$(find "$salida" ! -type f ! -type d -print -quit)" ]] && ok "solo archivos y carpetas" ||
      no "la imagen trae enlaces u otros tipos de archivo"

    echo "▶ El Kuma oficial sirve el tema montado (como en el compose)"
    montar=()
    for archivo in index.html index.html.br index.html.gz interoffice; do
      montar+=(--mount "type=bind,source=$(origen "$k/$archivo"),target=/app/dist/$archivo,readonly")
    done
    imagen="${en_compose}"
    nombre="kuma-tema-prueba-$$"
    if MSYS_NO_PATHCONV=1 docker run -d --rm --name "$nombre" --read-only --cap-drop ALL \
      --security-opt no-new-privileges:true --user 1000:1000 \
      --tmpfs /app/data:uid=1000,gid=1000 --tmpfs /tmp:size=64m -p 127.0.0.1::3001 \
      "${montar[@]}" "$imagen" >/dev/null; then
      trap 'docker rm -f "$nombre" >/dev/null 2>&1 || true; rm -rf "$salida"' EXIT
      puerto="$(docker port "$nombre" 3001/tcp | head -1 | sed 's/.*://')"
      base="http://127.0.0.1:$puerto"
      pagina=""
      for _ in $(seq 1 60); do
        pagina="$(curl -fsS "$base/dashboard" 2>/dev/null || true)"
        [[ -n "$pagina" ]] && break
        sleep 2
      done
      grep -qF '/interoffice/tema.css' <<<"$pagina" && ok "/dashboard enlaza el tema" ||
        no "/dashboard no enlaza el tema (¿Kuma ya no lee dist/index.html?)"
      [[ "$(curl -fsS -o /dev/null -w '%{http_code} %{content_type}' "$base/interoffice/tema.css")" == "200 text/css"* ]] &&
        ok "sirve /interoffice/tema.css como CSS" || no "no sirve /interoffice/tema.css"
      curl -fsS -H 'Accept-Encoding: br' "$base/index.html" -o "$salida/br" -D "$salida/cabeceras" || true
      grep -qi '^content-encoding: br' "$salida/cabeceras" &&
        node -e "process.exit(require('node:zlib').brotliDecompressSync(require('node:fs').readFileSync(process.argv[1])).includes('/interoffice/tema.css') ? 0 : 1)" "$(origen "$salida/br")" &&
        ok "la copia .br que sirve también enlaza el tema" || no "la copia .br servida no enlaza el tema"
    else
      no "el Kuma oficial no arranca con el tema montado"
    fi
  else
    no "la imagen despliegue no se construye"
  fi
fi

echo
if ((FALLAS == 0)); then echo "✔ Todas las pruebas pasan."; else
  echo "✘ $FALLAS falla(s)."
  exit 1
fi
