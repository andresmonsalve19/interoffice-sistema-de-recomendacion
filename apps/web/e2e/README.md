# Pruebas e2e de la web del cliente

Prueban la identificación (tarea 6.1) y el chat del asesor (tarea 6.2, con la respuesta de la IA
simulada) en un navegador real contra los servicios locales. No van en
CI: necesitan PostgreSQL con la semilla ficticia (`pnpm db:semilla`) y Mailpit.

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

## Límites de la API

La API limita los intentos (docs/03 §15) y los cuenta en la base de datos, así que también cuentan
los de las corridas anteriores:

- 10 identificaciones por IP cada 10 minutos: una corrida hace 6 (4 de la identificación y 2 del
  chat).
- 5 identificaciones por documento y conexión por hora: el chat usa otro cliente de lista 1
  (9990000002) para no sumar a los de la identificación.
- 5 registros por IP por hora: una corrida hace 1.
- 1 código por minuto y 5 por hora para cada cliente: la prueba de lista 2 pide 1.
- 15 códigos equivocados en 24 horas para cada cliente: la prueba de lista 2 escribe 1 a propósito.
  Tras 15 corridas en un día, el cliente ficticio de lista 2 (COMERCIALIZADORA ANDINA) queda
  bloqueado hasta que pase la ventana.

Si una prueba muestra "Demasiados intentos", hay que esperar a que pase la ventana.

## Protecciones

- La configuración se niega a correr si `E2E_WEB_URL` o `E2E_MAILPIT_URL` no apuntan a `localhost`
  o `127.0.0.1`: las pruebas leen el buzón y crean clientes.
- No se guardan trazas (`trace: 'off'`): llevarían las cookies de sesión y los códigos.

## Datos que crea

La prueba de no registrado crea en cada corrida un cliente nuevo con una cédula `999…` y un correo
`prueba.e2e.…@example.com`. Es de la base de desarrollo; se puede suprimir desde el panel. El
registro público no los marca `esPrueba` (la marca solo la pone la semilla): context/12 B56.
