@echo off
cd /d "%~dp0"
call npm install
if errorlevel 1 pause & exit /b 1
call npm run build
if errorlevel 1 pause & exit /b 1
call node scripts\prepare-desktop.cjs
if errorlevel 1 pause & exit /b 1
call npx electron desktop\main.cjs
pause
