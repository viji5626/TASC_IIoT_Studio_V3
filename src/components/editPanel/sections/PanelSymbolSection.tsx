import React from 'react';
import { parseSpeedToSeconds } from '../../../utils/iconAnimator';

interface PanelSymbolSectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
  handleLowThresholdChange?: (newLow: number) => void;
  handleHighThresholdChange?: (newHigh: number) => void;
  setPickingColorFor?: (target: string | null) => void;
}

export const PanelSymbolSection: React.FC<PanelSymbolSectionProps> = ({
  formData,
  setFormData,
  handleChange
}) => {
  if (!formData.symbolId) {
    return null;
  }

  return (
    <div className="space-y-4 pt-3 border-t border-[#262626] bg-[#0c1322] p-4 rounded-xl border border-sky-500/30">
      <div className="flex items-center justify-between">
        <label className="text-xs text-sky-400 font-bold uppercase tracking-wider flex items-center space-x-2">
          <i className="fas fa-industry text-xs text-sky-400"></i>
          <span>Industrial Symbol Behavior &amp; Animation</span>
        </label>
        <span className="text-[10px] text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded font-mono border border-sky-500/20">
          {formData.symbolId}
        </span>
      </div>

      {/* Symbol Behavior Mode */}
      <div>
        <label className="text-xs text-slate-300 font-bold block mb-1">Symbol Behavior Mode</label>
        <select
          name="symbolAnimType"
          value={formData.symbolAnimType || 'none'}
          onChange={handleChange}
          className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 text-xs outline-none focus:border-sky-500 font-semibold"
        >
          <option value="none">Static Display (Default)</option>
          <option value="rotating_machinery">Rotating Equipment (Pumps, Fans, Mixers, Impellers)</option>
          <option value="digital_on_off">Digital ON/OFF State Color (Valves, Solenoids, Motors)</option>
          <option value="analog_level">Analog Level Fill &amp; Sight Glass (Tanks, Silos, Control Valves)</option>
        </select>
        {formData.symbolAnimType === 'analog_level' && (
          <p className="text-[10px] text-amber-300/90 mt-1.5">
            Configure level threshold limits, zone colors &amp; inbuilt alarms under the <strong>Alarms &amp; Watchdog</strong> tab.
          </p>
        )}
      </div>

      {/* Rotation / Impeller Controls */}
      {(formData.symbolAnimType === 'rotating_machinery' || formData.symbolAnimType === 'digital_on_off') && (
        <div className="space-y-3 pt-2 border-t border-slate-800">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-emerald-400 font-bold block mb-1">ON Payload Match</label>
              <input
                type="text"
                name="payloadOn"
                value={formData.payloadOn ?? '1'}
                onChange={handleChange}
                placeholder="e.g. 1 or RUNNING"
                className="w-full bg-slate-950 border border-slate-800 text-emerald-300 font-mono text-xs px-2.5 py-1.5 rounded outline-none focus:border-emerald-500 font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] text-rose-400 font-bold block mb-1">OFF Payload Match</label>
              <input
                type="text"
                name="payloadOff"
                value={formData.payloadOff ?? '0'}
                onChange={handleChange}
                placeholder="e.g. 0 or STOPPED"
                className="w-full bg-slate-950 border border-slate-800 text-rose-300 font-mono text-xs px-2.5 py-1.5 rounded outline-none focus:border-rose-500 font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-300 font-bold block mb-1">ACTIVE (ON) Color</label>
              <div className="flex items-center space-x-2">
                <input
                  type="color"
                  value={formData.iconColorOn || '#10b981'}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, iconColorOn: e.target.value }))}
                  className="w-8 h-7 bg-transparent cursor-pointer rounded border border-slate-700"
                />
                <span className="text-xs font-mono text-emerald-400 font-bold">{formData.iconColorOn || '#10b981'}</span>
              </div>
            </div>
            <div>
              <label className="text-[11px] text-slate-300 font-bold block mb-1">INACTIVE (OFF) Color</label>
              <div className="flex items-center space-x-2">
                <input
                  type="color"
                  value={formData.iconColorOff || '#ef4444'}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, iconColorOff: e.target.value }))}
                  className="w-8 h-7 bg-transparent cursor-pointer rounded border border-slate-700"
                />
                <span className="text-xs font-mono text-rose-400 font-bold">{formData.iconColorOff || '#ef4444'}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="flex items-center space-x-4 text-xs">
              <label className="flex items-center space-x-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formData.rotateOn !== false}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, rotateOn: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-sky-500 rounded cursor-pointer"
                />
                <span className="text-slate-200 font-medium">Spin on RUN</span>
              </label>
              <label className="flex items-center space-x-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={!!formData.rotateOff}
                  onChange={(e) => setFormData((prev: any) => ({ ...prev, rotateOff: e.target.checked }))}
                  className="w-3.5 h-3.5 accent-sky-500 rounded cursor-pointer"
                />
                <span className="text-slate-400 font-medium">Spin on STOP</span>
              </label>
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Rotation Cycle Speed:</span>
                <span className="font-mono text-sky-300 font-bold">
                  {parseSpeedToSeconds(formData.animSpeedOn ?? formData.iconAnimSpeed ?? 1.5).toFixed(1)}s
                </span>
              </div>
              <input
                type="range"
                min="0.2"
                max="6.0"
                step="0.1"
                value={parseSpeedToSeconds(formData.animSpeedOn ?? formData.iconAnimSpeed ?? 1.5)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value) || 1.5;
                  setFormData((prev: any) => ({ ...prev, animSpeedOn: val, iconAnimSpeed: val }));
                }}
                className="w-full accent-sky-400 cursor-pointer h-1.5 bg-slate-800 rounded appearance-none"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
