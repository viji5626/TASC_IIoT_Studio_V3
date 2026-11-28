; -- TASC IIoT Studio - Rust/Tauri v2 + Native Windows Service Self-Contained Offline Installer (Inno Setup 7) --
#define MyAppName "TASC IIoT Studio"
#define MyAppVersion "2.12.0"
#define MyAppPublisher "TASC Industrial Automation"
#define MyAppURL "https://github.com/viji5626/TASC_IIoT_Studio_V3"
#define MyAppExeName "tasc-iiot-studio.exe"
#define MyServiceExeName "tasc-scada-service.exe"
#define MyServiceName "TascScadaCore"

#ifndef OutputFileName
  #define OutputFileName "TASC_IIoT_Studio_Tauri_v2.12.0_Offline_Setup"
#endif

[Setup]
AppId={{B4E7A910-63D2-4F55-9A3B-1E82C4D79012}
AppName={#MyAppName} (Native Tauri + Service Edition)
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=installer_output
OutputBaseFilename={#OutputFileName}
SetupIconFile=app.ico
WizardSmallImageFile=wizard_small.bmp
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
DisableProgramGroupPage=auto
CloseApplications=yes
RestartApplications=no
ArchitecturesInstallIn64BitMode=x64compatible
#if !defined(NoModels)
DiskSpanning=yes
SlicesPerDisk=1
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "installservice"; Description: "Install & Start Native Windows Service (TascScadaCore) for 24/7 Boot-Time SCADA Polling"; GroupDescription: "Windows Service Integration:"; Flags: checkedonce

[Dirs]
Name: "{commonappdata}\{#MyAppName}\data"; Permissions: users-modify
Name: "{commonappdata}\{#MyAppName}\data\logs"; Permissions: users-modify

[Files]
; Native Rust Binaries (Tauri WebView2 Host + Windows Service Supervisor)
Source: "staging_tauri\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\{#MyServiceExeName}"; DestDir: "{app}"; Flags: ignoreversion
#ifexist "staging_tauri\WebView2Loader.dll"
Source: "staging_tauri\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
#endif

; Backend bundle, config, icons, service helpers
Source: "staging_tauri\server.cjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\server.cjs.map"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "staging_tauri\app.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\tasc_core_config.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\service-install.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_tauri\service-uninstall.bat"; DestDir: "{app}"; Flags: ignoreversion

; Core staged web assets (Vite React + Three.js build)
Source: "staging_tauri\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs

; Bundled Offline Runtimes (Node.js, self-contained Python 3.14 + AI packages, llama-server, drivers)
Source: "staging_tauri\nodejs\*"; DestDir: "{app}\nodejs"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "staging_tauri\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "staging_tauri\python_engine\*"; DestDir: "{app}\python_engine"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "staging_tauri\python\*"; DestDir: "{app}\python"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "staging_tauri\runtimes\*"; DestDir: "{app}\runtimes"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "staging_tauri\public\*"; DestDir: "{app}\public"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

; Optional Offline System Prerequisites (Microsoft VC++ 2015-2022, SQL ODBC 18, WebView2 x64)
#ifexist "prereqs\VC_redist.x64.exe"
Source: "prereqs\VC_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif
#ifexist "prereqs\msodbcsql.msi"
Source: "prereqs\msodbcsql.msi"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif
#ifexist "prereqs\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
Source: "prereqs\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif

; Optional Bundled Offline AI GGUF Models & Laya Checkpoint Cache
#if !defined(NoModels)
Source: "staging_tauri\models\*"; DestDir: "{app}\models"; Flags: ignoreversion recursesubdirs createallsubdirs nocompression skipifsourcedoesntexist
#ifexist "staging_tauri\hf_cache\hub\models--convaiinnovations--laya"
Source: "staging_tauri\hf_cache\*"; DestDir: "{app}\hf_cache"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
#endif
#endif

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"; Comment: "Launch TASC IIoT Studio (Native WebView2)"
Name: "{group}\Register SCADA Core Service"; Filename: "{app}\service-install.bat"; IconFilename: "{app}\app.ico"
Name: "{group}\Remove SCADA Core Service"; Filename: "{app}\service-uninstall.bat"; IconFilename: "{app}\app.ico"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"; Tasks: desktopicon; Comment: "Launch TASC IIoT Studio"

[Run]
; 1. Install selected/missing system prerequisites (offline bundled, or online fallback if unbundled)
#ifexist "prereqs\VC_redist.x64.exe"
Filename: "{tmp}\VC_redist.x64.exe"; Parameters: "/install /quiet /norestart"; StatusMsg: "Installing Visual C++ 2015-2022 Redistributable (x64)..."; Flags: waituntilterminated; Check: ShouldInstallVC
#else
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $f=$env:TEMP+'\vc_redist.x64.exe'; Invoke-WebRequest -UseBasicParsing 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $f; Start-Process $f -ArgumentList '/install /quiet /norestart' -Wait"""; StatusMsg: "Downloading & Installing Visual C++ 2015-2022 x64..."; Flags: runhidden waituntilterminated; Check: ShouldInstallVC
#endif

#ifexist "prereqs\msodbcsql.msi"
Filename: "msiexec.exe"; Parameters: "/i ""{tmp}\msodbcsql.msi"" IACCEPTMSODBCSQLLICENSETERMS=YES /qn /norestart"; StatusMsg: "Installing Microsoft ODBC Driver 18 for SQL Server (x64)..."; Flags: waituntilterminated; Check: ShouldInstallOdbc
#else
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $f=$env:TEMP+'\msodbcsql.msi'; Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/?linkid=2378279' -OutFile $f; Start-Process msiexec.exe -ArgumentList ('/i \"'+$f+'\" IACCEPTMSODBCSQLLICENSETERMS=YES /qn /norestart') -Wait"""; StatusMsg: "Downloading & Installing SQL ODBC Driver 18..."; Flags: runhidden waituntilterminated; Check: ShouldInstallOdbc
#endif

#ifexist "prereqs\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
Filename: "{tmp}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"; Parameters: "/silent /install"; StatusMsg: "Installing Microsoft Edge WebView2 Runtime (x64 Offline)..."; Flags: waituntilterminated; Check: ShouldInstallWebView2
#else
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -Command ""[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $f=$env:TEMP+'\webview2.exe'; Invoke-WebRequest -UseBasicParsing 'https://go.microsoft.com/fwlink/?linkid=2124701' -OutFile $f; Start-Process $f -ArgumentList '/silent /install' -Wait"""; StatusMsg: "Downloading & Installing Edge WebView2 Runtime..."; Flags: runhidden waituntilterminated; Check: ShouldInstallWebView2
#endif

; 2. Stop previous service instance if upgrading, register TascScadaCore, and start it cleanly
Filename: "taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden waituntilterminated
Filename: "sc.exe"; Parameters: "stop {#MyServiceName}"; Flags: runhidden waituntilterminated; Check: ShouldInstallService
Filename: "{app}\{#MyServiceExeName}"; Parameters: "--install"; Flags: runhidden waituntilterminated; Check: ShouldInstallService
Filename: "sc.exe"; Parameters: "start {#MyServiceName}"; Flags: runhidden waituntilterminated; Check: ShouldInstallService

; 3. Launch Tauri desktop window after service starts
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\{#MyServiceExeName}"; Parameters: "--uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallTascScadaService"
Filename: "taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden waituntilterminated; RunOnceId: "StopTascTauriUi"

#define PrereqCheckWebView2
#define PrereqFullStudio
#include "scripts\prereq_check.iss"
