import React, { useState, useEffect } from 'react';
import { Panel, PanelType, AppState, HistorianTag } from '../types';
import IconPicker from './IconPicker';
import ColorPicker from './ColorPicker';
import { useAppStore } from '../store/useAppStore';

// Modular Sections
import { PanelDataSourceSection } from './editPanel/sections/PanelDataSourceSection';
import { PanelAlarmsSection } from './editPanel/sections/PanelAlarmsSection';
import { PanelTrendSection } from './editPanel/sections/PanelTrendSection';
import { PanelOptionsEditor } from './editPanel/sections/PanelOptionsEditor';
import { PanelControlsSection } from './editPanel/sections/PanelControlsSection';
import { PanelMediaAndPipeSection } from './editPanel/sections/PanelMediaAndPipeSection';
import { PanelSetpointSection } from './editPanel/sections/PanelSetpointSection';
import { PanelSymbolSection } from './editPanel/sections/PanelSymbolSection';
import { PanelAppearanceSection } from './editPanel/sections/PanelAppearanceSection';
import { PanelAlarmLogConfigSection } from './editPanel/sections/PanelAlarmLogConfigSection';
import { PanelTASCGridConfigSection } from './editPanel/sections/PanelTASCGridConfigSection';
import { PanelCanvas3dConfigSection } from './editPanel/sections/PanelCanvas3dConfigSection';
import { PanelTextDisplaySection } from './editPanel/sections/PanelTextDisplaySection';
import { PanelShapeSection } from './editPanel/sections/PanelShapeSection';
import { getResolvedZones } from '../utils/gaugeThresholds';
import { inspectFleetPackage, mergeFleetPackageIntoAppState } from '../utils/fleetPackageMerger';

interface EditPanelModalProps {
  panel: Partial<Panel>;
  isOpen: boolean;
  onClose: () => void;
  onSave?: (updatedPanel: any) => void;
  appState?: AppState;
  onAddHistorianTag?: (tag: HistorianTag) => void;
}

const EditPanelModal: React.FC<EditPanelModalProps> = ({ 
  panel, 
  isOpen, 
  onClose, 
  onSave: onSaveProp, 
  appState: appStateProp, 
  onAddHistorianTag: onAddHistorianTagProp 
}) => {
  const store = useAppStore();
  const appState = appStateProp ?? store.appState;
  const onSave = onSaveProp ?? store.handleSavePanel;
  const onAddHistorianTag = onAddHistorianTagProp ?? ((newTag: HistorianTag) => {
    store.setAppState(prev => ({
      ...prev,
      historianTags: [...(prev.historianTags || []).filter(t => t.id !== newTag.id), newTag]
    }));
  });

  const [formData, setFormData] = useState<any>(panel);
  const [pickingIconFor, setPickingIconFor] = useState<'on' | 'off' | null>(null);
  const [pickingColorFor, setPickingColorFor] = useState<string | null>(null);
  const [optionsStr, setOptionsStr] = useState('');
  const [optionItems, setOptionItems] = useState<{ label: string; value: string }[]>([]);
  const [dataSourceMode, setDataSourceMode] = useState<'mqtt' | 'driver'>(
    panel.dataSourceMode ?? 'mqtt'
  );
  const [activeTab, setActiveTab] = useState<'source' | 'behavior' | 'alarms' | 'appearance'>('behavior');
  const [pendingFleetAppState, setPendingFleetAppState] = useState<{
    connections: any[];
    dashboards: any[];
    panels: any[];
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPendingFleetAppState(null);
      const t = panel.type;
      const startsOnBehavior = [
        PanelType.STATIC_TEXT,
        PanelType.CLOCK,
        PanelType.SCREEN_JUMP,
        PanelType.SHAPE,
        PanelType.PIPE,
        PanelType.ALARM_LOG,
        PanelType.TASC_GRID,
        PanelType.CANVAS_3D,
        PanelType.FLEET_CLIENT_CARD
      ].includes(t as any);
      setActiveTab(startsOnBehavior ? 'behavior' : 'source');
      setDataSourceMode(panel.dataSourceMode ?? 'mqtt');
      const resolved = getResolvedZones(panel);
      const pMin = resolved.min;
      const pMax = resolved.max;
      const lowDefault = resolved.thresholds[0];
      const highDefault = resolved.thresholds[resolved.thresholds.length - 1];

      const initialOptionItems = (panel.optionItems && panel.optionItems.length > 0)
        ? panel.optionItems
        : (panel.options || []).map(opt => {
            if (typeof opt === 'string' && opt.includes(':')) {
              const parts = opt.split(':');
              return { label: parts[0].trim(), value: parts.slice(1).join(':').trim() };
            }
            return { label: String(opt), value: String(opt) };
          });

      if (initialOptionItems.length === 0) {
        initialOptionItems.push(
          { label: 'Selection 1', value: '20' },
          { label: 'Selection 2', value: '40' },
          { label: 'Selection 3', value: '60' },
          { label: 'Selection 4', value: '80' }
        );
      }
      setOptionItems(initialOptionItems);

      setFormData({
        ...panel,
        qos: panel.qos ?? 0,
        decimalPrecision: panel.decimalPrecision !== undefined ? panel.decimalPrecision : 2,
        enableDecimalScaling: panel.enableDecimalScaling ?? false,
        scaleIntegerDigits: panel.scaleIntegerDigits ?? 2,
        scaleFractionDigits: panel.scaleFractionDigits ?? 2,
        scaleDivisor: panel.scaleDivisor ?? 100,
        inputFontSize: panel.inputFontSize ?? (panel.fontSize ?? 18),
        inputAreaHeight: panel.inputAreaHeight ?? 42,
        labelFontSize: panel.labelFontSize ?? 11,
        payloadMin: pMin,
        payloadMax: pMax,
        colorZones: resolved.zones,
        thresholds: resolved.thresholds,
        lowThreshold: lowDefault,
        highThreshold: highDefault,
        colSpan: panel.colSpan ?? 1,
        rowSpan: panel.rowSpan ?? 1,
        firstColor: resolved.zones[0]?.color ?? panel.firstColor ?? '#38bdf8',
        secondColor: resolved.zones[1]?.color ?? panel.secondColor ?? '#f59e0b',
        thirdColor: resolved.zones[2]?.color ?? panel.thirdColor ?? '#ef4444',
        penColor: panel.penColor ?? panel.firstColor ?? '#38bdf8',
        penThickness: panel.penThickness ?? 2,
        graphType: panel.graphType ?? 'line',
        showGrid: panel.showGrid ?? true,
        fillArea: panel.fillArea ?? true,
        showNodeMarkers: panel.showNodeMarkers ?? false,
        iconOn: panel.iconOn ?? 'fa-fan',
        iconOff: panel.iconOff ?? 'fa-fan',
        iconColorOn: panel.iconColorOn ?? '#10b981',
        iconColorOff: panel.iconColorOff ?? '#4b5563',
        fontSize: panel.fontSize ?? (panel.type === PanelType.LED || panel.type === PanelType.SWITCH ? 12 : 18),
        iconSize: panel.iconSize ?? 24,
        switchSize: panel.switchSize ?? 48,
        textAlign: panel.textAlign ?? (panel.type === PanelType.GAUGE ? 'center' : 'left'),
        textWrap: panel.textWrap ?? (panel.type === PanelType.STATIC_TEXT),
        payloadOn: panel.payloadOn ?? '1',
        payloadOff: panel.payloadOff ?? '0',
        showReceivedTimeStamp: panel.showReceivedTimeStamp ?? true,
        showSentTimeStamp: panel.showSentTimeStamp ?? true,
        sliderStep: panel.sliderStep ?? 1,
        publishPattern: panel.publishPattern ?? (panel.jsonPath && panel.jsonPath.includes('<payload>') ? panel.jsonPath : ''),
        publishTopic: panel.publishTopic ?? '',
        confirmPublish: panel.confirmPublish ?? false,
        clearOnPublish: panel.clearOnPublish ?? false,
        showActiveZoneName: panel.showActiveZoneName ?? false,
        enableLowAlarm: panel.enableLowAlarm ?? false,
        enableMidAlarm: panel.enableMidAlarm ?? false,
        enableHighAlarm: panel.enableHighAlarm ?? false,
        lowAlarmMsg: panel.lowAlarmMsg ?? 'Low Zone Warning',
        midAlarmMsg: panel.midAlarmMsg ?? 'Mid Zone Warning',
        highAlarmMsg: panel.highAlarmMsg ?? 'High Critical Alarm',
        options: initialOptionItems.map(o => `${o.label}:${o.value}`),
        optionItems: initialOptionItems,
        alarmViewMode: panel.alarmViewMode ?? 'live',
        pageSize: panel.pageSize ?? 5,
        maxDisplayRows: panel.maxDisplayRows ?? 100,

        // Equipment Trip Tag & Alarms
        enableTrip: panel.enableTrip ?? false,
        tripTopic: panel.tripTopic ?? '',
        tripJsonPath: panel.tripJsonPath ?? '',
        payloadTrip: panel.payloadTrip ?? '1',
        tripMessage: panel.tripMessage ?? 'EQUIPMENT TRIP / FAULT DETECTED',
        tripColor: panel.tripColor ?? '#ef4444',
        tripAnimStyle: panel.tripAnimStyle ?? 'flash_strobe'
      });
      setOptionsStr(initialOptionItems.map(o => `${o.label}:${o.value}`).join(', '));
    }
  }, [isOpen, panel]);

  if (!isOpen) return null;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value, type } = e.target;
    let val: any = value;
    if (type === 'checkbox') {
      val = (e.target as HTMLInputElement).checked;
    } else if (type === 'number') {
      val = value === '' ? '' : Number(value);
    }

    setFormData((prev: any) => {
      const next = { ...prev, [name]: val };
      if (name === 'payloadMin' || name === 'payloadMax') {
        const pMin = name === 'payloadMin' ? Number(val) : Number(prev.payloadMin ?? 0);
        const pMax = name === 'payloadMax' ? Number(val) : Number(prev.payloadMax ?? 100);
        if (pMin < pMax) {
          const range = pMax - pMin;
          next.lowThreshold = Math.max(pMin, Math.min(Number(prev.lowThreshold ?? pMin + range * 0.33), pMax));
          next.highThreshold = Math.max(next.lowThreshold, Math.min(Number(prev.highThreshold ?? pMin + range * 0.66), pMax));
        }
      }
      return next;
    });
  };

  const handleLowThresholdChange = (newLow: number) => {
    setFormData((prev: any) => {
      const pMin = Number(prev.payloadMin ?? 0);
      const pMax = Number(prev.payloadMax ?? 100);
      const clampedLow = Math.max(pMin, Math.min(newLow, pMax));
      const clampedHigh = Math.max(clampedLow, Number(prev.highThreshold ?? pMax));
      return {
        ...prev,
        lowThreshold: clampedLow,
        highThreshold: clampedHigh
      };
    });
  };

  const handleHighThresholdChange = (newHigh: number) => {
    setFormData((prev: any) => {
      const pMin = Number(prev.payloadMin ?? 0);
      const pMax = Number(prev.payloadMax ?? 100);
      const clampedHigh = Math.max(pMin, Math.min(newHigh, pMax));
      const clampedLow = Math.min(Number(prev.lowThreshold ?? pMin), clampedHigh);
      return {
        ...prev,
        lowThreshold: clampedLow,
        highThreshold: clampedHigh
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // Commit deferred sub-customer .tasc package merge only on explicit Save
    if (pendingFleetAppState && store?.setAppState) {
      store.setAppState((prev: AppState) => ({
        ...prev,
        connections: pendingFleetAppState.connections,
        dashboards: pendingFleetAppState.dashboards,
        panels: pendingFleetAppState.panels
      }));
    }

    const sanitizedMin = formData.payloadMin === '' || !Number.isFinite(Number(formData.payloadMin)) ? 0 : Number(formData.payloadMin);
    const rawMax = formData.payloadMax === '' || !Number.isFinite(Number(formData.payloadMax)) ? sanitizedMin + 100 : Number(formData.payloadMax);
    const sanitizedMax = rawMax > sanitizedMin ? rawMax : sanitizedMin + 1;

    onSave({
      ...formData,
      payloadMin: sanitizedMin,
      payloadMax: sanitizedMax,
      sliderStep: formData.sliderStep === '' ? 1 : Number(formData.sliderStep) || 1,
      fontSize: formData.fontSize === '' ? 18 : Number(formData.fontSize) || 18,
      dataSourceMode,
      options: optionItems.map(o => `${o.label}:${o.value}`),
      optionItems
    });
    onClose();
  };

  const isActionable = [
    PanelType.BUTTON,
    PanelType.SWITCH,
    PanelType.SLIDER,
    PanelType.TEXT_INPUT,
    PanelType.COMBO_BOX,
    PanelType.RADIO_BUTTONS,
    PanelType.MULTI_STATE,
    PanelType.COLOR_PICKER,
    PanelType.DATE_PICKER
  ].includes(formData.type);

  const isGauge = [
    PanelType.GAUGE,
    PanelType.PROGRESS,
    PanelType.TEXT_OUTPUT,
    PanelType.TEXT_INPUT,
    PanelType.SLIDER,
    'gauge',
    'progress',
    'text_output',
    'text_display',
    'text_input',
    'slider',
    'log'
  ].includes(formData.type);

  const isLED = formData.type === PanelType.LED;
  const isSwitch = formData.type === PanelType.SWITCH;
  const isButton = formData.type === PanelType.BUTTON;
  const isSlider = formData.type === PanelType.SLIDER;
  const isTextInput = formData.type === PanelType.TEXT_INPUT;
  const isStaticText = formData.type === PanelType.STATIC_TEXT;
  const isScreenJump = formData.type === PanelType.SCREEN_JUMP;
  const isFleetClientCard = formData.type === PanelType.FLEET_CLIENT_CARD;
  const isImage = formData.type === PanelType.IMAGE;
  const isClock = formData.type === PanelType.CLOCK;
  const isPipe = formData.type === PanelType.PIPE;
  const isShape = formData.type === PanelType.SHAPE;
  const isLineGraph = formData.type === PanelType.LINE_GRAPH;
  const isAlarmLog = formData.type === PanelType.ALARM_LOG;
  const isTascGrid = formData.type === PanelType.TASC_GRID || formData.type === 'tasc_grid';
  const isCanvas3d = formData.type === PanelType.CANVAS_3D || (formData.type as string) === 'canvas_3d';
  const isOptionsType = formData.type === PanelType.COMBO_BOX || formData.type === PanelType.RADIO_BUTTONS || formData.type === PanelType.MULTI_STATE;
  const isRadioButtons = formData.type === PanelType.RADIO_BUTTONS;
  const isComboBox = formData.type === PanelType.COMBO_BOX;
  const isSetpointInput = isSlider || isTextInput;
  const isTextOutput = formData.type === PanelType.TEXT_OUTPUT || (formData.type as string) === 'text_output' || (formData.type as string) === 'text_display' || formData.type === PanelType.LOG;
  const isStaticOrDecorative = isStaticText || isClock || isScreenJump || isPipe || isShape || isFleetClientCard;

  const showSourceTab = !isTascGrid && !isCanvas3d && !isStaticText && !isClock && !isScreenJump && !isAlarmLog && !isShape;
  const showAlarmsTab = !isTascGrid && !isCanvas3d && !isStaticOrDecorative && !isLineGraph && !isAlarmLog;

  const effectiveTab =
    activeTab === 'source' && !showSourceTab
      ? 'behavior'
      : activeTab === 'alarms' && !showAlarmsTab
      ? 'behavior'
      : activeTab;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
      <form onSubmit={handleSubmit} className="bg-[#121212] border border-[#262626] rounded-2xl w-full max-w-2xl p-6 space-y-6 shadow-2xl my-8 max-h-[90vh] overflow-y-auto">
        <div className="flex justify-between items-center border-b border-[#262626] pb-4">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-500 font-bold">
              <i className="fas fa-sliders"></i>
            </div>
            <div>
              <h2 className="text-lg font-bold text-white uppercase tracking-wider">Configure Panel</h2>
              <p className="text-xs text-gray-400">Customize telemetry data bindings, alarms, and appearance</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="w-8 h-8 rounded-lg bg-[#1a1a1a] text-gray-400 hover:text-white flex items-center justify-center transition-colors">
            <i className="fas fa-times"></i>
          </button>
        </div>

        <div className="space-y-4 text-xs">
          {/* Panel Name, Name Alignment, Wrap Name & Description */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-4 relative border-b border-gray-700 py-2">
              <label className="text-xs text-amber-500 absolute -top-2">Panel Name *</label>
              <input name="panelName" value={formData.panelName || ''} onChange={handleChange} required className="w-full bg-transparent outline-none text-white py-2" placeholder="e.g. Tank Level" />
            </div>
            <div className="sm:col-span-3 relative border-b border-gray-700 py-1 flex flex-col justify-end">
              <label className="text-xs text-amber-500 mb-1 flex items-center space-x-1">
                <i className="fas fa-align-center text-[10px]"></i>
                <span>Name Alignment</span>
              </label>
              <div className="flex items-center space-x-1">
                {(['left', 'center', 'right'] as const).map(align => (
                  <button
                    key={align}
                    type="button"
                    onClick={() => setFormData((prev: any) => ({ ...prev, textAlign: align }))}
                    className={`flex-1 py-1 px-1 rounded text-[11px] font-semibold flex items-center justify-center space-x-1 transition-all cursor-pointer ${
                      (formData.textAlign || 'left') === align
                        ? 'bg-amber-500 text-black shadow-md font-bold'
                        : 'bg-[#1e1e1e] text-gray-400 hover:text-white'
                    }`}
                    title={`Align Name ${align.toUpperCase()}`}
                  >
                    <i className={`fas fa-align-${align} text-[10px]`}></i>
                    <span className="capitalize text-[10px]">{align}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="sm:col-span-2 relative border-b border-gray-700 py-1 flex flex-col justify-end">
              <label className="text-xs text-amber-500 mb-1 flex items-center space-x-1">
                <i className="fas fa-text-width text-[10px]"></i>
                <span>Wrap Name</span>
              </label>
              <button
                type="button"
                onClick={() => setFormData((prev: any) => ({ ...prev, textWrap: !prev.textWrap }))}
                className={`w-full py-1 px-1.5 rounded text-[11px] font-bold flex items-center justify-center space-x-1 transition-all cursor-pointer ${
                  formData.textWrap
                    ? 'bg-amber-500 text-black shadow-md'
                    : 'bg-[#1e1e1e] text-gray-400 hover:text-white'
                }`}
                title="Toggle Wrap Panel Name across multiple lines instead of truncating with ellipsis"
              >
                <i className={`fas fa-text-width text-[10px] ${formData.textWrap ? 'text-black' : 'text-amber-400'}`}></i>
                <span>{formData.textWrap ? 'ON' : 'OFF'}</span>
              </button>
            </div>
            <div className="sm:col-span-3 relative border-b border-gray-700 py-2">
              <label className="text-xs text-gray-400 absolute -top-2">Description</label>
              <input name="description" value={formData.description || ''} onChange={handleChange} className="w-full bg-transparent outline-none text-white py-2" placeholder="Optional notes" />
            </div>
          </div>

          {/* Compact Category Tabs */}
          <div className="flex items-center gap-1.5 bg-[#0b0f17] p-1 rounded-xl border border-slate-800/90 overflow-x-auto">
            {showSourceTab && (
              <button
                type="button"
                onClick={() => setActiveTab('source')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer shrink-0 ${
                  effectiveTab === 'source' ? 'bg-sky-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                <i className="fas fa-satellite-dish text-[10px]"></i>
                <span>Data Source</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('behavior')}
              className={`flex-1 py-1.5 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer shrink-0 ${
                effectiveTab === 'behavior' ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fas fa-sliders text-[10px]"></i>
              <span>Widget &amp; Behavior</span>
            </button>
            {showAlarmsTab && (
              <button
                type="button"
                onClick={() => setActiveTab('alarms')}
                className={`flex-1 py-1.5 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer shrink-0 ${
                  effectiveTab === 'alarms' ? 'bg-rose-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                <i className="fas fa-bell text-[10px]"></i>
                <span>Alarms &amp; Watchdog</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('appearance')}
              className={`flex-1 py-1.5 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer shrink-0 ${
                effectiveTab === 'appearance' ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fas fa-palette text-[10px]"></i>
              <span>Appearance</span>
            </button>
          </div>

          {/* ── TAB 1: DATA SOURCE ── */}
          {effectiveTab === 'source' && showSourceTab && (
            <PanelDataSourceSection
              formData={formData}
              setFormData={setFormData}
              dataSourceMode={dataSourceMode}
              setDataSourceMode={setDataSourceMode}
              appState={appState}
              handleChange={handleChange}
              isActionable={isActionable}
              isStaticText={isStaticText}
              isClock={isClock}
              isScreenJump={isScreenJump}
              isLineGraph={isLineGraph}
              isShape={isShape}
              isImage={isImage}
            />
          )}

          {/* ── TAB 2: WIDGET & BEHAVIOR ── */}
          {effectiveTab === 'behavior' && (
            isTascGrid ? (
              <PanelTASCGridConfigSection
                formData={formData}
                setFormData={setFormData}
                handleChange={handleChange}
              />
            ) : isCanvas3d ? (
              <PanelCanvas3dConfigSection
                formData={formData}
                setFormData={setFormData}
              />
            ) : (
              <>
                <PanelMediaAndPipeSection
                  formData={formData}
                  setFormData={setFormData}
                  handleChange={handleChange}
                  isStaticText={isStaticText}
                  isScreenJump={isScreenJump}
                  isImage={isImage}
                  isClock={isClock}
                  isPipe={isPipe}
                  dashboards={appState?.dashboards || store?.appState?.dashboards || []}
                  connections={appState?.connections || store?.appState?.connections || []}
                />

                {isShape && (
                  <PanelShapeSection
                    formData={formData}
                    setFormData={setFormData}
                    handleChange={handleChange}
                  />
                )}

                {isFleetClientCard && (() => {
                  const sourceConnections = pendingFleetAppState?.connections || appState?.connections || store?.appState?.connections || [];
                  const sourceDashboards = pendingFleetAppState?.dashboards || appState?.dashboards || store?.appState?.dashboards || [];
                  const targetConnId = formData.brokerConnectionId || formData.connectionId;
                  const boundBroker = sourceConnections.find((c: any) => c.connectionId === targetConnId);

                  const handleDirectFleetFile = async (selectedFile: File) => {
                    if (!selectedFile) return;
                    try {
                      const text = await selectedFile.text();
                      const parsed = JSON.parse(text);
                      const result = await inspectFleetPackage(parsed, selectedFile.name);
                      if (!result.isValid) {
                        alert(result.error || 'Invalid .tasc package format.');
                        return;
                      }

                      const activeMasterDashboardId = sourceDashboards.find((d: any) => d.isHome)?.dashboardId || sourceDashboards[0]?.dashboardId || 'dash_home';
                      const currentAppState = appState || store?.appState;

                      const defaultHeartbeatTag = result.candidateHeartbeatTags.find((t: any) => t.isLikelyHeartbeat)?.topic ||
                        result.candidateHeartbeatTags[0]?.topic ||
                        (result.panels.find((p: any) => p.topic)?.topic || 'TASC_R1');

                      const mergeResult = mergeFleetPackageIntoAppState(
                        currentAppState,
                        {
                          connections: result.connections,
                          dashboards: result.dashboards,
                          panels: result.panels
                        },
                        {
                          clientName: result.clientName,
                          plantLocation: result.notes || '',
                          selectedConnectionId: result.primaryConnection?.connectionId,
                          selectedHeartbeatTopic: defaultHeartbeatTag,
                          heartbeatTimeoutSec: Number(formData.heartbeatTimeoutSec) || 15,
                          selectedDashboardId: result.primaryDashboard?.dashboardId,
                          masterDashboardId: activeMasterDashboardId
                        }
                      );

                      // Defer commit until Save Changes
                      setPendingFleetAppState({
                        connections: mergeResult.updatedConnections,
                        dashboards: mergeResult.updatedDashboards,
                        panels: mergeResult.updatedPanels
                      });

                      setFormData((prev: any) => ({
                        ...prev,
                        ...mergeResult.fleetCardConfig,
                        panelName: result.clientName,
                        subCustomerName: result.clientName,
                        plantLocation: result.notes || '',
                        brokerConnectionId: mergeResult.assignedBrokerConnectionId,
                        targetDashboardId: mergeResult.assignedTargetDashboardId,
                        heartbeatTopic: mergeResult.assignedHeartbeatTopic,
                        heartbeatTimeoutSec: Number(formData.heartbeatTimeoutSec) || 15
                      }));
                    } catch (err: any) {
                      alert(`Failed to load .tasc package: ${err.message}`);
                    }
                  };

                  return (
                    <div className="bg-[#181818] border border-sky-500/30 rounded-2xl p-4 space-y-4">
                      <div className="flex items-center justify-between border-b border-gray-800 pb-2.5">
                        <div className="flex items-center space-x-2 text-sky-400 font-bold text-xs uppercase tracking-wider">
                          <i className="fas fa-industry"></i>
                          <span>Sub-Customer Fleet Configuration</span>
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono">
                          {pendingFleetAppState ? 'Staged — Save Changes to apply' : 'Auto-grabs broker & screens from .tasc'}
                        </span>
                      </div>

                      <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-white flex items-center gap-1.5">
                            <i className="fas fa-file-code text-sky-400"></i>
                            Sub-Customer Package (.tasc)
                          </span>
                          {formData.subCustomerName && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              ✓ Assigned: {formData.subCustomerName}
                            </span>
                          )}
                        </div>

                        <label className="border-2 border-dashed border-slate-700 hover:border-sky-400/80 rounded-xl p-3 flex items-center justify-center gap-2 cursor-pointer transition-colors bg-slate-900/40 hover:bg-sky-500/5 group text-center">
                          <input
                            type="file"
                            accept=".tasc,.json"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleDirectFleetFile(f);
                            }}
                          />
                          <i className="fas fa-folder-open text-sky-400 text-sm group-hover:scale-110 transition-transform"></i>
                          <span className="text-xs text-sky-200 font-semibold group-hover:text-sky-100">
                            {formData.subCustomerName ? `Assigned: ${formData.subCustomerName} (Click to Change .tasc)` : 'Click to Select Sub-Customer .tasc File (Downloads)'}
                          </span>
                        </label>
                      </div>

                      <div className="bg-slate-900/90 border border-slate-700/80 rounded-xl p-3 flex items-center justify-between">
                        <div className="space-y-0.5 min-w-0">
                          <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-semibold">
                            MQTT Broker (Auto-Grabbed from .tasc)
                          </span>
                          <div className="text-xs text-emerald-400 font-mono font-bold flex items-center gap-1.5 mt-0.5 truncate">
                            <i className="fas fa-network-wired text-emerald-400 shrink-0"></i>
                            <span className="truncate">
                              {boundBroker
                                ? `${boundBroker.protocol || 'TCP'}://${boundBroker.brokerAddress}:${boundBroker.port}`
                                : 'Auto-configured from package'}
                            </span>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
                          <i className="fas fa-check-circle mr-1"></i> Auto-Configured
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">Customer / Facility Name (from .tasc)</label>
                          <input
                            type="text"
                            name="subCustomerName"
                            value={formData.subCustomerName || formData.panelName || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormData((prev: any) => ({ ...prev, subCustomerName: val, panelName: val }));
                            }}
                            className="w-full bg-[#121212] border border-gray-700 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-500"
                            placeholder="Auto-grabbed from package"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">Plant Location / Area (from .tasc notes)</label>
                          <input
                            type="text"
                            name="plantLocation"
                            value={formData.plantLocation || ''}
                            onChange={handleChange}
                            className="w-full bg-[#121212] border border-gray-700 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-500"
                            placeholder="Auto-grabbed from notes"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">Target SCADA Screen (1-Click Drilldown)</label>
                          <select
                            name="targetDashboardId"
                            value={formData.targetDashboardId || ''}
                            onChange={handleChange}
                            className="w-full bg-[#121212] border border-gray-700 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-sky-500"
                          >
                            <option value="">-- Auto-Linked Screen --</option>
                            {sourceDashboards.map((d: any) => (
                              <option key={d.dashboardId} value={d.dashboardId}>
                                {d.dashboardName} {d.isHome ? '★ (Home)' : ''}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-[11px] text-gray-400 block mb-1">
                            Watchdog Topic (Green Pulsing Dot)
                          </label>
                          <input
                            type="text"
                            name="heartbeatTopic"
                            value={formData.heartbeatTopic || formData.topic || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormData((prev: any) => ({ ...prev, heartbeatTopic: val, topic: val }));
                            }}
                            className="w-full bg-[#121212] border border-gray-700 rounded-lg px-3 py-2 text-white text-xs font-mono outline-none focus:border-sky-500"
                            placeholder="Auto-detected watchdog topic (e.g. TASC_R1)"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <PanelControlsSection
                  formData={formData}
                  setFormData={setFormData}
                  handleChange={handleChange}
                  setPickingIconFor={setPickingIconFor}
                  setPickingColorFor={setPickingColorFor}
                  isLED={isLED}
                  isSwitch={isSwitch}
                  isButton={isButton}
                />

                {isSetpointInput && (
                  <PanelSetpointSection
                    formData={formData}
                    setFormData={setFormData}
                    handleChange={handleChange}
                    isSlider={isSlider}
                    isTextInput={isTextInput}
                  />
                )}

                {isTextOutput && (
                  <PanelTextDisplaySection
                    formData={formData}
                    setFormData={setFormData}
                    handleChange={handleChange}
                  />
                )}

                {isOptionsType && (
                  <PanelOptionsEditor
                    formData={formData}
                    setFormData={setFormData}
                    optionItems={optionItems}
                    setOptionItems={setOptionItems}
                    optionsStr={optionsStr}
                    setOptionsStr={setOptionsStr}
                    isRadioButtons={isRadioButtons}
                    isComboBox={isComboBox}
                  />
                )}

                <PanelSymbolSection
                  formData={formData}
                  setFormData={setFormData}
                  handleChange={handleChange}
                  handleLowThresholdChange={handleLowThresholdChange}
                  handleHighThresholdChange={handleHighThresholdChange}
                  setPickingColorFor={setPickingColorFor}
                />

                {isAlarmLog && (
                  <PanelAlarmLogConfigSection
                    formData={formData}
                    setFormData={setFormData}
                    handleChange={handleChange}
                  />
                )}

                {isLineGraph && (
                  <PanelTrendSection
                    formData={formData}
                    setFormData={setFormData}
                    appState={appState}
                    dataSourceMode={dataSourceMode}
                    handleChange={handleChange}
                    onAddHistorianTag={onAddHistorianTag}
                  />
                )}

                {!isStaticText && !isScreenJump && !isImage && !isClock && !isPipe && !isShape && !isFleetClientCard && !isLED && !isSwitch && !isButton && !isSetpointInput && !isTextOutput && !isOptionsType && !formData.symbolId && !isAlarmLog && !isLineGraph && (
                  <div className="p-4 rounded-xl bg-slate-900/50 border border-slate-800 text-xs text-slate-400">
                    Use <strong>Data Source</strong>, <strong>Alarms &amp; Watchdog</strong>, and <strong>Appearance</strong> tabs to configure this element.
                  </div>
                )}
              </>
            )
          )}

          {/* ── TAB 3: ALARMS & WATCHDOG ── */}
          {effectiveTab === 'alarms' && showAlarmsTab && (
            <PanelAlarmsSection
              formData={formData}
              setFormData={setFormData}
              appState={appState}
              handleChange={handleChange}
              handleLowThresholdChange={handleLowThresholdChange}
              handleHighThresholdChange={handleHighThresholdChange}
              setPickingColorFor={setPickingColorFor}
              isGauge={isGauge}
              isStaticOrDecorative={isStaticOrDecorative}
              isLineGraph={isLineGraph}
              hasSymbol={!!formData.symbolId}
            />
          )}

          {/* ── TAB 4: APPEARANCE ── */}
          {effectiveTab === 'appearance' && (
            <PanelAppearanceSection
              formData={formData}
              setFormData={setFormData}
              appState={appState}
              handleChange={handleChange}
              isActionable={isActionable}
              isStaticText={isStaticText}
              isImage={isImage}
              isClock={isClock}
              isPipe={isPipe}
              isShape={isShape}
              isScreenJump={isScreenJump}
              isLED={isLED}
              isSwitch={isSwitch}
              dataSourceMode={dataSourceMode}
            />
          )}
        </div>

        {/* Modal Action Buttons */}
        <div className="flex space-x-4 pt-4 border-t border-[#262626]">
          <button type="button" onClick={onClose} className="flex-1 py-3 bg-[#1e1e1e] hover:bg-[#282828] text-gray-300 font-bold uppercase rounded-lg text-xs cursor-pointer transition-colors">
            Cancel
          </button>
          <button type="submit" className="flex-1 py-3 bg-amber-500 hover:bg-amber-400 text-black font-bold uppercase rounded-lg text-xs shadow-lg cursor-pointer transition-colors">
            Save Changes
          </button>
        </div>
      </form>

      {/* Overlays */}
      <IconPicker 
        isOpen={!!pickingIconFor} 
        onClose={() => setPickingIconFor(null)} 
        currentIcon={pickingIconFor === 'on' ? formData.iconOn : formData.iconOff}
        onSelect={(icon) => setFormData((prev: any) => ({ ...prev, [pickingIconFor === 'on' ? 'iconOn' : 'iconOff']: icon }))}
      />

      <ColorPicker 
        isOpen={!!pickingColorFor} 
        onClose={() => setPickingColorFor(null)} 
        initialColor={(() => {
          if (!pickingColorFor) return '#38bdf8';
          if (pickingColorFor.startsWith('zone-')) {
            const idx = parseInt(pickingColorFor.replace('zone-', ''), 10);
            return formData.colorZones?.[idx]?.color || (idx === 0 ? formData.firstColor : idx === 1 ? formData.secondColor : formData.thirdColor) || '#38bdf8';
          }
          if (pickingColorFor === 'first') return formData.firstColor || '#38bdf8';
          if (pickingColorFor === 'second') return formData.secondColor || '#10b981';
          if (pickingColorFor === 'third') return formData.thirdColor || '#ef4444';
          if (pickingColorFor === 'iconOn') return formData.iconColorOn || '#10b981';
          if (pickingColorFor === 'iconOff') return formData.iconColorOff || '#4b5563';
          return formData[pickingColorFor] || '#38bdf8';
        })()}
        onSelect={(color) => {
          if (!pickingColorFor) return;
          if (pickingColorFor.startsWith('zone-')) {
            const idx = parseInt(pickingColorFor.replace('zone-', ''), 10);
            setFormData((prev: any) => {
              const currentZones = prev.colorZones ? [...prev.colorZones] : [
                { color: prev.firstColor || '#eab308', label: 'Low Zone' },
                { color: prev.secondColor || '#10b981', label: 'Mid Zone' },
                { color: prev.thirdColor || '#f97316', label: 'High Zone' },
              ];
              while (currentZones.length <= idx) {
                currentZones.push({ color: '#38bdf8', label: `Zone ${currentZones.length + 1}` });
              }
              currentZones[idx] = { ...currentZones[idx], color };
              const next: any = { ...prev, colorZones: currentZones };
              if (idx === 0) next.firstColor = color;
              if (idx === 1) next.secondColor = color;
              if (idx === 2) next.thirdColor = color;
              return next;
            });
          } else {
            setFormData((prev: any) => {
              const next: any = { ...prev, [pickingColorFor]: color };
              if (pickingColorFor === 'first' && next.colorZones?.[0]) {
                const arr = [...next.colorZones];
                arr[0] = { ...arr[0], color };
                next.colorZones = arr;
              } else if (pickingColorFor === 'second' && next.colorZones?.[1]) {
                const arr = [...next.colorZones];
                arr[1] = { ...arr[1], color };
                next.colorZones = arr;
              } else if (pickingColorFor === 'third' && next.colorZones?.[2]) {
                const arr = [...next.colorZones];
                arr[2] = { ...arr[2], color };
                next.colorZones = arr;
              }
              return next;
            });
          }
        }}
      />
    </div>
  );
};

export default EditPanelModal;
