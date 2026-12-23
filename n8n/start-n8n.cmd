@echo off
setlocal
set "PATH=D:\tools\nodejs;%PATH%"
set "N8N_USER_FOLDER=D:\tools\n8n-data"
set "N8N_PORT=5678"
set "N8N_SECURE_COOKIE=false"
set "N8N_PERSONALIZATION_ENABLED=false"

echo [1/2] Ensuring Rubrica Sample & Crop Helper API is running on http://localhost:8787 ...
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8787/api/health | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "Rubrica Helper (8787)" /D "C:\new projects\rubrica_backend" /min cmd /c "set PATH=D:\tools\nodejs;%PATH% && node server.mjs"
  timeout /t 2 >nul
)

echo [2/2] Starting local n8n on http://localhost:5678 ...
cd /d "D:\tools\n8n-app"
call "D:\tools\n8n-app\node_modules\.bin\n8n.cmd" start
