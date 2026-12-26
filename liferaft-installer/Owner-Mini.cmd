@echo off
setlocal
node.exe "%~dp0owner.js" %1
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
