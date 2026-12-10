@echo off
rem First-time setup. Usage: setup.bat https://license.yourdomain.com
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 20 or newer is needed: https://nodejs.org & exit /b 1)
if "%~1"=="" (node tools\setup.mjs) else (node tools\setup.mjs --url "%~1")
pause
