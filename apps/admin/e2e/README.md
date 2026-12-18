# Pruebas e2e del panel

Prueban el marco del panel rediseñado (docs/11, etapa 1; ADR-039): el ingreso en dos pasos con el
enrolamiento de la app, el menú lateral con sus totales y el plegado, el menú de la cuenta con el
teclado, el código de 6 casillas y el cajón del celular. No van en CI.

## Cómo correrlas

1. Levantar PostgreSQL con la semilla y la API con `ADMIN_ORIGEN` igual a la dirección del panel y
   el secreto de prueba de Turnstile (`TURNSTILE_SECRET=1x0000000000000000000000000000000AA`). Para
   `costos.e2e.ts`, también `COSTOS_LLAVE_PUBLICA_FILE` con una llave pública RSA de prueba (PEM).
2. Levantar el panel: `API_DESARROLLO_URL=http://localhost:<puerto de la API> pnpm --filter @interoffice/admin dev`.
3. Correr:
   `E2E_PANEL_URL=http://localhost:3002 E2E_DATABASE_URL=<url de la base local> pnpm --filter @interoffice/admin e2e`.

Cada corrida crea un admin nuevo con `admin crear` de la API (por eso `E2E_DATABASE_URL`, con un
usuario que pueda escribir `AdminUser`), entra una sola vez y configura la app leyendo la clave en
pantalla. Las dos direcciones deben ser de este equipo: la configuración se detiene si no.
