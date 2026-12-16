# Pruebas e2e de la web del cliente

Prueban la entrada con documento y contraseña (tarea 6.1, ADR-036), el chat del asesor (tarea 6.2,
con la respuesta de la IA simulada) y la cotización en un navegador real contra los servicios
locales. No van en CI: necesitan PostgreSQL con la semilla ficticia (`pnpm db:semilla`) y Mailpit.

## Cómo correrlas

1. Levantar PostgreSQL y Mailpit (`infra/`, Docker Compose de desarrollo).
2. Levantar la API con el `.env` del repositorio. Si el Caddy local de Docker (`borde`) ocupa el
   puerto 3000, detenerlo (`docker compose -f infra/compose.dev.yml --env-file .env stop borde`): la API solo
   acepta solicitudes con el origen `WEB_ORIGEN` (`http://localhost:3000` en desarrollo).
3. Levantar la web: `API_DESARROLLO_URL=http://localhost:<puerto de la API> pnpm --filter @interoffice/web dev`.
4. Correr: `pnpm --filter @interoffice/web e2e`.

Usan el Chrome instalado en el equipo (`channel: 'chrome'`), sin descargar navegadores. Variables
opcionales: `E2E_WEB_URL` (por defecto `http://localhost:3000`) y `E2E_MAILPIT_URL` (por defecto
`http://localhost:8025`).

## Pruebas con la API simulada

`conversaciones.e2e.ts` (ADR-037) e `inactividad.e2e.ts` (cierre por inactividad, B91) responden
las rutas de la API desde la prueba con `page.route`: solo necesitan la web levantada, no gastan
intentos y no tocan la base. La de inactividad adelanta el reloj del navegador (`page.clock`) para
ver el aviso a los 26 minutos y el cierre a los 28 sin esperarlos. Para correr solo esas:
`pnpm --filter @interoffice/web e2e conversaciones inactividad`.

## Límites de la API

La API limita los intentos (docs/03 §15) y los cuenta en la base de datos, así que también cuentan
los de las corridas anteriores:

- 10 consultas de documento por IP cada 10 minutos: una corrida completa hace 10 (4 del chat, 2 de
  la cotización y 4 de la identificación), y 11 la primera vez, cuando la prueba de lista 2 crea la
  contraseña. Si la corrida completa se queda sin intentos, corra `identificacion` aparte o espere
  la ventana.
- 5 consultas por documento y conexión por hora: el chat (9990000002) y la cotización
  (9990000003) usan otros clientes de lista 1 para no sumar a los de la identificación.
- 5 registros por IP por hora: una corrida hace 1.
- 30 intentos de contraseña por IP cada 10 minutos.
- 10 contraseñas equivocadas por cliente y conexión por hora, y 30 por cliente en 24 horas: la
  prueba de lista 2 escribe 1 a propósito. Si se llega al tope, el panel la libera en la ficha del
  cliente («Liberar intentos»).

Si una prueba muestra "Demasiados intentos", hay que esperar a que pase la ventana.

## Contraseñas

Los clientes de la semilla no traen contraseña (ADR-036). La primera corrida la crea con el valor
de prueba `CONTRASENA_E2E` de `entrar.ts` y las siguientes la escriben. Si alguien le pone otra a
mano a uno de esos clientes, se borra desde el panel («Borrar contraseña…») y la prueba la vuelve a
crear.

## Protecciones

- La configuración se niega a correr si `E2E_WEB_URL` o `E2E_MAILPIT_URL` no apuntan a `localhost`
  o `127.0.0.1`: las pruebas leen el buzón y crean clientes.
- No se guardan trazas (`trace: 'off'`): llevarían las cookies de sesión y las contraseñas.

## Datos que crea

La prueba de no registrado crea en cada corrida un cliente nuevo con una cédula `999…` y un correo
`prueba.e2e.…@example.com`. Es de la base de desarrollo; se puede suprimir desde el panel. El
registro público no los marca `esPrueba` (la marca solo la pone la semilla): context/12 B56.
