/**
 * TASC IIoT Studio — ISA-95 Asset Hierarchy Synchronization Service
 *
 * Provides single source of truth dispatching:
 *  - Traverses the ISA-95 Asset Hierarchy tree.
 *  - Automatically registers/syncs Historian tags in `appState.historianTags`.
 *  - Automatically registers/syncs Alarm rules and setpoints.
 *  - Exposes unified tag search and path resolution.
 */

import {
  AppState,
  AssetEquipmentLevel,
  AssetNode,
  AssetPollingGroup,
  AssetTagDefinition,
  EquipmentClass,
  HistorianTag
} from '../../types';

export class AssetSyncService {
  /**
   * Recursively collects all AssetTagDefinition objects with their full ISA-95 path.
   */
  public static getAllAssetTags(nodes: AssetNode[] = [], parentPath: string = ''): Array<{ tag: AssetTagDefinition; fullPath: string; node: AssetNode }> {
    const result: Array<{ tag: AssetTagDefinition; fullPath: string; node: AssetNode }> = [];

    for (const node of nodes) {
      const currentPath = parentPath ? `${parentPath}/${node.name}` : node.name;

      if (node.tags && node.tags.length > 0) {
        for (const tag of node.tags) {
          result.push({
            tag: {
              ...tag,
              path: `${currentPath}/${tag.tagName}`
            },
            fullPath: `${currentPath}/${tag.tagName}`,
            node
          });
        }
      }

      if (node.children && node.children.length > 0) {
        result.push(...this.getAllAssetTags(node.children, currentPath));
      }
    }

    return result;
  }

  /**
   * Synchronizes Asset Hierarchy tags to Historian and Tag Registry.
   */
  public static syncAssetHierarchyToAppState(appState: AppState): AppState {
    const hierarchy = appState.assetHierarchy || [];
    const allTags = this.getAllAssetTags(hierarchy);

    // 1. Sync Historian Tags
    const existingHistorianTags = [...(appState.historianTags || [])];
    const updatedHistorianTags: HistorianTag[] = [];

    for (const item of allTags) {
      if (item.tag.historian?.enabled) {
        const histConfig = item.tag.historian;
        const existing = existingHistorianTags.find(ht => ht.id === item.tag.tagId);

        const newHistTag: HistorianTag = {
          ...existing,
          id: item.tag.tagId,
          name: item.fullPath,
          sourceType: 'driver',
          topic: item.tag.source.address,
          jsonPath: '$',
          dataType: (item.tag.dataType.toLowerCase() === 'boolean' ? 'boolean' : item.tag.dataType.toLowerCase() === 'string' ? 'string' : 'number') as any,
          unit: item.tag.unit || '',
          enabled: true,
          useCustomInterval: true,
          customIntervalSeconds: histConfig.intervalMs ? Math.max(1, Math.round(histConfig.intervalMs / 1000)) : 1,
          deadband: histConfig.deadband || 0
        };
        updatedHistorianTags.push(newHistTag);
      }
    }

    // Retain non-asset historian tags that were manually created
    for (const ht of existingHistorianTags) {
      if (!allTags.some(at => at.tag.tagId === ht.id)) {
        updatedHistorianTags.push(ht);
      }
    }

    return {
      ...appState,
      historianTags: updatedHistorianTags
    };
  }

  /**
   * Returns default seed ISA-95 equipment hierarchy for industrial sites.
   */
  public static getDefaultSeedHierarchy(): AssetNode[] {
    return [
      {
        id: 'enterprise-daikin',
        name: 'Daikin Global',
        type: 'enterprise',
        description: 'Global HVAC & Industrial Infrastructure',
        children: [
          {
            id: 'site-neemrana',
            name: 'Plant Neemrana',
            type: 'site',
            description: 'Manufacturing & Central Utility Plant',
            parentId: 'enterprise-daikin',
            children: [
              {
                id: 'area-utility',
                name: 'Central Utility',
                type: 'area',
                description: 'Chilled Water & Steam Generation',
                parentId: 'site-neemrana',
                children: [
                  {
                    id: 'equip-chiller-01',
                    name: 'Chiller_01',
                    type: 'equipment',
                    description: '1000 TR Centrifugal Water Chiller',
                    parentId: 'area-utility',
                    tags: [
                      {
                        tagId: 'asset_chiller1_supply_temp',
                        tagName: 'Supply_Temp',
                        path: 'Daikin Global/Plant Neemrana/Central Utility/Chiller_01/Supply_Temp',
                        description: 'Evaporator Chilled Water Supply Temperature',
                        dataType: 'Float',
                        unit: '°C',
                        scanRateMs: 500,
                        source: {
                          protocol: 'modbus',
                          address: '40001',
                          pollIntervalMs: 500
                        },
                        historian: {
                          enabled: true,
                          logMode: 'periodic',
                          intervalMs: 1000,
                          deadband: 0.1,
                          compression: true,
                          retentionDays: 90
                        },
                        alarms: {
                          enabled: true,
                          alarmType: 'analog_4_limit',
                          highHigh: { setpoint: 12.0, priority: 'CRITICAL', message: 'Chilled water supply temperature critically high!' },
                          high: { setpoint: 9.5, priority: 'HIGH', message: 'Chilled water supply temperature high.' },
                          low: { setpoint: 4.0, priority: 'MID', message: 'Chilled water supply temperature low.' },
                          lowLow: { setpoint: 2.0, priority: 'CRITICAL', message: 'Freezing hazard! Supply temp critically low.' }
                        }
                      },
                      {
                        tagId: 'asset_chiller1_run_status',
                        tagName: 'Run_Status',
                        path: 'Daikin Global/Plant Neemrana/Central Utility/Chiller_01/Run_Status',
                        description: 'Compressor Motor Running State',
                        dataType: 'Boolean',
                        scanRateMs: 200,
                        source: {
                          protocol: 'modbus',
                          address: '10001',
                          pollIntervalMs: 200
                        },
                        historian: {
                          enabled: true,
                          logMode: 'on_change',
                          retentionDays: 180
                        },
                        alarms: {
                          enabled: true,
                          alarmType: 'digital_state',
                          digitalFault: { triggerValue: 0, priority: 'HIGH', message: 'Chiller 1 stopped unexpectedly.' }
                        }
                      }
                    ]
                  },
                  {
                    id: 'equip-pump-01',
                    name: 'Condenser_Pump_01',
                    type: 'equipment',
                    description: 'Primary Condenser Water Pump (VFD)',
                    parentId: 'area-utility',
                    tags: [
                      {
                        tagId: 'asset_pump1_speed_pv',
                        tagName: 'Speed_PV',
                        path: 'Daikin Global/Plant Neemrana/Central Utility/Condenser_Pump_01/Speed_PV',
                        description: 'Pump VFD Speed Feedback',
                        dataType: 'Float',
                        unit: 'RPM',
                        scanRateMs: 500,
                        source: {
                          protocol: 'modbus',
                          address: '40010',
                          pollIntervalMs: 500
                        },
                        historian: {
                          enabled: true,
                          logMode: 'periodic',
                          intervalMs: 2000,
                          deadband: 5,
                          retentionDays: 60
                        }
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ];
  }

  /**
   * Returns default equipment classes for standard templates.
   */
  public static getDefaultEquipmentClasses(): EquipmentClass[] {
    return [
      {
        id: 'class-vfd-motor',
        name: 'VFD Motor Station Class',
        folder: 'Drives & Motors',
        category: 'Rotating Machinery',
        description: 'Standard 3-Phase Induction Motor with VFD Drive Control & Inverter',
        defaultPollingGroupId: 'pg-fast',
        parameters: [
          { name: 'UnitPrefix', defaultValue: 'MTR01', description: 'Equipment prefix for topic/tag naming' },
          { name: 'BaseReg', defaultValue: '400', description: 'Base Modbus holding register offset' }
        ],
        commands: [
          {
            id: 'cmd-vfd-start',
            name: 'Start_Motor',
            displayName: 'Start Motor (<<UnitPrefix>>)',
            description: 'Sends Start coil command to VFD',
            type: 'write_value',
            target: '<<UnitPrefix>>/Start',
            value: '1',
            inherit: true
          },
          {
            id: 'cmd-vfd-stop',
            name: 'Stop_Motor',
            displayName: 'Stop Motor (<<UnitPrefix>>)',
            description: 'Sends Stop coil command to VFD',
            type: 'write_value',
            target: '<<UnitPrefix>>/Stop',
            value: '1',
            inherit: true
          }
        ],
        tags: [
          {
            tagId: 'tpl_vfd_start',
            tagName: 'Start',
            dataType: 'Boolean',
            pollingGroupId: 'pg-fast',
            source: { protocol: 'modbus', address: '00001', access: 'write' }
          },
          {
            tagId: 'tpl_vfd_stop',
            tagName: 'Stop',
            dataType: 'Boolean',
            pollingGroupId: 'pg-fast',
            source: { protocol: 'modbus', address: '00002', access: 'write' }
          },
          {
            tagId: 'tpl_vfd_speed_sp',
            tagName: 'Speed_SP',
            dataType: 'Float',
            unit: 'RPM',
            rangeMin: 0,
            rangeMax: 3000,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '<<BaseReg>>01', access: 'read_write' },
            sourceType: 'static',
            staticConfig: { initialValue: 1450, persisted: true, storageTarget: 'local_storage' }
          },
          {
            tagId: 'tpl_vfd_speed_pv',
            tagName: 'Speed_PV',
            dataType: 'Float',
            unit: 'RPM',
            rangeMin: 0,
            rangeMax: 3000,
            pollingGroupId: 'pg-fast',
            source: { protocol: 'modbus', address: '<<BaseReg>>02', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 1000, deadband: 1 },
            alarms: {
              enabled: true,
              alarmType: 'deviation',
              deviation: { setpointTagReference: 'Speed_SP', maxDelta: 50, priority: 'HIGH', message: 'Motor Speed Deviation!' }
            }
          },
          {
            tagId: 'tpl_vfd_current',
            tagName: 'Current',
            dataType: 'Float',
            unit: 'A',
            rangeMin: 0,
            rangeMax: 250,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '<<BaseReg>>03', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 2000 }
          },
          {
            tagId: 'tpl_vfd_trip',
            tagName: 'Trip_Fault',
            dataType: 'Boolean',
            pollingGroupId: 'pg-fast',
            source: { protocol: 'modbus', address: '10001', access: 'read' },
            alarms: {
              enabled: true,
              alarmType: 'digital_state',
              digitalFault: { triggerValue: 1, priority: 'CRITICAL', message: 'VFD Overload / Trip Fault!' }
            }
          }
        ]
      },
      {
        id: 'class-centrifugal-pump',
        name: 'Centrifugal Pump Class',
        folder: 'Fluid & Pumping',
        category: 'Fluid Handling',
        description: 'Heavy-Duty Industrial Centrifugal Water / Chemical Pump',
        defaultPollingGroupId: 'pg-normal',
        parameters: [
          { name: 'PumpCode', defaultValue: 'PMP01', description: 'Pump asset identifier' },
          { name: 'BaseReg', defaultValue: '401', description: 'Base Modbus register prefix' }
        ],
        tags: [
          {
            tagId: 'tpl_pump_run_status',
            tagName: 'Run_Status',
            dataType: 'Boolean',
            pollingGroupId: 'pg-fast',
            source: { protocol: 'modbus', address: '10001', access: 'read' }
          },
          {
            tagId: 'tpl_pump_flow_rate',
            tagName: 'Flow_Rate',
            dataType: 'Float',
            unit: 'm³/h',
            rangeMin: 0,
            rangeMax: 500,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '<<BaseReg>>11', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 1000 }
          },
          {
            tagId: 'tpl_pump_discharge_press',
            tagName: 'Discharge_Pressure',
            dataType: 'Float',
            unit: 'bar',
            rangeMin: 0,
            rangeMax: 16,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '<<BaseReg>>12', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 1000 },
            alarms: {
              enabled: true,
              alarmType: 'analog_4_limit',
              highHigh: { setpoint: 10, priority: 'CRITICAL', message: 'Discharge Overpressure Trip!' },
              high: { setpoint: 8, priority: 'HIGH', message: 'Discharge Pressure Warning' }
            }
          },
          {
            tagId: 'tpl_pump_vibration',
            tagName: 'Bearing_Vibration',
            dataType: 'Float',
            unit: 'mm/s',
            rangeMin: 0,
            rangeMax: 25,
            pollingGroupId: 'pg-slow',
            source: { protocol: 'modbus', address: '<<BaseReg>>13', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 5000 }
          }
        ]
      },
      {
        id: 'class-chiller-unit',
        name: 'Centrifugal Chiller Unit Class',
        folder: 'HVAC & Utilities',
        category: 'HVAC & Utilities',
        description: 'Central HVAC Refrigeration Chiller with Evaporator & Condenser telemetry',
        defaultPollingGroupId: 'pg-normal',
        parameters: [
          { name: 'ChillerNo', defaultValue: '01', description: 'Chiller unit number' }
        ],
        tags: [
          {
            tagId: 'tpl_chiller_evap_temp',
            tagName: 'Evap_Supply_Temp',
            dataType: 'Float',
            unit: '°C',
            rangeMin: -10,
            rangeMax: 50,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '40021', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 1000 }
          },
          {
            tagId: 'tpl_chiller_return_temp',
            tagName: 'Evap_Return_Temp',
            dataType: 'Float',
            unit: '°C',
            rangeMin: -10,
            rangeMax: 50,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '40022', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 1000 }
          },
          {
            tagId: 'tpl_chiller_target_sp',
            tagName: 'Chilled_Water_SP',
            dataType: 'Float',
            unit: '°C',
            rangeMin: 2,
            rangeMax: 18,
            sourceType: 'static',
            staticConfig: { initialValue: 6.5, persisted: true, storageTarget: 'local_storage' },
            source: { protocol: 'memory', address: 'CHILLER_<<ChillerNo>>_SP', access: 'read_write' }
          },
          {
            tagId: 'tpl_chiller_power_kw',
            tagName: 'Compressor_Power_kW',
            dataType: 'Float',
            unit: 'kW',
            rangeMin: 0,
            rangeMax: 2000,
            pollingGroupId: 'pg-normal',
            source: { protocol: 'modbus', address: '40025', access: 'read' },
            historian: { enabled: true, logMode: 'periodic', intervalMs: 2000 }
          }
        ]
      }
    ];
  }

  /**
   * Default TASC Asset Engine Polling Groups (TASC Polling Group).
   */
  public static getDefaultPollingGroups(): AssetPollingGroup[] {
    return [
      { id: 'pg-fast', name: 'Fast (250ms)', description: 'High-speed interlocks & drive feedback', scanRateMs: 250, timeoutMs: 2000, groupSize: 64 },
      { id: 'pg-normal', name: 'Normal (1000ms)', description: 'Standard process telemetry', scanRateMs: 1000, timeoutMs: 5000, groupSize: 128 },
      { id: 'pg-slow', name: 'Slow (5000ms)', description: 'Temperatures, tank levels & vibration', scanRateMs: 5000, timeoutMs: 10000, groupSize: 256 },
      { id: 'pg-archive', name: 'Archive (60s)', description: 'Energy totals & daily batch counters', scanRateMs: 60000, timeoutMs: 15000, groupSize: 256 }
    ];
  }

  /**
   * Default TASC Asset Engine Equipment Levels (TASC Equipment Level).
   */
  public static getDefaultEquipmentLevels(): AssetEquipmentLevel[] {
    return [
      { id: 'lvl-enterprise', name: 'Enterprise', description: 'Top-level organization or corporation', enableNested: false, icon: 'fa-globe', sortOrder: 1 },
      { id: 'lvl-site', name: 'Site', description: 'Physical plant, campus, or facility', enableNested: false, icon: 'fa-industry', sortOrder: 2 },
      { id: 'lvl-area', name: 'Area', description: 'Production zone, utility bay, or floor', enableNested: true, icon: 'fa-cubes', sortOrder: 3 },
      { id: 'lvl-line', name: 'Line / Cell', description: 'Process line or assembly cell', enableNested: true, icon: 'fa-network-wired', sortOrder: 4 },
      { id: 'lvl-equipment', name: 'Equipment', description: 'Machine, pump, chiller, or PLC station', enableNested: true, icon: 'fa-gears', sortOrder: 5 }
    ];
  }

  /**
   * Substitutes TASC <<ParamName>> tokens in a template string.
   */
  public static resolveParameterTokens(template: string | undefined, params: Record<string, string> = {}): string {
    if (!template) return '';
    return template.replace(/<<([^>]+)>>/g, (_, key) => {
      const trimmed = key.trim();
      return params[trimmed] !== undefined && params[trimmed] !== '' ? params[trimmed] : `<<${trimmed}>>`;
    });
  }

  /**
   * Builds canonical TASC Asset Engine path: ac:Enterprise/Site/Area/Equipment(/Property)
   */
  public static buildAcPath(nodes: AssetNode[], targetNodeId: string, propertyName?: string): string {
    const findPath = (list: AssetNode[], trail: string[]): string[] | null => {
      for (const n of list) {
        const nextTrail = [...trail, n.name];
        if (n.id === targetNodeId) return nextTrail;
        if (n.children) {
          const found = findPath(n.children, nextTrail);
          if (found) return found;
        }
      }
      return null;
    };
    const segments = findPath(nodes, []) || [];
    if (propertyName) segments.push(propertyName);
    return `ac:${segments.join('/')}`;
  }

  /**
   * Propagates Equipment Class property/command updates to all linked Equipment instances
   * using each instance's stored parameter values (TASC Instantiation Engine).
   */
  public static propagateClassToInstances(nodes: AssetNode[], eqClass: EquipmentClass): { updatedNodes: AssetNode[]; count: number } {
    let count = 0;
    const walk = (list: AssetNode[], parentPath: string): AssetNode[] =>
      list.map(node => {
        const currentPath = parentPath ? `${parentPath}/${node.name}` : node.name;
        let nextNode = node;
        if (node.equipmentClassId === eqClass.id) {
          count += 1;
          const params = node.parameters || {};
          const resolvedTags: AssetTagDefinition[] = eqClass.tags.map(t => ({
            ...t,
            tagId: `${node.id}_${t.tagName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
            path: `${currentPath}/${t.tagName}`,
            source: {
              ...t.source,
              address: this.resolveParameterTokens(t.source.address, params)
            }
          }));
          const resolvedCommands = (eqClass.commands || []).map(c => ({
            ...c,
            id: `${node.id}_cmd_${c.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
            displayName: this.resolveParameterTokens(c.displayName || c.name, params),
            target: this.resolveParameterTokens(c.target, params),
            value: this.resolveParameterTokens(c.value, params)
          }));
          nextNode = {
            ...node,
            tags: resolvedTags,
            commands: resolvedCommands,
            pollingGroupId: node.pollingGroupId || eqClass.defaultPollingGroupId
          };
        }
        if (nextNode.children && nextNode.children.length > 0) {
          nextNode = { ...nextNode, children: walk(nextNode.children, currentPath) };
        }
        return nextNode;
      });

    return { updatedNodes: walk(nodes, ''), count };
  }
}
