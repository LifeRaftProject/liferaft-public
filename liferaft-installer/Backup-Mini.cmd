@echo off
setlocal
node.exe "%~dp0usb.js" backup
set "rc=%errorlevel%"
pause
exit /b %rc%
