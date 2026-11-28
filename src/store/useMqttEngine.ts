import { useState, useEffect, useRef, useCallback, RefObject } from 'react';
import mqtt, { MqttClient } from 'mqtt';
import { 
  AppState, 
  Dashboard, 
  MqttConnection, 
  Panel, 
  PanelType, 
  MqttMessageLog 
} from '../types';
import { extractPanelValue, extractPenValues } from '../services/mqttService';
import { routeTelemetryToHistorian } from '../services/telemetryRouter';
import { formatBrokerWebSocketUrl, getJsonValue, mqttWildcardMatch } from '../utils/mqttHelper';
import { DriverBridgeClient } from '../utils/driverBridgeClient';
import { getDriverTagById } from '../utils/driverTagManager';
import { staticTagService } from '../services/assets/staticTagService';
import { parsePlcBool } from '../utils/plcValueParser';

export interface UseMqttEngineProps {
  appState: AppState;
  activeConnection?: MqttConnection;
  activeDashboard?: Dashboard;
  activePanels: Panel[];
  driverBridgeClientRef?: RefObject<DriverBridgeClient | null>;
  onResetRuntimeTimeout?: () => void;
}

export function useMqttEngine({
  appState,
  activeConnection,
  activeDashboard,
  activePanels,
  driverBridgeClientRef,
  onResetRuntimeTimeout
}: UseMqttEngineProps) {
  // Real-time MQTT data stores
  const [latestValues, setLatestValues] = useState<Record<string, { val: any; time: string; timestampMs?: number; quality?: string; rawPayload?: any; sentTime?: string; lastGoodValue?: any; lastGoodTimestamp?: string }>>({});
  const [historyValues, setHistoryValues] = useState<Record<string, { value: number; time: string; timestampMs?: number }[]>>({});
  const [mqttLogs, setMqttLogs] = useState<MqttMessageLog[]>([]);
  const [mqttConnected, setMqttConnected] = useState(false);
  const [brokerStatusMap, setBrokerStatusMap] = useState<Record<string, 'connected' | 'connecting' | 'disconnected'>>({});
  const [isSimulated, setIsSimulated] = useState(false);

  const clientRef = useRef<MqttClient | null>(null);
  const fleetClientsRef = useRef<Map<string, MqttClient>>(new Map());
  const latestValuesRef = useRef(latestValues);
  latestValuesRef.current = latestValues;

  // Internal refs for closure safety in event listeners
  const appStateRef = useRef<AppState>(appState);
  useEffect(() => {
    appStateRef.current = appState;
  }, [appState]);

  const activeDashboardRef = useRef<Dashboard | undefined>(activeDashboard);
  useEffect(() => {
    activeDashboardRef.current = activeDashboard;
  }, [activeDashboard]);

  // Helper for message payload parsing
  const processIncomingMessage = useCallback((topic: string, payloadStr: string) => {
    const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

    setMqttLogs(prev => [
      {
        id: `log_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        topic,
        payload: payloadStr,
        timestamp: timeStr
      },
      ...prev.slice(0, 99)
    ]);

    const currentAppState = appStateRef.current;
    const currentDash = activeDashboardRef.current;

    // Update panel matching topics
    currentAppState.panels.forEach(panel => {
      const matchResult = extractPanelValue(
        topic,
        payloadStr,
        panel,
        currentDash?.prefixTopic
      );

      if (matchResult) {
        const { extracted } = matchResult;

        setLatestValues(prev => {
          const existing = prev[panel.panelId];
          const newEntry = {
            val: extracted,
            rawPayload: payloadStr,
            time: timeStr,
            timestampMs: Date.now(),
            quality: 'good',
            sentTime: existing?.sentTime
          };

          const updates: Record<string, any> = {
            [panel.panelId]: newEntry
          };
          if (panel.jsonPath && panel.jsonPath.trim()) {
            updates[panel.jsonPath.trim()] = newEntry;
          }
          if (panel.driverTagId && panel.driverTagId.trim()) {
            updates[panel.driverTagId.trim()] = newEntry;
          }
          if (panel.topic && panel.topic.trim()) {
            updates[panel.topic.trim()] = newEntry;
          }

          return {
            ...prev,
            ...updates
          };
        });

        // Process telemetry / trend values for history and historian engine
        setHistoryValues(prev => {
          const pId = panel.panelId;
          const top = panel.topic;
          const currentIdArr = prev[pId] || [];
          const currentTopArr = top ? (prev[top] || []) : [];
          const multiPenUpdates: Record<string, any[]> = {};

          // 1. Process multi-pens if configured
          if (panel.pens && panel.pens.length > 0) {
            const penVals = extractPenValues(payloadStr, panel);
            penVals.forEach(({ penId, penTopic, numVal }) => {
              const penPoint = { value: numVal, time: timeStr, timestampMs: Date.now() };
              const curPenArr = prev[penId] || [];
              const newArr = [...curPenArr, penPoint].slice(-3600);
              multiPenUpdates[penId] = newArr;

              if (penTopic && penTopic !== panel.topic) {
                multiPenUpdates[penTopic] = newArr;
              }

              const penObj = panel.pens?.find(p => p.id === penId);
              if (panel.type === PanelType.LINE_GRAPH && panel.enableHistorianLogging && panel.logIntervalSeconds && penObj?.loggingEnabled !== false) {
                routeTelemetryToHistorian({
                  numVal,
                  topic: penTopic || panel.topic,
                  penId,
                  panelId: panel.panelId,
                  sourceType: 'mqtt',
                  sourceMode: 'pen',
                  logIntervalSeconds: panel.logIntervalSeconds,
                  loggingEnabled: penObj?.loggingEnabled !== false
                });
              }
            });
          }

          // 2. Process primary panel value (for single pen mode or standard panels)
          let primaryNumVal: number | null = null;
          let primaryValToParse = extracted;
          if (panel.jsonPath && (typeof extracted !== 'number' || isNaN(extracted))) {
            const extractedJson = getJsonValue(payloadStr, panel.jsonPath);
            if (extractedJson !== undefined) {
              primaryValToParse = extractedJson;
            }
          }
          const parsedPrimary = typeof primaryValToParse === 'number' ? primaryValToParse : parseFloat(String(primaryValToParse ?? ''));
          if (!isNaN(parsedPrimary)) {
            primaryNumVal = parsedPrimary;
          }

          let updatedPrimaryId = currentIdArr;
          let updatedPrimaryTop = currentTopArr;
          if (primaryNumVal !== null) {
            const newPoint = { value: primaryNumVal, time: timeStr, timestampMs: Date.now() };
            updatedPrimaryId = [...currentIdArr, newPoint].slice(-3600);
            if (top) {
              updatedPrimaryTop = [...currentTopArr, newPoint].slice(-3600);
            }

            if (panel.type === PanelType.LINE_GRAPH && panel.enableHistorianLogging && panel.logIntervalSeconds && (!panel.pens || panel.pens.length === 0)) {
              if (panel.topic) {
                routeTelemetryToHistorian({
                  numVal: primaryNumVal,
                  topic: panel.topic,
                  panelId: panel.panelId,
                  sourceType: 'mqtt',
                  sourceMode: 'primary',
                  logIntervalSeconds: panel.logIntervalSeconds,
                  loggingEnabled: true
                });
              }
            }
          }

          return {
            ...prev,
            [pId]: updatedPrimaryId,
            ...(top ? { [top]: updatedPrimaryTop } : {}),
            ...multiPenUpdates
          };
        });
      }
    });

    // 3. Centralized Historian Engine continuous logging for MQTT Tags
    const histCfg = appStateRef.current.historianConfig;
    const globalHistEnabled = histCfg?.enabled !== false;
    const globalInterval = histCfg?.logIntervalSeconds || 10;

    if (globalHistEnabled && appStateRef.current.historianTags) {
      let parsedPayload: any = null;
      try {
        parsedPayload = JSON.parse(payloadStr);
      } catch {
        parsedPayload = payloadStr;
      }

      appStateRef.current.historianTags.forEach(ht => {
        if (ht.enabled !== false && ht.sourceType === 'mqtt' && ht.topic) {
          if (mqttWildcardMatch(ht.topic, topic)) {
            let histNum: number | null = null;
            if (ht.jsonPath) {
              const val = getJsonValue(payloadStr, ht.jsonPath);
              if (typeof val === 'number') histNum = val;
              else if (val !== undefined) histNum = parseFloat(String(val));
            } else {
              if (typeof parsedPayload === 'number') histNum = parsedPayload;
              else histNum = parseFloat(String(parsedPayload ?? payloadStr));
            }
            if (histNum !== null && !isNaN(histNum)) {
              const effectiveInterval = ht.useCustomInterval && ht.customIntervalSeconds ? ht.customIntervalSeconds : globalInterval;
              routeTelemetryToHistorian({
                numVal: histNum,
                topic: ht.topic,
                tagId: ht.id,
                sourceType: 'mqtt',
                sourceMode: 'historian_tag',
                logIntervalSeconds: effectiveInterval,
                historianConfig: histCfg
              });
            }
          }
        }
      });
    }
  }, []);

  // MQTT Connection Manager
  useEffect(() => {
    if (!activeConnection || isSimulated) {
      if (clientRef.current) {
        clientRef.current.end(true);
        clientRef.current = null;
      }
      setMqttConnected(false);
      return;
    }

    try {
      const brokerUrl = formatBrokerWebSocketUrl(activeConnection);
      console.log('Connecting to MQTT Broker:', brokerUrl);

      const client = mqtt.connect(brokerUrl, {
        clientId: activeConnection.clientId || `tasc_${Math.random().toString(16).substring(2, 8)}`,
        username: activeConnection.username || undefined,
        password: activeConnection.password || undefined,
        clean: activeConnection.cleanSession,
        keepalive: activeConnection.keepAlive || 60,
        reconnectPeriod: 5000,
        connectTimeout: 10000
      });

      clientRef.current = client;

      client.on('connect', () => {
        setMqttConnected(true);
        if (activeConnection.connectionId) {
          setBrokerStatusMap(prev => ({ ...prev, [activeConnection.connectionId]: 'connected' }));
        }
        console.log('MQTT Connected successfully to', activeConnection.connectionName);
      });

      client.on('message', (topic, message) => {
        processIncomingMessage(topic, message.toString());
      });

      client.on('error', (err) => {
        console.warn('MQTT connection error:', err);
        setMqttConnected(false);
        if (activeConnection.connectionId) {
          setBrokerStatusMap(prev => ({ ...prev, [activeConnection.connectionId]: 'disconnected' }));
        }
      });

      client.on('close', () => {
        setMqttConnected(false);
        if (activeConnection.connectionId) {
          setBrokerStatusMap(prev => ({ ...prev, [activeConnection.connectionId]: 'disconnected' }));
        }
      });

      return () => {
        if (client) {
          client.end(true);
        }
      };
    } catch (err) {
      console.warn('Failed to initialize MQTT connection:', err);
      setMqttConnected(false);
    }
  }, [
    activeConnection?.connectionId, 
    activeConnection?.brokerAddress, 
    activeConnection?.port, 
    activeConnection?.protocol, 
    isSimulated, 
    processIncomingMessage
  ]);

  // Concurrent Multi-Broker Fleet Monitoring Manager
  // Connects to each unique sub-customer broker present on fleet cards and listens for watchdog heartbeats
  useEffect(() => {
    if (isSimulated) return;

    const fleetCards = appState.panels.filter(p => p.type === PanelType.FLEET_CLIENT_CARD);
    const neededBrokerConnIds = new Set<string>();

    fleetCards.forEach(card => {
      const bConnId = card.brokerConnectionId || card.connectionId;
      if (bConnId && bConnId !== activeConnection?.connectionId) {
        neededBrokerConnIds.add(bConnId);
      }
    });

    // Close and remove any background fleet clients no longer needed
    fleetClientsRef.current.forEach((client, connId) => {
      if (!neededBrokerConnIds.has(connId)) {
        try {
          client.end(true);
        } catch {}
        fleetClientsRef.current.delete(connId);
        setBrokerStatusMap(prev => {
          const next = { ...prev };
          delete next[connId];
          return next;
        });
      }
    });

    // Establish connections to newly required sub-customer brokers
    neededBrokerConnIds.forEach(connId => {
      if (fleetClientsRef.current.has(connId)) return;

      const brokerConn = appState.connections.find(c => c.connectionId === connId);
      if (!brokerConn) return;

      try {
        const brokerUrl = formatBrokerWebSocketUrl(brokerConn);
        setBrokerStatusMap(prev => ({ ...prev, [connId]: 'connecting' }));

        const client = mqtt.connect(brokerUrl, {
          clientId: `fleet_${connId.substring(0, 8)}_${Math.random().toString(16).substring(2, 6)}`,
          username: brokerConn.username || undefined,
          password: brokerConn.password || undefined,
          clean: true,
          keepalive: 60,
          reconnectPeriod: 5000,
          connectTimeout: 8000
        });

        fleetClientsRef.current.set(connId, client);

        client.on('connect', () => {
          setBrokerStatusMap(prev => ({ ...prev, [connId]: 'connected' }));

          // Subscribe to heartbeat topics for all fleet cards linked to this broker
          const relevantCards = fleetCards.filter(c => (c.brokerConnectionId || c.connectionId) === connId);
          relevantCards.forEach(c => {
            const topic = (c.heartbeatTopic || c.topic || '').trim();
            if (topic) {
              client.subscribe(topic, { qos: 0 });
            }
          });
        });

        client.on('message', (topic, message) => {
          const payloadStr = message.toString();
          const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
          const newEntry = {
            val: payloadStr,
            rawPayload: payloadStr,
            time: timeStr,
            timestampMs: Date.now(),
            quality: 'good'
          };

          const matchedCards = fleetCards.filter(c => {
            const bId = c.brokerConnectionId || c.connectionId;
            const hTopic = (c.heartbeatTopic || c.topic || '').trim();
            return bId === connId && (hTopic === topic || mqttWildcardMatch(hTopic, topic));
          });

          if (matchedCards.length > 0) {
            setLatestValues(prev => {
              const updates: Record<string, any> = { [topic]: newEntry };
              matchedCards.forEach(c => {
                updates[c.panelId] = newEntry;
              });
              return { ...prev, ...updates };
            });
          }
        });

        client.on('error', () => {
          setBrokerStatusMap(prev => ({ ...prev, [connId]: 'disconnected' }));
        });

        client.on('close', () => {
          setBrokerStatusMap(prev => ({ ...prev, [connId]: 'disconnected' }));
        });
      } catch (err) {
        setBrokerStatusMap(prev => ({ ...prev, [connId]: 'disconnected' }));
      }
    });

    return () => {
      // Keep persistent background connections active during screen transitions
    };
  }, [appState.panels, appState.connections, activeConnection?.connectionId, isSimulated]);

  // MQTT Dynamic Topic Subscriptions Manager
  useEffect(() => {
    if (!mqttConnected || !clientRef.current || isSimulated) return;

    const topicsToSubscribe = new Set<string>();

    appState.panels.forEach(panel => {
      // Only subscribe to read telemetry topics (and multi-pen / trip topics).
      // Do NOT subscribe to publishTopic if panel.topic is already specified,
      // as publishTopic is for write commands; subscribing causes unnecessary loopback echoes.
      const readTopic = panel.topic?.trim() || (!panel.topic?.trim() ? panel.publishTopic?.trim() : undefined);
      const penTopics = (panel.pens || []).map(p => p.topic?.trim()).filter(Boolean) as string[];
      const rawTopics = [readTopic, ...penTopics, panel.tripTopic?.trim()].filter(Boolean) as string[];
      rawTopics.forEach(rawTopic => {
        topicsToSubscribe.add(rawTopic);
        if (activeDashboard?.prefixTopic) {
          topicsToSubscribe.add(`${activeDashboard.prefixTopic.trim()}${rawTopic}`);
        }
      });
    });

    if (activeDashboard?.prefixTopic && activeDashboard.prefixTopic.trim()) {
      const p = activeDashboard.prefixTopic.trim();
      topicsToSubscribe.add(p.endsWith('/') ? `${p}#` : `${p}/#`);
    }

    const topicQosMap = new Map<string, 0 | 1 | 2>();
    topicsToSubscribe.forEach(t => topicQosMap.set(t, 0));
    appState.panels.forEach(p => {
      const q = (p.qos === 1 || p.qos === 2 ? p.qos : 0) as 0 | 1 | 2;
      if (p.topic && p.topic.trim()) {
        const raw = p.topic.trim();
        const full = p.disableDashboardPrefix || !activeDashboard?.prefixTopic?.trim()
          ? raw
          : `${activeDashboard.prefixTopic.trim()}${raw}`;
        topicQosMap.set(full, Math.max(topicQosMap.get(full) ?? 0, q) as 0 | 1 | 2);
      }
    });

    topicsToSubscribe.forEach(topic => {
      try {
        const qos = topicQosMap.get(topic) ?? 0;
        clientRef.current?.subscribe(topic, { qos }, (err) => {
          if (err) {
            console.warn(`Failed to subscribe to topic ${topic}:`, err);
          } else {
            console.log(`Subscribed to topic: ${topic} (QoS ${qos})`);
          }
        });
      } catch (e) {
        console.warn(`Error subscribing to ${topic}:`, e);
      }
    });
  }, [mqttConnected, appState.panels, activeDashboard?.prefixTopic, isSimulated]);

  // Demo Data Simulation Engine
  useEffect(() => {
    if (!isSimulated) return;

    const interval = setInterval(() => {
      const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const currentSnapshot = latestValuesRef.current;
      const latestUpdates: Record<string, any> = {};
      const historyUpdates: Array<{ panel: Panel; numVal: number }> = [];

      activePanels.forEach(panel => {
        if (panel.dataSourceMode === 'driver') return;
        let simVal: any;
        const rawPrev = currentSnapshot[panel.panelId]?.val;
        const parsedPrev = typeof rawPrev === 'number' ? rawPrev : parseFloat(String(rawPrev));

        switch (panel.type) {
          case PanelType.GAUGE: {
            const min = panel.payloadMin ?? 10;
            const max = panel.payloadMax ?? 50;
            const prev = Number.isFinite(parsedPrev) ? parsedPrev : (min + (max - min) / 2);
            simVal = Math.max(min, Math.min(max, prev + (Math.random() - 0.48) * 3));
            break;
          }
          case PanelType.LINE_GRAPH: {
            const prev = Number.isFinite(parsedPrev) ? parsedPrev : 12.5;
            simVal = Math.max(0, prev + (Math.random() - 0.49) * 2.5);
            break;
          }
          case PanelType.PROGRESS: {
            const prev = Number.isFinite(parsedPrev) ? parsedPrev : 80;
            simVal = Math.max(10, Math.min(100, prev + (Math.random() - 0.52) * 2));
            break;
          }
          case PanelType.LED:
            simVal = Math.random() > 0.3 ? '1' : '0';
            break;
          case PanelType.NODE_STATUS:
            simVal = 'online';
            break;
          case PanelType.IMAGE:
          case 'image' as any:
          case 'symbol' as any: {
            if (panel.symbolId || panel.symbolAnimType) {
              const min = panel.payloadMin ?? 0;
              const max = panel.payloadMax ?? 100;
              const prev = Number.isFinite(parsedPrev) ? parsedPrev : (min + (max - min) * 0.85);
              simVal = Math.max(min, Math.min(max, prev + (Math.random() - 0.48) * 3));
            } else {
              return;
            }
            break;
          }
          default:
            return;
        }

        const existing = currentSnapshot[panel.panelId];
        latestUpdates[panel.panelId] = {
          val: simVal,
          time: timeStr,
          timestampMs: Date.now(),
          sentTime: existing?.sentTime
        };

        const numVal = typeof simVal === 'number' ? simVal : parseFloat(simVal);
        if (!isNaN(numVal)) {
          historyUpdates.push({ panel, numVal });
        }
      });

      if (Object.keys(latestUpdates).length > 0) {
        setLatestValues(prev => ({ ...prev, ...latestUpdates }));
      }

      if (historyUpdates.length > 0) {
        setHistoryValues(prev => {
          const next = { ...prev };
          historyUpdates.forEach(({ panel, numVal }) => {
            const pId = panel.panelId;
            const top = panel.topic;
            const newPoint = { value: numVal, time: timeStr, timestampMs: Date.now() };
            next[pId] = [...(next[pId] || []), newPoint].slice(-200);
            if (top) {
              next[top] = [...(next[top] || []), newPoint].slice(-200);
            }
          });
          return next;
        });

        historyUpdates.forEach(({ panel, numVal }) => {
          if (panel.type === PanelType.LINE_GRAPH && panel.enableHistorianLogging && panel.logIntervalSeconds) {
            routeTelemetryToHistorian({
              numVal,
              topic: panel.topic,
              panelId: panel.panelId,
              sourceType: 'mqtt',
              sourceMode: 'primary',
              logIntervalSeconds: panel.logIntervalSeconds,
              loggingEnabled: true
            });
          }
        });
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [isSimulated, activePanels]);

  // Sync SQLite static tags into latestValues on mount and on update events
  useEffect(() => {
    const syncStaticToLatest = () => {
      const allStatic = staticTagService.getAllStaticTags();
      if (allStatic.length === 0) return;
      const nowMsVal = Date.now();
      const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setLatestValues(prev => {
        const next = { ...prev };
        for (const t of allStatic) {
          const entry = { val: t.value, time: timeStr, timestampMs: nowMsVal, quality: 'good' as const };
          next[t.tagId] = entry;
          next[t.path] = entry;
          next[`ac:${t.path}`] = entry;
        }
        return next;
      });
    };
    staticTagService.syncFromServer().then(syncStaticToLatest);
    const onStaticEvt = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const entry = { val: detail.value, time: timeStr, timestampMs: Date.now(), quality: 'good' as const };
      setLatestValues(prev => ({
        ...prev,
        [detail.tagId]: entry,
        [detail.path]: entry,
        [`ac:${detail.path}`]: entry
      }));
    };
    window.addEventListener('tasc_static_tag_updated', onStaticEvt);
    return () => window.removeEventListener('tasc_static_tag_updated', onStaticEvt);
  }, []);

  // Core MQTT Publish Execution
  const executePublish = (topic: string, payload: string | number) => {
    if (onResetRuntimeTimeout) {
      onResetRuntimeTimeout();
    }
    const timeStr = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const payloadStr = String(payload);

    // 0. Static / Asset / SQLite Tag write path (checked before driver/MQTT)
    const staticEntry = staticTagService.findEntry(topic);
    if (staticEntry) {
      staticTagService.setTagValue(staticEntry.tagId, staticEntry.path, payload, staticEntry.dataType);
      const updatedVal = staticTagService.getTagValue(staticEntry.tagId) ?? payload;
      setLatestValues(prev => ({
        ...prev,
        [staticEntry.tagId]: { val: updatedVal, time: timeStr, timestampMs: Date.now(), quality: 'good' },
        [staticEntry.path]: { val: updatedVal, time: timeStr, timestampMs: Date.now(), quality: 'good' },
        [`ac:${staticEntry.path}`]: { val: updatedVal, time: timeStr, timestampMs: Date.now(), quality: 'good' }
      }));
      return;
    }

    // Direct Driver Tag write path (by tagId, tagName, or PLC address)
    const cleanTopic = (topic || '').trim().toLowerCase();
    const directTag = (appState.driverTags || []).find(t =>
      t.tagId?.toLowerCase() === cleanTopic ||
      t.tagName?.toLowerCase() === cleanTopic ||
      t.melsecAddress?.toLowerCase() === cleanTopic ||
      t.s7Address?.toLowerCase() === cleanTopic ||
      t.cipTagName?.toLowerCase() === cleanTopic
    );
    if (directTag && driverBridgeClientRef?.current) {
      const conn = (appState.driverConnections || []).find(c => c.connectionId === directTag.connectionId);
      console.log(`[useMqttEngine] Routing write directly to Driver Bridge: Tag ${directTag.tagName} (${directTag.tagId}) = ${payload}`);
      driverBridgeClientRef.current.writeTag(directTag.tagId, directTag.connectionId, payload, directTag, conn);

      const boolVal = parsePlcBool(payload);
      const isBoolTag = directTag.dataType === 'boolean' ||
        directTag.melsecAddress?.startsWith('M') || directTag.melsecAddress?.startsWith('Y') ||
        directTag.s7Address?.includes('DBX') || directTag.s7Address?.startsWith('M') || directTag.s7Address?.startsWith('I') || directTag.s7Address?.startsWith('Q');
      const val = isBoolTag ? boolVal : payload;
      setLatestValues(prev => ({
        ...prev,
        [directTag.tagId]: { val, time: timeStr, timestampMs: Date.now(), quality: 'good' },
        ...(directTag.tagName ? { [directTag.tagName]: { val, time: timeStr, timestampMs: Date.now(), quality: 'good' } } : {})
      }));
      return;
    }

    // Driver Tag write path via Panel (strict match; never hijack unrelated MQTT writes via !p.topic)
    const driverPanel = appState.panels.find(p => {
      if (!(p.driverWriteTagId || p.driverTagId)) return false;
      if (p.panelId === topic || p.driverWriteTagId === topic || p.driverTagId === topic) {
        return true;
      }
      const isDriverMode = p.dataSourceMode === 'driver' || (!p.topic?.trim() && !p.publishTopic?.trim());
      if (!isDriverMode) return false;
      return Boolean(
        (p.topic && p.topic.trim() === topic) ||
        (p.publishTopic && p.publishTopic.trim() === topic)
      );
    });

    if (driverPanel) {
      const tagId = driverPanel.driverWriteTagId || driverPanel.driverTagId;
      if (tagId) {
        const tag = getDriverTagById(appState, tagId);
        if (tag && driverBridgeClientRef?.current) {
          const conn = (appState.driverConnections || []).find(c => c.connectionId === tag.connectionId);
          console.log(`[useMqttEngine] Routing write from panel ${driverPanel.panelName} (${driverPanel.panelId}) to Driver Bridge: Tag ${tag.tagName} = ${payload}`);
          driverBridgeClientRef.current.writeTag(tag.tagId, tag.connectionId, payload, tag, conn);

          const boolVal = parsePlcBool(payload);
          const isPanelBool = tag.dataType === 'boolean' ||
            tag.melsecAddress?.startsWith('M') || tag.melsecAddress?.startsWith('Y') ||
            tag.s7Address?.includes('DBX') || tag.s7Address?.startsWith('M') || tag.s7Address?.startsWith('I') || tag.s7Address?.startsWith('Q');
          const val = isPanelBool ? boolVal : payload;
          setLatestValues(prev => ({
            ...prev,
            [driverPanel.panelId]: { val, time: timeStr, timestampMs: Date.now(), quality: 'good' },
            [tag.tagId]: { val, time: timeStr, timestampMs: Date.now(), quality: 'good' },
            ...(tag.tagName ? { [tag.tagName]: { val, time: timeStr, timestampMs: Date.now(), quality: 'good' } } : {})
          }));
          return;
        }
      }
    }

    if (clientRef.current && clientRef.current.connected) {
      const targetPanelQos = (driverPanel?.qos === 1 || driverPanel?.qos === 2 ? driverPanel.qos : undefined);
      const matchedPubPanel = appState.panels.find(p => {
        const pubT = (p.publishTopic || p.topic || '').trim();
        return pubT === topic || (activeDashboardRef.current?.prefixTopic && `${activeDashboardRef.current.prefixTopic.trim()}${pubT}` === topic);
      });
      const publishQos = (targetPanelQos ?? (matchedPubPanel?.qos === 1 || matchedPubPanel?.qos === 2 ? matchedPubPanel.qos : 0)) as 0 | 1 | 2;
      clientRef.current.publish(topic, payloadStr, { qos: publishQos });
    }

    setMqttLogs(prev => [
      {
        id: `pub_${Date.now()}`,
        topic,
        payload: `[PUBLISHED] ${payloadStr}`,
        timestamp: timeStr
      },
      ...prev.slice(0, 99)
    ]);

    const currentDash = activeDashboardRef.current;
    const prefix = currentDash?.prefixTopic ? currentDash.prefixTopic.trim() : '';

    appState.panels.forEach(p => {
      const rawTopics = [p.topic?.trim(), p.publishTopic?.trim()].filter(Boolean) as string[];
      const isMatch = rawTopics.some(rt => {
        const fullTopic = p.disableDashboardPrefix ? rt : `${prefix}${rt}`;
        return topic === rt || topic === fullTopic || topic.endsWith('/' + rt) || topic.endsWith(rt);
      });

      if (isMatch) {
        // If the panel has a dedicated read topic or driver read tag, its live value
        // MUST update "as per tag" (i.e. strictly when the device confirms via read topic/tag).
        // Optimistic update of `val` should ONLY happen if there is no separate read topic/tag.
        const hasDedicatedReadTag = Boolean(
          (p.topic && p.topic.trim() && p.topic.trim() !== (p.publishTopic || '').trim()) ||
          (p.dataSourceMode === 'driver' && p.driverTagId && p.driverTagId !== p.driverWriteTagId)
        );

        let extractedVal: any = payload;
        if (!hasDedicatedReadTag) {
          if (p.isJSONPayload || p.jsonPath || (typeof payload === 'string' && (payload.startsWith('{') || payload.startsWith('[')))) {
            const parsed = getJsonValue(payload, p.jsonPath || '');
            if (parsed !== undefined) {
              extractedVal = parsed;
            }
          }
        }

        setLatestValues(prev => {
          const existing = prev[p.panelId];
          const nextVal = hasDedicatedReadTag ? (existing?.val ?? extractedVal) : extractedVal;
          const newEntry = {
            ...(existing || {}),
            val: nextVal,
            time: existing?.time || '',
            sentTime: timeStr
          };
          const updates: Record<string, any> = {
            [p.panelId]: newEntry
          };
          if (p.jsonPath && p.jsonPath.trim()) {
            updates[p.jsonPath.trim()] = newEntry;
          }
          if (p.driverTagId && p.driverTagId.trim()) {
            updates[p.driverTagId.trim()] = newEntry;
          }
          if (p.topic && p.topic.trim()) {
            updates[p.topic.trim()] = newEntry;
          }
          return {
            ...prev,
            ...updates
          };
        });
      }
    });
  };

  return {
    latestValues,
    setLatestValues,
    historyValues,
    setHistoryValues,
    mqttLogs,
    mqttConnected,
    brokerStatusMap,
    isSimulated,
    setIsSimulated,
    clientRef,
    executePublish,
    processIncomingMessage
  };
}
