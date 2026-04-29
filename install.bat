@echo off
setlocal
title Joao Animes 5 Estrelas - Instalacao

echo ================================================
echo  Joao Animes 5 Estrelas - Instalador (Windows)
echo ================================================
echo.

REM --- Verifica se o Node.js esta instalado ---
where node >nul 2>nul
if errorlevel 1 (
    echo [ERRO] Node.js nao foi encontrado no seu computador.
    echo.
    echo Por favor, instale o Node.js LTS pelo site oficial:
    echo     https://nodejs.org/
    echo.
    echo Depois de instalar, abra este instalador novamente.
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODEVER=%%v
echo [OK] Node.js detectado: %NODEVER%
echo.

REM --- Instala dependencias ---
cd /d "%~dp0web"
if not exist package.json (
    echo [ERRO] Nao encontrei web\package.json. O projeto esta incompleto.
    pause
    exit /b 1
)

echo Instalando dependencias do projeto...
echo (isso pode demorar 1-2 minutos na primeira vez)
echo.
call npm install --no-fund --no-audit
if errorlevel 1 (
    echo.
    echo [ERRO] Falha ao instalar dependencias.
    pause
    exit /b 1
)

echo.
echo ================================================
echo  Instalacao concluida com sucesso!
echo ================================================
echo.
echo Para abrir o site, de duplo clique em:  start.bat
echo.
pause
