@echo off
setlocal
node.exe "%~dp0picker.js"
set "rc=%errorlevel%"
pause
exit /b %rc%
