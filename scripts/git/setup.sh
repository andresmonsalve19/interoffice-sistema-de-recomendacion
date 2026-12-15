#!/usr/bin/env bash
# Configura el repo local: hooks, plantilla de commit y opciones recomendadas.
# Ejecutar una vez después de clonar:  bash scripts/git/setup.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

git config core.hooksPath .githooks
git config commit.template .gitmessage
git config core.autocrlf false          # .gitattributes controla los finales de línea
git config fetch.prune true
git config push.autoSetupRemote true
git config pull.rebase true             # en ramas de trabajo: historia lineal
git config rebase.autoStash true
git config merge.conflictStyle zdiff3
git config rerere.enabled true

chmod +x .githooks/* scripts/git/*.sh 2>/dev/null || true
echo "✔ Hooks activos (.githooks) y plantilla de commit configurada."
echo "  Flujo: docs/08-flujo-git-y-versionado.md"
