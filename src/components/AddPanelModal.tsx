import React, { useState, useMemo, useEffect } from 'react';
import { PANEL_ICONS } from '../constants';
import { PanelType } from '../types';

interface AddPanelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (type: string) => void;
}

type ElementCategory = 'all' | 'displays' | 'controls' | 'trends_sql' | 'graphics' | 'system';

const CATEGORY_TABS: Array<{ id: ElementCategory; label: string; icon: string }> = [
  { id: 'all', label: 'All', icon: 'fa-border-all' },
  { id: 'displays', label: 'Displays', icon: 'fa-gauge-high' },
  { id: 'controls', label: 'Controls', icon: 'fa-sliders' },
  { id: 'trends_sql', label: 'Trends & SQL', icon: 'fa-chart-line' },
  { id: 'graphics', label: 'Graphics & Shapes', icon: 'fa-shapes' },
  { id: 'system', label: '3D, Nav & Fleet', icon: 'fa-cubes' }
];

const PANEL_TYPES: Array<{ id: string; label: string; desc: string; category: Exclude<ElementCategory, 'all'> }> = [
  // Displays
  { id: PanelType.GAUGE, label: 'Gauge', desc: 'Analog semi-circular dial display for scalar values', category: 'displays' },
  { id: PanelType.PROGRESS, label: 'Progress Bar', desc: 'Visual level bar with color zones and min/max scale', category: 'displays' },
  { id: PanelType.LED, label: 'LED Indicator', desc: 'Status indicator lamp with animated icons & glowing aura', category: 'displays' },
  { id: PanelType.LOG, label: 'Value & Telemetry Readout', desc: 'Single-value numeric/textual readout card with precision scaling', category: 'displays' },
  { id: PanelType.TEXT_OUTPUT, label: 'Text Log / Console Stream', desc: 'Multi-line scrolling log or plain text message receiver', category: 'displays' },
  { id: PanelType.MULTI_STATE, label: 'Multi-State Indicator', desc: 'Multi-state labeled status badge & discrete state switcher', category: 'displays' },
  { id: PanelType.NODE_STATUS, label: 'Node Status', desc: 'Device heartbeat status indicator (Online / Waiting / Offline)', category: 'displays' },
  { id: PanelType.CLOCK, label: 'Live Date & Clock Display', desc: 'Real-time clock & calendar display (12h, 24h, Date+Time)', category: 'displays' },

  // Controls
  { id: PanelType.BUTTON, label: 'Action Button', desc: 'Momentary, Toggle, Set-Bit or Reset-Bit control pushbutton', category: 'controls' },
  { id: PanelType.SWITCH, label: 'Toggle Switch', desc: 'Binary ON/OFF switch for discrete actuator control', category: 'controls' },
  { id: PanelType.SLIDER, label: 'Range Slider', desc: 'Continuous analog setpoint adjustment slider', category: 'controls' },
  { id: PanelType.TEXT_INPUT, label: 'Text / Setpoint Input', desc: 'Validated numeric setpoint or alphanumeric command input', category: 'controls' },
  { id: PanelType.COMBO_BOX, label: 'Combo Box', desc: 'Dropdown selector for discrete mode/recipe payloads', category: 'controls' },
  { id: PanelType.RADIO_BUTTONS, label: 'Radio Buttons', desc: 'Mutually exclusive mode selection button group', category: 'controls' },
  { id: PanelType.COLOR_PICKER, label: 'Color Picker', desc: 'RGB swatch/color picker publishing hex payloads', category: 'controls' },
  { id: PanelType.DATE_PICKER, label: 'Date & Time Picker', desc: 'Calendar date/time input publishing ISO schedule payloads', category: 'controls' },

  // Trends, Alarms & SQL
  { id: PanelType.LINE_GRAPH, label: 'Line Graph / Trend', desc: 'Multi-pen real-time & historical chart with dual cursors', category: 'trends_sql' },
  { id: PanelType.ALARM_LOG, label: 'Alarm Historian Log', desc: 'Live & historical industrial alarm log viewer with ACK', category: 'trends_sql' },
  { id: PanelType.TASC_GRID, label: 'TASCGrid SQL Table', desc: 'Live SQL Server / Postgres table grid with thresholds & export', category: 'trends_sql' },

  // Graphics & Layout
  { id: PanelType.STATIC_TEXT, label: 'Static Text / Label', desc: 'Custom header title, annotation or multi-line label', category: 'graphics' },
  { id: PanelType.PIPE, label: 'Process Pipe', desc: 'Bendable industrial process pipe with animated flow stream', category: 'graphics' },
  { id: PanelType.SHAPE, label: 'Vector Shape / Geometry', desc: 'Configurable vector box, circle, line, polyline, star or arrow', category: 'graphics' },
  { id: PanelType.IMAGE, label: 'Media / Animated Graphic', desc: 'Import JPG, transparent PNG, GIF, or Symbol Library SVG', category: 'graphics' },

  // System / 3D / Fleet
  { id: PanelType.SCREEN_JUMP, label: 'Screen Jump Button', desc: 'Navigation button to switch between HMI screen pages', category: 'system' },
  { id: PanelType.CANVAS_3D, label: '3D SCADA Viewport', desc: 'Embed interactive 3D equipment assemblies with live tag binding', category: 'system' },
  { id: PanelType.FLEET_CLIENT_CARD, label: 'Customer Fleet Card', desc: 'Multi-customer tile with broker status, heartbeat & .tasc drilldown', category: 'system' },
];

const AddPanelModal: React.FC<AddPanelModalProps> = ({ isOpen, onClose, onSelect }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<ElementCategory>('all');

  useEffect(() => {
    if (!isOpen) return;
    setSearchQuery('');
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const filteredTypes = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return PANEL_TYPES.filter(item => {
      if (activeCategory !== 'all' && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, activeCategory]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select Panel Component"
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-slate-950/80 backdrop-blur-md p-0 sm:p-4 animate-in fade-in duration-150"
    >
      <div className="bg-slate-900 w-full max-w-2xl rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[88vh] border border-slate-800">
        {/* Header */}
        <div className="p-4 px-6 border-b border-slate-800 flex justify-between items-center bg-slate-950/80 shrink-0">
          <div className="flex items-center space-x-2.5">
            <i className="fas fa-plus-circle text-sky-400 text-lg"></i>
            <h2 className="text-lg font-bold text-white">Select Panel Component</h2>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-300 font-bold">
              {filteredTypes.length} Elements
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Element Library"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <i className="fas fa-times text-lg"></i>
          </button>
        </div>

        {/* Search & Category Tabs */}
        <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/50 space-y-2.5 shrink-0">
          <div className="relative">
            <i className="fas fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-xs"></i>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter components (e.g. gauge, pipe, switch, sql, 3d)..."
              autoFocus
              className="w-full bg-slate-900 border border-slate-800 focus:border-sky-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-slate-500 outline-none font-mono"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
              >
                <i className="fas fa-xmark text-xs"></i>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {CATEGORY_TABS.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center space-x-1.5 shrink-0 transition-all cursor-pointer ${
                  activeCategory === tab.id
                    ? 'bg-sky-500 text-slate-950 shadow'
                    : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                <i className={`fas ${tab.icon} text-[10px]`}></i>
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Component List */}
        <div className="overflow-y-auto flex-grow p-4">
          {filteredTypes.length === 0 ? (
            <div className="py-12 text-center text-slate-500 space-y-2">
              <i className="fas fa-filter-circle-xmark text-2xl"></i>
              <p className="text-xs font-semibold text-slate-300">No matching elements</p>
              <button
                type="button"
                onClick={() => { setSearchQuery(''); setActiveCategory('all'); }}
                className="px-3 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredTypes.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  onClick={() => onSelect(type.id)}
                  className="w-full flex items-center justify-between p-3 bg-slate-950/60 hover:bg-slate-800/80 rounded-2xl transition-all border border-slate-800/80 hover:border-sky-500/50 group text-left shadow-sm cursor-pointer"
                >
                  <div className="flex items-center space-x-3 min-w-0 flex-1 pr-2">
                    <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center text-lg group-hover:scale-110 transition-transform shrink-0">
                      {PANEL_ICONS[type.id] || <i className="fas fa-square"></i>}
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-slate-100 font-semibold text-sm group-hover:text-sky-400 transition-colors truncate">{type.label}</span>
                      <span className="text-slate-400 text-[11px] leading-snug line-clamp-2">{type.desc}</span>
                    </div>
                  </div>
                  <i className="fas fa-chevron-right text-slate-600 group-hover:text-sky-400 text-xs transition-colors shrink-0"></i>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AddPanelModal;
