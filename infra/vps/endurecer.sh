#!/usr/bin/env bash
# Endurece el VPS de Interoffice (Ubuntu 24.04 LTS). Tarea 8.1, docs/05 §3.
#
# Va en dos pasos para no quedarse por fuera del servidor:
#
#   1. Como root, en la sesión inicial:
#        bash endurecer.sh preparar [--usuario deploy] [--puerto 2222]
#      Crea el usuario de despliegue con la llave de root, deja SSH solo con llave en el 22 y en
#      el puerto nuevo, y activa UFW, fail2ban, las actualizaciones automáticas, el sysctl, Docker
#      y las carpetas de la app. Root todavía entra, pero solo con llave.
#
#   2. Desde OTRA terminal, entrando por el puerto nuevo con el usuario de despliegue:
#        ssh -p 2222 deploy@IP
#        sudo --preserve-env=SSH_CONNECTION bash endurecer.sh cerrar [--usuario deploy] [--puerto 2222]
#      Comprueba que esa sesión entró por el puerto nuevo, quita el 22 y el ingreso de root.
#
# Repetirlo no cambia nada que ya esté bien. Después: bash verificar.sh (el checklist).
#
# Pruebas sin un VPS: SIMULAR=1 RAIZ=/tmp/vps bash endurecer.sh preparar
#   escribe los archivos bajo RAIZ y muestra los comandos del sistema sin correrlos.
set -euo pipefail

USUARIO=deploy
PUERTO=2222
ZONA_HORARIA=America/Bogota
HORA_REINICIO=04:30 # provisional (context/12 B73): reinicio tras una actualización del kernel
SIMULAR="${SIMULAR:-0}"
RAIZ="${RAIZ:-}"

fallar() { echo "✖ $*" >&2; exit 1; }
paso() { echo "▶ $*"; }
aviso() { echo "⚠ $*"; }

# Corre un comando del sistema, o lo muestra si se simula.
correr() {
  if [[ "$SIMULAR" == 1 ]]; then
    echo "  [simulado] $*"
  else
    "$@"
  fi
}

# Escribe la entrada estándar en RAIZ+ruta con el modo dado. Deja CAMBIO=1 si el contenido
# cambió, para reiniciar un servicio solo cuando hace falta.
CAMBIO=0
escribir() {
  local ruta="$RAIZ$1" modo="$2" temporal
  mkdir -p "$(dirname "$ruta")"
  temporal="$(mktemp "$(dirname "$ruta")/.endurecer.XXXXXX")"
  cat >"$temporal"
  chmod "$modo" "$temporal"
  if [[ -f "$ruta" ]] && cmp -s "$temporal" "$ruta"; then
    rm -f "$temporal"
    CAMBIO=0
  else
    mv -f "$temporal" "$ruta"
    CAMBIO=1
  fi
}

leer_opciones() {
  while (($# > 0)); do
    case "$1" in
      --usuario) USUARIO="${2:-}"; shift 2 ;;
      --puerto) PUERTO="${2:-}"; shift 2 ;;
      *) fallar "Opción desconocida: $1" ;;
    esac
  done
  [[ "$USUARIO" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || fallar "Usuario no válido: '$USUARIO'."
  [[ "$USUARIO" != root ]] || fallar "El usuario de despliegue no puede ser root."
  [[ "$PUERTO" =~ ^[0-9]+$ ]] && ((PUERTO >= 1024 && PUERTO <= 65535)) ||
    fallar "El puerto SSH debe ser un número entre 1024 y 65535."
}

comprobar_sistema() {
  if [[ "$SIMULAR" == 1 ]]; then return; fi
  ((EUID == 0)) || fallar "Corra el script como root (o con sudo)."
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${ID:-}" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] ||
    fallar "Este script es para Ubuntu 24.04 LTS (aquí: ${PRETTY_NAME:-desconocido})."
}

# --- SSH ---

# El archivo va en sshd_config.d con prefijo 00: OpenSSH se queda con el primer valor que lee, así
# gana sobre 50-cloud-init.conf, que en algunas plantillas vuelve a encender las contraseñas.
config_ssh() {
  local fase="$1" puertos root usuarios
  if [[ "$fase" == preparar ]]; then
    puertos=$'Port 22\nPort '"$PUERTO"
    root=prohibit-password
    usuarios="root $USUARIO"
  else
    puertos="Port $PUERTO"
    root=no
    usuarios="$USUARIO"
  fi
  escribir /etc/ssh/sshd_config.d/00-interoffice.conf 644 <<EOF
# Generado por infra/vps/endurecer.sh ($fase). No editar a mano: volver a correr el script.
$puertos
PermitRootLogin $root
AllowUsers $usuarios
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
AuthenticationMethods publickey
MaxAuthTries 3
LoginGraceTime 30
ClientAliveInterval 300
ClientAliveCountMax 2
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
PermitTunnel no
EOF
  local cambio=$CAMBIO
  if [[ "$SIMULAR" != 1 ]] && ! /usr/sbin/sshd -t; then
    rm -f /etc/ssh/sshd_config.d/00-interoffice.conf
    fallar "La configuración de SSH no es válida: se quitó y SSH sigue como estaba."
  fi
  if ((cambio)); then
    # En Ubuntu 24.04 SSH arranca por ssh.socket: el generador lee los puertos de sshd_config
    # al recargar systemd, así que hay que reiniciar el socket y no solo el servicio.
    correr systemctl daemon-reload
    if [[ "$SIMULAR" == 1 ]] || systemctl is-enabled --quiet ssh.socket 2>/dev/null; then
      correr systemctl restart ssh.socket
    fi
    correr systemctl restart ssh.service
  fi
}

llave_de_root() {
  local llaves="$RAIZ/root/.ssh/authorized_keys"
  [[ -s "$llaves" ]] && grep -Eq '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-|sk-ssh-ed25519|sk-ecdsa-sha2-)' "$llaves" ||
    fallar "root no tiene una llave SSH en /root/.ssh/authorized_keys. Agréguela en el panel de" \
      "Hostinger (VPS → SSH keys) antes: sin llave, apagar las contraseñas lo deja por fuera."
}

crear_usuario() {
  if [[ "$SIMULAR" == 1 ]] || ! id "$USUARIO" >/dev/null 2>&1; then
    correr adduser --disabled-password --gecos "" "$USUARIO"
  fi
  correr usermod -aG sudo "$USUARIO"
  local casa="$RAIZ/home/$USUARIO"
  mkdir -p "$casa/.ssh"
  chmod 700 "$casa/.ssh"
  # Se agregan las llaves de root que falten, sin borrar las que el usuario ya tenga.
  touch "$casa/.ssh/authorized_keys"
  while IFS= read -r linea; do
    [[ -n "$linea" ]] || continue
    grep -qxF "$linea" "$casa/.ssh/authorized_keys" || echo "$linea" >>"$casa/.ssh/authorized_keys"
  done <"$RAIZ/root/.ssh/authorized_keys"
  chmod 600 "$casa/.ssh/authorized_keys"
  correr chown -R "$USUARIO:$USUARIO" "/home/$USUARIO/.ssh"
  # La contraseña solo sirve para sudo: SSH no acepta contraseñas.
  if [[ "$SIMULAR" != 1 ]] && [[ "$(passwd -S "$USUARIO" | awk '{print $2}')" != P ]]; then
    if [[ -t 0 ]]; then
      echo "Defina la contraseña de sudo de $USUARIO (guárdela en el gestor de contraseñas):"
      passwd "$USUARIO"
    else
      aviso "$USUARIO no tiene contraseña para sudo: corra 'passwd $USUARIO' antes de 'cerrar'."
    fi
  fi
}

# --- Firewall, fail2ban, actualizaciones y kernel ---

config_ufw() {
  local fase="$1"
  correr ufw default deny incoming
  correr ufw default allow outgoing
  if [[ "$fase" == preparar ]]; then
    correr ufw limit 22/tcp comment "SSH temporal hasta cerrar"
  else
    # Si ya se quitó (se corre 'cerrar' otra vez), ufw responde con error: no importa.
    correr ufw delete limit 22/tcp || true
  fi
  correr ufw limit "$PUERTO/tcp" comment "SSH"
  # 80 y 443 los publica Caddy. Docker los abre por su cuenta (sus reglas van antes que las de
  # UFW): limitarlos a Cloudflare se hace en Caddy, no aquí (docs/05 §3).
  correr ufw allow 80/tcp comment "HTTP (Caddy)"
  correr ufw allow 443/tcp comment "HTTPS (Caddy)"
  correr ufw --force enable
}

config_fail2ban() {
  local fase="$1" puertos="$PUERTO"
  [[ "$fase" == preparar ]] && puertos="22,$PUERTO"
  escribir /etc/fail2ban/jail.d/interoffice.conf 644 <<EOF
# Generado por infra/vps/endurecer.sh ($fase).
[DEFAULT]
backend = systemd
bantime = 1h
bantime.increment = true
findtime = 10m
maxretry = 5

[sshd]
enabled = true
port = $puertos
EOF
  correr systemctl enable fail2ban
  if ((CAMBIO)); then correr systemctl restart fail2ban; fi
}

config_actualizaciones() {
  escribir /etc/apt/apt.conf.d/20auto-upgrades 644 <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
  # Solo los parches de seguridad de Ubuntu (lo que trae unattended-upgrades por defecto): Docker
  # se actualiza a mano, para no reiniciar el daemon sin aviso.
  escribir /etc/apt/apt.conf.d/52interoffice-unattended 644 <<EOF
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "$HORA_REINICIO";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
  correr systemctl enable unattended-upgrades
}

config_sysctl() {
  escribir /etc/sysctl.d/90-interoffice.conf 644 <<'EOF'
# Generado por infra/vps/endurecer.sh. net.ipv4.ip_forward no se toca: Docker lo necesita.
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.default.accept_redirects = 0
net.ipv6.conf.all.accept_redirects = 0
net.ipv6.conf.default.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.default.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv6.conf.all.accept_source_route = 0
net.ipv4.conf.all.log_martians = 1
net.ipv4.tcp_syncookies = 1
kernel.kptr_restrict = 2
kernel.dmesg_restrict = 1
kernel.unprivileged_bpf_disabled = 1
fs.protected_hardlinks = 1
fs.protected_symlinks = 1
fs.suid_dumpable = 0
EOF
  if ((CAMBIO)); then correr sysctl --system; fi
}

# --- Docker ---

instalar_docker() {
  if [[ "$SIMULAR" != 1 ]] && command -v docker >/dev/null 2>&1; then
    paso "Docker ya está instalado ($(docker --version))."
  else
    # Repositorio oficial de Docker, con su llave (docs.docker.com/engine/install/ubuntu).
    correr install -m 0755 -d /etc/apt/keyrings
    correr curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    correr chmod a+r /etc/apt/keyrings/docker.asc
    local arquitectura=amd64 version=noble
    if [[ "$SIMULAR" != 1 ]]; then
      arquitectura="$(dpkg --print-architecture)"
      # shellcheck disable=SC1091
      version="$(. /etc/os-release && echo "$VERSION_CODENAME")"
    fi
    escribir /etc/apt/sources.list.d/docker.list 644 <<EOF
deb [arch=$arquitectura signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $version stable
EOF
    correr apt-get update
    correr apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin \
      docker-compose-plugin
  fi
  # Pertenecer al grupo docker equivale a ser root: solo el usuario de despliegue.
  correr usermod -aG docker "$USUARIO"

  # Registros con tope (el driver json-file por defecto crece sin límite), contenedores que
  # siguen vivos si el daemon se reinicia, sin escalar privilegios y con la IP real del cliente
  # en Caddy (sin el proxy de espacio de usuario).
  local deseado='{"log-driver":"local","log-opts":{"max-size":"10m","max-file":"5"},"live-restore":true,"no-new-privileges":true,"userland-proxy":false}'
  local daemon="$RAIZ/etc/docker/daemon.json"
  local contenido
  if [[ -s "$daemon" && "$(cat "$daemon")" == "$deseado" ]]; then
    contenido="$deseado"
  elif [[ -s "$daemon" ]] && command -v python3 >/dev/null 2>&1; then
    # Se combinan con lo que ya tenga (la plantilla de Hostinger puede traer algo).
    contenido="$(python3 - "$daemon" "$deseado" <<'PY'
import json, sys
actual = json.load(open(sys.argv[1], encoding="utf-8"))
actual.update(json.loads(sys.argv[2]))
print(json.dumps(actual, indent=2, sort_keys=True))
PY
)"
  elif [[ -s "$daemon" ]]; then
    fallar "/etc/docker/daemon.json ya existe y no hay python3 para combinarlo."
  else
    contenido="$deseado"
  fi
  # Sin tubería: escribir debe correr en este shell para que CAMBIO llegue hasta aquí.
  escribir /etc/docker/daemon.json 644 <<<"$contenido"
  if ((CAMBIO)); then correr systemctl restart docker; fi
  correr systemctl enable docker
}

carpetas_app() {
  # docs/05 §5. Las imágenes y los Excel los escribe el usuario `node` del contenedor (UID 1000).
  correr install -d -o "$USUARIO" -g "$USUARIO" -m 750 /opt/interoffice /opt/interoffice/backups
  correr install -d -o "$USUARIO" -g "$USUARIO" -m 750 /opt/interoffice/data
  correr install -d -o 1000 -g 1000 -m 750 /opt/interoffice/data/uploads \
    /opt/interoffice/data/importaciones
}

# --- Fases ---

preparar() {
  comprobar_sistema
  # Después de 'cerrar', preparar volvería a abrir el 22 y el ingreso de root.
  ! grep -qs '(cerrar)' "$RAIZ/etc/ssh/sshd_config.d/00-interoffice.conf" ||
    fallar "El servidor ya se cerró: 'preparar' volvería a abrir el puerto 22 y el ingreso de" \
      "root. Para repetir los demás pasos, corra 'cerrar' otra vez."
  llave_de_root
  paso "Paquetes del sistema"
  correr apt-get update
  correr env DEBIAN_FRONTEND=noninteractive apt-get -y upgrade
  correr env DEBIAN_FRONTEND=noninteractive apt-get -y install ufw fail2ban unattended-upgrades \
    curl ca-certificates
  correr timedatectl set-timezone "$ZONA_HORARIA"
  paso "Usuario $USUARIO"
  crear_usuario
  paso "SSH: solo llave, puertos 22 y $PUERTO"
  config_ssh preparar
  paso "Firewall"
  config_ufw preparar
  paso "fail2ban"
  config_fail2ban preparar
  paso "Actualizaciones automáticas de seguridad"
  config_actualizaciones
  paso "Kernel (sysctl)"
  config_sysctl
  paso "Docker"
  instalar_docker
  paso "Carpetas de la app"
  carpetas_app
  cat <<EOF

✔ Preparado. Antes de cerrar esta sesión, en OTRA terminal:
    ssh -p $PUERTO $USUARIO@IP
    sudo -v                       # comprueba la contraseña de sudo
  Abra también el puerto $PUERTO en el firewall del panel de Hostinger, si lo usa.
  Si entra bien, desde esa misma sesión:
    sudo --preserve-env=SSH_CONNECTION bash endurecer.sh cerrar --usuario $USUARIO --puerto $PUERTO
  Si no entra, esta sesión sigue abierta para corregir (y la consola web de Hostinger también).
EOF
}

cerrar() {
  comprobar_sistema
  if [[ "$SIMULAR" != 1 ]]; then
    # La prueba de que el puerto nuevo funciona es esta misma sesión.
    local puerto_sesion
    puerto_sesion="$(awk '{print $4}' <<<"${SSH_CONNECTION:-}")"
    [[ -n "$puerto_sesion" ]] ||
      fallar "No se sabe por qué puerto entró esta sesión. Corra el script con" \
        "'sudo --preserve-env=SSH_CONNECTION bash endurecer.sh cerrar …'."
    [[ "$puerto_sesion" == "$PUERTO" ]] ||
      fallar "Esta sesión entró por el puerto $puerto_sesion. Entre por el $PUERTO" \
        "(ssh -p $PUERTO $USUARIO@IP) y corra 'cerrar' desde ahí."
    [[ "${SUDO_USER:-}" == "$USUARIO" ]] ||
      fallar "Corra 'cerrar' como $USUARIO con sudo: así se comprueba que su ingreso funciona."
    [[ "$(passwd -S "$USUARIO" | awk '{print $2}')" == P ]] ||
      fallar "$USUARIO no tiene contraseña para sudo: corra 'passwd $USUARIO' primero."
  fi
  paso "SSH: solo $USUARIO, con llave, en el puerto $PUERTO"
  config_ssh cerrar
  paso "Firewall: se quita el 22"
  config_ufw cerrar
  paso "fail2ban"
  config_fail2ban cerrar
  echo
  echo "✔ Cerrado. Quite el puerto 22 del firewall del panel de Hostinger y corra: bash verificar.sh"
}

fase="${1:-}"
[[ $# -gt 0 ]] && shift
leer_opciones "$@"
case "$fase" in
  preparar) preparar ;;
  cerrar) cerrar ;;
  *) fallar "Uso: bash endurecer.sh preparar|cerrar [--usuario deploy] [--puerto 2222]" ;;
esac
