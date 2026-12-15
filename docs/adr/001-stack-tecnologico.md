# ADR-001: Stack tecnológico y versiones base
- **Estado:** Aceptada
- **Fecha:** 2026-12-10
- **Relacionado:** [docs/01 plan maestro](../01-plan-maestro.md), [docs/02 arquitectura](../02-arquitectura.md)

## Contexto
El sistema tiene cuatro piezas que comparten reglas de dominio (DV del NIT, listas de precios, esquemas):
- un sitio público con chat de IA;
- un panel admin muy protegido;
- una API;
- trabajos en segundo plano (correos, importaciones Excel, evaluación de IA).

Corre en **un solo VPS** (Hostinger KVM 2: 2 vCPU, 8 GB RAM), lo mantiene un equipo pequeño y maneja datos confidenciales. El usuario aprobó el stack en el plan de la fase 0. Este ADR lo formaliza y fija las versiones con que arranca la fase 1.

## Decisión
**TypeScript de punta a punta en un monorepo**, con:

| Pieza | Tecnología | Versión inicial |
|---|---|---|
| Runtime | Node.js LTS | 24 |
| Gestor de paquetes | pnpm (fijado con Corepack en `packageManager`) | 12.29 |
| Orquestador de tareas | Turborepo | 2.11 |
| Lenguaje | TypeScript estricto | 6.0 |
| Apps web y admin | Next.js (App Router) + React + Tailwind CSS | 16.5 / 19 / 4 |
| API | NestJS sobre Fastify (ESM) | 12 |
| Trabajos en segundo plano | pg-boss (colas sobre PostgreSQL) | 12 |
| Base de datos | PostgreSQL + pgvector | 16 + pgvector 1.0 |
| Validación | Zod | 4 |
| Pruebas | Vitest | 5 |
| Lint y formato | ESLint (flat config, reglas con tipos) + Prettier | 10 / 3 |

Para las fases siguientes ya está decidido usar Prisma, el Vercel AI SDK (OpenAI, Anthropic y Google), exceljs y @react-pdf/renderer. Sus versiones se fijan cuando entren (ADR propios donde aplique).

### Por qué
- **NestJS en lugar de rutas API de Next:**
  - La API concentra autenticación, OTP, RBAC, auditoría e importaciones, y NestJS da módulos, guards e inyección de dependencias para ordenarlo.
  - Deja la lógica sensible fuera de las apps de Next.
  - El código del admin nunca se envía al público.
- **pg-boss en lugar de Redis/BullMQ:** reutiliza PostgreSQL, así que no hay otro servicio que operar, respaldar y asegurar en un VPS pequeño. El volumen esperado (20–30 consultas al día, según la reunión) está muy por debajo de su límite.
- **PostgreSQL + pgvector:** datos relacionales y búsqueda semántica del catálogo en la misma base y en el mismo backup.
- **TypeScript 6.0 y no 7.0:** TypeScript 7 (el compilador nativo) ya está publicado, pero typescript-eslint (`<6.1`) y el CLI de NestJS (`~6.0`) todavía no lo soportan. Se revisa cuando ambos lo admitan.
- **Node 24 y no 26:** el 2026-12-10 el dueño decidió mantener Node 24 LTS (soporte hasta abril de 2028), con el que está probado todo el stack, aunque Node 26 ya es LTS. Dependabot ignora las versiones mayores de `node` y `@types/node`; el salto se decide aparte.
- **PostgreSQL 16:** es la versión del plan aprobado. Existen imágenes de pgvector para PostgreSQL 17–19. Subir de versión es una decisión aparte (requiere migrar datos) y conviene tomarla antes de la salida a producción (fase 8).

## Alternativas consideradas
- **Python (FastAPI) para la API y la IA:** se descartó porque obliga a duplicar esquemas y reglas entre dos lenguajes.
- **Todo en Next.js (rutas API y server actions):** se descartó por mezclar el admin, la API pública y los trabajos en un mismo despliegue, lo que da menos aislamiento.
- **Express en lugar de Fastify:** Fastify es más rápido, valida por esquema y es el adaptador recomendado para Nest con alto rendimiento.
- **Redis + BullMQ:** se descartó por ser un servicio extra (ver arriba).

## Consecuencias
- Un solo lenguaje y un solo repo; los paquetes compartidos evitan duplicar reglas de dominio.
- NestJS 12 es **ESM**:
  - Las importaciones relativas llevan `.js`.
  - Las dependencias se inyectan con `@Inject(...)` explícito. Así no dependen de `emitDecoratorMetadata`, que Vitest no emite.
- Con pnpm 12 los scripts de instalación de dependencias están **bloqueados por defecto**. Cada excepción se declara en `pnpm-workspace.yaml` (`allowBuilds`) tras revisarla.
- Dependabot mantiene las versiones al día con PRs hacia `dev`.
