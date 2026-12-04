@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

title SmartCampus AI Launcher

echo ==================================================
echo   SmartCampus AI - Starting All Services
echo ==================================================
echo.

:: 1. Ensure PostgreSQL (Prisma Dev on port 51214) is running
powershell -NoProfile -Command "$c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 51214); $c.Close(); exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
    echo [1/4] Starting PostgreSQL database ^(port 51214^)...
    call npm run db:dev
    if errorlevel 1 (
        echo [ERROR] Failed to start PostgreSQL via npm run db:dev.
        pause
        exit /b 1
    )
    powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { $c = New-Object Net.Sockets.TcpClient; try { $c.Connect('127.0.0.1', 51214); $c.Close(); exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"
    if errorlevel 1 (
        echo [ERROR] PostgreSQL did not become ready on port 51214.
        pause
        exit /b 1
    )
) else (
    echo [1/4] PostgreSQL ^(port 51214^) is already running.
)

:: Ensure database migrations are up to date
echo [DB] Verifying Prisma migrations...
call npm run db:migrate >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Prisma migration check failed. Run "npm run db:migrate" to inspect.
    pause
    exit /b 1
)

:: 2. Build if production artifacts are missing
if not exist "apps\api\dist\index.js" (
    echo [Build] Building solution ^(apps\api\dist\index.js not found^)...
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Build failed.
        pause
        exit /b 1
    )
) else if not exist "apps\web\.next\BUILD_ID" (
    echo [Build] Building web app ^(apps\web\.next\BUILD_ID not found^)...
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Build failed.
        pause
        exit /b 1
    )
)

:: 3. Start Python FastAPI AI Service (port 8000)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [2/4] Starting Python AI service ^(http://127.0.0.1:8000^)...
    if exist "services\ai\.venv\Scripts\python.exe" (
        start "SmartCampus AI Service (8000)" /min /D "%~dp0services\ai" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
    ) else (
        start "SmartCampus AI Service (8000)" /min /D "%~dp0services\ai" cmd /k "python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
    )
) else (
    echo [2/4] Python AI service ^(port 8000^) is already running.
)

:: 4. Start Node/Express API Server (port 4000)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://localhost:4000/health' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [3/4] Starting Backend API server ^(http://localhost:4000^)...
    start "SmartCampus API (4000)" /min /D "%~dp0apps\api" cmd /k "node dist/index.js"
) else (
    echo [3/4] Backend API server ^(port 4000^) is already running.
)

:: 5. Start Next.js Web App (port 3000)
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://localhost:3000/' -UseBasicParsing -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [4/4] Starting Next.js Web app ^(http://localhost:3000^)...
    start "SmartCampus Web (3000)" /min /D "%~dp0apps\web" cmd /k "npx next start -H localhost -p 3000"
) else (
    echo [4/4] Next.js Web app ^(port 3000^) is already running.
)

:: 6. Wait for AI, API, and Web to respond, then open browser
echo.
echo Waiting for SmartCampus AI services to become ready...
powershell -NoProfile -Command "$deadline = (Get-Date).AddSeconds(45); while ((Get-Date) -lt $deadline) { try { $ai = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/health' -UseBasicParsing -TimeoutSec 5; $api = Invoke-WebRequest -Uri 'http://localhost:4000/health' -UseBasicParsing -TimeoutSec 5; $web = Invoke-WebRequest -Uri 'http://localhost:3000/' -UseBasicParsing -TimeoutSec 5; if ($ai.StatusCode -eq 200 -and $api.StatusCode -eq 200 -and $web.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Seconds 1 }; exit 1"
if errorlevel 1 (
    echo [WARN] Services are taking longer than expected. Opening browser anyway...
) else (
    echo All services are ready!
)

echo Opening http://localhost:3000/ in your default browser...
start "" "http://localhost:3000/"
echo.
echo SmartCampus AI is running. You can close this launcher window now.
powershell -NoProfile -Command "Start-Sleep -Seconds 3" >nul 2>&1
exit /b 0
