/**
 * TASC IIoT Studio — Mitsubishi MELSEC (MC Protocol / SLMP) Driver Engine
 *
 * Implements MC Protocol 3E Binary Frame, 3E ASCII Frame, and 1E Binary Frame
 * Batch Read (0x0401) & Batch Write (0x1401) with Little-Endian byte codecs.
 *
 * Fully integrated physical TCP communication for Mitsubishi FX5S, FX5U, FX5UJ,
 * iQ-R, Q-Series, L-Series, and FX-Series PLCs with persistent socket queuing.
 */

import net from 'net';
import { DriverConnection, DriverTag } from '../../types';
import { parseMelsecAddress, ParsedMelsecAddress } from './melsecAddressParser';
import { MelsecCodec } from './melsecCodec';

interface QueuedTransaction {
  frame: Buffer;
  timeoutMs: number;
  resolve: (buf: Buffer) => void;
  reject: (err: Error) => void;
}

class PersistentMelsecSocket {
  private host: string;
  private port: number;
  private socket: net.Socket | null = null;
  private queue: QueuedTransaction[] = [];
  private current: { resolve: (buf: Buffer) => void; reject: (err: Error) => void; timer: NodeJS.Timeout; timeoutMs: number } | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private connectPromise: Promise<void> | null = null;

  constructor(host: string, port: number) {
    this.host = host;
    this.port = port;
  }

  public isConnected(): boolean {
    return !!(this.socket && !this.socket.destroyed && this.socket.writable);
  }

  private ensureConnected(): Promise<void> {
    if (this.socket && !this.socket.destroyed && this.socket.writable) {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = new Promise((resolve, reject) => {
      const s = new net.Socket();
      this.socket = s;
      this.rxBuffer = Buffer.alloc(0);
      s.setKeepAlive(true, 3000);
      s.setNoDelay(true);
      s.setTimeout(4000);

      const cleanup = () => {
        this.connectPromise = null;
      };

      s.once('connect', () => {
        s.setTimeout(0); // Clear connect timeout once connected
        cleanup();
        resolve();
      });

      s.once('timeout', () => {
        s.destroy();
        cleanup();
        reject(new Error(`Timeout connecting to MELSEC PLC at ${this.host}:${this.port}`));
      });

      s.on('data', (chunk) => {
        this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
        this.checkRxBuffer();
      });

      const onFail = (err: Error) => {
        cleanup();
        if (this.socket) {
          this.socket.destroy();
          this.socket = null;
        }
        this.rxBuffer = Buffer.alloc(0);
        if (this.current) {
          clearTimeout(this.current.timer);
          const cb = this.current.reject;
          this.current = null;
          cb(err);
        }
        while (this.queue.length > 0) {
          const item = this.queue.shift();
          if (item) item.reject(err);
        }
        reject(err);
      };

      s.on('error', onFail);
      s.on('close', () => {
        if (this.current) {
          onFail(new Error(`MELSEC socket to ${this.host}:${this.port} closed`));
        } else {
          this.socket = null;
          this.rxBuffer = Buffer.alloc(0);
        }
      });

      s.connect(this.port, this.host);
    });

    return this.connectPromise;
  }

  private checkRxBuffer(): void {
    if (!this.current) return;

    // Minimum 3E Binary header is 9 bytes to read dataLength (Subheader 2B, Net 1B, PC 1B, DestIO 2B, Station 1B, DataLength 2B)
    while (this.rxBuffer.length >= 9 && this.current) {
      // 3E Binary response subheader is 0xD0 0x00
      if (this.rxBuffer[0] !== 0xD0 || this.rxBuffer[1] !== 0x00) {
        // Find 0xD0 0x00 to re-sync framing in case of extraneous bytes
        const syncIdx = this.rxBuffer.indexOf(Buffer.from([0xD0, 0x00]));
        if (syncIdx > 0) {
          this.rxBuffer = this.rxBuffer.subarray(syncIdx);
        } else if (syncIdx === -1 && this.rxBuffer.length > 2) {
          this.rxBuffer = this.rxBuffer.subarray(this.rxBuffer.length - 1);
          return;
        }
      }

      if (this.rxBuffer.length < 9) return;

      const dataLength = this.rxBuffer.readUInt16LE(7);
      const totalExpected = 9 + dataLength;

      if (this.rxBuffer.length < totalExpected) {
        // Need more data from socket
        return;
      }

      // We have the complete frame!
      clearTimeout(this.current.timer);
      const res = this.rxBuffer.subarray(0, totalExpected);
      this.rxBuffer = this.rxBuffer.subarray(totalExpected); // Preserve trailing bytes for next frame!
      const cb = this.current.resolve;
      this.current = null;
      cb(res);
      this.processQueue();
    }
  }

  public execute(frame: Buffer, timeoutMs: number = 3000, highPriority: boolean = false): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const item: QueuedTransaction = { frame, timeoutMs, resolve, reject };
      if (highPriority) {
        this.queue.unshift(item); // Preempt cyclic polling reads!
      } else {
        this.queue.push(item);
      }
      this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.current || this.queue.length === 0) return;
    try {
      await this.ensureConnected();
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
          cb(new Error(`Timeout after ${item.timeoutMs}ms waiting for PLC ${this.host}:${this.port}`));
          this.processQueue();
        }
      }, item.timeoutMs);

      this.current = { resolve: item.resolve, reject: item.reject, timer, timeoutMs: item.timeoutMs };
      this.socket?.write(item.frame);
      // Check in case response was already in buffer
      this.checkRxBuffer();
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

export class MelsecDriver {
  private static instance: MelsecDriver | null = null;
  private activeSimValues: Map<string, number> = new Map();
  private persistentSockets: Map<string, PersistentMelsecSocket> = new Map();

  private constructor() {}

  public static getInstance(): MelsecDriver {
    if (!MelsecDriver.instance) {
      MelsecDriver.instance = new MelsecDriver();
    }
    return MelsecDriver.instance;
  }

  private getSocket(host: string, port: number): PersistentMelsecSocket {
    const key = `${host}:${port}`;
    let client = this.persistentSockets.get(key);
    if (!client) {
      client = new PersistentMelsecSocket(host, port);
      this.persistentSockets.set(key, client);
    }
    return client;
  }

  /**
   * Constructs an MC Protocol Request Packet based on frame format (3E Binary / 3E ASCII / 1E Binary).
   */
  public buildReadFrame(
    connection: DriverConnection,
    parsed: ParsedMelsecAddress,
    points: number = 1
  ): Buffer | string {
    const frameType = connection.melsecFrame || '3e_binary';
    const netNo = connection.networkNumber ?? 0;
    const pcNo = connection.pcNumber ?? 255;
    const ioNo = connection.destinationModuleIoNumber ?? 1023; // 0x03FF
    const stationNo = connection.destinationModuleStationNumber ?? 0;

    if (frameType === '3e_binary') {
      // 3E Binary Request
      // Subheader (2B: 0x50 0x00) + Net(1B) + PC(1B) + DestIO(2B LE) + Station(1B)
      // Request Data Length (2B LE: 12B) + Timer(2B LE: 0x0010 = 2500ms)
      // Command (2B LE: 0x0401) + Subcommand (2B LE: isBit ? 0x0001 : 0x0000)
      // Head Device Number (3B LE) + Device Code (1B) + Device Points (2B LE)
      const frame = Buffer.alloc(21);
      frame[0] = 0x50; frame[1] = 0x00;           // Subheader
      frame[2] = netNo & 0xFF;                     // Network No
      frame[3] = pcNo & 0xFF;                      // PC No
      frame.writeUInt16LE(ioNo, 4);                // Dest Module I/O (0x03FF)
      frame[6] = stationNo & 0xFF;                 // Dest Station No
      frame.writeUInt16LE(12, 7);                  // Data Length (12 bytes)
      frame.writeUInt16LE(16, 9);                  // CPU Timer (2500ms)
      frame.writeUInt16LE(0x0401, 11);             // Command: Batch Read
      frame.writeUInt16LE(parsed.isBitDevice ? 0x0001 : 0x0000, 13); // Subcommand
      // 3-byte Head Device Number (LE)
      frame[15] = parsed.headDeviceNumber & 0xFF;
      frame[16] = (parsed.headDeviceNumber >> 8) & 0xFF;
      frame[17] = (parsed.headDeviceNumber >> 16) & 0xFF;
      frame[18] = parsed.deviceCode & 0xFF;        // Device Code (e.g. 0xA8 for D, 0x90 for M)
      frame.writeUInt16LE(points, 19);             // Points
      return frame;
    } else if (frameType === '3e_ascii') {
      const subheader = '5000';
      const netStr = netNo.toString(16).padStart(2, '0').toUpperCase();
      const pcStr = pcNo.toString(16).padStart(2, '0').toUpperCase();
      const ioStr = ioNo.toString(16).padStart(4, '0').toUpperCase();
      const stStr = stationNo.toString(16).padStart(2, '0').toUpperCase();
      const lenStr = '0018';
      const timerStr = '0010';
      const cmdStr = '0401';
      const subCmdStr = parsed.isBitDevice ? '0001' : '0000';
      const devCodeStr = parsed.deviceType.padEnd(2, '*');
      const headDevStr = parsed.headDeviceNumber.toString(10).padStart(6, '0');
      const pointsStr = points.toString(16).padStart(4, '0').toUpperCase();

      return `${subheader}${netStr}${pcStr}${ioStr}${stStr}${lenStr}${timerStr}${cmdStr}${subCmdStr}${devCodeStr}${headDevStr}${pointsStr}`;
    } else {
      const frame = Buffer.alloc(11);
      frame[0] = parsed.isBitDevice ? 0x00 : 0x01;
      frame[1] = pcNo & 0xFF;
      frame.writeUInt16LE(16, 2);
      frame.writeUInt32LE(parsed.headDeviceNumber, 4);
      frame.writeUInt16LE(parsed.deviceCode, 8);
      frame[10] = points & 0xFF;
      return frame;
    }
  }

  /**
   * Constructs an MC Protocol Batch Write Request Packet (Command 0x1401).
   */
  public buildWriteFrame(
    connection: DriverConnection,
    parsed: ParsedMelsecAddress,
    dataBuffer: Buffer,
    points: number = 1
  ): Buffer {
    const netNo = connection.networkNumber ?? 0;
    const pcNo = connection.pcNumber ?? 255;
    const ioNo = connection.destinationModuleIoNumber ?? 1023; // 0x03FF
    const stationNo = connection.destinationModuleStationNumber ?? 0;
    const isBit = parsed.isBitDevice;

    const requestDataLen = 12 + dataBuffer.length;
    const frame = Buffer.alloc(9 + requestDataLen);

    frame[0] = 0x50; frame[1] = 0x00;           // Subheader
    frame[2] = netNo & 0xFF;                     // Network No
    frame[3] = pcNo & 0xFF;                      // PC No
    frame.writeUInt16LE(ioNo, 4);                // Dest Module I/O (0x03FF)
    frame[6] = stationNo & 0xFF;                 // Dest Station No
    frame.writeUInt16LE(requestDataLen, 7);      // Request Data Length
    frame.writeUInt16LE(16, 9);                  // CPU Timer (2500ms)
    frame.writeUInt16LE(0x1401, 11);             // Command: Batch Write (0x1401)
    frame.writeUInt16LE(isBit ? 0x0001 : 0x0000, 13); // Subcommand
    // 3-byte Head Device Number (LE)
    frame[15] = parsed.headDeviceNumber & 0xFF;
    frame[16] = (parsed.headDeviceNumber >> 8) & 0xFF;
    frame[17] = (parsed.headDeviceNumber >> 16) & 0xFF;
    frame[18] = parsed.deviceCode & 0xFF;        // Device Code
    frame.writeUInt16LE(points, 19);             // Points
    dataBuffer.copy(frame, 21);                  // Write Data
    return frame;
  }

  /**
   * Executes a frame transaction against the physical PLC.
   * High-priority writes preempt cyclic polling transactions.
   */
  public async executeTransaction(connection: DriverConnection, frame: Buffer, highPriority: boolean = false): Promise<Buffer> {
    const host = connection.host?.trim() || '127.0.0.1';
    const port = Number(connection.port) || 5007;
    const timeoutMs = Math.max(1000, Number(connection.timeout || connection.connectTimeoutMs) || 3000);

    const client = this.getSocket(host, port);
    const responseBuf = await client.execute(frame, timeoutMs, highPriority);

    if (responseBuf.length >= 11) {
      const endCode = responseBuf.readUInt16LE(9);
      if (endCode !== 0) {
        throw new Error(`MELSEC MC Protocol error from PLC (End Code 0x${endCode.toString(16).toUpperCase()})`);
      }
    }
    return responseBuf;
  }

  /**
   * Tests TCP reachability to the target MELSEC PLC on Port 5007 / 5006.
   * Multiplexes through the persistent channel to prevent physical FX5 connection pool exhaustion.
   */
  public async testConnection(connection: DriverConnection): Promise<{ success: boolean; message: string }> {
    const host = connection.host?.trim() || '127.0.0.1';
    const port = Number(connection.port) || 5007;
    const frameType = connection.melsecFrame || '3e_binary';

    try {
      const dummyParsed = parseMelsecAddress('D0', 'uint16');
      const frame = this.buildReadFrame(connection, dummyParsed, 1);
      const res = await this.executeTransaction(connection, Buffer.isBuffer(frame) ? frame : Buffer.from(frame, 'ascii'));
      if (res && res.length >= 11) {
        const endCode = res.readUInt16LE(9);
        if (endCode === 0) {
          return {
            success: true,
            message: `✓ Connected to Mitsubishi ${connection.melsecSeries?.toUpperCase() || 'MELSEC'} PLC at ${host}:${port} (${frameType.toUpperCase()} verified with live D0 handshake)`
          };
        } else {
          return {
            success: false,
            message: `✗ MELSEC PLC at ${host}:${port} returned Error End Code 0x${endCode.toString(16).toUpperCase()}`
          };
        }
      }
      return {
        success: true,
        message: `✓ Connected to Mitsubishi PLC at ${host}:${port}`
      };
    } catch (err: any) {
      const hint = (err.code === 'ECONNREFUSED' || err.message?.includes('ECONNREFUSED'))
        ? ' (Port is closed. In GX Works3 -> Ethernet Port -> External Device Configuration, ensure "SLMP Connection" [TCP, Port 5007] is configured, written to PLC, and the CPU rebooted.)'
        : '';
      return {
        success: false,
        message: `✗ Cannot reach MELSEC PLC at ${host}:${port}: ${err.message}${hint}`
      };
    }
  }

  /**
   * Reads an entire block of registers or bits from the physical PLC in one high-efficiency frame.
   */
  public async readBlock(block: any, connection: DriverConnection): Promise<Array<{ tagId: string; value: any; quality: string; qualityText: string; error?: string }>> {
    const dummyParsed: ParsedMelsecAddress = {
      valid: true,
      deviceType: block.deviceType,
      deviceCode: block.deviceCode,
      isBitDevice: block.isBitDevice,
      headDeviceNumber: block.startAddress,
      suggestedDataType: block.isBitDevice ? 'boolean' : 'int16',
      formattedAddress: `${block.deviceType}${block.startAddress}`
    };

    const frame = this.buildReadFrame(connection, dummyParsed, block.count) as Buffer;
    const responseBuf = await this.executeTransaction(connection, frame);

    if (responseBuf.length < 11) {
      throw new Error(`Incomplete MELSEC response: received ${responseBuf.length} bytes`);
    }

    const endCode = responseBuf.readUInt16LE(9);
    if (endCode !== 0) {
      throw new Error(`MELSEC error from PLC: EndCode 0x${endCode.toString(16).toUpperCase()}`);
    }

    const dataBuf = responseBuf.subarray(11);
    const results: Array<{ tagId: string; value: any; quality: string; qualityText: string; error?: string }> = [];

    for (const tagMeta of block.tags) {
      try {
        let val: any;
        if (block.isBitDevice) {
          // Bit devices (M, X, Y, B, SM): each byte holds 2 nibbles
          const offset = tagMeta.offset;
          const byteIdx = Math.floor(offset / 2);
          if (byteIdx < dataBuf.length) {
            const rawByte = dataBuf[byteIdx];
            const nibble = (offset % 2 === 0) ? (rawByte >> 4) : (rawByte & 0x0F);
            val = (nibble !== 0);
          } else {
            val = false;
          }
        } else {
          // Word devices (D, W, ZR, R, etc.): 2 bytes per word
          const byteOffset = tagMeta.offset * 2;
          const byteLen = (tagMeta.wordCount || 1) * 2;
          if (byteOffset + byteLen <= dataBuf.length) {
            const slice = dataBuf.subarray(byteOffset, byteOffset + byteLen);
            val = MelsecCodec.decodeValue(slice, tagMeta.dataType, tagMeta.bitOffset || 0, false);
          } else {
            val = 0;
          }
        }

        // Cache the live value
        const numCache = typeof val === 'boolean' ? (val ? 1 : 0) : Number(val) || 0;
        this.activeSimValues.set(tagMeta.tag.tagId, numCache);

        results.push({
          tagId: tagMeta.tag.tagId,
          value: val,
          quality: 'good',
          qualityText: 'Good'
        });
      } catch (err: any) {
        results.push({
          tagId: tagMeta.tag.tagId,
          value: null,
          quality: 'bad',
          qualityText: err.message || 'Decode error',
          error: err.message
        });
      }
    }

    return results;
  }

  /**
   * Reads a single Mitsubishi device register or relay directly from the physical PLC.
   */
  public async readTag(tag: DriverTag, connection: DriverConnection): Promise<any> {
    const rawAddr = tag.melsecAddress || `D${tag.address ?? 100}`;
    const parsed: ParsedMelsecAddress = parseMelsecAddress(rawAddr, tag.dataType);
    const dataType = (tag.dataType || parsed.suggestedDataType || 'float');

    if (connection.host && connection.host !== '127.0.0.1') {
      try {
        const points = parsed.isBitDevice ? 1 : MelsecCodec.getWordPoints(dataType, false);
        const frame = this.buildReadFrame(connection, parsed, points) as Buffer;
        const responseBuf = await this.executeTransaction(connection, frame);

        if (responseBuf.length >= 11) {
          const endCode = responseBuf.readUInt16LE(9);
          if (endCode !== 0) {
            throw new Error(`MELSEC error from PLC: EndCode 0x${endCode.toString(16).toUpperCase()}`);
          }
          const dataBuf = responseBuf.subarray(11);
          if (parsed.isBitDevice || dataType === 'boolean') {
            const nibble = (dataBuf[0] >> 4) & 0x0F;
            const liveVal = (nibble !== 0);
            this.activeSimValues.set(tag.tagId, liveVal ? 1 : 0);
            return liveVal;
          } else {
            const liveVal = MelsecCodec.decodeValue(dataBuf, dataType, 0, false);
            this.activeSimValues.set(tag.tagId, typeof liveVal === 'number' ? liveVal : 0);
            return liveVal;
          }
        }
      } catch (err: any) {
        console.warn(`[MelsecDriver] Physical read failed for ${rawAddr} on ${connection.host}:${connection.port || 5007}: ${err.message}`);
        if (connection.host && connection.host !== '127.0.0.1' && connection.host !== 'localhost') {
          throw err;
        }
      }
    }

    // Fallback if offline
    let baseVal = this.activeSimValues.get(tag.tagId);
    if (baseVal === undefined) {
      baseVal = (parsed.isBitDevice || dataType === 'boolean') ? 0 : 0;
      this.activeSimValues.set(tag.tagId, baseVal);
    }
    const rawBuf = MelsecCodec.encodeValue(baseVal, dataType, 0, parsed.isBitDevice);
    return MelsecCodec.decodeValue(rawBuf, dataType, 0, parsed.isBitDevice);
  }

  /**
   * Writes a value to a Mitsubishi device register with Little-Endian encoding to the live PLC.
   */
  public async writeTag(tag: DriverTag, connection: DriverConnection, value: any): Promise<void> {
    const rawAddr = tag.melsecAddress || `D${tag.address ?? 100}`;
    const parsed: ParsedMelsecAddress = parseMelsecAddress(rawAddr, tag.dataType);
    const dataType = (tag.dataType || parsed.suggestedDataType || 'float');
    const boolVal = Boolean(value) && value !== '0' && value !== 0 && String(value).toLowerCase() !== 'false';
    const numVal = (parsed.isBitDevice || dataType === 'boolean') ? (boolVal ? 1 : 0) : Number(value) || 0;

    console.log(`[MelsecDriver] MC Protocol Write on ${connection.host}:${connection.port || 5007} -> ${rawAddr} = ${value} (parsed: ${numVal})`);
    this.activeSimValues.set(tag.tagId, numVal);

    if (connection.host && connection.host !== '127.0.0.1') {
      let dataBuf: Buffer;
      let points = 1;

      if (parsed.isBitDevice) {
        dataBuf = Buffer.alloc(1);
        dataBuf[0] = boolVal ? 0x10 : 0x00;
        points = 1;
      } else {
        dataBuf = MelsecCodec.encodeValue(value, dataType);
        points = Math.max(1, Math.floor(dataBuf.length / 2));
      }

      const frame = this.buildWriteFrame(connection, parsed, dataBuf, points);
      await this.executeTransaction(connection, frame, true); // High-Priority preemptive write!
      console.log(`[MelsecDriver] Physical MC Protocol Write SUCCESS: ${rawAddr} = ${value}`);
    }
  }

  /**
   * Discovers standard MELSEC device registers.
   */
  public async browseMelsecDevices(connection: DriverConnection): Promise<any[]> {
    return [
      { name: 'Data Registers (D)', path: 'D100', type: 'WordRegister', description: 'General numerical data & variables (D0 - D65535, Base 10)' },
      { name: 'Link Registers (W)', path: 'W100', type: 'LinkRegister', description: 'Network shared memory registers (W0 - WFFFF, Base 16)' },
      { name: 'Internal Relays (M)', path: 'M100', type: 'BitRelay', description: 'Internal auxiliary coils & interlocks (M0 - M65535, Base 10)' },
      { name: 'Physical Inputs (X)', path: 'X0', type: 'BitInput', description: 'Hardware input status (X0 - X1FFF, Base 16)' },
      { name: 'Physical Outputs (Y)', path: 'Y0', type: 'BitOutput', description: 'Hardware output control (Y0 - Y1FFF, Base 16)' },
      { name: 'Link Relays (B)', path: 'B0', type: 'LinkBit', description: 'Network shared bit relays (B0 - B1FFF, Base 16)' },
      { name: 'File Registers (ZR)', path: 'ZR1000', type: 'ExtensionRegister', description: 'Extension file memory (ZR0 - ZR100000, Base 10)' },
      { name: 'Special Relays (SM)', path: 'SM400', type: 'SpecialRelay', description: 'PLC system diagnostic & clock pulses (Base 10)' }
    ];
  }
}
