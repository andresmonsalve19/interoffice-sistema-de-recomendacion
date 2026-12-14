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
   - Se ve en `DOMINIO_MONITOREO`, un tercer subdominio con su propia aplicación de Cloudflare Access. Kuma no sabe validar el JWT de Access, así que lo protegen tres capas: Access, el certificado de cliente de la zona (Caddy no atiende a nadie más que a Cloudflare) y el ingreso de Kuma con contraseña y segundo factor. Caddy responde 403 sin la cabecera de Access y no le pasa a Kuma el JWT ni el correo de quien entra.
2. **Los respaldos avisan a Kuma.** `interoffice-respaldos aviso` guarda la ficha de un monitor *push* de Kuma en `/etc/interoffice/respaldos/aviso-kuma` (root, 400). `respaldar` y `probar` avisan al terminar:
   - `up` si salieron bien y la otra orden tampoco tiene una falla pendiente;
   - `down` con el motivo si fallaron, o si la otra orden falló la última vez. Así un respaldo bueno no tapa una prueba de restauración fallida.

   El aviso no sale del VPS: el script hace `docker exec` en el contenedor de Kuma y llama `http://127.0.0.1:3001/api/push/<ficha>` desde adentro, con la ficha por la entrada estándar. Un aviso que no llega no hace fallar el respaldo, pero queda en el log. Si nada avisa en unas 26 h, Kuma marca el monitor caído.
3. **Errores de la API y el worker a Sentry, sin datos.** `@interoffice/shared/errores-remotos` usa `@sentry/core` (sin `@sentry/node`: no trae OpenTelemetry ni instrumentación automática). Sin `SENTRY_DSN` queda apagado.
   - El evento se arma desde cero en `beforeSend`: el tipo del error, su código (por ejemplo `P2002`), la pila (archivo, función, línea y columna) y etiquetas con forma de identificador (`servicio`, `solicitud`, `cola`, `origen`). **Nunca el mensaje**, la petición, el usuario, las variables locales ni las migas: es la misma regla que ya siguen los logs del worker.
   - `sendDefaultPii: false`, sin migas, sin reportes del cliente y con un tope de 60 eventos por hora por proceso.
   - La API reporta los 5xx del filtro global de errores, salvo `ErrorNoDisponible`, con el id de la solicitud para cruzarlo con el log. `ErrorNoDisponible` (503) marca estados conocidos que ya quedan en el log: la IA detenida por el tope, las llaves de Access que no se pudieron bajar o un caso de la memoria sin embedding. El worker reporta los errores de pg-boss, la falla al arrancar, la falla definitiva del correo de una cotización (los reintentos no) y la falla de las alertas de gasto.
   - Las excepciones no atrapadas no se reportan: el proceso sale antes de terminar el envío, y el reinicio ya se ve en el log.
   - `VERSION_APP` (el commit, desde `deploy.yml`) va como *release*.
   - `worker-importaciones` no tiene salida a internet y no lleva Sentry.
4. **Alertas del gasto por correo.** El worker revisa cada 10 minutos el gasto del mes de Colombia contra el presupuesto del panel (ADR-014). Por cada umbral alcanzado (los porcentajes que el admin configuró) guarda una fila en `BudgetAlert`: una por mes y porcentaje, que no se repite. Después manda un solo correo a los admins activos con lo que falta por avisar. El tope (100 %) siempre avisa, aunque no esté entre los umbrales, porque ahí la IA se detiene o pasa al modelo económico (ADR-020). Si el correo falla, las alertas quedan pendientes para la siguiente vuelta. El correo solo lleva el mes, el gasto y el tope.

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
- **Con 60 eventos por hora, una cascada de errores se corta.** Lo demás sigue en el log.
- **El worker no tiene una URL que Kuma pueda revisar.** Si se cae, se nota en el log, en Sentry si alcanza a reportar y en las cotizaciones que no salen (B77).
- Lo que crea el usuario (la cuenta de Sentry y el DSN, los monitores y las notificaciones de Kuma, la tercera aplicación de Access y el subdominio) queda en context/12 B77.

## Fuentes

- Uptime Kuma (monitores *push*, imágenes `slim` y `rootless`): https://github.com/louislam/uptime-kuma
- `@sentry/core` en npm: https://www.npmjs.com/package/@sentry/core
