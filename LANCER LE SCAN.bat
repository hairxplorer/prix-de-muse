@echo off
cd /d %~dp0
:boucle
node src\main.js --watch
timeout /t 10 /nobreak >nul
goto boucle
