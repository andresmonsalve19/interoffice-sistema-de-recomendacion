# ADR-030: Endurecimiento del VPS

- **Estado:** Propuesta
- **Fecha:** 2026-12-13
- **Relacionado:** [docs/05 §3](../05-guia-despliegue-hostinger.md), [docs/03 §6](../03-seguridad.md), [context/12 B73](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.1 pide endurecer el VPS de Hostinger (Ubuntu 24.04 LTS, KVM 2) antes de desplegar: SSH sin root y solo con llave, firewall, fail2ban, actualizaciones automáticas, reloj y Docker. Todavía no existe el VPS (tarea 1.5), así que el trabajo tiene que quedar en scripts que se puedan probar sin él.

Hay cinco riesgos:

- **Quedarse por fuera.** Si se apagan el puerto 22 o las contraseñas antes de probar el ingreso nuevo, la única salida es la consola web de Hostinger.
- **Docker se salta UFW.** Las reglas con las que Docker publica puertos van antes que las de UFW. Un `ports:` de más en el compose deja Postgres abierto aunque UFW diga que no, y limitar el 80 y el 443 a Cloudflare con UFW no sirve.
- **La configuración en disco no es la que corre.** OpenSSH acumula `Port` y `AllowUsers` de todos los archivos, y un bloque `Match` puede encender las contraseñas para un usuario. Además, el archivo puede cambiar sin que sshd se reinicie.
- **Pertenecer al grupo `docker` equivale a ser root.** Quien tenga la llave de `deploy` (incluida la CI) controla el servidor.
- **Un script a medias.** Un corte de la conexión o un fallo a mitad de camino puede dejar el servidor entre dos estados.

## Decisión

1. **Dos pasos.** `infra/vps/endurecer.sh preparar` corre como root y deja el servidor listo, con SSH en el 22 y en el puerto nuevo. `cerrar` solo corre como `deploy` con sudo, desde una sesión que entró por el puerto nuevo, y entonces quita el 22 y el ingreso de root. Después, `preparar` se niega a correr. Repetir un paso no cambia lo que ya está bien.
2. **SSH comprobado tal como corre.** La configuración va en `/etc/ssh/sshd_config.d/00-interoffice.conf`, que gana sobre la de cloud-init. Se valida con `sshd -t` y, en `cerrar`, con `sshd -T`: si algún otro archivo deja el 22 u otro usuario, se vuelve a la configuración anterior antes de tocar UFW. `cerrar` reinicia SSH siempre. `verificar.sh` revisa la configuración con `sshd -T -C` para root y para `deploy` (los bloques `Match`) y que SSH se haya reiniciado después del último cambio.
3. **Filtro de Cloudflare en `DOCKER-USER`.** Un servicio systemd (`interoffice-filtro-cloudflare`, ligado a `docker.service`) crea una cadena con los rangos de `infra/vps/rangos-cloudflare`. Las conexiones que Docker redirige al 80 y al 443 pasan por ella, filtradas por el puerto original de la conexión. El mismo archivo lo usa Caddy. La fase `rangos` lo actualiza y rechaza rangos de más de /8 (IPv4) o /16 (IPv6). `verificar.sh` compara la cadena, regla por regla, con el archivo. UFW no abre el 80 ni el 443: el tráfico que Docker redirige pasa por `FORWARD`, así que esas reglas solo abrirían esos puertos a un proceso del host.
4. **Lo que publica Docker se revisa en Docker.** Sin `userland-proxy`, `ss` no ve los puertos publicados. `verificar.sh` revisa cada contenedor (`docker inspect`: IP, puerto y protocolo; la red del host es falla) y las reglas DNAT de iptables. Solo Caddy publica, y solo 80/tcp y 443/tcp.
5. **`userns-remap` y Docker rootless, descartados por ahora.** Con `userns-remap`, los UID de los contenedores se desplazan y los bind mounts de `/opt/interoffice/data` dejan de coincidir con el usuario `node` (UID 1000). Rootless no publica el 80 ni el 443 sin cambios en el sistema, y complica los volúmenes. A cambio:
   - los contenedores corren sin root, con `cap_drop: [ALL]`, `no-new-privileges` y `read_only` (tarea 8.3);
   - la llave de la CI en `authorized_keys` de `deploy` lleva `restrict,command=` hacia el script de despliegue (tarea 8.3);
   - `deploy` tiene contraseña para sudo y no se usa para nada más.
6. **`deploy` con UID desde 2000.** El 1000 es el del usuario `node` de las imágenes. Así los archivos que escriben los contenedores no quedan a nombre de una persona.
7. **Docker retenido.** Se instala del repositorio oficial después de comprobar la huella de su llave (9DC8 5822 9FC7 DD38 854A E2D8 8D81 803C 0EBF CD88) y queda con `apt-mark hold`. Las actualizaciones automáticas solo traen los parches de seguridad de Ubuntu, con reinicio a las 04:30 si una lo pide (B73). Docker se actualiza a mano, en una ventana de mantenimiento.
8. **Lo demás:** fail2ban con bloqueos crecientes y tope de un día, `DisableForwarding`, NTP activado y revisado, sysctl y los timers de apt. Las llaves de root pasan a `deploy` sin opciones (`command=`), y el script muestra sus huellas para confirmarlas.
9. **Probado sin VPS.** `probar.sh` corre el script en simulación (`SIMULAR=1` con `RAIZ`), prueba cada función cargada con `source` y prueba `verificar.sh` con comandos de mentira. La CI lo corre con `shellcheck -S warning`.
10. **Una sola sesión SSH por despliegue.** `ufw limit` corta una IP que abre más de 6 conexiones en 30 segundos. El flujo de despliegue (tarea 8.3) usa una sola conexión o `ControlMaster`.

## Alternativas consideradas

- **Un solo paso.** Más simple, pero si el ingreso nuevo falla, la única salida es la consola web.
- **UFW con los rangos de Cloudflare.** No funciona: Docker pone sus reglas antes. `ufw-docker` resuelve lo mismo con otro paquete por mantener.
- **Solo Caddy filtra a Cloudflare.** Caddy responde 403, pero la conexión llega y TLS se negocia. Con el filtro en `DOCKER-USER` se descarta antes. Se dejan los dos.
- **`userns-remap` o rootless ahora.** Más aislamiento, pero choca con los bind mounts y con los puertos bajos (punto 5). Se puede revisar cuando el despliegue esté estable.
- **Ansible.** Ordenado, pero agrega una herramienta para un solo servidor. Los scripts se leen y se prueban en la CI.

## Consecuencias

- Endurecer el servidor toma dos comandos, una contraseña y una confirmación de llaves. `verificar.sh` da el checklist.
- Los rangos de Cloudflare se revisan cada tres meses. Si cambian sin que se actualice el archivo, los visitantes que lleguen por los rangos nuevos no pasan.
- Con el filtro, Let's Encrypt no llega al origen por HTTP-01. Caddy usa el certificado de origen de Cloudflare (o DNS-01), lo que queda para la 8.3.
- `deploy` sigue siendo equivalente a root por el grupo `docker`. Las mitigaciones del punto 5 son las que limitan el daño de una llave robada.
- Actualizar Docker exige quitar y volver a poner el `hold`.
- Entre el arranque de Docker y el del servicio del filtro, y mientras el servicio rehace la cadena (`-F`), hay unos milisegundos sin filtro. Caddy rechaza igual lo que no venga de Cloudflare.
- `timedatectl set-ntp true` necesita un servicio de NTP (systemd-timesyncd o chrony, ya en la imagen de Ubuntu). El script no instala ninguno para no quitar el que traiga la imagen; `verificar.sh` revisa que el reloj esté sincronizado.
