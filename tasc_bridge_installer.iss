; -- TASC Edge Bridge - Standalone Hardware Gateway + Native Windows Service Installer --
; Built with Inno Setup 7 for Web Studio & Headless Client Users (Port 3000)
#define MyAppName "TASC Edge Bridge"
#define MyAppVersion "3.1.0"
#define MyAppPublisher "TASC Industrial Automation"
#define MyAppURL "https://app.tascautomation.com"
#define MyAppExeName "TascEdgeBridge.exe"
#define MyServiceExeName "tasc-scada-service.exe"
#define MyServiceName "TascScadaCore"

[Setup]
AppId={{C78F5678-9B21-4EF8-A142-38EE781B2B67}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppPublisher}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=public\downloads
OutputBaseFilename=TASC_Edge_Bridge_Setup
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

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "installservice"; Description: "Install & Start Native Windows Service (TascScadaCore) for 24/7 Boot-Time PLC Bridging"; GroupDescription: "Windows Service Integration:"; Flags: checkedonce
Name: "startwithwindows"; Description: "Start TASC Edge Bridge Tray Status Companion on Login"; GroupDescription: "System Integration:"; Flags: unchecked

[Dirs]
Name: "{commonappdata}\TASC IIoT Studio\data"; Permissions: users-modify
Name: "{commonappdata}\TASC IIoT Studio\data\logs"; Permissions: users-modify

[Files]
; Native Rust Windows Service + Tray Companion GUI
Source: "staging_bridge\{#MyServiceExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\app.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\tasc_core_config.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\bridge-service-install.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\bridge-service-uninstall.bat"; DestDir: "{app}"; Flags: ignoreversion

; Production Server Bridge Script (includes Modbus, S7, MELSEC, EtherNet/IP, OPC UA, SQL, WebSockets)
Source: "staging_bridge\server.cjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "staging_bridge\server.cjs.map"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist

; Bundled Node.js Runtime & Driver Modules (Offline Standalone)
Source: "staging_bridge\nodejs\*"; DestDir: "{app}\nodejs"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "staging_bridge\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs
#ifexist "prereqs\VC_redist.x64.exe"
Source: "prereqs\VC_redist.x64.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif
#ifexist "prereqs\msodbcsql.msi"
Source: "prereqs\msodbcsql.msi"; DestDir: "{tmp}"; Flags: deleteafterinstall
#endif

[Icons]
Name: "{group}\{#MyAppName} (Status Tray)"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"
Name: "{group}\Register Bridge Windows Service"; Filename: "{app}\bridge-service-install.bat"; IconFilename: "{app}\app.ico"
Name: "{group}\Remove Bridge Windows Service"; Filename: "{app}\bridge-service-uninstall.bat"; IconFilename: "{app}\app.ico"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"; Tasks: desktopicon
Name: "{commonstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app.ico"; Tasks: startwithwindows

[Run]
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
Filename: "taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden waituntilterminated
Filename: "sc.exe"; Parameters: "stop {#MyServiceName}"; Flags: runhidden waituntilterminated; Check: ShouldInstallService
Filename: "{app}\{#MyServiceExeName}"; Parameters: "--install"; Flags: runhidden waituntilterminated; Check: ShouldInstallService
Filename: "sc.exe"; Parameters: "start {#MyServiceName}"; Flags: runhidden waituntilterminated; Check: ShouldInstallService
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "taskkill.exe"; Parameters: "/F /IM {#MyAppExeName}"; Flags: runhidden waituntilterminated; RunOnceId: "StopBridgeTray"
Filename: "{app}\{#MyServiceExeName}"; Parameters: "--uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "UninstallBridgeService"

#include "scripts\prereq_check.iss"
