# 05 · Guía de despliegue en Hostinger VPS KVM 2 (desde GitHub)

> Decisión del usuario: **Hostinger VPS KVM 2**. Esta guía se ejecuta en la **fase 8**; antes se usa el entorno local.
> Precios de referencia consultados en dic. 2026: KVM 2 ≈ **US$8,99/mes** en promoción de 24 meses, renovación ≈ **US$14,99/mes**; 2 vCPU, 8 GB RAM, 100 GB NVMe. **Verifica el precio vigente al comprar.**
> Nota: los planes de *hosting compartido* (Business o Cloud) de Hostinger permiten apps Node.js desde GitHub, pero **no** sirven para este proyecto: hace falta PostgreSQL con pgvector, un worker y Docker. Por eso se usa el VPS.

## 1. Requisitos (qué debes tener antes)
| # | Requisito | Quién | Costo aprox. |
|---|---|---|---|
| 1 | Cuenta Hostinger + **VPS KVM 2** (plantilla Ubuntu 24.04 LTS con Docker) | Usuario | ver arriba |
| 2 | **Dominio provisional** (puede comprarse en Hostinger, Cloudflare Registrar u otro) | Usuario | ~US$10–15/año según la extensión |
| 3 | Cuenta **Cloudflare** (plan Free): DNS, proxy, WAF, Turnstile y Access (gratis hasta 50 usuarios) | Usuario | US$0 |
| 4 | Repo **privado en GitHub** + GitHub Actions + GHCR | Usuario | US$0 en el plan Free (verificar los minutos de Actions) |
| 5 | Proveedor de correo transaccional (**Resend** o **Brevo**) con el dominio verificado (SPF, DKIM, DMARC) | Usuario | Plan gratis para empezar |
| 6 | Al menos **una clave de IA** (OpenAI, Anthropic o Google) con límite de gasto configurado en el proveedor | Usuario / Interoffice | Según el uso |
| 7 | Almacenamiento para backups: **Backblaze B2** o **Cloudflare R2** | Usuario | Centavos al mes para este volumen |
| 8 | Opcional: **Sentry** (plan gratis) | Usuario | US$0 |
| 9 | En tu PC: Git, cliente SSH y una llave `ed25519` | Usuario | — |

## 2. Crear el VPS
1. Hostinger → **VPS** → KVM 2 → plazo. Elige el **datacenter más cercano a Colombia** que ofrezca Hostinger (normalmente EE. UU. o Brasil; revisa las opciones al comprar).
2. Sistema operativo: **Ubuntu 24.04 LTS** (o la plantilla "Ubuntu + Docker").
3. Agrega tu **llave SSH pública** en el panel (hPanel → VPS → SSH keys). Define una contraseña root fuerte (luego se deshabilita).
4. Anota la **IP pública**.
5. En hPanel, activa los **snapshots y backups semanales** del VPS si el plan los incluye (son complementarios a los backups propios).

## 3. Endurecer el servidor (una vez)
Lo hace `infra/vps/endurecer.sh` (tarea 8.1, [ADR-030](adr/030-endurecimiento-del-vps.md)), en dos pasos para no quedarte por fuera. Copia la carpeta `infra/vps` completa: el script necesita `rangos-cloudflare` a su lado. Trabaja dentro de `tmux`, así un corte de la conexión no deja el script a medias.

```bash
# Desde tu PC: copiar la carpeta al VPS
scp -r infra/vps root@IP:/root/vps
ssh root@IP
tmux
# 1. Preparar (como root). Muestra la huella de cada llave que recibe `deploy` y pide confirmarlas;
#    después pide la contraseña de sudo de `deploy`: guárdala en el gestor de contraseñas.
bash /root/vps/endurecer.sh preparar --usuario deploy --puerto 2222
# 2. Sin cerrar esa sesión, en OTRA terminal:
ssh -o IdentitiesOnly=yes -i ~/.ssh/<tu llave> -p 2222 deploy@IP
sudo -v
sudo --preserve-env=SSH_CONNECTION bash /root/vps/endurecer.sh cerrar --usuario deploy --puerto 2222
# 3. Revisar el checklist
sudo bash /root/vps/verificar.sh --usuario deploy --puerto 2222
```

- **`preparar`** exige que root ya tenga una llave en `authorized_keys` (la del panel de Hostinger; se recomienda ed25519) y hace esto:
  - crea `deploy` con UID desde 2000 (el 1000 es el del usuario `node` de los contenedores), en `sudo` y en `docker`;
  - le copia las llaves de root sin las opciones del principio (`command=…`, que cloud-init pone para mostrar un aviso y cortar la sesión), sin borrar las que ya tenga;
  - deja SSH solo con llave en el 22 y en el 2222, con root solo por llave y sin reenvíos (`DisableForwarding`), en `/etc/ssh/sshd_config.d/00-interoffice.conf`, que gana sobre el de cloud-init;
  - valida la configuración con `sshd -t`: si no sirve, vuelve a la anterior. Luego reinicia `ssh.socket`;
  - activa UFW (2222 y 22 con `limit`; el 80 y el 443 no van en UFW: Docker los pasa por `FORWARD`, no por `INPUT`), fail2ban para SSH (bloqueos crecientes, con tope de un día) y las actualizaciones automáticas de seguridad, con reinicio a las 04:30 si una actualización de seguridad lo pide;
  - aplica el sysctl, deja la zona horaria America/Bogota con NTP (el TOTP del panel depende de la hora);
  - instala Docker del repositorio oficial si falta, después de comprobar la huella de su llave, y lo retiene con `apt-mark hold`. Lo deja con registros con tope, `live-restore`, `no-new-privileges` y sin `userland-proxy`, para que Caddy vea la IP real;
  - instala el filtro de Cloudflare (abajo) y crea las carpetas de `/opt/interoffice` (§5).
- **`cerrar`** solo corre como `deploy` con sudo, desde una sesión que entró por el puerto nuevo: es la prueba de que funciona.
  - Quita el 22 y el ingreso de root, y deja `AllowUsers deploy`.
  - Antes de tocar UFW comprueba con `sshd -T` que ningún otro archivo de `/etc/ssh` deje el 22 u otro usuario. Si lo hay, vuelve a la configuración anterior y no cambia nada más.
  - Borra toda regla de UFW del 22 o del perfil OpenSSH, también las que traiga la plantilla.
  - Avisa si hay bloques `Match`, que pueden encender las contraseñas para un usuario.
  - Reinicia SSH siempre, por si un intento anterior se cortó.
  - Después, `preparar` se niega a correr (volvería a abrir el 22).
- Repetir cualquiera de los dos no cambia lo que ya está bien, y solo reinicia un servicio si su configuración cambió (salvo SSH en `cerrar`).
- **Filtro de Cloudflare.** Docker publica el 80 y el 443 con reglas propias que van antes que las de UFW, así que UFW no puede limitarlos. El script pone el filtro en la cadena `DOCKER-USER`, que Docker sí respeta: solo los rangos de `infra/vps/rangos-cloudflare` llegan a esos puertos.
  - Lo aplica el servicio `interoffice-filtro-cloudflare`, cada vez que arranca Docker. Entre el arranque de Docker y el del servicio, y mientras el servicio rehace la cadena, hay unos milisegundos sin filtro; Caddy rechaza igual lo que no venga de Cloudflare.
  - El script rechaza rangos de más de /8 en IPv4 o de /16 en IPv6 (un `0.0.0.0/0` abriría el sitio a todo internet).
  - El mismo archivo lo usa Caddy (`trusted_proxies` y el rechazo de lo que no venga de Cloudflare).
  - Los rangos se revisan cada tres meses en cloudflare.com/ips. Si cambian, se actualiza el archivo en el repo, se copia la carpeta y se corre `sudo bash /root/vps/endurecer.sh rangos`. Después se despliega Caddy.
- **`verificar.sh`** solo lee y sale con 1 si algo falla. Revisa:
  - SSH tal como lo aplica `sshd -T`, también para root y `deploy` con `-C` (los bloques `Match`), y que SSH se haya reiniciado después del último cambio;
  - el usuario, UFW con el protocolo de cada regla (una regla sin `/tcp` abre también UDP), fail2ban, las actualizaciones y sus timers, NTP y el sysctl;
  - que Docker responda y que solo Caddy publique puertos, y solo 80/tcp y 443/tcp, en cualquier IP: `ss` no ve lo que publica Docker, así que revisa los contenedores y las reglas DNAT;
  - que el filtro de Cloudflare esté en `DOCKER-USER` (también en `ip6tables`, si Docker tiene IPv6) con exactamente los rangos de `/etc/interoffice/rangos-cloudflare`;
  - que nada más escuche en la red, en TCP y en UDP, tampoco en el 80 ni en el 443 (Docker los publica sin un proceso que escuche), y que `deploy` tenga UID 2000 o más;
  - con `--access <host>` (se repite por host, cuando ya hay despliegue): que el panel y Uptime Kuma, pedidos sin sesión, respondan con la redirección a `<equipo>.cloudflareaccess.com`. Un 2xx, un 403 de Caddy (Access no está delante) u otra redirección son fallas.
- Las pruebas corren sin VPS: simulación, funciones probadas una por una y comandos de mentira. La CI también las corre, con `shellcheck`.
  - En Linux: `docker run --rm -v "$PWD/infra/vps:/vps:ro" node:24-bookworm-slim bash /vps/probar.sh`.
  - En Git Bash: `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/vps:/vps:ro" node:24-bookworm-slim bash /vps/probar.sh`.
- Si algo sale mal, la sesión de root sigue abierta y el panel de Hostinger tiene una consola web.
- Activa también el **firewall del panel de Hostinger** (hPanel → VPS → Seguridad → Firewall, doble capa). Bota todo lo que no tenga una regla, así que, encima del «Drop» final, agrega «Accept, TCP, Any» para el **22** (mientras no corras `cerrar`), el **2222**, el **443** y el **80**. Después de `cerrar`, quita el 22. A diferencia de UFW, aquí sí van el 443 y el 80: sin ellos, Cloudflare responde **522** aunque todo esté sano en el servidor. El origen «Any» basta, porque el filtro `INTEROFFICE-CLOUDFLARE` de este paso solo deja pasar a Cloudflare.
- ⚠️ En el `docker-compose.yml` **solo Caddy** publica puertos, y solo el 80 y el 443 en TCP. Postgres y la API no publican puertos.
- ⚠️ Con el filtro, Let's Encrypt no llega al origen por HTTP-01. Caddy usa el certificado de origen de Cloudflare (o DNS-01).
- Sin reenvíos: no hay túneles SSH hacia Postgres. Para consultar la BD: `interoffice-compose exec postgres psql …` (§7).
- **Actualizar Docker** (retenido), en una ventana de mantenimiento: `sudo apt-mark unhold docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin`, `sudo apt-get install --only-upgrade` de esos paquetes, `sudo apt-mark hold` otra vez y `verificar.sh`.
- `ufw limit` corta una IP que abre más de 6 conexiones en 30 segundos. El despliegue usa una sola sesión SSH (§6).

## 4. DNS y Cloudflare
1. Agrega el dominio a Cloudflare y cambia los **nameservers** en el registrador.
2. Registros `A` (proxy **naranja activado**):
   - `asesor.<dominio>` → IP del VPS
   - `<subdominio-admin-no-obvio>.<dominio>` → IP del VPS
   - `<subdominio-monitoreo-no-obvio>.<dominio>` → IP del VPS (Uptime Kuma, §9)
3. SSL/TLS → modo **Full (strict)** con un **Origin Certificate** de Cloudflare para los tres hosts (§5). Let's Encrypt no llega al origen por el filtro de §3. En **Edge Certificates**: activar **Always Use HTTPS** (Caddy no redirige: `auto_https disable_redirects`) y poner **Minimum TLS Version** en 1.2 (ASVS 12.1.1, [docs/09](09-checklist-asvs-l2.md)). El HSTS lo manda Caddy (`max-age=31536000; includeSubDomains`, sin `preload`): no activar el HSTS de Cloudflare encima. **Ojo:** `includeSubDomains` obliga HTTPS en todos los subdominios del dominio donde se publique; si es el dominio raíz de la empresa y algún subdominio sigue sin HTTPS, avisar antes (context/12 B78).
4. **WAF**: reglas administradas gratis + regla de rate limit para `/api/cliente/identificar`, `/api/cliente/registro` y `/api/cliente/codigo/*` (la API tiene sus propios límites, docs/03 §15). **Bot Fight Mode** puede responder con un desafío a la revisión de salud de la CI (§6): se tolera, pero conviene una regla que deje pasar `/api/health`.
5. **Turnstile**: crea un sitio y guarda `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET`. Agrega al widget **los dos hosts**, el de la web y el del panel: la API verifica que el token venga del host de `WEB_ORIGEN` (identificación del cliente) o de `ADMIN_ORIGEN` (login del admin), y con uno solo el otro responde 403.
6. **Zero Trust → Access → Application** (self-hosted) para el subdominio del admin, **el host completo, sin rutas**: política "Allow" para los correos del equipo, con un código de un solo uso por correo o SSO. Anota dos datos para el `.env` (§5), que no son secretos: el **dominio del equipo**, `<nombre-del-equipo>.cloudflareaccess.com` con el nombre del equipo de Cloudflare One, va en `ACCESS_EQUIPO`, y la **etiqueta AUD** de la aplicación (Zero Trust → Access controls → Applications → Edit → Additional settings → «Application Audience (AUD) Tag») va en `ACCESS_AUD`. La API rechaza toda solicitud a `/admin-api` sin un JWT de Access válido para esa aplicación ([ADR-032](adr/032-cloudflare-access-y-origin-pulls.md)).
7. Otra **Application** igual para el subdominio de monitoreo (Uptime Kuma, §9), también el host completo, con su propia política "Allow" para quien vaya a ver los monitores. Es **otra aplicación, con otra AUD**: anótala en `ACCESS_AUD_MONITOREO` (obligatoria; la API no arranca si es la misma de `ACCESS_AUD`). Antes de cada solicitud a Kuma, Caddy le pregunta a la API, que valida el JWT con esa AUD: un ingreso al panel no abre Kuma, ni al revés.
8. Registros de correo del proveedor (SPF, DKIM, DMARC).

## 5. Preparar el servidor para la app
Todo como `deploy`, en `/opt/interoffice` (la creó `endurecer.sh`, §3). Nada de esto va en Git.

```bash
ssh -p 2222 deploy@IP
cd /opt/interoffice
# Desde tu PC, antes: scp -P 2222 infra/.env.example infra/scripts/{crear-secretos,desplegar,compose}.sh deploy@IP:/tmp/
install -m 600 /tmp/.env.example .env && nano .env      # sin secretos: hosts, correo, usuarios de la BD
bash /tmp/crear-secretos.sh                                # crea secretos/ (700) con un archivo por secreto
sudo install -o root -g root -m 755 /tmp/desplegar.sh /usr/local/bin/interoffice-desplegar
sudo install -o root -g root -m 755 /tmp/compose.sh /usr/local/bin/interoffice-compose
```

- **`.env`** ([`infra/.env.example`](../infra/.env.example)) solo lleva lo que no es secreto: `GHCR_OWNER` (en minúsculas), `DOMINIO_WEB`, `DOMINIO_ADMIN`, `DOMINIO_MONITOREO`, `MODO_TLS=origen`, `CORREO_REMITENTE`, `CORREO_RESPUESTAS` si las respuestas a las cotizaciones no deben ir a comercial (piloto), `TURNSTILE_SITE_KEY`, `ACCESS_EQUIPO` y `ACCESS_AUD` (§4, paso 6), `ACCESS_AUD_MONITOREO` (§4, paso 7), `SENTRY_DSN` si se usa (§9), `KUMA_PUSH_RETENCION` cuando exista el monitor (§9, paso 5), los usuarios de la BD (dueño y aplicación, distintos), `MASTER_KEY_VERSION` y las tres banderas en `no` (§7).
- **Secretos** (`crear-secretos.sh`): genera las claves de PostgreSQL, las dos `DATABASE_URL` y la `MASTER_KEY`; pide sin mostrarlos el secreto de Turnstile, la `SMTP_URL` del proveedor de correo (`smtps://usuario:clave@host:465`) y, opcionales, la clave de OpenAI de los embeddings y la clave de la API de Brevo para el cupo del correo del tablero ([ADR-043](adr/043-datos-del-tablero.md)). Al crear la de Brevo, dele los permisos más acotados que Brevo permita (solo leer la cuenta, si existe la opción) y limítela a la IP del VPS en las IP autorizadas de Brevo. Si se omite, queda la marca `ninguna` en `secretos/brevo_api_key` y el worker no lee el cupo. Para ponerla después: `rm secretos/brevo_api_key`, `bash crear-secretos.sh` y desplegar otra vez. Quedan en `secretos/` con modo 444 dentro de una carpeta 700; los contenedores los leen como secretos de Docker (`/run/secrets/…` y variables `*_FILE`), así que no salen en `docker inspect`. Nunca sobrescribe uno que exista: para cambiarlo se borra el archivo y se vuelve a correr.
- **Gasto real de la IA** ([ADR-046](adr/046-gasto-real-de-los-proveedores.md), [ADR-047](adr/047-conexion-del-gasto-real-desde-el-panel.md), opcional): no lleva nada en el servidor.
  - `desplegar.sh` crea solo, la primera vez, la clave del rol `interoffice_costos` (`costos_db_clave` y `database_url_costos`) y el par de llaves con que el panel cifra las credenciales (`costos_llave_privada` y `costos_llave_publica`). Nunca las pisa.
  - Las claves de cada proveedor se pegan en el panel: «Gasto de la IA» → «Conectar los proveedores» → «Conectar». Cada proveedor trae su guía paso a paso.
  - Las claves de administrador de OpenAI y Anthropic pueden manejar la organización, no solo leer costos. Al crearlas, use los permisos más acotados o la restricción por IP que ofrezca la consola, rótelas cada 90 días y active las alertas de la auditoría de cada organización.
  - Para revocar una: «Desconectar» en el panel y revocarla en la consola del proveedor.
  - Si se borra `costos_llave_privada`, el siguiente despliegue crea otra y hay que pegar de nuevo las claves.
- ⚠️ **Al subir a la 0.23:** el compose nuevo monta secretos nuevos (`database_url_costos`, `costos_llave_privada` y `costos_llave_publica`) que crea `desplegar.sh`, y `interoffice-desplegar` no se actualiza solo. **Antes** de publicar la versión, copie al VPS el `desplegar.sh` nuevo y corra `sudo install -o root -g root -m 755 /tmp/desplegar.sh /usr/local/bin/interoffice-desplegar`. Si no, el despliegue falla y vuelve solo a la versión anterior. El VPS necesita `openssl`, que Ubuntu trae.
- ⚠️ **Al subir a la 0.21:** el compose nuevo monta el secreto `brevo_api_key`, y `interoffice-desplegar` no se actualiza solo (no viaja con la imagen). **Antes** de publicar la versión, copie al VPS el `crear-secretos.sh` y el `desplegar.sh` nuevos y corra `bash /tmp/crear-secretos.sh` (pegue la clave de Brevo o presione Enter) y `sudo install -o root -g root -m 755 /tmp/desplegar.sh /usr/local/bin/interoffice-desplegar`. Si no, el despliegue falla y vuelve solo a la versión anterior.
- ⚠️ **`secretos/master_key`** descifra los TOTP del admin y las claves de IA: se guarda también en el gestor de contraseñas de la empresa (§8).
- **Certificado de origen** de Cloudflare (SSL/TLS → Origin Server), para los tres hosts (o `*.<dominio>`). Caddy corre con el UID 10080:
  ```bash
  sudo install -d -o 10080 -g 10080 -m 500 /opt/interoffice/certs
  sudo install -o 10080 -g 10080 -m 400 origen.pem origen.key /opt/interoffice/certs/
  ```
  `origen.key` es secreta: después de instalarla, guárdala en el gestor de contraseñas o bórrala del PC (si se pierde, se emite otro certificado de origen). `origen.pem` es público.
- **Authenticated Origin Pulls por zona** (8.2, [ADR-032](adr/032-cloudflare-access-y-origin-pulls.md)): Cloudflare se presenta ante Caddy con un certificado de cliente de esta zona, firmado por una CA que solo existe para esto. Sin él Caddy no hace el saludo TLS, y si falta `aop-ca.pem` no arranca. El certificado global de Cloudflare no sirve: es el mismo para todas las zonas, así que no distingue esta de la de otro cliente. En tu PC, no en el VPS, en una terminal de Linux, macOS o WSL. En Git Bash de Windows, corre antes `export MSYS_NO_PATHCONV=1` (si no, Git Bash convierte `-subj "/CN=…"` en una ruta de Windows y openssl falla):
  ```bash
  # Una CA (10 años) que solo firma hojas, y un certificado de cliente (825 días) firmado por ella
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=Interoffice AOP CA $(date +%Y-%m)" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout aop-ca.key -out aop-ca.pem
  openssl req -newkey rsa:2048 -nodes -subj "/CN=cloudflare-aop" -keyout aop-cliente.key -out aop-cliente.csr
  printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\n' > aop-cliente.ext
  openssl x509 -req -in aop-cliente.csr -CA aop-ca.pem -CAkey aop-ca.key -CAcreateserial -days 825 \
    -extfile aop-cliente.ext -out aop-cliente.pem
  openssl verify -purpose sslclient -CAfile aop-ca.pem aop-cliente.pem   # aop-cliente.pem: OK
  rm aop-ca.key aop-cliente.csr aop-cliente.ext aop-ca.srl   # la CA no firma nada más
  ```
  1. Sube a Cloudflare el certificado **hoja** con su llave (`aop-cliente.pem` y `aop-cliente.key`), no la CA, con el endpoint «Upload a zone-level client certificate» de la API de Cloudflare (si se sube la CA, responde `missing leaf certificate`). Hace falta un token de la API temporal (Profile → API Tokens → *Zone policy* solo con *SSL and Certificates: Edit* en la zona, 7 días) y el Zone ID (Overview de la zona, sección API). Desde Windows PowerShell 5.1, en la carpeta donde quedaron los archivos (si los generaste en WSL, `\\wsl$\<distro>\…`), lee los archivos con `[IO.File]::ReadAllText` y no con `Get-Content`: `ConvertTo-Json` agrega las propiedades del archivo y Cloudflare responde 400.
     ```powershell
     $zona = Read-Host "Zone ID"
     $s = Read-Host "Token" -AsSecureString
     $token = [System.Net.NetworkCredential]::new('', $s).Password
     $cuerpo = @{ certificate = [IO.File]::ReadAllText("$PWD\aop-cliente.pem"); private_key = [IO.File]::ReadAllText("$PWD\aop-cliente.key") } | ConvertTo-Json
     $r = $null
     try { $r = Invoke-RestMethod -Method Post -Uri "https://api.cloudflare.com/client/v4/zones/$zona/origin_tls_client_auth" -Headers @{ Authorization = "Bearer $token" } -ContentType "application/json" -Body $cuerpo } catch { $_.ErrorDetails.Message }
     $r.result | Select-Object id, status, expires_on   # pending_deployment y luego active
     Remove-Variable token, s, cuerpo
     ```
     Después borra `aop-cliente.key` (solo Cloudflare la necesita) y el token de la API.
  2. Activa Authenticated Origin Pulls **de zona** (no el global): página **Origin Server** → pestaña **Authenticated Origin Pulls** → sección **Zone-level** en **On**, o el endpoint «Set Enablement for Zone». Exige el modo SSL/TLS Full o más alto. Mientras el origen no pida el certificado, activarlo no cambia nada. **Los dos hosts** (`DOMINIO_WEB` y `DOMINIO_ADMIN`) tienen que estar en una zona con esto activo: si están en zonas distintas, sube el certificado y actívalo en las dos.
  3. Instala solo el certificado de la CA en el VPS y despliega (o vuelve a desplegar el mismo tag) para que Caddy lo cargue. Desde ese momento Caddy lo exige: si el paso 2 no quedó bien, el sitio deja de responder.
     ```bash
     sudo install -o 10080 -g 10080 -m 400 aop-ca.pem /opt/interoffice/certs/
     ```
  4. Guarda `aop-ca.pem` y `aop-cliente.pem` (son públicos) fuera del repo, en una carpeta de tu PC (la misma donde guardes `origen.pem`; ahí van solo los `.pem`), con una copia en el gestor de contraseñas o en una nube privada. Sirven para saber qué CA está instalada y cuándo vence la hoja; si se pierden no pasa nada (la CA también está en el VPS y Cloudflare muestra la hoja). Ninguna llave se guarda: ni la de la CA ni la de la hoja.
  5. **Renovar** (antes de que venzan los 825 días) se hace con una CA nueva, sin cortar el sitio:
     1. Repite los comandos de arriba en otra carpeta: CA y hoja nuevas.
     2. Junta las dos CA en el VPS y despliega: `cat aop-ca.pem nueva/aop-ca.pem > ambas.pem` e instálalo como `/opt/interoffice/certs/aop-ca.pem`. Caddy acepta hojas de cualquiera de las dos.
     3. Sube la hoja nueva a Cloudflare, espera a que quede activa y borra la vieja.
     4. Instala solo la CA nueva como `aop-ca.pem` y despliega otra vez.
  6. **Si se filtra** la llave de una hoja (o la de una CA que no se borró), haz el paso 5 de inmediato: quien la tenga puede presentarse como Cloudflare ante el origen y saltarse el WAF (el panel sigue pidiendo el JWT de Access). Con el paso 5.4 la CA vieja deja de valer.
- **Llave pública de cosign** (§6): `install -m 644 cosign.pub /opt/interoffice/cosign.pub`.
- **Registro de imágenes**: un PAT clásico de GitHub solo con `read:packages`, con vencimiento: `docker login ghcr.io -u <usuario>` y pegarlo cuando lo pida (queda en `~deploy/.docker/config.json`). Al vencer, se repite. Mejor si es de una **cuenta de máquina** con acceso de solo lectura al repositorio que de la cuenta dueña: un PAT clásico con `read:packages` lee todos los paquetes a los que llega su cuenta.
- **Llave de la CI**: una llave ed25519 nueva, solo para desplegar. Su pública va en `~deploy/.ssh/authorized_keys` con el comando forzado, así no abre una terminal ni corre otra cosa:
  ```
  restrict,command="/usr/local/bin/interoffice-desplegar" ssh-ed25519 AAAA… ci-despliegue
  ```
  La privada va al secreto `VPS_SSH_KEY` de GitHub y no se guarda en ningún otro lado.
- Las claves de IA **no** van en el servidor: se cargan cifradas desde el admin.

## 6. CI/CD con GitHub Actions
Desplegar es **crear un tag `vX.Y.Z` en `main`** (con la autorización del usuario, [docs/08 §5](08-flujo-git-y-versionado.md)). Se puede repetir a mano desde Actions → Despliegue, eligiendo el tag; desde una rama no corre. Detalle y razones en [ADR-031](adr/031-despliegue-a-produccion.md).

**Lo que configura el usuario en GitHub.** El repositorio es privado y de una cuenta personal con el plan Free (context/12 C5). En ese plan GitHub no ofrece entornos (*Environments*) ni rulesets en repositorios privados, así que todo va en **Settings → Secrets and variables → Actions**, como secretos y variables **del repositorio**:
- Secretos `COSIGN_PRIVATE_KEY` y `COSIGN_PASSWORD`: el par se crea una vez en tu PC con cosign (`cosign generate-key-pair`, con una contraseña larga del gestor). La pública `cosign.pub` va al VPS (§5) y puede ir al repo; la privada y la contraseña solo a GitHub y al gestor de contraseñas.
- Secretos `VPS_HOST`, `VPS_SSH_KEY` (la privada de la llave de la CI, §5) y `VPS_KNOWN_HOSTS` (salida de `ssh-keyscan -p 2222 IP`, comparada con la huella que muestra la consola de Hostinger). `VPS_HOST` tiene que ser exactamente el nombre o la IP que se usó en `ssh-keyscan`; si no, ssh no encuentra el host conocido y el despliegue falla.
- Variables `VPS_PUERTO=2222` y `DOMINIO_WEB`.
- **Riesgo aceptado (plan Free):** un secreto del repositorio lo puede leer cualquier flujo que corra en el repo, y cualquiera con permiso de escritura puede crear un tag `v*`. Quien escriba en el repo podría firmar y desplegar su propia imagen. Por eso **nadie más debe tener permiso de escritura** y la cuenta dueña lleva segundo factor. Los forks y Dependabot no reciben estos secretos mientras siga apagada «Send secrets and variables to workflows from fork pull requests» (Settings → Actions → General), que es como viene. En un repo privado de una cuenta personal solo los colaboradores pueden hacer fork, y la casilla «Allow forking» solo aparece en organizaciones. En el PC, el hook `pre-push` bloquea empujar un tag `v*` sin `INTEROFFICE_ALLOW_MAIN=1` (docs/08 §4). Si se suma otra persona con escritura, pasar a GitHub Pro (US$4 al mes) o a una organización Team y volver al entorno `produccion` solo para tags `v*` y al ruleset de tags (ADR-031).

**Workflow [`deploy.yml`](../.github/workflows/deploy.yml):**
1. **comprobar**: el commit del tag tiene que estar en `main` y la CI (`ci.yml`) tiene que haber pasado en ese mismo commit; si sigue corriendo, espera hasta 30 minutos.
2. **construir** (una por imagen: api, worker, web, admin, migraciones y `despliegue`, que trae el compose, el Caddyfile y los scripts de PostgreSQL): construye sin caché, con SBOM y procedencia, y sube `ghcr.io/<dueño>/interoffice-<app>:<sha>`.
3. **revisar**: Trivy (fijado por digest), en un job que solo puede leer paquetes, frena la versión si hay vulnerabilidades altas o críticas con arreglo.
4. **desplegar** (el único job que lee los secretos): firma los 6 digests con cosign, con la llave propia, sin el registro público (el repositorio es privado y el registro mostraría su nombre) y con la app y el commit como anotaciones, y corre por SSH `desplegar <sha>`.
5. En el VPS, `interoffice-desplegar` ([`infra/scripts/desplegar.sh`](../infra/scripts/desplegar.sh)), en su propia sesión (si se corta el SSH, termina igual):
   - toma un candado (un despliegue a la vez) y, por cada imagen, **verifica la firma con `cosign.pub`** (app y commit incluidos) y trae justo el digest firmado; si una falla, no sigue;
   - saca los archivos de la imagen `despliegue` a `versiones/<sha>/` y escribe `despliegue.env` con los seis digests; el Caddyfile y los scripts de PostgreSQL quedan en `archivos/<nombre>-<huella>`;
   - revisa que el compose no pida privilegios y que Caddy y PostgreSQL vayan por digest, y los trae;
   - corre las **migraciones** (`migrate deploy`), luego `up -d --wait` y, al rato, mira que nada se esté reiniciando; si algo no queda sano, vuelve a la versión que estaba, verificando otra vez sus firmas;
   - mueve los enlaces `actual` y `anterior` y guarda las últimas 5 versiones (carpetas e imágenes).
6. **Verificación**: `/api/health` por Cloudflare, con reintentos. Si falla, la CI pide `revertir`. Si Cloudflare responde con un desafío (`cf-mitigated`, Bot Fight Mode), queda un aviso y no se revierte: el VPS ya revisó los contenedores.

- Las migraciones corren antes del arranque y **no se deshacen** al revertir: cada migración debe dejar funcionando la versión anterior (agregar antes de quitar).
- Quien robe la llave de la CI o el PAT no puede levantar nada que la CI no haya firmado; sí volver a desplegar una versión firmada más vieja.
- Desde el VPS: `interoffice-desplegar estado`, `interoffice-desplegar revertir` o `interoffice-desplegar desplegar <sha>` (también sirve para volver a crear los contenedores tras cambiar el `.env`). Resumen de cada despliegue en `/opt/interoffice/despliegues.log` y la salida completa en `/opt/interoffice/registros/` (las últimas 20).
- Si la CI se cayó a mitad de un despliegue, `interoffice-desplegar estado` y la última bitácora de `registros/` dicen cómo terminó.
- Pruebas sin VPS (también en la CI, con `shellcheck`): `docker run --rm -v "$PWD/infra/scripts:/s:ro" node:24-bookworm-slim bash /s/probar-despliegue.sh`.

## 7. Primer arranque
Los comandos manuales usan `interoffice-compose` (`docker compose` sobre la versión `actual`, con el `.env`, su `despliegue.env` y los rangos). `up`, `down`, `pull`, `build`, `rm` y `create` no van por ahí: para eso está `interoffice-desplegar`.

1. Crear el primer tag (§6), con la autorización del usuario para `main`. Revisar `interoffice-desplegar estado` y `interoffice-compose logs --tail 100`.
   - El primer `up` crea la BD: la extensión `vector` y los roles salen de `postgres/init/` (dueño para las migraciones y uno sin privilegios para la app). La extensión no es *trusted*: en una base restaurada con un dueño sin superusuario, `CREATE EXTENSION vector` se corre a mano primero ([ADR-005](adr/005-embeddings-del-catalogo.md)).
2. **Datos del piloto** (tarea 8.7, [context/12 C7](../context/12-pendientes-y-preguntas.md)): el usuario decidió probar con los datos ficticios, todos marcados `esPrueba`. El seed (`pnpm db:semilla`) **no corre en el VPS**, porque solo acepta `NODE_ENV=development|test` y una base local. Por eso el paquete se arma en el equipo de desarrollo y se sube:
   - En el equipo, desde el **mismo tag que está desplegado** (`git checkout vX.Y.Z`; con otro esquema la carga falla sin cambiar nada): `bash scripts/db/datos-piloto.sh` deja en `datos-piloto/` el archivo `datos-piloto.sql` y el archivo `imagenes-piloto.tar` (corre el seed en un PostgreSQL desechable de Docker).
   - Subirlos: `scp -P 2222 datos-piloto/datos-piloto.sql datos-piloto/imagenes-piloto.tar deploy@<IP>:`.
   - En el VPS, desde la carpeta del usuario: `interoffice-compose exec -T postgres sh -c 'psql -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < datos-piloto.sql` y `interoffice-compose exec -T api sh -c 'mkdir -p /data/uploads/imagenes && tar -xf - --no-same-owner -C /data/uploads/imagenes' < imagenes-piloto.tar`.
   - El SQL va en una sola transacción y **se niega si la BD ya tiene catálogo o clientes ficticios**: sin cambiar nada, dice «La BD ya tiene catálogo o clientes ficticios». Los clientes reales (no `esPrueba`: registrados en la web, creados en el panel o por Excel) se quedan. Si alguno tiene el mismo documento que uno ficticio, la carga falla entera con un error de valor duplicado: cambia ese documento ficticio en `context/data`, vuelve a armar el SQL y anota el caso en context/12, porque un documento inventado resultó ser de una persona real. Las listas 1 y 2 no van en el archivo: las crea la migración `listas_base` ([ADR-008](adr/008-crud-del-admin-e-imagenes.md)).
   - Antes de cargar los datos reales hay que quitar los ficticios (tarea 9.2 del plan) y dejar en blanco la vigencia «ABRIL 2026» que el paquete les puso a las listas 1 y 2 (queda en la auditoría).
3. **Embeddings**: `interoffice-compose --profile herramientas run --rm embeddings productos`. Usa `secretos/openai_api_key`, que solo ve ese contenedor. Se corren después de cargar los productos, y otra vez cuando cambie el catálogo.
4. Crear la **cuenta del admin** (un solo rol; es la única forma de crear cuentas): `interoffice-compose exec api node dist/auth-admin/cli.js crear --correo … --nombre "…"`. Muestra una contraseña al azar **una sola vez**; en el primer ingreso se configura la app autenticadora, la persona pone **su propia contraseña** (la de la consola deja de servir) y se reciben 10 códigos de recuperación. Si alguien pierde el celular y los códigos: `… cli.js restablecer --correo …`. Para cerrar sesiones sin tocar la cuenta (un equipo perdido o una sospecha): `… cli.js cerrar-sesiones --correo …` cierra las de esa persona y `… cli.js cerrar-sesiones --todas --confirmar` cierra todas las del panel y las de los clientes ([docs/03 §11 y §41](03-seguridad.md)). Cambiar o activar una contraseña consulta `api.pwnedpasswords.com` (solo sale el prefijo del hash): si el VPS no tiene salida a ese host, el cambio responde 503.
5. Entrar al admin (pasando por Cloudflare Access), configurar el TOTP, cargar la **clave de IA**, el modelo por agente y el **tope de gasto**.
   - **El modelo por agente no trae valor por defecto**: sin él, el chat responde «El servicio no está disponible». Hay que guardarlo al menos en ASESOR, REPUESTOS y COTIZADOR (IA → agente → Modelo); en el piloto: OpenAI `gpt-5.4-mini`, temperatura 0,3, tope de 4 000 tokens en el ASESOR y 3 000 en los otros ([context/12 B79](../context/12-pendientes-y-preguntas.md)).
   - **Prompts iniciales:** `interoffice-compose exec api node dist/ia/cli.js prompts-iniciales --activar` crea y activa la versión 1 de cada agente que no tenga ninguna ([ADR-018](adr/018-agentes-y-set-dorado.md)). Repetirlo no cambia nada.
   - **Evaluador** ([ADR-025](adr/025-evaluador-asincrono.md)): elegir en el panel el modelo del agente EVALUADOR (uno económico) y activar su prompt (lo hace el paso anterior); luego encenderlo en el panel (Configuración → Inteligencia artificial). `EVALUADOR_ACTIVO` en el `.env` solo dice si arranca encendido (`si`) o apagado (vacío o `no`); lo que se guarde en el panel manda ([ADR-051](adr/051-asesores-textos-legales-y-listas.md)). **No activarlo en producción mientras [context/12 B68](../context/12-pendientes-y-preguntas.md) siga abierta** (autorización de datos para esta finalidad y retención de resúmenes y motivos). Califica cada 5 minutos las conversaciones inactivas hace más de 30 minutos y su gasto entra en el tope. Para una pasada a mano: `interoffice-compose exec api node dist/evaluador/cli.js --confirmar`.
   - **Set dorado** (opcional, gasta tokens): `interoffice-compose exec api node dist/evaluacion/cli.js --concurrencia 4 --confirmar` corre los 62 casos con el modelo configurado y guarda el puntaje en `EvalRun`. En producción no corre sin `--confirmar`. Crea y borra sus propias sesiones de prueba; Ctrl+C corta y limpia.
   - **Optimizador** (opcional, gasta unas dos corridas del set dorado, [ADR-027](adr/027-optimizador.md)): elegir en el panel el modelo del agente OPTIMIZADOR (uno de gama alta) y luego `interoffice-compose exec api node dist/optimizador/cli.js --confirmar` (fuera de una BD local la consola se niega sin `--confirmar` y muestra a qué BD apunta). Deja una propuesta PENDIENTE solo si el set dorado mejora; no activa nada. No corre si el gasto del mes pasó el 80 % del tope. El interruptor de Configuración (de partida, `OPTIMIZADOR_COMENTARIOS`) decide si los comentarios de los 👎 van al proveedor: **dejarlo apagado hasta que el aviso de privacidad cubra esa finalidad** (B70). Frecuencia por decidir ([context/12 B70](../context/12-pendientes-y-preguntas.md)).
   - **Memoria de casos** ([ADR-029](adr/029-memoria-de-casos.md)): los casos escritos a mano funcionan sin configurar nada. El interruptor de Configuración (de partida, `MEMORIA_DESDE_CONVERSACION`) decide si el panel puede guardar una conversación como caso: **dejarlo apagado hasta que el aviso de privacidad cubra esa finalidad** ([context/12 B72](../context/12-pendientes-y-preguntas.md)).
6. Probar el flujo completo con un cliente ficticio de lista 1 y con uno de lista 2 al que se le pone tu correo.
7. Consultar la BD (sin túneles SSH, §3): `interoffice-compose exec postgres psql -U <POSTGRES_USER> <POSTGRES_DB>`.

## 8. Backups
Los hace `infra/vps/respaldos.sh` (tarea 8.4, [ADR-033](adr/033-respaldos-y-prueba-de-restauracion.md)), que se instala como `interoffice-respaldos` y corre como root con dos timers de systemd:

- **Todos los días a las 2:00:** `pg_dump -Fc` de la BD (con el esquema de pg-boss) → **restic** (cifrado en el VPS) → B2 o R2. Van también las imágenes (`/opt/interoffice/data/uploads`), el `.env` (sin secretos), `cosign.pub` y un manifiesto con las migraciones y las filas por tabla. Después aplica la retención (7 diarios, 4 semanales y 6 mensuales) y revisa el repositorio; los domingos lee además el 10 % de los datos.
- **El día 1 de cada mes a las 3:30, la prueba de restauración:** baja el último backup, lo carga en una BD desechable sin red y compara las migraciones, las tablas y las imágenes con el manifiesto.
- **La carpeta `secretos/` no va al backup.** Tiene la `MASTER_KEY` que descifra las claves de IA y los secretos TOTP (docs/03 §20): se guarda aparte, en el gestor de contraseñas de la empresa, con la llave privada de cosign. Un backup robado sin ella no deja leer las claves.
- **Excel por importar** (`/opt/interoffice/data/importaciones`): **no** va al backup. Son archivos de paso con datos personales que se borran al terminar cada importación (docs/03 §14). Tampoco `certs/`: los certificados se vuelven a emitir.
- **La contraseña de restic** tampoco está en el backup. Sin ella no se lee ninguno: va en el gestor de contraseñas.
- Los snapshots de Hostinger (§2) son un complemento: quedan en el mismo proveedor que el VPS.

**Instalar (una vez, después del primer despliegue, §7).** Antes, crea el bucket **privado** en B2 o R2 y una llave de aplicación que solo pueda usar ese bucket ([context/12 B76](../context/12-pendientes-y-preguntas.md)). El repositorio se escribe así:
- B2: `s3:https://s3.<región>.backblazeb2.com/<bucket>` (la región sale del endpoint del bucket, por ejemplo `us-west-004`);
- R2: `s3:https://<ID de la cuenta>.r2.cloudflarestorage.com/<bucket>`.

```bash
# Desde tu PC: scp -P 2222 -r infra/vps deploy@IP:vps   (a la carpeta de deploy, no a /tmp, que todos pueden escribir)
sudo bash ~/vps/respaldos.sh instalar     # pide el repositorio y la llave (la secreta no se ve)
sudo systemctl start interoffice-respaldo.service             # el primer backup, sin esperar a las 2:00
sudo systemctl start interoffice-prueba-restauracion.service  # y la primera prueba de restauración
sudo interoffice-respaldos estado
```

`instalar` instala restic de Ubuntu, crea el repositorio y activa los timers. Si `/etc/interoffice/respaldos/clave` no existe, genera la contraseña y avisa: **guárdala ese mismo día en el gestor de contraseñas**. Para copiarla, `sudo cat /etc/interoffice/respaldos/clave` y después borra la pantalla y su historial (`clear` y, dentro de tmux, `tmux clear-history`). Si el repositorio ya existía, no genera nada y pide poner su contraseña del gestor (ver «Restaurar»). Se puede repetir sin perder nada.

La prueba restaura el último backup en el disco del VPS y lo carga en una BD aparte: pide libres 3 veces el tamaño del backup más 5 GB, en `/var/lib/interoffice-respaldos` y en `/var/lib/docker`. Si no hay, falla sin restaurar nada. Si el respaldo y la prueba arrancan juntos (por ejemplo, después de un apagado), la prueba espera al respaldo. Un fallo pasajero se reintenta cada 15 minutos, hasta 3 veces en 12 horas.

**Revisar.** `sudo interoffice-respaldos estado` muestra los backups, el último éxito y la última falla del respaldo y de la prueba, y avisa con ⚠ si la última corrida falló. El detalle está en `journalctl -u interoffice-respaldo -u interoffice-prueba-restauracion`. Revisarlo cada semana hasta que el monitoreo de la 8.5 avise solo; la prueba mensual la revisa la persona que se defina en B76.

**Restaurar en producción.** Es a mano: nunca lo hace un timer. Trabaja dentro de `tmux`. Los secretos se pegan con `read -s`, que no los muestra ni los deja en el historial.

1. **Si el VPS se perdió**, prepara uno nuevo (§2 y §3) y copia `infra/vps` como en «Instalar». Todavía no despliegues: primero hay que leer el `.env` del backup.
   - Pon la contraseña de restic del gestor y corre `instalar` con el mismo repositorio y la misma llave. Luego apaga los timers hasta terminar, para no respaldar ni probar una BD a medio restaurar:
     ```bash
     sudo install -d -m 700 /etc/interoffice/respaldos
     IFS= read -rs k && printf '%s' "$k" | sudo sh -c 'umask 277; cat > /etc/interoffice/respaldos/clave'; unset k
     sudo bash ~/vps/respaldos.sh instalar
     sudo systemctl disable --now interoffice-respaldo.timer interoffice-prueba-restauracion.timer
     ```
   - Extrae el backup (paso 2) y copia al `.env` nuevo (§5) estos valores del `.env` restaurado: `POSTGRES_USER`, `POSTGRES_DB`, `APP_DB_USER` y `MASTER_KEY_VERSION`. Si cambian, el volcado no carga (sus dueños y permisos llevan esos roles) o la `MASTER_KEY` no abre los TOTP ni las claves de IA.
   - Antes de `crear-secretos.sh`, pon la `MASTER_KEY` del gestor (el script no toca un secreto que ya existe). **Como `deploy`, sin `sudo`**: `crear-secretos.sh` revisa que la carpeta sea de `deploy`.
     ```bash
     install -d -m 700 /opt/interoffice/secretos
     IFS= read -rs k && (umask 333; printf '%s' "$k" > /opt/interoffice/secretos/master_key); unset k   # 444, como los demás
     ```
   - Sigue con §5 y despliega un commit que tenga todas las migraciones del backup (el mismo que corría o uno más nuevo), para que la BD y los roles existan.

   **Si el VPS sigue**, apaga los timers mientras dura la restauración: `sudo systemctl stop interoffice-respaldo.timer interoffice-prueba-restauracion.timer`.
2. Extrae el backup en una carpeta vacía fuera de `/opt/interoffice`. Para otra instantánea que no sea la última, `sudo interoffice-respaldos estado` muestra sus id:
   ```bash
   sudo interoffice-respaldos restaurar /root/restaurado        # o: restaurar /root/restaurado <id>
   sudo cat /root/restaurado/var/lib/interoffice-respaldos/manifiesto.txt
   ```
3. Detén lo que escribe en la BD: `interoffice-compose stop api worker worker-importaciones web admin`.
4. Compara las migraciones del backup con las de la BD actual. Las del backup tienen que estar todas en la actual; si el backup tiene alguna que la actual no tiene, el código desplegado es más viejo que el backup: despliega primero uno más nuevo.
   ```bash
   sudo grep '^migracion ' /root/restaurado/var/lib/interoffice-respaldos/manifiesto.txt | cut -d' ' -f2 > /tmp/del-backup
   interoffice-compose exec -T postgres psql -U <POSTGRES_USER> -d <POSTGRES_DB> -At -c \
     "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1" > /tmp/actuales
   comm -23 <(sort /tmp/del-backup) <(sort /tmp/actuales)    # debe salir vacío
   ```
5. Carga el volcado en una BD nueva, al lado de la actual, y cámbialas de nombre. No se usa `pg_restore --clean` sobre la actual: si el código trae migraciones más nuevas que el backup, sus tablas no están en el volcado y el restore falla o las deja huérfanas. La BD actual queda como `<POSTGRES_DB>_antes` hasta el paso 9, así que hace falta espacio para las dos. Los permisos sobre la base no van en el volcado y se vuelven a dar (los de `infra/postgres/init/02-roles.sh`). Si la carga falla, la BD nueva queda a medias y la actual no se toca: bórrala con `dropdb` y revisa el error.
   ```bash
   interoffice-compose exec -T postgres createdb -U <POSTGRES_USER> -O <POSTGRES_USER> <POSTGRES_DB>_restaurada
   sudo cat /root/restaurado/var/lib/interoffice-respaldos/bd.dump |
     interoffice-compose exec -T postgres pg_restore -U <POSTGRES_USER> -d <POSTGRES_DB>_restaurada \
       --single-transaction --exit-on-error
   interoffice-compose exec -T postgres psql -U <POSTGRES_USER> -d postgres -v ON_ERROR_STOP=1 <<'SQL'
   ALTER DATABASE "<POSTGRES_DB>" RENAME TO "<POSTGRES_DB>_antes";
   ALTER DATABASE "<POSTGRES_DB>_restaurada" RENAME TO "<POSTGRES_DB>";
   REVOKE ALL ON DATABASE "<POSTGRES_DB>" FROM PUBLIC;
   GRANT CONNECT, TEMPORARY ON DATABASE "<POSTGRES_DB>" TO "<APP_DB_USER>";
   SQL
   ```
   Los permisos del rol del gasto real (`interoffice_costos`, ADR-047) los vuelve a dar el siguiente despliegue: hasta entonces `worker-costos` no entra. En un VPS nuevo, `secretos/` no viene en el backup: el despliegue crea otra llave y hay que pegar de nuevo las claves de los proveedores en el panel.
6. Reemplaza las imágenes; no las mezcles con las actuales. Antes revisa que lo restaurado solo tenga archivos y carpetas: un enlace simbólico o un dispositivo ahí es señal de un backup alterado (no sigas y trátalo como un incidente).
   ```bash
   sudo find /root/restaurado/opt/interoffice/data/uploads ! -type f ! -type d    # debe salir vacío
   sudo mv /opt/interoffice/data/uploads /opt/interoffice/data/uploads.antes-$(date +%F)
   sudo install -d -o 1000 -g 1000 -m 750 /opt/interoffice/data/uploads
   sudo cp -a /root/restaurado/opt/interoffice/data/uploads/. /opt/interoffice/data/uploads/
   sudo chown -R 1000:1000 /opt/interoffice/data/uploads    # los contenedores de la app usan el UID 1000
   ```
7. Antes de levantar la app, lo que el backup trae de antes de la instantánea:
   - **Sesiones:** ciérralas todas, para que nadie siga con una sesión que la instantánea revivió.
     ```bash
     interoffice-compose exec -T postgres psql -U <POSTGRES_USER> -d <POSTGRES_DB> -v ON_ERROR_STOP=1 -c \
       'UPDATE "AdminSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL' -c \
       'UPDATE "ClientSession" SET "revokedAt" = now() WHERE "revokedAt" IS NULL'
     ```
   - **Trabajos pendientes de pg-boss:** el worker los correría al arrancar. Revisa cuáles hay con `SELECT name, state, count(*) FROM pgboss.job WHERE state IN ('created','retry','active') GROUP BY 1,2`. Si hay correos de cotización que ya salieron después de la instantánea, se enviarían otra vez: cancélalos (`state = 'cancelled'`) antes de seguir.
   - **Lo que pasó después de la instantánea**, si la BD anterior existe: en `<POSTGRES_DB>_antes`, `SELECT "createdAt", accion, entidad, "entidadId" FROM "AuditLog" WHERE "createdAt" > '<fecha de la instantánea>' AND (accion LIKE 'admin.%' OR accion LIKE 'clave_ia.%' OR accion IN ('cliente.suprimido', 'conversacion.anonimizada')) ORDER BY 1`. Repite desde el panel las supresiones de clientes y las anonimizaciones (el backup las revirtió), los cambios de clave de IA y las cuentas de admin creadas o restablecidas. Una contraseña o un TOTP cambiados volvieron a los de antes: restablece esas cuentas (`interoffice-compose exec api node dist/auth-admin/cli.js restablecer --correo …`, §7). Si la BD anterior se perdió con el VPS, no hay ese registro (B76): restablece todas las cuentas de admin.
   - **Si la restauración es por un compromiso**, además rota la `MASTER_KEY` (docs/03 §20), las claves de IA, la contraseña de restic y la llave del bucket, y restablece todos los TOTP.
8. Vuelve a desplegar el commit actual: `interoffice-desplegar desplegar <sha>` corre las migraciones que falten y levanta todo. Revisa `interoffice-compose logs --tail 100 api`, entra al panel y abre el catálogo.
9. Cuando todo funcione:
   - borra lo restaurado, que tiene datos personales: `sudo rm -rf /root/restaurado /tmp/del-backup /tmp/actuales`;
   - borra la BD y las imágenes anteriores: `interoffice-compose exec -T postgres dropdb -U <POSTGRES_USER> <POSTGRES_DB>_antes` y `sudo rm -rf /opt/interoffice/data/uploads.antes-*`;
   - vuelve a activar los timers: `sudo systemctl enable --now interoffice-respaldo.timer interoffice-prueba-restauracion.timer`, y corre un respaldo a mano.

## 9. Monitoreo
Decisiones en [ADR-034](adr/034-monitoreo.md); lo que falta decidir, en [context/12 B77](../context/12-pendientes-y-preguntas.md).

**Uptime Kuma** corre en el compose y se abre en `https://<DOMINIO_MONITOREO>`, detrás de la aplicación de Access del §4 (paso 7). `DOMINIO_MONITOREO` y `ACCESS_AUD_MONITOREO` son obligatorios. Si Kuma no arranca, el despliegue avisa y sigue: la web y el panel no dependen de él (`interoffice-compose logs kuma` dice por qué).

1. **Apenas se despliega, entra y crea la cuenta.** Hasta entonces, el primero que llegue la crea: Access deja entrar solo al equipo, pero no lo dejes para después. Si Kuma pregunta por la base de datos, elige SQLite (la imagen *slim* no trae MariaDB). Usa una contraseña larga del gestor de contraseñas y activa el segundo factor en Settings → Security.
2. **Monitores HTTP** por las URL públicas, así revisan lo mismo que ve un cliente (Cloudflare incluido):
   - `https://<DOMINIO_WEB>/api/health`: la API y la BD;
   - `https://<DOMINIO_WEB>/`: la web;
   - `https://<DOMINIO_ADMIN>/`: el panel. Sin pasar por Access, Cloudflare responde con una redirección a su ingreso: en el monitor pon **Max. Redirects = 0** y acepta los códigos `300-399`. Un 5xx o un error de conexión lo marca caído.
3. **Si Cloudflare bloquea a Kuma** (WAF o Bot Fight Mode responden con un desafío a la IP del VPS), mira en los eventos de seguridad de Cloudflare qué lo bloqueó y agrega una excepción lo más angosta posible: solo la IP del VPS, solo `GET`, solo esas tres URL, y que salte solo lo que bloqueó, nunca el WAF completo ni el rate limit. En Settings → Reverse Proxy, Kuma está detrás de Caddy: activa *Trust Proxy* para que vea la IP real en su registro.
4. **Monitor *push* de los respaldos:** crea uno de tipo Push con un intervalo de unas 26 h (93600 s), para que un día sin respaldo lo marque caído. Copia la URL que muestra y en el VPS corre `sudo interoffice-respaldos aviso`: pide la URL sin mostrarla, guarda solo la ficha y manda un aviso de prueba. Desde ahí, cada respaldo y cada prueba de restauración avisan `up` o `down` con el motivo; un backup incompleto también avisa `down`. `sudo interoffice-respaldos estado` dice si está configurado.
   - Una prueba de restauración fallida deja el monitor en `down` hasta que otra prueba pase, y el timer solo corre el día 1 de cada mes. Después de corregir la causa, córrela a mano: `sudo systemctl start interoffice-prueba-restauracion.service`.
5. **Monitor *push* del borrado de las conversaciones** (ADR-037): el worker borra cada noche, a las 3:30, las conversaciones de más de 90 días, y al terminar avisa `up` con cuántas borró (también si no había ninguna) o `down` con el tipo del error.
   - Crea otro monitor de tipo Push, «Borrado de conversaciones», con un intervalo de unas 26 h (93600 s). Copia la URL que muestra.
   - En el VPS, ábrela en el `.env` (`sudo nano /opt/interoffice/.env`) y pégala en `KUMA_PUSH_RETENCION=` (la URL completa o solo la ficha). Como el DSN de Sentry, solo deja marcar ese monitor; el worker no la escribe en los logs.
   - Vuelve a desplegar el commit actual: `interoffice-desplegar desplegar <sha>`. Si la URL quedó mal pegada, el worker arranca igual con el aviso apagado y lo dice: `interoffice-compose logs worker | grep KUMA_PUSH_RETENCION`. Corrígela y despliega otra vez.
   - El aviso va del worker a Caddy por la red interna `aviso-kuma`, y Caddy lo pasa a Kuma: no pasa por Cloudflare y el worker solo puede marcar monitores *push*. Con *Trust Proxy* activo (paso 3), Kuma ve la IP del worker. El primero llega la noche siguiente; mientras tanto el monitor sale pendiente.
   - Vacía, el aviso queda apagado y el borrado sigue igual.
6. **Notificaciones:** en Settings → Notifications, el canal que se decida en B77 (correo por SMTP, Telegram u otro), y asígnalo a todos los monitores. Manda una prueba.
7. **La configuración de Kuma no va en el backup** (vive en el volumen `kuma-datos`). Anota los monitores en el gestor de contraseñas o en esta guía: si se pierde el VPS, se vuelven a crear a mano, y luego se corre otra vez `interoffice-respaldos aviso` con la nueva URL y se cambian `KUMA_PUSH_RETENCION`, `KUMA_PUSH_CORREOS` y `KUMA_PUSH_IA` en el `.env`.
8. Kuma está en el mismo VPS: si el VPS se cae, no avisa. El chequeo desde afuera queda en B77.
9. **Tema del panel** (desde la 0.25, [ADR-049](adr/049-kuma-con-el-tema-del-panel-y-dos-monitores.md)). Llega solo con el despliegue: no hay que instalar nada.
   - En Kuma, Ajustes → Apariencia, elige **«Claro»**, **«Oscuro»** o **«Automático»**: el tema tiene las dos versiones. Ese ajuste se guarda en cada navegador.
   - Si Kuma se sigue viendo verde claro, recarga la página sin caché (Ctrl + F5).
10. **Monitores «Chat con la IA» y «Envío de cotizaciones»** ([ADR-049](adr/049-kuma-con-el-tema-del-panel-y-dos-monitores.md)). Cada 5 minutos la API revisa que el asesor pueda responder (el worker se lo pasa a Kuma), y el worker revisa que el correo responda y que no haya cotizaciones atascadas.
   - Crea dos monitores de tipo **Push**: «Chat con la IA» y «Envío de cotizaciones», cada uno con un intervalo de **600 segundos**. Así, una revisión que se pierda no lo marca caído.
   - Copia la URL de push de cada uno.
   - En el VPS, ábrelas en el `.env` (`sudo nano /opt/interoffice/.env`) y pégalas en `KUMA_PUSH_IA=` (la del chat) y `KUMA_PUSH_CORREOS=` (la del correo). Va la URL completa o solo la ficha.
   - Vuelve a desplegar el commit actual: `interoffice-desplegar desplegar <sha>`.
   - Si una quedó mal pegada, el monitor queda apagado y el log lo dice:
     - `interoffice-compose logs worker | grep KUMA_PUSH`.
   - Cuando un monitor cae, Kuma muestra el motivo en el detalle del monitor. Por ejemplo: «OpenAI rechazó la clave», «La IA está detenida: se alcanzó el tope de gasto del mes» o «2 cotizaciones esperan su correo hace más de 60 minutos».
   - «Chat con la IA» arriba quiere decir que la clave sirve, no que la cuenta del proveedor tenga saldo.
11. **Página de estado «Estado del asesor»** (la pantalla «Monitoreo del servicio» del diseño). La ve solo el equipo, detrás de Access.
   - Ponles a los monitores los nombres del diseño:
     - «Sitio del asesor» (la web);
     - «Panel de administración»;
     - «Respaldo de la base de datos» (el Push de los respaldos).
     
     Los demás pueden quedar como están: el de `/api/health` y el del borrado de conversaciones.
   - En «Páginas de estado» → «Nueva página de estado», ponle de nombre «Estado del asesor» y de slug `estado`.
   - En la edición de la página:
     - **Descripción:** «Revisión automática cada pocos minutos».
     - **Texto del pie:** «Comercializadora Interoffice S.A.S. · Barranquilla».
     - **Tema:** «Claro».
     - Apaga «Mostrar Potenciado Por».
   - Agrega dos grupos:
     - «Para los clientes»: «Sitio del asesor», «Chat con la IA» y «Envío de cotizaciones»;
     - «Internos»: «Panel de administración», «Respaldo de la base de datos» y, si quieres, los otros dos.
   - Guarda. El logo de Interoffice sale solo: no hace falta subirlo.
   - Las barras son de las últimas revisiones y el porcentaje es de 24 horas. Kuma no tiene la vista de 90 días del diseño; el detalle de cada monitor da 30 días y 1 año.

**Sentry** (opcional, plan gratis) recibe los errores de la API y el worker, sin datos personales: el tipo, el código y la pila (archivo, función y línea), nunca el mensaje. Cada proceso manda como máximo 30 eventos por hora y 100 por día, y el mismo error una vez cada 10 minutos.

1. Crea en Sentry una organización y un proyecto de Node.js. Copia el DSN del proyecto (Settings → Client Keys).
2. Ponlo en el `.env` como `SENTRY_DSN=https://…` y vuelve a desplegar el commit actual: `interoffice-desplegar desplegar <sha>`. Vacío lo deja apagado.
3. Para cruzar un evento con el log, busca su etiqueta `solicitud` en `interoffice-compose logs api`. La *release* es el commit desplegado.
4. En Sentry, configura a quién le llegan las alertas de un error nuevo (B77). La web y el panel no reportan a Sentry.

**Alertas del gasto de la IA.** Las manda el worker por correo a todos los admins activos, en copia oculta, sin configurar nada más que el presupuesto del panel (tablero de gasto): cada umbral de alerta que el admin configuró avisa una vez al mes por tope (si se cambia el tope, vuelven a avisar contra el nuevo), y el tope (100 %) avisa siempre, porque ahí la IA se detiene o pasa al modelo económico. Si pasa al económico, también avisa al llegar a 2 veces el tope, donde se detiene. El correo dice cuál de las dos cosas pasa. Si el correo falla, sale en la siguiente vuelta (cada 10 minutos).

**Disco y RAM:** `docker stats`, `df -h` y `free -h` (B77).

## 10. Checklist de salida a producción
- [ ] SSH solo con llave, sin root, puerto alternativo; UFW y fail2ban activos: `sudo bash verificar.sh` sin fallas (§3).
- [ ] Solo Caddy publica puertos; Postgres no es accesible desde fuera (`nmap` desde otra máquina).
- [ ] Cloudflare en Full (strict), WAF y rate limit activos; el admin está detrás de Access.
- [ ] El origen no se puede saltar: solo acepta tráfico de Cloudflare (filtro en `DOCKER-USER` con los rangos de Cloudflare, de `endurecer.sh`, y *authenticated origin pulls* por zona activado en Cloudflare, §5) y la API valida el JWT de Access con `ACCESS_EQUIPO` y `ACCESS_AUD` (8.2, ADR-032): sin pasar por Access, `/admin-api/auth/sesion` responde 403. Desde Internet no se puede probar (Cloudflare pide el ingreso antes), así que se prueba en el VPS: `interoffice-compose exec caddy wget -S -O- http://api:4000/admin-api/auth/sesion` debe responder `403 Forbidden`, y `openssl s_client -connect 127.0.0.1:443 -servername <DOMINIO_WEB> </dev/null` debe terminar con la alerta `certificate required` (y lo mismo con `<DOMINIO_ADMIN>`); Caddy enruta `/admin-api/*` solo en el host del panel y pone `request_body max_size` en la subida de imágenes (docs/03 §13).
- [x] Todos los servicios del compose de producción con `read_only`, `tmpfs`, `cap_drop: [ALL]`, `no-new-privileges`, sin root y con límites de memoria; secretos como archivos (docs/03 §8).
- [ ] La CI firma las imágenes y el VPS las verifica: un despliegue con una imagen sin firmar falla (ADR-031).
- [ ] GitHub en el plan Free (§6): solo el dueño tiene permiso de escritura y su cuenta tiene segundo factor; los secretos y variables del despliegue están en el repositorio; en Settings → Actions → General sigue apagada «Send secrets and variables to workflows from fork pull requests» (y «Allow forking» en Settings → General, si la opción existe; en un repo personal solo los colaboradores pueden hacer fork); ningún cambio en `.github/workflows/` se empuja sin la revisión del usuario (docs/03 §8); el hook `pre-push` bloquea los tags `v*` sin `INTEROFFICE_ALLOW_MAIN=1`.
- [ ] Headers de seguridad en A+ (securityheaders.com) y TLS en A+ (SSL Labs).
- [ ] TOTP obligatorio funcionando y códigos de recuperación guardados.
- [ ] Backups ejecutándose y **una restauración probada** (§8): `sudo interoffice-respaldos estado` muestra un backup de las últimas 24 h y una prueba de restauración correcta, sin avisos ⚠, la contraseña de restic y la `MASTER_KEY` están en el gestor de contraseñas y la restauración a mano se ensayó al menos una vez en un VPS de prueba.
- [ ] Tope de gasto de IA configurado (también en el panel del proveedor) y los umbrales de alerta en el panel; las alertas llegan por correo a los admins (§9).
- [ ] Access delante del panel y de Kuma: `sudo bash verificar.sh --access <DOMINIO_ADMIN> --access <DOMINIO_MONITOREO>` ve en los dos la redirección 302 a `<equipo>.cloudflareaccess.com`, y en el VPS `interoffice-compose exec caddy wget -S -O- http://api:4000/interno/access/monitoreo` responde `403 Forbidden`.
- [ ] Uptime Kuma (§9): la cuenta creada con segundo factor, los monitores de la web, `/api/health` y el panel en verde, el *push* de los respaldos configurado (`sudo interoffice-respaldos estado` lo dice), el del borrado de las conversaciones en verde después de la primera noche y una notificación de prueba recibida.
- [ ] Si se usa Sentry, `SENTRY_DSN` en el `.env`, y al primer evento que llegue se revisa que no traiga el mensaje ni datos personales.
- [ ] **El chat del cliente no se abre al público sin los guardarraíles de la 5.4** (el guardián y el filtro de precios y términos sobre el texto y las partes de herramientas del flujo, docs/03 §25).
- [ ] La API corre en **una sola instancia**: el candado de un turno por sesión vive en su memoria (ADR-018).
- [ ] Datos ficticios marcados; plan para borrarlos en la fase 9.
- [ ] Rollback probado al menos una vez.

## Fuentes consultadas
- Cloudflare: validar el JWT de Access: https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
- Cloudflare: Authenticated Origin Pulls por zona: https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/zone-level/
- Hostinger: despliegue de Node.js: https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/
- Hostinger docs: crear una app Node.js: https://docs.hostinger.com/node.js/creating-an-app
- Precios del VPS de Hostinger: https://www.hostinger.com/pricing/vps-hosting/1 · https://www.hostinger.com/vps-hosting.md
- Reseña de Docker en el VPS de Hostinger: https://hostadvice.com/hosting-company/hostinger-reviews/hostinger-docker-vps-review/
