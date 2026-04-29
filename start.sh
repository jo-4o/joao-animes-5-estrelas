#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/web"

if [ ! -d node_modules ]; then
    echo "As dependencias ainda nao foram instaladas."
    echo "Execute primeiro: ./install.sh"
    exit 1
fi

URL="http://127.0.0.1:4321"

# Detecta o comando de abrir navegador conforme o sistema
open_browser() {
    sleep 2
    if command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$URL" >/dev/null 2>&1 &
    elif command -v open >/dev/null 2>&1; then
        open "$URL" >/dev/null 2>&1 &
    elif command -v sensible-browser >/dev/null 2>&1; then
        sensible-browser "$URL" >/dev/null 2>&1 &
    fi
}
open_browser &

echo "================================================"
echo " Joao Animes 5 Estrelas - Servidor local"
echo "================================================"
echo
echo "O site esta abrindo no seu navegador..."
echo "Endereco: $URL"
echo
echo "Para encerrar, pressione Ctrl+C nesta janela."
echo

exec node server.js
