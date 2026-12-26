@echo off
rem Builds the program for this computer and for the Raspberry Pi from the source in this folder.
rem Nothing is put on a card or a Pi.
title Life Raft: build
call "%~dp0tools\ubuntu.cmd" "%~n0" default tools/dev/image/programs.sh %*
exit /b %ERRORLEVEL%
