import { Panel, PanelType } from '../types';
import { deepClone, generateUniqueId } from './idGenerator';

export interface ShapeDefinition {
  id: 'rectangle' | 'circle' | 'line' | 'polyline' | 'pipe' | 'triangle' | 'polygon' | 'star' | 'arrow';
  label: string;
  selectLabel: string;
  defaultW: number;
  defaultH: number;
  defaultBgColor: string;
  defaultBorderColor: string;
  defaultBorderWidth: number;
  defaultBorderRadius: number;
  defaultPoints?: Array<{ x: number; y: number }>;
  isClosed: boolean;
  hasVertices: boolean;
}

export const SHAPE_DEFINITIONS: Record<ShapeDefinition['id'], ShapeDefinition> = {
  rectangle: {
    id: 'rectangle',
    label: 'Rectangle',
    selectLabel: 'Rectangle',
    defaultW: 160,
    defaultH: 120,
    defaultBgColor: 'rgba(15, 23, 42, 0.7)',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 2,
    defaultBorderRadius: 0,
    isClosed: true,
    hasVertices: false,
  },
  circle: {
    id: 'circle',
    label: 'Circle / Ellipse',
    selectLabel: 'Circle / Ellipse',
    defaultW: 120,
    defaultH: 120,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 2,
    defaultBorderRadius: 999,
    isClosed: true,
    hasVertices: false,
  },
  line: {
    id: 'line',
    label: 'Vector Line',
    selectLabel: 'Vector Line',
    defaultW: 220,
    defaultH: 70,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 3,
    defaultBorderRadius: 0,
    defaultPoints: [
      { x: 0, y: 50 },
      { x: 50, y: 50 },
      { x: 100, y: 50 },
    ],
    isClosed: false,
    hasVertices: true,
  },
  polyline: {
    id: 'polyline',
    label: 'Bendable Polyline',
    selectLabel: 'Bendable Polyline',
    defaultW: 220,
    defaultH: 70,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 3,
    defaultBorderRadius: 0,
    defaultPoints: [
      { x: 0, y: 50 },
      { x: 50, y: 50 },
      { x: 100, y: 50 },
    ],
    isClosed: false,
    hasVertices: true,
  },
  pipe: {
    id: 'pipe',
    label: 'Process Pipe',
    selectLabel: 'Process Pipe',
    defaultW: 240,
    defaultH: 40,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#64748b',
    defaultBorderWidth: 10,
    defaultBorderRadius: 0,
    defaultPoints: [
      { x: 0, y: 50 },
      { x: 50, y: 50 },
      { x: 100, y: 50 },
    ],
    isClosed: false,
    hasVertices: true,
  },
  triangle: {
    id: 'triangle',
    label: 'Triangle',
    selectLabel: 'Triangle',
    defaultW: 160,
    defaultH: 120,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 2,
    defaultBorderRadius: 0,
    isClosed: true,
    hasVertices: false,
  },
  polygon: {
    id: 'polygon',
    label: 'Custom Polygon',
    selectLabel: 'Custom Polygon',
    defaultW: 160,
    defaultH: 120,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#38bdf8',
    defaultBorderWidth: 2,
    defaultBorderRadius: 0,
    defaultPoints: [
      { x: 50, y: 5 },
      { x: 95, y: 35 },
      { x: 80, y: 95 },
      { x: 20, y: 95 },
      { x: 5, y: 35 },
    ],
    isClosed: true,
    hasVertices: true,
  },
  star: {
    id: 'star',
    label: 'Vector Star',
    selectLabel: 'Vector Star',
    defaultW: 160,
    defaultH: 120,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#f59e0b',
    defaultBorderWidth: 2,
    defaultBorderRadius: 0,
    isClosed: true,
    hasVertices: false,
  },
  arrow: {
    id: 'arrow',
    label: 'Vector Arrow',
    selectLabel: 'Vector Arrow',
    defaultW: 160,
    defaultH: 120,
    defaultBgColor: 'transparent',
    defaultBorderColor: '#10b981',
    defaultBorderWidth: 2,
    defaultBorderRadius: 0,
    isClosed: true,
    hasVertices: false,
  },
};

export const SHAPE_LIST: ShapeDefinition[] = [
  SHAPE_DEFINITIONS.rectangle,
  SHAPE_DEFINITIONS.circle,
  SHAPE_DEFINITIONS.line,
  SHAPE_DEFINITIONS.polyline,
  SHAPE_DEFINITIONS.pipe,
  SHAPE_DEFINITIONS.triangle,
  SHAPE_DEFINITIONS.polygon,
  SHAPE_DEFINITIONS.star,
  SHAPE_DEFINITIONS.arrow,
];

export const getShapeDefinition = (shapeType?: string): ShapeDefinition => {
  if (shapeType === 'custom_polygon') return SHAPE_DEFINITIONS.polygon;
  if (shapeType && shapeType in SHAPE_DEFINITIONS) {
    return SHAPE_DEFINITIONS[shapeType as ShapeDefinition['id']];
  }
  return SHAPE_DEFINITIONS.rectangle;
};

/**
 * Deep-clones a Panel for copy/paste/duplicate while regenerating nested rule/pen IDs
 * and remapping group IDs so cloned elements never mutate or couple to original state.
 */
export const clonePanelWithFreshIds = (
  source: Panel,
  options: {
    dashboardId?: string;
    connectionId?: string;
    x?: number;
    y?: number;
    appendCopySuffix?: boolean;
    groupIdMap?: Map<string, string>;
  } = {}
): Panel => {
  const cloned = deepClone(source);
  const newId = generateUniqueId('p_copy');

  let mappedGroupId = cloned.groupId;
  if (cloned.groupId) {
    if (options.groupIdMap) {
      if (!options.groupIdMap.has(cloned.groupId)) {
        options.groupIdMap.set(cloned.groupId, generateUniqueId('grp'));
      }
      mappedGroupId = options.groupIdMap.get(cloned.groupId);
    } else {
      mappedGroupId = undefined;
      cloned.groupName = undefined;
    }
  }
  if (cloned.smartObjectId) {
    cloned.smartObjectId = mappedGroupId;
  }

  if (Array.isArray(cloned.dynamics)) {
    cloned.dynamics = cloned.dynamics.map(rule => ({
      ...rule,
      id: generateUniqueId('dyn'),
    }));
  }

  if (Array.isArray(cloned.pens)) {
    cloned.pens = cloned.pens.map(pen => ({
      ...pen,
      id: generateUniqueId('pen'),
    }));
  }

  return {
    ...cloned,
    panelId: newId,
    dashboardId: options.dashboardId ?? cloned.dashboardId,
    connectionId: options.connectionId !== undefined ? options.connectionId : cloned.connectionId,
    panelName: options.appendCopySuffix && cloned.panelName ? `${cloned.panelName} (Copy)` : cloned.panelName,
    x: options.x !== undefined ? options.x : (cloned.x ?? 20) + 20,
    y: options.y !== undefined ? options.y : (cloned.y ?? 20) + 20,
    groupId: mappedGroupId,
  };
};

export const createVectorShapePanel = (
  shapeTypeVal: string,
  dashboardId: string,
  connectionId: string,
  x = 120,
  y = 120
): Panel => {
  const def = getShapeDefinition(shapeTypeVal);
  return {
    panelId: generateUniqueId('p_shape'),
    dashboardId,
    connectionId,
    panelName: '',
    type: def.id === 'pipe' ? PanelType.PIPE : PanelType.SHAPE,
    shapeType: def.id as any,
    shapePoints: def.defaultPoints ? deepClone(def.defaultPoints) : undefined,
    topic: def.id === 'pipe' ? '' : 'static/shape',
    x,
    y,
    w: def.defaultW,
    h: def.defaultH,
    bgColor: def.defaultBgColor,
    borderColor: def.defaultBorderColor,
    borderWidth: def.defaultBorderWidth,
    borderRadius: def.defaultBorderRadius,
    pipeCornerRadius: def.id === 'pipe' ? 16 : undefined,
    pipeFlowDirection: def.id === 'pipe' ? 'ltr' : undefined,
    pipeEndType: def.id === 'pipe' ? 'flange' : undefined,
    pipeAnimStyle: def.id === 'pipe' ? 'bubbles' : undefined,
    textColor: '#ffffff',
  };
};
