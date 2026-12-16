# ADR-034: Monitoreo con Uptime Kuma, Sentry sin datos y alertas del gasto por correo

- **Estado:** Propuesta
- **Fecha:** 2026-12-14
- **Relacionado:** [docs/03 §40](../03-seguridad.md), [docs/05 §9](../05-guia-despliegue-hostinger.md), [ADR-014](014-tablero-de-gasto-en-vivo.md), [ADR-020](020-costos-y-tope-de-gasto.md), [ADR-032](032-cloudflare-access-y-origin-pulls.md), [ADR-033](033-respaldos-y-prueba-de-restauracion.md), [context/12 B77](../../context/12-pendientes-y-preguntas.md)

## Contexto

La tarea 8.5 pide saber, sin entrar al VPS, si el sitio responde, si los respaldos corren, si la API o el worker fallan y si el gasto de la IA se acerca al tope. El plan ya nombraba Uptime Kuma, Sentry y las alertas de gasto (docs/02 y docs/05 §9).

Hay tres riesgos:

- **El monitoreo como puerta.** Kuma tiene un panel web y guarda credenciales de notificación. Si queda abierto, es otra entrada al sistema.
- **El monitoreo como fuga.** Un servicio de errores recibe lo que el código le mande. Los mensajes de error de la API y del worker pueden llevar correos, cédulas, URL de la BD o texto del chat.
- **El silencio.** Un timer de respaldos que falla o un gasto que llega al tope de noche no los ve nadie si el aviso depende de abrir el panel.

## Decisión

1. **Uptime Kuma en el compose de producción.** Imagen `louislam/uptime-kuma:2.5.13-slim-rootless`, fijada por digest. Corre sin root (UID 1000), con el disco de solo lectura, `cap_drop: [ALL]`, `no-new-privileges`, 512 MB de memoria y 128 procesos. La variante slim no trae MariaDB ni Chromium, así que los datos van en SQLite, en el volumen `kuma-datos`.
   - Tiene su propia red, `monitoreo`, con salida a internet y sin acceso a `datos`: revisa los hosts públicos por Cloudflare, igual que un cliente, y manda las notificaciones.
   - Se ve en `DOMINIO_MONITOREO`, un tercer subdominio con su propia aplicación de Cloudflare Access y su propia AUD (`ACCESS_AUD_MONITOREO`, obligatoria y distinta de la del panel). Kuma no sabe validar el JWT de Access, así que lo valida la API: Caddy le pregunta con `forward_auth` a `/interno/access/monitoreo` en cada solicitud, también la del WebSocket. La API revisa la firma, la AUD de Kuma, el emisor y la vigencia, igual que en `/admin-api` (ADR-032), y responde 204 o 403. Un token del panel no abre Kuma, y uno de Kuma no abre `/admin-api`. `/interno` no se enruta desde afuera: solo Caddy lo llama por la red interna.
   - Las capas son cuatro: el certificado de cliente de la zona (Caddy no atiende a nadie más que a Cloudflare), Access en el borde, el JWT validado en el origen y el ingreso de Kuma con contraseña y segundo factor. Sin la cabecera de Access, Caddy responde 403 antes de preguntar. A Kuma no le pasa el JWT (ni la cabecera ni la cookie `CF_Authorization`), ni el correo de quien entra, ni las cabeceras de IP del cliente. Kuma no se puede mostrar dentro de otra página (`X-Frame-Options DENY` y `frame-ancestors 'none'`).
   - Se probó la imagen con estas restricciones: el primer arranque pide la base de datos (`/setup-database`, SQLite), queda *healthy* con el HEALTHCHECK de la propia imagen y no hay errores de escritura (EROFS ni EACCES). Solo queda un aviso de nscd que no afecta.
   - **Kuma no frena un despliegue.** `desplegar.sh` levanta y espera a los demás servicios, y a Kuma aparte: si no arranca o no queda corriendo, avisa y la versión sigue, sin revertir. Caddy tampoco depende de Kuma.
2. **Los respaldos avisan a Kuma.** `interoffice-respaldos aviso` guarda la ficha de un monitor *push* de Kuma en `/etc/interoffice/respaldos/aviso-kuma` (root, 400). `respaldar` y `probar` avisan al terminar:
   - `up` si salieron bien y la otra orden tampoco tiene una falla pendiente;
   - `down` con el motivo si fallaron, o si la otra orden falló la última vez. Así un respaldo bueno no tapa una prueba de restauración fallida;
   - `down` también si el backup quedó incompleto (restic salió con 3 porque no pudo leer algún archivo): la instantánea existe, pero hay que mirarla.

   La prueba de restauración avisa solo después de tomar el candado: si espera a un respaldo en curso y se rinde, no baja el monitor. Si no corre, Kuma la marca caída por falta de latidos.

   El aviso no sale del VPS: el script hace `docker exec` en el contenedor de Kuma y llama `http://127.0.0.1:3001/api/push/<ficha>` desde adentro, con la ficha por la entrada estándar. Un aviso que no llega no hace fallar el respaldo, pero queda en el log. Si nada avisa en unas 26 h, Kuma marca el monitor caído.
3. **Errores de la API y el worker a Sentry, sin datos.** `@interoffice/shared/errores-remotos` usa `@sentry/core` (sin `@sentry/node`: no trae OpenTelemetry ni instrumentación automática). Sin `SENTRY_DSN` queda apagado.
   - El evento se arma desde cero en `beforeSend`: el tipo del error, su código (por ejemplo `P2002`), la pila y etiquetas con forma de identificador (`servicio`, `solicitud`, `cola`, `origen`). **Nunca el mensaje**, la petición, el usuario, las variables locales ni las migas: es la misma regla que ya siguen los logs del worker.
   - La pila se vuelve a leer desde `error.stack` sin el mensaje, que puede tener líneas que parecen marcos. Cada marco necesita una ruta de archivo, una función y un módulo con forma de identificador, y su línea y columna; los demás se descartan. Quedan los últimos 50.
   - Un código de solo dígitos no se manda: puede ser una cédula o un NIT.
   - `sendDefaultPii: false`, sin migas y sin reportes del cliente. Por proceso, como máximo 30 eventos por hora y 100 por día, y el mismo tipo y código una vez cada 10 minutos: un 500 que alguien provoca desde afuera no agota el cupo del plan gratis.
   - Cerrar la API o detener el worker envía lo pendiente antes de salir.
   - La API reporta los 5xx del filtro global de errores, salvo `ErrorNoDisponible`, con el id de la solicitud para cruzarlo con el log. `ErrorNoDisponible` (503) marca estados conocidos que ya quedan en el log: la IA detenida por el tope, las llaves de Access que no se pudieron bajar o un caso de la memoria sin embedding. El worker reporta los errores de pg-boss, la falla al arrancar, la falla definitiva del correo de una cotización (los reintentos no) y la falla de las alertas de gasto.
   - Las excepciones no atrapadas no se reportan: el proceso sale antes de terminar el envío, y el reinicio ya se ve en el log.
   - `VERSION_APP` (el commit, desde `deploy.yml`) va como *release*.
   - `worker-importaciones` no tiene salida a internet y no lleva Sentry.
4. **Alertas del gasto por correo.** El worker revisa cada 10 minutos el gasto del mes de Colombia contra el presupuesto del panel (ADR-014). Por cada umbral alcanzado (los porcentajes que el admin configuró) guarda una fila en `BudgetAlert`, única por mes, porcentaje y tope: si el admin cambia el tope, los umbrales vuelven a avisar contra el tope nuevo. Después manda un solo correo a los admins activos, en copia oculta, con lo que falta por avisar.
   - El tope (100 %) siempre avisa, aunque no esté entre los umbrales, porque ahí la IA se detiene o pasa al modelo económico (ADR-020). Con «pasar al modelo económico» también avisa al llegar a 2 veces el tope, donde la IA se detiene. El correo dice cuál de las dos cosas pasa, con la misma regla que `PresupuestoService`.
   - Durante los primeros 15 minutos de un mes también revisa el anterior: el gasto de los últimos minutos no se queda sin avisar.
   - La revisión corre en una transacción con un candado de PostgreSQL (`pg_try_advisory_xact_lock`): dos workers no mandan el mismo correo.
   - Si el correo falla, las alertas quedan pendientes para la siguiente vuelta. El correo solo lleva el mes, el gasto y el tope.
   - Si las alertas no arrancan, el worker lo registra, lo reporta y sigue con las demás colas.
5. **`verificar.sh --access HOST`.** Pide `https://HOST/` sin sesión, para el panel y Kuma, y exige la redirección a `<equipo>.cloudflareaccess.com`. Un 2xx, un 403 de Caddy (Access no está delante) u otra redirección son fallas.

## Alternativas consideradas

- **`@sentry/node`.** Captura más cosas solo (peticiones HTTP, consultas a la BD y excepciones no atrapadas), pero trae OpenTelemetry y decenas de dependencias, y cada integración es otra vía para que salgan datos. Con `@sentry/core` solo sale lo que el código arma.
- **Sentry en la web y el panel.** Pide abrir la CSP a otro dominio y deja que el navegador del cliente mande datos a un tercero. Queda para después, si hace falta (B77).
- **Kuma sin Access, solo con su contraseña.** Sería un panel más expuesto a internet. Con Access, nadie llega al ingreso de Kuma sin pasar antes por Cloudflare.
- **Healthchecks.io o un servicio externo para los respaldos.** Avisaría aunque el VPS se caiga, pero agrega otra cuenta. Kuma ya está y recibe el aviso sin salir del VPS. El chequeo desde afuera queda en B77.
- **Alertas de gasto desde la API.** La API solo revisa el presupuesto cuando alguien usa la IA o abre el tablero. El worker revisa aunque no haya tráfico.

## Consecuencias

- **Kuma corre en el mismo VPS.** Si el VPS se cae, Kuma también, y nadie avisa. Hace falta un chequeo desde afuera (B77).
- **Kuma queda abierto hasta crear su cuenta.** La primera persona que entra crea el admin. Access lo limita al equipo, pero hay que configurarlo apenas se despliega (docs/05 §9).
- **La configuración de Kuma no va en el backup.** Está en el volumen `kuma-datos`; si se pierde el VPS, los monitores se vuelven a crear a mano (docs/05 §9).
- **A Sentry no le llega el mensaje del error.** Para saber qué pasó hay que cruzar la solicitud o la hora con el log del VPS. Se acepta: el mensaje puede llevar datos personales.
- **Con los topes de Sentry, una cascada de errores se corta.** Lo demás sigue en el log.
- **La imagen de Kuma no pasa por cosign ni Trivy.** No la construye la CI: se fija por digest y se actualiza a mano. Se acepta porque Kuma no tiene acceso a la BD ni a los secretos, y queda detrás de Access.
- **El worker no tiene una URL que Kuma pueda revisar.** Si se cae, se nota en el log, en Sentry si alcanza a reportar y en las cotizaciones que no salen (B77). Desde la 0.12, el borrado de cada noche avisa a un monitor *push* por Caddy, que solo deja pasar `/api/push/` (ADR-037), así que un worker caído se nota al día siguiente.
- Lo que crea el usuario (la cuenta de Sentry y el DSN, los monitores y las notificaciones de Kuma, la tercera aplicación de Access y el subdominio) queda en context/12 B77.

## Fuentes

- Uptime Kuma (monitores *push*, imágenes `slim` y `rootless`): https://github.com/louislam/uptime-kuma
- `@sentry/core` en npm: https://www.npmjs.com/package/@sentry/core
