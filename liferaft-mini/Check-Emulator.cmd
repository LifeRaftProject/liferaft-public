@echo off
setlocal
wsl.exe -d Ubuntu --cd "%~dp0firmware" -- python3 tests/emulator/snapshot.py > "%USERPROFILE%\.liferaft-build\mini\firmware\emulator-health.log" 2>&1
exit /b %errorlevel%
