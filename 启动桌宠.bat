@echo off
chcp 936 >nul
setlocal
set SRC=%~dp0
set DST=%LOCALAPPDATA%\DshPet

if not exist "%SRC%runtime\electron.exe" (
  echo 找不到 runtime，共享盘文件不完整
  pause
  exit /b 1
)

robocopy "%SRC%app" "%DST%\app" /MIR /NFL /NDL /NJH /NJS /NP >nul
robocopy "%SRC%runtime" "%DST%\runtime" /MIR /NFL /NDL /NJH /NJS /NP >nul

start "" "%DST%\runtime\electron.exe" "%DST%\app"
exit /b 0
