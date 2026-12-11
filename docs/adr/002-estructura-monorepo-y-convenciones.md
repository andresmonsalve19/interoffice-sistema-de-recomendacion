# ADR-002: Estructura del monorepo y convenciones de desarrollo
- **Estado:** Aceptada
- **Fecha:** 2026-12-10
- **Relacionado:** [ADR-001](001-stack-tecnologico.md), [docs/08 flujo Git](../08-flujo-git-y-versionado.md)

## Contexto
La fase 1 crea la base sobre la que trabajarán varios agentes de desarrollo. Las convenciones de rutas, paquetes, calidad y contenedores deben quedar fijas desde ahora, porque todas las rutas y apps siguientes las heredan.

## Decisión

### Estructura
```
apps/web      Next.js: sitio público del cliente      → puerto 3000
apps/admin    Next.js separado: panel admin            → puerto 3002
apps/api      NestJS + Fastify                         → puerto 4000
apps/worker   pg-boss (sin HTTP)
packages/shared  reglas y esquemas de dominio (p. ej. DV del NIT)
packages/db      acceso a PostgreSQL (Prisma desde la fase 2)
packages/ai      gateway de IA multiproveedor (fase 5)
infra/           Docker Compose, Dockerfiles, init de PostgreSQL
```
- Los nombres de paquete usan el alcance `@interoffice/*`.
- Los **paquetes internos se compilan** a `dist/` con `tsc`. Así la API y el worker los ejecutan con Node sin transpilar en tiempo de ejecución. Turborepo compila primero las dependencias (`dependsOn: ["^build"]`).

### Rutas HTTP
- **API pública bajo `/api/*`** y **API del admin bajo `/admin-api/*`** (docs/02). Caddy reenvía esas rutas a la API sin reescribirlas.
- El healthcheck de la API es `GET /api/health`:
  - Comprueba PostgreSQL y pgvector.
  - Responde 503 si algo falla.
  - Guarda el resultado en caché 5 s y comparte una sola consulta entre peticiones simultáneas, porque el endpoint es público y no debe poder agotar las conexiones.
- Las apps Next.js **no usan `/api/*`**: su healthcheck de contenedor es `GET /healthz`.

### Calidad
- TypeScript estricto: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`.
- ESLint:
  - Una sola configuración flat en la raíz, con reglas que usan tipos (`no-floating-promises`, `no-misused-promises`, etc.).
  - Para las apps Next, además las reglas de Next y de hooks de React.
  - `--max-warnings=0` en todos los paquetes.
- Prettier formatea el código. **El Markdown queda fuera**, para no reescribir los textos literales del PDF en `context/04–06` (regla 6 de CLAUDE.md).
- Pruebas con Vitest en cada paquete:
  - La CI corre formato, lint, tipos, pruebas y build.
  - También corre una integración real de la API y el worker contra PostgreSQL + pgvector.
  - gitleaks revisa todo el historial.
- **lint-staged en el hook `pre-commit` de `.githooks/`, sin Husky.** El repo ya usa `core.hooksPath=.githooks` para proteger `main`, validar mensajes y bloquear secretos. Husky reemplazaría ese mecanismo con un segundo sistema de hooks.

### Configuración y secretos
- Cada app valida su entorno con Zod al arrancar y falla rápido.
- Los errores muestran **solo nombres de variables**, nunca valores.
- `.env.example` documenta el desarrollo local. Los `.env` reales nunca se versionan.

### Contenedores
- Dockerfiles multi-etapa:
  - `turbo prune` deja solo la app y sus paquetes.
  - Las dependencias de producción se empaquetan con `pnpm deploy`; las apps Next usan la salida `standalone`.
  - La imagen final corre con el usuario `node` (sin privilegios), el código es de root y no hay gestores de paquetes.
  - Las imágenes base se fijan por digest.
- **Dos roles de PostgreSQL:** el superusuario solo inicializa y migra; la API y el worker se conectan con un rol de aplicación que solo tiene DML (`infra/postgres/init/02-roles.sh`, detalle en [docs/03 §8](../03-seguridad.md)). pg-boss usa el esquema `pgboss` ya creado (`createSchema: false`).
- Las dependencias nuevas deben tener al menos 7 días publicadas (`minimumReleaseAge` de pnpm y `cooldown` de Dependabot).
- El Compose de desarrollo publica los puertos **solo en 127.0.0.1**.
- Todos los servicios con HTTP tienen healthcheck.

## Alternativas consideradas
- **Paquetes internos sin compilar** (Next transpila el TS del workspace): son más simples para Next, pero la API y el worker los tendrían que transpilar en tiempo de ejecución. Se descartaron por consistencia.
- **Husky:** se descartó por duplicar los hooks existentes (ver arriba).
- **Healthcheck de Next en `/api/health`:** queda inalcanzable detrás de Caddy, que envía `/api/*` a la API.

## Consecuencias
- Antes de `dev`, `typecheck` o `test` de una app, Turborepo compila sus paquetes; la caché lo hace barato.
- Toda variable de entorno nueva que afecte un build se declara en `turbo.json`, porque el modo estricto filtra las variables no declaradas.
- Las rutas nuevas de la API deben ir bajo `/api/*` o `/admin-api/*`; una prueba de la API verifica que `/health` sin prefijo responda 404.
