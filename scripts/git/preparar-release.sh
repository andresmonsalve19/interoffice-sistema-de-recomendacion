#!/usr/bin/env bash
# Prepara una versión: crea release/X.Y.Z desde dev, fecha el CHANGELOG y la une PRIMERO a dev.
# El orden es siempre: todo queda completo en dev (con su CI) y después la misma rama va a main.
# NO toca main: el merge a main y el tag requieren autorización del dueño (docs/08 §5).
# Uso: bash scripts/git/preparar-release.sh 0.2.0
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

VERSION="${1:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "✖ Versión SemVer inválida: '$VERSION'" >&2; exit 1; }
git rev-parse "v$VERSION" >/dev/null 2>&1 && { echo "✖ El tag v$VERSION ya existe." >&2; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "✖ Hay cambios sin commit." >&2; exit 1; }
grep -q '^## \[Unreleased\]' CHANGELOG.md || { echo "✖ CHANGELOG.md no tiene sección [Unreleased]." >&2; exit 1; }

git switch dev
git remote get-url origin >/dev/null 2>&1 && git pull --ff-only origin dev
git switch -c "release/$VERSION"

FECHA="$(date +%Y-%m-%d)"
sed -i "s/^## \[Unreleased\]/## [Unreleased]\n\n## [$VERSION] - $FECHA/" CHANGELOG.md
git add CHANGELOG.md
git commit -q -F - <<MSG
docs(release): prepara la versión $VERSION

- fecha la sección $VERSION en el CHANGELOG
MSG

# Primero a dev: dev queda completo antes de que algo llegue a main.
git switch dev
git merge --no-ff --no-edit "release/$VERSION"
git remote get-url origin >/dev/null 2>&1 && git push origin dev

echo "✔ release/$VERSION está unida a dev y dev está en GitHub."
echo "  1. Esperar que la CI de dev termine bien."
echo "  2. Solo con autorización del dueño, pasar la misma rama a main:"
echo "     git switch main && INTEROFFICE_ALLOW_MAIN=1 git merge --no-ff --no-edit release/$VERSION"
echo "     git tag -a v$VERSION -m \"v$VERSION\""
echo "     INTEROFFICE_ALLOW_MAIN=1 git push origin main --follow-tags"
echo "     git switch dev && git branch -d release/$VERSION"
