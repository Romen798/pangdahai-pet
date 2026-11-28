@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
if not defined DSH_ELECTRON set "DSH_ELECTRON=%LOCALAPPDATA%\DshPet\runtime\electron.exe"
"%DSH_ELECTRON%" "%~dp0hook-push.js"
exit /b 0
