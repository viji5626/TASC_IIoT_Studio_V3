import React, { useState } from 'react';
import { ProjectLibrary } from '../../../3d/library/ProjectLibrary';
import { ProjectLibraryBrowser } from '../../../3d/library/ProjectLibraryBrowser';

interface PanelCanvas3dConfigSectionProps {
  formData: any;
  setFormData: React.Dispatch<React.SetStateAction<any>>;
}

export const PanelCanvas3dConfigSection: React.FC<PanelCanvas3dConfigSectionProps> = ({
  formData,
  setFormData,
}) => {
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const selectedAssembly = formData.canvas3dAssemblyId
    ? ProjectLibrary.getById(formData.canvas3dAssemblyId)
    : null;

  return (
    <div className="space-y-4 bg-slate-950/60 border border-indigo-500/30 rounded-xl p-4">
      <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2">
          <i className="fas fa-cube text-indigo-400 text-sm"></i>
          <span className="font-bold text-indigo-300 uppercase tracking-wider text-xs">
            3D Viewport Assembly Settings
          </span>
        </div>
        {selectedAssembly && (
          <span className="text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-full">
            {selectedAssembly.objectCount} Objects • {selectedAssembly.tagCount} Bindings
          </span>
        )}
      </div>

      {/* Assembly Picker */}
      <div className="space-y-1.5">
        <label className="text-xs text-slate-300 font-semibold block">Assigned 3D Assembly</label>
        <div className="flex items-center gap-2">
          <div className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-200 truncate">
            {selectedAssembly
              ? selectedAssembly.name
              : formData.canvas3dAssemblyId
              ? `Missing Assembly (${formData.canvas3dAssemblyId})`
              : 'None Selected'}
          </div>
          <button
            type="button"
            onClick={() => setIsLibraryOpen(true)}
            className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
          >
            <i className="fas fa-layer-group"></i>
            <span>Browse Library</span>
          </button>
          {formData.canvas3dAssemblyId && (
            <button
              type="button"
              onClick={() => setFormData((prev: any) => ({ ...prev, canvas3dAssemblyId: undefined }))}
              className="px-2.5 py-2 bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 rounded-lg text-xs transition-colors cursor-pointer"
              title="Clear assembly"
            >
              <i className="fas fa-xmark"></i>
            </button>
          )}
        </div>
      </div>

      {/* Camera Preset & Background Opacity */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs text-slate-300 font-semibold block mb-1">Camera Angle Preset</label>
          <select
            value={formData.canvas3dCameraPreset || 'isometric'}
            onChange={e =>
              setFormData((prev: any) => ({ ...prev, canvas3dCameraPreset: e.target.value }))
            }
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
          >
            <option value="isometric">Isometric View</option>
            <option value="top">Top (Plan)</option>
            <option value="front">Front (Elevation)</option>
            <option value="side">Side (Right)</option>
            <option value="left">Left View</option>
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <label className="text-slate-300 font-semibold">Viewport Backdrop Opacity</label>
            <span className="font-mono text-sky-300">{Math.round((formData.canvas3dBgAlpha ?? 0) * 100)}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={formData.canvas3dBgAlpha ?? 0}
            onChange={e =>
              setFormData((prev: any) => ({ ...prev, canvas3dBgAlpha: parseFloat(e.target.value) }))
            }
            className="w-full accent-indigo-500 cursor-pointer mt-1.5"
          />
        </div>
      </div>

      {/* Editor & Runtime Behavior Toggles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
        <label className="flex items-center gap-2 bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={formData.canvas3dShowGrid !== false}
            onChange={e =>
              setFormData((prev: any) => ({ ...prev, canvas3dShowGrid: e.target.checked }))
            }
            className="accent-indigo-500"
          />
          <span className="text-xs text-slate-300 font-medium">Editor Grid</span>
        </label>

        <label className="flex items-center gap-2 bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={formData.canvas3dShowAxes !== false}
            onChange={e =>
              setFormData((prev: any) => ({ ...prev, canvas3dShowAxes: e.target.checked }))
            }
            className="accent-indigo-500"
          />
          <span className="text-xs text-slate-300 font-medium">Editor Axes</span>
        </label>

        <label className="flex items-center gap-2 bg-slate-900/80 border border-slate-800 rounded-lg p-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(formData.canvas3dAllowRuntimeOrbit)}
            onChange={e =>
              setFormData((prev: any) => ({ ...prev, canvas3dAllowRuntimeOrbit: e.target.checked }))
            }
            className="accent-indigo-500"
          />
          <span className="text-xs text-slate-300 font-medium">Runtime Orbit</span>
        </label>
      </div>

      <ProjectLibraryBrowser
        isOpen={isLibraryOpen}
        onClose={() => setIsLibraryOpen(false)}
        onImport={asm => {
          setFormData((prev: any) => ({
            ...prev,
            canvas3dAssemblyId: asm.assemblyId,
          }));
          setIsLibraryOpen(false);
        }}
      />
    </div>
  );
};
