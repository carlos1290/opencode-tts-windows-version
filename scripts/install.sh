#!/usr/bin/env bash
# Instala el plugin TTS en la configuración local de OpenCode (copia, sin symlink).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${TTS_PLUGIN_TARGET:-${HOME}/.config/opencode/plugins/tts}"

mkdir -p "$TARGET"

# Copia los archivos runtime (.ts) a la carpeta del plugin. No pisa otra cosa.
shopt -s nullglob
for file in "$REPO_DIR"/src/*.ts; do
  cp "$file" "$TARGET/"
done

echo "Instalado en $TARGET"
echo "Reiniciá OpenCode para recargar el plugin."
