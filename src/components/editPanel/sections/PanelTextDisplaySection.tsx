import React from 'react';
import { DecimalScalingEditor } from './DecimalScalingEditor';

interface PanelTextDisplaySectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  handleChange?: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
}

export const PanelTextDisplaySection: React.FC<PanelTextDisplaySectionProps> = ({
  formData,
  setFormData,
  handleChange
}) => {
  return (
    <div className="space-y-4 pt-3 border-t border-[#262626] bg-[#0c1626] p-4 rounded-xl border border-sky-500/30 shadow-inner">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <i className="fas fa-desktop text-sky-400 text-xs"></i>
          <h3 className="text-xs font-bold text-sky-400 uppercase tracking-wider">
            Text Display / Sensor Readout Settings
          </h3>
        </div>
        <span className="text-[10px] text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded font-mono border border-sky-500/20">
          Digital Readout
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="relative border-b border-gray-700 py-1.5">
          <label className="text-[11px] text-gray-400 block mb-1">Engineering Unit</label>
          <input
            name="unit"
            value={formData.unit ?? ''}
            onChange={handleChange}
            className="w-full bg-transparent outline-none text-white py-1 font-mono text-xs"
            placeholder="e.g. °C, kW, RPM, Bar"
          />
        </div>
        <label className="flex items-center space-x-2 cursor-pointer text-xs text-slate-300 select-none pt-3">
          <input
            type="checkbox"
            name="showActiveZoneName"
            checked={!!formData.showActiveZoneName}
            onChange={handleChange}
            className="w-4 h-4 accent-sky-500 rounded cursor-pointer"
          />
          <span>Show Active Zone Label Badge</span>
        </label>
      </div>

      {/* Shared Decimal Scaling & Precision Editor */}
      <div className="pt-2 border-t border-sky-900/40">
        <DecimalScalingEditor
          formData={formData}
          setFormData={setFormData}
          accentColor="sky"
          showPrecisionControls={true}
        />
      </div>
    </div>
  );
};
