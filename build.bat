@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Build NEXORA Windows Installer

rem If this launcher is at the extracted ZIP's top level, enter the actual project folder.
if exist "%~dp0package.json" goto project_root
if exist "%~dp0nexora-feat-dash0-telemetry\package.json" (
  cd /d "%~dp0nexora-feat-dash0-telemetry"
  goto project_root
)

echo ERROR: Could not find the NEXORA project root.
echo.
echo Keep the complete extracted folder structure. The folder containing
 echo package.json, apps, packages, scripts and desktop is the project root.
echo Do not copy build.bat by itself onto your Desktop.
echo.
echo Searched from: %~dp0
pause
exit /b 1

:project_root
if not exist "packages\telemetry\package.json" goto missingfiles
if not exist "apps\market-data\package.json" goto missingfiles
if not exist "apps\web\package.json" goto missingfiles
if not exist "scripts\prepare-desktop.cjs" goto missingfiles

echo ==========================================
echo          NEXORA WINDOWS BUILD
echo ==========================================
echo Project folder: %CD%
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed. Install Node.js 22.15 or newer.
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo ERROR: npm was not found. Reinstall Node.js with npm included.
  pause
  exit /b 1
)
node -v
npm -v

echo.
echo [1/4] Installing dependencies from the project root...
call npm install
if errorlevel 1 goto failed

echo.
echo [2/4] Building telemetry package...
call npm run build --prefix packages/telemetry
if errorlevel 1 goto failed

echo.
echo [3/4] Building market-data and web applications...
call npm run build --prefix apps/market-data
if errorlevel 1 goto failed
call npm run build --prefix apps/web
if errorlevel 1 goto failed

echo.
echo Preparing desktop server...
call node scripts\prepare-desktop.cjs
if errorlevel 1 goto failed

echo.
echo [4/4] Creating Windows installer...
call npx electron-builder --win nsis
if errorlevel 1 goto failed

echo.
echo BUILD COMPLETE.
echo Installer location: %CD%\release\
pause
exit /b 0

:missingfiles
echo ERROR: The extracted project is incomplete or the wrong folder was opened.
echo Expected packages\telemetry, apps\market-data, apps\web and scripts\prepare-desktop.cjs.
echo Extract the entire ZIP again and run the top-level build.bat.
pause
exit /b 1

:failed
echo.
echo BUILD FAILED. Copy the first npm error and the stage name above.
pause
exit /b 1
