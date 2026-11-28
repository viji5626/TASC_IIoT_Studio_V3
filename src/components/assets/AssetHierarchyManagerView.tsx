import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  AppState,
  AssetCommandDefinition,
  AssetCommandType,
  AssetEquipmentLevel,
  AssetNode,
  AssetPollingGroup,
  AssetTagDefinition,
  AssetNodeType,
  EquipmentClass
} from '../../types';
import { AssetSyncService } from '../../services/assets/assetSyncService';
import { staticTagService } from '../../services/assets/staticTagService';
import { sqlTagEngine } from '../../services/data/sqlTagEngine';

interface AssetHierarchyManagerViewProps {
  appState: AppState;
  onUpdateAppState: (newState: AppState) => void;
}

export const AssetHierarchyManagerView: React.FC<AssetHierarchyManagerViewProps> = ({
  appState,
  onUpdateAppState
}) => {
  // Ensure default seed hierarchy if none exists
  const hierarchy: AssetNode[] = useMemo(() => {
    if (appState.assetHierarchy && appState.assetHierarchy.length > 0) {
      return appState.assetHierarchy;
    }
    return AssetSyncService.getDefaultSeedHierarchy();
  }, [appState.assetHierarchy]);

  const equipmentClasses: EquipmentClass[] = useMemo(() => {
    if (appState.equipmentClasses && appState.equipmentClasses.length > 0) {
      return appState.equipmentClasses;
    }
    return AssetSyncService.getDefaultEquipmentClasses();
  }, [appState.equipmentClasses]);

  const pollingGroups: AssetPollingGroup[] = useMemo(() => {
    if (appState.assetPollingGroups && appState.assetPollingGroups.length > 0) {
      return appState.assetPollingGroups;
    }
    return AssetSyncService.getDefaultPollingGroups();
  }, [appState.assetPollingGroups]);

  const equipmentLevels: AssetEquipmentLevel[] = useMemo(() => {
    if (appState.assetEquipmentLevels && appState.assetEquipmentLevels.length > 0) {
      return appState.assetEquipmentLevels;
    }
    return AssetSyncService.getDefaultEquipmentLevels();
  }, [appState.assetEquipmentLevels]);

  const [selectedNodeId, setSelectedNodeId] = useState<string>(hierarchy[0]?.id || '');
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(() => {
    const set = new Set<string>();
    const expandAll = (nodes: AssetNode[]) => {
      for (const n of nodes) {
        set.add(n.id);
        if (n.children) expandAll(n.children);
      }
    };
    expandAll(hierarchy);
    return set;
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [classSearchQuery, setClassSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [activeTab, setActiveTab] = useState<'equipment_tree' | 'equipment_classes' | 'polling_groups' | 'equipment_levels' | 'udm_registers' | 'scheduler' | 'triggers'>('equipment_tree');

  // SQLite-backed TASC Data Registers, Schedules, Triggers & Historian Samples
  const [udmRegisters, setUdmRegisters] = useState<any[]>([]);
  const [scadaSchedules, setScadaSchedules] = useState<any[]>([]);
  const [scadaTriggers, setScadaTriggers] = useState<any[]>([]);
  const [historianSamples, setHistorianSamples] = useState<any[]>([]);
  const [newRegForm, setNewRegForm] = useState({ name: '', dataType: 'Float', initialValue: '0', registerType: 'memory', expression: '', description: '' });
  const [newSchedForm, setNewSchedForm] = useState({ name: '', scheduleType: 'interval', intervalMs: 5000, timeOfDay: '08:00', targetAction: 'log_historian', targetTagId: '', targetValue: '', description: '' });
  const [newTrigForm, setNewTrigForm] = useState({ name: '', triggerType: 'data_change', sourceTagId: '', operator: 'on_change', compareValue: '', deadband: 0.5, actionType: 'log_historian', targetTagId: '', targetValue: '' });

  const refreshUdmData = async () => {
    try {
      const [rRes, sRes, tRes, hRes] = await Promise.all([
        fetch('/api/udm/registers').then(r => r.json()).catch(() => ({})),
        fetch('/api/udm/schedules').then(r => r.json()).catch(() => ({})),
        fetch('/api/udm/triggers').then(r => r.json()).catch(() => ({})),
        fetch('/api/udm/historian-samples?limit=30').then(r => r.json()).catch(() => ({}))
      ]);
      if (rRes.success) setUdmRegisters(rRes.registers || []);
      if (sRes.success) setScadaSchedules(sRes.schedules || []);
      if (tRes.success) setScadaTriggers(tRes.triggers || []);
      if (hRes.success) setHistorianSamples(hRes.samples || []);
    } catch { }
  };

  useEffect(() => {
    refreshUdmData();
  }, []);
  const [nodeInspectorTab, setNodeInspectorTab] = useState<'properties' | 'commands' | 'parameters' | 'general'>('properties');
  const [copiedAcPath, setCopiedAcPath] = useState<string | null>(null);
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);
  const [isAddCommandOpen, setIsAddCommandOpen] = useState(false);
  const [newCommand, setNewCommand] = useState<Partial<AssetCommandDefinition>>({
    name: '',
    displayName: '',
    type: 'open_display',
    target: '',
    value: '',
    inherit: true,
    executionFlags: 'all'
  });

  // Context Menu State
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [contextMenuNode, setContextMenuNode] = useState<AssetNode | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  // Close context menu on outside click or Esc
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenuPos(null);
        setContextMenuNode(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenuPos(null);
        setContextMenuNode(null);
      }
    };
    window.addEventListener('click', handleGlobalClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleGlobalClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Tag Editor Modal
  const [isTagModalOpen, setIsTagModalOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<AssetTagDefinition | null>(null);
  const [tagModalActiveTab, setTagModalActiveTab] = useState<'general' | 'source' | 'historian' | 'alarms'>('general');

  // Node Editor Modal (Create / Edit)
  const [isNodeModalOpen, setIsNodeModalOpen] = useState(false);
  const [nodeModalMode, setNodeModalMode] = useState<'create' | 'edit'>('create');
  const [nodeFormData, setNodeFormData] = useState<{
    id?: string;
    name: string;
    type: AssetNodeType;
    description: string;
    parentId: string | null;
  }>({
    name: '',
    type: 'equipment',
    description: '',
    parentId: null
  });

  // Instantiate Equipment Class Modal
  const [isInstantiateModalOpen, setIsInstantiateModalOpen] = useState(false);
  const [instantiateConfig, setInstantiateConfig] = useState<{
    classId: string;
    parentNodeId: string;
    instanceName: string;
    addressPrefix: string;
    description: string;
    parameterValues: Record<string, string>;
    tagAssignments: Record<string, { address: string; protocol: string }>;
  }>({
    classId: '',
    parentNodeId: '',
    instanceName: '',
    addressPrefix: '',
    description: '',
    parameterValues: {},
    tagAssignments: {}
  });

  // Class Editor Modal (Create / Edit Equipment Class)
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<EquipmentClass | null>(null);

  // Helper: Find node by ID
  const findNode = (nodes: AssetNode[], id: string): AssetNode | null => {
    for (const n of nodes) {
      if (n.id === id) return n;
      if (n.children) {
        const found = findNode(n.children, id);
        if (found) return found;
      }
    }
    return null;
  };

  // Helper: Flatten nodes for dropdown selectors
  const flattenNodes = (nodes: AssetNode[], prefix = ''): Array<{ id: string; name: string; path: string; type: AssetNodeType }> => {
    let result: Array<{ id: string; name: string; path: string; type: AssetNodeType }> = [];
    for (const n of nodes) {
      const currentPath = prefix ? `${prefix} / ${n.name}` : n.name;
      result.push({ id: n.id, name: n.name, path: currentPath, type: n.type });
      if (n.children && n.children.length > 0) {
        result = result.concat(flattenNodes(n.children, currentPath));
      }
    }
    return result;
  };

  const allFlatNodes = useMemo(() => flattenNodes(hierarchy), [hierarchy]);
  const selectedNode = useMemo(() => findNode(hierarchy, selectedNodeId), [hierarchy, selectedNodeId]);

  const toggleExpand = (id: string) => {
    setExpandedNodeIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Node Icon Helper
  const getNodeIcon = (type: AssetNodeType) => {
    switch (type) {
      case 'enterprise':
        return <i className="fas fa-globe text-sky-400" />;
      case 'site':
        return <i className="fas fa-industry text-amber-400" />;
      case 'area':
        return <i className="fas fa-cubes text-emerald-400" />;
      case 'line':
        return <i className="fas fa-network-wired text-indigo-400" />;
      case 'equipment':
        return <i className="fas fa-gears text-cyan-400" />;
      default:
        return <i className="fas fa-folder text-slate-400" />;
    }
  };

  // Save Hierarchy, Classes, Polling Groups & Equipment Levels to AppState
  const saveHierarchy = (
    newHierarchy: AssetNode[],
    newClasses?: EquipmentClass[],
    newPollingGroups?: AssetPollingGroup[],
    newLevels?: AssetEquipmentLevel[]
  ) => {
    const updatedState: AppState = {
      ...appState,
      assetHierarchy: newHierarchy,
      equipmentClasses: newClasses || equipmentClasses,
      assetPollingGroups: newPollingGroups || pollingGroups,
      assetEquipmentLevels: newLevels || equipmentLevels
    };
    const syncedState = AssetSyncService.syncAssetHierarchyToAppState(updatedState);
    onUpdateAppState(syncedState);
  };

  const updateNodeById = (nodes: AssetNode[], targetId: string, updater: (node: AssetNode) => AssetNode): AssetNode[] =>
    nodes.map(n => {
      if (n.id === targetId) return updater(n);
      if (n.children) return { ...n, children: updateNodeById(n.children, targetId, updater) };
      return n;
    });

  const handleCopyAcPath = (acPath: string) => {
    navigator.clipboard?.writeText(acPath).catch(() => {});
    setCopiedAcPath(acPath);
    setTimeout(() => setCopiedAcPath(null), 2000);
  };

  const handleAddNodeCommand = () => {
    if (!selectedNode || !newCommand.name?.trim()) return;
    const cmd: AssetCommandDefinition = {
      id: `cmd_${Date.now()}`,
      name: newCommand.name.trim(),
      displayName: newCommand.displayName?.trim() || newCommand.name.trim(),
      description: newCommand.description?.trim() || '',
      type: (newCommand.type as AssetCommandType) || 'open_display',
      target: newCommand.target?.trim() || '',
      value: newCommand.value?.trim() || '',
      inherit: newCommand.inherit !== false,
      executionFlags: newCommand.executionFlags || 'all'
    };
    saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({
      ...n,
      commands: [...(n.commands || []), cmd]
    })));
    setNewCommand({ name: '', displayName: '', type: 'open_display', target: '', value: '', inherit: true, executionFlags: 'all' });
    setIsAddCommandOpen(false);
  };

  const handleDeleteNodeCommand = (cmdId: string) => {
    if (!selectedNode) return;
    saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({
      ...n,
      commands: (n.commands || []).filter(c => c.id !== cmdId)
    })));
  };

  const handleExecuteNodeCommand = (cmd: AssetCommandDefinition) => {
    const resolvedTarget = AssetSyncService.resolveParameterTokens(cmd.target, selectedNode?.parameters || {});
    const resolvedVal = AssetSyncService.resolveParameterTokens(cmd.value, selectedNode?.parameters || {});
    setCommandFeedback(`Executed [${cmd.type}] "${cmd.displayName || cmd.name}" → Target: ${resolvedTarget || '(self)'}${resolvedVal ? ` = ${resolvedVal}` : ''}`);
    setTimeout(() => setCommandFeedback(null), 3500);
  };

  const handleReapplyNodeParameters = () => {
    if (!selectedNode || !selectedNode.equipmentClassId) return;
    const eqClass = equipmentClasses.find(c => c.id === selectedNode.equipmentClassId);
    if (!eqClass) return;
    const params = selectedNode.parameters || {};
    const parentAc = AssetSyncService.buildAcPath(hierarchy, selectedNode.id).replace(/^ac:/, '');
    const resolvedTags: AssetTagDefinition[] = eqClass.tags.map(t => ({
      ...t,
      tagId: `${selectedNode.id}_${t.tagName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
      path: `${parentAc}/${t.tagName}`,
      source: {
        ...t.source,
        address: AssetSyncService.resolveParameterTokens(t.source.address, params)
      }
    }));
    const resolvedCommands = (eqClass.commands || []).map(c => ({
      ...c,
      id: `${selectedNode.id}_cmd_${c.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
      displayName: AssetSyncService.resolveParameterTokens(c.displayName || c.name, params),
      target: AssetSyncService.resolveParameterTokens(c.target, params),
      value: AssetSyncService.resolveParameterTokens(c.value, params)
    }));
    saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({
      ...n,
      tags: resolvedTags,
      commands: resolvedCommands
    })));
    setCommandFeedback(`Re-applied ${Object.keys(params).length} parameter(s) from "${eqClass.name}".`);
    setTimeout(() => setCommandFeedback(null), 3000);
  };

  // ─── CONTEXT MENU ACTIONS ──────────────────────────────────────────────────

  const handleOpenContextMenu = (e: React.MouseEvent, node: AssetNode | null) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setContextMenuNode(node);
    if (node) {
      setSelectedNodeId(node.id);
    }
  };

  const handleContextAddChild = (childType: AssetNodeType = 'equipment') => {
    const parentId = contextMenuNode ? contextMenuNode.id : (selectedNodeId || null);
    setNodeModalMode('create');
    setNodeFormData({
      name: `New_${childType.charAt(0).toUpperCase() + childType.slice(1)}`,
      type: childType,
      description: '',
      parentId
    });
    setIsNodeModalOpen(true);
    setContextMenuPos(null);
  };

  const handleContextInstantiateClass = (targetNode?: AssetNode) => {
    const target = targetNode || contextMenuNode || selectedNode;
    const firstClass = equipmentClasses[0];

    const initialParams: Record<string, string> = {};
    const initialAssignments: Record<string, { address: string; protocol: string }> = {};
    if (firstClass) {
      (firstClass.parameters || []).forEach(p => {
        initialParams[p.name] = p.defaultValue || '';
      });
      firstClass.tags.forEach(t => {
        initialAssignments[t.tagId] = { address: t.source?.address || '', protocol: t.source?.protocol || 'modbus' };
      });
    }

    setInstantiateConfig({
      classId: firstClass?.id || '',
      parentNodeId: target?.id || hierarchy[0]?.id || '',
      instanceName: firstClass ? `${firstClass.name.replace(/\s+Class$/, '')}_01` : 'New_Equipment',
      addressPrefix: '',
      description: firstClass?.description || '',
      parameterValues: initialParams,
      tagAssignments: initialAssignments
    });
    setIsInstantiateModalOpen(true);
    setContextMenuPos(null);
  };

  const handleContextEditNode = () => {
    if (!contextMenuNode) return;
    setNodeModalMode('edit');
    setNodeFormData({
      id: contextMenuNode.id,
      name: contextMenuNode.name,
      type: contextMenuNode.type,
      description: contextMenuNode.description || '',
      parentId: contextMenuNode.parentId || null
    });
    setIsNodeModalOpen(true);
    setContextMenuPos(null);
  };

  const handleContextDeleteNode = () => {
    if (!contextMenuNode) return;
    if (hierarchy.length <= 1 && hierarchy[0].id === contextMenuNode.id) {
      alert('Cannot delete the root Enterprise node. You must keep at least one root node.');
      setContextMenuPos(null);
      return;
    }
    if (window.confirm(`Are you sure you want to delete "${contextMenuNode.name}" and all of its child equipment & tags?`)) {
      const deleteRecursive = (nodes: AssetNode[]): AssetNode[] => {
        return nodes
          .filter(n => n.id !== contextMenuNode.id)
          .map(n => ({
            ...n,
            children: n.children ? deleteRecursive(n.children) : undefined
          }));
      };
      const updated = deleteRecursive(hierarchy);
      saveHierarchy(updated);
      if (selectedNodeId === contextMenuNode.id) {
        setSelectedNodeId(updated[0]?.id || '');
      }
    }
    setContextMenuPos(null);
  };

  const handleContextDuplicateNode = () => {
    if (!contextMenuNode) return;
    const duplicateNodeRecursive = (node: AssetNode): AssetNode => {
      const newId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
      return {
        ...node,
        id: newId,
        name: `${node.name}_Copy`,
        tags: node.tags?.map(t => ({
          ...t,
          tagId: `tag_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
          path: `${node.name}_Copy/${t.tagName}`
        })),
        children: node.children?.map(c => duplicateNodeRecursive(c))
      };
    };

    const clone = duplicateNodeRecursive(contextMenuNode);
    if (!contextMenuNode.parentId) {
      saveHierarchy([...hierarchy, clone]);
    } else {
      const insertRecursive = (nodes: AssetNode[]): AssetNode[] => {
        return nodes.map(n => {
          if (n.id === contextMenuNode.parentId) {
            return { ...n, children: [...(n.children || []), clone] };
          }
          if (n.children) return { ...n, children: insertRecursive(n.children) };
          return n;
        });
      };
      saveHierarchy(insertRecursive(hierarchy));
    }
    setSelectedNodeId(clone.id);
    setContextMenuPos(null);
  };

  // ─── NODE SAVE / CREATE HANDLER ────────────────────────────────────────────

  const handleSaveNode = () => {
    if (!nodeFormData.name.trim()) return;

    if (nodeModalMode === 'edit' && nodeFormData.id) {
      const updateNodeRecursive = (nodes: AssetNode[]): AssetNode[] => {
        return nodes.map(n => {
          if (n.id === nodeFormData.id) {
            return {
              ...n,
              name: nodeFormData.name.trim(),
              type: nodeFormData.type,
              description: nodeFormData.description.trim()
            };
          }
          if (n.children) return { ...n, children: updateNodeRecursive(n.children) };
          return n;
        });
      };
      saveHierarchy(updateNodeRecursive(hierarchy));
    } else {
      const newNode: AssetNode = {
        id: `node_${Date.now()}`,
        name: nodeFormData.name.trim(),
        type: nodeFormData.type,
        description: nodeFormData.description.trim(),
        parentId: nodeFormData.parentId,
        children: [],
        tags: []
      };

      if (!nodeFormData.parentId) {
        saveHierarchy([...hierarchy, newNode]);
      } else {
        const insertNodeRecursive = (nodes: AssetNode[]): AssetNode[] => {
          return nodes.map(n => {
            if (n.id === nodeFormData.parentId) {
              return { ...n, children: [...(n.children || []), newNode] };
            }
            if (n.children) return { ...n, children: insertNodeRecursive(n.children) };
            return n;
          });
        };
        saveHierarchy(insertNodeRecursive(hierarchy));
        setExpandedNodeIds(prev => new Set(prev).add(nodeFormData.parentId!));
      }
      setSelectedNodeId(newNode.id);
    }
    setIsNodeModalOpen(false);
  };

  // ─── INSTANTIATE EQUIPMENT CLASS ───────────────────────────────────────────

  const handleExecuteInstantiate = () => {
    const targetClass = equipmentClasses.find(c => c.id === instantiateConfig.classId);
    if (!targetClass || !instantiateConfig.instanceName.trim()) return;

    const targetParent = findNode(hierarchy, instantiateConfig.parentNodeId);
    const parentPath = targetParent ? targetParent.name : 'Plant';

    const params = instantiateConfig.parameterValues || {};
    const instantiatedTags: AssetTagDefinition[] = targetClass.tags.map(t => {
      const assignment = instantiateConfig.tagAssignments[t.tagId] || { address: '', protocol: 'modbus' };
      const baseAddress = AssetSyncService.resolveParameterTokens(assignment.address, params);
      const addr = instantiateConfig.addressPrefix ? `${instantiateConfig.addressPrefix}${baseAddress}` : baseAddress;

      return {
        ...t,
        tagId: `tag_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        path: `${parentPath}/${instantiateConfig.instanceName}/${t.tagName}`,
        source: {
          ...t.source,
          protocol: assignment.protocol as any,
          address: addr
        }
      };
    });

    const instantiatedCommands: AssetCommandDefinition[] = (targetClass.commands || []).map(c => ({
      ...c,
      id: `cmd_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      displayName: AssetSyncService.resolveParameterTokens(c.displayName || c.name, params),
      target: AssetSyncService.resolveParameterTokens(c.target, params),
      value: AssetSyncService.resolveParameterTokens(c.value, params)
    }));

    const newEquipmentNode: AssetNode = {
      id: `equip_${Date.now()}`,
      name: instantiateConfig.instanceName.trim(),
      displayName: instantiateConfig.instanceName.trim(),
      type: 'equipment',
      enabled: true,
      pollingGroupId: targetClass.defaultPollingGroupId || pollingGroups[1]?.id,
      description: instantiateConfig.description || targetClass.description,
      parentId: instantiateConfig.parentNodeId || null,
      equipmentClassId: targetClass.id,
      parameters: params,
      commands: instantiatedCommands,
      tags: instantiatedTags,
      children: []
    };

    if (!instantiateConfig.parentNodeId) {
      saveHierarchy([...hierarchy, newEquipmentNode]);
    } else {
      const insertRecursive = (nodes: AssetNode[]): AssetNode[] => {
        return nodes.map(n => {
          if (n.id === instantiateConfig.parentNodeId) {
            return { ...n, children: [...(n.children || []), newEquipmentNode] };
          }
          if (n.children) return { ...n, children: insertRecursive(n.children) };
          return n;
        });
      };
      saveHierarchy(insertRecursive(hierarchy));
      setExpandedNodeIds(prev => new Set(prev).add(instantiateConfig.parentNodeId));
    }

    setSelectedNodeId(newEquipmentNode.id);
    setIsInstantiateModalOpen(false);
    setActiveTab('equipment_tree');
  };

  // ─── CLASS CRUD ────────────────────────────────────────────────────────────

  const handleOpenCreateClass = () => {
    setEditingClass({
      id: `class_${Date.now()}`,
      name: 'New Equipment Class',
      category: 'General Industrial',
      description: 'Standard equipment template with predefined telemetry and alarms',
      tags: [
        {
          tagId: 'tpl_status',
          tagName: 'Status',
          dataType: 'Boolean',
          source: { protocol: 'modbus', address: '', access: 'read' }
        },
        {
          tagId: 'tpl_speed_sp',
          tagName: 'Speed_SP',
          dataType: 'Float',
          unit: 'RPM',
          sourceType: 'static',
          staticConfig: { initialValue: 1450, persisted: true, storageTarget: 'local_storage' },
          source: { protocol: 'memory', address: '', access: 'read_write' }
        },
        {
          tagId: 'tpl_speed_pv',
          tagName: 'Speed_PV',
          dataType: 'Float',
          unit: 'RPM',
          source: { protocol: 'modbus', address: '', access: 'read' },
          historian: { enabled: true, logMode: 'periodic', intervalMs: 1000 },
          alarms: {
            enabled: true,
            alarmType: 'deviation',
            deviation: { setpointTagReference: 'Speed_SP', maxDelta: 50, priority: 'HIGH', message: 'Speed Deviation Trip!' }
          }
        }
      ]
    });
    setIsClassModalOpen(true);
  };

  const handleSaveClass = () => {
    if (!editingClass || !editingClass.name.trim()) return;
    const existingIdx = equipmentClasses.findIndex(c => c.id === editingClass.id);
    let updatedClasses: EquipmentClass[];
    if (existingIdx >= 0) {
      updatedClasses = [...equipmentClasses];
      updatedClasses[existingIdx] = editingClass;
    } else {
      updatedClasses = [...equipmentClasses, editingClass];
    }
    saveHierarchy(hierarchy, updatedClasses);
    setIsClassModalOpen(false);
  };

  const handleDeleteClass = (classId: string) => {
    if (window.confirm('Are you sure you want to delete this equipment class?')) {
      const filtered = equipmentClasses.filter(c => c.id !== classId);
      saveHierarchy(hierarchy, filtered);
    }
  };

  // ─── TAG MASTER HANDLERS ───────────────────────────────────────────────────

  const handleOpenAddTag = () => {
    setEditingTag({
      tagId: `tag_${Date.now()}`,
      tagName: 'New_Tag',
      path: selectedNode ? `${selectedNode.name}/New_Tag` : '',
      dataType: 'Float',
      unit: '',
      scanRateMs: 500,
      source: {
        protocol: 'modbus',
        address: '40001',
        pollIntervalMs: 500
      },
      historian: {
        enabled: false,
        logMode: 'periodic',
        intervalMs: 1000,
        retentionDays: 30
      },
      alarms: {
        enabled: false,
        alarmType: 'analog_4_limit',
        highHigh: { setpoint: 100, priority: 'CRITICAL', message: 'High-High Limit Exceeded!' },
        high: { setpoint: 80, priority: 'HIGH', message: 'High Limit Exceeded' }
      }
    });
    setTagModalActiveTab('general');
    setIsTagModalOpen(true);
  };

  const handleSaveTag = () => {
    if (!selectedNode || !editingTag) return;

    const updateTagsRecursive = (nodes: AssetNode[]): AssetNode[] => {
      return nodes.map(n => {
        if (n.id === selectedNode.id) {
          const existingTags = n.tags || [];
          const idx = existingTags.findIndex(t => t.tagId === editingTag.tagId);
          let newTags: AssetTagDefinition[];
          if (idx >= 0) {
            newTags = [...existingTags];
            newTags[idx] = editingTag;
          } else {
            newTags = [...existingTags, editingTag];
          }
          return { ...n, tags: newTags };
        }
        if (n.children) {
          return { ...n, children: updateTagsRecursive(n.children) };
        }
        return n;
      });
    };

    const newHierarchy = updateTagsRecursive(hierarchy);
    saveHierarchy(newHierarchy);

    // Initialize in runtime engines
    if (editingTag.sourceType === 'static' && editingTag.staticConfig) {
      staticTagService.setTagValue(
        editingTag.tagId,
        editingTag.path,
        editingTag.staticConfig.initialValue,
        editingTag.dataType
      );
    } else if (editingTag.sourceType === 'sql_query' && editingTag.sqlConfig) {
      sqlTagEngine.registerSqlTag(editingTag.tagId, editingTag.path, editingTag.sqlConfig);
    }

    setIsTagModalOpen(false);
  };

  const handleDeleteTag = (tagId: string) => {
    if (!selectedNode) return;
    const updateTagsRecursive = (nodes: AssetNode[]): AssetNode[] => {
      return nodes.map(n => {
        if (n.id === selectedNode.id) {
          return { ...n, tags: (n.tags || []).filter(t => t.tagId !== tagId) };
        }
        if (n.children) {
          return { ...n, children: updateTagsRecursive(n.children) };
        }
        return n;
      });
    };
    saveHierarchy(updateTagsRecursive(hierarchy));
  };

  // Render Tree Node Recursively
  const renderTreeNode = (node: AssetNode, level: number = 0) => {
    const isExpanded = expandedNodeIds.has(node.id);
    const isSelected = selectedNodeId === node.id;
    const hasChildren = node.children && node.children.length > 0;
    const tagCount = node.tags?.length || 0;

    return (
      <div key={node.id} className="select-none">
        <div
          onClick={() => setSelectedNodeId(node.id)}
          onContextMenu={e => handleOpenContextMenu(e, node)}
          className={`flex items-center space-x-1.5 px-2 py-1.5 rounded-lg cursor-pointer transition-all text-xs group ${
            isSelected
              ? 'bg-sky-500/20 border border-sky-500/40 text-sky-200 font-semibold'
              : 'hover:bg-slate-800/80 text-slate-300'
          }`}
          style={{ paddingLeft: `${Math.max(8, level * 16 + 8)}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                toggleExpand(node.id);
              }}
              className="w-4 h-4 flex items-center justify-center text-slate-400 hover:text-white"
            >
              <i className={`fas fa-caret-${isExpanded ? 'down' : 'right'} text-[11px]`} />
            </button>
          ) : (
            <span className="w-4" />
          )}
          <span className="shrink-0">{getNodeIcon(node.type)}</span>
          <span className="truncate flex-1">{node.name}</span>
          {tagCount > 0 && (
            <span className="text-[10px] font-mono font-bold bg-slate-800 text-slate-400 px-1.5 py-0.2 rounded border border-slate-700">
              {tagCount}
            </span>
          )}
          <button
            type="button"
            onClick={e => handleOpenContextMenu(e, node)}
            className="opacity-0 group-hover:opacity-100 p-1 hover:text-sky-300 text-slate-400 transition-opacity"
            title="Right-click for options"
          >
            <i className="fas fa-ellipsis-vertical text-[10px]" />
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div className="border-l border-slate-800 ml-4">
            {node.children!.map(child => renderTreeNode(child, level + 1))}
          </div>
        )}
      </div>
    );
  };

  // Categories for Equipment Classes
  const classCategories = useMemo(() => {
    const cats = new Set<string>();
    cats.add('All');
    for (const c of equipmentClasses) {
      if (c.category) cats.add(c.category);
    }
    return Array.from(cats);
  }, [equipmentClasses]);

  const filteredClasses = useMemo(() => {
    return equipmentClasses.filter(c => {
      const matchesCat = selectedCategory === 'All' || c.category === selectedCategory;
      const matchesSearch = !classSearchQuery ||
        c.name.toLowerCase().includes(classSearchQuery.toLowerCase()) ||
        (c.description && c.description.toLowerCase().includes(classSearchQuery.toLowerCase()));
      return matchesCat && matchesSearch;
    });
  }, [equipmentClasses, selectedCategory, classSearchQuery]);

  return (
    <div className="h-full flex flex-col bg-slate-950 text-slate-100 overflow-hidden font-sans">
      {/* Top Banner & Mode Switcher */}
      <div className="px-5 py-3 border-b border-slate-800 bg-slate-900/60 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-sky-500 to-indigo-600 flex items-center justify-center shadow-md">
            <i className="fas fa-sitemap text-white text-sm" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-white flex items-center space-x-2">
              <span>ISA-95 Asset Hierarchy & Master Tag Engine</span>
              <span className="text-[10px] bg-sky-500/20 text-sky-300 border border-sky-500/40 px-2 py-0.2 rounded-full font-mono font-bold">
                ISA-95 Unified
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">
              Right-click any node in the hierarchy to add child equipment, instantiate classes, or manage telemetry tags.
            </p>
          </div>
        </div>

        {/* View Switcher (TASC Asset Workbench Tabs) */}
        <div className="flex items-center space-x-1 bg-slate-800/80 p-1 rounded-xl border border-slate-700 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('equipment_tree')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'equipment_tree'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-sitemap" />
            <span>Equipment</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('equipment_classes')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'equipment_classes'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-cubes" />
            <span>Equipment Classes ({equipmentClasses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('polling_groups')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'polling_groups'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-gauge-high" />
            <span>Polling Groups ({pollingGroups.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('equipment_levels')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'equipment_levels'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-layer-group" />
            <span>Levels ({equipmentLevels.length})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('udm_registers'); refreshUdmData(); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'udm_registers'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-database" />
            <span>Data Registers ({udmRegisters.length})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('scheduler'); refreshUdmData(); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'scheduler'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-clock" />
            <span>Scheduler ({scadaSchedules.length})</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('triggers'); refreshUdmData(); }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center space-x-1.5 ${
              activeTab === 'triggers'
                ? 'bg-amber-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <i className="fas fa-bolt" />
            <span>Triggers ({scadaTriggers.length})</span>
          </button>
        </div>
      </div>

      {/* ─── TAB 1: EQUIPMENT HIERARCHY TREE VIEW ────────────────────────── */}
      {activeTab === 'equipment_tree' && (
        <div className="flex-1 flex overflow-hidden">
          {/* Left Column: ISA-95 Tree */}
          <div
            onContextMenu={e => handleOpenContextMenu(e, null)}
            className="w-80 border-r border-slate-800 bg-slate-900/40 flex flex-col"
          >
            <div className="p-3 border-b border-slate-800 flex items-center gap-2">
              <div className="relative flex-1">
                <i className="fas fa-search absolute left-2.5 top-2.5 text-slate-500 text-xs" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search equipment or tags..."
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <button
                type="button"
                onClick={() => handleContextAddChild('equipment')}
                title="Add Child Node"
                className="p-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs transition-colors shrink-0 flex items-center space-x-1"
              >
                <i className="fas fa-plus" />
              </button>
              <button
                type="button"
                onClick={() => handleContextInstantiateClass()}
                title="Instantiate Equipment Class"
                className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs transition-colors shrink-0 flex items-center space-x-1"
              >
                <i className="fas fa-bolt" />
              </button>
            </div>

            {/* Tree Scroll Area */}
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {hierarchy.map(node => renderTreeNode(node, 0))}
            </div>

            {/* Tree Quick Footer Tip */}
            <div className="p-2 border-t border-slate-800/80 bg-slate-950/50 text-[10px] text-slate-400 flex items-center justify-between">
              <span><i className="fas fa-mouse-pointer mr-1 text-sky-400" /> Right-click for options</span>
              <span className="font-mono">{allFlatNodes.length} Nodes</span>
            </div>
          </div>

          {/* Right Column: Workbench Multi-Tab Asset Inspector */}
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-950/60">
            {selectedNode ? (
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Selected Node Header with Canonical ac: Path */}
                <div className="p-4 border-b border-slate-800 bg-slate-900/30 flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center space-x-2 text-xs text-slate-400 mb-1 flex-wrap">
                      <span className="uppercase font-mono tracking-wider font-bold text-sky-400">
                        {selectedNode.type}
                      </span>
                      <span>•</span>
                      <button
                        type="button"
                        onClick={() => handleCopyAcPath(AssetSyncService.buildAcPath(hierarchy, selectedNode.id))}
                        className="inline-flex items-center space-x-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 px-2 py-0.5 rounded font-mono text-[11px] text-emerald-300 transition-colors"
                        title="Copy TASC Asset ac: path"
                      >
                        <i className="fas fa-link text-[9px] text-emerald-400" />
                        <span className="truncate max-w-md">{AssetSyncService.buildAcPath(hierarchy, selectedNode.id)}</span>
                        <i className={`fas ${copiedAcPath === AssetSyncService.buildAcPath(hierarchy, selectedNode.id) ? 'fa-check text-emerald-400' : 'fa-copy text-slate-400'} text-[9px]`} />
                      </button>
                      {selectedNode.equipmentClassId && (
                        <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-1.5 py-0.2 rounded font-mono text-[10px]">
                          Class: {equipmentClasses.find(c => c.id === selectedNode.equipmentClassId)?.name || 'Class Instance'}
                        </span>
                      )}
                      {selectedNode.enabled === false && (
                        <span className="bg-rose-500/20 text-rose-300 border border-rose-500/30 px-1.5 py-0.2 rounded font-mono text-[10px] font-bold">
                          DISABLED
                        </span>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-white flex items-center space-x-2">
                      {getNodeIcon(selectedNode.type)}
                      <span>{selectedNode.displayName || selectedNode.name}</span>
                    </h2>
                    {selectedNode.description && (
                      <p className="text-xs text-slate-400 mt-0.5">{selectedNode.description}</p>
                    )}
                  </div>

                  <div className="flex items-center space-x-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleContextInstantiateClass(selectedNode)}
                      className="px-3 py-1.5 bg-indigo-600/80 hover:bg-indigo-600 text-white text-xs font-semibold rounded-lg transition-all border border-indigo-500/40 flex items-center space-x-1.5"
                    >
                      <i className="fas fa-bolt" />
                      <span>Instantiate Class</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenAddTag}
                      className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg transition-all shadow-md flex items-center space-x-1.5"
                    >
                      <i className="fas fa-plus" />
                      <span>Add Property</span>
                    </button>
                  </div>
                </div>

                {/* Workbench Inspector Sub-Tabs (Properties | Commands | Parameters | General & Links) */}
                <div className="px-4 pt-2 border-b border-slate-800 bg-slate-900/20 flex items-center justify-between">
                  <div className="flex items-center space-x-1">
                    {([
                      { id: 'properties', label: `Properties (${selectedNode.tags?.length || 0})`, icon: 'fa-tags' },
                      { id: 'commands', label: `Commands (${selectedNode.commands?.length || 0})`, icon: 'fa-terminal' },
                      { id: 'parameters', label: `Parameters (${Object.keys(selectedNode.parameters || {}).length})`, icon: 'fa-sliders' },
                      { id: 'general', label: 'General & Links', icon: 'fa-gear' }
                    ] as const).map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setNodeInspectorTab(tab.id)}
                        className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors flex items-center space-x-1.5 ${
                          nodeInspectorTab === tab.id
                            ? 'border-sky-400 text-sky-300 bg-sky-500/10 rounded-t-lg'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <i className={`fas ${tab.icon} text-[11px]`} />
                        <span>{tab.label}</span>
                      </button>
                    ))}
                  </div>
                  {commandFeedback && (
                    <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 rounded-lg mb-1">
                      <i className="fas fa-check-circle mr-1.5" />
                      {commandFeedback}
                    </div>
                  )}
                </div>

                {/* INSPECTOR TAB 1: PROPERTIES (TASC Equipment Property) */}
                {nodeInspectorTab === 'properties' && (
                  <div className="flex-1 overflow-y-auto p-4">
                    <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/40">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                            <th className="py-2.5 px-3">Property Name</th>
                            <th className="py-2.5 px-3">Type / Range</th>
                            <th className="py-2.5 px-3">Units</th>
                            <th className="py-2.5 px-3">Source & Address</th>
                            <th className="py-2.5 px-3">Polling Group</th>
                            <th className="py-2.5 px-3">Historian</th>
                            <th className="py-2.5 px-3">Alarms</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {(selectedNode.tags || []).map(tag => {
                            const acPropPath = AssetSyncService.buildAcPath(hierarchy, selectedNode.id, tag.tagName);
                            const pg = pollingGroups.find(p => p.id === tag.pollingGroupId);
                            return (
                              <tr key={tag.tagId} className="hover:bg-slate-800/40 transition-colors">
                                <td className="py-2.5 px-3 font-semibold text-white font-mono">
                                  <div className="flex items-center space-x-2">
                                    <i className="fas fa-tag text-sky-400 text-[10px]" />
                                    <span>{tag.displayName || tag.tagName}</span>
                                    <button
                                      type="button"
                                      onClick={() => handleCopyAcPath(acPropPath)}
                                      className="text-slate-500 hover:text-emerald-400 transition-colors"
                                      title={`Copy ${acPropPath}`}
                                    >
                                      <i className={`fas ${copiedAcPath === acPropPath ? 'fa-check text-emerald-400' : 'fa-copy'} text-[10px]`} />
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 font-mono text-slate-300">
                                  <div>{tag.dataType}</div>
                                  {(tag.rangeMin !== undefined || tag.rangeMax !== undefined) && (
                                    <div className="text-[10px] text-slate-500">[{tag.rangeMin ?? '-∞'} .. {tag.rangeMax ?? '+∞'}]</div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-slate-400">{tag.unit || '—'}</td>
                                <td className="py-2.5 px-3 font-mono text-slate-300">
                                  {tag.sourceType === 'static' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                      STATIC: {String(tag.staticConfig?.initialValue ?? '0')}
                                    </span>
                                  ) : tag.sourceType === 'sql_query' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-bold">
                                      SQL: {tag.sqlConfig?.tableName || 'Custom'}
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[11px]">
                                      {tag.source.protocol.toUpperCase()}: {tag.source.address}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[11px] text-sky-300">
                                  {pg ? pg.name : `${tag.scanRateMs || 1000}ms`}
                                </td>
                                <td className="py-2.5 px-3">
                                  {tag.historian?.enabled ? (
                                    <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">
                                      Logging ({tag.historian.logMode})
                                    </span>
                                  ) : (
                                    <span className="text-slate-500 text-[11px]">Disabled</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3">
                                  {tag.alarms?.enabled ? (
                                    <span className="bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2 py-0.5 rounded-full font-mono text-[10px] font-bold">
                                      Armed ({tag.alarms.alarmType})
                                    </span>
                                  ) : (
                                    <span className="text-slate-500 text-[11px]">None</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right space-x-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTag(tag);
                                      setTagModalActiveTab('general');
                                      setIsTagModalOpen(true);
                                    }}
                                    className="text-slate-400 hover:text-sky-400 transition-colors p-1"
                                    title="Edit Property"
                                  >
                                    <i className="fas fa-pen-to-square text-xs" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTag(tag.tagId)}
                                    className="text-slate-400 hover:text-rose-400 transition-colors p-1"
                                    title="Delete Property"
                                  >
                                    <i className="fas fa-trash-can text-xs" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          {(!selectedNode.tags || selectedNode.tags.length === 0) && (
                            <tr>
                              <td colSpan={8} className="py-8 text-center text-slate-500 text-xs">
                                No properties configured under this node. Click <strong>+ Add Property</strong> or <strong>Instantiate Class</strong>.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* INSPECTOR TAB 2: EQUIPMENT COMMANDS (TASC Equipment Command) */}
                {nodeInspectorTab === 'commands' && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-slate-400">
                        Define operator commands bound to this asset (Open Display, Write Value, Load Trend, Ack Alarms).
                      </p>
                      <button
                        type="button"
                        onClick={() => setIsAddCommandOpen(!isAddCommandOpen)}
                        className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg flex items-center space-x-1.5"
                      >
                        <i className="fas fa-plus" />
                        <span>Add Command</span>
                      </button>
                    </div>

                    {isAddCommandOpen && (
                      <div className="p-3 bg-slate-900 border border-slate-700 rounded-xl grid grid-cols-1 md:grid-cols-5 gap-2 text-xs">
                        <input
                          type="text"
                          placeholder="Command Name (e.g. Open_Faceplate)"
                          value={newCommand.name || ''}
                          onChange={e => setNewCommand({ ...newCommand, name: e.target.value })}
                          className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
                        />
                        <select
                          value={newCommand.type || 'open_display'}
                          onChange={e => setNewCommand({ ...newCommand, type: e.target.value as AssetCommandType })}
                          className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
                        >
                          <option value="open_display">Open Display</option>
                          <option value="write_value">Write Value</option>
                          <option value="load_trend">Load Trend</option>
                          <option value="ack_alarms">Acknowledge Alarms</option>
                          <option value="execute_script">Execute Script</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Target (Screen ID / Tag)"
                          value={newCommand.target || ''}
                          onChange={e => setNewCommand({ ...newCommand, target: e.target.value })}
                          className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
                        />
                        <input
                          type="text"
                          placeholder="Value / Argument"
                          value={newCommand.value || ''}
                          onChange={e => setNewCommand({ ...newCommand, value: e.target.value })}
                          className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
                        />
                        <button
                          type="button"
                          onClick={handleAddNodeCommand}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg px-3 py-1.5"
                        >
                          Save Command
                        </button>
                      </div>
                    )}

                    <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/40">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                            <th className="py-2.5 px-3">Command</th>
                            <th className="py-2.5 px-3">Action Type</th>
                            <th className="py-2.5 px-3">Target</th>
                            <th className="py-2.5 px-3">Value</th>
                            <th className="py-2.5 px-3">Inherit</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {(selectedNode.commands || []).map(cmd => (
                            <tr key={cmd.id} className="hover:bg-slate-800/40">
                              <td className="py-2.5 px-3 font-mono font-semibold text-white">{cmd.displayName || cmd.name}</td>
                              <td className="py-2.5 px-3">
                                <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-mono text-[10px]">
                                  {cmd.type}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-300">{cmd.target || '—'}</td>
                              <td className="py-2.5 px-3 font-mono text-slate-300">{cmd.value || '—'}</td>
                              <td className="py-2.5 px-3 text-slate-400">{cmd.inherit !== false ? 'Yes' : 'No'}</td>
                              <td className="py-2.5 px-3 text-right space-x-2">
                                <button
                                  type="button"
                                  onClick={() => handleExecuteNodeCommand(cmd)}
                                  className="px-2 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 text-[10px] font-bold border border-emerald-500/40"
                                >
                                  <i className="fas fa-play mr-1" />Run
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteNodeCommand(cmd.id)}
                                  className="text-slate-400 hover:text-rose-400 p-1"
                                >
                                  <i className="fas fa-trash-can text-xs" />
                                </button>
                              </td>
                            </tr>
                          ))}
                          {(!selectedNode.commands || selectedNode.commands.length === 0) && (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-slate-500 text-xs">
                                No commands configured for this equipment node.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* INSPECTOR TAB 3: CLASS PARAMETERS (TASC Equipment Parameters) */}
                {nodeInspectorTab === 'parameters' && (
                  <div className="flex-1 overflow-y-auto p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-slate-400">
                        Parameter tokens (<code className="text-sky-300">&lt;&lt;Param&gt;&gt;</code>) resolved when instantiated from an Equipment Class.
                      </p>
                      {selectedNode.equipmentClassId && (
                        <button
                          type="button"
                          onClick={handleReapplyNodeParameters}
                          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg flex items-center space-x-1.5"
                        >
                          <i className="fas fa-rotate" />
                          <span>Re-apply Parameters from Class</span>
                        </button>
                      )}
                    </div>
                    <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/40 p-4 space-y-2.5">
                      {Object.entries(selectedNode.parameters || {}).length > 0 ? (
                        Object.entries(selectedNode.parameters || {}).map(([key, val]) => (
                          <div key={key} className="grid grid-cols-3 gap-3 items-center text-xs">
                            <div className="font-mono text-sky-300 font-bold">&lt;&lt;{key}&gt;&gt;</div>
                            <input
                              type="text"
                              value={val}
                              onChange={e => {
                                const nextVal = e.target.value;
                                saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({
                                  ...n,
                                  parameters: { ...(n.parameters || {}), [key]: nextVal }
                                })));
                              }}
                              className="col-span-2 bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100 font-mono"
                            />
                          </div>
                        ))
                      ) : (
                        <div className="text-center py-6 text-slate-500 text-xs">
                          No class parameters bound to this node. Instantiate an Equipment Class with parameters to configure tokens here.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* INSPECTOR TAB 4: GENERAL & EXTERNAL LINKS (TASC Equipment General) */}
                {nodeInspectorTab === 'general' && (
                  <div className="flex-1 overflow-y-auto p-4">
                    <div className="max-w-2xl bg-slate-900/50 border border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Display Name</label>
                          <input
                            type="text"
                            value={selectedNode.displayName ?? selectedNode.name}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, displayName: e.target.value })))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Custom Identifier</label>
                          <input
                            type="text"
                            value={selectedNode.customIdentifier || ''}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, customIdentifier: e.target.value })))}
                            placeholder="e.g. EQ-101-A"
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100 font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Polling Group</label>
                          <select
                            value={selectedNode.pollingGroupId || ''}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, pollingGroupId: e.target.value })))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100"
                          >
                            <option value="">(Inherit / Default)</option>
                            {pollingGroups.map(pg => (
                              <option key={pg.id} value={pg.id}>{pg.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Equipment Level</label>
                          <select
                            value={selectedNode.levelId || ''}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, levelId: e.target.value })))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100"
                          >
                            <option value="">{selectedNode.type}</option>
                            {equipmentLevels.map(lvl => (
                              <option key={lvl.id} value={lvl.id}>{lvl.name}</option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-end pb-1">
                          <label className="flex items-center space-x-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedNode.enabled !== false}
                              onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, enabled: e.target.checked })))}
                              className="rounded border-slate-600 bg-slate-950 text-sky-500"
                            />
                            <span className="font-semibold text-slate-200">Asset Enabled</span>
                          </label>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-800">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">External Link Type</label>
                          <select
                            value={selectedNode.externalLinkType || 'display'}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, externalLinkType: e.target.value as any })))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100"
                          >
                            <option value="display">HMI Screen / Display</option>
                            <option value="trend">Trend Historian View</option>
                            <option value="alarm">Alarm Summary</option>
                            <option value="url">External URL / Manual</option>
                          </select>
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase mb-1">Linked Target (Screen / URL)</label>
                          <select
                            value={selectedNode.externalLink || ''}
                            onChange={e => saveHierarchy(updateNodeById(hierarchy, selectedNode.id, n => ({ ...n, externalLink: e.target.value })))}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-slate-100"
                          >
                            <option value="">-- Select Linked HMI Display --</option>
                            {(appState.dashboards || []).map(d => (
                              <option key={d.dashboardId} value={d.dashboardId}>{d.dashboardName}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-slate-500 text-xs">
                Select an equipment node from the hierarchy tree to inspect and configure properties, commands, and parameters.
              </div>
            )}
          </div>
        </div>
      )}


      {/* ─── TAB 2: EQUIPMENT CLASSES MANAGEMENT VIEW ────────────────────── */}
      {activeTab === 'equipment_classes' && (
        <div className="flex-1 flex flex-col overflow-hidden p-5">
          {/* Header Bar with Search, Category Filter, and Add Class */}
          <div className="flex items-center justify-between pb-4 border-b border-slate-800 gap-4">
            <div className="flex items-center space-x-3 flex-1">
              <div className="relative w-72">
                <i className="fas fa-search absolute left-3 top-2.5 text-slate-500 text-xs" />
                <input
                  type="text"
                  value={classSearchQuery}
                  onChange={e => setClassSearchQuery(e.target.value)}
                  placeholder="Search equipment classes..."
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>

              {/* Category Badges */}
              <div className="flex items-center space-x-1.5 overflow-x-auto">
                {classCategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                      selectedCategory === cat
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-400'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenCreateClass}
              className="px-4 py-2 bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white text-xs font-bold rounded-xl shadow-lg transition-all flex items-center space-x-2"
            >
              <i className="fas fa-plus" />
              <span>Create Equipment Class</span>
            </button>
          </div>

          {/* Equipment Classes Grid */}
          <div className="flex-1 overflow-y-auto pt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredClasses.map(cls => (
              <div
                key={cls.id}
                className="bg-slate-900/70 border border-slate-800 hover:border-sky-500/50 rounded-2xl p-4 flex flex-col justify-between transition-all group shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-full">
                      {cls.category || 'Standard Class'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded-md border border-slate-700">
                      {cls.tags?.length || 0} Props · {(cls.parameters || []).length} Params · {(cls.commands || []).length} Cmds
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-white group-hover:text-sky-300 transition-colors flex items-center space-x-2">
                    <i className="fas fa-cubes text-sky-400 text-sm" />
                    <span>{cls.name}</span>
                  </h3>
                  {cls.folder && (
                    <div className="text-[10px] font-mono text-sky-400/80 mt-0.5">
                      <i className="fas fa-folder-open mr-1" />{cls.folder}
                    </div>
                  )}
                  {cls.description && (
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2">{cls.description}</p>
                  )}

                  {(cls.parameters && cls.parameters.length > 0) && (
                    <div className="mt-2.5 flex flex-wrap gap-1">
                      {cls.parameters.map(p => (
                        <span key={p.name} className="text-[10px] font-mono bg-sky-500/10 text-sky-300 border border-sky-500/30 px-1.5 py-0.5 rounded">
                          &lt;&lt;{p.name}&gt;&gt; = {p.defaultValue || '""'}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Predefined Tags Preview */}
                  <div className="mt-3.5 space-y-1 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800/80">
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                      <span>Predefined Class Telemetry</span>
                      <span>Protocol</span>
                    </div>
                    {cls.tags.slice(0, 4).map((t, idx) => (
                      <div key={idx} className="flex items-center justify-between text-xs font-mono text-slate-300">
                        <span className="flex items-center space-x-1.5">
                          <i className="fas fa-tag text-[9px] text-sky-400" />
                          <span>{t.tagName}</span>
                          <span className="text-[10px] text-slate-500">({t.dataType})</span>
                        </span>
                        <span className="text-[10px] text-slate-400">{t.source.protocol.toUpperCase()}</span>
                      </div>
                    ))}
                    {cls.tags.length > 4 && (
                      <div className="text-[10px] text-slate-500 text-center pt-1 font-mono">
                        + {cls.tags.length - 4} more parameters...
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingClass(cls);
                        setIsClassModalOpen(true);
                      }}
                      className="p-1.5 hover:text-sky-400 text-slate-400 transition-colors"
                      title="Edit Class"
                    >
                      <i className="fas fa-pen-to-square text-xs" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteClass(cls.id)}
                      className="p-1.5 hover:text-rose-400 text-slate-400 transition-colors"
                      title="Delete Class"
                    >
                      <i className="fas fa-trash-can text-xs" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const { updatedNodes, count } = AssetSyncService.propagateClassToInstances(hierarchy, cls);
                        saveHierarchy(updatedNodes);
                        setCommandFeedback(`Propagated "${cls.name}" to ${count} linked instance(s).`);
                        setTimeout(() => setCommandFeedback(null), 3500);
                      }}
                      className="p-1.5 hover:text-emerald-400 text-slate-400 transition-colors"
                      title="Propagate Class Changes to All Linked Instances"
                    >
                      <i className="fas fa-rotate text-xs" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const initialParams: Record<string, string> = {};
                      (cls.parameters || []).forEach(p => {
                        initialParams[p.name] = p.defaultValue || '';
                      });
                      const initialAssignments: Record<string, { address: string; protocol: string }> = {};
                      cls.tags.forEach(t => {
                        initialAssignments[t.tagId] = { address: t.source?.address || '', protocol: t.source?.protocol || 'modbus' };
                      });

                      setInstantiateConfig({
                        classId: cls.id,
                        parentNodeId: selectedNodeId || hierarchy[0]?.id || '',
                        instanceName: `${cls.name.replace(/\s+Class$/, '')}_01`,
                        addressPrefix: '',
                        description: cls.description || '',
                        parameterValues: initialParams,
                        tagAssignments: initialAssignments
                      });
                      setIsInstantiateModalOpen(true);
                    }}
                    className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg shadow-md transition-all flex items-center space-x-1.5"
                  >
                    <i className="fas fa-bolt" />
                    <span>Instantiate to Tree</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


      {/* ─── TAB 3: POLLING GROUPS (TASC Polling Groups) ────────────────── */}
      {activeTab === 'polling_groups' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-white">System Configuration — Polling Groups</h2>
              <p className="text-xs text-slate-400">Named scan-rate profiles assigned to Equipment Nodes and Properties (TASC Polling Group).</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const newPg: AssetPollingGroup = {
                  id: `pg_${Date.now()}`,
                  name: `Custom (${pollingGroups.length + 1})`,
                  description: 'Custom scan rate group',
                  scanRateMs: 1000,
                  timeoutMs: 5000,
                  groupSize: 64
                };
                saveHierarchy(hierarchy, equipmentClasses, [...pollingGroups, newPg], equipmentLevels);
              }}
              className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg flex items-center space-x-1.5"
            >
              <i className="fas fa-plus" />
              <span>Add Polling Group</span>
            </button>
          </div>
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Group Name</th>
                  <th className="py-2.5 px-3">Scan Rate (ms)</th>
                  <th className="py-2.5 px-3">Timeout (ms)</th>
                  <th className="py-2.5 px-3">Group Size</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {pollingGroups.map(pg => (
                  <tr key={pg.id} className="hover:bg-slate-800/30">
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={pg.name}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.map(x => x.id === pg.id ? { ...x, name: e.target.value } : x), equipmentLevels)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-semibold w-44"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="number"
                        value={pg.scanRateMs}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.map(x => x.id === pg.id ? { ...x, scanRateMs: Number(e.target.value) || 1000 } : x), equipmentLevels)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-sky-300 font-mono w-24"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="number"
                        value={pg.timeoutMs || 5000}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.map(x => x.id === pg.id ? { ...x, timeoutMs: Number(e.target.value) || 5000 } : x), equipmentLevels)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-300 font-mono w-24"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="number"
                        value={pg.groupSize || 64}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.map(x => x.id === pg.id ? { ...x, groupSize: Number(e.target.value) || 64 } : x), equipmentLevels)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-300 font-mono w-20"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={pg.description || ''}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.map(x => x.id === pg.id ? { ...x, description: e.target.value } : x), equipmentLevels)}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-300 w-full"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => saveHierarchy(hierarchy, equipmentClasses, pollingGroups.filter(x => x.id !== pg.id), equipmentLevels)}
                        className="text-slate-400 hover:text-rose-400 p-1"
                        title="Delete Polling Group"
                      >
                        <i className="fas fa-trash-can text-xs" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}


      {/* ─── TAB 4: EQUIPMENT LEVELS (TASC Equipment Levels) ────────────── */}
      {activeTab === 'equipment_levels' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-white">System Configuration — Equipment Levels</h2>
              <p className="text-xs text-slate-400">ISA-95 & custom hierarchy level definitions (TASC Equipment Level).</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const newLvl: AssetEquipmentLevel = {
                  id: `lvl_${Date.now()}`,
                  name: `Level_${equipmentLevels.length + 1}`,
                  description: 'Custom hierarchy level',
                  enableNested: true,
                  icon: 'fa-cube',
                  sortOrder: equipmentLevels.length + 1
                };
                saveHierarchy(hierarchy, equipmentClasses, pollingGroups, [...equipmentLevels, newLvl]);
              }}
              className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg flex items-center space-x-1.5"
            >
              <i className="fas fa-plus" />
              <span>Add Equipment Level</span>
            </button>
          </div>
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Order</th>
                  <th className="py-2.5 px-3">Level Name</th>
                  <th className="py-2.5 px-3">Enable Nested</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {equipmentLevels.map(lvl => (
                  <tr key={lvl.id} className="hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-mono text-slate-400 w-16">{lvl.sortOrder ?? '—'}</td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={lvl.name}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups, equipmentLevels.map(x => x.id === lvl.id ? { ...x, name: e.target.value } : x))}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-semibold w-44"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="checkbox"
                        checked={lvl.enableNested !== false}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups, equipmentLevels.map(x => x.id === lvl.id ? { ...x, enableNested: e.target.checked } : x))}
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        value={lvl.description || ''}
                        onChange={e => saveHierarchy(hierarchy, equipmentClasses, pollingGroups, equipmentLevels.map(x => x.id === lvl.id ? { ...x, description: e.target.value } : x))}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-300 w-full"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => saveHierarchy(hierarchy, equipmentClasses, pollingGroups, equipmentLevels.filter(x => x.id !== lvl.id))}
                        className="text-slate-400 hover:text-rose-400 p-1"
                        title="Delete Level"
                      >
                        <i className="fas fa-trash-can text-xs" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}


      {/* ─── TAB 5: UDM REGISTERS & SQLITE STATIC TAGS ────────────────────── */}
      {activeTab === 'udm_registers' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-white">TASC Data Registers &amp; SQLite Static Tags</h2>
              <p className="text-xs text-slate-400">Persisted in <code className="text-emerald-300">data/tasc_scada.sqlite</code> (TASC Register &amp; Static Memory Engine).</p>
            </div>
            <button
              type="button"
              onClick={refreshUdmData}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg flex items-center space-x-1.5"
            >
              <i className="fas fa-rotate" />
              <span>Refresh SQLite</span>
            </button>
          </div>

          {/* Add New UDM Register */}
          <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-6 gap-2 text-xs">
            <input
              type="text"
              placeholder="Register Name (e.g. Batch_Setpoint)"
              value={newRegForm.name}
              onChange={e => setNewRegForm({ ...newRegForm, name: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <select
              value={newRegForm.registerType}
              onChange={e => setNewRegForm({ ...newRegForm, registerType: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              <option value="memory">Memory Register</option>
              <option value="expression">Expression</option>
              <option value="group_counter">Group Counter</option>
            </select>
            <select
              value={newRegForm.dataType}
              onChange={e => setNewRegForm({ ...newRegForm, dataType: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              <option value="Float">Float</option>
              <option value="Integer">Integer</option>
              <option value="Boolean">Boolean</option>
              <option value="String">String</option>
            </select>
            <input
              type="text"
              placeholder="Initial Value"
              value={newRegForm.initialValue}
              onChange={e => setNewRegForm({ ...newRegForm, initialValue: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <input
              type="text"
              placeholder="Description"
              value={newRegForm.description}
              onChange={e => setNewRegForm({ ...newRegForm, description: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newRegForm.name.trim()) return;
                const id = `udm_${newRegForm.name.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now().toString().slice(-4)}`;
                await fetch('/api/udm/registers', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id, ...newRegForm, name: newRegForm.name.trim(), path: `udm:${newRegForm.name.trim()}`, currentValue: newRegForm.initialValue })
                });
                setNewRegForm({ name: '', dataType: 'Float', initialValue: '0', registerType: 'memory', expression: '', description: '' });
                refreshUdmData();
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg px-3 py-1.5"
            >
              + Add Register
            </button>
          </div>

          {/* TASC Data Registers Table */}
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Register Name</th>
                  <th className="py-2.5 px-3">Path</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Current Value (Live SQLite)</th>
                  <th className="py-2.5 px-3">Updated</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {udmRegisters.map(reg => (
                  <tr key={reg.id} className="hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-semibold text-white font-mono">{reg.name}</td>
                    <td className="py-2 px-3 font-mono text-emerald-300">{reg.path}</td>
                    <td className="py-2 px-3 font-mono text-slate-300">{reg.registerType} ({reg.dataType})</td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        defaultValue={reg.currentValue}
                        onBlur={async e => {
                          if (e.target.value !== reg.currentValue) {
                            await fetch('/api/udm/registers', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ ...reg, currentValue: e.target.value })
                            });
                            refreshUdmData();
                          }
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-sky-300 font-mono w-32"
                      />
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-400">{reg.updatedAt ? new Date(reg.updatedAt).toLocaleTimeString() : '—'}</td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/udm/registers/${encodeURIComponent(reg.id)}`, { method: 'DELETE' });
                          refreshUdmData();
                        }}
                        className="text-slate-400 hover:text-rose-400 p-1"
                      >
                        <i className="fas fa-trash-can text-xs" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* SQLite Static Asset Tags Live Table */}
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <div className="px-3 py-2 bg-slate-800/60 border-b border-slate-700 text-xs font-bold text-sky-300 flex items-center justify-between">
              <span>SQLite Static Asset Tags ({staticTagService.getAllStaticTags().length})</span>
              <span className="text-[10px] font-mono text-slate-400">Persisted in static_tags table</span>
            </div>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2 px-3">Path</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Live Value</th>
                  <th className="py-2 px-3">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {staticTagService.getAllStaticTags().map(st => (
                  <tr key={st.tagId} className="hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-mono text-emerald-300">{st.path}</td>
                    <td className="py-2 px-3 font-mono text-slate-300">{st.dataType}</td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        defaultValue={String(st.value)}
                        onBlur={e => {
                          staticTagService.setTagValue(st.tagId, st.path, e.target.value, st.dataType);
                          refreshUdmData();
                        }}
                        className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-mono w-28"
                      />
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-400">{new Date(st.updatedAt).toLocaleTimeString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 6: SCHEDULER (TASC Scheduler) ─────────────────────────────── */}
      {activeTab === 'scheduler' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-white">SCADA Scheduler (TASC Scheduler Engine)</h2>
              <p className="text-xs text-slate-400">Drives Periodic Historian logging, scheduled tag writes, and trigger execution in SQLite.</p>
            </div>
            <button
              type="button"
              onClick={refreshUdmData}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg"
            >
              <i className="fas fa-rotate mr-1.5" />Refresh
            </button>
          </div>

          <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-6 gap-2 text-xs">
            <input
              type="text"
              placeholder="Schedule Name"
              value={newSchedForm.name}
              onChange={e => setNewSchedForm({ ...newSchedForm, name: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            />
            <select
              value={newSchedForm.scheduleType}
              onChange={e => setNewSchedForm({ ...newSchedForm, scheduleType: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              <option value="interval">Periodic Interval</option>
              <option value="daily">Daily (HH:MM)</option>
              <option value="weekly">Weekly</option>
            </select>
            <input
              type="number"
              min={500}
              step={500}
              placeholder="Interval (ms)"
              value={newSchedForm.intervalMs}
              onChange={e => setNewSchedForm({ ...newSchedForm, intervalMs: parseInt(e.target.value, 10) || 5000 })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <select
              value={newSchedForm.targetAction}
              onChange={e => setNewSchedForm({ ...newSchedForm, targetAction: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              <option value="log_historian">Log Historian</option>
              <option value="write_tag">Write Tag / Register</option>
              <option value="fire_trigger">Fire Trigger</option>
            </select>
            <input
              type="text"
              placeholder="Target Tag/ID (optional)"
              value={newSchedForm.targetTagId}
              onChange={e => setNewSchedForm({ ...newSchedForm, targetTagId: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <button
              type="button"
              onClick={async () => {
                if (!newSchedForm.name.trim()) return;
                const id = `sched_${Date.now()}`;
                await fetch('/api/udm/schedules', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id, ...newSchedForm, enabled: true })
                });
                setNewSchedForm({ name: '', scheduleType: 'interval', intervalMs: 5000, timeOfDay: '08:00', targetAction: 'log_historian', targetTagId: '', targetValue: '', description: '' });
                refreshUdmData();
              }}
              className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg px-3 py-1.5"
            >
              + Add Schedule
            </button>
          </div>

          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Schedule</th>
                  <th className="py-2.5 px-3">Type / Timing</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Enabled</th>
                  <th className="py-2.5 px-3">Run Count / Last Run</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {scadaSchedules.map(s => (
                  <tr key={s.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-3 font-semibold text-white">{s.name}</td>
                    <td className="py-2.5 px-3 font-mono text-sky-300">{s.scheduleType === 'interval' ? `Every ${s.intervalMs}ms` : `${s.scheduleType} @ ${s.timeOfDay}`}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{s.targetAction} {s.targetTagId ? `(${s.targetTagId})` : '(All)'}</td>
                    <td className="py-2.5 px-3">
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={async e => {
                          await fetch('/api/udm/schedules', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ ...s, enabled: e.target.checked })
                          });
                          refreshUdmData();
                        }}
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                      {s.runCount} runs {s.lastRunAt ? `· ${new Date(s.lastRunAt).toLocaleTimeString()}` : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/udm/schedules/${encodeURIComponent(s.id)}/run`, { method: 'POST' });
                          refreshUdmData();
                        }}
                        className="px-2 py-1 rounded bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 text-[10px] font-bold border border-emerald-500/40"
                      >
                        <i className="fas fa-play mr-1" />Run Now
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/udm/schedules/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
                          refreshUdmData();
                        }}
                        className="text-slate-400 hover:text-rose-400 p-1"
                      >
                        <i className="fas fa-trash-can text-xs" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── TAB 7: TRIGGERS & SQLITE HISTORIAN SAMPLES ────────────────────── */}
      {activeTab === 'triggers' && (
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold text-white">Event &amp; Data-Change Triggers (TASC Trigger Engine)</h2>
              <p className="text-xs text-slate-400">Evaluates <code className="text-amber-300">on_change</code>, <code className="text-amber-300">deadband</code>, and threshold conditions on SQLite tags &amp; logs Historian samples.</p>
            </div>
            <button
              type="button"
              onClick={refreshUdmData}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg"
            >
              <i className="fas fa-rotate mr-1.5" />Refresh
            </button>
          </div>

          <div className="p-3 bg-slate-900/60 border border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-6 gap-2 text-xs">
            <input
              type="text"
              placeholder="Trigger Name"
              value={newTrigForm.name}
              onChange={e => setNewTrigForm({ ...newTrigForm, name: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            />
            <input
              type="text"
              placeholder="Source Tag ID or Path"
              value={newTrigForm.sourceTagId}
              onChange={e => setNewTrigForm({ ...newTrigForm, sourceTagId: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <select
              value={newTrigForm.operator}
              onChange={e => setNewTrigForm({ ...newTrigForm, operator: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            >
              <option value="on_change">on_change (Any Change)</option>
              <option value="deadband">deadband (&Delta; &ge; N)</option>
              <option value=">">&gt; (Greater Than)</option>
              <option value="<">&lt; (Less Than)</option>
              <option value="==">== (Equal)</option>
            </select>
            <input
              type="text"
              placeholder={newTrigForm.operator === 'deadband' ? 'Deadband (e.g. 0.5)' : 'Compare Value'}
              value={newTrigForm.operator === 'deadband' ? String(newTrigForm.deadband) : newTrigForm.compareValue}
              onChange={e => newTrigForm.operator === 'deadband'
                ? setNewTrigForm({ ...newTrigForm, deadband: parseFloat(e.target.value) || 0 })
                : setNewTrigForm({ ...newTrigForm, compareValue: e.target.value })
              }
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
            />
            <select
              value={newTrigForm.actionType}
              onChange={e => setNewTrigForm({ ...newTrigForm, actionType: e.target.value })}
              className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-100"
            >
              <option value="log_historian">Log Historian Sample</option>
              <option value="write_tag">Write Target Tag</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                if (!newTrigForm.name.trim() || !newTrigForm.sourceTagId.trim()) return;
                const id = `trg_${Date.now()}`;
                await fetch('/api/udm/triggers', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ id, ...newTrigForm, enabled: true })
                });
                setNewTrigForm({ name: '', triggerType: 'data_change', sourceTagId: '', operator: 'on_change', compareValue: '', deadband: 0.5, actionType: 'log_historian', targetTagId: '', targetValue: '' });
                refreshUdmData();
              }}
              className="bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg px-3 py-1.5"
            >
              + Add Trigger
            </button>
          </div>

          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-800/80 border-b border-slate-700 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2.5 px-3">Trigger Name</th>
                  <th className="py-2.5 px-3">Source Tag</th>
                  <th className="py-2.5 px-3">Condition</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Fires</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {scadaTriggers.map(tr => (
                  <tr key={tr.id} className="hover:bg-slate-800/30">
                    <td className="py-2 px-3 font-semibold text-white">{tr.name}</td>
                    <td className="py-2 px-3 font-mono text-emerald-300">{tr.sourceTagId}</td>
                    <td className="py-2 px-3 font-mono text-amber-300">
                      {tr.operator} {tr.operator === 'deadband' ? `(${tr.deadband})` : tr.compareValue}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-300">{tr.actionType}</td>
                    <td className="py-2 px-3 font-mono text-slate-400">{tr.fireCount}</td>
                    <td className="py-2 px-3 text-right space-x-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/udm/triggers/${encodeURIComponent(tr.id)}/fire`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                          refreshUdmData();
                        }}
                        className="px-2 py-1 rounded bg-amber-600/30 hover:bg-amber-600 text-amber-200 text-[10px] font-bold border border-amber-500/40"
                      >
                        <i className="fas fa-bolt mr-1" />Fire
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`/api/udm/triggers/${encodeURIComponent(tr.id)}`, { method: 'DELETE' });
                          refreshUdmData();
                        }}
                        className="text-slate-400 hover:text-rose-400 p-1"
                      >
                        <i className="fas fa-trash-can text-xs" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Live SQLite Historian Samples */}
          <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/50">
            <div className="px-3 py-2 bg-slate-800/60 border-b border-slate-700 text-xs font-bold text-emerald-300 flex items-center justify-between">
              <span>Recent SQLite Historian Samples (historian_samples)</span>
              <span className="text-[10px] font-mono text-slate-400">Latest {historianSamples.length} rows</span>
            </div>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold uppercase text-[10px]">
                  <th className="py-2 px-3">Tag Path</th>
                  <th className="py-2 px-3">Value</th>
                  <th className="py-2 px-3">Log Mode</th>
                  <th className="py-2 px-3">Trigger / Schedule</th>
                  <th className="py-2 px-3">Recorded At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {historianSamples.map(s => (
                  <tr key={s.id} className="hover:bg-slate-800/30">
                    <td className="py-1.5 px-3 font-mono text-sky-300">{s.tagPath}</td>
                    <td className="py-1.5 px-3 font-mono text-white font-bold">{s.value}</td>
                    <td className="py-1.5 px-3 font-mono text-emerald-300">{s.logMode}</td>
                    <td className="py-1.5 px-3 font-mono text-slate-400">{s.triggerId || '—'}</td>
                    <td className="py-1.5 px-3 font-mono text-[10px] text-slate-400">{new Date(s.recordedAt).toLocaleTimeString()}</td>
                  </tr>
                ))}
                {historianSamples.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500 text-xs">
                      No historian samples logged yet. Create a static tag and run a Schedule or fire a Trigger.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── RIGHT CLICK CONTEXT MENU ─────────────────────────────────────── */}
      {contextMenuPos && (
        <div
          ref={contextMenuRef}
          className="fixed z-50 bg-slate-900 border border-slate-700 shadow-2xl rounded-xl py-1 w-60 text-xs text-slate-200 animate-fadeIn"
          style={{ top: `${contextMenuPos.y}px`, left: `${contextMenuPos.x}px` }}
        >
          <div className="px-3 py-1.5 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-sky-400 flex items-center justify-between">
            <span>{contextMenuNode ? contextMenuNode.name : 'Asset Hierarchy Root'}</span>
            <span className="text-[9px] text-slate-500">{contextMenuNode?.type || 'root'}</span>
          </div>

          <button
            type="button"
            onClick={() => handleContextAddChild('equipment')}
            className="w-full text-left px-3 py-2 hover:bg-sky-600/20 hover:text-sky-300 flex items-center space-x-2 transition-colors"
          >
            <i className="fas fa-gears w-4 text-cyan-400" />
            <span>Add Child Equipment</span>
          </button>

          <button
            type="button"
            onClick={() => handleContextAddChild('area')}
            className="w-full text-left px-3 py-2 hover:bg-sky-600/20 hover:text-sky-300 flex items-center space-x-2 transition-colors"
          >
            <i className="fas fa-cubes w-4 text-emerald-400" />
            <span>Add Child Area / Line</span>
          </button>

          <button
            type="button"
            onClick={() => handleContextAddChild('folder')}
            className="w-full text-left px-3 py-2 hover:bg-sky-600/20 hover:text-sky-300 flex items-center space-x-2 transition-colors"
          >
            <i className="fas fa-folder w-4 text-amber-400" />
            <span>Add Child Folder</span>
          </button>

          <div className="my-1 border-t border-slate-800" />

          <button
            type="button"
            onClick={() => handleContextInstantiateClass()}
            className="w-full text-left px-3 py-2 hover:bg-indigo-600/20 hover:text-indigo-300 flex items-center space-x-2 transition-colors"
          >
            <i className="fas fa-bolt w-4 text-indigo-400" />
            <span>Instantiate from Class...</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (contextMenuNode) setSelectedNodeId(contextMenuNode.id);
              handleOpenAddTag();
              setContextMenuPos(null);
            }}
            className="w-full text-left px-3 py-2 hover:bg-sky-600/20 hover:text-sky-300 flex items-center space-x-2 transition-colors"
          >
            <i className="fas fa-tag w-4 text-sky-400" />
            <span>Add Asset Tag...</span>
          </button>

          {contextMenuNode && (
            <>
              <div className="my-1 border-t border-slate-800" />

              <button
                type="button"
                onClick={handleContextEditNode}
                className="w-full text-left px-3 py-2 hover:bg-slate-800 flex items-center space-x-2 transition-colors"
              >
                <i className="fas fa-pen-to-square w-4 text-slate-400" />
                <span>Rename / Edit Node</span>
              </button>

              <button
                type="button"
                onClick={handleContextDuplicateNode}
                className="w-full text-left px-3 py-2 hover:bg-slate-800 flex items-center space-x-2 transition-colors"
              >
                <i className="fas fa-copy w-4 text-slate-400" />
                <span>Duplicate Equipment</span>
              </button>

              <button
                type="button"
                onClick={handleContextDeleteNode}
                className="w-full text-left px-3 py-2 hover:bg-rose-900/30 hover:text-rose-400 flex items-center space-x-2 transition-colors text-rose-400"
              >
                <i className="fas fa-trash-can w-4" />
                <span>Delete Node</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* ─── NODE CREATE / EDIT MODAL ─────────────────────────────────────── */}
      {isNodeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-slate-800 bg-slate-950/50 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-600/30 border border-sky-500/40 flex items-center justify-center text-sky-300">
                  <i className="fas fa-sitemap" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {nodeModalMode === 'create' ? 'Create New Hierarchy Node' : 'Edit Hierarchy Node'}
                  </h3>
                  <p className="text-[11px] text-slate-400">ISA-95 Equipment Hierarchy</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNodeModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <i className="fas fa-xmark text-sm" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Node Name</label>
                <input
                  type="text"
                  value={nodeFormData.name}
                  onChange={e => setNodeFormData({ ...nodeFormData, name: e.target.value })}
                  placeholder="e.g. Boiler_02 or Line_04"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Node Type (ISA-95)</label>
                  <select
                    value={nodeFormData.type}
                    onChange={e => setNodeFormData({ ...nodeFormData, type: e.target.value as AssetNodeType })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-sky-500 font-semibold"
                  >
                    <option value="enterprise">Enterprise</option>
                    <option value="site">Site / Plant</option>
                    <option value="area">Area / Section</option>
                    <option value="line">Production Line</option>
                    <option value="equipment">Equipment / Machine</option>
                    <option value="folder">Folder / Group</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Parent Node</label>
                  <select
                    value={nodeFormData.parentId || ''}
                    disabled={nodeModalMode === 'edit'}
                    onChange={e => setNodeFormData({ ...nodeFormData, parentId: e.target.value || null })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-sky-500"
                  >
                    <option value="">[Root Enterprise Level]</option>
                    {allFlatNodes.map(n => (
                      <option key={n.id} value={n.id}>
                        {n.path} ({n.type})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Description (Optional)</label>
                <textarea
                  rows={2}
                  value={nodeFormData.description}
                  onChange={e => setNodeFormData({ ...nodeFormData, description: e.target.value })}
                  placeholder="e.g. Primary High Pressure Steam Boiler Unit"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 resize-none focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div className="p-3.5 border-t border-slate-800 flex items-center justify-end space-x-2 bg-slate-950/40">
              <button
                type="button"
                onClick={() => setIsNodeModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveNode}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-xl shadow-md flex items-center space-x-1.5"
              >
                <i className="fas fa-check" />
                <span>{nodeModalMode === 'create' ? 'Create Node' : 'Save Changes'}</span>
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ─── INSTANTIATE CLASS MODAL ──────────────────────────────────────── */}
      {isInstantiateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-slate-800 bg-slate-950/50 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-300">
                  <i className="fas fa-bolt" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Instantiate Equipment Class</h3>
                  <p className="text-[11px] text-slate-400">Generate full equipment instance with preconfigured tags</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsInstantiateModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <i className="fas fa-xmark text-sm" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Select Equipment Class</label>
                <select
                  value={instantiateConfig.classId}
                  onChange={e => {
                    const cls = equipmentClasses.find(c => c.id === e.target.value);
                    const newParams: Record<string, string> = {};
                    const newAssignments: Record<string, { address: string; protocol: string }> = {};
                    if (cls) {
                      (cls.parameters || []).forEach(p => {
                        newParams[p.name] = p.defaultValue || '';
                      });
                      cls.tags.forEach(t => {
                        newAssignments[t.tagId] = { address: t.source?.address || '', protocol: t.source?.protocol || 'modbus' };
                      });
                    }
                    setInstantiateConfig({
                      ...instantiateConfig,
                      classId: e.target.value,
                      instanceName: cls ? `${cls.name.replace(/\s+Class$/, '')}_01` : instantiateConfig.instanceName,
                      description: cls?.description || '',
                      parameterValues: newParams,
                      tagAssignments: newAssignments
                    });
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-bold focus:outline-none focus:border-indigo-500"
                >
                  {equipmentClasses.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.tags.length} Predefined Tags)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">New Instance Name</label>
                  <input
                    type="text"
                    value={instantiateConfig.instanceName}
                    onChange={e => setInstantiateConfig({ ...instantiateConfig, instanceName: e.target.value })}
                    placeholder="e.g. Pump_02"
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Target Parent Node</label>
                  <select
                    value={instantiateConfig.parentNodeId}
                    onChange={e => setInstantiateConfig({ ...instantiateConfig, parentNodeId: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-indigo-500"
                  >
                    {allFlatNodes.map(n => (
                      <option key={n.id} value={n.id}>
                        {n.path}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Class Parameters (<<Token>> Substitution) */}
              {(() => {
                const targetCls = equipmentClasses.find(c => c.id === instantiateConfig.classId);
                if (!targetCls || !targetCls.parameters || targetCls.parameters.length === 0) return null;
                return (
                  <div className="bg-slate-950/70 border border-sky-500/30 rounded-xl p-3 space-y-2">
                    <div className="text-[11px] font-bold text-sky-300 uppercase flex items-center justify-between">
                      <span>Class Parameters (&lt;&lt;Token&gt;&gt; Substitution)</span>
                      <span className="text-[10px] font-mono text-slate-400">TASC Asset Engine</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {targetCls.parameters.map(param => (
                        <div key={param.name}>
                          <label className="block text-[10px] font-mono text-sky-300 mb-0.5">
                            &lt;&lt;{param.name}&gt;&gt;
                          </label>
                          <input
                            type="text"
                            value={instantiateConfig.parameterValues?.[param.name] ?? param.defaultValue ?? ''}
                            onChange={e => setInstantiateConfig({
                              ...instantiateConfig,
                              parameterValues: {
                                ...(instantiateConfig.parameterValues || {}),
                                [param.name]: e.target.value
                              }
                            })}
                            placeholder={param.description || param.defaultValue}
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-100 font-mono text-xs focus:outline-none focus:border-sky-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Address Prefix (Optional)</label>
                <input
                  type="text"
                  value={instantiateConfig.addressPrefix}
                  onChange={e => setInstantiateConfig({ ...instantiateConfig, addressPrefix: e.target.value })}
                  placeholder="e.g. plant/pumps/2/ or Modbus offset prefix"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Tag Assignment Table */}
              {(() => {
                const targetCls = equipmentClasses.find(c => c.id === instantiateConfig.classId);
                if (!targetCls) return null;
                return (
                  <div className="flex flex-col space-y-2 mt-2">
                    <div className="text-[11px] font-bold text-indigo-300 uppercase flex items-center justify-between">
                      <span>Tag Address Assignments ({targetCls.tags.length})</span>
                    </div>
                    <div className="border border-slate-800 rounded-lg overflow-hidden bg-slate-950 max-h-48 overflow-y-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold text-[10px]">
                            <th className="py-1.5 px-2">Tag Name</th>
                            <th className="py-1.5 px-2">Protocol</th>
                            <th className="py-1.5 px-2">Address / Driver Tag Binding</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {targetCls.tags.map((t) => {
                            const assignment = instantiateConfig.tagAssignments[t.tagId] || { address: '', protocol: 'modbus' };
                            return (
                              <tr key={t.tagId} className="hover:bg-slate-900/50">
                                <td className="py-1.5 px-2 font-mono text-slate-300">
                                  {t.tagName}
                                </td>
                                <td className="py-1.5 px-2">
                                  <select
                                    value={assignment.protocol}
                                    onChange={(e) => {
                                      setInstantiateConfig({
                                        ...instantiateConfig,
                                        tagAssignments: {
                                          ...instantiateConfig.tagAssignments,
                                            [t.tagId]: { ...assignment, protocol: e.target.value }
                                        }
                                      })
                                    }}
                                    className="bg-slate-900 border border-slate-700 rounded px-1 py-1 text-slate-200 text-[10px]"
                                  >
                                    <option value="modbus">Modbus</option>
                                    <option value="opcua">OPC UA</option>
                                    <option value="mqtt">MQTT</option>
                                    <option value="memory">Memory / SP</option>
                                  </select>
                                </td>
                                <td className="py-1.5 px-2 flex space-x-1">
                                  <input
                                    type="text"
                                    value={assignment.address}
                                    onChange={(e) => {
                                      setInstantiateConfig({
                                        ...instantiateConfig,
                                        tagAssignments: {
                                          ...instantiateConfig.tagAssignments,
                                            [t.tagId]: { ...assignment, address: e.target.value }
                                        }
                                      })
                                    }}
                                    placeholder="Enter address..."
                                    className="flex-1 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-100 font-mono text-xs focus:outline-none focus:border-indigo-500"
                                  />
                                  {appState.driverTags && appState.driverTags.length > 0 && (
                                    <select
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          setInstantiateConfig({
                                            ...instantiateConfig,
                                            tagAssignments: {
                                              ...instantiateConfig.tagAssignments,
                                                [t.tagId]: { ...assignment, address: e.target.value }
                                            }
                                          })
                                        }
                                      }}
                                      className="w-24 bg-slate-900 border border-slate-700 rounded px-1 py-1 text-slate-300 text-[10px]"
                                      title="Select from Driver Tags"
                                    >
                                      <option value="">Driver Tags...</option>
                                      {appState.driverTags.map(dt => (
                                        <option key={dt.id} value={dt.address}>
                                          {dt.name}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="p-3.5 border-t border-slate-800 flex items-center justify-end space-x-2 bg-slate-950/40">
              <button
                type="button"
                onClick={() => setIsInstantiateModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteInstantiate}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-md flex items-center space-x-1.5"
              >
                <i className="fas fa-bolt" />
                <span>Instantiate Equipment</span>
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ─── CLASS EDITOR MODAL ───────────────────────────────────────────── */}
      {isClassModalOpen && editingClass && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-800 bg-slate-950/50 flex items-center justify-between">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-indigo-300">
                  <i className="fas fa-share-nodes" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Equipment Class Template Editor</h3>
                  <p className="text-[11px] text-slate-400">Define reusable machine structure and telemetry parameters</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsClassModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <i className="fas fa-xmark text-sm" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs overflow-y-auto flex-1">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Class Name</label>
                  <input
                    type="text"
                    value={editingClass.name}
                    onChange={e => setEditingClass({ ...editingClass, name: e.target.value })}
                    placeholder="e.g. Centrifugal Chiller Class"
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Category</label>
                  <input
                    type="text"
                    value={editingClass.category || ''}
                    onChange={e => setEditingClass({ ...editingClass, category: e.target.value })}
                    placeholder="e.g. Rotating Machinery / HVAC"
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Description</label>
                <input
                  type="text"
                  value={editingClass.description || ''}
                  onChange={e => setEditingClass({ ...editingClass, description: e.target.value })}
                  placeholder="e.g. Standard VFD Motor drive telemetry and fault protection"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Class Tags Editor */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-300 uppercase">Predefined Parameter Tags ({editingClass.tags.length})</span>
                  <button
                    type="button"
                    onClick={() => {
                      const newTplTag = {
                        tagId: `tpl_tag_${Date.now()}`,
                        tagName: `Param_${editingClass.tags.length + 1}`,
                        dataType: 'Float' as const,
                        unit: '',
                        source: { protocol: 'modbus' as const, address: '', access: 'read' as const }
                      };
                      setEditingClass({
                        ...editingClass,
                        tags: [...editingClass.tags, newTplTag]
                      });
                    }}
                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-[11px] font-semibold flex items-center space-x-1"
                  >
                    <i className="fas fa-plus text-[10px]" />
                    <span>Add Tag Template</span>
                  </button>
                </div>

                <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-900 border-b border-slate-800 text-slate-400 font-bold uppercase text-[10px]">
                        <th className="py-2 px-2.5">Tag Name</th>
                        <th className="py-2 px-2.5">Data Type</th>
                        <th className="py-2 px-2.5">Unit</th>
                        <th className="py-2 px-2.5">Default Protocol</th>
                        <th className="py-2 px-2.5 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {editingClass.tags.map((t, idx) => (
                        <tr key={idx} className="hover:bg-slate-900/50">
                          <td className="py-1.5 px-2.5">
                            <input
                              type="text"
                              value={t.tagName}
                              onChange={e => {
                                const copy = [...editingClass.tags];
                                copy[idx] = { ...copy[idx], tagName: e.target.value };
                                setEditingClass({ ...editingClass, tags: copy });
                              }}
                              className="bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-100 font-mono text-xs w-28"
                            />
                          </td>
                          <td className="py-1.5 px-2.5">
                            <select
                              value={t.dataType}
                              onChange={e => {
                                const copy = [...editingClass.tags];
                                copy[idx] = { ...copy[idx], dataType: e.target.value as any };
                                setEditingClass({ ...editingClass, tags: copy });
                              }}
                              className="bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200 text-xs"
                            >
                              <option value="Float">Float</option>
                              <option value="Integer">Integer</option>
                              <option value="Boolean">Boolean</option>
                              <option value="String">String</option>
                            </select>
                          </td>
                          <td className="py-1.5 px-2.5">
                            <input
                              type="text"
                              value={t.unit || ''}
                              onChange={e => {
                                const copy = [...editingClass.tags];
                                copy[idx] = { ...copy[idx], unit: e.target.value };
                                setEditingClass({ ...editingClass, tags: copy });
                              }}
                              placeholder="RPM, °C, bar"
                              className="bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-100 font-mono text-xs w-16"
                            />
                          </td>
                          <td className="py-1.5 px-2.5">
                            <select
                              value={t.source.protocol}
                              onChange={e => {
                                const copy = [...editingClass.tags];
                                copy[idx] = {
                                  ...copy[idx],
                                  source: { ...copy[idx].source, protocol: e.target.value as any }
                                };
                                setEditingClass({ ...editingClass, tags: copy });
                              }}
                              className="bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-slate-200 text-xs"
                            >
                              <option value="modbus">Modbus</option>
                              <option value="opcua">OPC UA</option>
                              <option value="mqtt">MQTT</option>
                              <option value="memory">Memory / SP</option>
                            </select>
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const copy = editingClass.tags.filter((_, i) => i !== idx);
                                setEditingClass({ ...editingClass, tags: copy });
                              }}
                              className="text-slate-500 hover:text-rose-400 p-1"
                            >
                              <i className="fas fa-trash-can text-xs" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="p-3.5 border-t border-slate-800 flex items-center justify-end space-x-2 bg-slate-950/40">
              <button
                type="button"
                onClick={() => setIsClassModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveClass}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl shadow-md flex items-center space-x-1.5"
              >
                <i className="fas fa-check" />
                <span>Save Equipment Class</span>
              </button>
            </div>
          </div>
        </div>
      )}


      {/* ─── TAG MASTER MULTI-TAB PROPERTY SHEET MODAL ────────────────────── */}
      {isTagModalOpen && editingTag && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-600/30 border border-sky-500/40 flex items-center justify-center text-sky-300">
                  <i className="fas fa-tag" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Asset Tag Master Property Sheet</h3>
                  <p className="text-[11px] text-slate-400">
                    Node: <span className="text-sky-300 font-mono">{selectedNode?.name}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsTagModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 transition-colors"
              >
                <i className="fas fa-xmark text-sm" />
              </button>
            </div>

            {/* Property Sheet Tabs */}
            <div className="flex border-b border-slate-800 bg-slate-950/30 px-4">
              {[
                { id: 'general', label: '1. General', icon: 'fa-sliders' },
                { id: 'source', label: '2. Driver & SQL Source', icon: 'fa-plug' },
                { id: 'historian', label: '3. Trend Historian', icon: 'fa-chart-line' },
                { id: 'alarms', label: '4. Alarm Engine', icon: 'fa-bell' }
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTagModalActiveTab(t.id as any)}
                  className={`px-4 py-2.5 text-xs font-semibold border-b-2 transition-all flex items-center space-x-1.5 ${
                    tagModalActiveTab === t.id
                      ? 'border-sky-500 text-sky-400 bg-sky-500/10'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <i className={`fas ${t.icon}`} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            {/* Tab Contents */}
            <div className="p-5 overflow-y-auto flex-1 text-xs">
              {/* TAB 1: GENERAL */}
              {tagModalActiveTab === 'general' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Tag Name</label>
                      <input
                        type="text"
                        value={editingTag.tagName}
                        onChange={e =>
                          setEditingTag({
                            ...editingTag,
                            tagName: e.target.value,
                            path: `${selectedNode?.name || 'Plant'}/${e.target.value}`
                          })
                        }
                        placeholder="e.g. Supply_Temp"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Data Type</label>
                      <select
                        value={editingTag.dataType}
                        onChange={e => setEditingTag({ ...editingTag, dataType: e.target.value as any })}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                      >
                        <option value="Float">Float (Analog IEEE-754)</option>
                        <option value="Integer">Integer (16/32-bit)</option>
                        <option value="Boolean">Boolean (Digital 0/1)</option>
                        <option value="String">String (ASCII Text)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Engineering Units</label>
                      <input
                        type="text"
                        value={editingTag.unit || ''}
                        onChange={e => setEditingTag({ ...editingTag, unit: e.target.value })}
                        placeholder="e.g. °C, bar, RPM, kW"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Scan Rate (ms)</label>
                      <input
                        type="number"
                        value={editingTag.scanRateMs || 500}
                        onChange={e => setEditingTag({ ...editingTag, scanRateMs: parseInt(e.target.value) || 500 })}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Description</label>
                    <textarea
                      rows={2}
                      value={editingTag.description || ''}
                      onChange={e => setEditingTag({ ...editingTag, description: e.target.value })}
                      placeholder="e.g. Evaporator Chilled Water Supply Temperature"
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 resize-none focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              )}

              {/* TAB 2: SOURCE */}
              {tagModalActiveTab === 'source' && (
                <div className="space-y-4">
                  {/* Source Type Selector */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 mb-1.5 uppercase">
                      Tag Telemetry Source Type
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingTag({ ...editingTag, sourceType: 'driver' })}
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center space-x-1.5 transition-all ${
                          !editingTag.sourceType || editingTag.sourceType === 'driver' || editingTag.sourceType === 'mqtt'
                            ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <i className="fas fa-plug text-xs" />
                        <span>Live Driver / MQTT</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditingTag({
                            ...editingTag,
                            sourceType: 'static',
                            staticConfig: editingTag.staticConfig || {
                              initialValue: '1450',
                              persisted: true,
                              storageTarget: 'local_storage'
                            }
                          })
                        }
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center space-x-1.5 transition-all ${
                          editingTag.sourceType === 'static'
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <i className="fas fa-cube text-xs" />
                        <span>Static Local Setpoint</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditingTag({
                            ...editingTag,
                            sourceType: 'sql_query',
                            sqlConfig: editingTag.sqlConfig || {
                              queryMode: 'cell_lookup',
                              tableName: 'recipes',
                              columnName: 'target_speed',
                              keyColumn: 'recipe_id',
                              keyValue: '1',
                              pollIntervalMs: 5000,
                              writable: true
                            }
                          })
                        }
                        className={`py-2 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center space-x-1.5 transition-all ${
                          editingTag.sourceType === 'sql_query'
                            ? 'bg-purple-500/20 border-purple-500/50 text-purple-300 shadow-sm'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <i className="fas fa-table-cells text-xs" />
                        <span>SQL Cell Query</span>
                      </button>
                    </div>
                  </div>

                  {/* 1. Live Driver / MQTT Configuration */}
                  {(!editingTag.sourceType || editingTag.sourceType === 'driver' || editingTag.sourceType === 'mqtt') && (
                    <div className="space-y-3 p-3.5 bg-slate-950/80 border border-slate-800 rounded-xl">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Protocol</label>
                          <select
                            value={editingTag.source.protocol}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                source: { ...editingTag.source, protocol: e.target.value as any }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500 text-xs"
                          >
                            <option value="modbus">Modbus TCP / RTU</option>
                            <option value="opcua">OPC UA Client</option>
                            <option value="mqtt">MQTT JSON / Sparkplug</option>
                            <option value="memory">Internal Simulation Tag</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Poll Interval (ms)</label>
                          <input
                            type="number"
                            value={editingTag.source.pollIntervalMs || 500}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                source: { ...editingTag.source, pollIntervalMs: parseInt(e.target.value) || 500 }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Address / NodeId / Topic</label>
                        <input
                          type="text"
                          value={editingTag.source.address}
                          onChange={e =>
                            setEditingTag({
                              ...editingTag,
                              source: { ...editingTag.source, address: e.target.value }
                            })
                          }
                          placeholder="e.g. 40001 or ns=2;s=Pump1.Speed or plant/pumps/1/speed"
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500 text-xs"
                        />
                      </div>
                    </div>
                  )}

                  {/* 2. Static Local Tag Configuration */}
                  {editingTag.sourceType === 'static' && (
                    <div className="space-y-3 p-3.5 bg-slate-950/80 border border-emerald-950/50 rounded-xl">
                      <div className="flex items-center space-x-2 text-emerald-400 text-xs font-bold uppercase">
                        <i className="fas fa-cube" />
                        <span>Local SCADA Memory Register & Setpoint</span>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Initial / Default Value</label>
                          <input
                            type="text"
                            value={String(editingTag.staticConfig?.initialValue ?? '')}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                staticConfig: {
                                  persisted: editingTag.staticConfig?.persisted ?? true,
                                  initialValue: e.target.value,
                                  storageTarget: 'local_storage'
                                }
                              })
                            }
                            placeholder="e.g. 1200 or 7.5 or true"
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-emerald-500 text-xs"
                          />
                        </div>
                        <div className="flex flex-col justify-end pb-2">
                          <label className="flex items-center space-x-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingTag.staticConfig?.persisted ?? true}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  staticConfig: {
                                    initialValue: editingTag.staticConfig?.initialValue ?? '0',
                                    persisted: e.target.checked,
                                    storageTarget: 'local_storage'
                                  }
                                })
                              }
                              className="w-4 h-4 accent-emerald-500 rounded"
                            />
                            <span className="text-xs text-slate-200 font-medium">Persist across Studio reloads (IndexedDB / SQLite)</span>
                          </label>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        This tag will act as an internal memory setpoint. You can compare live driver tags against this setpoint in HMI Dynics or Alarm deviation checks.
                      </p>
                    </div>
                  )}

                  {/* 3. SQL Database Cell Configuration */}
                  {editingTag.sourceType === 'sql_query' && (
                    <div className="space-y-3 p-3.5 bg-slate-950/80 border border-purple-950/50 rounded-xl">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center space-x-2 text-purple-400 text-xs font-bold uppercase">
                          <i className="fas fa-table-cells" />
                          <span>Database SQL Cell Query</span>
                        </div>
                        <div className="flex items-center space-x-1.5">
                          <span className="text-[10px] text-slate-400">Mode:</span>
                          <select
                            value={editingTag.sqlConfig?.queryMode || 'cell_lookup'}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                sqlConfig: {
                                  ...(editingTag.sqlConfig || { pollIntervalMs: 5000 }),
                                  queryMode: e.target.value as any
                                }
                              })
                            }
                            className="bg-slate-900 border border-slate-700 text-slate-200 text-[11px] rounded px-2 py-1"
                          >
                            <option value="cell_lookup">Direct Cell Mapping</option>
                            <option value="scalar_query">Custom SQL Query</option>
                          </select>
                        </div>
                      </div>

                      {editingTag.sqlConfig?.queryMode === 'cell_lookup' ? (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Table Name</label>
                            <input
                              type="text"
                              value={editingTag.sqlConfig?.tableName || ''}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  sqlConfig: { ...editingTag.sqlConfig!, queryMode: 'cell_lookup', tableName: e.target.value }
                                })
                              }
                              placeholder="e.g. recipes"
                              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Value Column</label>
                            <input
                              type="text"
                              value={editingTag.sqlConfig?.columnName || ''}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  sqlConfig: { ...editingTag.sqlConfig!, queryMode: 'cell_lookup', columnName: e.target.value }
                                })
                              }
                              placeholder="e.g. target_speed"
                              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Key Column</label>
                            <input
                              type="text"
                              value={editingTag.sqlConfig?.keyColumn || ''}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  sqlConfig: { ...editingTag.sqlConfig!, queryMode: 'cell_lookup', keyColumn: e.target.value }
                                })
                              }
                              placeholder="e.g. recipe_id"
                              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Key Value</label>
                            <input
                              type="text"
                              value={editingTag.sqlConfig?.keyValue || ''}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  sqlConfig: { ...editingTag.sqlConfig!, queryMode: 'cell_lookup', keyValue: e.target.value }
                                })
                              }
                              placeholder="e.g. 1"
                              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1.5 font-mono text-slate-100"
                            />
                          </div>
                        </div>
                      ) : (
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Scalar SQL Statement</label>
                          <textarea
                            rows={2}
                            value={editingTag.sqlConfig?.customQuery || ''}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                sqlConfig: { ...editingTag.sqlConfig!, queryMode: 'scalar_query', customQuery: e.target.value }
                              })
                            }
                            placeholder="SELECT target_rpm FROM plant_recipes WHERE active = 1 LIMIT 1;"
                            className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-2 font-mono text-xs text-purple-300 resize-none"
                          />
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1">
                        <label className="flex items-center space-x-2 cursor-pointer text-xs text-slate-300">
                          <input
                            type="checkbox"
                            checked={editingTag.sqlConfig?.writable ?? true}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                sqlConfig: { ...editingTag.sqlConfig!, writable: e.target.checked }
                              })
                            }
                            className="w-3.5 h-3.5 accent-purple-500 rounded"
                          />
                          <span>Bi-directional Write-Back (executes SQL UPDATE on write)</span>
                        </label>

                        <div className="flex items-center space-x-1.5 text-xs text-slate-400">
                          <span>Poll:</span>
                          <input
                            type="number"
                            value={editingTag.sqlConfig?.pollIntervalMs || 5000}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                sqlConfig: { ...editingTag.sqlConfig!, pollIntervalMs: parseInt(e.target.value) || 5000 }
                              })
                            }
                            className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-slate-200 text-xs"
                          />
                          <span>ms</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: HISTORIAN */}
              {tagModalActiveTab === 'historian' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 bg-slate-950 border border-slate-800 rounded-xl">
                    <div>
                      <strong className="block text-xs text-white">Enable Trend Historian Logging</strong>
                      <span className="text-[11px] text-slate-400">Persist samples into SQLite Historian &amp; Time-Series Store</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={editingTag.historian?.enabled || false}
                      onChange={e =>
                        setEditingTag({
                          ...editingTag,
                          historian: {
                            ...(editingTag.historian || { logMode: 'periodic', intervalMs: 5000, deadband: 0.5, retentionDays: 90 }),
                            enabled: e.target.checked
                          }
                        })
                      }
                      className="w-4 h-4 accent-emerald-500 rounded"
                    />
                  </div>

                  {editingTag.historian?.enabled && (
                    <div className="space-y-3 p-3 bg-slate-950/60 border border-slate-800 rounded-xl">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Logging Mode</label>
                          <select
                            value={editingTag.historian.logMode}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                historian: { ...editingTag.historian!, logMode: e.target.value as any }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                          >
                            <option value="periodic">Periodic (Scheduler / Fixed Interval)</option>
                            <option value="on_change">On Change (Deadband COV)</option>
                            <option value="triggered">Triggered (Event / Condition)</option>
                          </select>
                        </div>

                        {editingTag.historian.logMode === 'periodic' ? (
                          <div>
                            <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Periodic Interval (ms)</label>
                            <input
                              type="number"
                              min={500}
                              step={500}
                              value={editingTag.historian.intervalMs || 5000}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  historian: { ...editingTag.historian!, intervalMs: Math.max(500, parseInt(e.target.value, 10) || 5000) }
                                })
                              }
                              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                            />
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Change Deadband</label>
                            <input
                              type="number"
                              step="0.01"
                              value={editingTag.historian.deadband || 0}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  historian: { ...editingTag.historian!, deadband: parseFloat(e.target.value) || 0 }
                                })
                              }
                              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                            />
                          </div>
                        )}
                      </div>

                      {editingTag.historian.logMode === 'periodic' && (
                        <div>
                          <label className="block text-[11px] font-bold text-indigo-300 mb-1 uppercase">Linked Scheduler (TASC Scheduler)</label>
                          <select
                            value={editingTag.historian.scheduleId || ''}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                historian: { ...editingTag.historian!, scheduleId: e.target.value }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono text-xs"
                          >
                            <option value="">-- Built-in Interval Timer --</option>
                            {scadaSchedules.map(s => (
                              <option key={s.id} value={s.id}>{s.name} ({s.intervalMs}ms)</option>
                            ))}
                          </select>
                        </div>
                      )}

                      {editingTag.historian.logMode === 'on_change' && (
                        <div className="text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                          <i className="fas fa-info-circle mr-1.5" />
                          <strong>On-Change (COV):</strong> Evaluates every write/poll; records to SQLite only when <code>|new - last| &ge; {editingTag.historian.deadband || 0}</code> (or boolean/string state changes).
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-amber-300 mb-1 uppercase">Linked Trigger (Optional)</label>
                          <select
                            value={editingTag.historian.triggerId || ''}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                historian: { ...editingTag.historian!, triggerId: e.target.value }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono text-xs"
                          >
                            <option value="">-- None --</option>
                            {scadaTriggers.map(tr => (
                              <option key={tr.id} value={tr.id}>{tr.name} ({tr.operator})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Retention (Days)</label>
                          <input
                            type="number"
                            min={1}
                            value={editingTag.historian.retentionDays || 90}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                historian: { ...editingTag.historian!, retentionDays: parseInt(e.target.value, 10) || 90 }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: ALARMS */}
              {tagModalActiveTab === 'alarms' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 bg-slate-950 border border-slate-800 rounded-xl">
                    <div>
                      <strong className="block text-xs text-white">Enable Alarm Engine Thresholds</strong>
                      <span className="text-[11px] text-slate-400">Select HI / HI+HIHI / LO / LO+LOLO / 4-Limit / Digital / Deviation</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={editingTag.alarms?.enabled || false}
                      onChange={e =>
                        setEditingTag({
                          ...editingTag,
                          alarms: {
                            ...(editingTag.alarms || { alarmType: 'analog_4_limit' }),
                            enabled: e.target.checked
                          }
                        })
                      }
                      className="w-4 h-4 accent-amber-500 rounded"
                    />
                  </div>

                  {editingTag.alarms?.enabled && (
                    <div className="space-y-3 p-3 bg-slate-950/60 border border-slate-800 rounded-xl">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-sky-300 mb-1 uppercase">Alarm Limit Mode</label>
                          <select
                            value={editingTag.alarms.alarmType || 'analog_4_limit'}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                alarms: { ...editingTag.alarms!, alarmType: e.target.value as any }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-semibold text-xs focus:outline-none focus:border-sky-500"
                          >
                            <option value="hi_only">HI Only</option>
                            <option value="hi_hihi">HI + HIHI</option>
                            <option value="lo_only">LO Only</option>
                            <option value="lo_lolo">LO + LOLO</option>
                            <option value="analog_4_limit">HIHI + HI + LO + LOLO (4-Limit)</option>
                            <option value="digital_state">Digital State (0 / 1 Fault)</option>
                            <option value="deviation">Setpoint Deviation (PV vs SP)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-300 mb-1 uppercase">Alarm Deadband</label>
                          <input
                            type="number"
                            step="0.1"
                            value={editingTag.alarms.deadband || 0}
                            onChange={e =>
                              setEditingTag({
                                ...editingTag,
                                alarms: { ...editingTag.alarms!, deadband: parseFloat(e.target.value) || 0 }
                              })
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono text-xs"
                          />
                        </div>
                      </div>

                      {/* HIHI & HI Inputs */}
                      {['hi_only', 'hi_hihi', 'analog_4_limit'].includes(editingTag.alarms.alarmType || 'analog_4_limit') && (
                        <div className="grid grid-cols-2 gap-3">
                          {['hi_hihi', 'analog_4_limit'].includes(editingTag.alarms.alarmType || 'analog_4_limit') && (
                            <div>
                              <label className="block text-[11px] font-bold text-rose-400 mb-1 uppercase">
                                High-High (HIHI) Limit
                              </label>
                              <input
                                type="number"
                                value={editingTag.alarms.highHigh?.setpoint ?? 0}
                                onChange={e =>
                                  setEditingTag({
                                    ...editingTag,
                                    alarms: {
                                      ...editingTag.alarms!,
                                      highHigh: {
                                        setpoint: parseFloat(e.target.value) || 0,
                                        priority: 'CRITICAL',
                                        message: `${editingTag.tagName} Critically High (HIHI)!`
                                      }
                                    }
                                  })
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-rose-500"
                              />
                            </div>
                          )}
                          <div>
                            <label className="block text-[11px] font-bold text-amber-400 mb-1 uppercase">
                              High (HI) Limit
                            </label>
                            <input
                              type="number"
                              value={editingTag.alarms.high?.setpoint ?? 0}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  alarms: {
                                    ...editingTag.alarms!,
                                    high: {
                                      setpoint: parseFloat(e.target.value) || 0,
                                      priority: 'HIGH',
                                      message: `${editingTag.tagName} High Warning (HI)`
                                    }
                                  }
                                })
                              }
                              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-amber-500"
                            />
                          </div>
                        </div>
                      )}

                      {/* LO & LOLO Inputs */}
                      {['lo_only', 'lo_lolo', 'analog_4_limit'].includes(editingTag.alarms.alarmType || 'analog_4_limit') && (
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-bold text-sky-400 mb-1 uppercase">
                              Low (LO) Limit
                            </label>
                            <input
                              type="number"
                              value={editingTag.alarms.low?.setpoint ?? 0}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  alarms: {
                                    ...editingTag.alarms!,
                                    low: {
                                      setpoint: parseFloat(e.target.value) || 0,
                                      priority: 'MID',
                                      message: `${editingTag.tagName} Low Warning (LO)`
                                    }
                                  }
                                })
                              }
                              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                            />
                          </div>
                          {['lo_lolo', 'analog_4_limit'].includes(editingTag.alarms.alarmType || 'analog_4_limit') && (
                            <div>
                              <label className="block text-[11px] font-bold text-indigo-400 mb-1 uppercase">
                                Low-Low (LOLO) Limit
                              </label>
                              <input
                                type="number"
                                value={editingTag.alarms.lowLow?.setpoint ?? 0}
                                onChange={e =>
                                  setEditingTag({
                                    ...editingTag,
                                    alarms: {
                                      ...editingTag.alarms!,
                                      lowLow: {
                                        setpoint: parseFloat(e.target.value) || 0,
                                        priority: 'CRITICAL',
                                        message: `${editingTag.tagName} Critically Low (LOLO)!`
                                      }
                                    }
                                  })
                                }
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-slate-100 font-mono focus:outline-none focus:border-indigo-500"
                              />
                            </div>
                          )}
                        </div>
                      )}

                      {/* Digital State Fault */}
                      {editingTag.alarms.alarmType === 'digital_state' && (
                        <div className="grid grid-cols-2 gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl text-xs">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Fault Trigger State</label>
                            <select
                              value={String(editingTag.alarms.digitalFault?.triggerValue ?? 1)}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  alarms: {
                                    ...editingTag.alarms!,
                                    digitalFault: {
                                      triggerValue: e.target.value === '0' ? 0 : 1,
                                      priority: 'CRITICAL',
                                      message: editingTag.alarms?.digitalFault?.message || `${editingTag.tagName} Digital Fault!`
                                    }
                                  }
                                })
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                            >
                              <option value="1">1 (TRUE / Active Fault)</option>
                              <option value="0">0 (FALSE / Loss of Signal)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Fault Message</label>
                            <input
                              type="text"
                              value={editingTag.alarms.digitalFault?.message || ''}
                              onChange={e =>
                                setEditingTag({
                                  ...editingTag,
                                  alarms: {
                                    ...editingTag.alarms!,
                                    digitalFault: {
                                      triggerValue: editingTag.alarms?.digitalFault?.triggerValue ?? 1,
                                      priority: 'CRITICAL',
                                      message: e.target.value
                                    }
                                  }
                                })
                              }
                              placeholder={`${editingTag.tagName} Fault!`}
                              className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-slate-100"
                            />
                          </div>
                        </div>
                      )}

                      {/* Deviation Alarm from Setpoint Tag */}
                      {editingTag.alarms.alarmType === 'deviation' && (
                        <div className="p-3 bg-slate-900 border border-slate-800 rounded-xl space-y-2">
                          <div className="flex items-center space-x-1.5 text-xs font-bold text-sky-300 uppercase">
                            <i className="fas fa-scale-unbalanced text-xs" />
                            <span>Setpoint Deviation Alarm (PV vs SP Delta)</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Setpoint Tag Reference</label>
                              <input
                                type="text"
                                value={editingTag.alarms.deviation?.setpointTagReference || ''}
                                onChange={e =>
                                  setEditingTag({
                                    ...editingTag,
                                    alarms: {
                                      ...editingTag.alarms!,
                                      deviation: {
                                        setpointTagReference: e.target.value,
                                        maxDelta: editingTag.alarms?.deviation?.maxDelta || 10,
                                        priority: 'HIGH',
                                        message: `${editingTag.tagName} deviated from setpoint!`
                                      }
                                    }
                                  })
                                }
                                placeholder="e.g. ac:Daikin Global/Plant/Chiller_01/Target_SP"
                                className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Max Delta (Trip Tolerance)</label>
                              <input
                                type="number"
                                value={editingTag.alarms.deviation?.maxDelta || 10}
                                onChange={e =>
                                  setEditingTag({
                                    ...editingTag,
                                    alarms: {
                                      ...editingTag.alarms!,
                                      deviation: {
                                        setpointTagReference: editingTag.alarms?.deviation?.setpointTagReference || '',
                                        maxDelta: parseFloat(e.target.value) || 10,
                                        priority: 'HIGH',
                                        message: `${editingTag.tagName} deviated from setpoint!`
                                      }
                                    }
                                  })
                                }
                                className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 font-mono text-slate-100"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-800 flex items-center justify-end space-x-2 bg-slate-950/40">
              <button
                type="button"
                onClick={() => setIsTagModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveTag}
                className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center space-x-1.5"
              >
                <i className="fas fa-check" />
                <span>Save Tag & Sync Runtimes</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
