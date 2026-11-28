# TASC IIoT Studio - Rust + Tauri v2 + Native Windows Service Staging Script
# Non-destructive: stages into staging_tauri\ without altering existing staging\ or Electron workflows.

param(
    [switch]$SkipWebBuild,
    [switch]$SkipCargoBuild
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\.."
Set-Location $root

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "   TASC IIoT Studio - Rust/Tauri & Native Service Stager" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan

# 1. Build frontend & production server bundle
if (-not $SkipWebBuild -or -not (Test-Path "$root\dist\index.html") -or -not (Test-Path "$root\dist\server.cjs")) {
    Write-Host "[*] Building desktop frontend and server bundle (npm run build:desktop)..." -ForegroundColor Yellow
    npm run build:desktop
    if ($LASTEXITCODE -ne 0) {
        throw "npm run build:desktop failed"
    }
}

# 2. Build Rust binaries (tasc-iiot-studio.exe & tasc-scada-service.exe)
if (-not $SkipCargoBuild) {
    Write-Host "[*] Compiling Rust Tauri app & Windows Service binaries..." -ForegroundColor Yellow
    cargo build --release --offline --manifest-path "$root\src-tauri\Cargo.toml"
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release failed"
    }
}

$tauriTarget = "$root\src-tauri\target\release"
$studioExe = "$tauriTarget\tasc-iiot-studio.exe"
$serviceExe = "$tauriTarget\tasc-scada-service.exe"

if (-not (Test-Path $studioExe) -or -not (Test-Path $serviceExe)) {
    throw "Missing Rust release binaries under $tauriTarget"
}

# 3. Prepare staging_tauri\
$stageDir = "$root\staging_tauri"
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

Write-Host "[*] Staging Rust binaries..." -ForegroundColor Yellow
Copy-Item $studioExe "$stageDir\tasc-iiot-studio.exe" -Force
Copy-Item $serviceExe "$stageDir\tasc-scada-service.exe" -Force

if (Test-Path "$tauriTarget\WebView2Loader.dll") {
    Copy-Item "$tauriTarget\WebView2Loader.dll" "$stageDir\WebView2Loader.dll" -Force
}

# 4. Refresh dist and server bundle
Write-Host "[*] Staging web assets & server.cjs..." -ForegroundColor Yellow
if (Test-Path "$stageDir\dist") {
    Remove-Item "$stageDir\dist" -Recurse -Force
}
Copy-Item "$root\dist" "$stageDir\dist" -Recurse -Force
Copy-Item "$root\dist\server.cjs" "$stageDir\server.cjs" -Force
if (Test-Path "$root\dist\server.cjs.map") {
    Copy-Item "$root\dist\server.cjs.map" "$stageDir\server.cjs.map" -Force
}

# 5. Core metadata, icons, and config
foreach ($file in @("app.ico", "wizard_small.bmp", "tasc_core_config.json", "package.json")) {
    if (Test-Path "$root\$file") {
        Copy-Item "$root\$file" "$stageDir\$file" -Force
    }
}

# 6. Helper service batch scripts
@'
@echo off
cd /d "%~dp0"
"%~dp0tasc-scada-service.exe" --install
sc.exe start TascScadaCore
'@ | Set-Content -Path "$stageDir\service-install.bat" -Encoding ASCII

@'
@echo off
cd /d "%~dp0"
"%~dp0tasc-scada-service.exe" --uninstall
'@ | Set-Content -Path "$stageDir\service-uninstall.bat" -Encoding ASCII

# 7. Sync public, python_engine, runtimes, offline Node/Python/models (omit broken host-bound venv)
if (Test-Path "$stageDir\venv") {
    Remove-Item -Path "$stageDir\venv" -Recurse -Force -ErrorAction SilentlyContinue
}

$dirMappings = @(
    @{ src = "$root\public"; dst = "$stageDir\public" },
    @{ src = "$root\python_engine"; dst = "$stageDir\python_engine" },
    @{ src = "$root\runtimes"; dst = "$stageDir\runtimes" },
    @{ src = "$root\staging\nodejs"; dst = "$stageDir\nodejs" },
    @{ src = "$root\staging\node_modules"; dst = "$stageDir\node_modules" },
    @{ src = "$root\staging\python"; dst = "$stageDir\python" },
    @{ src = "$root\models"; dst = "$stageDir\models" }
)

foreach ($map in $dirMappings) {
    if (Test-Path $map.src) {
        Write-Host "[*] Syncing $($map.src) -> $($map.dst)..." -ForegroundColor DarkCyan
        New-Item -ItemType Directory -Path $map.dst -Force | Out-Null
        $null = robocopy $map.src $map.dst /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS /XD __pycache__
        if ($LASTEXITCODE -ge 8) {
            throw "robocopy failed for $($map.src) with exit code $LASTEXITCODE"
        }
    }
}

# If repo-level node_modules should supplement when staging\node_modules wasn't populated
if (-not (Test-Path "$stageDir\node_modules\express") -and (Test-Path "$root\node_modules")) {
    Write-Host "[*] Copying production root node_modules..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Path "$stageDir\node_modules" -Force | Out-Null
    $null = robocopy "$root\node_modules" "$stageDir\node_modules" /E /R:1 /W:1 /NFL /NDL /NJH /NJS
}

# 8. Make bundled Python 3.14 100% self-contained with AI packages (laya, chromadb, llama_cpp, torch)
$userSite = "$env:APPDATA\Python\Python314\site-packages"
$hostPython = "C:\Python314\python.exe"
$stagedPython = "$stageDir\python\python.exe"
$stagedSite = "$stageDir\python\Lib\site-packages"
if ((Test-Path $userSite) -and (Test-Path $stagedPython)) {
    $helperPy = if (Test-Path $hostPython) { $hostPython } else { $stagedPython }
    Write-Host "[*] Syncing self-contained Python AI packages -> $stagedSite..." -ForegroundColor Yellow
    & $helperPy "$root\scripts\stage_python_ai_deps.py" $userSite $stagedSite
    if ($LASTEXITCODE -ne 0) {
        throw "stage_python_ai_deps.py failed"
    }
    Write-Host "[*] Verifying isolated Python AI imports (-s, zero host user-site)..." -ForegroundColor DarkCyan
    & $stagedPython -s -c "import laya, llama_cpp, chromadb, torch; print('[+] Python isolated AI check OK')"
    if ($LASTEXITCODE -ne 0) {
        throw "Isolated staged Python AI import check failed"
    }
}

# 9. Sync offline Laya HuggingFace checkpoint cache if present
$hfLaya = "$env:USERPROFILE\.cache\huggingface\hub\models--convaiinnovations--laya"
if (Test-Path $hfLaya) {
    $hfDst = "$stageDir\hf_cache\hub\models--convaiinnovations--laya"
    Write-Host "[*] Syncing offline Laya HF checkpoint -> $hfDst..." -ForegroundColor DarkCyan
    New-Item -ItemType Directory -Path $hfDst -Force | Out-Null
    $null = robocopy $hfLaya $hfDst /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy failed for hf_cache with exit code $LASTEXITCODE"
    }
}

# Ensure writable seed data directory exists
New-Item -ItemType Directory -Path "$stageDir\data" -Force | Out-Null

Write-Host "------------------------------------------------------------------" -ForegroundColor Cyan
Write-Host "   Tauri + Native Windows Service Staging Complete!" -ForegroundColor Green
Write-Host "   Tauri Desktop App:    staging_tauri\tasc-iiot-studio.exe" -ForegroundColor Green
Write-Host "   Windows Core Service: staging_tauri\tasc-scada-service.exe" -ForegroundColor Green
Write-Host "   Python Runtime (-s):  staging_tauri\python\python.exe (self-contained)" -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Cyan
