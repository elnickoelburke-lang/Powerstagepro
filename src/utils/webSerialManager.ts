/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { recordConnectionEvent } from './connectionHistory';
import { formatHardwarePolicyError } from './hardwarePolicyGuard';

export interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
  manufacturer?: string;
  serialNumber?: string;
  baudRate: number;
}

export type SerialBaudRate = 9600 | 19200 | 38400 | 57600 | 115200 | 230400 | 460800 | 921600;

export const KNOWN_SILICON_VENDORS = [
  { vid: 0x05c6, name: 'Qualcomm Technologies Inc. (EDL 9008 / Diagnostics)', mode: 'EDL' },
  { vid: 0x0e8d, name: 'MediaTek Inc. (Preloader / BROM USB VCOM)', mode: 'MTK_BROM' },
  { vid: 0x18d1, name: 'Google Tensor Bootloader / Fastboot Interface', mode: 'FASTBOOT' },
  { vid: 0x04e8, name: 'Samsung Electronics (LOKE / Modem Serial)', mode: 'ODIN' },
  { vid: 0x1a86, name: 'WCH CH340 / CH341 USB-to-UART Adapter', mode: 'UART' },
  { vid: 0x10c4, name: 'Silicon Labs CP210x USB-to-UART Bridge', mode: 'UART' },
  { vid: 0x0403, name: 'FTDI FT232R USB-to-UART Bridge', mode: 'UART' },
];

export function formatSerialOpenError(
  err: unknown,
  portInfo?: { usbVendorId?: number; usbProductId?: number }
): string {
  const anyErr = err as { name?: string; message?: string } | null | undefined;
  const raw = String(anyErr?.message || anyErr || '').trim();
  const vidHex =
    typeof portInfo?.usbVendorId === 'number'
      ? `0x${portInfo.usbVendorId.toString(16).padStart(4, '0').toUpperCase()}`
      : null;
  const pidHex =
    typeof portInfo?.usbProductId === 'number'
      ? `0x${portInfo.usbProductId.toString(16).padStart(4, '0').toUpperCase()}`
      : null;
  const hwLabel = vidHex && pidHex ? ` (${vidHex}:${pidHex})` : '';

  if (/failed to open serial port|port is already open|networkerror/i.test(raw)) {
    return (
      `Could not open serial COM port${hwLabel}: host OS or another process holds exclusive access. ` +
      `Close ModemManager / ADB / serial terminals, avoid virtual Bluetooth SPP ports, unplug & replug USB-OTG, or route AT/ADB commands via Host Workstation Bridge (:8765).`
    );
  }

  return formatHardwarePolicyError(err, 'WebSerial');
}

export async function openSerialPortWithFallback(
  port: any,
  preferredBaudRate: SerialBaudRate = 115200
): Promise<SerialBaudRate> {
  if (!port || typeof port.open !== 'function') {
    throw new Error('Selected serial handle does not expose SerialPort.open().');
  }

  // Close stale open stream handle left from a prior failed attempt
  if (port.readable || port.writable) {
    if (typeof port.close === 'function') {
      await port.close().catch(() => {});
      await new Promise((r) => setTimeout(r, 80));
    } else {
      return preferredBaudRate;
    }
  }

  const candidateConfigs: Array<{ baud: SerialBaudRate; options: Record<string, unknown> }> = [
    {
      baud: preferredBaudRate,
      options: {
        baudRate: preferredBaudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        bufferSize: 4096,
        flowControl: 'none',
      },
    },
    {
      baud: preferredBaudRate,
      options: { baudRate: preferredBaudRate },
    },
  ];

  if (preferredBaudRate !== 9600) {
    candidateConfigs.push({
      baud: 9600,
      options: { baudRate: 9600 },
    });
  }

  let lastErr: unknown;
  for (const candidate of candidateConfigs) {
    try {
      await port.open(candidate.options);
      return candidate.baud;
    } catch (err: any) {
      lastErr = err;
      if (err?.name === 'InvalidStateError' && typeof port.close === 'function') {
        await port.close().catch(() => {});
        await new Promise((r) => setTimeout(r, 100));
        try {
          await port.open({ baudRate: candidate.baud });
          return candidate.baud;
        } catch (retryErr) {
          lastErr = retryErr;
        }
      }
      // Permission / Security denials won't succeed on fallback baud profiles — fail fast
      if (err?.name === 'SecurityError' || err?.name === 'NotAllowedError') {
        throw err;
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || 'Failed to open serial port.'));
}

export class WebSerialPortBridge {
  private port: any = null;
  private reader: any = null;
  private writer: any = null;
  private isReading = false;
  private activeBaudRate: SerialBaudRate = 115200;
  private onDataCallbacks: ((data: Uint8Array, text: string) => void)[] = [];
  private onStatusCallbacks: ((status: 'connected' | 'disconnected' | 'error', details?: string) => void)[] = [];

  public static isSupported(): boolean {
    try {
      return typeof navigator !== 'undefined' && Boolean((navigator as any).serial);
    } catch {
      return false;
    }
  }

  public getBaudRate(): SerialBaudRate {
    return this.activeBaudRate;
  }

  public isConnected(): boolean {
    return !!this.port && !!this.port.readable;
  }

  public onData(callback: (data: Uint8Array, text: string) => void): () => void {
    this.onDataCallbacks.push(callback);
    return () => {
      this.onDataCallbacks = this.onDataCallbacks.filter(cb => cb !== callback);
    };
  }

  public onStatus(callback: (status: 'connected' | 'disconnected' | 'error', details?: string) => void): () => void {
    this.onStatusCallbacks.push(callback);
    return () => {
      this.onStatusCallbacks = this.onStatusCallbacks.filter(cb => cb !== callback);
    };
  }

  private notifyStatus(status: 'connected' | 'disconnected' | 'error', details?: string) {
    this.onStatusCallbacks.forEach(cb => {
      try { cb(status, details); } catch (e) { console.error('Serial status listener error:', e); }
    });
  }

  private notifyData(data: Uint8Array, text: string) {
    this.onDataCallbacks.forEach(cb => {
      try { cb(data, text); } catch (e) { console.error('Serial data listener error:', e); }
    });
  }

  /**
   * Request user permission for a WebSerial COM / Modem port.
   * When allowAllPorts is true, omits VID filters so unlocked Android/Samsung/MTK/Qualcomm CDC-ACM
   * modem and diagnostic COM ports are visible alongside USB-UART adapters.
   */
  public async requestAndOpenPort(
    baudRate: SerialBaudRate = 115200,
    allowAllPorts = true
  ): Promise<{ success: boolean; info?: SerialPortInfo; error?: string }> {
    if (!WebSerialPortBridge.isSupported()) {
      return {
        success: false,
        error: 'WebSerial API is not supported in this browser. Please use Google Chrome, Edge, or Chromium v89+.',
      };
    }

    let selectedPortInfo: { usbVendorId?: number; usbProductId?: number } | undefined;

    try {
      if (this.port) {
        await this.disconnect();
      }
      const serial = (navigator as any).serial;
      if (!serial || typeof serial.requestPort !== 'function') {
        return {
          success: false,
          error: 'WebSerial requestPort() is unavailable in this browser context.',
        };
      }
      const filters = KNOWN_SILICON_VENDORS.map((v) => ({ usbVendorId: v.vid }));

      const port = allowAllPorts
        ? await serial.requestPort()
        : await serial.requestPort({ filters });

      if (!port) {
        return { success: false };
      }

      selectedPortInfo = typeof port.getInfo === 'function' ? port.getInfo() : {};
      const openedBaud = await openSerialPortWithFallback(port, baudRate);

      this.port = port;
      this.activeBaudRate = openedBaud;
      void this.startContinuousRead();

      const vidHex = typeof selectedPortInfo?.usbVendorId === 'number' ? selectedPortInfo.usbVendorId.toString(16).padStart(4, '0') : '0000';
      const pidHex = typeof selectedPortInfo?.usbProductId === 'number' ? selectedPortInfo.usbProductId.toString(16).padStart(4, '0') : '0000';
      recordConnectionEvent({
        plane: 'serial',
        action: 'WebSerial COM Port Open',
        outcome: 'success',
        target: `COM 0x${vidHex}:0x${pidHex}`,
        message: `Opened serial COM port @ ${openedBaud} bps`,
      });
      this.notifyStatus('connected', `COM Port active @ ${openedBaud} bps`);

      return {
        success: true,
        info: {
          usbVendorId: selectedPortInfo?.usbVendorId,
          usbProductId: selectedPortInfo?.usbProductId,
          baudRate: openedBaud,
        },
      };
    } catch (err: any) {
      if (err?.name === 'NotFoundError') {
        recordConnectionEvent({
          plane: 'serial',
          action: 'WebSerial COM Port Picker',
          outcome: 'cancelled',
          target: 'COM Port',
          errorName: 'NotFoundError',
          message: 'Serial port picker dismissed without selection.',
        });
        return { success: false };
      }
      const errorMsg = formatSerialOpenError(err, selectedPortInfo);
      recordConnectionEvent({
        plane: 'serial',
        action: 'WebSerial COM Port Open',
        target: 'COM Port',
        errorName: err?.name || 'SerialError',
        message: errorMsg,
      });
      this.notifyStatus('error', errorMsg);
      return { success: false, error: errorMsg };
    }
  }

  /**
   * Sends real AT hardware identification commands (ATI, AT+CGMI, AT+CGMM, AT+CGSN)
   * over an already-open serial/modem COM port and returns genuine received lines.
   */
  public async probeAtModemInfo(timeoutMs = 1100): Promise<{
    ok: boolean;
    rawLines: string[];
    error?: string;
  }> {
    if (!this.isConnected()) {
      return { ok: false, rawLines: [], error: 'No open Serial/Modem COM port.' };
    }

    const collected: string[] = [];
    let buffer = '';
    const unsub = this.onData((_bytes, text) => {
      buffer += text;
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() || '';
      for (const line of parts) {
        const clean = line.trim();
        if (clean) collected.push(clean);
      }
    });

    try {
      const commands = ['ATI\r\n', 'AT+CGMI\r\n', 'AT+CGMM\r\n', 'AT+CGSN\r\n'];
      for (const cmd of commands) {
        const sent = await this.write(cmd);
        if (!sent) {
          return { ok: false, rawLines: collected, error: 'Serial port write failed.' };
        }
        await new Promise((r) => setTimeout(r, 180));
      }
      await new Promise((r) => setTimeout(r, Math.max(200, timeoutMs - commands.length * 180)));
      if (buffer.trim()) collected.push(buffer.trim());
      return { ok: collected.length > 0, rawLines: collected };
    } catch (err: any) {
      return {
        ok: false,
        rawLines: collected,
        error: err?.message || 'AT modem probe interrupted.',
      };
    } finally {
      unsub();
    }
  }

  /**
   * Sends real OEM AT Modem diagnostic / USB-mode commands over an open CDC-ACM COM port
   * (no ADB required) and returns genuine modem RX responses (OK vs firmware ERROR).
   */
  public async runAtUsbDebugSequence(
    mode: 'probe_identity' | 'samsung_at' | 'generic_at' | 'qualcomm_diag'
  ): Promise<{
    ok: boolean;
    mode: string;
    commandsSent: string[];
    acceptedCount: number;
    errorCount: number;
    rawLines: string[];
    summary: string;
  }> {
    const commandMap: Record<'probe_identity' | 'samsung_at' | 'generic_at' | 'qualcomm_diag', string[]> = {
      probe_identity: ['ATI', 'AT+CGMI', 'AT+CGMM', 'AT+DEVCONINFO'],
      samsung_at: [
        'AT+DEVCONINFO',
        'AT+KSTRINGB=0,3',
        'AT+DUMPCTRL=1,0',
        'AT+DEBUGLVC=0,5',
        'AT+SWATD=0',
        'AT+ACTIVATE=0,0,0',
        'AT+SWATD=1',
        'AT+REACTIVE=1,0,0',
      ],
      generic_at: ['ATI', 'AT+USBDEBUG?', 'AT+USBDEBUG=1', 'AT+USBMODE?', 'AT^SETPORT?'],
      qualcomm_diag: ['AT+CGMM', 'AT+CLAC'],
    };

    const cmds = commandMap[mode] || commandMap.probe_identity;
    if (!this.isConnected()) {
      return {
        ok: false,
        mode,
        commandsSent: [],
        acceptedCount: 0,
        errorCount: 0,
        rawLines: [],
        summary: 'No open Serial/Modem COM port. Click "Open COM / AT Modem Port" first.',
      };
    }

    const rawLines: string[] = [];
    let buffer = '';
    const unsub = this.onData((_bytes, text) => {
      buffer += text;
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() || '';
      for (const line of parts) {
        const clean = line.trim();
        if (clean) rawLines.push(clean);
      }
    });

    const sentCmds: string[] = [];
    try {
      for (const cmd of cmds) {
        const wrote = await this.write(`${cmd}\r\n`);
        if (!wrote) break;
        sentCmds.push(cmd);
        await new Promise((r) => setTimeout(r, 240));
      }
      await new Promise((r) => setTimeout(r, 450));
      if (buffer.trim()) rawLines.push(buffer.trim());

      const acceptedCount = rawLines.filter((l) => /^OK$/i.test(l) || /^\+[A-Z0-9_]+:/i.test(l)).length;
      const errorCount = rawLines.filter((l) => /ERROR/i.test(l)).length;

      let summary = '';
      if (rawLines.length === 0) {
        summary = `Sent ${sentCmds.length} AT command(s) (${mode}), but modem returned 0 bytes. Check baud rate (115200) or select the Modem/CDC-ACM COM interface.`;
      } else if (errorCount > 0 && acceptedCount === 0) {
        summary = `Modem replied with ${errorCount} ERROR line(s). Newer One UI / Android firmware patches reject unauthenticated AT USB-debug toggles.`;
      } else if (acceptedCount > 0 && errorCount > 0) {
        summary = `Modem responded to ${sentCmds.length} commands: ${acceptedCount} accepted/info line(s), ${errorCount} rejected (ERROR).`;
      } else {
        summary = `Modem accepted ${acceptedCount} AT response(s) with 0 ERROR replies. Re-scan USB to check for ADB interface (0xFF/0x42/0x01).`;
      }

      recordConnectionEvent({
        plane: 'serial',
        action: `AT Modem Sequence (${mode})`,
        outcome: acceptedCount > 0 ? 'success' : 'blocked',
        target: `COM @ ${this.activeBaudRate}bps`,
        message: summary,
      });

      return {
        ok: acceptedCount > 0,
        mode,
        commandsSent: sentCmds,
        acceptedCount,
        errorCount,
        rawLines,
        summary,
      };
    } catch (err: any) {
      return {
        ok: false,
        mode,
        commandsSent: sentCmds,
        acceptedCount: 0,
        errorCount: 1,
        rawLines,
        summary: err?.message || 'AT sequence interrupted.',
      };
    } finally {
      unsub();
    }
  }

  /**
   * Continuous background stream reader
   */
  private async startContinuousRead() {
    if (!this.port || !this.port.readable) return;
    this.isReading = true;

    const textDecoder = new TextDecoder();

    try {
      while (this.port && this.port.readable && this.isReading) {
        this.reader = this.port.readable.getReader();
        try {
          while (true) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value && value.length > 0) {
              const text = textDecoder.decode(value, { stream: true });
              this.notifyData(value, text);
            }
          }
        } catch (readErr: any) {
          console.warn('WebSerial stream read error or disconnect:', readErr);
          break;
        } finally {
          if (this.reader) {
            try {
              this.reader.releaseLock();
            } catch {
              // Ignore invalid lock release after disconnect
            }
            this.reader = null;
          }
        }
      }
    } catch (outerErr) {
      console.warn('WebSerial continuous read stopped:', outerErr);
    } finally {
      this.isReading = false;
      this.notifyStatus('disconnected', 'Serial port stream closed');
    }
  }

  /**
   * Transmit binary command packet or string
   */
  public async write(payload: Uint8Array | string): Promise<boolean> {
    if (!this.port || !this.port.writable) {
      console.warn('WebSerial port not open for write.');
      return false;
    }

    try {
      const bytes = typeof payload === 'string' 
        ? new TextEncoder().encode(payload)
        : payload;

      this.writer = this.port.writable.getWriter();
      await this.writer.write(bytes);
      return true;
    } catch (err) {
      console.error('Failed to write to WebSerial port:', err);
      return false;
    } finally {
      if (this.writer) {
        try {
          this.writer.releaseLock();
        } catch {
          // Ignore lock release failure if stream closed
        }
        this.writer = null;
      }
    }
  }

  /**
   * Send Qualcomm Sahara Hello Handshake Packet
   * Sahara Command ID 0x01 = HELLO_REQ
   */
  public async sendSaharaHelloHandshake(): Promise<boolean> {
    const packet = new Uint8Array(48);
    const view = new DataView(packet.buffer);
    view.setUint32(0, 0x01, true); // Command: HELLO_REQ
    view.setUint32(4, 0x30, true); // Packet Length: 48 bytes
    view.setUint32(8, 0x02, true); // Version: 2
    view.setUint32(12, 0x01, true); // Compatible: 1
    view.setUint32(16, 0x00, true); // Max Packet Size
    view.setUint32(20, 0x00, true); // Mode: 0 (Image Transfer Pending)
    return this.write(packet);
  }

  /**
   * Close and release COM port
   */
  public async disconnect(): Promise<void> {
    this.isReading = false;
    try {
      if (this.reader) {
        try {
          await this.reader.cancel();
        } catch {
          // ignore cancel errors
        }
      }
      if (this.writer) {
        try {
          await this.writer.abort?.();
        } catch {
          // ignore abort errors
        }
      }
      if (this.port) {
        try {
          await this.port.close();
        } catch {
          // ignore close errors
        }
      }
    } finally {
      this.port = null;
      this.reader = null;
      this.writer = null;
      this.notifyStatus('disconnected');
    }
  }
}

export const serialPortBridge = new WebSerialPortBridge();
