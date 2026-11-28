import React, { useState, useRef } from 'react';
import { AppState, Panel } from '../../types';
import {
  inspectFleetPackage,
  mergeFleetPackageIntoAppState,
  FleetInspectionResult,
  FleetCandidateTag
} from '../../utils/fleetPackageMerger';

interface AssignClientTascModalProps {
  isOpen: boolean;
  onClose: () => void;
  panel: Panel | null;
  appState: AppState;
  onSaveFleetPanel: (updatedPanel: Panel, newAppState: AppState) => void;
}

export const AssignClientTascModal: React.FC<AssignClientTascModalProps> = ({
  isOpen,
  onClose,
  panel,
  appState,
  onSaveFleetPanel
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inspection, setInspection] = useState<FleetInspectionResult | null>(null);

  // Editable configuration fields
  const [customerName, setCustomerName] = useState('');
  const [plantLocation, setPlantLocation] = useState('');
  const [selectedHeartbeatTopic, setSelectedHeartbeatTopic] = useState('');
  const [heartbeatTimeoutSec, setHeartbeatTimeoutSec] = useState(15);
  const [selectedDashboardId, setSelectedDashboardId] = useState('');
  const [rawPackageData, setRawPackageData] = useState<any>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pastedJson, setPastedJson] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    (window as any).__assignFleetPackage = (data: any, name = 'Sub-Customer Plant') => {
      const file = new File([typeof data === 'string' ? data : JSON.stringify(data)], name, { type: 'application/json' });
      handleProcessFile(file);
    };
    return () => {
      delete (window as any).__assignFleetPackage;
    };
  }, []);

  if (!isOpen || !panel) return null;

  const handleProcessFile = async (selectedFile: File) => {
    if (!selectedFile) return;
    setFile(selectedFile);
    setIsParsing(true);
    setErrorMsg(null);
    setInspection(null);

    try {
      const text = await selectedFile.text();
      const parsed = JSON.parse(text);
      setRawPackageData(parsed);

      const result = await inspectFleetPackage(parsed, selectedFile.name);

      if (!result.isValid) {
        setErrorMsg(result.error || 'Failed to verify package integrity.');
        setIsParsing(false);
        return;
      }

      setInspection(result);
      setCustomerName(result.clientName);
      setPlantLocation(panel.plantLocation || result.notes || '');

      // Default to first candidate heartbeat tag or panel topic
      const defaultTag = result.candidateHeartbeatTags.find(t => t.isLikelyHeartbeat) || result.candidateHeartbeatTags[0];
      setSelectedHeartbeatTopic(defaultTag ? defaultTag.topic : '');

      // Default to primary dashboard
      const defaultDash = result.primaryDashboard || result.dashboards[0];
      setSelectedDashboardId(defaultDash ? defaultDash.dashboardId : '');
    } catch (err: any) {
      setErrorMsg(`Invalid file format: ${err.message}. Please select a valid .tasc or .json package.`);
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleProcessFile(f);
  };

  const handleConfirmMerge = () => {
    if (!inspection || !customerName.trim() || !rawPackageData) {
      setErrorMsg('Please select a valid .tasc package and enter a customer name.');
      return;
    }

    try {
      const activeMasterDashboardId = appState.dashboards.find(d => d.isHome)?.dashboardId || appState.dashboards[0]?.dashboardId;

      const mergeResult = mergeFleetPackageIntoAppState(
        appState,
        {
          connections: inspection.connections,
          dashboards: inspection.dashboards,
          panels: inspection.panels
        },
        {
          clientName: customerName.trim(),
          plantLocation: plantLocation.trim(),
          selectedConnectionId: inspection.primaryConnection?.connectionId,
          selectedHeartbeatTopic: selectedHeartbeatTopic.trim(),
          heartbeatTimeoutSec: Number(heartbeatTimeoutSec) || 15,
          selectedDashboardId: selectedDashboardId,
          masterDashboardId: activeMasterDashboardId
        }
      );

      // Update the fleet card panel with merged configuration
      const updatedPanel: Panel = {
        ...panel,
        ...mergeResult.fleetCardConfig,
        panelName: customerName.trim(),
        subCustomerName: customerName.trim(),
        plantLocation: plantLocation.trim(),
        brokerConnectionId: mergeResult.assignedBrokerConnectionId,
        heartbeatTopic: mergeResult.assignedHeartbeatTopic,
        heartbeatTimeoutSec: Number(heartbeatTimeoutSec) || 15,
        targetDashboardId: mergeResult.assignedTargetDashboardId
      };

      const updatedAppState: AppState = {
        ...appState,
        connections: mergeResult.updatedConnections,
        dashboards: mergeResult.updatedDashboards,
        panels: mergeResult.updatedPanels.map(p => p.panelId === panel.panelId ? updatedPanel : p)
      };

      onSaveFleetPanel(updatedPanel, updatedAppState);
      onClose();
    } catch (err: any) {
      setErrorMsg(`Merge failed: ${err.message}`);
    }
  };

  return (
    <div className="fixed inset-0 z-[500] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl p-6 text-slate-100 space-y-5 max-h-[90vh] overflow-y-auto">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2.5 text-sky-400 font-bold">
            <i className="fas fa-industry text-lg"></i>
            <span className="text-sm text-white">Assign Sub-Customer .tasc Package</span>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <i className="fas fa-times text-base"></i>
          </button>
        </div>

        {/* File Upload Box */}
        <div
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const f = e.dataTransfer?.files?.[0];
            if (f) handleProcessFile(f);
          }}
          className="border-2 border-dashed border-slate-700 hover:border-sky-500 rounded-2xl p-5 flex flex-col items-center justify-center text-center cursor-pointer transition-colors bg-slate-950/40 hover:bg-sky-500/5 group"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".tasc,.json"
            onChange={handleFileChange}
            className="hidden"
          />
          <div className="w-12 h-12 rounded-2xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400 mb-2 group-hover:scale-110 transition-transform">
            <i className="fas fa-file-code text-xl"></i>
          </div>
          <p className="text-sm font-semibold text-white">
            {file ? file.name : 'Select or Drop Sub-Customer .tasc File'}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Accepts Client Edition packages (.tasc or .json)
          </p>
        </div>

        {/* Alternative Paste JSON Mode */}
        <div className="flex items-center justify-between text-xs text-slate-400 px-1">
          <span>Or paste raw package JSON:</span>
          <button
            type="button"
            onClick={() => setPasteMode(!pasteMode)}
            className="text-sky-400 hover:text-sky-300 underline font-medium cursor-pointer"
          >
            {pasteMode ? 'Hide Text Area' : 'Paste .tasc JSON'}
          </button>
        </div>

        {pasteMode && (
          <div className="space-y-2">
            <textarea
              value={pastedJson}
              onChange={(e) => setPastedJson(e.target.value)}
              placeholder="Paste .tasc JSON package contents here..."
              rows={4}
              className="w-full bg-slate-950/80 border border-slate-700 rounded-xl p-2.5 text-xs text-slate-200 font-mono outline-none focus:border-sky-500"
            />
            <button
              type="button"
              onClick={() => {
                if (!pastedJson.trim()) return;
                const file = new File([pastedJson.trim()], 'pasted_client_package.tasc', { type: 'application/json' });
                handleProcessFile(file);
              }}
              className="w-full py-1.5 bg-sky-600/40 hover:bg-sky-600 text-sky-200 border border-sky-400/40 rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              Parse Pasted Package
            </button>
          </div>
        )}

        {isParsing && (
          <div className="flex items-center justify-center space-x-2 text-sky-400 py-3 text-xs">
            <i className="fas fa-spinner fa-spin"></i>
            <span>Verifying & Inspecting .tasc package...</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-start gap-2">
            <i className="fas fa-exclamation-triangle mt-0.5 text-rose-400"></i>
            <div className="flex-1">{errorMsg}</div>
          </div>
        )}

        {/* Configuration Review Form (Active Once File is Parsed) */}
        {inspection && (
          <div className="space-y-4 pt-2">
            {/* Package Summary Pill */}
            <div className="bg-slate-950/70 border border-slate-800 p-3 rounded-2xl text-xs space-y-1.5">
              <div className="flex items-center justify-between text-slate-400">
                <span>Broker:</span>
                <span className="font-mono text-white font-semibold">
                  {inspection.primaryConnection
                    ? `${inspection.primaryConnection.protocol}://${inspection.primaryConnection.brokerAddress}:${inspection.primaryConnection.port}`
                    : 'N/A'}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Bundled Assets:</span>
                <span className="text-emerald-400 font-medium">
                  {inspection.dashboards.length} Screen(s) • {inspection.panels.length} Elements • {inspection.connections.length} Broker(s)
                </span>
              </div>
            </div>

            {/* Field: Sub-Customer Name */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Sub-Customer / Facility Name <span className="text-rose-400">*</span>
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Daman Hatchery Plant 01"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500 font-semibold"
              />
            </div>

            {/* Field: Plant Location / Subtitle */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Plant Location / Subtitle (Optional)
              </label>
              <input
                type="text"
                value={plantLocation}
                onChange={(e) => setPlantLocation(e.target.value)}
                placeholder="e.g. Unit 4, GIDC Industrial Estate"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500"
              />
            </div>

            {/* Field: Primary Heartbeat Watchdog Tag */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center justify-between">
                <span>Primary Heartbeat / Watchdog Tag</span>
                <span className="text-[10px] text-emerald-400">Controls Green Pulsing Dot</span>
              </label>
              <select
                value={selectedHeartbeatTopic}
                onChange={(e) => setSelectedHeartbeatTopic(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-mono"
              >
                {inspection.candidateHeartbeatTags.map((tag, idx) => (
                  <option key={idx} value={tag.topic}>
                    {tag.isLikelyHeartbeat ? '⭐ ' : ''}{tag.name} ({tag.topic})
                  </option>
                ))}
              </select>
            </div>

            {/* Field: Watchdog Timeout in Seconds */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Watchdog Timeout (Seconds)
                </label>
                <input
                  type="number"
                  min={2}
                  max={300}
                  value={heartbeatTimeoutSec}
                  onChange={(e) => setHeartbeatTimeoutSec(parseInt(e.target.value, 10) || 15)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500 font-mono"
                />
              </div>

              {/* Field: Primary Drill-Down Screen */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  1-Click Drill-Down Screen
                </label>
                <select
                  value={selectedDashboardId}
                  onChange={(e) => setSelectedDashboardId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-sky-500"
                >
                  {inspection.dashboards.map((dash) => (
                    <option key={dash.dashboardId} value={dash.dashboardId}>
                      {dash.dashboardName} {dash.isHome ? '(Home)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!inspection || !customerName.trim()}
            onClick={handleConfirmMerge}
            className={`px-5 py-2 text-xs font-bold rounded-xl flex items-center gap-2 transition-all ${
              !inspection || !customerName.trim()
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                : 'bg-sky-600 hover:bg-sky-500 text-white shadow-lg shadow-sky-600/30 active:scale-95 cursor-pointer'
            }`}
          >
            <i className="fas fa-check"></i>
            <span>Confirm & Bundle Into Project</span>
          </button>
        </div>

      </div>
    </div>
  );
};
