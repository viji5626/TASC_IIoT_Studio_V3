import { AppState, MqttConnection, Dashboard, Panel, PanelType } from '../types';
import { verifyClientPackage, ClientPackage } from './clientSecurity';

export interface FleetCandidateTag {
  topic: string;
  name: string;
  panelId: string;
  unit?: string;
  isLikelyHeartbeat: boolean;
}

export interface FleetInspectionResult {
  isValid: boolean;
  error?: string;
  clientName: string;
  notes?: string;
  generatedAt?: string;
  expiresAt?: string;
  connections: MqttConnection[];
  dashboards: Dashboard[];
  panels: Panel[];
  primaryConnection?: MqttConnection;
  primaryDashboard?: Dashboard;
  candidateHeartbeatTags: FleetCandidateTag[];
}

export interface FleetMergeOptions {
  clientName: string;
  plantLocation?: string;
  selectedConnectionId?: string;
  selectedHeartbeatTopic?: string;
  heartbeatTimeoutSec?: number;
  selectedDashboardId?: string;
  masterDashboardId?: string; // Screen to return back to
}

export interface FleetMergeResult {
  updatedConnections: MqttConnection[];
  updatedDashboards: Dashboard[];
  updatedPanels: Panel[];
  assignedBrokerConnectionId: string;
  assignedHeartbeatTopic: string;
  assignedTargetDashboardId: string;
  fleetCardConfig: Partial<Panel>;
}

/**
 * Parses and verifies an uploaded sub-customer .tasc or .json client package.
 * Returns inspection metadata, candidate heartbeat tags, and broker configuration.
 */
export async function inspectFleetPackage(
  rawContent: string | Record<string, any>,
  fallbackFileName = 'Customer Plant'
): Promise<FleetInspectionResult> {
  try {
    const parsed = typeof rawContent === 'string' ? JSON.parse(rawContent) : rawContent;
    const verification = await verifyClientPackage(parsed);

    if (!verification.isValid || !verification.packageData) {
      return {
        isValid: false,
        error: verification.error || 'Invalid .tasc client package integrity or signature.',
        clientName: '',
        connections: [],
        dashboards: [],
        panels: [],
        candidateHeartbeatTags: []
      };
    }

    const { packageData } = verification;
    const connections: MqttConnection[] = packageData.connections || [];
    const dashboards: Dashboard[] = packageData.dashboards || [];
    const panels: Panel[] = packageData.panels || [];

    const clientName = (verification.clientName || parsed.clientName || fallbackFileName.replace(/\.(json|tasc)$/i, '')).trim();
    const primaryConnection = connections[0];
    const primaryDashboard = dashboards.find(d => d.isHome) || dashboards[0];

    // Scan panels for candidate heartbeat/watchdog topics
    const seenTopics = new Set<string>();
    const candidateHeartbeatTags: FleetCandidateTag[] = [];

    const heartbeatRegex = /(heartbeat|alive|watchdog|ping|health|comm|status|pulse|online|tick)/i;

    panels.forEach(p => {
      const topic = (p.topic || '').trim();
      if (!topic || seenTopics.has(topic)) return;
      seenTopics.add(topic);

      const isLikelyHeartbeat = heartbeatRegex.test(topic) || heartbeatRegex.test(p.panelName || '');
      candidateHeartbeatTags.push({
        topic,
        name: p.panelName || topic,
        panelId: p.panelId,
        unit: p.unit,
        isLikelyHeartbeat
      });
    });

    // Sort candidate tags so likely heartbeats come first
    candidateHeartbeatTags.sort((a, b) => {
      if (a.isLikelyHeartbeat && !b.isLikelyHeartbeat) return -1;
      if (!a.isLikelyHeartbeat && b.isLikelyHeartbeat) return 1;
      return a.name.localeCompare(b.name);
    });

    return {
      isValid: true,
      clientName,
      notes: verification.notes || parsed.notes,
      generatedAt: verification.generatedAt || parsed.generatedAt,
      expiresAt: verification.expiresAt || parsed.expiresAt,
      connections,
      dashboards,
      panels,
      primaryConnection,
      primaryDashboard,
      candidateHeartbeatTags
    };
  } catch (err: any) {
    return {
      isValid: false,
      error: `Failed to parse .tasc file: ${err.message}`,
      clientName: '',
      connections: [],
      dashboards: [],
      panels: [],
      candidateHeartbeatTags: []
    };
  }
}

/**
 * Namespaces and merges a sub-customer package into the current AppState.
 * Prevents ID collisions across connections, dashboards, and panels.
 * Automatically injects a "<- Back to Fleet" button onto sub-dashboards.
 */
export function mergeFleetPackageIntoAppState(
  appState: AppState,
  packageData: { connections: MqttConnection[]; dashboards: Dashboard[]; panels: Panel[] },
  options: FleetMergeOptions
): FleetMergeResult {
  const cleanSlug = options.clientName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 16) || 'client';

  const uniqueIdSuffix = Math.random().toString(36).substring(2, 6);
  const namespacePrefix = `fleet_${cleanSlug}_${uniqueIdSuffix}`;

  // 1. Map & Namespace Connections
  const connIdMap: Record<string, string> = {};
  const namespacedConnections: MqttConnection[] = packageData.connections.map((c, idx) => {
    const newId = `${namespacePrefix}_conn_${c.connectionId || idx}`;
    connIdMap[c.connectionId] = newId;
    return {
      ...c,
      connectionId: newId,
      connectionName: `[${options.clientName}] ${c.connectionName || 'Broker'}`
    };
  });

  // Selected or default connection
  const assignedBrokerConnectionId = options.selectedConnectionId && connIdMap[options.selectedConnectionId]
    ? connIdMap[options.selectedConnectionId]
    : namespacedConnections[0]?.connectionId || '';

  // Master Screen to return back to from sub-customer screens
  const masterScreenId = options.masterDashboardId || appState.dashboards.find(d => !d.isFleetSubScreen && d.isHome)?.dashboardId || appState.dashboards[0]?.dashboardId;

  // 2. Map & Namespace Dashboards (Preserving each screen's resolution, fit mode, and zoom settings)
  const dashIdMap: Record<string, string> = {};
  const namespacedDashboards: Dashboard[] = packageData.dashboards.map((d, idx) => {
    const newDashId = `${namespacePrefix}_dash_${d.dashboardId || idx}`;
    dashIdMap[d.dashboardId] = newDashId;
    return {
      ...d,
      dashboardId: newDashId,
      connectionId: connIdMap[d.connectionId] || assignedBrokerConnectionId,
      dashboardName: `[${options.clientName}] ${d.dashboardName}`,
      isHome: false, // Sub-customer screens are never the master home screen
      isFleetSubScreen: true,
      subCustomerPackageId: namespacePrefix,
      subCustomerName: options.clientName,
      masterDashboardId: masterScreenId,
      targetResolution: d.targetResolution || 'dynamic',
      canvasWidth: d.canvasWidth,
      canvasHeight: d.canvasHeight,
      canvasFitMode: d.canvasFitMode || 'uniform',
      canvasAlign: d.canvasAlign || 'top',
      zoomLevel: d.zoomLevel !== undefined ? d.zoomLevel : 1.0,
      isAutoFit: d.isAutoFit !== false
    };
  });

  const assignedTargetDashboardId = options.selectedDashboardId && dashIdMap[options.selectedDashboardId]
    ? dashIdMap[options.selectedDashboardId]
    : namespacedDashboards[0]?.dashboardId || '';

  // 3. Map & Namespace Panels
  const namespacedPanels: Panel[] = packageData.panels.map((p, idx) => {
    const newPanelId = `${namespacePrefix}_pnl_${p.panelId || idx}`;
    return {
      ...p,
      panelId: newPanelId,
      dashboardId: dashIdMap[p.dashboardId] || p.dashboardId,
      connectionId: connIdMap[p.connectionId] || assignedBrokerConnectionId
    };
  });

  // 4. Inject "<- Return to Master Fleet" Button onto Sub-Customer Screens at Top-Left
  if (masterScreenId) {
    namespacedDashboards.forEach(d => {
      const returnBtnPanel: Panel = {
        panelId: `${namespacePrefix}_return_btn_${d.dashboardId}`,
        dashboardId: d.dashboardId,
        connectionId: d.connectionId,
        panelName: 'Return to Master Fleet',
        type: PanelType.SCREEN_JUMP,
        topic: '',
        staticText: '← Return to Master Fleet',
        targetScreenId: masterScreenId,
        buttonStyle: 'rounded',
        bgColor: 'rgba(15, 23, 42, 0.90)',
        borderColor: '#38bdf8',
        borderWidth: 1.5,
        textColor: '#38bdf8',
        fontSize: 10,
        x: 36,
        y: 8,
        w: 215,
        h: 38
      };
      namespacedPanels.push(returnBtnPanel);
    });
  }

  // 5. Combine with existing AppState
  const updatedConnections = [...appState.connections, ...namespacedConnections];
  const updatedDashboards = [...appState.dashboards, ...namespacedDashboards];
  const updatedPanels = [...appState.panels, ...namespacedPanels];

  const assignedHeartbeatTopic = options.selectedHeartbeatTopic || namespacedPanels.find(p => p.topic)?.topic || '';

  const fleetCardConfig: Partial<Panel> = {
    type: PanelType.FLEET_CLIENT_CARD,
    subCustomerName: options.clientName,
    plantLocation: options.plantLocation || '',
    brokerConnectionId: assignedBrokerConnectionId,
    heartbeatTopic: assignedHeartbeatTopic,
    heartbeatTimeoutSec: options.heartbeatTimeoutSec || 15,
    targetDashboardId: assignedTargetDashboardId
  };

  return {
    updatedConnections,
    updatedDashboards,
    updatedPanels,
    assignedBrokerConnectionId,
    assignedHeartbeatTopic,
    assignedTargetDashboardId,
    fleetCardConfig
  };
}
