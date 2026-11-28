import React, { useState } from 'react';
import { AppState, PanelType } from '../../../types';
import { DecimalScalingEditor } from './DecimalScalingEditor';

interface PanelAppearanceSectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  appState?: AppState;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
  isActionable: boolean;
  isStaticText: boolean;
  isImage: boolean;
  isClock: boolean;
  isPipe: boolean;
  isShape: boolean;
  isScreenJump: boolean;
  isLED?: boolean;
  isSwitch?: boolean;
  dataSourceMode: 'mqtt' | 'driver';
}

export const PanelAppearanceSection: React.FC<PanelAppearanceSectionProps> = ({
  formData,
  setFormData,
  handleChange,
  isActionable,
  isStaticText,
  isImage,
  isClock,
  isPipe,
  isShape,
  isScreenJump,
  isLED,
  isSwitch,
}) => {
  const isActuallyLED = isLED ?? (formData.type === PanelType.LED);
  const isActuallySwitch = isSwitch ?? (formData.type === PanelType.SWITCH);

  // Retractable sections
  const [isDecimalExpanded, setIsDecimalExpanded] = useState<boolean>(true);
  const [isTextInputSizeExpanded, setIsTextInputSizeExpanded] = useState<boolean>(true);
  const [isTypographyExpanded, setIsTypographyExpanded] = useState<boolean>(false);
  const [isDimensionsExpanded, setIsDimensionsExpanded] = useState<boolean>(false);

  return (
    <div className="space-y-3">
      {/* ─── CONTAINER COLORS, BORDER & RADIUS (ALL WIDGETS EXCEPT SHAPE/PIPE) ─── */}
      {!isShape && !isPipe && (
        <div className="bg-[#111827] p-3.5 rounded-xl border border-slate-800 space-y-3">
          <span className="text-xs text-sky-400 font-bold uppercase tracking-wider flex items-center space-x-2">
            <i className="fas fa-palette text-sky-400"></i>
            <span>Card Colors, Border &amp; Opacity</span>
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-1">Background Color</label>
              <input
                type="color"
                name="bgColor"
                value={formData.bgColor && formData.bgColor !== 'transparent' ? formData.bgColor : '#0f172a'}
                onChange={handleChange}
                className="w-full h-8 bg-transparent cursor-pointer rounded"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-1">Border Color</label>
              <input
                type="color"
                name="borderColor"
                value={formData.borderColor || '#1e293b'}
                onChange={handleChange}
                className="w-full h-8 bg-transparent cursor-pointer rounded"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-1">Text Color</label>
              <input
                type="color"
                name="textColor"
                value={formData.textColor || '#f8fafc'}
                onChange={handleChange}
                className="w-full h-8 bg-transparent cursor-pointer rounded"
              />
            </div>
            <div>
              <label className="text-[10px] text-purple-400 font-bold block mb-1">
                Opacity ({Math.round((formData.opacity ?? 1) * 100)}%)
              </label>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={formData.opacity ?? 1}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, opacity: parseFloat(e.target.value) }))}
                className="w-full accent-purple-500 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none mt-2"
              />
            </div>
          </div>
        </div>
      )}

      {/* ─── LED INDICATOR: DEDICATED INDICATION ICON SIZE ─── */}
      {isActuallyLED && (
        <div className="bg-[#0f172a] p-3.5 rounded-xl border border-emerald-500/30 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-400 font-bold uppercase tracking-wider flex items-center space-x-2">
              <i className="fas fa-icons text-emerald-400"></i>
              <span>Indication Icon Size</span>
            </span>
            <span className="text-xs font-mono font-bold text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
              {formData.iconSize ?? 24} px
            </span>
          </div>

          <div className="flex items-center space-x-3 pt-1">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, iconSize: Math.max(12, (parseInt(String(prev.iconSize ?? 24)) || 24) - 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Decrease Icon Size (-2px)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>

              <input
                type="number"
                min="12"
                max="128"
                name="iconSize"
                value={formData.iconSize ?? 24}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, iconSize: Math.max(12, Math.min(128, parseInt(e.target.value) || 24)) }))}
                className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
              />

              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, iconSize: Math.min(128, (parseInt(String(prev.iconSize ?? 24)) || 24) + 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Increase Icon Size (+2px)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[16, 20, 24, 28, 32, 40, 48, 64].map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setFormData((prev: any) => ({ ...prev, iconSize: size }))}
                  className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                    (parseInt(String(formData.iconSize ?? 24)) || 24) === size
                      ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-500/80 font-bold shadow'
                      : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── LED INDICATOR: DEDICATED TEXT & LABEL FONT SIZE ─── */}
      {isActuallyLED && (
        <div className="bg-[#0b1329] p-3.5 rounded-xl border border-sky-500/30 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-sky-400 font-bold uppercase tracking-wider flex items-center space-x-2">
              <i className="fas fa-font text-sky-400"></i>
              <span>Indicator Label & Text Font Size</span>
            </span>
            <span className="text-xs font-mono font-bold text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded border border-sky-500/30">
              {formData.fontSize ?? 12} px
            </span>
          </div>

          <div className="flex items-center space-x-3 pt-1">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.max(8, (parseInt(String(prev.fontSize ?? 12)) || 12) - 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Decrease Font Size (-2px)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>

              <input
                type="number"
                min="8"
                max="72"
                name="fontSize"
                value={formData.fontSize ?? 12}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, fontSize: Math.max(8, Math.min(72, parseInt(e.target.value) || 12)) }))}
                className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
              />

              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.min(72, (parseInt(String(prev.fontSize ?? 12)) || 12) + 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Increase Font Size (+2px)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[10, 12, 14, 16, 18, 20, 24, 28].map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: size }))}
                  className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                    (parseInt(String(formData.fontSize ?? 12)) || 12) === size
                      ? 'bg-sky-500/30 text-sky-200 border border-sky-500/80 font-bold shadow'
                      : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── TOGGLE SWITCH: DEDICATED TOGGLE SWITCH SIZE ─── */}
      {isActuallySwitch && (
        <div className="bg-[#0f172a] p-3.5 rounded-xl border border-emerald-500/30 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-400 font-bold uppercase tracking-wider flex items-center space-x-2">
              <i className="fas fa-toggle-on text-emerald-400"></i>
              <span>Toggle Switch Size</span>
            </span>
            <span className="text-xs font-mono font-bold text-emerald-300 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
              {formData.switchSize ?? 48} px
            </span>
          </div>

          <div className="flex items-center space-x-3 pt-1">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, switchSize: Math.max(28, (parseInt(String(prev.switchSize ?? 48)) || 48) - 4) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Decrease Switch Size (-4px)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>

              <input
                type="number"
                min="28"
                max="120"
                name="switchSize"
                value={formData.switchSize ?? 48}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, switchSize: Math.max(28, Math.min(120, parseInt(e.target.value) || 48)) }))}
                className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
              />

              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, switchSize: Math.min(120, (parseInt(String(prev.switchSize ?? 48)) || 48) + 4) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-emerald-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Increase Switch Size (+4px)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[
                { label: 'Small (36px)', val: 36 },
                { label: 'Medium (48px)', val: 48 },
                { label: 'Large (64px)', val: 64 },
                { label: 'X-Large (80px)', val: 80 }
              ].map(preset => (
                <button
                  key={preset.val}
                  type="button"
                  onClick={() => setFormData((prev: any) => ({ ...prev, switchSize: preset.val }))}
                  className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                    (parseInt(String(formData.switchSize ?? 48)) || 48) === preset.val
                      ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-500/80 font-bold shadow'
                      : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── TOGGLE SWITCH: DEDICATED TEXT & LABEL FONT SIZE ─── */}
      {isActuallySwitch && (
        <div className="bg-[#0b1329] p-3.5 rounded-xl border border-sky-500/30 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-sky-400 font-bold uppercase tracking-wider flex items-center space-x-2">
              <i className="fas fa-font text-sky-400"></i>
              <span>Switch Label & Text Font Size</span>
            </span>
            <span className="text-xs font-mono font-bold text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded border border-sky-500/30">
              {formData.fontSize ?? 12} px
            </span>
          </div>

          <div className="flex items-center space-x-3 pt-1">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.max(8, (parseInt(String(prev.fontSize ?? 12)) || 12) - 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Decrease Font Size (-2px)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>

              <input
                type="number"
                min="8"
                max="72"
                name="fontSize"
                value={formData.fontSize ?? 12}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, fontSize: Math.max(8, Math.min(72, parseInt(e.target.value) || 12)) }))}
                className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
              />

              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.min(72, (parseInt(String(prev.fontSize ?? 12)) || 12) + 2) }))}
                className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                title="Increase Font Size (+2px)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[10, 12, 14, 16, 18, 20, 24, 28].map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: size }))}
                  className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                    (parseInt(String(formData.fontSize ?? 12)) || 12) === size
                      ? 'bg-sky-500/30 text-sky-200 border border-sky-500/80 font-bold shadow'
                      : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── SCREEN JUMP BUTTON LABEL FONT SIZE ─── */}
      {isScreenJump && (
        <div className="bg-[#0c1829] rounded-xl border border-sky-500/40 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <i className="fas fa-font text-sky-400 text-xs"></i>
              <span className="text-xs text-sky-400 font-bold uppercase tracking-wider">
                Button Label & Text Font Size
              </span>
            </div>
            <span className="text-xs font-mono text-sky-300 font-bold bg-sky-950/80 px-2 py-0.5 rounded border border-sky-800">
              {formData.fontSize ?? 14} px
            </span>
          </div>

          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.max(10, (parseInt(String(prev.fontSize ?? 14)) || 14) - 2) }))}
                className="w-7 h-7 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white text-xs cursor-pointer transition-colors"
                title="Decrease Font Size (-2px)"
              >
                <i className="fas fa-minus text-xs"></i>
              </button>
              <span className="w-10 text-center font-mono text-xs font-bold text-white">
                {formData.fontSize ?? 14}
              </span>
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: Math.min(36, (parseInt(String(prev.fontSize ?? 14)) || 14) + 2) }))}
                className="w-7 h-7 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 text-white text-xs cursor-pointer transition-colors"
                title="Increase Font Size (+2px)"
              >
                <i className="fas fa-plus text-xs"></i>
              </button>
            </div>

            <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
              {[11, 12, 14, 16, 18, 20, 24].map(size => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setFormData((prev: any) => ({ ...prev, fontSize: size }))}
                  className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                    (parseInt(String(formData.fontSize ?? 14)) || 14) === size
                      ? 'bg-sky-500/30 text-sky-200 border border-sky-500/80 font-bold shadow'
                      : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200 hover:border-slate-700'
                  }`}
                >
                  {size}px
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ─── DECIMAL FRACTION DIGITS (PRECISION: NONE TO 12, DEFAULT 2) ─── */}
      {!isStaticText && !isClock && !isPipe && !isShape && !isScreenJump && !isActuallyLED && !isActuallySwitch && (
        <div className="bg-[#0b1622] rounded-xl border border-sky-500/40 shadow-inner overflow-hidden transition-all">
          <div
            onClick={() => setIsDecimalExpanded(!isDecimalExpanded)}
            className="p-3.5 flex items-center justify-between cursor-pointer select-none hover:bg-sky-500/10 transition-colors"
          >
            <div className="flex items-center space-x-2">
              <i className={`fas fa-chevron-${isDecimalExpanded ? 'down' : 'right'} text-sky-400 text-xs transition-transform duration-200`}></i>
              <i className="fas fa-calculator text-sky-400"></i>
              <span className="text-xs text-sky-400 font-bold uppercase tracking-wider">
                Decimal Fraction Digits (Precision)
              </span>
            </div>
            <span className="text-xs font-mono font-bold text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded border border-sky-500/30">
              {formData.enableDecimalScaling
                ? `÷ ${formData.scaleDivisor || Math.pow(10, formData.scaleFractionDigits ?? 2) || 100} (${formData.scaleFractionDigits ?? 2} Dec)`
                : (formData.decimalPrecision === 'none' || formData.decimalPrecision === 'None'
                  ? 'None (Raw Float)'
                  : `${formData.decimalPrecision !== undefined ? formData.decimalPrecision : 2} Digits`)}
            </span>
          </div>

          {isDecimalExpanded && (
            <div className="p-4 pt-2 border-t border-sky-500/20">
              <DecimalScalingEditor
                formData={formData}
                setFormData={setFormData}
                accentColor="sky"
                showPrecisionControls={true}
              />
            </div>
          )}
        </div>
      )}

      {/* ─── TEXT INPUT BOX & TYPOGRAPHY SIZING (DEDICATED FOR TEXT_INPUT) ─── */}
      {formData.type === PanelType.TEXT_INPUT && (
        <div className="bg-[#13100a] rounded-xl border border-amber-500/40 shadow-inner overflow-hidden transition-all">
          <div
            onClick={() => setIsTextInputSizeExpanded(!isTextInputSizeExpanded)}
            className="p-3.5 flex items-center justify-between cursor-pointer select-none hover:bg-amber-500/10 transition-colors"
          >
            <div className="flex items-center space-x-2">
              <i className={`fas fa-chevron-${isTextInputSizeExpanded ? 'down' : 'right'} text-amber-400 text-xs transition-transform duration-200`}></i>
              <i className="fas fa-i-cursor text-amber-400"></i>
              <span className="text-xs text-amber-400 font-bold uppercase tracking-wider">
                Text Input Area Size & Font Typography
              </span>
            </div>
            <span className="text-xs font-mono font-bold text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
              Box: {formData.inputAreaHeight ?? 42}px | Font: {formData.inputFontSize ?? (formData.fontSize ?? 18)}px
            </span>
          </div>

          {isTextInputSizeExpanded && (
            <div className="p-4 pt-2 space-y-4 border-t border-amber-500/20">
              {/* Input Area Height / Section Size */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-amber-300 font-semibold flex items-center space-x-1.5">
                    <i className="fas fa-arrows-up-down text-[10px]"></i>
                    <span>Input Box Height / Section Size</span>
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-400">
                    {formData.inputAreaHeight ?? 42} px
                  </span>
                </div>
                <div className="flex items-center space-x-3">
                  <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => ({ ...prev, inputAreaHeight: Math.max(28, (parseInt(String(prev.inputAreaHeight ?? 42)) || 42) - 4) }))}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-amber-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-minus text-xs"></i>
                    </button>
                    <input
                      type="number"
                      min="28"
                      max="120"
                      name="inputAreaHeight"
                      value={formData.inputAreaHeight ?? 42}
                      onChange={(e) => setFormData((prev: any) => ({ ...prev, inputAreaHeight: Math.max(28, Math.min(120, parseInt(e.target.value) || 42)) }))}
                      className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => ({ ...prev, inputAreaHeight: Math.min(120, (parseInt(String(prev.inputAreaHeight ?? 42)) || 42) + 4) }))}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-amber-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-plus text-xs"></i>
                    </button>
                  </div>
                  <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                    {[
                      { label: 'Compact (32px)', val: 32 },
                      { label: 'Standard (42px)', val: 42 },
                      { label: 'Medium (52px)', val: 52 },
                      { label: 'Large (64px)', val: 64 },
                      { label: 'X-Large (80px)', val: 80 }
                    ].map(preset => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => setFormData((prev: any) => ({ ...prev, inputAreaHeight: preset.val }))}
                        className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                          (parseInt(String(formData.inputAreaHeight ?? 42)) || 42) === preset.val
                            ? 'bg-amber-500/30 text-amber-200 border border-amber-500/80 font-bold shadow'
                            : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Input Text Font Size */}
              <div className="space-y-2 border-t border-gray-800 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-amber-300 font-semibold flex items-center space-x-1.5">
                    <i className="fas fa-font text-[10px]"></i>
                    <span>Input Text Font Size</span>
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-400">
                    {formData.inputFontSize ?? (formData.fontSize ?? 18)} px
                  </span>
                </div>
                <div className="flex items-center space-x-3">
                  <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => {
                        const cur = parseInt(String(prev.inputFontSize ?? prev.fontSize ?? 18)) || 18;
                        const next = Math.max(10, cur - 2);
                        return { ...prev, inputFontSize: next, fontSize: next };
                      })}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-amber-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-minus text-xs"></i>
                    </button>
                    <input
                      type="number"
                      min="10"
                      max="72"
                      name="inputFontSize"
                      value={formData.inputFontSize ?? (formData.fontSize ?? 18)}
                      onChange={(e) => {
                        const val = Math.max(10, Math.min(72, parseInt(e.target.value) || 18));
                        setFormData((prev: any) => ({ ...prev, inputFontSize: val, fontSize: val }));
                      }}
                      className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => {
                        const cur = parseInt(String(prev.inputFontSize ?? prev.fontSize ?? 18)) || 18;
                        const next = Math.min(72, cur + 2);
                        return { ...prev, inputFontSize: next, fontSize: next };
                      })}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-amber-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-plus text-xs"></i>
                    </button>
                  </div>
                  <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                    {[14, 16, 18, 20, 24, 28, 36, 48].map(size => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setFormData((prev: any) => ({ ...prev, inputFontSize: size, fontSize: size }))}
                        className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                          (parseInt(String(formData.inputFontSize ?? formData.fontSize ?? 18)) || 18) === size
                            ? 'bg-amber-500/30 text-amber-200 border border-amber-500/80 font-bold shadow'
                            : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        {size}px
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Title / Label Font Size */}
              <div className="space-y-2 border-t border-gray-800 pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-300 font-semibold flex items-center space-x-1.5">
                    <i className="fas fa-tag text-[10px]"></i>
                    <span>Title / Label Font Size</span>
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-300">
                    {formData.labelFontSize ?? 11} px
                  </span>
                </div>
                <div className="flex items-center space-x-3">
                  <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => ({ ...prev, labelFontSize: Math.max(8, (parseInt(String(prev.labelFontSize ?? 11)) || 11) - 1) }))}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-minus text-xs"></i>
                    </button>
                    <input
                      type="number"
                      min="8"
                      max="32"
                      name="labelFontSize"
                      value={formData.labelFontSize ?? 11}
                      onChange={(e) => setFormData((prev: any) => ({ ...prev, labelFontSize: Math.max(8, Math.min(32, parseInt(e.target.value) || 11)) }))}
                      className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setFormData((prev: any) => ({ ...prev, labelFontSize: Math.min(32, (parseInt(String(prev.labelFontSize ?? 11)) || 11) + 1) }))}
                      className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <i className="fas fa-plus text-xs"></i>
                    </button>
                  </div>
                  <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                    {[9, 10, 11, 12, 14, 16].map(size => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setFormData((prev: any) => ({ ...prev, labelFontSize: size }))}
                        className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                          (parseInt(String(formData.labelFontSize ?? 11)) || 11) === size
                            ? 'bg-slate-700 text-white border border-slate-500 font-bold shadow'
                            : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                        }`}
                      >
                        {size}px
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── PROCESS VALUE FONT SIZE & TYPOGRAPHY (RETRACTABLE, FOR GAUGES & OTHER ELEMENTS) ─── */}
      {!isStaticText && !isClock && !isPipe && !isShape && !isScreenJump && !isActuallyLED && !isActuallySwitch && (
        <div className="bg-[#0d1520] rounded-xl border border-sky-500/40 shadow-inner overflow-hidden transition-all">
          <div
            onClick={() => setIsTypographyExpanded(!isTypographyExpanded)}
            className="p-3.5 flex items-center justify-between cursor-pointer select-none hover:bg-sky-500/10 transition-colors"
          >
            <div className="flex items-center space-x-2">
              <i className={`fas fa-chevron-${isTypographyExpanded ? 'down' : 'right'} text-sky-400 text-xs transition-transform duration-200`}></i>
              <i className="fas fa-text-height text-sky-400"></i>
              <span className="text-xs text-sky-400 font-bold uppercase tracking-wider">
                Process Value Font Size & Typography
              </span>
            </div>
            <span className="text-xs font-mono text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded border border-sky-500/30">
              {formData.fontSize ?? 18} px
            </span>
          </div>

          {isTypographyExpanded && (
            <div className="p-4 pt-2 space-y-3 border-t border-sky-500/20">
              <div className="flex items-center space-x-3 pt-1">
                <div className="flex items-center space-x-1 bg-slate-950 p-1 rounded-lg border border-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFormData((prev: any) => {
                      const next = Math.max(8, (parseInt(String(prev.fontSize ?? 18)) || 18) - 2);
                      return {
                        ...prev,
                        fontSize: next,
                        inputFontSize: prev.type === PanelType.TEXT_INPUT ? next : prev.inputFontSize
                      };
                    })}
                    className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    title="Decrease Font Size (-2px)"
                  >
                    <i className="fas fa-minus text-xs"></i>
                  </button>

                  <input
                    type="number"
                    min="8"
                    max="120"
                    name="fontSize"
                    value={formData.fontSize ?? 18}
                    onChange={(e) => {
                      const val = parseInt(e.target.value) || 18;
                      setFormData((prev: any) => ({
                        ...prev,
                        fontSize: val,
                        inputFontSize: prev.type === PanelType.TEXT_INPUT ? val : prev.inputFontSize
                      }));
                    }}
                    className="w-14 bg-transparent text-center text-white font-mono font-bold text-xs outline-none"
                  />

                  <button
                    type="button"
                    onClick={() => setFormData((prev: any) => {
                      const next = Math.min(120, (parseInt(String(prev.fontSize ?? 18)) || 18) + 2);
                      return {
                        ...prev,
                        fontSize: next,
                        inputFontSize: prev.type === PanelType.TEXT_INPUT ? next : prev.inputFontSize
                      };
                    })}
                    className="w-8 h-8 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black text-base flex items-center justify-center transition-colors cursor-pointer"
                    title="Increase Font Size (+2px)"
                  >
                    <i className="fas fa-plus text-xs"></i>
                  </button>
                </div>

                <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                  {[12, 16, 18, 20, 24, 28, 36, 48].map(size => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setFormData((prev: any) => ({
                        ...prev,
                        fontSize: size,
                        inputFontSize: prev.type === PanelType.TEXT_INPUT ? size : prev.inputFontSize
                      }))}
                      className={`px-2 py-1 rounded text-xs font-mono transition-all cursor-pointer ${
                        (parseInt(String(formData.fontSize ?? 18)) || 18) === size
                          ? 'bg-sky-500/30 text-sky-200 border border-sky-500/80 font-bold'
                          : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {size}px
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── ELEMENT CANVAS PIXEL DIMENSIONS (RETRACTABLE) ─── */}
      <div className="bg-[#141414] rounded-xl border border-gray-800 overflow-hidden transition-all">
        <div
          onClick={() => setIsDimensionsExpanded(!isDimensionsExpanded)}
          className="p-3.5 flex items-center justify-between cursor-pointer select-none hover:bg-white/5 transition-colors"
        >
          <div className="flex items-center space-x-2">
            <i className={`fas fa-chevron-${isDimensionsExpanded ? 'down' : 'right'} text-amber-400 text-xs transition-transform duration-200`}></i>
            <i className="fas fa-expand text-xs text-amber-500"></i>
            <span className="text-xs text-amber-500 font-semibold">Canvas Dimensions &amp; Coordinates</span>
          </div>
          <span className="text-[10px] text-gray-400 font-mono">
            {formData.w ?? 200} × {formData.h ?? 140} px
          </span>
        </div>

        {isDimensionsExpanded && (
          <div className="p-4 pt-2 border-t border-gray-800/80 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <span className="text-[10px] text-gray-400 block mb-1 font-mono">X (px)</span>
              <input
                type="number"
                name="x"
                value={formData.x ?? 20}
                onChange={handleChange}
                className="w-full bg-[#1a1a1a] text-white border border-gray-700 outline-none rounded-lg p-2 text-xs font-mono"
              />
            </div>
            <div>
              <span className="text-[10px] text-gray-400 block mb-1 font-mono">Y (px)</span>
              <input
                type="number"
                name="y"
                value={formData.y ?? 20}
                onChange={handleChange}
                className="w-full bg-[#1a1a1a] text-white border border-gray-700 outline-none rounded-lg p-2 text-xs font-mono"
              />
            </div>
            <div>
              <span className="text-[10px] text-gray-400 block mb-1 font-mono">Width (px)</span>
              <input
                type="number"
                min={20}
                name="w"
                value={formData.w ?? 200}
                onChange={handleChange}
                className="w-full bg-[#1a1a1a] text-white border border-gray-700 outline-none rounded-lg p-2 text-xs font-mono"
              />
            </div>
            <div>
              <span className="text-[10px] text-gray-400 block mb-1 font-mono">Height (px)</span>
              <input
                type="number"
                min={20}
                name="h"
                value={formData.h ?? 140}
                onChange={handleChange}
                className="w-full bg-[#1a1a1a] text-white border border-gray-700 outline-none rounded-lg p-2 text-xs font-mono"
              />
            </div>
          </div>
        )}
      </div>

      {/* ─── TIMESTAMP DISPLAY & PUBLISH CONFIRMATION ─── */}
      {!isStaticText && !isImage && !isClock && !isPipe && !isShape && !isScreenJump && (
        <div className={`grid grid-cols-1 ${isActionable ? 'sm:grid-cols-2' : ''} gap-3 pt-2`}>
          <div className="flex items-center space-x-3 bg-[#171717] p-2.5 rounded-lg border border-gray-800">
            <input type="checkbox" id="showReceivedTimeStamp" name="showReceivedTimeStamp" checked={formData.showReceivedTimeStamp ?? true} onChange={handleChange} className="w-4 h-4 accent-amber-500 rounded cursor-pointer" />
            <label htmlFor="showReceivedTimeStamp" className="text-gray-300 text-xs font-semibold flex items-center space-x-1 cursor-pointer">
              <i className="fas fa-clock text-emerald-400 text-[10px]"></i>
              <span>Show Subscribed (Rx) 24h Time</span>
            </label>
          </div>
          {isActionable && (
            <div className="flex items-center space-x-3 bg-[#171717] p-2.5 rounded-lg border border-gray-800">
              <input type="checkbox" id="showSentTimeStamp" name="showSentTimeStamp" checked={formData.showSentTimeStamp ?? true} onChange={handleChange} className="w-4 h-4 accent-amber-500 rounded cursor-pointer" />
              <label htmlFor="showSentTimeStamp" className="text-gray-300 text-xs font-semibold flex items-center space-x-1 cursor-pointer">
                <i className="fas fa-paper-plane text-amber-400 text-[10px]"></i>
                <span>Show Published (Tx) 24h Time</span>
              </label>
            </div>
          )}
        </div>
      )}

      {isActionable && (
        <div className="flex items-center space-x-3 bg-[#171717] p-2.5 rounded-lg border border-gray-800">
          <input type="checkbox" id="confirmPublish" name="confirmPublish" checked={formData.confirmPublish || false} onChange={handleChange} className="w-4 h-4 accent-amber-500 rounded cursor-pointer" />
          <label htmlFor="confirmPublish" className="text-gray-300 text-xs font-semibold cursor-pointer">Confirm Before Publish (Operator Confirmation Dialog)</label>
        </div>
      )}
    </div>
  );
};
