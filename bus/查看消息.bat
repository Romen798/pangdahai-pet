@echo off
chcp 936 >nul
cd /d "%~dp0"
node tools\bus.js list
if errorlevel 1 (
  echo.
  echo 需要 Node.js。没装的话让对端在 DSH 里看，或者直接看文件夹。
)
echo.
pause
