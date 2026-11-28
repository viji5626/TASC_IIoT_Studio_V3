/**
 * HMI screen builder shared by the AI chat tool (`create_hmi_screen`) and the
 * AI Screen Builder modal.
 *
 * The language model only chooses WHICH tags to show (by name). Everything else
 * — tag resolution, widget choice, ranges, colours and the non-overlapping layout —
 * is decided here deterministically, so small local models produce the same clean
 * screen as large ones and can never bind a widget to a tag that doesn't exist.
 */
import type { AppState, Dashboard, Panel, DriverTag, TrendPen } from '../../types';
import { PanelType } from '../../types';
import { EditionManager } from '../../utils/EditionManager';
import { generateUniqueId } from '../../utils/idGenerator';

export type ScreenWidgetKind = 'switch' | 'lamp' | 'button' | 'gauge' | 'value' | 'slider' | 'trend';

export interface ScreenTagRequest {
  tag: string;
  label?: string;
  widget?: ScreenWidgetKind | 'auto';
}

export interface HmiScreenPlanRequest {
  title: string;
  tags: ScreenTagRequest[];
  /** Original user request; used to pick tags when none are named. */
  query?: string;
  target?: 'new_screen' | 'current_screen';
  currentDashboardId?: string;
  includeTrends?: boolean;
  /** Upper bound on tag widgets (default 24). */
  maxTags?: number;
  /** Optional grouping (smart faceplate): every panel gets this groupId. */
  groupId?: string;
  /** Skip the header/section labels (used when dropping a faceplate onto an existing screen). */
  compact?: boolean;
}

export interface HmiScreenPlan {
  dashboard: Dashboard;
  isNewDashboard: boolean;
  panels: Panel[];
  /** One line per widget, e.g. "Pump 1 Run → switch". */
  summary: string[];
  notFound: string[];
}

export interface HmiScreenPlanResult {
  ok: boolean;
  plan?: HmiScreenPlan;
  error?: string;
  availableTags?: string[];
}

// ─── Layout constants (canvas pixels) ───────────────────────────────────────
const LAYOUT_WIDTH = 1240;
const MARGIN = 30;
const GAP = 20;
const SIZE: Record<ScreenWidgetKind, { w: number; h: number }> = {
  switch: { w: 180, h: 110 },
  button: { w: 160, h: 90 },
  lamp: { w: 160, h: 100 },
  slider: { w: 300, h: 110 },
  gauge: { w: 220, h: 200 },
  value: { w: 220, h: 100 },
  trend: { w: LAYOUT_WIDTH - MARGIN * 2, h: 280 }
};
const PEN_COLORS = ['#38bdf8', '#f59e0b', '#22c55e', '#a855f7', '#ef4444', '#14b8a6'];

const STOPWORDS = new Set([
  'create', 'make', 'build', 'generate', 'design', 'add', 'setup', 'set', 'up', 'draw', 'new', 'screen', 'screens', 'dashboard',
  'dashboards', 'hmi', 'page', 'pages', 'mimic', 'faceplate', 'widget', 'widgets', 'for', 'the', 'a', 'an', 'and', 'with', 'of',
  'to', 'on', 'in', 'my', 'me', 'please', 'show', 'all', 'tags', 'tag', 'that', 'this', 'it', 'which', 'display', 'monitor', 'control'
]);

const tokens = (s: string) => (s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !STOPWORDS.has(w));
const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Projects store both 'read-write' (the type) and 'read_write' (older data / importers). */
export const isWritableAccess = (access: unknown): boolean =>
  ['write', 'read-write', 'read_write', 'readwrite', 'rw', 'w'].includes(String(access || '').toLowerCase());
const isWritable = (t: DriverTag) => isWritableAccess(t.accessType || (t as any).access);
const isNumeric = (t: DriverTag) => ['int16', 'int32', 'uint16', 'uint32', 'float', 'double', 'int', 'number'].includes(String(t.dataType).toLowerCase());
const isBool = (t: DriverTag) => ['boolean', 'bool', 'bit'].includes(String(t.dataType).toLowerCase());

// ─── Tag resolution ─────────────────────────────────────────────────────────

/** Accepts ["Tag A", {tag:"Tag B", widget:"gauge"}] or a comma string. */
export function normalizeScreenTagArgs(raw: unknown): ScreenTagRequest[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const out: ScreenTagRequest[] = [];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) out.push({ tag: item.trim() });
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const tag = String(o.tag ?? o.tagName ?? o.name ?? o.topic ?? '').trim();
      if (!tag) continue;
      const widget = String(o.widget ?? o.type ?? 'auto').toLowerCase();
      out.push({
        tag,
        label: o.label ? String(o.label) : undefined,
        widget: (['switch', 'lamp', 'button', 'gauge', 'value', 'slider', 'trend', 'auto'].includes(widget)
          ? widget : widget === 'led' ? 'lamp' : widget === 'text' ? 'value' : 'auto') as ScreenTagRequest['widget']
      });
    }
  }
  return out;
}

function findDriverTag(
  ref: string,
  tags: DriverTag[],
  connections?: Array<{ connectionId: string; connectionName?: string }>,
  preferredContext?: string
): DriverTag | undefined {
  const trimmed = ref.trim();
  const r = trimmed.toLowerCase();
  const n = norm(trimmed);

  // 1. Direct exact match on tagId
  const byId = tags.find(t => t.tagId === trimmed);
  if (byId) return byId;

  // 2. Build connection map if available
  const connMap = new Map((connections || []).map(c => [c.connectionId, (c.connectionName || '').toLowerCase()]));

  // 3. Check for qualified references: "ConnectionName.TagName", "ConnectionName:TagName", "ConnectionName/TagName"
  const delimIdx = trimmed.search(/[.:/]/);
  if (delimIdx > 0) {
    const prefix = trimmed.slice(0, delimIdx).trim().toLowerCase();
    const suffix = trimmed.slice(delimIdx + 1).trim().toLowerCase();
    const suffixNorm = norm(suffix);

    const qualified = tags.find(t => {
      const connName = connMap.get(t.connectionId) || '';
      const connMatches = t.connectionId.toLowerCase() === prefix || connName === prefix || (connName.length >= 3 && (connName.includes(prefix) || prefix.includes(connName)));
      if (!connMatches) return false;
      return t.tagName?.toLowerCase() === suffix || (suffixNorm && norm(t.tagName) === suffixNorm);
    });
    if (qualified) return qualified;
  }

  // 4. Candidates matching the tag name
  const candidates = tags.filter(t => t.tagName?.toLowerCase() === r || (n && norm(t.tagName) === n));
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    // Disambiguate using preferredContext (e.g. req.title or req.query)
    if (preferredContext) {
      const ctxLower = preferredContext.toLowerCase();
      const match = candidates.find(t => {
        const connName = connMap.get(t.connectionId) || '';
        return (connName && ctxLower.includes(connName)) || (t.connectionId && ctxLower.includes(t.connectionId.toLowerCase()));
      });
      if (match) return match;
    }
    return candidates[0];
  }

  return undefined;
}

/** Tags whose name/description matches the request, best first. */
export function suggestTagsForQuery(appState: AppState, text: string, max = 24): DriverTag[] {
  const all = (appState.driverTags || []).filter(t => t.enabled !== false);
  const toks = tokens(text);
  const wantsAll = /\ball\s+(the\s+)?(driver\s+)?tags\b/i.test(text);
  if (wantsAll || !toks.length) return wantsAll ? all.slice(0, max) : [];
  const conns = new Map((appState.driverConnections || []).map(c => [c.connectionId, c.connectionName || '']));
  return all
    .map(t => {
      const hay = `${t.tagName} ${t.description || ''} ${t.category || ''} ${conns.get(t.connectionId) || ''}`.toLowerCase();
      let s = 0;
      for (const tok of toks) if (hay.includes(tok)) s += tok.length >= 4 ? 2 : 1;
      return { t, s };
    })
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, max)
    .map(x => x.t);
}

// ─── Widget choice & ranges ─────────────────────────────────────────────────

export function chooseWidget(t: DriverTag): ScreenWidgetKind {
  const name = `${t.tagName} ${t.description || ''}`.toLowerCase();
  if (isBool(t)) {
    if (!isWritable(t)) return 'lamp';
    return /\b(start|stop|reset|ack|acknowledge|trigger|push|pulse|jog)\b/.test(name) ? 'button' : 'switch';
  }
  if (isNumeric(t)) {
    if (isWritable(t) && /(\bsp\b|_sp\b|setpoint|set\s?point|target|\bref\b|_ref\b|limit|preset)/.test(name)) return 'slider';
    if (t.unit || ['float', 'double'].includes(String(t.dataType)) || t.scaling?.enabled) return 'gauge';
    return 'value';
  }
  return 'value';
}

/** Sensible engineering range: tag scaling first, then the unit. */
export function rangeFor(t: Pick<DriverTag, 'unit' | 'scaling' | 'tagName' | 'dataType'>): { min: number; max: number } {
  if (t.scaling?.enabled && Number.isFinite(t.scaling.engMin) && Number.isFinite(t.scaling.engMax) && t.scaling.engMax > t.scaling.engMin) {
    return { min: t.scaling.engMin, max: t.scaling.engMax };
  }
  const u = String(t.unit || '').toLowerCase().replace(/\s/g, '');
  const n = String(t.tagName || '').toLowerCase();
  if (/°c|degc|^c$|celsius/.test(u)) return /freez|cold|chill/.test(n) ? { min: -40, max: 50 } : { min: 0, max: 100 };
  if (/°f|degf|fahrenheit/.test(u)) return { min: 0, max: 212 };
  if (u === '%' || /pct|percent/.test(u)) return { min: 0, max: 100 };
  if (/^bar/.test(u)) return { min: 0, max: 10 };
  if (/psi/.test(u)) return { min: 0, max: 150 };
  if (/kpa/.test(u)) return { min: 0, max: 1000 };
  if (/rpm/.test(u)) return { min: 0, max: 3000 };
  if (/^hz/.test(u)) return { min: 0, max: 60 };
  if (/^(a|amp|amps)$/.test(u)) return { min: 0, max: 100 };
  if (/^(v|volt|volts)$/.test(u)) return { min: 0, max: 480 };
  if (/^kw$/.test(u)) return { min: 0, max: 500 };
  if (/lux/.test(u)) return { min: 0, max: 1000 };
  if (/ppm/.test(u)) return { min: 0, max: 5000 };
  if (/m3\/h|m³\/h/.test(u)) return { min: 0, max: 500 };
  if (/l\/min|lpm/.test(u)) return { min: 0, max: 200 };
  if (String(t.dataType) === 'int16') return { min: 0, max: 1000 };
  return { min: 0, max: 100 };
}

// ─── Planning ───────────────────────────────────────────────────────────────

interface Item {
  kind: ScreenWidgetKind;
  label: string;
  tag?: DriverTag;
  topic?: string;
}

function uniqueScreenName(title: string, dashboards: Dashboard[]): string {
  const base = title.trim() || 'AI Generated Screen';
  const taken = new Set(dashboards.map(d => d.dashboardName.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) if (!taken.has(`${base} (${i})`.toLowerCase())) return `${base} (${i})`;
  return `${base} ${Date.now()}`;
}

/** Builds the screen without touching app state. Apply it with applyHmiScreenPlan(). */
export function planHmiScreen(appState: AppState, req: HmiScreenPlanRequest): HmiScreenPlanResult {
  const driverTags = appState.driverTags || [];
  const maxTags = Math.max(1, Math.min(60, req.maxTags ?? 24));
  const edition = EditionManager.fromState(appState);
  const notFound: string[] = [];
  const items: Item[] = [];
  const seen = new Set<string>();

  // 1. Resolve the tags the model named (or pick them from the request)
  let requests = req.tags || [];
  if (!requests.length) {
    // The user's own words decide; the screen title only helps when they match nothing
    let picked = suggestTagsForQuery(appState, req.query || '', maxTags);
    if (!picked.length) picked = suggestTagsForQuery(appState, req.title, maxTags);
    requests = picked.map(t => ({ tag: t.tagName }));
    if (!requests.length) {
      return {
        ok: false,
        error: driverTags.length
          ? 'No project tags match this request. Call create_hmi_screen again with "tags" chosen from the available tag names.'
          : 'This project has no driver tags yet. Add tags in Driver Tag Manager first.',
        availableTags: driverTags.slice(0, 40).map(t => t.tagName)
      };
    }
  }

  const preferredContext = `${req.title || ''} ${req.query || ''}`.trim();
  for (const r of requests.slice(0, maxTags)) {
    const tag = findDriverTag(r.tag, driverTags, appState.driverConnections, preferredContext);
    const key = tag ? `tag:${tag.tagId}` : `ref:${r.tag.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (tag) {
      let kind = !r.widget || r.widget === 'auto' ? chooseWidget(tag) : r.widget;
      // Never put a write widget on a read-only tag
      if (!isWritable(tag) && (kind === 'switch' || kind === 'button' || kind === 'slider')) kind = isBool(tag) ? 'lamp' : 'gauge';
      if (isBool(tag) && (kind === 'gauge' || kind === 'slider')) kind = isWritable(tag) ? 'switch' : 'lamp';
      items.push({ kind, label: r.label || tag.tagName, tag });
    } else if (r.tag.includes('/')) {
      // MQTT topic: value display unless the model asked for a specific widget
      const kind = r.widget && r.widget !== 'auto' ? r.widget : 'value';
      items.push({ kind, label: r.label || r.tag.split('/').pop() || r.tag, topic: r.tag.trim() });
    } else {
      notFound.push(r.tag);
    }
  }

  if (!items.length) {
    return {
      ok: false,
      error: `None of the requested tags exist in this project: ${notFound.join(', ')}. Use exact names from the available tags.`,
      availableTags: driverTags.slice(0, 40).map(t => t.tagName)
    };
  }

  // 2. Target screen
  const target = req.target === 'current_screen' ? 'current_screen' : 'new_screen';
  let dashboard: Dashboard | undefined;
  let isNewDashboard = false;
  if (target === 'current_screen') {
    dashboard = appState.dashboards.find(d => d.dashboardId === req.currentDashboardId)
      || appState.dashboards.find(d => d.isHome) || appState.dashboards[0];
  }
  if (!dashboard) {
    const check = edition.CanCreateScreen(appState);
    if (!check.allowed) return { ok: false, error: check.reason || 'Creating screens is not allowed in this edition.' };
    isNewDashboard = true;
    dashboard = {
      dashboardId: generateUniqueId('dash'),
      dashboardName: uniqueScreenName(req.title, appState.dashboards),
      connectionId: (appState.connections && appState.connections[0]?.connectionId)
        || (appState.driverConnections && appState.driverConnections[0]?.connectionId)
        || 'conn_demo',
      icon: 'fa-display',
      themeColor: '#0ea5e9',
      legacyLayout: false
    };
  }

  // 2b. Adding to an existing screen: skip tags it already shows with the same widget type,
  //     so a repeated request (or a model calling the tool twice) doesn't duplicate widgets
  const existingOnTarget = isNewDashboard ? [] : appState.panels.filter(p => p.dashboardId === dashboard!.dashboardId);
  if (existingOnTarget.length) {
    const kindType: Record<ScreenWidgetKind, string> = {
      switch: PanelType.SWITCH, button: PanelType.BUTTON, slider: PanelType.SLIDER, lamp: PanelType.LED,
      gauge: PanelType.GAUGE, value: PanelType.TEXT_OUTPUT, trend: PanelType.LINE_GRAPH
    };
    const shown = (it: Item) => existingOnTarget.some(p => {
      if (it.kind === 'trend' || p.type === PanelType.LINE_GRAPH) return false;
      const sameSource = it.tag ? (p.driverTagId === it.tag.tagId || p.driverWriteTagId === it.tag.tagId) : (it.topic && p.topic === it.topic);
      return sameSource && p.type === kindType[it.kind];
    });
    for (let i = items.length - 1; i >= 0; i--) if (shown(items[i])) items.splice(i, 1);
    if (!items.length) {
      return { ok: false, error: `Everything requested is already on "${dashboard.dashboardName}"; nothing was added.` };
    }
  }

  // 3. Trends: one multi-pen chart per 4 numeric tags
  const numericItems = items.filter(i => i.tag && isNumeric(i.tag) && i.kind !== 'trend');
  const explicitTrends = items.filter(i => i.kind === 'trend');
  const trendGroups: Item[][] = [];
  const trendSource = [...explicitTrends, ...(req.includeTrends !== false ? numericItems : [])];
  const trendSeen = new Set<string>();
  const uniqueTrend = trendSource.filter(i => {
    const k = i.tag?.tagId || i.topic || i.label;
    if (trendSeen.has(k)) return false;
    trendSeen.add(k);
    return true;
  }).slice(0, 8);
  for (let i = 0; i < uniqueTrend.length; i += 4) trendGroups.push(uniqueTrend.slice(i, i + 4));

  // 4. Layout: header, then sections in a fixed order, packed left→right
  const existing = appState.panels.filter(p => p.dashboardId === dashboard!.dashboardId);
  let y = isNewDashboard || !existing.length ? 20 : Math.max(...existing.map(p => (p.y ?? 0) + (p.h ?? 120))) + 30;
  const connectionId = dashboard.connectionId;
  const panels: Panel[] = [];
  const summary: string[] = [];
  const groupId = req.groupId;
  // Community edition counts every label against its 10-widget limit: spend them on data instead
  req = { ...req, compact: req.compact || edition.IsCommunity() };

  const base = (name: string, type: string, x: number, yy: number, w: number, h: number): Panel => ({
    panelId: generateUniqueId('panel'),
    dashboardId: dashboard!.dashboardId,
    connectionId,
    panelName: name,
    type,
    topic: '',
    x, y: yy, w, h,
    ...(groupId ? { groupId } : {})
  });

  const label = (text: string, size: number, h: number) => {
    const p = base(text, PanelType.STATIC_TEXT, MARGIN, y, LAYOUT_WIDTH - MARGIN * 2, h);
    Object.assign(p, {
      staticText: text, fontSize: size, textColor: size > 18 ? '#f1f5f9' : '#94a3b8', bgColor: 'transparent',
      textAlign: 'left', borderWidth: 0, enableStaleTimeout: false
    });
    panels.push(p);
    y += h + 8;
  };

  // Section labels only on a new screen; appending to an existing one stays compact
  const showSections = !req.compact && isNewDashboard;
  if (!req.compact) label(isNewDashboard ? dashboard.dashboardName : req.title || 'AI Generated Widgets', isNewDashboard ? 22 : 15, isNewDashboard ? 44 : 26);

  const bindTag = (p: Panel, it: Item, writable: boolean) => {
    if (it.tag) {
      p.dataSourceMode = 'driver';
      p.driverTagId = it.tag.tagId;
      if (writable && isWritable(it.tag)) p.driverWriteTagId = it.tag.tagId;
      if (it.tag.unit) p.unit = it.tag.unit;
    } else if (it.topic) {
      p.dataSourceMode = 'mqtt';
      p.topic = it.topic;
    }
    p.enableStaleTimeout = true;
    p.showOfflineBadge = true;
  };

  const sections: Array<{ title: string; kinds: ScreenWidgetKind[] }> = [
    { title: 'Controls', kinds: ['switch', 'button', 'slider'] },
    { title: 'Status', kinds: ['lamp'] },
    { title: 'Measurements', kinds: ['gauge', 'value'] }
  ];

  for (const section of sections) {
    const list = items.filter(i => section.kinds.includes(i.kind));
    if (!list.length) continue;
    if (showSections) label(section.title.toUpperCase(), 13, 22);
    let x = MARGIN;
    let rowH = 0;
    for (const it of list) {
      const { w, h } = SIZE[it.kind];
      if (x + w > LAYOUT_WIDTH - MARGIN) { x = MARGIN; y += rowH + GAP; rowH = 0; }
      const nameLc = it.label.toLowerCase();
      const isFault = /fault|trip|alarm|fail|error|emergency|e-?stop/.test(nameLc);
      let p: Panel;
      switch (it.kind) {
        case 'switch':
          p = base(it.label, PanelType.SWITCH, x, y, w, h);
          Object.assign(p, { payloadOn: '1', payloadOff: '0', payloadOnText: 'ON', payloadOffText: 'OFF', firstColor: '#22c55e', secondColor: '#475569' });
          bindTag(p, it, true);
          break;
        case 'button':
          p = base(it.label, PanelType.BUTTON, x, y, w, h);
          Object.assign(p, { buttonAction: 'momentary', buttonText: it.label, payloadOn: '1', payloadOff: '0', buttonPayload: '1', firstColor: /stop|reset/.test(nameLc) ? '#ef4444' : '#0ea5e9' });
          bindTag(p, it, true);
          break;
        case 'slider': {
          const r = it.tag ? rangeFor(it.tag) : { min: 0, max: 100 };
          p = base(it.label, PanelType.SLIDER, x, y, w, h);
          Object.assign(p, { payloadMin: r.min, payloadMax: r.max, sliderStep: r.max - r.min > 100 ? 1 : 0.5, firstColor: '#38bdf8', confirmPublish: true });
          bindTag(p, it, true);
          break;
        }
        case 'lamp':
          p = base(it.label, PanelType.LED, x, y, w, h);
          Object.assign(p, {
            payloadOn: '1',
            payloadOff: '0',
            payloadOnText: isFault ? 'ACTIVE' : 'ON',
            payloadOffText: isFault ? 'NORMAL' : 'OFF',
            firstColor: isFault ? '#ef4444' : '#22c55e',
            secondColor: '#475569',
            flashOn: isFault,
            iconOn: isFault ? 'fa-triangle-exclamation' : 'fa-lightbulb',
            iconOff: isFault ? 'fa-triangle-exclamation' : 'fa-lightbulb',
            rotateOn: false
          });
          bindTag(p, it, false);
          break;
        case 'gauge': {
          const r = it.tag ? rangeFor(it.tag) : { min: 0, max: 100 };
          p = base(it.label, PanelType.GAUGE, x, y, w, h);
          Object.assign(p, {
            payloadMin: r.min, payloadMax: r.max,
            decimalPrecision: it.tag && ['float', 'double'].includes(String(it.tag.dataType)) ? 1 : 0,
            firstColor: '#0ea5e9', secondColor: '#22c55e'
          });
          bindTag(p, it, false);
          break;
        }
        default:
          p = base(it.label, PanelType.TEXT_OUTPUT, x, y, w, h);
          Object.assign(p, {
            decimalPrecision: it.tag && ['float', 'double'].includes(String(it.tag.dataType)) ? 2 : 0,
            firstColor: '#e2e8f0', digitalDisplay: Boolean(it.tag && isNumeric(it.tag))
          });
          bindTag(p, it, false);
      }
      panels.push(p);
      summary.push(`${it.label} → ${it.kind}`);
      x += w + GAP;
      rowH = Math.max(rowH, h);
    }
    y += rowH + GAP + 6;
  }

  if (trendGroups.length) {
    if (showSections) label('TRENDS', 13, 22);
    for (const group of trendGroups) {
      const { w, h } = SIZE.trend;
      const p = base(group.length === 1 ? `${group[0].label} Trend` : `Trend: ${group.map(g => g.label).join(', ')}`.slice(0, 80), PanelType.LINE_GRAPH, MARGIN, y, w, h);
      const pens: TrendPen[] = group.map((g, i) => {
        const r = g.tag ? rangeFor(g.tag) : { min: 0, max: 100 };
        return {
          id: generateUniqueId('pen'), name: g.label, topic: g.topic || '', driverTagId: g.tag?.tagId,
          color: PEN_COLORS[i % PEN_COLORS.length], thickness: 2, unit: g.tag?.unit, min: r.min, max: r.max
        } as TrendPen;
      });
      Object.assign(p, {
        pens, graphType: 'line', showGrid: true, autoScaleY: group.length > 1, showMonitoringTable: true,
        penColor: PEN_COLORS[0], enableStaleTimeout: false
      });
      // First pen also drives the panel's own binding for single-source renderers
      bindTag(p, group[0], false);
      p.enableStaleTimeout = false;
      panels.push(p);
      summary.push(`${group.map(g => g.label).join(', ')} → trend`);
      y += h + GAP;
    }
  }

  // 5. Edition limits (Community: max widgets; Client: read-only)
  const check = edition.CanCreateWidget(appState, panels.length);
  if (!check.allowed) return { ok: false, error: check.reason || 'Adding widgets is not allowed in this edition.' };

  return { ok: true, plan: { dashboard, isNewDashboard, panels, summary, notFound } };
}

/** Pure state update for a plan (safe to pass to setAppState(prev => ...)). */
export function applyHmiScreenPlan(prev: AppState, plan: HmiScreenPlan): AppState {
  const hasDash = prev.dashboards.some(d => d.dashboardId === plan.dashboard.dashboardId);
  return {
    ...prev,
    dashboards: plan.isNewDashboard && !hasDash ? [...prev.dashboards, plan.dashboard] : prev.dashboards,
    panels: [...prev.panels, ...plan.panels]
  };
}
