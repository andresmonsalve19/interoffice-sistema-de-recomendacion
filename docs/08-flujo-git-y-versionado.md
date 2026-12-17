# 08 · Flujo de Git, commits y versionado

> Pedido del usuario: `main` no recibe nada sin su autorización; el código se sube a `dev`; cada implementación va en su propia rama y se une a `dev`; se hace un commit por cada cambio, con los prefijos acordados.
> El agente responsable es [`git-github`](../.claude/agents/git-github.md). Este flujo lo aplican todos los agentes.

## 1. Ramas
```
main ──●────────────────────────────●──────────▶   producción · protegida · tags vX.Y.Z
        \                          / (merge autorizado)
dev      ●──●───────●──────●──────●──────●─────▶   integración · aquí se sube el código
             \     /  \    /              \
feature/x     ●──●     \  /                ...
fix/y                   ●
```
| Rama | Sale de | Se une a | Para qué | Quién la toca |
|---|---|---|---|---|
| `main` | — | — | Versión estable o de producción. **Nada entra sin autorización del dueño.** | Solo con autorización |
| `dev` | `main` | `main` (vía `release/*`) | Integración continua del trabajo. Todo llega primero aquí y pasa la CI. | Merges desde ramas de trabajo |
| `release/X.Y.Z` | `dev` | primero `dev`, después `main` | Preparar una versión (fecha del CHANGELOG) | Con autorización para main |
| `feature/<nombre>` | `dev` | `dev` | Nueva funcionalidad | Agentes de desarrollo |
| `fix/<nombre>` | `dev` | `dev` | Corrección de un bug | Agentes de desarrollo |
| `docs/`, `build/`, `ci/`, `refactor/`, `test/`, `perf/`, `style/` + `<nombre>` | `dev` | `dev` | Cambios de ese tipo | Agentes de desarrollo |
| `hotfix/<nombre>` | `main` | `main` + `dev` | Urgencia en producción | Con autorización |

**Nombres:** `tipo/kebab-case`, cortos y descriptivos (`feature/identificacion-cliente`, `fix/calculo-iva-cotizacion`). Si hay issue: `feature/12-identificacion-cliente`.

## 2. Ciclo de trabajo
```bash
bash scripts/git/nueva-rama.sh feature identificacion-cliente   # 1. rama desde dev actualizada
# … cambios …
git add -p && git commit                                         # 2. commits pequeños y frecuentes
bash scripts/git/integrar.sh                                     # 3. verifica, merge --no-ff a dev, push, limpia
```
- **Un commit por cambio lógico.** Cada modificación (código, docs o configuración) se confirma apenas queda coherente. No se mezclan temas en un commit.
- Antes de integrar: lint, typecheck, tests y la revisión de los agentes revisores (ver `docs/01 §3`).
- Integración a `dev` con **`merge --no-ff`**: queda un commit de merge que agrupa la feature y se puede revertir de una vez.
- Dentro de una rama de trabajo se puede usar `git pull --rebase` o `git rebase dev` para mantenerla al día, **solo si nadie más la usa**.
- **Nunca** `push --force` a `dev` ni a `main`. En ramas propias se permite `--force-with-lease` si hace falta.
- Cuando el repo esté en GitHub: la integración a `dev` puede hacerse con un Pull Request (`gh pr create --base dev`), con CI en verde.

## 3. Mensajes de commit
Formato (Conventional Commits, en español):
```
<tipo>(<alcance opcional>): <resumen corto en imperativo>

- <cambio 1, corto y preciso>
- <cambio 2>

Co-Authored-By: … (opcional)
```

| Tipo | Uso |
|---|---|
| `feat` | Una nueva característica para el usuario. |
| `fix` | Arregla un bug que afecta al usuario. |
| `perf` | Cambios que mejoran el rendimiento del sitio. |
| `build` | Cambios en el sistema de build, tareas de despliegue o instalación. |
| `ci` | Cambios en la integración continua. |
| `docs` | Cambios en la documentación. |
| `refactor` | Refactorización del código, como cambios de nombre de variables o funciones. |
| `style` | Cambios de formato, tabulaciones, espacios o puntos y coma; no afectan al usuario. |
| `test` | Añade tests o refactoriza uno existente. |

**Reglas** (las valida el hook `commit-msg`):
- Primera línea de **máx. 72 caracteres**, sin punto final, en imperativo ("agrega", "corrige", "elimina").
- Segunda línea en blanco y luego **al menos una viñeta** `- ` con los cambios (máx. 100 caracteres por línea).
- **Alcances sugeridos:** `web`, `admin`, `api`, `worker`, `db`, `ai`, `shared`, `infra`, `context`, `git`, `deps`, `release`.
- **Cambio incompatible:** `feat(api)!: …` y un pie `BREAKING CHANGE: <qué cambia>`.
- Se permiten los mensajes que genera git (`Merge …`, `Revert "…"`, `fixup!`).

Ejemplos:
```
feat(api): agrega identificación de cliente por NIT

- valida el DV del NIT con el algoritmo DIAN
- asocia la lista de precios a la sesión del servidor
- limita intentos por IP y por documento
```
```
fix(web): corrige el IVA mostrado en la cotización

- calcula el IVA sobre el subtotal y no por ítem redondeado
```
```
docs(context): agrega el glosario de mecanismos y brazos

- documenta MS, MB2, MB3, syncro y basculante
- marca las definiciones pendientes de validar
```

## 4. Protecciones activas
| Capa | Qué hace |
|---|---|
| Hook `pre-commit` | Bloquea commits directos en `main`. Bloquea `.env`, llaves, `settings.local.json`, `assets/` y archivos de más de 5 MB. Escanea secretos (claves OpenAI, Anthropic, Google, GitHub, AWS y llaves privadas). Luego ejecuta **lint-staged** (ESLint + Prettier sobre lo preparado). No se usa Husky: los hooks ya viven en `.githooks/` (`core.hooksPath`). |
| Hook `commit-msg` | Valida el formato y los prefijos. |
| Hook `pre-merge-commit` | Bloquea merges en `main`. |
| Hook `pre-push` | Bloquea el push a `main` y de tags `v*` (un tag despliega a producción, ADR-031) y el borrado remoto de `main` o `dev`. |
| `.claude/settings.json` | Claude Code tiene denegado `git push … main`, `--force`, `reset --hard` y `clean -f`. |
| GitHub (cuando exista el repo) | Reglas de protección de `main`: PR obligatorio, CI en verde y sin force push. En repos **privados** de cuentas Free, la protección de ramas y los rulesets requieren GitHub Pro o Team; si no se tiene, quedan las capas locales. |

**Autorización para `main`:** solo cuando el dueño lo pida explícitamente, con la variable `INTEROFFICE_ALLOW_MAIN=1` en el comando puntual (ver §5). Nunca se deja exportada.

Activar en un clon nuevo: `bash scripts/git/setup.sh`.

## 5. Versiones (SemVer) y releases
- Formato `vMAYOR.MENOR.PARCHE`. Mientras sea `0.x`: `feat` sube la MENOR y `fix` o `perf` suben el PARCHE.
- **1.0.0** = salida a producción (fase 8).
- `CHANGELOG.md` sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Cada integración a `dev` agrega una línea en `[Unreleased]`.

**Release (requiere autorización para el paso a main).** El orden es siempre: la rama `release/X.Y.Z` se une **primero a `dev`** y pasa su CI; **después** la misma rama se une a `main`. Nada llega a `main` sin estar antes completo en `dev`, y al final no queda nada por llevar a `dev` (decisión del dueño del 2026-12-16).
```bash
bash scripts/git/preparar-release.sh 0.2.0     # crea release/0.2.0, fecha el CHANGELOG, la une a dev y sube dev
# — esperar la CI de dev; el dueño revisa y AUTORIZA —
git switch main && INTEROFFICE_ALLOW_MAIN=1 git merge --no-ff --no-edit release/0.2.0
git tag -a v0.2.0 -m "v0.2.0"
INTEROFFICE_ALLOW_MAIN=1 git push origin main --follow-tags
git switch dev && git branch -d release/0.2.0
```
**Hotfix:** `nueva-rama.sh hotfix <nombre>` (sale de `main`), luego merge autorizado a `main`, tag de PARCHE y merge a `dev`.

## 6. Hitos de versión sugeridos
| Versión | Hito |
|---|---|
| 0.1.0 | Fase 0: contexto, planeación y agentes |
| 0.2.0 | Fase 1: fundaciones (monorepo, CI, Docker dev) |
| 0.3.0 | Fase 2: datos e importadores |
| 0.4.0 | Fase 3: API y seguridad del admin |
| 0.5.0 | Fase 4: panel admin |
| 0.6.0 | Fase 5: capa de IA |
| 0.7.0 | Fase 6: app cliente (**MVP**) |
| 0.8.0 | Fase 7: aprendizaje |
| 1.0.0 | Fase 8: producción |

## 7. Repositorio en GitHub
- **Remoto:** `origin` → https://github.com/andresmonsalve19/interoffice-sistema-de-recomendacion (**privado**).
- **Ramas publicadas:**
  - `dev`, con seguimiento a `origin/dev`.
  - `main`, publicada por el dueño el 2026-12-10 con el commit raíz `717fd3d`.
  - Todo push posterior a `main` sigue requiriendo su autorización: lo ejecuta él con `INTEROFFICE_ALLOW_MAIN=1 git push origin main`. El agente tiene ese push denegado en `.claude/settings.json`.
- **Rama predeterminada en GitHub:** `dev` (verificado con `gh repo view`).
- **Dependabot:** alertas de vulnerabilidades y actualizaciones automáticas de seguridad **activas** (habilitadas con `gh api`).
  - Sus PRs se revisan y pasan CI como cualquier otro; nada se une solo.
  - En la fase 1 se agrega `.github/dependabot.yml` con `target-branch: dev` y actualizaciones semanales agrupadas.
- **Pendiente del dueño (en GitHub → Settings):**
  1. *Code security*: secret scanning y push protection, si el plan lo permite (en repos privados suelen requerir un plan de pago).
  2. *Branches/Rulesets* para `main`: PR obligatorio, CI en verde y sin force push. En repos privados requiere GitHub Pro o Team.
- **GitHub CLI:** instalado (`winget install --id GitHub.cli`) y autenticado por HTTPS (`gh auth login --web`). Permite abrir PRs hacia `dev` con `gh pr create --base dev`.
  - Si una terminal abierta antes de la instalación no reconoce `gh`, basta con abrir una nueva (Windows ya lo tiene en el PATH).

## 8. Qué no se versiona
- `.env*` (excepto `.env.example`), llaves, `settings.local.json`, `node_modules`, builds y backups.
- **`assets/`** (fuentes originales de Interoffice: transcripción, catálogo PDF, Excel). Sus datos derivados ya están en `context/`. Si se decide versionarlos (por ejemplo, como fixtures del importador), se quita la línea en `.gitignore` y la regla del `pre-commit`, con aprobación del dueño.
