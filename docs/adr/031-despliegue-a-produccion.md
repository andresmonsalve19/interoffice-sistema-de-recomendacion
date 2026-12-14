# ADR-031: Despliegue a producción

- **Estado:** Propuesta
- **Fecha:** 2026-12-14
- **Relacionado:** [docs/05 §5–§7](../05-guia-despliegue-hostinger.md), [docs/03 §8](../03-seguridad.md), [ADR-030](030-endurecimiento-del-vps.md), [context/12 B74](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.3 pide llevar el código de GitHub al VPS: construir las imágenes, publicarlas en GHCR, migrar la BD y levantar los contenedores por SSH, con forma de volver atrás. La auditoría de la fase 1 dejó cuatro pendientes para esta tarea (docs/03 §8): contenedores endurecidos (P2), contraseñas fuera de las variables de entorno (P4), `trustProxy` solo para Caddy (P5) y una CI que escanee, firme y genere SBOM (P6).

Hay cuatro riesgos:

- **La llave de la CI es la llave del servidor.** `deploy` está en el grupo `docker` (ADR-030). Si la CI le manda un compose o un comando por SSH, quien robe esa llave manda el suyo.
- **El registro no es de confianza por sí solo.** Con el token de GHCR se puede subir una imagen con la etiqueta de una versión buena.
- **El repositorio es privado.** La firma *keyless* de cosign escribe en Rekor, un registro público, el nombre del repositorio y del workflow.
- **Migrar y arrancar no es atómico.** Si la versión nueva no arranca, la BD ya cambió.

## Decisión

1. **Un tag `v*` despliega.** `deploy.yml` corre con un tag (que sale de `main`, con la autorización del usuario) o a mano sobre un tag; con una rama no corre. El job que firma y despliega usa el entorno `produccion`, con revisores, y es el único que ve los secretos de firma y del VPS.
2. **Seis imágenes por versión**, etiquetadas con el sha: api, worker, web, admin, migraciones y `despliegue`. Esta última (`FROM scratch`) solo trae el compose, el Caddyfile y los scripts de PostgreSQL. Se construyen sin caché, con SBOM y procedencia (`provenance`), y Trivy (fijado por digest) frena la versión con una vulnerabilidad alta o crítica que tenga arreglo.
3. **Firma con llave propia.** La CI firma cada digest con `cosign sign --key env://COSIGN_PRIVATE_KEY --tlog-upload=false`. El VPS verifica con `cosign.pub` y `--insecure-ignore-tlog=true`: sin Rekor, nada del repositorio queda en un registro público. cosign v2.6.6 va fijado por digest en el workflow y en el VPS, y corre en un contenedor de solo lectura, sin capacidades y sin root.
4. **La llave de la CI solo elige una orden.** En `authorized_keys` va con `restrict,command="/usr/local/bin/interoffice-desplegar"`. El script, propiedad de root, acepta tres órdenes por `SSH_ORIGINAL_COMMAND`: `desplegar <sha de 40>`, `revertir` y `estado`; rechaza cualquier otra sin repetirla. El compose no viaja por SSH: sale de la imagen `despliegue`, firmada como las demás.
5. **Verificar antes de usar.** Por cada imagen: `pull`, digest sacado de `RepoDigests` del mismo repositorio, verificación de la firma por digest y, si pasa, la etiqueta local apunta a ese digest. Si una firma falla, la imagen se borra y no se levanta nada. Un candado (`flock`) evita dos despliegues a la vez.
6. **Migrar y luego levantar.** Las migraciones corren en su contenedor (`prisma migrate deploy`, con la URL del dueño de la BD) antes de `up -d --wait`. Si la versión nueva no queda sana, se vuelve a levantar la anterior. Las migraciones no se deshacen: cada una debe dejar funcionando la versión anterior (agregar antes de quitar). Después de un `up` sano, la CI revisa `/api/health` por Cloudflare y, si falla, pide `revertir`.
7. **Versiones guardadas.** Cada versión queda en `versiones/<sha>/` con sus imágenes; los enlaces `actual` y `anterior` se cambian con `mv -T`, sin un instante sin ellos. Se guardan las últimas 5, más la actual y la anterior.
8. **Secretos como archivos.** `crear-secretos.sh` genera las claves de la BD, las dos `DATABASE_URL` y la `MASTER_KEY`, y pide el resto sin mostrarlo. Quedan en `secretos/` (carpeta 700, archivos 444) y los contenedores los leen como secretos de Docker con variables `*_FILE`; el `.env` queda sin secretos. Cada contenedor recibe solo los suyos: la clave de OpenAI de los embeddings solo la ve su contenedor (P4).
9. **Contenedores endurecidos.** Todos con `read_only`, `tmpfs` donde escriben, `cap_drop: [ALL]`, `no-new-privileges`, `init`, sin root y con límites de memoria y procesos. Caddy corre con el UID 10080 y publica el 80 y el 443 con `net.ipv4.ip_unprivileged_port_start=0`. Imágenes de terceros fijadas por digest (P2).
10. **Redes separadas.** `borde` (interna, con la IP fija de Caddy) une Caddy con web, admin y api; `datos` (interna) une api, worker, migraciones y postgres; `importaciones` (interna) une postgres con el worker de importaciones; `salida` da internet solo a la api y al worker. La API confía solo en la IP de Caddy para `X-Forwarded-For` (`PROXY_CONFIABLE`, P5). Web y admin no llegan a la BD ni a internet.
11. **TLS de origen.** Por el filtro de ADR-030, Let's Encrypt no llega por HTTP-01: Caddy usa un Origin Certificate de Cloudflare (Full strict) montado en `/certs`, legible solo por su UID.
12. **Operación a mano con `interoffice-compose`.** Corre `docker compose` sobre la versión actual con el `.env`, el TAG y los rangos, y rechaza `up`, `down` y `pull`, que van por `interoffice-desplegar`.
13. **Probado sin VPS.** `probar-despliegue.sh` prueba los tres scripts con un `docker` de mentira: órdenes rechazadas, firma, migración y arranque fallidos, revertir, candado, poda y secretos. La CI lo corre con `shellcheck`. El compose se probó en local con todos los servicios sanos, las rutas por Caddy y el aislamiento de las redes; la firma y la verificación, con un registro local.

## Alternativas consideradas

- **Firma *keyless* con OIDC de GitHub.** Sin llaves que guardar, pero escribe el nombre del repositorio privado en Rekor. Se puede revisar si el repositorio pasa a público.
- **Mandar el compose por SSH (tar por stdin).** Más simple, pero una llave robada podría mandar un compose con `privileged` o con el disco del host montado.
- **`docker compose pull && up` sin verificar.** Es lo que pedía el plan original; confía en el registro y en el token.
- **Desplegar con cada merge a `main`.** El plan decía eso, pero un tag deja claro qué versión está en producción y exige el paso autorizado a `main` (docs/08).
- **Watchtower o un agente en el VPS que hale las imágenes.** Quita el SSH, pero agrega un servicio con acceso al socket de Docker y sin la aprobación del entorno.
- **Secretos de Docker Swarm.** Cifrados en reposo, pero exigen Swarm para un solo servidor.

## Consecuencias

- El usuario crea, una vez, el par de llaves de cosign, el entorno `produccion` con sus secretos y variables, la llave de la CI y un PAT de GitHub con `read:packages` (B74). Ninguno va en el repositorio.
- Quien robe la llave de la CI o el PAT no puede levantar nada sin firmar, pero sí volver a desplegar una versión firmada más vieja. La llave privada de cosign vale tanto como la de `deploy`.
- Las migraciones tienen que ser compatibles hacia atrás: revertir no las deshace.
- El PAT vence y hay que renovarlo; si vence, el despliegue falla al traer las imágenes y la versión actual sigue arriba.
- El primer despliegue tarda más: construye seis imágenes sin caché. Cada versión guarda sus imágenes en el disco del VPS (5 versiones).
- Cambiar el `.env` exige volver a desplegar el mismo sha para recrear los contenedores.
- El worker llega a la api por la red `datos`: se acepta, la api exige sesión en todo lo que no es público.
