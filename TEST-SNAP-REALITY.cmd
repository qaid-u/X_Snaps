@echo off
cd /d "%~dp0" || exit /b 1
call npm run electron:dev
if errorlevel 1 pause
