#!/usr/bin/env bash
set -e

echo "================================================"
echo " Joao Animes 5 Estrelas - Instalador (Linux/Mac)"
echo "================================================"
echo

# --- Verifica se o Node.js esta instalado ---
if ! command -v node >/dev/null 2>&1; then
    echo "[ERRO] Node.js nao foi encontrado no seu computador."
    echo
    echo "Instale o Node.js LTS:"
    echo "   - Linux (Debian/Ubuntu): sudo apt install nodejs npm"
    echo "   - Linux (Fedora):        sudo dnf install nodejs npm"
    echo "   - macOS (Homebrew):      brew install node"
    echo "   - Ou pelo site oficial:  https://nodejs.org/"
    echo
    exit 1
fi

echo "[OK] Node.js detectado: $(node -v)"
echo

# --- Instala dependencias ---
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/web"

if [ ! -f package.json ]; then
    echo "[ERRO] Nao encontrei web/package.json. O projeto esta incompleto."
    exit 1
fi

echo "Instalando dependencias do projeto..."
echo "(isso pode demorar 1-2 minutos na primeira vez)"
echo

npm install --no-fund --no-audit

echo
echo "================================================"
echo " Instalacao concluida com sucesso!"
echo "================================================"
echo
echo "Para abrir o site, execute:  ./start.sh"
echo
