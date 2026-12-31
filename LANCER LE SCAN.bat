@echo off
cd /d %~dp0
findstr /C:"COLLE_TA_CLE_ICI" .env >nul && (echo Colle ta cle Discord dans le fichier qui s'ouvre, enregistre, puis relance. & notepad .env & pause & exit)
:boucle
node src\main.js --watch
if %errorlevel%==42 goto boucle
pause
