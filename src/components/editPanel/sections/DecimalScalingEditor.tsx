import React from 'react';

interface DecimalScalingEditorProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  accentColor?: 'sky' | 'amber';
  showPrecisionControls?: boolean;
  showWritePreview?: boolean;
}

export const DecimalScalingEditor: React.FC<DecimalScalingEditorProps> = ({
  formData,
  setFormData,
  accentColor = 'sky',
  showPrecisionControls = false,
  showWritePreview = false
}) => {
  const isAmber = accentColor === 'amber';
  const intDigits = formData.scaleIntegerDigits ?? 2;
  const fracDigits = formData.scaleFractionDigits ?? 2;
  const divisor = formData.scaleDivisor || Math.pow(10, fracDigits) || 100;
  const exampleRaw = 5573;
  const exampleDisplay = (exampleRaw / divisor).toFixed(fracDigits);
  const formatSample = `${'9'.repeat(intDigits)}.${'9'.repeat(fracDigits)}`;

  return (
    <div className="space-y-3">
      {/* PLC 16-bit Scaled Integer Toggle */}
      <div className={`p-3 rounded-xl bg-slate-950/90 border ${isAmber ? 'border-amber-500/30' : 'border-sky-500/30'} space-y-2.5`}>
        <div className="flex items-center justify-between flex-wrap gap-2">
          <label className="flex items-center space-x-2 cursor-pointer select-none">
            <input
              type="checkbox"
              name="enableDecimalScaling"
              checked={!!formData.enableDecimalScaling}
              onChange={(e) => {
                const checked = e.target.checked;
                const frac = formData.scaleFractionDigits ?? 2;
                setFormData((prev: any) => ({
                  ...prev,
                  enableDecimalScaling: checked,
                  scaleIntegerDigits: prev.scaleIntegerDigits ?? 2,
                  scaleFractionDigits: frac,
                  scaleDivisor: Math.pow(10, frac),
                  decimalPrecision: frac
                }));
              }}
              className={`w-4 h-4 rounded cursor-pointer ${isAmber ? 'accent-amber-500' : 'accent-sky-500'}`}
            />
            <span className={`text-xs font-bold flex items-center space-x-1.5 ${isAmber ? 'text-amber-300' : 'text-sky-300'}`}>
              <i className={`fas fa-divide text-[10px] ${isAmber ? 'text-amber-400' : 'text-sky-400'}`}></i>
              <span>Enable Decimal Scaling (PLC 16-bit Scaled Integer)</span>
            </span>
          </label>
          {formData.enableDecimalScaling && (
            <span className="text-[10px] text-emerald-400 bg-emerald-950/80 border border-emerald-500/30 px-2 py-0.5 rounded font-mono font-semibold">
              ÷ {divisor} Scaling Active
            </span>
          )}
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          {showWritePreview
            ? `Converts raw PLC 16-bit integer registers into real decimal format (e.g. 5573 → 55.73 ${formData.unit || ''}), and Send multiplies back into a raw integer string ("5573").`
            : `Converts raw PLC 16-bit integer registers into real decimal format by dividing received telemetry by factor (e.g. 5573 → ${exampleDisplay} ${formData.unit || ''}).`}
        </p>

        {formData.enableDecimalScaling && (
          <div className="bg-[#080f1a] border border-slate-800 rounded-xl p-3 space-y-3 shadow-inner">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative border-b border-gray-700 py-1">
                <label className={`text-[10px] font-semibold block mb-1 ${isAmber ? 'text-amber-400' : 'text-sky-400'}`}>
                  Digit Integer (Before Decimal)
                </label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  name="scaleIntegerDigits"
                  value={formData.scaleIntegerDigits ?? 2}
                  onChange={(e) => {
                    if (e.target.value === '') {
                      setFormData((prev: any) => ({ ...prev, scaleIntegerDigits: '' }));
                      return;
                    }
                    const parsed = parseInt(e.target.value, 10);
                    if (!isNaN(parsed)) {
                      setFormData((prev: any) => ({ ...prev, scaleIntegerDigits: Math.max(1, Math.min(8, parsed)) }));
                    }
                  }}
                  onBlur={() => {
                    setFormData((prev: any) => ({
                      ...prev,
                      scaleIntegerDigits: Math.max(1, Math.min(8, parseInt(String(prev.scaleIntegerDigits), 10) || 2))
                    }));
                  }}
                  className="w-full bg-[#1e1e1e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono text-xs outline-none"
                  placeholder="2"
                />
                <span className="text-[9px] text-slate-500">e.g. 2 digits = 0..99</span>
              </div>

              <div className="relative border-b border-gray-700 py-1">
                <label className={`text-[10px] font-semibold block mb-1 ${isAmber ? 'text-amber-400' : 'text-sky-400'}`}>
                  Digit Fraction (Decimals / Scale)
                </label>
                <select
                  name="scaleFractionDigits"
                  value={fracDigits}
                  onChange={(e) => {
                    const frac = parseInt(e.target.value, 10) || 0;
                    setFormData((prev: any) => ({
                      ...prev,
                      scaleFractionDigits: frac,
                      scaleDivisor: Math.pow(10, frac),
                      decimalPrecision: frac
                    }));
                  }}
                  className="w-full bg-[#1e1e1e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono text-xs outline-none cursor-pointer"
                >
                  <option value={1}>1 Decimal (÷ 10, e.g. 55.7)</option>
                  <option value={2}>2 Decimals (÷ 100, e.g. 55.73)</option>
                  <option value={3}>3 Decimals (÷ 1000, e.g. 55.730)</option>
                  <option value={4}>4 Decimals (÷ 10000, e.g. 55.7300)</option>
                </select>
                <span className="text-[9px] text-slate-500">Scale factor divisor</span>
              </div>
            </div>

            {/* Live Formula Preview */}
            <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2.5 text-[10px] space-y-1">
              <div className="flex items-center justify-between text-slate-300 font-mono">
                <span className={isAmber ? 'text-amber-400 font-bold' : 'text-sky-400 font-bold'}>Format:</span>
                <span className="text-sky-300 font-bold">{formatSample} ({intDigits} Int . {fracDigits} Frac)</span>
              </div>
              <div className="text-emerald-300 font-mono font-bold">
                PLC {exampleRaw} ➔ Screen {exampleDisplay} {formData.unit || ''}
                {showWritePreview ? ` • Send ${exampleDisplay} ➔ PLC "${exampleRaw}"` : ''}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Optional Display Precision Selector */}
      {showPrecisionControls && (
        <div className="space-y-2 pt-1">
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Configure decimal places to display (<strong className="text-sky-300">None</strong> to <strong className="text-sky-300">12</strong>, default <strong className="text-amber-400">2</strong>).
          </p>

          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const cur = formData.decimalPrecision === 'none' || formData.decimalPrecision === 'None' ? 2 : (Number(formData.decimalPrecision ?? 2) || 0);
                  const next = Math.max(0, cur - 1);
                  setFormData((prev: any) => ({ ...prev, decimalPrecision: next, decimals: next }));
                }}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black flex items-center justify-center transition-colors cursor-pointer"
                title="Decrease Decimal Digits (-1)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>

              <input
                type="text"
                name="decimalPrecision"
                value={formData.decimalPrecision !== undefined ? formData.decimalPrecision : 2}
                onChange={(e) => {
                  const v = e.target.value.trim().toLowerCase();
                  if (v === 'none' || v === '') {
                    setFormData((prev: any) => ({ ...prev, decimalPrecision: v === '' ? '' : 'none', decimals: 0 }));
                  } else {
                    const parsed = parseInt(v, 10);
                    if (!isNaN(parsed)) {
                      const clamped = Math.max(0, Math.min(12, parsed));
                      setFormData((prev: any) => ({ ...prev, decimalPrecision: clamped, decimals: clamped }));
                    }
                  }
                }}
                onBlur={() => {
                  if (formData.decimalPrecision === '' || formData.decimalPrecision === undefined) {
                    setFormData((prev: any) => ({ ...prev, decimalPrecision: 2, decimals: 2 }));
                  }
                }}
                className="w-16 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
                title="Enter digits 0-12 or 'none'"
              />

              <button
                type="button"
                onClick={() => {
                  const cur = formData.decimalPrecision === 'none' || formData.decimalPrecision === 'None' ? 2 : (Number(formData.decimalPrecision ?? 2) || 0);
                  const next = Math.min(12, cur + 1);
                  setFormData((prev: any) => ({ ...prev, decimalPrecision: next, decimals: next }));
                }}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black flex items-center justify-center transition-colors cursor-pointer"
                title="Increase Decimal Digits (+1)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[
                { label: 'None', val: 'none' },
                { label: '0', val: 0 },
                { label: '1', val: 1 },
                { label: '2 (Def)', val: 2 },
                { label: '3', val: 3 },
                { label: '4', val: 4 },
                { label: '6', val: 6 },
                { label: '8', val: 8 },
                { label: '12', val: 12 },
              ].map(preset => {
                const isSelected = String(formData.decimalPrecision !== undefined ? formData.decimalPrecision : 2).toLowerCase() === String(preset.val).toLowerCase();
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setFormData((prev: any) => ({
                      ...prev,
                      decimalPrecision: preset.val,
                      decimals: preset.val === 'none' ? 0 : preset.val
                    }))}
                    className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/30 text-sky-200 border border-sky-500/80 font-bold shadow'
                        : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
