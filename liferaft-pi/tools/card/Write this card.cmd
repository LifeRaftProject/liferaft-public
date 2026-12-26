@echo off
rem Puts Life Raft on a memory card. It erases the card, after you have typed a word.
title Life Raft: write this card
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\card.ps1" fresh -Folder "%~dp0."
set "status=%ERRORLEVEL%"
timeout /t 20
exit /b %status%
