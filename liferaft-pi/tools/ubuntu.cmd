@echo off
rem For the launchers in the folder above: runs a script of this project in Ubuntu, and ends with the status it ended with.
rem
rem     call tools\ubuntu.cmd "NAME OF THE LAUNCHER" USER SCRIPT [WORDS...]
rem
rem 0 is good. 75 means that another build is running. 90 means that Ubuntu didn't start, so nothing was done. Windows itself
rem can also give very large or negative numbers, so ask for "not 0" and never for "1 or more".
rem After a double click the window waits for a key at the end. LIFERAFT_NO_PAUSE=1 leaves that out.
setlocal
set "launcher=%~1"
set "user=%~2"
set "userarg=-u %user%"
if /i "%user%"=="default" set "userarg="
set "script=%~3"
set "distro=%LIFERAFT_UBUNTU%"
if not defined distro set "distro=Ubuntu"
set "words="
:word
if "%~4"=="" goto wake
set "words=%words% %4"
shift /4
goto word

rem Ubuntu sometimes doesn't answer at once when it has been off.
:wake
set /a tries=0
:again
wsl.exe -d %distro% %userarg% -- true >nul 2>nul
if "%ERRORLEVEL%"=="0" goto there
set /a tries+=1
if %tries% geq 3 goto absent
ping -n 6 127.0.0.1 >nul
goto again
:absent
echo Ubuntu didn't start, so nothing was done. Windows says about it:
wsl.exe -d %distro% %userarg% -- true
set "status=90"
goto end

:there
wsl.exe -d %distro% %userarg% --cd "%~dp0.." -- bash "%script%" %words%
set "status=%ERRORLEVEL%"
:end
echo.
if "%status%"=="0" (echo %launcher%: good.) else (echo %launcher%: not good. It ended with status %status%.)
if defined LIFERAFT_NO_PAUSE goto leave
set "how=%CMDCMDLINE:"=%"
echo "%how%" | findstr /i /l /c:"%launcher%.cmd" >nul && pause
:leave
endlocal & exit /b %status%
