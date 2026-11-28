import React, { useState, useEffect } from 'react';
import { Panel, MqttConnection } from '../../types';

interface FleetClientCardProps {
  panel: Panel;
  latestValues?: Record<string, any>;
  brokerStatusMap?: Record<string, 'connected' | 'connecting' | 'disconnected'>;
  effectiveEditMode?: boolean;
  onSelectDashboard?: (dashboardId: string) => void;
  onOpenAssignModal?: (panel: Panel) => void;
  allConnections?: MqttConnection[];
}

const FleetClientCardComponent: React.FC<FleetClientCardProps> = ({
  panel,
  latestValues = {},
  brokerStatusMap = {},
  effectiveEditMode = false,
  onSelectDashboard,
  onOpenAssignModal,
  allConnections = []
}) => {
  const [nowMs, setNowMs] = useState<number>(Date.now());

  // 1-second live ticker for elapsed watchdog seconds
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const targetConnId = panel.brokerConnectionId || panel.connectionId;
  const boundConn = allConnections.find(c => c.connectionId === targetConnId);

  // Broker connection status
  const brokerStatus: 'connected' | 'connecting' | 'disconnected' =
    brokerStatusMap[targetConnId] || (boundConn?.connected ? 'connected' : 'disconnected');

  // Heartbeat watchdog telemetry
  const heartbeatTopic = panel.heartbeatTopic || panel.topic || '';
  const liveData = latestValues[panel.panelId] ||
    (heartbeatTopic ? latestValues[heartbeatTopic] : undefined) ||
    (panel.topic ? latestValues[panel.topic] : undefined);

  const timeoutSec = panel.heartbeatTimeoutSec || 15;
  const lastSeenMs = liveData?.timestampMs || 0;
  const elapsedSec = lastSeenMs > 0 ? Math.max(0, Math.round((nowMs - lastSeenMs) / 1000)) : 9999;
  const isHeartbeatAlive = lastSeenMs > 0 && elapsedSec <= timeoutSec;

  const clientName = panel.subCustomerName || panel.panelName || 'Customer Facility';
  const plantLocation = panel.plantLocation || '';
  const brokerAddressLabel = boundConn
    ? `${boundConn.protocol || 'MQTT'}://${boundConn.brokerAddress}:${boundConn.port}`
    : 'MQTT Broker';

  const handleCardClick = (e: React.MouseEvent) => {
    if (effectiveEditMode) return;
    e.preventDefault();
    e.stopPropagation();

    if (panel.targetDashboardId && onSelectDashboard) {
      onSelectDashboard(panel.targetDashboardId);
    }
  };

  return (
    <div
      onClick={handleCardClick}
      className={`w-full h-full p-4 flex flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-b from-slate-900/95 via-slate-900/90 to-slate-950/95 border transition-all duration-200 select-none ${
        effectiveEditMode
          ? 'border-sky-500/40 hover:border-sky-400'
          : panel.targetDashboardId
          ? 'border-slate-800 hover:border-sky-500/60 hover:shadow-2xl hover:shadow-sky-500/10 cursor-pointer active:scale-[0.99]'
          : 'border-slate-800'
      }`}
      style={{
        boxShadow: isHeartbeatAlive
          ? '0 10px 25px -5px rgba(16, 185, 129, 0.08), 0 8px 10px -6px rgba(16, 185, 129, 0.04)'
          : '0 10px 25px -5px rgba(0, 0, 0, 0.5)'
      }}
    >
      {/* Top Row: Customer Name, Location, and Edit Mode Action */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center shrink-0 shadow-inner">
            <i className="fas fa-industry text-sky-400 text-lg"></i>
          </div>
          <div className="min-w-0">
            <h4 className="text-base font-extrabold text-white truncate tracking-wide leading-tight">
              {clientName}
            </h4>
            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
              <p className="text-[11px] text-slate-400 truncate font-mono">
                {brokerAddressLabel}
              </p>
              {liveData?.time && (
                <span className="text-[8.5px] font-mono text-emerald-300 font-semibold inline-flex items-center space-x-1 bg-slate-950/90 px-1.5 py-0.5 rounded border border-emerald-500/40 shadow-sm shrink-0">
                  <i className="fas fa-arrow-down text-[7px] text-emerald-400"></i>
                  <span>Rx {liveData.time}</span>
                </span>
              )}
            </div>
            {plantLocation && (
              <p className="text-xs text-slate-400 truncate flex items-center gap-1 mt-0.5">
                <i className="fas fa-map-marker-alt text-[10px] text-rose-400 shrink-0"></i>
                <span className="truncate">{plantLocation}</span>
              </p>
            )}
          </div>
        </div>

        {effectiveEditMode && onOpenAssignModal && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenAssignModal(panel);
            }}
            className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600/30 hover:bg-sky-600 text-sky-200 border border-sky-400/40 transition-colors flex items-center gap-1.5 shrink-0"
            title="Assign or reconfigure sub-customer .tasc package"
          >
            <i className="fas fa-file-import text-[11px]"></i>
            <span>Assign .tasc</span>
          </button>
        )}
      </div>

      {/* Middle Section: Status Badges (Broker Status & Green Pulsing Heartbeat) */}
      <div className="my-3 space-y-2.5">
        {/* 1. MQTT Broker Status Badge */}
        <div className="flex items-center justify-between bg-slate-950/60 border border-slate-800/80 px-3 py-2 rounded-xl text-xs">
          <span className="text-slate-400 font-medium flex items-center gap-1.5">
            <i className="fas fa-network-wired text-slate-500"></i>
            MQTT Broker
          </span>
          {brokerStatus === 'connected' ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#10b981]"></span>
              Connected
            </span>
          ) : brokerStatus === 'connecting' ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>
              Connecting...
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
              <span className="w-2 h-2 rounded-full bg-rose-500"></span>
              Offline
            </span>
          )}
        </div>

        {/* 2. Machine Heartbeat Watchdog (Green Pulsing Dot) */}
        <div className="flex items-center justify-between bg-slate-950/60 border border-slate-800/80 px-3 py-2 rounded-xl text-xs">
          <span className="text-slate-400 font-medium flex items-center gap-1.5">
            <i className="fas fa-heartbeat text-slate-500"></i>
            Telemetry Watchdog
          </span>
          {isHeartbeatAlive ? (
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.15)]">
              {/* Radar Pulsing Green Dot */}
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 shadow-[0_0_8px_#10b981]"></span>
              </span>
              <span>LIVE ({elapsedSec}s)</span>
            </div>
          ) : lastSeenMs > 0 ? (
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
              <span>STALE ({elapsedSec}s)</span>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium bg-slate-800/60 text-slate-400 border border-slate-700/50">
              <span className="w-2 h-2 rounded-full bg-slate-500"></span>
              No Signal
            </span>
          )}
        </div>
      </div>

      {/* Bottom Action: Drill-down Jump Button */}
      <div className="pt-2 border-t border-slate-800/60">
        {panel.targetDashboardId ? (
          <div
            onClick={(e) => {
              if (effectiveEditMode) return;
              e.stopPropagation();
              if (panel.targetDashboardId && onSelectDashboard) {
                onSelectDashboard(panel.targetDashboardId);
              }
            }}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl bg-sky-950/40 border border-sky-500/30 text-sky-300 text-xs font-bold transition-all group ${
              effectiveEditMode ? 'opacity-80 cursor-default' : 'hover:bg-sky-600/30 hover:border-sky-400 cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-2">
              <i className="fas fa-desktop text-sky-400"></i>
              <span>Open Customer SCADA</span>
            </span>
            <i className="fas fa-arrow-right text-[11px] transform group-hover:translate-x-1 transition-transform"></i>
          </div>
        ) : (
          <div className="w-full text-center py-1.5 text-xs text-slate-500 italic">
            No sub-customer package assigned yet
          </div>
        )}
      </div>
    </div>
  );
};

export const FleetClientCard = React.memo(FleetClientCardComponent);
