import { DriverTagValue, DriverConnectionHealthPayload } from '../types';
import { getBridgeWsUrl } from './bridgeConfig';

export type DriverTagValueCallback = (update: DriverTagValue) => void;
export type DriverConnectionHealthCallback = (payload: DriverConnectionHealthPayload) => void;
export type DriverReconnectCallback = () => void;
export type DriverAlarmEventCallback = (payload: any) => void;

const RECONNECT_INTERVAL_MS = 3000;
const DRIVER_BRIDGE_PATH = '/api/driver-bridge';

export class DriverBridgeClient {
  private ws: WebSocket | null = null;
  private onTagValue: DriverTagValueCallback;
  private onConnectionHealth?: DriverConnectionHealthCallback;
  private onReconnect?: DriverReconnectCallback;
  private onAlarmEvent?: DriverAlarmEventCallback;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldConnect = false;
  private subscribedTagIds: Set<string> = new Set();
  private pendingSubscriptions: any[] = [];
  private pendingWrites: any[] = [];
  private hasConnectedOnce = false; // tracks first vs subsequent connections

  constructor(
    onTagValue: DriverTagValueCallback,
    onConnectionHealth?: DriverConnectionHealthCallback,
    onReconnect?: DriverReconnectCallback,
    onAlarmEvent?: DriverAlarmEventCallback
  ) {
    this.onTagValue = onTagValue;
    this.onConnectionHealth = onConnectionHealth;
    this.onReconnect = onReconnect;
    this.onAlarmEvent = onAlarmEvent;

    if (typeof window !== 'undefined') {
      window.addEventListener('tasc-bridge-host-changed', () => {
        if (this.shouldConnect) {
          console.log('[DriverBridge] Bridge host changed, reconnecting...');
          if (this.ws) {
            this.ws.close();
            this.ws = null;
          }
          this.openSocket();
        }
      });
    }
  }

  setCallbacks(
    onTagValue: DriverTagValueCallback,
    onConnectionHealth?: DriverConnectionHealthCallback,
    onReconnect?: DriverReconnectCallback,
    onAlarmEvent?: DriverAlarmEventCallback
  ) {
    this.onTagValue = onTagValue;
    this.onConnectionHealth = onConnectionHealth;
    this.onReconnect = onReconnect;
    this.onAlarmEvent = onAlarmEvent;
  }

  connect() {
    this.shouldConnect = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.openSocket();
  }

  disconnect() {
    this.shouldConnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  subscribe(subscriptions: { tagId: string; panelId: string; connectionId: string; pollRate: number; tag?: any; connection?: any }[]) {
    this.pendingSubscriptions = subscriptions;
    subscriptions.forEach(s => this.subscribedTagIds.add(s.tagId));
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      console.log('[DriverBridge] Sending subscribe for', subscriptions.length, 'tag(s)');
      this.ws.send(JSON.stringify({ type: 'subscribe', subscriptions }));
    } else {
      console.log('[DriverBridge] Queued pending subscriptions for connect:', subscriptions.length, 'tag(s)');
    }
  }

  unsubscribeAll() {
    this.subscribedTagIds.clear();
    this.pendingSubscriptions = [];
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      console.log('[DriverBridge] Sending unsubscribe_all');
      this.ws.send(JSON.stringify({ type: 'unsubscribe_all' }));
    }
  }

  writeTag(tagId: string, connectionId: string, value: any, tag?: any, connection?: any) {
    const payload = { type: 'write', tagId, connectionId, value, tag, connection };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      console.log(`[DriverBridge] Sending write for tag ${tagId} = ${value}`);
      this.ws.send(JSON.stringify(payload));
    } else {
      console.log(`[DriverBridge] Socket not yet open (state: ${this.ws?.readyState}). Queuing write for tag ${tagId} = ${value}`);
      this.pendingWrites.push(payload);
      if (this.shouldConnect && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
        this.openSocket();
      }
    }
  }

  /** Write waiters keyed by tagId, resolved by the server's `write_result` message. */
  private writeWaiters: Map<string, Array<(r: { success: boolean; value?: any; error?: string }) => void>> = new Map();

  /**
   * Safety-grade write: resolves only when the server reports the driver write result.
   * Unlike writeTag(), it never queues: if the bridge is offline it fails immediately,
   * so a stale command can't reach the PLC later.
   */
  writeTagConfirmed(
    tagId: string, connectionId: string, value: any, tag?: any, connection?: any, timeoutMs = 5000
  ): Promise<{ success: boolean; value?: any; error?: string }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ success: false, error: 'Driver bridge is not connected' });
    }
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise(resolve => {
      let done = false;
      const finish = (r: { success: boolean; value?: any; error?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.writeWaiters.delete(requestId);
        const list = this.writeWaiters.get(tagId) || [];
        const i = list.indexOf(finish);
        if (i >= 0) list.splice(i, 1);
        if (!list.length) this.writeWaiters.delete(tagId);
        resolve(r);
      };
      const timer = setTimeout(
        () => finish({ success: false, error: `No write confirmation from the driver within ${timeoutMs / 1000}s` }),
        timeoutMs
      );
      this.writeWaiters.set(requestId, [finish]);
      const list = this.writeWaiters.get(tagId) || [];
      list.push(finish);
      this.writeWaiters.set(tagId, list);
      this.ws!.send(JSON.stringify({ type: 'write', requestId, tagId, connectionId, value, tag, connection }));
    });
  }

  acknowledgeAlarm(alarmKey: string, operator = 'Operator') {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'ack_alarm', alarmKey, operator }));
    }
  }

  requestActiveAlarms() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'get_active_alarms' }));
    }
  }

  private openSocket() {
    if (!this.shouldConnect) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      const url = getBridgeWsUrl(DRIVER_BRIDGE_PATH);
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const isReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        console.log(`[DriverBridge] ${isReconnect ? 'Re-connected' : 'Connected'} to driver bridge.`);

        // Always flush pending subscriptions on (re)connect so server always gets the current set
        if (this.pendingSubscriptions.length > 0 && ws.readyState === WebSocket.OPEN) {
          console.log('[DriverBridge] Flushing pending subscriptions on connect:', this.pendingSubscriptions.length);
          ws.send(JSON.stringify({ type: 'subscribe', subscriptions: this.pendingSubscriptions }));
        }

        // Flush any queued writes
        while (this.pendingWrites.length > 0) {
          const w = this.pendingWrites.shift();
          if (w && ws.readyState === WebSocket.OPEN) {
            console.log('[DriverBridge] Flushing queued write on connect:', w);
            ws.send(JSON.stringify(w));
          }
        }

        if (isReconnect && this.onReconnect) {
          this.onReconnect();
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const data = JSON.parse(event.data);
          if (data && data.type === 'write_result') {
            const waiter = (data.requestId && this.writeWaiters.get(data.requestId)?.[0]) || this.writeWaiters.get(data.tagId)?.[0];
            if (waiter) waiter({ success: Boolean(data.success), value: data.value, error: data.error });
          } else if (data && data.type === 'connection_health' && this.onConnectionHealth) {
            this.onConnectionHealth(data as DriverConnectionHealthPayload);
          } else if (data && (data.type === 'alarm_event' || data.type === 'active_alarms' || data.type === 'alarm_ack_result') && this.onAlarmEvent) {
            this.onAlarmEvent(data);
          } else if (data && data.tagId && data.panelId !== undefined) {
            this.onTagValue(data as DriverTagValue);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        console.warn('[DriverBridge] WebSocket error. Will retry.');
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        if (this.shouldConnect) {
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            this.openSocket();
          }, RECONNECT_INTERVAL_MS);
        }
      };
    } catch (err) {
      console.warn('[DriverBridge] Failed to create WebSocket:', err);
      if (this.shouldConnect) {
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.openSocket();
        }, RECONNECT_INTERVAL_MS);
      }
    }
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}
