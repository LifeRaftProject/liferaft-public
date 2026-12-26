@echo off
setlocal
node.exe "%~dp0firmware\tools\regression.js" --network
set "rc=%errorlevel%"
echo Network exit code %rc%
pause
exit /b %rc%
