@echo off
title EVGO local test
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is needed once. The download page will open now.
  echo  Install the LTS version, then double-click START-Windows again.
  echo.
  start https://nodejs.org/en/download
  pause
  exit /b 1
)
if not exist node_modules\.evgo-ready (
  echo Setting up for the first time. This needs the internet and takes a few minutes...
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto failed
  echo ready> node_modules\.evgo-ready
)
node bench.mjs %*
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo  Something went wrong. Please send a photo of this window.
pause
exit /b 1
