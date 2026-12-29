@echo off
title Life Raft Installer
setlocal
set "NODE=%~dp0runtime\node.exe"
set "APP=%~dp0app\liferaft-installer\main.js"
if not exist "%APP%" set "APP=%~dp0main.js"
if not exist "%NODE%" set "NODE=node.exe"
if not exist "%APP%" (
  echo This copy is missing main.js. Extract the entire ZIP to a folder and try again.
  pause
  exit /b 1
)
where "%NODE%" >nul 2>nul || if not exist "%NODE%" (
  echo This copy of the installer is incomplete. Get the complete folder and try again.
  pause
  exit /b 1
)
"%NODE%" "%APP%"
if errorlevel 1 pause
