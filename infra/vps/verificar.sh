#!/usr/bin/env bash
# Revisa el checklist de endurecimiento del VPS (tarea 8.1, docs/05 §3 y §10).
# Uso, en el VPS: sudo bash verificar.sh [--usuario deploy] [--puerto 2222]
# Sale con 1 si algo falla. Solo lee: no cambia nada.
set -uo pipefail
PATH="$PATH:/usr/sbin:/sbin"

USUARIO=deploy
PUERTO=2222
while (($# > 0)); do
  case "$1" in
    --usuario) USUARIO="${2:-}"; shift 2 ;;
    --puerto) PUERTO="${2:-}"; shift 2 ;;
    *) echo "✖ Opción desconocida: $1" >&2; exit 2 ;;
  esac
done

FALLAS=0
bien() { echo "✔ $*"; }
mal() { echo "✘ $*"; FALLAS=$((FALLAS + 1)); }
aviso() { echo "⚠ $*"; }

if ((EUID != 0)) && [[ "${VERIFICAR_SIN_ROOT:-0}" != 1 ]]; then
  echo "✖ Corra el script con sudo: sshd -T y ufw status lo necesitan." >&2
  exit 2
fi

# --- SSH: lo que sshd aplica de verdad, con todos los archivos combinados ---
if ssh_efectivo="$(sshd -T 2>/dev/null)"; then
  valor() { awk -v k="$1" '$1 == k { $1 = ""; sub(/^ /, ""); print }' <<<"$ssh_efectivo"; }
  puertos="$(valor port | sort -n | tr '\n' ' ' | sed 's/ $//')"
  [[ "$puertos" == "$PUERTO" ]] && bien "SSH solo en el puerto $PUERTO" ||
    mal "SSH escucha en: $puertos (se espera solo $PUERTO; ¿falta 'endurecer.sh cerrar'?)"
  [[ "$(valor permitrootlogin)" == no ]] && bien "root no entra por SSH" ||
    mal "PermitRootLogin es '$(valor permitrootlogin)', se espera 'no'"
  [[ "$(valor passwordauthentication)" == no ]] && bien "SSH no acepta contraseñas" ||
    mal "PasswordAuthentication es '$(valor passwordauthentication)'"
  [[ "$(valor kbdinteractiveauthentication)" == no ]] && bien "SSH sin teclado interactivo" ||
    mal "KbdInteractiveAuthentication es '$(valor kbdinteractiveauthentication)'"
  [[ "$(valor allowusers)" == "$USUARIO" ]] && bien "Solo $USUARIO entra por SSH" ||
    mal "AllowUsers es '$(valor allowusers)', se espera '$USUARIO'"
else
  mal "No se pudo leer la configuración de SSH (sshd -T)"
fi

# --- Usuario de despliegue ---
if id "$USUARIO" >/dev/null 2>&1; then
  grupos=" $(id -nG "$USUARIO") "
  [[ "$grupos" == *" sudo "* ]] && bien "$USUARIO está en sudo" || mal "$USUARIO no está en sudo"
  [[ "$grupos" == *" docker "* ]] && bien "$USUARIO está en docker" ||
    mal "$USUARIO no está en docker"
else
  mal "No existe el usuario $USUARIO"
fi

# --- Firewall ---
if estado_ufw="$(ufw status verbose 2>/dev/null)"; then
  grep -q '^Status: active' <<<"$estado_ufw" && bien "UFW activo" || mal "UFW no está activo"
  grep -q 'deny (incoming)' <<<"$estado_ufw" && bien "UFW niega la entrada por defecto" ||
    mal "UFW no niega la entrada por defecto"
  # Puertos con regla de entrada (ALLOW o LIMIT), sin las líneas v6 repetidas.
  abiertos="$(awk '/ (ALLOW|LIMIT) IN / { split($1, p, "/"); print p[1] }' <<<"$estado_ufw" |
    sort -un | tr '\n' ' ' | sed 's/ $//')"
  esperado="$(printf '%s\n' 80 443 "$PUERTO" | sort -un | tr '\n' ' ' | sed 's/ $//')"
  [[ "$abiertos" == "$esperado" ]] && bien "UFW solo abre $esperado" ||
    mal "UFW abre: $abiertos (se espera $esperado)"
else
  mal "No se pudo leer UFW (ufw status)"
fi

# --- fail2ban ---
fail2ban-client status sshd >/dev/null 2>&1 && bien "fail2ban vigila SSH" ||
  mal "fail2ban no tiene la cárcel sshd activa"

# --- Actualizaciones automáticas ---
apt-config dump 2>/dev/null | grep -q '^APT::Periodic::Unattended-Upgrade "1";' &&
  systemctl is-enabled --quiet unattended-upgrades 2>/dev/null &&
  bien "Actualizaciones de seguridad automáticas" ||
  mal "unattended-upgrades no está activo"
[[ -f /var/run/reboot-required ]] && aviso "El sistema pide reiniciar (se hace solo a la hora fijada)"

# --- Docker ---
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  [[ "$(docker info --format '{{.LoggingDriver}}')" == local ]] &&
    bien "Docker guarda registros con tope (driver local)" ||
    mal "El driver de registros de Docker no es 'local'"
  [[ "$(docker info --format '{{.LiveRestoreEnabled}}')" == true ]] &&
    bien "Docker con live-restore" || mal "Docker sin live-restore"
  # Solo Caddy publica puertos hacia afuera, y solo el 80 y el 443 (docs/05 §3).
  publicados=0
  while IFS=$'\t' read -r nombre puertos_contenedor; do
    [[ -n "$puertos_contenedor" ]] || continue
    externos="$(grep -oE '(0\.0\.0\.0|\[::\]|::):[0-9]+' <<<"$puertos_contenedor" |
      sed 's/.*://' | sort -un | tr '\n' ' ' | sed 's/ $//')"
    [[ -n "$externos" ]] || continue
    if [[ "$nombre" == *caddy* && "$externos" =~ ^(80|443|80\ 443)$ ]]; then
      continue
    fi
    mal "El contenedor $nombre publica hacia afuera: $externos"
    publicados=1
  done < <(docker ps --format '{{.Names}}\t{{.Ports}}')
  ((publicados)) || bien "Solo Caddy publica puertos (80 y 443)"
else
  aviso "Docker no responde: no se revisaron los contenedores"
fi

# --- Lo que escucha en la red (TCP), sin contar localhost ---
extranos="$(ss -H -tln 2>/dev/null | awk '{print $4}' |
  grep -vE '^(127\.|\[::1\]|::1)' | sed 's/.*://' | sort -un |
  grep -vxE "($PUERTO|80|443)" | tr '\n' ' ' | sed 's/ $//')"
[[ -z "$extranos" ]] && bien "Nada más escucha en la red (TCP)" ||
  mal "Escuchan en la red otros puertos TCP: $extranos"

echo
if ((FALLAS == 0)); then
  echo "✔ Todo en orden. Desde otra máquina: nmap -Pn -p- IP (solo $PUERTO, 80 y 443 abiertos)."
else
  echo "✘ $FALLAS punto(s) por corregir."
  exit 1
fi
