# Asesor IA · Comercializadora Interoffice

Sitio web con IA que asesora a los clientes de Interoffice en la elección de sillas de oficina y repuestos. Muestra el precio de la lista que le corresponde a cada cliente y envía la cotización por correo. Incluye un panel admin protegido.

- **Reglas y contexto del proyecto:** [`CLAUDE.md`](CLAUDE.md) y [`context/`](context/README.md)
- **Plan, arquitectura y seguridad:** [`docs/`](docs/01-plan-maestro.md)
- **Flujo de Git:** [`docs/08-flujo-git-y-versionado.md`](docs/08-flujo-git-y-versionado.md)

## Estructura

| Ruta | Qué es |
|---|---|
| `apps/web` | App pública del cliente (Next.js) |
| `apps/admin` | Panel admin (Next.js separado) |
| `apps/api` | API (NestJS + Fastify) |
| `apps/worker` | Trabajos en segundo plano (pg-boss) |
| `packages/shared` | Reglas y esquemas compartidos (p. ej. DV del NIT) |
| `packages/db` | Acceso a PostgreSQL + pgvector (Prisma en la fase 2) |
| `packages/importacion` | Lectura y validación de los Excel que se cargan desde el admin (listas de precios y clientes) y plantillas descargables |
| `packages/ai` | Gateway de IA multiproveedor (fase 5) |
| `infra/` | Docker Compose y Caddy |

## Requisitos

- Node.js 24 (ver `.nvmrc`)
- pnpm, vía Corepack: `corepack enable pnpm`. La versión exacta está fijada en `package.json`.
- Docker Desktop, para PostgreSQL y el entorno completo

## Primeros pasos

```bash
bash scripts/git/setup.sh      # hooks de Git y plantilla de commits (una vez por clon)
cp .env.example .env           # variables de desarrollo (nunca se versiona)
pnpm install
pnpm verificar                 # formato, lint, tipos, pruebas y build
```

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm dev` | Levanta todas las apps en modo desarrollo |
| `pnpm build` | Compila todo (Turborepo, con caché) |
| `pnpm lint` | ESLint (con reglas que usan tipos) |
| `pnpm typecheck` | TypeScript estricto |
| `pnpm test` | Pruebas con Vitest |
| `pnpm format` | Formatea con Prettier (el Markdown queda fuera, para proteger los textos literales de `context/`) |
| `pnpm verificar` | Todo lo anterior, igual que la CI |

## Docker (entorno completo)

Requiere el `.env` copiado desde `.env.example`.

| Comando | Qué hace |
|---|---|
| `pnpm docker:dev` | Construye y levanta PostgreSQL + pgvector, Mailpit, API, worker, web, admin y un Caddy local (`borde`). Espera a que todos los healthchecks estén en verde. |
| `pnpm docker:db` | Solo PostgreSQL y Mailpit, para correr las apps con `pnpm dev` |
| `pnpm docker:estado` | Muestra el estado y la salud de cada servicio |
| `pnpm docker:logs` | Sigue los logs |
| `pnpm docker:down` | Detiene todo (los datos de PostgreSQL se conservan en un volumen) |

- Los puertos se publican **solo en `127.0.0.1`**.
- Mailpit captura los correos de desarrollo en http://localhost:8025.
- Web y admin son builds de producción: no reenvían `/api/cliente` ni `/admin-api` a la API (eso solo lo hace `next dev`). Por eso se entra por el **borde**, un Caddy solo HTTP con [`infra/caddy/Caddyfile.dev`](infra/caddy/Caddyfile.dev) que enruta como el de producción, sin Cloudflare, Access ni TLS. Turnstile usa las claves de prueba (siempre pasa).
- Se entra por `localhost`, no por `127.0.0.1`: la API exige el origen exacto (`WEB_ORIGEN`, `ADMIN_ORIGEN`). Usar Chrome o Firefox, que guardan las cookies `__Host-` en `http://localhost`.
- La red de Docker tiene un rango fijo (`172.29.0.0/24`). Si `pnpm docker:dev` se queja de la red de una versión anterior, correr antes `pnpm docker:down`.
- Las fotos del catálogo ficticio no van en la imagen. Para verlas en las tarjetas del chat, copiarlas una vez al volumen de la API (en Git Bash, con `MSYS_NO_PATHCONV=1`): `docker compose -f infra/compose.dev.yml --env-file .env exec api mkdir -p /data/uploads/imagenes/catalogo` y `docker compose -f infra/compose.dev.yml --env-file .env cp context/catalogo/imagenes api:/data/uploads/imagenes/catalogo/`.
- Cuenta del panel: `docker compose -f infra/compose.dev.yml --env-file .env exec api node dist/auth-admin/cli.js crear --correo <correo> --nombre "<nombre>"`. La contraseña temporal sale una sola vez en la terminal; en el primer ingreso se enrola la app autenticadora ([docs/03 §11](docs/03-seguridad.md)).
- Imágenes: `infra/docker/node.Dockerfile` (api, worker) y `infra/docker/next.Dockerfile` (web, admin). Son multi-etapa, corren con un usuario sin privilegios y solo llevan dependencias de producción.

Puertos en desarrollo:

| App | URL |
|---|---|
| web (por el borde) | http://localhost:3000 |
| admin (por el borde) | http://localhost:3002 |
| api | http://localhost:4000/api/health |
| Mailpit | http://localhost:8025 |

### Base de datos (Prisma)

Con PostgreSQL arriba (`pnpm docker:db` o `pnpm docker:dev`):

| Comando | Qué hace |
|---|---|
| `pnpm db:migrate` | Crea y aplica migraciones en desarrollo (`prisma migrate dev`) |
| `pnpm db:deploy` | Aplica las migraciones pendientes sin crear nuevas (CI y producción) |
| `pnpm db:status` | Muestra qué migraciones faltan |
| `pnpm db:deriva` | Falla si `schema.prisma` tiene cambios sin migración (corre en CI) |
| `pnpm db:semilla` | Carga los **datos ficticios** de `context/data` (idempotente; solo con `NODE_ENV=development\|test`, contra una base local y sin datos reales) |
| `bash scripts/db/verificar-permisos.sh` | Con `DATABASE_URL` del rol de la app, verifica permisos e integridad (requiere `psql`) |

Para convertir los 2 Excel de listas a CSV (lo que hará el admin al importar): `pnpm --filter @interoffice/importacion listas:csv "<lista 1>.xlsx" "<lista 2>.xlsx" > listas.csv`. Los avisos y errores salen por stderr, con el número de fila del Excel. En un clon nuevo, compile antes `@interoffice/db` y `@interoffice/shared` (`pnpm --filter @interoffice/db --filter @interoffice/shared build`), porque la importación usa su código ya compilado.

Plantillas descargables (clientes, lista de precios y stock): `pnpm --filter @interoffice/importacion plantillas <carpeta>`. Para revisar un Excel de clientes sin cargarlo: `pnpm --filter @interoffice/importacion clientes:revisar <archivo>.xlsx`; solo muestra conteos y la fila de cada problema, nunca documentos, nombres ni correos. Para el stock: `pnpm --filter @interoffice/importacion stock:revisar <stock>.xlsx [<lista>.xlsx]`; con la lista, además dice qué filas no corresponden a ningún producto.

Embeddings del catálogo ([ADR-005](docs/adr/005-embeddings-del-catalogo.md)), con `OPENAI_API_KEY` en el `.env`: `pnpm --filter @interoffice/worker embeddings productos` calcula los que faltan o cambiaron, `embeddings buscar "<texto>"` muestra los 10 productos más cercanos y `embeddings aceptacion` corre el criterio de la tarea 2.6.

Las migraciones usan `MIGRATION_DATABASE_URL`, el rol dueño de las tablas. La API y el worker usan `DATABASE_URL`, el rol que solo tiene DML. Detalle en [ADR-003](docs/adr/003-modelo-de-datos-y-migraciones.md).
