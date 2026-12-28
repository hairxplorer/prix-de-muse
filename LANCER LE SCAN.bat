@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Prix de Muse - scan en continu
echo.
echo   Prix de Muse - detecteur d'erreurs de prix
echo   Amazon, Dealabs, Telegram, boutiques. Ctrl+C pour arreter.
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js introuvable. Installe Node 20 ou plus depuis https://nodejs.org
  pause
  exit /b 1
)
if exist ".git" (
  echo   Mise a jour depuis GitHub...
  git pull --quiet 2>nul
)
node src\main.js --watch
pause
