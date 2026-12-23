@echo off
title Motion Render
cd /d "%~dp0"
if not exist "%~dp0node.exe" (
  echo Program ini harus diekstrak dulu: klik kanan file zip, pilih Extract All.
  pause
  exit /b 1
)
"%~dp0node.exe" "%~dp0agen.mjs"
pause
