#!/usr/bin/env bash
set -euo pipefail

# LaTeXNC Remote Devbox Setup Script (Ubuntu/Debian Linux)
# Installs a LaTeX compiler + PDF->PNG renderer (poppler-utils) for live preview in Antigravity Remote Projects.

echo "[LaTeXNC] Vérification des outils LaTeX dans ce devbox..."

NEED_APT=()
command -v pdflatex >/dev/null 2>&1 || NEED_APT+=(texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-lang-french texlive-bibtex-extra latexmk)
command -v pdftoppm >/dev/null 2>&1 || NEED_APT+=(poppler-utils)

if [ ${#NEED_APT[@]} -gt 0 ]; then
  echo "[LaTeXNC] Installation des paquets requis : ${NEED_APT[*]}"
  if command -v sudo >/dev/null 2>&1; then
    sudo DEBIAN_FRONTEND=noninteractive apt-get update -qq
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${NEED_APT[@]}"
  else
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${NEED_APT[@]}"
  fi
fi

# Register LaTeXNC globally inside the remote devbox if run from inside the plugin folder
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="${HOME}/.gemini/config/plugins/latexnc"
if [ "$SCRIPT_DIR" != "$TARGET_DIR" ]; then
  mkdir -p "${HOME}/.gemini/config/plugins"
  ln -sfn "$SCRIPT_DIR" "$TARGET_DIR"
  echo "[LaTeXNC] Plugin lié dans ${TARGET_DIR}"
fi

echo "[LaTeXNC] Prêt ! (pdflatex: $(command -v pdflatex || echo non), pdftoppm: $(command -v pdftoppm || echo non))"
