@echo off
title CrysText Studio - Web App Launcher
echo ====================================================
echo             CrysText Studio Startup
echo ====================================================
echo.

:: Check if Python is installed
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Python is not installed or not in system PATH.
    echo Please install Python 3.10+ and select "Add Python to PATH" during setup.
    pause
    exit /b 1
)

echo [INFO] Python found. Checking required web dependencies...
echo.

:: Check for Flask
python -c "import flask" >nul 2>&1
if %errorlevel% neq 0 (
    echo [INFO] Installing Flask...
    pip install flask
) else (
    echo [INFO] Flask library is already installed.
)

:: Check for Requests
python -c "import requests" >nul 2>&1
if %errorlevel% neq 0 (
    echo [INFO] Installing Requests...
    pip install requests
) else (
    echo [INFO] Requests library is already installed.
)

echo.
echo [INFO] Dependencies verified. Starting backend server...
echo [INFO] Automatically launching browser at http://127.0.0.1:5000 in 2 seconds...
echo.

:: Launch browser in background after 2 seconds delay
start /b cmd /c "timeout /t 2 >nul && start http://127.0.0.1:5000"

:: Start the python server
python webapp/app.py

if %errorlevel% neq 0 (
    echo.
    echo [WARNING] Server stopped or failed to bind to port 5000.
    echo Trying fallback port 5001. Opening http://127.0.0.1:5001...
    start http://127.0.0.1:5001
)

pause
