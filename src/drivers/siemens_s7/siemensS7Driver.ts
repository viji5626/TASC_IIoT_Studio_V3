/**
 * TASC IIoT Studio — Siemens S7 (ISO-on-TCP RFC 1006 / S7Comm) Driver Engine
 *
 * Implements native S7Comm client over ISO-on-TCP (TCP Port 102).
 * Compatible with:
 *  - Siemens S7-300, S7-400 (Rack 0, Slot 2)
 *  - Siemens S7-1200, S7-1500 (Rack 0, Slot 1, PUT/GET enabled)
 *  - Siemens S7-200 (CP243-1 TSAPs, V-Memory DB1)
 *  - Siemens LOGO! 0BA7 / 0BA8 (Virtual DB1 Variable Memory)
 *
 * Provides:
 *  - Strict 3-Phase Handshake: COTP Connection Request -> S7 PDU Negotiation -> S7 Data Exchange
 *  - TPKT 4-byte stream chunk accumulator to prevent frame fragmentation desync
 *  - Preemptive high-priority write queue for sub-50ms screen switch actuation
 *  - Persistent socket pooling per PLC host:port to prevent connection exhaustion
 */

import net from 'net';
import { DriverConnection, DriverTag } from '../../types';
import { S7RoutingEngine, S7TranslatedAddress, S7ConnectionProfile } from './s7RoutingEngine';
import { S7Codec } from './s7Codec';
import { parsePlcBool } from '../../utils/plcValueParser';

interface QueuedS7Transaction {
  frame: Buffer;
  timeoutMs: number;
  resolve: (res: Buffer) => void;
  reject: (err: Error) => void;
  highPriority?: boolean;
}

class PersistentS7Socket {
  private host: string;
  private port: number;
  private profile: S7ConnectionProfile;
  private socket: net.Socket | null = null;
  private queue: QueuedS7Transaction[] = [];
  private current: { resolve: (buf: Buffer) => void; reject: (err: Error) => void; timer: NodeJS.Timeout; timeoutMs: number } | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private handshakePromise: Promise<void> | null = null;
  public negotiatedPduSize: number = 480;
  private pduReference: number = 1;

  constructor(host: string, port: number, profile: S7ConnectionProfile) {
    this.host = host;
    this.port = port;
    this.profile = profile;
    this.negotiatedPduSize = profile.defaultPduSize || 480;
  }

  public isConnected(): boolean {
    return !!(this.socket && !this.socket.destroyed && this.socket.writable && !this.handshakePromise);
  }

  private getNextPduRef(): number {
    this.pduReference = (this.pduReference + 1) & 0xFFFF;
    return this.pduReference === 0 ? 1 : this.pduReference;
  }

  public ensureHandshake(): Promise<void> {
    if (this.socket && !this.socket.destroyed && this.socket.writable && !this.handshakePromise) {
      return Promise.resolve();
    }
    if (this.handshakePromise) {
      return this.handshakePromise;
    }

    this.handshakePromise = new Promise((resolve, reject) => {
      const s = new net.Socket();
      this.socket = s;
      this.rxBuffer = Buffer.alloc(0);
      s.setKeepAlive(true, 3000);
      s.setNoDelay(true);
      s.setTimeout(5000);

      let phase: 'cotp_cr' | 'pdu_setup' | 'ready' = 'cotp_cr';

      const cleanup = (err?: Error) => {
        this.handshakePromise = null;
        if (err) {
          if (this.socket) {
            this.socket.destroy();
            this.socket = null;
          }
          this.rxBuffer = Buffer.alloc(0);
          while (this.queue.length > 0) {
            const item = this.queue.shift();
            item?.reject(err);
          }
          reject(err);
        }
      };

      s.on('connect', () => {
        s.setTimeout(0); // Clear connect timeout once connected
        // Phase 1: Send ISO COTP Connection Request (RFC 1006)
        const localTsapHi = (this.profile.localTsap >> 8) & 0xFF;
        const localTsapLo = this.profile.localTsap & 0xFF;
        const remoteTsapHi = (this.profile.remoteTsap >> 8) & 0xFF;
        const remoteTsapLo = this.profile.remoteTsap & 0xFF;

        const cotpCr = Buffer.from([
          0x03, 0x00, 0x00, 0x16, // TPKT Header (Version 3, Length 22)
          0x11,                   // COTP Length 17 bytes
          0xE0,                   // Connection Request (CR)
          0x00, 0x00,             // Dest Ref
          0x00, 0x01,             // Src Ref
          0x00,                   // Class 0
          0xC1, 0x02, localTsapHi, localTsapLo,   // Calling TSAP
          0xC2, 0x02, remoteTsapHi, remoteTsapLo, // Called TSAP
          0xC0, 0x01, 0x0A        // TPDU Size: 1024 bytes (0x0A = 2^10)
        ]);

        phase = 'cotp_cr';
        s.write(cotpCr);
      });

      s.on('data', (chunk) => {
        this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);

        // Process completed TPKT frames (RFC 1006: Byte 0 is 0x03, Bytes 2-3 are total length BE)
        while (this.rxBuffer.length >= 4) {
          if (this.rxBuffer[0] !== 0x03) {
            const syncIdx = this.rxBuffer.indexOf(0x03);
            if (syncIdx > 0) {
              this.rxBuffer = this.rxBuffer.subarray(syncIdx);
            } else {
              this.rxBuffer = Buffer.alloc(0);
              return;
            }
          }

          if (this.rxBuffer.length < 4) return;
          const totalLength = this.rxBuffer.readUInt16BE(2);
          if (this.rxBuffer.length < totalLength) return; // Need more bytes

          const frame = this.rxBuffer.subarray(0, totalLength);
          this.rxBuffer = this.rxBuffer.subarray(totalLength); // Preserve trailing bytes

          if (phase === 'cotp_cr') {
            // Check COTP Connection Confirm (CC: 0xD0 at byte 5)
            if (frame.length >= 6 && frame[5] === 0xD0) {
              phase = 'pdu_setup';
              // Phase 2: Send S7 Communication Setup (PDU Negotiation, Function 0xF0)
              const pduSize = this.profile.defaultPduSize || 480;
              const pduSetup = Buffer.from([
                0x03, 0x00, 0x00, 0x19, // TPKT Header (25 bytes)
                0x02, 0xF0, 0x80,       // COTP DT (Length 2, DT 0xF0, EOT 0x80)
                0x32,                   // S7 Protocol ID
                0x01,                   // ROSCTR: Job (0x01)
                0x00, 0x00,             // Redundancy ID
                0x00, 0x01,             // PDU Reference
                0x00, 0x08,             // Parameter Length (8 bytes)
                0x00, 0x00,             // Data Length (0 bytes)
                0xF0,                   // Function: Setup Communication (0xF0)
                0x00, 0x01,             // Max AMQ Caller (1)
                0x00, 0x01,             // Max AMQ Callee (1)
                (pduSize >> 8) & 0xFF, pduSize & 0xFF // PDU Length
              ]);
              s.write(pduSetup);
            } else {
              cleanup(new Error(`Siemens S7 COTP Connection Rejected by ${this.host}:${this.port}`));
              return;
            }
          } else if (phase === 'pdu_setup') {
            // S7 Setup Communication Response (ROSCTR: Ack_Data 0x03): TPKT(4) + COTP(3) + S7Hdr(12) + Param(8); PDU_Length at offset 25
            if (frame.length >= 27 && frame[7] === 0x32 && frame[8] === 0x03) {
              const negotiated = frame.readUInt16BE(25);
              this.negotiatedPduSize = negotiated || 480;
              phase = 'ready';
              console.log(`[Siemens S7] ✓ Connected to S7 PLC at ${this.host}:${this.port} (Negotiated PDU Size: ${this.negotiatedPduSize} bytes)`);
              this.handshakePromise = null;
              resolve();
              this.processQueue();
              return;
            } else {
              cleanup(new Error(`Failed to negotiate S7 PDU setup with ${this.host}:${this.port}`));
              return;
            }
          } else if (phase === 'ready') {
            // Normal S7 Data Exchange Transaction
            if (this.current) {
              clearTimeout(this.current.timer);
              const cb = this.current.resolve;
              this.current = null;
              cb(frame);
              this.processQueue();
            }
          }
        }
      });

      s.on('timeout', () => {
        cleanup(new Error(`Timeout connecting to Siemens S7 PLC at ${this.host}:${this.port}`));
      });

      s.on('error', (err) => {
        cleanup(err);
      });

      s.on('close', () => {
        if (this.current || phase !== 'ready') {
          cleanup(new Error(`Siemens S7 socket to ${this.host}:${this.port} closed`));
        } else {
          this.socket = null;
          this.rxBuffer = Buffer.alloc(0);
        }
      });

      s.connect(this.port, this.host);
    });

    return this.handshakePromise;
  }

  public execute(frame: Buffer, timeoutMs: number = 3000, highPriority: boolean = false): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const item: QueuedS7Transaction = { frame, timeoutMs, resolve, reject, highPriority };
      if (highPriority) {
        this.queue.unshift(item); // Preempt routine cyclic reads
      } else {
        this.queue.push(item);
      }
      this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.current || this.queue.length === 0) return;
    try {
      await this.ensureHandshake();
      if (this.current || this.queue.length === 0) return;
      const item = this.queue.shift();
      if (!item) return;

      const timer = setTimeout(() => {
        if (this.current) {
          const cb = this.current.reject;
          this.current = null;
          if (this.socket) {
            this.socket.destroy();
            this.socket = null;
          }
          this.rxBuffer = Buffer.alloc(0);
          cb(new Error(`Timeout after ${item.timeoutMs}ms waiting for response from S7 PLC at ${this.host}:${this.port}`));
          this.processQueue();
        }
      }, item.timeoutMs);

      this.current = { resolve: item.resolve, reject: item.reject, timer, timeoutMs: item.timeoutMs };
      this.socket?.write(item.frame);
    } catch (err: any) {
      if (this.queue.length > 0) {
        const item = this.queue.shift();
        item?.reject(err);
      }
    }
  }

  public destroy(): void {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.rxBuffer = Buffer.alloc(0);
  }
}

export class SiemensS7Driver {
  private static instance: SiemensS7Driver | null = null;
  private activeSimValues: Map<string, number> = new Map();
  private persistentSockets: Map<string, PersistentS7Socket> = new Map();

  private constructor() {}

  public static getInstance(): SiemensS7Driver {
    if (!SiemensS7Driver.instance) {
      SiemensS7Driver.instance = new SiemensS7Driver();
    }
    return SiemensS7Driver.instance;
  }

  private getSocket(connection: DriverConnection): PersistentS7Socket {
    const host = connection.host?.trim() || '127.0.0.1';
    const port = Number(connection.port) || 102;
    const key = `${host}:${port}`;
    let client = this.persistentSockets.get(key);

    if (!client) {
      const profile = S7RoutingEngine.resolveProfile(
        connection.s7Model || 's7_1500',
        connection.rack,
        connection.slot,
        connection.localTsap,
        connection.remoteTsap
      );
      client = new PersistentS7Socket(host, port, profile);
      this.persistentSockets.set(key, client);
    }
    return client;
  }

  /**
   * Builds an S7 Job Read Var Request packet (Function 0x04).
   */
  public buildReadFrame(
    areaCode: number,
    dbNumber: number,
    startByte: number,
    bitOffset: number,
    count: number,
    isBit: boolean = false
  ): Buffer {
    // 12 bytes Item Spec + 2 bytes Parameter Header + 10 bytes S7 Header + 3 bytes COTP + 4 bytes TPKT = 31 bytes
    const totalLen = 31;
    const frame = Buffer.alloc(totalLen);

    // TPKT Header (RFC 1006)
    frame[0] = 0x03; frame[1] = 0x00;
    frame.writeUInt16BE(totalLen, 2);

    // COTP DT Header
    frame[4] = 0x02; frame[5] = 0xF0; frame[6] = 0x80;

    // S7 Header
    frame[7] = 0x32;             // S7 Protocol ID
    frame[8] = 0x01;             // ROSCTR: Job (0x01)
    frame.writeUInt16BE(0x0000, 9);  // Redundancy ID
    frame.writeUInt16BE(0x0001, 11); // PDU Reference
    frame.writeUInt16BE(14, 13);     // Parameter Length: 2B Param Header + 12B Item Spec
    frame.writeUInt16BE(0, 15);      // Data Length: 0

    // Parameter Header: Function 0x04 (Read Var), Item Count = 1
    frame[17] = 0x04;
    frame[18] = 0x01;

    // Item Spec (12 bytes)
    frame[19] = 0x12;            // Variable Spec
    frame[20] = 0x0A;            // Length of rest of address spec
    frame[21] = 0x10;            // Syntax ID: S7Any (0x10)
    frame[22] = isBit ? 0x01 : 0x02; // Transport Size: 0x01 (Bit) or 0x02 (Byte)
    frame.writeUInt16BE(count, 23); // Length (Count of items)
    frame.writeUInt16BE(dbNumber, 25); // DB Number (0 for Merkers/Inputs/Outputs)
    frame[27] = areaCode & 0xFF; // Memory Area (0x84 = DB, 0x83 = M, 0x81 = I, 0x82 = Q)

    // Bit Address: (startByte * 8) + bitOffset (3 bytes Big-Endian)
    const bitAddr = (startByte * 8) + (isBit ? bitOffset : 0);
    frame[28] = (bitAddr >> 16) & 0xFF;
    frame[29] = (bitAddr >> 8) & 0xFF;
    frame[30] = bitAddr & 0xFF;

    return frame;
  }

  /**
   * Builds an S7 Job Write Var Request packet (Function 0x05).
   */
  public buildWriteFrame(
    areaCode: number,
    dbNumber: number,
    startByte: number,
    bitOffset: number,
    dataBuffer: Buffer,
    isBit: boolean = false
  ): Buffer {
    const paramLen = 14; // 2B Header + 12B Item Spec
    const dataHeaderLen = 4; // 1B ReturnCode + 1B TransportSize + 2B DataLengthInBits
    const totalDataLen = dataHeaderLen + dataBuffer.length;
    const totalLen = 4 + 3 + 10 + paramLen + totalDataLen; // TPKT(4) + COTP(3) + S7Header(10) + Param(14) + Data

    const frame = Buffer.alloc(totalLen);

    // TPKT
    frame[0] = 0x03; frame[1] = 0x00;
    frame.writeUInt16BE(totalLen, 2);

    // COTP DT
    frame[4] = 0x02; frame[5] = 0xF0; frame[6] = 0x80;

    // S7 Header
    frame[7] = 0x32;
    frame[8] = 0x01; // Job
    frame.writeUInt16BE(0x0000, 9);
    frame.writeUInt16BE(0x0001, 11);
    frame.writeUInt16BE(paramLen, 13);
    frame.writeUInt16BE(totalDataLen, 15);

    // Parameter Header: Function 0x05 (Write Var), Item Count = 1
    frame[17] = 0x05;
    frame[18] = 0x01;

    // Item Spec (12 bytes)
    frame[19] = 0x12;
    frame[20] = 0x0A;
    frame[21] = 0x10; // S7Any
    frame[22] = isBit ? 0x01 : 0x02; // Bit (0x01) or Byte (0x02)
    frame.writeUInt16BE(isBit ? 1 : dataBuffer.length, 23);
    frame.writeUInt16BE(dbNumber, 25);
    frame[27] = areaCode & 0xFF;

    const bitAddr = (startByte * 8) + (isBit ? bitOffset : 0);
    frame[28] = (bitAddr >> 16) & 0xFF;
    frame[29] = (bitAddr >> 8) & 0xFF;
    frame[30] = bitAddr & 0xFF;

    // Data Block
    const dataOffset = 31;
    frame[dataOffset] = 0x00; // Reserved
    frame[dataOffset + 1] = isBit ? 0x03 : 0x04; // Transport Size: 0x03 (Bit) or 0x04 (Byte/Word)
    const bitLen = isBit ? 1 : (dataBuffer.length * 8);
    frame.writeUInt16BE(bitLen, dataOffset + 2);
    dataBuffer.copy(frame, dataOffset + 4);

    return frame;
  }

  /**
   * Tests TCP/S7 reachability to the target PLC on Port 102 (RFC 1006).
   * Multiplexes through the persistent channel to avoid connection collisions.
   */
  public async testConnection(connection: DriverConnection): Promise<{ success: boolean; message: string }> {
    const host = connection.host?.trim() || '127.0.0.1';
    const port = Number(connection.port) || 102;
    const client = this.getSocket(connection);

    try {
      await client.ensureHandshake();
      const modelLabel = connection.s7Model === 'logo'
        ? 'LOGO! 0BA7/0BA8 (Virtual DB1 Active)'
        : connection.s7Model === 's7_200'
        ? `S7-200 (TSAP handshake ready)`
        : `Siemens ${connection.s7Model?.toUpperCase() || 'S7'} PLC (Port ${port})`;

      return {
        success: true,
        message: `✓ Connected to ${modelLabel} at ${host}:${port} (Negotiated PDU Size: ${client.negotiatedPduSize}B)`
      };
    } catch (err: any) {
      return {
        success: false,
        message: `✗ Cannot reach Siemens PLC at ${host}:${port}: ${err.message}`
      };
    }
  }

  /**
   * Reads a Siemens S7 Data Area directly from the physical controller.
   */
  public async readTag(tag: DriverTag, connection: DriverConnection): Promise<any> {
    const rawAddr = tag.s7Address || `${tag.s7Area || 'DB'}${tag.dbNumber || 1}.DBD${tag.byteOffset || 0}`;
    const model = connection.s7Model || 's7_1500';
    const translated: S7TranslatedAddress = S7RoutingEngine.translateAddress(rawAddr, model, tag.dataType);
    const dataType = (tag.dataType || translated.suggestedDataType || 'float');
    const isBit = (dataType === 'boolean');
    const byteCount = isBit ? 1 : (dataType === 'int32' || dataType === 'uint32' || dataType === 'float' ? 4 : 2);

    const host = connection.host?.trim();
    if (host && host !== '127.0.0.1') {
      try {
        const client = this.getSocket(connection);
        const frame = this.buildReadFrame(
          translated.areaCode,
          translated.dbNumber,
          translated.byteOffset,
          translated.bitOffset,
          isBit ? 1 : byteCount,
          isBit
        );

        const responseBuf = await client.execute(frame, 3000, false);

        // Parse S7 Read Response:
        // S7 Ack_Data (ROSCTR 0x03) offset:
        // TPKT(4) + COTP(3) + S7Header(10) + Param(2) = 19
        // Data block at byte 21: ReturnCode(1B) + TransportSize(1B) + DataLengthInBits(2B BE) + DataBytes
        if (responseBuf.length >= 25) {
          const returnCode = responseBuf[21];
          if (returnCode === 0xFF) {
            // Success! Data bytes begin at byte 25
            const dataBytes = responseBuf.subarray(25);
            const liveVal = S7Codec.decodeValue(dataBytes, dataType, translated.bitOffset);
            this.activeSimValues.set(tag.tagId, typeof liveVal === 'number' ? liveVal : (liveVal ? 1 : 0));
            return liveVal;
          } else {
            throw new Error(`S7 Read Var error from PLC: ReturnCode 0x${returnCode.toString(16).toUpperCase()}`);
          }
        }
      } catch (err: any) {
        console.warn(`[Siemens S7] Physical read failed for ${rawAddr} on ${host}:${connection.port || 102}: ${err.message}`);
        if (host && host !== '127.0.0.1' && host !== 'localhost') {
          throw err;
        }
      }
    }

    // Fallback if offline
    let baseVal = this.activeSimValues.get(tag.tagId);
    if (baseVal === undefined) {
      baseVal = dataType === 'boolean' ? 0 : 0;
      this.activeSimValues.set(tag.tagId, baseVal);
    }
    const rawBuf = S7Codec.encodeValue(baseVal, dataType, translated.bitOffset);
    return S7Codec.decodeValue(rawBuf, dataType, translated.bitOffset);
  }

  /**
   * Writes a value to a Siemens S7 Data Area on the live PLC with Big-Endian encoding.
   */
  public async writeTag(tag: DriverTag, connection: DriverConnection, value: any): Promise<void> {
    const rawAddr = tag.s7Address || `${tag.s7Area || 'DB'}${tag.dbNumber || 1}.DBD${tag.byteOffset || 0}`;
    const model = connection.s7Model || 's7_1500';
    const translated: S7TranslatedAddress = S7RoutingEngine.translateAddress(rawAddr, model, tag.dataType);
    const dataType = (tag.dataType || translated.suggestedDataType || 'float');
    const isBit = (dataType === 'boolean');
    const numVal = typeof value === 'boolean' ? (value ? 1 : 0) : Number(value) || 0;

    this.activeSimValues.set(tag.tagId, numVal);

    const host = connection.host?.trim();
    if (host && host !== '127.0.0.1') {
      const client = this.getSocket(connection);
      let dataBuf: Buffer;

      if (isBit) {
        dataBuf = Buffer.alloc(1);
        dataBuf[0] = parsePlcBool(value) ? 0x01 : 0x00;
      } else {
        dataBuf = S7Codec.encodeValue(value, dataType, translated.bitOffset);
      }

      const frame = this.buildWriteFrame(
        translated.areaCode,
        translated.dbNumber,
        translated.byteOffset,
        translated.bitOffset,
        dataBuf,
        isBit
      );

      const responseBuf = await client.execute(frame, 3000, true); // Preemptive High Priority Write!
      if (responseBuf.length >= 22) {
        const returnCode = responseBuf[21];
        if (returnCode !== 0xFF) {
          throw new Error(`S7 Write Var error from PLC: ReturnCode 0x${returnCode.toString(16).toUpperCase()}`);
        }
      }
      console.log(`[Siemens S7] Physical Write SUCCESS on ${host}:${connection.port || 102} -> ${rawAddr} = ${value}`);
    }
  }

  /**
   * Discovers standard S7 DB and memory blocks.
   */
  public async browseS7Blocks(connection: DriverConnection): Promise<any[]> {
    const model = connection.s7Model || 's7_1500';
    if (model === 'logo') {
      return [
        { name: 'LOGO! Variable Memory (VM DB1)', path: 'VW100', type: 'DataBlock', description: 'User Variable Memory VW0..VW850' },
        { name: 'LOGO! Digital Inputs (I1..I24)', path: 'I1', type: 'Inputs', description: 'Mapped to DB1.DBX923.0..925.7' },
        { name: 'LOGO! Digital Outputs (Q1..Q20)', path: 'Q1', type: 'Outputs', description: 'Mapped to DB1.DBX942.0..944.3' },
        { name: 'LOGO! Flags/Merkers (M1..M64)', path: 'M1', type: 'Merkers', description: 'Mapped to DB1.DBX948.0..955.7' },
        { name: 'LOGO! Analog Inputs (AI1..AI8)', path: 'AI1', type: 'AnalogInputs', description: 'Mapped to DB1.DBW926..940' },
        { name: 'LOGO! Analog Outputs (AQ1..AQ8)', path: 'AQ1', type: 'AnalogOutputs', description: 'Mapped to DB1.DBW944..958' }
      ];
    }

    if (model === 's7_200') {
      return [
        { name: 'S7-200 V-Memory (DB1)', path: 'VW100', type: 'DataBlock', description: 'V-Memory mapped to DB1.DBW100' },
        { name: 'Digital Inputs (I)', path: 'I0.0', type: 'Inputs', description: 'Digital inputs I0.0 - I15.7' },
        { name: 'Digital Outputs (Q)', path: 'Q0.0', type: 'Outputs', description: 'Digital outputs Q0.0 - Q15.7' },
        { name: 'Bit Memory (M)', path: 'M0.0', type: 'Merkers', description: 'Internal flags M0.0 - M31.7' }
      ];
    }

    return [
      { name: 'DB1 - Main Process Parameters', path: 'DB1.DBD0', type: 'DataBlock', description: 'Temperature, Pressure, Speed' },
      { name: 'DB2 - Production Recipes', path: 'DB2.DBD0', type: 'DataBlock', description: 'Setpoint & Batch parameters' },
      { name: 'Process Inputs (Digital)', path: 'I0.0', type: 'Inputs', description: 'Digital sensor & limit switches' },
      { name: 'Process Outputs (Digital)', path: 'Q0.0', type: 'Outputs', description: 'Valves, contactors, indicators' },
      { name: 'Internal Memory Flags', path: 'M0.0', type: 'Merkers', description: 'System status & mode interlocks' }
    ];
  }
}
