@echo off
if not exist "%USERPROFILE%\.liferaft-build\mini\firmware\regression.lock" exit /b 1
wsl.exe -d Ubuntu --cd "%~dp0firmware" -- python3 tests/emulator/end-stalled.py
exit /b %errorlevel%
