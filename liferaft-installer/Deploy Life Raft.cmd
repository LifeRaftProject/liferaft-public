@echo off
setlocal
if "%~1"=="" (
  echo Drag a Life Raft v3 deployment YAML onto this command file.
  pause
  exit /b 1
)
set "NODE=%~dp0runtime\node.exe"
set "APP=%~dp0app\liferaft-installer\deploy.js"
if not exist "%APP%" set "APP=%~dp0deploy.js"
if not exist "%NODE%" set "NODE=node.exe"
"%NODE%" "%APP%" "%~1"
if errorlevel 1 pause
