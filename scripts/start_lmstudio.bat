@echo off
title LM Studio Server (TASC IIoT)
echo ====================================================
echo   Starting LM Studio Local Server on Port 1234...
echo ====================================================
cd /d "%USERPROFILE%"
set "PATH=%USERPROFILE%\.lmstudio\bin;%PATH%"

tasklist /FI "IMAGENAME eq LM Studio.exe" 2>nul | findstr /I "LM Studio.exe" >nul
if errorlevel 1 (
  echo Launching LM Studio desktop application...
  if exist "C:\Users\Public\Desktop\LM Studio.lnk" (
    explorer.exe "C:\Users\Public\Desktop\LM Studio.lnk"
  ) else if exist "C:\Program Files\AMD\AI_Bundle\LMStudio\LM Studio.exe" (
    explorer.exe "C:\Program Files\AMD\AI_Bundle\LMStudio\LM Studio.exe"
  )
  ping 127.0.0.1 -n 6 >nul
)

echo Starting local model service...
lms server start
