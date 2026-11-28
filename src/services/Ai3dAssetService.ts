import * as THREE from 'three';
import { Object3DManager } from '../3d/objects/Object3DManager';
import { PrimitiveFactory } from '../3d/objects/PrimitiveFactory';
import { MaterialManager } from '../3d/core/MaterialManager';
import { ASSET_CATALOG_3D, AssetCatalogItem3D } from '../3d/assets/AssetRegistry';

export interface Ai3dMaterialSpec {
  color: string;
  metalness?: number;
  roughness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  wireframe?: boolean;
  opacity?: number;
  transparent?: boolean;
}

export type Ai3dPrimitiveType = 
  | 'box' 
  | 'cylinder' 
  | 'sphere' 
  | 'cone' 
  | 'flanged_nozzle' 
  | 'agitator_blade' 
  | 'cooling_fin_array' 
  | 'hopper' 
  | 'motor_housing' 
  | 'gauge_dial' 
  | 'pipe_run' 
  | 'skid_base';

export interface Ai3dComponentPrimitive {
  id: string;
  name: string;
  type: Ai3dPrimitiveType;
  position: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number }; // degrees
  scale?: { x: number; y: number; z: number };
  dimensions: {
    width?: number;
    height?: number;
    depth?: number;
    radius?: number;
    radiusTop?: number;
    radiusBottom?: number;
    radialSegments?: number;
  };
  material: Ai3dMaterialSpec;
  animationHook?: 'spin_shaft' | 'level_indicator' | 'thermal_glow' | 'status_beacon' | 'vibration';
}

export interface Ai3dTelemetryHook {
  slotName: string;
  displayName: string;
  channelType: 'speed_rpm' | 'level_pct' | 'temperature_c' | 'pressure_bar' | 'status_alarm' | 'count_total';
  defaultTag?: string;
  description: string;
}

export interface Ai3dAssetDefinition {
  id: string;
  name: string;
  sector: string;
  category: string;
  description: string;
  version: string;
  createdAt: number;
  dimensions: { width: number; height: number; depth: number };
  components: Ai3dComponentPrimitive[];
  telemetryHooks: Ai3dTelemetryHook[];
  icon: string;
  tags: string[];
  author: 'AI Copilot' | 'Custom Engineer';
  /** Built-in library model this asset is based on (e.g. 'generators.diesel_genset'). */
  baseAssetId?: string;
  /** Uniform scale applied to the base model so it matches `dimensions`. */
  baseScale?: number;
}

const STORAGE_KEY_AI_ASSETS = 'tasc_ai_3d_assets_v1';
const STORAGE_KEY_PENDING_SCENE_ADDS = 'tasc_ai_3d_pending_scene_adds_v1';

const PRIMITIVE_TYPES: Ai3dPrimitiveType[] = [
  'box', 'cylinder', 'sphere', 'cone', 'flanged_nozzle', 'agitator_blade', 'cooling_fin_array',
  'hopper', 'motor_housing', 'gauge_dial', 'pipe_run', 'skid_base'
];
const PRIMITIVE_ALIASES: Record<string, Ai3dPrimitiveType> = {
  cube: 'box', block: 'box', rectangle: 'box', cuboid: 'box', panel: 'box', plate: 'box', frame: 'box', base: 'skid_base', skid: 'skid_base',
  tube: 'cylinder', pipe: 'pipe_run', shaft: 'cylinder', drum: 'cylinder', tank: 'cylinder', column: 'cylinder', stack: 'cylinder', disc: 'cylinder', disk: 'cylinder',
  ball: 'sphere', dome: 'sphere', motor: 'motor_housing', nozzle: 'flanged_nozzle', flange: 'flanged_nozzle', funnel: 'hopper',
  impeller: 'agitator_blade', agitator: 'agitator_blade', blade: 'agitator_blade', fan: 'agitator_blade',
  fins: 'cooling_fin_array', radiator: 'cooling_fin_array', heatsink: 'cooling_fin_array', gauge: 'gauge_dial', dial: 'gauge_dial'
};

/** Words that say nothing about which equipment is wanted. */
const MATCH_STOPWORDS = new Set([
  'make', 'create', 'generate', 'build', 'design', 'model', 'models', 'add', 'it', 'to', 'the', 'and', 'in', 'into', 'of', 'for', 'with',
  'a', 'an', 'my', 'me', 'please', '3d', 'scada', 'studio', 'equipment', 'library', 'asset', 'assets', 'scene', 'view', 'new', 'custom',
  'industrial', 'process', 'unit', 'system', 'ai', 'one', 'also', 'then', 'show', 'draw', 'render', 'object', 'item', 'thing'
]);

function matchTokens(text: string): string[] {
  return (text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 2 && !MATCH_STOPWORDS.has(w));
}

const num = (v: any): number | undefined => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

/** Accepts {x,y,z}, [x,y,z] or {width,height,depth}-style vectors. */
function vec3(v: any, dflt: number): { x: number; y: number; z: number } | undefined {
  if (v === undefined || v === null) return undefined;
  if (Array.isArray(v)) return { x: num(v[0]) ?? dflt, y: num(v[1]) ?? dflt, z: num(v[2]) ?? dflt };
  if (typeof v === 'number') return { x: v, y: v, z: v };
  if (typeof v === 'object') return { x: num(v.x) ?? dflt, y: num(v.y) ?? dflt, z: num(v.z) ?? dflt };
  return undefined;
}

export interface NormalizedComponents {
  components: Ai3dComponentPrimitive[];
  warnings: string[];
}

/** Result of turning a free-form AI tool call into a stored asset. */
export interface BuildAiAssetResult {
  ok: boolean;
  asset?: Ai3dAssetDefinition;
  base?: AssetCatalogItem3D;
  warnings: string[];
  error?: string;
}

export const SEED_AI_ASSETS: Ai3dAssetDefinition[] = [
  {
    id: 'ai_asset_extruder_dual_screw',
    name: 'Dual-Screw High-Torque Extruder & Drive Skid',
    sector: 'AI Generated Assets',
    category: 'Polymer Processing',
    description: 'Co-rotating dual screw plasticizing extruder with 4 barrel heating jackets, Siemens drive motor gearbox, and flanged melt discharge die.',
    version: '1.0.0',
    createdAt: Date.now() - 3600000,
    dimensions: { width: 4.8, height: 1.8, depth: 1.2 },
    icon: 'fa-gears',
    tags: ['extruder', 'plastics', 'polymer', 'screw', 'motor', 'heater', 'ai'],
    author: 'AI Copilot',
    telemetryHooks: [
      { slotName: 'motor_speed', displayName: 'Extruder Drive Speed', channelType: 'speed_rpm', defaultTag: 'PLC_Extruder_RPM', description: 'Controls rotational speed of co-rotating drive shafts.' },
      { slotName: 'zone1_temp', displayName: 'Barrel Zone 1 Temp', channelType: 'temperature_c', defaultTag: 'PLC_Extruder_Zone1_Temp', description: 'Thermal monitoring for feed throat zone.' },
      { slotName: 'die_pressure', displayName: 'Melt Die Pressure', channelType: 'pressure_bar', defaultTag: 'PLC_Melt_Pressure_Bar', description: 'High pressure safety transducer at extruder head.' },
      { slotName: 'drive_status', displayName: 'Motor Trip / Run Status', channelType: 'status_alarm', defaultTag: 'PLC_Extruder_Run_Bit', description: 'Green when running, Red on VFD overload trip.' }
    ],
    components: [
      // Skid Base
      {
        id: 'c_skid',
        name: 'Structural Skid Base',
        type: 'skid_base',
        position: { x: 0, y: 0.1, z: 0 },
        dimensions: { width: 4.6, height: 0.2, depth: 1.1 },
        material: { color: '#334155', metalness: 0.8, roughness: 0.3 }
      },
      // Drive Motor
      {
        id: 'c_motor',
        name: 'ABB 75kW Electric Motor',
        type: 'motor_housing',
        position: { x: -1.5, y: 0.6, z: 0 },
        dimensions: { radius: 0.35, height: 0.9 },
        material: { color: '#0284c7', metalness: 0.5, roughness: 0.4 },
        animationHook: 'spin_shaft'
      },
      // Gearbox
      {
        id: 'c_gearbox',
        name: 'Heavy Duty Gearbox',
        type: 'box',
        position: { x: -0.8, y: 0.55, z: 0 },
        dimensions: { width: 0.6, height: 0.7, depth: 0.6 },
        material: { color: '#475569', metalness: 0.7, roughness: 0.3 }
      },
      // Extruder Barrel
      {
        id: 'c_barrel',
        name: 'Nitrided Bimetallic Barrel',
        type: 'cylinder',
        position: { x: 0.7, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.22, height: 2.4 },
        material: { color: '#94a3b8', metalness: 0.9, roughness: 0.2 },
        animationHook: 'thermal_glow'
      },
      // Feed Hopper
      {
        id: 'c_hopper',
        name: 'Stainless Steel Gravity Feed Hopper',
        type: 'hopper',
        position: { x: -0.2, y: 1.2, z: 0 },
        dimensions: { radiusTop: 0.4, radiusBottom: 0.15, height: 0.7 },
        material: { color: '#e2e8f0', metalness: 0.95, roughness: 0.1 }
      },
      // 4 Barrel Heating Jackets
      {
        id: 'c_heat_1',
        name: 'Heater Band Zone 1',
        type: 'cylinder',
        position: { x: 0.1, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.25, height: 0.3 },
        material: { color: '#f59e0b', metalness: 0.6, roughness: 0.4 }
      },
      {
        id: 'c_heat_2',
        name: 'Heater Band Zone 2',
        type: 'cylinder',
        position: { x: 0.6, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.25, height: 0.3 },
        material: { color: '#f59e0b', metalness: 0.6, roughness: 0.4 }
      },
      {
        id: 'c_heat_3',
        name: 'Heater Band Zone 3',
        type: 'cylinder',
        position: { x: 1.1, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.25, height: 0.3 },
        material: { color: '#f59e0b', metalness: 0.6, roughness: 0.4 }
      },
      {
        id: 'c_heat_4',
        name: 'Heater Band Zone 4',
        type: 'cylinder',
        position: { x: 1.6, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.25, height: 0.3 },
        material: { color: '#f59e0b', metalness: 0.6, roughness: 0.4 }
      },
      // Melt Die Head & Flange
      {
        id: 'c_die',
        name: 'Extrusion Profile Die',
        type: 'flanged_nozzle',
        position: { x: 1.95, y: 0.55, z: 0 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.28, height: 0.15 },
        material: { color: '#38bdf8', metalness: 0.9, roughness: 0.2 }
      },
      // Status Indicator Beacon
      {
        id: 'c_beacon',
        name: 'Andon Tower Beacon',
        type: 'cylinder',
        position: { x: -1.7, y: 1.3, z: 0.3 },
        dimensions: { radius: 0.05, height: 0.4 },
        material: { color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 0.8 },
        animationHook: 'status_beacon'
      }
    ]
  },
  {
    id: 'ai_asset_bioreactor_aseptic',
    name: 'Aseptic Stainless Bioreactor & Magnetic Agitator',
    sector: 'AI Generated Assets',
    category: 'Biotech & Pharma',
    description: '316L mirror-finish fermenter vessel with dimple cooling jacket, top-mounted magnetic drive agitator, CIP spray ball, and sterile sampling ports.',
    version: '1.0.0',
    createdAt: Date.now() - 7200000,
    dimensions: { width: 2.2, height: 3.4, depth: 2.2 },
    icon: 'fa-flask-vial',
    tags: ['bioreactor', 'fermenter', 'pharma', 'vessel', 'agitator', 'sterile', 'ai'],
    author: 'AI Copilot',
    telemetryHooks: [
      { slotName: 'vessel_level', displayName: 'Liquid Batch Level', channelType: 'level_pct', defaultTag: 'PLC_Reactor_Level_Pct', description: 'Liquid fill volume in reactor vessel.' },
      { slotName: 'agitator_rpm', displayName: 'Agitator Impeller RPM', channelType: 'speed_rpm', defaultTag: 'PLC_Agitator_Speed', description: 'Magnetic drive impeller rotation speed.' },
      { slotName: 'jacket_temp', displayName: 'Jacket Core Temp', channelType: 'temperature_c', defaultTag: 'PLC_Jacket_Temp_C', description: 'Sterilization and incubation temperature control.' },
      { slotName: 'ph_value', displayName: 'Batch pH Sensor', channelType: 'pressure_bar', defaultTag: 'PLC_Batch_pH_Val', description: 'In-line optical pH electrode.' }
    ],
    components: [
      // 4 Leg Support Skid
      {
        id: 'c_legs',
        name: 'Sanitary Tubular Leg Supports',
        type: 'cylinder',
        position: { x: 0, y: 0.4, z: 0 },
        dimensions: { radius: 0.8, height: 0.8 },
        material: { color: '#64748b', metalness: 0.8, roughness: 0.2 }
      },
      // Main Vessel Cylinder
      {
        id: 'c_vessel_body',
        name: '316L Mirror Finish Vessel Shell',
        type: 'cylinder',
        position: { x: 0, y: 1.6, z: 0 },
        dimensions: { radius: 0.75, height: 1.6 },
        material: { color: '#e2e8f0', metalness: 0.95, roughness: 0.1 },
        animationHook: 'level_indicator'
      },
      // Top Dished Head
      {
        id: 'c_top_head',
        name: 'ASME Flanged Dished Head',
        type: 'sphere',
        position: { x: 0, y: 2.4, z: 0 },
        scale: { x: 0.75, y: 0.35, z: 0.75 },
        dimensions: { radius: 1.0 },
        material: { color: '#cbd5e1', metalness: 0.9, roughness: 0.15 }
      },
      // Dimple Jacket Section
      {
        id: 'c_jacket',
        name: 'Thermal Heat-Exchange Dimple Jacket',
        type: 'cylinder',
        position: { x: 0, y: 1.5, z: 0 },
        dimensions: { radius: 0.82, height: 1.1 },
        material: { color: '#38bdf8', opacity: 0.4, transparent: true, metalness: 0.6, roughness: 0.2 },
        animationHook: 'thermal_glow'
      },
      // Agitator Motor Top
      {
        id: 'c_agitator_motor',
        name: 'Sanitary Magnetic Drive Motor',
        type: 'motor_housing',
        position: { x: 0, y: 2.9, z: 0 },
        dimensions: { radius: 0.22, height: 0.6 },
        material: { color: '#0ea5e9', metalness: 0.7, roughness: 0.3 },
        animationHook: 'spin_shaft'
      },
      // Top Flanged Inlet Ports
      {
        id: 'c_nozzle_top1',
        name: 'CIP Spray Ball Inlet',
        type: 'flanged_nozzle',
        position: { x: 0.4, y: 2.65, z: 0.2 },
        dimensions: { radius: 0.08, height: 0.25 },
        material: { color: '#94a3b8', metalness: 0.9, roughness: 0.2 }
      },
      {
        id: 'c_nozzle_top2',
        name: 'Nutrient Feed Port',
        type: 'flanged_nozzle',
        position: { x: -0.4, y: 2.65, z: -0.2 },
        dimensions: { radius: 0.08, height: 0.25 },
        material: { color: '#94a3b8', metalness: 0.9, roughness: 0.2 }
      },
      // Sight Glass Window
      {
        id: 'c_sight_glass',
        name: 'Borosilicate Sight Glass Port',
        type: 'cylinder',
        position: { x: 0.72, y: 1.6, z: 0.2 },
        rotation: { x: 0, y: 0, z: 90 },
        dimensions: { radius: 0.12, height: 0.1 },
        material: { color: '#67e8f9', opacity: 0.7, transparent: true }
      }
    ]
  }
];

export class Ai3dAssetService {
  /**
   * Loads all saved AI-generated assets from localStorage, initializing seeds if empty.
   */
  public static loadAssets(): Ai3dAssetDefinition[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_AI_ASSETS);
      if (!raw) {
        this.saveAllAssets(SEED_AI_ASSETS);
        return [...SEED_AI_ASSETS];
      }
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...SEED_AI_ASSETS];
    } catch {
      return [...SEED_AI_ASSETS];
    }
  }

  /**
   * Saves all AI assets array into localStorage.
   */
  public static saveAllAssets(assets: Ai3dAssetDefinition[]): void {
    try {
      localStorage.setItem(STORAGE_KEY_AI_ASSETS, JSON.stringify(assets));
    } catch (e) {
      console.error('[Ai3dAssetService] Failed to save AI assets to storage:', e);
    }
  }

  /**
   * Adds or updates a single AI asset.
   */
  public static saveAsset(asset: Ai3dAssetDefinition): void {
    const assets = this.loadAssets();
    const idx = assets.findIndex(a => a.id === asset.id);
    if (idx >= 0) {
      assets[idx] = asset;
    } else {
      assets.unshift(asset);
    }
    this.saveAllAssets(assets);

    // Immediately compile and register with 3D Object Manager
    const mesh = this.compileThreeMesh(asset);
    Object3DManager.registerCustomModel(asset.id, mesh);

    // Notify UI
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tasc_ai_3d_assets_updated', { detail: { assetId: asset.id } }));
    }
  }

  /**
   * Deletes an AI-generated asset.
   */
  public static getAsset(id: string): Ai3dAssetDefinition | undefined {
    return this.loadAssets().find(a => a.id === id);
  }

  public static deleteAsset(id: string): void {
    const assets = this.loadAssets().filter(a => a.id !== id);
    this.saveAllAssets(assets);
    Object3DManager.unregisterCustomModel(id);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tasc_ai_3d_assets_updated', { detail: { deletedId: id } }));
    }
  }

  /**
   * Initializes and pre-compiles all AI 3D meshes into Three.js Object3DManager.
   */
  public static initializeRegistry(): void {
    const assets = this.loadAssets();
    assets.forEach(asset => {
      try {
        const mesh = this.compileThreeMesh(asset);
        Object3DManager.registerCustomModel(asset.id, mesh);
      } catch (err) {
        console.warn(`[Ai3dAssetService] Failed to pre-compile mesh for ${asset.id}:`, err);
      }
    });
  }

  // ─── Built-in library matching ──────────────────────────────────────────────

  /** Parametric library models that PrimitiveFactory can build. */
  public static getBuiltInCatalog(): AssetCatalogItem3D[] {
    return ASSET_CATALOG_3D.filter(a => a.assetType === 'parametric');
  }

  /**
   * Best built-in model for a request such as "make a generator in 3D", or null.
   * Scores whole-tag matches highest so "generator" picks a generator, not a motor.
   */
  public static matchBuiltInAsset(text: string): { item: AssetCatalogItem3D; score: number } | null {
    const normText = (text || '').toLowerCase().trim();
    const tokens = Array.from(new Set(matchTokens(text).map(t => (t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t))));
    if (!tokens.length && !normText) return null;
    let best: { item: AssetCatalogItem3D; score: number } | null = null;
    for (const item of this.getBuiltInCatalog()) {
      const tags = item.tags.map(t => t.toLowerCase()).filter(t => t !== '3d');
      const name = `${item.name} ${item.category} ${item.subcategory || ''}`.toLowerCase();
      let score = 0;
      // Multi-word exact tag match (e.g. "gas turbine", "cooling water")
      for (const tag of tags) {
        if (tag.includes(' ') && normText.includes(tag)) {
          score += 6;
        }
      }
      for (const tok of tokens) {
        if (tags.includes(tok)) score += 3;
        else if (tok.length >= 4 && tags.some(t => t.includes(tok) || (t.length >= 4 && tok.includes(t)))) score += 2;
        else if (tok.length >= 4 && name.includes(tok)) score += 1;
      }
      if (score > (best?.score ?? 0)) best = { item, score };
    }
    return best && best.score >= 3 ? best : null;
  }

  // ─── Normalising free-form AI geometry ──────────────────────────────────────

  /**
   * Turns whatever shape of JSON a model produced into valid primitives.
   * Accepts sizes inside `dimensions`, at the part's top level, as `size: [w,h,d]`,
   * `diameter`/`length`, positions as arrays, and type synonyms. Fixes unit mistakes
   * (parts given in mm/cm) by rescaling to the declared overall size.
   */
  public static normalizeComponents(
    rawComps: any[],
    overall: { width: number; height: number; depth: number }
  ): NormalizedComponents & { sizedCount: number } {
    const warnings: string[] = [];
    const palette = ['#334155', '#2563eb', '#64748b', '#eab308', '#0f766e', '#94a3b8', '#1e293b', '#dc2626'];
    const maxDim = Math.max(overall.width, overall.height, overall.depth);
    let sizedCount = 0;

    const comps: Ai3dComponentPrimitive[] = (Array.isArray(rawComps) ? rawComps : []).slice(0, 60).map((c: any, idx: number) => {
      c = c && typeof c === 'object' ? c : {};
      const name = String(c.name || c.label || `Part ${idx + 1}`);

      // Type
      const rawType = String(c.type || c.shape || c.primitive || 'box').toLowerCase().trim().replace(/[\s-]+/g, '_');
      let type: Ai3dPrimitiveType | undefined = PRIMITIVE_TYPES.includes(rawType as Ai3dPrimitiveType) ? rawType as Ai3dPrimitiveType : PRIMITIVE_ALIASES[rawType];
      if (!type) {
        const alias = Object.keys(PRIMITIVE_ALIASES).find(k => rawType.includes(k));
        type = alias ? PRIMITIVE_ALIASES[alias] : 'box';
        if (!alias) warnings.push(`"${name}": unknown shape "${rawType}", drawn as a box`);
      }

      // Sizes, from wherever the model put them
      const d = { ...(typeof c.dimensions === 'object' && !Array.isArray(c.dimensions) ? c.dimensions : {}) };
      const sizeVec = Array.isArray(c.size) ? c.size : Array.isArray(c.dimensions) ? c.dimensions : null;
      if (sizeVec) { d.width ??= sizeVec[0]; d.height ??= sizeVec[1]; d.depth ??= sizeVec[2]; }
      else if (c.size && typeof c.size === 'object') { d.width ??= c.size.x ?? c.size.width; d.height ??= c.size.y ?? c.size.height; d.depth ??= c.size.z ?? c.size.depth; }
      for (const k of ['width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'diameter', 'length']) d[k] ??= c[k];
      if (d.diameter !== undefined && d.radius === undefined) d.radius = num(d.diameter)! / 2;
      if (d.length !== undefined) {
        if (['cylinder', 'pipe_run', 'cone', 'motor_housing', 'hopper', 'flanged_nozzle'].includes(type)) d.height ??= d.length;
        else d.width ??= d.length;
      }
      const dims: Ai3dComponentPrimitive['dimensions'] = {};
      for (const k of ['width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom'] as const) {
        const v = num(d[k]);
        if (v !== undefined && v > 0) dims[k] = v; // clamped after the unit check below
      }
      const hasSize = Object.keys(dims).length > 0;
      if (hasSize) sizedCount++;
      else warnings.push(`"${name}": no size given, used a default`);

      // Fill what's missing so nothing collapses to a 1 m default cube
      if (['box', 'skid_base'].includes(type) || !hasSize) {
        dims.width ??= dims.radius ? dims.radius * 2 : overall.width * 0.3;
        dims.height ??= dims.radius ? dims.radius * 2 : overall.height * 0.3;
        dims.depth ??= dims.radius ? dims.radius * 2 : overall.depth * 0.3;
      }
      if (['cylinder', 'pipe_run', 'cone', 'sphere', 'motor_housing', 'flanged_nozzle', 'agitator_blade', 'gauge_dial'].includes(type) && dims.radius === undefined) {
        const r = (dims.radiusTop ?? dims.radiusBottom) ?? (dims.width ?? dims.depth ?? overall.width * 0.3) / 2;
        dims.radius = r;
      }

      // Position / rotation / scale
      const position = vec3(c.position ?? c.pos ?? c.location ?? c.offset, 0)
        ?? { x: num(c.x) ?? 0, y: num(c.y) ?? 0, z: num(c.z) ?? 0 };
      let rotation = vec3(c.rotation ?? c.rot, 0);
      if (rotation) {
        const vals = [rotation.x, rotation.y, rotation.z];
        const maxAbs = Math.max(...vals.map(Math.abs));
        // Radians given where degrees are expected (e.g. 1.5708)
        if (maxAbs > 0 && maxAbs <= Math.PI * 2 + 0.01 && vals.some(v => Math.abs(v) > 0 && !Number.isInteger(v))) {
          rotation = { x: THREE.MathUtils.radToDeg(rotation.x), y: THREE.MathUtils.radToDeg(rotation.y), z: THREE.MathUtils.radToDeg(rotation.z) };
        }
      }
      const scale = vec3(c.scale, 1);

      // Material
      const m = typeof c.material === 'object' && c.material ? c.material : {};
      const color = typeof (m.color ?? c.color) === 'string' && String(m.color ?? c.color).trim() ? String(m.color ?? c.color).trim() : palette[idx % palette.length];
      const material: Ai3dMaterialSpec = {
        color,
        metalness: num(m.metalness) ?? 0.6,
        roughness: num(m.roughness) ?? 0.4,
        emissive: typeof m.emissive === 'string' ? m.emissive : undefined,
        emissiveIntensity: num(m.emissiveIntensity),
        opacity: num(m.opacity) ?? 1,
        transparent: Boolean(m.transparent) || (num(m.opacity) ?? 1) < 1
      };

      const hook = c.animationHook;
      return {
        id: String(c.id || `comp_${idx + 1}`),
        name,
        type,
        position,
        rotation,
        scale,
        dimensions: dims,
        material,
        animationHook: ['spin_shaft', 'level_indicator', 'thermal_glow', 'status_beacon', 'vibration'].includes(hook) ? hook : undefined
      };
    });

    // Unit sanity: measure the real (rotated) assembly; if it is several times bigger or
    // smaller than the declared size, the model used mm/cm (or km): rescale to fit.
    if (comps.length && maxDim > 0) {
      const probe = new THREE.Group();
      comps.forEach(c => { const m = this.createPrimitiveMesh(c); if (m) probe.add(m); });
      probe.updateMatrixWorld(true);
      const size = new THREE.Box3().setFromObject(probe).getSize(new THREE.Vector3());
      probe.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
      const actual = Math.max(size.x, size.y, size.z);
      const ratio = actual / maxDim;
      if (Number.isFinite(ratio) && actual > 0 && (ratio > 4 || ratio < 0.25)) {
        const k = maxDim / actual;
        for (const c of comps) {
          c.position = { x: c.position.x * k, y: c.position.y * k, z: c.position.z * k };
          for (const key of Object.keys(c.dimensions) as Array<keyof typeof c.dimensions>) {
            if (typeof c.dimensions[key] === 'number') (c.dimensions as any)[key] = (c.dimensions[key] as number) * k;
          }
        }
        warnings.push(`parts were ${ratio > 1 ? 'too large' : 'too small'} for the stated size (likely wrong units); rescaled to fit`);
      }
    }

    // Final guard: no part larger than 1.5× the whole asset, none vanishingly thin
    const maxPart = (maxDim || 2) * 1.5;
    for (const c of comps) {
      for (const key of Object.keys(c.dimensions) as Array<keyof typeof c.dimensions>) {
        const v = c.dimensions[key];
        if (typeof v === 'number') (c.dimensions as any)[key] = Math.max(0.005, Math.min(v, maxPart));
      }
    }

    return { components: comps, warnings, sizedCount };
  }

  /**
   * Builds (but does not save) an asset from a generate_3d_asset tool call.
   * Uses a built-in library model as the base whenever one matches the request;
   * otherwise requires at least 3 properly sized parts, so a failed generation
   * is reported instead of saved as a few grey boxes.
   */
  public static buildAssetFromToolArgs(args: Record<string, any>, userQuery = ''): BuildAiAssetResult {
    const warnings: string[] = [];
    const assetName = String(args.assetName || args.name || 'Custom 3D Industrial Asset').trim().slice(0, 120);
    const rawDim = (args.dimensions && typeof args.dimensions === 'object') ? args.dimensions : {};
    const reqDims = {
      width: num(rawDim.width ?? rawDim.w ?? rawDim.x),
      height: num(rawDim.height ?? rawDim.h ?? rawDim.y),
      depth: num(rawDim.depth ?? rawDim.d ?? rawDim.z)
    };
    const clampDim = (v: number) => Math.max(0.1, Math.min(50, v));

    // 1. Built-in base model
    let base: AssetCatalogItem3D | undefined;
    const explicitBase = typeof args.baseAssetId === 'string' ? args.baseAssetId.trim() : '';
    const useLibrary = args.useLibraryBase !== false;
    if (explicitBase) {
      base = this.getBuiltInCatalog().find(a => a.id === explicitBase);
      if (!base) warnings.push(`baseAssetId "${explicitBase}" is not a built-in model; matched by name instead`);
    }
    if (!base && useLibrary) {
      base = this.matchBuiltInAsset(`${assetName} ${userQuery}`)?.item;
    }

    let dimensions: { width: number; height: number; depth: number };
    let baseScale: number | undefined;
    if (base) {
      const ratios = (['width', 'height', 'depth'] as const)
        .map(k => {
          const def = k === 'width' ? base!.defaultW : k === 'height' ? base!.defaultH : base!.defaultD;
          return reqDims[k] && def ? reqDims[k]! / def : undefined;
        })
        .filter((r): r is number => r !== undefined && r > 0);
      baseScale = ratios.length ? Math.max(0.25, Math.min(4, ratios.reduce((a, b) => a + b, 0) / ratios.length)) : 1;
      dimensions = {
        width: +(base.defaultW * baseScale).toFixed(2),
        height: +(base.defaultH * baseScale).toFixed(2),
        depth: +(base.defaultD * baseScale).toFixed(2)
      };
    } else {
      dimensions = {
        width: clampDim(reqDims.width ?? 2),
        height: clampDim(reqDims.height ?? 2),
        depth: clampDim(reqDims.depth ?? 2)
      };
    }

    // 2. Geometry: base model (+ optional extra parts), or fully custom parts
    const rawComps = Array.isArray(args.components) ? args.components : [];
    let components: Ai3dComponentPrimitive[] = [];
    if (!base || (args.extendBase === true && rawComps.length)) {
      const norm = this.normalizeComponents(rawComps, dimensions);
      warnings.push(...norm.warnings);
      components = norm.components;
      if (!base && norm.sizedCount < 3) {
        return {
          ok: false,
          warnings,
          error: `Not enough geometry: ${norm.sizedCount} of ${rawComps.length} parts had a size. ` +
            'Send at least 3 parts, each with "type", "position" {x,y,z} in metres and "dimensions" ' +
            '(box: width/height/depth; cylinder/sphere/cone: radius and height). ' +
            'Or describe a standard machine (pump, motor, tank, valve, fan, generator, heat exchanger, conveyor…) so the built-in model is used.'
        };
      }
    }

    // Size the custom asset from its parts when no overall size was given
    if (!base && components.length && (reqDims.width === undefined || reqDims.height === undefined || reqDims.depth === undefined)) {
      const box = new THREE.Box3().setFromObject(this.compileThreeMesh({ components, dimensions } as Ai3dAssetDefinition));
      const size = box.getSize(new THREE.Vector3());
      dimensions = { width: clampDim(+size.x.toFixed(2)), height: clampDim(+size.y.toFixed(2)), depth: clampDim(+size.z.toFixed(2)) };
    }

    const CHANNELS = ['speed_rpm', 'level_pct', 'temperature_c', 'pressure_bar', 'status_alarm', 'count_total'];
    const telemetryHooks: Ai3dTelemetryHook[] = (Array.isArray(args.telemetryHooks) ? args.telemetryHooks : []).slice(0, 12).map((h: any, i: number) => ({
      slotName: String(h?.slotName || `slot_${i + 1}`),
      displayName: String(h?.displayName || h?.name || 'Telemetry Point'),
      channelType: CHANNELS.includes(h?.channelType) ? h.channelType : 'status_alarm',
      defaultTag: h?.defaultTag ? String(h.defaultTag) : undefined,
      description: String(h?.description || '')
    }));
    if (!telemetryHooks.length && base?.animatableParts?.length) {
      telemetryHooks.push({ slotName: 'run_status', displayName: 'Run / Trip Status', channelType: 'status_alarm', description: 'Running state of the equipment.' });
    }

    const category = String(args.category || base?.category || 'Process Equipment').trim();
    const asset: Ai3dAssetDefinition = {
      id: `ai_asset_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
      name: assetName,
      sector: 'AI Generated Assets',
      category,
      description: String(args.description || base?.description || 'AI generated 3D equipment.').trim().slice(0, 600),
      version: '1.0.0',
      createdAt: Date.now(),
      dimensions,
      components,
      telemetryHooks,
      icon: String(args.icon || base?.icon || 'fa-cubes').trim(),
      tags: Array.isArray(args.tags) && args.tags.length ? args.tags.map(String) : [...new Set([...(base?.tags || []), category.toLowerCase(), 'ai-generated'])],
      author: 'AI Copilot',
      baseAssetId: base?.id,
      baseScale
    };
    return { ok: true, asset, base, warnings };
  }

  // ─── Adding to the open 3D scene ────────────────────────────────────────────

  /** True while the 3D SCADA editor is mounted and can place objects immediately. */
  public static sceneEditorMounted = false;

  /** Ask the 3D editor to place an asset; queued until the editor opens if it isn't open. */
  public static queueSceneAdd(assetId: string): 'added' | 'queued' {
    try {
      const list: string[] = JSON.parse(localStorage.getItem(STORAGE_KEY_PENDING_SCENE_ADDS) || '[]');
      if (!list.includes(assetId)) list.push(assetId);
      localStorage.setItem(STORAGE_KEY_PENDING_SCENE_ADDS, JSON.stringify(list.slice(-20)));
    } catch { /* storage unavailable: event below still covers an open editor */ }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tasc_ai_3d_add_to_scene', { detail: { assetId } }));
    }
    return this.sceneEditorMounted ? 'added' : 'queued';
  }

  /** Library card / add-to-scene descriptor for an AI asset. */
  public static toCatalogItem(a: Ai3dAssetDefinition): AssetCatalogItem3D {
    return {
      id: a.id,
      name: a.name,
      sector: 'AI Generated Assets',
      category: a.category,
      tags: a.tags || ['ai', 'custom'],
      assetType: 'parametric',
      description: a.description,
      defaultW: a.dimensions.width,
      defaultH: a.dimensions.height,
      defaultD: a.dimensions.depth,
      animatableParts: (a.telemetryHooks || []).map(h => `${h.displayName} (${h.channelType})`),
      icon: a.icon || 'fa-cubes'
    };
  }

  /** Returns and clears the queued scene additions (called by the 3D editor). */
  public static drainSceneAdds(): Ai3dAssetDefinition[] {
    let ids: string[] = [];
    try {
      ids = JSON.parse(localStorage.getItem(STORAGE_KEY_PENDING_SCENE_ADDS) || '[]');
      localStorage.removeItem(STORAGE_KEY_PENDING_SCENE_ADDS);
    } catch { return []; }
    const assets = this.loadAssets();
    return ids.map(id => assets.find(a => a.id === id)).filter((a): a is Ai3dAssetDefinition => Boolean(a));
  }

  // ─── Mesh compilation ───────────────────────────────────────────────────────

  private static sharedFactory: PrimitiveFactory | null = null;
  private static getFactory(): PrimitiveFactory {
    if (!this.sharedFactory) this.sharedFactory = new PrimitiveFactory(new MaterialManager());
    return this.sharedFactory;
  }

  /**
   * Compiles an Ai3dAssetDefinition into a Three.js Group: the built-in base model
   * (if any) plus any custom parts, sitting on Y=0.
   */
  public static compileThreeMesh(asset: Ai3dAssetDefinition): THREE.Group {
    const rootGroup = new THREE.Group();
    rootGroup.name = `AI_ASSET_${asset.id}`;

    if (asset.baseAssetId) {
      const baseModel = this.getFactory().createPrimitive(asset.baseAssetId);
      const s = asset.baseScale && asset.baseScale > 0 ? asset.baseScale : 1;
      baseModel.scale.multiplyScalar(s);
      rootGroup.add(baseModel);
    }

    const parts = new THREE.Group();
    (asset.components || []).forEach(comp => {
      const mesh = this.createPrimitiveMesh(comp);
      if (mesh) parts.add(mesh);
    });
    rootGroup.add(parts);

    // Ground alignment from the real geometry (not guessed from heights)
    rootGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rootGroup);
    if (Number.isFinite(box.min.y) && Math.abs(box.min.y) > 0.005) {
      rootGroup.children.forEach(ch => { ch.position.y -= box.min.y; });
    }

    rootGroup.userData = {
      isAiAsset: true,
      assetId: asset.id,
      assetName: asset.name,
      telemetryHooks: asset.telemetryHooks
    };

    return rootGroup;
  }

  private static createPrimitiveMesh(comp: Ai3dComponentPrimitive): THREE.Object3D | null {
    let geom: THREE.BufferGeometry;
    const dim = comp.dimensions;
    const matSpec = comp.material || { color: '#64748b' };

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(matSpec.color || '#64748b'),
      metalness: matSpec.metalness !== undefined ? matSpec.metalness : 0.7,
      roughness: matSpec.roughness !== undefined ? matSpec.roughness : 0.3,
      emissive: new THREE.Color(matSpec.emissive || '#000000'),
      emissiveIntensity: matSpec.emissiveIntensity || 0,
      wireframe: !!matSpec.wireframe,
      transparent: !!matSpec.transparent,
      opacity: matSpec.opacity !== undefined ? matSpec.opacity : 1.0,
      roughnessMap: null
    });

    switch (comp.type) {
      case 'box':
      case 'skid_base': {
        const w = dim.width || 1;
        const h = dim.height || 1;
        const d = dim.depth || 1;
        geom = new THREE.BoxGeometry(w, h, d);
        break;
      }

      case 'cylinder':
      case 'pipe_run': {
        const rTop = dim.radiusTop || dim.radius || 0.5;
        const rBot = dim.radiusBottom || dim.radius || 0.5;
        const h = dim.height || 1;
        const segs = dim.radialSegments || 32;
        geom = new THREE.CylinderGeometry(rTop, rBot, h, segs);
        break;
      }

      case 'motor_housing': {
        const group = new THREE.Group();
        const r = dim.radius || 0.3;
        const h = dim.height || 0.7;
        const bodyGeom = new THREE.CylinderGeometry(r, r, h, 24);
        const bodyMesh = new THREE.Mesh(bodyGeom, material);
        bodyMesh.castShadow = true;
        group.add(bodyMesh);

        // Terminal box on motor top
        const tBoxGeom = new THREE.BoxGeometry(r * 0.8, r * 0.4, r * 0.8);
        const tBoxMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.8, roughness: 0.3 });
        const tBox = new THREE.Mesh(tBoxGeom, tBoxMat);
        tBox.position.set(0, h * 0.3, r * 0.9);
        group.add(tBox);

        // Cooling fins
        const finCount = 6;
        for (let i = 0; i < finCount; i++) {
          const finGeom = new THREE.BoxGeometry(r * 2.2, h * 0.7, 0.02);
          const fin = new THREE.Mesh(finGeom, tBoxMat);
          fin.rotation.y = (i * Math.PI) / finCount;
          group.add(fin);
        }

        this.applyTransform(group, comp);
        return group;
      }

      case 'hopper': {
        const rTop = dim.radiusTop || dim.radius || 0.5;
        const rBot = dim.radiusBottom || rTop * 0.3;
        const h = dim.height || 0.8;
        geom = new THREE.CylinderGeometry(rTop, rBot, h, 24, 1, true);
        material.side = THREE.DoubleSide; // open cone: inside must render too
        break;
      }

      case 'flanged_nozzle': {
        const group = new THREE.Group();
        const r = dim.radius || 0.15;
        const h = dim.height || 0.3;

        // Pipe neck
        const pipeGeom = new THREE.CylinderGeometry(r * 0.7, r * 0.7, h, 16);
        const pipeMesh = new THREE.Mesh(pipeGeom, material);
        group.add(pipeMesh);

        // Raised face flange disc
        const flangeGeom = new THREE.CylinderGeometry(r * 1.4, r * 1.4, h * 0.2, 20);
        const flangeMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.9, roughness: 0.2 });
        const flangeMesh = new THREE.Mesh(flangeGeom, flangeMat);
        flangeMesh.position.y = h * 0.4;
        group.add(flangeMesh);

        // 8 Bolt Circles
        const boltCount = 8;
        const boltRadius = r * 1.1;
        for (let i = 0; i < boltCount; i++) {
          const angle = (i * 2 * Math.PI) / boltCount;
          const boltGeom = new THREE.CylinderGeometry(0.015, 0.015, h * 0.25, 8);
          const boltMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.95, roughness: 0.1 });
          const boltMesh = new THREE.Mesh(boltGeom, boltMat);
          boltMesh.position.set(Math.cos(angle) * boltRadius, h * 0.4, Math.sin(angle) * boltRadius);
          group.add(boltMesh);
        }

        this.applyTransform(group, comp);
        return group;
      }

      case 'agitator_blade': {
        // Hub + 4 pitched blades around the Y axis
        const group = new THREE.Group();
        const r = dim.radius || 0.4;
        const t = Math.max(0.02, (dim.height || r * 0.25));
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.15, r * 0.15, t * 1.6, 16), material);
        group.add(hub);
        for (let i = 0; i < 4; i++) {
          const blade = new THREE.Mesh(new THREE.BoxGeometry(r * 0.85, t, r * 0.22), material);
          const a = (i * Math.PI) / 2;
          blade.position.set(Math.cos(a) * r * 0.55, 0, Math.sin(a) * r * 0.55);
          blade.rotation.y = -a;
          blade.rotation.x = THREE.MathUtils.degToRad(25);
          blade.castShadow = true;
          group.add(blade);
        }
        if (comp.animationHook) group.userData.animationHook = comp.animationHook;
        group.name = comp.name || comp.id;
        this.applyTransform(group, comp);
        return group;
      }

      case 'cooling_fin_array': {
        // Thin parallel plates across the width
        const group = new THREE.Group();
        const w = dim.width || 0.6;
        const h = dim.height || 0.4;
        const d = dim.depth || 0.3;
        const count = Math.max(4, Math.min(40, Math.round(w / 0.05)));
        const finT = Math.min(0.012, (w / count) * 0.4);
        const finGeom = new THREE.BoxGeometry(finT, h, d);
        for (let i = 0; i < count; i++) {
          const fin = new THREE.Mesh(finGeom, material);
          fin.position.x = -w / 2 + (w / (count - 1)) * i;
          fin.castShadow = true;
          group.add(fin);
        }
        const backing = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.08, d), material);
        backing.position.y = -h / 2;
        group.add(backing);
        group.name = comp.name || comp.id;
        this.applyTransform(group, comp);
        return group;
      }

      case 'gauge_dial': {
        // Round instrument facing +Z: bezel, white face, red needle
        const group = new THREE.Group();
        const r = dim.radius || 0.12;
        const dpt = dim.depth || r * 0.35;
        const bezel = new THREE.Mesh(new THREE.CylinderGeometry(r, r, dpt, 32), material);
        bezel.rotation.x = Math.PI / 2;
        group.add(bezel);
        const face = new THREE.Mesh(
          new THREE.CircleGeometry(r * 0.85, 32),
          new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6, metalness: 0 })
        );
        face.position.z = dpt / 2 + 0.001;
        group.add(face);
        const needle = new THREE.Mesh(
          new THREE.BoxGeometry(r * 0.06, r * 0.7, 0.004),
          new THREE.MeshStandardMaterial({ color: '#dc2626' })
        );
        needle.position.set(r * 0.15, r * 0.2, dpt / 2 + 0.004);
        needle.rotation.z = -Math.PI / 5;
        group.add(needle);
        group.name = comp.name || comp.id;
        this.applyTransform(group, comp);
        return group;
      }

      case 'sphere': {
        const r = dim.radius || 0.5;
        geom = new THREE.SphereGeometry(r, 24, 16);
        break;
      }

      case 'cone': {
        const r = dim.radius || 0.5;
        const h = dim.height || 1;
        geom = new THREE.ConeGeometry(r, h, 24);
        break;
      }

      default: {
        geom = new THREE.BoxGeometry(dim.width || 1, dim.height || 1, dim.depth || 1);
        break;
      }
    }

    const mesh = new THREE.Mesh(geom, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = comp.name || comp.id;

    if (comp.animationHook) {
      mesh.userData.animationHook = comp.animationHook;
    }

    this.applyTransform(mesh, comp);
    return mesh;
  }

  private static applyTransform(obj: THREE.Object3D, comp: Ai3dComponentPrimitive): void {
    if (comp.position) {
      obj.position.set(comp.position.x || 0, comp.position.y || 0, comp.position.z || 0);
    }
    if (comp.rotation) {
      obj.rotation.set(
        THREE.MathUtils.degToRad(comp.rotation.x || 0),
        THREE.MathUtils.degToRad(comp.rotation.y || 0),
        THREE.MathUtils.degToRad(comp.rotation.z || 0)
      );
    }
    if (comp.scale) {
      obj.scale.set(comp.scale.x || 1, comp.scale.y || 1, comp.scale.z || 1);
    }
  }
}

// Build saved AI assets on demand, so scenes that load before the 3D editor
// registers them (page reload, embedded 3D canvas widgets) still show the right model.
Object3DManager.setCustomModelResolver((assetId: string) => {
  if (!assetId || !assetId.startsWith('ai_asset_')) return null;
  const asset = Ai3dAssetService.getAsset(assetId);
  return asset ? Ai3dAssetService.compileThreeMesh(asset) : null;
});
