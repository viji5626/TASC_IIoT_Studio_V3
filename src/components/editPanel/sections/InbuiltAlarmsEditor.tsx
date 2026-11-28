import React from 'react';

interface InbuiltAlarmsEditorProps {
  formData: any;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
}

export const InbuiltAlarmsEditor: React.FC<InbuiltAlarmsEditorProps> = ({
  formData,
  handleChange
}) => {
  return (
    <div className="space-y-2.5 pt-1">
      {/* Low Alarm Checkbox */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border transition-all gap-2 ${
        formData.enableLowAlarm
          ? 'bg-emerald-950/30 border-emerald-500/50 shadow-sm'
          : 'bg-gray-900/60 border-gray-800'
      }`}>
        <label className="flex items-center space-x-3 cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            name="enableLowAlarm"
            checked={!!formData.enableLowAlarm}
            onChange={handleChange}
            className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
          />
          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: formData.firstColor || '#10b981' }}></span>
          <div className="flex flex-col">
            <span className="text-xs font-bold text-gray-200">Low Zone Alarm Tick</span>
            <span className="text-[10px] text-gray-400 font-mono">(Val ≤ {formData.lowThreshold ?? 33})</span>
          </div>
        </label>
        <input
          type="text"
          name="lowAlarmMsg"
          value={formData.lowAlarmMsg ?? ''}
          onChange={handleChange}
          placeholder="Low Zone Warning"
          className="bg-gray-950 text-emerald-400 font-mono text-xs px-2.5 py-1.5 rounded border border-gray-800 outline-none w-full sm:w-48 focus:border-emerald-500"
        />
      </div>

      {/* Mid Alarm Checkbox */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border transition-all gap-2 ${
        formData.enableMidAlarm
          ? 'bg-amber-950/30 border-amber-500/50 shadow-sm'
          : 'bg-gray-900/60 border-gray-800'
      }`}>
        <label className="flex items-center space-x-3 cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            name="enableMidAlarm"
            checked={!!formData.enableMidAlarm}
            onChange={handleChange}
            className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
          />
          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: formData.secondColor || '#f59e0b' }}></span>
          <div className="flex flex-col">
            <span className="text-xs font-bold text-gray-200">Mid Zone Alarm Tick</span>
            <span className="text-[10px] text-gray-400 font-mono">({formData.lowThreshold ?? 33} &lt; Val ≤ {formData.highThreshold ?? 66})</span>
          </div>
        </label>
        <input
          type="text"
          name="midAlarmMsg"
          value={formData.midAlarmMsg ?? ''}
          onChange={handleChange}
          placeholder="Mid Zone Warning"
          className="bg-gray-950 text-amber-400 font-mono text-xs px-2.5 py-1.5 rounded border border-gray-800 outline-none w-full sm:w-48 focus:border-amber-500"
        />
      </div>

      {/* High Alarm Checkbox */}
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border transition-all gap-2 ${
        formData.enableHighAlarm
          ? 'bg-rose-950/30 border-rose-500/50 shadow-sm'
          : 'bg-gray-900/60 border-gray-800'
      }`}>
        <label className="flex items-center space-x-3 cursor-pointer select-none shrink-0">
          <input
            type="checkbox"
            name="enableHighAlarm"
            checked={!!formData.enableHighAlarm}
            onChange={handleChange}
            className="w-4 h-4 accent-rose-500 rounded cursor-pointer"
          />
          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: formData.thirdColor || '#ef4444' }}></span>
          <div className="flex flex-col">
            <span className="text-xs font-bold text-gray-200">High Zone Alarm Tick</span>
            <span className="text-[10px] text-gray-400 font-mono">(Val &gt; {formData.highThreshold ?? 66})</span>
          </div>
        </label>
        <input
          type="text"
          name="highAlarmMsg"
          value={formData.highAlarmMsg ?? ''}
          onChange={handleChange}
          placeholder="High Critical Alarm"
          className="bg-gray-950 text-rose-400 font-mono text-xs px-2.5 py-1.5 rounded border border-gray-800 outline-none w-full sm:w-48 focus:border-rose-500"
        />
      </div>
    </div>
  );
};
