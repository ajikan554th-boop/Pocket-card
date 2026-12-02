@echo off
cd /d "%~dp0"
title Photo Pack
if exist "gacha-windows.exe" (
  "gacha-windows.exe"
  goto :selesai
)
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 server.py
  goto :selesai
)
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py
  goto :selesai
)
echo.
echo File gacha-windows.exe dan Python tidak ditemukan.
echo Pastikan semua file hasil ekstrak zip ada di satu folder.
:selesai
pause
