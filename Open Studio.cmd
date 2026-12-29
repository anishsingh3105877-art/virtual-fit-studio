@echo off
setlocal
node "%~dp0server.mjs" --dev-local --open
if errorlevel 1 pause
