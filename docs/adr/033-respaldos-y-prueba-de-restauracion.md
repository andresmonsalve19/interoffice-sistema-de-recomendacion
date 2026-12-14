# ADR-033: Respaldos cifrados con restic y prueba mensual de restauración

- **Estado:** Propuesta
- **Fecha:** 2026-12-14
- **Relacionado:** [docs/03 §39](../03-seguridad.md), [docs/05 §8](../05-guia-despliegue-hostinger.md), [ADR-030](030-endurecimiento-del-vps.md), [ADR-031](031-despliegue-a-produccion.md), [context/12 B76](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.4 pide respaldos cifrados fuera del VPS y una restauración probada. El plan ya fijaba lo principal (docs/05 §8 y docs/03 §2): `pg_dump -Fc` y restic hacia Backblaze B2 o Cloudflare R2, a las 2:00, con 7 copias diarias, 4 semanales y 6 mensuales, y una prueba de restauración cada mes.

Hay tres riesgos:

- **Un backup que no restaura.** Un volcado cortado, un repositorio dañado o una contraseña perdida solo se notan el día que hacen falta.
- **Un backup que filtra.** El repositorio queda en otra empresa; si alguien lo lee, no debe sacar de ahí datos personales ni las llaves del sistema.
- **La prueba como puerta.** Cargar un volcado es correr SQL que viene de afuera del VPS. Si la BD de prueba tiene red o privilegios, un backup alterado puede hacer daño.

## Decisión

1. **Un solo script**, `infra/vps/respaldos.sh`, que se instala como `/usr/local/sbin/interoffice-respaldos` con cinco órdenes: `instalar`, `respaldar`, `probar`, `estado` y `restaurar`. Corre como root, igual que `endurecer.sh`, porque usa Docker y lee `/etc/interoffice/respaldos`.
2. **Qué va al backup:**
   - el volcado de la BD con `pg_dump -Fc` por `docker exec` en el contenedor de PostgreSQL que corre (incluye el esquema de pg-boss);
   - un manifiesto con las migraciones aplicadas, las filas por tabla y cuántas imágenes hay;
   - `/opt/interoffice/data/uploads`, el `.env` (sin secretos, ADR-031) y `cosign.pub`.

   Antes de subirlo, `pg_restore --list` revisa que el volcado se pueda leer.
3. **Qué no va:**
   - `secretos/`: tiene la `MASTER_KEY`, que descifra los TOTP y las claves de IA. Un backup robado sin ella no deja leerlos;
   - `certs/`: llaves de TLS que se pueden volver a emitir;
   - `importaciones/`: archivos de paso con datos personales (docs/03 §14).

   La `MASTER_KEY` y la contraseña de restic van en el gestor de contraseñas de la empresa.
4. **Cifrado y credenciales.** restic cifra en el VPS antes de subir (AES-256 con autenticación). `instalar` genera la contraseña con `openssl rand` (48 bytes) en `/etc/interoffice/respaldos/clave` (400) y pide que se guarde en el gestor. El repositorio y la llave del bucket van en `restic.env` (600), que no se ejecuta: solo se leen `RESTIC_REPOSITORY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` y `AWS_DEFAULT_REGION`. restic recibe la contraseña por archivo (`RESTIC_PASSWORD_FILE`); se quitan `RESTIC_PASSWORD` y `RESTIC_PASSWORD_COMMAND` del entorno. El repositorio tiene que ser `s3:https://…`. Con B2, la región sale del endpoint; R2 no la necesita (la de restic por defecto, `us-east-1`, equivale a su `auto`).
5. **Cuándo.** Dos timers de systemd con `Persistent=true` (si el VPS estaba apagado, corren al arrancar) y hasta 10 min de espera al azar:
   - `interoffice-respaldo.timer`, todos los días a las 02:00: `respaldar`, luego `restic forget --prune` con la retención 7/4/6 y `restic check`. Los domingos el check lee el 10 % de los datos (`--read-data-subset 10%`), no solo el índice.
   - `interoffice-prueba-restauracion.timer`, el día 1 de cada mes a las 03:30: `probar`.

   Los servicios corren con `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `NoNewPrivileges` y prioridad baja de CPU y disco. Un candado (`flock`) impide dos respaldos o pruebas a la vez.
6. **La prueba de restauración** restaura el último backup en una carpeta temporal y lo carga en una BD desechable:
   - la misma imagen de PostgreSQL que corre en producción, por digest;
   - `--network none`, `--user 999:999`, `--cap-drop ALL`, `no-new-privileges`, disco de solo lectura, 1 GB de memoria y 256 procesos;
   - un volumen anónimo que se borra con el contenedor, también si la prueba falla.

   Después compara el manifiesto restaurado con el del backup. Las migraciones y la lista de tablas tienen que coincidir; las filas solo se avisan, porque se cuentan justo después del volcado. Si todo sale bien, queda anotado en `ultima-prueba`.
7. **Restaurar en producción es a mano.** `restaurar <carpeta> [instantánea]` solo extrae los archivos en una carpeta vacía fuera de `/opt/interoffice`. Cargarlos (detener la app, `pg_restore --clean --if-exists --single-transaction` y copiar las imágenes) sigue los pasos de docs/05 §8. Reemplazar la BD de producción es una decisión de una persona, no de un timer.
8. **Pruebas sin VPS.** `infra/vps/probar-respaldos.sh` simula docker, restic, systemctl, apt-get, openssl e install, y corre en la CI con shellcheck. El volcado y la restauración también se probaron con la imagen real `pgvector/pgvector:1.0.0-pg16` por digest: `pg_dump -Fc`, la carga en el contenedor endurecido con la consulta del manifiesto y `pg_restore --clean --if-exists --single-transaction` sobre una BD con datos (vuelven las filas, las migraciones y los permisos del rol `app`).

## Alternativas consideradas

- **Volcar el volumen de PostgreSQL.** Copiar los archivos de la BD en marcha no da una copia consistente sin detenerla o sin WAL. `pg_dump -Fc` sí, y se puede restaurar en otra versión menor.
- **Archivar el WAL (pgBackRest o WAL-G).** Recupera hasta un minuto dado, pero suma otro servicio y su configuración. Con un backup diario se pierde hasta un día de cambios; para este volumen de datos alcanza por ahora (B76).
- **borg.** También cifra y deduplica, pero necesita un servidor con borg al otro lado. restic habla S3 directo con B2 y R2.
- **Un contenedor de respaldos en el compose.** Necesitaría el socket de Docker o la red de la BD, y su propia imagen firmada. Los timers en el VPS son lo mismo que ya hace `endurecer.sh`.
- **La prueba en el mismo PostgreSQL de producción** (otra BD). Sería más barata, pero cargar SQL de un backup junto a los datos reales es justo lo que se quiere evitar.

## Consecuencias

- **Riesgo aceptado:** quien tenga root en el VPS tiene la llave del bucket y puede borrar los backups. Para cerrarlo hace falta un bloqueo en el bucket (Bucket Locks de R2 u Object Lock de B2) o una segunda copia con otra llave; cualquiera de los dos choca con el `prune` de restic y queda por decidir (B76).
- Se pierden hasta 24 h de cambios si el VPS se pierde. El catálogo y los precios se pueden volver a importar de los Excel; las conversaciones y las cotizaciones de ese día no.
- El volcado queda unos minutos en `/var/lib/interoffice-respaldos` y se borra al terminar. La prueba necesita espacio para el backup restaurado más la BD de prueba.
- Sin la contraseña de restic no se lee ningún backup, y sin la `MASTER_KEY` no se pueden leer las claves de IA ni los TOTP restaurados (hay que volver a guardar las claves y a enrolar el TOTP). Las dos van en el gestor de contraseñas.
- El resultado se ve con `interoffice-respaldos estado` y en `journalctl`. Si un timer falla, no avisa: la alerta es parte del monitoreo de la 8.5.
- Lo que crea el usuario (el bucket, la llave de acceso y dónde se guarda la contraseña) queda en context/12 B76.

## Fuentes

- restic, preparar un repositorio (S3, B2 por su API compatible con S3, variables): https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html
- Cloudflare R2, compatibilidad con S3 (endpoint y región `auto`): https://developers.cloudflare.com/r2/api/s3/api/
- Cloudflare R2, Bucket Locks: https://developers.cloudflare.com/r2/buckets/bucket-locks/
