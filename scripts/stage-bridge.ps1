# TASC Edge Bridge - Standalone Hardware Gateway Stager (Rust Windows Service + Tray Companion)
# Packages server.cjs, offline Node.js, production PLC drivers, tasc-scada-service.exe, and TascEdgeBridge.exe into staging_bridge\

param(
    [switch]$SkipServerBuild,
    [switch]$SkipCargoBuild
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\.."
Set-Location $root

Write-Host "==================================================================" -ForegroundColor Cyan
Write-Host "   TASC Edge Bridge - Native Service + Tray Stager" -ForegroundColor Cyan
Write-Host "==================================================================" -ForegroundColor Cyan

# 1. Build backend server bundle
if (-not $SkipServerBuild -or -not (Test-Path "$root\dist\server.cjs")) {
    Write-Host "[*] Building latest server.cjs bundle..." -ForegroundColor Yellow
    npx esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to bundle server.cjs"
    }
}

# 2. Build Rust Windows Service (tasc-scada-service.exe)
$serviceExe = "$root\src-tauri\target\release\tasc-scada-service.exe"
if (-not $SkipCargoBuild -or -not (Test-Path $serviceExe)) {
    Write-Host "[*] Building Rust Windows Service binary (tasc-scada-service)..." -ForegroundColor Yellow
    cargo build --release --offline --bin tasc-scada-service --manifest-path "$root\src-tauri\Cargo.toml"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to build tasc-scada-service.exe"
    }
}

# 3. Compile updated service-aware TascEdgeBridge.exe tray companion
Write-Host "[*] Compiling TascEdgeBridge.exe tray companion..." -ForegroundColor Yellow
$cscPath = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path "$root\dist")) { New-Item -ItemType Directory -Path "$root\dist" -Force | Out-Null }
& $cscPath /target:winexe /out:"$root\dist\TascEdgeBridge.exe" /win32icon:"$root\app.ico" /r:System.Windows.Forms.dll,System.Drawing.dll "$root\bridge_tray\TascEdgeBridge.cs"
if ($LASTEXITCODE -ne 0) {
    throw "Failed to compile TascEdgeBridge.exe"
}

# 4. Stage into staging_bridge\
$stageDir = "$root\staging_bridge"
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

Copy-Item "$serviceExe" "$stageDir\tasc-scada-service.exe" -Force
Copy-Item "$root\dist\TascEdgeBridge.exe" "$stageDir\TascEdgeBridge.exe" -Force
Copy-Item "$root\dist\server.cjs" "$stageDir\server.cjs" -Force
if (Test-Path "$root\dist\server.cjs.map") {
    Copy-Item "$root\dist\server.cjs.map" "$stageDir\server.cjs.map" -Force
}

foreach ($file in @("app.ico", "wizard_small.bmp", "package.json", "tasc_core_config.json")) {
    if (Test-Path "$root\$file") {
        Copy-Item "$root\$file" "$stageDir\$file" -Force
    }
}

@'
@echo off
cd /d "%~dp0"
"%~dp0tasc-scada-service.exe" --install
sc.exe start TascScadaCore
'@ | Set-Content -Path "$stageDir\bridge-service-install.bat" -Encoding ASCII

@'
@echo off
cd /d "%~dp0"
"%~dp0tasc-scada-service.exe" --uninstall
'@ | Set-Content -Path "$stageDir\bridge-service-uninstall.bat" -Encoding ASCII

# 5. Copy offline Node.js runtime & production node_modules (no Python/models/dist UI needed)
foreach ($map in @(
    @{ src = "$root\staging\nodejs"; dst = "$stageDir\nodejs" },
    @{ src = "$root\staging\node_modules"; dst = "$stageDir\node_modules" }
)) {
    if (Test-Path $map.src) {
        Write-Host "[*] Syncing $($map.src) -> $($map.dst)..." -ForegroundColor DarkCyan
        New-Item -ItemType Directory -Path $map.dst -Force | Out-Null
        $null = robocopy $map.src $map.dst /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS
        if ($LASTEXITCODE -ge 8) {
            throw "robocopy failed for $($map.src) with exit code $LASTEXITCODE"
        }
    }
}

if (-not (Test-Path "$stageDir\node_modules\express") -and (Test-Path "$root\node_modules")) {
    Write-Host "[*] Syncing production root node_modules into staging_bridge..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Path "$stageDir\node_modules" -Force | Out-Null
    $null = robocopy "$root\node_modules" "$stageDir\node_modules" /E /R:1 /W:1 /NFL /NDL /NJH /NJS
}

# Keep bridge_dist standalone binaries fresh too
if (Test-Path "$root\bridge_dist") {
    Copy-Item "$root\dist\TascEdgeBridge.exe" "$root\bridge_dist\TascEdgeBridge.exe" -Force
    Copy-Item "$serviceExe" "$root\bridge_dist\tasc-scada-service.exe" -Force
}

Write-Host "------------------------------------------------------------------" -ForegroundColor Cyan
Write-Host "   TASC Edge Bridge Staging Complete!" -ForegroundColor Green
Write-Host "   Service Binary: staging_bridge\tasc-scada-service.exe" -ForegroundColor Green
Write-Host "   Tray Companion: staging_bridge\TascEdgeBridge.exe" -ForegroundColor Green
Write-Host "   Bridge Core:    staging_bridge\server.cjs" -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Cyan
