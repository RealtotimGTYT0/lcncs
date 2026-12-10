@echo off
rem Makes a license key. Usage: make-license.bat "Buyer name" [days] [sites]
rem   make-license.bat "Cool Server"          never expires, 1 website
rem   make-license.bat "Cool Server" 30 2     30 days, 2 websites
cd /d "%~dp0"
if "%~1"=="" (echo Usage: make-license.bat "Buyer name" [days] [sites] & exit /b 1)
node tools\make-license.mjs %*
