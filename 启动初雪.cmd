@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo 需要本机安装 Node.js 20 或更高版本。
  pause
  exit /b 1
)
node.exe server.mjs --open
if errorlevel 1 pause
