[Code]
var
  // Page 1: System Readiness Check
  PrereqPage: TWizardPage;
  PrereqMemo: TNewMemo;
  PrereqSummaryLabel: TNewStaticText;
  BtnReCheck: TNewButton;
  BtnInstallMissing: TNewButton;

  // Page 2: Select / Unselect & Live Software Impact
  PrereqImpactPage: TWizardPage;
  PrereqChecklist: TNewCheckListBox;
  PrereqImpactTitle: TNewStaticText;
  PrereqImpactMemo: TNewMemo;

  // Component indices inside PrereqChecklist (-1 if not applicable)
  IdxVC: Integer;
  IdxOdbc: Integer;
  IdxWebView2: Integer;
  IdxService: Integer;

  // Runtime install flags honored by [Run] and unattended /VERYSILENT installs
  InstallVCFlag: Boolean;
  InstallOdbcFlag: Boolean;
  InstallWebView2Flag: Boolean;
  InstallServiceFlag: Boolean;
  ChecklistInitialized: Boolean;

function GetVCRedistVersion(var VersionOut: String): Boolean;
var
  Installed: Cardinal;
begin
  Result := False;
  VersionOut := '';
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', Installed) then
  begin
    if Installed = 1 then
    begin
      Result := True;
      if not RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Version', VersionOut) then
        VersionOut := '14.x (Installed)';
    end;
  end;
end;

function NeedsVCRedist(): Boolean;
var
  Ver: String;
begin
  Result := not GetVCRedistVersion(Ver);
end;

function GetWebView2Version(var VersionOut: String): Boolean;
begin
  Result := False;
  VersionOut := '';
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', VersionOut) and (VersionOut <> '') then
    Result := True
  else if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', VersionOut) and (VersionOut <> '') then
    Result := True;
end;

function NeedsWebView2(): Boolean;
var
  Ver: String;
begin
  Result := not GetWebView2Version(Ver);
end;

function HasSqlOdbcDriver(var DriverNameOut: String): Boolean;
var
  Dummy: String;
begin
  Result := False;
  DriverNameOut := '';
  if RegQueryStringValue(HKLM, 'SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers', 'ODBC Driver 18 for SQL Server', Dummy) then
  begin
    Result := True;
    DriverNameOut := 'ODBC Driver 18 for SQL Server';
  end
  else if RegQueryStringValue(HKLM, 'SOFTWARE\ODBC\ODBCINST.INI\ODBC Drivers', 'ODBC Driver 17 for SQL Server', Dummy) then
  begin
    Result := True;
    DriverNameOut := 'ODBC Driver 17 for SQL Server';
  end;
end;

function NeedsSqlOdbc(): Boolean;
var
  Dummy: String;
begin
  Result := not HasSqlOdbcDriver(Dummy);
end;

function IsScadaServiceRegistered(): Boolean;
var
  ImgPath: String;
begin
  Result := RegQueryStringValue(HKLM, 'SYSTEM\CurrentControlSet\Services\TascScadaCore', 'ImagePath', ImgPath) and (ImgPath <> '');
end;

// [Run] gates (combine host missing check + user tick selection)
function ShouldInstallVC(): Boolean;
begin
  Result := InstallVCFlag and NeedsVCRedist();
end;

function ShouldInstallOdbc(): Boolean;
begin
  Result := InstallOdbcFlag and NeedsSqlOdbc();
end;

function ShouldInstallWebView2(): Boolean;
begin
  Result := InstallWebView2Flag and NeedsWebView2();
end;

function ShouldInstallService(): Boolean;
begin
  Result := InstallServiceFlag and WizardIsTaskSelected('installservice');
end;

function DownloadViaPowerShell(const Url, DestFile: String): Boolean;
var
  Cmd: String;
  ResultCode: Integer;
begin
  Cmd := '-NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri ''' + Url + ''' -OutFile ''' + DestFile + '''"';
  Result := Exec('powershell.exe', Cmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0) and FileExists(DestFile);
end;

function RunOnlineOdbcInstall(): Boolean;
var
  MsiPath: String;
  ResultCode: Integer;
begin
  Result := False;
  MsiPath := ExpandConstant('{tmp}\msodbcsql_online.msi');
  if DownloadViaPowerShell('https://go.microsoft.com/fwlink/?linkid=2378279', MsiPath) then
    Result := Exec('msiexec.exe', '/i "' + MsiPath + '" IACCEPTMSODBCSQLLICENSETERMS=YES /qn /norestart', '', SW_SHOW, ewWaitUntilTerminated, ResultCode) and ((ResultCode = 0) or (ResultCode = 3010));
end;

function RunOnlineVCInstall(): Boolean;
var
  ExePath: String;
  ResultCode: Integer;
begin
  Result := False;
  ExePath := ExpandConstant('{tmp}\vc_redist_online.exe');
  if DownloadViaPowerShell('https://aka.ms/vs/17/release/vc_redist.x64.exe', ExePath) then
    Result := Exec(ExePath, '/install /quiet /norestart', '', SW_SHOW, ewWaitUntilTerminated, ResultCode) and ((ResultCode = 0) or (ResultCode = 3010));
end;

function RunOnlineWebView2Install(): Boolean;
var
  ExePath: String;
  ResultCode: Integer;
begin
  Result := False;
  ExePath := ExpandConstant('{tmp}\webview2_online.exe');
  if DownloadViaPowerShell('https://go.microsoft.com/fwlink/?linkid=2124701', ExePath) then
    Result := Exec(ExePath, '/silent /install', '', SW_SHOW, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
end;

procedure RefreshPrereqReport();
var
  Report: String;
  Ver: String;
  OdbcName: String;
  MissingAny: Boolean;
begin
  MissingAny := False;
  Report := '';

  if IsWin64 then
    Report := Report + '[PASS] Windows 64-bit (x64) OS Detected' + #13#10
  else
    Report := Report + '[WARN] 32-bit OS Detected — 64-bit Windows is required' + #13#10;

  if GetVCRedistVersion(Ver) then
    Report := Report + '[PASS] Visual C++ 2015-2022 x64 Redistributable (' + Ver + ')' + #13#10
  else
  begin
    MissingAny := True;
    #ifexist "prereqs\VC_redist.x64.exe"
    Report := Report + '[MISS] Visual C++ 2015-2022 x64 Missing -> Bundled Offline (24.4 MB)' + #13#10;
    #else
    Report := Report + '[MISS] Visual C++ 2015-2022 x64 Missing -> Online Fallback Available' + #13#10;
    #endif
  end;

  if HasSqlOdbcDriver(OdbcName) then
    Report := Report + '[PASS] SQL Server Windows Auth (' + OdbcName + ')' + #13#10
  else
  begin
    MissingAny := True;
    #ifexist "prereqs\msodbcsql.msi"
    Report := Report + '[MISS] SQL Server ODBC Driver 18 Missing -> Bundled Offline (9.6 MB)' + #13#10;
    #else
    Report := Report + '[MISS] SQL Server ODBC Driver 18 Missing -> Online Fallback Available' + #13#10;
    #endif
  end;

#ifdef PrereqCheckWebView2
  if GetWebView2Version(Ver) then
    Report := Report + '[PASS] Microsoft Edge WebView2 Runtime (v' + Ver + ')' + #13#10
  else
  begin
    MissingAny := True;
    #ifexist "prereqs\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
    Report := Report + '[MISS] Edge WebView2 Runtime x64 Missing -> Bundled Offline (280.6 MB)' + #13#10;
    #else
    Report := Report + '[MISS] Edge WebView2 Runtime x64 Missing -> Online Fallback Available' + #13#10;
    #endif
  end;
#endif

#ifdef PrereqFullStudio
  Report := Report + '[PASS] Bundled Node.js v24.18 + Rust Tauri UI + TascScadaCore Service' + #13#10;
  Report := Report + '[PASS] Self-Contained Python 3.14 AI (laya, llama_cpp, chromadb, torch)' + #13#10;
#else
  Report := Report + '[PASS] Bundled Node.js v24.18 + Rust TascScadaCore Service + Tray Companion' + #13#10;
#endif

  if IsScadaServiceRegistered() then
    Report := Report + '[INFO] Existing TascScadaCore Windows Service -> Will upgrade cleanly' + #13#10
  else
    Report := Report + '[PASS] TascScadaCore Windows Service -> Ready for fresh install' + #13#10;

  PrereqMemo.Lines.Text := Report;

  if MissingAny then
  begin
    PrereqSummaryLabel.Caption := 'Missing prerequisites detected. Review details below, or click Next to choose what to install & view software impact.';
    BtnInstallMissing.Enabled := True;
  end
  else
  begin
    PrereqSummaryLabel.Caption := 'All system prerequisites are installed and ready. Click Next to continue.';
    BtnInstallMissing.Enabled := False;
  end;
end;

procedure SyncFlagsFromChecklist();
begin
  if not ChecklistInitialized then Exit;
  if IdxVC >= 0 then InstallVCFlag := PrereqChecklist.Checked[IdxVC];
  if IdxOdbc >= 0 then InstallOdbcFlag := PrereqChecklist.Checked[IdxOdbc];
  if IdxWebView2 >= 0 then InstallWebView2Flag := PrereqChecklist.Checked[IdxWebView2];
  if IdxService >= 0 then InstallServiceFlag := PrereqChecklist.Checked[IdxService];
end;

procedure UpdateImpactView();
var
  Sel: Integer;
  TitleText: String;
  DetailText: String;
  Ver: String;
  OdbcName: String;
  WarnList: String;
begin
  SyncFlagsFromChecklist();
  Sel := PrereqChecklist.ItemIndex;
  if (Sel < 0) and (PrereqChecklist.Items.Count > 0) then
    Sel := 0;

  TitleText := 'Software Impact Preview';
  DetailText := 'Select a prerequisite on the left to inspect its installation status and impact if skipped.';

  if (Sel = IdxVC) and (IdxVC >= 0) then
  begin
    TitleText := 'Visual C++ 2015-2022 Redistributable (x64) — 24.4 MB';
    if GetVCRedistVersion(Ver) then
      DetailText := 'STATUS: Already Installed (' + Ver + ')' + #13#10 + #13#10 +
                    'No action required. All C++ runtime DLLs (vcruntime140 / msvcp140) are present.'
    else if PrereqChecklist.Checked[IdxVC] then
      DetailText := 'STATUS: Selected -> Will Install Offline Automatically' + #13#10 + #13#10 +
                    'REQUIRED FOR:' + #13#10 +
                    '• Native llama-server.exe local GGUF LLM inference engine' + #13#10 +
                    '• Native SQL Server Windows Auth binary addon (msnodesqlv8)' + #13#10 +
                    '• Native Python AI packages (torch, onnxruntime, llama_cpp)'
    else
      DetailText := 'STATUS: UNCHECKED — WILL SKIP INSTALLATION' + #13#10 + #13#10 +
                    'IMPACT IF NOT INSTALLED:' + #13#10 +
                    '• llama-server.exe may fail to start with "msvcp140.dll was not found" on fresh Windows 10/11 machines.' + #13#10 +
                    '• Native C++ Python AI / msnodesqlv8 SQL addons may fail to load.' + #13#10 +
                    '• UNAFFECTED: Web HMI Dashboard, MQTT, Modbus TCP, S7, MELSEC, OPC UA, and SQLite UDM still work.';
  end
  else if (Sel = IdxOdbc) and (IdxOdbc >= 0) then
  begin
    TitleText := 'Microsoft ODBC Driver 18 for SQL Server (x64) — 9.6 MB';
    if HasSqlOdbcDriver(OdbcName) then
      DetailText := 'STATUS: Already Installed (' + OdbcName + ')' + #13#10 + #13#10 +
                    'No action required. SQL Server Windows SSPI Authentication is ready.'
    else if PrereqChecklist.Checked[IdxOdbc] then
      DetailText := 'STATUS: Selected -> Will Install Offline Automatically' + #13#10 + #13#10 +
                    'REQUIRED FOR:' + #13#10 +
                    '• Microsoft SQL Server Native Windows Authentication (SSPI / Integrated Security) in SQL & TASCGrid Studio via msnodesqlv8.'
    else
      DetailText := 'STATUS: UNCHECKED — WILL SKIP INSTALLATION' + #13#10 + #13#10 +
                    'IMPACT IF NOT INSTALLED:' + #13#10 +
                    '• Connecting to SQL Server using Windows Authentication (Trusted Connection / SSPI) will FAIL.' + #13#10 +
                    '• SQL Server Username & Password login (Tedious / mssql), SQLite UDM, Historian, Alarms, Reports, OEE, MQTT, and all PLC drivers are UNAFFECTED.';
  end
  else if (Sel = IdxWebView2) and (IdxWebView2 >= 0) then
  begin
    TitleText := 'Microsoft Edge WebView2 Runtime (x64 Offline) — 280.6 MB';
    if GetWebView2Version(Ver) then
      DetailText := 'STATUS: Already Installed (v' + Ver + ')' + #13#10 + #13#10 +
                    'No action required. Tauri native desktop window will launch cleanly.'
    else if PrereqChecklist.Checked[IdxWebView2] then
      DetailText := 'STATUS: Selected -> Will Install Offline Automatically' + #13#10 + #13#10 +
                    'REQUIRED FOR:' + #13#10 +
                    '• Rendering the TASC IIoT Studio React & 3D SCADA UI inside tasc-iiot-studio.exe without needing Edge/Chrome installed.'
    else
      DetailText := 'STATUS: UNCHECKED — WILL SKIP INSTALLATION' + #13#10 + #13#10 +
                    'IMPACT IF NOT INSTALLED:' + #13#10 +
                    '• CRITICAL FOR DESKTOP UI: Launching tasc-iiot-studio.exe will FAIL on bare Windows 10 LTSC / Server machines lacking WebView2.' + #13#10 +
                    '• WORKAROUND: Background Windows Service (TascScadaCore) still runs on port 3000 and remains accessible via any browser.';
  end
  else if (Sel = IdxService) and (IdxService >= 0) then
  begin
    TitleText := 'Native Windows Service (TascScadaCore Auto-Start)';
    if PrereqChecklist.Checked[IdxService] then
      DetailText := 'STATUS: Selected -> Registers & Starts 24/7 Windows Service' + #13#10 + #13#10 +
                    'BENEFITS:' + #13#10 +
                    '• PLC polling, SQLite Historian logging, Alarms, Email/SMS alerts, and Scheduled Reports start automatically at Windows boot before user login and stay active when the UI window closes.'
    else
      DetailText := 'STATUS: UNCHECKED — WILL SKIP WINDOWS SERVICE' + #13#10 + #13#10 +
                    'IMPACT IF NOT INSTALLED:' + #13#10 +
                    '• No 24/7 boot-time background polling. PLC drivers, Historian, Alarms, and Reports will ONLY run while tasc-iiot-studio.exe or TascEdgeBridge.exe is kept open inside a logged-in desktop session.';
  end;

  WarnList := '';
  if (IdxVC >= 0) and NeedsVCRedist() and (not PrereqChecklist.Checked[IdxVC]) then
    WarnList := WarnList + '- Visual C++ x64 skipped (llama-server & native SQL/Python addons at risk)' + #13#10;
  if (IdxOdbc >= 0) and NeedsSqlOdbc() and (not PrereqChecklist.Checked[IdxOdbc]) then
    WarnList := WarnList + '- SQL ODBC Driver 18 skipped (SQL Server Windows SSPI Auth disabled)' + #13#10;
  if (IdxWebView2 >= 0) and NeedsWebView2() and (not PrereqChecklist.Checked[IdxWebView2]) then
    WarnList := WarnList + '- WebView2 Runtime skipped (desktop .exe window requires browser fallback)' + #13#10;
  if (IdxService >= 0) and (not PrereqChecklist.Checked[IdxService]) then
    WarnList := WarnList + '- Windows Service skipped (no 24/7 boot-time background SCADA polling)' + #13#10;

  if WarnList <> '' then
    DetailText := DetailText + #13#10 + #13#10 + '----------------------------------------' + #13#10 +
                  'CURRENTLY SKIPPED IMPACTS:' + #13#10 + WarnList
  else
    DetailText := DetailText + #13#10 + #13#10 + '----------------------------------------' + #13#10 +
                  'SUMMARY: All missing prerequisites and core services are enabled cleanly.';

  PrereqImpactTitle.Caption := TitleText;
  PrereqImpactMemo.Lines.Text := DetailText;
end;

procedure PopulateChecklist();
begin
  PrereqChecklist.Items.Clear;
  IdxVC := -1;
  IdxOdbc := -1;
  IdxWebView2 := -1;
  IdxService := -1;

  if NeedsVCRedist() then
    IdxVC := PrereqChecklist.AddCheckBox('Visual C++ 2015-2022 x64 (24.4 MB)', 'Missing', 0, InstallVCFlag, True, False, False, nil)
  else
    IdxVC := PrereqChecklist.AddCheckBox('Visual C++ 2015-2022 x64', 'Installed', 0, False, False, False, False, nil);

  if NeedsSqlOdbc() then
    IdxOdbc := PrereqChecklist.AddCheckBox('SQL Server ODBC Driver 18 (9.6 MB)', 'Missing', 0, InstallOdbcFlag, True, False, False, nil)
  else
    IdxOdbc := PrereqChecklist.AddCheckBox('SQL Server ODBC Driver 18', 'Installed', 0, False, False, False, False, nil);

#ifdef PrereqCheckWebView2
  if NeedsWebView2() then
    IdxWebView2 := PrereqChecklist.AddCheckBox('Edge WebView2 Runtime (280.6 MB)', 'Missing', 0, InstallWebView2Flag, True, False, False, nil)
  else
    IdxWebView2 := PrereqChecklist.AddCheckBox('Edge WebView2 Runtime', 'Installed', 0, False, False, False, False, nil);
#endif

  IdxService := PrereqChecklist.AddCheckBox('TascScadaCore Windows Service', '24/7 Boot', 0, WizardIsTaskSelected('installservice'), True, False, False, nil);

  ChecklistInitialized := True;
  if PrereqChecklist.Items.Count > 0 then
    PrereqChecklist.ItemIndex := 0;
  UpdateImpactView();
end;

procedure OnChecklistInteract(Sender: TObject);
begin
  UpdateImpactView();
end;

procedure OnBtnReCheckClick(Sender: TObject);
begin
  RefreshPrereqReport();
end;

procedure OnBtnInstallMissingClick(Sender: TObject);
var
  ResultCode: Integer;
begin
  BtnInstallMissing.Enabled := False;
  BtnReCheck.Enabled := False;
  try
    if NeedsVCRedist() then
    begin
      PrereqSummaryLabel.Caption := 'Installing Visual C++ 2015-2022 Redistributable (x64)...';
      #ifexist "prereqs\VC_redist.x64.exe"
      ExtractTemporaryFile('VC_redist.x64.exe');
      Exec(ExpandConstant('{tmp}\VC_redist.x64.exe'), '/install /quiet /norestart', '', SW_SHOW, ewWaitUntilTerminated, ResultCode);
      #else
      RunOnlineVCInstall();
      #endif
    end;

    if NeedsSqlOdbc() then
    begin
      PrereqSummaryLabel.Caption := 'Installing Microsoft ODBC Driver 18 for SQL Server (x64)...';
      #ifexist "prereqs\msodbcsql.msi"
      ExtractTemporaryFile('msodbcsql.msi');
      Exec('msiexec.exe', '/i "' + ExpandConstant('{tmp}\msodbcsql.msi') + '" IACCEPTMSODBCSQLLICENSETERMS=YES /qn /norestart', '', SW_SHOW, ewWaitUntilTerminated, ResultCode);
      #else
      RunOnlineOdbcInstall();
      #endif
    end;

    #ifdef PrereqCheckWebView2
    if NeedsWebView2() then
    begin
      PrereqSummaryLabel.Caption := 'Installing Microsoft Edge WebView2 Runtime (x64)...';
      #ifexist "prereqs\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
      ExtractTemporaryFile('MicrosoftEdgeWebView2RuntimeInstallerX64.exe');
      Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe'), '/silent /install', '', SW_SHOW, ewWaitUntilTerminated, ResultCode);
      #else
      RunOnlineWebView2Install();
      #endif
    end;
    #endif
  finally
    BtnReCheck.Enabled := True;
    RefreshPrereqReport();
  end;
end;

procedure InitializeWizard();
var
  LeftW: Integer;
begin
  // Default install flags (honored by silent /VERYSILENT runs too)
  InstallVCFlag := NeedsVCRedist();
  InstallOdbcFlag := NeedsSqlOdbc();
  InstallWebView2Flag := NeedsWebView2();
  InstallServiceFlag := True;
  ChecklistInitialized := False;

  // ── Page 1: System Prerequisites Check ───────────────────────────────────
  PrereqPage := CreateCustomPage(
    wpSelectTasks,
    'System Prerequisites Check',
    'Inspecting Windows environment, native runtimes, and bundled dependencies.'
  );

  PrereqSummaryLabel := TNewStaticText.Create(PrereqPage);
  PrereqSummaryLabel.Parent := PrereqPage.Surface;
  PrereqSummaryLabel.Left := 0;
  PrereqSummaryLabel.Top := 0;
  PrereqSummaryLabel.Width := PrereqPage.SurfaceWidth;
  PrereqSummaryLabel.AutoSize := False;
  PrereqSummaryLabel.Height := ScaleY(28);
  PrereqSummaryLabel.WordWrap := True;

  PrereqMemo := TNewMemo.Create(PrereqPage);
  PrereqMemo.Parent := PrereqPage.Surface;
  PrereqMemo.Left := 0;
  PrereqMemo.Top := ScaleY(32);
  PrereqMemo.Width := PrereqPage.SurfaceWidth;
  PrereqMemo.Height := PrereqPage.SurfaceHeight - ScaleY(72);
  PrereqMemo.ReadOnly := True;
  PrereqMemo.ScrollBars := ssVertical;
  PrereqMemo.Font.Name := 'Consolas';
  PrereqMemo.Font.Size := 9;

  BtnReCheck := TNewButton.Create(PrereqPage);
  BtnReCheck.Parent := PrereqPage.Surface;
  BtnReCheck.Left := 0;
  BtnReCheck.Top := PrereqPage.SurfaceHeight - ScaleY(30);
  BtnReCheck.Width := ScaleX(120);
  BtnReCheck.Height := ScaleY(26);
  BtnReCheck.Caption := 'Re-Check System';
  BtnReCheck.OnClick := @OnBtnReCheckClick;

  BtnInstallMissing := TNewButton.Create(PrereqPage);
  BtnInstallMissing.Parent := PrereqPage.Surface;
  BtnInstallMissing.Left := ScaleX(128);
  BtnInstallMissing.Top := PrereqPage.SurfaceHeight - ScaleY(30);
  BtnInstallMissing.Width := ScaleX(190);
  BtnInstallMissing.Height := ScaleY(26);
  BtnInstallMissing.Caption := 'Install Missing Prerequisites Now';
  BtnInstallMissing.OnClick := @OnBtnInstallMissingClick;

  // ── Page 2: Select / Unselect Prerequisites & Software Impact Window ─────
  PrereqImpactPage := CreateCustomPage(
    PrereqPage.ID,
    'Prerequisite Selection & Impact Review',
    'Tick or untick prerequisites on the left to see how skipping any item affects TASC IIoT Studio.'
  );

  LeftW := ScaleX(225);

  PrereqChecklist := TNewCheckListBox.Create(PrereqImpactPage);
  PrereqChecklist.Parent := PrereqImpactPage.Surface;
  PrereqChecklist.Left := 0;
  PrereqChecklist.Top := 0;
  PrereqChecklist.Width := LeftW;
  PrereqChecklist.Height := PrereqImpactPage.SurfaceHeight;
  PrereqChecklist.OnClick := @OnChecklistInteract;
  PrereqChecklist.OnClickCheck := @OnChecklistInteract;

  PrereqImpactTitle := TNewStaticText.Create(PrereqImpactPage);
  PrereqImpactTitle.Parent := PrereqImpactPage.Surface;
  PrereqImpactTitle.Left := LeftW + ScaleX(10);
  PrereqImpactTitle.Top := 0;
  PrereqImpactTitle.Width := PrereqImpactPage.SurfaceWidth - LeftW - ScaleX(10);
  PrereqImpactTitle.AutoSize := False;
  PrereqImpactTitle.Height := ScaleY(20);
  PrereqImpactTitle.Font.Style := [fsBold];

  PrereqImpactMemo := TNewMemo.Create(PrereqImpactPage);
  PrereqImpactMemo.Parent := PrereqImpactPage.Surface;
  PrereqImpactMemo.Left := LeftW + ScaleX(10);
  PrereqImpactMemo.Top := ScaleY(24);
  PrereqImpactMemo.Width := PrereqImpactPage.SurfaceWidth - LeftW - ScaleX(10);
  PrereqImpactMemo.Height := PrereqImpactPage.SurfaceHeight - ScaleY(24);
  PrereqImpactMemo.ReadOnly := True;
  PrereqImpactMemo.WordWrap := True;
  PrereqImpactMemo.ScrollBars := ssVertical;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = PrereqPage.ID then
  begin
    RefreshPrereqReport();
  end
  else if CurPageID = PrereqImpactPage.ID then
  begin
    PopulateChecklist();
  end;
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
var
  S: String;
begin
  S := '';
  if MemoDirInfo <> '' then S := S + MemoDirInfo + NewLine + NewLine;
  if MemoGroupInfo <> '' then S := S + MemoGroupInfo + NewLine + NewLine;
  if MemoTasksInfo <> '' then S := S + MemoTasksInfo + NewLine + NewLine;
  S := S + 'Selected Prerequisite Actions:' + NewLine;
  if ShouldInstallVC() then S := S + Space + '- Visual C++ 2015-2022 x64: Install' + NewLine
  else if NeedsVCRedist() then S := S + Space + '- Visual C++ 2015-2022 x64: SKIPPED by user' + NewLine;
  if ShouldInstallOdbc() then S := S + Space + '- SQL Server ODBC Driver 18 x64: Install' + NewLine
  else if NeedsSqlOdbc() then S := S + Space + '- SQL Server ODBC Driver 18 x64: SKIPPED by user' + NewLine;
  #ifdef PrereqCheckWebView2
  if ShouldInstallWebView2() then S := S + Space + '- Edge WebView2 Runtime x64: Install' + NewLine
  else if NeedsWebView2() then S := S + Space + '- Edge WebView2 Runtime x64: SKIPPED by user' + NewLine;
  #endif
  if ShouldInstallService() then S := S + Space + '- Windows Service (TascScadaCore): Register & Start' + NewLine
  else S := S + Space + '- Windows Service (TascScadaCore): SKIPPED by user' + NewLine;
  Result := S;
end;
