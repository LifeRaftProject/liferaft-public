@echo off
rem The quick tests, some minutes: layout of the code, common mistakes, every test of the program, and the network rules.
rem "Run automated tests.cmd" does these and many more.
title Life Raft: quick tests
call "%~dp0tools\ubuntu.cmd" "%~n0" default tools/dev/run-tests.sh quick
exit /b %ERRORLEVEL%
