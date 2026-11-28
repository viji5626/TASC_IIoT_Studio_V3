@echo off
title Ollama Server (TASC IIoT)
set PORT=%1
if "%PORT%"=="" set PORT=11434

echo ====================================================
echo   Starting Ollama Server with CORS on Port %PORT%
echo ====================================================
cd /d "%USERPROFILE%"

set "PATH=%LOCALAPPDATA%\AMD\AI_Bundle\Ollama;%LOCALAPPDATA%\Programs\Ollama;C:\Program Files\Ollama;%PATH%"

set OLLAMA_ORIGINS=*
set OLLAMA_HOST=127.0.0.1:%PORT%

ollama serve
