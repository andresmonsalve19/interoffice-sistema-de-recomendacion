#!/usr/bin/env bash
# Crea una rama de trabajo desde dev actualizada.
# Uso: bash scripts/git/nueva-rama.sh <tipo> <nombre-en-kebab-case>
#   tipos: feature fix hotfix docs build ci refactor test perf style
# Ej.:  bash scripts/git/nueva-rama.sh feature identificacion-cliente
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

TIPO="${1:-}"; NOMBRE="${2:-}"
[[ "$TIPO" =~ ^(feature|fix|hotfix|docs|build|ci|refactor|test|perf|style)$ ]] \
  || { echo "✖ Tipo inválido: '$TIPO'. Usa: feature fix hotfix docs build ci refactor test perf style" >&2; exit 1; }
[[ "$NOMBRE" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]] \
  || { echo "✖ Nombre inválido: '$NOMBRE'. Usa kebab-case: minúsculas, números y guiones." >&2; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] \
  || { echo "✖ Hay cambios sin guardar. Haz commit o 'git stash' antes de cambiar de rama." >&2; exit 1; }

BASE="dev"; [[ "$TIPO" == "hotfix" ]] && BASE="main"
git switch "$BASE"
if git remote get-url origin >/dev/null 2>&1; then git pull --ff-only origin "$BASE"; fi
git switch -c "$TIPO/$NOMBRE"
echo "✔ Rama '$TIPO/$NOMBRE' creada desde '$BASE'."
