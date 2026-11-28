import React from 'react';
import { SHAPE_LIST, getShapeDefinition } from '../../../utils/hmiShapes';

interface PanelShapeSectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
  handleChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
}

export const PanelShapeSection: React.FC<PanelShapeSectionProps> = ({
  formData,
  setFormData,
  handleChange
}) => {
  const currentShape = formData.shapeType || 'rectangle';
  const isTransparent = !formData.bgColor || formData.bgColor === 'transparent';

  return (
    <div className="space-y-4 pt-3 border-t border-[#262626] bg-[#141414] p-4 rounded-xl border border-amber-500/30 shadow-inner">
      <div className="flex items-center justify-between">
        <span className="text-xs text-amber-400 font-bold uppercase tracking-wider flex items-center space-x-2">
          <i className="fas fa-shapes text-amber-400"></i>
          <span>Vector Shape Geometry & Stroke</span>
        </span>
        <span className="text-[10px] text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30 font-mono">
          {getShapeDefinition(currentShape).label}
        </span>
      </div>

      {/* Shape Geometry Type */}
      <div>
        <label className="text-xs text-slate-300 font-semibold block mb-1.5">Geometry Primitive</label>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
          {SHAPE_LIST.filter(s => s.id !== 'pipe').map(shape => (
            <button
              key={shape.id}
              type="button"
              onClick={() => {
                setFormData((prev: any) => ({
                  ...prev,
                  shapeType: shape.id,
                  shapePoints: shape.defaultPoints ? [...shape.defaultPoints] : prev.shapePoints
                }));
              }}
              className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer truncate ${
                currentShape === shape.id
                  ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                  : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
              }`}
            >
              {shape.label}
            </button>
          ))}
        </div>
      </div>

      {/* Fill & Stroke Colors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-slate-300 font-semibold">Fill Color</label>
            <label className="flex items-center space-x-1.5 cursor-pointer text-[10px] text-slate-400">
              <input
                type="checkbox"
                checked={isTransparent}
                onChange={(e) => {
                  setFormData((prev: any) => ({
                    ...prev,
                    bgColor: e.target.checked ? 'transparent' : (prev.bgColor && prev.bgColor !== 'transparent' ? prev.bgColor : '#1e293b')
                  }));
                }}
                className="w-3.5 h-3.5 accent-amber-500 rounded cursor-pointer"
              />
              <span>Transparent</span>
            </label>
          </div>
          {!isTransparent && (
            <div className="flex items-center space-x-2">
              <input
                type="color"
                name="bgColor"
                value={formData.bgColor || '#1e293b'}
                onChange={handleChange}
                className="w-9 h-8 bg-transparent cursor-pointer rounded border-0 outline-none"
              />
              <span className="text-xs font-mono text-slate-400">{formData.bgColor || '#1e293b'}</span>
            </div>
          )}
        </div>

        <div>
          <label className="text-xs text-slate-300 font-semibold block mb-1">Border / Stroke Color</label>
          <div className="flex items-center space-x-2">
            <input
              type="color"
              name="borderColor"
              value={formData.borderColor || '#38bdf8'}
              onChange={handleChange}
              className="w-9 h-8 bg-transparent cursor-pointer rounded border-0 outline-none"
            />
            <span className="text-xs font-mono text-slate-400">{formData.borderColor || '#38bdf8'}</span>
          </div>
        </div>
      </div>

      {/* Stroke Width, Corner Radius & Opacity */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-800">
        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-300 font-semibold">Stroke Width</span>
            <span className="font-mono text-amber-400 font-bold">{formData.borderWidth ?? 2}px</span>
          </div>
          <input
            type="range"
            min={0}
            max={20}
            step={1}
            value={formData.borderWidth ?? 2}
            onChange={(e) => setFormData((prev: any) => ({ ...prev, borderWidth: Number(e.target.value) }))}
            className="w-full accent-amber-500 cursor-pointer"
          />
        </div>

        {currentShape === 'rectangle' && (
          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <span className="text-slate-300 font-semibold">Corner Radius</span>
              <span className="font-mono text-amber-400 font-bold">{formData.borderRadius ?? 8}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={64}
              step={1}
              value={formData.borderRadius ?? 8}
              onChange={(e) => setFormData((prev: any) => ({ ...prev, borderRadius: Number(e.target.value) }))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>
        )}

        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="text-slate-300 font-semibold">Opacity</span>
            <span className="font-mono text-purple-300 font-bold">{Math.round((formData.opacity ?? 1) * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={formData.opacity ?? 1}
            onChange={(e) => setFormData((prev: any) => ({ ...prev, opacity: parseFloat(e.target.value) }))}
            className="w-full accent-purple-500 cursor-pointer"
          />
        </div>
      </div>

      {/* Glow / Shadow */}
      <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-800 space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs text-cyan-400 font-bold flex items-center space-x-2">
            <i className="fas fa-wand-magic-sparkles text-cyan-400"></i>
            <span>Shape Shadow / Glow</span>
          </label>
          <label className="flex items-center space-x-2 cursor-pointer select-none">
            <input
              type="checkbox"
              name="shadowEnabled"
              checked={!!formData.shadowEnabled}
              onChange={(e) => setFormData((prev: any) => ({ ...prev, shadowEnabled: e.target.checked }))}
              className="w-4 h-4 accent-cyan-500 rounded cursor-pointer"
            />
            <span className="text-xs text-slate-300 font-semibold">{formData.shadowEnabled ? 'Enabled' : 'Disabled'}</span>
          </label>
        </div>

        {formData.shadowEnabled && (
          <div className="grid grid-cols-2 gap-4 pt-1">
            <div>
              <label className="text-[10px] text-slate-400 font-bold block mb-1">Shadow Color</label>
              <input
                type="color"
                name="shadowColor"
                value={formData.shadowColor || '#38bdf8'}
                onChange={handleChange}
                className="w-full h-8 bg-transparent cursor-pointer rounded"
              />
            </div>
            <div>
              <label className="text-[10px] text-cyan-400 font-bold block mb-1">Blur ({formData.shadowIntensity ?? 12}px)</label>
              <input
                type="range"
                min={2}
                max={40}
                step={1}
                value={formData.shadowIntensity ?? 12}
                onChange={(e) => setFormData((prev: any) => ({ ...prev, shadowIntensity: parseInt(e.target.value, 10) || 12 }))}
                className="w-full accent-cyan-400 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none mt-2"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
