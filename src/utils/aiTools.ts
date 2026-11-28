import { AppState, ActiveAlarm, DriverTag, Panel } from '../types';
import { ToolDefinition } from './aiProviders/types';
import { queryHistoricalRange } from './trendHistorianEngine';
import { getAlarmHistory } from './alarmHistorianEngine';
import { scanAppTopics } from './topicManager';
import { formatDriverTagAddress } from './driverTagManager';
import { getFddState, evaluateAllFddRules, saveFddWorkOrder } from './fddEngine';
import { runFddRootCauseAnalysis, queryFddNaturalLanguage } from './fddAiDiagnostics';
import {
  savePlantKnowledgeNote,
  saveLearnedAlias,
  getAllPlantKnowledgeNotes,
  getAllLearnedAliases,
  getPrecomputedChunk
} from './aiMemoryStore';
import { validateTagAlias } from './aiAliasValidator';
import { OeePersistence } from '../services/OeePersistence';
import { OeeCalculationEngine } from '../services/OeeCalculationEngine';
import { TraceabilityService } from '../services/TraceabilityService';
import { Ai3dAssetService } from '../services/Ai3dAssetService';
import { planHmiScreen, applyHmiScreenPlan, normalizeScreenTagArgs } from '../services/ai/hmiScreenBuilder';

export interface AiToolsContext {
  latestValues: Record<string, { val: any; time: string; timestampMs?: number; quality?: string }>;
  appState: AppState;
  activeAlarms: ActiveAlarm[];
  activeDashboardId?: string;
  /** Write access for tools that change the project (screen builder). Absent = read-only chat. */
  actions?: {
    updateAppState: (updater: (prev: AppState) => AppState) => void;
    openDashboard?: (dashboardId: string) => void;
  };
}

let currentContext: AiToolsContext | null = null;

/** create_hmi_screen calls from the last couple of minutes, keyed by their arguments (dedupe). */
const recentScreenBuilds = new Map<string, { at: number; result: string }>();

export function resolveAiToolsContext(): AiToolsContext {
  if (currentContext && currentContext.appState) {
    return currentContext;
  }
  let fallbackAppState: any = {};
  try {
    const raw = 
      localStorage.getItem('tasc_app_state') || 
      localStorage.getItem('mqtt_dash_pro_state') || 
      localStorage.getItem('tasc_studio_state') || 
      localStorage.getItem('tasc_client_state_backup') || 
      localStorage.getItem('tasc_community_state_backup');
    if (raw) {
      fallbackAppState = JSON.parse(raw);
    }
  } catch {}

  const safeAppState: AppState = {
    dashboards: fallbackAppState.dashboards || [],
    panels: fallbackAppState.panels || [],
    connections: fallbackAppState.connections || [],
    driverConnections: fallbackAppState.driverConnections || [],
    driverTags: fallbackAppState.driverTags || [],
    historianTags: fallbackAppState.historianTags || [],
    assetHierarchy: fallbackAppState.assetHierarchy || [],
    equipmentClasses: fallbackAppState.equipmentClasses || [],
    userRole: (localStorage.getItem('tasc_user_role') as any) || 'admin',
    productEdition: (localStorage.getItem('tasc_product_edition') as any) || 'engineering',
    ...fallbackAppState
  } as AppState;

  const fallbackCtx: AiToolsContext = {
    latestValues: currentContext?.latestValues || {},
    appState: safeAppState,
    activeAlarms: currentContext?.activeAlarms || [],
    activeDashboardId: currentContext?.activeDashboardId
  };

  currentContext = fallbackCtx;
  return fallbackCtx;
}

export function setAiToolsContext(ctx: AiToolsContext): void {
  currentContext = ctx;
}

export function getAiToolsContext(): AiToolsContext {
  return resolveAiToolsContext();
}

/**
 * Generates an instant high-density live telemetry and architecture snapshot
 * to inject directly into the system prompt for instant zero-latency reasoning.
 */
export function getLiveContextSnapshot(): string {
  const ctx = resolveAiToolsContext();
  const { appState, activeAlarms, latestValues } = ctx;

  const drivers = appState.driverConnections || [];
  const driverTags = appState.driverTags || [];
  const dashboards = appState.dashboards || [];
  const panels = appState.panels || [];
  const connections = appState.connections || [];

  const connectedDrivers = drivers.filter(d => d.connected);
  const { good: goodTagsCount, bad: badTagsCount } = getTagQualityCounts(driverTags, latestValues);

  const driverSummary = drivers.map(d => 
    `- Driver "${d.connectionName}" [ID: ${d.connectionId}]: Protocol=${d.protocol}, Status=${d.connected ? 'CONNECTED' : 'DISCONNECTED'}`
  ).join('\n');

  const fddState = getFddState();
  const fddSummary = fddState.activeFaults.length > 0
    ? `${fddState.activeFaults.length} Active Faults (${fddState.kpis.criticalCount} Critical, Waste Rate: $${fddState.kpis.totalCostPerHour}/hr, ${fddState.kpis.totalEnergyWasteKw} kW excess)`
    : 'All equipment operating normally (Zero active faults)';

  // OEE & Traceability Runtime Context
  let oeeSummary = 'OEE Studio: Ready';
  let traceSummary = 'Batch Traceability: Ready';
  try {
    const lines = OeePersistence.loadLines();
    const activeLineId = OeePersistence.getActiveLineId();
    const activeLine = lines.find(l => l.id === activeLineId) || lines[0];
    if (activeLine) {
      oeeSummary = `Active Line: "${activeLine.name}" (Code: ${activeLine.code}, Target OEE: ${activeLine.targetOeePct}%, Ideal Cycle: ${activeLine.idealCycleTimeSec}s). Total Lines: ${lines.length}.`;
    }

    const batches = TraceabilityService.loadBatches();
    const activeBatchId = TraceabilityService.getActiveBatchId();
    const activeBatch = batches.find(b => b.id === activeBatchId) || batches[0];
    if (activeBatch) {
      traceSummary = `Active Batch: ${activeBatch.batchNumber} (Recipe: "${activeBatch.recipeName}", Status: ${activeBatch.status}, Target: ${activeBatch.targetQuantity} ${activeBatch.unit}, Produced: ${activeBatch.actualQuantity}, Yield: ${activeBatch.yieldPercentage}%). Total Batches: ${batches.length}.`;
    }
  } catch {}

  const activeDash = dashboards.find(d => d.dashboardId === ctx.activeDashboardId) || dashboards.find(d => d.isHome) || dashboards[0];
  const activeDashSummary = activeDash ? `"${activeDash.dashboardName}" [ID: ${activeDash.dashboardId}]` : 'None';

  return `
[LIVE PROJECT SNAPSHOT - CURRENT RUNTIME STATE]
- Active Viewport / Currently Open Screen: ${activeDashSummary}
- Dashboards (${dashboards.length}): ${dashboards.map(db => `"${db.dashboardName}" (${db.dashboardId})`).join(', ') || 'None'}
- Total UI Panels/Widgets: ${panels.length}
- MQTT Brokers (${connections.length}): ${connections.map(c => `${c.connectionName} (${c.brokerAddress}:${c.port}) [${c.connected ? 'ONLINE' : 'OFFLINE'}]`).join(', ') || 'None'}
- Industrial Communication Drivers (${drivers.length} total, ${connectedDrivers.length} connected):
${driverSummary || '  No drivers configured'}
- Driver Tags (${driverTags.length} registered): ${goodTagsCount} Good Quality, ${badTagsCount} Bad/Offline
- Active Real-Time Alarms (${activeAlarms.length}): ${activeAlarms.map(a => `[${a.zone}] ${a.panelName}: ${a.message} (val=${a.value})`).join(', ') || 'No active alarms (Normal)'}
- FDD & Predictive Health: ${fddSummary} (Plant Avg Health: ${fddState.kpis.avgHealthIndex}%, Open Work Orders: ${fddState.kpis.openWorkOrdersCount})
- OEE Studio State: ${oeeSummary}
- Batch & Lot Traceability: ${traceSummary}
- 3D SCADA Scenes: ${(appState.scenes3d || []).length} configured
- User Role / Mode: ${appState.userRole || 'admin'} (${appState.productEdition || 'engineering'})
`.trim();
}

// ─── Shared tag-quality helper (single source of truth for good/bad counts) ────────
type LatestValues = AiToolsContext['latestValues'];

/** Live value record for a tag, looked up by id then by name. */
export function getTagLive(t: DriverTag, latestValues: LatestValues) {
  return latestValues[t.tagId] || latestValues[t.tagName];
}

/** 'good' | 'bad' | 'no data' — one rule used by the snapshot, the index and the specialists. */
export function getTagQuality(t: DriverTag, latestValues: LatestValues): 'good' | 'bad' | 'no data' {
  const live = getTagLive(t, latestValues);
  const q = String(live?.quality ?? (t as any).quality ?? '').toLowerCase();
  if (q === 'bad' || q === 'stale' || q === 'offline') return 'bad';
  if (live && live.val !== undefined && live.val !== null) return 'good';
  return 'no data';
}

export function getTagQualityCounts(driverTags: DriverTag[], latestValues: LatestValues): { good: number; bad: number; total: number } {
  let good = 0;
  for (const t of driverTags) if (getTagQuality(t, latestValues) === 'good') good++;
  return { good, bad: driverTags.length - good, total: driverTags.length };
}

/**
 * Resolves the live telemetry entry for a panel across panelId, driverTagId, driverWriteTagId, and topic.
 * Matches the resolution logic used in WebHmiCanvasView.
 */
export function getPanelLiveVal(
  panel: Panel,
  ctx: AiToolsContext
): { val: any; time: string; timestampMs?: number; quality?: string } | undefined {
  if (!panel) return undefined;

  // 1. Direct panelId
  if (panel.panelId && ctx.latestValues[panel.panelId] !== undefined) {
    return ctx.latestValues[panel.panelId];
  }

  // 2. Direct driverTagId (by ID or Tag Name)
  if (panel.driverTagId) {
    if (ctx.latestValues[panel.driverTagId] !== undefined) {
      return ctx.latestValues[panel.driverTagId];
    }
    const dt = ctx.appState.driverTags?.find(
      t => t.tagId === panel.driverTagId || t.tagName.toLowerCase() === panel.driverTagId!.toLowerCase()
    );
    if (dt) {
      const val = ctx.latestValues[dt.tagId] || ctx.latestValues[dt.tagName];
      if (val !== undefined) return val;
    }
  }

  // 3. Direct driverWriteTagId (for switches/buttons)
  if (panel.driverWriteTagId) {
    if (ctx.latestValues[panel.driverWriteTagId] !== undefined) {
      return ctx.latestValues[panel.driverWriteTagId];
    }
    const dt = ctx.appState.driverTags?.find(
      t => t.tagId === panel.driverWriteTagId || t.tagName.toLowerCase() === panel.driverWriteTagId!.toLowerCase()
    );
    if (dt) {
      const val = ctx.latestValues[dt.tagId] || ctx.latestValues[dt.tagName];
      if (val !== undefined) return val;
    }
  }

  // 4. Topic
  if (panel.topic && ctx.latestValues[panel.topic] !== undefined) {
    return ctx.latestValues[panel.topic];
  }

  // 5. Publish topic
  if (panel.publishTopic && ctx.latestValues[panel.publishTopic] !== undefined) {
    return ctx.latestValues[panel.publishTopic];
  }

  // 6. JSON path
  if (panel.jsonPath && ctx.latestValues[panel.jsonPath] !== undefined) {
    return ctx.latestValues[panel.jsonPath];
  }

  return undefined;
}

/**
 * Checks whether a widget represents a discrete digital output (switch, button, relay, actuator, coil, fan, pump, light).
 */
const ANALOG_PANEL_TYPES = new Set(['gauge', 'progress', 'line_graph', 'slider', 'text_output', 'text_input', 'chart']);
const DISCRETE_PANEL_TYPES = new Set(['switch', 'button', 'led', 'multi_state']);
const NON_TELEMETRY_PANEL_TYPES = new Set(['static_text', 'label', 'clock', 'screen_jump', 'alarm_log', 'pipe', 'shape', 'image', 'canvas_3d', 'tasc_grid', 'log', 'color_picker', 'date_picker']);

/** Driver tag bound to a panel (read tag first, then write tag), by id or name. */
function getPanelDriverTag(panel: Panel, ctx: AiToolsContext): DriverTag | undefined {
  const tags = ctx.appState.driverTags || [];
  for (const ref of [panel.driverTagId, panel.driverWriteTagId]) {
    if (!ref) continue;
    const r = ref.toLowerCase();
    const t = tags.find(x => x.tagId === ref || x.tagName?.toLowerCase() === r);
    if (t) return t;
  }
  return undefined;
}

function isBooleanTag(t?: DriverTag): boolean {
  if (!t) return false;
  if (String(t.dataType || '').toLowerCase() === 'boolean' || String(t.dataType || '').toLowerCase() === 'bool') return true;
  const melsec = String((t as any).melsecAddress || '').toUpperCase();
  if (/^[XYMLBSF]\d/.test(melsec)) return true;
  const s7 = String((t as any).s7Address || '').toUpperCase();
  if (/DBX|^[IQM]\d+\.\d/.test(s7)) return true;
  return false;
}

/**
 * Checks whether a widget represents a discrete (ON/OFF) device.
 * Order matters: widget type first, then the bound tag's data type, and only then the name.
 * A gauge called "PUMP PRESSURE" is a sensor, not a pump output.
 */
export function isPanelDigitalOutput(panel: Panel, _rawVal?: any, ctx?: AiToolsContext): boolean {
  const type = String(panel.type || '').toLowerCase();
  if (DISCRETE_PANEL_TYPES.has(type)) return true;
  if (ANALOG_PANEL_TYPES.has(type) || NON_TELEMETRY_PANEL_TYPES.has(type)) return false;
  if (panel.unit && String(panel.unit).trim()) return false; // engineering units mean an analog reading

  const tag = ctx ? getPanelDriverTag(panel, ctx) : undefined;
  if (isBooleanTag(tag)) return true;

  // Unknown widget type and no boolean tag: fall back to a device-name match
  return /\b(fan|pump|light|lamp|valve|motor|heater|relay|coil|buzzer|siren|damper|actuator|exhaust|compressor)[-_\s]*\d*\b/i.test(panel.panelName || '')
    && !/(press|temp|flow|level|speed|current|volt|power|intens|lux|rpm|hz|kw|amp|%)/i.test(panel.panelName || '');
}

/**
 * ON/OFF state of a discrete device, or null when the value can't be read as ON or OFF
 * (no data, or an unrecognised value). Missing data is never reported as OFF.
 */
export function getOutputState(panel: Panel, rawVal: any): boolean | null {
  if (rawVal === undefined || rawVal === null || rawVal === '') return null;

  if (panel.payloadOn !== undefined && String(rawVal) === String(panel.payloadOn)) return true;
  if (panel.payloadOff !== undefined && String(rawVal) === String(panel.payloadOff)) return false;

  if (typeof rawVal === 'boolean') return rawVal;

  const s = String(rawVal).toLowerCase().trim();
  if (['1', 'true', 'on', 'running', 'active', 'high', 'open', 'start', 'started'].includes(s)) return true;
  if (['0', 'false', 'off', 'stopped', 'inactive', 'low', 'closed', 'stop'].includes(s)) return false;

  const num = Number(rawVal);
  if (!isNaN(num)) return num !== 0;

  return null;
}

export type TelemetryQuality = 'GOOD' | 'BAD' | 'STALE' | 'NO DATA';

/**
 * Honest quality label for a live reading. Same stale rule as the HMI canvas
 * (panel.staleTimeoutSeconds, default 10 s, unless the watchdog is disabled).
 */
export function getTelemetryQuality(
  live: { val: any; timestampMs?: number; quality?: string } | undefined,
  panel?: Panel,
  nowMs: number = Date.now()
): { quality: TelemetryQuality; ageSec?: number } {
  if (!live || live.val === undefined || live.val === null) return { quality: 'NO DATA' };
  const q = String(live.quality || '').toLowerCase();
  if (q === 'bad' || q === 'offline') return { quality: 'BAD' };
  const ageSec = live.timestampMs ? Math.max(0, Math.floor((nowMs - live.timestampMs) / 1000)) : undefined;
  if (q === 'stale') return { quality: 'STALE', ageSec };
  const watchdog = panel ? panel.enableStaleTimeout !== false : true;
  const timeoutSec = panel?.staleTimeoutSeconds !== undefined ? panel.staleTimeoutSeconds : 10;
  if (watchdog && timeoutSec > 0 && ageSec !== undefined && ageSec > timeoutSec) return { quality: 'STALE', ageSec };
  return { quality: 'GOOD', ageSec };
}

function qualityLabel(r: { quality: TelemetryQuality; ageSec?: number }): string {
  return r.quality === 'STALE' && r.ageSec !== undefined ? `STALE (last update ${r.ageSec}s ago)` : r.quality;
}

// ─── Project index: real names the model may use ─────────────────────────────────
function queryTokens(query: string): string[] {
  return (query || '').toLowerCase().split(/[^a-z0-9_.]+/).filter(w => w.length >= 2);
}

function relevance(text: string, tokens: string[]): number {
  if (!tokens.length) return 0;
  const hay = text.toLowerCase();
  let score = 0;
  for (const tok of tokens) if (hay.includes(tok)) score += tok.length >= 4 ? 2 : 1;
  return score;
}

/**
 * Builds a compact, budgeted listing of the project's real screens, panels, drivers,
 * tags and alarms, ranked by relevance to the question. Small models cannot answer
 * "which tags / screens do I have" from counts; they need the names.
 */
export function buildProjectIndex(query: string, maxChars: number): string {
  if (maxChars < 200) return '';
  const { appState, latestValues, activeAlarms, activeDashboardId } = resolveAiToolsContext();
  const tokens = queryTokens(query);
  const drivers = appState.driverConnections || [];
  const driverTags = appState.driverTags || [];
  const dashboards = appState.dashboards || [];
  const panels = appState.panels || [];
  const driverName = (id: string) => drivers.find(d => d.connectionId === id)?.connectionName || id || '-';

  const out: string[] = [];
  let used = 0;
  const push = (line: string): boolean => {
    if (used + line.length + 1 > maxChars) return false;
    out.push(line);
    used += line.length + 1;
    return true;
  };
  const sectionBudget = (share: number) => used + Math.floor(maxChars * share);

  push('PROJECT INDEX (authoritative: only these names exist in this project; never invent others)');

  // 1. Screens: dashboards with their panels
  push(`SCREENS / DASHBOARDS (${dashboards.length}):`);
  const screensLimit = sectionBudget(0.3);
  const rankedDash = [...dashboards].sort((a, b) => {
    const aActive = activeDashboardId && a.dashboardId === activeDashboardId ? 100 : 0;
    const bActive = activeDashboardId && b.dashboardId === activeDashboardId ? 100 : 0;
    return (bActive + relevance(b.dashboardName, tokens)) - (aActive + relevance(a.dashboardName, tokens));
  });
  for (const d of rankedDash) {
    const isCurrentActive = activeDashboardId && (d.dashboardId === activeDashboardId || d.dashboardName.toLowerCase() === activeDashboardId.toLowerCase());
    const dp = panels.filter(p => p.dashboardId === d.dashboardId);
    const rankedPanels = [...dp].sort((a, b) =>
      relevance(`${b.panelName} ${b.topic}`, tokens) - relevance(`${a.panelName} ${a.topic}`, tokens));
    const shown = rankedPanels.slice(0, 12).map(p => `${p.panelName} [${p.type}${p.topic ? `, ${p.topic}` : ''}]`).join('; ');
    const more = dp.length > 12 ? `; +${dp.length - 12} more (use list_panels or get_active_screen_status)` : '';
    const line = `- ${d.dashboardName}${d.isHome ? ' (home)' : ''}${isCurrentActive ? ' [CURRENTLY ACTIVE ON USER SCREEN]' : ''}: ${dp.length} panels${dp.length ? ` — ${shown}${more}` : ''}`;
    if (used + line.length > screensLimit || !push(line)) { push('- … more screens: use get_dashboard_summary / list_panels / get_active_screen_status'); break; }
  }

  // 2. Drivers
  push(`DRIVERS (${drivers.length}):`);
  for (const d of drivers) {
    if (!push(`- ${d.connectionName} | ${d.protocol} | ${d.connected ? 'CONNECTED' : 'DISCONNECTED'}`)) break;
  }

  // 3. Active alarms
  const alarms = activeAlarms || [];
  push(`ACTIVE ALARMS (${alarms.length}):${alarms.length ? '' : ' none'}`);
  for (const a of alarms.slice(0, 10)) {
    if (!push(`- [${a.zone}] ${a.panelName}: ${a.message} (value ${a.value})`)) break;
  }

  // 4. Tags, most relevant first, as many as fit
  const rankedTags = [...driverTags]
    .map(t => ({ t, score: relevance(`${t.tagName} ${(t as any).description || ''} ${driverName(t.connectionId)}`, tokens) }))
    .sort((a, b) => b.score - a.score);
  push(`DRIVER TAGS (${driverTags.length}) — name | driver | address | value unit | quality:`);
  let shownTags = 0;
  for (const { t } of rankedTags) {
    const live = getTagLive(t, latestValues);
    let addr = '';
    try { addr = formatDriverTagAddress(t); } catch { addr = ''; }
    const val = live && live.val !== undefined ? String(live.val) : '-';
    const unit = (t as any).unit ? ` ${(t as any).unit}` : '';
    if (!push(`${t.tagName} | ${driverName(t.connectionId)} | ${addr || '-'} | ${val}${unit} | ${getTagQuality(t, latestValues)}`)) break;
    shownTags++;
  }
  if (shownTags < driverTags.length) {
    // Always leave room for this note by trimming the last tag if needed
    // Always keep this note (drop the last listed tags until it fits) so the model knows the list is partial
    const noteFor = (n: number) => `(${n} more tags not listed: call get_driver_tags_detail or get_live_tag_value)`;
    while (!push(noteFor(driverTags.length - shownTags)) && shownTags > 0) {
      const removed = out.pop();
      used -= (removed?.length || 0) + 1;
      shownTags--;
    }
  }

  // 5. MQTT tag registry names (cheap, name only)
  const custom = appState.customTags || [];
  if (custom.length) {
    const names = custom.map((c: any) => c.tagName || c.name || c.topic).filter(Boolean);
    push(`MQTT TAG REGISTRY (${custom.length}): ${names.slice(0, 40).join(', ')}${names.length > 40 ? ', …' : ''}`);
  }

  return out.join('\n');
}

/** Every name a correct answer may cite: tags, panels, dashboards, drivers, topics. */
export function getKnownProjectNames(): Set<string> {
  const { appState } = resolveAiToolsContext();
  const names = new Set<string>();
  const add = (v?: string) => { if (v && String(v).trim()) names.add(String(v).trim().toLowerCase()); };
  (appState.driverTags || []).forEach(t => {
    add(t.tagName); add(t.tagId);
    // PLC addresses are real project facts too ("I0.0", "Program:MainProgram.SetPoint", IEC paths)
    const addrs = [t.s7Address, t.melsecAddress, t.cipTagName, t.iecPath, t.nodeId, t.browsePath, t.itemId];
    try { addrs.push(formatDriverTagAddress(t)); } catch { /* unknown protocol */ }
    for (const a of addrs) {
      if (!a) continue;
      add(a);
      String(a).split(/[:\s]+/).forEach(part => add(part)); // "Program:MainProgram.SetPoint" → "MainProgram.SetPoint"
    }
  });
  (appState.panels || []).forEach(p => { add(p.panelName); add(p.topic); add(p.panelId); });
  (appState.dashboards || []).forEach(d => add(d.dashboardName));
  (appState.driverConnections || []).forEach(d => add(d.connectionName));
  (appState.customTags || []).forEach((c: any) => { add(c.tagName); add(c.name); add(c.topic); });
  (appState.historianTags || []).forEach((h: any) => { add(h.tagName); add(h.name); add(h.tagId); });
  return names;
}

export const AI_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'fdd_get_active_faults',
    description: 'Get all active Fault Detection and Diagnostics (FDD) equipment faults with severity, duration, and financial waste rate ($/hr).',
    parameters: {
      type: 'object',
      properties: {
        severityFilter: {
          type: 'string',
          description: 'Optional filter by severity: CRITICAL, HIGH, MEDIUM, LOW, or ALL'
        }
      }
    }
  },
  {
    name: 'fdd_diagnose_fault',
    description: 'Run deep AI Root Cause Analysis (RCA) on an active equipment fault, analyzing pre-fault telemetry and providing probable causes and SOP recommendations.',
    parameters: {
      type: 'object',
      properties: {
        faultIdOrAssetName: {
          type: 'string',
          description: 'The fault ID (e.g. fault_xxx) or equipment asset name (e.g. Chiller, AHU, Compressor, Fan).'
        }
      },
      required: ['faultIdOrAssetName']
    }
  },
  {
    name: 'fdd_get_maintenance_schedule',
    description: 'Query scheduled, in-progress, and completed maintenance work orders with priority and SOP checklists.',
    parameters: {
      type: 'object',
      properties: {
        statusFilter: {
          type: 'string',
          description: 'Optional status filter: SCHEDULED, IN_PROGRESS, COMPLETED, CANCELLED, or ALL'
        }
      }
    }
  },
  {
    name: 'fdd_create_work_order',
    description: 'Create a new scheduled predictive maintenance work order for equipment with priority, due date, SOP checklist, and spare parts.',
    parameters: {
      type: 'object',
      properties: {
        assetName: {
          type: 'string',
          description: 'Name of the equipment asset (e.g. Chiller Unit #1, AHU-02, Main Exhaust Fan #4).'
        },
        title: {
          type: 'string',
          description: 'Title of the maintenance task (e.g. Condenser Tube Bundle Cleaning, Bearing Re-Greasing).'
        },
        priority: {
          type: 'string',
          description: 'Priority: CRITICAL, HIGH, MEDIUM, ROUTINE'
        },
        dueDaysFromNow: {
          type: 'number',
          description: 'Due date offset in days from today (e.g. 3 for 3 days from now).'
        },
        assignedTechnician: {
          type: 'string',
          description: 'Assigned maintenance engineer or technician.'
        }
      },
      required: ['assetName', 'title']
    }
  },
  {
    name: 'fdd_query_insights',
    description: 'Execute a natural language query against the FDD & Predictive Maintenance module.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural language question (e.g. "What faults are active?", "Which asset is wasting the most energy?", "Show chiller health").'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'get_driver_tags_detail',
    description: 'Get deep real-time details of all industrial driver tags (Modbus registers, OPC UA nodes, data types, live values, quality, health, and parent driver mappings).',
    parameters: {
      type: 'object',
      properties: {
        connectionId: {
          type: 'string',
          description: 'Optional filter by driver connection ID (e.g. drv_xxx).'
        },
        protocol: {
          type: 'string',
          description: 'Optional filter by protocol: opcua, modbus_tcp, modbus_rtu, rs485, usb_serial, etc.'
        },
        qualityFilter: {
          type: 'string',
          description: 'Optional quality filter: good, bad, all'
        }
      }
    }
  },
  {
    name: 'get_driver_diagnostics',
    description: 'Get real-time diagnostic health metrics for all industrial communication drivers (connection status, host/port, error counters, retry counts, latency).',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_tag_manager_detail',
    description: 'Get deep summary of MQTT Topic Manager & Tag Registry, including all topics, publisher/subscriber panel links, unmapped topics, and syntax warnings.',
    parameters: {
      type: 'object',
      properties: {
        filterTopic: {
          type: 'string',
          description: 'Optional keyword to search topics.'
        }
      }
    }
  },
  {
    name: 'get_live_tag_value',
    description: 'Get the latest real-time telemetry value, timestamp, and quality of a specific panel, topic, or driver tag (by ID or Tag Name).',
    parameters: {
      type: 'object',
      properties: {
        panelIdOrTopic: {
          type: 'string',
          description: 'The panel ID (e.g. panel_xxx), MQTT topic (e.g. factory/temp), driver tag ID (tag_xxx), or Tag Name.'
        }
      },
      required: ['panelIdOrTopic']
    }
  },
  {
    name: 'list_panels',
    description: 'List all panels/widgets configured across the application or within a specific dashboard with data sources and topics.',
    parameters: {
      type: 'object',
      properties: {
        dashboardId: {
          type: 'string',
          description: 'Optional dashboard ID to filter panels by. If omitted, returns panels from all dashboards.'
        }
      }
    }
  },
  {
    name: 'get_active_screen_status',
    description: 'Get an exhaustive real-time breakdown of all widgets and tags on the currently active user screen (or specified dashboard). Categorizes all digital outputs (switches, buttons, fans, pumps, lights, valves) as ON or OFF, and lists all analog sensor readings (temperature, pressure, etc.) with units.',
    parameters: {
      type: 'object',
      properties: {
        dashboardId: {
          type: 'string',
          description: 'Optional dashboard ID to inspect. If omitted, inspects the screen currently being viewed by the user.'
        }
      }
    }
  },
  {
    name: 'query_historian',
    description: 'Query time-series historical telemetry data points for a pen/topic within an ISO timestamp range (capped at 500 points).',
    parameters: {
      type: 'object',
      properties: {
        penTopic: {
          type: 'string',
          description: 'The MQTT topic or pen topic to query historian for.'
        },
        startIso: {
          type: 'string',
          description: 'Start of the time window in ISO format (e.g. 2026-08-15T10:00:00Z). Defaults to 1 hour ago if omitted.'
        },
        endIso: {
          type: 'string',
          description: 'End of the time window in ISO format. Defaults to now if omitted.'
        },
        limit: {
          type: 'number',
          description: 'Maximum number of points to retrieve (capped at 500).'
        }
      },
      required: ['penTopic']
    }
  },
  {
    name: 'get_active_alarms',
    description: 'Get all currently active real-time industrial alarms (HIGH, MID, LOW, TRIP, FAULT) with current values and thresholds.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_alarm_history',
    description: 'Query the persistent alarm historian log for past alarm trigger, acknowledgment, and resolution events.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional filter by category: ALL, TRIP_FAULT, HIGH, MID, LOW, ACTIVE, RESOLVED'
        },
        limit: {
          type: 'number',
          description: 'Maximum number of historical records to return (defaults to 20).'
        },
        dashboardId: {
          type: 'string',
          description: 'Optional dashboard ID filter.'
        }
      }
    }
  },
  {
    name: 'get_dashboard_summary',
    description: 'Get high-level summary of all dashboards, connections, total panels, and operational state in the project.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_system_settings_and_info',
    description: 'Get app configuration, user role, product edition, runtime PIN security settings, themes, and client info.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'generate_industrial_image',
    description: 'Generate an industrial schematic, P&ID piping diagram, SCADA blueprint, wiring layout, or facility visual illustration from a prompt.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Detailed prompt describing the industrial schematic, diagram, gauge, pump station, or equipment.'
        },
        style: {
          type: 'string',
          description: 'Visual style: schematic, blueprint, 3d_render, realistic_photo, vector_icon'
        },
        aspectRatio: {
          type: 'string',
          description: 'Aspect ratio: 16:9, 4:3, 1:1'
        }
      },
      required: ['prompt']
    }
  },
  {
    name: 'suggest_report_additions',
    description: 'Before generating a report, assess the user request and propose 3 intelligent additions the user may not have considered. Returns structured suggestions for the user to select from. Always call this FIRST when a user asks to generate a report, before calling generate_report.',
    parameters: {
      type: 'object',
      properties: {
        requestId: {
          type: 'string',
          description: 'A unique ID string for this report request (e.g. uuid or timestamp string).'
        },
        title: {
          type: 'string',
          description: 'Brief descriptive title for the report (e.g. "Chiller 1 Weekly Energy Report").'
        },
        fromMs: {
          type: 'number',
          description: 'Report start time as Unix millisecond timestamp.'
        },
        toMs: {
          type: 'number',
          description: 'Report end time as Unix millisecond timestamp.'
        },
        requestedTags: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of historian pen IDs or tag names the user requested.'
        },
        resolution: {
          type: 'string',
          description: 'Aggregation resolution: raw, 1min, 1hour, 1day.'
        },
        includeAlarms: {
          type: 'boolean',
          description: 'Whether to include alarm events in the report.'
        },
        includeFdd: {
          type: 'boolean',
          description: 'Whether to include FDD fault analysis in the report.'
        },
        suggestions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'number' },
              title: { type: 'string' },
              description: { type: 'string' },
              addsTags: { type: 'array', items: { type: 'string' } },
              addsSection: { type: 'string' }
            }
          },
          description: 'Array of exactly 3 suggestion objects (id: 1, 2, 3) that would enhance this report.'
        }
      },
      required: ['requestId', 'title', 'fromMs', 'toMs', 'requestedTags', 'resolution', 'suggestions']
    }
  },
  {
    name: 'generate_report',
    description: 'Generate a rich industrial report from historian data with AI narrative, charts, statistics, and alarm log. Call this after the user has reviewed and selected from the suggestions returned by suggest_report_additions. Returns a status object; the report HTML is generated client-side and a download link is shown in the chat.',
    parameters: {
      type: 'object',
      properties: {
        requestId: {
          type: 'string',
          description: 'The same requestId from the suggest_report_additions call.'
        },
        title: {
          type: 'string',
          description: 'Final report title.'
        },
        fromMs: { type: 'number', description: 'Start time Unix ms.' },
        toMs: { type: 'number', description: 'End time Unix ms.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Final list of historian pen IDs or tag names to include (after merging selected suggestions).'
        },
        resolution: { type: 'string', description: 'raw | 1min | 1hour | 1day' },
        includeAlarms: { type: 'boolean' },
        includeFdd: { type: 'boolean' },
        selectedSuggestionIds: {
          type: 'array',
          items: { type: 'number' },
          description: 'IDs of suggestions the user selected (e.g. [1, 3]).'
        },
        aiSummary: {
          type: 'string',
          description: 'AI-authored executive summary paragraph for the report (2-4 sentences).'
        },
        aiResults: {
          type: 'string',
          description: 'AI-authored results and recommendations section for the report (3-6 bullet points or paragraph).'
        }
      },
      required: ['requestId', 'title', 'fromMs', 'toMs', 'tags', 'resolution', 'aiSummary', 'aiResults']
    }
  },
  {
    name: 'remember_plant_knowledge',
    description: 'Save permanent plant operational knowledge, equipment setpoint rules, standard operating procedures (SOP), or technician notes into local on-premise AI memory.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Category: energy | hvac | electrical | safety | production | general'
        },
        topic: {
          type: 'string',
          description: 'Short descriptive title or equipment name (e.g. "Chiller-1 Operating Temperature", "Shift 1 Schedule").'
        },
        note: {
          type: 'string',
          description: 'The detailed knowledge or rule text to permanently remember.'
        },
        tagsLinked: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of related tag IDs or names.'
        }
      },
      required: ['category', 'topic', 'note']
    }
  },
  {
    name: 'learn_tag_alias',
    description: 'Map a colloquial operator nickname or plant vernacular term to a specific physical PLC/SCADA tag ID.',
    parameters: {
      type: 'object',
      properties: {
        alias: {
          type: 'string',
          description: 'The colloquial nickname used by operators (e.g. "Main Incomer", "Inlet Pressure", "Line 1 Speed").'
        },
        tagId: {
          type: 'string',
          description: 'The physical tag ID or historian pen ID (e.g. "htag_123", "modbus_holding_40001").'
        },
        tagName: {
          type: 'string',
          description: 'Readable physical tag name.'
        },
        notes: {
          type: 'string',
          description: 'Optional engineering notes regarding this alias mapping.'
        }
      },
      required: ['alias', 'tagId', 'tagName']
    }
  },
  {
    name: 'query_learned_knowledge',
    description: 'Search learned plant SOP notes, operating rules, and tag aliases from local AI memory.',
    parameters: {
      type: 'object',
      properties: {
        category: {
          type: 'string',
          description: 'Optional category filter: energy | hvac | electrical | safety | production | general'
        },
        searchQuery: {
          type: 'string',
          description: 'Optional keyword to search across topics, notes, and aliases.'
        }
      }
    }
  },
  {
    name: 'get_precomputed_telemetry_chunk',
    description: 'Retrieve pre-aggregated statistical summaries (Min, Max, Avg, Delta) in sub-10ms from local precomputed chunk storage.',
    parameters: {
      type: 'object',
      properties: {
        tagId: {
          type: 'string',
          description: 'The tag ID to look up.'
        },
        date: {
          type: 'string',
          description: 'Optional ISO date string (YYYY-MM-DD).'
        }
      },
      required: ['tagId']
    }
  },
  {
    name: 'get_oee_studio_metrics',
    description: 'Query live OEE Studio metrics for machines/production lines, including Availability, Performance, Quality, Overall OEE %, total parts produced, scrap rates, downtime events, and Pareto root-cause losses.',
    parameters: {
      type: 'object',
      properties: {
        lineId: {
          type: 'string',
          description: 'Optional line ID (e.g. line_bottling_1, line_cnc_milling_2, line_cartoning_3). If omitted, returns active line.'
        }
      }
    }
  },
  {
    name: 'get_batch_traceability_detail',
    description: 'Query FDA 21 CFR Part 11 Batch & Lot Traceability records, Critical Process Parameters (CPPs), raw material lots genealogy, or run forward/backward recall traces.',
    parameters: {
      type: 'object',
      properties: {
        batchId: {
          type: 'string',
          description: 'Optional batch ID or batch number. If omitted, returns active batch.'
        },
        recallQuery: {
          type: 'string',
          description: 'Optional lot number or serial number to execute an instant forward or backward recall trace.'
        },
        recallMode: {
          type: 'string',
          description: 'FORWARD (from raw material lot) or BACKWARD (from customer serial / QR).'
        }
      }
    }
  },
  {
    name: 'generate_3d_asset',
    description: 'Create a 3D equipment model and save it in the 3D SCADA Studio equipment library (optionally also place it in the open 3D scene). ONLY when the user explicitly asks for a 3D model/asset. Standard machines (generator, pump, motor, tank, valve, fan, blower, compressor, heat exchanger, cooling tower, conveyor, silo, mixer, turbine, gearbox, duct, pipe) automatically use the detailed built-in model: just give assetName and optional dimensions. Only send "components" for unusual equipment that has no built-in model.',
    parameters: {
      type: 'object',
      properties: {
        assetName: { type: 'string', description: 'Equipment name, e.g. "500 kVA Diesel Generator".' },
        description: { type: 'string', description: 'One or two sentences about the equipment.' },
        category: { type: 'string', description: 'Library category, e.g. "Power Generation".' },
        dimensions: {
          type: 'object',
          description: 'Overall size in metres (optional; built-in models are scaled to it).',
          properties: { width: { type: 'number' }, height: { type: 'number' }, depth: { type: 'number' } }
        },
        addToScene: { type: 'boolean', description: 'true when the user also wants it placed in the 3D scene ("add it to 3D", "put it in the scene").' },
        baseAssetId: { type: 'string', description: 'Optional built-in model id. Leave empty: it is matched from the name automatically.' },
        useLibraryBase: { type: 'boolean', description: 'Set false ONLY if the user explicitly wants custom geometry instead of the built-in model.' },
        components: {
          type: 'array',
          description: 'Custom geometry, only for equipment with no built-in model. At least 3 parts. Units: metres, rotation in degrees, y is up, y=0 is the floor.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              type: { type: 'string', description: 'box | cylinder | sphere | cone | skid_base | motor_housing | flanged_nozzle | hopper | pipe_run | agitator_blade | cooling_fin_array | gauge_dial' },
              position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } } },
              rotation: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } } },
              dimensions: {
                type: 'object',
                description: 'box/skid_base/cooling_fin_array: width,height,depth. cylinder/cone/motor_housing/pipe_run: radius,height. sphere/gauge_dial/agitator_blade: radius.',
                properties: {
                  width: { type: 'number' }, height: { type: 'number' }, depth: { type: 'number' },
                  radius: { type: 'number' }, radiusTop: { type: 'number' }, radiusBottom: { type: 'number' }
                }
              },
              material: { type: 'object', properties: { color: { type: 'string', description: 'Hex colour, e.g. #2563eb' }, metalness: { type: 'number' }, roughness: { type: 'number' } } },
              animationHook: { type: 'string', description: 'Optional: spin_shaft | level_indicator | thermal_glow | status_beacon | vibration' }
            },
            required: ['type', 'position', 'dimensions']
          }
        },
        telemetryHooks: {
          type: 'array',
          description: 'Optional SCADA connection points, e.g. Speed RPM, Run Status.',
          items: {
            type: 'object',
            properties: {
              slotName: { type: 'string' },
              displayName: { type: 'string' },
              channelType: { type: 'string', description: 'speed_rpm | level_pct | temperature_c | pressure_bar | status_alarm | count_total' },
              defaultTag: { type: 'string' }
            },
            required: ['displayName', 'channelType']
          }
        }
      },
      required: ['assetName']
    }
  },
  {
    name: 'create_hmi_screen',
    description: 'Build a real HMI screen (or add widgets to the current screen) from this project\'s tags. Use when the user asks to create/make/build/design a screen, dashboard, HMI page, mimic or faceplate. Pick tag names ONLY from the project index or get_driver_tags_detail; the app chooses widgets and layout automatically (boolean → switch/lamp, numeric → gauge/value, setpoints → slider, plus trends). Never invent tag names.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Screen name, e.g. "Poultry House 1".' },
        tags: {
          type: 'array',
          description: 'Tags to show, by exact tag name from the project. Each item is a tag name string, or an object to override the widget. Leave empty to let the app pick tags matching the request.',
          items: {
            type: 'object',
            properties: {
              tag: { type: 'string', description: 'Exact driver tag name (or MQTT topic).' },
              label: { type: 'string', description: 'Optional widget caption.' },
              widget: { type: 'string', description: 'Optional: auto | switch | lamp | button | gauge | value | slider | trend' }
            },
            required: ['tag']
          }
        },
        target: { type: 'string', description: 'new_screen (default) or current_screen (add to the screen the user has open).' },
        includeTrends: { type: 'boolean', description: 'Add trend charts for numeric tags (default true).' },
        openScreen: { type: 'boolean', description: 'Switch the user to the screen afterwards (default true).' }
      },
      required: ['title']
    }
  }
];

/**
 * Selects only the relevant tools for a given user query to optimize context usage
 * and prevent small/local LLMs from hallucinatory/unsolicited heavy tool calling.
 */
/**
 * Picks a small set of tools for the question. Sending all ~19 tool schemas (~20 KB) to a
 * local model overflows its context window and degrades tool selection, so the list is
 * chosen by intent and capped (default 6).
 */
/** User explicitly wants a 3D model. Shared by tool selection and the executor guard. */
export const THREE_D_INTENT_RE = /(\b3\s?-?d\b|\bcad\b|\bmesh\b|digital twin|threejs|\b(generate|create|design|build|make)\b.{0,40}\b(3d|model|asset)\b)/i;
/** User explicitly wants a 2D HMI screen built (not a 3D model). */
export const SCREEN_BUILD_INTENT_RE = /\b(create|make|build|generate|design|add|set\s?up|draw)\b.{0,60}\b(screens?|dashboards?|hmi|pages?|mimics?|faceplates?|widgets?)\b/i;

export function getRelevantAiTools(userQuery: string, maxTools: number = 6, hasPendingReportContext: boolean = false): ToolDefinition[] {
  const q = (userQuery || '').toLowerCase();

  const has3dIntent = THREE_D_INTENT_RE.test(q);
  const hasScreenBuildIntent = !has3dIntent && SCREEN_BUILD_INTENT_RE.test(q);
  const hasImageIntent = /(draw|schematic|diagram|blueprint|p&id|p\s*&\s*id|generate.*image|create.*image|illustration|wiring layout|render photo)/i.test(q);
  const hasReportIntent = hasPendingReportContext || /(report|export|shift summary|generate.*report|create.*report|pdf report)/i.test(q);
  const hasFddIntent = /(fault|fdd|rca|root cause|diagnos|maintenance|work order|waste rate|energy waste|breakdown|health)/i.test(q);
  const hasHistoryIntent = /(history|trend|historian|past|yesterday|last hour|range|aggregate|min|max|average|avg|log)/i.test(q);
  const hasTagIntent = /(tag|value|reading|register|address|sensor|temperature|pressure|flow|level|speed|current|voltage|power|kw|status of)/i.test(q);
  const hasScreenIntent = /(screen|dashboard|panel|widget|hmi|canvas|page|display|gauge)/i.test(q);
  const hasOutputIntent = /(output|on as|are on|is on|running|active output|digital output|switch|fan|pump|light|valve|relay|coil|turn on|turned on)/i.test(q);
  const hasAlarmIntent = /(alarm|alert|trip|interlock|warning|critical)/i.test(q);
  const hasDriverIntent = /(driver|plc|modbus|opc|s7|siemens|melsec|profinet|profibus|ethernet\/ip|connection|comm|offline|latency|packet)/i.test(q);
  const hasTopicIntent = /(mqtt|topic|broker|jsonpath|subscri)/i.test(q);
  const hasMemoryIntent = /(remember|alias|nickname|learn|sop|note|knowledge)/i.test(q);
  const hasSettingsIntent = /(setting|mode|edition|role|pin|theme|version|license)/i.test(q);
  const hasOeeIntent = /(oee|availability|downtime|cycle time|production line)/i.test(q);
  const hasBatchIntent = /(batch|lot|trace|recall|genealogy|recipe)/i.test(q);

  const wanted: string[] = [];
  const want = (...names: string[]) => names.forEach(n => { if (!wanted.includes(n)) wanted.push(n); });

  if (hasPendingReportContext) {
    want('generate_report', 'query_historian', 'get_active_alarms', 'get_alarm_history');
  } else if (hasReportIntent) {
    want('suggest_report_additions', 'generate_report');
  }
  if (has3dIntent) want('generate_3d_asset');
  if (hasScreenBuildIntent) want('create_hmi_screen', 'get_driver_tags_detail');
  if (hasImageIntent) want('generate_industrial_image');
  if (hasOutputIntent) want('get_active_screen_status', 'list_panels', 'get_live_tag_value');
  if (hasTagIntent) want('get_live_tag_value', 'get_driver_tags_detail', 'get_active_screen_status');
  if (hasScreenIntent) want('get_active_screen_status', 'list_panels', 'get_dashboard_summary');
  if (hasAlarmIntent) want('get_active_alarms', 'get_alarm_history');
  if (hasDriverIntent) want('get_driver_diagnostics', 'get_driver_tags_detail');
  if (hasTopicIntent) want('get_tag_manager_detail');
  if (hasHistoryIntent) want('query_historian', 'get_precomputed_telemetry_chunk');
  if (hasFddIntent) want('fdd_get_active_faults', 'fdd_diagnose_fault', 'fdd_get_maintenance_schedule');
  if (hasMemoryIntent) want('query_learned_knowledge', 'remember_plant_knowledge', 'learn_tag_alias');
  if (hasSettingsIntent) want('get_system_settings_and_info');
  if (hasOeeIntent) want('get_oee_studio_metrics');
  if (hasBatchIntent) want('get_batch_traceability_detail');

  // Sensible default for open questions ("what is this project", "summarize", "what is on")
  want('get_active_screen_status', 'get_live_tag_value', 'get_driver_tags_detail', 'list_panels', 'get_active_alarms', 'get_dashboard_summary');

  const byName = new Map(AI_TOOL_DEFINITIONS.map(t => [t.name, t]));
  return wanted
    .map(n => byName.get(n))
    .filter((t): t is ToolDefinition => Boolean(t))
    .slice(0, Math.max(0, maxTools));
}

/** Normalizes LLM-supplied fromMs/toMs so hallucinated/stale years anchor to the real system clock unless an older year was explicitly asked for. */
function normalizeReportWindow(rawFrom: unknown, rawTo: unknown, contextText: string): { fromMs: number; toMs: number } {
  const now = Date.now();
  const hasExplicitOldYear = /\b(202[0-5]|19\d\d)\b/.test(contextText || '');
  let toMs = Number(rawTo);
  let fromMs = Number(rawFrom);
  if (!isFinite(toMs) || toMs <= 0) toMs = now;
  if (!isFinite(fromMs) || fromMs <= 0 || fromMs >= toMs) fromMs = toMs - 86400000;
  if (!hasExplicitOldYear && (toMs < now - 30 * 86400000 || toMs > now + 86400000)) {
    const spanMs = Math.max(3600000, Math.min(90 * 86400000, toMs - fromMs));
    toMs = now;
    fromMs = now - spanMs;
  }
  return { fromMs, toMs };
}

export async function executeAiTool(name: string, args: Record<string, unknown>, userQuery?: string): Promise<string> {
  const ctx = resolveAiToolsContext();

  try {
    switch (name) {
      case 'fdd_get_active_faults': {
        const severityFilter = args.severityFilter ? String(args.severityFilter).toUpperCase() : 'ALL';
        const fddState = getFddState();
        const active = fddState.activeFaults.filter(f => severityFilter === 'ALL' || f.severity === severityFilter);

        if (active.length === 0) {
          return JSON.stringify({
            status: 'NORMAL',
            message: 'No active FDD faults detected in the system.',
            activeFaultCount: 0,
            plantHealthIndex: fddState.kpis.avgHealthIndex,
            wasteRatePerHour: 0
          });
        }

        return JSON.stringify({
          status: 'FAULTS_ACTIVE',
          activeFaultCount: active.length,
          totalFinancialWastePerHour: `$${fddState.kpis.totalCostPerHour}/hr`,
          totalEnergyWasteKw: `${fddState.kpis.totalEnergyWasteKw} kW`,
          plantHealthIndex: `${fddState.kpis.avgHealthIndex}%`,
          activeFaults: active.map(f => ({
            faultId: f.faultId,
            asset: f.assetName,
            severity: f.severity,
            rule: f.ruleName,
            durationMinutes: Math.floor(f.durationSeconds / 60),
            financialWasteRate: `$${f.costPerHour}/hr`,
            triggerValues: f.triggerValues
          }))
        });
      }

      case 'fdd_diagnose_fault': {
        const target = String(args.faultIdOrAssetName || '').toLowerCase();
        const fddState = getFddState();
        const fault = fddState.activeFaults.find(f => 
          f.faultId.toLowerCase() === target ||
          f.assetName.toLowerCase().includes(target) ||
          f.category.toLowerCase().includes(target)
        ) || fddState.activeFaults[0];

        if (!fault) {
          return JSON.stringify({
            message: `No active fault found matching "${target}". All assets in optimal state.`
          });
        }

        const rca = await runFddRootCauseAnalysis(fault);
        return JSON.stringify({
          faultId: fault.faultId,
          assetName: fault.assetName,
          severity: fault.severity,
          ruleTriggered: fault.ruleName,
          durationMinutes: Math.floor(fault.durationSeconds / 60),
          financialWasteRate: `$${fault.costPerHour}/hr`,
          rootCauseAnalysis: {
            probableCauses: rca.probableCauses,
            immediateCorrectiveActions: rca.immediateActions,
            preventiveRecommendations: rca.preventiveRecommendations,
            estimatedCostAvoidance: `$${rca.estimatedCostAvoidance}`
          }
        });
      }

      case 'fdd_get_maintenance_schedule': {
        const statusFilter = args.statusFilter ? String(args.statusFilter).toUpperCase() : 'ALL';
        const fddState = getFddState();
        const orders = fddState.workOrders.filter(w => statusFilter === 'ALL' || w.status === statusFilter);

        return JSON.stringify({
          totalOrders: orders.length,
          workOrders: orders.map(o => ({
            orderId: o.orderId,
            asset: o.assetName,
            title: o.title,
            priority: o.priority,
            status: o.status,
            dueDate: o.dueIso.split('T')[0],
            assignedTo: o.assignedTechnician,
            checklistItems: o.checklist.length,
            completedItems: o.checklist.filter(c => c.completed).length
          }))
        });
      }

      case 'fdd_create_work_order': {
        const assetName = String(args.assetName);
        const title = String(args.title);
        const priority = (args.priority ? String(args.priority).toUpperCase() : 'HIGH') as any;
        const dueDays = typeof args.dueDaysFromNow === 'number' ? args.dueDaysFromNow : 3;
        const assignedTechnician = args.assignedTechnician ? String(args.assignedTechnician) : 'Senior Maintenance Engineer';

        const nowMs = Date.now();
        const dueMs = nowMs + dueDays * 24 * 60 * 60 * 1000;
        const newOrder = {
          orderId: `wo_${nowMs}`,
          assetId: `asset_${assetName.toLowerCase().replace(/\s+/g, '_')}`,
          assetName,
          title,
          description: `AI-Generated Predictive Work Order based on Condition-Based Monitoring (CBM) degradation trajectory.`,
          priority,
          status: 'SCHEDULED' as const,
          createdIso: new Date(nowMs).toISOString(),
          dueIso: new Date(dueMs).toISOString(),
          assignedTechnician,
          estimatedDowntimeMinutes: 45,
          checklist: [
            { id: 'chk_1', label: 'Lockout/Tagout (LOTO) and safety isolation', completed: false },
            { id: 'chk_2', label: 'Visual inspection of mechanical seals and bearings', completed: false },
            { id: 'chk_3', label: 'Perform corrective maintenance per SOP', completed: false },
            { id: 'chk_4', label: 'Verify post-service baseline vibration and thermal readings', completed: false }
          ],
          spareParts: [
            { partNumber: 'SP-99201', name: 'Synthetic Polyurea Grease Cartridge', quantity: 1 }
          ]
        };

        saveFddWorkOrder(newOrder);

        return JSON.stringify({
          success: true,
          message: `Work Order "${title}" successfully scheduled for ${assetName} (Due: ${newOrder.dueIso.split('T')[0]}).`,
          workOrder: newOrder
        });
      }

      case 'fdd_query_insights': {
        const queryText = String(args.query || '');
        const fddState = getFddState();
        const answer = queryFddNaturalLanguage(queryText, fddState);
        return JSON.stringify({
          query: queryText,
          markdownAnswer: answer
        });
      }

      case 'get_driver_tags_detail': {
        const connIdFilter = args.connectionId ? String(args.connectionId) : null;
        const protocolFilter = args.protocol ? String(args.protocol) : null;
        const qualityFilter = args.qualityFilter ? String(args.qualityFilter).toLowerCase() : 'all';

        const driverTags = ctx.appState.driverTags || [];
        const driverConns = ctx.appState.driverConnections || [];
        const connMap = new Map(driverConns.map(c => [c.connectionId, c]));

        const results = driverTags
          .filter(t => !connIdFilter || t.connectionId === connIdFilter)
          .filter(t => !protocolFilter || t.protocol === protocolFilter)
          .map(tag => {
            const conn = connMap.get(tag.connectionId);
            const liveReading = ctx.latestValues[tag.tagId] || ctx.latestValues[tag.tagName];
            const isStale = liveReading?.timestampMs ? ((Date.now() - liveReading.timestampMs) / 1000 > 10) : false;
            const isBad = liveReading?.quality === 'bad' || isStale;
            const quality = isBad ? 'bad' : (liveReading?.val !== undefined ? 'good' : 'unknown');

            // Format address
            const addressDisplay = formatDriverTagAddress(tag);

            return {
              tagId: tag.tagId,
              tagName: tag.tagName,
              protocol: tag.protocol,
              driverName: conn?.connectionName || 'Unknown Driver',
              address: addressDisplay,
              dataType: tag.dataType,
              liveValue: liveReading?.val !== undefined ? liveReading.val : 'No Data',
              quality,
              lastUpdated: liveReading?.time || 'Never'
            };
          })
          .filter(t => {
            if (qualityFilter === 'good') return t.quality === 'good';
            if (qualityFilter === 'bad') return t.quality === 'bad' || t.quality === 'unknown';
            return true;
          });

        if (results.length === 0) {
          return `No driver tags found matching the criteria (Total registered: ${driverTags.length}).`;
        }

        const tableRows = results.map(t => {
          const valDisplay = typeof t.liveValue === 'number' ? (Number.isInteger(t.liveValue) ? t.liveValue : Number(t.liveValue.toFixed(4))) : t.liveValue;
          const qualityBadge = t.quality === 'good' ? 'Good' : (t.quality === 'bad' ? 'Bad' : 'No Data');
          return `| **${t.tagName}** | **${valDisplay}** | ${t.driverName} (${t.protocol}) | ${t.address} | ${qualityBadge} | ${t.lastUpdated} |`;
        }).join('\n');

        return `Found **${results.length}** driver tags:

| Tag Name | Live Value | Driver | Address | Quality | Last Updated |
|:---|:---|:---|:---|:---|:---|
${tableRows}`;
      }

      case 'get_driver_diagnostics': {
        const drivers = ctx.appState.driverConnections || [];
        const driverTags = ctx.appState.driverTags || [];

        if (drivers.length === 0) {
          return 'No industrial communication drivers configured in this project.';
        }

        const rows = drivers.map(d => {
          const tagsForDriver = driverTags.filter(t => t.connectionId === d.connectionId);
          const goodCount = tagsForDriver.filter(t => {
            const v = ctx.latestValues[t.tagId] || ctx.latestValues[t.tagName];
            return v && v.val !== undefined && v.quality !== 'bad';
          }).length;
          const statusBadge = d.connected ? 'Connected' : 'Disconnected';
          const endpoint = d.endpointUrl || (d.host ? `${d.host}:${d.port || 502}` : d.portPath || 'N/A');

          return `| **${d.connectionName}** | ${d.protocol} | ${statusBadge} | \`${endpoint}\` | ${tagsForDriver.length} (${goodCount} Good, ${tagsForDriver.length - goodCount} Bad) |`;
        }).join('\n');

        return `### Driver Diagnostics (${drivers.filter(d => d.connected).length}/${drivers.length} Connected):

| Driver Name | Protocol | Status | Host / Endpoint | Tags (Good / Bad) |
|:---|:---|:---|:---|:---|
${rows}`;
      }

      case 'get_tag_manager_detail': {
        const filterStr = args.filterTopic ? String(args.filterTopic).toLowerCase() : '';
        const scan = scanAppTopics(ctx.appState);

        const filtered = scan.topics
          .filter(t => !filterStr || t.topic.toLowerCase().includes(filterStr))
          .map(t => {
            const usage = t.direction === 'both' ? 'Pub & Sub' : (t.direction === 'publish' ? 'Publish' : 'Subscribe');
            return `| \`${t.topic}\` | ${usage} | ${t.widgetsCount} widgets (${t.dashboardsCount} dashboards) |`;
          });

        if (filtered.length === 0) {
          return `No MQTT topics found matching "${filterStr}". Total unique topics: ${scan.totalUniqueTopics}.`;
        }

        return `### MQTT Topic Registry (${scan.totalUniqueTopics} Unique Topics, ${scan.totalTopicReferences} References):

| MQTT Topic Pattern | Direction | Usage Summary |
|:---|:---|:---|
${filtered.slice(0, 30).join('\n')}`;
      }

      case 'get_live_tag_value': {
        const key = String(args.panelIdOrTopic || '').trim();
        if (!key) {
          return JSON.stringify({ error: 'Missing panelIdOrTopic argument' });
        }

        const lk = key.toLowerCase();
        const panel = ctx.appState.panels.find(p =>
          p.panelId === key || p.topic === key || p.panelName?.toLowerCase() === lk);
        const driverTag = ctx.appState.driverTags?.find(t => t.tagId === key || t.tagName?.toLowerCase() === lk);
        const customTag = (ctx.appState.customTags || []).find((c: any) =>
          [c.tagName, c.name, c.topic].some((v: any) => v && String(v).toLowerCase() === lk));
        const isKnown = Boolean(panel || driverTag || customTag || ctx.latestValues[key]);

        if (!isKnown) {
          // Distinguish "does not exist" from "exists but no data" so the model can't invent a value
          const tokens = queryTokens(key);
          const similar = [
            ...(ctx.appState.driverTags || []).map(t => t.tagName),
            ...ctx.appState.panels.map(p => p.panelName)
          ].filter(Boolean).filter(n => tokens.some(tok => tok.length >= 3 && n.toLowerCase().includes(tok))).slice(0, 5);
          return `NOT FOUND: "${key}" is not a tag, panel or topic in this project. Do not report a value for it.` +
            (similar.length ? ` Similar names that do exist: ${similar.join(', ')}.` : '');
        }

        let val = ctx.latestValues[key];
        if (!val && panel) val = getPanelLiveVal(panel, ctx);
        if (!val && driverTag) val = getTagLive(driverTag, ctx.latestValues);
        if (!val && customTag) val = ctx.latestValues[(customTag as any).topic];

        const q = getTelemetryQuality(val, panel);
        if (q.quality === 'NO DATA') {
          return `"${key}" exists in this project but has NO DATA yet (no reading received from its driver/topic). Do not guess a value.`;
        }
        const unit = panel?.unit || (driverTag as any)?.unit || '';
        return `**Live Telemetry for "${key}":**
- **Live Value:** \`${val!.val}${unit ? ` ${unit}` : ''}\`
- **Signal Quality:** ${qualityLabel(q)}
- **Last Updated:** ${val!.time || 'N/A'}`;
      }

      case 'list_panels': {
        const dashboardIdFilter = args.dashboardId ? String(args.dashboardId) : null;
        const panels = ctx.appState.panels.filter(p => !dashboardIdFilter || p.dashboardId === dashboardIdFilter);

        if (panels.length === 0) {
          return 'No widgets or panels found.';
        }

        const rows = panels.map(p => {
          const valObj = getPanelLiveVal(p, ctx);
          const valStr = valObj?.val !== undefined && valObj?.val !== null ? `${valObj.val} ${p.unit || ''}`.trim() : '-';
          const src = p.topic || p.driverTagId || p.driverWriteTagId || '-';
          const q = NON_TELEMETRY_PANEL_TYPES.has(String(p.type)) && src === '-' ? '' : qualityLabel(getTelemetryQuality(valObj, p));
          return `| **${p.panelName}** | ${p.type} | ${valStr} | ${q} | \`${src}\` |`;
        }).join('\n');

        return `### Panels / Widgets (${panels.length} Total):

| Panel Name | Widget Type | Live Value | Quality | Source / Topic |
|:---|:---|:---|:---|:---|
${rows}`;
      }

      case 'get_active_screen_status': {
        const targetDashId = args.dashboardId
          ? String(args.dashboardId)
          : (ctx.activeDashboardId || ctx.appState.dashboards.find(d => d.isHome)?.dashboardId || ctx.appState.dashboards[0]?.dashboardId);

        const targetDashboard = ctx.appState.dashboards.find(
          d => d.dashboardId === targetDashId || d.dashboardName.toLowerCase() === String(targetDashId).toLowerCase()
        );

        const panels = ctx.appState.panels.filter(
          p => !targetDashboard || p.dashboardId === targetDashboard.dashboardId
        );

        if (panels.length === 0) {
          return `No widgets or panels found on screen "${targetDashboard?.dashboardName || targetDashId || 'current'}".`;
        }

        const activeOutputs: string[] = [];
        const inactiveOutputs: string[] = [];
        const unknownOutputs: string[] = [];
        const analogSensors: string[] = [];
        const otherControls: string[] = [];

        for (const p of panels) {
          const src = p.topic || p.driverTagId || p.driverWriteTagId || '-';
          if (NON_TELEMETRY_PANEL_TYPES.has(String(p.type)) && src === '-') continue; // decoration, labels, jumps

          const valObj = getPanelLiveVal(p, ctx);
          const rawVal = valObj?.val;
          const valStr = rawVal !== undefined && rawVal !== null ? `${rawVal}${p.unit ? ` ${p.unit}` : ''}` : '-';
          const q = getTelemetryQuality(valObj, p);
          const qStr = qualityLabel(q);

          if (isPanelDigitalOutput(p, rawVal, ctx)) {
            const state = q.quality === 'GOOD' ? getOutputState(p, rawVal) : null;
            if (state === true) {
              activeOutputs.push(`- **${p.panelName}**: \`ON\` (Value: ${valStr} | Source: \`${src}\`)`);
            } else if (state === false) {
              inactiveOutputs.push(`- **${p.panelName}**: \`OFF\` (Value: ${valStr} | Source: \`${src}\`)`);
            } else {
              // No data, bad, stale or unrecognised value: never claim ON or OFF
              const why = q.quality === 'GOOD' ? `unrecognised value "${rawVal}"` : qStr;
              const last = rawVal !== undefined && rawVal !== null && q.quality !== 'NO DATA' ? ` | last value: ${valStr}` : '';
              unknownOutputs.push(`- **${p.panelName}**: \`UNKNOWN\` (${why}${last} | Source: \`${src}\`)`);
            }
          } else if (ANALOG_PANEL_TYPES.has(String(p.type)) || p.unit || (rawVal !== undefined && rawVal !== null && rawVal !== '' && !isNaN(Number(rawVal)))) {
            analogSensors.push(`- **${p.panelName}**: \`${valStr}\` (Quality: ${qStr} | Source: \`${src}\`${valObj?.time ? ` | Updated: ${valObj.time}` : ''})`);
          } else {
            otherControls.push(`- **${p.panelName}**: \`${valStr}\` (Type: ${p.type} | Quality: ${qStr} | Source: \`${src}\`)`);
          }
        }

        const alarmsOnScreen = (ctx.activeAlarms || []).filter(a => panels.some(p => p.panelId === a.panelId));

        return `### Real-Time Screen Status: "${targetDashboard?.dashboardName || 'Active Screen'}"
- **Dashboard ID:** \`${targetDashboard?.dashboardId || targetDashId || 'default'}\`
- **Total Panels on Screen:** ${panels.length}
- **Active Alarms on Screen:** ${alarmsOnScreen.length}${alarmsOnScreen.length > 0 ? ` (${alarmsOnScreen.map(a => `${a.panelName}: ${a.message}`).join(', ')})` : ''}

#### 🟢 Active Outputs (Currently ON) [${activeOutputs.length}]:
${activeOutputs.length > 0 ? activeOutputs.join('\n') : '_None confirmed ON_'}

#### ⚪ Inactive Outputs (Currently OFF) [${inactiveOutputs.length}]:
${inactiveOutputs.length > 0 ? inactiveOutputs.join('\n') : '_None_'}
${unknownOutputs.length > 0 ? `\n#### ❓ Outputs With Unknown State [${unknownOutputs.length}] (no live/valid data — do NOT report these as ON or OFF):\n${unknownOutputs.join('\n')}\n` : ''}
#### 📊 Analog Sensors & Process Telemetry [${analogSensors.length}]:
${analogSensors.length > 0 ? analogSensors.join('\n') : '_No analog sensors configured on this screen_'}
${otherControls.length > 0 ? `\n#### 🎛️ Other Elements & Displays:\n${otherControls.join('\n')}` : ''}`;
      }

      case 'query_historian': {
        const penTopic = String(args.penTopic || '').trim();
        if (!penTopic) {
          return JSON.stringify({ error: 'Missing penTopic argument' });
        }

        const now = Date.now();
        const startMs = args.startIso ? new Date(String(args.startIso)).getTime() : now - (60 * 60 * 1000);
        const endMs = args.endIso ? new Date(String(args.endIso)).getTime() : now;
        const limit = typeof args.limit === 'number' ? Math.min(args.limit, 500) : 100;

        const points = await queryHistoricalRange(penTopic, startMs, endMs, limit);
        const spanDays = Math.round((endMs - startMs) / (24 * 3600 * 1000));
        const isArchiveTier = spanDays > 30;
        const storageTier = spanDays > 90 ? '1day_rollup' : (isArchiveTier ? 'compressed_archive_chunk' : 'hot_raw');

        const numericVals = points.map(p => p.v).filter(v => typeof v === 'number' && isFinite(v));
        const minVal = numericVals.length > 0 ? Math.min(...numericVals) : null;
        const maxVal = numericVals.length > 0 ? Math.max(...numericVals) : null;
        const avgVal = numericVals.length > 0 ? Math.round((numericVals.reduce((a, b) => a + b, 0) / numericVals.length) * 100) / 100 : null;

        return JSON.stringify({
          penTopic,
          startMs,
          endMs,
          timeSpanDays: spanDays,
          storageTier,
          storageDescription: isArchiveTier ? `Decompressed from ${storageTier.toUpperCase()}` : 'Hot Raw Circular Buffer',
          returnedPoints: points.length,
          statsSummary: numericVals.length > 0 ? { min: minVal, max: maxVal, avg: avgVal } : null,
          points: points.slice(0, 100).map(p => ({ time: new Date(p.t).toISOString(), value: p.v }))
        });
      }

      case 'get_active_alarms': {
        if (ctx.activeAlarms.length === 0) {
          return '**No Active Alarms.** All process parameters and thresholds are operating normally.';
        }

        const alarmRows = ctx.activeAlarms.map(a => 
          `| **${a.panelName}** | **[${a.zone}]** | \`${a.value} ${a.unit || ''}\` (Threshold: ${a.threshold}) | ${a.message} | ${a.timestamp} |`
        ).join('\n');

        return `### Active Alarms (${ctx.activeAlarms.length} Active):

| Equipment / Panel | Zone | Value / Limit | Alarm Message | Triggered Time |
|:---|:---|:---|:---|:---|
${alarmRows}`;
      }

      case 'get_alarm_history': {
        const category = args.category ? String(args.category) : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : 20;
        const dashboardId = args.dashboardId ? String(args.dashboardId) : undefined;

        const history = getAlarmHistory(dashboardId, category as any).slice(0, limit);
        if (history.length === 0) {
          return 'No alarm history records found in log.';
        }

        const rows = history.map(h => {
          const statusText = (h.status as string).includes('RESOLVED') ? 'Resolved' : 'Active';
          const timeStr = h.triggerTime ? new Date(h.triggerTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'N/A';
          return `| **${h.panelName}** | **[${h.category}]** | \`${h.triggerValue} ${h.unit || ''}\` (Limit: ${h.threshold}) | ${h.message} | ${timeStr} | ${h.duration || '-'} | ${statusText} |`;
        }).join('\n');

        return `### Alarm History Log (${history.length} Records):

| Equipment / Panel | Category | Trigger Value | Message | Time | Duration | Status |
|:---|:---|:---|:---|:---|:---|:---|
${rows}`;
      }

      case 'get_dashboard_summary': {
        const dashboards = ctx.appState.dashboards || [];
        const panels = ctx.appState.panels || [];
        const connections = ctx.appState.connections || [];
        const driverConns = ctx.appState.driverConnections || [];

        const dashList = dashboards.map(d => {
          const count = panels.filter(p => p.dashboardId === d.dashboardId).length;
          return `- **${d.dashboardName}** (\`${d.dashboardId}\`): ${count} widgets`;
        }).join('\n') || '- None';

        const driverList = driverConns.map(dc => 
          `- **${dc.connectionName}** (${dc.protocol}): ${dc.connected ? 'Connected' : 'Disconnected'}`
        ).join('\n') || '- None configured';

        return `### Project Architecture Summary:

**Dashboards (${dashboards.length}):**
${dashList}

**Industrial Communication Drivers (${driverConns.length}):**
${driverList}

**MQTT Brokers (${connections.length}):**
${connections.map(c => `- **${c.connectionName}** (${c.brokerAddress}:${c.port}) [${c.connected ? 'ONLINE' : 'OFFLINE'}]`).join('\n') || '- None configured'}

- **Total Widgets / Panels:** ${panels.length}
- **Total Driver Tags:** ${ctx.appState.driverTags?.length || 0}
- **Active Alarms:** ${ctx.activeAlarms.length}`;
      }

      case 'get_system_settings_and_info': {
        const edition = ctx.appState.productEdition || 'engineering';
        const role = ctx.appState.userRole || 'admin';
        const pinConfigured = !!ctx.appState.editPin;

        return `### System Settings & Runtime Info:
- **Product Edition:** ${edition.toUpperCase()}
- **Active User Role:** ${role.toUpperCase()}
- **Application Theme:** ${ctx.appState.appTheme || 'sky'}
- **Runtime PIN Security:** ${pinConfigured ? `Enabled (${ctx.appState.runtimePinTimeoutMinutes || 2} min timeout)` : 'Disabled'}
- **Total Dashboards:** ${ctx.appState.dashboards.length}
- **Total Panels / Widgets:** ${ctx.appState.panels.length}
- **Communication Drivers:** ${ctx.appState.driverConnections?.length || 0}
- **Registered Driver Tags:** ${ctx.appState.driverTags?.length || 0}`;
      }

      case 'generate_industrial_image': {
        const rawPrompt = String(args.prompt || '').trim();
        if (!rawPrompt) {
          return JSON.stringify({ error: 'Missing prompt argument' });
        }

        const style = String(args.style || 'schematic');
        const aspectRatio = String(args.aspectRatio || '16:9');
        let width = 1280;
        let height = 720;

        if (aspectRatio === '1:1') {
          width = 1024;
          height = 1024;
        } else if (aspectRatio === '4:3') {
          width = 1024;
          height = 768;
        } else if (aspectRatio === '16:9') {
          width = 1280;
          height = 720;
        }

        let enhancedPrompt = rawPrompt;
        if (style === 'blueprint') {
          enhancedPrompt += ', technical industrial blueprint, CAD schematic, engineering white line on blue background, high precision';
        } else if (style === 'schematic') {
          enhancedPrompt += ', clean SCADA P&ID schematic diagram, industrial instrumentation, vector layout, technical process flow';
        } else if (style === '3d_render') {
          enhancedPrompt += ', 3D photorealistic industrial rendering, modern manufacturing plant, octane render, 8k';
        } else if (style === 'realistic_photo') {
          enhancedPrompt += ', professional industrial photography, factory floor equipment, crisp lighting';
        }

        const seed = Math.floor(Math.random() * 1000000);
        const encoded = encodeURIComponent(enhancedPrompt);
        const imageUrl = `https://image.pollinations.ai/prompt/${encoded}?width=${width}&height=${height}&seed=${seed}&nologo=true`;

        return JSON.stringify({
          success: true,
          prompt: rawPrompt,
          enhancedPrompt,
          style,
          imageUrl,
          markdown: `![${rawPrompt}](${imageUrl})`,
          instructions: 'Display the image to the user using the markdown image syntax.'
        });
      }

      case 'suggest_report_additions': {
        const reqId = String(args.requestId || `req_${Date.now()}`);
        const suggestions = (args.suggestions as any[]) || [];
        const title = String(args.title || 'Industrial Report');
        const { fromMs, toMs } = normalizeReportWindow(args.fromMs, args.toMs, `${userQuery || ''} ${title}`);
        
        let requestedTags = (args.requestedTags as string[]) || [];
        if (requestedTags.length === 0 && currentContext?.appState) {
          const histTags = currentContext.appState.historianTags?.map(t => t.id) || [];
          const panelTags = currentContext.appState.panels?.map(p => p.panelId) || [];
          requestedTags = histTags.length > 0 ? histTags : panelTags.slice(0, 10);
        }

        const resolution = String(args.resolution || '1hour');
        const includeAlarms = Boolean(args.includeAlarms);
        const includeFdd = Boolean(args.includeFdd);

        const payload = {
          __reportSuggestion: true,
          requestId: reqId,
          title,
          fromMs,
          toMs,
          requestedTags,
          resolution,
          includeAlarms,
          includeFdd,
          suggestions: (suggestions.length > 0 ? suggestions : [
            { id: 1, title: 'Energy & Peak Demand Analysis', description: 'Evaluates peak demand spikes and active load distribution.' },
            { id: 2, title: 'Alarm Rate & Incident Correlation', description: 'Correlates parameter spikes with historical alarm trigger timestamps.' },
            { id: 3, title: 'Statistical Deviation & 90th Percentile', description: 'Calculates standard deviation, min/max bounds, and p90 performance indices.' }
          ]).slice(0, 3),
          instructions: 'The suggestion cards have been displayed to the user. Wait for them to select suggestions in the chat. Do NOT generate the report yet.'
        };

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tasc_report_suggestion', { detail: payload }));
        }

        return JSON.stringify(payload);
      }

      case 'generate_report': {
        const reqId = String(args.requestId || `job_${Date.now()}`);
        const title = String(args.title || 'Industrial Report');
        const { fromMs, toMs } = normalizeReportWindow(args.fromMs, args.toMs, `${userQuery || ''} ${title}`);
        
        let tags = (args.tags as string[]) || [];
        if (tags.length === 0 && currentContext?.appState) {
          const histTags = currentContext.appState.historianTags?.map(t => t.id) || [];
          const panelTags = currentContext.appState.panels?.map(p => p.panelId) || [];
          tags = histTags.length > 0 ? histTags : panelTags.slice(0, 10);
        }

        const resolution = String(args.resolution || '1hour');
        const includeAlarms = Boolean(args.includeAlarms ?? true);
        const includeFdd = Boolean(args.includeFdd ?? false);
        const selectedSuggestionIds = (args.selectedSuggestionIds as number[]) || [];
        const aiSummary = String(args.aiSummary || 'AI Automated Telemetry Analysis Report');
        const aiResults = String(args.aiResults || 'All monitored plant parameters operated within expected statistical limits over the reporting timeframe.');

        const payload = {
          __generateReport: true,
          requestId: reqId,
          title,
          fromMs,
          toMs,
          tags,
          resolution,
          includeAlarms,
          includeFdd,
          selectedSuggestionIds,
          aiSummary,
          aiResults,
          instructions: 'The report is being generated. A download link will appear in the chat momentarily.'
        };

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tasc_report_generate', { detail: payload }));
        }

        return JSON.stringify(payload);
      }

      case 'remember_plant_knowledge': {
        const category = (String(args.category || 'general').toLowerCase()) as any;
        const topic = String(args.topic || 'Plant Note');
        const note = String(args.note || '');
        const tagsLinked = (args.tagsLinked as string[]) || [];

        if (!note) {
          return JSON.stringify({ error: 'Note text cannot be empty.' });
        }

        const saved = await savePlantKnowledgeNote({
          category,
          topic,
          note,
          tagsLinked,
          author: 'AI Copilot'
        });

        return JSON.stringify({
          success: true,
          message: `Plant knowledge note "${topic}" permanently recorded in local memory.`,
          record: saved
        });
      }

      case 'learn_tag_alias': {
        const alias = String(args.alias || '').trim();
        const tagId = String(args.tagId || '').trim();
        const tagName = String(args.tagName || tagId).trim();
        const notes = args.notes ? String(args.notes) : undefined;

        if (!alias || !tagId) {
          return JSON.stringify({ error: 'Alias and tagId are required.' });
        }

        const saved = await saveLearnedAlias({
          alias,
          tagId,
          tagName,
          source: 'operator_chat',
          confidence: 1.0,
          notes
        });

        const validation = validateTagAlias(saved, ctx.appState);

        return JSON.stringify({
          success: true,
          message: `Learned tag alias: "${alias}" ➔ ${tagName} (${tagId}).`,
          status: validation.status,
          record: saved
        });
      }

      case 'query_learned_knowledge': {
        const categoryFilter = args.category ? String(args.category).toLowerCase() : null;
        const searchQuery = args.searchQuery ? String(args.searchQuery).toLowerCase() : (userQuery || '').toLowerCase();

        let ragCitations: any[] = [];
        try {
          const { pythonBridge } = await import('../services/ai/pythonBridgeClient');
          if (searchQuery) {
            const hits = await pythonBridge.queryRag(searchQuery, 3);
            if (hits && hits.length > 0) {
              // The store always returns its nearest docs; drop the ones that aren't actually related
              const RAG_MIN_SCORE = 0.35;
              ragCitations = hits.filter(h => typeof h.score !== 'number' || h.score >= RAG_MIN_SCORE).map(h => ({
                score: h.score,
                title: h.title,
                category: h.category || 'sop',
                content: h.parentContext || h.childContent || '',
                source: h.source || 'local_rag'
              }));
            }
          }
        } catch { /* python daemon offline */ }

        const [notes, aliases] = await Promise.all([
          getAllPlantKnowledgeNotes(),
          getAllLearnedAliases()
        ]);

        // Rank by word overlap instead of requiring the whole question as one exact substring
        const STOP = new Set(['the', 'and', 'for', 'what', 'whats', 'how', 'are', 'is', 'of', 'to', 'in', 'on', 'my', 'me', 'do', 'does', 'can', 'you', 'tell', 'about', 'with', 'this', 'that', 'show', 'give', 'please']);
        const qWords = queryTokens(searchQuery).filter(w => !STOP.has(w));
        const scoreText = (text: string) => (qWords.length ? relevance(text, qWords) : 1);

        const filteredNotes = notes
          .filter(n => !categoryFilter || n.category === categoryFilter)
          .map(n => ({ n, s: scoreText(`${n.topic} ${n.note}`) }))
          .filter(x => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map(x => x.n);

        const filteredAliases = aliases
          .map(a => ({ a, s: scoreText(`${a.alias} ${a.tagName}`) }))
          .filter(x => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .map(x => x.a);

        return JSON.stringify({
          notesCount: filteredNotes.length,
          notes: filteredNotes.slice(0, 10),
          aliasesCount: filteredAliases.length,
          aliases: filteredAliases.slice(0, 10),
          sopCitationsCount: ragCitations.length,
          sopCitations: ragCitations
        });
      }

      case 'get_precomputed_telemetry_chunk': {
        const tagId = String(args.tagId || '');
        const dateStr = args.date ? String(args.date) : new Date().toISOString().slice(0, 10);
        const chunkKey = `chunk_${tagId}_1d_${dateStr}`;

        const chunk = await getPrecomputedChunk(chunkKey);
        if (!chunk) {
          return JSON.stringify({
            status: 'NOT_FOUND',
            message: `No precomputed telemetry chunk found for tag ${tagId} on ${dateStr}. Please use query_historian for on-demand aggregation.`
          });
        }

        return JSON.stringify({
          status: 'FOUND',
          chunkKey: chunk.chunkKey,
          tagId: chunk.tagId,
          stats: chunk.stats,
          generatedAt: chunk.generatedAt
        });
      }

      case 'get_oee_studio_metrics': {
        const lines = OeePersistence.loadLines();
        const lineId = args.lineId ? String(args.lineId) : OeePersistence.getActiveLineId();
        const line = lines.find(l => l.id === lineId) || lines[0];

        if (!line) {
          return JSON.stringify({ error: 'No production lines found in OEE Studio.' });
        }

        const events = OeePersistence.loadEvents(line.id);
        const tags = line.tags || {};
        const rawTotal = tags.totalCountTag && ctx.latestValues[tags.totalCountTag] !== undefined
          ? Number(ctx.latestValues[tags.totalCountTag]?.val || 0)
          : 0;
        const rawReject = tags.rejectCountTag && ctx.latestValues[tags.rejectCountTag] !== undefined
          ? Number(ctx.latestValues[tags.rejectCountTag]?.val || 0)
          : 0;

        const plannedShiftSec = line.plannedShiftHours * 3600;
        const unplannedDowntimeSec = events.filter(e => !e.isPlanned).reduce((s, e) => s + e.durationSec, 0);
        const microStopsSec = events.filter(e => e.state === 'IDLE_MICRO_STOP').reduce((s, e) => s + e.durationSec, 0);

        const metrics = OeeCalculationEngine.calculateOee(
          line,
          plannedShiftSec,
          unplannedDowntimeSec,
          line.plannedDowntimeSec,
          microStopsSec,
          rawTotal,
          rawReject
        );

        const pareto = OeeCalculationEngine.getParetoLosses(events);
        const sixBigLosses = OeeCalculationEngine.calculateSixBigLosses(events, metrics, line.idealCycleTimeSec);

        return JSON.stringify({
          lineName: line.name,
          lineCode: line.code,
          department: line.department,
          idealCycleTimeSec: line.idealCycleTimeSec,
          targetOeePct: line.targetOeePct,
          activeShift: 'Shift A',
          metrics: {
            oeePct: metrics.oeePct,
            availabilityPct: metrics.availabilityPct,
            performancePct: metrics.performancePct,
            qualityPct: metrics.qualityPct,
            totalProduced: metrics.totalCount,
            goodCount: metrics.goodCount,
            rejectCount: metrics.rejectCount,
            scrapRatePct: metrics.scrapRatePct,
            actualRunRatePpm: metrics.actualRunRatePpm,
            targetRunRatePpm: metrics.targetRunRatePpm,
            unplannedDowntimeMinutes: Math.round(unplannedDowntimeSec / 60),
            operatingHours: Number((metrics.operatingTimeSec / 3600).toFixed(2))
          },
          topLosses: pareto.slice(0, 5),
          sixBigLossesSummary: {
            unplannedBreakdownsMin: Math.round(sixBigLosses.unplannedBreakdownsSec / 60),
            setupAdjustmentsMin: Math.round(sixBigLosses.setupAndAdjustmentsSec / 60),
            smallStopsMin: Math.round(sixBigLosses.smallStopsAndIdlingSec / 60),
            reducedSpeedLossMin: Math.round(sixBigLosses.reducedSpeedLossSec / 60),
            productionRejectsCount: sixBigLosses.productionRejectsCount,
            totalLostHours: sixBigLosses.totalLostHours
          }
        });
      }

      case 'get_batch_traceability_detail': {
        const batches = TraceabilityService.loadBatches();
        const batchId = args.batchId ? String(args.batchId) : TraceabilityService.getActiveBatchId();
        const batch = batches.find(b => b.id === batchId || b.batchNumber === batchId) || batches[0];

        if (args.recallQuery) {
          const mode = (String(args.recallMode || 'FORWARD').toUpperCase()) as 'FORWARD' | 'BACKWARD';
          const forwardResults = mode === 'FORWARD'
            ? TraceabilityService.forwardRecall(String(args.recallQuery))
            : [];
          const backwardResult = mode === 'BACKWARD'
            ? TraceabilityService.backwardRecall(String(args.recallQuery))
            : null;

          return JSON.stringify({
            recallMode: mode,
            query: args.recallQuery,
            forwardMatchesCount: forwardResults.length,
            forwardResults,
            backwardResult
          });
        }

        if (!batch) {
          return JSON.stringify({ error: 'No batch records found in Traceability Studio.' });
        }

        return JSON.stringify({
          batchNumber: batch.batchNumber,
          workOrderNumber: batch.workOrderNumber,
          recipeName: batch.recipeName,
          recipeVersion: batch.recipeVersion,
          lineName: batch.lineName,
          status: batch.status,
          targetQuantity: batch.targetQuantity,
          actualQuantity: batch.actualQuantity,
          scrapQuantity: batch.scrapQuantity,
          yieldPercentage: batch.yieldPercentage,
          unit: batch.unit,
          leadOperator: batch.leadOperator,
          supervisorName: batch.supervisorName,
          rawMaterialsCount: batch.rawMaterials.length,
          rawMaterials: batch.rawMaterials.map(r => ({
            materialName: r.materialName,
            lotNumber: r.lotNumber,
            supplierName: r.supplierName,
            quantityUsed: r.quantityUsed,
            grade: r.qualityGrade,
            passedInspection: r.passedInspection
          })),
          parametersCount: batch.parameters.length,
          parameters: batch.parameters.map(p => ({
            name: p.name,
            currentValue: p.currentValue,
            unit: p.unit,
            setpoint: p.setpoint,
            limits: `${p.minLimit} - ${p.maxLimit}`,
            oosViolationCount: p.oosViolationCount
          })),
          auditTrailCount: batch.auditTrail.length,
          finishedSerialsCount: batch.finishedSerials.length
        });
      }

      case 'generate_3d_asset': {
        if (userQuery && !THREE_D_INTENT_RE.test(userQuery)) {
          return JSON.stringify({
            status: 'REJECTED',
            error: "3D Asset Generation was not requested by the user. Answer the user's question directly without calling generate_3d_asset."
          });
        }

        const built = Ai3dAssetService.buildAssetFromToolArgs(args as Record<string, any>, userQuery || '');
        if (!built.ok || !built.asset) {
          // Nothing is saved: report the failure so the model retries or tells the user
          return JSON.stringify({ success: false, status: 'NOT_CREATED', error: built.error, warnings: built.warnings.slice(0, 8) });
        }
        const asset = built.asset;
        Ai3dAssetService.saveAsset(asset);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('tasc_3d_asset_generated', { detail: asset }));
        }

        // Model's explicit flag wins; otherwise "add it to 3D" / "put it in the scene" (but not "add to the 3D … library")
        const wantsScene = args.addToScene === true || (args.addToScene === undefined &&
          /\b(add|put|place|insert)\b.{0,30}\b(scene|3d view)\b|\badd (it )?(in|to|into) (the )?3\s?d\b(?!\s*scada\s*studio\s*(equipment\s*)?library)/i.test(userQuery || ''));
        const sceneStatus = wantsScene ? Ai3dAssetService.queueSceneAdd(asset.id) : 'not_requested';
        const d = asset.dimensions;

        return JSON.stringify({
          success: true,
          status: 'READY_IN_LIBRARY',
          assetId: asset.id,
          assetName: asset.name,
          builtFrom: built.base ? `built-in model "${built.base.name}"` : `${asset.components.length} custom parts`,
          dimensions: `${d.width} m (W) × ${d.height} m (H) × ${d.depth} m (D)`,
          telemetryHooks: asset.telemetryHooks.map(h => `${h.displayName} [${h.channelType}]`),
          scene: sceneStatus === 'added' ? 'Placed in the open 3D scene (save the scene to keep it).'
            : sceneStatus === 'queued' ? 'Will be placed in the 3D scene when 3D SCADA Studio is opened.'
            : 'Not added to a scene (library only).',
          warnings: built.warnings.slice(0, 6),
          message: `"${asset.name}" is in the 3D SCADA Studio equipment library under "AI Generated Assets".`
        });
      }

      case 'create_hmi_screen': {
        if (userQuery && !SCREEN_BUILD_INTENT_RE.test(userQuery)) {
          return JSON.stringify({
            status: 'REJECTED',
            error: 'The user did not ask to build a screen. Answer the question directly without calling create_hmi_screen.'
          });
        }
        if (!ctx.actions?.updateAppState) {
          return JSON.stringify({ success: false, error: 'Screen building is not available from this chat window. Open the full AI Assistant and try again.' });
        }

        // Thinking models sometimes repeat a tool call in the same turn: same request → same result
        const signature = JSON.stringify([args.title, args.tags, args.target, args.includeTrends, ctx.activeDashboardId]);
        const recent = recentScreenBuilds.get(signature);
        if (recent && Date.now() - recent.at < 120000) {
          return JSON.stringify({ ...JSON.parse(recent.result), note: 'Already done a moment ago; nothing new was added.' });
        }

        const result = planHmiScreen(ctx.appState, {
          title: String(args.title || '').trim(),
          tags: normalizeScreenTagArgs(args.tags),
          query: userQuery || '',
          target: args.target === 'current_screen' ? 'current_screen' : 'new_screen',
          currentDashboardId: ctx.activeDashboardId,
          includeTrends: args.includeTrends !== false
        });
        if (!result.ok) {
          return JSON.stringify({ success: false, error: result.error, availableTags: result.availableTags });
        }

        ctx.actions.updateAppState(prev => applyHmiScreenPlan(prev, result.plan!));
        // Keep the tool context current so a second call in the same turn sees this screen
        ctx.appState = applyHmiScreenPlan(ctx.appState, result.plan!);
        const openScreen = args.openScreen !== false;
        if (openScreen && ctx.actions.openDashboard) ctx.actions.openDashboard(result.plan!.dashboard.dashboardId);

        const p = result.plan!;
        // Count data widgets only; header/section captions would make "4 widgets" for 3 tags
        const dataWidgets = p.panels.filter(x => x.type !== 'static_text').length;
        const resultJson = JSON.stringify({
          success: true,
          screen: p.dashboard.dashboardName,
          createdNewScreen: p.isNewDashboard,
          widgetsAdded: dataWidgets,
          widgets: p.summary,
          notFound: p.notFound.length ? p.notFound : undefined,
          message: `${p.isNewDashboard ? 'Created screen' : 'Added to screen'} "${p.dashboard.dashboardName}": ${dataWidgets} widget${dataWidgets === 1 ? '' : 's'} bound to real project tags (${p.summary.join('; ')}).` +
            (p.isNewDashboard ? ' It is now the active screen; open it from the screen selector.' : '')
        });
        recentScreenBuilds.set(signature, { at: Date.now(), result: resultJson });
        return resultJson;
      }

      default:
        return JSON.stringify({ error: `Unknown tool name: ${name}` });

    }
  } catch (err: any) {
    return JSON.stringify({ error: `Tool execution failed: ${err.message}` });
  }
}
