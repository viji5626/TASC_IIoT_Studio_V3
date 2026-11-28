import React, { createContext, useContext, useState, useMemo, useCallback, useEffect } from 'react';
import { 
  AppState, 
  AppView, 
  Dashboard, 
  MqttConnection, 
  Panel, 
  ActiveAlarm, 
  MqttMessageLog,
  DriverConnection,
  DriverTag,
  ProductEdition
} from '../types';
import { useSessionEngine } from './useSessionEngine';
import { useMqttEngine } from './useMqttEngine';
import { useDriverEngine } from './useDriverEngine';
import { useAlarmEngine } from './useAlarmEngine';
import { EditionManager } from '../utils/EditionManager';
import { getAppTheme, AppThemePreset } from '../utils/theme';
import { registerCustomTag } from '../utils/tagManager';
import { getSampleProject } from '../utils/sampleProjectPreset';
import { sanitizeAppState } from '../utils/EditionManager';
import { OperatorAuthContext } from './OperatorAuthContext';
import { operatorAuthClient } from '../services/operatorAuthClientService';
import { generateUniqueId } from '../utils/idGenerator';
import { clonePanelWithFreshIds } from '../utils/hmiShapes';

export interface AppContextType {
  // Session / State
  appState: AppState;
  setAppState: React.Dispatch<React.SetStateAction<AppState>>;
  userRole: 'admin' | 'client' | 'gate' | 'community';
  setUserRole: React.Dispatch<React.SetStateAction<'admin' | 'client' | 'gate' | 'community'>>;
  productEdition: ProductEdition;
  setProductEdition: React.Dispatch<React.SetStateAction<ProductEdition>>;
  clientInfo: AppState['clientInfo'];
  setClientInfo: React.Dispatch<React.SetStateAction<AppState['clientInfo']>>;
  isLocked: boolean;
  setIsLocked: React.Dispatch<React.SetStateAction<boolean>>;
  showLockedNotice: boolean;
  setShowLockedNotice: React.Dispatch<React.SetStateAction<boolean>>;
  isRuntimeUnlocked: boolean;
  setIsRuntimeUnlocked: React.Dispatch<React.SetStateAction<boolean>>;
  pendingAction: (() => void) | null;
  setPendingAction: React.Dispatch<React.SetStateAction<(() => void) | null>>;
  isPinModalOpen: boolean;
  setIsPinModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  pinModalMode: 'enter' | 'set';
  setPinModalMode: React.Dispatch<React.SetStateAction<'enter' | 'set'>>;
  isFullscreen: boolean;
  handleToggleFullscreen: () => void;
  handleExitFullscreen: () => void;
  isTourOpen: boolean;
  setIsTourOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isHistorianPrivateBrowsing: boolean;
  unreadScheduledReports: number;
  setUnreadScheduledReports: React.Dispatch<React.SetStateAction<number>>;
  isClientSetupSaved: boolean;
  setIsClientSetupSaved: React.Dispatch<React.SetStateAction<boolean>>;
  isExportClientPackageOpen: boolean;
  setIsExportClientPackageOpen: React.Dispatch<React.SetStateAction<boolean>>;
  showClientReadOnlyNotice: boolean;
  setShowClientReadOnlyNotice: React.Dispatch<React.SetStateAction<boolean>>;
  communityLimitNotice: string | null;
  setCommunityLimitNotice: React.Dispatch<React.SetStateAction<string | null>>;
  isExitSessionModalOpen: boolean;
  setIsExitSessionModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isClearAllModalOpen: boolean;
  setIsClearAllModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  confirmModal: {
    isOpen: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    confirmVariant?: 'danger' | 'primary';
    onConfirm: () => void;
  };
  setConfirmModal: React.Dispatch<React.SetStateAction<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    confirmVariant?: 'danger' | 'primary';
    onConfirm: () => void;
  }>>;

  // Navigation / Active IDs
  currentView: AppView;
  setCurrentView: React.Dispatch<React.SetStateAction<AppView>>;
  activeConnectionId: string;
  setActiveConnectionId: React.Dispatch<React.SetStateAction<string>>;
  activeDashboardId: string;
  setActiveDashboardId: React.Dispatch<React.SetStateAction<string>>;
  isHmiEditMode: boolean;
  setIsHmiEditMode: React.Dispatch<React.SetStateAction<boolean>>;
  selectedPanelId: string | null;
  setSelectedPanelId: React.Dispatch<React.SetStateAction<string | null>>;

  // Derived Objects
  activeConnection: MqttConnection | undefined;
  activeDashboard: Dashboard | undefined;
  activePanels: Panel[];
  activeConnectionDashboards: Dashboard[];
  editionMgr: EditionManager;
  activeThemeObj: AppThemePreset;

  // Real-time Data
  latestValues: Record<string, { val: any; time: string; timestampMs?: number; quality?: string; rawPayload?: any; sentTime?: string; lastGoodValue?: any; lastGoodTimestamp?: string }>;
  setLatestValues: React.Dispatch<React.SetStateAction<Record<string, any>>>;
  historyValues: Record<string, { value: number; time: string; timestampMs?: number }[]>;
  setHistoryValues: React.Dispatch<React.SetStateAction<Record<string, { value: number; time: string; timestampMs?: number }[]>>>;
  mqttLogs: MqttMessageLog[];
  mqttConnected: boolean;
  brokerStatusMap: Record<string, 'connected' | 'connecting' | 'disconnected'>;
  isSimulated: boolean;
  setIsSimulated: (v: boolean) => void;

  // Alarms
  activeAlarms: ActiveAlarm[];
  acknowledgedAlarms: Record<string, boolean>;
  latestAlarmTriggered: ActiveAlarm | null;
  isAlarmModalOpen: boolean;
  setIsAlarmModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isAlarmHistorianModalOpen: boolean;
  setIsAlarmHistorianModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isFddModalOpen: boolean;
  setIsFddModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isVibrateEnabled: boolean;
  setIsVibrateEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  isSoundEnabled: boolean;
  setIsSoundEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  isAutoPopupEnabled: boolean;
  setIsAutoPopupEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  handleAcknowledgeAlarm: (alarmKey: string) => void;
  handleAcknowledgeAllAlarms: () => void;

  // Modals & UI
  isSidebarOpen: boolean;
  setIsSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isDashMenuOpen: boolean;
  setIsDashMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isAddPanelOpen: boolean;
  setIsAddPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  editingPanel: Partial<Panel> | null;
  setEditingPanel: React.Dispatch<React.SetStateAction<Partial<Panel> | null>>;
  editingDashboard: Dashboard | null;
  setEditingDashboard: React.Dispatch<React.SetStateAction<Dashboard | null>>;
  editingConnection: MqttConnection | undefined;
  setEditingConnection: React.Dispatch<React.SetStateAction<MqttConnection | undefined>>;
  activeConnMenuId: string | null;
  setActiveConnMenuId: React.Dispatch<React.SetStateAction<string | null>>;
  activeDashTabMenuId: string | null;
  setActiveDashTabMenuId: React.Dispatch<React.SetStateAction<string | null>>;
  sharingConnection: MqttConnection | null;
  setSharingConnection: React.Dispatch<React.SetStateAction<MqttConnection | null>>;
  isCloneModalOpen: boolean;
  setIsCloneModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isAiDrawerOpen: boolean;
  setIsAiDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>;

  // Handlers
  handlePublish: (topic: string, payload: string | number) => void;
  executePublish: (topic: string, payload: string | number) => void;
  /** Live driver bridge (PLC read/write socket). Used for writes that must be confirmed by the server. */
  driverBridgeClientRef: React.MutableRefObject<any>;
  handleAddPanelSelect: (type: string) => void;
  handleSavePanel: (panelData: any) => void;
  handleDeletePanel: (panelId: string) => void;
  handleClonePanels: (panelIds: string[]) => void;
  handleQuickClonePanel: (panel: Panel) => void;
  handleReorderPanels: (reorderedActivePanels: Panel[]) => void;
  handleQuickResizePanel: (panelId: string, colSpan: number, rowSpan: number) => void;
  handleCreateConnection: (connData: MqttConnection, dashboardsData: Dashboard[]) => void;
  handleDeleteConnection: (connId: string) => void;
  handleCopyConnection: (connId: string) => void;
  handleAddDriverConnection: (conn: DriverConnection) => void;
  handleUpdateDriverConnection: (conn: DriverConnection) => void;
  handleDeleteDriverConnection: (connectionId: string) => void;
  handleAddDriverTag: (tag: DriverTag) => void;
  handleUpdateDriverTag: (tag: DriverTag) => void;
  handleDeleteDriverTag: (tagId: string) => void;
  handleImportDriverTags: (tags: DriverTag[]) => void;
  handleImportOpcUaTag: (tag: DriverTag) => void;
  handleDeleteDashboard: (dashId: string) => void;
  handleCopyDashboard: (dashId: string) => void;
  handleEditDashboard: (dash: Dashboard) => void;
  handleOpenActiveBrokerSettings: () => void;
  handleShareDashboard: (dash: Dashboard) => void;
  handleSelectDashboard: (dashId: string) => void;
  handleToggleLock: () => void;
  handleOpenAddPanel: () => void;
  handleLoadHatcheryDemo: () => void;
  handleSaveAndExitSession: () => void;
  handleExitSessionWithoutSave: () => void;
  handleClearClientSavedSetup: () => void;
  handleLoadSavedClientSetup: (onNavigateDashboard?: (dashId?: string, connId?: string) => void) => void;
  handleLoadSavedCommunitySetup: (asClientMode?: boolean, onNavigateDashboard?: (dashId?: string, connId?: string) => void) => void;
  handleRequestExitSession: () => void;
  handleRequestClearAll: () => void;
  handleConfirmClearAll: () => void;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppContextProvider({ children }: { children: React.ReactNode }) {
  const sessionEngine = useSessionEngine();
  const {
    appState,
    setAppState,
    userRole,
    setUserRole,
    productEdition,
    setProductEdition,
    clientInfo,
    setClientInfo,
    isLocked,
    setIsLocked,
    showLockedNotice,
    setShowLockedNotice,
    isRuntimeUnlocked,
    setIsRuntimeUnlocked,
    pendingAction,
    setPendingAction,
    isPinModalOpen,
    setIsPinModalOpen,
    pinModalMode,
    setPinModalMode,
    isFullscreen,
    handleToggleFullscreen,
    handleExitFullscreen,
    isTourOpen,
    setIsTourOpen,
    isHistorianPrivateBrowsing,
    unreadScheduledReports,
    setUnreadScheduledReports,
    isClientSetupSaved,
    setIsClientSetupSaved,
    isExportClientPackageOpen,
    setIsExportClientPackageOpen,
    showClientReadOnlyNotice,
    setShowClientReadOnlyNotice,
    communityLimitNotice,
    setCommunityLimitNotice,
    isExitSessionModalOpen,
    setIsExitSessionModalOpen,
    isClearAllModalOpen,
    setIsClearAllModalOpen,
    confirmModal,
    setConfirmModal,
    resetRuntimeTimeoutTimer,
    handleSaveAndExitSession,
    handleExitSessionWithoutSave,
    handleClearClientSavedSetup,
    handleLoadSavedClientSetup,
    handleLoadSavedCommunitySetup,
    handleRequestExitSession,
    handleRequestClearAll,
    handleConfirmClearAll
  } = sessionEngine;

  // Navigation & View state
  const [currentView, setCurrentView] = useState<AppView>(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname.toLowerCase();
      const hash = window.location.hash.toLowerCase();
      if (path.includes('traceability_studio') || path.includes('traceability') || hash.includes('traceability_studio') || hash.includes('traceability')) {
        return AppView.TRACEABILITY_STUDIO;
      }
      if (path.includes('production_studio') || path.includes('oee_studio') || hash.includes('production_studio') || hash.includes('oee_studio')) {
        return AppView.OEE_STUDIO;
      }
    }
    return AppView.DASHBOARD;
  });
  const [activeConnectionId, setActiveConnectionId] = useState<string>(
    appState.connections[0]?.connectionId || ''
  );
  const [activeDashboardId, setActiveDashboardId] = useState<string>(
    appState.dashboards.find(d => d.isHome)?.dashboardId || appState.dashboards[0]?.dashboardId || ''
  );
  const [isHmiEditMode, setIsHmiEditMode] = useState<boolean>(() => {
    const isClient = userRole === 'client' || productEdition === ProductEdition.CLIENT_RUNTIME || !!appState.isLockedPackage;
    return !isClient;
  });

  useEffect(() => {
    const isClient = userRole === 'client' || productEdition === ProductEdition.CLIENT_RUNTIME || !!appState.isLockedPackage;
    if (isClient) {
      setIsHmiEditMode(false);
    }
  }, [userRole, productEdition, appState.isLockedPackage]);

  const editionMgr = useMemo(() => {
    return EditionManager.fromState(appState);
  }, [appState]);

  // Community Edition: Revoke moving to other screens; fallback to home screen
  useEffect(() => {
    if (editionMgr.IsCommunity()) {
      const homeDash = appState.dashboards?.find(d => d.isHome) || appState.dashboards?.[0];
      if (homeDash && activeDashboardId && activeDashboardId !== homeDash.dashboardId) {
        setActiveDashboardId(homeDash.dashboardId);
      }
    }
  }, [editionMgr, appState.dashboards, activeDashboardId]);

  useEffect(() => {
    const handleSetEditMode = (e: any) => {
      if (typeof e?.detail === 'boolean') {
        setIsHmiEditMode(e.detail);
      } else {
        setIsHmiEditMode(prev => !prev);
      }
    };
    window.addEventListener('tasc-set-edit-mode', handleSetEditMode);
    return () => window.removeEventListener('tasc-set-edit-mode', handleSetEditMode);
  }, []);

  const [selectedPanelId, setSelectedPanelId] = useState<string | null>(null);

  // Modals & UI Drawers
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDashMenuOpen, setIsDashMenuOpen] = useState(false);
  const [isAddPanelOpen, setIsAddPanelOpen] = useState(false);
  const [editingPanel, setEditingPanel] = useState<Partial<Panel> | null>(null);
  const [editingDashboard, setEditingDashboard] = useState<Dashboard | null>(null);
  const [editingConnection, setEditingConnection] = useState<MqttConnection | undefined>(undefined);
  const [activeConnMenuId, setActiveConnMenuId] = useState<string | null>(null);
  const [activeDashTabMenuId, setActiveDashTabMenuId] = useState<string | null>(null);
  const [sharingConnection, setSharingConnection] = useState<MqttConnection | null>(null);
  const [isCloneModalOpen, setIsCloneModalOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);

  // Derived Objects
  const activeConnection = useMemo(() => {
    return appState.connections.find(c => c.connectionId === activeConnectionId) || appState.connections[0];
  }, [appState.connections, activeConnectionId]);

  const activeConnectionDashboards = useMemo(() => {
    return appState.dashboards.filter(d => 
      !activeConnection?.connectionId || 
      d.connectionId === activeConnection?.connectionId || 
      !d.connectionId
    );
  }, [appState.dashboards, activeConnection]);

  const activeDashboard = useMemo(() => {
    return (
      appState.dashboards.find(d => d.dashboardId === activeDashboardId) || 
      activeConnectionDashboards[0] || 
      appState.dashboards[0]
    );
  }, [appState.dashboards, activeDashboardId, activeConnectionDashboards]);

  const activePanels = useMemo(() => {
    return appState.panels.filter(p => p.dashboardId === activeDashboard?.dashboardId);
  }, [appState.panels, activeDashboard]);

  const activeThemeObj: AppThemePreset = useMemo(() => {
    return getAppTheme(appState.appTheme);
  }, [appState.appTheme]);

  // Shared Driver Bridge Client Ref
  const driverBridgeClientRef = React.useRef<any>(null);

  // MQTT Engine
  const mqttEngine = useMqttEngine({
    appState,
    activeConnection,
    activeDashboard,
    activePanels,
    driverBridgeClientRef,
    onResetRuntimeTimeout: resetRuntimeTimeoutTimer
  });

  const {
    latestValues,
    setLatestValues,
    historyValues,
    setHistoryValues,
    mqttLogs,
    mqttConnected,
    brokerStatusMap,
    isSimulated,
    setIsSimulated,
    executePublish
  } = mqttEngine;

  // Driver Engine
  const driverEngine = useDriverEngine({
    appState,
    setAppState,
    activePanels,
    setLatestValues,
    setHistoryValues,
    driverBridgeClientRef
  });

  // Alarm Engine
  const alarmEngine = useAlarmEngine({
    panels: appState.panels,
    latestValues
  });

  const {
    activeAlarms,
    acknowledgedAlarms,
    latestAlarmTriggered,
    isAlarmModalOpen,
    setIsAlarmModalOpen,
    isAlarmHistorianModalOpen,
    setIsAlarmHistorianModalOpen,
    isFddModalOpen,
    setIsFddModalOpen,
    isVibrateEnabled,
    setIsVibrateEnabled,
    isSoundEnabled,
    setIsSoundEnabled,
    isAutoPopupEnabled,
    setIsAutoPopupEnabled,
    handleAcknowledgeAlarm,
    handleAcknowledgeAllAlarms
  } = alarmEngine;

  // ── Operator RBAC context (may be null in Engineering Edition — context not mounted) ──
  const operatorAuthCtx = useContext(OperatorAuthContext);

  // ── Publish with Dual Auth Gate ───────────────────────────────────────────────
  // Engineering Edition (userRole === 'admin'): existing editPin/PinModal gate — UNCHANGED
  // Client Edition with Operator RBAC: Operator RBAC permission check + audit trail
  // Client Edition without Operator RBAC: Quick keypad PIN (editPin) gate (or direct write) + optional audit trail
  const handlePublish = useCallback((topic: string, payload: string | number, widgetName?: string, dashboardName?: string) => {
    const isRbacEnabled = userRole === 'client'
      ? appState.clientSecurity?.requireOperatorLogin !== false
      : false;

    // PATH 1: Keypad PIN / Open Access Gate (Engineering Edition OR Client Edition without Operator Login)
    if (!isRbacEnabled) {
      if (appState.editPin && !isRuntimeUnlocked) {
        setPinModalMode('enter');
        setPendingAction(() => () => {
          setIsRuntimeUnlocked(true);
          executePublish(topic, payload);
          if (appState.clientSecurity?.enableAuditTrail !== false) {
            operatorAuthClient.logAuditEvent('mqtt_write', { topic, payload: String(payload), widgetName, dashboardName });
          }
        });
        setIsPinModalOpen(true);
        return;
      }
      executePublish(topic, payload);
      if (appState.clientSecurity?.enableAuditTrail !== false) {
        operatorAuthClient.logAuditEvent('mqtt_write', { topic, payload: String(payload), widgetName, dashboardName });
      }
      return;
    }

    // PATH 2: CLIENT EDITION — Operator RBAC
    if (!operatorAuthCtx || !operatorAuthCtx.isAuthenticated) {
      // No operator session — dispatch event so App.tsx can show login modal
      window.dispatchEvent(new CustomEvent('op_login_required'));
      return;
    }
    if (!operatorAuthCtx.hasPermission('write')) {
      // Log denied attempt and dispatch notification event
      if (appState.clientSecurity?.enableAuditTrail !== false) {
        operatorAuthClient.logAuditEvent('mqtt_write_denied', { topic, payload: String(payload), permissionMissing: 'write', widgetName });
      }
      window.dispatchEvent(new CustomEvent('op_permission_denied', { detail: { permission: 'write', username: operatorAuthCtx.currentOperator?.displayName } }));
      return;
    }
    // ✅ Authorized — execute and audit
    executePublish(topic, payload);
    if (appState.clientSecurity?.enableAuditTrail !== false) {
      operatorAuthClient.logAuditEvent('mqtt_write', { topic, payload: String(payload), widgetName, dashboardName });
    }
  }, [userRole, appState.clientSecurity, appState.editPin, isRuntimeUnlocked, operatorAuthCtx, executePublish, setIsRuntimeUnlocked, setPendingAction, setIsPinModalOpen, setPinModalMode]);

  // ── Alarm Acknowledge with Dual Auth Gate ─────────────────────────────────────
  // Engineering Edition / Client without RBAC: direct pass-through or quick PIN
  // Client Edition with RBAC: RBAC check + audit trail
  const handleAcknowledgeAlarmGated = useCallback((alarmKey: string) => {
    const isRbacEnabled = userRole === 'client'
      ? appState.clientSecurity?.requireOperatorLogin !== false
      : false;

    // PATH 1: Engineering Edition OR Client Edition without Operator Login
    if (!isRbacEnabled) {
      if (userRole === 'client' && appState.editPin && !isRuntimeUnlocked) {
        setPinModalMode('enter');
        setPendingAction(() => () => {
          setIsRuntimeUnlocked(true);
          handleAcknowledgeAlarm(alarmKey);
          if (appState.clientSecurity?.enableAuditTrail !== false) {
            const alarm = activeAlarms.find(a => a.alarmKey === alarmKey);
            operatorAuthClient.logAuditEvent('alarm_ack', {
              alarmId: alarmKey,
              alarmMessage: alarm?.condition ?? alarmKey
            });
          }
        });
        setIsPinModalOpen(true);
        return;
      }
      handleAcknowledgeAlarm(alarmKey);
      if (appState.clientSecurity?.enableAuditTrail !== false) {
        const alarm = activeAlarms.find(a => a.alarmKey === alarmKey);
        operatorAuthClient.logAuditEvent('alarm_ack', {
          alarmId: alarmKey,
          alarmMessage: alarm?.condition ?? alarmKey
        });
      }
      return;
    }

    // PATH 2: Client Edition with RBAC
    if (!operatorAuthCtx || !operatorAuthCtx.isAuthenticated) {
      window.dispatchEvent(new CustomEvent('op_login_required'));
      return;
    }
    if (!operatorAuthCtx.hasPermission('ackAlarms')) {
      const alarm = activeAlarms.find(a => a.alarmKey === alarmKey);
      if (appState.clientSecurity?.enableAuditTrail !== false) {
        operatorAuthClient.logAuditEvent('alarm_ack_denied', {
          alarmId: alarmKey,
          alarmMessage: alarm?.condition ?? alarmKey,
          permissionMissing: 'ackAlarms'
        });
      }
      window.dispatchEvent(new CustomEvent('op_permission_denied', { detail: { permission: 'ackAlarms', username: operatorAuthCtx.currentOperator?.displayName } }));
      return;
    }
    // ✅ Authorized — ack and audit
    const alarm = activeAlarms.find(a => a.alarmKey === alarmKey);
    handleAcknowledgeAlarm(alarmKey);
    if (appState.clientSecurity?.enableAuditTrail !== false) {
      operatorAuthClient.logAuditEvent('alarm_ack', {
        alarmId: alarmKey,
        alarmMessage: alarm?.condition ?? alarmKey
      });
    }
  }, [userRole, appState.clientSecurity, appState.editPin, isRuntimeUnlocked, operatorAuthCtx, handleAcknowledgeAlarm, activeAlarms, setPinModalMode, setPendingAction, setIsRuntimeUnlocked, setIsPinModalOpen]);


  // CRUD Handlers
  const handleAddPanelSelect = useCallback((type: string) => {
    setIsAddPanelOpen(false);
    const check = editionMgr.CanCreateWidget(appState, 1);
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      } else if (check.reason) {
        setCommunityLimitNotice(check.reason);
        setTimeout(() => setCommunityLimitNotice(null), 5000);
      }
      return;
    }

    let targetDashId = activeDashboard?.dashboardId;
    let targetConnId = activeConnection?.connectionId || appState.connections[0]?.connectionId || 'conn_demo';

    if (!targetDashId) {
      targetDashId = `dash_${Date.now()}`;
      const autoDash: Dashboard = {
        dashboardId: targetDashId,
        dashboardName: 'Main Dashboard',
        connectionId: targetConnId,
        isHome: true,
        icon: 'fa-house',
        themeColor: '#0ea5e9'
      };
      setAppState(prev => ({ ...prev, dashboards: [...prev.dashboards, autoDash] }));
      setActiveDashboardId(targetDashId);
    }

    const isTableOrGraph = type === 'tasc_grid' || type === 'line_graph' || type === 'alarm_log' || type === 'canvas_3d';
    const isNonTelemetryType =
      type === 'static_text' ||
      type === 'clock' ||
      type === 'screen_jump' ||
      type === 'alarm_log' ||
      type === 'image' ||
      type === 'shape' ||
      type === 'pipe' ||
      type === 'canvas_3d' ||
      type === 'tasc_grid' ||
      type === 'date_picker' ||
      type === 'fleet_client_card';

    setEditingPanel({
      type,
      dashboardId: targetDashId,
      connectionId: targetConnId,
      panelName: type === 'tasc_grid' ? 'SQL Telemetry Table' : type === 'canvas_3d' ? '3D Viewport' : `New ${type.toUpperCase()}`,
      topic: isNonTelemetryType ? '' : `sensors/${type}`,
      qos: 0,
      colSpan: isTableOrGraph ? 2 : 1,
      rowSpan: isTableOrGraph ? 2 : 1,
      w: type === 'tasc_grid' ? 640 : type === 'canvas_3d' ? 400 : type === 'pipe' ? 240 : type === 'shape' ? 140 : undefined,
      h: (type === 'tasc_grid' || type === 'canvas_3d') ? 320 : type === 'pipe' ? 40 : type === 'shape' ? 100 : undefined,
      ...(type === 'pipe'
        ? {
            shapeType: 'pipe' as const,
            shapePoints: [{ x: 0, y: 50 }, { x: 50, y: 50 }, { x: 100, y: 50 }],
            borderWidth: 10,
            borderColor: '#64748b',
            bgColor: 'transparent',
            pipeCornerRadius: 16,
            pipeFlowDirection: 'ltr' as const,
            pipeEndType: 'flange' as const,
            pipeAnimStyle: 'bubbles' as const,
          }
        : {}),
      ...(type === 'shape'
        ? {
            shapeType: 'rectangle' as const,
            bgColor: '#1e293b',
            borderColor: '#38bdf8',
            borderWidth: 2,
            borderRadius: 8,
          }
        : {}),
      canvas3dCameraPreset: type === 'canvas_3d' ? 'isometric' : undefined,
      canvas3dShowGrid: type === 'canvas_3d' ? true : undefined,
      canvas3dShowAxes: type === 'canvas_3d' ? true : undefined,
      canvas3dBgAlpha: type === 'canvas_3d' ? 0 : undefined,
      ...(type === 'tasc_grid'
        ? {
            sqlDatabase: 'DAIKIN_EMS',
            sqlTableName: 'MeterName',
            sqlSchema: 'dbo',
            sqlPollIntervalMs: 3000,
          }
        : {}),
    });
  }, [editionMgr, appState, activeDashboard, activeConnection, setAppState, setActiveDashboardId, setEditingPanel, setShowClientReadOnlyNotice, setCommunityLimitNotice]);

  const handleSavePanel = useCallback((panelData: any) => {
    const isNewPanel = !panelData.panelId || !appState.panels.some(p => p.panelId === panelData.panelId);

    if (isNewPanel) {
      const check = editionMgr.CanCreateWidget(appState, 1);
      if (!check.allowed) {
        if (editionMgr.IsClient()) {
          setShowClientReadOnlyNotice(true);
          setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
        } else if (check.reason) {
          setCommunityLimitNotice(check.reason);
          setTimeout(() => setCommunityLimitNotice(null), 5000);
        }
        setEditingPanel(null);
        return;
      }
    } else {
      const check = editionMgr.CanEditWidget();
      if (!check.allowed) {
        if (editionMgr.IsClient()) {
          setShowClientReadOnlyNotice(true);
          setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
        }
        setEditingPanel(null);
        return;
      }
    }

    const targetConnId = panelData.connectionId || activeConnection?.connectionId || appState.connections[0]?.connectionId || 'conn_demo';
    let targetDashId = panelData.dashboardId || activeDashboard?.dashboardId || activeConnectionDashboards[0]?.dashboardId;

    let updatedDashboards = appState.dashboards;
    if (!targetDashId) {
      targetDashId = `dash_${Date.now()}`;
      const autoDash: Dashboard = {
        dashboardId: targetDashId,
        dashboardName: 'Main Dashboard',
        connectionId: targetConnId,
        isHome: true,
        icon: 'fa-house',
        themeColor: '#0ea5e9'
      };
      updatedDashboards = [...updatedDashboards, autoDash];
    }

    const completePanel: Panel = {
      ...panelData,
      w: panelData.w || (panelData.type === 'tasc_grid' ? 640 : 200),
      h: panelData.h || (panelData.type === 'tasc_grid' ? 320 : 180),
      dashboardId: targetDashId,
      connectionId: targetConnId,
      panelId: panelData.panelId || `panel_${Date.now()}`
    };

    setAppState(prev => {
      const existingPanelIdx = prev.panels.findIndex(p => p.panelId === completePanel.panelId);
      const newPanels = existingPanelIdx >= 0
        ? prev.panels.map(p => p.panelId === completePanel.panelId ? completePanel : p)
        : [...prev.panels, completePanel];

      let nextState: AppState = {
        ...prev,
        dashboards: updatedDashboards,
        panels: newPanels
      };

      if (completePanel.jsonPath && completePanel.jsonPath.trim()) {
        nextState = registerCustomTag(nextState, {
          tagName: completePanel.jsonPath.trim(),
          tagType: 'read',
          sourceType: 'manual',
          parsingDefinition: completePanel.jsonPath.trim(),
          description: `Used by widget ${completePanel.panelName}`
        });
      }

      if (completePanel.publishPattern && completePanel.publishPattern.trim()) {
        nextState = registerCustomTag(nextState, {
          tagName: completePanel.publishPattern.trim(),
          tagType: 'write',
          sourceType: 'manual',
          parsingDefinition: completePanel.publishPattern.trim(),
          description: `Used by widget ${completePanel.panelName}`
        });
      }

      return nextState;
    });

    setActiveConnectionId(targetConnId);
    setActiveDashboardId(targetDashId);
    setCurrentView(AppView.DASHBOARD);
    setEditingPanel(null);
  }, [editionMgr, appState, activeConnection, activeDashboard, activeConnectionDashboards, setAppState, setActiveConnectionId, setActiveDashboardId, setCurrentView, setEditingPanel, setShowClientReadOnlyNotice, setCommunityLimitNotice]);

  const handleDeletePanel = useCallback((panelId: string) => {
    const check = editionMgr.CanDeleteWidget();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Widget',
      message: 'Are you sure you want to delete this widget?',
      confirmLabel: 'Delete Widget',
      confirmVariant: 'danger',
      onConfirm: () => {
        setAppState(prev => ({ ...prev, panels: prev.panels.filter(p => p.panelId !== panelId) }));
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  }, [editionMgr, setConfirmModal, setAppState, setShowClientReadOnlyNotice]);

  const handleClonePanels = useCallback((panelIds: string[]) => {
    const check = editionMgr.CanCloneWidget(appState, panelIds.length);
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      } else if (check.reason) {
        setCommunityLimitNotice(check.reason);
        setTimeout(() => setCommunityLimitNotice(null), 5000);
      }
      setIsCloneModalOpen(false);
      return;
    }

    const groupIdMap = new Map<string, string>();
    const cloned = appState.panels
      .filter(p => panelIds.includes(p.panelId))
      .map((p, idx) =>
        clonePanelWithFreshIds(p, {
          dashboardId: activeDashboard?.dashboardId || p.dashboardId,
          connectionId: activeDashboard?.connectionId || p.connectionId,
          x: (p.x ?? 20) + 24 * (idx + 1),
          y: (p.y ?? 20) + 24 * (idx + 1),
          appendCopySuffix: true,
          groupIdMap,
        })
      );

    setAppState(prev => ({ ...prev, panels: [...prev.panels, ...cloned] }));
    setIsCloneModalOpen(false);
  }, [editionMgr, appState, activeDashboard, setAppState, setIsCloneModalOpen, setShowClientReadOnlyNotice, setCommunityLimitNotice]);

  const handleQuickClonePanel = useCallback((panel: Panel) => {
    const check = editionMgr.CanCloneWidget(appState, 1);
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      } else if (check.reason) {
        setCommunityLimitNotice(check.reason);
        setTimeout(() => setCommunityLimitNotice(null), 5000);
      }
      return;
    }
    handleClonePanels([panel.panelId]);
  }, [editionMgr, appState, handleClonePanels, setShowClientReadOnlyNotice, setCommunityLimitNotice]);

  const handleReorderPanels = useCallback((reorderedActivePanels: Panel[]) => {
    if (!activeDashboard) return;
    setAppState(prev => {
      const otherPanels = prev.panels.filter(p => p.dashboardId !== activeDashboard.dashboardId);
      return {
        ...prev,
        panels: [...otherPanels, ...reorderedActivePanels]
      };
    });
  }, [activeDashboard, setAppState]);

  const handleQuickResizePanel = useCallback((panelId: string, colSpan: number, rowSpan: number) => {
    setAppState(prev => ({
      ...prev,
      panels: prev.panels.map(p => p.panelId === panelId ? { ...p, colSpan, rowSpan } : p)
    }));
  }, [setAppState]);

  const handleCreateConnection = useCallback((connData: MqttConnection, dashboardsData: Dashboard[]) => {
    const check = editionMgr.CanEditBroker();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      setCurrentView(AppView.DASHBOARD);
      return;
    }

    const connId = connData.connectionId || `conn_${Date.now()}`;
    const newConn = { ...connData, connectionId: connId };
    const formattedDashboards = dashboardsData.map(d => ({ ...d, connectionId: connId }));

    setAppState(prev => {
      const existingConnIdx = prev.connections.findIndex(c => c.connectionId === connId);
      const newConns = existingConnIdx >= 0 
        ? prev.connections.map(c => c.connectionId === connId ? newConn : c)
        : [...prev.connections, newConn];

      let updatedDashboards = [...prev.dashboards];

      if (formattedDashboards.length > 0) {
        const otherDashes = prev.dashboards.filter(d => d.connectionId !== connId);
        updatedDashboards = [...otherDashes, ...formattedDashboards];
      } else if (prev.dashboards.length === 0) {
        const defaultDash: Dashboard = {
          dashboardId: `dash_${Date.now()}`,
          dashboardName: 'Main Dashboard',
          connectionId: connId,
          isHome: true,
          icon: 'fa-house',
          themeColor: '#0ea5e9'
        };
        updatedDashboards = [defaultDash];
      } else {
        updatedDashboards = prev.dashboards.map(d => !d.connectionId ? { ...d, connectionId: connId } : d);
      }

      return {
        ...prev,
        connections: newConns,
        dashboards: updatedDashboards
      };
    });

    setActiveConnectionId(connId);

    if (formattedDashboards.length > 0) {
      setActiveDashboardId(formattedDashboards[0].dashboardId);
    } else {
      setAppState(prev => {
        if (!prev.dashboards.some(d => d.dashboardId === activeDashboardId) && prev.dashboards.length > 0) {
          const homeOrFirst = prev.dashboards.find(d => d.isHome) || prev.dashboards[0];
          setActiveDashboardId(homeOrFirst.dashboardId);
        }
        return prev;
      });
    }

    setCurrentView(AppView.DASHBOARD);
  }, [editionMgr, activeDashboardId, setAppState, setActiveConnectionId, setActiveDashboardId, setCurrentView, setShowClientReadOnlyNotice]);

  const handleDeleteConnection = useCallback((connId: string) => {
    const check = editionMgr.CanDeleteBroker();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }
    const targetConn = appState.connections.find(c => c.connectionId === connId);
    const connName = targetConn ? targetConn.connectionName : 'this connection';

    setConfirmModal({
      isOpen: true,
      title: 'Delete Connection',
      message: `Are you sure you want to delete "${connName}" and all associated dashboards and widgets?`,
      confirmLabel: 'Delete Connection',
      confirmVariant: 'danger',
      onConfirm: () => {
        setAppState(prev => {
          if (activeConnectionId === connId) {
            const remaining = appState.connections.filter(c => c.connectionId !== connId);
            setActiveConnectionId(remaining[0]?.connectionId || '');
          }
          return {
            ...prev,
            connections: prev.connections.filter(c => c.connectionId !== connId),
            dashboards: prev.dashboards.filter(d => d.connectionId !== connId),
            panels: prev.panels.filter(p => p.connectionId !== connId)
          };
        });
        setActiveConnMenuId(null);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  }, [editionMgr, appState.connections, activeConnectionId, setConfirmModal, setAppState, setActiveConnectionId, setShowClientReadOnlyNotice]);

  const handleCopyConnection = useCallback((connId: string) => {
    const check = editionMgr.CanEditBroker();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }

    const sourceConn = appState.connections.find(c => c.connectionId === connId);
    if (!sourceConn) return;

    const newConnId = `conn_${Date.now()}`;
    const newConn: MqttConnection = {
      ...sourceConn,
      connectionId: newConnId,
      connectionName: `${sourceConn.connectionName} (Copy)`
    };

    const sourceDashboards = appState.dashboards.filter(d => d.connectionId === connId);
    const dashIdMap: Record<string, string> = {};

    const newDashboards: Dashboard[] = sourceDashboards.map(d => {
      const newDashId = generateUniqueId('dash');
      dashIdMap[d.dashboardId] = newDashId;
      return {
        ...d,
        dashboardId: newDashId,
        connectionId: newConnId
      };
    });

    const sourcePanels = appState.panels.filter(p => sourceDashboards.some(d => d.dashboardId === p.dashboardId));
    const connGroupIdMap = new Map<string, string>();
    const newPanels: Panel[] = sourcePanels.map(p =>
      clonePanelWithFreshIds(p, {
        connectionId: newConnId,
        dashboardId: dashIdMap[p.dashboardId] || p.dashboardId,
        x: p.x ?? 20,
        y: p.y ?? 20,
        groupIdMap: connGroupIdMap,
      })
    );

    setAppState(prev => ({
      ...prev,
      connections: [...prev.connections, newConn],
      dashboards: [...prev.dashboards, ...newDashboards],
      panels: [...prev.panels, ...newPanels]
    }));
    setActiveConnMenuId(null);
  }, [editionMgr, appState, setAppState, setShowClientReadOnlyNotice]);

  const handleAddDriverConnection = useCallback((conn: DriverConnection) => {
    const check = editionMgr.CanAddDriverConnection(appState);
    if (!check.allowed) {
      setCommunityLimitNotice(check.reason || 'Community Edition: Max 2 driver connections allowed.');
      setTimeout(() => setCommunityLimitNotice(null), 5000);
      return;
    }
    setAppState(prev => ({
      ...prev,
      driverConnections: [...(prev.driverConnections || []), conn]
    }));
  }, [editionMgr, appState, setAppState, setCommunityLimitNotice]);

  const handleUpdateDriverConnection = useCallback((conn: DriverConnection) => {
    setAppState(prev => ({
      ...prev,
      driverConnections: (prev.driverConnections || []).map(c =>
        c.connectionId === conn.connectionId ? conn : c
      )
    }));
  }, [setAppState]);

  const handleDeleteDriverConnection = useCallback((connectionId: string) => {
    setAppState(prev => ({
      ...prev,
      driverConnections: (prev.driverConnections || []).filter(c => c.connectionId !== connectionId)
    }));
  }, [setAppState]);

  const handleAddDriverTag = useCallback((tag: DriverTag) => {
    const check = editionMgr.CanAddDriverTag(appState, 1);
    if (!check.allowed) {
      setCommunityLimitNotice(check.reason || 'Community Edition: Max 10 driver tags allowed.');
      setTimeout(() => setCommunityLimitNotice(null), 5000);
      return;
    }
    setAppState(prev => ({
      ...prev,
      driverTags: [...(prev.driverTags || []), { ...tag, createdAt: new Date().toISOString() }]
    }));
  }, [editionMgr, appState, setAppState, setCommunityLimitNotice]);

  const handleUpdateDriverTag = useCallback((tag: DriverTag) => {
    setAppState(prev => ({
      ...prev,
      driverTags: (prev.driverTags || []).map(t =>
        t.tagId === tag.tagId ? { ...tag, updatedAt: new Date().toISOString() } : t
      )
    }));
  }, [setAppState]);

  const handleDeleteDriverTag = useCallback((tagId: string) => {
    setAppState(prev => ({
      ...prev,
      driverTags: (prev.driverTags || []).filter(t => t.tagId !== tagId)
    }));
  }, [setAppState]);

  const handleImportDriverTags = useCallback((tags: DriverTag[]) => {
    const currentTags = appState.driverTags || [];
    const newTags = tags.filter(t => !currentTags.some(imported => imported.tagId === t.tagId));
    if (editionMgr.IsCommunity()) {
      const spaceLeft = Math.max(0, 10 - currentTags.length);
      if (spaceLeft === 0) {
        setCommunityLimitNotice('Community Edition Limit: Maximum 10 Driver Tags allowed. Upgrade to Engineering Studio for unlimited driver tags.');
        setTimeout(() => setCommunityLimitNotice(null), 5000);
        return;
      }
      const allowedNewTags = newTags.slice(0, spaceLeft);
      setAppState(prev => ({
        ...prev,
        driverTags: [
          ...(prev.driverTags || []).filter(t => !tags.some(imported => imported.tagId === t.tagId)),
          ...allowedNewTags
        ]
      }));
      if (allowedNewTags.length < newTags.length) {
        setCommunityLimitNotice(`Community Edition Limit: Imported ${allowedNewTags.length} tags (capped at 10 total tags). Upgrade to Engineering Studio for unlimited tags.`);
        setTimeout(() => setCommunityLimitNotice(null), 5000);
      }
      return;
    }
    setAppState(prev => ({
      ...prev,
      driverTags: [
        ...(prev.driverTags || []).filter(t => !tags.some(imported => imported.tagId === t.tagId)),
        ...tags
      ]
    }));
  }, [editionMgr, appState.driverTags, setAppState, setCommunityLimitNotice]);

  const handleImportOpcUaTag = useCallback((tag: DriverTag) => {
    const check = editionMgr.CanAddDriverTag(appState, 1);
    if (!check.allowed) {
      setCommunityLimitNotice(check.reason || 'Community Edition: Max 10 driver tags allowed.');
      setTimeout(() => setCommunityLimitNotice(null), 5000);
      return;
    }
    setAppState(prev => {
      const alreadyExists = (prev.driverTags || []).some(
        t => t.nodeId === tag.nodeId && t.connectionId === tag.connectionId
      );
      if (alreadyExists) return prev;
      return {
        ...prev,
        driverTags: [...(prev.driverTags || []), { ...tag, createdAt: new Date().toISOString() }]
      };
    });
  }, [editionMgr, appState, setAppState, setCommunityLimitNotice]);

  const handleDeleteDashboard = useCallback((dashId: string) => {
    const check = editionMgr.CanDeleteScreen();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }

    const targetDash = appState.dashboards.find(d => d.dashboardId === dashId);
    const dashName = targetDash ? targetDash.dashboardName : 'this screen';

    setConfirmModal({
      isOpen: true,
      title: 'Delete Screen / Dashboard',
      message: `Are you sure you want to delete "${dashName}"? All widgets on this screen will be permanently removed.`,
      confirmLabel: 'Delete Screen',
      confirmVariant: 'danger',
      onConfirm: () => {
        setAppState(prev => {
          let remainingDashboards = prev.dashboards.filter(d => d.dashboardId !== dashId);
          if (remainingDashboards.length === 0) {
            const newDefaultDash: Dashboard = {
              dashboardId: `dash_main_${Date.now()}`,
              dashboardName: 'Main Screen',
              connectionId: prev.connections[0]?.connectionId || '',
              isHome: true,
              icon: 'fa-desktop',
              themeColor: '#38bdf8'
            };
            remainingDashboards = [newDefaultDash];
            setActiveDashboardId(newDefaultDash.dashboardId);
          } else {
            if (!remainingDashboards.some(d => d.isHome)) {
              remainingDashboards[0] = { ...remainingDashboards[0], isHome: true };
            }
            if (activeDashboardId === dashId) {
              const homeDash = remainingDashboards.find(d => d.isHome) || remainingDashboards[0];
              setActiveDashboardId(homeDash.dashboardId);
            }
          }
          return {
            ...prev,
            dashboards: remainingDashboards,
            panels: prev.panels.filter(p => p.dashboardId !== dashId)
          };
        });
        setActiveDashTabMenuId(null);
        setConfirmModal(prev => ({ ...prev, isOpen: false }));
      }
    });
  }, [editionMgr, appState.dashboards, activeDashboardId, setConfirmModal, setAppState, setActiveDashboardId, setShowClientReadOnlyNotice]);

  const handleCopyDashboard = useCallback((dashId: string) => {
    const check = editionMgr.CanCreateScreen(appState);
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      } else if (check.reason) {
        setCommunityLimitNotice(check.reason);
        setTimeout(() => setCommunityLimitNotice(null), 5000);
      }
      return;
    }

    const sourceDash = appState.dashboards.find(d => d.dashboardId === dashId);
    if (!sourceDash) return;

    const newDashId = generateUniqueId('dash');
    const newDash: Dashboard = {
      ...sourceDash,
      dashboardId: newDashId,
      dashboardName: `${sourceDash.dashboardName} (Copy)`
    };

    const sourcePanels = appState.panels.filter(p => p.dashboardId === dashId);
    const dashGroupIdMap = new Map<string, string>();
    const newPanels: Panel[] = sourcePanels.map(p =>
      clonePanelWithFreshIds(p, {
        dashboardId: newDashId,
        x: p.x ?? 20,
        y: p.y ?? 20,
        groupIdMap: dashGroupIdMap,
      })
    );

    setAppState(prev => ({
      ...prev,
      dashboards: [...prev.dashboards, newDash],
      panels: [...prev.panels, ...newPanels]
    }));
    setActiveDashboardId(newDashId);
  }, [editionMgr, appState, setAppState, setActiveDashboardId, setShowClientReadOnlyNotice, setCommunityLimitNotice]);

  const handleEditDashboard = useCallback((dash: Dashboard) => {
    const check = editionMgr.CanEditScreen();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }
    setEditingDashboard(dash);
  }, [editionMgr, setEditingDashboard, setShowClientReadOnlyNotice]);

  const handleOpenActiveBrokerSettings = useCallback(() => {
    const check = editionMgr.CanEditBroker();
    if (!check.allowed) {
      if (editionMgr.IsClient()) {
        setShowClientReadOnlyNotice(true);
        setTimeout(() => setShowClientReadOnlyNotice(false), 4500);
      }
      return;
    }
    const conn = appState.connections.find(c => c.connectionId === activeConnectionId) || appState.connections[0];
    if (conn) {
      setEditingConnection(conn);
      setCurrentView(AppView.ADD_CONNECTION);
    }
  }, [editionMgr, appState.connections, activeConnectionId, setEditingConnection, setCurrentView, setShowClientReadOnlyNotice]);

  const handleShareDashboard = useCallback((dash: Dashboard) => {
    const conn = appState.connections.find(c => c.connectionId === dash.connectionId);
    if (conn) {
      setSharingConnection(conn);
    }
  }, [appState.connections, setSharingConnection]);

  const handleSelectDashboard = useCallback((dashId: string) => {
    const check = editionMgr.CanNavigateToScreen(dashId, appState);
    if (!check.allowed) {
      setCommunityLimitNotice(check.reason || 'Community Edition Limit: Multi-screen navigation is revoked. Upgrade to Engineering Studio for unlimited screens.');
      setTimeout(() => setCommunityLimitNotice(null), 5000);
      return;
    }
    const targetDash = appState.dashboards.find(d => d.dashboardId === dashId);
    if (targetDash && targetDash.connectionId) {
      setActiveConnectionId(targetDash.connectionId);
      setActiveDashboardId(dashId);
    } else {
      setActiveDashboardId(dashId);
    }
  }, [editionMgr, appState, setActiveConnectionId, setActiveDashboardId, setCommunityLimitNotice]);

  const handleToggleLock = useCallback(() => {
    if (isLocked) {
      if (appState.editPin) {
        setPinModalMode('enter');
        setPendingAction(() => () => {
          setIsLocked(false);
          setIsRuntimeUnlocked(true);
          setAppState(prev => ({ ...prev, isLocked: false }));
        });
        setIsPinModalOpen(true);
      } else {
        setIsLocked(false);
        setIsRuntimeUnlocked(true);
        setAppState(prev => ({ ...prev, isLocked: false }));
      }
    } else {
      setIsLocked(true);
      setIsRuntimeUnlocked(false);
      setShowLockedNotice(true);
      setAppState(prev => ({ ...prev, isLocked: true }));
    }
  }, [isLocked, appState.editPin, setPinModalMode, setPendingAction, setIsLocked, setIsRuntimeUnlocked, setIsPinModalOpen, setAppState, setShowLockedNotice]);

  const handleOpenAddPanel = useCallback(() => {
    if (isLocked) {
      if (appState.editPin) {
        setPinModalMode('enter');
        setPendingAction(() => () => {
          setIsLocked(false);
          setIsRuntimeUnlocked(true);
          setIsAddPanelOpen(true);
          setAppState(prev => ({ ...prev, isLocked: false }));
        });
        setIsPinModalOpen(true);
      } else {
        setIsLocked(false);
        setIsRuntimeUnlocked(true);
        setIsAddPanelOpen(true);
        setAppState(prev => ({ ...prev, isLocked: false }));
      }
    } else {
      setIsAddPanelOpen(true);
    }
  }, [isLocked, appState.editPin, setPinModalMode, setPendingAction, setIsLocked, setIsRuntimeUnlocked, setIsAddPanelOpen, setIsPinModalOpen, setAppState]);

  const handleLoadHatcheryDemo = useCallback(() => {
    if (window.confirm('Load Water System Sample Project? This will replace your dashboards with a clean 5-widget sample HMI screen.')) {
      const connId = activeConnectionId || 'conn_demo';
      const isCommunity = editionMgr.IsCommunity();
      const { dashboards, panels } = getSampleProject(connId, undefined, undefined, isCommunity);
      
      setAppState(prev => sanitizeAppState({
        ...prev,
        dashboards: isCommunity ? dashboards : [...prev.dashboards.filter(d => !d.dashboardId.includes('water') && !d.dashboardId.includes('air') && !d.dashboardId.includes('daman') && d.dashboardName !== 'Main Dashboard'), ...dashboards],
        panels: isCommunity ? panels : [...prev.panels.filter(p => !p.dashboardId.includes('water') && !p.dashboardId.includes('air') && !p.dashboardId.includes('daman')), ...panels]
      }));

      if (dashboards.length > 0) {
        setActiveDashboardId(dashboards[0].dashboardId);
      }
    }
  }, [activeConnectionId, editionMgr, setAppState, setActiveDashboardId]);

  const value = useMemo<AppContextType>(() => ({
    appState,
    setAppState,
    userRole,
    setUserRole,
    productEdition,
    setProductEdition,
    clientInfo,
    setClientInfo,
    isLocked,
    setIsLocked,
    showLockedNotice,
    setShowLockedNotice,
    isRuntimeUnlocked,
    setIsRuntimeUnlocked,
    pendingAction,
    setPendingAction,
    isPinModalOpen,
    setIsPinModalOpen,
    pinModalMode,
    setPinModalMode,
    isFullscreen,
    handleToggleFullscreen,
    handleExitFullscreen,
    isTourOpen,
    setIsTourOpen,
    isHistorianPrivateBrowsing,
    unreadScheduledReports,
    setUnreadScheduledReports,
    isClientSetupSaved,
    setIsClientSetupSaved,
    isExportClientPackageOpen,
    setIsExportClientPackageOpen,
    showClientReadOnlyNotice,
    setShowClientReadOnlyNotice,
    communityLimitNotice,
    setCommunityLimitNotice,
    isExitSessionModalOpen,
    setIsExitSessionModalOpen,
    isClearAllModalOpen,
    setIsClearAllModalOpen,
    confirmModal,
    setConfirmModal,

    currentView,
    setCurrentView,
    activeConnectionId,
    setActiveConnectionId,
    activeDashboardId,
    setActiveDashboardId,
    isHmiEditMode,
    setIsHmiEditMode,
    selectedPanelId,
    setSelectedPanelId,

    activeConnection,
    activeDashboard,
    activePanels,
    activeConnectionDashboards,
    editionMgr,
    activeThemeObj,

    latestValues,
    setLatestValues,
    historyValues,
    setHistoryValues,
    mqttLogs,
    mqttConnected,
    brokerStatusMap,
    isSimulated,
    setIsSimulated,

    activeAlarms,
    acknowledgedAlarms,
    latestAlarmTriggered,
    isAlarmModalOpen,
    setIsAlarmModalOpen,
    isAlarmHistorianModalOpen,
    setIsAlarmHistorianModalOpen,
    isFddModalOpen,
    setIsFddModalOpen,
    isVibrateEnabled,
    setIsVibrateEnabled,
    isSoundEnabled,
    setIsSoundEnabled,
    isAutoPopupEnabled,
    setIsAutoPopupEnabled,
    handleAcknowledgeAlarm: handleAcknowledgeAlarmGated,
    handleAcknowledgeAllAlarms,

    isSidebarOpen,
    setIsSidebarOpen,
    isDashMenuOpen,
    setIsDashMenuOpen,
    isAddPanelOpen,
    setIsAddPanelOpen,
    editingPanel,
    setEditingPanel,
    editingDashboard,
    setEditingDashboard,
    editingConnection,
    setEditingConnection,
    activeConnMenuId,
    setActiveConnMenuId,
    activeDashTabMenuId,
    setActiveDashTabMenuId,
    sharingConnection,
    setSharingConnection,
    isCloneModalOpen,
    setIsCloneModalOpen,
    isAiDrawerOpen,
    setIsAiDrawerOpen,

    handlePublish,
    executePublish,
    driverBridgeClientRef,
    handleAddPanelSelect,
    handleSavePanel,
    handleDeletePanel,
    handleClonePanels,
    handleQuickClonePanel,
    handleReorderPanels,
    handleQuickResizePanel,
    handleCreateConnection,
    handleDeleteConnection,
    handleCopyConnection,
    handleAddDriverConnection,
    handleUpdateDriverConnection,
    handleDeleteDriverConnection,
    handleAddDriverTag,
    handleUpdateDriverTag,
    handleDeleteDriverTag,
    handleImportDriverTags,
    handleImportOpcUaTag,
    handleDeleteDashboard,
    handleCopyDashboard,
    handleEditDashboard,
    handleOpenActiveBrokerSettings,
    handleShareDashboard,
    handleSelectDashboard,
    handleToggleLock,
    handleOpenAddPanel,
    handleLoadHatcheryDemo,
    handleSaveAndExitSession,
    handleExitSessionWithoutSave,
    handleClearClientSavedSetup,
    handleLoadSavedClientSetup,
    handleLoadSavedCommunitySetup,
    handleRequestExitSession,
    handleRequestClearAll,
    handleConfirmClearAll
  }), [
    appState,
    setAppState,
    userRole,
    setUserRole,
    productEdition,
    setProductEdition,
    clientInfo,
    setClientInfo,
    isLocked,
    setIsLocked,
    showLockedNotice,
    setShowLockedNotice,
    isRuntimeUnlocked,
    setIsRuntimeUnlocked,
    pendingAction,
    setPendingAction,
    isPinModalOpen,
    setIsPinModalOpen,
    pinModalMode,
    setPinModalMode,
    isFullscreen,
    handleToggleFullscreen,
    handleExitFullscreen,
    isTourOpen,
    setIsTourOpen,
    isHistorianPrivateBrowsing,
    unreadScheduledReports,
    setUnreadScheduledReports,
    isClientSetupSaved,
    setIsClientSetupSaved,
    isExportClientPackageOpen,
    setIsExportClientPackageOpen,
    showClientReadOnlyNotice,
    setShowClientReadOnlyNotice,
    communityLimitNotice,
    setCommunityLimitNotice,
    isExitSessionModalOpen,
    setIsExitSessionModalOpen,
    isClearAllModalOpen,
    setIsClearAllModalOpen,
    confirmModal,
    setConfirmModal,
    currentView,
    setCurrentView,
    activeConnectionId,
    setActiveConnectionId,
    activeDashboardId,
    setActiveDashboardId,
    isHmiEditMode,
    setIsHmiEditMode,
    selectedPanelId,
    setSelectedPanelId,
    activeConnection,
    activeDashboard,
    activePanels,
    activeConnectionDashboards,
    editionMgr,
    activeThemeObj,
    latestValues,
    setLatestValues,
    historyValues,
    setHistoryValues,
    mqttLogs,
    mqttConnected,
    brokerStatusMap,
    isSimulated,
    setIsSimulated,
    activeAlarms,
    acknowledgedAlarms,
    latestAlarmTriggered,
    isAlarmModalOpen,
    setIsAlarmModalOpen,
    isAlarmHistorianModalOpen,
    setIsAlarmHistorianModalOpen,
    isFddModalOpen,
    setIsFddModalOpen,
    isVibrateEnabled,
    setIsVibrateEnabled,
    isSoundEnabled,
    setIsSoundEnabled,
    isAutoPopupEnabled,
    setIsAutoPopupEnabled,
    handleAcknowledgeAllAlarms,
    isSidebarOpen,
    setIsSidebarOpen,
    isDashMenuOpen,
    setIsDashMenuOpen,
    isAddPanelOpen,
    setIsAddPanelOpen,
    editingPanel,
    setEditingPanel,
    editingDashboard,
    setEditingDashboard,
    editingConnection,
    setEditingConnection,
    activeConnMenuId,
    setActiveConnMenuId,
    activeDashTabMenuId,
    setActiveDashTabMenuId,
    sharingConnection,
    setSharingConnection,
    isCloneModalOpen,
    setIsCloneModalOpen,
    isAiDrawerOpen,
    setIsAiDrawerOpen,
    handlePublish,
    executePublish,
    driverBridgeClientRef,
    handleAddPanelSelect,
    handleSavePanel,
    handleDeletePanel,
    handleClonePanels,
    handleQuickClonePanel,
    handleReorderPanels,
    handleQuickResizePanel,
    handleCreateConnection,
    handleDeleteConnection,
    handleCopyConnection,
    handleAddDriverConnection,
    handleUpdateDriverConnection,
    handleDeleteDriverConnection,
    handleAddDriverTag,
    handleUpdateDriverTag,
    handleDeleteDriverTag,
    handleImportDriverTags,
    handleImportOpcUaTag,
    handleDeleteDashboard,
    handleCopyDashboard,
    handleEditDashboard,
    handleOpenActiveBrokerSettings,
    handleShareDashboard,
    handleSelectDashboard,
    handleToggleLock,
    handleOpenAddPanel,
    handleLoadHatcheryDemo,
    handleSaveAndExitSession,
    handleExitSessionWithoutSave,
    handleClearClientSavedSetup,
    handleLoadSavedClientSetup,
    handleLoadSavedCommunitySetup,
    handleRequestExitSession,
    handleRequestClearAll,
    handleConfirmClearAll
  ]);

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext(): AppContextType {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useAppContext must be used within an AppContextProvider');
  }
  return context;
}
