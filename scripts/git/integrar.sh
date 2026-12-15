#!/usr/bin/env bash
# Integra la rama actual en dev con un merge --no-ff (conserva la historia de la feature).
# Uso: bash scripts/git/integrar.sh [--conservar]   (por defecto borra la rama local al final)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

RAMA="$(git symbolic-ref --short HEAD)"
[[ "$RAMA" != "main" && "$RAMA" != "dev" ]] || { echo "✖ Ejecuta esto desde una rama de trabajo, no desde '$RAMA'." >&2; exit 1; }
[[ "$RAMA" != hotfix/* ]] || { echo "✖ Los hotfix van a main (con autorización) y luego a dev. Ver docs/08 §5." >&2; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "✖ Hay cambios sin commit en '$RAMA'." >&2; exit 1; }

# Verificaciones de calidad si ya existe el monorepo
if [[ -f package.json ]] && command -v pnpm >/dev/null 2>&1; then
  echo "▶ Verificando (lint, typecheck, test)…"
  pnpm -s lint && pnpm -s typecheck && pnpm -s test
fi

REMOTO=0; git remote get-url origin >/dev/null 2>&1 && REMOTO=1
git switch dev
(( REMOTO )) && git pull --ff-only origin dev
git merge --no-ff --no-edit "$RAMA"
(( REMOTO )) && git push origin dev

if [[ "${1:-}" != "--conservar" ]]; then
  git branch -d "$RAMA"
  (( REMOTO )) && git push origin --delete "$RAMA" 2>/dev/null || true
fi
echo "✔ '$RAMA' integrada en dev."
