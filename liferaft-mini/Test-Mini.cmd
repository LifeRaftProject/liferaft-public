@echo off
setlocal
node.exe "%~dp0firmware\tools\regression.js"
set "rc=%errorlevel%"
echo Regression exit code %rc%
pause
exit /b %rc%
