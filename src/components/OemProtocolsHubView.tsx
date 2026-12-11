/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Bluetooth,
  Cable,
  Check,
  Copy,
  Cpu,
  Play,
  Radio,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  Usb,
  Zap,
} from 'lucide-react';
import {
  GOOGLE_PIXEL_AT_PRESETS,
  GOOGLE_PROTOCOL_SPECS,
  GOOGLE_USB_PID_CATALOG,
  GOOGLE_VENDOR_ID,
  classifyGooglePid,
  probeGoogleAdbTelemetry,
  probeGoogleAoaLive,
  probeGoogleFastPairBle,
  probeGoogleFastbootLive,
  runGooglePixelAtWebSerial,
  sendGoogleFastbootRawCommand,
  type GoogleAdbTelemetrySnapshot,
  type GoogleFastbootLiveResult,
} from '../utils/googleMobileProtocolEngine';
import {
  SAMSUNG_AT_COMMAND_PRESETS,
  SAMSUNG_PROTOCOL_SPECS,
  SAMSUNG_USB_PID_CATALOG,
  SAMSUNG_VENDOR_ID,
  classifySamsungPid,
  probeSamsungExynosEub,
  probeSamsungOdinLive,
  runSamsungAtCommandsWebSerial,
  type ParsedDevconinfo,
  type ParsedPitTable,
} from '../utils/samsungProtocolEngine';
import {
  SAMSUNG_USB_SETTINGS_MODES,
  probeQcdmViaWebUsb,
  probeQdssViaWebUsb,
  probeQmiRmnetViaWebUsb,
  probeRndisViaWebUsb,
  type SamsungUsbSettingsModeId,
} from '../utils/samsungUsbCompositionProtocols';
import {
  getSafeNavigatorUsb,
  probeAnyUsbDevice,
  type UniversalUsbProbeReport,
} from '../utils/universalUsbConnector';
import {
  formatHardwarePolicyError,
  requestUsbDeviceSafe,
} from '../utils/hardwarePolicyGuard';
import { executeLiveAdbShell } from '../utils/hardwareAdbBridge';
import {
  ACME_PROVIDER_OPTIONS,
  GP_AID_PRESETS,
  MDC_COMMAND_CATALOG,
  SAMSUNG_IR_KEYCODES,
  buildIsoSelectAidApdu,
  buildSapAccessoryServicesXml,
  buildSapSessionFrame,
  buildScp03InitUpdateApdu,
  createSignedAcmeJws,
  decodeMatterQrPayload,
  decodeSapSessionFrame,
  deriveScp03SessionKeys,
  encodeMdcPacket,
  encodeSamsung32Ir,
  fetchAllowlistedAcmeDirectory,
  formatMdcLinuxCommands,
  generateScp11EphemeralPayload,
  parseHexInputToBytes,
  probeConsumerIrViaAdb,
  probeIotRadioWebSerial,
  probeKnoxAcmeAndUcmViaAdb,
  probeSamsungOmapiAndEseViaAdb,
  probeSamsungSapViaAdb,
  probeSmartThingsAndMatterViaAdb,
  probeWebUsbCcidApdu,
  sendMdcOverWebSerial,
  type AcmeProviderId,
} from '../utils/samsungExtendedProtocols';
import { toHexString } from '../utils/webUsbBareMetalTransports';

interface OemProtocolsHubViewProps {
  onLogTelemetry?: (level: 'info' | 'action' | 'success' | 'warn', message: string, command?: string) => void;
  onOpenOdinFlasher?: () => void;
  onOpenKnoxSuite?: () => void;
}

type VendorTab = 'google' | 'samsung' | 'usb_matrix';
type GooglePanel = 'overview' | 'fastboot' | 'aoa' | 'modem_ble';
type SamsungPanel =
  | 'overview'
  | 'odin_eub'
  | 'at_modem'
  | 'usb_0808'
  | 'sap_mdc'
  | 'scp_acme'
  | 'ir_iot';

export const OemProtocolsHubView: React.FC<OemProtocolsHubViewProps> = ({
  onLogTelemetry,
  onOpenOdinFlasher,
  onOpenKnoxSuite,
}) => {
  const [vendorTab, setVendorTab] = useState<VendorTab>('google');
  const [googlePanel, setGooglePanel] = useState<GooglePanel>('overview');
  const [samsungPanel, setSamsungPanel] = useState<SamsungPanel>('overview');

  // Shared live hardware state
  const [isBusy, setIsBusy] = useState(false);
  const [usbReport, setUsbReport] = useState<UniversalUsbProbeReport | null>(null);
  const [rawUsbDevice, setRawUsbDevice] = useState<any>(null);
  const [wireLog, setWireLog] = useState<string[]>([
    'Ready. Connect a Google Pixel (VID 0x18D1) or Samsung Galaxy (VID 0x04E8) over USB, Serial, BLE, or ADB.',
  ]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Google live state
  const [googleAdbSnap, setGoogleAdbSnap] = useState<GoogleAdbTelemetrySnapshot | null>(null);
  const [googleFastbootSnap, setGoogleFastbootSnap] = useState<GoogleFastbootLiveResult | null>(null);
  const [fastbootCmdInput, setFastbootCmdInput] = useState('getvar:product');
  const [aoaSwitchMode, setAoaSwitchMode] = useState(false);
  const [pixelAtInput, setPixelAtInput] = useState('ATI');

  // Samsung live state
  const [samsungPit, setSamsungPit] = useState<ParsedPitTable | null>(null);
  const [samsungDevcon, setSamsungDevcon] = useState<ParsedDevconinfo | null>(null);
  const [samsungAtInput, setSamsungAtInput] = useState('AT+DEVCONINFO');
  const [selected0808Mode, setSelected0808Mode] = useState<SamsungUsbSettingsModeId>('RMNET_DM_MODEM_ADPL_QDSS');

  // Extended Samsung Protocols state (SAP, MDC, SCP03/11, ACME, IR32, Matter/IoT)
  const [sapServiceName, setSapServiceName] = useState('PowerStageCompanion');
  const [sapChannelId, setSapChannelId] = useState('104');
  const [sapPayloadText, setSapPayloadText] = useState('{"cmd":"watch_status"}');
  const [mdcDisplayId, setMdcDisplayId] = useState('1');
  const [mdcCmdHex, setMdcCmdHex] = useState('11');
  const [mdcDataHex, setMdcDataHex] = useState('01');
  const [mdcTargetIp, setMdcTargetIp] = useState('192.168.1.50');

  const [scpAidHex, setScpAidHex] = useState(GP_AID_PRESETS[0].aidHex);
  const [scpStaticEncHex, setScpStaticEncHex] = useState('404142434445464748494A4B4C4D4E4F');
  const [scpStaticMacHex, setScpStaticMacHex] = useState('404142434445464748494A4B4C4D4E4F');
  const [scpHostChalHex, setScpHostChalHex] = useState('0102030405060708');
  const [scpCardChalHex, setScpCardChalHex] = useState('1112131415161718');
  const [scpDerivedOut, setScpDerivedOut] = useState<{
    sEncHex: string;
    sMacHex: string;
    sRmacHex: string;
    hostCryptogramHex: string;
    externalAuthApduHex: string;
  } | null>(null);
  const [scp11Out, setScp11Out] = useState<{
    publicKeyUncompressedHex: string;
    mutualAuthApduHex: string;
  } | null>(null);

  const [acmeProvider, setAcmeProvider] = useState<AcmeProviderId>('letsencrypt_staging');
  const [acmeNonce, setAcmeNonce] = useState('');
  const [acmeDomainInput, setAcmeDomainInput] = useState('device-01.knox.example.com');
  const [acmeJwsOut, setAcmeJwsOut] = useState('');

  const [irAddrHex, setIrAddrHex] = useState('0x07');
  const [irCmdHex, setIrCmdHex] = useState('0x02');
  const [irKeyName, setIrKeyName] = useState('KEY_POWER');
  const [matterQrInput, setMatterQrInput] = useState('MT:Y.K9042C00KA0648G00');

  // USB PID Matrix search
  const [matrixQuery, setMatrixQuery] = useState('');

  const pushLog = (line: string) => {
    const ts = new Date().toLocaleTimeString([], { hour12: false });
    setWireLog((prev) => [`[${ts}] ${line}`, ...prev].slice(0, 120));
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleScanUsbDevice = async () => {
    setIsBusy(true);
    pushLog('Opening WebUSB selector (unfiltered) to classify Samsung / Google USB descriptors...');
    try {
      const { report, rawDevice } = await probeAnyUsbDevice({ useAlreadyPairedOnly: false });
      setUsbReport(report);
      setRawUsbDevice(rawDevice);
      const googleMatch = report.vendorId === GOOGLE_VENDOR_ID ? classifyGooglePid(report.productId) : null;
      const samsungMatch = report.vendorId === SAMSUNG_VENDOR_ID ? classifySamsungPid(report.productId) : null;

      if (googleMatch) {
        setVendorTab('google');
        pushLog(`Detected Google ${googleMatch.modeName} (${report.vidHex}:${report.pidHex}) — ${googleMatch.protocolStack}`);
      } else if (samsungMatch) {
        setVendorTab('samsung');
        pushLog(`Detected Samsung ${samsungMatch.modeName} (${report.vidHex}:${report.pidHex}) — ${samsungMatch.protocolStack}`);
      } else {
        pushLog(`USB Probe: ${report.manufacturerName || 'Unknown'} ${report.productName || ''} (${report.vidHex}:${report.pidHex}) · ${report.interfaces.length} interface(s)`);
      }
      onLogTelemetry?.('info', `USB Protocol Scan: ${report.vidHex}:${report.pidHex} (${report.diagnosisSummary})`);
    } catch (err: any) {
      pushLog(`USB scan stopped: ${err?.message || 'Cancelled'}`);
    } finally {
      setIsBusy(false);
    }
  };

  /* -------------------- GOOGLE LIVE RUNNERS -------------------- */

  const handleGoogleAdbProbe = async () => {
    setIsBusy(true);
    pushLog('Probing connected Google / Android device over live ADB...');
    try {
      const snap = await probeGoogleAdbTelemetry();
      setGoogleAdbSnap(snap);
      if (snap.ok) {
        pushLog(`ADB (${snap.transport}): ${snap.fields.MODEL || 'Android'} · ${snap.fields.HARDWARE || ''} · Slot ${snap.fields.SLOT || 'n/a'}`);
        onLogTelemetry?.('success', `Google ADB telemetry captured via ${snap.transport}`);
      } else {
        pushLog(`ADB unavailable: ${snap.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleGoogleFastbootConnect = async () => {
    setIsBusy(true);
    pushLog('Connecting to Google Fastboot / fastbootd over WebUSB (0xFF/0x42/0x03)...');
    try {
      const res = await probeGoogleFastbootLive();
      setGoogleFastbootSnap(res);
      res.logs.forEach((l) => pushLog(`[FASTBOOT] ${l}`));
      if (!res.ok && res.error) pushLog(`[FASTBOOT ERROR] ${res.error}`);
      if (res.ok) {
        onLogTelemetry?.('success', `Connected Fastboot target ${res.productName || ''} (${res.vidHex}:${res.pidHex})`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendFastbootCmd = async (e?: React.FormEvent, overrideCmd?: string) => {
    e?.preventDefault();
    const cmd = (overrideCmd ?? fastbootCmdInput).trim();
    if (!cmd) return;
    setIsBusy(true);
    pushLog(`[FASTBOOT TX] ${cmd}`);
    try {
      const res = await sendGoogleFastbootRawCommand(cmd);
      res.infoMessages.forEach((m) => pushLog(`[FASTBOOT INFO] ${m}`));
      pushLog(`[FASTBOOT RX] ${res.status}${res.payload ? `: ${res.payload}` : ''}`);
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Fastboot "${cmd}" -> ${res.status}`, cmd);
    } catch (err: any) {
      pushLog(`[FASTBOOT ERROR] ${err?.message || 'Command failed'}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleGoogleAoaProbe = async () => {
    setIsBusy(true);
    pushLog(`Running Google AOA v1/v2 EP0 probe (${aoaSwitchMode ? 'Probe + Switch to 0x2D00' : 'Read-only GetProtocol 51'})...`);
    try {
      const res = await probeGoogleAoaLive(aoaSwitchMode);
      res.logs.forEach((l) => pushLog(`[AOA] ${l}`));
      if (res.error) pushLog(`[AOA ERROR] ${res.error}`);
      if (res.ok) {
        onLogTelemetry?.('success', `AOA v${res.aoaProtocolVersion} detected on ${res.deviceLabel || 'handset'}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handlePixelAtRun = async (cmds: string[]) => {
    setIsBusy(true);
    pushLog(`[PIXEL AT] Opening WebSerial for ${cmds.join(', ')}...`);
    try {
      const res = await runGooglePixelAtWebSerial(cmds);
      if (res.portInfo) pushLog(`[PIXEL AT] Port: ${res.portInfo}`);
      res.transcript.forEach((t) => {
        pushLog(`[AT TX] ${t.command}`);
        pushLog(`[AT RX] ${t.response}`);
      });
      if (res.error) pushLog(`[PIXEL AT ERROR] ${res.error}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleFastPairBleScan = async () => {
    setIsBusy(true);
    pushLog('Scanning for Google Fast Pair Service (BLE UUID 0xFE2C)...');
    try {
      const res = await probeGoogleFastPairBle();
      if (res.ok) {
        pushLog(`[FAST PAIR] Found "${res.deviceName}" (GATT ${res.gattConnected ? 'connected' : 'advertised'})`);
        (res.characteristics || []).forEach((ch) => {
          pushLog(`[FAST PAIR CHAR] ${ch.uuid} [${ch.properties.join(',')}]${ch.sampleHex ? ` -> ${ch.sampleHex}` : ''}`);
        });
        onLogTelemetry?.('success', `Google Fast Pair BLE device probed: ${res.deviceName}`);
      } else {
        pushLog(`[FAST PAIR] ${res.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  /* -------------------- SAMSUNG LIVE RUNNERS -------------------- */

  const handleSamsungOdinProbe = async () => {
    setIsBusy(true);
    pushLog('Initiating Samsung Odin / LOKE WebUSB handshake (0x04E8:0x685D) + PIT download...');
    try {
      const res = await probeSamsungOdinLive(true);
      res.logs.forEach((l) => pushLog(`[ODIN] ${l}`));
      if (res.pitTable) setSamsungPit(res.pitTable);
      if (res.error) pushLog(`[ODIN ERROR] ${res.error}`);
      if (res.ok) {
        onLogTelemetry?.('success', `Samsung Odin/LOKE handshake confirmed on ${res.deviceName || 'Galaxy'}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSamsungEubProbe = async () => {
    setIsBusy(true);
    pushLog('Probing Samsung Exynos USB Boot (EUB 0x04E8:0x1234) endpoints...');
    try {
      const res = await probeSamsungExynosEub();
      if (res.ok) {
        pushLog(
          `[EXYNOS EUB] ${res.deviceLabel} (${res.vidHex}:${res.pidHex}) · IF#${res.interfaceNumber ?? '?'} IN:EP${res.bulkIn ?? '?'} OUT:EP${res.bulkOut ?? '?'} · DNW Header: ${res.sampleDnwHeaderHex}`
        );
        onLogTelemetry?.('success', `Samsung Exynos EUB endpoint probed (${res.vidHex}:${res.pidHex})`);
      } else {
        pushLog(`[EXYNOS EUB] ${res.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSamsungAtRun = async (cmds: string[]) => {
    setIsBusy(true);
    pushLog(`[SAMSUNG AT] Opening WebSerial (VID 0x04E8) for ${cmds.join(', ')}...`);
    try {
      const res = await runSamsungAtCommandsWebSerial(cmds);
      if (res.portInfo) pushLog(`[SAMSUNG AT] Port: ${res.portInfo}`);
      res.transcript.forEach((t) => {
        pushLog(`[AT TX] ${t.command}`);
        pushLog(`[AT RX] ${t.response}`);
      });
      if (res.parsedDevconinfo) {
        setSamsungDevcon(res.parsedDevconinfo);
        pushLog(
          `[DEVCONINFO] Model=${res.parsedDevconinfo.model || '?'} SN=${res.parsedDevconinfo.serial || '?'} CSC=${res.parsedDevconinfo.csc || '?'}`
        );
      }
      if (res.error) pushLog(`[SAMSUNG AT ERROR] ${res.error}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSamsung0808WireProbe = async (proto: 'dm' | 'rmnet' | 'rndis' | 'qdss') => {
    setIsBusy(true);
    pushLog(`Running Samsung *#0808# live WebUSB ${proto.toUpperCase()} probe...`);
    try {
      let targetDev = rawUsbDevice;
      if (!targetDev) {
        const usb = getSafeNavigatorUsb();
        if (!usb) {
          pushLog('[0808 PROBE] WebUSB API is unavailable in this browser.');
          return;
        }
        targetDev = await requestUsbDeviceSafe(usb, {
          filters: [{ vendorId: SAMSUNG_VENDOR_ID }, { vendorId: 0x05c6 }],
        });
        setRawUsbDevice(targetDev);
      }

      if (proto === 'dm') {
        const res = await probeQcdmViaWebUsb(targetDev);
        pushLog(
          `[QCDM/DM IF#${res.interfaceNumber}] ${res.ok ? `OK · ${res.buildStrings.join(' | ') || 'Response received'}` : res.error || 'No response'}`
        );
        if (res.rawResponsesHex.length > 0) pushLog(`[QCDM RX] ${res.rawResponsesHex[0]}`);
      } else if (proto === 'rmnet') {
        const res = await probeQmiRmnetViaWebUsb(targetDev);
        pushLog(
          `[RMNET/QMI IF#${res.interfaceNumber}] ${res.ok ? `OK · ${res.services.length} QMI service(s)` : res.error || 'No response'}`
        );
        if (res.rawHex) pushLog(`[QMI RX] ${res.rawHex}`);
      } else if (proto === 'rndis') {
        const res = await probeRndisViaWebUsb(targetDev);
        pushLog(
          `[RNDIS IF#${res.interfaceNumber}] ${res.ok ? `OK · v${res.majorVersion ?? '?'}.${res.minorVersion ?? '?'} (maxPkts=${res.maxPacketsPerTransfer ?? '?'})` : res.error || 'No response'}`
        );
        if (res.rawHex) pushLog(`[RNDIS RX] ${res.rawHex}`);
      } else {
        const res = await probeQdssViaWebUsb(targetDev);
        pushLog(
          `[QDSS IF#${res.interfaceNumber}] ${res.ok ? `Captured ${res.bytesCaptured} trace bytes` : res.error || 'No trace data'}`
        );
        if (res.sampleHex) pushLog(`[QDSS RX] ${res.sampleHex}`);
      }
    } catch (err: any) {
      pushLog(`[0808 PROBE NOTE] ${formatHardwarePolicyError(err, 'WebUSB')}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDispatchAdbSpec = async (name: string, adbCommand: string) => {
    setIsBusy(true);
    pushLog(`[ADB TX] ${name}: ${adbCommand}`);
    try {
      const res = await executeLiveAdbShell(adbCommand);
      if (res.ok) {
        pushLog(`[ADB RX (${res.transport})] ${(res.stdout || '(empty)').replace(/\s+/g, ' ').slice(0, 320)}`);
        onLogTelemetry?.('success', `ADB protocol query succeeded: ${name}`, adbCommand);
      } else {
        pushLog(`[ADB ERROR] ${res.error || res.stderr || 'No active ADB transport'}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  /* -------------------- EXTENDED SAMSUNG PROTOCOL RUNNERS -------------------- */

  const mdcPacket = useMemo(() => {
    const cmdByte = parseInt(mdcCmdHex, 16);
    const dispId = parseInt(mdcDisplayId, 10);
    return encodeMdcPacket(
      Number.isFinite(cmdByte) ? cmdByte : 0x00,
      Number.isFinite(dispId) ? dispId : 1,
      parseHexInputToBytes(mdcDataHex)
    );
  }, [mdcCmdHex, mdcDisplayId, mdcDataHex]);

  const mdcLinuxCmd = useMemo(
    () => formatMdcLinuxCommands(mdcTargetIp, mdcPacket.bytes),
    [mdcTargetIp, mdcPacket.bytes]
  );

  const sapFrameBytes = useMemo(() => {
    const ch = parseInt(sapChannelId, 10);
    return buildSapSessionFrame(Number.isFinite(ch) ? ch : 104, sapPayloadText, false);
  }, [sapChannelId, sapPayloadText]);

  const sapDecoded = useMemo(() => decodeSapSessionFrame(sapFrameBytes), [sapFrameBytes]);

  const irEncoded = useMemo(
    () => encodeSamsung32Ir(irAddrHex || '0x07', irCmdHex || '0x02', irKeyName || 'KEY_CUSTOM'),
    [irAddrHex, irCmdHex, irKeyName]
  );

  const matterDecoded = useMemo(() => decodeMatterQrPayload(matterQrInput), [matterQrInput]);

  const handleRunMdcSerial = async () => {
    setIsBusy(true);
    pushLog(`[MDC TX RS-232C] ${mdcPacket.hex} (checksum ${mdcPacket.checksumHex})`);
    try {
      const res = await sendMdcOverWebSerial(mdcPacket.bytes);
      if (res.ok && res.decoded) {
        pushLog(`[MDC RX] ${res.rxHex} -> ${res.decoded.note}`);
        onLogTelemetry?.('success', `Samsung MDC response: ${res.decoded.note}`);
      } else {
        pushLog(`[MDC] ${res.error || 'No display response'}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeriveScp03 = async () => {
    setIsBusy(true);
    try {
      const out = await deriveScp03SessionKeys({
        staticEncHex: scpStaticEncHex,
        staticMacHex: scpStaticMacHex,
        hostChallengeHex: scpHostChalHex,
        cardChallengeHex: scpCardChalHex,
      });
      setScpDerivedOut(out);
      pushLog(`[SCP03 KDF] Derived S-ENC/S-MAC/S-RMAC + EXT AUTH (${out.externalAuthApduHex})`);
    } catch (err: any) {
      pushLog(`[SCP03 ERROR] ${err?.message || 'KDF failed'}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleGenerateScp11 = async () => {
    setIsBusy(true);
    try {
      const out = await generateScp11EphemeralPayload();
      setScp11Out(out);
      pushLog(`[SCP11 ECDH P-256] Generated ephemeral key & MUTUAL AUTH APDU (${out.mutualAuthApduHex.slice(0, 48)}...)`);
    } catch (err: any) {
      pushLog(`[SCP11 ERROR] ${err?.message || 'Key generation failed'}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleProbeCcidAid = async (mode: 'select' | 'init_update') => {
    setIsBusy(true);
    const apdu =
      mode === 'select'
        ? buildIsoSelectAidApdu(scpAidHex)
        : buildScp03InitUpdateApdu(0x00, scpHostChalHex).apdu;
    pushLog(`[CCID 0x0B TX] ${toHexString(apdu, 48)}`);
    try {
      const res = await probeWebUsbCcidApdu(apdu);
      if (res.ok) {
        pushLog(`[CCID RX (${res.readerName})] ATR=${res.atrHex} | APDU=${res.apduRxHex}`);
        onLogTelemetry?.('success', `WebUSB CCID APDU exchange succeeded on ${res.readerName}`);
      } else {
        pushLog(`[CCID] ${res.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleFetchAcmeDir = async () => {
    setIsBusy(true);
    pushLog(`[ACME] Fetching RFC 8555 directory for ${acmeProvider}...`);
    try {
      const res = await fetchAllowlistedAcmeDirectory(acmeProvider);
      if (res.ok) {
        if (res.replayNonce) setAcmeNonce(res.replayNonce);
        pushLog(`[ACME] Directory OK (${res.providerUrl}) · Replay-Nonce: ${res.replayNonce || 'none'}`);
      } else {
        pushLog(`[ACME ERROR] ${res.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleSignAcmeJws = async () => {
    setIsBusy(true);
    try {
      const providerUrl =
        ACME_PROVIDER_OPTIONS.find((p) => p.id === acmeProvider)?.url ||
        'https://acme-staging-v02.api.letsencrypt.org/new-order';
      const signed = await createSignedAcmeJws({
        url: providerUrl.replace('/directory', '/new-order'),
        nonce: acmeNonce || 'NONCE_FROM_NEW_NONCE',
        payloadObject: {
          identifiers: [{ type: 'dns', value: acmeDomainInput.trim() || 'device.knox.local' }],
        },
      });
      setAcmeJwsOut(signed.jwsJson);
      pushLog(`[ACME ES256] Signed RFC 8555 JWS order payload for ${acmeDomainInput}`);
    } catch (err: any) {
      pushLog(`[ACME SIGN ERROR] ${err?.message || 'Failed'}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleProbeIotSerial = async (mode: 'zwave_get_version' | 'zigbee_znp_ping') => {
    setIsBusy(true);
    pushLog(`[IOT SERIAL TX] Running ${mode}...`);
    try {
      const res = await probeIotRadioWebSerial(mode);
      pushLog(`[IOT TX] ${res.txHex}`);
      if (res.ok) {
        pushLog(`[IOT RX] ${res.rxHex} (${res.rxAscii})`);
      } else {
        pushLog(`[IOT] ${res.error}`);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const selected0808Spec = useMemo(
    () => SAMSUNG_USB_SETTINGS_MODES.find((m) => m.id === selected0808Mode) || SAMSUNG_USB_SETTINGS_MODES[0],
    [selected0808Mode]
  );

  const combinedPidRows = useMemo(() => {
    const q = matrixQuery.trim().toLowerCase();
    const rows = [
      ...GOOGLE_USB_PID_CATALOG.map((p) => ({ vendor: 'Google', vidHex: '0x18D1', ...p })),
      ...SAMSUNG_USB_PID_CATALOG.map((p) => ({ vendor: 'Samsung', vidHex: '0x04E8', ...p })),
    ];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.vendor.toLowerCase().includes(q) ||
        r.pidHex.toLowerCase().includes(q) ||
        r.modeName.toLowerCase().includes(q) ||
        r.protocolStack.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
    );
  }, [matrixQuery]);

  return (
    <div className="space-y-6">
      {/* Top Bar Contract: Breadcrumb + Title + Primary Hardware Scan Action */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <div className="text-xs font-medium text-slate-500">
            Flashing &amp; Hardware / Google &amp; Samsung Protocols
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Google &amp; Samsung Mobile Protocols
          </h1>
          <p className="text-sm text-slate-600">
            Live WebUSB, WebSerial, WebBluetooth, ADB, and Linux tooling across Google Pixel/AOSP (VID 0x18D1) and Samsung Galaxy (VID 0x04E8) protocol stacks.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleScanUsbDevice}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Usb className="w-3.5 h-3.5" />
            <span>{isBusy ? 'Probing…' : 'Scan USB Device'}</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={handleGoogleAdbProbe}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Terminal className="w-3.5 h-3.5 text-slate-500" />
            <span>Probe Live ADB</span>
          </button>
        </div>
      </div>

      {/* Live USB Detection Banner (only shown after a scan) */}
      {usbReport && (
        <div className="px-4 py-3 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-slate-900">
              {usbReport.manufacturerName || 'USB Device'} {usbReport.productName || ''}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-blue-700 font-semibold">
              {usbReport.vidHex}:{usbReport.pidHex}
            </span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-slate-600">{usbReport.diagnosisSummary}</span>
          </div>
          <span className="font-mono tabular-nums text-slate-500 shrink-0">
            {usbReport.interfaces.length} interface{usbReport.interfaces.length === 1 ? '' : 's'}
          </span>
        </div>
      )}

      {/* Primary Vendor Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Protocol Vendor Suite"
          className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-slate-200"
        >
          {(
            [
              { id: 'google', label: 'Google Mobile (0x18D1)', count: GOOGLE_PROTOCOL_SPECS.length },
              { id: 'samsung', label: 'Samsung Mobile (0x04E8)', count: SAMSUNG_PROTOCOL_SPECS.length },
              { id: 'usb_matrix', label: 'USB VID/PID Matrix', count: GOOGLE_USB_PID_CATALOG.length + SAMSUNG_USB_PID_CATALOG.length },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={vendorTab === tab.id}
              onClick={() => setVendorTab(tab.id)}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-2 cursor-pointer whitespace-nowrap transition-colors ${
                vendorTab === tab.id
                  ? 'bg-white text-blue-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-400">{tab.count}</span>
            </button>
          ))}
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-500">
          Linux host scripts · WebUSB · WebSerial · WebBluetooth
        </div>
      </div>

      {/* ===================================================================
          TAB 1: GOOGLE MOBILE PHONE PROTOCOLS (PIXEL / TENSOR / AOSP)
         =================================================================== */}
      {vendorTab === 'google' && (
        <div className="space-y-5">
          {/* Sub-module Switcher */}
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
            {(
              [
                { id: 'overview', label: 'All Google Protocols (10)', icon: Smartphone },
                { id: 'fastboot', label: 'Fastboot & fastbootd Live', icon: Zap },
                { id: 'aoa', label: 'AOA v1/v2 & Android Auto', icon: Cable },
                { id: 'modem_ble', label: 'Pixel AT Modem & Fast Pair BLE', icon: Bluetooth },
              ] as const
            ).map((sub) => {
              const Icon = sub.icon;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => setGooglePanel(sub.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                    googlePanel === sub.id
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{sub.label}</span>
                </button>
              );
            })}
          </div>

          {/* Live Google ADB Telemetry Strip if captured */}
          {googleAdbSnap?.ok && (
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                <div className="text-xs font-semibold text-slate-900">
                  Live Android / Pixel ADB Telemetry · <span className="font-mono text-emerald-700">{googleAdbSnap.transport}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGoogleAdbSnap(null)}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
                {Object.entries(googleAdbSnap.fields).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <div className="text-[11px] text-slate-500 font-medium">{k}</div>
                    <div className="font-mono text-slate-900 truncate" title={v}>
                      {v || '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Google Panel: Overview (All 10 Google Mobile Protocols) */}
          {googlePanel === 'overview' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
              {GOOGLE_PROTOCOL_SPECS.map((spec) => (
                <div key={spec.id} className="p-4 sm:p-5 space-y-3 hover:bg-slate-50/50 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-slate-900">{spec.name}</h3>
                        <span className="text-xs text-slate-500 font-medium">· {spec.layer}</span>
                      </div>
                      <div className="text-xs font-mono text-slate-600">{spec.transport}</div>
                      <p className="text-xs text-slate-600 leading-relaxed">{spec.summary}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {spec.adbCommand && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDispatchAdbSpec(spec.name, spec.adbCommand!)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Run ADB</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyText(spec.id, spec.linuxCommand)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        {copiedKey === spec.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-400" />
                            <span>Copy Linux</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    <code>{spec.linuxCommand}</code>
                  </pre>
                </div>
              ))}
            </div>
          )}

          {/* Google Panel: Fastboot & fastbootd Live Console */}
          {googlePanel === 'fastboot' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    AOSP Fastboot &amp; Userspace fastbootd (WebUSB 0xFF/0x42/0x03)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pair a Pixel or AOSP handset in Bootloader (`0x4EE0`) or Userspace `fastbootd` (`0xD00D`) to read bootloader variables and run live commands.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleGoogleFastbootConnect}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>Connect Fastboot</span>
                </button>
              </div>

              <div className="p-5 space-y-4">
                <form onSubmit={handleSendFastbootCmd} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={fastbootCmdInput}
                    onChange={(e) => setFastbootCmdInput(e.target.value)}
                    placeholder="getvar:all, oem device-info, reboot-bootloader..."
                    aria-label="Fastboot command"
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Command</span>
                  </button>
                </form>

                <div className="flex flex-wrap gap-2">
                  {[
                    'getvar:product',
                    'getvar:current-slot',
                    'getvar:unlocked',
                    'getvar:is-userspace',
                    'getvar:version-bootloader',
                    'oem device-info',
                    'reboot-fastboot',
                    'reboot-bootloader',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setFastbootCmdInput(preset);
                        void handleSendFastbootCmd(undefined, preset);
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-mono cursor-pointer whitespace-nowrap"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {googleFastbootSnap?.ok && (
                  <div className="pt-3 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-900 mb-2">
                      Connected Target: {googleFastbootSnap.productName || 'Fastboot Device'} ·{' '}
                      <span className="font-mono text-blue-700">
                        {googleFastbootSnap.vidHex}:{googleFastbootSnap.pidHex}
                      </span>
                      {googleFastbootSnap.isUserspaceFastbootd ? ' · fastbootd (userspace)' : ' · Bootloader'}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                      {Object.entries(googleFastbootSnap.variables).map(([k, v]) => (
                        <div key={k} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 min-w-0">
                          <div className="text-[11px] font-mono text-slate-500">{k}</div>
                          <div className="font-mono text-slate-900 font-semibold truncate" title={v}>
                            {v}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Google Panel: AOA v1/v2 & Android Auto */}
          {googlePanel === 'aoa' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Android Open Accessory (AOA v1 / v2) &amp; Android Auto Protocol
                  </h3>
                  <p className="text-xs text-slate-600">
                    Sends EP0 vendor control transfer <span className="font-mono text-slate-800">AOA_GET_PROTOCOL (51)</span>, optional string descriptors (<span className="font-mono">52</span>), and accessory re-enumeration (<span className="font-mono">53</span> -&gt; <span className="font-mono">0x18D1:0x2D00/0x2D01</span>).
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={aoaSwitchMode}
                      onChange={(e) => setAoaSwitchMode(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Switch to 0x2D00
                  </label>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleGoogleAoaProbe}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Cable className="w-3.5 h-3.5" />
                    <span>Run AOA Probe</span>
                  </button>
                </div>
              </div>

              <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-2">
                  <div className="font-semibold text-slate-900">AOA Control Requests (EP0)</div>
                  <div className="font-mono text-[11px] text-slate-700 space-y-1">
                    <div>51 · AOA_GET_PROTOCOL (IN, 2B LE version)</div>
                    <div>52 · AOA_SEND_STRING (OUT, idx 0..5 identity)</div>
                    <div>53 · AOA_START_ACCESSORY (OUT, re-enumerate)</div>
                    <div>54..57 · AOA v2 Virtual HID Register / Event</div>
                    <div>58 · AOA v2 USB Audio Routing Mode</div>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="font-semibold text-slate-900">Accessory Re-Enumeration PIDs (VID 0x18D1)</div>
                  <div className="font-mono text-[11px] text-slate-700 space-y-1">
                    <div>0x2D00 · AOA v1 Bulk</div>
                    <div>0x2D01 · AOA v1 + ADB</div>
                    <div>0x2D02 / 0x2D03 · AOA v2 Audio (+ ADB)</div>
                    <div>0x2D04 / 0x2D05 · AOA v2 Accessory + Audio (+ ADB)</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Google Panel: Pixel Shannon/Qualcomm AT Modem & Fast Pair BLE */}
          {googlePanel === 'modem_ble' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Pixel AT Serial */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-4 sm:p-5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Pixel Baseband AT Console (Shannon / Qualcomm)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Send live AT commands over WebSerial to Pixel Tensor (Samsung Shannon 5123/5300/5400) or Snapdragon modem serial ports.
                  </p>
                </div>
                <div className="p-4 sm:p-5 space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handlePixelAtRun([pixelAtInput]);
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={pixelAtInput}
                      onChange={(e) => setPixelAtInput(e.target.value)}
                      placeholder="ATI"
                      aria-label="Pixel AT command"
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={isBusy}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Send AT
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-1.5">
                    {GOOGLE_PIXEL_AT_PRESETS.map((p) => (
                      <button
                        key={p.command}
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setPixelAtInput(p.command);
                          void handlePixelAtRun([p.command]);
                        }}
                        title={p.description}
                        className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-mono cursor-pointer whitespace-nowrap"
                      >
                        {p.command}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Google Fast Pair BLE 0xFE2C */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-4 sm:p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Google Fast Pair Service (GFPS · BLE 0xFE2C)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Scan and inspect nearby Google Fast Pair GATT characteristics over Web Bluetooth.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleFastPairBleScan}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Bluetooth className="w-3.5 h-3.5" />
                    <span>Scan 0xFE2C</span>
                  </button>
                </div>
                <div className="p-4 sm:p-5 space-y-2 text-xs text-slate-600">
                  <div className="font-mono text-[11px] text-slate-800">
                    Service UUID: 0xFE2C (Google Fast Pair)
                  </div>
                  <p>
                    Inspects Model ID, Key-Based Pairing, Passkey, and Account Key GATT characteristics on Pixel Buds, Pixel Watch, and Fast Pair accessories.
                  </p>
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
                    <code>{`# Linux BLE Fast Pair beacon capture\nsudo btmon | grep -i -A4 "FE2C"`}</code>
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          TAB 2: SAMSUNG MOBILE PROTOCOLS (GALAXY / EXYNOS / SNAPDRAGON)
         =================================================================== */}
      {vendorTab === 'samsung' && (
        <div className="space-y-5">
          {/* Sub-module Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'overview', label: `All Samsung Protocols (${SAMSUNG_PROTOCOL_SPECS.length})`, icon: Smartphone },
                  { id: 'odin_eub', label: 'Odin / LOKE & Exynos EUB', icon: Cpu },
                  { id: 'at_modem', label: 'CDC-ACM AT Modem', icon: Radio },
                  { id: 'usb_0808', label: '*#0808# USBSettings (10)', icon: Cable },
                  { id: 'sap_mdc', label: 'SAP & MDC Display', icon: Cable },
                  { id: 'scp_acme', label: 'SCP03/11 & Knox ACME', icon: ShieldCheck },
                  { id: 'ir_iot', label: 'IR32 & SmartThings / IoT', icon: Bluetooth },
                ] as const
              ).map((sub) => {
                const Icon = sub.icon;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setSamsungPanel(sub.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                      samsungPanel === sub.id
                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{sub.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onOpenOdinFlasher && (
                <button
                  type="button"
                  onClick={onOpenOdinFlasher}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  Open Full Odin Flasher
                </button>
              )}
              {onOpenKnoxSuite && (
                <button
                  type="button"
                  onClick={onOpenKnoxSuite}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>Knox Suite</span>
                </button>
              )}
            </div>
          </div>

          {/* Samsung Panel: Overview */}
          {samsungPanel === 'overview' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
              {SAMSUNG_PROTOCOL_SPECS.map((spec) => (
                <div key={spec.id} className="p-4 sm:p-5 space-y-3 hover:bg-slate-50/50 transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-slate-900">{spec.name}</h3>
                        <span className="text-xs text-slate-500 font-medium">· {spec.layer}</span>
                      </div>
                      <div className="text-xs font-mono text-slate-600">{spec.transport}</div>
                      <p className="text-xs text-slate-600 leading-relaxed">{spec.summary}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {spec.adbCommand && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDispatchAdbSpec(spec.name, spec.adbCommand!)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          <span>Run ADB</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyText(spec.id, spec.linuxCommand)}
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        {copiedKey === spec.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-400" />
                            <span>Copy Linux</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    <code>{spec.linuxCommand}</code>
                  </pre>
                </div>
              ))}
            </div>
          )}

          {/* Samsung Panel: Odin / LOKE & Exynos EUB */}
          {samsungPanel === 'odin_eub' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Odin / LOKE v3/v4 Live Handshake &amp; PIT Dump
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Sends 4-byte <span className="font-mono">ODIN</span> handshake to <span className="font-mono">0x04E8:0x685D</span>, verifies <span className="font-mono">LOKE</span> ACK, and parses the binary PIT (<span className="font-mono">0x12349876</span>).
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleSamsungOdinProbe}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>Probe Odin LOKE &amp; Read PIT</span>
                  </button>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Exynos USB Boot (EUB / DNW BootROM)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Detects Exynos SoC BootROM (<span className="font-mono">0x04E8:0x1234</span>), claims Bulk IN/OUT endpoints, and validates DNW 8-byte address/length + 16-bit checksum framing.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleSamsungEubProbe}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Cpu className="w-3.5 h-3.5 text-blue-600" />
                    <span>Probe Exynos EUB (0x1234)</span>
                  </button>
                </div>
              </div>

              {samsungPit && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">
                      Parsed PIT Table · Magic <span className="font-mono">{samsungPit.magicHex}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {samsungPit.entries.length} entries · {samsungPit.rawByteLength} bytes
                    </span>
                  </div>
                  {samsungPit.entries.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="px-4 py-2 font-semibold">ID</th>
                            <th className="px-4 py-2 font-semibold">Partition</th>
                            <th className="px-4 py-2 font-semibold">Flash File</th>
                            <th className="px-4 py-2 font-semibold text-right">Blocks</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                          {samsungPit.entries.map((entry, idx) => (
                            <tr key={`${entry.identifier}-${idx}`} className="hover:bg-slate-50">
                              <td className="px-4 py-2 text-slate-500">{entry.identifier}</td>
                              <td className="px-4 py-2 text-slate-900 font-semibold">{entry.partitionName || '—'}</td>
                              <td className="px-4 py-2 text-slate-600">{entry.flashFilename || '—'}</td>
                              <td className="px-4 py-2 text-right text-slate-700">{entry.blockCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-4 text-xs text-slate-600">{samsungPit.note || 'No PIT entries decoded.'}</div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Samsung Panel: CDC-ACM AT Modem Console */}
          {samsungPanel === 'at_modem' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Samsung CDC-ACM AT Modem Console (WebSerial · VID 0x04E8)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Execute live Samsung baseband AT commands over <span className="font-mono">/dev/ttyACM*</span> (115200 8N1) with automatic <span className="font-mono">+DEVCONINFO</span> parsing.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSamsungAtRun([samsungAtInput]);
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="text"
                    value={samsungAtInput}
                    onChange={(e) => setSamsungAtInput(e.target.value)}
                    placeholder="AT+DEVCONINFO"
                    aria-label="Samsung AT command"
                    className="flex-1 min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send AT Command</span>
                  </button>
                </form>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {SAMSUNG_AT_COMMAND_PRESETS.map((preset) => (
                    <button
                      key={preset.command}
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setSamsungAtInput(preset.command);
                        void handleSamsungAtRun([preset.command]);
                      }}
                      className="p-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-left cursor-pointer transition-colors"
                    >
                      <div className="font-mono text-xs font-semibold text-blue-700">{preset.command}</div>
                      <div className="text-xs font-medium text-slate-900 mt-0.5">{preset.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{preset.description}</div>
                    </button>
                  ))}
                </div>
              </div>

              {samsungDevcon && (
                <div className="p-5 bg-slate-50/70">
                  <div className="text-xs font-semibold text-slate-900 mb-2">Parsed +DEVCONINFO Fields</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                    {Object.entries(samsungDevcon.rawPairs).map(([k, v]) => (
                      <div key={k}>
                        <div className="text-[11px] text-slate-500">{k}</div>
                        <div className="text-slate-900 font-semibold truncate">{v || '—'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Samsung Panel: *#0808# USBSettings 10 Compositions */}
          {samsungPanel === 'usb_0808' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              <div className="p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Samsung *#0808# USBSettings — All 10 Compositions
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Run live WebUSB probes for DM (QCDM HDLC), RMNET (QMI QMUX), RNDIS, and QDSS trace endpoints, or copy Linux setup scripts.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 shrink-0">
                    {(
                      [
                        { id: 'dm', label: 'Probe DM' },
                        { id: 'rmnet', label: 'Probe RMNET' },
                        { id: 'rndis', label: 'Probe RNDIS' },
                        { id: 'qdss', label: 'Probe QDSS' },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSamsung0808WireProbe(p.id)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  {SAMSUNG_USB_SETTINGS_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setSelected0808Mode(mode.id)}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                        selected0808Mode === mode.id
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="font-mono text-[11px] font-semibold leading-snug">{mode.label}</div>
                      <div className="text-[11px] text-slate-500 mt-1 truncate">
                        {mode.linuxKernelModules.join(', ')}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-slate-700">
                    <span className="font-mono font-semibold text-slate-900">{selected0808Spec.label}</span>
                    <span className="text-slate-400"> · </span>
                    <span>{selected0808Spec.summary}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(selected0808Spec.id, selected0808Spec.linuxSetupScript)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedKey === selected0808Spec.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                        <span>Copy Linux</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  <code>{selected0808Spec.linuxSetupScript}</code>
                </pre>
              </div>
            </div>
          )}

          {/* Samsung Panel: SAP & MDC Commercial Display */}
          {samsungPanel === 'sap_mdc' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Samsung Accessory Protocol (SAP) */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Samsung Accessory Protocol (SAP)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Companion channel framer, <span className="font-mono">accessoryservices.xml</span> manifest builder, and live ADB <span className="font-mono">com.samsung.accessory</span> inspection.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setIsBusy(true);
                      void probeSamsungSapViaAdb().then((r) => {
                        pushLog(`[SAP ADB] ${r.output.replace(/\s+/g, ' ').slice(0, 320)}`);
                        setIsBusy(false);
                      });
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Probe SAP ADB
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Service Profile Name</label>
                      <input
                        type="text"
                        value={sapServiceName}
                        onChange={(e) => setSapServiceName(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Channel ID</label>
                      <input
                        type="text"
                        value={sapChannelId}
                        onChange={(e) => setSapChannelId(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 block mb-1">SAP Channel Payload</label>
                    <input
                      type="text"
                      value={sapPayloadText}
                      onChange={(e) => setSapPayloadText(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900"
                    />
                  </div>
                  {sapDecoded && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] space-y-1">
                      <div className="text-slate-700">
                        Frame Hex: <span className="text-slate-900 font-semibold">{sapDecoded.rawHex}</span>
                      </div>
                      <div className="text-slate-500">
                        v{sapDecoded.version} · Channel {sapDecoded.channelId} · {sapDecoded.payloadLength} bytes
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500">accessoryservices.xml</span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            'sap-xml',
                            buildSapAccessoryServicesXml(sapServiceName, parseInt(sapChannelId, 10) || 104)
                          )
                        }
                        className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'sap-xml' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-slate-400" />
                            <span>Copy XML</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-52">
                      <code>{buildSapAccessoryServicesXml(sapServiceName, parseInt(sapChannelId, 10) || 104)}</code>
                    </pre>
                  </div>
                </div>
              </div>

              {/* Multiple Display Controller (MDC) */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Multiple Display Controller (MDC · RS-232C &amp; TCP 1515)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Binary <span className="font-mono">0xAA</span> signage packet builder with modulo-256 checksum, live WebSerial RS-232C (9600 8N1), and Linux <span className="font-mono">nc</span> TCP:1515 dispatch.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRunMdcSerial}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Send WebSerial
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {MDC_COMMAND_CATALOG.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          setMdcCmdHex(preset.cmdByte.toString(16).padStart(2, '0').toUpperCase());
                          setMdcDataHex(preset.defaultDataHex);
                        }}
                        title={preset.description}
                        className="min-h-[30px] px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">CMD Hex</label>
                      <input
                        type="text"
                        value={mdcCmdHex}
                        onChange={(e) => setMdcCmdHex(e.target.value)}
                        className="w-full min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Display ID</label>
                      <input
                        type="text"
                        value={mdcDisplayId}
                        onChange={(e) => setMdcDisplayId(e.target.value)}
                        className="w-full min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Data Hex</label>
                      <input
                        type="text"
                        value={mdcDataHex}
                        onChange={(e) => setMdcDataHex(e.target.value)}
                        placeholder="01"
                        className="w-full min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Display IP</label>
                      <input
                        type="text"
                        value={mdcTargetIp}
                        onChange={(e) => setMdcTargetIp(e.target.value)}
                        className="w-full min-h-[36px] px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] flex items-center justify-between gap-2">
                    <span className="text-slate-900 font-semibold truncate">
                      Wire Packet: {mdcPacket.hex}
                    </span>
                    <span className="text-slate-500 shrink-0">CSUM {mdcPacket.checksumHex}</span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500">Linux TCP:1515 Dispatch</span>
                      <button
                        type="button"
                        onClick={() => copyText('mdc-linux', mdcLinuxCmd)}
                        className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'mdc-linux' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-slate-400" />
                            <span>Copy Command</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
                      <code>{mdcLinuxCmd}</code>
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Samsung Panel: GlobalPlatform SCP03/11 & Knox ACME */}
          {samsungPanel === 'scp_acme' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* GlobalPlatform SCP03 & SCP11 */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      GlobalPlatform SCP03 (AES-CMAC) &amp; SCP11 (ECDH P-256)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Real WebCrypto NIST SP 800-108 KDF, ephemeral P-256 Mutual Auth APDU, WebUSB CCID (<span className="font-mono">0x0B</span>), and Android OMAPI/eSIM ADB audit.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setIsBusy(true);
                      void probeSamsungOmapiAndEseViaAdb().then((r) => {
                        pushLog(`[OMAPI/eSE ADB] ${r.output.replace(/\s+/g, ' ').slice(0, 320)}`);
                        setIsBusy(false);
                      });
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Probe OMAPI ADB
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 block mb-1">Target Security Domain / Applet AID</label>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {GP_AID_PRESETS.map((a) => (
                        <button
                          key={a.aidHex}
                          type="button"
                          onClick={() => setScpAidHex(a.aidHex)}
                          className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer ${
                            scpAidHex === a.aidHex
                              ? 'border-blue-600 bg-blue-50 text-blue-700 font-semibold'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={scpAidHex}
                      onChange={(e) => setScpAidHex(e.target.value)}
                      className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Static ENC (16B Hex)</label>
                      <input
                        type="text"
                        value={scpStaticEncHex}
                        onChange={(e) => setScpStaticEncHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Static MAC (16B Hex)</label>
                      <input
                        type="text"
                        value={scpStaticMacHex}
                        onChange={(e) => setScpStaticMacHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Host Challenge (8B)</label>
                      <input
                        type="text"
                        value={scpHostChalHex}
                        onChange={(e) => setScpHostChalHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Card Challenge (8B)</label>
                      <input
                        type="text"
                        value={scpCardChalHex}
                        onChange={(e) => setScpCardChalHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleDeriveScp03}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Derive SCP03 Keys
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleGenerateScp11}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Generate SCP11 P-256
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleProbeCcidAid('select')}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      CCID SELECT
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleProbeCcidAid('init_update')}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      CCID INIT UPDATE
                    </button>
                  </div>

                  {scpDerivedOut && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-500">SCP03 Derived Session Keys</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              'scp03-out',
                              `S-ENC: ${scpDerivedOut.sEncHex}\nS-MAC: ${scpDerivedOut.sMacHex}\nS-RMAC: ${scpDerivedOut.sRmacHex}\nEXT AUTH: ${scpDerivedOut.externalAuthApduHex}`
                            )
                          }
                          className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === 'scp03-out' ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" />
                              <span>Copy Keys</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1 overflow-x-auto">
                        <div>S-ENC: {scpDerivedOut.sEncHex}</div>
                        <div>S-MAC: {scpDerivedOut.sMacHex}</div>
                        <div>S-RMAC: {scpDerivedOut.sRmacHex}</div>
                        <div>EXT AUTH: {scpDerivedOut.externalAuthApduHex}</div>
                      </div>
                    </div>
                  )}

                  {scp11Out && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-500">SCP11 Ephemeral P-256 Output</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              'scp11-out',
                              `SCP11 ePK (P-256): ${scp11Out.publicKeyUncompressedHex}\n80 82 APDU: ${scp11Out.mutualAuthApduHex}`
                            )
                          }
                          className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === 'scp11-out' ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" />
                              <span>Copy APDU</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1 overflow-x-auto">
                        <div>SCP11 ePK (P-256): {scp11Out.publicKeyUncompressedHex}</div>
                        <div>80 82 APDU: {scp11Out.mutualAuthApduHex}</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Samsung Knox ACME (RFC 8555) */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      ACME Protocol (RFC 8555 · Samsung Knox PKI)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Fetch live RFC 8555 ACME directory metadata &amp; <span className="font-mono">Replay-Nonce</span>, sign ES256 JWS orders, and inspect Knox UCM / CertInstaller over ADB.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setIsBusy(true);
                      void probeKnoxAcmeAndUcmViaAdb().then((r) => {
                        pushLog(`[KNOX UCM ADB] ${r.output.replace(/\s+/g, ' ').slice(0, 320)}`);
                        setIsBusy(false);
                      });
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Probe Knox UCM
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 block mb-1">ACME Directory Authority</label>
                    <select
                      value={acmeProvider}
                      onChange={(e) => setAcmeProvider(e.target.value as AcmeProviderId)}
                      className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900"
                    >
                      {ACME_PROVIDER_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Device / Attest Identifier</label>
                      <input
                        type="text"
                        value={acmeDomainInput}
                        onChange={(e) => setAcmeDomainInput(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Replay-Nonce</label>
                      <input
                        type="text"
                        value={acmeNonce}
                        onChange={(e) => setAcmeNonce(e.target.value)}
                        placeholder="Fetch directory or paste nonce"
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleFetchAcmeDir}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Fetch Live Directory &amp; Nonce
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleSignAcmeJws}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Sign ES256 JWS Order
                    </button>
                  </div>

                  {acmeJwsOut && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-slate-500">Signed ES256 JWS Envelope</span>
                        <button
                          type="button"
                          onClick={() => copyText('acme-jws', acmeJwsOut)}
                          className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        >
                          {copiedKey === 'acme-jws' ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" />
                              <span>Copy JWS</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-56">
                        <code>{acmeJwsOut}</code>
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Samsung Panel: IR32 & SmartThings / Matter / Zigbee / Z-Wave */}
          {samsungPanel === 'ir_iot' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Samsung IR32 Protocol */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Samsung IR32 Protocol (38 kHz TV &amp; Signage Remote)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Encodes Samsung32 frames into Pronto Hex, Flipper Zero <span className="font-mono">.ir</span>, raw microsecond timings, and Linux <span className="font-mono">ir-ctl</span>.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setIsBusy(true);
                      void probeConsumerIrViaAdb().then((r) => {
                        pushLog(`[IR ADB] ${r.output.replace(/\s+/g, ' ').slice(0, 260)}`);
                        setIsBusy(false);
                      });
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Probe IR ADB
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap gap-1.5">
                    {SAMSUNG_IR_KEYCODES.map((k) => (
                      <button
                        key={k.name}
                        type="button"
                        onClick={() => {
                          setIrAddrHex(k.addressHex);
                          setIrCmdHex(k.commandHex);
                          setIrKeyName(k.name);
                        }}
                        title={k.description}
                        className="min-h-[30px] px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-[11px] font-mono cursor-pointer whitespace-nowrap"
                      >
                        {k.name.replace('KEY_', '')}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Address</label>
                      <input
                        type="text"
                        value={irAddrHex}
                        onChange={(e) => setIrAddrHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">Command</label>
                      <input
                        type="text"
                        value={irCmdHex}
                        onChange={(e) => setIrCmdHex(e.target.value)}
                        className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-medium text-slate-500 block mb-1">32-bit Frame</label>
                      <div className="min-h-[36px] px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-900">
                        {irEncoded.frame32Hex}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500">Flipper .ir · Linux ir-ctl · Pronto Hex</span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            'ir32-out',
                            `${irEncoded.flipperIrBlock}\n\n# Linux LIRC\n${irEncoded.linuxIrCtlCommand}\n\n# Pronto Hex\n${irEncoded.prontoHex}`
                          )
                        }
                        className="min-h-[28px] px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === 'ir32-out' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-slate-400" />
                            <span>Copy IR Block</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto">
                      <code>{`${irEncoded.flipperIrBlock}\n\n# Linux LIRC\n${irEncoded.linuxIrCtlCommand}\n\n# Pronto Hex\n${irEncoded.prontoHex}`}</code>
                    </pre>
                  </div>
                </div>
              </div>

              {/* SmartThings · Matter · Zigbee · Z-Wave */}
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                <div className="p-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      SmartThings · Matter · Zigbee · Z-Wave IoT
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Decode Matter (<span className="font-mono">MT:</span>) commissioning QR payloads, probe Zigbee/Z-Wave USB sticks over WebSerial, and inspect SmartThings/Thread via ADB.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setIsBusy(true);
                      void probeSmartThingsAndMatterViaAdb().then((r) => {
                        pushLog(`[SMARTTHINGS/MATTER ADB] ${r.output.replace(/\s+/g, ' ').slice(0, 320)}`);
                        setIsBusy(false);
                      });
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Probe SmartThings ADB
                  </button>
                </div>

                <div className="p-5 space-y-3 text-xs">
                  <div>
                    <label className="text-[11px] font-medium text-slate-500 block mb-1">Matter QR Onboarding Payload (Base-38)</label>
                    <input
                      type="text"
                      value={matterQrInput}
                      onChange={(e) => setMatterQrInput(e.target.value)}
                      className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs"
                    />
                  </div>

                  {matterDecoded.ok ? (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
                      <div>VID: <span className="font-semibold text-slate-900">{matterDecoded.vendorIdHex}</span></div>
                      <div>PID: <span className="font-semibold text-slate-900">{matterDecoded.productIdHex}</span></div>
                      <div>Discriminator: <span className="font-semibold text-slate-900">{matterDecoded.discriminator}</span></div>
                      <div>Passcode: <span className="font-semibold text-slate-900">{matterDecoded.passcode}</span></div>
                      <div>Version: <span className="font-semibold text-slate-900">{matterDecoded.version}</span></div>
                      <div>Flow: <span className="font-semibold text-slate-900">{matterDecoded.customFlow}</span></div>
                    </div>
                  ) : (
                    <div className="text-xs text-rose-700">{matterDecoded.error}</div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleProbeIotSerial('zwave_get_version')}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Probe Z-Wave Stick (SerialAPI)
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleProbeIotSerial('zigbee_znp_ping')}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Probe Zigbee Stick (ZNP Ping)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================
          TAB 3: COMBINED GOOGLE & SAMSUNG USB VID/PID MATRIX
         =================================================================== */}
      {vendorTab === 'usb_matrix' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={matrixQuery}
                onChange={(e) => setMatrixQuery(e.target.value)}
                placeholder="Filter by PID, vendor, Fastboot, Odin, AOA, RMNET..."
                aria-label="Filter USB VID/PID matrix"
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500">
              {combinedPidRows.length} USB protocol descriptors
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Vendor</th>
                  <th className="px-4 py-2.5 font-semibold">VID:PID</th>
                  <th className="px-4 py-2.5 font-semibold">Mode</th>
                  <th className="px-4 py-2.5 font-semibold">Protocol Stack</th>
                  <th className="px-4 py-2.5 font-semibold">Linux Drivers</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {combinedPidRows.map((row) => (
                  <tr key={`${row.vidHex}-${row.pidHex}`} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{row.vendor}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-blue-700 font-semibold whitespace-nowrap">
                      {row.vidHex}:{row.pidHex}
                    </td>
                    <td className="px-4 py-2.5 text-slate-900 font-medium">{row.modeName}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">{row.protocolStack}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                      {row.linuxDrivers.join(', ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Live Wire & Protocol Output Log */}
      <section aria-label="Live Wire Protocol Log" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Terminal className="w-3.5 h-3.5 text-slate-500" />
            <span>Live Wire &amp; Command Transcript</span>
            <span className="font-mono tabular-nums text-slate-400 font-normal">({wireLog.length})</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => copyText('wire-log', wireLog.join('\n'))}
              className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              {copiedKey === 'wire-log' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
              <span>Copy</span>
            </button>
            <button
              type="button"
              onClick={() => setWireLog([])}
              className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-rose-600 text-xs font-medium flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>
        <pre className="p-4 bg-slate-950 text-slate-100 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-64">
          <code>{wireLog.length > 0 ? wireLog.join('\n') : 'No wire events recorded.'}</code>
        </pre>
      </section>
    </div>
  );
};
