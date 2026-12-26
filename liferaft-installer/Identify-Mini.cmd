@echo off
setlocal
node.exe "%~dp0usb.js" identify
set "rc=%errorlevel%"
pause
exit /b %rc%
