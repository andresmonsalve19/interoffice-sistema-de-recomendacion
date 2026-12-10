#!/usr/bin/env bash
# Prepara una versión desde dev: crea release/X.Y.Z y fecha el CHANGELOG.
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

echo "✔ Rama release/$VERSION lista."
echo "  Siguiente paso (solo con autorización del dueño):"
echo "    git switch main && INTEROFFICE_ALLOW_MAIN=1 git merge --no-ff release/$VERSION"
echo "    git tag -a v$VERSION -m \"v$VERSION\" && INTEROFFICE_ALLOW_MAIN=1 git push origin main --follow-tags"
echo "    git switch dev && git merge --no-ff release/$VERSION && git push origin dev"
