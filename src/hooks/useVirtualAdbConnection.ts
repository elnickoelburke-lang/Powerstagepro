/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { DeviceDeveloperState } from '../types';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedHostWsClient } from '../utils/hostWebSocketClient';
import { executeHostBridgeCommand, loadHostBridgeConfig, pingHostBridge } from '../utils/dualPlaneCommandBus';

export type AdbAuthStatus = 'authorized' | 'unauthorized' | 'authorizing' | 'offline';
export type AdbDeviceConnectionStatus = 'connected' | 'handshake' | 'unauthorized' | 'disconnected';

export interface VirtualAdbConnectionState {
  port: number;
  host: string;
  authStatus: AdbAuthStatus;
  connectionStatus: AdbDeviceConnectionStatus;
  transportType: 'USB_DIRECT' | 'TCP_WIRELESS_LOOPBACK';
  connectionString: string;
  pingLatencyMs: number;
  activeSockets: number;
  rsaKeyFingerprint: string;
  daemonPid: number;
  isPortListening: boolean;
  isRepairing: boolean;
  repairStep: string | null;
  packetsExchanged: number;
  bytesTransferredKb: number;
  protocolVersion: string;
  grantAuthorization: () => void;
  revokeAuthorization: () => void;
  rotatePort: () => void;
  resetToStandardPort: () => void;
  autoRepairConnection: (onLog?: (cmd: string, desc: string) => void) => Promise<boolean>;
}

export function useVirtualAdbConnection(
  _developerState?: DeviceDeveloperState,
  _isAdbEnabled: boolean = true
): VirtualAdbConnectionState {
  const [port, setPort] = useState<number>(5555);
  const [host] = useState<string>('USB/WebUSB');
  const [usbConnected, setUsbConnected] = useState<boolean>(() => sharedWebUsbAdb.isConnected());
  const [hostOnline, setHostOnline] = useState<boolean>(false);
  const [pingLatencyMs, setPingLatencyMs] = useState<number>(0);
  const [isAuthorizing, setIsAuthorizing] = useState<boolean>(false);
  const [isRepairing, setIsRepairing] = useState<boolean>(false);
  const [repairStep, setRepairStep] = useState<string | null>(null);
  const [opsCount, setOpsCount] = useState<number>(0);

  // Sync live WebUSB & Host Bridge transport status without aggressive interval polling
  useEffect(() => {
    let active = true;
    const syncUsb = () => {
      if (active) setUsbConnected(sharedWebUsbAdb.isConnected());
    };

    const unsubHost = sharedHostWsClient.subscribe((snap) => {
      if (!active) return;
      const online = Boolean(snap.connected && snap.authenticated);
      setHostOnline(online);
      setPingLatencyMs(online ? (snap.latencyMs ?? 1) : 0);
    });

    void pingHostBridge(loadHostBridgeConfig(), { silent: true }).then((bridge) => {
      if (!active) return;
      setHostOnline(bridge.online);
      setPingLatencyMs(bridge.online ? (bridge.latencyMs ?? 1) : 0);
    });

    let usb: any = null;
    try {
      usb = typeof navigator !== 'undefined' ? (navigator as any).usb : null;
      usb?.addEventListener?.('connect', syncUsb);
      usb?.addEventListener?.('disconnect', syncUsb);
    } catch {
      // Ignore WebUSB restrictions
    }
    window.addEventListener('focus', syncUsb);

    return () => {
      active = false;
      unsubHost();
      window.removeEventListener('focus', syncUsb);
      try {
        usb?.removeEventListener?.('connect', syncUsb);
        usb?.removeEventListener?.('disconnect', syncUsb);
      } catch {
        // ignore
      }
    };
  }, []);

  const grantAuthorization = useCallback(() => {
    setIsAuthorizing(true);
    void sharedWebUsbAdb
      .connectAndAuthenticate()
      .then(() => {
        setUsbConnected(true);
        setOpsCount((c) => c + 1);
      })
      .catch(() => {
        setUsbConnected(sharedWebUsbAdb.isConnected());
      })
      .finally(() => {
        setIsAuthorizing(false);
      });
  }, []);

  const revokeAuthorization = useCallback(() => {
    void sharedWebUsbAdb.disconnect().finally(() => {
      setUsbConnected(false);
    });
  }, []);

  const rotatePort = useCallback(() => {
    setPort((prev) => (prev === 5555 ? 5037 : 5555));
  }, []);

  const resetToStandardPort = useCallback(() => {
    setPort(5555);
  }, []);

  // Real Host + WebUSB ADB Repair Routine
  const autoRepairConnection = useCallback(async (onLog?: (cmd: string, desc: string) => void): Promise<boolean> => {
    setIsRepairing(true);
    try {
      const cfg = loadHostBridgeConfig();
      const health = await pingHostBridge(cfg);

      if (health.online) {
        setRepairStep('1/3: Restarting host adb server to release USB claims...');
        onLog?.('adb kill-server', 'Stopping host ADB daemon so WebUSB can claim interface...');
        await executeHostBridgeCommand(cfg, 'adb kill-server');
      }

      setRepairStep('2/3: Opening WebUSB ADB transport & signing RSA-2048 token...');
      onLog?.('webusb.connectAndAuthenticate()', 'Requesting Android ADB USB interface and authenticating RSA key...');
      const info = await sharedWebUsbAdb.connectAndAuthenticate((msg) => {
        setRepairStep(msg);
      });

      setUsbConnected(true);
      setOpsCount((c) => c + 1);
      setRepairStep('3/3: Hardware ADB session authorized.');
      onLog?.('adb get-state', `Live USB device connected: ${info.productName} (${info.serialNumber})`);
      return true;
    } catch (err: any) {
      onLog?.('adb reconnect', `Repair failed: ${err?.message || 'No Android USB device selected or interface claimed by host'}`);
      return false;
    } finally {
      setIsRepairing(false);
      setRepairStep(null);
    }
  }, []);

  const authStatus = useMemo<AdbAuthStatus>(() => {
    if (isAuthorizing) return 'authorizing';
    if (usbConnected) return 'authorized';
    if (hostOnline) return 'unauthorized';
    return 'offline';
  }, [isAuthorizing, usbConnected, hostOnline]);

  const connectionStatus = useMemo<AdbDeviceConnectionStatus>(() => {
    if (isRepairing || isAuthorizing) return 'handshake';
    if (usbConnected) return 'connected';
    if (hostOnline) return 'unauthorized';
    return 'disconnected';
  }, [isRepairing, isAuthorizing, usbConnected, hostOnline]);

  const sessionInfo = sharedWebUsbAdb.getSessionInfo();

  return {
    port,
    host,
    authStatus,
    connectionStatus,
    transportType: 'USB_DIRECT',
    connectionString: sessionInfo?.serialNumber || (hostOnline ? '127.0.0.1:8765' : 'Disconnected'),
    pingLatencyMs,
    activeSockets: usbConnected ? 1 : 0,
    rsaKeyFingerprint: usbConnected ? 'WebCrypto RSA-2048 Hardware Trust' : 'Not paired',
    daemonPid: hostOnline ? 8765 : 0,
    isPortListening: usbConnected || hostOnline,
    isRepairing,
    repairStep,
    packetsExchanged: opsCount,
    bytesTransferredKb: 0,
    protocolVersion: 'AOSP ADB v1.0.41 (Hardware-Only)',
    grantAuthorization,
    revokeAuthorization,
    rotatePort,
    resetToStandardPort,
    autoRepairConnection,
  };
}
