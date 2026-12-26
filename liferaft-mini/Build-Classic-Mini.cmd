@echo off
setlocal
node.exe "%~dp0firmware\tools\build-classic.js"
set "rc=%errorlevel%"
echo Build exit code %rc%
pause
exit /b %rc%
