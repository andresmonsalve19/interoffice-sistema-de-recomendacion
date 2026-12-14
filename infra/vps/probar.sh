#!/usr/bin/env bash
# Pruebas de endurecer.sh y verificar.sh sin un VPS: simulación y comandos de mentira.
# Desde la raíz del repo (en Linux, o en un contenedor):
#   docker run --rm -v "$PWD/infra/vps:/vps:ro" node:24-bookworm-slim bash /vps/probar.sh
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

FALLAS=0
ok() { echo "  ✔ $*"; }
no() { echo "  ✘ $*"; FALLAS=$((FALLAS + 1)); }
contiene() { grep -qF -- "$2" "$1" && ok "$3" || no "$3 (falta «$2» en $1)"; }
no_contiene() { grep -qF -- "$2" "$1" && no "$3 (sobra «$2» en $1)" || ok "$3"; }

echo "▶ endurecer.sh preparar sin llave de root"
RAIZ="$TMP/sin-llave"
mkdir -p "$RAIZ"
if SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" preparar >"$TMP/salida" 2>&1; then
  no "debía negarse sin llave"
else
  contiene "$TMP/salida" "no tiene una llave SSH" "se niega y explica por qué"
fi

echo "▶ endurecer.sh con opciones no válidas"
for args in "--puerto 22" "--puerto abc" "--usuario root" "--usuario Mal"; do
  # shellcheck disable=SC2086
  if SIMULAR=1 RAIZ="$TMP/x" bash "$DIR/endurecer.sh" preparar $args >/dev/null 2>&1; then
    no "aceptó $args"
  else
    ok "rechaza $args"
  fi
done

echo "▶ endurecer.sh preparar"
RAIZ="$TMP/vps"
mkdir -p "$RAIZ/root/.ssh"
echo "ssh-ed25519 AAAAC3NzaPRUEBA usuario@pc" >"$RAIZ/root/.ssh/authorized_keys"
SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" preparar --puerto 2222 >"$TMP/p1"
SSH="$RAIZ/etc/ssh/sshd_config.d/00-interoffice.conf"
contiene "$SSH" "Port 22" "SSH sigue en el 22 mientras se prueba"
contiene "$SSH" "Port 2222" "SSH en el puerto nuevo"
contiene "$SSH" "PermitRootLogin prohibit-password" "root solo con llave mientras se prueba"
contiene "$SSH" "PasswordAuthentication no" "sin contraseñas"
contiene "$SSH" "AllowUsers root deploy" "root y deploy pueden entrar"
contiene "$RAIZ/home/deploy/.ssh/authorized_keys" "ssh-ed25519 AAAAC3NzaPRUEBA" \
  "deploy recibe la llave de root"
[[ "$(stat -c %a "$RAIZ/home/deploy/.ssh/authorized_keys")" == 600 ]] &&
  ok "authorized_keys con permisos 600" || no "authorized_keys sin permisos 600"
contiene "$TMP/p1" "ufw limit 22/tcp" "UFW deja el 22 mientras se prueba"
contiene "$TMP/p1" "ufw limit 2222/tcp" "UFW abre el puerto nuevo"
contiene "$TMP/p1" "ufw --force enable" "UFW se activa"
contiene "$RAIZ/etc/fail2ban/jail.d/interoffice.conf" "port = 22,2222" "fail2ban vigila ambos"
contiene "$RAIZ/etc/apt/apt.conf.d/20auto-upgrades" 'Unattended-Upgrade "1"' \
  "actualizaciones automáticas"
contiene "$RAIZ/etc/sysctl.d/90-interoffice.conf" "kernel.kptr_restrict = 2" "sysctl"
grep -v '^#' "$RAIZ/etc/sysctl.d/90-interoffice.conf" | grep -q ip_forward &&
  no "toca ip_forward" || ok "no toca ip_forward (Docker)"
contiene "$RAIZ/etc/docker/daemon.json" '"live-restore":true' "Docker con live-restore"
contiene "$RAIZ/etc/docker/daemon.json" '"log-driver":"local"' "Docker con registros con tope"
contiene "$TMP/p1" "restart ssh.socket" "reinicia el socket de SSH (Ubuntu 24.04)"
contiene "$TMP/p1" "restart docker" "reinicia Docker al cambiar daemon.json"
contiene "$TMP/p1" "install -d -o 1000 -g 1000 -m 750 /opt/interoffice/data/uploads" \
  "carpetas de la app para el UID del contenedor"

echo "▶ endurecer.sh preparar otra vez (idempotente)"
SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" preparar --puerto 2222 >"$TMP/p2"
no_contiene "$TMP/p2" "restart ssh.service" "no reinicia SSH si nada cambió"
no_contiene "$TMP/p2" "restart docker" "no reinicia Docker si nada cambió"
no_contiene "$TMP/p2" "restart fail2ban" "no reinicia fail2ban si nada cambió"
[[ "$(grep -c AAAAC3NzaPRUEBA "$RAIZ/home/deploy/.ssh/authorized_keys")" == 1 ]] &&
  ok "no duplica la llave" || no "duplicó la llave"

echo "▶ endurecer.sh cerrar"
SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" cerrar --puerto 2222 >"$TMP/c1"
grep -qx "Port 22" "$SSH" && no "sigue el Port 22" || ok "quita el Port 22"
contiene "$SSH" "PermitRootLogin no" "root ya no entra"
grep -qx "AllowUsers deploy" "$SSH" && ok "solo deploy entra" || no "AllowUsers no es solo deploy"
contiene "$TMP/c1" "ufw delete limit 22/tcp" "UFW quita el 22"
contiene "$RAIZ/etc/fail2ban/jail.d/interoffice.conf" "port = 2222" "fail2ban solo en el nuevo"

echo "▶ preparar después de cerrar"
if SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" preparar --puerto 2222 >"$TMP/p3" 2>&1; then
  no "preparar reabrió el 22 después de cerrar"
else
  contiene "$TMP/p3" "ya se cerró" "preparar se niega a reabrir el 22"
fi
SIMULAR=1 RAIZ="$RAIZ" bash "$DIR/endurecer.sh" cerrar --puerto 2222 >"$TMP/c2"
no_contiene "$TMP/c2" "restart ssh.service" "cerrar otra vez no reinicia SSH"

echo "▶ cerrar fuera de la simulación exige entrar por el puerto nuevo"
# Sin root ni Ubuntu el script se niega antes: aquí basta con que no se pueda correr a ciegas.
if RAIZ="$TMP/z" bash "$DIR/endurecer.sh" cerrar >/dev/null 2>&1; then
  no "cerrar corrió sin comprobaciones"
else
  ok "cerrar se niega sin las comprobaciones"
fi

# --- verificar.sh con comandos de mentira ---
falsos() {
  local dir="$1" puertos_ssh="$2" ufw_extra="$3" docker_ps="$4" ss_extra="$5"
  mkdir -p "$dir"
  cat >"$dir/sshd" <<EOF
#!/bin/sh
printf '%s\n' $puertos_ssh
echo "permitrootlogin no"
echo "passwordauthentication no"
echo "kbdinteractiveauthentication no"
echo "allowusers deploy"
EOF
  cat >"$dir/ufw" <<EOF
#!/bin/sh
cat <<'U'
Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), deny (routed)

To                         Action      From
--                         ------      ----
2222/tcp                   LIMIT IN    Anywhere                   # SSH
80/tcp                     ALLOW IN    Anywhere                   # HTTP (Caddy)
443/tcp                    ALLOW IN    Anywhere                   # HTTPS (Caddy)
$ufw_extra
2222/tcp (v6)              LIMIT IN    Anywhere (v6)              # SSH
80/tcp (v6)                ALLOW IN    Anywhere (v6)              # HTTP (Caddy)
443/tcp (v6)               ALLOW IN    Anywhere (v6)              # HTTPS (Caddy)
U
EOF
  printf '#!/bin/sh\nexit 0\n' >"$dir/fail2ban-client"
  printf '#!/bin/sh\necho %s\n' "'APT::Periodic::Unattended-Upgrade \"1\";'" >"$dir/apt-config"
  printf '#!/bin/sh\nexit 0\n' >"$dir/systemctl"
  printf '#!/bin/sh\n[ "$1" = "-nG" ] && echo "deploy sudo docker"; exit 0\n' >"$dir/id"
  cat >"$dir/docker" <<EOF
#!/bin/sh
case "\$1 \$3" in
  "info {{.LoggingDriver}}") echo local ;;
  "info {{.LiveRestoreEnabled}}") echo true ;;
  "info ") exit 0 ;;
  "ps "*) printf '%b' "$docker_ps" ;;
esac
EOF
  cat >"$dir/ss" <<EOF
#!/bin/sh
echo "LISTEN 0 4096 0.0.0.0:2222 0.0.0.0:*"
echo "LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*"
echo "LISTEN 0 4096 127.0.0.1:5432 0.0.0.0:*"
echo "LISTEN 0 4096 [::]:443 [::]:*"
$ss_extra
EOF
  chmod +x "$dir"/*
}

echo "▶ verificar.sh con todo en orden"
falsos "$TMP/bien" "'port 2222'" "" \
  'interoffice-caddy-1\t0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp\ninteroffice-api-1\t3000/tcp\n' ""
if PATH="$TMP/bien:$PATH" VERIFICAR_SIN_ROOT=1 bash "$DIR/verificar.sh" >"$TMP/v1" 2>&1; then
  ok "sale con 0"
else
  no "falló con todo en orden:"; cat "$TMP/v1"
fi

echo "▶ verificar.sh con fallas"
falsos "$TMP/mal" "'port 22' 'port 2222'" \
  "5432/tcp                   ALLOW IN    Anywhere" \
  'interoffice-caddy-1\t0.0.0.0:443->443/tcp\ninteroffice-postgres-1\t0.0.0.0:5432->5432/tcp\n' \
  'echo "LISTEN 0 4096 0.0.0.0:5432 0.0.0.0:*"'
if PATH="$TMP/mal:$PATH" VERIFICAR_SIN_ROOT=1 bash "$DIR/verificar.sh" >"$TMP/v2" 2>&1; then
  no "salió con 0 con fallas"
else
  ok "sale con 1"
fi
contiene "$TMP/v2" "SSH escucha en: 22 2222" "ve el 22 abierto en SSH"
contiene "$TMP/v2" "UFW abre: 80 443 2222 5432" "ve el puerto de más en UFW"
contiene "$TMP/v2" "interoffice-postgres-1 publica hacia afuera: 5432" "ve a Postgres publicado"
contiene "$TMP/v2" "otros puertos TCP: 5432" "ve lo que escucha de más"

echo
if ((FALLAS == 0)); then echo "✔ Todas las pruebas pasan."; else echo "✘ $FALLAS falla(s)."; exit 1; fi
