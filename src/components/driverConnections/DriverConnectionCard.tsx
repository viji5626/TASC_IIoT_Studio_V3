import React from 'react';
import { DriverConnection } from '../../types';
import { PROTOCOL_LABELS, PROTOCOL_ICONS } from './constants';

interface DriverConnectionCardProps {
  conn: DriverConnection;
  deleteConfirmId: string | null;
  onEdit: (conn: DriverConnection) => void;
  onDeleteConfirm: (connectionId: string) => void;
  onDeleteCancel: () => void;
  onDelete: (connectionId: string) => void;
}

export const DriverConnectionCard: React.FC<DriverConnectionCardProps> = ({
  conn,
  deleteConfirmId,
  onEdit,
  onDeleteConfirm,
  onDeleteCancel,
  onDelete
}) => {
  return (
    <div className="bg-slate-800/60 border border-slate-700 rounded-2xl p-4 flex items-center justify-between hover:border-slate-600 transition-colors">
      <div className="flex items-center space-x-4">
        <div className="w-10 h-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center shrink-0">
          <i className={`fas ${PROTOCOL_ICONS[conn.protocol] || 'fa-plug'} text-violet-400 text-base`}></i>
        </div>
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-white font-semibold text-sm">{conn.connectionName}</span>
            <span className="text-[10px] font-bold bg-violet-500/15 text-violet-300 border border-violet-500/20 px-2 py-0.5 rounded-full">
              {PROTOCOL_LABELS[conn.protocol] || conn.protocol}
            </span>
            {!conn.enabled && (
              <span className="text-[10px] font-bold bg-slate-700 text-slate-400 border border-slate-600 px-2 py-0.5 rounded-full">Disabled</span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5 font-mono">
            {(() => {
              switch (conn.protocol) {
                case 'melsec':
                  return `${conn.host || '127.0.0.1'}:${conn.port || 5007} · Frame: ${conn.melsecFrame || '3e_binary'} · Series: ${conn.melsecSeries?.toUpperCase() || 'IQ-F'}`;
                case 's7':
                  return `${conn.host || '127.0.0.1'}:${conn.port || 102} · Rack: ${conn.rack ?? 0} · Slot: ${conn.slot ?? 1} · Model: ${conn.s7Model?.toUpperCase() || 'S7-1500'}`;
                case 'ethernet_ip':
                  return `${conn.host || '127.0.0.1'}:${conn.port || 44818} · Slot: ${conn.cipSlot ?? 0} · CPU: ${conn.eipCpuType || 'CompactLogix'}`;
                case 'profinet':
                  return `${conn.profinetIp || conn.host || '192.168.0.10'} · Station: ${conn.profinetStationName || 'io-device-1'}`;
                case 'profibus':
                  return `${conn.host || '192.168.0.1'}:${conn.port || 502} · Node: ${conn.profibusNodeAddress ?? 3}`;
                case 'iec61850':
                  return `${conn.host || '127.0.0.1'}:${conn.mmsPort || 102} · IED: ${conn.iedName || 'IED1'}`;
                case 'opcua':
                case 'opcda':
                  return `${conn.endpointUrl || 'opc.tcp://127.0.0.1:4840'}`;
                case 'modbus_tcp':
                  return `${conn.host || '127.0.0.1'}:${conn.port || 502} · Unit ID: ${conn.unitId ?? 1}`;
                case 'modbus_rtu':
                case 'rs485':
                case 'rs232':
                case 'usb_serial':
                  return `${conn.portPath || 'COM1'} (${conn.baudRate || 9600}-${conn.dataBits || 8}-${(conn.parity || 'none')[0].toUpperCase()}-${conn.stopBits || 1}) · Unit ID: ${conn.unitId ?? 1}`;
                default:
                  return conn.host ? `${conn.host}:${conn.port || 8080}` : (conn.portPath || conn.endpointUrl || 'Configured');
              }
            })()}
          </p>
        </div>
      </div>
      <div className="flex items-center space-x-2 shrink-0">
        {deleteConfirmId === conn.connectionId ? (
          <div className="flex items-center space-x-2">
            <span className="text-xs text-rose-400">Delete?</span>
            <button
              onClick={() => onDelete(conn.connectionId)}
              className="px-2 py-1 bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs rounded-lg cursor-pointer hover:bg-rose-500/30"
            >
              Yes
            </button>
            <button
              onClick={onDeleteCancel}
              className="px-2 py-1 bg-slate-700 text-slate-300 text-xs rounded-lg cursor-pointer hover:bg-slate-600"
            >
              No
            </button>
          </div>
        ) : (
          <>
            <button
              onClick={() => onEdit(conn)}
              className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              title="Edit"
            >
              <i className="fas fa-pen text-xs"></i>
            </button>
            <button
              onClick={() => onDeleteConfirm(conn.connectionId)}
              className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 flex items-center justify-center transition-all cursor-pointer"
              title="Delete"
            >
              <i className="fas fa-trash-can text-xs"></i>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
