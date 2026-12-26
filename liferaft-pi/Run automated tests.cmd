@echo off
rem Every test that needs no real Raspberry Pi: the quick ones, and then a card for a pretend Pi and all tests in it.
rem That takes about 45 minutes. It touches no real card, Pi or radio.
title Life Raft: all automated tests
call "%~dp0tools\ubuntu.cmd" "%~n0" root tools/dev/all-tests.sh %*
exit /b %ERRORLEVEL%
