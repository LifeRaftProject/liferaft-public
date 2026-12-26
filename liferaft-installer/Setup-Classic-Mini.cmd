@echo off
setlocal
node.exe "%~dp0classic.js"
set "rc=%errorlevel%"
pause
exit /b %rc%
