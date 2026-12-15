#!/usr/bin/env bash
# Pruebas de endurecer.sh y verificar.sh sin un VPS: simulación, funciones cargadas con
# `source` y comandos de mentira. Desde la raíz del repo, en Linux o en un contenedor:
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" node:24-bookworm-slim bash /vps/probar.sh
# En Git Bash (Windows):
#   MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/vps:/vps:ro" node:24-bookworm-slim \
#     bash /vps/probar.sh
# Corre igual como root y como otro usuario (--user 1001:1001).
# shellcheck source-path=SCRIPTDIR
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

FALLAS=0
ok() { echo "  ✔ $*"; }
no() { echo "  ✘ $*"; FALLAS=$((FALLAS + 1)); }
contiene() { grep -qF -- "$2" "$1" && ok "$3" || no "$3 (falta «$2» en $1)"; }
no_contiene() { grep -qF -- "$2" "$1" && no "$3 (sobra «$2» en $1)" || ok "$3"; }
linea() { grep -qxF -- "$2" "$1" && ok "$3" || no "$3 (falta la línea «$2» en $1)"; }
sin_linea() { grep -qxF -- "$2" "$1" && no "$3 (sobra la línea «$2» en $1)" || ok "$3"; }
# falla_con "descripción" "texto esperado" comando…: el comando debe fallar y decir el texto.
falla_con() {
  local desc="$1" texto="$2"
  shift 2
  if "$@" >"$TMP/salida-falla" 2>&1; then
    no "$desc: no falló"
  else
    contiene "$TMP/salida-falla" "$texto" "$desc"
  fi
}
endurecer() { timeout 20 bash "$DIR/endurecer.sh" "$@"; }

echo "▶ endurecer.sh: SIMULAR y RAIZ"
falla_con "SIMULAR=1 sin RAIZ" "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ="" bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ=/" "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ=/ bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ=//" "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ=// bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ=/." "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ=/. bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ=/tmp/.." "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ=/tmp/.. bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ relativa" "RAIZ debe ser una carpeta absoluta" \
  env SIMULAR=1 RAIZ=tmp/vps bash "$DIR/endurecer.sh" preparar
falla_con "RAIZ sin SIMULAR" "RAIZ solo se usa con SIMULAR=1" \
  env SIMULAR=0 RAIZ="$TMP/x" bash "$DIR/endurecer.sh" preparar
falla_con "SIMULAR=2" "SIMULAR solo puede ser 0 o 1" \
  env SIMULAR=2 bash "$DIR/endurecer.sh" preparar

echo "▶ endurecer.sh: opciones no válidas"
for args in "--puerto 22" "--puerto abc" "--puerto 02222" "--puerto 70000" "--usuario root" \
  "--usuario Mal" "--puerto" "--usuario" "--otra x"; do
  # shellcheck disable=SC2086
  if SIMULAR=1 RAIZ="$TMP/x" timeout 5 bash "$DIR/endurecer.sh" preparar $args >/dev/null 2>&1; then
    no "aceptó «$args»"
  else
    [[ $? == 124 ]] && no "se quedó en un ciclo con «$args»" || ok "rechaza «$args»"
  fi
done

echo "▶ endurecer.sh preparar sin llaves de root"
mkdir -p "$TMP/sin-llave"
falla_con "sin authorized_keys" "no tiene una llave SSH" \
  env SIMULAR=1 RAIZ="$TMP/sin-llave" bash "$DIR/endurecer.sh" preparar
mkdir -p "$TMP/basura/root/.ssh"
printf '# solo un comentario\nesto no es una llave\n' >"$TMP/basura/root/.ssh/authorized_keys"
falla_con "authorized_keys sin llaves válidas" "no tiene una llave SSH" \
  env SIMULAR=1 RAIZ="$TMP/basura" bash "$DIR/endurecer.sh" preparar

echo "▶ endurecer.sh preparar sin el archivo de rangos al lado"
mkdir -p "$TMP/solo-script" "$TMP/vps0/root/.ssh"
cp "$DIR/endurecer.sh" "$TMP/solo-script/"
echo "ssh-ed25519 AAAAC3NzaPRUEBA usuario@pc" >"$TMP/vps0/root/.ssh/authorized_keys"
falla_con "pide la carpeta completa" "rangos-cloudflare" \
  env SIMULAR=1 RAIZ="$TMP/vps0" bash "$TMP/solo-script/endurecer.sh" preparar

echo "▶ endurecer.sh preparar"
RAIZ="$TMP/vps"
mkdir -p "$RAIZ/root/.ssh" "$RAIZ/home/deploy/.ssh"
# Llave con opciones (como las que deja cloud-init), comentario, basura y la última sin salto
# de línea; deploy ya tenía una llave propia, también sin salto de línea.
{
  echo "# llaves de root"
  echo 'no-port-forwarding,command="echo '"'"'Usa ubuntu'"'"';exit 142" ssh-rsa AAAAB3NzaRSA root@viejo'
  echo "basura que no es llave"
  printf 'ssh-ed25519 AAAAC3NzaPRUEBA usuario@pc\r'
} >"$RAIZ/root/.ssh/authorized_keys"
printf 'ssh-ed25519 AAAAC3NzaPROPIA mia' >"$RAIZ/home/deploy/.ssh/authorized_keys"
SIMULAR=1 RAIZ="$RAIZ" endurecer preparar --puerto 2222 >"$TMP/p1" 2>&1
SSH="$RAIZ/etc/ssh/sshd_config.d/00-interoffice.conf"
contiene "$TMP/p1" "ufw limit 2222/tcp" "UFW limita el puerto nuevo de SSH"
no_contiene "$TMP/p1" "ufw allow" "UFW no abre el 80 ni el 443 (los pasa Docker por FORWARD)"
LLAVES="$RAIZ/home/deploy/.ssh/authorized_keys"
linea "$SSH" "Port 22" "SSH sigue en el 22 mientras se prueba"
linea "$SSH" "Port 2222" "SSH en el puerto nuevo"
linea "$SSH" "PermitRootLogin prohibit-password" "root solo con llave mientras se prueba"
linea "$SSH" "PasswordAuthentication no" "sin contraseñas"
linea "$SSH" "DisableForwarding yes" "sin túneles ni reenvíos"
linea "$SSH" "AllowUsers root deploy" "root y deploy pueden entrar"
linea "$LLAVES" "ssh-ed25519 AAAAC3NzaPROPIA mia" "deploy conserva su llave"
linea "$LLAVES" "ssh-ed25519 AAAAC3NzaPRUEBA usuario@pc" "deploy recibe la última llave (sin salto)"
linea "$LLAVES" "ssh-rsa AAAAB3NzaRSA root@viejo" "deploy recibe la llave sin las opciones"
no_contiene "$LLAVES" "command=" "no copia command= a deploy"
no_contiene "$LLAVES" "basura" "no copia líneas que no son llaves"
contiene "$TMP/p1" "trae opciones" "avisa de las opciones quitadas"
[[ "$(stat -c %a "$LLAVES")" == 600 ]] && ok "authorized_keys con permisos 600" ||
  no "authorized_keys sin permisos 600"
contiene "$TMP/p1" "adduser --disabled-password --gecos  --firstuid 2000 deploy" \
  "deploy con UID desde 2000 (el 1000 es de node)"
contiene "$TMP/p1" "ufw limit 22/tcp" "UFW deja el 22 mientras se prueba"
contiene "$TMP/p1" "ufw limit 2222/tcp" "UFW abre el puerto nuevo"
contiene "$TMP/p1" "ufw --force enable" "UFW se activa"
F2B="$RAIZ/etc/fail2ban/jail.d/interoffice.conf"
linea "$F2B" "port = 22,2222" "fail2ban vigila ambos"
linea "$F2B" "bantime.maxtime = 1d" "fail2ban con tope de bloqueo"
contiene "$RAIZ/etc/apt/apt.conf.d/20auto-upgrades" 'Unattended-Upgrade "1"' \
  "actualizaciones automáticas"
contiene "$TMP/p1" "enable unattended-upgrades apt-daily.timer apt-daily-upgrade.timer" \
  "habilita el servicio y los timers de apt"
contiene "$TMP/p1" "--force-confold" "upgrade sin preguntas por configuraciones"
contiene "$TMP/p1" "timedatectl set-ntp true" "activa NTP"
contiene "$RAIZ/etc/sysctl.d/90-interoffice.conf" "kernel.kptr_restrict = 2" "sysctl"
grep -v '^#' "$RAIZ/etc/sysctl.d/90-interoffice.conf" | grep ip_forward >/dev/null &&
  no "toca ip_forward" || ok "no toca ip_forward (Docker)"
contiene "$RAIZ/etc/docker/daemon.json" '"live-restore":true' "Docker con live-restore"
contiene "$RAIZ/etc/docker/daemon.json" '"log-driver":"local"' "Docker con registros con tope"
contiene "$TMP/p1" "apt-mark hold docker-ce" "Docker retenido"
contiene "$TMP/p1" "restart ssh.socket" "reinicia el socket de SSH (Ubuntu 24.04)"
contiene "$TMP/p1" "restart docker" "reinicia Docker al cambiar daemon.json"
cmp -s "$DIR/rangos-cloudflare" "$RAIZ/etc/interoffice/rangos-cloudflare" &&
  ok "copia los rangos de Cloudflare" || no "no copió los rangos de Cloudflare"
FILTRO="$RAIZ/usr/local/sbin/interoffice-filtro-cloudflare"
[[ "$(stat -c %a "$FILTRO")" == 755 ]] && ok "script del filtro ejecutable" ||
  no "el script del filtro no es 755"
linea "$RAIZ/etc/systemd/system/interoffice-filtro-cloudflare.service" "WantedBy=docker.service" \
  "el filtro se aplica cada vez que arranca Docker"
contiene "$TMP/p1" "restart interoffice-filtro-cloudflare.service" "aplica el filtro"
contiene "$TMP/p1" "install -d -o 1000 -g 1000 -m 750 /opt/interoffice/data/uploads" \
  "carpetas de la app para el UID del contenedor"
contiene "$TMP/p1" "SIMULACIÓN: no se cambió el sistema" "dice que fue una simulación"
[[ -z "$(find "$RAIZ" -name '.endurecer.*')" ]] && ok "no deja temporales" ||
  no "dejó temporales: $(find "$RAIZ" -name '.endurecer.*')"

echo "▶ endurecer.sh preparar otra vez (idempotente)"
SIMULAR=1 RAIZ="$RAIZ" endurecer preparar --puerto 2222 >"$TMP/p2" 2>&1
no_contiene "$TMP/p2" "restart ssh.service" "no reinicia SSH si nada cambió"
no_contiene "$TMP/p2" "restart docker" "no reinicia Docker si nada cambió"
no_contiene "$TMP/p2" "restart fail2ban" "no reinicia fail2ban si nada cambió"
no_contiene "$TMP/p2" "restart interoffice-filtro" "no reaplica el filtro si nada cambió"
contiene "$TMP/p2" "start interoffice-filtro-cloudflare.service" "pero lo deja arrancado"
contiene "$TMP/p2" "sysctl --system" "aplica el sysctl siempre"
[[ "$(grep -c AAAAC3NzaPRUEBA "$LLAVES")" == 1 ]] && ok "no duplica la llave" ||
  no "duplicó la llave"

echo "▶ endurecer.sh cerrar"
SIMULAR=1 RAIZ="$RAIZ" endurecer cerrar --puerto 2222 >"$TMP/c1" 2>&1
sin_linea "$SSH" "Port 22" "quita el Port 22"
linea "$SSH" "Port 2222" "deja el puerto nuevo"
linea "$SSH" "PermitRootLogin no" "root ya no entra"
linea "$SSH" "AllowUsers deploy" "solo deploy entra"
contiene "$TMP/c1" "ufw --force delete" "UFW quita las reglas del 22"
linea "$F2B" "port = 2222" "fail2ban solo en el nuevo"
contiene "$TMP/c1" "restart ssh.service" "reinicia SSH"

echo "▶ preparar después de cerrar"
falla_con "preparar se niega a reabrir el 22" "ya se cerró" \
  env SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" preparar --puerto 2222
SIMULAR=1 RAIZ="$RAIZ" endurecer cerrar --puerto 2222 >"$TMP/c2" 2>&1
contiene "$TMP/c2" "restart ssh.service" "cerrar otra vez reinicia SSH (por si se cortó antes)"

echo "▶ endurecer.sh rangos"
mkdir -p "$TMP/copia"
cp "$DIR/endurecer.sh" "$DIR/rangos-cloudflare" "$TMP/copia/"
echo "# rangos nuevos" >>"$TMP/copia/rangos-cloudflare"
SIMULAR=1 RAIZ="$RAIZ" timeout 20 bash "$TMP/copia/endurecer.sh" rangos >"$TMP/r1" 2>&1
contiene "$TMP/r1" "restart interoffice-filtro-cloudflare.service" "reaplica el filtro con rangos nuevos"
contiene "$RAIZ/etc/interoffice/rangos-cloudflare" "# rangos nuevos" "copia los rangos nuevos"
echo "hola" >>"$TMP/copia/rangos-cloudflare"
falla_con "rechaza un archivo de rangos con basura" "no es un rango IP" \
  env SIMULAR=1 RAIZ="$RAIZ" bash "$TMP/copia/endurecer.sh" rangos
for amplio in 0.0.0.0/0 10.0.0.0/7 300.1.2.3/24 ::/0 2400::/15; do
  cp "$DIR/rangos-cloudflare" "$TMP/copia/"
  echo "$amplio" >>"$TMP/copia/rangos-cloudflare"
  falla_con "rechaza el rango $amplio" "demasiado amplios o que no existen: $amplio" \
    env SIMULAR=1 RAIZ="$RAIZ" bash "$TMP/copia/endurecer.sh" rangos
done

echo "▶ cerrar sin simular se niega fuera de un Ubuntu 24.04 con root"
if RAIZ='' SIMULAR=0 timeout 20 bash "$DIR/endurecer.sh" cerrar >/dev/null 2>&1; then
  no "cerrar corrió sin comprobaciones"
else
  ok "cerrar se niega sin las comprobaciones"
fi

# --- Funciones de endurecer.sh, una por una (con `source` y comandos de mentira) ---

echo "▶ comprobar_sesion_cerrar"
sesion() { # conexión, sudo_user, estado de passwd
  (
    # shellcheck source=endurecer.sh
    source "$DIR/endurecer.sh"
    passwd() { echo "deploy $ESTADO 2026-12-13 0 99999 7 -1"; }
    ESTADO="$3" SSH_CONNECTION="$1" SUDO_USER="$2" comprobar_sesion_cerrar
  ) >"$TMP/sesion" 2>&1
}
sesion "203.0.113.9 50000 198.51.100.1 2222" deploy P && ok "acepta la sesión por el puerto nuevo" ||
  no "rechazó la sesión correcta: $(cat "$TMP/sesion")"
for caso in "203.0.113.9 50000 198.51.100.1 22|deploy|P|entró por el puerto 22" \
  "|deploy|P|No se sabe por qué puerto" \
  "203.0.113.9 50000 198.51.100.1 2222||P|como deploy con sudo" \
  "203.0.113.9 50000 198.51.100.1 2222|deploy|L|no tiene contraseña"; do
  IFS='|' read -r conexion sudo_user estado texto <<<"$caso"
  if sesion "$conexion" "$sudo_user" "$estado"; then
    no "aceptó una sesión que debía rechazar ($texto)"
  else
    contiene "$TMP/sesion" "$texto" "rechaza: $texto"
  fi
done

echo "▶ config_ssh vuelve a la configuración anterior si la nueva no sirve"
# probar_config_ssh de mentira: falla las primeras $1 veces.
config_ssh_falla() { # raíz, veces que falla sshd -t, [revisión efectiva que falla]
  rm -f "$TMP/contador"
  (
    # shellcheck source=endurecer.sh
    source "$DIR/endurecer.sh"
    SIMULAR=1 RAIZ="$1" VECES="$2" EFECTIVO_MAL="${3:-}"
    probar_config_ssh() {
      local n
      n="$(cat "$TMP/contador" 2>/dev/null || echo 0)"
      echo $((n + 1)) >"$TMP/contador"
      ((n >= VECES))
    }
    if [[ -n "$EFECTIVO_MAL" ]]; then
      revisar_ssh_efectivo() { echo "SSH quedaría escuchando en: 22 2222."; return 1; }
    fi
    config_ssh cerrar
  ) >"$TMP/config-ssh" 2>&1
}
R="$TMP/restaurar"
mkdir -p "$R/etc/ssh/sshd_config.d"
CONF_R="$R/etc/ssh/sshd_config.d/00-interoffice.conf"
echo "ANTERIOR" >"$CONF_R"
if config_ssh_falla "$R" 1; then no "no falló con sshd -t en rojo"; else
  contiene "$TMP/config-ssh" "Se dejó la configuración anterior" "avisa que dejó la anterior"
  [[ "$(cat "$CONF_R")" == ANTERIOR ]] && ok "restaura la configuración anterior" ||
    no "no restauró la configuración anterior"
fi
[[ "$(ls -A "$R/etc/ssh/sshd_config.d")" == 00-interoffice.conf ]] && ok "no deja temporales" ||
  no "dejó temporales: $(ls -A "$R/etc/ssh/sshd_config.d")"
if config_ssh_falla "$R" 99; then no "no falló con las dos en rojo"; else
  contiene "$TMP/config-ssh" "NO cierres esta sesión" "avisa si tampoco sirve la anterior"
fi
if config_ssh_falla "$R" 0 efectivo; then no "no falló con la configuración efectiva mal"; else
  contiene "$TMP/config-ssh" "22 2222" "dice qué puertos quedarían"
  [[ "$(cat "$CONF_R")" == ANTERIOR ]] && ok "restaura si la configuración efectiva no sirve" ||
    no "no restauró con la configuración efectiva mal"
fi
R2="$TMP/restaurar-nuevo"
mkdir -p "$R2"
if config_ssh_falla "$R2" 1; then no "no falló sin archivo anterior"; else
  [[ ! -e "$R2/etc/ssh/sshd_config.d/00-interoffice.conf" ]] &&
    ok "sin archivo anterior, borra el nuevo" || no "dejó el archivo nuevo que no sirve"
fi

echo "▶ revisar_ssh_efectivo (sshd -T de mentira)"
efectivo() { # salida de sshd -T
  (
    # shellcheck source=endurecer.sh
    source "$DIR/endurecer.sh"
    SIMULAR=0 PUERTO=2222 USUARIO=deploy SALIDA="$1"
    sshd() { printf '%b' "$SALIDA"; }
    revisar_ssh_efectivo
  ) >"$TMP/efectivo" 2>&1
}
efectivo 'port 2222\nallowusers deploy\n' && ok "acepta solo el puerto y el usuario" ||
  no "rechazó la configuración correcta: $(cat "$TMP/efectivo")"
efectivo 'port 2222\nport 22\nallowusers deploy\n' && no "aceptó un Port 22 de otro archivo" ||
  contiene "$TMP/efectivo" "escuchando en: 22 2222" "ve un Port 22 de otro archivo"
efectivo 'port 2222\nallowusers deploy\nallowusers otro\n' && no "aceptó otro usuario" ||
  contiene "$TMP/efectivo" "AllowUsers quedaría en: deploy otro" "ve un AllowUsers de más"

echo "▶ quitar_reglas_22 (ufw de mentira)"
(
  # shellcheck source=endurecer.sh
  source "$DIR/endurecer.sh"
  SIMULAR=0
  ufw() {
    if [[ "$1" == status ]]; then
      cat <<'U'
Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 2222/tcp                   LIMIT IN    Anywhere                   # SSH
[ 2] 22/tcp                     LIMIT IN    Anywhere                   # SSH temporal
[ 3] OpenSSH                    ALLOW IN    Anywhere
[ 4] 80/tcp                     ALLOW IN    Anywhere                   # HTTP (Caddy)
[ 5] 2222/tcp (v6)              LIMIT IN    Anywhere (v6)              # SSH
[ 6] 22/tcp (v6)                LIMIT IN    Anywhere (v6)              # SSH temporal
[10] 22                         ALLOW IN    Anywhere
U
    else
      echo "$*" >>"$TMP/borrados"
    fi
  }
  quitar_reglas_22
)
[[ "$(tr '\n' ',' <"$TMP/borrados")" == "--force delete 10,--force delete 6,--force delete 3,--force delete 2," ]] &&
  ok "borra el 22, el 22 sin protocolo y OpenSSH, de la última a la primera" ||
  no "borró: $(tr '\n' ',' <"$TMP/borrados")"

echo "▶ script del filtro de Cloudflare (iptables de mentira)"
mkdir -p "$TMP/ipt"
for ipt in iptables ip6tables; do
  cat >"$TMP/ipt/$ipt" <<'EOF'
#!/bin/sh
n="$(basename "$0")"
echo "$n $*" >>"$REGISTRO"
case "$*" in
  *"-L DOCKER-USER"*) [ "$n" = ip6tables ] && [ -n "${SIN_V6:-}" ] && exit 1
    [ -n "${SIN_DOCKER:-}" ] && exit 1; exit 0 ;;
  *" -C "*) exit 1 ;;
esac
exit 0
EOF
  chmod +x "$TMP/ipt/$ipt"
done
filtro() { # registro, archivo de rangos, variables…
  local registro="$1" rangos="$2"
  shift 2
  : >"$registro"
  env PATH="$TMP/ipt:$PATH" REGISTRO="$registro" RANGOS="$rangos" "$@" bash "$FILTRO" \
    >"$TMP/filtro" 2>&1
}
RANGOS_R="$RAIZ/etc/interoffice/rangos-cloudflare"
filtro "$TMP/reg1" "$RANGOS_R" && ok "aplica el filtro" || no "falló: $(cat "$TMP/filtro")"
contiene "$TMP/reg1" "iptables -w -A INTEROFFICE-CLOUDFLARE -s 173.245.48.0/20 -j RETURN" \
  "deja pasar los rangos IPv4"
contiene "$TMP/reg1" "ip6tables -w -A INTEROFFICE-CLOUDFLARE -s 2400:cb00::/32 -j RETURN" \
  "deja pasar los rangos IPv6"
no_contiene "$TMP/reg1" "iptables -w -A INTEROFFICE-CLOUDFLARE -s 2400:cb00::/32" \
  "no mezcla IPv6 en iptables"
[[ "$(grep '^iptables -w -A INTEROFFICE-CLOUDFLARE' "$TMP/reg1" | tail -1)" == \
  "iptables -w -A INTEROFFICE-CLOUDFLARE -j DROP" ]] && ok "lo demás se descarta al final" ||
  no "el DROP no es la última regla de la cadena"
for puerto in 80 443; do
  contiene "$TMP/reg1" "iptables -w -I DOCKER-USER -p tcp -m conntrack --ctstate DNAT --ctdir ORIGINAL --ctorigdstport $puerto -j INTEROFFICE-CLOUDFLARE" \
    "filtra el $puerto que publica Docker"
done
filtro "$TMP/reg2" "$RANGOS_R" SIN_V6=1 && ok "sin IPv6 en Docker, solo avisa" ||
  no "falló sin IPv6: $(cat "$TMP/filtro")"
no_contiene "$TMP/reg2" "ip6tables -w -A" "no toca ip6tables si no tiene DOCKER-USER"
filtro "$TMP/reg3" "$RANGOS_R" SIN_DOCKER=1 && no "siguió sin la cadena DOCKER-USER" ||
  contiene "$TMP/filtro" "¿Docker está corriendo?" "falla si Docker no creó DOCKER-USER"
echo "# sin rangos" >"$TMP/rangos-vacios"
filtro "$TMP/reg4" "$TMP/rangos-vacios" && no "aceptó un archivo sin rangos" ||
  contiene "$TMP/filtro" "no trae rangos IPv4" "falla con un archivo sin rangos"

# --- verificar.sh con comandos de mentira ---
# Cada comando lee lo que responde de $dir/datos/<nombre>.
falsos() {
  local dir="$1"
  mkdir -p "$dir/datos"
  cat >"$dir/sshd" <<'EOF'
#!/bin/sh
D="$(dirname "$0")/datos"
if [ "$2" = "-C" ]; then
  case "$3" in user=root,*) cat "$D/sshd-root" ;; *) cat "$D/sshd-usuario" ;; esac
else
  cat "$D/sshd"
fi
EOF
  cat >"$dir/systemctl" <<'EOF'
#!/bin/sh
case "$1" in show) cat "$(dirname "$0")/datos/ssh-inicio" ;; esac
exit 0
EOF
  cat >"$dir/docker" <<'EOF'
#!/bin/sh
D="$(dirname "$0")/datos"
case "$1" in
  info)
    [ -f "$D/docker-caido" ] && exit 1
    case "${3:-}" in
      "{{.LoggingDriver}}") echo local ;;
      "{{.LiveRestoreEnabled}}") echo true ;;
    esac ;;
  ps) cat "$D/ps" ;;
  inspect) cat "$D/inspect" ;;
esac
EOF
  cat >"$dir/iptables" <<'EOF'
#!/bin/sh
D="$(dirname "$0")/datos"
case "$*" in
  "-w -t nat -S DOCKER") cat "$D/nat" ;;
  "-w -S DOCKER-USER") cat "$D/docker-user" ;;
  "-w -S INTEROFFICE-CLOUDFLARE") cat "$D/cadena" ;;
  *) exit 1 ;;
esac
EOF
  # Sin datos/docker-user6, ip6tables no tiene DOCKER-USER (Docker sin IPv6).
  cat >"$dir/ip6tables" <<'EOF'
#!/bin/sh
D="$(dirname "$0")/datos"
case "$*" in
  "-w -S DOCKER-USER") [ -f "$D/docker-user6" ] && cat "$D/docker-user6" || exit 1 ;;
  "-w -S INTEROFFICE-CLOUDFLARE") [ -f "$D/cadena6" ] && cat "$D/cadena6" || exit 1 ;;
  *) exit 1 ;;
esac
EOF
  cat >"$dir/ss" <<'EOF'
#!/bin/sh
case "$2" in -tln) cat "$(dirname "$0")/datos/tcp" ;; -uln) cat "$(dirname "$0")/datos/udp" ;; esac
EOF
  printf '#!/bin/sh\ncat "$(dirname "$0")/datos/ufw"\n' >"$dir/ufw"
  printf '#!/bin/sh\ncat "$(dirname "$0")/datos/ntp"\n' >"$dir/timedatectl"
  printf '#!/bin/sh\n[ "$2" = kernel.kptr_restrict ] && cat "$(dirname "$0")/datos/kptr" || echo 0\n' \
    >"$dir/sysctl"
  printf '#!/bin/sh\nexit 0\n' >"$dir/fail2ban-client"
  # curl responde lo de datos/curl-<host> (código y destino); sin el archivo, no conecta.
  cat >"$dir/curl" <<'EOF'
#!/bin/sh
D="$(dirname "$0")/datos"
for a in "$@"; do u="$a"; done
h="${u#https://}"
h="${h%/}"
[ -f "$D/curl-$h" ] || exit 7
printf '%s' "$(cat "$D/curl-$h")"
EOF
  printf '#!/bin/sh\necho %s\n' "'APT::Periodic::Unattended-Upgrade \"1\";'" >"$dir/apt-config"
  cat >"$dir/id" <<'EOF'
#!/bin/sh
case "$1" in -nG) echo "deploy sudo docker" ;; -u) cat "$(dirname "$0")/datos/uid" ;; esac
exit 0
EOF
  chmod +x "$dir"/sshd "$dir"/systemctl "$dir"/docker "$dir"/iptables "$dir"/ip6tables "$dir"/ss "$dir"/ufw \
    "$dir"/timedatectl "$dir"/sysctl "$dir"/fail2ban-client "$dir"/apt-config "$dir"/id "$dir"/curl
  mkdir -p "$dir/etc-ssh/sshd_config.d"
  echo "# prueba" >"$dir/etc-ssh/sshd_config.d/00-interoffice.conf"
}

datos_en_orden() {
  local d="$1/datos"
  printf 'port 2222\nallowusers deploy\ndisableforwarding yes\npasswordauthentication no\n' >"$d/sshd"
  printf 'permitrootlogin no\npasswordauthentication no\nkbdinteractiveauthentication no\npermitemptypasswords no\n' \
    >"$d/sshd-root"
  cp "$d/sshd-root" "$d/sshd-usuario"
  echo "@$(($(date +%s) + 60))" >"$d/ssh-inicio"
  cat >"$d/ufw" <<'EOF'
Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), deny (routed)

To                         Action      From
--                         ------      ----
2222/tcp                   LIMIT IN    Anywhere                   # SSH
2222/tcp (v6)              LIMIT IN    Anywhere (v6)              # SSH
EOF
  echo 2000 >"$d/uid"
  printf '%s\n' "# rangos de prueba" "173.245.48.0/20 2400:cb00::/32" >"$d/rangos"
  echo yes >"$d/ntp"
  echo 2 >"$d/kptr"
  printf 'c1\nc2\nc3\n' >"$d/ps"
  printf '%s\n' \
    "/interoffice-caddy-1	interoffice_publica	0.0.0.0|80|80/tcp ::|80|80/tcp 0.0.0.0|443|443/tcp ::|443|443/tcp " \
    "/interoffice-api-1	interoffice_borde	" \
    "/interoffice-postgres-1	interoffice_datos	127.0.0.1|5432|5432/tcp " >"$d/inspect"
  cat >"$d/nat" <<'EOF'
-N DOCKER
-A DOCKER -i br-publica -j RETURN
-A DOCKER ! -i br-publica -p tcp -m tcp --dport 80 -j DNAT --to-destination 172.20.0.10:80
-A DOCKER ! -i br-publica -p tcp -m tcp --dport 443 -j DNAT --to-destination 172.20.0.10:443
-A DOCKER -d 127.0.0.1/32 ! -i br-datos -p tcp -m tcp --dport 5432 -j DNAT --to-destination 172.21.0.2:5432
EOF
  cat >"$d/docker-user" <<'EOF'
-N DOCKER-USER
-A DOCKER-USER -p tcp -m conntrack --ctstate DNAT --ctdir ORIGINAL --ctorigdstport 443 -j INTEROFFICE-CLOUDFLARE
-A DOCKER-USER -p tcp -m conntrack --ctstate DNAT --ctdir ORIGINAL --ctorigdstport 80 -j INTEROFFICE-CLOUDFLARE
-A DOCKER-USER -j RETURN
EOF
  printf '%s\n' "-N INTEROFFICE-CLOUDFLARE" \
    "-A INTEROFFICE-CLOUDFLARE -s 173.245.48.0/20 -j RETURN" "-A INTEROFFICE-CLOUDFLARE -j DROP" \
    >"$d/cadena"
  printf '%s\n' "LISTEN 0 4096 0.0.0.0:2222 0.0.0.0:*" "LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*" \
    "LISTEN 0 4096 [::]:2222 [::]:*" "LISTEN 0 4096 [::1]:631 [::]:*" >"$d/tcp"
  printf '%s\n' "UNCONN 0 0 127.0.0.53%lo:53 0.0.0.0:*" "UNCONN 0 0 203.0.113.7%eth0:68 0.0.0.0:*" \
    "UNCONN 0 0 [fe80::1]%eth0:546 [::]:*" >"$d/udp"
}

verificar() { # carpeta de mentiras, salida, opciones…
  local dir="$1" salida="$2"
  shift 2
  PATH="$dir:$PATH" VERIFICAR_SIN_ROOT=1 ETC_SSH_PRUEBA="$dir/etc-ssh" RANGOS_PRUEBA="$dir/datos/rangos" \
    timeout 20 bash "$DIR/verificar.sh" "$@" >"$salida" 2>&1
}

echo "▶ verificar.sh: opciones"
for args in "--puerto" "--puerto 02222" "--usuario Mal" "--otra x" "--access" "--access http://x.co"; do
  # shellcheck disable=SC2086
  rc=0
  VERIFICAR_SIN_ROOT=1 timeout 5 bash "$DIR/verificar.sh" $args >/dev/null 2>&1 || rc=$?
  [[ $rc == 2 ]] && ok "rechaza «$args» (sale con 2)" || no "no rechazó «$args» con 2"
done

echo "▶ verificar.sh con todo en orden"
falsos "$TMP/bien"
datos_en_orden "$TMP/bien"
if verificar "$TMP/bien" "$TMP/v1"; then ok "sale con 0"; else
  no "falló con todo en orden:"
  cat "$TMP/v1"
fi
contiene "$TMP/v1" "Docker sin IPv6" "sin DOCKER-USER en ip6tables, solo avisa"

echo "▶ verificar.sh: Cloudflare Access"
A="$TMP/bien/datos"
echo "302 https://equipo.cloudflareaccess.com/cdn-cgi/access/login/admin.example.test" \
  >"$A/curl-admin.example.test"
echo "302 https://equipo.cloudflareaccess.com/cdn-cgi/access/login/kuma.example.test" \
  >"$A/curl-kuma.example.test"
if verificar "$TMP/bien" "$TMP/v7" --access admin.example.test --access kuma.example.test; then
  ok "sale con 0 con Access delante"
else
  no "falló con Access delante:"
  cat "$TMP/v7"
fi
contiene "$TMP/v7" "kuma.example.test pide el ingreso de Cloudflare Access" "revisa cada host"
echo "200 " >"$A/curl-kuma.example.test"
if verificar "$TMP/bien" "$TMP/v8" --access kuma.example.test; then no "salió con 0 con un 200"; else
  contiene "$TMP/v8" "kuma.example.test responde 200 sin Cloudflare Access" "un 200 sin Access es una falla"
fi
echo "403 " >"$A/curl-kuma.example.test"
if verificar "$TMP/bien" "$TMP/v8" --access kuma.example.test; then no "salió con 0 con un 403"; else
  contiene "$TMP/v8" "Cloudflare Access no está delante" "un 403 de Caddy dice que falta Access"
fi
echo "302 https://otro.example.com/entrar" >"$A/curl-kuma.example.test"
if verificar "$TMP/bien" "$TMP/v8" --access kuma.example.test; then
  no "salió con 0 con otra redirección"
else
  contiene "$TMP/v8" "responde 302 hacia https://otro.example.com/entrar" "otra redirección es una falla"
fi
rm "$A/curl-kuma.example.test"
if verificar "$TMP/bien" "$TMP/v8" --access kuma.example.test; then
  contiene "$TMP/v8" "No se pudo pedir https://kuma.example.test/" "sin conexión solo avisa"
else
  no "falló sin conexión:"
  cat "$TMP/v8"
fi
rm "$A/curl-admin.example.test"

echo "▶ verificar.sh con IPv6 en Docker"
falsos "$TMP/v6"
datos_en_orden "$TMP/v6"
cp "$TMP/v6/datos/docker-user" "$TMP/v6/datos/docker-user6"
printf '%s\n' "-N INTEROFFICE-CLOUDFLARE" \
  "-A INTEROFFICE-CLOUDFLARE -s 2400:cb00::/32 -j RETURN" "-A INTEROFFICE-CLOUDFLARE -j DROP" \
  >"$TMP/v6/datos/cadena6"
if verificar "$TMP/v6" "$TMP/v1b"; then ok "sale con 0 con el filtro en ip6tables"; else
  no "falló con el filtro en ip6tables:"
  cat "$TMP/v1b"
fi
contiene "$TMP/v1b" "Solo Cloudflare llega al 80 y al 443 (ip6tables" "revisa el filtro en ip6tables"

echo "▶ verificar.sh con un filtro que no coincide con los rangos"
falsos "$TMP/otro"
datos_en_orden "$TMP/otro"
printf '%s\n' "-N INTEROFFICE-CLOUDFLARE" "-A INTEROFFICE-CLOUDFLARE -s 173.245.48.0/20 -j RETURN" \
  "-A INTEROFFICE-CLOUDFLARE -s 0.0.0.0/0 -j RETURN" "-A INTEROFFICE-CLOUDFLARE -j DROP" \
  >"$TMP/otro/datos/cadena"
if verificar "$TMP/otro" "$TMP/v5"; then no "salió con 0 con un rango de más"; else
  contiene "$TMP/v5" "El filtro de Cloudflare (iptables) no coincide" "ve un rango de más en el filtro"
fi
rm "$TMP/otro/datos/rangos"
if verificar "$TMP/otro" "$TMP/v5b"; then no "salió con 0 sin el archivo de rangos"; else
  contiene "$TMP/v5b" "datos/rangos: no se corrió endurecer.sh" "ve que falta el archivo de rangos"
fi

echo "▶ verificar.sh con fallas"
falsos "$TMP/mal"
datos_en_orden "$TMP/mal"
D="$TMP/mal/datos"
printf 'port 22\nport 2222\nallowusers deploy\nallowusers otro\ndisableforwarding no\n' >"$D/sshd"
sed -i 's/passwordauthentication no/passwordauthentication yes/' "$D/sshd-usuario"
sed -i 's/permitrootlogin no/permitrootlogin prohibit-password/' "$D/sshd-root"
echo "@$(($(date +%s) - 3600))" >"$D/ssh-inicio"
cat >>"$D/ufw" <<'EOF'
443                        ALLOW IN    Anywhere
80/udp                     ALLOW IN    Anywhere
5432/tcp                   ALLOW IN    Anywhere
EOF
echo no >"$D/ntp"
echo 1 >"$D/kptr"
printf '%s\n' \
  "/interoffice-caddy-1	interoffice_publica	0.0.0.0|443|443/tcp 0.0.0.0|443|443/udp " \
  "/interoffice-postgres-1	interoffice_datos	203.0.113.5|5432|5432/tcp " \
  "/interoffice-redis-1	interoffice_datos	::|6379|6379/tcp " \
  "/interoffice-herramienta-1	host	" >"$D/inspect"
cat >>"$D/nat" <<'EOF'
-A DOCKER -d 203.0.113.5/32 ! -i br-datos -p tcp -m tcp --dport 5432 -j DNAT --to-destination 172.21.0.2:5432
-A DOCKER ! -i br-datos -p tcp -m tcp --dport 6379 -j DNAT --to-destination 172.21.0.3:6379
EOF
printf '%s\n' "-N DOCKER-USER" "-A DOCKER-USER -j RETURN" >"$D/docker-user"
cp "$TMP/v6/datos/docker-user6" "$D/docker-user6"
printf '%s\n' "-N INTEROFFICE-CLOUDFLARE" "-A INTEROFFICE-CLOUDFLARE -s ::/0 -j RETURN" \
  "-A INTEROFFICE-CLOUDFLARE -j DROP" >"$D/cadena6"
echo 1000 >"$D/uid"
printf '%s\n' "LISTEN 0 4096 0.0.0.0:3306 0.0.0.0:*" "LISTEN 0 4096 [::]:443 [::]:*" >>"$D/tcp"
echo "UNCONN 0 0 0.0.0.0:51820 0.0.0.0:*" >>"$D/udp"
if verificar "$TMP/mal" "$TMP/v2"; then no "salió con 0 con fallas"; else ok "sale con 1"; fi
contiene "$TMP/v2" "SSH escucha en: 22 2222" "ve el 22 abierto en SSH"
contiene "$TMP/v2" "AllowUsers es 'deploy otro'" "ve un usuario de más en SSH"
contiene "$TMP/v2" "DisableForwarding no es 'yes'" "ve los reenvíos encendidos"
contiene "$TMP/v2" "Para deploy, sshd aplica: passwordauthentication=yes" \
  "ve contraseñas encendidas por un Match"
contiene "$TMP/v2" "Para root, sshd aplica: permitrootlogin=prohibit-password" "ve el ingreso de root"
contiene "$TMP/v2" "SSH no se reinició" "ve que SSH corre con una configuración vieja"
contiene "$TMP/v2" "UFW abre: 2222/tcp 443 5432/tcp 80/udp" \
  "ve en UFW el puerto de más, el 443 sin protocolo y el 80/udp"
contiene "$TMP/v2" "deploy tiene UID 1000" "ve a deploy con el UID de los contenedores"
contiene "$TMP/v2" "no está sincronizado por NTP" "ve el reloj sin NTP"
contiene "$TMP/v2" "sysctl de endurecer.sh no está aplicado" "ve el sysctl sin aplicar"
contiene "$TMP/v2" "interoffice-caddy-1 publica hacia afuera: 0.0.0.0:443/tcp 0.0.0.0:443/udp" \
  "ve a Caddy publicando UDP"
contiene "$TMP/v2" "interoffice-postgres-1 publica hacia afuera: 203.0.113.5:5432/tcp" \
  "ve a Postgres publicado en una IP concreta"
contiene "$TMP/v2" "interoffice-redis-1 publica hacia afuera: :::6379/tcp" "ve un puerto en IPv6"
contiene "$TMP/v2" "interoffice-herramienta-1 usa la red del host" "ve la red del host"
contiene "$TMP/v2" "Docker redirige desde afuera los puertos: 5432 6379" "ve las reglas DNAT de más"
contiene "$TMP/v2" "Falta el filtro de Cloudflare en DOCKER-USER (iptables)" "ve que falta el filtro"
contiene "$TMP/v2" "El filtro de Cloudflare (ip6tables) no coincide" "ve ::/0 en el filtro de IPv6"
contiene "$TMP/v2" "otros puertos TCP: 443 3306" "ve lo que escucha de más en TCP, también el 443"
contiene "$TMP/v2" "puertos UDP: 51820" "ve lo que escucha en UDP"

echo "▶ verificar.sh con Docker caído"
touch "$TMP/bien/datos/docker-caido"
if verificar "$TMP/bien" "$TMP/v3"; then no "salió con 0 con Docker caído"; else
  contiene "$TMP/v3" "no responde" "Docker que no responde es una falla"
fi

echo
if ((FALLAS == 0)); then echo "✔ Todas las pruebas pasan."; else echo "✘ $FALLAS falla(s)."; exit 1; fi
