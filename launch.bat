@echo off
echo ===============================================================================
echo   3D Rigging ^& Weight Paint Tool v3.0
echo ===============================================================================
echo.
echo Checking dependencies...

if not exist "node_modules\" (
    echo node_modules not found. Running npm install...
    call npm install
    echo.
)

echo Starting Vite development server...
echo Vite will open your default browser automatically at the chosen port.
echo Press Ctrl+C to stop the server.
echo ===============================================================================
echo.

REM --open lets Vite launch the browser at the ACTUAL URL/port it binds to
REM (5173, 5174, 5175, ... if earlier ports are in use). No hardcoded port.
npx vite --open

