@echo off
rem Opens Life Raft 2 on this computer, with pretend Wi-Fi.
rem Close this window to stop it.
title Life Raft: preview
call "%~dp0tools\ubuntu.cmd" "%~n0" default tools/preview.sh %*
exit /b %ERRORLEVEL%
