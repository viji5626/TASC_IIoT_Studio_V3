import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Panel, PanelType, AppState, SvgSubPartConfig, DynamicBehaviorRule, DynamicPropertyType, ProductEdition, Dashboard, CanvasFitMode, CanvasAlignMode } from '../types';
import KeypadModal from './KeypadModal';
import { SymbolLibraryModal, IndustrialSymbolItem, convertSvgToPngDataUrl } from './SymbolLibraryModal';
import { DynamicIndustrialSymbol } from './DynamicIndustrialSymbol';
import LineGraph from './LineGraph';
import Gauge from './Gauge';
import { formatPublishPayload, getNormalizedOptions, resolveTagValueWithBit } from '../utils/mqttHelper';
import { getSampleProject } from '../utils/sampleProjectPreset';
import { getSmartIconAnimationClass, SmartIcon } from '../utils/iconAnimator';
import { isPanelTripped } from '../utils/tripHelper';
import { getPanelTelemetryStatus } from '../utils/staleHelper';
import { getResolvedZones, getZoneForValue } from '../utils/gaugeThresholds';
import { AlarmHistorianWidget } from './AlarmHistorianWidget';
import { TASCGrid } from './sql';
import { EditionManager } from '../utils/EditionManager';
import { ColorBoxPopover } from './ColorBoxPopover';
import { getDynamicElementTransform, evaluateMotionDynamics, evaluateRotationDynamics, getEffectiveMotionPathPoints, evaluatePanelDynamics } from '../utils/dynamicsHelper';
import { staticTagService } from '../services/assets/staticTagService';
import { useDeviceCapability } from '../utils/deviceDetection';
import { HmiCanvasLeftDock } from './HmiCanvasLeftDock';
import { HmiCanvas3dViewport } from '../3d/canvas/HmiCanvas3dViewport';
import { ProjectLibraryBrowser } from '../3d/library/ProjectLibraryBrowser';
import { ProjectLibrary } from '../3d/library/ProjectLibrary';

import { useAppStore } from '../store/useAppStore';
import { generateUniqueId, deepClone } from '../utils/idGenerator';
import { SHAPE_LIST, createVectorShapePanel, clonePanelWithFreshIds } from '../utils/hmiShapes';

interface WebHmiCanvasViewProps {
  appState?: AppState;
  activeDashboardId?: string;
  onSelectDashboard?: (dashId: string) => void;
  onUpdateAppState?: (newState: AppState) => void;
  onPublish?: (topic: string, payload: string | number) => void;
  latestValues?: Record<string, { val: any; time: string }>;
  historyValues?: Record<string, { value: number; time: string }[]>;
  userRole?: string;
  isFullscreen?: boolean;
  onOpenAddPanel?: () => void;
  onEditPanel?: (panel: Panel) => void;
  onDeletePanel?: (panelId: string) => void;
  onClonePanel?: (panel: Panel) => void;
}

import { getSmoothCurvePath, getPipeFilletPath } from '../utils/hmiPathMath';
import { CANVAS_PRESET_COLORS, ELEMENT_PRESET_COLORS } from './canvas/CanvasPresetColors';
import { LiveClockWidget } from './canvas/LiveClockWidget';
import { AiCanvasBuilderModal } from './AiCanvasBuilderModal';
import { isWritableAccess } from '../services/ai/hmiScreenBuilder';
import { DashboardFindReplaceModal } from './canvas/DashboardFindReplaceModal';
import { FleetClientCard } from './canvas/FleetClientCard';
import { AssignClientTascModal } from './modals/AssignClientTascModal';

const format24HourTime = (timeStr?: string): string => {
  if (!timeStr) return '';
  const str = String(timeStr).trim();
  // Check if string contains AM or PM (12-hour format to 24-hour format conversion)
  const ampmMatch = str.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)/i);
  if (ampmMatch) {
    let hours = parseInt(ampmMatch[1], 10);
    const minutes = ampmMatch[2];
    const seconds = ampmMatch[3] || '00';
    const ampm = ampmMatch[4].toUpperCase();
    if (ampm === 'PM' && hours < 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;
    return `${String(hours).padStart(2, '0')}:${minutes}:${seconds}`;
  }
  // If already standard 24-hour pattern (HH:mm:ss or H:mm:ss or HH:mm)
  const standardMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (standardMatch) {
    const hours = parseInt(standardMatch[1], 10);
    const minutes = standardMatch[2];
    const seconds = standardMatch[3];
    return `${String(hours).padStart(2, '0')}:${minutes}${seconds !== undefined ? `:${seconds}` : ''}`;
  }
  // Try date parse
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  return str.replace(/\s*[AP]M$/i, '').trim();
};

const formatConciseTime = format24HourTime;

export const formatProcessValue = (val: any, precision: number | string | undefined = 2): string => {
  if (val === undefined || val === null || val === '') return '';
  if (precision === 'none' || precision === 'None') {
    return String(val);
  }
  const num = Number(val);
  if (isNaN(num)) {
    return String(val);
  }
  const p = precision === undefined || precision === '' ? 2 : Number(precision);
  if (isNaN(p)) {
    return String(val);
  }
  const clamped = Math.max(0, Math.min(12, Math.round(p)));
  return num.toFixed(clamped);
};

const DEMO_PRESETS = [
  { id: 'water_air_sample', title: 'Water & Air Sample System', icon: 'fa-droplet', bgClass: 'bg-sky-500/20', textClass: 'text-sky-400', elementCount: 9, desc: 'Pumps, water tank levels, flow rate indicators, ambient temperature, humidity, and exhaust fans' },
  { id: 'smarthome', title: 'Smart Home & HVAC', icon: 'fa-house-signal', bgClass: 'bg-amber-500/20', textClass: 'text-amber-400', elementCount: 7, desc: 'AC temperature setpoint, ceiling fans, ambient lighting, scene selectors, and HVAC mode buttons' },
  { id: 'hvac', title: 'Commercial AHU Unit', icon: 'fa-wind', bgClass: 'bg-cyan-500/20', textClass: 'text-cyan-400', elementCount: 6, desc: 'Supply blower fan, duct static pressure gauge, air damper position, and operational multi-state mode' }
];

export interface ResolutionPreset {
  id: string;
  name: string;
  shortName: string;
  width: number;
  height: number;
  aspect: string;
  badge?: string;
}

export const CANVAS_RESOLUTION_PRESETS: ResolutionPreset[] = [
  { id: 'dynamic', name: 'Auto (Content Bounds)', shortName: 'Auto', width: 0, height: 0, aspect: 'Auto' },
  { id: '1920x1080', name: '1920 × 1080 (16:9 FHD)', shortName: '1920×1080', width: 1920, height: 1080, aspect: '16:9', badge: 'FHD' },
  { id: '1366x768', name: '1366 × 768 (16:9 HMI)', shortName: '1366×768', width: 1366, height: 768, aspect: '16:9', badge: 'HMI' },
  { id: '1280x800', name: '1280 × 800 (16:10 Panel)', shortName: '1280×800', width: 1280, height: 800, aspect: '16:10', badge: '16:10' },
  { id: '1024x768', name: '1024 × 768 (4:3 Classic)', shortName: '1024×768', width: 1024, height: 768, aspect: '4:3', badge: '4:3' },
  { id: '800x480', name: '800 × 480 (5:3 7" HMI)', shortName: '800×480', width: 800, height: 480, aspect: '5:3', badge: '7" HMI' },
  { id: '2560x1440', name: '2560 × 1440 (16:9 2K QHD)', shortName: '2560×1440', width: 2560, height: 1440, aspect: '16:9', badge: '2K' },
  { id: '3840x2160', name: '3840 × 2160 (16:9 4K UHD)', shortName: '3840×2160', width: 3840, height: 2160, aspect: '16:9', badge: '4K' },
  { id: 'custom', name: 'Custom Resolution...', shortName: 'Custom', width: 1920, height: 1080, aspect: 'Custom' }
];

export const WebHmiCanvasView: React.FC<WebHmiCanvasViewProps> = ({
  appState: appStateProp,
  activeDashboardId: activeDashboardIdProp,
  onSelectDashboard: onSelectDashboardProp,
  onUpdateAppState: onUpdateAppStateProp,
  onPublish: onPublishProp,
  latestValues: latestValuesProp,
  historyValues: historyValuesProp,
  isFullscreen: isFullscreenProp,
  userRole: userRoleProp,
  onOpenAddPanel: onOpenAddPanelProp,
  onEditPanel: onEditPanelProp,
  onDeletePanel: onDeletePanelProp,
  onClonePanel: onClonePanelProp
}) => {
  const store = useAppStore();
  const appState = appStateProp ?? store.appState;
  const activeDashboardId = activeDashboardIdProp ?? store.activeDashboardId;
  const onSelectDashboard = onSelectDashboardProp ?? store.handleSelectDashboard;
  const onUpdateAppState = onUpdateAppStateProp ?? store.setAppState;
  const onPublish = onPublishProp ?? store.handlePublish;
  const latestValues = latestValuesProp ?? store.latestValues;
  const historyValues = historyValuesProp ?? store.historyValues ?? {};
  const isFullscreen = isFullscreenProp ?? store.isFullscreen;
  const onOpenAddPanel = onOpenAddPanelProp ?? store.handleOpenAddPanel;
  const onEditPanel = onEditPanelProp ?? ((p: Panel) => store.setEditingPanel(p));
  const onDeletePanel = onDeletePanelProp ?? store.handleDeletePanel;
  const onClonePanel = onClonePanelProp ?? store.handleQuickClonePanel;
  const { isDesktop, isMobile } = useDeviceCapability();

  const userRole = userRoleProp ?? store.userRole ?? appState?.userRole;
  const productEdition = store.productEdition ?? appState?.productEdition;
  const editionMgrInstance = EditionManager.fromState(appState || ({} as AppState));
  // Strict Client Mode detection: 'client' role, CLIENT_RUNTIME edition, locked packages, or EditionManager
  const isClientMode =
    userRole === 'client' ||
    productEdition === ProductEdition.CLIENT_RUNTIME ||
    (productEdition as any) === 'client' ||
    !!appState?.isLockedPackage ||
    editionMgrInstance.IsClient();

  const isCommunityMode =
    userRole === 'community' ||
    productEdition === ProductEdition.COMMUNITY ||
    (productEdition as any) === 'community' ||
    editionMgrInstance.IsCommunity();

  const [localEditMode, setLocalEditMode] = useState(!isClientMode);
  const isEditMode = isClientMode ? false : (store?.isHmiEditMode !== undefined ? store.isHmiEditMode : localEditMode);
  const setIsEditMode = useCallback((val: boolean | ((prev: boolean) => boolean)) => {
    if (isClientMode) return; // Strict lock in client mode
    if (store?.setIsHmiEditMode) {
      store.setIsHmiEditMode(val);
    }
    setLocalEditMode(val);
  }, [store?.setIsHmiEditMode, isClientMode]);

  useEffect(() => {
    if (isClientMode) {
      setLocalEditMode(false);
      return;
    }
    if (store?.isHmiEditMode !== undefined) {
      setLocalEditMode(store.isHmiEditMode);
    }
  }, [store?.isHmiEditMode, isClientMode]);

  useEffect(() => {
    const handleSetEditMode = (e: any) => {
      if (isClientMode) return; // Strictly ignore edit mode requests in client mode
      const target = typeof e?.detail === 'boolean' ? e.detail : !isEditMode;
      if (store?.setIsHmiEditMode) {
        store.setIsHmiEditMode(target);
      }
      setLocalEditMode(target);
    };
    window.addEventListener('tasc-set-edit-mode', handleSetEditMode);
    return () => window.removeEventListener('tasc-set-edit-mode', handleSetEditMode);
  }, [store?.setIsHmiEditMode, isEditMode, isClientMode]);
  const [gridSnap, setGridSnap] = useState(true);
  const [isMobileToolsCollapsed, setIsMobileToolsCollapsed] = useState<boolean>(false);
  const [isAiBuilderModalOpen, setIsAiBuilderModalOpen] = useState<boolean>(false);
  const [isFindReplaceOpen, setIsFindReplaceOpen] = useState<boolean>(false);
  const [findReplaceMode, setFindReplaceMode] = useState<'find' | 'replace'>('find');
  const [pulsingPanelId, setPulsingPanelId] = useState<string | null>(null);
  const [assignFleetModalPanel, setAssignFleetModalPanel] = useState<Panel | null>(null);
  const [confirmPublishDialog, setConfirmPublishDialog] = useState<{
    isOpen: boolean;
    panelName: string;
    topic: string;
    payload: string | number;
    panel: Panel;
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sliderPublishTimerRef = useRef<Record<string, number>>({});
  const momentaryTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const showToast = useCallback((msg: string, duration = 2200) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setPropertyCopiedToast(msg);
    toastTimerRef.current = setTimeout(() => {
      setPropertyCopiedToast(null);
      toastTimerRef.current = null;
    }, duration);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
      momentaryTimersRef.current.forEach(t => clearTimeout(t));
    };
  }, []);

  const handleHighlightPanel = useCallback((panelId: string) => {
    setPulsingPanelId(panelId);
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = setTimeout(() => {
      setPulsingPanelId(prev => (prev === panelId ? null : prev));
    }, 3000);
  }, []);

  const handleAddPanelsFromAi = (newPanels: Partial<Panel>[]) => {
    if (!onUpdateAppState || !appState) return;
    const currentDash = appState.dashboards.find(d => d.dashboardId === activeDashboardId) || appState.dashboards[0];
    if (!currentDash) return;
    const limitCheck = EditionManager.fromState(appState).CanCreateWidget(appState, newPanels.length);
    if (!limitCheck.allowed) {
      alert(limitCheck.reason || 'Adding widgets is not allowed in this edition.');
      return;
    }

    const availableDriverTags = appState.driverTags || [];

    const fullPanels: Panel[] = newPanels.map((p, idx) => {
      const isDriver = p.rootTagSource === 'driver_tag' || p.dataSourceMode === 'driver';
      let matchedDriverTagId = p.driverTagId;
      let matchedWriteTagId = p.driverWriteTagId;

      if (isDriver && p.topic) {
        const found = availableDriverTags.find(
          dt => dt.tagName.toLowerCase() === p.topic!.toLowerCase() || dt.tagId.toLowerCase() === p.topic!.toLowerCase()
        );
        if (found) {
          matchedDriverTagId = found.tagId;
          if (isWritableAccess(found.accessType)) {
            matchedWriteTagId = found.tagId;
          }
        }
      }

      return {
        panelId: p.panelId || `smart_panel_${Date.now()}_${idx}`,
        dashboardId: currentDash.dashboardId,
        connectionId: p.connectionId || 'local_driver',
        panelName: p.panelName || `Control ${idx + 1}`,
        type: p.type || PanelType.TEXT_OUTPUT,
        topic: p.topic || 'plant/telemetry',
        x: p.x ?? 100,
        y: p.y ?? 100,
        w: p.w ?? 150,
        h: p.h ?? 120,
        groupId: p.smartObjectId || p.groupId,
        dataSourceMode: isDriver ? 'driver' : 'mqtt',
        driverTagId: matchedDriverTagId,
        driverWriteTagId: matchedWriteTagId,
        ...p
      } as Panel;
    });

    const updatedDashboards = appState.dashboards.map(d => {
      if (d.dashboardId === currentDash.dashboardId) {
        return {
          ...d,
          panels: [...(d.panels || []), ...fullPanels]
        };
      }
      return d;
    });

    updateAppStateWithHistory({
      ...appState,
      panels: [...(appState.panels || []), ...fullPanels],
      dashboards: updatedDashboards
    });
  };

  // Canvas DOM container ref
  const canvasRef = useRef<HTMLDivElement>(null);

  // Cooldown tracker for toggle button and switch clicks to avoid switch bounce and double-clicks
  const lastToggleClickTimeRef = useRef<Record<string, number>>({});

  // Canvas zoom & pan refs/state
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const zoomLevelRef = useRef<number>(1.0);
  const touchStartDistRef = useRef<number | null>(null);
  const touchStartZoomRef = useRef<number>(1.0);

  useEffect(() => {
    zoomLevelRef.current = zoomLevel;
  }, [zoomLevel]);

  // Auto-Fit state & outer canvas dimensions
  const [isAutoFit, setIsAutoFit] = useState<boolean>(true);
  const [containerDimensions, setContainerDimensions] = useState<{ width: number; height: number }>({
    width: typeof window !== 'undefined' ? window.innerWidth : 1220,
    height: typeof window !== 'undefined' ? window.innerHeight : 750
  });

  // Current active dashboard resolution & display fit settings
  const activeDashboard = useMemo(() => {
    return appState.dashboards.find(d => d.dashboardId === activeDashboardId) || appState.dashboards[0];
  }, [appState.dashboards, activeDashboardId]);

  const isCurrentSubScreen = Boolean(
    activeDashboard?.isFleetSubScreen ||
    activeDashboard?.dashboardId?.startsWith('fleet_') ||
    activeDashboard?.dashboardName?.startsWith('[') ||
    activeDashboard?.subCustomerPackageId
  );

  const masterDashboardId = activeDashboard?.masterDashboardId ||
    appState.dashboards.find(d => !d.isFleetSubScreen && !d.dashboardId.startsWith('fleet_') && !d.dashboardName.startsWith('[') && d.isHome)?.dashboardId ||
    appState.dashboards.find(d => !d.isFleetSubScreen && !d.dashboardId.startsWith('fleet_') && !d.dashboardName.startsWith('['))?.dashboardId;

  const updateDashboardCanvasSettings = useCallback((updates: Partial<Dashboard>) => {
    if (!onUpdateAppState) return;
    const latest = appStateRef.current || appState;
    const updatedDashboards = latest.dashboards.map(d => {
      if (d.dashboardId === activeDashboardId) {
        return { ...d, ...updates };
      }
      return d;
    });
    onUpdateAppState({ ...latest, dashboards: updatedDashboards });
  }, [activeDashboardId, onUpdateAppState, appState]);

  const updateDashboardCanvasSettingsRef = useRef(updateDashboardCanvasSettings);
  useEffect(() => {
    updateDashboardCanvasSettingsRef.current = updateDashboardCanvasSettings;
  }, [updateDashboardCanvasSettings]);

  const targetResolution = activeDashboard?.targetResolution || 'dynamic';
  const customCanvasWidth = activeDashboard?.canvasWidth;
  const customCanvasHeight = activeDashboard?.canvasHeight;
  const canvasFitMode: CanvasFitMode = activeDashboard?.canvasFitMode || 'uniform';
  const canvasAlign: CanvasAlignMode = activeDashboard?.canvasAlign || 'top'; // Default top-flush for Industrial SCADA

  const activeResolutionPreset = useMemo(() => {
    return CANVAS_RESOLUTION_PRESETS.find(p => p.id === targetResolution) || CANVAS_RESOLUTION_PRESETS[0];
  }, [targetResolution]);

  const isFixedResolution = targetResolution !== 'dynamic';
  const fixedWidth = targetResolution === 'custom'
    ? (customCanvasWidth || 1920)
    : activeResolutionPreset.width;
  const fixedHeight = targetResolution === 'custom'
    ? (customCanvasHeight || 1080)
    : activeResolutionPreset.height;

  useEffect(() => {
    const handleRestoreEvent = () => {
      setIsAutoFit(true);
      setZoomLevel(1.0);
      zoomLevelRef.current = 1.0;
      updateDashboardCanvasSettings({ zoomLevel: 1.0, isAutoFit: true });
    };
    const handleToggleFillEvent = () => {
      const nextMode: CanvasFitMode = canvasFitMode === 'stretch' ? 'uniform' : 'stretch';
      updateDashboardCanvasSettings({ canvasFitMode: nextMode, isAutoFit: true });
    };
    window.addEventListener('hmi-restore-autofit', handleRestoreEvent);
    window.addEventListener('hmi-toggle-fill-mode', handleToggleFillEvent);
    return () => {
      window.removeEventListener('hmi-restore-autofit', handleRestoreEvent);
      window.removeEventListener('hmi-toggle-fill-mode', handleToggleFillEvent);
    };
  }, [canvasFitMode, updateDashboardCanvasSettings]);

  // Isolate zoom level and scaling mode per dashboard screen
  useEffect(() => {
    const currentDash = appState.dashboards.find(d => d.dashboardId === activeDashboardId) || appState.dashboards[0];
    if (currentDash) {
      const nextZ = currentDash.zoomLevel !== undefined ? currentDash.zoomLevel : 1.0;
      setZoomLevel(nextZ);
      zoomLevelRef.current = nextZ;
      setIsAutoFit(currentDash.isAutoFit !== undefined ? currentDash.isAutoFit : true);
    }
  }, [activeDashboardId]);

  const handleUpdateZoom = useCallback((newZoom: number, autoFit = false) => {
    const clamped = Math.min(2.0, Math.max(0.5, Number(newZoom.toFixed(2))));
    setZoomLevel(clamped);
    setIsAutoFit(autoFit);
    updateDashboardCanvasSettings({ zoomLevel: clamped, isAutoFit: autoFit });
  }, [updateDashboardCanvasSettings]);

  useEffect(() => {
    const updateDimensions = () => {
      if (canvasRef.current) {
        setContainerDimensions({
          width: canvasRef.current.clientWidth || window.innerWidth,
          height: canvasRef.current.clientHeight || window.innerHeight
        });
      }
    };
    updateDimensions();
    window.addEventListener('resize', updateDimensions);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && canvasRef.current) {
      observer = new ResizeObserver(updateDimensions);
      observer.observe(canvasRef.current);
    }
    return () => {
      window.removeEventListener('resize', updateDimensions);
      if (observer) observer.disconnect();
    };
  }, []);

  const activeScreenPanels = useMemo(() => {
    return appState.panels.filter(p => p.dashboardId === activeDashboardId);
  }, [appState.panels, activeDashboardId]);

  const hasReturnBtnPanel = useMemo(() => {
    return activeScreenPanels.some(p =>
      p.panelId?.includes('_return_btn_') ||
      p.panelName === 'Return to Master Fleet' ||
      (p.type === PanelType.SCREEN_JUMP && p.targetScreenId === masterDashboardId)
    );
  }, [activeScreenPanels, masterDashboardId]);

  // Dynamic Content Bounding Box Calculation (Target Resolution if specified, otherwise auto-scan)
  const contentBounds = useMemo(() => {
    if (isFixedResolution && fixedWidth > 0 && fixedHeight > 0) {
      return {
        minX: 0,
        minY: 0,
        maxX: fixedWidth,
        maxY: fixedHeight,
        width: fixedWidth,
        height: fixedHeight,
        totalW: fixedWidth,
        totalH: fixedHeight
      };
    }

    if (activeScreenPanels.length === 0) {
      return { width: 1000, height: 580, totalW: 1000, totalH: 580, minX: 0, minY: 0, maxX: 1000, maxY: 580 };
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const p of activeScreenPanels) {
      // Exclude return button from content bounds calculation so it anchors cleanly to SCADA layout
      if (p.panelId?.includes('_return_btn_') || p.panelName === 'Return to Master Fleet') continue;
      const left = Number(p.x || 0);
      const top = Number(p.y || 0);
      const right = left + Number(p.w || 180);
      const bottom = top + Number(p.h || 60);

      if (left < minX) minX = left;
      if (top < minY) minY = top;
      if (right > maxX) maxX = right;
      if (bottom > maxY) maxY = bottom;
    }

    if (!isFinite(minX)) minX = 0;
    if (!isFinite(minY)) minY = 0;
    if (!isFinite(maxX)) maxX = 1000;
    if (!isFinite(maxY)) maxY = 580;

    // Tightest bounding box around active elements
    const totalW = Math.max(600, Math.ceil(maxX + 4));
    const totalH = Math.max(350, Math.ceil(maxY + 4));

    return {
      minX,
      minY,
      maxX,
      maxY,
      width: totalW,
      height: totalH,
      totalW,
      totalH
    };
  }, [activeScreenPanels, isFixedResolution, fixedWidth, fixedHeight]);

  // Auto-Fit Scales: Dynamically calculates exact scale factor to fit HMI canvas inside screen without overflow
  const autoFitScales = useMemo(() => {
    if (containerDimensions.width <= 0 || containerDimensions.height <= 0) {
      return { scaleX: 1.0, scaleY: 1.0, uniformScale: 1.0 };
    }

    // In stretch / fill mode, use 100% of available viewport with 0px cushion for zero wasted space!
    const isStretch = canvasFitMode === 'stretch';
    const cushion = isStretch ? 0 : 2;

    const availW = Math.max(100, containerDimensions.width - cushion);
    const availH = Math.max(100, containerDimensions.height - cushion);

    const scaleX = availW / (contentBounds.totalW || 1);
    const scaleY = availH / (contentBounds.totalH || 1);

    const uniformScale = Math.max(0.1, Math.min(3.0, Math.min(scaleX, scaleY)));

    return {
      scaleX: Math.max(0.1, Math.min(3.0, scaleX)),
      scaleY: Math.max(0.1, Math.min(3.0, scaleY)),
      uniformScale
    };
  }, [containerDimensions, contentBounds, canvasFitMode]);

  // Effective Scale applied to canvas container in X and Y
  const { effectiveScaleX, effectiveScaleY } = useMemo(() => {
    if (!isAutoFit) {
      return { effectiveScaleX: zoomLevel, effectiveScaleY: zoomLevel };
    }

    switch (canvasFitMode) {
      case 'stretch':
        return {
          effectiveScaleX: autoFitScales.scaleX * zoomLevel,
          effectiveScaleY: autoFitScales.scaleY * zoomLevel
        };
      case 'fit_width':
        return {
          effectiveScaleX: autoFitScales.scaleX * zoomLevel,
          effectiveScaleY: autoFitScales.scaleX * zoomLevel
        };
      case 'fit_height':
        return {
          effectiveScaleX: autoFitScales.scaleY * zoomLevel,
          effectiveScaleY: autoFitScales.scaleY * zoomLevel
        };
      case 'none':
        return {
          effectiveScaleX: zoomLevel,
          effectiveScaleY: zoomLevel
        };
      case 'uniform':
      default:
        return {
          effectiveScaleX: autoFitScales.uniformScale * zoomLevel,
          effectiveScaleY: autoFitScales.uniformScale * zoomLevel
        };
    }
  }, [isAutoFit, canvasFitMode, autoFitScales, zoomLevel]);

  // Backward compatibility shorthand
  const effectiveScale = effectiveScaleX;

  // Auto-Fit Offset Position
  const autoFitOffset = useMemo(() => {
    if (!isAutoFit || containerDimensions.width <= 0 || containerDimensions.height <= 0) {
      return { left: 0, top: 0 };
    }

    // Stretch / Fill mode fills 100% of viewport: flush 0, 0
    if (canvasFitMode === 'stretch') {
      return { left: 0, top: 0 };
    }

    const scaledW = contentBounds.totalW * effectiveScaleX;
    const scaledH = contentBounds.totalH * effectiveScaleY;

    // Horizontal centering
    const left = Math.max(0, (containerDimensions.width - scaledW) / 2);

    // Vertical alignment: In SCADA, canvasAlign === 'top' (default) places content flush to top (top: 0)!
    const top = canvasAlign === 'top'
      ? 0
      : Math.max(0, (containerDimensions.height - scaledH) / 2);

    return { left: Math.round(left), top: Math.round(top) };
  }, [isAutoFit, containerDimensions, contentBounds, effectiveScaleX, effectiveScaleY, canvasFitMode, canvasAlign]);

  // Helper to convert screen mouse/pointer coordinates (clientX, clientY) into exact canvas local coordinates (x, y)
  const getCanvasCoords = useCallback((clientX: number, clientY: number) => {
    if (!canvasRef.current) return { x: clientX, y: clientY };
    const rect = canvasRef.current.getBoundingClientRect();
    const scrollLeft = canvasRef.current.scrollLeft || 0;
    const scrollTop = canvasRef.current.scrollTop || 0;

    const offsetX = isAutoFit ? autoFitOffset.left : 0;
    const offsetY = isAutoFit ? autoFitOffset.top : 0;

    const canvasX = (clientX - rect.left + scrollLeft - offsetX) / (effectiveScaleX || 1);
    const canvasY = (clientY - rect.top + scrollTop - offsetY) / (effectiveScaleY || 1);

    return { x: canvasX, y: canvasY };
  }, [isAutoFit, autoFitOffset, effectiveScaleX, effectiveScaleY]);



  // Symbol Factory 3.0 Industrial Library Modal State
  const [isSymbolLibraryOpen, setIsSymbolLibraryOpen] = useState<boolean>(false);

  // Canvas Panning state + refs (prevents stale closures in wheel/touch listeners)
  const [isPanMode, setIsPanMode] = useState<boolean>(false);
  const [isSpacePressed, setIsSpacePressed] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const isPanModeRef = useRef<boolean>(false);
  const isSpacePressedRef = useRef<boolean>(false);
  const isPanningRef = useRef<boolean>(false);
  useEffect(() => { isPanModeRef.current = isPanMode; }, [isPanMode]);
  useEffect(() => { isSpacePressedRef.current = isSpacePressed; }, [isSpacePressed]);
  useEffect(() => { isPanningRef.current = isPanning; }, [isPanning]);

  const panStartPosRef = useRef<{ clientX: number; clientY: number; scrollLeft: number; scrollTop: number }>({
    clientX: 0,
    clientY: 0,
    scrollLeft: 0,
    scrollTop: 0
  });

  // Spacebar keydown/keyup listener for pan mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isTyping = activeEl && (
        activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.tagName === 'SELECT' ||
        (activeEl as HTMLElement).isContentEditable
      );
      if (!isTyping && e.code === 'Space') {
        e.preventDefault();
        setIsSpacePressed(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // Panning movement listener
  useEffect(() => {
    if (!isPanning) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!canvasRef.current) return;
      const deltaX = e.clientX - panStartPosRef.current.clientX;
      const deltaY = e.clientY - panStartPosRef.current.clientY;
      canvasRef.current.scrollLeft = panStartPosRef.current.scrollLeft - deltaX;
      canvasRef.current.scrollTop = panStartPosRef.current.scrollTop - deltaY;
    };

    const handleMouseUp = () => {
      setIsPanning(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isPanning]);

  const startPanning = (clientX: number, clientY: number) => {
    if (!canvasRef.current) return;
    setIsPanning(true);
    panStartPosRef.current = {
      clientX,
      clientY,
      scrollLeft: canvasRef.current.scrollLeft,
      scrollTop: canvasRef.current.scrollTop
    };
  };

  useEffect(() => {
    if (isClientMode) {
      setIsEditMode(false);
    }
  }, [isClientMode]);

  // Multi-selection state
  const [selectedPanelIds, setSelectedPanelIds] = useState<string[]>([]);
  const [masterPanelId, setMasterPanelId] = useState<string | null>(null);
  const [selectedNodeInfo, setSelectedNodeInfo] = useState<{ panelId: string; nodeIndex: number } | null>(null);
  const [deleteModalConfig, setDeleteModalConfig] = useState<{
    isOpen: boolean;
    panelIds: string[];
    panelNames: string[];
  }>({
    isOpen: false,
    panelIds: [],
    panelNames: []
  });

  // Left Studio Dock (Explorer & Config Tabs) State
  const [isLeftDockOpen, setIsLeftDockOpen] = useState<boolean>(false);
  const [activeDockTab, setActiveDockTab] = useState<'explorer' | 'config' | 'dynamics'>('explorer');
  const [activeSubPartSelection, setActiveSubPartSelection] = useState<{ panelId: string; partId: string } | null>(null);
  const [dockMode, setDockMode] = useState<'push' | 'overlay'>('push');

  // Right-click context menu & clipboard state
  const [contextMenu, setContextMenu] = useState<{
    isOpen: boolean;
    x: number;
    y: number;
    canvasX?: number;
    canvasY?: number;
    panelId?: string;
  }>({ isOpen: false, x: 0, y: 0 });

  // Project Library Browser (import 3D assembly into a CANVAS_3D widget)
  const [libraryBrowserTarget, setLibraryBrowserTarget] = useState<string | null>(null); // panelId of the target CANVAS_3D widget

  const [clipboardPanels, setClipboardPanels] = useState<Panel[]>([]);

  const effectiveEditMode = !isClientMode && isEditMode && !isFullscreen;

  // Clear selections & close context menu when switching to Live RUN mode or in Client Mode
  useEffect(() => {
    if (!effectiveEditMode || isClientMode) {
      setSelectedPanelIds([]);
      setMasterPanelId(null);
      setContextMenu({ isOpen: false, x: 0, y: 0 });
    }
  }, [effectiveEditMode, isClientMode]);
  // Keypad popup state
  const [keypadConfig, setKeypadConfig] = useState<{
    isOpen: boolean;
    panel?: Panel;
    currentVal?: number | string;
  }>({ isOpen: false });

  // Local state for range sliders and text inputs on canvas
  const [sliderValues, setSliderValues] = useState<Record<string, number>>({});
  const [textInputValues, setTextInputValues] = useState<Record<string, string>>({});
  const [textInputErrors, setTextInputErrors] = useState<Record<string, string | null>>({});
  const [focusedInputPanelId, setFocusedInputPanelId] = useState<string | null>(null);
  const [pressedButtonPanelId, setPressedButtonPanelId] = useState<string | null>(null);

  // Release momentary button even if pointer leaves widget or interlock/focus changes mid-hold
  useEffect(() => {
    if (!pressedButtonPanelId) return;
    const handleGlobalRelease = () => {
      const heldPanel = appStateRef.current.panels.find(p => p.panelId === pressedButtonPanelId);
      setPressedButtonPanelId(null);
      if (heldPanel && !effectiveEditMode && onPublish) {
        const targetTopic = heldPanel.publishTopic?.trim() || heldPanel.topic?.trim() || heldPanel.driverWriteTagId?.trim() || heldPanel.driverTagId?.trim();
        const offVal = heldPanel.payloadOff !== undefined && heldPanel.payloadOff !== '' ? heldPanel.payloadOff : '0';
        if (targetTopic) {
          onPublish(targetTopic, formatPublishPayload(offVal, heldPanel));
        }
      }
    };
    window.addEventListener('mouseup', handleGlobalRelease);
    window.addEventListener('touchend', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      window.removeEventListener('mouseup', handleGlobalRelease);
      window.removeEventListener('touchend', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [pressedButtonPanelId, effectiveEditMode, onPublish]);

  // History Stack for Undo / Redo in Design Window (stores per-dashboard panel snapshots only)
  const historyRef = useRef<Panel[][]>([deepClone((appState.panels || []).filter(p => p.dashboardId === activeDashboardId))]);
  const historyIndexRef = useRef<number>(0);
  const prevDashboardIdRef = useRef<string>(activeDashboardId);
  const appStateRef = useRef<AppState>(appState);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  useEffect(() => {
    appStateRef.current = appState;
  }, [appState]);

  // Sync initial history stack when switching screens
  useEffect(() => {
    if (prevDashboardIdRef.current !== activeDashboardId) {
      prevDashboardIdRef.current = activeDashboardId;
      historyRef.current = [deepClone((appStateRef.current.panels || []).filter(p => p.dashboardId === activeDashboardId))];
      historyIndexRef.current = 0;
      setCanUndo(false);
      setCanRedo(false);
    }
  }, [activeDashboardId]);

  const updateAppStateWithHistory = useCallback((newState: AppState, pushHistory = true) => {
    if (pushHistory) {
      const dashPanels = deepClone((newState.panels || []).filter(p => p.dashboardId === activeDashboardId));
      const currentHistory = historyRef.current.slice(0, historyIndexRef.current + 1);
      currentHistory.push(dashPanels);
      if (currentHistory.length > 50) currentHistory.shift();
      historyRef.current = currentHistory;
      historyIndexRef.current = currentHistory.length - 1;
      setCanUndo(historyIndexRef.current > 0);
      setCanRedo(false);
    }
    onUpdateAppState(newState);
  }, [onUpdateAppState, activeDashboardId]);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current > 0) {
      historyIndexRef.current -= 1;
      const snapPanels = deepClone(historyRef.current[historyIndexRef.current]);
      const latest = appStateRef.current;
      const otherPanels = (latest.panels || []).filter(p => p.dashboardId !== activeDashboardId);
      onUpdateAppState({ ...latest, panels: [...otherPanels, ...snapPanels] });
      setCanUndo(historyIndexRef.current > 0);
      setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
    }
  }, [onUpdateAppState, activeDashboardId]);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current < historyRef.current.length - 1) {
      historyIndexRef.current += 1;
      const snapPanels = deepClone(historyRef.current[historyIndexRef.current]);
      const latest = appStateRef.current;
      const otherPanels = (latest.panels || []).filter(p => p.dashboardId !== activeDashboardId);
      onUpdateAppState({ ...latest, panels: [...otherPanels, ...snapPanels] });
      setCanUndo(historyIndexRef.current > 0);
      setCanRedo(historyIndexRef.current < historyRef.current.length - 1);
    }
  }, [onUpdateAppState, activeDashboardId]);

  // Cut, Copy, and Paste Handlers
  const handleCopySelected = useCallback(() => {
    if (!effectiveEditMode || isClientMode) return;
    if (selectedPanelIds.length === 0) return;
    const selected = appState.panels.filter(p => selectedPanelIds.includes(p.panelId));
    const cloned = deepClone(selected);
    setClipboardPanels(cloned);

    try {
      const jsonStr = JSON.stringify({ type: 'HMI_PANELS', panels: cloned });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(jsonStr);
      }
    } catch (err) {
      console.log('System clipboard write fallback:', err);
    }

    showToast(`Copied ${selected.length} element(s) to clipboard`);
  }, [selectedPanelIds, appState.panels, effectiveEditMode, isClientMode, showToast]);

  const handleCutSelected = useCallback(() => {
    if (!effectiveEditMode || isClientMode) return;
    if (selectedPanelIds.length === 0) return;
    const latest = appStateRef.current;
    const unlockedIds = new Set(latest.panels.filter(p => selectedPanelIds.includes(p.panelId) && !p.isLocked).map(p => p.panelId));
    if (unlockedIds.size === 0) {
      showToast('Selected element(s) are locked');
      return;
    }
    handleCopySelected();
    const nextPanels = latest.panels.filter(p => !unlockedIds.has(p.panelId));
    updateAppStateWithHistory({ ...latest, panels: nextPanels });
    setSelectedPanelIds([]);
    setMasterPanelId(null);
    setSelectedNodeInfo(null);
    showToast(`Cut ${unlockedIds.size} element(s) to clipboard`);
  }, [selectedPanelIds, handleCopySelected, updateAppStateWithHistory, effectiveEditMode, isClientMode, showToast]);

  const handlePasteFromClipboard = useCallback(async (targetPos?: { x: number; y: number }) => {
    if (!effectiveEditMode || isClientMode) return;
    const latest = appStateRef.current;
    const pasteX = targetPos ? targetPos.x : 140;
    const pasteY = targetPos ? targetPos.y : 140;
    const dashObj = latest.dashboards.find(d => d.dashboardId === activeDashboardId);
    const activeConnId = dashObj?.connectionId || latest.connections?.[0]?.connectionId || '';

    const instantiatePastedPanels = (srcPanels: Panel[]): Panel[] | null => {
      const limitCheck = EditionManager.fromState(latest).CanCreateWidget(latest, srcPanels.length);
      if (!limitCheck.allowed) {
        store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
        showToast(limitCheck.reason || 'Widget limit reached');
        return null;
      }
      const minX = Math.min(...srcPanels.map(p => p.x ?? 100));
      const minY = Math.min(...srcPanels.map(p => p.y ?? 100));
      const groupIdMap = new Map<string, string>();
      return srcPanels.map(p => {
        const deltaX = (p.x ?? 100) - minX;
        const deltaY = (p.y ?? 100) - minY;
        return clonePanelWithFreshIds(p, {
          dashboardId: activeDashboardId,
          connectionId: activeConnId,
          x: targetPos ? pasteX + deltaX : (p.x ?? 100) + 20,
          y: targetPos ? pasteY + deltaY : (p.y ?? 100) + 20,
          groupIdMap,
        });
      });
    };

    // Case 1: In-Memory Copied HMI Panels
    if (clipboardPanels.length > 0) {
      const newPanels = instantiatePastedPanels(clipboardPanels);
      if (!newPanels) return;
      const newIds = newPanels.map(p => p.panelId);
      updateAppStateWithHistory({
        ...latest,
        panels: [...latest.panels, ...newPanels]
      });
      setSelectedPanelIds(newIds);
      setMasterPanelId(newIds[0] || null);
      showToast(`Pasted ${newPanels.length} element(s)`);
      return;
    }

    // Case 2: Read System Clipboard (Image or Text)
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find(t => t.startsWith('image/'));
          if (imageType) {
            const blob = await item.getType(imageType);
            const reader = new FileReader();
            reader.onload = (ev) => {
              const dataUrl = ev.target?.result as string;
              if (dataUrl) {
                const cur = appStateRef.current;
                const limitCheck = EditionManager.fromState(cur).CanCreateWidget(cur, 1);
                if (!limitCheck.allowed) {
                  store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
                  return;
                }
                const newId = generateUniqueId('p_img');
                const newImgPanel: Panel = {
                  panelId: newId,
                  dashboardId: activeDashboardId,
                  connectionId: activeConnId,
                  panelName: 'Pasted Image',
                  type: PanelType.IMAGE,
                  topic: 'static/media',
                  imageUrl: dataUrl,
                  staticText: dataUrl,
                  x: pasteX,
                  y: pasteY,
                  w: 260,
                  h: 180,
                  borderColor: '#0284c7',
                  borderWidth: 1,
                  borderRadius: 8,
                  imageFit: 'contain'
                };
                updateAppStateWithHistory({
                  ...cur,
                  panels: [...cur.panels, newImgPanel]
                });
                setSelectedPanelIds([newId]);
                setMasterPanelId(newId);
                showToast('Pasted Image from Clipboard');
              }
            };
            reader.readAsDataURL(blob);
            return;
          }

          if (item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain');
            const text = await blob.text();
            if (text && text.trim()) {
              try {
                const parsed = JSON.parse(text);
                if (parsed && parsed.type === 'HMI_PANELS' && Array.isArray(parsed.panels) && parsed.panels.length > 0) {
                  setClipboardPanels(parsed.panels);
                  const newPanels = instantiatePastedPanels(parsed.panels);
                  if (!newPanels) return;
                  const newIds = newPanels.map(p => p.panelId);
                  const cur = appStateRef.current;
                  updateAppStateWithHistory({
                    ...cur,
                    panels: [...cur.panels, ...newPanels]
                  });
                  setSelectedPanelIds(newIds);
                  setMasterPanelId(newIds[0] || null);
                  showToast(`Pasted ${newPanels.length} element(s)`);
                  return;
                }
              } catch { }

              const cur = appStateRef.current;
              const limitCheck = EditionManager.fromState(cur).CanCreateWidget(cur, 1);
              if (!limitCheck.allowed) {
                store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
                return;
              }
              const newId = generateUniqueId('p_txt');
              const newTextPanel: Panel = {
                panelId: newId,
                dashboardId: activeDashboardId,
                connectionId: activeConnId,
                panelName: 'Pasted Text',
                type: PanelType.STATIC_TEXT,
                topic: 'static/text',
                staticText: text.trim(),
                x: pasteX,
                y: pasteY,
                w: Math.max(160, Math.min(400, text.trim().length * 12)),
                h: 50,
                fontSize: '18',
                textColor: '#38bdf8',
                bgColor: '#0f172a',
                borderColor: '#1e293b',
                borderWidth: 1,
                borderRadius: 8,
                textAlign: 'center'
              };
              updateAppStateWithHistory({
                ...cur,
                panels: [...cur.panels, newTextPanel]
              });
              setSelectedPanelIds([newId]);
              setMasterPanelId(newId);
              showToast('Pasted Text as Static Text Element');
              return;
            }
          }
        }
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && text.trim()) {
          try {
            const parsed = JSON.parse(text);
            if (parsed && parsed.type === 'HMI_PANELS' && Array.isArray(parsed.panels) && parsed.panels.length > 0) {
              setClipboardPanels(parsed.panels);
              const newPanels = instantiatePastedPanels(parsed.panels);
              if (!newPanels) return;
              const newIds = newPanels.map(p => p.panelId);
              const cur = appStateRef.current;
              updateAppStateWithHistory({
                ...cur,
                panels: [...cur.panels, ...newPanels]
              });
              setSelectedPanelIds(newIds);
              setMasterPanelId(newIds[0] || null);
              showToast(`Pasted ${newPanels.length} element(s)`);
              return;
            }
          } catch { }

          const cur = appStateRef.current;
          const limitCheck = EditionManager.fromState(cur).CanCreateWidget(cur, 1);
          if (!limitCheck.allowed) {
            store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
            return;
          }
          const newId = generateUniqueId('p_txt');
          const newTextPanel: Panel = {
            panelId: newId,
            dashboardId: activeDashboardId,
            connectionId: activeConnId,
            panelName: 'Pasted Text',
            type: PanelType.STATIC_TEXT,
            topic: 'static/text',
            staticText: text.trim(),
            x: pasteX,
            y: pasteY,
            w: Math.max(160, Math.min(400, text.trim().length * 12)),
            h: 50,
            fontSize: '18',
            textColor: '#38bdf8',
            bgColor: '#0f172a',
            borderColor: '#1e293b',
            borderWidth: 1,
            borderRadius: 8,
            textAlign: 'center'
          };
          updateAppStateWithHistory({
            ...cur,
            panels: [...cur.panels, newTextPanel]
          });
          setSelectedPanelIds([newId]);
          setMasterPanelId(newId);
          showToast('Pasted Text as Static Text Element');
        }
      }
    } catch (err) {
      console.log('System clipboard read fallback:', err);
    }
  }, [clipboardPanels, activeDashboardId, updateAppStateWithHistory, effectiveEditMode, isClientMode, showToast, store]);

  // Delete Confirmation Handler (single modal, no secondary AppContext modal trigger)
  const handleConfirmDelete = useCallback(() => {
    if (deleteModalConfig.panelIds.length === 0) return;
    const latest = appStateRef.current;
    const targetIds = deleteModalConfig.panelIds;
    const nextPanels = latest.panels.filter(p => !targetIds.includes(p.panelId));
    updateAppStateWithHistory({ ...latest, panels: nextPanels });
    setSelectedPanelIds([]);
    setMasterPanelId(null);
    setSelectedNodeInfo(null);
    setDeleteModalConfig({ isOpen: false, panelIds: [], panelNames: [] });
    showToast(`Deleted ${targetIds.length} element(s)`, 2000);
  }, [deleteModalConfig, updateAppStateWithHistory, showToast]);

  // Select All Elements
  const handleSelectAll = useCallback(() => {
    if (!effectiveEditMode || isClientMode) return;
    const allIds = appState.panels.filter(p => p.dashboardId === activeDashboardId).map(p => p.panelId);
    setSelectedPanelIds(allIds);
    if (allIds.length > 0) setMasterPanelId(allIds[0]);
  }, [effectiveEditMode, isClientMode, appState.panels, activeDashboardId]);

  // Forward refs for Copy & Paste Visual Properties + Duplicate shortcuts
  const handleCopyPropertiesRef = useRef<() => void>(() => { });
  const handlePastePropertiesRef = useRef<() => void>(() => { });
  const handleDuplicateSelectedRef = useRef<() => void>(() => { });

  // Global Keyboard Shortcut Listener for Undo, Redo, Cut, Copy, Paste, Duplicate, Delete, Format Painter
  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if (!effectiveEditMode) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target as any).isContentEditable)) {
        return;
      }
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;
      if (isCtrlOrCmd) {
        if ((e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if ((e.key === 'z' || e.key === 'Z') && e.shiftKey) {
          e.preventDefault();
          handleRedo();
        } else if (e.key === 'y' || e.key === 'Y') {
          e.preventDefault();
          handleRedo();
        } else if ((e.key === 'c' || e.key === 'C') && e.shiftKey) {
          // Format Painter: Copy Visual Properties
          e.preventDefault();
          handleCopyPropertiesRef.current();
        } else if ((e.key === 'v' || e.key === 'V') && e.shiftKey) {
          // Format Painter: Paste Visual Properties
          e.preventDefault();
          handlePastePropertiesRef.current();
        } else if (e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          handleDuplicateSelectedRef.current();
        } else if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          handleCopySelected();
        } else if (e.key === 'x' || e.key === 'X') {
          e.preventDefault();
          handleCutSelected();
        } else if (e.key === 'v' || e.key === 'V') {
          e.preventDefault();
          handlePasteFromClipboard();
        } else if (e.key === 'a' || e.key === 'A') {
          e.preventDefault();
          handleSelectAll();
        } else if ((e.key === 'f' || e.key === 'F') && !e.shiftKey) {
          e.preventDefault();
          setFindReplaceMode('find');
          setIsFindReplaceOpen(true);
        } else if ((e.key === 'h' || e.key === 'H') && !e.shiftKey) {
          e.preventDefault();
          setFindReplaceMode('replace');
          setIsFindReplaceOpen(true);
        }
      } else if (e.key === 'Delete' || e.key === 'Backspace' || e.code === 'Delete' || e.code === 'Backspace') {
        if (selectedPanelIds.length > 0) {
          e.preventDefault();
          const unlocked = appState.panels.filter(p => selectedPanelIds.includes(p.panelId) && !p.isLocked);
          if (unlocked.length === 0) {
            showToast('Selected element(s) are locked');
            return;
          }
          setDeleteModalConfig({
            isOpen: true,
            panelIds: unlocked.map(p => p.panelId),
            panelNames: unlocked.map(p => p.panelName || p.type || 'Element')
          });
        }
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [effectiveEditMode, handleUndo, handleRedo, handleCopySelected, handleCutSelected, handlePasteFromClipboard, handleSelectAll, selectedPanelIds, appState.panels, showToast]);

  // Global Window Paste Event Listener for External Images & Text
  useEffect(() => {
    const handleWindowPaste = (e: ClipboardEvent) => {
      if (!effectiveEditMode) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target as any).isContentEditable)) {
        return;
      }
      const activeConnId = appState.connections?.[0]?.connectionId || '';

      if (e.clipboardData && e.clipboardData.files && e.clipboardData.files.length > 0) {
        const file = e.clipboardData.files[0];
        if (file.type.startsWith('image/')) {
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = (ev) => {
            const dataUrl = ev.target?.result as string;
            if (dataUrl) {
              const newId = generateUniqueId('p_img');
              const newImgPanel: Panel = {
                panelId: newId,
                dashboardId: activeDashboardId,
                connectionId: activeConnId,
                panelName: 'Pasted Image',
                type: PanelType.IMAGE,
                topic: 'static/media',
                imageUrl: dataUrl,
                staticText: dataUrl,
                x: 180,
                y: 140,
                w: 260,
                h: 180,
                borderColor: '#0284c7',
                borderWidth: 1,
                borderRadius: 8,
                imageFit: 'contain'
              };
              updateAppStateWithHistory({
                ...appState,
                panels: [...appState.panels, newImgPanel]
              });
              setSelectedPanelIds([newId]);
              setMasterPanelId(newId);
              setPropertyCopiedToast('Pasted Image from Clipboard');
              setTimeout(() => setPropertyCopiedToast(null), 2200);
            }
          };
          reader.readAsDataURL(file);
          return;
        }
      }

      if (clipboardPanels.length > 0 || (e.clipboardData && e.clipboardData.getData('text/plain'))) {
        e.preventDefault();
        handlePasteFromClipboard();
      }
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [effectiveEditMode, clipboardPanels, handlePasteFromClipboard, activeDashboardId, appState, updateAppStateWithHistory]);

  // Arrow Keys Listener for moving Selected Bending Point (or Nudging Selected Panel)
  useEffect(() => {
    const handleArrowKeys = (e: KeyboardEvent) => {
      if (!effectiveEditMode) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target as any).isContentEditable)) {
        return;
      }

      const isArrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);
      if (!isArrow) return;

      // Priority 1: Move selected bending point if active
      if (selectedNodeInfo) {
        const { panelId, nodeIndex } = selectedNodeInfo;
        const targetPanel = appState.panels.find(p => p.panelId === panelId);
        if (targetPanel && selectedPanelIds.includes(panelId)) {
          e.preventDefault();
          const currentPts = targetPanel.shapePoints
            ? [...targetPanel.shapePoints]
            : (targetPanel.shapeType === 'polyline' || targetPanel.shapeType === 'line' || targetPanel.shapeType === 'pipe' || targetPanel.type === PanelType.PIPE || (targetPanel.type as string) === 'pipe'
              ? [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }]
              : [{ x: 50, y: 5 }, { x: 95, y: 35 }, { x: 80, y: 95 }, { x: 20, y: 95 }, { x: 5, y: 35 }]);

          if (nodeIndex >= 0 && nodeIndex < currentPts.length) {
            const step = e.shiftKey ? 5 : 1;
            let { x, y } = currentPts[nodeIndex];

            if (e.key === 'ArrowLeft') x = Math.max(0, x - step);
            if (e.key === 'ArrowRight') x = Math.min(100, x + step);
            if (e.key === 'ArrowUp') y = Math.max(0, y - step);
            if (e.key === 'ArrowDown') y = Math.min(100, y + step);

            currentPts[nodeIndex] = { x, y };

            const updatedPanels = appState.panels.map(p => {
              if (p.panelId === panelId) {
                return { ...p, shapePoints: currentPts };
              }
              return p;
            });
            onUpdateAppState({ ...appState, panels: updatedPanels });
          }
          return;
        }
      }

      // Priority 2: Nudge selected panel(s) canvas position (respecting isLocked)
      if (selectedPanelIds.length > 0) {
        e.preventDefault();
        const nudgeStep = e.shiftKey ? 10 : (gridSnap ? 10 : 1);
        const latest = appStateRef.current;
        let didMove = false;
        const updatedPanels = latest.panels.map(p => {
          if (selectedPanelIds.includes(p.panelId) && !p.isLocked) {
            didMove = true;
            let newX = p.x ?? 0;
            let newY = p.y ?? 0;
            if (e.key === 'ArrowLeft') newX = Math.max(0, newX - nudgeStep);
            if (e.key === 'ArrowRight') newX = newX + nudgeStep;
            if (e.key === 'ArrowUp') newY = Math.max(0, newY - nudgeStep);
            if (e.key === 'ArrowDown') newY = newY + nudgeStep;
            return { ...p, x: newX, y: newY };
          }
          return p;
        });
        if (didMove) {
          updateAppStateWithHistory({ ...latest, panels: updatedPanels });
        }
      }
    };

    window.addEventListener('keydown', handleArrowKeys);
    return () => window.removeEventListener('keydown', handleArrowKeys);
  }, [effectiveEditMode, selectedNodeInfo, selectedPanelIds, gridSnap, updateAppStateWithHistory]);

  // Add Geometrical / Vector Shape to Canvas using shared SHAPE_DEFINITIONS
  const handleAddVectorShape = (shapeTypeVal: string) => {
    if (!shapeTypeVal) return;
    const latest = appStateRef.current;
    const limitCheck = EditionManager.fromState(latest).CanCreateWidget(latest, 1);
    if (!limitCheck.allowed) {
      store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
      showToast(limitCheck.reason || 'Widget limit reached');
      return;
    }
    const dashObj = latest.dashboards.find(d => d.dashboardId === activeDashboardId);
    const activeConnId = dashObj?.connectionId || latest.connections?.[0]?.connectionId || '';
    const newShapePanel = createVectorShapePanel(shapeTypeVal, activeDashboardId, activeConnId, 120, 120);

    updateAppStateWithHistory({
      ...latest,
      panels: [...latest.panels, newShapePanel]
    });
    setSelectedPanelIds([newShapePanel.panelId]);
    setMasterPanelId(newShapePanel.panelId);
  };

  const publishWithOptionalConfirm = useCallback((panel: Panel, targetTopic: string, payload: string | number) => {
    if (!onPublish || !targetTopic) return;
    if (panel.confirmPublish) {
      setConfirmPublishDialog({
        isOpen: true,
        panelName: panel.panelName || panel.type,
        topic: targetTopic,
        payload,
        panel
      });
      return;
    }
    onPublish(targetTopic, payload);
  }, [onPublish]);

  const handleSendTextInput = (panel: Panel, rawVal: string) => {
    const dynEval = evaluatePanelDynamics(panel, latestValues, appState.panels);
    if (dynEval.interlock?.isDisabled) {
      return false;
    }

    const trimmed = rawVal.trim();
    if (!trimmed) return false;

    let valueToSend = trimmed;

    if (panel.dataType !== 'text') {
      const numVal = Number(trimmed);
      if (!Number.isFinite(numVal)) {
        setTextInputErrors(prev => ({
          ...prev,
          [panel.panelId]: 'Enter a valid numeric value'
        }));
        return false;
      }
      const min = panel.payloadMin ?? 0;
      const max = panel.payloadMax ?? 100;
      if (numVal < min || numVal > max) {
        setTextInputErrors(prev => ({
          ...prev,
          [panel.panelId]: `Limit error: ${min}..${max}`
        }));
        return false;
      }

      // Integer digits check if configured (e.g. 2 digits = max 99)
      if (panel.enableDecimalScaling && panel.scaleIntegerDigits) {
        const intDigits = Math.max(1, Math.min(8, Number(panel.scaleIntegerDigits)));
        const maxInt = Math.pow(10, intDigits) - 1;
        const absInt = Math.floor(Math.abs(numVal));
        if (absInt > maxInt) {
          setTextInputErrors(prev => ({
            ...prev,
            [panel.panelId]: `Max ${intDigits} integer digits (max ${maxInt})`
          }));
          return false;
        }
      }

      // Decimal Scaling conversion (Real input e.g. 55.73 -> Integer String "5573")
      if (panel.enableDecimalScaling) {
        const fracDigits = panel.scaleFractionDigits !== undefined ? Number(panel.scaleFractionDigits) : 2;
        const multiplier = panel.scaleDivisor ? Number(panel.scaleDivisor) : Math.pow(10, fracDigits);
        const scaledInt = Math.round(numVal * multiplier);
        valueToSend = String(scaledInt);
      }
    }

    setTextInputErrors(prev => ({ ...prev, [panel.panelId]: null }));
    const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
    if (onPublish && targetTopic) {
      publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(valueToSend, panel));
    }
    if (panel.clearOnPublish !== false) {
      setTextInputValues(prev => {
        const next = { ...prev };
        delete next[panel.panelId];
        return next;
      });
    }
    setFocusedInputPanelId(null);
    return true;
  };

  // Mouse dragging & marquee selection state
  const [isDragging, setIsDragging] = useState(false);
  const [isMarqueeSelecting, setIsMarqueeSelecting] = useState(false);
  const [marqueeRect, setMarqueeRect] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const [draggingNode, setDraggingNode] = useState<{ panelId: string; nodeIndex: number } | null>(null);
  const [draggingMotionHandle, setDraggingMotionHandle] = useState<{ panelId: string; nodeIndex: number } | null>(null);
  const hasDraggedMarqueeRef = useRef(false);
  const justFinishedMarqueeRef = useRef(false);
  const marqueeStartPosRef = useRef<{ startX: number; startY: number } | null>(null);
  // Aspect ratio lock state for multi-selection / group scaling (Default ON = No distortion / No stretching)
  const [lockGroupRatio, setLockGroupRatio] = useState<boolean>(true);

  const dragStartPos = useRef<{
    mouseX: number;
    mouseY: number;
    initialPositions: Record<string, { x: number; y: number }>;
  }>({
    mouseX: 0,
    mouseY: 0,
    initialPositions: {}
  });

  // Canvas Mouse Down: Supports Panning (Pan Tool, Middle Click, Spacebar, Zoom > 1x in Client Mode) and Marquee Selection
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isPanelOrInteractive = Boolean(
      target.closest('[id^="hmi-panel-"]') ||
      target.closest('[data-panel-id]') ||
      target.closest('.gizmo-handle') ||
      target.closest('button') ||
      target.closest('input') ||
      target.closest('select') ||
      target.closest('textarea')
    );
    const isCanvasTarget = !isPanelOrInteractive && (canvasRef.current?.contains(target) ?? false);

    // Panning activation: Middle click (button 1), Pan Mode enabled, Spacebar pressed, or Left drag on background when client/view mode and zoom > 1x
    const shouldPan = e.button === 1 || isPanMode || isSpacePressed || (!effectiveEditMode && e.button === 0 && zoomLevel > 1.0 && isCanvasTarget);
    if (shouldPan) {
      e.preventDefault();
      startPanning(e.clientX, e.clientY);
      return;
    }

    if (!effectiveEditMode || e.button !== 0 || !isCanvasTarget) return;

    // Prevent default browser text selection & ghost dragging on empty canvas
    e.preventDefault();

    if (contextMenu.isOpen) setContextMenu({ isOpen: false, x: 0, y: 0 });

    const { x: startX, y: startY } = getCanvasCoords(e.clientX, e.clientY);

    hasDraggedMarqueeRef.current = false;
    marqueeStartPosRef.current = { startX, startY };
    setIsMarqueeSelecting(true);
    setMarqueeRect({ startX, startY, currentX: startX, currentY: startY });

    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      setSelectedPanelIds([]);
      setMasterPanelId(null);
    }
  };

  // Node Dragging & Selection Handler for Polyline and Custom Polygon Vertices
  const handleNodeMouseDown = (e: React.MouseEvent, panelId: string, nodeIndex: number) => {
    if (!effectiveEditMode) return;
    e.stopPropagation();
    setSelectedNodeInfo({ panelId, nodeIndex });
    setDraggingNode({ panelId, nodeIndex });
  };

  const handleAddShapeNode = (panel: Panel) => {
    const pts = panel.shapePoints
      ? [...panel.shapePoints]
      : [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }];

    let insertIdx = pts.length - 1;
    if (selectedNodeInfo && selectedNodeInfo.panelId === panel.panelId && selectedNodeInfo.nodeIndex < pts.length) {
      insertIdx = selectedNodeInfo.nodeIndex;
    }

    let newPt: { x: number; y: number };
    if (insertIdx < pts.length - 1) {
      const p1 = pts[insertIdx];
      const p2 = pts[insertIdx + 1];
      newPt = {
        x: Math.round((p1.x + p2.x) / 2),
        y: Math.round((p1.y + p2.y) / 2)
      };
    } else {
      const lastPt = pts[pts.length - 1] || { x: 100, y: 50 };
      const prevPt = pts[pts.length - 2] || { x: 50, y: 50 };
      newPt = {
        x: Math.round((lastPt.x + prevPt.x) / 2),
        y: Math.round((lastPt.y + prevPt.y) / 2) + 15
      };
    }

    pts.splice(insertIdx + 1, 0, newPt);
    updateSelectedPanelProp('shapePoints', pts);
    setSelectedNodeInfo({ panelId: panel.panelId, nodeIndex: insertIdx + 1 });
  };

  const handleRemoveShapeNode = (panel: Panel) => {
    const pts = panel.shapePoints
      ? [...panel.shapePoints]
      : [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }];
    if (pts.length <= 2) return;

    let removeIdx = pts.length - 1;
    if (selectedNodeInfo && selectedNodeInfo.panelId === panel.panelId && selectedNodeInfo.nodeIndex < pts.length) {
      removeIdx = selectedNodeInfo.nodeIndex;
    }

    pts.splice(removeIdx, 1);
    updateSelectedPanelProp('shapePoints', pts);
    setSelectedNodeInfo(null);
  };

  const panels = appState.panels.filter(p => p.dashboardId === activeDashboardId);

  const primarySelectedPanelId = masterPanelId && selectedPanelIds.includes(masterPanelId)
    ? masterPanelId
    : (selectedPanelIds[selectedPanelIds.length - 1] || null);

  const selectedPanel = panels.find(p => p.panelId === primarySelectedPanelId);
  const masterPanel = panels.find(p => p.panelId === masterPanelId) || selectedPanel;

  // Screen background color
  const screenBgColor = activeDashboard?.canvasBgColor || activeDashboard?.bgColor || '#030712';

  // Close context menu / cancel active edit overlays on global click or Escape key
  useEffect(() => {
    const handleGlobalClick = () => {
      if (contextMenu.isOpen) setContextMenu({ isOpen: false, x: 0, y: 0 });
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu({ isOpen: false, x: 0, y: 0 });
        setSelectedNodeInfo(null);
        setIsDragging(false);
        setIsMarqueeSelecting(false);
        setTransformState(null);
      }
    };
    window.addEventListener('click', handleGlobalClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu.isOpen]);

  // Ctrl + Mouse Wheel & Touch Pinch-to-zoom listener (refs prevent stale closures & avoid setState-during-render)
  useEffect(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const zoomDelta = e.deltaY < 0 ? 0.05 : -0.05;
        const next = Math.min(2.0, Math.max(0.5, Number((zoomLevelRef.current + zoomDelta).toFixed(2))));
        zoomLevelRef.current = next;
        setZoomLevel(next);
        updateDashboardCanvasSettingsRef.current({ zoomLevel: next, isAutoFit: false });
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        touchStartDistRef.current = dist;
        touchStartZoomRef.current = zoomLevelRef.current;
      } else if (e.touches.length === 1 && (zoomLevelRef.current > 1.0 || isPanModeRef.current || isSpacePressedRef.current)) {
        const touch = e.touches[0];
        startPanning(touch.clientX, touch.clientY);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && touchStartDistRef.current !== null) {
        e.preventDefault();
        const currentDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const scaleFactor = currentDist / touchStartDistRef.current;
        const newZoom = Math.min(2.0, Math.max(0.5, Number((touchStartZoomRef.current * scaleFactor).toFixed(2))));
        zoomLevelRef.current = newZoom;
        setZoomLevel(newZoom);
        updateDashboardCanvasSettingsRef.current({ zoomLevel: newZoom, isAutoFit: false });
      } else if (e.touches.length === 1 && isPanningRef.current && canvasRef.current) {
        e.preventDefault();
        const touch = e.touches[0];
        const deltaX = touch.clientX - panStartPosRef.current.clientX;
        const deltaY = touch.clientY - panStartPosRef.current.clientY;
        canvasRef.current.scrollLeft = panStartPosRef.current.scrollLeft - deltaX;
        canvasRef.current.scrollTop = panStartPosRef.current.scrollTop - deltaY;
      }
    };

    const handleTouchEnd = () => {
      touchStartDistRef.current = null;
      if (isPanningRef.current) {
        setIsPanning(false);
      }
    };

    canvasEl.addEventListener('wheel', handleWheel, { passive: false });
    canvasEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvasEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    canvasEl.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      canvasEl.removeEventListener('wheel', handleWheel);
      canvasEl.removeEventListener('touchstart', handleTouchStart);
      canvasEl.removeEventListener('touchmove', handleTouchMove);
      canvasEl.removeEventListener('touchend', handleTouchEnd);
    };
  }, []);

  // Ensure panels have default x, y, w, h if missing
  const getPanelPos = (p: Panel, index: number) => {
    // Position Return to Master Fleet button at Top-Left of SCADA canvas, nested neatly inside header banner
    const isReturnBtn = p.panelId?.includes('_return_btn_') || p.panelName === 'Return to Master Fleet';
    if (isReturnBtn) {
      const btnW = 215;
      const btnH = 38;
      return {
        x: (p.x !== undefined && p.x !== 20) ? p.x : 36,
        y: (p.y !== undefined && p.y !== 20) ? p.y : 8,
        w: btnW,
        h: btnH
      };
    }

    const isGridTable = p.type === PanelType.TASC_GRID || (p.type as string) === 'tasc_grid';
    const defaultWidth = p.type === PanelType.STATIC_TEXT ? 220 : p.type === PanelType.LED ? 140 : p.type === PanelType.SLIDER ? 200 : p.type === PanelType.CANVAS_3D ? 400 : isGridTable ? 560 : 180;
    const defaultHeight = p.type === PanelType.STATIC_TEXT ? 45 : p.type === PanelType.LED ? 60 : p.type === PanelType.SLIDER ? 75 : p.type === PanelType.CANVAS_3D ? 320 : isGridTable ? 320 : 70;
    const cols = 4;
    const defaultX = (index % cols) * 200 + 20;
    const defaultY = Math.floor(index / cols) * 90 + 80;

    return {
      x: p.x !== undefined ? p.x : defaultX,
      y: p.y !== undefined ? p.y : defaultY,
      w: p.w !== undefined ? p.w : defaultWidth,
      h: p.h !== undefined ? p.h : defaultHeight
    };
  };

  // Update canvas screen background color
  const updateCanvasBgColor = (color: string) => {
    updateDashboardCanvasSettings({ bgColor: color, canvasBgColor: color });
  };

  // Set target canvas resolution preset or custom dimensions
  const handleSetTargetResolution = (presetId: string) => {
    if (presetId === 'custom') {
      const wStr = window.prompt('Enter Target Canvas Width in pixels (e.g. 1920):', String(customCanvasWidth || 1920));
      if (!wStr) return;
      const hStr = window.prompt('Enter Target Canvas Height in pixels (e.g. 1080):', String(customCanvasHeight || 1080));
      if (!hStr) return;
      const w = parseInt(wStr, 10);
      const h = parseInt(hStr, 10);
      if (!isNaN(w) && !isNaN(h) && w > 100 && h > 100) {
        updateDashboardCanvasSettings({
          targetResolution: 'custom',
          canvasWidth: w,
          canvasHeight: h
        });
      }
      return;
    }

    const preset = CANVAS_RESOLUTION_PRESETS.find(p => p.id === presetId);
    if (!preset) return;

    updateDashboardCanvasSettings({
      targetResolution: preset.id,
      canvasWidth: preset.width || undefined,
      canvasHeight: preset.height || undefined
    });
  };

  // Helper to scale layout to target resolution (supports uniform No-Stretch vs stretch)
  const handleScaleLayoutToTarget = (mode: 'uniform' | 'stretch' = 'uniform') => {
    if (!isFixedResolution || fixedWidth <= 0 || fixedHeight <= 0) return;
    if (activeScreenPanels.length === 0) return;

    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of activeScreenPanels) {
      const right = Number(p.x || 0) + Number(p.w || 180);
      const bottom = Number(p.y || 0) + Number(p.h || 60);
      if (right > maxX) maxX = right;
      if (bottom > maxY) maxY = bottom;
    }
    if (maxX <= 0 || maxY <= 0) return;

    let scaleX = fixedWidth / maxX;
    let scaleY = fixedHeight / maxY;

    // UNIFORM PROPORTIONAL SCALE: Preserves aspect ratio 100% so gauges stay circular & nothing stretches!
    if (mode === 'uniform') {
      const uniform = Math.min(fixedWidth / maxX, fixedHeight / maxY);
      scaleX = uniform;
      scaleY = uniform;
    }

    const updatedPanels = appState.panels.map(p => {
      if (p.dashboardId === activeDashboardId) {
        const origW = Number(p.w || 180);
        const origH = Number(p.h || 60);
        let newW = Math.max(20, Math.round(origW * scaleX));
        let newH = Math.max(20, Math.round(origH * scaleY));
        let newX = Math.round(Number(p.x || 0) * scaleX);
        let newY = Math.round(Number(p.y || 0) * scaleY);

        // Circular widget preservation (gauges, circular shapes)
        if (p.type === 'gauge' || p.displayType === 'gauge' || p.shapeType === 'circle') {
          const gScale = Math.min(scaleX, scaleY);
          newW = Math.round(origW * gScale);
          newH = Math.round(origH * gScale);
          newX += Math.round((origW * scaleX - newW) / 2);
          newY += Math.round((origH * scaleY - newH) / 2);
        }

        return {
          ...p,
          x: newX,
          y: newY,
          w: newW,
          h: newH
        };
      }
      return p;
    });

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Helper to scale currently selected panels to fill canvas resolution
  const handleScaleSelectionToTarget = (mode: 'uniform' | 'stretch' = 'uniform') => {
    if (selectedPanelIds.length < 2) return;
    const targetW = isFixedResolution && fixedWidth > 0 ? fixedWidth : 1920;
    const targetH = isFixedResolution && fixedHeight > 0 ? fixedHeight : 1080;

    const selectedPanels = appState.panels.filter(p => selectedPanelIds.includes(p.panelId));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    selectedPanels.forEach(p => {
      const idx = panels.findIndex(item => item.panelId === p.panelId);
      const pos = getPanelPos(p, idx);
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.x + pos.w > maxX) maxX = pos.x + pos.w;
      if (pos.y + pos.h > maxY) maxY = pos.y + pos.h;
    });

    const selW = maxX - minX;
    const selH = maxY - minY;
    if (selW <= 0 || selH <= 0) return;

    let factorX = targetW / selW;
    let factorY = targetH / selH;

    if (mode === 'uniform') {
      const uniform = Math.min(targetW / selW, targetH / selH);
      factorX = uniform;
      factorY = uniform;
    }

    const updatedPanels = appState.panels.map(p => {
      if (!selectedPanelIds.includes(p.panelId)) return p;
      const idx = panels.findIndex(item => item.panelId === p.panelId);
      const pos = getPanelPos(p, idx);

      const relX = pos.x - minX;
      const relY = pos.y - minY;

      let newX = minX + relX * factorX;
      let newY = minY + relY * factorY;
      let newW = pos.w * factorX;
      let newH = pos.h * factorY;

      if (p.type === 'gauge' || p.displayType === 'gauge' || p.shapeType === 'circle') {
        const gScale = Math.min(factorX, factorY);
        newW = pos.w * gScale;
        newH = pos.h * gScale;
        newX += (pos.w * factorX - newW) / 2;
        newY += (pos.h * factorY - newH) / 2;
      }

      return {
        ...p,
        x: Math.max(0, Math.round(newX)),
        y: Math.max(0, Math.round(newY)),
        w: Math.max(20, Math.round(newW)),
        h: Math.max(20, Math.round(newH))
      };
    });

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Update selected panel properties
  const updateSelectedPanelProp = (key: keyof Panel, value: any) => {
    if (selectedPanelIds.length === 0) return;
    const updatedPanels = appState.panels.map(p => {
      if (selectedPanelIds.includes(p.panelId)) {
        return { ...p, [key]: value };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Copy / Paste Element Visual Properties State
  const [copiedProperties, setCopiedProperties] = useState<Partial<Panel> | null>(null);
  const [propertyCopiedToast, setPropertyCopiedToast] = useState<string | null>(null);

  // Copy & Paste Visual Formatting Properties (Full-Fledge: Style, Colors, Text, Icons, Dynamics)
  const handleCopyProperties = useCallback(() => {
    const targetPanel = (selectedPanelIds.length > 0
      ? appState.panels.find(p => p.panelId === (masterPanelId || selectedPanelIds[0]))
      : null) || selectedPanel || masterPanel;
    if (!targetPanel) return;

    // Resolve effective typography
    const effFontSize = targetPanel.fontSize !== undefined && targetPanel.fontSize !== ''
      ? Number(targetPanel.fontSize)
      : (targetPanel.type === PanelType.LED || targetPanel.type === PanelType.SWITCH
        ? 12
        : targetPanel.type === PanelType.STATIC_TEXT
          ? 16
          : targetPanel.type === PanelType.BUTTON
            ? 13
            : 14);

    // Resolve icon properties if source element has icon capabilities (LED, symbols, action buttons)
    const isLed = targetPanel.type === PanelType.LED;
    const hasIconConfig = isLed ||
      targetPanel.iconOn !== undefined ||
      targetPanel.iconOff !== undefined ||
      targetPanel.iconColorOn !== undefined ||
      targetPanel.iconColorOff !== undefined;

    const effIconOn = targetPanel.iconOn || (isLed ? 'fa-fan' : undefined);
    const effIconOff = targetPanel.iconOff || effIconOn || (isLed ? 'fa-fan' : undefined);
    const effIconColorOn = targetPanel.iconColorOn || (isLed ? '#10b981' : undefined);
    const effIconColorOff = targetPanel.iconColorOff || (isLed ? '#475569' : undefined);
    const effIconSize = targetPanel.iconSize !== undefined
      ? Number(targetPanel.iconSize)
      : (isLed ? 24 : undefined);

    const propsToCopy: Partial<Panel> = {
      // 1. Box Model & Colors
      bgColor: targetPanel.bgColor,
      textColor: targetPanel.textColor || '#f8fafc',
      borderColor: targetPanel.borderColor,
      borderWidth: targetPanel.borderWidth !== undefined ? targetPanel.borderWidth : 1,
      borderRadius: targetPanel.borderRadius !== undefined ? targetPanel.borderRadius : 8,
      opacity: targetPanel.opacity !== undefined ? targetPanel.opacity : 1,
      rotation: targetPanel.rotation !== undefined ? targetPanel.rotation : 0,

      // 2. Shadows & Glow Effects (Font Glow / Element Glow)
      shadowEnabled: !!targetPanel.shadowEnabled,
      shadowColor: targetPanel.shadowColor || '#38bdf8',
      shadowIntensity: targetPanel.shadowIntensity !== undefined ? targetPanel.shadowIntensity : 15,

      // 3. Typography & Text Formatting (Applies across all widgets: labels, inputs, banners)
      fontSize: effFontSize,
      fontFamily: targetPanel.fontFamily,
      textAlign: targetPanel.textAlign || 'left',
      textWrap: targetPanel.textWrap !== undefined ? targetPanel.textWrap : false,
      labelFontSize: targetPanel.labelFontSize !== undefined ? Number(targetPanel.labelFontSize) : effFontSize,
      inputFontSize: targetPanel.inputFontSize !== undefined ? Number(targetPanel.inputFontSize) : effFontSize,
      inputAreaHeight: targetPanel.inputAreaHeight !== undefined ? Number(targetPanel.inputAreaHeight) : undefined,

      // 4. Icons & Indicator Dynamics (Full-fledge icon support)
      ...(hasIconConfig ? {
        iconOn: effIconOn,
        iconOff: effIconOff,
        iconColorOn: effIconColorOn,
        iconColorOff: effIconColorOff,
        iconSize: effIconSize,
        rotateOn: targetPanel.rotateOn ?? (isLed ? false : undefined),
        rotateOff: targetPanel.rotateOff ?? false,
        flashOn: targetPanel.flashOn ?? false,
        flashOff: targetPanel.flashOff ?? false,
        animSpeedOn: targetPanel.animSpeedOn || 'medium',
        animSpeedOff: targetPanel.animSpeedOff || 'medium',
        iconAnimSpeed: targetPanel.iconAnimSpeed,
      } : {}),

      // 5. Palettes & Multi-Color Accents (Gauges, Lines, Indicators, Lamps)
      firstColor: targetPanel.firstColor,
      secondColor: targetPanel.secondColor,
      thirdColor: targetPanel.thirdColor,
      colorZones: targetPanel.colorZones,
      thresholds: targetPanel.thresholds,

      // 6. Action Button / Switch Styles
      buttonStyle: targetPanel.buttonStyle,
      switchSize: targetPanel.switchSize,
      imageFit: targetPanel.imageFit,

      // 7. Graph & Industrial Piping Visuals
      penColor: targetPanel.penColor,
      penThickness: targetPanel.penThickness,
      graphType: targetPanel.graphType,
      showGrid: targetPanel.showGrid,
      fillArea: targetPanel.fillArea,
      showNodeMarkers: targetPanel.showNodeMarkers,
      pipeFlowDirection: targetPanel.pipeFlowDirection,
      pipeEndType: targetPanel.pipeEndType,
      pipeAnimStyle: targetPanel.pipeAnimStyle,
      pipeCornerRadius: targetPanel.pipeCornerRadius,
      symbolAnimType: targetPanel.symbolAnimType,
    };

    setCopiedProperties(propsToCopy);
    const hasIcon = !!propsToCopy.iconOn;
    showToast(`Copied visual properties (Style, Text${hasIcon ? ', Icon' : ''}) from "${targetPanel.panelName || 'Element'}"`, 2500);
  }, [selectedPanelIds, masterPanelId, selectedPanel, masterPanel, appState.panels, showToast]);

  const handlePasteProperties = useCallback(() => {
    if (!copiedProperties || selectedPanelIds.length === 0) return;

    const updatedPanels = appState.panels.map(p => {
      if (!selectedPanelIds.includes(p.panelId)) return p;

      const updated: Panel = { ...p };

      // 1. Box Model & Colors
      if (copiedProperties.bgColor !== undefined) updated.bgColor = copiedProperties.bgColor;
      if (copiedProperties.textColor !== undefined) updated.textColor = copiedProperties.textColor;
      if (copiedProperties.borderColor !== undefined) updated.borderColor = copiedProperties.borderColor;
      if (copiedProperties.borderWidth !== undefined) updated.borderWidth = copiedProperties.borderWidth;
      if (copiedProperties.borderRadius !== undefined) updated.borderRadius = copiedProperties.borderRadius;
      if (copiedProperties.opacity !== undefined) updated.opacity = copiedProperties.opacity;
      if (copiedProperties.rotation !== undefined) updated.rotation = copiedProperties.rotation;

      // 2. Shadows & Glow Effects
      if (copiedProperties.shadowEnabled !== undefined) updated.shadowEnabled = copiedProperties.shadowEnabled;
      if (copiedProperties.shadowColor !== undefined) updated.shadowColor = copiedProperties.shadowColor;
      if (copiedProperties.shadowIntensity !== undefined) updated.shadowIntensity = copiedProperties.shadowIntensity;

      // 3. Typography & Text Formatting (Sync across all widget types)
      if (copiedProperties.fontSize !== undefined) {
        updated.fontSize = copiedProperties.fontSize;
        updated.labelFontSize = copiedProperties.labelFontSize !== undefined ? copiedProperties.labelFontSize : copiedProperties.fontSize;
        updated.inputFontSize = copiedProperties.inputFontSize !== undefined ? copiedProperties.inputFontSize : copiedProperties.fontSize;
      }
      if (copiedProperties.fontFamily !== undefined) updated.fontFamily = copiedProperties.fontFamily;
      if (copiedProperties.textAlign !== undefined) updated.textAlign = copiedProperties.textAlign;
      if (copiedProperties.textWrap !== undefined) updated.textWrap = copiedProperties.textWrap;
      if (copiedProperties.inputAreaHeight !== undefined) updated.inputAreaHeight = copiedProperties.inputAreaHeight;

      // 4. Icons & Indicator Dynamics (Full-fledge icon support)
      if (copiedProperties.iconOn !== undefined) {
        updated.iconOn = copiedProperties.iconOn;
        updated.iconOff = copiedProperties.iconOff || copiedProperties.iconOn;
      }
      if (copiedProperties.iconColorOn !== undefined) updated.iconColorOn = copiedProperties.iconColorOn;
      if (copiedProperties.iconColorOff !== undefined) updated.iconColorOff = copiedProperties.iconColorOff;
      if (copiedProperties.iconSize !== undefined) updated.iconSize = copiedProperties.iconSize;
      if (copiedProperties.rotateOn !== undefined) updated.rotateOn = copiedProperties.rotateOn;
      if (copiedProperties.rotateOff !== undefined) updated.rotateOff = copiedProperties.rotateOff;
      if (copiedProperties.flashOn !== undefined) updated.flashOn = copiedProperties.flashOn;
      if (copiedProperties.flashOff !== undefined) updated.flashOff = copiedProperties.flashOff;
      if (copiedProperties.animSpeedOn !== undefined) updated.animSpeedOn = copiedProperties.animSpeedOn;
      if (copiedProperties.animSpeedOff !== undefined) updated.animSpeedOff = copiedProperties.animSpeedOff;
      if (copiedProperties.iconAnimSpeed !== undefined) updated.iconAnimSpeed = copiedProperties.iconAnimSpeed;

      // 5. Palettes & Multi-Color Accents
      if (copiedProperties.firstColor !== undefined) updated.firstColor = copiedProperties.firstColor;
      if (copiedProperties.secondColor !== undefined) updated.secondColor = copiedProperties.secondColor;
      if (copiedProperties.thirdColor !== undefined) updated.thirdColor = copiedProperties.thirdColor;
      if (copiedProperties.colorZones !== undefined) updated.colorZones = deepClone(copiedProperties.colorZones);
      if (copiedProperties.thresholds !== undefined) updated.thresholds = deepClone(copiedProperties.thresholds);

      // 6. Action Button / Switch Styles
      if (copiedProperties.buttonStyle !== undefined) updated.buttonStyle = copiedProperties.buttonStyle;
      if (copiedProperties.buttonText !== undefined) updated.buttonText = copiedProperties.buttonText;
      if (copiedProperties.payloadOnText !== undefined) updated.payloadOnText = copiedProperties.payloadOnText;
      if (copiedProperties.payloadOffText !== undefined) updated.payloadOffText = copiedProperties.payloadOffText;
      if (copiedProperties.switchSize !== undefined) updated.switchSize = copiedProperties.switchSize;
      if (copiedProperties.imageFit !== undefined) updated.imageFit = copiedProperties.imageFit;
      if (copiedProperties.shapeType !== undefined) updated.shapeType = copiedProperties.shapeType;

      // 7. Graph & Industrial Piping Visuals
      if (copiedProperties.penColor !== undefined) updated.penColor = copiedProperties.penColor;
      if (copiedProperties.penThickness !== undefined) updated.penThickness = copiedProperties.penThickness;
      if (copiedProperties.graphType !== undefined) updated.graphType = copiedProperties.graphType;
      if (copiedProperties.showGrid !== undefined) updated.showGrid = copiedProperties.showGrid;
      if (copiedProperties.fillArea !== undefined) updated.fillArea = copiedProperties.fillArea;
      if (copiedProperties.showNodeMarkers !== undefined) updated.showNodeMarkers = copiedProperties.showNodeMarkers;
      if (copiedProperties.pipeFlowDirection !== undefined) updated.pipeFlowDirection = copiedProperties.pipeFlowDirection;
      if (copiedProperties.pipeEndType !== undefined) updated.pipeEndType = copiedProperties.pipeEndType;
      if (copiedProperties.pipeAnimStyle !== undefined) updated.pipeAnimStyle = copiedProperties.pipeAnimStyle;
      if (copiedProperties.pipeCornerRadius !== undefined) updated.pipeCornerRadius = copiedProperties.pipeCornerRadius;
      if (copiedProperties.symbolAnimType !== undefined) updated.symbolAnimType = copiedProperties.symbolAnimType;
      if (copiedProperties.clockFormat !== undefined) updated.clockFormat = copiedProperties.clockFormat;

      return updated;
    });

    updateAppStateWithHistory({ ...appState, panels: updatedPanels });
    setPropertyCopiedToast(`Pasted visual properties to ${selectedPanelIds.length} element(s)`);
    setTimeout(() => setPropertyCopiedToast(null), 2500);
  }, [copiedProperties, selectedPanelIds, appState, updateAppStateWithHistory]);

  // Keep refs synchronized
  handleCopyPropertiesRef.current = handleCopyProperties;
  handlePastePropertiesRef.current = handlePasteProperties;

  // Layering (Z-Index / Stack Order) Controls
  const handleBringToVeryFront = () => {
    if (selectedPanelIds.length === 0) return;
    const currentPanels = [...appState.panels];
    const unselected = currentPanels.filter(p => !selectedPanelIds.includes(p.panelId));
    const selected = currentPanels.filter(p => selectedPanelIds.includes(p.panelId));
    const newPanels = [...unselected, ...selected];
    updateAppStateWithHistory({ ...appState, panels: newPanels });
  };

  const handleSendToVeryBack = () => {
    if (selectedPanelIds.length === 0) return;
    const currentPanels = [...appState.panels];
    const unselected = currentPanels.filter(p => !selectedPanelIds.includes(p.panelId));
    const selected = currentPanels.filter(p => selectedPanelIds.includes(p.panelId));
    const newPanels = [...selected, ...unselected];
    updateAppStateWithHistory({ ...appState, panels: newPanels });
  };

  const handleBringOneLayerFront = () => {
    if (selectedPanelIds.length === 0) return;
    const currentPanels = [...appState.panels];
    for (let i = currentPanels.length - 2; i >= 0; i--) {
      if (
        selectedPanelIds.includes(currentPanels[i].panelId) &&
        !selectedPanelIds.includes(currentPanels[i + 1].panelId)
      ) {
        const temp = currentPanels[i];
        currentPanels[i] = currentPanels[i + 1];
        currentPanels[i + 1] = temp;
      }
    }
    updateAppStateWithHistory({ ...appState, panels: currentPanels });
  };

  const handleSendOneLayerBack = () => {
    if (selectedPanelIds.length === 0) return;
    const currentPanels = [...appState.panels];
    for (let i = 1; i < currentPanels.length; i++) {
      if (
        selectedPanelIds.includes(currentPanels[i].panelId) &&
        !selectedPanelIds.includes(currentPanels[i - 1].panelId)
      ) {
        const temp = currentPanels[i];
        currentPanels[i] = currentPanels[i - 1];
        currentPanels[i - 1] = temp;
      }
    }
    updateAppStateWithHistory({ ...appState, panels: currentPanels });
  };

  // Select Panel with Shift/Ctrl multi-selection support
  const handlePanelSelect = (panelId: string, isShiftOrCtrl: boolean) => {
    if (!effectiveEditMode || isClientMode) return;
    const targetPanel = panels.find(p => p.panelId === panelId);
    if (!targetPanel) return;

    // Expand group members if target belongs to a group
    const groupMembers = targetPanel.groupId
      ? panels.filter(p => p.groupId === targetPanel.groupId).map(p => p.panelId)
      : [panelId];

    if (isShiftOrCtrl) {
      const isAlreadySelected = selectedPanelIds.includes(panelId);
      if (isAlreadySelected) {
        const nextSelected = selectedPanelIds.filter(id => !groupMembers.includes(id));
        setSelectedPanelIds(nextSelected);
        if (masterPanelId === panelId || groupMembers.includes(masterPanelId || '')) {
          setMasterPanelId(nextSelected[nextSelected.length - 1] || null);
        }
      } else {
        const nextSelected = Array.from(new Set([...selectedPanelIds, ...groupMembers]));
        setSelectedPanelIds(nextSelected);
        setMasterPanelId(panelId); // Clicked element becomes master reference
      }
    } else {
      setSelectedPanelIds(groupMembers);
      setMasterPanelId(panelId);
    }
  };

  // Mouse Handlers for dragging multiple selected elements
  const handleMouseDown = (e: React.MouseEvent, panelId: string) => {
    if (!effectiveEditMode || isClientMode) return;
    e.stopPropagation();

    if (contextMenu.isOpen) setContextMenu({ isOpen: false, x: 0, y: 0 });

    const isShiftOrCtrl = e.shiftKey || e.ctrlKey || e.metaKey;

    let activeSelection = selectedPanelIds;

    if (!selectedPanelIds.includes(panelId) && !isShiftOrCtrl) {
      const targetPanel = panels.find(p => p.panelId === panelId);
      const groupMembers = targetPanel?.groupId
        ? panels.filter(p => p.groupId === targetPanel.groupId).map(p => p.panelId)
        : [panelId];
      activeSelection = groupMembers;
      setSelectedPanelIds(groupMembers);
      setMasterPanelId(panelId);
    } else if (isShiftOrCtrl) {
      handlePanelSelect(panelId, true);
      const isAlreadySelected = selectedPanelIds.includes(panelId);
      if (!isAlreadySelected) {
        activeSelection = [...selectedPanelIds, panelId];
      }
    }

    setIsDragging(true);

    const initialPosMap: Record<string, { x: number; y: number }> = {};
    activeSelection.forEach(id => {
      const p = appState.panels.find(item => item.panelId === id);
      if (p) {
        const idx = panels.findIndex(item => item.panelId === id);
        const pos = getPanelPos(p, idx);
        initialPosMap[id] = { x: pos.x, y: pos.y };
      }
    });

    dragStartPos.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      initialPositions: initialPosMap
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || selectedPanelIds.length === 0) return;

      const deltaX = (e.clientX - dragStartPos.current.mouseX) / (effectiveScaleX || 1);
      const deltaY = (e.clientY - dragStartPos.current.mouseY) / (effectiveScaleY || 1);
      const latest = appStateRef.current;

      const updatedPanels = latest.panels.map(p => {
        if (selectedPanelIds.includes(p.panelId) && !p.isLocked) {
          const init = dragStartPos.current.initialPositions[p.panelId];
          if (init) {
            let newX = init.x + deltaX;
            let newY = init.y + deltaY;

            if (gridSnap) {
              newX = Math.round(newX / 10) * 10;
              newY = Math.round(newY / 10) * 10;
            }

            newX = Math.max(0, newX);
            newY = Math.max(0, newY);

            return { ...p, x: newX, y: newY };
          }
        }
        return p;
      });

      onUpdateAppState({ ...latest, panels: updatedPanels });
    };

    const handleMouseUp = () => {
      if (isDragging) {
        setIsDragging(false);
        updateAppStateWithHistory(appStateRef.current);
      }
    };

    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, selectedPanelIds, gridSnap, effectiveScaleX, effectiveScaleY, onUpdateAppState, updateAppStateWithHistory]);

  // Effect for Marquee Drag Box Selection
  useEffect(() => {
    if (!isMarqueeSelecting) return;

    const handleMarqueeMouseMove = (e: MouseEvent) => {
      if (!canvasRef.current || !marqueeStartPosRef.current) return;

      const { x: currentX, y: currentY } = getCanvasCoords(e.clientX, e.clientY);
      const { startX, startY } = marqueeStartPosRef.current;

      if (Math.abs(currentX - startX) > 3 || Math.abs(currentY - startY) > 3) {
        hasDraggedMarqueeRef.current = true;
      }

      setMarqueeRect({ startX, startY, currentX, currentY });

      const left = Math.min(startX, currentX);
      const top = Math.min(startY, currentY);
      const right = Math.max(startX, currentX);
      const bottom = Math.max(startY, currentY);

      const selectedIds: string[] = [];
      panels.forEach((p, idx) => {
        if (p.isHidden) return;
        const pos = getPanelPos(p, idx);
        const pLeft = pos.x;
        const pTop = pos.y;
        const pRight = pos.x + pos.w;
        const pBottom = pos.y + pos.h;

        if (pLeft < right && pRight > left && pTop < bottom && pBottom > top) {
          selectedIds.push(p.panelId);
        }
      });

      setSelectedPanelIds(selectedIds);
      if (selectedIds.length > 0) {
        setMasterPanelId(selectedIds[selectedIds.length - 1]);
      }
    };

    const handleMarqueeMouseUp = () => {
      setIsMarqueeSelecting(false);
      setMarqueeRect(null);
      marqueeStartPosRef.current = null;
      if (hasDraggedMarqueeRef.current) {
        justFinishedMarqueeRef.current = true;
        hasDraggedMarqueeRef.current = false;
      }
    };

    window.addEventListener('mousemove', handleMarqueeMouseMove);
    window.addEventListener('mouseup', handleMarqueeMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMarqueeMouseMove);
      window.removeEventListener('mouseup', handleMarqueeMouseUp);
    };
  }, [isMarqueeSelecting, panels, getCanvasCoords]);

  // Effect for Node Point Vertex Dragging (rotation-aware + undoable)
  useEffect(() => {
    const handleNodeMouseMove = (e: MouseEvent) => {
      if (!draggingNode || !canvasRef.current) return;
      const { panelId, nodeIndex } = draggingNode;
      const latest = appStateRef.current;
      const targetPanel = latest.panels.find(p => p.panelId === panelId);
      if (!targetPanel || targetPanel.isLocked) return;

      const dashPanels = latest.panels.filter(p => p.dashboardId === activeDashboardId);
      const pIdx = dashPanels.findIndex(p => p.panelId === panelId);
      const pos = getPanelPos(targetPanel, pIdx >= 0 ? pIdx : 0);
      if (pos.w <= 0 || pos.h <= 0) return;

      const { x: mouseCanvasX, y: mouseCanvasY } = getCanvasCoords(e.clientX, e.clientY);
      const cx = pos.x + pos.w / 2;
      const cy = pos.y + pos.h / 2;
      let localX = mouseCanvasX - cx;
      let localY = mouseCanvasY - cy;

      if (targetPanel.rotation) {
        const rad = (-targetPanel.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const rx = localX * cos - localY * sin;
        const ry = localX * sin + localY * cos;
        localX = rx;
        localY = ry;
      }

      const mouseRelX = localX + pos.w / 2;
      const mouseRelY = localY + pos.h / 2;

      const pctX = Math.max(0, Math.min(100, Math.round((mouseRelX / pos.w) * 100)));
      const pctY = Math.max(0, Math.min(100, Math.round((mouseRelY / pos.h) * 100)));

      const isLinearOrPipe = targetPanel.shapeType === 'polyline' || targetPanel.shapeType === 'line' || targetPanel.shapeType === 'pipe' || targetPanel.type === PanelType.PIPE;
      const currentPoints = targetPanel.shapePoints
        ? [...targetPanel.shapePoints]
        : isLinearOrPipe
          ? [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }]
          : [{ x: 50, y: 5 }, { x: 95, y: 35 }, { x: 80, y: 95 }, { x: 20, y: 95 }, { x: 5, y: 35 }];

      currentPoints[nodeIndex] = { x: pctX, y: pctY };

      const updatedPanels = latest.panels.map(p => {
        if (p.panelId === panelId) {
          return { ...p, shapePoints: currentPoints };
        }
        return p;
      });

      onUpdateAppState({ ...latest, panels: updatedPanels });
    };

    const handleNodeMouseUp = () => {
      if (draggingNode) {
        setDraggingNode(null);
        updateAppStateWithHistory(appStateRef.current);
      }
    };

    if (draggingNode) {
      window.addEventListener('mousemove', handleNodeMouseMove);
      window.addEventListener('mouseup', handleNodeMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleNodeMouseMove);
        window.removeEventListener('mouseup', handleNodeMouseUp);
      };
    }
  }, [draggingNode, activeDashboardId, getCanvasCoords, onUpdateAppState, updateAppStateWithHistory]);

  // Motion Path Node Manipulation Handlers
  const handleAddMotionPathNode = (panel: Panel) => {
    const pts = getEffectiveMotionPathPoints(panel);
    const newPts = [...pts];
    const lastPt = newPts[newPts.length - 1] || { x: 150, y: 0 };
    const prevPt = newPts[newPts.length - 2] || { x: 0, y: 0 };
    const newPt = {
      x: Math.round((lastPt.x + prevPt.x) / 2),
      y: Math.round((lastPt.y + prevPt.y) / 2) + 40
    };
    newPts.splice(newPts.length - 1, 0, newPt);
    const updated = {
      ...panel,
      motionPathPoints: newPts,
      motionStartX: newPts[0].x,
      motionStartY: newPts[0].y,
      motionEndX: newPts[newPts.length - 1].x,
      motionEndY: newPts[newPts.length - 1].y
    };
    const updatedPanels = appState.panels.map(p => p.panelId === panel.panelId ? updated : p);
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleRemoveMotionPathNode = (panel: Panel) => {
    const pts = getEffectiveMotionPathPoints(panel);
    if (pts.length <= 2) return;
    const newPts = pts.filter((_, i) => i !== pts.length - 2);
    const updated = {
      ...panel,
      motionPathPoints: newPts,
      motionStartX: newPts[0].x,
      motionStartY: newPts[0].y,
      motionEndX: newPts[newPts.length - 1].x,
      motionEndY: newPts[newPts.length - 1].y
    };
    const updatedPanels = appState.panels.map(p => p.panelId === panel.panelId ? updated : p);
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleToggleMotionOrient = (panel: Panel) => {
    const updated = {
      ...panel,
      motionOrientToPath: !panel.motionOrientToPath
    };
    const updatedPanels = appState.panels.map(p => p.panelId === panel.panelId ? updated : p);
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Motion Path Node Handle Dragging Handler
  const handleMotionHandleMouseDown = (e: React.MouseEvent, panelId: string, nodeIndex: number) => {
    if (!effectiveEditMode) return;
    e.stopPropagation();
    setDraggingMotionHandle({ panelId, nodeIndex });
  };

  useEffect(() => {
    const handleMotionMouseMove = (e: MouseEvent) => {
      if (!draggingMotionHandle || !canvasRef.current) return;
      const { panelId, nodeIndex } = draggingMotionHandle;
      const latest = appStateRef.current;
      const targetPanel = latest.panels.find(p => p.panelId === panelId);
      if (!targetPanel || targetPanel.isLocked) return;

      const dashPanels = latest.panels.filter(p => p.dashboardId === activeDashboardId);
      const idx = dashPanels.findIndex(p => p.panelId === panelId);
      const pos = getPanelPos(targetPanel, idx >= 0 ? idx : 0);

      const { x: mouseCanvasX, y: mouseCanvasY } = getCanvasCoords(e.clientX, e.clientY);

      // Delta relative to element's center/anchor
      let deltaX = Math.round(mouseCanvasX - (pos.x + pos.w / 2));
      let deltaY = Math.round(mouseCanvasY - (pos.y + pos.h / 2));

      if (gridSnap) {
        deltaX = Math.round(deltaX / 10) * 10;
        deltaY = Math.round(deltaY / 10) * 10;
      }

      const pts = getEffectiveMotionPathPoints(targetPanel);
      const updatedPts = pts.map((pt, i) => {
        if (i === nodeIndex) {
          return { x: deltaX, y: deltaY };
        }
        return pt;
      });

      const updatedPanels = latest.panels.map(p => {
        if (p.panelId === panelId) {
          return {
            ...p,
            motionPathPoints: updatedPts,
            motionStartX: updatedPts[0].x,
            motionStartY: updatedPts[0].y,
            motionEndX: updatedPts[updatedPts.length - 1].x,
            motionEndY: updatedPts[updatedPts.length - 1].y
          };
        }
        return p;
      });

      onUpdateAppState({ ...latest, panels: updatedPanels });
    };

    const handleMotionMouseUp = () => {
      if (draggingMotionHandle) {
        setDraggingMotionHandle(null);
        updateAppStateWithHistory(appStateRef.current);
      }
    };

    if (draggingMotionHandle) {
      window.addEventListener('mousemove', handleMotionMouseMove);
      window.addEventListener('mouseup', handleMotionMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleMotionMouseMove);
        window.removeEventListener('mouseup', handleMotionMouseUp);
      };
    }
  }, [draggingMotionHandle, activeDashboardId, effectiveScaleX, effectiveScaleY, getCanvasCoords, gridSnap, onUpdateAppState, updateAppStateWithHistory]);

  // Resize & Rotation Transformation State
  const [transformState, setTransformState] = useState<{
    type: 'resize' | 'rotate';
    handle?: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
    panelId: string;
    isGroupTransform?: boolean;
    initialGroupBounds?: { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number };
    initialPanelsState?: Record<string, { x: number; y: number; w: number; h: number; type?: string; shapeType?: string }>;
    initialMouseX: number;
    initialMouseY: number;
    initialX: number;
    initialY: number;
    initialW: number;
    initialH: number;
    initialRotation: number;
    centerX: number;
    centerY: number;
  } | null>(null);

  const handleGroupResizeStart = (
    e: React.MouseEvent,
    handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
  ) => {
    if (!effectiveEditMode || selectedPanelIds.length < 2) return;
    e.stopPropagation();
    e.preventDefault();

    const selectedPanels = appState.panels.filter(p => selectedPanelIds.includes(p.panelId));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const initialPanelsState: Record<string, { x: number; y: number; w: number; h: number; type?: string; shapeType?: string }> = {};

    selectedPanels.forEach(p => {
      const idx = panels.findIndex(item => item.panelId === p.panelId);
      const pos = getPanelPos(p, idx);
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.x + pos.w > maxX) maxX = pos.x + pos.w;
      if (pos.y + pos.h > maxY) maxY = pos.y + pos.h;
      initialPanelsState[p.panelId] = { x: pos.x, y: pos.y, w: pos.w, h: pos.h, type: p.type, shapeType: p.shapeType };
    });

    const w = maxX - minX;
    const h = maxY - minY;

    setTransformState({
      type: 'resize',
      handle,
      panelId: '',
      isGroupTransform: true,
      initialGroupBounds: { minX, minY, maxX, maxY, w, h },
      initialPanelsState,
      initialMouseX: e.clientX,
      initialMouseY: e.clientY,
      initialX: minX,
      initialY: minY,
      initialW: w,
      initialH: h,
      initialRotation: 0,
      centerX: minX + w / 2,
      centerY: minY + h / 2
    });
  };

  const handleResizeStart = (
    e: React.MouseEvent,
    panel: Panel,
    handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
  ) => {
    if (!effectiveEditMode) return;
    e.stopPropagation();
    e.preventDefault();

    const idx = panels.findIndex(p => p.panelId === panel.panelId);
    const pos = getPanelPos(panel, idx);

    setTransformState({
      type: 'resize',
      handle,
      panelId: panel.panelId,
      initialMouseX: e.clientX,
      initialMouseY: e.clientY,
      initialX: pos.x,
      initialY: pos.y,
      initialW: pos.w,
      initialH: pos.h,
      initialRotation: panel.rotation || 0,
      centerX: 0,
      centerY: 0
    });
  };

  const handleRotateStart = (e: React.MouseEvent, panel: Panel, parentEl: HTMLElement | null) => {
    if (!effectiveEditMode) return;
    e.stopPropagation();
    e.preventDefault();

    const idx = panels.findIndex(p => p.panelId === panel.panelId);
    const pos = getPanelPos(panel, idx);

    let centerX = 0;
    let centerY = 0;

    if (parentEl) {
      const rect = parentEl.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      centerY = rect.top + rect.height / 2;
    } else if (canvasRef.current) {
      const canvasRect = canvasRef.current.getBoundingClientRect();
      const scrollLeft = canvasRef.current.scrollLeft || 0;
      const scrollTop = canvasRef.current.scrollTop || 0;
      const offsetX = isAutoFit ? autoFitOffset.left : 0;
      const offsetY = isAutoFit ? autoFitOffset.top : 0;
      centerX = canvasRect.left - scrollLeft + offsetX + (pos.x + pos.w / 2) * (effectiveScaleX || 1);
      centerY = canvasRect.top - scrollTop + offsetY + (pos.y + pos.h / 2) * (effectiveScaleY || 1);
    }

    setTransformState({
      type: 'rotate',
      panelId: panel.panelId,
      initialMouseX: e.clientX,
      initialMouseY: e.clientY,
      initialX: pos.x,
      initialY: pos.y,
      initialW: pos.w,
      initialH: pos.h,
      initialRotation: panel.rotation || 0,
      centerX,
      centerY
    });
  };

  useEffect(() => {
    if (!transformState) return;

    const handleMouseMove = (e: MouseEvent) => {
      const {
        type,
        handle,
        panelId,
        isGroupTransform,
        initialGroupBounds,
        initialPanelsState,
        initialMouseX,
        initialMouseY,
        initialX,
        initialY,
        initialW,
        initialH,
        initialRotation,
        centerX,
        centerY
      } = transformState;

      const deltaX = (e.clientX - initialMouseX) / (effectiveScaleX || 1);
      const deltaY = (e.clientY - initialMouseY) / (effectiveScaleY || 1);
      const latest = appStateRef.current;

      if (type === 'resize' && isGroupTransform && initialGroupBounds && initialPanelsState) {
        let newMinX = initialGroupBounds.minX;
        let newMinY = initialGroupBounds.minY;
        let newW = initialGroupBounds.w;
        let newH = initialGroupBounds.h;
        const minSize = 40;

        if (handle?.includes('e')) {
          newW = Math.max(minSize, initialGroupBounds.w + deltaX);
        }
        if (handle?.includes('s')) {
          newH = Math.max(minSize, initialGroupBounds.h + deltaY);
        }
        if (handle?.includes('w')) {
          const potW = Math.max(minSize, initialGroupBounds.w - deltaX);
          newMinX = initialGroupBounds.minX + (initialGroupBounds.w - potW);
          newW = potW;
        }
        if (handle?.includes('n')) {
          const potH = Math.max(minSize, initialGroupBounds.h - deltaY);
          newMinY = initialGroupBounds.minY + (initialGroupBounds.h - potH);
          newH = potH;
        }

        const isCorner = ['nw', 'ne', 'se', 'sw'].includes(handle || '');
        const shouldLockRatio = isCorner && (lockGroupRatio || e.shiftKey);
        if (shouldLockRatio && initialGroupBounds.w > 0 && initialGroupBounds.h > 0) {
          const scaleW = newW / initialGroupBounds.w;
          const scaleH = newH / initialGroupBounds.h;
          const uniformScale = Math.abs(deltaX) >= Math.abs(deltaY) ? scaleW : scaleH;
          newW = Math.max(minSize, initialGroupBounds.w * uniformScale);
          newH = Math.max(minSize, initialGroupBounds.h * uniformScale);

          if (handle?.includes('w')) {
            newMinX = initialGroupBounds.minX + (initialGroupBounds.w - newW);
          }
          if (handle?.includes('n')) {
            newMinY = initialGroupBounds.minY + (initialGroupBounds.h - newH);
          }
        }

        if (gridSnap) {
          newMinX = Math.round(newMinX / 10) * 10;
          newMinY = Math.round(newMinY / 10) * 10;
          newW = Math.round(newW / 10) * 10;
          newH = Math.round(newH / 10) * 10;
        }

        newMinX = Math.max(0, newMinX);
        newMinY = Math.max(0, newMinY);

        const factorX = initialGroupBounds.w > 0 ? (newW / initialGroupBounds.w) : 1;
        const factorY = initialGroupBounds.h > 0 ? (newH / initialGroupBounds.h) : 1;

        const updatedPanels = latest.panels.map(p => {
          if (p.isLocked) return p;
          const init = initialPanelsState[p.panelId];
          if (!init) return p;

          const relX = init.x - initialGroupBounds.minX;
          const relY = init.y - initialGroupBounds.minY;

          let panelX = newMinX + relX * factorX;
          let panelY = newMinY + relY * factorY;
          let panelW = init.w * factorX;
          let panelH = init.h * factorY;

          const isCircular = p.type === 'gauge' || p.displayType === 'gauge' || p.shapeType === 'circle';
          if (isCircular) {
            const circScale = Math.min(factorX, factorY);
            panelW = init.w * circScale;
            panelH = init.h * circScale;
            panelX += (init.w * factorX - panelW) / 2;
            panelY += (init.h * factorY - panelH) / 2;
          }

          if (gridSnap) {
            panelX = Math.round(panelX / 10) * 10;
            panelY = Math.round(panelY / 10) * 10;
            panelW = Math.max(20, Math.round(panelW / 10) * 10);
            panelH = Math.max(20, Math.round(panelH / 10) * 10);
          } else {
            panelX = Math.round(panelX);
            panelY = Math.round(panelY);
            panelW = Math.max(20, Math.round(panelW));
            panelH = Math.max(20, Math.round(panelH));
          }

          return {
            ...p,
            x: Math.max(0, panelX),
            y: Math.max(0, panelY),
            w: panelW,
            h: panelH
          };
        });

        onUpdateAppState({ ...latest, panels: updatedPanels });
        return;
      }

      if (type === 'resize') {
        let newX = initialX;
        let newY = initialY;
        let newW = initialW;
        let newH = initialH;
        const minSize = 20;

        if (initialRotation) {
          // Project world drag delta into element's rotated local frame and preserve opposite anchor
          const rad = (initialRotation * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const localDeltaX = deltaX * cos + deltaY * sin;
          const localDeltaY = -deltaX * sin + deltaY * cos;

          if (handle?.includes('e')) newW = Math.max(minSize, initialW + localDeltaX);
          if (handle?.includes('s')) newH = Math.max(minSize, initialH + localDeltaY);
          if (handle?.includes('w')) newW = Math.max(minSize, initialW - localDeltaX);
          if (handle?.includes('n')) newH = Math.max(minSize, initialH - localDeltaY);

          if (gridSnap) {
            newW = Math.max(minSize, Math.round(newW / 10) * 10);
            newH = Math.max(minSize, Math.round(newH / 10) * 10);
          } else {
            newW = Math.round(newW);
            newH = Math.round(newH);
          }

          const localShiftX = handle?.includes('w') ? (initialW - newW) / 2 : handle?.includes('e') ? (newW - initialW) / 2 : 0;
          const localShiftY = handle?.includes('n') ? (initialH - newH) / 2 : handle?.includes('s') ? (newH - initialH) / 2 : 0;
          const worldCenterShiftX = localShiftX * cos - localShiftY * sin;
          const worldCenterShiftY = localShiftX * sin + localShiftY * cos;

          const newCenterX = initialX + initialW / 2 + worldCenterShiftX;
          const newCenterY = initialY + initialH / 2 + worldCenterShiftY;
          newX = Math.max(0, Math.round(newCenterX - newW / 2));
          newY = Math.max(0, Math.round(newCenterY - newH / 2));
        } else {
          if (handle?.includes('e')) {
            newW = Math.max(minSize, initialW + deltaX);
          }
          if (handle?.includes('s')) {
            newH = Math.max(minSize, initialH + deltaY);
          }
          if (handle?.includes('w')) {
            const potentialW = Math.max(minSize, initialW - deltaX);
            newX = initialX + (initialW - potentialW);
            newW = potentialW;
          }
          if (handle?.includes('n')) {
            const potentialH = Math.max(minSize, initialH - deltaY);
            newY = initialY + (initialH - potentialH);
            newH = potentialH;
          }

          if (gridSnap) {
            newX = Math.round(newX / 10) * 10;
            newY = Math.round(newY / 10) * 10;
            newW = Math.max(minSize, Math.round(newW / 10) * 10);
            newH = Math.max(minSize, Math.round(newH / 10) * 10);
          }

          newX = Math.max(0, newX);
          newY = Math.max(0, newY);
        }

        const updatedPanels = latest.panels.map(p => {
          if (p.panelId === panelId && !p.isLocked) {
            return { ...p, x: newX, y: newY, w: newW, h: newH };
          }
          return p;
        });
        onUpdateAppState({ ...latest, panels: updatedPanels });
      } else if (type === 'rotate') {
        const radians = Math.atan2(e.clientY - centerY, e.clientX - centerX);
        let deg = Math.round((radians * 180) / Math.PI + 90);
        if (deg < 0) deg += 360;

        if (e.shiftKey) {
          deg = Math.round(deg / 15) * 15;
        } else if (gridSnap) {
          deg = Math.round(deg / 5) * 5;
        }

        deg = deg % 360;

        const updatedPanels = latest.panels.map(p => {
          if (p.panelId === panelId && !p.isLocked) {
            return { ...p, rotation: deg };
          }
          return p;
        });
        onUpdateAppState({ ...latest, panels: updatedPanels });
      }
    };

    const handleMouseUp = () => {
      if (transformState) {
        setTransformState(null);
        updateAppStateWithHistory(appStateRef.current);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [transformState, gridSnap, onUpdateAppState, updateAppStateWithHistory, lockGroupRatio, effectiveScaleX, effectiveScaleY]);

  // Alignment Tools (With Respect to Master Reference Element, skipping locked elements)
  const alignSelectedPanels = (
    type: 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom' | 'sameW' | 'sameH' | 'distH' | 'distV'
  ) => {
    if (selectedPanelIds.length < 2) return;
    const latest = appStateRef.current;
    const selectedPanels = latest.panels.filter(p => selectedPanelIds.includes(p.panelId) && !p.isLocked);
    if (selectedPanels.length === 0) return;

    const refMaster = masterPanel || selectedPanels[0];
    const refIdx = panels.findIndex(p => p.panelId === refMaster.panelId);
    const refPos = getPanelPos(refMaster, refIdx);

    let updatedPanels = latest.panels.map(p => {
      if (!selectedPanelIds.includes(p.panelId) || p.isLocked) return p;
      const idx = panels.findIndex(item => item.panelId === p.panelId);
      const pos = getPanelPos(p, idx);

      let newX = pos.x;
      let newY = pos.y;
      let newW = pos.w;
      let newH = pos.h;

      switch (type) {
        case 'left':
          newX = refPos.x;
          break;
        case 'centerH':
          newX = Math.round(refPos.x + refPos.w / 2 - pos.w / 2);
          break;
        case 'right':
          newX = refPos.x + refPos.w - pos.w;
          break;
        case 'top':
          newY = refPos.y;
          break;
        case 'centerV':
          newY = Math.round(refPos.y + refPos.h / 2 - pos.h / 2);
          break;
        case 'bottom':
          newY = refPos.y + refPos.h - pos.h;
          break;
        case 'sameW':
          newW = refPos.w;
          break;
        case 'sameH':
          newH = refPos.h;
          break;
      }

      if (gridSnap) {
        newX = Math.round(newX / 10) * 10;
        newY = Math.round(newY / 10) * 10;
      }

      return {
        ...p,
        x: Math.max(0, newX),
        y: Math.max(0, newY),
        w: Math.max(20, newW),
        h: Math.max(20, newH)
      };
    });

    // Handle Distribute Horizontally or Vertically
    if (type === 'distH' || type === 'distV') {
      const sorted = [...selectedPanels].sort((a, b) =>
        type === 'distH' ? (a.x ?? 0) - (b.x ?? 0) : (a.y ?? 0) - (b.y ?? 0)
      );
      if (sorted.length > 2) {
        const minVal = type === 'distH' ? (sorted[0].x ?? 0) : (sorted[0].y ?? 0);
        const lastIdx = sorted.length - 1;
        const maxVal = type === 'distH' ? (sorted[lastIdx].x ?? 0) : (sorted[lastIdx].y ?? 0);
        const gap = (maxVal - minVal) / lastIdx;

        sorted.forEach((p, index) => {
          const val = Math.round(minVal + gap * index);
          const pIndex = updatedPanels.findIndex(item => item.panelId === p.panelId);
          if (pIndex !== -1) {
            if (type === 'distH') updatedPanels[pIndex].x = val;
            else updatedPanels[pIndex].y = val;
          }
        });
      }
    }

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Grouping & Ungrouping
  const handleGroupSelected = () => {
    if (selectedPanelIds.length < 2) return;
    const newGroupId = `grp_${Date.now()}`;
    const defaultGroupName = `Group Container (${selectedPanelIds.length})`;
    const updatedPanels = appState.panels.map(p => {
      if (selectedPanelIds.includes(p.panelId)) {
        return { ...p, groupId: newGroupId, groupName: defaultGroupName };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appState, panels: updatedPanels });
    setActiveDockTab('config');
  };

  const handleUngroupSelected = () => {
    const updatedPanels = appState.panels.map(p => {
      if (selectedPanelIds.includes(p.panelId)) {
        const { groupId, groupName, ...rest } = p;
        return rest;
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleUngroupSingle = (groupId: string) => {
    const cur = appStateRef.current;
    const updatedPanels = cur.panels.map(p => {
      if (p.groupId === groupId && p.dashboardId === activeDashboardId) {
        const { groupId: gid, groupName, ...rest } = p;
        return rest;
      }
      return p;
    });
    updateAppStateWithHistory({ ...cur, panels: updatedPanels });
  };

  const handleSelectGroup = (groupId: string) => {
    const groupMembers = appStateRef.current.panels.filter(p => p.groupId === groupId && p.dashboardId === activeDashboardId).map(p => p.panelId);
    setSelectedPanelIds(groupMembers);
    if (groupMembers.length > 0) setMasterPanelId(groupMembers[0]);
    setActiveSubPartSelection(null);
    setActiveDockTab('config');
  };

  const handleSelectSubPart = (panelId: string, partId: string) => {
    setSelectedPanelIds([panelId]);
    setMasterPanelId(panelId);
    setActiveSubPartSelection({ panelId, partId });
    setActiveDockTab('config');
  };

  const handleUpdateSvgSubPart = (panelId: string, partId: string, updates: Partial<SvgSubPartConfig>) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        const existingParts = p.svgSubParts || {};
        const currentPart = existingParts[partId] || {};
        return {
          ...p,
          svgSubParts: {
            ...existingParts,
            [partId]: {
              ...currentPart,
              ...updates
            }
          }
        };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleAddDynamicRule = (panelId: string, partId: string | null, ruleType: DynamicPropertyType) => {
    const isLevel = ruleType === 'level_fill';
    const newRule: DynamicBehaviorRule = {
      id: generateUniqueId('dyn'),
      type: ruleType,
      name: ruleType === 'color_shift'
        ? 'Color Shift'
        : ruleType === 'rotation'
          ? 'Rotation Spin'
          : ruleType === 'level_fill'
            ? 'Level Fill'
            : ruleType === 'visibility_blink'
              ? 'Visibility & Hide/Show'
              : ruleType === 'enable_disable'
                ? 'Enable / Disable Write Interlock'
                : ruleType === 'opacity_fade'
                  ? 'Opacity Fade'
                  : 'Motion Path',
      enabled: true,
      dataSourceMode: 'driver',
      driverTagId: '',
      topic: '',
      jsonPath: '',
      tagDataType: isLevel ? 'analog' : 'digital',
      // Digital 2-State Defaults (0 and 1)
      state1Value: '0',
      state2Value: '1',
      state1Visibility: 'hide',
      state2Visibility: 'show',
      state1Interlock: 'disable',
      state2Interlock: 'enable',
      state1Fill: '#334155',
      state1Stroke: '#0f172a',
      state2Fill: '#10b981',
      state2Stroke: '#059669',
      state1Rotate: false,
      state2Rotate: true,
      state1RotationDirection: 'cw',
      state2RotationDirection: 'cw',
      state1Opacity: 0,
      state2Opacity: 1,
      // Analog Defaults
      conditionType: isLevel || ruleType === 'rotation' ? 'always' : 'threshold',
      operator: '>',
      conditionValue: 50,
      actionOnMatch: 'hide',
      actionOnElse: 'show',
      actionOnMatchInterlock: 'disable',
      actionOnElseInterlock: 'enable',
      targetFill: '#ef4444',
      targetStroke: '#f87171',
      rotationMode: 'continuous_spin',
      rotationSpeed: 2,
      rotationDirection: 'cw',
      fillDirection: 'bottom_to_top',
      fillColor: '#10b981',
      fillMin: 0,
      fillMax: 100,
      isBlinking: false,
      blinkSpeed: 'medium',
      targetOpacity: 0.3
    };

    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        if (partId) {
          const parts = p.svgSubParts || {};
          const currentPart = parts[partId] || {};
          const currentDynamics = currentPart.dynamics || [];
          return {
            ...p,
            svgSubParts: {
              ...parts,
              [partId]: {
                ...currentPart,
                dynamics: [...currentDynamics, newRule]
              }
            }
          };
        } else {
          const currentDynamics = p.dynamics || [];
          return {
            ...p,
            dynamics: [...currentDynamics, newRule]
          };
        }
      }
      return p;
    });

    updateAppStateWithHistory({ ...appState, panels: updatedPanels });
    setActiveDockTab('dynamics');
  };

  const handleUpdateDynamicRule = (panelId: string, partId: string | null, ruleId: string, updates: Partial<DynamicBehaviorRule>) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        if (partId) {
          const parts = p.svgSubParts || {};
          const currentPart = parts[partId] || {};
          const currentDynamics = currentPart.dynamics || [];
          return {
            ...p,
            svgSubParts: {
              ...parts,
              [partId]: {
                ...currentPart,
                dynamics: currentDynamics.map(r => r.id === ruleId ? { ...r, ...updates } : r)
              }
            }
          };
        } else {
          const currentDynamics = p.dynamics || [];
          return {
            ...p,
            dynamics: currentDynamics.map(r => r.id === ruleId ? { ...r, ...updates } : r)
          };
        }
      }
      return p;
    });

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleDeleteDynamicRule = (panelId: string, partId: string | null, ruleId: string) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        if (partId) {
          const parts = p.svgSubParts || {};
          const currentPart = parts[partId] || {};
          const currentDynamics = currentPart.dynamics || [];
          return {
            ...p,
            svgSubParts: {
              ...parts,
              [partId]: {
                ...currentPart,
                dynamics: currentDynamics.filter(r => r.id !== ruleId)
              }
            }
          };
        } else {
          const currentDynamics = p.dynamics || [];
          return {
            ...p,
            dynamics: currentDynamics.filter(r => r.id !== ruleId)
          };
        }
      }
      return p;
    });

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleToggleDynamicRule = (panelId: string, partId: string | null, ruleId: string) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        if (partId) {
          const parts = p.svgSubParts || {};
          const currentPart = parts[partId] || {};
          const currentDynamics = currentPart.dynamics || [];
          return {
            ...p,
            svgSubParts: {
              ...parts,
              [partId]: {
                ...currentPart,
                dynamics: currentDynamics.map(r => r.id === ruleId ? { ...r, enabled: !r.enabled } : r)
              }
            }
          };
        } else {
          const currentDynamics = p.dynamics || [];
          return {
            ...p,
            dynamics: currentDynamics.map(r => r.id === ruleId ? { ...r, enabled: !r.enabled } : r)
          };
        }
      }
      return p;
    });

    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleToggleVisibility = (panelId: string) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        return { ...p, isHidden: !p.isHidden };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleToggleLock = (panelId: string) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        return { ...p, isLocked: !p.isLocked };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleToggleGroupVisibility = (groupId: string) => {
    const cur = appStateRef.current;
    const groupPanels = cur.panels.filter(p => p.groupId === groupId && p.dashboardId === activeDashboardId);
    const isAllHidden = groupPanels.every(p => p.isHidden);
    const updatedPanels = cur.panels.map(p => {
      if (p.groupId === groupId && p.dashboardId === activeDashboardId) {
        return { ...p, isHidden: !isAllHidden };
      }
      return p;
    });
    updateAppStateWithHistory({ ...cur, panels: updatedPanels });
  };

  const handleToggleGroupLock = (groupId: string) => {
    const cur = appStateRef.current;
    const groupPanels = cur.panels.filter(p => p.groupId === groupId && p.dashboardId === activeDashboardId);
    const isAllLocked = groupPanels.every(p => p.isLocked);
    const updatedPanels = cur.panels.map(p => {
      if (p.groupId === groupId && p.dashboardId === activeDashboardId) {
        return { ...p, isLocked: !isAllLocked };
      }
      return p;
    });
    updateAppStateWithHistory({ ...cur, panels: updatedPanels });
  };

  const handleRenameGroup = (groupId: string, newName: string) => {
    const cur = appStateRef.current;
    const updatedPanels = cur.panels.map(p => {
      if (p.groupId === groupId && p.dashboardId === activeDashboardId) {
        return { ...p, groupName: newName };
      }
      return p;
    });
    updateAppStateWithHistory({ ...cur, panels: updatedPanels });
  };

  const handleReorderZIndex = (panelId: string, action: 'up' | 'down' | 'top' | 'bottom') => {
    const idx = appState.panels.findIndex(p => p.panelId === panelId);
    if (idx === -1) return;
    const newPanels = [...appState.panels];
    const [target] = newPanels.splice(idx, 1);
    if (action === 'up' && idx < newPanels.length) {
      newPanels.splice(idx + 1, 0, target);
    } else if (action === 'down' && idx > 0) {
      newPanels.splice(idx - 1, 0, target);
    } else if (action === 'top') {
      newPanels.push(target);
    } else if (action === 'bottom') {
      newPanels.unshift(target);
    } else {
      newPanels.splice(idx, 0, target);
    }
    updateAppStateWithHistory({ ...appState, panels: newPanels });
  };

  const handleMovePanelToIndex = (sourcePanelId: string, targetPanelId: string, position: 'before' | 'after') => {
    const sourceIdx = appState.panels.findIndex(p => p.panelId === sourcePanelId);
    const targetIdx = appState.panels.findIndex(p => p.panelId === targetPanelId);
    if (sourceIdx === -1 || targetIdx === -1 || sourceIdx === targetIdx) return;

    const newPanels = [...appState.panels];
    const [moved] = newPanels.splice(sourceIdx, 1);

    const newTargetIdx = newPanels.findIndex(p => p.panelId === targetPanelId);
    const insertIdx = position === 'before' ? newTargetIdx : newTargetIdx + 1;
    newPanels.splice(insertIdx, 0, moved);

    updateAppStateWithHistory({ ...appState, panels: newPanels });
  };

  const handleNestPanelIntoGroup = (panelId: string, targetGroupId: string | null) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        if (!targetGroupId) {
          const { groupId, groupName, ...rest } = p;
          return rest;
        } else {
          const sampleGroupPanel = appState.panels.find(item => item.groupId === targetGroupId);
          return {
            ...p,
            groupId: targetGroupId,
            groupName: sampleGroupPanel?.groupName || 'Group Container'
          };
        }
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  const handleDeleteGroup = (groupId: string) => {
    const cur = appStateRef.current;
    const updatedPanels = cur.panels.filter(p => !(p.groupId === groupId && p.dashboardId === activeDashboardId));
    setSelectedPanelIds(prev => prev.filter(id => !cur.panels.some(p => p.groupId === groupId && p.dashboardId === activeDashboardId && p.panelId === id)));
    updateAppStateWithHistory({ ...cur, panels: updatedPanels });
  };

  const handleUpdatePanelPropSingle = (panelId: string, key: keyof Panel, value: any) => {
    const updatedPanels = appState.panels.map(p => {
      if (p.panelId === panelId) {
        return { ...p, [key]: value };
      }
      return p;
    });
    updateAppStateWithHistory({ ...appStateRef.current, panels: updatedPanels });
  };

  // Duplicate / Clone Selected (deep clone + EditionManager check + remapped group/rule IDs)
  const handleDuplicateSelected = useCallback(() => {
    if (!effectiveEditMode || isClientMode) return;
    if (selectedPanelIds.length === 0) return;
    const latest = appStateRef.current;
    const selectedPanels = latest.panels.filter(p => selectedPanelIds.includes(p.panelId));
    if (selectedPanels.length === 0) return;

    const limitCheck = EditionManager.fromState(latest).CanCreateWidget(latest, selectedPanels.length);
    if (!limitCheck.allowed) {
      store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
      showToast(limitCheck.reason || 'Widget limit reached');
      return;
    }

    const groupIdMap = new Map<string, string>();
    const newPanels: Panel[] = [];
    const newSelectedIds: string[] = [];

    selectedPanels.forEach(p => {
      const cloned = clonePanelWithFreshIds(p, {
        appendCopySuffix: true,
        x: (p.x ?? 20) + 20,
        y: (p.y ?? 20) + 20,
        groupIdMap
      });
      newPanels.push(cloned);
      newSelectedIds.push(cloned.panelId);
    });

    updateAppStateWithHistory({ ...latest, panels: [...latest.panels, ...newPanels] });
    setSelectedPanelIds(newSelectedIds);
    setMasterPanelId(newSelectedIds[0] || null);
    showToast(`Duplicated ${newPanels.length} element(s)`);
  }, [effectiveEditMode, isClientMode, selectedPanelIds, updateAppStateWithHistory, showToast, store]);

  useEffect(() => {
    handleDuplicateSelectedRef.current = handleDuplicateSelected;
  }, [handleDuplicateSelected]);

  // Delete Selected (respects isLocked)
  const handleDeleteSelected = () => {
    if (!effectiveEditMode || isClientMode) return;
    if (selectedPanelIds.length === 0) return;
    const latest = appStateRef.current;
    const unlockedIds = new Set(latest.panels.filter(p => selectedPanelIds.includes(p.panelId) && !p.isLocked).map(p => p.panelId));
    if (unlockedIds.size === 0) {
      showToast('Selected element(s) are locked');
      return;
    }
    const updatedPanels = latest.panels.filter(p => !unlockedIds.has(p.panelId));
    updateAppStateWithHistory({ ...latest, panels: updatedPanels });
    setSelectedPanelIds([]);
    setMasterPanelId(null);
    setSelectedNodeInfo(null);
    showToast(`Deleted ${unlockedIds.size} element(s)`);
  };



  // Insert Symbol Factory 3.0 Industrial Equipment (SVG or PNG)
  const handleSelectIndustrialSymbol = async (
    symbol: IndustrialSymbolItem,
    format: 'svg' | 'png',
    bindingConfig?: { dataSourceMode?: 'driver' | 'mqtt'; driverTagId?: string; topic?: string }
  ) => {
    const latest = appStateRef.current;
    const limitCheck = EditionManager.fromState(latest).CanCreateWidget(latest, 1);
    if (!limitCheck.allowed) {
      store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
      showToast(limitCheck.reason || 'Widget limit reached');
      return;
    }
    const dashObj = latest.dashboards.find(d => d.dashboardId === activeDashboardId);
    const activeConnId = dashObj?.connectionId || latest.connections?.[0]?.connectionId || '';
    const newId = generateUniqueId('p_sym');

    let imageUrl = `data:image/svg+xml;utf8,${encodeURIComponent(symbol.svgContent)}`;
    let renderAsPng = false;
    if (format === 'png') {
      try {
        imageUrl = await convertSvgToPngDataUrl(symbol.svgContent, symbol.defaultW * 2, symbol.defaultH * 2);
        renderAsPng = true;
      } catch (err) {
        console.warn('PNG conversion fallback to SVG:', err);
      }
    }

    // Determine default symbol state display mode based on category / id
    let defaultAnimType: 'digital_on_off' | 'analog_level' | 'analog_valve_angle' | 'motor_rotation' | 'none' = 'none';
    if (!renderAsPng) {
      if (symbol.category === 'tanks' || symbol.category === 'silos') {
        defaultAnimType = 'analog_level';
      } else if (symbol.id === 'valve_control') {
        defaultAnimType = 'analog_valve_angle';
      } else if (symbol.category === 'valves') {
        defaultAnimType = 'digital_on_off';
      }
    }

    const dataSourceMode = bindingConfig?.dataSourceMode || 'driver';
    const driverTagId = bindingConfig?.driverTagId || `TAG_${symbol.id.toUpperCase()}`;
    const topic = bindingConfig?.topic || `scada/${symbol.category}/${symbol.id}`;

    const newSymbolPanel: Panel = {
      panelId: newId,
      dashboardId: activeDashboardId,
      connectionId: activeConnId,
      panelName: symbol.name,
      type: PanelType.IMAGE,
      topic: topic,
      dataSourceMode: dataSourceMode,
      driverTagId: driverTagId,
      symbolId: renderAsPng ? undefined : symbol.id,
      symbolCategory: symbol.category,
      symbolAnimType: renderAsPng ? undefined : defaultAnimType,
      payloadMin: 0,
      payloadMax: 100,
      lowThreshold: 20,
      highThreshold: 80,
      payloadOn: '1',
      payloadOff: '0',
      enableLowAlarm: true,
      enableHighAlarm: true,
      firstColor: '#f59e0b',   // Low Alarm Amber
      secondColor: '#10b981',  // Normal Emerald Green
      thirdColor: '#f43f5e',   // High Alarm Rose Red
      iconColorOn: '#10b981',
      iconColorOff: '#ef4444',
      imageUrl: imageUrl,
      staticText: renderAsPng ? undefined : symbol.svgContent,
      x: 160,
      y: 120,
      w: symbol.defaultW,
      h: symbol.defaultH,
      borderColor: 'transparent',
      borderWidth: 0,
      borderRadius: 0,
      imageFit: 'contain',
      opacity: 1
    };

    const cur = appStateRef.current;
    updateAppStateWithHistory({
      ...cur,
      panels: [...cur.panels, newSymbolPanel]
    });
    setSelectedPanelIds([newId]);
    setMasterPanelId(newId);
    setIsSymbolLibraryOpen(false);
    showToast(`Added ${symbol.name} (${format.toUpperCase()})`, 2500);
  };

  // Import Media Files (JPG, JPEG, PNG, GIF, SVG) to Canvas (reads fresh appStateRef & records history)
  const handleMediaImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const fileList = Array.from(files);
    let loadedCount = 0;
    const importedPanels: Panel[] = [];
    const newIds: string[] = [];
    const latestInit = appStateRef.current;
    const dashObj = latestInit.dashboards.find(d => d.dashboardId === activeDashboardId);
    const activeConnId = dashObj?.connectionId || latestInit.connections?.[0]?.connectionId || '';

    fileList.forEach((file: File, index) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const dataUrl = ev.target?.result as string;
        loadedCount++;
        if (dataUrl) {
          const newId = generateUniqueId('p_img');
          const cleanName = file.name.replace(/\.[^/.]+$/, "");
          const mediaPanel: Panel = {
            panelId: newId,
            dashboardId: activeDashboardId,
            connectionId: activeConnId,
            panelName: cleanName || 'Media Asset',
            type: PanelType.IMAGE,
            topic: `static/media`,
            imageUrl: dataUrl,
            staticText: dataUrl,
            x: 80 + index * 20,
            y: 80 + index * 20,
            w: 220,
            h: 160,
            bgColor: 'transparent',
            borderColor: 'transparent',
            borderWidth: 0,
            borderRadius: 0,
            imageFit: 'contain',
            opacity: 1
          };
          importedPanels.push(mediaPanel);
          newIds.push(newId);
        }

        if (loadedCount === fileList.length && importedPanels.length > 0) {
          const cur = appStateRef.current;
          const limitCheck = EditionManager.fromState(cur).CanCreateWidget(cur, importedPanels.length);
          if (!limitCheck.allowed) {
            store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
            showToast(limitCheck.reason || 'Widget limit reached');
            return;
          }
          updateAppStateWithHistory({
            ...cur,
            panels: [...cur.panels, ...importedPanels]
          });
          setSelectedPanelIds(newIds);
          setMasterPanelId(newIds[0] || null);
        }
      };
      reader.readAsDataURL(file);
    });

    e.target.value = '';
  };

  // Right-Click Context Menu Trigger
  const handleContextMenu = (e: React.MouseEvent, panelId?: string) => {
    e.preventDefault();
    e.stopPropagation();

    // STRICT: In Client Mode or in Live RUN mode (when not in effectiveEditMode),
    // right-click must NEVER open the options context menu.
    if (isClientMode || !effectiveEditMode) {
      if (contextMenu.isOpen) {
        setContextMenu({ isOpen: false, x: 0, y: 0 });
      }
      return;
    }

    if (panelId && !selectedPanelIds.includes(panelId)) {
      setSelectedPanelIds([panelId]);
      setMasterPanelId(panelId);
    }

    const rect = canvasRef.current?.getBoundingClientRect();
    const relX = rect ? e.clientX - rect.left : e.clientX;
    const relY = rect ? e.clientY - rect.top : e.clientY;

    const { x: rawCanvasX, y: rawCanvasY } = getCanvasCoords(e.clientX, e.clientY);
    const canvasX = Math.round(rawCanvasX);
    const canvasY = Math.round(rawCanvasY);

    setContextMenu({
      isOpen: true,
      x: Math.min(relX, (rect?.width || 800) - 240),
      y: Math.min(relY, (rect?.height || 600) - 340),
      canvasX,
      canvasY,
      panelId
    });
  };

  // Handle Publish / Setpoint click
  const handlePanelInteract = (panel: Panel) => {
    // Strictly block runtime clicks/navigation while in Design/Edit mode
    if (effectiveEditMode) return;

    // Block interaction on 10+ widgets in Community Mode
    if (isCommunityMode && panels.findIndex(p => p.panelId === panel.panelId) >= 10) {
      store.setCommunityLimitNotice?.("Community Edition Limit: Active HMI is limited to 10 active widgets. Widgets beyond the 10th are disabled. Upgrade to Engineering Studio for unlimited widgets.");
      return;
    }

    if (panel.type === PanelType.SCREEN_JUMP && panel.targetScreenId) {
      if (onSelectDashboard) {
        onSelectDashboard(panel.targetScreenId);
      }
      return;
    }

    if (panel.type === PanelType.FLEET_CLIENT_CARD && panel.targetDashboardId) {
      if (onSelectDashboard) {
        onSelectDashboard(panel.targetDashboardId);
      }
      return;
    }

    const dynEval = evaluatePanelDynamics(panel, latestValues, appState.panels);
    if (dynEval.interlock?.isDisabled) {
      return;
    }

    if (panel.type === PanelType.TEXT_INPUT) {
      // Direct inline editing on element, no keypad modal popup
      return;
    }

    if (panel.type === PanelType.SWITCH) {
      const now = Date.now();
      if (now - (lastToggleClickTimeRef.current[panel.panelId] || 0) < 400) return;
      lastToggleClickTimeRef.current[panel.panelId] = now;

      const liveData = latestValues[panel.panelId] || (panel.driverTagId ? latestValues[panel.driverTagId] : undefined) || (panel.topic ? latestValues[panel.topic] : undefined);
      const currentVal = liveData?.val;
      const onVal = panel.payloadOn ?? '1';
      const offVal = panel.payloadOff ?? '0';
      const hasExplicitOn = panel.payloadOn !== undefined && panel.payloadOn !== '';
      const isCurrentlyOn = hasExplicitOn
        ? String(currentVal) === String(onVal)
        : (currentVal === true || String(currentVal) === '1' || String(currentVal).toLowerCase() === 'true');
      const newPayload = isCurrentlyOn ? offVal : onVal;

      const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim() || panel.panelId;
      if (onPublish && targetTopic) {
        publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(newPayload, panel));
      }
      return;
    }

    if (panel.type === PanelType.BUTTON) {
      const act = panel.buttonAction || (panel.buttonPayload === 'TOGGLE' ? 'toggle' : 'momentary');
      const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
      if (!onPublish || !targetTopic) return;

      const onVal = panel.payloadOn !== undefined && panel.payloadOn !== '' ? panel.payloadOn : (panel.buttonPayload ?? '1');
      const offVal = panel.payloadOff !== undefined && panel.payloadOff !== '' ? panel.payloadOff : '0';

      if (act === 'toggle') {
        const now = Date.now();
        if (now - (lastToggleClickTimeRef.current[panel.panelId] || 0) < 400) return;
        lastToggleClickTimeRef.current[panel.panelId] = now;

        const liveData = latestValues[panel.panelId] || (panel.driverTagId ? latestValues[panel.driverTagId] : undefined) || (panel.topic ? latestValues[panel.topic] : undefined);
        const currentVal = liveData?.val;
        const isCurrentlyOn = String(currentVal) === String(onVal);
        const nextPayload = isCurrentlyOn ? offVal : onVal;
        publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(nextPayload, panel));
      } else if (act === 'set_bit') {
        publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(onVal, panel));
      } else if (act === 'reset_bit') {
        publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(offVal, panel));
      }
      return;
    }
  };

  const handleConfirmKeypad = (newVal: number) => {
    if (!keypadConfig.panel) return;
    const panel = keypadConfig.panel;
    const dynEval = evaluatePanelDynamics(panel, latestValues, panels);
    if (dynEval.interlock?.isDisabled) {
      setKeypadConfig({ isOpen: false });
      return;
    }
    const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
    if (onPublish && targetTopic) {
      const formatted = formatPublishPayload(newVal, panel);
      onPublish(targetTopic, formatted);
    }
  };

  // Quick preset HMI templates
  const handleLoadPresetTemplate = (presetId: string) => {
    const dashId = activeDashboardId;
    const connId = activeDashboard.connectionId || (appState.connections[0]?.connectionId || '');
    const ts = Date.now();

    if (presetId === 'water_air_sample' || presetId === 'daman_hatchery') {
      const editionMgr = EditionManager.fromState(appState);
      const isCommunity = editionMgr.IsCommunity();
      const { dashboards, panels } = getSampleProject(connId, undefined, undefined, isCommunity);
      onUpdateAppState({
        ...appState,
        dashboards: isCommunity ? dashboards : [...appState.dashboards.filter(d => !d.dashboardId.includes('water') && !d.dashboardId.includes('air') && !d.dashboardId.includes('daman') && d.dashboardName !== 'Main Dashboard'), ...dashboards],
        panels: isCommunity ? panels : [...appState.panels.filter(p => !p.dashboardId.includes('water') && !p.dashboardId.includes('air') && !p.dashboardId.includes('daman')), ...panels]
      });
      if (onSelectDashboard && dashboards.length > 0) {
        onSelectDashboard(dashboards[0].dashboardId);
      }
      return;
    }

    let newPanels: Panel[] = [];

    switch (presetId) {
      case 'smarthome':
        newPanels = [
          {
            panelId: `p_hdr_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'Header Banner',
            type: PanelType.STATIC_TEXT,
            topic: 'static/title',
            staticText: 'SMART HOME & HVAC CONTROLS',
            fontSize: '20',
            textColor: '#f59e0b',
            bgColor: '#0f172a',
            borderColor: '#f59e0b',
            borderWidth: 2,
            borderRadius: 12,
            textAlign: 'center',
            x: 20, y: 20, w: 680, h: 50
          },
          {
            panelId: `p_sp_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'AC TARGET TEMP SETPOINT',
            type: PanelType.TEXT_INPUT,
            topic: 'home/ac/setpoint',
            payloadMin: 16,
            payloadMax: 30,
            unit: '°C',
            bgColor: '#020617',
            textColor: '#38bdf8',
            borderColor: '#38bdf8',
            fontSize: '18',
            x: 20, y: 85, w: 220, h: 65
          },
          {
            panelId: `p_fan_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'LIVING ROOM FAN',
            type: PanelType.LED,
            topic: 'home/fan/status',
            payloadOn: '1',
            iconOn: 'fa-fan',
            iconColorOn: '#10b981',
            rotateOn: true,
            x: 250, y: 85, w: 150, h: 65
          },
          {
            panelId: `p_switch_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'AMBIENT LIGHT',
            type: PanelType.SWITCH,
            topic: 'home/lights/living',
            payloadOn: '1',
            payloadOff: '0',
            payloadOnText: 'STATE: ON',
            payloadOffText: 'STATE: OFF',
            x: 410, y: 85, w: 150, h: 65
          },
          {
            panelId: `p_btn_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'ALL LIGHTS OFF',
            type: PanelType.BUTTON,
            topic: 'home/lights/all_off',
            buttonPayload: 'OFF',
            bgColor: '#334155',
            textColor: '#ffffff',
            x: 570, y: 85, w: 130, h: 65
          },
          {
            panelId: `p_scene_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'LIGHTING SCENE',
            type: PanelType.COMBO_BOX,
            topic: 'home/lights/scene',
            options: ['WARM WHITE', 'COOL DAYLIGHT', 'EVENING MOOD', 'NIGHT READING'],
            x: 20, y: 160, w: 220, h: 65
          },
          {
            panelId: `p_radio_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'HVAC MODE',
            type: PanelType.RADIO_BUTTONS,
            topic: 'home/ac/mode',
            options: ['AUTO', 'COOL', 'HEAT', 'ECO'],
            x: 250, y: 160, w: 280, h: 65
          }
        ];
        break;
      case 'hvac':
        newPanels = [
          {
            panelId: `p_hvac_hdr_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'HVAC Header',
            type: PanelType.STATIC_TEXT,
            topic: 'static/hvac',
            staticText: 'COMMERCIAL AIR HANDLING UNIT (AHU-1)',
            fontSize: '18',
            textColor: '#38bdf8',
            bgColor: '#0f172a',
            borderColor: '#38bdf8',
            borderWidth: 2,
            borderRadius: 10,
            x: 20, y: 20, w: 680, h: 50
          },
          {
            panelId: `p_hvac_fan_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'SUPPLY BLOWER FAN',
            type: PanelType.LED,
            topic: 'hvac/fan/status',
            payloadOn: 'RUN',
            iconOn: 'fa-fan',
            iconColorOn: '#06b6d4',
            rotateOn: true,
            x: 20, y: 85, w: 160, h: 65
          },
          {
            panelId: `p_hvac_press_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'DUCT STATIC PRESSURE',
            type: PanelType.GAUGE,
            topic: 'hvac/duct/pressure',
            unit: 'Pa',
            payloadMin: 0,
            payloadMax: 500,
            x: 190, y: 85, w: 220, h: 65
          },
          {
            panelId: `p_hvac_sp_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'SUPPLY AIR TEMP SETPOINT',
            type: PanelType.TEXT_INPUT,
            topic: 'hvac/temp/setpoint',
            payloadMin: 18,
            payloadMax: 26,
            unit: '°C',
            fontSize: '18',
            x: 420, y: 85, w: 280, h: 65
          },
          {
            panelId: `p_hvac_damper_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'AIR DAMPER POSITION',
            type: PanelType.COMBO_BOX,
            topic: 'hvac/damper/pos',
            options: ['CLOSED (0%)', '25% OPEN', '50% OPEN', '100% FULL'],
            x: 20, y: 160, w: 310, h: 65
          },
          {
            panelId: `p_hvac_mode_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'AHU OPERATIONAL MODE',
            type: PanelType.MULTI_STATE,
            topic: 'hvac/ahu/mode',
            options: ['OFF', 'ECONO', 'BOOST'],
            x: 340, y: 160, w: 180, h: 65
          }
        ];
        break;
      default:
        // Default simple controls
        newPanels = [
          {
            panelId: `p_def_1_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'SYSTEM TITLE',
            type: PanelType.STATIC_TEXT,
            topic: 'static/title',
            staticText: 'INDUSTRIAL SCADA CONTROL CANVAS',
            fontSize: '18',
            textColor: '#f59e0b',
            bgColor: '#0f172a',
            borderColor: '#f59e0b',
            borderWidth: 2,
            borderRadius: 10,
            x: 20, y: 20, w: 500, h: 50
          },
          {
            panelId: `p_def_2_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'SYSTEM SETPOINT',
            type: PanelType.TEXT_INPUT,
            topic: 'scada/setpoint',
            payloadMin: 0,
            payloadMax: 100,
            unit: '%',
            fontSize: '18',
            x: 20, y: 85, w: 200, h: 65
          },
          {
            panelId: `p_def_3_${ts}`,
            dashboardId: dashId,
            connectionId: connId,
            panelName: 'MAIN PUMP STATUS',
            type: PanelType.LED,
            topic: 'scada/pump/status',
            payloadOn: '1',
            iconOn: 'fa-gears',
            iconColorOn: '#10b981',
            rotateOn: true,
            x: 230, y: 85, w: 160, h: 65
          }
        ];
    }

    if (newPanels.length > 0) {
      updateAppStateWithHistory({ ...appStateRef.current, panels: [...appStateRef.current.panels, ...newPanels] });
    }
  };

  const hasGroupedSelected = selectedPanelIds.some(id => {
    const p = panels.find(item => item.panelId === id);
    return !!p?.groupId;
  });

  return (
    <div className="flex flex-col h-full bg-[#030712] text-slate-100 select-none overflow-hidden relative">

      {/* Web HMI Canvas Top Navigation Bar (Hidden in Fullscreen mode or Live RUN mode to allow full canvas workspace) */}
      {/* Web HMI Canvas Main Studio Toolbar */}
      {!isFullscreen && effectiveEditMode && (
        <div
          onWheel={(e) => {
            if (isMobile && e.deltaY !== 0) {
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }}
          className={`bg-slate-900/95 border-b border-slate-800 px-2 sm:px-3 py-1.5 flex items-center justify-between gap-1.5 shrink-0 z-20 backdrop-blur-md min-h-[38px] w-full max-w-full ${isDesktop
            ? 'flex-wrap overflow-visible'
            : 'overflow-x-auto custom-horizontal-scrollbar touch-scroll overscroll-x-contain'
            }`}
        >
          {/* HMI Canvas Element Controls */}
          <div className={`flex items-center gap-1 sm:gap-1.5 ${isDesktop ? 'flex-wrap' : 'shrink-0 whitespace-nowrap'}`}>
            {effectiveEditMode && (
              <>
                {/* Mobile Tools Collapse Toggle Button */}
                <button
                  type="button"
                  onClick={() => setIsMobileToolsCollapsed(prev => !prev)}
                  className={`p-1.5 rounded-lg border text-xs font-bold transition-all sm:hidden cursor-pointer shrink-0 ${isMobileToolsCollapsed
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  title={isMobileToolsCollapsed ? "Show All Editing Tools" : "Hide Editing Tools (Max Canvas Area)"}
                >
                  <i className={`fas ${isMobileToolsCollapsed ? 'fa-screwdriver-wrench' : 'fa-chevron-up'}`}></i>
                </button>

                {!isMobileToolsCollapsed && (
                  <>
                    <button
                      type="button"
                      onClick={onOpenAddPanel}
                      title="Open Element Library (+ Add Element)"
                      aria-label="Add Element"
                      className="px-2 sm:px-2.5 py-1 bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs uppercase tracking-wider rounded-xl shadow transition-all flex items-center space-x-1 cursor-pointer shrink-0 active:scale-95"
                    >
                      <i className="fas fa-plus text-xs"></i>
                      <span>Add Element</span>
                    </button>

                    {/* Undo & Redo Controls with Shortcut Support */}
                    <div className="flex items-center space-x-0.5 bg-slate-950 p-0.5 rounded-xl border border-slate-800 shrink-0">
                      <button
                        type="button"
                        onClick={handleUndo}
                        disabled={!canUndo}
                        className={`px-1.5 sm:px-2 py-1 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer ${canUndo
                          ? 'bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-sky-200 border border-slate-700 shadow-sm'
                          : 'opacity-40 cursor-not-allowed text-slate-500'
                          }`}
                        title="Undo Canvas Action (Ctrl+Z)"
                      >
                        <i className="fas fa-undo text-xs"></i>
                        <span className="hidden lg:inline">Undo</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleRedo}
                        disabled={!canRedo}
                        className={`px-1.5 sm:px-2 py-1 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer ${canRedo
                          ? 'bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-sky-200 border border-slate-700 shadow-sm'
                          : 'opacity-40 cursor-not-allowed text-slate-500'
                          }`}
                        title="Redo Canvas Action (Ctrl+Y)"
                      >
                        <i className="fas fa-redo text-xs"></i>
                        <span className="hidden lg:inline">Redo</span>
                      </button>
                    </div>

                    {/* Quick Add Geometrical / Vector Shape Dropdown */}
                    <div className="flex items-center space-x-1 bg-slate-950 px-1.5 py-1 rounded-xl border border-slate-800 shrink-0">
                      <i className="fas fa-shapes text-xs text-amber-400"></i>
                      <select
                        defaultValue=""
                        title="Quick Add Geometrical / Vector Shape"
                        aria-label="Add Shape"
                        onChange={(e) => {
                          if (e.target.value) {
                            handleAddVectorShape(e.target.value);
                            e.target.value = '';
                          }
                        }}
                        className="bg-transparent text-xs font-bold text-amber-300 outline-none cursor-pointer max-w-[100px] sm:max-w-[125px]"
                      >
                        <option value="" disabled className="bg-slate-900 text-slate-400">+ Add Shape...</option>
                        {SHAPE_LIST.map(shape => (
                          <option key={shape.id} value={shape.id} className="bg-slate-900 text-white">{shape.label}</option>
                        ))}
                      </select>
                    </div>

                    {/* TASC Symbol Library Button */}
                    <button
                      type="button"
                      onClick={() => setIsSymbolLibraryOpen(true)}
                      className="px-2 sm:px-2.5 py-1 bg-gradient-to-r from-sky-500/20 via-indigo-500/20 to-purple-500/20 hover:from-sky-500/30 text-sky-300 hover:text-white border border-sky-500/40 hover:border-sky-400 rounded-xl text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 shadow-md active:scale-95"
                      title="Open TASC Symbol Library (Valves, Tanks, Motors, Agitators, Silos, Pumps, Heat Exchangers, Sensors)"
                    >
                      <i className="fas fa-industry text-xs text-sky-400"></i>
                      <span className="hidden 2xl:inline">Symbol Library</span>
                      <span className="bg-sky-500/30 text-sky-200 text-[9px] font-extrabold px-1 py-0.2 rounded-md border border-sky-400/30">Symbols</span>
                    </button>

                    {/* AI Screen Builder (Text-to-Canvas) */}
                    <button
                      type="button"
                      onClick={() => setIsAiBuilderModalOpen(true)}
                      className="px-2 sm:px-2.5 py-1 bg-gradient-to-r from-purple-500/20 via-pink-500/20 to-indigo-500/20 hover:from-purple-500/30 text-purple-300 hover:text-white border border-purple-500/40 hover:border-purple-400 rounded-xl text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 shadow-md active:scale-95"
                      title="AI Rapid Screen Builder - Generate multi-element HMI layouts from plain text"
                    >
                      <i className="fas fa-wand-magic-sparkles text-xs text-purple-400"></i>
                      <span className="hidden 2xl:inline">AI Builder</span>
                      <span className="bg-purple-500/30 text-purple-200 text-[9px] font-extrabold px-1 py-0.2 rounded-md border border-purple-400/30">AI</span>
                    </button>

                    {/* Left Studio Dock (Explorer / Config) Toggle Button */}
                    <button
                      type="button"
                      onClick={() => setIsLeftDockOpen(prev => !prev)}
                      className={`px-2 sm:px-2.5 py-1 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shrink-0 border shadow-md active:scale-95 ${isLeftDockOpen
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/50'
                        : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border-slate-700'
                        }`}
                      title="Toggle Left Studio Dock (Scene Explorer & Config Inspector - Alt+E)"
                    >
                      <i className={`fas ${isLeftDockOpen ? 'fa-table-columns' : 'fa-folder-tree'} text-xs ${isLeftDockOpen ? 'text-sky-400' : 'text-slate-400'}`}></i>
                      <span>Studio Dock</span>
                      <span className="text-[9px] font-mono bg-slate-950/80 px-1 py-0.2 rounded border border-slate-800 text-slate-400">
                        {activeDockTab === 'explorer' ? 'Tree' : activeDockTab === 'dynamics' ? 'Dynamics' : 'Config'}
                      </span>
                    </button>

                    {/* Dashboard Find & Replace Button (Ctrl+F / Ctrl+H) */}
                    <button
                      type="button"
                      onClick={() => {
                        setFindReplaceMode('find');
                        setIsFindReplaceOpen(true);
                      }}
                      className="px-2 sm:px-2.5 py-1 bg-gradient-to-r from-amber-500/20 via-orange-500/20 to-amber-600/20 hover:from-amber-500/30 text-amber-300 hover:text-white border border-amber-500/40 hover:border-amber-400 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shrink-0 shadow-md active:scale-95"
                      title="Find & Replace across Dashboard text, tags, and topics (Ctrl+F / Ctrl+H)"
                    >
                      <i className="fas fa-magnifying-glass text-xs text-amber-400"></i>
                      <span className="hidden xl:inline">Find / Replace</span>
                      <span className="bg-amber-500/30 text-amber-200 text-[9px] font-extrabold px-1 py-0.2 rounded-md border border-amber-400/30">F/R</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>

          {/* Right Toolbar Controls */}
          <div className={`flex items-center gap-1 sm:gap-1.5 ${isDesktop ? 'flex-wrap' : 'shrink-0 whitespace-nowrap'}`}>

            {effectiveEditMode && !isMobileToolsCollapsed && (
              <>
                {/* Screen Background Color Swatch Picker */}
                <div className="flex items-center space-x-1 bg-slate-950 px-1.5 py-1 rounded-xl border border-slate-800 shrink-0" title="Screen Background Color">
                  <i className="fas fa-palette text-xs text-sky-400"></i>
                  <span className="text-[10px] text-slate-400 font-bold hidden 2xl:inline">Canvas BG:</span>
                  <input
                    type="color"
                    value={screenBgColor}
                    onChange={(e) => updateCanvasBgColor(e.target.value)}
                    className="w-3.5 h-3.5 bg-transparent cursor-pointer rounded border-0 outline-none overflow-hidden"
                  />
                </div>

                {/* Media Import Button */}
                <label className="px-2 py-1 bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 border border-purple-500/40 hover:border-purple-400 rounded-xl text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 shadow-sm" title="Import Image, Animated GIF or SVG Graphic to Canvas">
                  <i className="fas fa-file-image text-xs text-purple-400"></i>
                  <span className="hidden xl:inline">Media</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.gif,.svg,image/jpeg,image/png,image/gif,image/svg+xml"
                    multiple
                    onChange={handleMediaImport}
                    className="hidden"
                  />
                </label>

                {/* Quick HMI Preset Template Dropdown */}
                {panels.length === 0 && (
                  <select
                    title="Load Quick Demo HMI Template"
                    aria-label="Load Template"
                    onChange={(e) => {
                      if (e.target.value) {
                        handleLoadPresetTemplate(e.target.value);
                      }
                    }}
                    defaultValue=""
                    className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-xl text-xs font-bold transition-all outline-none cursor-pointer shrink-0"
                  >
                    <option value="" disabled className="bg-slate-900 text-slate-400">
                      Load Template...
                    </option>
                    {DEMO_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id} className="bg-slate-900 text-white font-medium">
                        {preset.title}
                      </option>
                    ))}
                  </select>
                )}

                {/* Grid Snap Toggle */}
                <button
                  type="button"
                  onClick={() => setGridSnap(!gridSnap)}
                  className={`px-1.5 sm:px-2 py-1 rounded-xl border text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 ${gridSnap
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  title="Snap to 10px Grid"
                >
                  <i className="fas fa-border-top-left text-xs"></i>
                  <span className="hidden 2xl:inline">Snap 10px</span>
                </button>

                {/* Pan / Move Canvas Tool Button */}
                <button
                  type="button"
                  onClick={() => setIsPanMode(!isPanMode)}
                  className={`px-1.5 sm:px-2 py-1 rounded-xl border text-xs font-bold flex items-center space-x-1 transition-all cursor-pointer shrink-0 ${isPanMode || isSpacePressed
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                    : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-800'
                    }`}
                  title="Pan / Move Canvas (Click Hand tool, Hold Spacebar, or Middle-click / Drag)"
                >
                  <i className={`fas fa-hand text-xs ${isPanMode || isSpacePressed ? 'text-amber-400' : 'text-slate-400'}`}></i>
                  <span className="hidden 2xl:inline">Pan</span>
                </button>

                {/* Zoom Level Controls (0.5x to 2.0x) */}
                <div className="flex items-center space-x-0.5 bg-slate-950 px-1 py-0.5 rounded-xl border border-slate-800 shrink-0" title="Canvas Zoom Level">
                  <button
                    type="button"
                    onClick={() => handleUpdateZoom(zoomLevel - 0.1, false)}
                    disabled={zoomLevel <= 0.5}
                    className="w-4 h-4 flex items-center justify-center rounded bg-slate-900 hover:bg-slate-800 text-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-[9px] cursor-pointer"
                    title="Zoom Out (-10%)"
                  >
                    <i className="fas fa-minus"></i>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateZoom(1.0, true)}
                    className="text-[11px] font-mono font-bold text-sky-300 hover:text-white cursor-pointer px-0.5 min-w-[32px] text-center"
                    title="Click to Reset Zoom to 100%"
                  >
                    {Math.round(zoomLevel * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateZoom(zoomLevel + 0.1, false)}
                    disabled={zoomLevel >= 2.0}
                    className="w-4 h-4 flex items-center justify-center rounded bg-slate-900 hover:bg-slate-800 text-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-colors text-[9px] cursor-pointer"
                    title="Zoom In (+10%)"
                  >
                    <i className="fas fa-plus"></i>
                  </button>
                </div>

                {/* Canvas Target Resolution Selector (SCADA Display Frame) */}
                <div className="flex items-center space-x-1 bg-slate-950 px-1.5 py-1 rounded-xl border border-slate-800 shrink-0" title="Target Canvas Resolution (Design Frame for Industrial HMI Display)">
                  <i className="fas fa-desktop text-xs text-sky-400"></i>
                  <select
                    value={targetResolution}
                    onChange={(e) => handleSetTargetResolution(e.target.value)}
                    className="bg-transparent text-xs font-bold text-sky-300 outline-none cursor-pointer max-w-[110px] sm:max-w-[140px]"
                  >
                    {CANVAS_RESOLUTION_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id} className="bg-slate-900 text-white font-medium">
                        {preset.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* SCADA Canvas Fit Mode: Fill 100% (Zero-Waste Stretch) vs Uniform Fit */}
                <div className="flex items-center space-x-0.5 bg-slate-950 p-0.5 rounded-xl border border-slate-800 shrink-0" title="SCADA Fit Mode: Fill 100% utilizes every pixel with zero dead space; Uniform preserves aspect ratio">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isAutoFit) setIsAutoFit(true);
                      updateDashboardCanvasSettings({ canvasFitMode: 'stretch', isAutoFit: true });
                    }}
                    className={`px-1.5 py-0.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer ${isAutoFit && canvasFitMode === 'stretch'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                      }`}
                    title="Fill 100% (Stretch to full screen — Zero dead space!)"
                  >
                    <i className="fas fa-up-right-and-down-left-from-center text-[10px] text-emerald-400"></i>
                    <span>Fill 100%</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (!isAutoFit) setIsAutoFit(true);
                      updateDashboardCanvasSettings({ canvasFitMode: 'uniform', isAutoFit: true });
                    }}
                    className={`px-1.5 py-0.5 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer ${isAutoFit && canvasFitMode === 'uniform'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                      }`}
                    title="Uniform Fit (Preserve Aspect Ratio)"
                  >
                    <i className="fas fa-expand text-[10px] text-sky-400"></i>
                    <span>Fit</span>
                  </button>
                </div>

                {/* Alignment Mode (Top Flush is Industrial SCADA Standard) */}
                <button
                  type="button"
                  onClick={() => {
                    const nextAlign: CanvasAlignMode = canvasAlign === 'top' ? 'center' : 'top';
                    updateDashboardCanvasSettings({ canvasAlign: nextAlign });
                  }}
                  className={`px-1.5 py-1 rounded-xl text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 border ${canvasAlign === 'top'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm'
                    : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  title={canvasAlign === 'top' ? "Top-Aligned (Flush to top — Locks header banner to top with zero dead space)" : "Center-Aligned (Centered in viewport)"}
                >
                  <i className={`fas ${canvasAlign === 'top' ? 'fa-arrow-up-to-line' : 'fa-arrows-up-down'} text-xs ${canvasAlign === 'top' ? 'text-amber-400' : 'text-slate-400'}`}></i>
                  <span className="hidden sm:inline">{canvasAlign === 'top' ? 'Top' : 'Center'}</span>
                </button>

                {/* Scale & Distribute Layout to Target Resolution Action */}
                {isFixedResolution && activeScreenPanels.length > 0 && (
                  <div className="flex items-center space-x-0.5 bg-indigo-500/10 border border-indigo-500/40 rounded-xl p-0.5 shrink-0 shadow-sm">
                    <button
                      type="button"
                      onClick={() => handleScaleLayoutToTarget('uniform')}
                      className="px-2 py-1 hover:bg-indigo-500/30 text-indigo-300 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0"
                      title={`Scale layout proportionately to fill ${activeResolutionPreset.name} WITHOUT stretching (Preserves circular gauges & exact aspect ratio)`}
                    >
                      <i className="fas fa-arrows-up-down-left-right text-xs text-indigo-400"></i>
                      <span>Fit (No Stretch)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleScaleLayoutToTarget('stretch')}
                      className="px-1.5 py-1 hover:bg-indigo-500/30 text-indigo-400 rounded-lg text-[10px] font-bold transition-all flex items-center space-x-1 cursor-pointer shrink-0 border-l border-indigo-500/30"
                      title={`Fill entire ${activeResolutionPreset.name} by stretching width & height to touch edges`}
                    >
                      <i className="fas fa-maximize text-[10px]"></i>
                      <span className="hidden sm:inline">Fill Edges</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Selected Element(s) & Alignment Floating Toolbar */}
      {effectiveEditMode && selectedPanelIds.length > 0 && (
        <div
          onWheel={(e) => {
            if (isMobile && e.deltaY !== 0) {
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }}
          className={`bg-slate-950 border-b border-slate-800 px-2 sm:px-3 py-1 flex items-center gap-1.5 text-xs z-20 animate-in fade-in shadow-xl w-full max-w-full shrink-0 min-h-[32px] ${isDesktop
            ? 'flex-wrap overflow-visible'
            : 'overflow-x-auto custom-horizontal-scrollbar touch-scroll overscroll-x-contain'
            }`}
        >
          <div className={`flex items-center gap-1 sm:gap-1.5 ${isDesktop ? 'flex-wrap' : 'shrink-0 whitespace-nowrap'}`}>


            {/* Selection Info Badge */}
            <div className="flex items-center space-x-1 font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/30 shrink-0">
              <i className="fas fa-object-group text-xs"></i>
              <span className="truncate max-w-[120px] sm:max-w-[180px]">
                {selectedPanelIds.length === 1
                  ? (selectedPanel?.panelName || '1 Selected')
                  : `${selectedPanelIds.length} Selected`}
              </span>
              {masterPanel && selectedPanelIds.length > 1 && (
                <span className="text-[9px] text-amber-300 font-normal border-l border-amber-500/40 pl-1.5 ml-1 hidden lg:inline">
                  Ref: <strong className="font-bold">{masterPanel.panelName}</strong>
                </span>
              )}
            </div>

            {/* Element Styling Color Pickers (Integrated Popover with Transparent toggle & Opacity Slider + Numeric % Input) */}
            <ColorBoxPopover
              label="Element BG"
              icon="fa-fill-drip"
              iconColorClass="text-amber-400"
              color={selectedPanel?.bgColor || 'transparent'}
              onChange={(newColor) => updateSelectedPanelProp('bgColor', newColor)}
              defaultColor="#09152b"
            />

            <ColorBoxPopover
              label="Text"
              icon="fa-font"
              iconColorClass="text-sky-400"
              color={selectedPanel?.textColor || '#f8fafc'}
              onChange={(newColor) => updateSelectedPanelProp('textColor', newColor)}
              defaultColor="#f8fafc"
            />

            <ColorBoxPopover
              label="Border"
              icon="fa-border-all"
              iconColorClass="text-emerald-400"
              color={selectedPanel?.borderColor || '#1e293b'}
              onChange={(newColor) => updateSelectedPanelProp('borderColor', newColor)}
              defaultColor="#0284c7"
            />

            {/* Element Opacity Slider */}
            <div className="flex items-center space-x-1 bg-slate-900 px-1.5 py-0.5 rounded-lg border border-slate-800 shrink-0" title="Element Opacity (Semi-Transparency)">
              <i className="fas fa-circle-half-stroke text-[10px] text-purple-400"></i>
              <span className="text-[9px] text-slate-300 font-bold hidden sm:inline">Opacity:</span>
              <input
                type="range"
                min="0.05"
                max="1"
                step="0.05"
                value={selectedPanel?.opacity ?? 1}
                onChange={(e) => updateSelectedPanelProp('opacity', parseFloat(e.target.value))}
                className="w-10 sm:w-12 accent-purple-500 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none"
              />
              <span className="text-[9px] font-mono text-purple-300 w-6 text-right font-bold">
                {Math.round((selectedPanel?.opacity ?? 1) * 100)}%
              </span>
            </div>

            {/* Element Rotation Angle Slider */}
            <div className="flex items-center space-x-1 bg-slate-900 px-1.5 py-0.5 rounded-lg border border-slate-800 shrink-0" title="Rotation Angle (0-360°)">
              <i className="fas fa-rotate text-[10px] text-amber-400"></i>
              <span className="text-[9px] text-slate-300 font-bold hidden sm:inline">Rotate:</span>
              <input
                type="range"
                min="0"
                max="360"
                step="1"
                value={selectedPanel?.rotation ?? 0}
                onChange={(e) => updateSelectedPanelProp('rotation', parseInt(e.target.value) || 0)}
                className="w-10 sm:w-12 accent-amber-500 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none"
              />
              <span className="text-[9px] font-mono text-amber-300 w-6 text-right font-bold">
                {(selectedPanel?.rotation ?? 0)}°
              </span>
            </div>

            {/* Corner Radius Slider (0-100px) */}
            <div
              className="flex items-center space-x-1 bg-slate-900 px-1.5 py-0.5 rounded-lg border border-slate-800 shrink-0"
              title="Corner Radius (0-100px)"
            >
              <i className="fas fa-vector-square text-[10px] text-teal-400"></i>
              <span className="text-[9px] text-slate-300 font-bold hidden sm:inline">Radius:</span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                value={selectedPanel?.borderRadius ?? 8}
                onChange={(e) => updateSelectedPanelProp('borderRadius', parseInt(e.target.value) || 0)}
                className="w-10 sm:w-12 accent-teal-400 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none"
              />
              <span className="text-[9px] font-mono text-teal-300 w-6 text-right font-bold">
                {(selectedPanel?.borderRadius ?? 8)}px
              </span>
            </div>

            {/* Shadow / Glow Effect Controls */}
            <div className="flex items-center space-x-1 bg-slate-900 px-1.5 py-0.5 rounded-lg border border-slate-800 shrink-0">
              <button
                type="button"
                title={selectedPanel?.type === PanelType.STATIC_TEXT ? "Toggle Font Glow / Shadow Effect" : "Toggle Element Shadow / Glow Effect"}
                onClick={() => updateSelectedPanelProp('shadowEnabled', !selectedPanel?.shadowEnabled)}
                className={`flex items-center space-x-1 px-1.5 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${selectedPanel?.shadowEnabled
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50 shadow-[0_0_8px_rgba(6,182,212,0.4)]'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                  }`}
              >
                <i className={`fas fa-wand-magic-sparkles text-[10px] ${selectedPanel?.shadowEnabled ? 'text-cyan-400 animate-pulse' : ''}`}></i>
                <span className="hidden sm:inline">{selectedPanel?.type === PanelType.STATIC_TEXT ? 'Font Glow:' : 'Glow:'}</span>
              </button>

              {selectedPanel?.shadowEnabled && (
                <>
                  <input
                    type="color"
                    value={selectedPanel?.shadowColor || '#38bdf8'}
                    onChange={(e) => updateSelectedPanelProp('shadowColor', e.target.value)}
                    className="w-3.5 h-3.5 bg-transparent cursor-pointer rounded border-0 outline-none overflow-hidden"
                    title="Shadow / Glow Color"
                  />
                  <input
                    type="range"
                    min="2"
                    max="50"
                    step="1"
                    value={selectedPanel?.shadowIntensity ?? 15}
                    onChange={(e) => updateSelectedPanelProp('shadowIntensity', parseInt(e.target.value) || 15)}
                    className="w-10 sm:w-12 accent-cyan-400 cursor-pointer h-1.5 bg-slate-700 rounded-lg appearance-none"
                    title="Glow / Shadow Intensity (px)"
                  />
                  <span className="text-[9px] font-mono text-cyan-300 w-5 text-right font-bold">
                    {selectedPanel?.shadowIntensity ?? 15}px
                  </span>
                </>
              )}
            </div>

            {/* If Single Element Selected: Show Precise Coordinates X, Y, W, H */}
            {selectedPanel && selectedPanelIds.length === 1 && (
              <>
                <div className="flex items-center space-x-0.5 bg-slate-900 px-1 py-0.5 rounded-lg border border-slate-800 shrink-0" title="X Position (px)">
                  <span className="text-[9px] text-slate-400 font-mono font-bold">X:</span>
                  <input
                    type="number"
                    aria-label="X Position"
                    title="X Position (px)"
                    value={selectedPanel.x ?? 0}
                    onChange={(e) => updateSelectedPanelProp('x', Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-8 sm:w-10 bg-transparent font-mono text-[11px] font-bold text-sky-400 outline-none text-right"
                  />
                </div>

                <div className="flex items-center space-x-0.5 bg-slate-900 px-1 py-0.5 rounded-lg border border-slate-800 shrink-0" title="Y Position (px)">
                  <span className="text-[9px] text-slate-400 font-mono font-bold">Y:</span>
                  <input
                    type="number"
                    aria-label="Y Position"
                    title="Y Position (px)"
                    value={selectedPanel.y ?? 0}
                    onChange={(e) => updateSelectedPanelProp('y', Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-8 sm:w-10 bg-transparent font-mono text-[11px] font-bold text-sky-400 outline-none text-right"
                  />
                </div>

                <div className="flex items-center space-x-0.5 bg-slate-900 px-1 py-0.5 rounded-lg border border-slate-800 shrink-0" title="Width (px)">
                  <span className="text-[9px] text-slate-400 font-mono font-bold">W:</span>
                  <input
                    type="number"
                    aria-label="Width"
                    title="Width (px)"
                    value={selectedPanel.w ?? 180}
                    onChange={(e) => updateSelectedPanelProp('w', Math.max(20, parseInt(e.target.value) || 20))}
                    className="w-8 sm:w-10 bg-transparent font-mono text-[11px] font-bold text-emerald-400 outline-none text-right"
                  />
                </div>

                <div className="flex items-center space-x-0.5 bg-slate-900 px-1 py-0.5 rounded-lg border border-slate-800 shrink-0" title="Height (px)">
                  <span className="text-[9px] text-slate-400 font-mono font-bold">H:</span>
                  <input
                    type="number"
                    aria-label="Height"
                    title="Height (px)"
                    value={selectedPanel.h ?? 60}
                    onChange={(e) => updateSelectedPanelProp('h', Math.max(20, parseInt(e.target.value) || 20))}
                    className="w-8 sm:w-10 bg-transparent font-mono text-[11px] font-bold text-emerald-400 outline-none text-right"
                  />
                </div>

                {/* Wrap Panel Name Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    const newWrap = !selectedPanel.textWrap;
                    updateSelectedPanelProp('textWrap', newWrap);
                  }}
                  className={`flex items-center space-x-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer shrink-0 ${selectedPanel.textWrap
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-[0_0_8px_rgba(245,158,11,0.3)]'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  title="Toggle Wrap Panel Name across multiple lines instead of truncating with ellipsis (...)"
                >
                  <i className={`fas fa-text-width text-[10px] ${selectedPanel.textWrap ? 'text-amber-400' : ''}`}></i>
                  <span>Wrap: {selectedPanel.textWrap ? 'ON' : 'OFF'}</span>
                </button>

                {/* Geometrical & Vector Shape Switcher (only shown for Shapes & Pipes so standard widgets aren't destructively converted) */}
                {(selectedPanel.type === PanelType.SHAPE || selectedPanel.type === PanelType.PIPE || (selectedPanel.type as string) === 'shape' || (selectedPanel.type as string) === 'pipe') && (
                  <div className="flex items-center space-x-1 bg-slate-900 px-1.5 py-0.5 rounded-lg border border-slate-800 shrink-0">
                    <i className="fas fa-shapes text-[10px] text-amber-400"></i>
                    <select
                      title="Change Shape / Pipe Variant"
                      aria-label="Shape Variant"
                      value={
                        selectedPanel.type === PanelType.PIPE
                          ? 'pipe'
                          : (selectedPanel.shapeType === 'custom_polygon' ? 'polygon' : (selectedPanel.shapeType || 'rectangle'))
                      }
                      onChange={(e) => {
                        const val = e.target.value;
                        const def = SHAPE_LIST.find(s => s.id === val);
                        if (!def) return;
                        const isPipe = def.id === 'pipe';
                        const latest = appStateRef.current;
                        const updatedPanels = latest.panels.map(p => {
                          if (selectedPanelIds.includes(p.panelId)) {
                            return {
                              ...p,
                              type: isPipe ? PanelType.PIPE : PanelType.SHAPE,
                              shapeType: def.id as any,
                              shapePoints: p.shapePoints || (def.defaultPoints ? deepClone(def.defaultPoints) : undefined),
                              borderRadius: def.id === 'circle' ? 999 : (p.borderRadius === 999 ? 0 : p.borderRadius),
                              borderWidth: isPipe && (!p.borderWidth || p.borderWidth < 4) ? 10 : p.borderWidth,
                              pipeCornerRadius: isPipe ? (p.pipeCornerRadius ?? 16) : p.pipeCornerRadius
                            };
                          }
                          return p;
                        });
                        updateAppStateWithHistory({ ...latest, panels: updatedPanels });
                      }}
                      className="bg-transparent font-mono text-[11px] font-bold text-amber-300 outline-none cursor-pointer max-w-[110px] sm:max-w-none"
                    >
                      {SHAPE_LIST.map(shape => (
                        <option key={shape.id} value={shape.id} className="bg-slate-900 text-white">{shape.selectLabel}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Dynamics & Animation Studio Dock Quick Links */}
                <div className="flex items-center space-x-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setIsLeftDockOpen(true);
                      setActiveDockTab('dynamics');
                    }}
                    className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold font-mono transition-all flex items-center space-x-1 border cursor-pointer ${selectedPanel.enableMotionDynamics || selectedPanel.dynamics?.some(d => d.type === 'motion_path')
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-800'
                      }`}
                    title="Open Motion Dynamics in Studio Dock (Alt+D)"
                  >
                    <i className="fas fa-route text-[10px] text-amber-400"></i>
                    <span>{selectedPanel.enableMotionDynamics || selectedPanel.dynamics?.some(d => d.type === 'motion_path') ? 'Motion Active' : '+ Motion'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsLeftDockOpen(true);
                      setActiveDockTab('dynamics');
                    }}
                    className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold font-mono transition-all flex items-center space-x-1 border cursor-pointer ${selectedPanel.enableRotationDynamics || selectedPanel.dynamics?.some(d => d.type === 'rotation')
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50 shadow-sm'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-800'
                      }`}
                    title="Open Rotation Dynamics in Studio Dock (Alt+D)"
                  >
                    <i className="fas fa-rotate text-[10px] text-cyan-400"></i>
                    <span>{selectedPanel.enableRotationDynamics || selectedPanel.dynamics?.some(d => d.type === 'rotation') ? 'Rotate Active' : '+ Rotate'}</span>
                  </button>
                </div>
              </>
            )}

            {/* Alignment Tools Toolbar (Enabled when 2+ Elements Selected) */}
            {selectedPanelIds.length >= 2 && (
              <div className="flex items-center space-x-0.5 bg-slate-900 p-0.5 rounded-xl border border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('left')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Left"
                >
                  <i className="fas fa-align-left text-xs w-3.5 text-center"></i>
                </button>
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('centerH')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Center Horizontal"
                >
                  <i className="fas fa-align-center text-xs w-3.5 text-center"></i>
                </button>
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('right')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Right"
                >
                  <i className="fas fa-align-right text-xs w-3.5 text-center"></i>
                </button>

                <div className="w-px h-3 bg-slate-800 mx-0.5"></div>

                <button
                  type="button"
                  onClick={() => alignSelectedPanels('top')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Top"
                >
                  <i className="fas fa-turn-up text-xs w-3.5 text-center"></i>
                </button>
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('centerV')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Center Vertical"
                >
                  <i className="fas fa-grip-lines text-xs w-3.5 text-center"></i>
                </button>
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('bottom')}
                  className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors"
                  title="Align Bottom"
                >
                  <i className="fas fa-turn-down text-xs w-3.5 text-center"></i>
                </button>

                <div className="w-px h-3 bg-slate-800 mx-0.5"></div>

                <button
                  type="button"
                  onClick={() => alignSelectedPanels('sameW')}
                  className="p-0.5 hover:bg-slate-800 text-emerald-400 rounded transition-colors text-[9px] font-bold px-1"
                  title="Make Same Width"
                >
                  =W
                </button>
                <button
                  type="button"
                  onClick={() => alignSelectedPanels('sameH')}
                  className="p-0.5 hover:bg-slate-800 text-emerald-400 rounded transition-colors text-[9px] font-bold px-1"
                  title="Make Same Height"
                >
                  =H
                </button>
                {selectedPanelIds.length >= 3 && (
                  <>
                    <div className="w-px h-3 bg-slate-800 mx-0.5"></div>
                    <button
                      type="button"
                      onClick={() => alignSelectedPanels('distH')}
                      className="p-1 hover:bg-slate-800 text-cyan-400 rounded transition-colors"
                      title="Distribute Horizontally"
                    >
                      <i className="fas fa-arrows-left-right text-xs w-3.5 text-center"></i>
                    </button>
                    <button
                      type="button"
                      onClick={() => alignSelectedPanels('distV')}
                      className="p-1 hover:bg-slate-800 text-cyan-400 rounded transition-colors"
                      title="Distribute Vertically"
                    >
                      <i className="fas fa-arrows-up-down text-xs w-3.5 text-center"></i>
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Grouping / Ungrouping Buttons */}
            {/* Grouping / Ungrouping Buttons */}
            {selectedPanelIds.length >= 2 && (
              <>
                <button
                  type="button"
                  onClick={handleGroupSelected}
                  className="px-2 py-0.5 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center space-x-1 shrink-0"
                  title="Group Selected Elements Together into a Container"
                >
                  <i className="fas fa-link text-xs"></i>
                  <span>Group</span>
                </button>

                {/* Aspect Ratio Lock for Multi-Selection & Group Resizing */}
                <button
                  type="button"
                  onClick={() => setLockGroupRatio(!lockGroupRatio)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer flex items-center space-x-1 shrink-0 ${lockGroupRatio
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow-sm'
                    : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  title={lockGroupRatio ? "Aspect Ratio Locked: Pulling corner resizes uniformly without stretching" : "Aspect Ratio Unlocked: Free stretch"}
                >
                  <i className={`fas ${lockGroupRatio ? 'fa-lock text-emerald-400' : 'fa-lock-open text-slate-400'} text-xs`}></i>
                  <span>{lockGroupRatio ? 'Ratio: Locked' : 'Ratio: Free'}</span>
                </button>

                {/* Fit Selection to Target Resolution (No Stretch) */}
                {isFixedResolution && (
                  <button
                    type="button"
                    onClick={() => handleScaleSelectionToTarget('uniform')}
                    className="px-2 py-0.5 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-500/40 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center space-x-1 shrink-0 shadow-sm"
                    title="Scale selected elements to fill canvas resolution without stretching"
                  >
                    <i className="fas fa-expand text-xs text-cyan-400"></i>
                    <span>Fit to Canvas (No Stretch)</span>
                  </button>
                )}
              </>
            )}

            {hasGroupedSelected && (
              <button
                type="button"
                onClick={handleUngroupSelected}
                className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center space-x-1 shrink-0"
                title="Ungroup Elements"
              >
                <i className="fas fa-link-slash text-xs"></i>
                <span>Ungroup</span>
              </button>
            )}

            {selectedPanelIds.length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  const anyUnwrapped = panels.some(p => selectedPanelIds.includes(p.panelId) && !p.textWrap);
                  updateSelectedPanelProp('textWrap', anyUnwrapped);
                }}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-all cursor-pointer flex items-center space-x-1 shrink-0 ${selectedPanel?.textWrap
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-sm'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-400 border-slate-800'
                  }`}
                title="Toggle Wrap Panel Name for all selected elements"
              >
                <i className="fas fa-text-width text-xs text-amber-400"></i>
                <span>Wrap: {selectedPanel?.textWrap ? 'ON' : 'OFF'}</span>
              </button>
            )}

            {/* Subtle Divider before Actions */}
            <div className="w-px h-4 bg-slate-800 mx-0.5 shrink-0 hidden sm:block" />

            {/* Action Buttons: Copy Property, Duplicate, Config & Delete */}
            {/* Copy & Paste Property Buttons */}
            <div className="flex items-center space-x-0.5 bg-slate-900 p-0.5 rounded-xl border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={handleCopyProperties}
                className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 rounded-lg text-[10px] font-bold transition-colors cursor-pointer flex items-center space-x-1"
                title="Copy Visual Properties: Style, Text, Icon, Colors (Ctrl+Shift+C)"
              >
                <i className="fas fa-paintbrush text-[9px] text-amber-400"></i>
                <span className="hidden md:inline">Copy</span>
              </button>

              <button
                type="button"
                onClick={handlePasteProperties}
                disabled={!copiedProperties}
                className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold transition-all flex items-center space-x-1 cursor-pointer ${copiedProperties
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 shadow-sm'
                  : 'bg-slate-950 text-slate-600 cursor-not-allowed border border-slate-800/50'
                  }`}
                title={copiedProperties ? `Paste Visual Properties to ${selectedPanelIds.length} element(s) (Ctrl+Shift+V)` : "No Properties Copied (Use Copy first)"}
              >
                <i className={`fas fa-paint-roller text-[9px] ${copiedProperties ? 'text-amber-400' : 'text-slate-600'}`}></i>
                <span className="hidden md:inline">Paste</span>
              </button>
            </div>

            {/* Layering Z-Index Quick Controls */}
            <div className="flex items-center space-x-0.5 bg-slate-900 p-0.5 rounded-xl border border-slate-800 shrink-0" title="Change Layering Order">
              <button
                type="button"
                onClick={handleBringToVeryFront}
                className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors text-[9px]"
                title="Bring to Very Front"
              >
                <i className="fas fa-arrow-up-to-line w-3 text-center"></i>
              </button>
              <button
                type="button"
                onClick={handleBringOneLayerFront}
                className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors text-[9px]"
                title="Bring 1 Layer Forward"
              >
                <i className="fas fa-arrow-up w-3 text-center"></i>
              </button>
              <button
                type="button"
                onClick={handleSendOneLayerBack}
                className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors text-[9px]"
                title="Send 1 Layer Backward"
              >
                <i className="fas fa-arrow-down w-3 text-center"></i>
              </button>
              <button
                type="button"
                onClick={handleSendToVeryBack}
                className="p-1 hover:bg-slate-800 text-sky-400 rounded transition-colors text-[9px]"
                title="Send to Very Back"
              >
                <i className="fas fa-arrow-down-to-line w-3 text-center"></i>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDuplicateSelected}
              className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-lg text-[10px] font-bold transition-colors cursor-pointer flex items-center space-x-1 shrink-0"
              title="Duplicate Selected Elements"
            >
              <i className="fas fa-copy text-[9px]"></i>
              <span className="hidden sm:inline">Duplicate</span>
            </button>

            {selectedPanel && selectedPanelIds.length === 1 && (
              <button
                type="button"
                onClick={() => onEditPanel(selectedPanel)}
                title="Open Full Configuration Modal"
                className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg text-[10px] font-bold transition-colors cursor-pointer flex items-center space-x-1 shrink-0"
              >
                <i className="fas fa-gear text-[9px]"></i>
                <span>Config</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDeleteSelected}
              title="Delete Selected Elements (Del)"
              className="px-2 py-0.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 rounded-lg text-[10px] font-bold border border-rose-500/30 transition-colors cursor-pointer flex items-center space-x-1 shrink-0"
            >
              <i className="fas fa-trash text-[9px]"></i>
              <span>Delete ({selectedPanelIds.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Studio Body Container with Retractable Left Dock (Explorer & Config Tabs) */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {/* Retractable Left Studio Dock */}
        {!isFullscreen && effectiveEditMode && (
          <HmiCanvasLeftDock
            isOpen={isLeftDockOpen}
            onToggleOpen={() => setIsLeftDockOpen(prev => !prev)}
            activeTab={activeDockTab}
            onChangeTab={(tab) => setActiveDockTab(tab)}
            dockMode={dockMode}
            onToggleDockMode={() => setDockMode(prev => prev === 'push' ? 'overlay' : 'push')}
            panels={activeScreenPanels}
            selectedPanels={activeScreenPanels.filter(p => selectedPanelIds.includes(p.panelId))}
            selectedPanelIds={selectedPanelIds}
            activeSubPartSelection={activeSubPartSelection}
            onSelectPanel={(panelId, isMulti) => {
              handlePanelSelect(panelId, isMulti);
              setActiveSubPartSelection(null);
            }}
            onSelectGroup={handleSelectGroup}
            onSelectSubPart={handleSelectSubPart}
            onToggleVisibility={handleToggleVisibility}
            onToggleLock={handleToggleLock}
            onToggleGroupVisibility={handleToggleGroupVisibility}
            onToggleGroupLock={handleToggleGroupLock}
            onUngroup={handleUngroupSingle}
            onRenameGroup={handleRenameGroup}
            onReorderZIndex={handleReorderZIndex}
            onMovePanelToIndex={handleMovePanelToIndex}
            onNestPanelIntoGroup={handleNestPanelIntoGroup}
            onDeletePanel={(panelId) => {
              const updatedPanels = appState.panels.filter(p => p.panelId !== panelId);
              setSelectedPanelIds(prev => prev.filter(id => id !== panelId));
              updateAppStateWithHistory({ ...appState, panels: updatedPanels });
            }}
            onDeleteGroup={handleDeleteGroup}
            onOpenAddPanel={onOpenAddPanel}
            onUpdatePanelProp={handleUpdatePanelPropSingle}
            onUpdateBatchProp={updateSelectedPanelProp}
            onUpdateSvgSubPart={handleUpdateSvgSubPart}
            onAddDynamicRule={handleAddDynamicRule}
            onUpdateDynamicRule={handleUpdateDynamicRule}
            onDeleteDynamicRule={handleDeleteDynamicRule}
            onToggleDynamicRule={handleToggleDynamicRule}
            onAlignPanels={alignSelectedPanels}
            onDuplicateSelected={handleDuplicateSelected}
            onDeleteSelected={handleDeleteSelected}
            onOpenFullEditModal={(panel) => onEditPanel(panel)}
            onClearSubPartSelection={() => setActiveSubPartSelection(null)}
            appState={appState}
          />
        )}

        {/* Main Freeform Absolute Canvas Area */}
        <div
          ref={canvasRef}
          id="hmi-canvas-background"
          data-canvas-bg="true"
          onMouseDown={(e) => handleCanvasMouseDown(e)}
          onClick={() => {
            if (justFinishedMarqueeRef.current) {
              justFinishedMarqueeRef.current = false;
              return;
            }
            setSelectedPanelIds([]);
            setMasterPanelId(null);
            setContextMenu({ isOpen: false, x: 0, y: 0 });
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isClientMode || !effectiveEditMode) return;
            handleContextMenu(e);
          }}
          className={`flex-1 relative p-0.5 transition-colors ${!isEditMode || isAutoFit ? 'overflow-hidden' : 'overflow-auto min-h-[600px] min-w-[1220px]'
            } ${isPanning
              ? 'cursor-grabbing select-none'
              : isPanMode || isSpacePressed || (!effectiveEditMode && zoomLevel > 1.0)
                ? 'cursor-grab'
                : 'cursor-default'
            }`}
          style={{
            backgroundColor: screenBgColor,
            backgroundImage: effectiveEditMode && gridSnap
              ? 'radial-gradient(circle, rgba(255,255,255,0.08) 1px, transparent 1px)'
              : 'none',
            backgroundSize: '15px 15px'
          }}
        >
          {/* Scroll spacer ensures zoom > 100% expands scrollbars cleanly in manual zoom mode */}
          <div
            style={!isAutoFit ? {
              width: `${Math.ceil(contentBounds.totalW * effectiveScaleX)}px`,
              height: `${Math.ceil(contentBounds.totalH * effectiveScaleY)}px`,
              position: 'relative',
              flexShrink: 0
            } : { width: '100%', height: '100%', position: 'relative' }}
          >
          {/* Scaled Canvas Inner Container */}
          <div
            id="hmi-canvas-inner-area"
            data-canvas-bg="true"
            style={{
              position: isAutoFit ? 'absolute' : 'relative',
              left: isAutoFit ? `${autoFitOffset.left}px` : '0px',
              top: isAutoFit ? `${autoFitOffset.top}px` : '0px',
              transform: effectiveScaleX === effectiveScaleY ? `scale(${effectiveScaleX})` : `scale(${effectiveScaleX}, ${effectiveScaleY})`,
              transformOrigin: 'top left',
              width: `${contentBounds.totalW}px`,
              height: `${contentBounds.totalH}px`,
              minWidth: isEditMode && !isAutoFit ? '1220px' : '0px',
              minHeight: isEditMode && !isAutoFit ? '600px' : '0px',
              border: isFixedResolution && effectiveEditMode ? '1.5px dashed rgba(56, 189, 248, 0.45)' : undefined,
              boxShadow: isFixedResolution && effectiveEditMode ? '0 0 0 1px rgba(15, 23, 42, 0.6), 0 20px 40px -15px rgba(0, 0, 0, 0.7)' : undefined
            }}
            className="transition-all duration-100 ease-out shrink-0"
          >

            {/* Target Resolution Safe-Area Frame Badge in Design Mode */}
            {isFixedResolution && effectiveEditMode && (
              <div
                className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-slate-950/80 border border-sky-500/40 text-[10px] font-mono text-sky-300 pointer-events-none select-none z-10 flex items-center space-x-1.5 shadow-md"
                title="Target Canvas Resolution Frame"
              >
                <i className="fas fa-desktop text-sky-400 text-[9px]"></i>
                <span className="font-bold">{activeResolutionPreset.name}</span>
                <span className="text-slate-400">({contentBounds.totalW} × {contentBounds.totalH} px)</span>
              </div>
            )}

            {/* Marquee Drag Box Selection Overlay */}
            {isMarqueeSelecting && marqueeRect && (
              <div
                className="absolute border-2 border-sky-400 bg-sky-500/20 pointer-events-none z-50 rounded shadow-md"
                style={{
                  left: `${Math.min(marqueeRect.startX, marqueeRect.currentX)}px`,
                  top: `${Math.min(marqueeRect.startY, marqueeRect.currentY)}px`,
                  width: `${Math.abs(marqueeRect.currentX - marqueeRect.startX)}px`,
                  height: `${Math.abs(marqueeRect.currentY - marqueeRect.startY)}px`,
                }}
              />
            )}
            {panels.length === 0 ? (
              !isClientMode ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-slate-300 overflow-y-auto">
                  <div className="max-w-4xl w-full space-y-6 text-center my-auto py-6">
                    <div className="space-y-1.5">
                      <div className="inline-flex items-center space-x-2 px-3 py-1 bg-sky-500/10 border border-sky-500/30 rounded-full text-sky-400 text-xs font-bold uppercase tracking-widest">
                        <i className="fas fa-cubes"></i>
                        <span>HMI Screen Templates</span>
                      </div>
                      <h3 className="text-xl font-black text-white tracking-tight">Select a Demo Dashboard Template</h3>
                      <p className="text-xs text-slate-400 max-w-xl mx-auto">
                        Choose from any of these pre-configured demo templates to instantly populate this screen canvas, or click <span className="text-sky-400 font-bold">+ Add Element</span> above to build from scratch.
                      </p>
                    </div>

                    {/* Grid of Preset Template Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-left">
                      {DEMO_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleLoadPresetTemplate(preset.id)}
                          className="group relative p-3.5 bg-slate-900/90 hover:bg-slate-800/90 border border-slate-800 hover:border-sky-500/60 rounded-2xl transition-all cursor-pointer flex flex-col justify-between space-y-2.5 shadow-xl hover:shadow-sky-500/10 active:scale-95"
                        >
                          <div className="flex items-center justify-between">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-base ${preset.bgClass} ${preset.textClass}`}>
                              <i className={`fas ${preset.icon}`}></i>
                            </div>
                            <span className="text-[10px] font-mono font-bold text-slate-500 group-hover:text-sky-400 transition-colors">
                              {preset.elementCount} Elements
                            </span>
                          </div>

                          <div className="flex-1 space-y-0.5">
                            <h4 className="text-xs font-bold text-slate-100 group-hover:text-white transition-colors">
                              {preset.title}
                            </h4>
                            <p className="text-[10px] text-slate-400 leading-relaxed line-clamp-2">
                              {preset.desc}
                            </p>
                          </div>

                          <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] font-bold text-sky-400 opacity-80 group-hover:opacity-100">
                            <span>Load Template</span>
                            <i className="fas fa-arrow-right text-[9px] group-hover:translate-x-1 transition-transform"></i>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-slate-400 pointer-events-none select-none">
                  <div className="text-center space-y-3 max-w-md">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900/80 border border-slate-800 flex items-center justify-center text-slate-500 text-2xl shadow-inner">
                      <i className="fas fa-display"></i>
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-slate-300">No HMI Elements Deployed</h3>
                      <p className="text-xs text-slate-500">
                        This screen is currently empty. Deploy project elements or load a backup package from Studio.
                      </p>
                    </div>
                  </div>
                </div>
              )
            ) : (
              panels.map((panel, idx) => {
                const isSelected = selectedPanelIds.includes(panel.panelId);
                const dynEval = evaluatePanelDynamics(panel, latestValues, appState.panels);
                const isDynHidden = !!dynEval.visibility?.isHidden;
                const isInterlocked = !!dynEval.interlock?.isDisabled;

                if (panel.isHidden) return null;
                if (isDynHidden) {
                  // In Run Mode, hide completely
                  if (!effectiveEditMode) {
                    return null;
                  }
                  // In Design Mode, if not actively selected by user, hide to reflect live dynamic state
                  if (!isSelected) {
                    return null;
                  }
                  // If selected in Design Mode, remain visible with dimmed styling so user can still edit and position it
                }

                const pos = getPanelPos(panel, idx);
                const isOverCommunityLimit = isCommunityMode && idx >= 10;
                const isMaster = masterPanelId === panel.panelId;
                // Find any active dynamic rule tag/topic binding on this panel
                const dynamicTag = panel.dynamics?.find(d => d.enabled && (d.driverTagId || d.topic))?.driverTagId
                  || panel.dynamics?.find(d => d.enabled && (d.driverTagId || d.topic))?.topic;

                let liveData = latestValues[panel.panelId]
                  || (panel.driverTagId ? latestValues[panel.driverTagId] : undefined)
                  || (panel.topic ? latestValues[panel.topic] : undefined)
                  || (panel.jsonPath ? latestValues[panel.jsonPath] : undefined)
                  || (dynamicTag ? latestValues[dynamicTag] : undefined);

                // Bit extraction fallback if panel or dynamic tag binds to a bit (e.g. Word.b3 or Word:3)
                if (!liveData && (panel.driverTagId || panel.topic || dynamicTag || panel.jsonPath)) {
                  const bitVal = resolveTagValueWithBit(panel.driverTagId, latestValues, panels)
                    ?? resolveTagValueWithBit(panel.topic, latestValues, panels)
                    ?? resolveTagValueWithBit(panel.jsonPath, latestValues, panels)
                    ?? resolveTagValueWithBit(dynamicTag, latestValues, panels);
                  if (bitVal !== undefined) {
                    liveData = { val: bitVal };
                  }
                }

                // Static / SQLite / TASC Asset Tag fallback
                if (!liveData) {
                  const staticHit = staticTagService.findEntry(panel.driverTagId)
                    || staticTagService.findEntry(panel.topic)
                    || staticTagService.findEntry(panel.jsonPath)
                    || staticTagService.findEntry(dynamicTag);
                  if (staticHit !== undefined) {
                    liveData = {
                      val: staticHit.value,
                      time: new Date(staticHit.updatedAt).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
                      quality: 'good'
                    };
                  }
                }

                const liveValue = liveData?.val;
                const rawStringValue = liveValue !== undefined && liveValue !== null ? String(liveValue) : '';

                // Dynamic color shift, opacity, and blinking
                const effectiveBg = dynEval.colorShift?.fill || panel.bgColor;
                const effectiveBorder = dynEval.colorShift?.stroke || panel.borderColor;
                let effectiveOpacity = dynEval.opacity !== null ? dynEval.opacity : (panel.opacity !== undefined ? panel.opacity : 1);
                if (effectiveEditMode && isSelected && isDynHidden) {
                  effectiveOpacity = Math.min(effectiveOpacity, 0.4);
                }
                const isDynBlinking = dynEval.visibility?.isBlinking;
                const dynBlinkClass = isDynBlinking ? (dynEval.visibility?.blinkSpeed === 'fast' ? 'animate-ping' : 'animate-pulse') : '';

                // Equipment Trip / Fault Evaluation
                const tripStatus = isPanelTripped(panel, latestValues);
                const isTripActive = tripStatus.isTripped;
                const tripAnimClass = isTripActive ? `trip-anim-${panel.tripAnimStyle || 'flash_strobe'}` : dynBlinkClass;
                const isPipePanel = panel.type === PanelType.PIPE || (panel.type as string) === 'pipe' || panel.shapeType === 'pipe';
                const isVectorShape = panel.type === PanelType.SHAPE || (panel.type as string) === 'shape' || isPipePanel;
                const isSymbolOrImagePanel = !!panel.symbolId || !!panel.symbolAnimType || panel.type === PanelType.IMAGE || (panel.type as string) === 'image';
                const hasCustomExplicitBg = !!panel.bgColor && panel.bgColor !== 'transparent' && !panel.bgColor.includes('15, 23, 42') && panel.bgColor !== '#0f172a' && panel.bgColor !== '#1e293b';
                const is3dCanvas = panel.type === PanelType.CANVAS_3D || (panel.type as string) === 'canvas_3d';
                const isTascGrid = panel.type === PanelType.TASC_GRID || (panel.type as string) === 'tasc_grid';
                const isPureShapeWithoutBox = isPipePanel || is3dCanvas || isTascGrid || (isSymbolOrImagePanel && !hasCustomExplicitBg) || isVectorShape;
                const hasNativeChildControls =
                  panel.type === PanelType.LINE_GRAPH ||
                  panel.type === PanelType.ALARM_LOG ||
                  isTascGrid ||
                  panel.type === PanelType.TEXT_INPUT ||
                  panel.type === PanelType.SLIDER ||
                  panel.type === PanelType.COMBO_BOX ||
                  panel.type === PanelType.RADIO_BUTTONS ||
                  panel.type === PanelType.MULTI_STATE ||
                  panel.type === PanelType.COLOR_PICKER ||
                  panel.type === PanelType.DATE_PICKER;

                const hasAnyBinding = Boolean(panel.topic?.trim() || panel.driverTagId || dynamicTag);

                // Check if element is purely static/decorative/non-telemetry or handles its own SQL transport
                const isStaticOrDecorative =
                  panel.type === PanelType.STATIC_TEXT ||
                  (panel.type as string) === 'static_text' ||
                  (panel.type as string) === 'label' ||
                  panel.type === PanelType.CLOCK ||
                  panel.type === PanelType.SCREEN_JUMP ||
                  panel.type === PanelType.FLEET_CLIENT_CARD ||
                  (panel.type as string) === 'fleet_client_card' ||
                  is3dCanvas ||
                  isTascGrid ||
                  (!hasAnyBinding);

                // Telemetry Timeout / Disconnection Watchdog Evaluation
                const telemetryStatus = getPanelTelemetryStatus(panel, latestValues);
                const isOffline = !isStaticOrDecorative && telemetryStatus.isOffline && panel.enableStaleTimeout !== false && panel.showOfflineBadge !== false;

                // Rx & Tx Telemetry Timestamp Visual Display
                const lastRxTime = liveData?.time;
                const lastTxTime = liveData?.sentTime;
                const showRx = !isStaticOrDecorative && panel.showReceivedTimeStamp !== false && !!lastRxTime && (!!panel.topic || !!panel.driverTagId || !!dynamicTag);
                const showTx = !isStaticOrDecorative && !!panel.showSentTimeStamp && !!lastTxTime && (!!panel.publishTopic || !!panel.topic);

                // Dynamic Tag-Based Motion Translation and Rotation Evaluation
                const dynTransform = getDynamicElementTransform(panel, latestValues, effectiveEditMode);

                let combinedTransform = dynTransform.transform || (panel.rotation ? `rotate(${panel.rotation}deg)` : undefined);
                if (dynEval.rotation?.angle && !effectiveEditMode) {
                  combinedTransform = combinedTransform ? `${combinedTransform} rotate(${dynEval.rotation.angle}deg)` : `rotate(${dynEval.rotation.angle}deg)`;
                }
                if (dynEval.motion?.isMoving && !effectiveEditMode) {
                  const motionTranslate = `translate3d(${dynEval.motion.dx}px, ${dynEval.motion.dy}px, 0px)`;
                  const motionRotate = dynEval.motion.orientToPath ? `rotate(${dynEval.motion.pathAngle}deg)` : '';
                  const motionCombined = motionRotate ? `${motionTranslate} ${motionRotate}` : motionTranslate;
                  combinedTransform = combinedTransform ? `${motionCombined} ${combinedTransform}` : motionCombined;
                }

                let combinedAnimation = dynTransform.animation;
                if (dynEval.rotation?.isSpinning && !effectiveEditMode && !combinedAnimation) {
                  const animName = dynEval.rotation.spinDirection === 'ccw' ? 'hmi-spin-ccw' : 'hmi-spin-cw';
                  combinedAnimation = `${animName} ${dynEval.rotation.spinDuration}s linear infinite`;
                }

                let motionTransition: string | undefined = undefined;
                if (!effectiveEditMode) {
                  if (dynEval.motion?.isMoving) {
                    const duration = dynEval.motion.durationSeconds || 2;
                    motionTransition = `transform ${duration}s cubic-bezier(0.25, 1, 0.5, 1)`;
                  } else if (dynTransform.isMoving) {
                    const duration = panel.motionSpeed ?? panel.motionDurationSeconds ?? 2;
                    motionTransition = `transform ${duration}s cubic-bezier(0.25, 1, 0.5, 1)`;
                  }
                }

                return (
                  <div
                    key={panel.panelId}
                    id={`hmi-panel-${panel.panelId}`}
                    onMouseDown={(e) => {
                      if (isOverCommunityLimit) {
                        e.stopPropagation();
                        e.preventDefault();
                        store.setCommunityLimitNotice?.("Community Edition Limit: Active HMI is limited to 10 widgets. Upgrade to Engineering Studio for unlimited widgets.");
                        return;
                      }
                      if (!effectiveEditMode || isClientMode) {
                        return;
                      }
                      if (panel.isLocked) {
                        handlePanelSelect(panel.panelId, e.shiftKey || e.ctrlKey || e.metaKey);
                        return;
                      }
                      handleMouseDown(e, panel.panelId);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (isClientMode || !effectiveEditMode || isOverCommunityLimit) return;
                      handleContextMenu(e, panel.panelId);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (isOverCommunityLimit) {
                        store.setCommunityLimitNotice?.("Community Edition Limit: Active HMI is limited to 10 widgets. Upgrade to Engineering Studio for unlimited widgets.");
                        return;
                      }
                      if (effectiveEditMode && !isClientMode) {
                        onEditPanel(panel);
                      }
                    }}
                    onClick={(e) => {
                      if (!hasNativeChildControls || effectiveEditMode) {
                        e.preventDefault();
                      }
                      e.stopPropagation();
                      if (isOverCommunityLimit) {
                        store.setCommunityLimitNotice?.("Community Edition Limit: Active HMI is limited to 10 widgets. Upgrade to Engineering Studio for unlimited widgets.");
                        return;
                      }
                      if (isInterlocked) {
                        return;
                      }
                      if (!hasNativeChildControls) {
                        handlePanelInteract(panel);
                      }
                    }}
                    className={`absolute transition-all group select-none ${effectiveEditMode ? (panel.isLocked || isOverCommunityLimit ? 'cursor-not-allowed' : 'cursor-move') : (isOverCommunityLimit || isInterlocked ? 'cursor-not-allowed' : 'cursor-pointer')
                      } ${isSelected && effectiveEditMode
                        ? isMaster
                          ? 'ring-2 ring-amber-400 shadow-2xl z-30'
                          : 'ring-2 ring-sky-400/90 shadow-xl z-20'
                        : effectiveEditMode
                          ? 'hover:ring-1 hover:ring-sky-400/80 z-10'
                          : 'z-10'
                      } ${tripAnimClass} ${pulsingPanelId === panel.panelId ? 'ring-4 ring-amber-400 shadow-[0_0_35px_rgba(245,158,11,0.95)] animate-pulse z-40' : ''} ${isOverCommunityLimit ? 'grayscale opacity-40 filter contrast-75 brightness-75' : ''} ${isInterlocked ? 'grayscale opacity-50 cursor-not-allowed select-none filter contrast-75' : ''}`}
                    style={{
                      left: `${pos.x}px`,
                      top: `${pos.y}px`,
                      width: `${pos.w}px`,
                      height: `${pos.h}px`,
                      backgroundColor: (isPureShapeWithoutBox || isTascGrid) ? 'transparent' : (effectiveBg || (panel.type === PanelType.STATIC_TEXT ? '#0f172a' : 'rgba(15, 23, 42, 0.9)')),
                      borderColor: (isPureShapeWithoutBox || isTascGrid) ? 'transparent' : (effectiveBorder || '#1e293b'),
                      borderWidth: (isPureShapeWithoutBox || isTascGrid) ? '0px' : `${panel.borderWidth ?? 1}px`,
                      borderRadius: (isPureShapeWithoutBox || isTascGrid) ? '0px' : `${panel.borderRadius ?? 8}px`,
                      color: panel.textColor || '#f8fafc',
                      opacity: isOverCommunityLimit ? Math.min(effectiveOpacity, 0.4) : effectiveOpacity,
                      transform: combinedTransform,
                      animation: combinedAnimation,
                      transition: motionTransition,
                      boxShadow: !isPureShapeWithoutBox && !isTascGrid && panel.shadowEnabled && !isOverCommunityLimit
                        ? `0 0 ${panel.shadowIntensity ?? 15}px ${panel.shadowColor || '#38bdf8'}, 0 4px 12px rgba(0, 0, 0, 0.5)`
                        : undefined
                    }}
                  >
                    {/* Dynamic Enable/Disable Write Interlock Lock Badge */}
                    {isInterlocked && !isDynHidden && !isOverCommunityLimit && (
                      <div
                        className="absolute top-1 right-1 z-40 text-[7.5px] font-bold font-mono uppercase px-1.5 py-0.5 rounded bg-slate-950/90 text-amber-400 border border-amber-500/50 shadow-md flex items-center space-x-1 pointer-events-none"
                        title="Interlocked: Control disabled by dynamic tag"
                      >
                        <i className="fas fa-ban text-[7px] text-amber-400"></i>
                        <span>DISABLED</span>
                      </div>
                    )}
                    {/* Community Edition 10+ Widget Gray-out Lock Overlay */}
                    {isOverCommunityLimit && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          store.setCommunityLimitNotice?.("Community Edition Limit: Active HMI is limited to 10 active widgets. Upgrade to Engineering Studio for unlimited widgets.");
                        }}
                        className="absolute inset-0 bg-slate-950/75 backdrop-blur-[1px] border border-amber-500/40 rounded-[inherit] flex flex-col items-center justify-center p-2 z-50 cursor-not-allowed select-none shadow-2xl pointer-events-auto"
                        title="Community Edition: Limited to 10 active widgets"
                      >
                        <div className="flex items-center space-x-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2.5 py-1 rounded-full text-[10px] font-bold shadow-md">
                          <i className="fas fa-lock text-[9px] text-amber-400"></i>
                          <span className="tracking-wide uppercase">Community Limit (10+)</span>
                        </div>
                        <span className="text-[9px] text-slate-400 mt-1 font-medium text-center">Upgrade to Engineering Studio</span>
                      </div>
                    )}
                    {/* Telemetry Disconnection / Timeout Badge Overlay (Shown on Process Value area, NOT header/name) */}
                    {isOffline && panel.enableStaleTimeout !== false && panel.showOfflineBadge !== false && (() => {
                      const isMicro = pos.w < 65 || pos.h < 30;
                      const isMini = pos.w < 110 || pos.h < 50;
                      const isCompact = pos.w < 160 || pos.h < 70;

                      // Compute smooth scale factor when resized between 40px and 160px
                      const scale = Math.min(1, Math.max(0.6, Math.min(pos.w / 160, pos.h / 70)));
                      const titleText = telemetryStatus.isBad
                        ? 'Driver bad quality / socket error'
                        : `Offline: No telemetry payload received for ${telemetryStatus.secondsSinceUpdate || 10}s`;

                      const isSwitchOrLed = panel.type === PanelType.SWITCH || panel.type === PanelType.LED;

                      if (isMicro) {
                        // Ultra-compact beacon icon centered on value
                        return (
                          <div
                            className={`absolute ${isSwitchOrLed ? 'top-1/2 right-4 -translate-y-1/2' : 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2'} z-40 w-4 h-4 rounded-full bg-amber-500 text-slate-950 border border-amber-300 shadow-md flex items-center justify-center pointer-events-none animate-pulse`}
                            title={titleText}
                          >
                            <i className="fas fa-plug-circle-xmark text-[7.5px]"></i>
                          </div>
                        );
                      }

                      if (isMini) {
                        // Mini icon-only badge centered on value
                        return (
                          <div
                            className={`absolute ${isSwitchOrLed ? 'top-1/2 right-3 -translate-y-1/2' : 'top-[58%] left-1/2 -translate-x-1/2 -translate-y-1/2'} z-40 text-[7.5px] font-black uppercase px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 border border-amber-300 animate-pulse flex items-center space-x-0.5 shadow-md pointer-events-none`}
                            style={{ transform: isSwitchOrLed ? `translateY(-50%) scale(${scale})` : `translate(-50%, -50%) scale(${scale})` }}
                            title={titleText}
                          >
                            <i className="fas fa-plug-circle-xmark text-[7px]"></i>
                            <span>OFF</span>
                          </div>
                        );
                      }

                      if (isCompact) {
                        // Compact pill centered on value
                        return (
                          <div
                            className={`absolute ${isSwitchOrLed ? 'top-1/2 right-2.5 -translate-y-1/2' : 'top-[58%] left-1/2 -translate-x-1/2 -translate-y-1/2'} z-40 text-[8px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 border border-amber-300 animate-pulse flex items-center space-x-1 shadow-lg pointer-events-none whitespace-nowrap`}
                            style={{ transform: isSwitchOrLed ? `translateY(-50%) scale(${scale})` : `translate(-50%, -50%) scale(${scale})` }}
                            title={titleText}
                          >
                            <i className="fas fa-plug-circle-xmark text-[7.5px]"></i>
                            <span>OFFLINE</span>
                          </div>
                        );
                      }

                      // Standard full pill centered directly over the value area (for switch/LED placed over the right-hand toggle/lamp)
                      return (
                        <div
                          className={`absolute ${isSwitchOrLed ? 'top-1/2 right-2 -translate-y-1/2' : 'top-[58%] left-1/2 -translate-x-1/2 -translate-y-1/2'} z-40 text-[9px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 border border-amber-300 font-bold shadow-xl animate-pulse flex items-center space-x-1.5 pointer-events-none whitespace-nowrap`}
                          style={{ transform: isSwitchOrLed ? `translateY(-50%) scale(${scale < 1 ? scale : 1})` : `translate(-50%, -50%) scale(${scale < 1 ? scale : 1})` }}
                          title={titleText}
                        >
                          <i className="fas fa-plug-circle-xmark text-[9px] text-slate-950"></i>
                          <span>OFFLINE ({telemetryStatus.secondsSinceUpdate || 10}s)</span>
                        </div>
                      );
                    })()}

                    {/* Rx Received Timestamp Badge */}
                    {showRx && panel.type !== PanelType.TEXT_INPUT && pos.w >= 85 && pos.h >= 40 && (
                      <div
                        className="absolute bottom-1 right-1.5 z-30 pointer-events-none transition-all"
                        title={`Last received: ${lastRxTime}`}
                      >
                        <span className="text-[7.5px] font-mono text-emerald-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-emerald-500/40 shadow-sm backdrop-blur-md">
                          <i className="fas fa-arrow-down text-[6px] text-emerald-400"></i>
                          <span>Rx {format24HourTime(lastRxTime)}</span>
                        </span>
                      </div>
                    )}

                    {/* Tx Sent Timestamp Badge */}
                    {showTx && panel.type !== PanelType.TEXT_INPUT && pos.w >= 85 && pos.h >= 40 && (
                      <div
                        className={`absolute bottom-1 z-30 pointer-events-none transition-all ${showRx ? 'right-[76px]' : 'right-1.5'
                          }`}
                        title={`Last transmitted: ${lastTxTime}`}
                      >
                        <span className="text-[7.5px] font-mono text-amber-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-amber-500/40 shadow-sm backdrop-blur-md">
                          <i className="fas fa-arrow-up text-[6px] text-amber-400"></i>
                          <span>Tx {format24HourTime(lastTxTime)}</span>
                        </span>
                      </div>
                    )}
                    {/* Element Content Renderers */}
                    {panel.type === PanelType.STATIC_TEXT ? (
                      (() => {
                        const align = panel.textAlign || 'center';
                        const isWrap = panel.textWrap !== false;
                        const alignClass =
                          align === 'left'
                            ? 'text-left items-start'
                            : align === 'right'
                              ? 'text-right items-end'
                              : align === 'justify'
                                ? 'text-justify items-stretch'
                                : 'text-center items-center';

                        return (
                          <div
                            className={`w-full h-full flex flex-col justify-center p-2 font-bold overflow-hidden select-text ${alignClass}`}
                            style={{
                              fontSize: `${panel.fontSize || 16}px`,
                              color: panel.textColor || '#38bdf8',
                              textAlign: align,
                              textShadow: panel.shadowEnabled
                                ? `0 0 ${panel.shadowIntensity ?? 12}px ${panel.shadowColor || panel.textColor || '#38bdf8'}, 0 0 ${Math.round((panel.shadowIntensity ?? 12) / 2)}px ${panel.shadowColor || panel.textColor || '#38bdf8'}, 0 2px 4px rgba(0, 0, 0, 0.9)`
                                : undefined
                            }}
                          >
                            <span
                              className={`w-full ${isWrap ? 'break-words' : 'truncate'}`}
                              style={{
                                whiteSpace: isWrap ? 'pre-wrap' : 'pre',
                                wordBreak: isWrap ? 'break-word' : 'normal',
                                overflowWrap: isWrap ? 'break-word' : 'normal',
                                textAlign: align,
                                lineHeight: 1.35
                              }}
                            >
                              {panel.staticText || panel.panelName || 'STATIC LABEL'}
                            </span>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.BUTTON ? (
                      /* Tactile HMI Action Button: Momentary, Toggle, Set Bit, Reset Bit */
                      (() => {
                        const btnAction = panel.buttonAction || (panel.buttonPayload === 'TOGGLE' ? 'toggle' : 'momentary');
                        const isMomentary = btnAction === 'momentary';
                        const isToggle = btnAction === 'toggle';
                        const isSetBit = btnAction === 'set_bit';
                        const isResetBit = btnAction === 'reset_bit';

                        const isPressed = pressedButtonPanelId === panel.panelId;
                        const onVal = panel.payloadOn !== undefined && panel.payloadOn !== '' ? panel.payloadOn : (panel.buttonPayload ?? '1');
                        const offVal = panel.payloadOff !== undefined && panel.payloadOff !== '' ? panel.payloadOff : '0';
                        const onValStr = String(onVal);

                        const isLiveOn = liveValue !== undefined && liveValue !== null && String(liveValue) === onValStr;
                        const isBtnActive = (isMomentary && isPressed) || (!isMomentary && isLiveOn);

                        // Determine visible button label for all 4 functions
                        let buttonLabel = panel.panelName || 'PUSH BUTTON';
                        if (isMomentary || isToggle) {
                          buttonLabel = isBtnActive
                            ? (panel.payloadOnText || panel.panelName || 'ON / RUNNING')
                            : (panel.payloadOffText || panel.panelName || 'OFF / STOPPED');
                        } else if (isSetBit) {
                          buttonLabel = panel.payloadOnText || panel.buttonText || panel.panelName || 'SET';
                        } else if (isResetBit) {
                          buttonLabel = panel.payloadOffText || panel.buttonText || panel.panelName || 'RESET';
                        }

                        const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();

                        const handleTriggerPressDown = () => {
                          if (effectiveEditMode || isInterlocked || !onPublish || !targetTopic) return;
                          if (isMomentary) {
                            setPressedButtonPanelId(panel.panelId);
                            onPublish(targetTopic, formatPublishPayload(onVal, panel));
                          }
                        };

                        const handleTriggerRelease = () => {
                          const wasPressed = pressedButtonPanelId === panel.panelId;
                          if (wasPressed) {
                            setPressedButtonPanelId(null);
                          }
                          if (effectiveEditMode || !onPublish || !targetTopic) return;
                          if (isMomentary && wasPressed) {
                            onPublish(targetTopic, formatPublishPayload(offVal, panel));
                          }
                        };

                        const handleTriggerClick = (e: React.MouseEvent) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (effectiveEditMode || isInterlocked || isOverCommunityLimit || !onPublish || !targetTopic) return;

                          if (isToggle) {
                            const now = Date.now();
                            if (now - (lastToggleClickTimeRef.current[panel.panelId] || 0) < 400) return;
                            lastToggleClickTimeRef.current[panel.panelId] = now;

                            const nextPayload = isLiveOn ? offVal : onVal;
                            publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(nextPayload, panel));
                          } else if (isSetBit) {
                            publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(onVal, panel));
                          } else if (isResetBit) {
                            publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(offVal, panel));
                          }
                        };

                        return (
                          <div className="w-full h-full p-1.5 flex items-center justify-center select-none overflow-hidden">
                            <button
                              type="button"
                              disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                              onClick={handleTriggerClick}
                              onMouseDown={handleTriggerPressDown}
                              onMouseUp={handleTriggerRelease}
                              onMouseLeave={handleTriggerRelease}
                              onTouchStart={handleTriggerPressDown}
                              onTouchEnd={handleTriggerRelease}
                              onTouchCancel={handleTriggerRelease}
                              className={`w-full h-full border-2 transition-all flex items-center justify-center space-x-2 px-3 py-1 group/btn ${isPressed ? 'scale-95 shadow-inner' : 'active:scale-95 shadow-md'
                                } ${isInterlocked ? 'cursor-not-allowed pointer-events-none opacity-50' : 'cursor-pointer'} ${panel.buttonStyle === 'square'
                                  ? 'rounded-none'
                                  : panel.buttonStyle === 'pill'
                                    ? 'rounded-full'
                                    : panel.buttonStyle === 'circular'
                                      ? 'rounded-full aspect-square'
                                      : panel.buttonStyle === 'bevel'
                                        ? 'rounded-lg border-b-4 border-r-4'
                                        : panel.buttonStyle === 'glossy'
                                          ? 'rounded-xl bg-gradient-to-b from-sky-400/20 via-sky-900/40 to-slate-950 border-sky-400/50'
                                          : 'rounded-xl'
                                }`}
                              style={{
                                backgroundColor: isBtnActive
                                  ? (panel.firstColor || '#10b981')
                                  : (effectiveBg || '#1e293b'),
                                borderColor: isBtnActive
                                  ? (panel.firstColor || '#10b981')
                                  : (effectiveBorder || '#334155'),
                                borderRadius: panel.borderRadius !== undefined ? `${panel.borderRadius}px` : undefined
                              }}
                            >
                              {(() => {
                                const btnFontSize = panel.fontSize ? Number(panel.fontSize) : 13;
                                const btnIconFontSize = Math.max(10, Math.round(btnFontSize * 0.9));
                                return (
                                  <>
                                    <div className={`w-2.5 h-2.5 rounded-full transition-transform shrink-0 ${isBtnActive
                                      ? 'bg-emerald-400 shadow-[0_0_10px_#10b981] scale-125'
                                      : isResetBit
                                        ? 'bg-rose-500 shadow-[0_0_6px_#f43f5e]'
                                        : 'bg-amber-500 shadow-[0_0_6px_#f59e0b]'
                                      }`}></div>
                                    <span
                                      className={`font-extrabold uppercase tracking-wider drop-shadow ${panel.textWrap ? 'break-words whitespace-normal leading-tight text-center' : 'truncate'}`}
                                      style={{ fontSize: `${btnFontSize}px`, color: panel.textColor || '#ffffff' }}
                                    >
                                      {buttonLabel}
                                    </span>
                                    <i
                                      className={`fas ${isMomentary ? 'fa-hand-pointer' : isToggle ? 'fa-toggle-on' : isSetBit ? 'fa-circle-check' : 'fa-circle-xmark'
                                        } text-amber-400 opacity-75 group-hover/btn:opacity-100 shrink-0`}
                                      style={{ fontSize: `${btnIconFontSize}px` }}
                                    ></i>
                                  </>
                                );
                              })()}
                            </button>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.SWITCH ? (
                      /* Industrial Toggle Switch / Rocker Button */
                      (() => {
                        const labelFontSize = panel.fontSize ? Number(panel.fontSize) : 12;
                        const statusFontSize = Math.max(9, Math.round(labelFontSize * 0.8));
                        const swWidth = typeof panel.switchSize === 'number'
                          ? panel.switchSize
                          : panel.switchSize === 'sm'
                            ? 36
                            : panel.switchSize === 'lg'
                              ? 64
                              : panel.switchSize === 'xl'
                                ? 80
                                : 48;
                        const swHeight = Math.max(18, Math.round(swWidth * 0.52));
                        const knobSize = Math.max(12, swHeight - 6);
                        const align = panel.textAlign || 'left';
                        const hasExplicitOn = panel.payloadOn !== undefined && panel.payloadOn !== '';
                        const isOn = hasExplicitOn
                          ? String(liveValue) === String(panel.payloadOn)
                          : (liveValue === true || String(liveValue) === '1' || String(liveValue).toLowerCase() === 'true');

                        return (
                          <div
                            className={`w-full h-full p-2 flex items-center px-3 overflow-hidden ${align === 'center'
                              ? 'justify-center space-x-3 text-center'
                              : align === 'right'
                                ? 'justify-between flex-row-reverse space-x-reverse space-x-2 text-right'
                                : 'justify-between space-x-2 text-left'
                              }`}
                          >
                            <div className={`flex flex-col min-w-0 ${panel.textWrap ? '' : 'truncate'}`} style={{ textAlign: align }}>
                              <span
                                className={`font-extrabold uppercase tracking-wider leading-tight ${panel.textWrap ? 'break-words whitespace-normal' : 'truncate'
                                  }`}
                                style={{
                                  fontSize: `${labelFontSize}px`,
                                  color: panel.textColor || '#cbd5e1'
                                }}
                              >
                                {panel.panelName}
                              </span>
                              <span
                                className={`font-mono font-bold leading-tight mt-0.5 truncate ${isOn ? 'text-emerald-400' : 'text-slate-400'
                                  }`}
                                style={{ fontSize: `${statusFontSize}px` }}
                              >
                                {isOn ? (panel.payloadOnText || 'STATE: ON') : (panel.payloadOffText || 'STATE: OFF')}
                              </span>
                            </div>

                            <div
                              onClick={(e) => {
                                if (effectiveEditMode || isInterlocked || isOverCommunityLimit) return;
                                e.stopPropagation();
                                const now = Date.now();
                                if (now - (lastToggleClickTimeRef.current[panel.panelId] || 0) < 400) return;
                                lastToggleClickTimeRef.current[panel.panelId] = now;

                                const targetVal = isOn ? (panel.payloadOff ?? '0') : (panel.payloadOn ?? '1');
                                const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim() || panel.panelId;
                                if (onPublish && targetTopic) {
                                  publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(targetVal, panel));
                                }
                              }}
                              className={`border-2 transition-all flex items-center shrink-0 ${isInterlocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${isOn
                                ? 'bg-emerald-500/20 border-emerald-500 justify-end'
                                : 'bg-slate-900 border-slate-700 justify-start'
                                }`}
                              style={{
                                width: `${swWidth}px`,
                                height: `${swHeight}px`,
                                borderRadius: `${swHeight}px`,
                                padding: '2px'
                              }}
                            >
                              <div
                                className={`rounded-full shadow-md transition-all ${isOn
                                  ? 'bg-emerald-400 shadow-[0_0_10px_#10b981]'
                                  : 'bg-slate-500'
                                  }`}
                                style={{
                                  width: `${knobSize}px`,
                                  height: `${knobSize}px`
                                }}
                              />
                            </div>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.FLEET_CLIENT_CARD ? (
                      /* Multi-Client Central Fleet Tile */
                      <FleetClientCard
                        panel={panel}
                        latestValues={latestValues}
                        brokerStatusMap={store.brokerStatusMap}
                        effectiveEditMode={effectiveEditMode}
                        onSelectDashboard={onSelectDashboard}
                        onOpenAssignModal={(p) => setAssignFleetModalPanel(p)}
                        allConnections={appState.connections}
                      />
                    ) : panel.type === PanelType.SCREEN_JUMP ? (
                      /* Screen Navigation Button */
                      (() => {
                        const isReturnBtn = panel.panelId?.includes('_return_btn_') || panel.panelName === 'Return to Master Fleet';
                        const jumpFontSize = isReturnBtn ? 10 : (panel.fontSize ? Number(panel.fontSize) : 13);
                        const iconFontSize = Math.max(9, Math.round(jumpFontSize * 0.85));
                        const alignJustify = panel.textAlign === 'center' ? 'justify-center' : panel.textAlign === 'right' ? 'justify-end' : 'justify-between';
                        return (
                          <div className={`w-full h-full ${isReturnBtn ? 'p-1' : 'p-1.5'} flex items-center justify-center overflow-hidden`}>
                            <button
                              type="button"
                              disabled={effectiveEditMode || isOverCommunityLimit}
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (effectiveEditMode || isOverCommunityLimit) return;
                                handlePanelInteract(panel);
                              }}
                              style={{
                                backgroundColor: effectiveBg,
                                borderColor: effectiveBorder,
                                color: panel.textColor || '#e0f2fe',
                                fontSize: `${jumpFontSize}px`,
                                letterSpacing: isReturnBtn ? '-0.02em' : undefined
                              }}
                              className={`w-full h-full rounded-xl bg-gradient-to-r from-sky-900/80 to-indigo-900/80 hover:from-sky-700 hover:to-indigo-700 border-2 border-sky-400 text-sky-100 font-extrabold uppercase ${isReturnBtn ? 'px-2 py-0.5 tracking-tight' : 'px-3 py-1 tracking-wider'} flex items-center ${alignJustify} shadow-lg active:scale-95 transition-all cursor-pointer`}
                            >
                              <div className={`flex items-center ${isReturnBtn ? 'space-x-1.5' : 'space-x-2'} ${panel.textWrap ? 'min-w-0 flex-1' : 'truncate'}`}>
                                <i
                                  className="fas fa-desktop text-sky-400 shrink-0"
                                  style={{ fontSize: `${iconFontSize}px`, color: panel.textColor ? `${panel.textColor}dd` : undefined }}
                                ></i>
                                <span className={panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate whitespace-nowrap'} style={{ color: panel.textColor || '#e0f2fe' }}>
                                  {panel.panelName || 'JUMP SCREEN'}
                                </span>
                              </div>
                              <i
                                className={`fas fa-arrow-right text-sky-400 shrink-0 ${isReturnBtn ? 'ml-1' : 'ml-1.5'}`}
                                style={{ fontSize: `${iconFontSize}px`, color: panel.textColor ? `${panel.textColor}dd` : undefined }}
                              ></i>
                            </button>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.SLIDER ? (
                      /* Interactive Range Slider Element */
                      <div className="w-full h-full p-2 flex flex-col justify-between overflow-hidden">
                        <div className={`flex ${panel.textWrap ? 'items-start' : 'items-center'} justify-between mb-0.5 gap-1`}>
                          <div className="flex items-center space-x-1.5 min-w-0 flex-1">
                            <span
                              className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight min-w-0 flex-1' : 'truncate'
                                }`}
                              style={{ color: panel.textColor || '#cbd5e1' }}
                            >
                              {panel.panelName || 'SLIDER'}
                            </span>
                            {panel.showActiveZoneName && (() => {
                              const rawNum = liveValue !== undefined && liveValue !== null ? Number(liveValue) : NaN;
                              const currentSliderVal = sliderValues[panel.panelId] !== undefined
                                ? sliderValues[panel.panelId]
                                : (Number.isFinite(rawNum) ? rawNum : (panel.payloadMin ?? 0));
                              const resolvedSlider = getResolvedZones(panel);
                              const matchedSlider = getZoneForValue(currentSliderVal, resolvedSlider);
                              if (matchedSlider?.zone?.label) {
                                return (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold uppercase tracking-wider border shrink-0 transition-all shadow-sm"
                                    style={{
                                      backgroundColor: `${matchedSlider.zone.color}18`,
                                      borderColor: `${matchedSlider.zone.color}60`,
                                      color: matchedSlider.zone.color
                                    }}
                                  >
                                    {matchedSlider.zone.label}
                                  </span>
                                );
                              }
                              return null;
                            })()}
                          </div>
                          {(() => {
                            const sliderValueFontSize = panel.fontSize ? Number(panel.fontSize) : 12;
                            const rawSliderNum = liveValue !== undefined && liveValue !== null ? Number(liveValue) : NaN;
                            const numericSliderVal = sliderValues[panel.panelId] !== undefined
                              ? sliderValues[panel.panelId]
                              : (Number.isFinite(rawSliderNum) ? rawSliderNum : (panel.payloadMin ?? 0));
                            const sliderDisplayVal = formatProcessValue(numericSliderVal, panel.decimalPrecision ?? 2);
                            return (
                              <span
                                className="font-extrabold font-mono text-sky-400 bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 rounded-md shrink-0"
                                style={{ fontSize: `${sliderValueFontSize}px` }}
                              >
                                {sliderDisplayVal}
                                {panel.unit ? ` ${panel.unit}` : ''}
                              </span>
                            );
                          })()}
                        </div>

                        <div className="relative w-full my-1 flex flex-col justify-center">
                          <input
                            type="range"
                            disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                            min={panel.payloadMin ?? 0}
                            max={panel.payloadMax ?? 100}
                            step={panel.sliderStep || 1}
                            value={(() => {
                              if (sliderValues[panel.panelId] !== undefined) return sliderValues[panel.panelId];
                              const n = liveValue !== undefined && liveValue !== null ? Number(liveValue) : NaN;
                              return Number.isFinite(n) ? n : (panel.payloadMin ?? 0);
                            })()}
                            onChange={(e) => {
                              if (isInterlocked || isOverCommunityLimit) return;
                              const val = Number(e.target.value);
                              setSliderValues(prev => ({ ...prev, [panel.panelId]: val }));
                              const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                              if (onPublish && targetTopic && !panel.confirmPublish) {
                                const now = Date.now();
                                const lastSent = sliderPublishTimerRef.current[panel.panelId] || 0;
                                if (now - lastSent >= 50) {
                                  sliderPublishTimerRef.current[panel.panelId] = now;
                                  onPublish(targetTopic, formatPublishPayload(val, panel));
                                }
                              }
                            }}
                            onMouseUp={(e) => {
                              if (isInterlocked || isOverCommunityLimit) return;
                              const val = Number((e.target as HTMLInputElement).value);
                              setSliderValues(prev => {
                                const next = { ...prev };
                                delete next[panel.panelId];
                                return next;
                              });
                              const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                              if (onPublish && targetTopic) {
                                publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(val, panel));
                              }
                            }}
                            onTouchEnd={(e) => {
                              if (isInterlocked || isOverCommunityLimit) return;
                              const val = Number((e.target as HTMLInputElement).value);
                              setSliderValues(prev => {
                                const next = { ...prev };
                                delete next[panel.panelId];
                                return next;
                              });
                              const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                              if (onPublish && targetTopic) {
                                publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(val, panel));
                              }
                            }}
                            onMouseDown={(e) => {
                              if (effectiveEditMode) {
                                handlePanelSelect(panel.panelId, e.shiftKey || e.ctrlKey || e.metaKey);
                              } else {
                                e.stopPropagation();
                              }
                            }}
                            onTouchStart={(e) => {
                              if (effectiveEditMode) {
                                handlePanelSelect(panel.panelId, false);
                              } else {
                                e.stopPropagation();
                              }
                            }}
                            className={`w-full h-2 bg-slate-900 rounded-lg appearance-none transition-all border border-slate-700/80 ${isInterlocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer accent-sky-400 hover:accent-sky-300'}`}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 px-0.5">
                          <span>{panel.payloadMin ?? 0}</span>
                          <span>{panel.payloadMax ?? 100}</span>
                        </div>
                      </div>
                    ) : panel.type === PanelType.PROGRESS || (panel.type as string) === 'progress_bar' ? (
                      /* Visual Progress Bar Element */
                      ((rawMin: number, rawMax: number) => {
                        const min = Number.isFinite(Number(rawMin)) ? Number(rawMin) : 0;
                        const max = Number.isFinite(Number(rawMax)) && Number(rawMax) > min ? Number(rawMax) : min + 100;
                        let rawNum = Number(liveValue !== undefined ? liveValue : min);
                        if (panel.enableDecimalScaling) {
                          const frac = panel.scaleFractionDigits !== undefined ? Number(panel.scaleFractionDigits) : 2;
                          const divisor = panel.scaleDivisor ? Number(panel.scaleDivisor) : Math.pow(10, frac);
                          if (divisor > 0 && !isNaN(rawNum)) rawNum = rawNum / divisor;
                        }
                        const numVal = Number.isFinite(rawNum) ? rawNum : min;
                        const range = (max - min) || 1;
                        const pct = Math.max(0, Math.min(100, ((numVal - min) / range) * 100));
                        const resolvedProgress = getResolvedZones(panel);
                        const matchedProgress = getZoneForValue(numVal, resolvedProgress);
                        const barColor = matchedProgress.zone.color;
                        const progressFontSize = panel.fontSize ? Number(panel.fontSize) : 12;

                        return (
                          <div className="w-full h-full p-2 flex flex-col justify-between overflow-hidden">
                            <div className={`flex ${panel.textWrap ? 'items-start' : 'items-center'} justify-between mb-0.5 gap-1`}>
                              <div className="flex items-center space-x-1.5 min-w-0 flex-1">
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'
                                    }`}
                                  style={{ color: panel.textColor || '#cbd5e1' }}
                                >
                                  {panel.panelName || 'PROGRESS'}
                                </span>
                                {panel.showActiveZoneName && matchedProgress?.zone?.label && (
                                  <span
                                    className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold uppercase tracking-wider border shrink-0 transition-all shadow-sm"
                                    style={{
                                      backgroundColor: `${barColor}18`,
                                      borderColor: `${barColor}60`,
                                      color: barColor
                                    }}
                                  >
                                    {matchedProgress.zone.label}
                                  </span>
                                )}
                              </div>
                              <span
                                className="font-extrabold font-mono text-sky-400 bg-sky-500/10 border border-sky-500/20 px-1.5 py-0.5 rounded-md shrink-0"
                                style={{ fontSize: `${progressFontSize}px` }}
                              >
                                {Math.round(pct)}%
                              </span>
                            </div>

                            <div className="w-full h-3 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800 my-1 shadow-inner">
                              <div
                                className="h-full rounded-full transition-all duration-300 ease-out shadow-sm"
                                style={{ width: `${pct}%`, backgroundColor: barColor }}
                              />
                            </div>

                            <div className="flex justify-between font-mono text-slate-500 px-0.5" style={{ fontSize: `${Math.max(9, Math.round(progressFontSize * 0.8))}px` }}>
                              <span>{formatProcessValue(numVal, panel.enableDecimalScaling ? (panel.scaleFractionDigits ?? 2) : (panel.decimalPrecision ?? 2))} {panel.unit || ''}</span>
                              <span>Max: {max}</span>
                            </div>
                          </div>
                        );
                      })(panel.payloadMin ?? 0, panel.payloadMax ?? 100)
                    ) : panel.type === PanelType.TEXT_OUTPUT || (panel.type as string) === 'text_display' || panel.type === PanelType.LOG ? (
                      /* Text Output / Sensor Readout Display Element */
                      (() => {
                        const resolvedText = getResolvedZones(panel);
                        const min = resolvedText.min;
                        const max = resolvedText.max;
                        const isScaled = !!panel.enableDecimalScaling;
                        const fractionDigits = panel.scaleFractionDigits !== undefined ? Number(panel.scaleFractionDigits) : 2;
                        const scaleDivisor = panel.scaleDivisor ? Number(panel.scaleDivisor) : Math.pow(10, fractionDigits);
                        const effectivePrecision = isScaled
                          ? fractionDigits
                          : (panel.decimalPrecision !== undefined ? panel.decimalPrecision : (panel.decimals !== undefined ? panel.decimals : 2));

                        const rawNum = typeof liveValue === 'number' && !isNaN(liveValue) ? liveValue : parseFloat(rawStringValue);
                        const numVal = !isNaN(rawNum) && isScaled && scaleDivisor > 0 ? (rawNum / scaleDivisor) : rawNum;

                        let dynamicColor = panel.textColor || '#38bdf8';
                        let matchedTextZone: any = null;
                        if (!isNaN(numVal)) {
                          const matchedText = getZoneForValue(numVal, resolvedText);
                          dynamicColor = matchedText.zone.color;
                          matchedTextZone = matchedText.zone;
                        }

                        const outFontSize = panel.fontSize ? Number(panel.fontSize) : 16;
                        const unitFontSize = Math.max(10, Math.round(outFontSize * 0.55));

                        let valToFormat: any = liveValue !== undefined && liveValue !== null ? liveValue : (rawStringValue !== '' ? rawStringValue : 0);
                        if (isScaled && scaleDivisor > 0) {
                          const n = Number(valToFormat);
                          if (!isNaN(n)) {
                            valToFormat = n / scaleDivisor;
                          }
                        }

                        const displayVal = formatProcessValue(
                          valToFormat,
                          effectivePrecision
                        );

                        return (
                          <div className="w-full h-full p-2 flex flex-col justify-between overflow-hidden">
                            <div className="flex items-center justify-between mb-0.5 w-full gap-1">
                              <span
                                className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight min-w-0 flex-1' : 'truncate'
                                  }`}
                                style={{
                                  color: panel.textColor || '#94a3b8',
                                  textAlign: panel.textAlign || 'left'
                                }}
                              >
                                {panel.panelName || 'TEXT DISPLAY'}
                              </span>
                              {panel.showActiveZoneName && matchedTextZone?.label && (
                                <span
                                  className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold uppercase tracking-wider border shrink-0 transition-all shadow-sm"
                                  style={{
                                    backgroundColor: `${dynamicColor}18`,
                                    borderColor: `${dynamicColor}60`,
                                    color: dynamicColor
                                  }}
                                >
                                  {matchedTextZone.label}
                                </span>
                              )}
                            </div>
                            <div
                              className="flex items-baseline justify-between px-2.5 py-1.5 rounded-lg my-auto transition-all duration-300 relative"
                              style={{
                                backgroundColor: 'rgba(0, 0, 0, 0.7)',
                                borderColor: `${dynamicColor}50`,
                                borderWidth: '1px'
                              }}
                            >
                              <span
                                className={`font-bold tracking-wider truncate ${panel.digitalDisplay !== false ? 'digital-font' : ''} ${isOffline ? 'opacity-30' : ''}`}
                                style={{ fontSize: `${outFontSize}px`, color: dynamicColor }}
                              >
                                {displayVal}
                              </span>
                              {panel.unit && (
                                <span
                                  className={`font-mono font-bold ml-1.5 shrink-0 ${isOffline ? 'opacity-30' : ''}`}
                                  style={{ fontSize: `${unitFontSize}px`, color: dynamicColor }}
                                >
                                  {panel.unit}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.TEXT_INPUT ? (
                      /* Interactive Text / Numeric Input Field */
                      (() => {
                        const inHeight = panel.inputAreaHeight ? Number(panel.inputAreaHeight) : 42;
                        const inFontSize = panel.inputFontSize ? Number(panel.inputFontSize) : (panel.fontSize ? Number(panel.fontSize) : 18);
                        const btnFontSize = Math.max(11, Math.min(24, Math.round(inFontSize * 0.75)));
                        const unitFontSize = Math.max(10, Math.min(18, Math.round(inFontSize * 0.65)));
                        const labelFontSize = panel.labelFontSize ? Number(panel.labelFontSize) : 11;
                        const isScaled = !!panel.enableDecimalScaling && panel.dataType !== 'text';
                        const fractionDigits = panel.scaleFractionDigits !== undefined ? Number(panel.scaleFractionDigits) : 2;
                        const scaleDivisor = panel.scaleDivisor ? Number(panel.scaleDivisor) : Math.pow(10, fractionDigits);
                        const effectivePrecision = isScaled
                          ? fractionDigits
                          : (panel.decimalPrecision !== undefined ? panel.decimalPrecision : (panel.decimals !== undefined ? panel.decimals : 2));

                        const formatVal = (v: any) => {
                          if (panel.dataType === 'text') return String(v);
                          let num = Number(v);
                          if (isNaN(num)) return String(v);
                          if (isScaled && scaleDivisor > 0) {
                            num = num / scaleDivisor;
                          }
                          return formatProcessValue(num, effectivePrecision);
                        };

                        const displayValue = focusedInputPanelId === panel.panelId
                          ? (textInputValues[panel.panelId] ?? '')
                          : (liveValue !== undefined && liveValue !== null
                            ? formatVal(liveValue)
                            : (textInputValues[panel.panelId] ?? ''));

                        const hasLimits = panel.dataType !== 'text' && (panel.payloadMin !== undefined || panel.payloadMax !== undefined);
                        const limitsStr = hasLimits ? `${panel.payloadMin ?? 0}..${panel.payloadMax ?? 100}` : '';
                        const showLimitBadge = hasLimits && pos.w >= 100;

                        const isWrap = !!panel.textWrap;
                        const align = panel.textAlign || 'left';
                        const alignClass = align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';

                        const isHorizontallyLong = pos.w >= 260;
                        const isSlim = pos.h < 65;
                        // Auto-adjust telemetry badges: stack Tx just below Rx when width is constrained and element is not slim,
                        // so that the element title does not wrap excessively and push out of bounds.
                        const shouldStackBadges = showTx && showRx && !isHorizontallyLong && !isSlim;

                        let inputPaddingRight = 10;
                        if (panel.unit && showLimitBadge) {
                          const badgeWidth = limitsStr.length * 5.2 + 10;
                          const unitWidth = String(panel.unit).length * 7.5;
                          inputPaddingRight = Math.max(36, Math.round(Math.max(badgeWidth, unitWidth) + 14));
                        } else if (panel.unit) {
                          inputPaddingRight = Math.max(24, Math.round(String(panel.unit).length * 8 + 12));
                        } else if (showLimitBadge) {
                          inputPaddingRight = Math.max(32, Math.round(limitsStr.length * 5.4 + 14));
                        }

                        return (
                          <div
                            className="w-full h-full p-2 flex flex-col justify-between overflow-hidden"
                            onMouseDown={(e) => {
                              if (effectiveEditMode) {
                                e.stopPropagation();
                                handlePanelSelect(panel.panelId, e.shiftKey || e.ctrlKey || e.metaKey);
                              }
                            }}
                          >
                            {/* Header: Title on Left, Rx/Tx on Right */}
                            <div className={`flex ${isWrap || shouldStackBadges ? 'items-start' : 'items-center'} justify-between mb-0.5 gap-1.5 min-w-0 w-full`}>
                              <div className="flex-1 min-w-0 pr-1 flex items-center space-x-1.5">
                                <span
                                  className={`font-bold uppercase tracking-wider block ${alignClass} ${isWrap
                                    ? 'break-words whitespace-normal leading-tight line-clamp-2 min-w-0 flex-1'
                                    : 'truncate'
                                    }`}
                                  style={{
                                    fontSize: `${labelFontSize}px`,
                                    color: panel.textColor || '#94a3b8'
                                  }}
                                  title={panel.panelName || 'TEXT INPUT'}
                                >
                                  {panel.panelName || 'TEXT INPUT'}
                                </span>
                                {panel.showActiveZoneName && (() => {
                                  let rawN = liveValue !== undefined && liveValue !== null ? Number(liveValue) : NaN;
                                  if (!isNaN(rawN) && isScaled && scaleDivisor > 0) {
                                    rawN = rawN / scaleDivisor;
                                  }
                                  if (!isNaN(rawN)) {
                                    const resolvedInput = getResolvedZones(panel);
                                    const matchedInput = getZoneForValue(rawN, resolvedInput);
                                    if (matchedInput?.zone?.label) {
                                      return (
                                        <span
                                          className="px-1.5 py-0.2 rounded text-[7.5px] font-mono font-bold uppercase tracking-wider border shrink-0 transition-all shadow-sm"
                                          style={{
                                            backgroundColor: `${matchedInput.zone.color}18`,
                                            borderColor: `${matchedInput.zone.color}60`,
                                            color: matchedInput.zone.color
                                          }}
                                        >
                                          {matchedInput.zone.label}
                                        </span>
                                      );
                                    }
                                  }
                                  return null;
                                })()}
                              </div>

                              {/* Rx & Tx Badges in header row with intelligent auto-adjust */}
                              {(showTx || showRx) && pos.w >= 85 && (
                                <div
                                  className={`shrink-0 select-none ${
                                    shouldStackBadges
                                      ? 'flex flex-col items-end gap-0.5'
                                      : 'flex items-center gap-1'
                                  }`}
                                >
                                  {shouldStackBadges ? (
                                    <>
                                      {/* Rx on top, Tx directly below Rx */}
                                      {showRx && (
                                        <span
                                          className="text-[7.5px] font-mono text-emerald-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-emerald-500/40 shadow-sm backdrop-blur-md whitespace-nowrap"
                                          title={`Last received: ${lastRxTime}`}
                                        >
                                          <i className="fas fa-arrow-down text-[6px] text-emerald-400"></i>
                                          <span>Rx {format24HourTime(lastRxTime)}</span>
                                        </span>
                                      )}
                                      {showTx && (
                                        <span
                                          className="text-[7.5px] font-mono text-amber-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-amber-500/40 shadow-sm backdrop-blur-md whitespace-nowrap"
                                          title={`Last transmitted: ${lastTxTime}`}
                                        >
                                          <i className="fas fa-arrow-up text-[6px] text-amber-400"></i>
                                          <span>Tx {format24HourTime(lastTxTime)}</span>
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <>
                                      {showTx && (
                                        <span
                                          className="text-[7.5px] font-mono text-amber-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-amber-500/40 shadow-sm backdrop-blur-md whitespace-nowrap"
                                          title={`Last transmitted: ${lastTxTime}`}
                                        >
                                          <i className="fas fa-arrow-up text-[6px] text-amber-400"></i>
                                          <span>Tx {format24HourTime(lastTxTime)}</span>
                                        </span>
                                      )}
                                      {showRx && (
                                        <span
                                          className="text-[7.5px] font-mono text-emerald-300 font-semibold flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-emerald-500/40 shadow-sm backdrop-blur-md whitespace-nowrap"
                                          title={`Last received: ${lastRxTime}`}
                                        >
                                          <i className="fas fa-arrow-down text-[6px] text-emerald-400"></i>
                                          <span>Rx {format24HourTime(lastRxTime)}</span>
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center space-x-1.5 my-auto">
                              <div className="relative flex-1 flex items-center min-w-0">
                                <input
                                  type={panel.dataType === 'text' ? 'text' : 'number'}
                                  step="any"
                                  disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                                  value={displayValue}
                                  onFocus={() => {
                                    if (isInterlocked || isOverCommunityLimit) return;
                                    setFocusedInputPanelId(panel.panelId);
                                    setTextInputValues(prev => ({
                                      ...prev,
                                      [panel.panelId]: liveValue !== undefined && liveValue !== null ? formatVal(liveValue) : (prev[panel.panelId] ?? '')
                                    }));
                                    if (textInputErrors[panel.panelId]) {
                                      setTextInputErrors(prev => ({ ...prev, [panel.panelId]: null }));
                                    }
                                  }}
                                  onBlur={() => {
                                    setFocusedInputPanelId(null);
                                  }}
                                  onChange={(e) => {
                                    if (isInterlocked) return;
                                    const val = e.target.value;
                                    setTextInputValues(prev => ({ ...prev, [panel.panelId]: val }));
                                    if (textInputErrors[panel.panelId]) {
                                      setTextInputErrors(prev => ({ ...prev, [panel.panelId]: null }));
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (isInterlocked) return;
                                    if (e.key === 'Enter') {
                                      e.stopPropagation();
                                      const val = textInputValues[panel.panelId] ?? (liveValue !== undefined && liveValue !== null ? formatVal(liveValue) : '');
                                      const ok = handleSendTextInput(panel, val);
                                      if (ok) {
                                        (e.target as HTMLInputElement).blur();
                                      }
                                    } else if (e.key === 'Escape') {
                                      e.stopPropagation();
                                      setFocusedInputPanelId(null);
                                      setTextInputValues(prev => {
                                        const next = { ...prev };
                                        delete next[panel.panelId];
                                        return next;
                                      });
                                      (e.target as HTMLInputElement).blur();
                                    }
                                  }}
                                  onMouseDown={(e) => {
                                    if (!effectiveEditMode && !isInterlocked) e.stopPropagation();
                                  }}
                                  onTouchStart={(e) => {
                                    if (!effectiveEditMode && !isInterlocked) e.stopPropagation();
                                  }}
                                  onClick={(e) => {
                                    if (!effectiveEditMode && !isInterlocked) e.stopPropagation();
                                  }}
                                  placeholder={panel.dataType === 'text' ? 'Enter text...' : `Value (${panel.payloadMin ?? 0} - ${panel.payloadMax ?? 100})...`}
                                  style={{
                                    height: `${inHeight}px`,
                                    fontSize: `${inFontSize}px`,
                                    paddingRight: `${inputPaddingRight}px`
                                  }}
                                  className={`w-full bg-black/80 border text-amber-300 font-mono rounded-lg px-2.5 outline-none min-w-0 transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${isInterlocked ? 'cursor-not-allowed bg-slate-900/40 opacity-50' : ''
                                    } ${focusedInputPanelId === panel.panelId
                                      ? 'border-amber-400 ring-1 ring-amber-400/50 shadow-[0_0_8px_rgba(245,158,11,0.25)]'
                                      : 'border-slate-700 hover:border-slate-600'
                                    }`}
                                />

                                {/* Limit Viewer badge & Unit Badge inside input on the right (stacked vertically: unit on top, limit viewer below it) */}
                                {(showLimitBadge || panel.unit) && (
                                  <div className="absolute right-2 top-0 bottom-0 flex flex-col items-center justify-center pointer-events-none select-none">
                                    {panel.unit && (
                                      <span
                                        className="font-mono font-bold text-sky-400 whitespace-nowrap leading-none"
                                        style={{
                                          fontSize: showLimitBadge
                                            ? `${Math.max(9, Math.min(13, Math.round(unitFontSize * 0.9)))}px`
                                            : `${unitFontSize}px`
                                        }}
                                      >
                                        {panel.unit}
                                      </span>
                                    )}
                                    {showLimitBadge && (
                                      <span
                                        className={`font-mono text-slate-400 bg-slate-900/80 border border-slate-700/50 rounded-[2.5px] shadow-sm whitespace-nowrap leading-none ${panel.unit ? 'px-1 py-0 mt-0.5' : 'px-1.5 py-0.5'
                                          }`}
                                        style={{
                                          fontSize: panel.unit
                                            ? `${Math.max(7.5, Math.min(9.5, Math.round(unitFontSize * 0.65)))}px`
                                            : `${Math.max(8.5, Math.min(12, Math.round(unitFontSize * 0.75)))}px`
                                        }}
                                        title={`Allowed Range: ${panel.payloadMin ?? 0} to ${panel.payloadMax ?? 100}`}
                                      >
                                        {limitsStr}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                                style={{
                                  height: `${inHeight}px`,
                                  fontSize: `${btnFontSize}px`
                                }}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  if (!effectiveEditMode && !isInterlocked && !isOverCommunityLimit) e.stopPropagation();
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isInterlocked || isOverCommunityLimit) return;
                                  const val = textInputValues[panel.panelId] ?? (liveValue !== undefined && liveValue !== null ? formatVal(liveValue) : '');
                                  const ok = handleSendTextInput(panel, val);
                                  if (ok) {
                                    if (document.activeElement instanceof HTMLElement) {
                                      document.activeElement.blur();
                                    }
                                  }
                                }}
                                className={`px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg transition-transform active:scale-95 shrink-0 flex items-center space-x-1.5 ${isInterlocked ? 'cursor-not-allowed opacity-50 pointer-events-none' : 'cursor-pointer'
                                  }`}
                              >
                                <span>Send</span>
                                <i className="fas fa-paper-plane" style={{ fontSize: `${Math.max(9, Math.round(btnFontSize * 0.75))}px` }}></i>
                              </button>
                            </div>

                            {textInputErrors[panel.panelId] && (
                              <span className="text-[9px] text-rose-400 font-semibold truncate block mt-0.5">
                                {textInputErrors[panel.panelId]}
                              </span>
                            )}
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.LED ? (
                      /* Fan / Status Indicator Lamp */
                      ((isOn: boolean) => {
                        const activeIcon = isOn ? (panel.iconOn || 'fa-fan') : (panel.iconOff || 'fa-fan');
                        const activeColor = isOn ? (panel.iconColorOn || '#10b981') : (panel.iconColorOff || '#64748b');
                        const isAnimate = isOn 
                          ? (panel.rotateOn !== undefined ? !!panel.rotateOn : (panel.iconOn ? ['fan', 'gears', 'gear', 'pump', 'spinner', 'cog'].some(w => panel.iconOn?.includes(w)) : true)) 
                          : !!panel.rotateOff;
                        const isFlash = isOn ? !!panel.flashOn : !!panel.flashOff;
                        const animSpeed = isOn 
                          ? (panel.animSpeedOn ?? panel.iconAnimSpeed ?? 'medium') 
                          : (panel.animSpeedOff ?? panel.iconAnimSpeed ?? 'medium');

                        const labelFontSize = panel.fontSize ? Number(panel.fontSize) : 12;
                        const statusFontSize = Math.max(9, Math.round(labelFontSize * 0.8));
                        const iconPx = panel.iconSize ? Number(panel.iconSize) : 24;
                        const boxSize = Math.max(iconPx + 10, 32);
                        const align = panel.textAlign || 'left';

                        return (
                          <div
                            className={`w-full h-full p-2 flex items-center overflow-hidden ${align === 'center'
                              ? 'justify-center space-x-3 text-center'
                              : align === 'right'
                                ? 'justify-between flex-row-reverse space-x-reverse space-x-2 text-right'
                                : 'justify-between space-x-2 text-left'
                              }`}
                          >
                            <div className={`flex flex-col min-w-0 ${panel.textWrap ? '' : 'truncate'}`} style={{ textAlign: align }}>
                              <span
                                className={`font-bold leading-tight ${panel.textWrap ? 'break-words whitespace-normal' : 'truncate'}`}
                                style={{
                                  fontSize: `${labelFontSize}px`,
                                  color: panel.textColor || '#cbd5e1'
                                }}
                              >
                                {panel.panelName}
                              </span>
                              <span
                                className="font-mono text-slate-400 leading-tight mt-0.5 truncate"
                                style={{ fontSize: `${statusFontSize}px` }}
                              >
                                {isOn ? (panel.payloadOnText || 'RUNNING') : (panel.payloadOffText || 'STOPPED')}
                              </span>
                            </div>
                            <div
                              className="rounded-xl flex items-center justify-center shrink-0 border transition-all"
                              style={{
                                width: `${boxSize}px`,
                                height: `${boxSize}px`,
                                fontSize: `${iconPx}px`,
                                backgroundColor: isOn
                                  ? `${activeColor}25`
                                  : '#1e293b',
                                borderColor: isOn
                                  ? activeColor
                                  : '#334155',
                                color: activeColor
                              }}
                            >
                              <SmartIcon icon={activeIcon} isAnimate={isAnimate} isFlash={isFlash} speed={animSpeed} />
                            </div>
                          </div>
                        );
                      })((panel.payloadOn !== undefined && panel.payloadOn !== '')
                        ? String(liveValue) === String(panel.payloadOn)
                        : (liveValue === true || String(liveValue) === '1' || String(liveValue).toLowerCase() === 'true'))
                    ) : panel.type === PanelType.COMBO_BOX ? (
                      /* Combo Box Dropdown Element */
                      (() => {
                        const selectFontSize = panel.fontSize ? Number(panel.fontSize) : 13;
                        return (
                          <div className="w-full h-full p-2 flex flex-col justify-between overflow-hidden">
                            <span className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#94a3b8' }}>
                              {panel.panelName}
                            </span>
                            <select
                              disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                              value={rawStringValue}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                e.stopPropagation();
                                if (isInterlocked || isOverCommunityLimit) return;
                                const selectedVal = e.target.value;
                                const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                                if (onPublish && targetTopic) publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(selectedVal, panel));
                              }}
                              style={{ color: panel.textColor || '#fcd34d', fontSize: `${selectFontSize}px` }}
                              className={`w-full bg-slate-950 border border-slate-700 font-bold rounded-lg px-2 py-1.5 outline-none font-mono ${isInterlocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                                }`}
                            >
                              <option value="" disabled className="text-slate-500">Select option...</option>
                              {getNormalizedOptions(panel).map((opt, i) => (
                                <option key={i} value={opt.value} className="bg-slate-900 text-white">
                                  {opt.label} ({opt.value})
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.RADIO_BUTTONS || panel.type === PanelType.MULTI_STATE ? (
                      /* Radio Button Group Element */
                      (() => {
                        const radioFontSize = panel.fontSize ? Number(panel.fontSize) : 11;
                        return (
                          <div className="w-full h-full p-2 flex flex-col overflow-hidden">
                            <span className={`text-[10px] font-bold uppercase tracking-wider mb-1 ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#94a3b8' }}>
                              {panel.panelName}
                            </span>
                            <div className="flex flex-wrap gap-1.5 overflow-y-auto max-h-full">
                              {getNormalizedOptions(panel).map((opt, i) => {
                                const isActive = rawStringValue === opt.value || rawStringValue === opt.label || rawStringValue === String(i);
                                return (
                                  <button
                                    key={i}
                                    type="button"
                                    disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      if (effectiveEditMode || isInterlocked || isOverCommunityLimit) return;
                                      const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                                      if (onPublish && targetTopic) publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(opt.value, panel));
                                    }}
                                    style={{ fontSize: `${radioFontSize}px` }}
                                    className={`px-2 py-1 rounded-lg font-semibold flex items-center space-x-1.5 border transition-colors ${isInterlocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                                      } ${isActive
                                        ? 'bg-amber-500/20 text-amber-300 border-amber-500 font-bold shadow-sm'
                                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-700'
                                      }`}
                                  >
                                    <div className={`w-3 h-3 rounded-full border flex items-center justify-center shrink-0 ${isActive ? 'border-amber-400 bg-amber-400/20' : 'border-slate-600'
                                      }`}>
                                      {isActive && <div className="w-1 h-1 rounded-full bg-amber-400 shadow-[0_0_4px_#f59e0b]"></div>}
                                    </div>
                                    <span style={{ color: panel.textColor }}>{opt.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.LINE_GRAPH ? (
                      /* Line Graph Element */
                      <div className="w-full h-full p-1 flex flex-col overflow-hidden bg-[#080d16] border border-slate-800/80 rounded-xl shadow-2xl">
                        <LineGraph
                          panel={panel}
                          history={historyValues?.[panel.panelId] || (panel.topic ? historyValues?.[panel.topic] : [])}
                          historyValues={historyValues}
                          latestValues={latestValues}
                          unit={panel.unit}
                          color={panel.penColor || panel.firstColor || '#38bdf8'}
                          penThickness={panel.penThickness || 2}
                          graphType={panel.graphType || 'line'}
                          showGrid={panel.showGrid !== false}
                          fillArea={panel.fillArea !== false}
                          showMonitoringTable={panel.showMonitoringTable !== false}
                          enableDualCursor={panel.enableDualCursor}
                          pens={panel.pens}
                          payloadMin={panel.payloadMin}
                          payloadMax={panel.payloadMax}
                        />
                      </div>
                    ) : panel.type === PanelType.GAUGE ? (
                      <div className="w-full h-full p-2 flex flex-col items-center justify-between text-center overflow-hidden">
                        <span className={`text-[10px] font-bold w-full text-center shrink-0 ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#94a3b8' }}>
                          {panel.panelName || 'GAUGE'}
                        </span>
                        <div className="w-full flex-1 flex items-center justify-center overflow-hidden min-h-0">
                          <Gauge
                            value={(() => {
                              let v = typeof liveValue === 'number' && !isNaN(liveValue) ? liveValue : (liveValue !== undefined && !isNaN(Number(liveValue)) ? Number(liveValue) : 0);
                              if (panel.enableDecimalScaling) {
                                const frac = panel.scaleFractionDigits !== undefined ? Number(panel.scaleFractionDigits) : 2;
                                const divisor = panel.scaleDivisor ? Number(panel.scaleDivisor) : Math.pow(10, frac);
                                if (divisor > 0) v = v / divisor;
                              }
                              return v;
                            })()}
                            min={panel.payloadMin ?? 0}
                            max={panel.payloadMax ?? 100}
                            unit={panel.unit || ''}
                            color1={panel.firstColor || '#38bdf8'}
                            color2={panel.secondColor || '#10b981'}
                            color3={panel.thirdColor || '#f43f5e'}
                            colorZones={panel.colorZones}
                            thresholds={panel.thresholds}
                            precision={panel.enableDecimalScaling ? (panel.scaleFractionDigits ?? 2) : (panel.decimalPrecision !== undefined ? panel.decimalPrecision : 2)}
                            lowThreshold={panel.lowThreshold}
                            highThreshold={panel.highThreshold}
                            fontSize={panel.fontSize}
                            showActiveZoneName={panel.showActiveZoneName}
                          />
                        </div>
                      </div>
                    ) : panel.type === PanelType.IMAGE || panel.type === 'image' ? (
                      /* Media Asset (JPG, PNG, GIF, SVG) Element or Symbol Factory 3.0 Dynamic Symbol */
                      <div className="w-full h-full relative flex items-center justify-center overflow-hidden rounded-[inherit]">
                        {panel.symbolId || panel.symbolAnimType ? (
                          <DynamicIndustrialSymbol
                            symbolId={panel.symbolId}
                            panel={panel}
                            liveValue={liveValue}
                            latestValues={latestValues}
                            className="w-full h-full"
                            activeSubPartId={activeSubPartSelection?.panelId === panel.panelId ? activeSubPartSelection.partId : undefined}
                          />
                        ) : panel.imageUrl || panel.staticText ? (
                          <img
                            src={panel.imageUrl || panel.staticText}
                            alt={panel.panelName || 'Imported Media'}
                            className="w-full h-full pointer-events-none select-none transition-all"
                            style={{
                              objectFit: (panel.imageFit as any) || 'contain',
                              opacity: panel.opacity !== undefined ? panel.opacity : 1
                            }}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-purple-400/70 p-2">
                            <i className="fas fa-file-image text-2xl mb-1"></i>
                            <span className="text-[10px] font-bold">No Image Source</span>
                          </div>
                        )}
                      </div>
                    ) : panel.type === PanelType.CLOCK || (panel.type as string) === 'clock' ? (
                      /* Realtime Date & Time Clock Widget */
                      <LiveClockWidget panel={panel} />
                    ) : panel.type === PanelType.ALARM_LOG || (panel.type as string) === 'alarm_log' ? (
                      /* Alarm Historian Live Log Canvas Widget */
                      <AlarmHistorianWidget panel={panel} onAckAlarm={store.handleAcknowledgeAlarm} />
                    ) : panel.type === PanelType.CANVAS_3D || (panel.type as string) === 'canvas_3d' ? (
                      /* Embedded 3D Assembly Viewport — independent WebGL renderer per widget.
                         Transparent background so the 3D model floats over the 2D canvas.
                         Tags are auto-matched by ID with no remapping required. */
                      <HmiCanvas3dViewport
                        panel={panel}
                        latestValues={latestValues}
                        isRuntimeMode={!effectiveEditMode}
                        isSelected={selectedPanelIds.includes(panel.panelId)}
                      />
                    ) : panel.type === PanelType.TASC_GRID || (panel.type as string) === 'tasc_grid' ? (
                      /* Industrial SCADA TASCGrid Live SQL Database Table on HMI Canvas */
                      <div
                        className="w-full h-full flex flex-col overflow-hidden select-none pointer-events-auto rounded-xl shadow-2xl p-0"
                        onMouseDown={(e) => {
                          if (effectiveEditMode && !isClientMode) {
                            e.stopPropagation();
                            handlePanelSelect(panel.panelId, e.shiftKey || e.ctrlKey || e.metaKey);
                          }
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (effectiveEditMode && !isClientMode) {
                            onEditPanel(panel);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (isClientMode || !effectiveEditMode) return;
                          handleContextMenu(e, panel.panelId);
                        }}
                      >
                        {!editionMgrInstance.CanUseSqlTableGrid().allowed ? (
                          <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-slate-900/95 border border-amber-500/30 text-center">
                            <i className="fas fa-lock text-amber-400 text-xl mb-2"></i>
                            <div className="text-xs font-bold text-white mb-1">{panel.panelName || 'SQL Data Grid'}</div>
                            <div className="text-[10px] text-amber-300/90 max-w-xs">
                              {editionMgrInstance.CanUseSqlTableGrid().reason}
                            </div>
                          </div>
                        ) : (
                          <TASCGrid
                            tabs={panel.sqlTabs}
                            dataSourceId={panel.sqlDataSourceId}
                            database={panel.sqlDatabase || 'DAIKIN_EMS'}
                            table={panel.sqlTableName || 'MeterName'}
                            schema={panel.sqlSchema || 'dbo'}
                            customQuery={panel.sqlCustomQuery}
                            title={panel.panelName}
                            pollIntervalMs={panel.sqlPollIntervalMs ?? 3000}
                            pageSize={panel.pageSize || 5}
                            thresholdRules={panel.sqlThresholdRules}
                            manipulatorIds={panel.sqlManipulatorIds}
                            isHmiMode={true}
                            showToolbar={true}
                            showSearch={true}
                            showExport={true}
                          />
                        )}
                      </div>
                    ) : panel.type === PanelType.NODE_STATUS || (panel.type as string) === 'node_status' ? (
                      /* Live Node / Device Connection Heartbeat Status */
                      (() => {
                        const rawStatus = rawStringValue.trim().toLowerCase();
                        const isNodeOnline = !isOffline && (rawStatus === '1' || rawStatus === 'true' || rawStatus === 'online' || rawStatus === 'connected' || rawStatus === 'ok' || rawStatus === 'active');
                        const statusText = rawStringValue ? String(liveValue).toUpperCase() : (isOffline ? 'OFFLINE' : 'WAITING');
                        return (
                          <div className="w-full h-full p-2.5 flex items-center justify-between gap-2 overflow-hidden">
                            <div className="flex flex-col min-w-0">
                              <span className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#cbd5e1' }}>
                                {panel.panelName || 'NODE STATUS'}
                              </span>
                              <span className={`text-xs font-mono font-extrabold mt-0.5 truncate ${isNodeOnline ? 'text-emerald-400' : isOffline ? 'text-amber-400' : 'text-rose-400'}`}>
                                {statusText}
                              </span>
                            </div>
                            <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isNodeOnline ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400' : isOffline ? 'bg-amber-500/20 border-amber-500/50 text-amber-400' : 'bg-rose-500/20 border-rose-500/50 text-rose-400'}`}>
                              <i className={`fas ${isNodeOnline ? 'fa-heart-pulse animate-pulse' : 'fa-triangle-exclamation'} text-sm`}></i>
                            </div>
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.COLOR_PICKER || (panel.type as string) === 'color_picker' ? (
                      /* Interactive Color Picker Publisher Widget */
                      (() => {
                        const currentColor = /^#[0-9a-f]{3,8}$/i.test(rawStringValue) ? rawStringValue : (panel.bgColor && panel.bgColor !== 'transparent' ? panel.bgColor : '#38bdf8');
                        const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                        return (
                          <div className="w-full h-full p-2.5 flex items-center justify-between gap-2 overflow-hidden">
                            <div className="flex flex-col min-w-0">
                              <span className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#cbd5e1' }}>
                                {panel.panelName || 'COLOR PICKER'}
                              </span>
                              <span className="text-xs font-mono font-bold text-slate-300 mt-0.5 truncate uppercase">
                                {currentColor}
                              </span>
                            </div>
                            <input
                              type="color"
                              disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                              value={currentColor.slice(0, 7)}
                              onMouseDown={(e) => { if (!effectiveEditMode) e.stopPropagation(); }}
                              onClick={(e) => { if (!effectiveEditMode) e.stopPropagation(); }}
                              onChange={(e) => {
                                e.stopPropagation();
                                if (effectiveEditMode || isInterlocked || isOverCommunityLimit) return;
                                if (onPublish && targetTopic) {
                                  publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(e.target.value, panel));
                                }
                              }}
                              className="w-10 h-8 rounded-lg border border-slate-700 bg-transparent cursor-pointer shrink-0 disabled:opacity-50"
                              title="Select & publish color hex"
                            />
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.DATE_PICKER || (panel.type as string) === 'date_picker' ? (
                      /* Interactive Date / Timestamp Picker Widget */
                      (() => {
                        const currentDate = /^\d{4}-\d{2}-\d{2}/.test(rawStringValue) ? rawStringValue.slice(0, 10) : '';
                        const targetTopic = panel.publishTopic?.trim() || panel.topic?.trim() || panel.driverWriteTagId?.trim() || panel.driverTagId?.trim();
                        return (
                          <div className="w-full h-full p-2.5 flex flex-col justify-between gap-1 overflow-hidden">
                            <span className={`text-[10px] font-bold uppercase tracking-wider ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#cbd5e1' }}>
                              {panel.panelName || 'DATE PICKER'}
                            </span>
                            <input
                              type="date"
                              disabled={effectiveEditMode || isInterlocked || isOverCommunityLimit}
                              value={currentDate}
                              onMouseDown={(e) => { if (!effectiveEditMode) e.stopPropagation(); }}
                              onClick={(e) => { if (!effectiveEditMode) e.stopPropagation(); }}
                              onChange={(e) => {
                                e.stopPropagation();
                                if (effectiveEditMode || isInterlocked || isOverCommunityLimit) return;
                                if (onPublish && targetTopic && e.target.value) {
                                  publishWithOptionalConfirm(panel, targetTopic, formatPublishPayload(e.target.value, panel));
                                }
                              }}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono text-sky-300 outline-none disabled:opacity-50"
                            />
                          </div>
                        );
                      })()
                    ) : panel.type === PanelType.SHAPE || (panel.type as string) === 'shape' || panel.type === PanelType.PIPE || (panel.type as string) === 'pipe' ? (
                      /* Vector / Geometric Shape Element (Pixel viewBox avoids non-uniform stroke distortion) */
                      ((shapePts) => {
                        const boxW = Math.max(10, pos.w);
                        const boxH = Math.max(10, pos.h);
                        const resolveShapeFill = (fallback: string) => {
                          if (!effectiveBg) return fallback;
                          if (effectiveBg === 'transparent' || effectiveBg === 'none') return 'transparent';
                          return effectiveBg;
                        };
                        const svgShadowFilter = panel.shadowEnabled
                          ? `drop-shadow(0 0 ${Math.max(2, Math.round((panel.shadowIntensity ?? 15) / 2))}px ${panel.shadowColor || '#38bdf8'})`
                          : undefined;

                        return (
                        <div className="w-full h-full relative flex items-center justify-center select-none overflow-visible" style={{ filter: isVectorShape && !isPipePanel ? svgShadowFilter : undefined }}>
                          {panel.shapeType === 'circle' ? (
                            (() => {
                              const strokeW = panel.borderWidth ?? 2;
                              const pad = Math.max(2, strokeW / 2 + 1);
                              const rx = Math.max(2, boxW / 2 - pad);
                              const ry = Math.max(2, boxH / 2 - pad);
                              const cx = boxW / 2;
                              const cy = boxH / 2;
                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <clipPath id={`clip_circle_${panel.panelId}`}>
                                      <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
                                    </clipPath>
                                    <linearGradient id={`grad_meniscus_circle_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
                                      <stop offset="50%" stopColor="#000000" stopOpacity="0.0" />
                                      <stop offset="100%" stopColor="#000000" stopOpacity="0.3" />
                                    </linearGradient>
                                  </defs>
                                  <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill={resolveShapeFill('transparent')} />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                    <g clipPath={`url(#clip_circle_${panel.panelId})`}>
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={dynEval.levelFill.fillColor || '#10b981'}
                                        className="transition-all duration-300 ease-out"
                                      />
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={`url(#grad_meniscus_circle_${panel.panelId})`}
                                        className="transition-all duration-300 ease-out"
                                      />
                                    </g>
                                  )}
                                  <ellipse cx={cx} cy={cy} rx={rx} ry={ry} fill="none" stroke={effectiveBorder || '#38bdf8'} strokeWidth={strokeW} />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                    <text x={cx} y={cy + 4} fontSize="12" fill="#ffffff" fontWeight="bold" fontFamily="monospace" textAnchor="middle" filter="drop-shadow(0px 1px 2px rgba(0,0,0,0.8))">
                                      {Math.round(dynEval.levelFill.percentage)}%
                                    </text>
                                  )}
                                </svg>
                              );
                            })()
                          ) : panel.shapeType === 'line' || panel.shapeType === 'polyline' ? (
                            <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                              <polyline
                                points={shapePts.map(p => `${(p.x / 100) * boxW},${(p.y / 100) * boxH}`).join(' ')}
                                fill="none"
                                stroke={effectiveBorder || '#38bdf8'}
                                strokeWidth={panel.borderWidth || 3}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          ) : panel.shapeType === 'polygon' || panel.shapeType === 'custom_polygon' ? (
                            (() => {
                              const polyPts = shapePts.map(p => `${(p.x / 100) * boxW},${(p.y / 100) * boxH}`).join(' ');
                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <clipPath id={`clip_poly_${panel.panelId}`}>
                                      <polygon points={polyPts} />
                                    </clipPath>
                                    <linearGradient id={`grad_meniscus_poly_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
                                      <stop offset="50%" stopColor="#000000" stopOpacity="0.0" />
                                      <stop offset="100%" stopColor="#000000" stopOpacity="0.3" />
                                    </linearGradient>
                                  </defs>
                                  <polygon
                                    points={polyPts}
                                    fill={resolveShapeFill('transparent')}
                                  />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                    <g clipPath={`url(#clip_poly_${panel.panelId})`}>
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={dynEval.levelFill.fillColor || '#38bdf8'}
                                        className="transition-all duration-300 ease-out"
                                      />
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={`url(#grad_meniscus_poly_${panel.panelId})`}
                                        className="transition-all duration-300 ease-out"
                                      />
                                    </g>
                                  )}
                                  <polygon
                                    points={polyPts}
                                    fill="none"
                                    stroke={effectiveBorder || '#38bdf8'}
                                    strokeWidth={panel.borderWidth || 2}
                                    strokeLinejoin="round"
                                  />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                    <text x={boxW / 2} y={boxH / 2 + 4} fontSize="12" fill="#ffffff" fontWeight="bold" fontFamily="monospace" textAnchor="middle" filter="drop-shadow(0px 1px 2px rgba(0,0,0,0.8))">
                                      {Math.round(dynEval.levelFill.percentage)}%
                                    </text>
                                  )}
                                </svg>
                              );
                            })()
                          ) : panel.shapeType === 'pipe' || panel.type === PanelType.PIPE || (panel.type as string) === 'pipe' ? (
                            /* TASC HMI 3D Process Pipe with Realistic Turning Radius, Midline Highlight & Flow Mechanics */
                            (() => {
                              const pixelPts = shapePts.map(p => ({
                                x: (p.x / 100) * boxW,
                                y: (p.y / 100) * boxH
                              }));
                              const dPath = getPipeFilletPath(pixelPts, panel.pipeCornerRadius ?? 16);
                              const pipeThick = Math.min(60, Math.max(2, panel.borderWidth ?? 10));
                              const pipeRadius = Math.max(1.5, pipeThick / 2);

                              // Evaluate Tag Condition for Fluid Flow Animation
                              const checkPipeAnimCondition = () => {
                                if (panel.pipeAnimCondition === 'tag_condition') {
                                  if (liveValue === undefined || liveValue === null) return false;
                                  const targetVal = panel.pipeAnimValue !== undefined ? panel.pipeAnimValue : '1';
                                  const op = panel.pipeAnimOperator || '=';

                                  const numLive = Number(liveValue);
                                  const numTarget = Number(targetVal);
                                  const isBothNumeric = !isNaN(numLive) && !isNaN(numTarget);

                                  if (op === '=') return String(liveValue) === String(targetVal);
                                  if (op === '!=') return String(liveValue) !== String(targetVal);
                                  if (isBothNumeric) {
                                    if (op === '>') return numLive > numTarget;
                                    if (op === '<') return numLive < numTarget;
                                    if (op === '>=') return numLive >= numTarget;
                                    if (op === '<=') return numLive <= numTarget;
                                  }
                                  return String(liveValue) === String(targetVal);
                                }
                                return panel.rotateOn !== false;
                              };

                              const isFlowAnimating = checkPipeAnimCondition();
                              const flowDir = panel.pipeFlowDirection || 'ltr';
                              const endType = panel.pipeEndType || 'flange';
                              const animStyle = panel.pipeAnimStyle || 'bubbles';

                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <linearGradient id={`pipeGrad_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#1e293b" />
                                      <stop offset="25%" stopColor={panel.borderColor || '#64748b'} />
                                      <stop offset="50%" stopColor="#f8fafc" />
                                      <stop offset="75%" stopColor={panel.borderColor || '#64748b'} />
                                      <stop offset="100%" stopColor="#0f172a" />
                                    </linearGradient>
                                  </defs>

                                  {/* Layer 1: Outer Dark Boundary Wall / Shadow */}
                                  <path
                                    d={dPath}
                                    fill="none"
                                    stroke="#090d16"
                                    strokeWidth={pipeThick + 2}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />

                                  {/* Layer 2: 3D Metallic Pipe Body Casing */}
                                  <path
                                    d={dPath}
                                    fill="none"
                                    stroke={panel.borderColor || '#64748b'}
                                    strokeWidth={pipeThick}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />

                                  {/* Layer 3: Midline Center Specular Light Gradient Highlight */}
                                  <path
                                    d={dPath}
                                    fill="none"
                                    stroke="#ffffff"
                                    strokeWidth={Math.max(1, Math.floor(pipeThick * 0.28))}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    style={{ opacity: 0.65 }}
                                  />

                                  {/* Layer 4: Inner Fluid Core Tube */}
                                  <path
                                    d={dPath}
                                    fill="none"
                                    stroke={dynEval.levelFill?.fillColor || panel.firstColor || '#ef4444'}
                                    strokeWidth={Math.max(2, Math.floor(pipeThick * 0.48))}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    style={{ opacity: animStyle === 'solid' && !isFlowAnimating ? 0.35 : 0.85 }}
                                  />

                                  {/* Layer 5: Flow Animation (Solid stream shows energized bright pulse, otherwise bubbles or dashes) */}
                                  {animStyle === 'solid' ? null : animStyle === 'bubbles' ? (
                                    <g>
                                      <path
                                        d={dPath}
                                        fill="none"
                                        stroke="#ffffff"
                                        strokeWidth={Math.max(2.2, Math.floor(pipeThick * 0.38))}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeDasharray="0 28 0 38"
                                        style={{
                                          animation: isFlowAnimating
                                            ? `${flowDir === 'rtl' ? 'pipeFlowRtl' : 'pipeFlowLtr'} 1.5s linear infinite`
                                            : 'none',
                                          opacity: isFlowAnimating ? 0.95 : 0.25
                                        }}
                                      />
                                      <path
                                        d={dPath}
                                        fill="none"
                                        stroke="#ffffff"
                                        strokeWidth={Math.max(1.6, Math.floor(pipeThick * 0.25))}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeDasharray="0 18 0 24"
                                        style={{
                                          animation: isFlowAnimating
                                            ? `${flowDir === 'rtl' ? 'pipeFlowRtl' : 'pipeFlowLtr'} 1.1s linear infinite`
                                            : 'none',
                                          opacity: isFlowAnimating ? 0.85 : 0.2
                                        }}
                                      />
                                      <path
                                        d={dPath}
                                        fill="none"
                                        stroke="#ffffff"
                                        strokeWidth={Math.max(1.0, Math.floor(pipeThick * 0.15))}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeDasharray="0 10 0 14"
                                        style={{
                                          animation: isFlowAnimating
                                            ? `${flowDir === 'rtl' ? 'pipeFlowRtl' : 'pipeFlowLtr'} 0.8s linear infinite`
                                            : 'none',
                                          opacity: isFlowAnimating ? 0.75 : 0.15
                                        }}
                                      />
                                    </g>
                                  ) : (
                                    <path
                                      d={dPath}
                                      fill="none"
                                      stroke="#ffffff"
                                      strokeWidth={Math.max(1.5, Math.floor(pipeThick * 0.3))}
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      strokeDasharray="10 8"
                                      style={{
                                        animation: isFlowAnimating
                                          ? `${flowDir === 'rtl' ? 'pipeFlowRtl' : 'pipeFlowLtr'} 1.2s linear infinite`
                                          : 'none',
                                        opacity: isFlowAnimating ? 0.9 : 0.3
                                      }}
                                    />
                                  )}

                                  {/* End Fittings (Flange, Round, Triangle) */}
                                  {pixelPts.map((pt, idx) => {
                                    const isStartOrEnd = idx === 0 || idx === pixelPts.length - 1;
                                    let angle = 0;
                                    if (idx === 0 && pixelPts.length > 1) {
                                      angle = Math.atan2(pixelPts[1].y - pt.y, pixelPts[1].x - pt.x) * (180 / Math.PI);
                                    } else if (idx === pixelPts.length - 1 && pixelPts.length > 1) {
                                      angle = Math.atan2(pt.y - pixelPts[idx - 1].y, pt.x - pixelPts[idx - 1].x) * (180 / Math.PI);
                                    }

                                    return (
                                      <g key={idx} transform={`translate(${pt.x}, ${pt.y}) rotate(${angle})`}>
                                        {isStartOrEnd ? (
                                          endType === 'round' ? (
                                            <g>
                                              <circle r={pipeRadius + 1.8} fill={panel.borderColor || '#64748b'} stroke="#0f172a" strokeWidth="0.8" />
                                              <circle r={Math.max(1, pipeRadius - 0.8)} fill="#ffffff" opacity="0.8" />
                                            </g>
                                          ) : endType === 'triangle' ? (
                                            <g>
                                              <polygon
                                                points={`-${pipeRadius},-${pipeRadius + 3} ${pipeRadius + 4},0 -${pipeRadius},${pipeRadius + 3}`}
                                                fill={panel.borderColor || '#64748b'}
                                                stroke="#0f172a"
                                                strokeWidth="0.8"
                                              />
                                              <polygon
                                                points={`-${pipeRadius - 1},-${pipeRadius - 0.5} ${pipeRadius + 1},0 -${pipeRadius - 1},${pipeRadius - 0.5}`}
                                                fill="#ffffff"
                                                opacity="0.8"
                                              />
                                            </g>
                                          ) : (
                                            <g>
                                              <rect x="-3" y={-(pipeRadius + 3)} width="6" height={(pipeRadius + 3) * 2} rx="1.5" fill={panel.borderColor || '#64748b'} stroke="#0f172a" strokeWidth="0.8" />
                                              <rect x="-1" y={-(pipeRadius + 1.5)} width="2" height={(pipeRadius + 1.5) * 2} fill="#ffffff" opacity="0.8" />
                                              <circle cx="0" cy={-(pipeRadius + 1.8)} r="1" fill="#f8fafc" />
                                              <circle cx="0" cy={pipeRadius + 1.8} r="1" fill="#f8fafc" />
                                            </g>
                                          )
                                        ) : null}
                                      </g>
                                    );
                                  })}
                                </svg>
                              );
                            })()
                          ) : panel.shapeType === 'triangle' ? (
                            (() => {
                              const pts = `50,5 95,95 5,95`.split(' ').map(pair => {
                                const [px, py] = pair.split(',').map(Number);
                                return `${(px / 100) * boxW},${(py / 100) * boxH}`;
                              }).join(' ');
                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <clipPath id={`clip_tri_${panel.panelId}`}>
                                      <polygon points={pts} />
                                    </clipPath>
                                    <linearGradient id={`grad_meniscus_tri_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
                                      <stop offset="50%" stopColor="#000000" stopOpacity="0.0" />
                                      <stop offset="100%" stopColor="#000000" stopOpacity="0.3" />
                                    </linearGradient>
                                  </defs>
                                  <polygon points={pts} fill={resolveShapeFill('transparent')} />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                    <g clipPath={`url(#clip_tri_${panel.panelId})`}>
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={dynEval.levelFill.fillColor || '#10b981'}
                                        className="transition-all duration-300 ease-out"
                                      />
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={`url(#grad_meniscus_tri_${panel.panelId})`}
                                        className="transition-all duration-300 ease-out"
                                      />
                                    </g>
                                  )}
                                  <polygon points={pts} fill="none" stroke={effectiveBorder || '#38bdf8'} strokeWidth={panel.borderWidth || 2} strokeLinejoin="round" />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                    <text x={boxW / 2} y={boxH * 0.65} fontSize="12" fill="#ffffff" fontWeight="bold" fontFamily="monospace" textAnchor="middle" filter="drop-shadow(0px 1px 2px rgba(0,0,0,0.8))">
                                      {Math.round(dynEval.levelFill.percentage)}%
                                    </text>
                                  )}
                                </svg>
                              );
                            })()
                          ) : panel.shapeType === 'star' ? (
                            (() => {
                              const pts = `50,5 63,35 95,38 71,60 78,92 50,75 22,92 29,60 5,38 37,35`.split(' ').map(pair => {
                                const [px, py] = pair.split(',').map(Number);
                                return `${(px / 100) * boxW},${(py / 100) * boxH}`;
                              }).join(' ');
                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <clipPath id={`clip_star_${panel.panelId}`}>
                                      <polygon points={pts} />
                                    </clipPath>
                                    <linearGradient id={`grad_meniscus_star_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
                                      <stop offset="50%" stopColor="#000000" stopOpacity="0.0" />
                                      <stop offset="100%" stopColor="#000000" stopOpacity="0.3" />
                                    </linearGradient>
                                  </defs>
                                  <polygon points={pts} fill={resolveShapeFill('transparent')} />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                    <g clipPath={`url(#clip_star_${panel.panelId})`}>
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={dynEval.levelFill.fillColor || '#f59e0b'}
                                        className="transition-all duration-300 ease-out"
                                      />
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={`url(#grad_meniscus_star_${panel.panelId})`}
                                        className="transition-all duration-300 ease-out"
                                      />
                                    </g>
                                  )}
                                  <polygon points={pts} fill="none" stroke={effectiveBorder || '#f59e0b'} strokeWidth={panel.borderWidth || 2} strokeLinejoin="round" />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                    <text x={boxW / 2} y={boxH * 0.58} fontSize="12" fill="#ffffff" fontWeight="bold" fontFamily="monospace" textAnchor="middle" filter="drop-shadow(0px 1px 2px rgba(0,0,0,0.8))">
                                      {Math.round(dynEval.levelFill.percentage)}%
                                    </text>
                                  )}
                                </svg>
                              );
                            })()
                          ) : panel.shapeType === 'arrow' ? (
                            (() => {
                              const pts = `0,35 60,35 60,10 100,50 60,90 60,65 0,65`.split(' ').map(pair => {
                                const [px, py] = pair.split(',').map(Number);
                                return `${(px / 100) * boxW},${(py / 100) * boxH}`;
                              }).join(' ');
                              return (
                                <svg className="w-full h-full overflow-visible" viewBox={`0 0 ${boxW} ${boxH}`}>
                                  <defs>
                                    <clipPath id={`clip_arrow_${panel.panelId}`}>
                                      <polygon points={pts} />
                                    </clipPath>
                                    <linearGradient id={`grad_meniscus_arrow_${panel.panelId}`} x1="0%" y1="0%" x2="0%" y2="100%">
                                      <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
                                      <stop offset="50%" stopColor="#000000" stopOpacity="0.0" />
                                      <stop offset="100%" stopColor="#000000" stopOpacity="0.3" />
                                    </linearGradient>
                                  </defs>
                                  <polygon points={pts} fill={resolveShapeFill('transparent')} />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                    <g clipPath={`url(#clip_arrow_${panel.panelId})`}>
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={dynEval.levelFill.fillColor || '#10b981'}
                                        className="transition-all duration-300 ease-out"
                                      />
                                      <rect
                                        x={dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        y={dynEval.levelFill.fillDirection === 'bottom_to_top' ? `${boxH * (1 - dynEval.levelFill.percentage / 100)}` : '0'}
                                        width={dynEval.levelFill.fillDirection === 'left_to_right' || dynEval.levelFill.fillDirection === 'right_to_left' ? `${boxW * (dynEval.levelFill.percentage / 100)}` : boxW}
                                        height={dynEval.levelFill.fillDirection === 'bottom_to_top' || dynEval.levelFill.fillDirection === 'top_to_bottom' ? `${boxH * (dynEval.levelFill.percentage / 100)}` : boxH}
                                        fill={`url(#grad_meniscus_arrow_${panel.panelId})`}
                                        className="transition-all duration-300 ease-out"
                                      />
                                    </g>
                                  )}
                                  <polygon points={pts} fill="none" stroke={effectiveBorder || '#10b981'} strokeWidth={panel.borderWidth || 2} strokeLinejoin="round" />
                                  {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                    <text x={boxW / 2} y={boxH * 0.54} fontSize="12" fill="#ffffff" fontWeight="bold" fontFamily="monospace" textAnchor="middle" filter="drop-shadow(0px 1px 2px rgba(0,0,0,0.8))">
                                      {Math.round(dynEval.levelFill.percentage)}%
                                    </text>
                                  )}
                                </svg>
                              );
                            })()
                          ) : (
                            /* Rectangle Shape (single box, respects borderWidth, bgColor transparent, & shadowEnabled) */
                            <div
                              className="w-full h-full flex items-center justify-center transition-all overflow-hidden relative"
                              style={{
                                backgroundColor: resolveShapeFill('rgba(15, 23, 42, 0.7)'),
                                borderColor: effectiveBorder || '#38bdf8',
                                borderWidth: `${panel.borderWidth ?? 2}px`,
                                borderStyle: 'solid',
                                borderRadius: `${panel.borderRadius ?? 0}px`,
                                boxShadow: panel.shadowEnabled ? `0 0 ${panel.shadowIntensity ?? 15}px ${panel.shadowColor || '#38bdf8'}` : undefined
                              }}
                            >
                              {/* Liquid Level Fill Overlay Layer */}
                              {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                                <div
                                  className="absolute transition-all duration-300 ease-out z-0 pointer-events-none"
                                  style={{
                                    backgroundColor: dynEval.levelFill.fillColor || '#10b981',
                                    ...(dynEval.levelFill.fillDirection === 'bottom_to_top'
                                      ? { bottom: 0, left: 0, right: 0, height: `${dynEval.levelFill.percentage}%` }
                                      : dynEval.levelFill.fillDirection === 'top_to_bottom'
                                        ? { top: 0, left: 0, right: 0, height: `${dynEval.levelFill.percentage}%` }
                                        : dynEval.levelFill.fillDirection === 'right_to_left'
                                          ? { top: 0, bottom: 0, right: 0, width: `${dynEval.levelFill.percentage}%` }
                                          : { top: 0, bottom: 0, left: 0, width: `${dynEval.levelFill.percentage}%` }
                                    )
                                  }}
                                >
                                  <div className="w-full h-full bg-gradient-to-t from-black/20 via-transparent to-white/30" />
                                </div>
                              )}

                              {/* Shape Label / Numeric Readout Overlay */}
                              <div className={`relative z-10 flex flex-col items-center justify-center p-1 text-center max-w-full ${panel.textWrap ? '' : 'truncate'}`}>
                                {panel.panelName && (
                                  <span className={`text-[10px] font-bold px-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#e2e8f0' }}>
                                    {panel.panelName}
                                  </span>
                                )}
                                {dynEval.levelFill && dynEval.levelFill.isLevelFill && dynEval.levelFill.showPercentage !== false && (
                                  <span className="text-xs font-mono font-black text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                                    {Math.round(dynEval.levelFill.percentage)}%
                                  </span>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Interactive Vertex Node Bending Points for Lines, Polylines, Process Pipes & Custom Polygons */}
                          {isSelected && effectiveEditMode && (panel.shapeType === 'polyline' || panel.shapeType === 'custom_polygon' || panel.shapeType === 'line' || panel.shapeType === 'polygon' || panel.shapeType === 'pipe' || panel.type === PanelType.PIPE || (panel.type as string) === 'pipe') && (
                            <>
                              <div className="absolute inset-0 pointer-events-auto z-[80]">
                                {shapePts.map((pt, nIdx) => {
                                  const isNodeSelected = selectedNodeInfo?.panelId === panel.panelId && selectedNodeInfo?.nodeIndex === nIdx;
                                  return (
                                    <div
                                      key={nIdx}
                                      onMouseDown={(e) => handleNodeMouseDown(e, panel.panelId, nIdx)}
                                      className={`w-5 h-5 rounded-full absolute -translate-x-1/2 -translate-y-1/2 cursor-grab active:cursor-grabbing hover:scale-125 transition-transform shadow-xl border-2 font-bold text-[9px] flex items-center justify-center select-none ${isNodeSelected
                                        ? 'bg-cyan-300 text-slate-950 border-cyan-100 ring-4 ring-cyan-400 ring-offset-2 ring-offset-slate-950 scale-125 z-[85] animate-pulse'
                                        : 'bg-amber-400 text-slate-950 border-slate-950 hover:bg-amber-300 z-[75]'
                                        }`}
                                      style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
                                      title={`Bending Point ${nIdx + 1} (${pt.x}%, ${pt.y}%) - Click to select, drag or use Arrow keys (← ↑ → ↓) to move`}
                                    >
                                      {nIdx + 1}
                                    </div>
                                  );
                                })}
                              </div>

                              <div className={`absolute ${pos.y < 45 ? 'top-2 left-2' : (pos.w < 240 ? '-top-16 left-0' : '-top-9 left-0')} flex items-center space-x-1 bg-slate-950/95 border border-amber-500/60 text-amber-300 px-2 py-0.5 rounded-lg text-[10px] font-bold shadow-xl z-[75] pointer-events-auto whitespace-nowrap`}>
                                <i className="fas fa-draw-polygon text-amber-400 text-xs"></i>
                                <span className="hidden sm:inline">Nodes ({shapePts.length}):</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleAddShapeNode(panel);
                                  }}
                                  className="px-1.5 py-0.2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded font-black cursor-pointer shadow-sm transition-transform active:scale-95"
                                  title="Add bending point to pipe segment"
                                >
                                  + Point
                                </button>
                                {shapePts.length > 2 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveShapeNode(panel);
                                    }}
                                    className="px-1.5 py-0.2 bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 rounded font-bold cursor-pointer border border-rose-500/30 transition-transform active:scale-95"
                                    title="Remove selected or last bending point"
                                  >
                                    - Remove
                                  </button>
                                )}
                                {selectedNodeInfo && selectedNodeInfo.panelId === panel.panelId && (
                                  <span className="ml-1 text-[9px] text-cyan-300 font-mono bg-cyan-950/80 px-1.5 py-0.2 rounded border border-cyan-500/40">
                                    Pt #{selectedNodeInfo.nodeIndex + 1} Active (← ↑ → ↓)
                                  </span>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        );
                      })(panel.shapePoints || (
                        panel.shapeType === 'polyline' || panel.shapeType === 'line' || panel.shapeType === 'pipe' || panel.type === PanelType.PIPE || (panel.type as string) === 'pipe'
                          ? [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }]
                          : [{ x: 50, y: 5 }, { x: 95, y: 35 }, { x: 80, y: 95 }, { x: 20, y: 95 }, { x: 5, y: 35 }]
                      ))
                    ) : (
                      /* Default fallback box with Liquid Level Fill */
                      <div className={`w-full h-full p-2 flex flex-col justify-center items-center text-center relative overflow-hidden ${panel.textWrap ? '' : 'truncate'}`}>
                        {/* Liquid Level Fill Overlay Layer */}
                        {dynEval.levelFill && dynEval.levelFill.isLevelFill && (
                          <div
                            className="absolute transition-all duration-300 ease-out z-0 pointer-events-none"
                            style={{
                              backgroundColor: dynEval.levelFill.fillColor || '#10b981',
                              ...(dynEval.levelFill.fillDirection === 'bottom_to_top'
                                ? { bottom: 0, left: 0, right: 0, height: `${dynEval.levelFill.percentage}%` }
                                : dynEval.levelFill.fillDirection === 'top_to_bottom'
                                  ? { top: 0, left: 0, right: 0, height: `${dynEval.levelFill.percentage}%` }
                                  : dynEval.levelFill.fillDirection === 'right_to_left'
                                    ? { top: 0, bottom: 0, right: 0, width: `${dynEval.levelFill.percentage}%` }
                                    : { top: 0, bottom: 0, left: 0, width: `${dynEval.levelFill.percentage}%` }
                              )
                            }}
                          >
                            <div className="w-full h-full bg-gradient-to-t from-black/20 via-transparent to-white/30" />
                          </div>
                        )}
                        <div className="relative z-10">
                          <span className={`text-[10px] font-bold w-full ${panel.textWrap ? 'break-words whitespace-normal leading-tight' : 'truncate'}`} style={{ color: panel.textColor || '#cbd5e1' }}>{panel.panelName}</span>
                          {liveValue !== undefined ? (
                            <span className="text-xs font-mono font-bold mt-1 block" style={{ color: panel.textColor || '#fbbf24' }}>
                              {String(liveValue)}
                            </span>
                          ) : (
                            dynEval.levelFill && dynEval.levelFill.showPercentage !== false ? (
                              <span className="text-xs font-mono font-bold mt-1 block" style={{ color: panel.textColor || '#fbbf24' }}>
                                {`${Math.round(dynEval.levelFill.percentage)}%`}
                              </span>
                            ) : null
                          )}
                        </div>
                      </div>
                    )}

                    {/* Group Badge Indicator */}
                    {panel.groupId && (
                      <div className="absolute top-1 left-1 bg-indigo-500/80 text-white px-1.5 py-0.2 rounded text-[8px] font-mono font-bold uppercase shadow">
                        <i className="fas fa-link mr-0.5 text-[7px]"></i>
                        GRP
                      </div>
                    )}

                    {/* Trip / Fault Hazard Badge Overlay */}
                    {isTripActive && (
                      <div className="absolute top-0 right-0 z-40 trip-badge-overlay flex items-center space-x-0.5 bg-red-600/90 text-white px-1.5 py-0.5 rounded-bl-lg rounded-tr-[inherit] shadow-lg">
                        <i className="fas fa-exclamation-triangle text-[9px] text-yellow-300"></i>
                        <span className="text-[8px] font-black uppercase tracking-wide">TRIP</span>
                      </div>
                    )}

                    {/* Edit Mode Selection Handle Badges */}
                    {effectiveEditMode && isSelected && (
                      <>
                        {panel.isLocked ? (
                          <div className={`absolute ${pos.y < 30 ? 'top-1 right-1' : '-top-3 -right-2'} px-1.5 py-0.5 rounded text-[9px] font-black uppercase shadow z-[70] bg-rose-500 text-white flex items-center space-x-1 border border-rose-400`}>
                            <i className="fas fa-lock text-[8px]"></i>
                            <span>Locked</span>
                          </div>
                        ) : (
                          <div className={`absolute ${pos.y < 30 ? 'top-1 right-1' : '-top-3 -right-2'} px-1.5 py-0.5 rounded text-[9px] font-black uppercase shadow z-[70] ${isMaster ? 'bg-amber-500 text-slate-950' : 'bg-sky-500 text-slate-950'
                            }`}>
                            {isMaster ? 'Master Ref' : 'Selected'}
                          </div>
                        )}

                        {/* Interactive Resize & Rotation Control Handles (Disabled when locked) */}
                        {!panel.isLocked && (
                          <div className="absolute inset-0 pointer-events-none z-40">
                            {/* Outline dashed border */}
                            <div className="absolute inset-0 border-2 border-sky-400 border-dashed rounded-[inherit] pointer-events-none" />

                            {/* Only show individual 8 handles & rotation handle if ONLY 1 panel is selected.
                                When multiple panels are selected, the Collective Group Bounding Box provides the handles! */}
                            {selectedPanelIds.length === 1 && (
                              <>
                                {/* Rotation Handle (Top Center) */}
                                <div
                                  className={`absolute ${pos.y < 45 ? 'top-2 left-1/2 -translate-x-1/2' : '-top-9 left-1/2 -translate-x-1/2'} flex flex-col items-center pointer-events-auto cursor-grab active:cursor-grabbing group/rot z-[70]`}
                                  onMouseDown={(e) => handleRotateStart(e, panel, e.currentTarget.parentElement)}
                                  title="Click and drag to rotate element (Shift for 15° snap)"
                                >
                                  <div className="w-6 h-6 rounded-full bg-amber-400 text-slate-950 border-2 border-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.8)] flex items-center justify-center text-[10px] font-bold hover:scale-125 transition-transform">
                                    <i className="fas fa-rotate"></i>
                                  </div>
                                  <div className="w-0.5 h-3 bg-amber-400"></div>
                                </div>

                                {/* 8 Corner & Edge Resize Handles */}
                                {/* Top-Left */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'nw')}
                                  className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-nwse-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Top-Left"
                                />
                                {/* Top-Center */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'n')}
                                  className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-ns-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Height (Top)"
                                />
                                {/* Top-Right */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'ne')}
                                  className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-nesw-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Top-Right"
                                />
                                {/* Middle-Right */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'e')}
                                  className="absolute top-1/2 -right-1.5 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-ew-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Width (Right)"
                                />
                                {/* Bottom-Right */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'se')}
                                  className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-nwse-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Bottom-Right"
                                />
                                {/* Bottom-Center */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 's')}
                                  className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-ns-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Height (Bottom)"
                                />
                                {/* Bottom-Left */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'sw')}
                                  className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-nesw-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Bottom-Left"
                                />
                                {/* Middle-Left */}
                                <div
                                  onMouseDown={(e) => handleResizeStart(e, panel, 'w')}
                                  className="absolute top-1/2 -left-1.5 -translate-y-1/2 w-3.5 h-3.5 bg-white border-2 border-sky-500 rounded-sm shadow-md cursor-ew-resize pointer-events-auto hover:scale-125 transition-transform"
                                  title="Resize Width (Left)"
                                />

                                {/* Dimension & Rotation Badge Overlay */}
                                <div className={`absolute ${pos.y + pos.h > 720 ? 'bottom-1' : '-bottom-6'} left-1/2 -translate-x-1/2 px-2 py-0.5 bg-slate-900/95 text-amber-300 border border-slate-700 rounded text-[9px] font-mono shadow-xl font-bold whitespace-nowrap pointer-events-none z-[70]`}>
                                  {pos.w} × {pos.h} px {panel.rotation ? `| ${panel.rotation}°` : ''}
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {/* ─── DESIGN-TIME INTERACTIVE MULTI-NODE MOTION PATH VECTOR OVERLAY ─── */}
                        {panel.enableMotionDynamics && (() => {
                          const effectivePoints = getEffectiveMotionPathPoints(panel);

                          return (
                            <div className="absolute inset-0 pointer-events-none z-[80]">
                              {/* Motion Vector SVG Polyline & Arrowhead */}
                              <svg className="overflow-visible absolute top-0 left-0 w-full h-full pointer-events-none">
                                <defs>
                                  <marker
                                    id={`motionArrow_${panel.panelId}`}
                                    viewBox="0 0 10 10"
                                    refX="6"
                                    refY="5"
                                    markerWidth="6"
                                    markerHeight="6"
                                    orient="auto-start-reverse"
                                  >
                                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
                                  </marker>
                                </defs>
                                {effectivePoints.map((pt, i) => {
                                  if (i === 0) return null;
                                  const prev = effectivePoints[i - 1];
                                  const isLast = i === effectivePoints.length - 1;
                                  return (
                                    <line
                                      key={i}
                                      x1={prev.x + pos.w / 2}
                                      y1={prev.y + pos.h / 2}
                                      x2={pt.x + pos.w / 2}
                                      y2={pt.y + pos.h / 2}
                                      stroke="#f59e0b"
                                      strokeWidth="2.5"
                                      strokeDasharray="6 4"
                                      markerEnd={isLast ? `url(#motionArrow_${panel.panelId})` : undefined}
                                      opacity="0.85"
                                    />
                                  );
                                })}
                              </svg>

                              {/* Draggable Node Handles for all Path Points */}
                              {effectivePoints.map((pt, i) => {
                                const isStart = i === 0;
                                const isEnd = i === effectivePoints.length - 1;
                                return (
                                  <div
                                    key={i}
                                    onMouseDown={(e) => handleMotionHandleMouseDown(e, panel.panelId, i)}
                                    className={`w-6 h-6 rounded-full absolute -translate-x-1/2 -translate-y-1/2 border-2 border-white font-black text-[9px] flex items-center justify-center shadow-2xl pointer-events-auto cursor-grab active:cursor-grabbing hover:scale-125 transition-transform select-none ${isStart
                                      ? 'bg-emerald-500 text-slate-950 ring-4 ring-emerald-500/30 z-[90]'
                                      : isEnd
                                        ? 'bg-amber-400 text-slate-950 ring-4 ring-amber-500/40 z-[95] animate-pulse'
                                        : 'bg-cyan-400 text-slate-950 ring-4 ring-cyan-500/40 z-[92]'
                                      }`}
                                    style={{
                                      left: `${pt.x + pos.w / 2}px`,
                                      top: `${pt.y + pos.h / 2}px`
                                    }}
                                    title={`Motion Node ${i + 1} (${pt.x}px, ${pt.y}px) - Drag to bend/turn path!`}
                                  >
                                    {isStart ? '0' : isEnd ? '100' : `${i + 1}`}
                                  </div>
                                );
                              })}

                              {/* Quick Motion Path Mini-Toolbar */}
                              <div
                                className={`absolute ${pos.y < 45 ? 'top-2 left-2' : '-top-8 left-0'} bg-slate-950/95 border border-amber-500/60 text-amber-300 px-2 py-0.5 rounded-lg text-[9px] font-mono font-bold whitespace-nowrap shadow-xl pointer-events-auto flex items-center space-x-1.5 z-[96]`}
                              >
                                <i className="fas fa-route text-amber-400 text-[10px]"></i>
                                <span className="hidden sm:inline">Path Nodes ({effectivePoints.length}):</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleAddMotionPathNode(panel);
                                  }}
                                  className="px-1.5 py-0.2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded font-black cursor-pointer shadow-sm transition-transform active:scale-95"
                                  title="Add a bend node to turn the motion path"
                                >
                                  + Bend
                                </button>
                                {effectivePoints.length > 2 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleRemoveMotionPathNode(panel);
                                    }}
                                    className="px-1.5 py-0.2 bg-rose-500/20 hover:bg-rose-500/40 text-rose-300 rounded font-bold cursor-pointer border border-rose-500/30 transition-transform active:scale-95"
                                    title="Remove intermediate bending node"
                                  >
                                    - Point
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleMotionOrient(panel);
                                  }}
                                  className={`px-1.5 py-0.2 rounded font-bold cursor-pointer transition-colors border ${panel.motionOrientToPath
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  title="Turn/rotate element heading along path turns"
                                >
                                  <i className="fas fa-compass text-[9px] mr-1"></i>
                                  {panel.motionOrientToPath ? 'Turn: ON' : 'Turn: OFF'}
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </div>
                );
              })
            )}

            {/* ─── COLLECTIVE SELECTION & GROUP BOUNDING BOX WITH ACTIVE CORNER HANDLES ─── */}
            {effectiveEditMode && selectedPanelIds.length > 1 && (() => {
              const selectedPanels = appState.panels.filter(p => selectedPanelIds.includes(p.panelId));
              if (selectedPanels.length < 2) return null;

              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              selectedPanels.forEach(p => {
                const idx = panels.findIndex(item => item.panelId === p.panelId);
                const pos = getPanelPos(p, idx);
                if (pos.x < minX) minX = pos.x;
                if (pos.y < minY) minY = pos.y;
                if (pos.x + pos.w > maxX) maxX = pos.x + pos.w;
                if (pos.y + pos.h > maxY) maxY = pos.y + pos.h;
              });

              const groupW = maxX - minX;
              const groupH = maxY - minY;
              if (groupW <= 0 || groupH <= 0) return null;

              const isAllGrouped = selectedPanels.every(p => p.groupId && p.groupId === selectedPanels[0].groupId);
              const groupName = isAllGrouped ? (selectedPanels[0].groupName || 'Group Container') : null;
              const borderColor = isAllGrouped ? 'border-indigo-400' : 'border-sky-400';
              const handleBorder = isAllGrouped ? 'border-indigo-500' : 'border-sky-500';

              return (
                <div
                  className="absolute pointer-events-none z-[65]"
                  style={{
                    left: `${minX}px`,
                    top: `${minY}px`,
                    width: `${groupW}px`,
                    height: `${groupH}px`,
                  }}
                >
                  {/* Outer Lining of Group / Selection (Corner Lining) */}
                  <div className={`absolute inset-0 border-2 border-dashed ${borderColor} rounded-sm shadow-[0_0_15px_rgba(56,189,248,0.3)] pointer-events-none`} />

                  {/* Corner Accent Brackets for CAD / Industrial SCADA Styling */}
                  <div className={`absolute -top-1.5 -left-1.5 w-4 h-4 border-t-2 border-l-2 ${isAllGrouped ? 'border-indigo-300' : 'border-sky-300'} pointer-events-none`} />
                  <div className={`absolute -top-1.5 -right-1.5 w-4 h-4 border-t-2 border-r-2 ${isAllGrouped ? 'border-indigo-300' : 'border-sky-300'} pointer-events-none`} />
                  <div className={`absolute -bottom-1.5 -left-1.5 w-4 h-4 border-b-2 border-l-2 ${isAllGrouped ? 'border-indigo-300' : 'border-sky-300'} pointer-events-none`} />
                  <div className={`absolute -bottom-1.5 -right-1.5 w-4 h-4 border-b-2 border-r-2 ${isAllGrouped ? 'border-indigo-300' : 'border-sky-300'} pointer-events-none`} />

                  {/* Group / Multi-Selection Header Badge */}
                  <div className={`absolute ${minY < 35 ? 'top-2 left-2' : '-top-8 left-0'} flex items-center space-x-1.5 bg-slate-950/95 border ${isAllGrouped ? 'border-indigo-500/50 text-indigo-300' : 'border-sky-500/50 text-sky-300'} px-2.5 py-1 rounded-xl text-[10px] font-mono font-bold shadow-2xl pointer-events-auto select-none whitespace-nowrap`}>
                    <i className={`fas ${isAllGrouped ? 'fa-box' : 'fa-object-group'} text-[9px] ${isAllGrouped ? 'text-indigo-400' : 'text-sky-400'}`}></i>
                    <span>{isAllGrouped ? groupName : `${selectedPanels.length} Elements Selected`}</span>
                    <span className="text-slate-500">•</span>
                    <span className="text-slate-300">{Math.round(groupW)} × {Math.round(groupH)} px</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setLockGroupRatio(!lockGroupRatio);
                      }}
                      className={`ml-1 px-1.5 py-0.5 rounded-lg text-[9px] font-bold border transition-colors cursor-pointer flex items-center space-x-1 ${lockGroupRatio
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        }`}
                      title={lockGroupRatio ? "Aspect Ratio Locked (Proportional - No distortion)" : "Free Stretch Mode"}
                    >
                      <i className={`fas ${lockGroupRatio ? 'fa-lock text-emerald-400' : 'fa-unlock text-amber-400'} text-[8px]`}></i>
                      <span>{lockGroupRatio ? 'No Stretch' : 'Free Stretch'}</span>
                    </button>
                  </div>

                  {/* 8 Corner & Edge Resize Handles on Group Bounding Box */}
                  {/* Top-Left */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'nw')}
                    className={`absolute -top-2 -left-2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-nwse-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group (Top-Left)"
                  />
                  {/* Top-Center */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'n')}
                    className={`absolute -top-2 left-1/2 -translate-x-1/2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-ns-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group Height (Top)"
                  />
                  {/* Top-Right */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'ne')}
                    className={`absolute -top-2 -right-2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-nesw-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group (Top-Right)"
                  />
                  {/* Middle-Right */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'e')}
                    className={`absolute top-1/2 -right-2 -translate-y-1/2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-ew-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group Width (Right)"
                  />
                  {/* Bottom-Right (PULL CORNER HANDLE) */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'se')}
                    className="absolute -bottom-2.5 -right-2.5 w-6 h-6 bg-white border-[2.5px] border-emerald-500 rounded-sm shadow-2xl cursor-nwse-resize pointer-events-auto hover:scale-125 transition-transform z-30 ring-2 ring-emerald-400/60"
                    title="Pull to Scale Entire Group / Selection (Hold Shift to toggle stretch)"
                  >
                    <div className="w-full h-full flex items-center justify-center text-[8px] text-emerald-600 font-black">
                      <i className="fas fa-arrows-up-down-left-right"></i>
                    </div>
                  </div>
                  {/* Bottom-Center */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 's')}
                    className={`absolute -bottom-2 left-1/2 -translate-x-1/2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-ns-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group Height (Bottom)"
                  />
                  {/* Bottom-Left */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'sw')}
                    className={`absolute -bottom-2 -left-2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-nesw-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group (Bottom-Left)"
                  />
                  {/* Middle-Left */}
                  <div
                    onMouseDown={(e) => handleGroupResizeStart(e, 'w')}
                    className={`absolute top-1/2 -left-2 -translate-y-1/2 w-4 h-4 bg-white border-2 ${handleBorder} rounded-sm shadow-xl cursor-ew-resize pointer-events-auto hover:scale-125 transition-transform z-30`}
                    title="Resize Group Width (Left)"
                  />
                </div>
              );
            })()}
          </div>
          </div>
        </div>
      </div>

      {/* Floating Right-Click Context Menu */}
      {contextMenu.isOpen && !isClientMode && effectiveEditMode && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute z-50 bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-1.5 min-w-[220px] text-xs font-semibold animate-in fade-in duration-150 space-y-1"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
        >
          {/* Header */}
          <div className="px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 border-b border-slate-800/80 flex items-center justify-between">
            <span>{contextMenu.panelId ? 'Element Options' : 'Screen Canvas'}</span>
            <i className="fas fa-sliders text-sky-400 text-[10px]"></i>
          </div>

          {contextMenu.panelId ? (
            <>
              {/* Element Context Menu Actions */}
              <button
                type="button"
                onClick={() => {
                  handleCopySelected();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-sky-300 hover:text-sky-200 flex items-center justify-between transition-colors font-semibold"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-copy text-sky-400 w-4 text-center"></i>
                  <span>Copy ({selectedPanelIds.length})</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+C</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleCutSelected();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-rose-300 hover:text-rose-200 flex items-center justify-between transition-colors font-semibold"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-scissors text-rose-400 w-4 text-center"></i>
                  <span>Cut ({selectedPanelIds.length})</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+X</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handlePasteFromClipboard(contextMenu.canvasX !== undefined ? { x: contextMenu.canvasX, y: contextMenu.canvasY ?? 100 } : undefined);
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-emerald-300 hover:text-emerald-200 flex items-center justify-between transition-colors font-semibold"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-paste text-emerald-400 w-4 text-center"></i>
                  <span>Paste</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+V</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const p = panels.find(item => item.panelId === contextMenu.panelId);
                  if (p) onEditPanel(p);
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-slate-200 hover:text-white flex items-center space-x-2.5 transition-colors"
              >
                <i className="fas fa-gear text-amber-400 w-4 text-center"></i>
                <span>Edit Configuration</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const p = panels.find(item => item.panelId === contextMenu.panelId);
                  if (p) {
                    updateSelectedPanelProp('textWrap', !p.textWrap);
                  }
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-slate-200 hover:text-white flex items-center justify-between transition-colors"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-text-width text-amber-400 w-4 text-center"></i>
                  <span>Wrap Panel Name</span>
                </div>
                <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${panels.find(item => item.panelId === contextMenu.panelId)?.textWrap
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-slate-800 text-slate-400'
                  }`}>
                  {panels.find(item => item.panelId === contextMenu.panelId)?.textWrap ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleDuplicateSelected();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-slate-200 hover:text-white flex items-center justify-between transition-colors"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-clone text-sky-400 w-4 text-center"></i>
                  <span>Duplicate</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+D</span>
              </button>

              {/* Copy & Paste Properties Options */}
              <button
                type="button"
                onClick={() => {
                  handleCopyProperties();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-amber-300 hover:text-amber-200 flex items-center space-x-2.5 transition-colors"
              >
                <i className="fas fa-paintbrush text-amber-400 w-4 text-center"></i>
                <span>Copy Visual Properties</span>
                <span className="ml-auto text-[10px] font-mono text-slate-500">Ctrl+Shift+C</span>
              </button>

              <button
                type="button"
                disabled={!copiedProperties}
                onClick={() => {
                  handlePasteProperties();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className={`w-full text-left px-3 py-1.5 rounded-xl flex items-center space-x-2.5 transition-colors ${copiedProperties
                  ? 'hover:bg-slate-800 text-amber-300 hover:text-amber-200 font-bold'
                  : 'opacity-40 cursor-not-allowed text-slate-500'
                  }`}
              >
                <i className="fas fa-paint-roller text-amber-400 w-4 text-center"></i>
                <span>Paste Visual Properties ({selectedPanelIds.length})</span>
                <span className="ml-auto text-[10px] font-mono text-slate-500">Ctrl+Shift+V</span>
              </button>

              {/* Layering Z-Index Sub-Menu / Items */}
              <div className="pt-1 border-t border-slate-800/80 my-0.5 space-y-0.5">
                <div className="px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                  <span>Layer Order</span>
                  <i className="fas fa-layer-group text-slate-400 text-[9px]"></i>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    handleBringToVeryFront();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white flex items-center space-x-2.5 transition-colors"
                >
                  <i className="fas fa-arrow-up-to-line text-sky-400 w-4 text-center text-xs"></i>
                  <span>Bring to Very Front</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleBringOneLayerFront();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white flex items-center space-x-2.5 transition-colors"
                >
                  <i className="fas fa-arrow-up text-sky-400 w-4 text-center text-xs"></i>
                  <span>Bring 1 Layer Forward</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSendOneLayerBack();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white flex items-center space-x-2.5 transition-colors"
                >
                  <i className="fas fa-arrow-down text-sky-400 w-4 text-center text-xs"></i>
                  <span>Send 1 Layer Backward</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleSendToVeryBack();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white flex items-center space-x-2.5 transition-colors"
                >
                  <i className="fas fa-arrow-down-to-line text-sky-400 w-4 text-center text-xs"></i>
                  <span>Send to Very Back</span>
                </button>
              </div>

              {selectedPanelIds.length >= 2 && (
                <button
                  type="button"
                  onClick={() => {
                    handleGroupSelected();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-indigo-300 hover:text-indigo-200 flex items-center space-x-2.5 transition-colors font-bold"
                >
                  <i className="fas fa-link text-indigo-400 w-4 text-center"></i>
                  <span>Group Elements</span>
                </button>
              )}

              {hasGroupedSelected && (
                <button
                  type="button"
                  onClick={() => {
                    handleUngroupSelected();
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-slate-300 hover:text-white flex items-center space-x-2.5 transition-colors"
                >
                  <i className="fas fa-link-slash text-slate-400 w-4 text-center"></i>
                  <span>Ungroup Elements</span>
                </button>
              )}

              {/* 3D Canvas: Import from Library (only shown when right-clicking a CANVAS_3D panel) */}
              {(() => {
                const targetPanel = panels.find(p => p.panelId === contextMenu.panelId);
                return targetPanel?.type === PanelType.CANVAS_3D ? (
                  <>
                    <div className="border-t border-slate-800/80 my-1"></div>
                    <div className="px-2.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                      <i className="fas fa-cube text-indigo-400"></i>
                      <span>3D Assembly</span>
                      {targetPanel.canvas3dAssemblyId && (
                        <span className="ml-auto text-emerald-400 text-[9px]"><i className="fas fa-check-circle"></i> Loaded</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLibraryBrowserTarget(contextMenu.panelId!);
                        setContextMenu({ isOpen: false, x: 0, y: 0 });
                      }}
                      className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-indigo-500/20 text-indigo-300 hover:text-indigo-200 flex items-center space-x-2.5 transition-colors font-bold"
                    >
                      <i className="fas fa-arrow-down-to-bracket text-indigo-400 w-4 text-center"></i>
                      <span>Import from Library ({ProjectLibrary.count()})</span>
                    </button>
                    {targetPanel.canvas3dAssemblyId && (
                      <button
                        type="button"
                        onClick={() => {
                          handleUpdatePanelPropSingle(contextMenu.panelId!, 'canvas3dAssemblyId', undefined);
                          setContextMenu({ isOpen: false, x: 0, y: 0 });
                        }}
                        className="w-full text-left px-3 py-1 rounded-xl hover:bg-rose-500/10 text-rose-400 hover:text-rose-300 flex items-center space-x-2.5 transition-colors"
                      >
                        <i className="fas fa-xmark text-rose-400 w-4 text-center"></i>
                        <span>Clear 3D Assembly</span>
                      </button>
                    )}
                  </>
                ) : null;
              })()}

              <div className="border-t border-slate-800/80 my-1"></div>

              <button
                type="button"
                onClick={() => {
                  handleDeleteSelected();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 flex items-center justify-between transition-colors"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-trash text-rose-400 w-4 text-center"></i>
                  <span>Delete Element(s)</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Del</span>
              </button>
            </>
          ) : (
            <>
              {/* Screen Canvas Context Menu Actions */}
              <button
                type="button"
                onClick={() => {
                  handlePasteFromClipboard(contextMenu.canvasX !== undefined ? { x: contextMenu.canvasX, y: contextMenu.canvasY ?? 100 } : undefined);
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-emerald-300 hover:text-emerald-200 flex items-center justify-between transition-colors font-bold"
              >
                <div className="flex items-center space-x-2.5">
                  <i className="fas fa-paste text-emerald-400 w-4 text-center"></i>
                  <span>Paste Clipboard Content</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500">Ctrl+V</span>
              </button>

              <div className="border-t border-slate-800/80 my-1"></div>

              <button
                type="button"
                onClick={() => {
                  onOpenAddPanel();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-sky-300 hover:text-sky-200 flex items-center space-x-2.5 transition-colors font-bold"
              >
                <i className="fas fa-plus text-sky-400 w-4 text-center"></i>
                <span>Add New Element</span>
              </button>

              {/* Add 3D Canvas Widget */}
              <button
                type="button"
                onClick={() => {
                  const latest = appStateRef.current;
                  const targetDashId = activeDashboard?.dashboardId;
                  const targetConnId = activeDashboard?.connectionId || latest.connections[0]?.connectionId || 'conn_demo';
                  if (!targetDashId) return; // no dashboard selected, ignore
                  const limitCheck = EditionManager.fromState(latest).CanCreateWidget(latest, 1);
                  if (!limitCheck.allowed) {
                    store.setCommunityLimitNotice?.(limitCheck.reason || 'Edition limit reached.');
                    setContextMenu({ isOpen: false, x: 0, y: 0 });
                    return;
                  }
                  const newPanel: Panel = {
                    panelId: generateUniqueId('panel_3d'),
                    panelName: '3D Viewport',
                    type: PanelType.CANVAS_3D,
                    dashboardId: targetDashId,
                    connectionId: targetConnId,
                    x: contextMenu.canvasX ?? 60,
                    y: contextMenu.canvasY ?? 60,
                    w: 400,
                    h: 320,
                    canvas3dCameraPreset: 'isometric',
                    canvas3dShowGrid: true,
                    canvas3dShowAxes: true,
                    canvas3dBgAlpha: 0,
                  } as Panel;
                  updateAppStateWithHistory({ ...latest, panels: [...latest.panels, newPanel] });
                  setSelectedPanelIds([newPanel.panelId]);
                  setMasterPanelId(newPanel.panelId);
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-indigo-500/20 text-indigo-300 hover:text-indigo-200 flex items-center space-x-2.5 transition-colors font-bold"
              >
                <i className="fas fa-cube text-indigo-400 w-4 text-center"></i>
                <span>Add 3D Canvas</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleSelectAll();
                  setContextMenu({ isOpen: false, x: 0, y: 0 });
                }}
                className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-slate-800 text-slate-200 hover:text-white flex items-center space-x-2.5 transition-colors"
              >
                <i className="fas fa-border-all text-amber-400 w-4 text-center"></i>
                <span>Select All ({panels.length} Elements)</span>
              </button>

              <div className="border-t border-slate-800/80 my-1"></div>

              {/* Screen Background Color Options */}
              <div className="px-2 py-1 space-y-1.5">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Set Screen Background:</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {CANVAS_PRESET_COLORS.map(c => (
                    <button
                      key={c.color}
                      type="button"
                      onClick={() => {
                        updateCanvasBgColor(c.color);
                        setContextMenu({ isOpen: false, x: 0, y: 0 });
                      }}
                      className="w-5 h-5 rounded-md border border-slate-700 hover:scale-110 transition-transform cursor-pointer"
                      style={{ backgroundColor: c.color }}
                      title={c.name}
                    />
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Touch 7-Segment Keypad Popup Modal */}
      <KeypadModal
        isOpen={keypadConfig.isOpen}
        onClose={() => setKeypadConfig({ isOpen: false })}
        onConfirm={handleConfirmKeypad}
        initialValue={keypadConfig.currentVal}
        title={keypadConfig.panel?.panelName || 'Set Point Entry'}
        unit={keypadConfig.panel?.unit}
        min={keypadConfig.panel?.payloadMin}
        max={keypadConfig.panel?.payloadMax}
      />

      {/* Symbol Factory 3.0 Industrial Equipment Library Modal */}
      <SymbolLibraryModal
        isOpen={isSymbolLibraryOpen}
        onClose={() => setIsSymbolLibraryOpen(false)}
        onSelectSymbol={handleSelectIndustrialSymbol}
      />

      {/* Project 3D Library Browser — opens when user right-clicks a CANVAS_3D panel and selects 'Import from Library' */}
      <ProjectLibraryBrowser
        isOpen={!!libraryBrowserTarget}
        onClose={() => setLibraryBrowserTarget(null)}
        onImport={(assembly) => {
          if (libraryBrowserTarget) {
            // Write the assemblyId into the panel — HmiCanvas3dViewport detects the change
            // via a useEffect and loads the new assembly. Tags are matched by SCADA object
            // IDs which are the same across 3D Studio and HMI canvas (no remapping needed).
            handleUpdatePanelPropSingle(libraryBrowserTarget, 'canvas3dAssemblyId', assembly.assemblyId);
          }
          setLibraryBrowserTarget(null);
        }}
      />

      {/* Delete Confirmation Popup Modal */}
      {deleteModalConfig.isOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-150"
          onClick={() => setDeleteModalConfig({ isOpen: false, panelIds: [], panelNames: [] })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setDeleteModalConfig({ isOpen: false, panelIds: [], panelNames: [] });
            if (e.key === 'Enter') handleConfirmDelete();
          }}
          tabIndex={-1}
        >
          <div
            className="bg-[#0f172a] border border-rose-500/40 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 relative text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start space-x-3.5">
              <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <i className="fas fa-trash-can text-lg"></i>
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold text-white tracking-wide">
                  {deleteModalConfig.panelIds.length > 1
                    ? `Delete ${deleteModalConfig.panelIds.length} Selected Elements?`
                    : `Delete Element?`}
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {deleteModalConfig.panelIds.length > 1 ? (
                    <>Are you sure you want to delete <span className="text-rose-400 font-semibold">{deleteModalConfig.panelIds.length} elements</span> ({deleteModalConfig.panelNames.slice(0, 3).join(', ')}{deleteModalConfig.panelNames.length > 3 ? '...' : ''}) from the canvas?</>
                  ) : (
                    <>Are you sure you want to delete <span className="text-rose-400 font-semibold">"{deleteModalConfig.panelNames[0] || 'Selected Element'}"</span> from the canvas?</>
                  )}
                </p>
              </div>
            </div>

            <div className="bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 text-[11px] text-slate-400 flex items-center space-x-2">
              <i className="fas fa-info-circle text-sky-400 text-xs"></i>
              <span>You can restore deleted elements at any time with <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[10px] border border-slate-700">Ctrl+Z</kbd></span>
            </div>

            <div className="flex items-center justify-end space-x-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteModalConfig({ isOpen: false, panelIds: [], panelNames: [] })}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold text-xs transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold text-xs shadow-lg shadow-rose-600/30 transition-all flex items-center space-x-1.5 cursor-pointer"
              >
                <i className="fas fa-trash-can text-xs"></i>
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visual Property Copy / Paste Toast Banner */}
      {propertyCopiedToast && (
        <div className="fixed top-20 right-8 z-50 bg-amber-500 text-slate-950 px-4 py-2.5 rounded-2xl font-extrabold text-xs shadow-2xl border border-amber-300 flex items-center space-x-2.5 animate-in fade-in slide-in-from-top-4 duration-200">
          <i className="fas fa-paintbrush text-sm"></i>
          <span>{propertyCopiedToast}</span>
        </div>
      )}

      {/* AI Screen Builder Modal */}
      <AiCanvasBuilderModal
        isOpen={isAiBuilderModalOpen}
        onClose={() => setIsAiBuilderModalOpen(false)}
        onAddPanelsToCanvas={handleAddPanelsFromAi}
        activeDashboardId={activeDashboardId}
      />

      {/* Dashboard Find & Replace Modal */}
      <DashboardFindReplaceModal
        isOpen={isFindReplaceOpen}
        onClose={() => setIsFindReplaceOpen(false)}
        appState={appState}
        activeDashboardId={activeDashboardId}
        selectedPanelIds={selectedPanelIds}
        onSelectDashboard={onSelectDashboard}
        onSelectPanel={(panelId) => {
          setSelectedPanelIds([panelId]);
        }}
        onUpdateAppState={updateAppStateWithHistory}
        onHighlightPanel={handleHighlightPanel}
        onToast={(msg) => showToast(msg, 2500)}
        initialMode={findReplaceMode}
      />

      {/* Publish Confirmation Dialog (when panel.confirmPublish is enabled) */}
      {confirmPublishDialog?.isOpen && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setConfirmPublishDialog(null)}
        >
          <div
            className="bg-[#0f172a] border border-amber-500/50 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start space-x-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shrink-0">
                <i className="fas fa-shield-halved text-base"></i>
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-white">Confirm Write Operation</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Send <span className="text-amber-300 font-mono font-bold">{String(confirmPublishDialog.payload)}</span> to{' '}
                  <span className="text-sky-300 font-semibold">{confirmPublishDialog.panelName}</span>?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setConfirmPublishDialog(null)}
                className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  const dlg = confirmPublishDialog;
                  setConfirmPublishDialog(null);
                  if (dlg && onPublish && dlg.topic) {
                    onPublish(dlg.topic, dlg.payload);
                  }
                }}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold cursor-pointer"
              >
                Confirm Write
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign Sub-Customer .tasc Package Modal */}
      {assignFleetModalPanel && (
        <AssignClientTascModal
          isOpen={!!assignFleetModalPanel}
          onClose={() => setAssignFleetModalPanel(null)}
          panel={assignFleetModalPanel}
          appState={appState}
          onSaveFleetPanel={(updatedPanel, newAppState) => {
            updateAppStateWithHistory(newAppState);
            setAssignFleetModalPanel(null);
          }}
        />
      )}

      {/* Floating Top-Left "Return to Master Fleet" Button when inside sub-customer screens without canvas button */}
      {isCurrentSubScreen && masterDashboardId && !hasReturnBtnPanel && (
        <div className="fixed top-16 left-6 z-50 pointer-events-auto">
          <button
            type="button"
            onClick={() => {
              if (onSelectDashboard) onSelectDashboard(masterDashboardId);
            }}
            className="group flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-slate-900/95 hover:bg-sky-950 text-sky-400 hover:text-sky-300 border border-sky-500/50 hover:border-sky-400 shadow-2xl backdrop-blur-xl transition-all cursor-pointer hover:scale-105 active:scale-95"
            title="Return back to Master Fleet Dashboard"
          >
            <i className="fas fa-arrow-left text-xs group-hover:-translate-x-1 transition-transform"></i>
            <span className="font-extrabold text-[11px] tracking-wide uppercase">Return to Master Fleet</span>
          </button>
        </div>
      )}

    </div>
  );
};

export default WebHmiCanvasView;
