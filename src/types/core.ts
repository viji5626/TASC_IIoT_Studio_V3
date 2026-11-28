import { TrendPen, ArchiveClusterDuration, HistorianConfig, HistorianTag } from './historian';
import { DynamicBehaviorRule, SvgSubPartConfig } from './dynamics';
import { DriverConnection, DriverTag } from './driver';
import type { Scada3dScene } from '../3d/types';

export enum PanelType {
  GAUGE = 'gauge',
  LED = 'led',
  LOG = 'log',
  BUTTON = 'button',
  SWITCH = 'switch',
  SLIDER = 'slider',
  TEXT_INPUT = 'text_input',
  TEXT_OUTPUT = 'text_output',
  NODE_STATUS = 'node_status',
  COMBO_BOX = 'combo_box',
  RADIO_BUTTONS = 'radio_buttons',
  MULTI_STATE = 'multi_state',
  PROGRESS = 'progress',
  COLOR_PICKER = 'color_picker',
  DATE_PICKER = 'date_picker',
  LINE_GRAPH = 'line_graph',
  STATIC_TEXT = 'static_text',
  SCREEN_JUMP = 'screen_jump',
  IMAGE = 'image',
  CLOCK = 'clock',
  PIPE = 'pipe',
  SHAPE = 'shape',
  ALARM_LOG = 'alarm_log',
  CANVAS_3D = 'canvas_3d',
  TASC_GRID = 'tasc_grid',
  FLEET_CLIENT_CARD = 'fleet_client_card'
}

export enum AppView {
  DASHBOARD = 'dashboard',
  WEB_HMI = 'web_hmi',
  SCADA_3D = 'scada_3d',
  CONNECTIONS = 'connections',
  ADD_CONNECTION = 'add_connection',
  LAYOUT_EDITOR = 'layout_editor',
  ADD_DASHBOARD = 'add_dashboard',
  SETTINGS = 'settings',
  BACKUP = 'backup',
  TOPIC_MANAGER = 'topic_manager',
  TAG_MANAGER = 'tag_manager',
  HISTORIAN_TREND = 'historian_trend',
  DRIVER_CONNECTIONS = 'driver_connections',
  DRIVER_TAG_MANAGER = 'driver_tag_manager',
  OPC_UA_BROWSER = 'opc_ua_browser',
  DRIVER_DIAGNOSTICS = 'driver_diagnostics',
  AI_ASSISTANT = 'ai_assistant',
  USER_MANUAL = 'user_manual',
  REPORTING = 'reporting',
  SQL_STUDIO = 'sql_studio',
  OEE_STUDIO = 'oee_studio',
  TRACEABILITY_STUDIO = 'traceability_studio',
  CREDENTIALS = 'credentials',
  AI_WORKBENCH = 'ai_workbench'
}

export interface MqttConnection {
  connectionId: string;
  connectionName: string;
  brokerAddress: string;
  port: number;
  protocol: 'TCP' | 'TCP-SSL' | 'WebSocket' | 'WebSocket-SSL' | 'Websocket';
  clientId?: string;
  username?: string;
  password?: string;
  autoConnect: boolean;
  cleanSession: boolean;
  keepAlive: number;
  enableWillMessage: boolean;
  connected?: boolean;
}

export type CanvasFitMode = 'uniform' | 'stretch' | 'fit_width' | 'fit_height' | 'none';
export type CanvasAlignMode = 'top' | 'center';

export interface Dashboard {
  dashboardId: string;
  dashboardName: string;
  connectionId: string;
  isHome?: boolean;
  prefixTopic?: string;
  themeColor?: string;
  icon?: string;
  legacyLayout?: boolean;
  bgColor?: string;
  canvasBgColor?: string;
  targetResolution?: string;
  canvasWidth?: number;
  canvasHeight?: number;
  canvasFitMode?: CanvasFitMode;
  canvasAlign?: CanvasAlignMode;
  zoomLevel?: number;
  isAutoFit?: boolean;
  isFleetSubScreen?: boolean;
  subCustomerPackageId?: string;
  subCustomerName?: string;
  masterDashboardId?: string;
}

export interface OptionItem {
  label: string;
  value: string;
}

export interface Panel {
  panelId: string;
  dashboardId: string;
  connectionId: string;
  panelName: string;
  type: PanelType | string;
  topic: string;
  unit?: string;
  decimalPrecision?: number | string;
  isJSONPayload?: boolean;
  jsonPath?: string;
  firstColor?: string;
  secondColor?: string;
  thirdColor?: string;
  payloadMin?: number;
  payloadMax?: number;
  payloadOn?: string | number;
  payloadOff?: string | number;
  payloadOnText?: string;
  payloadOffText?: string;
  disableDashboardPrefix?: boolean;
  messageFactor?: number;
  iconOn?: string;
  iconOff?: string;
  iconColorOn?: string;
  iconColorOff?: string;
  flashOn?: boolean;
  rotateOn?: boolean;
  animSpeedOn?: 'slow' | 'medium' | 'fast' | number | string;
  flashOff?: boolean;
  rotateOff?: boolean;
  animSpeedOff?: 'slow' | 'medium' | 'fast' | number | string;
  iconAnimSpeed?: number | string;
  fontSize?: number | string;
  inputFontSize?: number | string;
  inputAreaHeight?: number | string;
  labelFontSize?: number | string;
  // --- Fixed Decimal / Scaled Integer Scaling (e.g. 16-bit PLC 5573 <-> Real 55.73) ---
  enableDecimalScaling?: boolean;
  scaleIntegerDigits?: number;
  scaleFractionDigits?: number;
  scaleDivisor?: number;
  iconSize?: number;
  switchSize?: number | 'sm' | 'md' | 'lg' | 'xl';
  digitalDisplay?: boolean;
  showReceivedTimeStamp?: boolean;
  showSentTimeStamp?: boolean;
  qos?: 0 | 1 | 2;
  retain?: boolean;
  colSpan?: number;
  rowSpan?: number;
  lowThreshold?: number;
  highThreshold?: number;
  colorZones?: Array<{ color: string; label?: string }>;
  thresholds?: number[];
  showActiveZoneName?: boolean;
  enableLowAlarm?: boolean;
  enableMidAlarm?: boolean;
  enableHighAlarm?: boolean;
  lowAlarmMsg?: string;
  midAlarmMsg?: string;
  highAlarmMsg?: string;
  enableTrip?: boolean;
  tripTopic?: string;
  tripJsonPath?: string;
  payloadTrip?: string | number;
  tripColor?: string;
  tripMessage?: string;
  tripAnimStyle?: 'flash_strobe' | 'warning_pulse' | 'red_hazard_border' | 'trip_badge';
  layouts?: any;
  options?: string[]; // For Combo Box & Radio Buttons
  optionItems?: OptionItem[]; // Explicit option items with Label and Value
  penColor?: string; // Pen color for Line Graph / Bar Graph
  penThickness?: number; // Pen thickness for Line Graph (1-6)
  graphType?: 'line' | 'curve' | 'stepped' | 'bar' | 'hbar' | 'area'; // Type of chart
  showGrid?: boolean;
  fillArea?: boolean;
  pens?: TrendPen[]; // Multi-pen trend configuration
  showMonitoringTable?: boolean; // Show/hide legend monitoring window
  enableDualCursor?: boolean; // Enable dual cursors by default
  showNodeMarkers?: boolean;  // Show/hide data point node dot markers (default: false = clean lines)
  autoScaleY?: boolean;       // Enable auto Y-axis scaling (disables manual min/max limits)
  tableColumns?: {
    status?: boolean;
    lastVal?: boolean;
    lastTime?: boolean;
    c1Time?: boolean;
    c1Val?: boolean;
    c2Time?: boolean;
    c2Val?: boolean;
    valDiff?: boolean; // Cursor 1 and 2 value difference Δv
    timeDiff?: boolean; // Cursor 1 and 2 time difference Δt
    minVal?: boolean; // Min of visible time frame
    maxVal?: boolean; // Max of visible time frame
    avgVal?: boolean; // Avg of visible time frame
  };
  // --- Historian Logging Config ---
  enableHistorianLogging?: boolean;  // Persist telemetry to IndexedDB
  logIntervalSeconds?: number;       // Sampling interval (>= 1 sec enforced)
  retentionValue?: number;           // e.g. 7, 30, 6, 1
  retentionUnit?: 'MINUTES' | 'HOURS' | 'DAYS' | 'WEEKS' | 'MONTHS' | 'YEARS'; // Retention window unit
  logStorageCapMb?: number;          // Hard storage quota cap in MB (safety valve)
  archiveAfterMonths?: number;       // Start archiving after X months (e.g. 1, 2, 3, 6, 12; 0 = never)
  archiveClusterDuration?: ArchiveClusterDuration; // '1_DAY' | '1_WEEK' | '1_MONTH' | '2_MONTHS'
  // --- Telemetry Stale / Disconnection Watchdog ---
  enableStaleTimeout?: boolean;     // Enable/disable element telemetry timeout detection
  staleTimeoutSeconds?: number;    // Timeout threshold in seconds (default: 10s)
  showOfflineBadge?: boolean;       // Display glowing OFFLINE badge overlay on element
  buttonPayload?: string; // For Button
  buttonAction?: 'momentary' | 'toggle' | 'set_bit' | 'reset_bit'; // Action button mode: momentary (pushbutton), toggle, set bit, reset bit
  buttonText?: string; // Variable visible text for button
  sliderStep?: number; // For Slider
  publishPattern?: string; // JSON pattern for publish, e.g. { "d": { "sensor_val": [<payload>] } }
  publishTopic?: string; // Separate publish topic for write actions (if different from subscribe topic)
  clearOnPublish?: boolean;
  confirmPublish?: boolean;
  // Web HMI Canvas absolute positioning & styling
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  screenId?: string;
  targetScreenId?: string;
  staticText?: string;
  fontFamily?: string;
  textColor?: string;
  bgColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  textWrap?: boolean;
  isHmiMode?: boolean;
  groupId?: string;
  groupName?: string;
  isLocked?: boolean;
  isHidden?: boolean;
  svgSubParts?: Record<string, SvgSubPartConfig>;
  imageUrl?: string;
  imageFit?: 'contain' | 'cover' | 'fill';

  opacity?: number;
  rotation?: number;
  dataType?: 'number' | 'text';
  shadowEnabled?: boolean;
  shadowColor?: string;
  shadowIntensity?: number;
  buttonStyle?: 'square' | 'rounded' | 'pill' | 'bevel' | 'glossy' | 'circular';
  shapeType?: 'rectangle' | 'circle' | 'line' | 'pipe' | 'polygon' | 'triangle' | 'star' | 'arrow' | 'polyline' | 'custom_polygon' | 'arc';
  shapePoints?: Array<{ x: number; y: number }>;
  clockFormat?: '12h' | '24h' | 'date_time' | 'time_only';
  pipeFlowDirection?: 'ltr' | 'rtl';
  pipeEndType?: 'flange' | 'round' | 'triangle';
  pipeAnimCondition?: 'always' | 'tag_condition';
  pipeAnimOperator?: '=' | '!=' | '>' | '<' | '>=' | '<=';
  pipeAnimValue?: string | number;
  pipeAnimStyle?: 'bubbles' | 'dashes' | 'solid';
  pipeCornerRadius?: number;
  symbolId?: string;
  symbolCategory?: string;
  symbolAnimType?: 'digital_on_off' | 'analog_level' | 'analog_valve_angle' | 'motor_rotation' | 'none';
  alarmViewMode?: 'live' | 'historian';
  pageSize?: number;
  maxDisplayRows?: number;

  // --- 3D Canvas Viewport (CANVAS_3D panel type) ---
  canvas3dAssemblyId?: string;           // ID reference into Project Library
  canvas3dCameraPreset?: string;         // 'isometric' | 'top' | 'front' etc.
  canvas3dBgAlpha?: number;              // 0 = fully transparent (default for runtime)
  canvas3dShowGrid?: boolean;            // Editor only; hidden in runtime automatically
  canvas3dShowAxes?: boolean;            // Editor only; hidden in runtime automatically
  canvas3dAllowRuntimeOrbit?: boolean;   // Allow interactive orbit/zoom in runtime mode

  // --- SQL Server & TASCGrid Properties (TASC_GRID panel type) ---
  sqlTabs?: any[];                       // Multi-tab data source configurations
  sqlDataSourceId?: string;              // Bound SQL Data Source ID
  sqlDatabase?: string;                  // e.g. 'DAIKIN_EMS'
  sqlTableName?: string;                 // e.g. 'MeterName'
  sqlSchema?: string;                    // e.g. 'dbo'
  sqlCustomQuery?: string;               // Custom SQL SELECT query
  sqlPollIntervalMs?: number;            // Polling interval in ms (default 3000)
  sqlThresholdRules?: any[];             // Column alarm threshold highlights
  sqlColumns?: any[];                    // Visible columns config
  sqlManipulatorIds?: string[];          // Bound action manipulators

  // Driver Tag Source Mode (additive — default 'mqtt' when absent)
  dataSourceMode?: 'mqtt' | 'driver';
  driverTagId?: string;
  driverWriteTagId?: string;

  // --- Tag-Based Motion Dynamics ---
  enableMotionDynamics?: boolean;
  motionTagMode?: 'same' | 'custom';
  motionDataSourceMode?: 'mqtt' | 'driver';
  motionTopic?: string;
  motionDriverTagId?: string;
  motionTagMin?: number;
  motionTagMax?: number;
  motionStartX?: number;
  motionStartY?: number;
  motionEndX?: number;
  motionEndY?: number;
  motionPathPoints?: { x: number; y: number }[]; // Multi-node bending motion path points
  motionOrientToPath?: boolean; // Turn / orient object along path heading direction
  motionSpeed?: number; // Motion duration / speed in seconds
  motionDurationSeconds?: number; // Motion duration in seconds

  // --- Tag-Based Rotation Dynamics ---
  enableRotationDynamics?: boolean;
  rotationMode?: 'continuous' | 'variable';
  rotationTagMode?: 'same' | 'custom';
  rotationDataSourceMode?: 'mqtt' | 'driver';
  rotationTopic?: string;
  rotationDriverTagId?: string;
  // Continuous Rotation
  rotationSpeed?: 'slow' | 'medium' | 'fast' | 'custom';
  rotationDurationSeconds?: number;
  rotationDirection?: 'cw' | 'ccw';
  rotationTriggerType?: 'digital' | 'analog_compare';
  rotationOperator?: '=' | '!=' | '>' | '>=' | '<' | '<=';
  rotationTriggerValue?: number | string;
  // Variable Rotation
  rotationTagMin?: number;
  rotationTagMax?: number;
  rotationAngleMin?: number;
  rotationAngleMax?: number;

  // Multiple Dynamic Behaviors Pipeline
  dynamics?: DynamicBehaviorRule[];

  // Smart Object & Parameterized Faceplate Metadata
  smartObjectId?: string;
  isSmartObjectRoot?: boolean;
  smartObjectTemplateId?: string;
  rootTagSource?: 'asset' | 'driver_tag' | 'mqtt';
  rootTagPath?: string;
  relativeTagBinding?: string; // e.g. "Start", "_Start", "Speed_PV", "Fault_Trip"

  // --- Master Fleet Multi-Client Monitoring (FLEET_CLIENT_CARD) ---
  subCustomerName?: string;
  subCustomerPackageId?: string;
  heartbeatTopic?: string;
  heartbeatTimeoutSec?: number; // Watchdog timeout in seconds (default 15)
  brokerConnectionId?: string; // Bound MQTT connection ID for this sub-customer
  targetDashboardId?: string; // Sub-customer primary screen for 1-click drilldown
  plantLocation?: string;
  clientNotes?: string;
}

// ─── TASC ISA-95 Asset Hierarchy & Master Tag Engine Types ───────────────────

export type AssetNodeType = 'enterprise' | 'site' | 'area' | 'line' | 'equipment' | 'folder';

export type AssetTagSourceType = 'driver' | 'mqtt' | 'static' | 'sql_query' | 'expression';

export interface StaticTagConfig {
  initialValue: string | number | boolean;
  currentValue?: string | number | boolean;
  persisted: boolean; // Persist in LocalStorage / SQLite
  storageTarget?: 'local_storage' | 'sqlite' | 'memory';
}

export interface SqlTagConfig {
  connectionId?: string; // Target SQL Server / SQLite / PostgreSQL / MySQL connection
  queryMode: 'cell_lookup' | 'scalar_query';
  tableName?: string;
  columnName?: string;
  keyColumn?: string;
  keyValue?: string;
  customQuery?: string; // e.g. "SELECT speed_sp FROM recipes WHERE recipe_id = 1"
  pollIntervalMs?: number; // Query polling rate
  writable?: boolean; // If true, HMI writes execute parameterized UPDATE query
}

export interface AssetEquipmentLevel {
  id: string;
  name: string;
  description?: string;
  enableNested?: boolean;
  icon?: string;
  sortOrder?: number;
}

export interface AssetPollingGroup {
  id: string;
  name: string;
  description?: string;
  scanRateMs: number;
  timeoutMs?: number;
  groupSize?: number;
}

export type AssetCommandType = 'open_display' | 'write_value' | 'ack_alarms' | 'load_trend' | 'execute_script';

export interface AssetCommandDefinition {
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  type: AssetCommandType;
  target?: string; // e.g. dashboardId, tag address, or script
  value?: string;  // e.g. value to write or command argument
  inherit?: boolean;
  executionFlags?: 'all' | 'client_only' | 'server_only';
}

export interface EquipmentClassParameter {
  name: string;         // Used as <<ParamName>> substitution token
  defaultValue?: string;
  description?: string;
}

export interface AssetTagDefinition {
  tagId: string;
  tagName: string;
  displayName?: string;
  path: string; // e.g. "Enterprise/Site/Area/Pump_01/Flow_Rate" (ac: canonical path)
  description?: string;
  enabled?: boolean;
  dataType: 'Float' | 'Integer' | 'Boolean' | 'String';
  unit?: string;
  scanRateMs?: number;
  pollingGroupId?: string;
  rangeMin?: number;
  rangeMax?: number;
  readExpression?: string;
  writeExpressionEnabled?: boolean;
  writeExpression?: string;
  qualityFilter?: 'all' | 'good_only' | 'non_bad';
  sourceType?: AssetTagSourceType;

  // 1. Static / Memory Configuration
  staticConfig?: StaticTagConfig;

  // 2. SQL Database Cell Configuration
  sqlConfig?: SqlTagConfig;

  // 3. Protocol / Driver Source Tab (Dynamic Live Sources)
  source: {
    connectionId?: string;
    protocol: 'modbus' | 'opcua' | 'mqtt' | 'sql' | 'memory';
    address: string; // e.g. "40001", "ns=2;s=Pump1.Speed", "factory/pump/1"
    pollIntervalMs?: number;
    access?: 'read' | 'write' | 'read_write';
  };

  // 4. Trend Historian Tab
  historian?: {
    enabled: boolean;
    logMode: 'on_change' | 'periodic' | 'triggered';
    intervalMs?: number;
    deadband?: number;
    compression?: boolean;
    retentionDays?: number;
    scheduleId?: string; // Linked Scheduler ID for periodic logging
    triggerId?: string;  // Linked Trigger ID for triggered/conditional logging
    triggerTag?: string; // Condition-based logging (e.g. only record while Motor_Running == 1)
  };

  // 5. Alarm Engine Tab
  alarms?: {
    enabled: boolean;
    alarmType: 'hi_only' | 'hi_hihi' | 'lo_only' | 'lo_lolo' | 'analog_4_limit' | 'digital_state' | 'deviation';
    highHigh?: { setpoint: number; priority: 'CRITICAL'; message: string };
    high?: { setpoint: number; priority: 'HIGH'; message: string; tagReference?: string };
    low?: { setpoint: number; priority: 'MID'; message: string; tagReference?: string };
    lowLow?: { setpoint: number; priority: 'CRITICAL'; message: string };
    digitalFault?: { triggerValue: boolean | number; priority: 'HIGH' | 'CRITICAL'; message: string };
    deviation?: {
      setpointTagReference: string; // Dynamic Setpoint Tag (e.g. Asset:Plant/Pumps/Pump_01/Target_SP)
      maxDelta: number; // Trip if abs(PV - SP) > maxDelta
      priority: 'CRITICAL' | 'HIGH' | 'MID' | 'LOW';
      message: string;
    };
    deadband?: number;
    autoAck?: boolean;
  };
}

export interface AssetNode {
  id: string;
  name: string;
  displayName?: string;
  type: AssetNodeType;
  levelId?: string;
  description?: string;
  enabled?: boolean;
  sortOrder?: number;
  customIdentifier?: string;
  pollingGroupId?: string;
  externalLinkType?: 'display' | 'trend' | 'alarm' | 'url';
  externalLink?: string;
  parentId?: string | null;
  children?: AssetNode[];
  tags?: AssetTagDefinition[];
  commands?: AssetCommandDefinition[];
  parameters?: Record<string, string>;
  equipmentClassId?: string;
}

export interface EquipmentClass {
  id: string;
  name: string;
  folder?: string;
  description?: string;
  category?: string;
  defaultPollingGroupId?: string;
  parameters?: EquipmentClassParameter[];
  commands?: AssetCommandDefinition[];
  tags: Omit<AssetTagDefinition, 'path'>[];
}

export interface SmartObjectTemplate {
  id: string;
  name: string;
  category?: string;
  description?: string;
  rootSourceType: 'asset' | 'driver_tag' | 'mqtt';
  defaultRootPath: string;
  w: number;
  h: number;
  panels: Partial<Panel>[];
  createdAt?: string;
}

export interface MqttMessageLog {
  id: string;
  topic: string;
  payload: string;
  timestamp: string;
  qos?: number;
  retain?: boolean;
}

export enum ProductEdition {
  COMMUNITY = 'community',
  CLIENT_RUNTIME = 'client_runtime',
  ENGINEERING = 'engineering',
  LANDING = 'landing'
}

export interface ClientSessionInfo {
  clientName: string;
  generatedAt?: string;
  expiresAt?: string;
  clearPassword?: string;
  isSignedPackage?: boolean;
  fileName?: string;
}

export type TagType = 'read' | 'write';
export type TagSourceType = 'detected' | 'imported' | 'manual';

export interface TagRegistryEntry {
  tagId: string;
  tagName: string;
  tagType: TagType;
  sourceType: TagSourceType;
  parsingDefinition: string;
  description?: string;
  category?: string;
  usageCount?: number;
  widgetsCount?: number;
  dashboardsCount?: number;
  linkedWidgets?: {
    panelId: string;
    panelName: string;
    dashboardName: string;
    field: 'jsonPath' | 'publishPattern';
  }[];
  createdAt?: string;
  updatedAt?: string;
}

export interface ClientRuntimeFeatures {
  enableHistorian?: boolean;
  enableReporting?: boolean;
  enableOee?: boolean;
  enableTraceability?: boolean;
  enableAiAssistant?: boolean;
  enableAiWorkbench?: boolean;
  enableFdd?: boolean;
  enableVpn?: boolean;
  showBridgeIndication?: boolean;
  enableSmsAlerts?: boolean;
  enableEmailAlerts?: boolean;
  enable3dScada?: boolean;
  enableConnections?: boolean;
  enableTopicManager?: boolean;
  enableAlarmsHeader?: boolean;
}

export interface ClientSecuritySettings {
  requireOperatorLogin?: boolean;
  enableAuditTrail?: boolean;
}

export interface AppState {
  connections: MqttConnection[];
  dashboards: Dashboard[];
  panels: Panel[];
  editPin?: string;
  runtimePinTimeoutMinutes?: number; // Auto-lock timeout in minutes (default: 2)
  clientSecurity?: ClientSecuritySettings;
  clearPassword?: string;
  isLocked?: boolean;
  isLockedPackage?: boolean;
  appTheme?: string;
  userRole?: 'admin' | 'client' | 'gate' | 'community';
  productEdition?: ProductEdition;
  clientInfo?: ClientSessionInfo;
  customTags?: TagRegistryEntry[];
  packageOrigin?: 'community' | 'commercial' | 'engineering';
  currency?: '$' | '₹';
  clientFeatures?: ClientRuntimeFeatures;
  showBridgeIndication?: boolean; // Toggle Edge Bridge status indication in top navbar

  // Centralized Historian & Persistence Settings
  historianConfig?: HistorianConfig;
  historianTags?: HistorianTag[];

  // Industrial Driver Support (additive)
  driverConnections?: DriverConnection[];
  driverTags?: DriverTag[];

  // ISA-95 Asset Hierarchy & Equipment Classes (TASC Asset Engine)
  assetHierarchy?: AssetNode[];
  equipmentClasses?: EquipmentClass[];
  assetPollingGroups?: AssetPollingGroup[];
  assetEquipmentLevels?: AssetEquipmentLevel[];

  // Smart Object & Parameterized Faceplate Templates
  smartObjectTemplates?: SmartObjectTemplate[];

  // 3D SCADA Visualization Scenes (additive)
  scenes3d?: Scada3dScene[];
}
