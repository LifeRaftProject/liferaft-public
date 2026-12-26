@echo off
setlocal
node.exe "%~dp0firmware\tools\host-check.js"
set "rc=%errorlevel%"
echo Host test exit code %rc%
pause
exit /b %rc%
