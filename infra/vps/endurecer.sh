#!/usr/bin/env bash
# Endurece el VPS de Interoffice (Ubuntu 24.04 LTS). Tarea 8.1, docs/05 §3, ADR-030.
#
# Va en dos pasos para no quedarte por fuera del servidor. Copia la carpeta infra/vps completa
# (el script necesita rangos-cloudflare a su lado) y trabaja dentro de tmux, por si se corta:
#
#   1. Como root, en la sesión inicial:
#        bash /root/vps/endurecer.sh preparar [--usuario deploy] [--puerto 2222]
#      Crea el usuario de despliegue con las llaves de root, deja SSH solo con llave en el 22 y
#      en el puerto nuevo, y activa UFW, fail2ban, las actualizaciones automáticas, el sysctl, el
#      reloj, Docker, el filtro de Cloudflare y las carpetas de la app. Root todavía entra, pero
#      solo con llave.
#
#   2. Desde OTRA terminal, entrando por el puerto nuevo con el usuario de despliegue:
#        ssh -p 2222 deploy@IP
#        sudo --preserve-env=SSH_CONNECTION bash /root/vps/endurecer.sh cerrar [--usuario …] [--puerto …]
#      Comprueba que esa sesión entró por el puerto nuevo, quita el 22 y el ingreso de root.
#
#   Para cargar rangos nuevos de Cloudflare más adelante:
#        sudo bash /root/vps/endurecer.sh rangos
#
# Repetirlo no cambia nada que ya esté bien. Después: sudo bash verificar.sh (el checklist).
#
# Pruebas sin un VPS: SIMULAR=1 RAIZ=/tmp/vps bash endurecer.sh preparar
#   escribe los archivos bajo RAIZ (absoluta, distinta de /) y muestra los comandos del sistema
#   sin correrlos. Sin SIMULAR=1, RAIZ debe estar vacía. probar.sh también carga este archivo con
#   `source` para probar cada función por separado.
set -euo pipefail
PATH="$PATH:/usr/sbin:/sbin"

USUARIO=deploy
PUERTO=2222
ZONA_HORARIA=America/Bogota
# Provisional (context/12 B73): si una actualización de seguridad lo pide, el VPS se reinicia
# solo a esta hora de Colombia.
HORA_REINICIO=04:30
SIMULAR="${SIMULAR:-0}"
RAIZ="${RAIZ:-}"
SCRIPT="$(readlink -f "${BASH_SOURCE[0]}")"
DIR_SCRIPT="$(dirname "$SCRIPT")"
CONF_SSH=/etc/ssh/sshd_config.d/00-interoffice.conf
# Huella publicada en docs.docker.com/engine/install/ubuntu.
HUELLA_DOCKER=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
PAQUETES_DOCKER=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
TIPOS_LLAVE='ssh-ed25519|sk-ssh-ed25519@openssh\.com|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ecdsa-sha2-nistp256@openssh\.com'

fallar() { echo "✖ $*" >&2; exit 1; }
paso() { echo "▶ $*"; }
aviso() { echo "⚠ $*" >&2; }

# Corre un comando del sistema, o lo muestra si se simula.
correr() {
  if [[ "$SIMULAR" == 1 ]]; then
    echo "  [simulado] $*"
  else
    "$@"
  fi
}

# Temporales que quedan si el script se corta: apt leería uno olvidado en apt.conf.d.
TEMPORALES=()
limpiar() {
  if ((${#TEMPORALES[@]})); then rm -f "${TEMPORALES[@]}"; fi
}
# Deja en TEMPORAL un archivo nuevo en la misma carpeta (sin $(…): el registro se perdería en
# la subshell).
TEMPORAL=""
temporal_junto_a() {
  TEMPORAL="$(mktemp "$(dirname "$1")/.endurecer.XXXXXX")"
  TEMPORALES+=("$TEMPORAL")
}

# Escribe la entrada estándar en RAIZ+ruta con el modo dado. Deja CAMBIO=1 si el contenido
# cambió, para reiniciar un servicio solo cuando hace falta.
CAMBIO=0
escribir() {
  local ruta="$RAIZ$1" modo="$2" temporal
  mkdir -p "$(dirname "$ruta")"
  temporal_junto_a "$ruta"
  temporal="$TEMPORAL"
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

comprobar_modo() {
  if [[ "$SIMULAR" == 1 ]]; then
    # realpath -m resuelve «/.», «/tmp/..» y las barras de más sin exigir que la carpeta exista.
    [[ "$RAIZ" == /* ]] && RAIZ="$(realpath -m -- "$RAIZ")" && [[ "$RAIZ" != / ]] ||
      fallar "Con SIMULAR=1, RAIZ debe ser una carpeta absoluta distinta de /: ahí van los archivos."
  else
    [[ "$SIMULAR" == 0 ]] || fallar "SIMULAR solo puede ser 0 o 1."
    [[ -z "$RAIZ" ]] || fallar "RAIZ solo se usa con SIMULAR=1: sin simular, todo va al sistema."
  fi
}

leer_opciones() {
  while (($# > 0)); do
    case "$1" in
      --usuario | --puerto)
        (($# >= 2)) || fallar "Falta el valor de $1."
        if [[ "$1" == --usuario ]]; then USUARIO="$2"; else PUERTO="$2"; fi
        shift 2
        ;;
      *) fallar "Opción desconocida: $1" ;;
    esac
  done
  [[ "$USUARIO" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || fallar "Usuario no válido: '$USUARIO'."
  [[ "$USUARIO" != root ]] || fallar "El usuario de despliegue no puede ser root."
  [[ "$PUERTO" =~ ^[1-9][0-9]{3,4}$ ]] && ((PUERTO >= 1024 && PUERTO <= 65535)) ||
    fallar "El puerto SSH debe ser un número entre 1024 y 65535, sin ceros a la izquierda."
}

comprobar_sistema() {
  if [[ "$SIMULAR" == 1 ]]; then return; fi
  ((EUID == 0)) || fallar "Corre el script como root (o con sudo)."
  # shellcheck disable=SC1091
  . /etc/os-release
  [[ "${ID:-}" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] ||
    fallar "Este script es para Ubuntu 24.04 LTS (aquí: ${PRETTY_NAME:-desconocido})."
}

# --- SSH ---

probar_config_ssh() { [[ "$SIMULAR" == 1 ]] || sshd -t; }

# Lo que sshd aplica con todos los archivos combinados. OpenSSH se queda con el primer valor de
# las directivas de un solo valor (por eso el prefijo 00), pero Port y AllowUsers se acumulan:
# otro archivo puede dejar el 22 o más usuarios. Imprime el problema y sale con 1 si lo hay.
revisar_ssh_efectivo() {
  [[ "$SIMULAR" == 1 ]] && return 0
  local efectivo puertos usuarios
  efectivo="$(sshd -T)" || { echo "No se pudo leer la configuración efectiva (sshd -T)."; return 1; }
  puertos="$(awk '$1 == "port" { print $2 }' <<<"$efectivo" | sort -n | tr '\n' ' ')"
  usuarios="$(awk '$1 == "allowusers" { print $2 }' <<<"$efectivo" | sort | tr '\n' ' ')"
  if [[ "${puertos% }" != "$PUERTO" ]]; then
    echo "SSH quedaría escuchando en: ${puertos% }. Otro archivo de /etc/ssh agrega un Port."
    return 1
  fi
  if [[ "${usuarios% }" != "$USUARIO" ]]; then
    echo "AllowUsers quedaría en: ${usuarios% }. Otro archivo de /etc/ssh agrega usuarios."
    return 1
  fi
}

reiniciar_ssh() {
  # En Ubuntu 24.04 SSH arranca por ssh.socket: el generador lee los puertos de sshd_config al
  # recargar systemd, así que hay que reiniciar el socket y no solo el servicio. Las sesiones
  # abiertas siguen vivas.
  correr systemctl daemon-reload
  if [[ "$SIMULAR" == 1 ]] || systemctl is-enabled --quiet ssh.socket 2>/dev/null; then
    correr systemctl restart ssh.socket
  fi
  correr systemctl restart ssh.service
}

config_ssh() {
  local fase="$1" ruta="$RAIZ$CONF_SSH" anterior="" puertos root usuarios problema=""
  if [[ "$fase" == preparar ]]; then
    puertos=$'Port 22\nPort '"$PUERTO"
    root=prohibit-password
    usuarios="root $USUARIO"
  else
    puertos="Port $PUERTO"
    root=no
    usuarios="$USUARIO"
  fi
  # Copia de la versión anterior, para volver a ella si la nueva no sirve.
  if [[ -f "$ruta" ]]; then
    temporal_junto_a "$ruta"
    anterior="$TEMPORAL"
    cp -p "$ruta" "$anterior"
  fi
  escribir "$CONF_SSH" 644 <<EOF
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
DisableForwarding yes
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
PermitTunnel no
EOF
  local cambio=$CAMBIO
  if ! probar_config_ssh; then
    problema="La configuración nueva de SSH no es válida (sshd -t)."
  elif [[ "$fase" == cerrar ]] && ! problema="$(revisar_ssh_efectivo)"; then
    problema="${problema:-La configuración efectiva de SSH no es la esperada.}"
  fi
  if [[ -n "$problema" ]]; then
    if [[ -n "$anterior" ]]; then mv -f "$anterior" "$ruta"; else rm -f "$ruta"; fi
    probar_config_ssh ||
      fallar "$problema Tampoco sirve la anterior: NO cierres esta sesión y revisa 'sshd -t'."
    fallar "$problema Se dejó la configuración anterior: SSH y UFW siguen como estaban."
  fi
  if [[ -n "$anterior" ]]; then rm -f "$anterior"; fi
  # 'cerrar' reinicia siempre: si un intento anterior se cortó después de escribir el archivo,
  # sshd seguiría con la configuración vieja aunque el archivo ya no cambie.
  if ((cambio)) || [[ "$fase" == cerrar ]]; then reiniciar_ssh; fi
}

avisar_match() {
  local con_match
  con_match="$(grep -lsE '^[[:space:]]*Match[[:space:]]' "$RAIZ/etc/ssh/sshd_config" \
    "$RAIZ"/etc/ssh/sshd_config.d/*.conf || true)"
  [[ -z "$con_match" ]] ||
    aviso "Hay bloques Match en: $(tr '\n' ' ' <<<"$con_match"). Pueden encender las contraseñas" \
      "para algún usuario: verificar.sh lo revisa con sshd -T -C."
}

# Imprime las llaves de un authorized_keys sin las opciones del principio (command=…, from=…):
# cloud-init deja en root llaves con command= que solo muestran un aviso y cortan la sesión.
leer_llaves() {
  local linea llave
  while IFS= read -r linea || [[ -n "$linea" ]]; do
    linea="${linea%$'\r'}"
    [[ -n "${linea//[[:space:]]/}" && "$linea" != \#* ]] || continue
    if [[ "$linea" =~ (^|[[:space:]])(($TIPOS_LLAVE)[[:space:]]+[A-Za-z0-9+/]+={0,3}([[:space:]].*)?)$ ]]; then
      llave="${BASH_REMATCH[2]}"
      [[ "$llave" == "$linea" ]] ||
        aviso "Una llave de root trae opciones (command=…, from=…): $USUARIO la recibe sin ellas."
      echo "$llave"
    else
      aviso "Se ignora una línea de authorized_keys que no es una llave SSH reconocida."
    fi
  done <"$1"
}

LLAVES_ROOT=()
llave_de_root() {
  local archivo="$RAIZ/root/.ssh/authorized_keys"
  LLAVES_ROOT=()
  if [[ -s "$archivo" ]]; then mapfile -t LLAVES_ROOT < <(leer_llaves "$archivo"); fi
  ((${#LLAVES_ROOT[@]})) ||
    fallar "root no tiene una llave SSH en /root/.ssh/authorized_keys. Agrégala en el panel de" \
      "Hostinger (VPS → SSH keys) antes: sin llave, apagar las contraseñas te deja por fuera."
}

crear_usuario() {
  if [[ "$SIMULAR" == 1 ]] || ! id "$USUARIO" >/dev/null 2>&1; then
    # UID desde 2000: el 1000 es el del usuario `node` de los contenedores, que escribe en
    # /opt/interoffice/data. Así sus archivos no quedan a nombre de una persona.
    correr adduser --disabled-password --gecos "" --firstuid 2000 "$USUARIO"
  fi
  correr usermod -aG sudo "$USUARIO"
  local casa="$RAIZ/home/$USUARIO" archivo llave nuevas=()
  archivo="$casa/.ssh/authorized_keys"
  mkdir -p "$casa/.ssh"
  chmod 700 "$casa/.ssh"
  touch "$archivo"
  # Sin salto de línea al final, la llave que se agregue quedaría pegada a la última.
  if [[ -s "$archivo" && -n "$(tail -c1 "$archivo")" ]]; then echo >>"$archivo"; fi
  # Se agregan las llaves de root que falten, sin borrar las que el usuario ya tenga.
  for llave in "${LLAVES_ROOT[@]}"; do
    grep -qxF -- "$llave" "$archivo" || nuevas+=("$llave")
  done
  if ((${#nuevas[@]})); then
    if [[ "$SIMULAR" != 1 ]]; then
      echo "Llaves que recibe $USUARIO (ninguna ajena debe quedar: equivale a ser root):"
      for llave in "${nuevas[@]}"; do
        ssh-keygen -lf - <<<"$llave" || fallar "Una llave de root no es válida (ssh-keygen -l)."
      done
      [[ -t 0 ]] ||
        fallar "Sin terminal no se pueden confirmar las llaves de root: corre 'preparar' en una sesión SSH."
      local respuesta
      read -r -p "¿Son tuyas todas? [s/N] " respuesta || respuesta=""
      [[ "$respuesta" == [sS] ]] ||
        fallar "Quita de /root/.ssh/authorized_keys las que no reconozcas y corre 'preparar' otra vez."
    fi
    printf '%s\n' "${nuevas[@]}" >>"$archivo"
  fi
  grep -Eq "^($TIPOS_LLAVE) " "$archivo" || fallar "$USUARIO quedó sin llaves SSH en $archivo."
  chmod 600 "$archivo"
  correr chown -R "$USUARIO:$USUARIO" "/home/$USUARIO/.ssh"
  # La contraseña solo sirve para sudo: SSH no acepta contraseñas.
  if [[ "$SIMULAR" != 1 ]] && [[ "$(passwd -S "$USUARIO" | awk '{print $2}')" != P ]]; then
    if [[ -t 0 ]]; then
      echo "Define la contraseña de sudo de $USUARIO (guárdala en el gestor de contraseñas):"
      passwd "$USUARIO"
    else
      aviso "$USUARIO no tiene contraseña para sudo: corre 'passwd $USUARIO' antes de 'cerrar'."
    fi
  fi
}

# La prueba de que el puerto nuevo funciona es la sesión desde la que se corre 'cerrar'.
# SSH_CONNECTION la puede cambiar quien corre el script: evita equivocaciones, no ataques.
comprobar_sesion_cerrar() {
  local puerto_sesion
  puerto_sesion="$(awk '{print $4}' <<<"${SSH_CONNECTION:-}")"
  [[ -n "$puerto_sesion" ]] ||
    fallar "No se sabe por qué puerto entró esta sesión. Corre el script con" \
      "'sudo --preserve-env=SSH_CONNECTION bash $SCRIPT cerrar …'."
  [[ "$puerto_sesion" == "$PUERTO" ]] ||
    fallar "Esta sesión entró por el puerto $puerto_sesion. Entra por el $PUERTO" \
      "(ssh -p $PUERTO $USUARIO@IP) y corre 'cerrar' desde ahí."
  [[ "${SUDO_USER:-}" == "$USUARIO" ]] ||
    fallar "Corre 'cerrar' como $USUARIO con sudo: así se comprueba que su ingreso funciona."
  [[ "$(passwd -S "$USUARIO" | awk '{print $2}')" == P ]] ||
    fallar "$USUARIO no tiene contraseña para sudo: corre 'passwd $USUARIO' primero."
}

# --- Firewall, fail2ban, actualizaciones, reloj y kernel ---

# Borra toda regla de UFW que abra el 22 o el perfil OpenSSH, también las que trajo la
# plantilla, de la última a la primera para que los números no se corran.
quitar_reglas_22() {
  if [[ "$SIMULAR" == 1 ]]; then
    echo "  [simulado] ufw --force delete <cada regla del 22 y del perfil OpenSSH>"
    return
  fi
  local numeros n
  numeros="$(LC_ALL=C ufw status numbered | awk '
    /^\[ *[0-9]+\]/ {
      n = $0; sub(/^\[ */, "", n); sub(/\].*/, "", n)
      resto = $0; sub(/^\[ *[0-9]+\] */, "", resto); split(resto, campo, " ")
      if (campo[1] ~ /^(22|22\/tcp|22\/udp|OpenSSH)$/) print n
    }' | sort -rn)"
  for n in $numeros; do ufw --force delete "$n" >/dev/null; done
}

config_ufw() {
  local fase="$1"
  correr ufw default deny incoming
  correr ufw default allow outgoing
  if [[ "$fase" == preparar ]]; then
    correr ufw limit 22/tcp comment "SSH temporal hasta cerrar"
  else
    quitar_reglas_22
  fi
  correr ufw limit "$PUERTO/tcp" comment "SSH"
  # Sin reglas para el 80 y el 443: los publica Caddy por Docker, que los redirige (DNAT) y los
  # pasa por FORWARD, no por INPUT. El filtro de Cloudflare va en DOCKER-USER
  # (config_filtro_cloudflare). Un proceso del host en esos puertos queda cerrado.
  correr ufw --force enable
}

config_fail2ban() {
  local fase="$1" puertos="$PUERTO"
  [[ "$fase" == preparar ]] && puertos="22,$PUERTO"
  # bantime.maxtime: con bantime.increment y sin tope, un error repetido del propio
  # administrador (MaxAuthTries 3 con muchas llaves en el agente) lo bloquearía por semanas.
  escribir /etc/fail2ban/jail.d/interoffice.conf 644 <<EOF
# Generado por infra/vps/endurecer.sh ($fase).
[DEFAULT]
backend = systemd
bantime = 1h
bantime.increment = true
bantime.maxtime = 1d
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
  # se actualiza a mano y además queda retenido (instalar_docker).
  escribir /etc/apt/apt.conf.d/52interoffice-unattended 644 <<EOF
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "$HORA_REINICIO";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
  correr systemctl enable unattended-upgrades apt-daily.timer apt-daily-upgrade.timer
}

config_reloj() {
  # El TOTP del panel depende de la hora (docs/03 §6).
  correr timedatectl set-timezone "$ZONA_HORARIA"
  correr timedatectl set-ntp true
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
  # Siempre: si una corrida anterior escribió el archivo y no alcanzó a aplicarlo.
  correr sysctl --system
}

# --- Docker ---

instalar_docker() {
  if [[ "$SIMULAR" != 1 ]] && command -v docker >/dev/null 2>&1; then
    paso "Docker ya está instalado ($(docker --version))."
  else
    # Repositorio oficial de Docker, con su llave (docs.docker.com/engine/install/ubuntu).
    correr install -m 0755 -d /etc/apt/keyrings
    correr curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    if [[ "$SIMULAR" != 1 ]]; then
      local huella
      huella="$(gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc 2>/dev/null |
        awk -F: '$1 == "fpr" { print $10; exit }')"
      if [[ "$huella" != "$HUELLA_DOCKER" ]]; then
        rm -f /etc/apt/keyrings/docker.asc
        fallar "La llave del repositorio de Docker no tiene la huella publicada ($huella)."
      fi
    fi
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
    correr env DEBIAN_FRONTEND=noninteractive apt-get -y install "${PAQUETES_DOCKER[@]}"
  fi
  # Retenido: ni 'preparar' repetido ni un upgrade general lo actualizan sin querer. Para
  # actualizarlo, en una ventana de mantenimiento: apt-mark unhold … (docs/05 §3).
  correr apt-mark hold "${PAQUETES_DOCKER[@]}"
  # Pertenecer al grupo docker equivale a ser root (ADR-030).
  correr usermod -aG docker "$USUARIO"

  # Registros con tope (el driver json-file por defecto crece sin límite), contenedores que
  # siguen vivos si el daemon se reinicia, sin escalar privilegios por defecto y con la IP real
  # del cliente en Caddy (sin el proxy de espacio de usuario).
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

# Solo Cloudflare llega al 80 y al 443 que publica Docker. UFW no sirve para esto (Docker pone
# sus reglas antes); la cadena DOCKER-USER sí la respeta. Se filtra por el puerto original de la
# conexión que Docker redirigió (DNAT), así no toca el tráfico que sale de los contenedores.
config_filtro_cloudflare() {
  local origen="$DIR_SCRIPT/rangos-cloudflare" rangos
  [[ -f "$origen" ]] ||
    fallar "Falta $origen: copia la carpeta infra/vps completa, no solo el script."
  rangos="$(grep -v '^[[:space:]]*#' "$origen" | tr -s ' \t' '\n\n' | grep . || true)"
  grep -Eqx '([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}' <<<"$rangos" ||
    fallar "$origen no trae rangos IPv4."
  ! grep -Evqx '([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}|[0-9a-fA-F:]+/[0-9]{1,3}' <<<"$rangos" ||
    fallar "$origen trae algo que no es un rango IP."
  # Un rango de más de /8 (IPv4) o /16 (IPv6), o 0.0.0.0/0, abriría el sitio a todo internet.
  local amplios
  amplios="$(awk -F/ '
    /\./ { split($1, o, ".")
      if (o[1] + 0 > 255 || o[2] + 0 > 255 || o[3] + 0 > 255 || o[4] + 0 > 255 ||
        $2 + 0 < 8 || $2 + 0 > 32) print; next }
    { if ($2 + 0 < 16 || $2 + 0 > 128) print }' <<<"$rangos" | tr '\n' ' ')"
  [[ -z "$amplios" ]] ||
    fallar "$origen trae rangos demasiado amplios o que no existen: ${amplios% }"
  escribir /etc/interoffice/rangos-cloudflare 644 <"$origen"
  local cambio_rangos=$CAMBIO
  escribir /usr/local/sbin/interoffice-filtro-cloudflare 755 <<'EOF'
#!/usr/bin/env bash
# Generado por infra/vps/endurecer.sh. Solo Cloudflare llega al 80 y al 443 de Docker (ADR-030).
# Lo corre interoffice-filtro-cloudflare.service cada vez que arranca Docker.
set -euo pipefail
RANGOS="${RANGOS:-/etc/interoffice/rangos-cloudflare}"
CADENA=INTEROFFICE-CLOUDFLARE
todos="$(grep -v '^[[:space:]]*#' "$RANGOS" | tr -s ' \t' '\n\n' | grep . || true)"
v4="$(grep -Ex '([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}' <<<"$todos" || true)"
v6="$(grep -Ex '[0-9a-fA-F:]+/[0-9]{1,3}' <<<"$todos" || true)"
[[ -n "$v4" ]] || { echo "✖ $RANGOS no trae rangos IPv4." >&2; exit 1; }

aplicar() {
  local ipt="$1" rangos="$2" rango puerto
  "$ipt" -w -n -L DOCKER-USER >/dev/null 2>&1 || return 1
  "$ipt" -w -N "$CADENA" 2>/dev/null || "$ipt" -w -F "$CADENA"
  for rango in $rangos; do "$ipt" -w -A "$CADENA" -s "$rango" -j RETURN; done
  "$ipt" -w -A "$CADENA" -j DROP
  for puerto in 80 443; do
    local regla=(-p tcp -m conntrack --ctstate DNAT --ctdir ORIGINAL --ctorigdstport "$puerto"
      -j "$CADENA")
    "$ipt" -w -C DOCKER-USER "${regla[@]}" 2>/dev/null || "$ipt" -w -I DOCKER-USER "${regla[@]}"
  done
}

aplicar iptables "$v4" ||
  { echo "✖ iptables no tiene la cadena DOCKER-USER: ¿Docker está corriendo?" >&2; exit 1; }
aplicar ip6tables "$v6" ||
  echo "⚠ ip6tables no tiene la cadena DOCKER-USER (Docker sin IPv6): se omite." >&2
EOF
  local cambio_script=$CAMBIO
  escribir /etc/systemd/system/interoffice-filtro-cloudflare.service 644 <<'EOF'
# Generado por infra/vps/endurecer.sh.
[Unit]
Description=Interoffice: solo Cloudflare llega al 80 y al 443 de Docker
After=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/interoffice-filtro-cloudflare

[Install]
WantedBy=docker.service
EOF
  correr systemctl daemon-reload
  correr systemctl enable interoffice-filtro-cloudflare.service
  if ((CAMBIO || cambio_rangos || cambio_script)); then
    correr systemctl restart interoffice-filtro-cloudflare.service
  else
    correr systemctl start interoffice-filtro-cloudflare.service
  fi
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
  ! grep -qs '(cerrar)' "$RAIZ$CONF_SSH" ||
    fallar "El servidor ya se cerró: 'preparar' volvería a abrir el puerto 22 y el ingreso de" \
      "root. Para repetir los pasos de SSH y UFW, corre 'cerrar' otra vez; para los rangos," \
      "'rangos'."
  llave_de_root
  [[ -f "$DIR_SCRIPT/rangos-cloudflare" ]] ||
    fallar "Falta $DIR_SCRIPT/rangos-cloudflare: copia la carpeta infra/vps completa."
  paso "Paquetes del sistema"
  correr apt-get update
  # confdef/confold: si un paquete trae una configuración nueva, se queda la actual sin preguntar.
  correr env DEBIAN_FRONTEND=noninteractive apt-get -y -o Dpkg::Options::=--force-confdef \
    -o Dpkg::Options::=--force-confold upgrade
  correr env DEBIAN_FRONTEND=noninteractive apt-get -y install ufw fail2ban unattended-upgrades \
    curl ca-certificates gnupg
  paso "Reloj: zona America/Bogota y NTP"
  config_reloj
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
  paso "Filtro de Cloudflare en DOCKER-USER"
  config_filtro_cloudflare
  paso "Carpetas de la app"
  carpetas_app
  cat <<EOF

✔ Preparado. Antes de cerrar esta sesión, en OTRA terminal:
    ssh -o IdentitiesOnly=yes -i ~/.ssh/<tu llave> -p $PUERTO $USUARIO@IP
    sudo -v                       # comprueba la contraseña de sudo
  Abre también el puerto $PUERTO en el firewall del panel de Hostinger, si lo usas.
  Si entra bien, desde esa misma sesión:
    sudo --preserve-env=SSH_CONNECTION bash $SCRIPT cerrar --usuario $USUARIO --puerto $PUERTO
  Si no entra, esta sesión sigue abierta para corregir (y la consola web de Hostinger también).
EOF
}

cerrar() {
  comprobar_sistema
  if [[ "$SIMULAR" != 1 ]]; then comprobar_sesion_cerrar; fi
  avisar_match
  paso "SSH: solo $USUARIO, con llave, en el puerto $PUERTO"
  config_ssh cerrar
  paso "Firewall: se quitan el 22 y el perfil OpenSSH"
  config_ufw cerrar
  paso "fail2ban"
  config_fail2ban cerrar
  echo
  echo "✔ Cerrado. Quita el puerto 22 del firewall del panel de Hostinger y corre:" \
    "sudo bash $DIR_SCRIPT/verificar.sh --usuario $USUARIO --puerto $PUERTO"
}

rangos() {
  comprobar_sistema
  paso "Filtro de Cloudflare en DOCKER-USER"
  config_filtro_cloudflare
  echo "✔ Rangos cargados. Despliega también Caddy con el mismo archivo."
}

principal() {
  comprobar_modo
  trap limpiar EXIT
  local fase="${1:-}"
  [[ $# -gt 0 ]] && shift
  leer_opciones "$@"
  case "$fase" in
    preparar) preparar ;;
    cerrar) cerrar ;;
    rangos) rangos ;;
    *) fallar "Uso: bash endurecer.sh preparar|cerrar|rangos [--usuario deploy] [--puerto 2222]" ;;
  esac
  if [[ "$SIMULAR" == 1 ]]; then echo "SIMULACIÓN: no se cambió el sistema (archivos en $RAIZ)."; fi
}

# Con `source` (probar.sh) solo se cargan las funciones.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then principal "$@"; fi
