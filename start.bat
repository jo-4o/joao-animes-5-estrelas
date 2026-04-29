@echo off
setlocal
title Joao Animes 5 Estrelas

cd /d "%~dp0web"

if not exist node_modules (
    echo As dependencias ainda nao foram instaladas.
    echo Execute primeiro o arquivo "install.bat".
    echo.
    pause
    exit /b 1
)

REM Abre o navegador apos 2 segundos (depois que o servidor subiu)
start "" /B cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:4321"

echo ================================================
echo  Joao Animes 5 Estrelas - Servidor local
echo ================================================
echo.
echo O site esta abrindo no seu navegador...
echo Endereco: http://127.0.0.1:4321
echo.
echo Para fechar o site, basta fechar esta janela.
echo.

node server.js
