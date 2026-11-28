import React, { useState, useEffect } from 'react';
import { AppState, ClientRuntimeFeatures } from '../types';
import { generateClientPackage } from '../utils/clientSecurity';
import { operatorAuthClient } from '../services/operatorAuthClientService';
import { ScenePersistence } from '../3d/persistence/ScenePersistence';
import { ProjectLibrary } from '../3d/library/ProjectLibrary';
import { Ai3dAssetService } from '../services/Ai3dAssetService';
import { CadStorage } from '../3d/cad/CadStorage';

interface ExportClientPackageModalProps {
  isOpen: boolean;
  onClose: () => void;
  appState: AppState;
}

const ExportClientPackageModal: React.FC<ExportClientPackageModalProps> = ({
  isOpen,
  onClose,
  appState
}) => {
  const [clientName, setClientName] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [clearPassword, setClearPassword] = useState('');
  const [showClearPass, setShowClearPass] = useState(false);
  const [fileFormat, setFileFormat] = useState<'tasc' | 'json'>('tasc');
  const [isGenerating, setIsGenerating] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [requireOperatorLogin, setRequireOperatorLogin] = useState(true);
  const [enableAuditTrail, setEnableAuditTrail] = useState(true);

  const [clientFeatures, setClientFeatures] = useState<ClientRuntimeFeatures>(() => ({
    enableHistorian: true,
    enableReporting: true,
    enableOee: true,
    enableTraceability: true,
    enableAiAssistant: true,
    enableAiWorkbench: true,
    enableFdd: true,
    enableVpn: true,
    showBridgeIndication: false,
    enableSmsAlerts: true,
    enableEmailAlerts: true,
    enable3dScada: false,
    enableConnections: false,
    enableTopicManager: false,
    enableAlarmsHeader: false,
    ...(appState.clientFeatures || {})
  }));

  useEffect(() => {
    if (isOpen && appState.clientFeatures) {
      setClientFeatures(prev => ({
        ...prev,
        ...appState.clientFeatures
      }));
    }
  }, [isOpen, appState.clientFeatures]);

  if (!isOpen) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientName.trim()) return;

    setIsGenerating(true);
    setSuccessMsg(null);

    try {
      const scenes3d = ScenePersistence.loadAllScenes();
      const assemblies3d = ProjectLibrary.getAll();
      const ai3dAssets = Ai3dAssetService.loadAssets();
      const cadModels3d = await CadStorage.exportRecordsBase64();

      const packageData = {
        connections: appState.connections,
        dashboards: appState.dashboards,
        panels: appState.panels,
        driverConnections: appState.driverConnections || [],
        driverTags: appState.driverTags || [],
        scenes3d,
        assemblies3d,
        ai3dAssets,
        cadModels3d
      };

      // Fetch operator credentials from server to bundle in the package ONLY if operator security is enabled
      const operatorCreds = requireOperatorLogin
        ? await operatorAuthClient.exportForPackaging().catch(() => null)
        : null;

      const signedPackage = await generateClientPackage(
        packageData,
        clientName,
        notes,
        expiresAt,
        'hmi',
        clearPassword,
        operatorCreds,
        clientFeatures,
        {
          requireOperatorLogin,
          enableAuditTrail
        },
        appState.editPin,
        appState.runtimePinTimeoutMinutes
      );

      const jsonString = JSON.stringify(signedPackage, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      
      const safeName = clientName.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
      const ext = fileFormat === 'tasc' ? 'tasc' : 'json';
      a.download = `client_package_${safeName}_${Date.now()}.${ext}`;
      
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setSuccessMsg(`Signed package (.${ext}) for "${clientName}" exported successfully!`);
      setTimeout(() => {
        setSuccessMsg(null);
        onClose();
      }, 2500);
    } catch {
      alert('Error generating signed client package.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-md max-h-[90vh] overflow-y-auto my-auto shadow-2xl p-6 text-slate-100 space-y-5">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2.5 text-sky-400 font-bold">
            <i className="fas fa-file-shield text-lg"></i>
            <span className="text-sm text-white">Export Client Edition Package (.tasc / .json)</span>
          </div>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <i className="fas fa-times text-base"></i>
          </button>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          Generates a cryptographically signed file containing active broker connections, dashboards, and MQTT topics. 
          When loaded, it opens in <strong className="text-sky-300">Client Edition (Operator Mode)</strong> with broker endpoints & topics locked.
        </p>

        {successMsg && (
          <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 p-3 rounded-xl text-xs font-semibold flex items-center space-x-2">
            <i className="fas fa-circle-check text-base"></i>
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleGenerate} className="space-y-4">

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Export File Extension Format
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setFileFormat('tasc')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center space-x-2 ${
                  fileFormat === 'tasc'
                    ? 'bg-sky-500/20 border-sky-500 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <i className="fas fa-file-contract"></i>
                <span>.tasc (Package)</span>
              </button>
              <button
                type="button"
                onClick={() => setFileFormat('json')}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center space-x-2 ${
                  fileFormat === 'json'
                    ? 'bg-sky-500/20 border-sky-500 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <i className="fas fa-file-code"></i>
                <span>.json (Standard)</span>
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Client / Facility Name <span className="text-rose-400">*</span>
            </label>
            <input 
              type="text"
              required
              placeholder="e.g. Acme Corp Factory #1"
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              className="w-full bg-slate-950 px-3.5 py-2.5 rounded-xl border border-slate-800 focus:border-sky-500 text-xs text-white outline-none"
            />
          </div>

          {/* Security & Audit Controls */}
          <div className="bg-slate-950/80 p-3.5 rounded-2xl border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <i className="fas fa-shield-halved text-sky-400 text-xs"></i>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Client Security & Compliance
                </span>
              </div>
              <div className="flex items-center space-x-1">
                <span className="text-[10px] text-slate-400">Quick PIN:</span>
                <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                  appState.editPin 
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30' 
                    : 'bg-slate-800 text-slate-400'
                }`}>
                  {appState.editPin ? 'Active (Keypad)' : 'Not Set (Open)'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              {/* Operator Login System Toggle */}
              <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-800 bg-slate-900/60 hover:bg-slate-900 cursor-pointer transition-colors">
                <input
                  type="checkbox"
                  checked={requireOperatorLogin}
                  onChange={(e) => setRequireOperatorLogin(e.target.checked)}
                  className="accent-sky-500 w-4 h-4 mt-0.5 cursor-pointer rounded bg-slate-950 border-slate-700 appearance-auto shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-1.5">
                    <i className="fas fa-user-lock text-sky-400 text-xs"></i>
                    <span className="text-xs font-bold text-slate-200">
                      Operator Login (Username & Password System)
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    {requireOperatorLogin
                      ? 'Enforces multi-user RBAC login with roles (Admin, Supervisor, Operator).'
                      : 'Bypasses login. Client opens directly into HMI; uses quick keypad PIN for writes.'}
                  </p>
                </div>
              </label>

              {/* Audit Trail Logging Toggle */}
              <label className="flex items-start space-x-2.5 p-2.5 rounded-xl border border-slate-800 bg-slate-900/60 hover:bg-slate-900 cursor-pointer transition-colors">
                <input
                  type="checkbox"
                  checked={enableAuditTrail}
                  onChange={(e) => setEnableAuditTrail(e.target.checked)}
                  className="accent-sky-500 w-4 h-4 mt-0.5 cursor-pointer rounded bg-slate-950 border-slate-700 appearance-auto shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-1.5">
                    <i className="fas fa-clipboard-list text-emerald-400 text-xs"></i>
                    <span className="text-xs font-bold text-slate-200">
                      Audit Trail Logging
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                    {enableAuditTrail
                      ? 'Logs MQTT write commands and alarm acknowledgments to disk.'
                      : 'Disabled. Zero disk writes — ideal for clients without compliance needs.'}
                  </p>
                </div>
              </label>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
              Enabled Client Runtime Features
            </label>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {[
                { key: 'enableFdd', label: 'TASC FDD / CBM', icon: 'fa-stethoscope', color: 'text-rose-400' },
                { key: 'enableHistorian', label: 'Historian & Trends', icon: 'fa-chart-line', color: 'text-emerald-400' },
                { key: 'enableOee', label: 'OEE & Downtime Studio', icon: 'fa-gauge-high', color: 'text-sky-400' },
                { key: 'enableTraceability', label: 'Batch Traceability', icon: 'fa-barcode', color: 'text-cyan-400' },
                { key: 'enableReporting', label: 'Reporting', icon: 'fa-chart-bar', color: 'text-indigo-400' },
                { key: 'enableAiAssistant', label: 'AI Copilot Assistant', icon: 'fa-wand-magic-sparkles', color: 'text-purple-400' },
                { key: 'enableAiWorkbench', label: 'AI Code Workbench', icon: 'fa-microchip', color: 'text-pink-400' },
                { key: 'enableVpn', label: 'NetBird VPN', icon: 'fa-shield-halved', color: 'text-amber-400' },
                { key: 'enableSmsAlerts', label: 'SMS Alert System', icon: 'fa-comment-sms', color: 'text-sky-400' },
                { key: 'enableEmailAlerts', label: 'Email Alert System', icon: 'fa-envelope-open-text', color: 'text-rose-400' },
                { key: 'showBridgeIndication', label: 'Display Bridge Pill', icon: 'fa-network-wired', color: 'text-teal-400' },
                { key: 'enable3dScada', label: '3D SCADA Studio', icon: 'fa-cube', color: 'text-indigo-400' },
                { key: 'enableConnections', label: 'All Connections (Sidebar)', icon: 'fa-network-wired', color: 'text-emerald-400' },
                { key: 'enableTopicManager', label: 'MQTT Topic Manager', icon: 'fa-sitemap', color: 'text-amber-400' },
                { key: 'enableAlarmsHeader', label: 'Alarm Bell Button (Header)', icon: 'fa-bell', color: 'text-rose-400' }
              ].map(feat => (
                <label key={feat.key} className="flex items-center space-x-2 cursor-pointer bg-slate-950/50 p-2 rounded-lg border border-slate-800/60 hover:bg-slate-900 transition-colors">
                  <input
                    type="checkbox"
                    checked={Boolean(clientFeatures[feat.key as keyof ClientRuntimeFeatures])}
                    onChange={(e) => setClientFeatures(prev => ({ ...prev, [feat.key]: e.target.checked }))}
                    className="accent-sky-500 w-3.5 h-3.5 cursor-pointer rounded bg-slate-900 border-slate-700 appearance-auto"
                  />
                  <i className={`fas ${feat.icon} text-[10px] ${feat.color}`}></i>
                  <span className="text-[10px] font-semibold text-slate-300">{feat.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              License Expiration Date (Optional)
            </label>
            <input 
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="w-full bg-slate-950 px-3.5 py-2.5 rounded-xl border border-slate-800 focus:border-sky-500 text-xs text-sky-300 outline-none"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Clear Setup Security Password (Optional)
            </label>
            <div className="relative">
              <input 
                type={showClearPass ? "text" : "password"}
                placeholder="Password required to clear client memory"
                value={clearPassword}
                onChange={(e) => setClearPassword(e.target.value)}
                className="w-full bg-slate-950 px-3.5 py-2.5 rounded-xl border border-slate-800 focus:border-sky-500 text-xs text-amber-300 outline-none pr-10"
              />
              <button
                type="button"
                onClick={() => setShowClearPass(!showClearPass)}
                className="absolute right-3 top-2.5 text-slate-500 hover:text-slate-300 text-xs cursor-pointer"
                title={showClearPass ? "Hide Password" : "Show Password"}
              >
                <i className={`fas ${showClearPass ? 'fa-eye-slash' : 'fa-eye'}`}></i>
              </button>
            </div>
            <p className="text-[10px] text-slate-500 mt-1">If set, operators in Client Edition must enter this password to clear setup memory in App Settings.</p>
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Package Notes / Deployment ID (Optional)
            </label>
            <textarea 
              rows={2}
              placeholder="e.g. Contract #4928 • Plant HVAC Telemetry"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-slate-950 px-3.5 py-2 rounded-xl border border-slate-800 focus:border-sky-500 text-xs text-slate-300 outline-none"
            />
          </div>



          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800/80 text-[11px] text-slate-400 flex items-center space-x-2">
            <i className="fas fa-lock text-amber-400 text-sm shrink-0"></i>
            <span>Payload includes SHA-256 HMAC signature. If modified manually, the package signature invalidates.</span>
          </div>

          <div className="flex items-center space-x-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isGenerating || !clientName.trim()}
              className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-xs uppercase tracking-wider shadow-lg shadow-sky-500/20 transition-all flex items-center justify-center space-x-1.5"
            >
              {isGenerating ? (
                <i className="fas fa-circle-notch animate-spin"></i>
              ) : (
                <>
                  <i className="fas fa-download"></i>
                  <span>Export Signed JSON</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ExportClientPackageModal;
