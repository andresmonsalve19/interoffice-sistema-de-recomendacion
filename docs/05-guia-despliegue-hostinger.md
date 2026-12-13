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
```bash
ssh root@IP
# 1. Usuario de despliegue
adduser deploy && usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/ && chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
# 2. Actualizaciones
apt update && apt -y upgrade && apt -y install ufw fail2ban unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
# 3. SSH: sin root, sin contraseña, puerto alternativo (ej. 2222)
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?Port .*/Port 2222/' /etc/ssh/sshd_config
# Ubuntu 24.04 puede usar ssh.socket: si el puerto no cambia, ajustar /etc/systemd/system/ssh.socket.d/ y reiniciar ssh.socket
# 4. Firewall
ufw default deny incoming && ufw default allow outgoing
ufw allow 2222/tcp && ufw allow 80/tcp && ufw allow 443/tcp
ufw enable
systemctl restart ssh   # PRUEBA en otra terminal: ssh -p 2222 deploy@IP antes de cerrar esta sesión
```
- Si la plantilla no trae Docker: instálalo con el repositorio oficial de Docker (`docker-ce`, `docker-compose-plugin`) y agrega `deploy` al grupo `docker`.
- Activa también el **firewall del panel de Hostinger** con las mismas reglas (doble capa).
- ⚠️ Docker publica puertos saltándose UFW: en el `docker-compose.yml` **solo Caddy** publica 80 y 443. Postgres y la API no publican puertos.
- Opcional: restringe 80 y 443 a los **rangos IP de Cloudflare**, para que nadie llegue al origen sin pasar por Cloudflare.

## 4. DNS y Cloudflare
1. Agrega el dominio a Cloudflare y cambia los **nameservers** en el registrador.
2. Registros `A` (proxy **naranja activado**):
   - `asesor.<dominio>` → IP del VPS
   - `<subdominio-admin-no-obvio>.<dominio>` → IP del VPS
3. SSL/TLS → modo **Full (strict)**. Caddy emite el certificado de origen (o se usa un *Origin Certificate* de Cloudflare).
4. **WAF**: reglas administradas gratis + regla de rate limit para `/api/identify` y `/api/otp/*`.
5. **Turnstile**: crea un sitio y guarda `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET`. Agrega al widget **los dos hosts**, el de la web y el del panel: la API verifica que el token venga del host de `WEB_ORIGEN` (identificación del cliente) o de `ADMIN_ORIGEN` (login del admin), y con uno solo el otro responde 403.
6. **Zero Trust → Access → Application** (self-hosted) para el subdominio del admin: política "Allow" para los correos del equipo, con un código de un solo uso por correo o SSO.
7. Registros de correo del proveedor (SPF, DKIM, DMARC).

## 5. Preparar el servidor para la app
```bash
ssh -p 2222 deploy@IP
sudo mkdir -p /opt/interoffice/{data/uploads,data/importaciones,backups} && sudo chown -R deploy:deploy /opt/interoffice
# Las imágenes y los Excel por importar los escribe el usuario `node` del contenedor (UID 1000), no `deploy`
sudo chown -R 1000:1000 /opt/interoffice/data/uploads /opt/interoffice/data/importaciones
sudo chmod 750 /opt/interoffice/data/importaciones
cd /opt/interoffice
# Copiar infra/docker-compose.yml e infra/Caddyfile (los copia el workflow o un git clone de solo-infra)
nano .env    # variables de producción (ver abajo)
chmod 600 .env
```
Variables (`.env`, **nunca en Git**). El repo tendrá un `infra/.env.example`:
```
NODE_ENV=production
DOMAIN_WEB=asesor.<dominio>
DOMAIN_ADMIN=<panel>.<dominio>
POSTGRES_USER=… POSTGRES_PASSWORD=<aleatoria 32+> POSTGRES_DB=interoffice
DATABASE_URL=postgresql://…@postgres:5432/interoffice
MASTER_KEY=<32 bytes base64: openssl rand -base64 32>      # cifra el TOTP del admin y las claves de IA
MASTER_KEY_VERSION=1                                         # súbala al rotar la clave
ADMIN_ORIGEN=https://<panel>.<dominio>                       # origen exacto del panel (CSRF, docs/03 §12)
IMAGENES_DIR=/data/uploads/imagenes                          # imágenes de los productos (volumen, ADR-008)
IMPORTACIONES_DIR=/data/importaciones                        # Excel por importar: API y worker-importaciones (ADR-009)
SESSION_SECRET=<openssl rand -base64 48>
TURNSTILE_SITE_KEY=… TURNSTILE_SECRET=…
EMAIL_PROVIDER=resend  EMAIL_API_KEY=…  EMAIL_FROM=cotizaciones@<dominio>
QUOTE_CC=comercial@interoffice.com.co                         # validar con Interoffice
SENTRY_DSN=…
GHCR_OWNER=<usuario u org GitHub>
```
> Las claves de IA **no** van aquí: se cargan cifradas desde el admin.

## 6. CI/CD con GitHub Actions
**Secrets del repositorio** (Settings → Secrets and variables → Actions):
- `VPS_HOST`, `VPS_PORT=2222`, `VPS_USER=deploy`
- `VPS_SSH_KEY`: llave privada de una llave **dedicada al despliegue**, cuya pública se agrega a `authorized_keys` de `deploy`
- `VPS_KNOWN_HOSTS`: salida de `ssh-keyscan -p 2222 IP`

**Workflow `deploy.yml`** (resumen):
1. `on: push: branches: [main]` (y `workflow_dispatch`).
2. Job **ci**: `pnpm install --frozen-lockfile` → lint → typecheck → test → build.
3. Job **build-push**: `docker/build-push-action` construye `web`, `admin`, `api` y `worker` y los publica en `ghcr.io/<owner>/interoffice-<app>:<sha>` y `:latest`.
4. Job **deploy** (environment `production`, con aprobación manual opcional), por SSH:
   ```bash
   cd /opt/interoffice
   echo $GHCR_TOKEN | docker login ghcr.io -u <owner> --password-stdin   # token de solo lectura de paquetes
   export TAG=<sha>
   docker compose pull
   docker compose run --rm api pnpm prisma migrate deploy
   docker compose up -d --remove-orphans
   docker image prune -f
   ```
5. **Verificación**: `curl -fsS https://asesor.<dominio>/api/health`. Si falla, se reinstala el `TAG` anterior (**rollback**).

## 7. Primer arranque
1. `docker compose up -d` → comprobar `docker compose ps` y los logs.
2. Migraciones: `docker compose run --rm api pnpm prisma migrate deploy`. La extensión `vector` la crea el superusuario de PostgreSQL antes (`infra/postgres/init/01-extensiones.sql`, al crear el volumen): no es *trusted*, así que en una base nueva o restaurada con un dueño sin superusuario, `CREATE EXTENSION vector` se corre a mano primero ([ADR-005](adr/005-embeddings-del-catalogo.md)).
   - **Embeddings** (hasta la fase 5): `OPENAI_API_KEY` va solo en el entorno del worker, con un `env_file` de permisos 600 o un secreto de Docker; nunca en el YAML de Compose ni en el contenedor de la API. Se calculan con `docker compose run --rm worker node dist/embeddings/cli.js productos`.
3. **Datos del piloto**: el seed ficticio (`pnpm db:semilla`) **no corre en el VPS**: solo acepta `NODE_ENV=development|test` y una base local. Cómo se cargan los datos del piloto (tarea 8.7) está por decidir con el usuario (ver [context/12](../context/12-pendientes-y-preguntas.md)).
4. Crear la **cuenta del admin** (un solo rol; es la única forma de crear cuentas): `docker compose exec api node dist/auth-admin/cli.js crear --correo … --nombre "…"`. Muestra una contraseña al azar **una sola vez**; en el primer ingreso se configura la app autenticadora y se reciben 10 códigos de recuperación. Si alguien pierde el celular y los códigos: `… cli.js restablecer --correo …` ([docs/03 §11](03-seguridad.md)).
5. Entrar al admin (pasando por Cloudflare Access), configurar el TOTP, cargar la **clave de IA**, el modelo por agente y el **tope de gasto**.
   - **Prompts iniciales:** `docker compose exec api node dist/ia/cli.js prompts-iniciales --activar` crea y activa la versión 1 de cada agente que no tenga ninguna ([ADR-018](adr/018-agentes-y-set-dorado.md)). Repetirlo no cambia nada.
   - **Evaluador** ([ADR-025](adr/025-evaluador-asincrono.md)): elegir en el panel el modelo del agente EVALUADOR (uno económico) y activar su prompt (lo hace el paso anterior); luego `EVALUADOR_ACTIVO=si` en el entorno de la API y reiniciarla. **No activarlo en producción mientras [context/12 B68](../context/12-pendientes-y-preguntas.md) siga abierta** (autorización de datos para esta finalidad y retención de resúmenes y motivos). Califica cada 5 minutos las conversaciones inactivas hace más de 30 minutos y su gasto entra en el tope. Para una pasada a mano: `docker compose exec api node dist/evaluador/cli.js --confirmar`.
   - **Set dorado** (opcional, gasta tokens): `docker compose exec api node dist/evaluacion/cli.js --concurrencia 4 --confirmar` corre los 62 casos con el modelo configurado y guarda el puntaje en `EvalRun`. En producción no corre sin `--confirmar`. Crea y borra sus propias sesiones de prueba; Ctrl+C corta y limpia.
   - **Optimizador** (opcional, gasta unas dos corridas del set dorado, [ADR-027](adr/027-optimizador.md)): elegir en el panel el modelo del agente OPTIMIZADOR (uno de gama alta) y luego `docker compose exec api node dist/optimizador/cli.js --confirmar` (fuera de una BD local la consola se niega sin `--confirmar` y muestra a qué BD apunta). Deja una propuesta PENDIENTE solo si el set dorado mejora; no activa nada. No corre si el gasto del mes pasó el 80 % del tope. `OPTIMIZADOR_COMENTARIOS` (por defecto `no`) decide si los comentarios de los 👎 van al proveedor: **dejarlo en `no` hasta que el aviso de privacidad cubra esa finalidad** (B70). Frecuencia por decidir ([context/12 B70](../context/12-pendientes-y-preguntas.md)).
   - **Memoria de casos** ([ADR-029](adr/029-memoria-de-casos.md)): los casos escritos a mano funcionan sin configurar nada. `MEMORIA_DESDE_CONVERSACION` (por defecto `no`) decide si el panel puede guardar una conversación como caso: **dejarla en `no` hasta que el aviso de privacidad cubra esa finalidad** ([context/12 B72](../context/12-pendientes-y-preguntas.md)).
6. Probar el flujo completo con un cliente ficticio de lista 1 y con uno de lista 2 al que se le pone tu correo.

## 8. Backups
- **Base de datos**: cron diario a las 2:00 → `pg_dump -Fc` → **restic** (cifrado) → B2 o R2. Retención: 7 diarios, 4 semanales y 6 mensuales.
- **Imágenes** (`/opt/interoffice/data/uploads`): el mismo restic.
- **El `.env` no va al backup.** Tiene la `MASTER_KEY` que descifra las claves de IA y los secretos TOTP (docs/03 §20): se guarda aparte, en el gestor de contraseñas de la empresa. Un backup robado sin el `.env` no deja leer las claves.
- **Excel por importar** (`/opt/interoffice/data/importaciones`): **no** va al backup. Son archivos de paso con datos personales que se borran al terminar cada importación (docs/03 §14).
- **.env**: copia cifrada fuera del servidor, en un gestor de contraseñas.
- **Prueba de restauración mensual** en un contenedor aparte (script `infra/scripts/restore-test.sh`).

## 9. Monitoreo
- **Uptime Kuma** (contenedor, detrás de Access) vigila `/api/health`, la web y el admin, con alertas por correo o Telegram.
- **Sentry** en web, admin, api y worker.
- Alertas de **gasto de IA** desde la app (50, 80 y 100% del tope).
- Uso de disco y RAM: `docker stats` o node-exporter (opcional).

## 10. Checklist de salida a producción
- [ ] SSH solo con llave, sin root, puerto alternativo; UFW y fail2ban activos.
- [ ] Solo Caddy publica puertos; Postgres no es accesible desde fuera (`nmap` desde otra máquina).
- [ ] Cloudflare en Full (strict), WAF y rate limit activos; el admin está detrás de Access.
- [ ] El origen no se puede saltar: solo acepta tráfico de Cloudflare (UFW con sus rangos o *authenticated origin pulls*) o Caddy valida el JWT de Access; Caddy enruta `/admin-api/*` solo en el host del panel y pone `request_body max_size` en la subida de imágenes (docs/03 §13).
- [ ] El servicio `api` del compose de producción con `read_only`, `tmpfs` en `/tmp`, `cap_drop: [ALL]` y `no-new-privileges`, como en `infra/compose.dev.yml` (docs/03 §13).
- [ ] Headers de seguridad en A+ (securityheaders.com) y TLS en A+ (SSL Labs).
- [ ] TOTP obligatorio funcionando y códigos de recuperación guardados.
- [ ] Backups ejecutándose y **una restauración probada**.
- [ ] Tope de gasto de IA configurado (también en el panel del proveedor).
- [ ] **El chat del cliente no se abre al público sin los guardarraíles de la 5.4** (el guardián y el filtro de precios y términos sobre el texto y las partes de herramientas del flujo, docs/03 §25).
- [ ] La API corre en **una sola instancia**: el candado de un turno por sesión vive en su memoria (ADR-018).
- [ ] Datos ficticios marcados; plan para borrarlos en la fase 9.
- [ ] Rollback probado al menos una vez.

## Fuentes consultadas
- Hostinger: despliegue de Node.js: https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/
- Hostinger docs: crear una app Node.js: https://docs.hostinger.com/node.js/creating-an-app
- Precios del VPS de Hostinger: https://www.hostinger.com/pricing/vps-hosting/1 · https://www.hostinger.com/vps-hosting.md
- Reseña de Docker en el VPS de Hostinger: https://hostadvice.com/hosting-company/hostinger-reviews/hostinger-docker-vps-review/
