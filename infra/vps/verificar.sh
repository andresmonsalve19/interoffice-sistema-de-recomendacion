#!/usr/bin/env bash
# Revisa el checklist de endurecimiento del VPS (tarea 8.1, docs/05 §3 y §10, ADR-030).
# Uso, en el VPS: sudo bash verificar.sh [--usuario deploy] [--puerto 2222] [--access HOST]…
# --access (se puede repetir) pide https://HOST/ sin sesión y exige la redirección de Cloudflare
# Access: para el panel y Uptime Kuma (8.2 y 8.5).
# Sale con 1 si algo falla y con 2 si las opciones no sirven. Solo lee: no cambia nada.
set -uo pipefail
export LC_ALL=C # ufw y ss en inglés, aunque el sistema esté en español
PATH="$PATH:/usr/sbin:/sbin"

USUARIO=deploy
PUERTO=2222
ACCESS=()
uso() { echo "✖ $*" >&2; exit 2; }
while (($# > 0)); do
  case "$1" in
    --usuario | --puerto | --access)
      (($# >= 2)) || uso "Falta el valor de $1."
      case "$1" in
        --usuario) USUARIO="$2" ;;
        --puerto) PUERTO="$2" ;;
        *) ACCESS+=("$2") ;;
      esac
      shift 2
      ;;
    *) uso "Opción desconocida: $1" ;;
  esac
done
[[ "$USUARIO" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || uso "Usuario no válido: '$USUARIO'."
[[ "$PUERTO" =~ ^[1-9][0-9]{3,4}$ ]] && ((PUERTO <= 65535)) || uso "Puerto no válido: '$PUERTO'."
for host in "${ACCESS[@]}"; do
  [[ "$host" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] || uso "Host no válido: '$host'."
done

FALLAS=0
bien() { echo "✔ $*"; }
mal() { echo "✘ $*"; FALLAS=$((FALLAS + 1)); }
aviso() { echo "⚠ $*"; }

ETC_SSH=/etc/ssh
RANGOS=/etc/interoffice/rangos-cloudflare
if [[ "${VERIFICAR_SIN_ROOT:-0}" == 1 ]]; then
  ETC_SSH="${ETC_SSH_PRUEBA:-/etc/ssh}" # solo para probar.sh
  RANGOS="${RANGOS_PRUEBA:-$RANGOS}"
elif ((EUID != 0)); then
  uso "Corre el script con sudo: sshd -T, ufw status e iptables lo necesitan."
fi

# Valores de una clave en la salida de sshd -T, en una línea y ordenados.
valores() { awk -v k="$1" '$1 == k { $1 = ""; sub(/^ /, ""); print }' <<<"$2" | sort | tr '\n' ' ' | sed 's/ $//'; }

# --- SSH: lo que sshd aplica de verdad, con todos los archivos combinados ---
if ssh_efectivo="$(sshd -T 2>/dev/null)"; then
  puertos="$(valores port "$ssh_efectivo" | tr ' ' '\n' | sort -n | tr '\n' ' ' | sed 's/ $//')"
  [[ "$puertos" == "$PUERTO" ]] && bien "SSH solo en el puerto $PUERTO" ||
    mal "SSH escucha en: $puertos (se espera solo $PUERTO; ¿falta 'endurecer.sh cerrar'?)"
  [[ "$(valores allowusers "$ssh_efectivo")" == "$USUARIO" ]] && bien "Solo $USUARIO entra por SSH" ||
    mal "AllowUsers es '$(valores allowusers "$ssh_efectivo")', se espera '$USUARIO'"
  [[ "$(valores disableforwarding "$ssh_efectivo")" == yes ]] && bien "SSH sin túneles ni reenvíos" ||
    mal "DisableForwarding no es 'yes'"
  # Los bloques Match pueden cambiar todo para un usuario: se evalúan con -C para cada uno.
  for u in root "$USUARIO"; do
    if por_usuario="$(sshd -T -C "user=$u,host=prueba.invalid,addr=203.0.113.1" 2>/dev/null)"; then
      problemas=""
      for k in passwordauthentication kbdinteractiveauthentication permitemptypasswords; do
        [[ "$(valores "$k" "$por_usuario")" == no ]] || problemas+=" $k=$(valores "$k" "$por_usuario")"
      done
      if [[ "$u" == root && "$(valores permitrootlogin "$por_usuario")" != no ]]; then
        problemas+=" permitrootlogin=$(valores permitrootlogin "$por_usuario")"
      fi
      que="sin contraseñas"
      [[ "$u" == root ]] && que="sin ingreso"
      [[ -z "$problemas" ]] && bien "$u: $que, aun con bloques Match" ||
        mal "Para $u, sshd aplica:$problemas"
    else
      mal "No se pudo evaluar la configuración de SSH para $u (sshd -T -C)"
    fi
  done
else
  mal "No se pudo leer la configuración de SSH (sshd -T)"
fi
# sshd -T lee los archivos, no el proceso: si cambiaron después de arrancar SSH, el proceso
# puede seguir con la configuración anterior.
conf_ssh="$ETC_SSH/sshd_config.d/00-interoffice.conf"
if [[ -f "$conf_ssh" ]]; then
  inicio="$(systemctl show --timestamp=unix -p ActiveEnterTimestamp --value ssh.service 2>/dev/null)"
  inicio="${inicio#@}"
  if [[ "$inicio" =~ ^[0-9]+$ ]]; then
    (($(stat -c %Y "$conf_ssh") <= inicio)) && bien "SSH corre con la configuración que está en disco" ||
      mal "SSH no se reinició después del último cambio de $conf_ssh: corre 'endurecer.sh cerrar' otra vez"
  else
    aviso "No se pudo saber cuándo arrancó SSH (systemctl show ssh.service)"
  fi
else
  mal "Falta $conf_ssh: no se corrió endurecer.sh"
fi

# --- Usuario de despliegue ---
if id "$USUARIO" >/dev/null 2>&1; then
  grupos=" $(id -nG "$USUARIO") "
  [[ "$grupos" == *" sudo "* ]] && bien "$USUARIO está en sudo" || mal "$USUARIO no está en sudo"
  [[ "$grupos" == *" docker "* ]] && bien "$USUARIO está en docker" ||
    mal "$USUARIO no está en docker"
  # El UID 1000 es el de los contenedores (usuario node): deploy no debe coincidir con él.
  uid="$(id -u "$USUARIO")"
  [[ "$uid" =~ ^[0-9]+$ ]] && ((uid >= 2000)) && bien "$USUARIO tiene UID $uid (desde 2000)" ||
    mal "$USUARIO tiene UID $uid: se espera 2000 o más (el 1000 es el de los contenedores)"
else
  mal "No existe el usuario $USUARIO"
fi

# --- Firewall ---
if estado_ufw="$(ufw status verbose 2>/dev/null)"; then
  grep -q '^Status: active' <<<"$estado_ufw" && bien "UFW activo" || mal "UFW no está activo"
  grep -q 'deny (incoming)' <<<"$estado_ufw" && bien "UFW niega la entrada por defecto" ||
    mal "UFW no niega la entrada por defecto"
  # Reglas de entrada (ALLOW o LIMIT) con su protocolo: una regla sin /tcp abre también UDP.
  abiertos="$(awk '/ (ALLOW|LIMIT) IN / { print $1 }' <<<"$estado_ufw" | sort -u | tr '\n' ' ' |
    sed 's/ $//')"
  # El 80 y el 443 no van en UFW: los publica Docker por FORWARD (endurecer.sh, config_ufw).
  esperado="$PUERTO/tcp"
  [[ "$abiertos" == "$esperado" ]] && bien "UFW solo abre $esperado" ||
    mal "UFW abre: $abiertos (se espera $esperado; sin /tcp también abre UDP)"
else
  mal "No se pudo leer UFW (ufw status)"
fi

# --- fail2ban ---
fail2ban-client status sshd >/dev/null 2>&1 && bien "fail2ban vigila SSH" ||
  mal "fail2ban no tiene la cárcel sshd activa"

# --- Actualizaciones automáticas ---
grep -q '^APT::Periodic::Unattended-Upgrade "1";' <<<"$(apt-config dump 2>/dev/null)" &&
  systemctl is-enabled --quiet unattended-upgrades 2>/dev/null &&
  systemctl is-enabled --quiet apt-daily.timer 2>/dev/null &&
  systemctl is-enabled --quiet apt-daily-upgrade.timer 2>/dev/null &&
  bien "Actualizaciones de seguridad automáticas (servicio y timers)" ||
  mal "unattended-upgrades o sus timers (apt-daily, apt-daily-upgrade) no están activos"
[[ -f /var/run/reboot-required ]] && aviso "El sistema pide reiniciar (se hace solo a la hora fijada)"

# --- Reloj y kernel ---
[[ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" == yes ]] &&
  bien "Reloj sincronizado por NTP (el TOTP lo necesita)" || mal "El reloj no está sincronizado por NTP"
[[ "$(sysctl -n kernel.kptr_restrict 2>/dev/null)" == 2 &&
  "$(sysctl -n net.ipv4.conf.all.accept_redirects 2>/dev/null)" == 0 &&
  "$(sysctl -n fs.suid_dumpable 2>/dev/null)" == 0 ]] && bien "sysctl aplicado" ||
  mal "El sysctl de endurecer.sh no está aplicado (sysctl --system)"

# --- Docker ---
# ss no ve lo que publica Docker: sin userland-proxy, lo publica con reglas DNAT, sin un proceso
# que escuche. Por eso se revisan los contenedores y las reglas.
if ! command -v docker >/dev/null 2>&1; then
  mal "Docker no está instalado"
elif ! docker info >/dev/null 2>&1; then
  mal "Docker está instalado pero no responde: no se revisaron los contenedores"
else
  [[ "$(docker info --format '{{.LoggingDriver}}')" == local ]] &&
    bien "Docker guarda registros con tope (driver local)" ||
    mal "El driver de registros de Docker no es 'local'"
  [[ "$(docker info --format '{{.LiveRestoreEnabled}}')" == true ]] &&
    bien "Docker con live-restore" || mal "Docker sin live-restore"

  # Solo Caddy publica, y solo 80/tcp y 443/tcp. Cualquier IP que no sea de loopback cuenta
  # como afuera, también una IP concreta del VPS o una IPv6.
  publicados=0
  mapfile -t contenedores < <(docker ps -q)
  if ((${#contenedores[@]})); then
    while IFS=$'\t' read -r nombre red enlaces; do
      nombre="${nombre#/}"
      if [[ "$red" == host ]]; then
        mal "El contenedor $nombre usa la red del host (network_mode: host)"
        publicados=1
        continue
      fi
      externos=""
      for enlace in $enlaces; do # IP|puerto del host|puerto/protocolo del contenedor
        ip="${enlace%%|*}"
        resto="${enlace#*|}"
        case "$ip" in 127.* | ::1) continue ;; esac
        externos+="${ip:-*}:${resto%%|*}/${resto##*/} "
      done
      externos="${externos% }"
      [[ -n "$externos" ]] || continue
      solo_web=1
      for e in $externos; do [[ "$e" =~ :(80|443)/tcp$ ]] || solo_web=0; done
      if [[ "$nombre" == *caddy* ]] && ((solo_web)); then continue; fi
      mal "El contenedor $nombre publica hacia afuera: $externos"
      publicados=1
    done < <(docker inspect --format '{{.Name}}{{"\t"}}{{.HostConfig.NetworkMode}}{{"\t"}}{{range $p, $b := .NetworkSettings.Ports}}{{range $b}}{{.HostIp}}|{{.HostPort}}|{{$p}} {{end}}{{end}}' "${contenedores[@]}")
  fi
  ((publicados)) || bien "Solo Caddy publica puertos (80/tcp y 443/tcp)"

  # Reglas DNAT de Docker hacia puertos que no son 80 ni 443 (sin contar las de loopback).
  if reglas_nat="$(iptables -w -t nat -S DOCKER 2>/dev/null)"; then
    otros="$(grep -- '-j DNAT' <<<"$reglas_nat" | grep -v -- '-d 127\.' |
      grep -oE -- '--dport [0-9]+' | awk '{ print $2 }' | sort -un | grep -vxE '80|443' |
      tr '\n' ' ' | sed 's/ $//')"
    [[ -z "$otros" ]] && bien "Docker solo redirige el 80 y el 443 (iptables nat)" ||
      mal "Docker redirige desde afuera los puertos: $otros"
  else
    mal "No se pudo leer la cadena DOCKER de iptables (nat)"
  fi

  # Filtro de Cloudflare (endurecer.sh, ADR-030): los saltos desde DOCKER-USER y una cadena con
  # exactamente los rangos del archivo, en su orden, y el DROP al final.
  if [[ -s "$RANGOS" ]]; then
    todos="$(grep -v '^[[:space:]]*#' "$RANGOS" | tr -s ' \t' '\n\n' | grep . || true)"
    for familia in 4 6; do
      ipt=iptables
      patron='([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}'
      if ((familia == 6)); then
        ipt=ip6tables
        patron='[0-9a-fA-F:]+/[0-9]{1,3}'
        if ! "$ipt" -w -S DOCKER-USER >/dev/null 2>&1; then
          aviso "ip6tables no tiene DOCKER-USER (Docker sin IPv6): Docker no publica en IPv6"
          continue
        fi
      fi
      esperada="$( (grep -Ex "$patron" <<<"$todos" || true) |
        awk '{ print "-A INTEROFFICE-CLOUDFLARE -s " $0 " -j RETURN" }'
        echo "-A INTEROFFICE-CLOUDFLARE -j DROP")"
      saltos="$("$ipt" -w -S DOCKER-USER 2>/dev/null | grep -c -- '-j INTEROFFICE-CLOUDFLARE')"
      cadena="$("$ipt" -w -S INTEROFFICE-CLOUDFLARE 2>/dev/null | grep -- '^-A ')"
      if ((saltos < 2)) || [[ -z "$cadena" ]]; then
        mal "Falta el filtro de Cloudflare en DOCKER-USER ($ipt): systemctl status interoffice-filtro-cloudflare"
      elif [[ "$cadena" != "$esperada" ]]; then
        mal "El filtro de Cloudflare ($ipt) no coincide con $RANGOS: endurecer.sh rangos"
      else
        bien "Solo Cloudflare llega al 80 y al 443 ($ipt, DOCKER-USER)"
      fi
    done
  else
    mal "Falta $RANGOS: no se corrió endurecer.sh"
  fi
fi

# --- Lo que escucha en la red, sin contar localhost ---
extranos() {
  awk '{ print $4 }' | grep -vE '^(127\.|\[::1\]|::1)' | sed 's/.*://' | sort -un |
    grep -vxE "$1" | tr '\n' ' ' | sed 's/ $//'
}
# El 80 y el 443 tampoco: los publica Docker sin un proceso que escuche (userland-proxy apagado).
tcp="$(ss -H -tln 2>/dev/null | extranos "($PUERTO)")"
[[ -z "$tcp" ]] && bien "Nada más escucha en la red (TCP)" || mal "Escuchan en la red otros puertos TCP: $tcp"
# 68 y 546 son los clientes DHCP (IPv4 e IPv6) de la red del VPS.
udp="$(ss -H -uln 2>/dev/null | extranos "(68|546)")"
[[ -z "$udp" ]] && bien "Nada escucha en la red (UDP)" || mal "Escuchan en la red puertos UDP: $udp"

# --- Cloudflare Access delante del panel y de Uptime Kuma ---
# Sin sesión, Access responde con una redirección a <equipo>.cloudflareaccess.com. Un 403 es el
# filtro de Caddy: Access no está delante y nadie podría entrar. Un 2xx es lo grave.
for host in "${ACCESS[@]}"; do
  respuesta="$(curl -sS -o /dev/null --max-time 15 --proto =https -w '%{http_code} %{redirect_url}' \
    "https://$host/" 2>/dev/null)" || respuesta="000"
  codigo="${respuesta%% *}"
  destino="${respuesta#* }"
  [[ "$respuesta" == *" "* ]] || destino=""
  if [[ "$codigo" =~ ^30[1237]$ && "$destino" =~ ^https://[a-z0-9-]+\.cloudflareaccess\.com/ ]]; then
    bien "$host pide el ingreso de Cloudflare Access"
  elif [[ "$codigo" == 000 ]]; then
    aviso "No se pudo pedir https://$host/: revíselo desde otra máquina"
  elif [[ "$codigo" =~ ^2 ]]; then
    mal "$host responde $codigo sin Cloudflare Access"
  elif [[ "$codigo" == 403 ]]; then
    mal "$host responde 403: Cloudflare Access no está delante (lo rechaza Caddy)"
  else
    mal "$host responde $codigo${destino:+ hacia $destino}, no la redirección de Cloudflare Access"
  fi
done

echo
if ((FALLAS == 0)); then
  echo "✔ Todo en orden. Desde otra máquina: nmap -Pn -p- IP (solo $PUERTO abierto; 80 y 443"
  echo "  solo responden a Cloudflare)."
else
  echo "✘ $FALLAS punto(s) por corregir."
  exit 1
fi
