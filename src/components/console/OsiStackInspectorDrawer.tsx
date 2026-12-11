/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PowerStage Pro — 7-Layer OSI Matrix, Codecs, Imperva Triage & UCM-6/UMCF-5 Framework Model Architect
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Download,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  OSI_BOTTOM_UP_TRIAGE_PLAYBOOK,
  OSI_LAYER_CATALOG,
  type OsiL4Choice,
  type OsiL6Mode,
  type OsiL7AppKind,
  type OsiSessionOpName,
  type PhysicalMediumKind,
} from '../../utils/osiLayerStack';
import { osiLayerClient, type OsiClientState } from '../../utils/osiLayerClient';
import {
  unifiedSystemStream,
  type OsiLayerNum,
  type SystemStreamEvent,
} from '../../utils/unifiedSystemStream';
import {
  CROSS_MODEL_ALIGNMENT_MATRIX,
  computeFrameworkCoverageTelemetry,
  createCustomFrameworkModel,
  deleteCustomFrameworkModel,
  getActiveFrameworkModelId,
  loadFrameworkModels,
  saveCustomFrameworkModel,
  setActiveFrameworkModelId,
  type FrameworkModelSpec,
} from '../../utils/unifiedFrameworkModel';
import { sharedUmcfEngine } from '../../utils/powerStageUmcfEngine';
import { usePowerStageUMCF } from '../../hooks/usePowerStageUMCF';
import { UMCF_PLANE_DESCRIPTORS, type PlaneId, type StreamPriority } from '../../utils/umcf.types';
import { downloadBlob } from '../../utils/stagingRecipeExporter';

type DrawerViewMode = 'osi_matrix' | 'encap_codecs' | 'framework_models' | 'fault_triage';

export const OsiStackInspectorDrawer: React.FC = () => {
  const [state, setState] = useState<OsiClientState>(() => osiLayerClient.getState());
  const [viewMode, setViewMode] = useState<DrawerViewMode>('osi_matrix');
  const [showImpervaSecurity, setShowImpervaSecurity] = useState<boolean>(true);
  const [probeHost, setProbeHost] = useState<string>('example.com');
  const [triageFilter, setTriageFilter] = useState<string>('');
  const [streamEvents, setStreamEvents] = useState<SystemStreamEvent[]>(() =>
    unifiedSystemStream.getEvents()
  );

  // Framework models & UMCF live state
  const [models, setModels] = useState<FrameworkModelSpec[]>(() => loadFrameworkModels());
  const [activeModelId, setActiveModelIdState] = useState<string>(() =>
    getActiveFrameworkModelId()
  );
  const {
    state: umcfState,
    devices: interceptedDevices,
    interceptorRules,
    setPowerProfile,
    runTool: runUmcfTool,
    mutateDevice,
    addInterceptorRule,
    toggleInterceptorRule,
    removeInterceptorRule,
    recoverUnfinishedEdits,
  } = usePowerStageUMCF();
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [mutationCmd, setMutationCmd] = useState<string>('settings put global stay_on_while_plugged_in 3');
  const [mutationDesc, setMutationDesc] = useState<string>('Keep screen awake on USB staging bench');
  const [mutationStatus, setMutationStatus] = useState<string | null>(null);
  const [newRuleName, setNewRuleName] = useState<string>('');
  const [newRuleChannel, setNewRuleChannel] = useState<string>('any');
  const [newRulePattern, setNewRulePattern] = useState<string>('*');
  const [newRuleCmds, setNewRuleCmds] = useState<string>('getprop ro.product.model');
  const [umcfDispatchAction, setUmcfDispatchAction] = useState<string>('USB_ATTESTATION_SYNC');
  const [umcfDispatchSource, setUmcfDispatchSource] = useState<PlaneId>('P1_HARDWARE');
  const [umcfDispatchTarget, setUmcfDispatchTarget] = useState<PlaneId>('P4_STATE');
  const [umcfDispatchPriority, setUmcfDispatchPriority] = useState<StreamPriority>('REALTIME');
  const [manualTargetLabel, setManualTargetLabel] = useState<string>('');
  const [manualTargetChannel, setManualTargetChannel] = useState<string>('host_bridge');
  const [manualTargetPlane, setManualTargetPlane] = useState<string>('adb');
  const [manualTargetSerial, setManualTargetSerial] = useState<string>('');

  // Custom Framework Builder Form State
  const [showBuilder, setShowBuilder] = useState<boolean>(false);
  const [draftName, setDraftName] = useState<string>('');
  const [draftShortCode, setDraftShortCode] = useState<string>('EDGE-4');
  const [draftDesc, setDraftDesc] = useState<string>('');
  const [draftPlanes, setDraftPlanes] = useState<
    Array<{ code: string; name: string; osi: string; protocols: string }>
  >([
    { code: 'E1', name: 'Physical & BootLink', osi: '1,2', protocols: 'WebUSB, UART, ARP' },
    { code: 'E2', name: 'Datagram & Mesh Fabric', osi: '3,4', protocols: 'UDP, QUIC, SCTP' },
    { code: 'E3', name: 'Crypto & Session Auth', osi: '5,6', protocols: 'PSSS, TLS 1.3, Deflate' },
    { code: 'E4', name: 'Device Intent & Policy', osi: '7', protocols: 'ADB, ZTE, Knox, ABM' },
  ]);

  const browserCaps = osiLayerClient.getBrowserCapabilitiesSummary();

  useEffect(() => {
    const unsubOsi = osiLayerClient.subscribe(setState);
    const unsubStream = unifiedSystemStream.subscribe((evs) => setStreamEvents(evs));
    if (!osiLayerClient.getState().inspection) {
      void osiLayerClient.refreshInspection();
    }
    if (!osiLayerClient.getState().lastEncapsulation) {
      void osiLayerClient.runEncapsulateRoundtrip();
    }
    return () => {
      unsubOsi();
      unsubStream();
    };
  }, []);

  const insp = state.inspection;
  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId) || models[0],
    [models, activeModelId]
  );

  const coverageMetrics = useMemo(
    () => computeFrameworkCoverageTelemetry(streamEvents, activeModel),
    [streamEvents, activeModel]
  );

  const filteredTriage = useMemo(() => {
    const q = triageFilter.trim().toLowerCase();
    if (!q) return OSI_BOTTOM_UP_TRIAGE_PLAYBOOK;
    return OSI_BOTTOM_UP_TRIAGE_PLAYBOOK.filter(
      (step) =>
        step.name.toLowerCase().includes(q) ||
        step.code.toLowerCase().includes(q) ||
        step.diagnosticQuestion.toLowerCase().includes(q) ||
        step.powerStageCheck.toLowerCase().includes(q) ||
        step.typicalErrorSignatures.some((s) => s.toLowerCase().includes(q))
    );
  }, [triageFilter]);

  const getLiveLayerSummary = (layer: number): string => {
    if (!insp) return OSI_LAYER_CATALOG.find((l) => l.layer === layer)?.hardwareAndBrowserSupport || '';
    switch (layer) {
      case 7:
        return `DNS Resolvers: ${insp.layers.l7_application.dnsResolverCount} · Browser origin: ${browserCaps.l7FetchOrigin}`;
      case 6:
        return `TLS ${insp.layers.l6_presentation.tlsVersionRange} (${insp.layers.l6_presentation.supportedCipherSuitesCount} ciphers) · WebCrypto=${browserCaps.l6WebCrypto ? 'Yes' : 'No'}`;
      case 5:
        return `${insp.layers.l5_session.sessionCodec} · SCTP Assoc=${insp.layers.l5_session.activeSctpAssociations}`;
      case 4: {
        const up = Object.entries(insp.layers.l4_transport.listeners || {})
          .filter(([, v]) => v.active)
          .map(([k, v]) => `${k.toUpperCase()}:${v.boundPort}`);
        return up.length > 0
          ? `Active listeners: ${up.join(', ')} · WebRTC-SCTP=${browserCaps.l4WebRtcSctp ? 'Yes' : 'No'}`
          : `Ready (UDP/QUIC/SCTP/DCCP/TCP) · WebRTC-SCTP=${browserCaps.l4WebRtcSctp ? 'Yes' : 'No'}`;
      }
      case 3:
        return `${insp.layers.l3_network.interfaces.length} IPs · ${insp.layers.l3_network.routes.length} kernel routes · DNS ${insp.layers.l3_network.dnsServers.slice(0, 2).join(', ') || 'system'}`;
      case 2:
        return `${insp.layers.l2_datalink.macAddresses.slice(0, 2).join(', ')} · ARP cache=${insp.layers.l2_datalink.arpNeighbors.length}`;
      case 1:
        return `NICs: ${insp.layers.l1_physical.physicalNics.join(', ')} · USB=${browserCaps.l1WebUsb ? 'Yes' : 'No'} Serial=${browserCaps.l1WebSerial ? 'Yes' : 'No'}`;
      default:
        return '';
    }
  };

  const handleSelectModel = (id: string) => {
    setActiveFrameworkModelId(id);
    setActiveModelIdState(id);
    const picked = models.find((m) => m.id === id);
    unifiedSystemStream.publish({
      sourceTool: 'FrameworkModelArchitect',
      plane: 'osi',
      osiLayer: 7,
      action: 'Switch Active Framework Model',
      level: 'action',
      ok: true,
      output: `Activated framework model: ${picked?.name || id} (${picked?.planes.length || 0} planes)`,
    });
  };

  const handleCreateCustomModel = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPlanes = draftPlanes.map((dp, idx) => {
      const osiNums = dp.osi
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n): n is OsiLayerNum => Number.isInteger(n) && n >= 1 && n <= 7);
      return {
        code: dp.code.trim() || `P${idx + 1}`,
        name: dp.name.trim() || `Custom Plane ${idx + 1}`,
        mappedOsiLayers: osiNums.length > 0 ? osiNums : ([7] as OsiLayerNum[]),
        protocolsAndBridges: dp.protocols
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
    });

    const created = createCustomFrameworkModel({
      name: draftName.trim() || 'Custom Convergence Framework',
      shortCode: draftShortCode.trim() || 'CUSTOM',
      description: draftDesc.trim(),
      planes: parsedPlanes,
    });
    saveCustomFrameworkModel(created);
    setModels(loadFrameworkModels());
    setActiveFrameworkModelId(created.id);
    setActiveModelIdState(created.id);
    setShowBuilder(false);
    setDraftName('');
    setDraftDesc('');
    unifiedSystemStream.publish({
      sourceTool: 'FrameworkModelArchitect',
      plane: 'osi',
      osiLayer: 7,
      action: 'Create Custom Framework Model',
      level: 'success',
      ok: true,
      output: `Created & activated custom framework model "${created.name}" (${created.shortCode}, ${created.planes.length} planes)`,
    });
  };

  const handleDispatchUmcfFrame = () => {
    const corrId = `corr_${Date.now().toString(36)}`;
    sharedUmcfEngine.dispatch({
      source: umcfDispatchSource,
      target: umcfDispatchTarget,
      priority: umcfDispatchPriority,
      action: umcfDispatchAction.trim() || 'CUSTOM_FRAME_DISPATCH',
      correlationId: corrId,
      payload:
        umcfDispatchTarget === 'P4_STATE'
          ? {
              hardware: {
                ...umcfState.hardware,
                powerProfile: umcfDispatchPriority === 'REALTIME' ? 'PERFORMANCE' : 'BALANCED',
              },
              tools: {
                activeQueue: [umcfDispatchAction.trim() || 'CUSTOM_FRAME_DISPATCH'],
                outputs: {
                  lastUmcfFrame: {
                    action: umcfDispatchAction.trim(),
                    source: umcfDispatchSource,
                    priority: umcfDispatchPriority,
                    atIso: new Date().toISOString(),
                  },
                },
              },
            }
          : {
              ok: true,
              action: umcfDispatchAction.trim(),
              priority: umcfDispatchPriority,
            },
    });
  };

  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-4 text-xs min-w-0">
      {/* Header + View Mode Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>OSI 7-Layer Stack, UCM-6 / UMCF-5 Framework Studio &amp; Bottom-Up Triage</span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            Host/Media OSI matrix, L1–L7 binary codecs (TLS, Deflate RLE, PSSS, SCTP, QUIC, ICMP, ARP), Imperva triage, and live UCM-6/UMCF-5 control models.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div className="inline-flex flex-wrap p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-800">
            {(
              [
                { id: 'osi_matrix', label: 'OSI 7-Layer Matrix' },
                { id: 'encap_codecs', label: 'Encapsulator & Codecs' },
                { id: 'framework_models', label: 'Framework Models (UCM-6 / UMCF)' },
                { id: 'fault_triage', label: 'Bottom-Up L1→L7 Triage' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  viewMode === tab.id
                    ? 'bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={state.busy}
            onClick={() => void osiLayerClient.refreshInspection()}
            className="px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${state.busy ? 'animate-spin' : ''}`} />
            <span>Inspect OS</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: OSI 7-LAYER MATRIX (WITH IMPERVA HOST/MEDIA + LLC/MAC + HARDWARE/SECURITY) */}
      {viewMode === 'osi_matrix' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
              Imperva Grouping: Host / Upper (L7–L5) vs Media / Lower (L4–L1) · L2 Sublayers: LLC (802.2) + MAC (802.3)
            </div>
            <button
              type="button"
              onClick={() => setShowImpervaSecurity((v) => !v)}
              className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {showImpervaSecurity ? 'Hide Hardware & Security Column' : 'Show Hardware & Security Column'}
            </button>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">Layer &amp; Group</th>
                  <th className="py-2 px-3 font-semibold whitespace-nowrap">PDU</th>
                  <th className="py-2 px-3 font-semibold">PowerStage Protocols</th>
                  {showImpervaSecurity && (
                    <th className="py-2 px-3 font-semibold">Hardware &amp; Security Controls</th>
                  )}
                  <th className="py-2 px-3 font-semibold">Live Runtime State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                {OSI_LAYER_CATALOG.map((spec) => (
                  <tr key={spec.layer} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                    <td className="py-2 px-3 whitespace-nowrap">
                      <div>
                        <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400">
                          {spec.code}
                        </span>{' '}
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {spec.name}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {spec.group}
                      </div>
                      {spec.sublayers && (
                        <div className="mt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {spec.sublayers.join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {spec.pduUnit}
                    </td>
                    <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                      {spec.protocolsInPowerStage.join(' · ')}
                    </td>
                    {showImpervaSecurity && (
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-400 min-w-[240px]">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          HW: {spec.intermediaryHardware}
                        </div>
                        <div className="mt-0.5">{spec.securityThreatsAndControls}</div>
                      </td>
                    )}
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {getLiveLayerSummary(spec.layer)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: ENCAPSULATOR, L2 ARP / L3 ICMP CODECS & LIVE DNS/TLS PROBES */}
      {viewMode === 'encap_codecs' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Cross-Layer Encapsulation (L7 → L1) &amp; Checksum Verifier (L1 → L7)
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => osiLayerClient.runArpCheck()}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                >
                  Test L2 ARP Codec
                </button>
                <button
                  type="button"
                  onClick={() => osiLayerClient.runIcmpCheck()}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                >
                  Test L3 ICMP Echo
                </button>
                <button
                  type="button"
                  disabled={state.busy}
                  onClick={() => void osiLayerClient.runEncapsulateRoundtrip()}
                  className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold whitespace-nowrap cursor-pointer"
                >
                  Build L7→L1 &amp; Verify Roundtrip
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L7 Application Protocol
                </label>
                <select
                  value={state.config.l7Kind}
                  onChange={(e) =>
                    osiLayerClient.updateConfig({ l7Kind: e.target.value as OsiL7AppKind })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="adb_json">ADB Control APDU (JSON)</option>
                  <option value="dns_query">DNS / mDNS Query (RFC 1035)</option>
                  <option value="http_get">HTTP/1.1 GET Request</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L7 Message / Hostname / Path
                </label>
                <input
                  type="text"
                  value={state.config.l7Payload}
                  onChange={(e) => osiLayerClient.updateConfig({ l7Payload: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L6 Presentation (Crypto / Comp / ASN.1)
                </label>
                <select
                  value={state.config.l6Mode}
                  onChange={(e) =>
                    osiLayerClient.updateConfig({ l6Mode: e.target.value as OsiL6Mode })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="tls_client_hello">TLS 1.3 ClientHello + AppRecord</option>
                  <option value="deflate_rle">Deflate RLE Compression (PZ)</option>
                  <option value="asn1_der">ASN.1 DER TLV (Tag 0x04)</option>
                  <option value="plain_utf8">UTF-8 Cleartext</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L5 Session Opcode (PSSS)
                </label>
                <select
                  value={state.config.l5Op}
                  onChange={(e) =>
                    osiLayerClient.updateConfig({ l5Op: e.target.value as OsiSessionOpName })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="DATA">DATA (Active Dialog)</option>
                  <option value="OPEN">OPEN (Initiate Session)</option>
                  <option value="KEEPALIVE">KEEPALIVE (Heartbeat)</option>
                  <option value="CHECKPOINT">CHECKPOINT (State Sync)</option>
                  <option value="CLOSE">CLOSE (Graceful Teardown)</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L4 Transport Protocol
                </label>
                <select
                  value={state.config.l4Proto}
                  onChange={(e) =>
                    osiLayerClient.updateConfig({ l4Proto: e.target.value as OsiL4Choice })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="sctp">SCTP (:9899 + CRC-32c)</option>
                  <option value="quic">QUIC v1 (:9881)</option>
                  <option value="udp">UDP (:9880 PSUD)</option>
                  <option value="dccp">DCCP CCID-2 (:9898)</option>
                  <option value="tcp">TCP (:9877 PSH+ACK)</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L3 Target IPv4
                </label>
                <input
                  type="text"
                  value={state.config.l3DstIp}
                  onChange={(e) => osiLayerClient.updateConfig({ l3DstIp: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L2 Target MAC / VLAN
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={state.config.l2DstMac}
                    onChange={(e) => osiLayerClient.updateConfig({ l2DstMac: e.target.value })}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    min={0}
                    max={4094}
                    value={state.config.l2VlanId}
                    onChange={(e) =>
                      osiLayerClient.updateConfig({ l2VlanId: Number(e.target.value) || 0 })
                    }
                    title="802.1Q VLAN ID (0 = untagged)"
                    className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  L1 Physical Framing
                </label>
                <select
                  value={state.config.l1Medium}
                  onChange={(e) =>
                    osiLayerClient.updateConfig({
                      l1Medium: e.target.value as PhysicalMediumKind,
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="ethernet_802_3">IEEE 802.3 Preamble + SFD</option>
                  <option value="usb_nrzi">USB-C NRZI SYNC Pattern</option>
                </select>
              </div>
            </div>

            {state.lastEncapsulation && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Wire Total: {state.lastEncapsulation.stack.totalWireBytes}B · Decapsulated{' '}
                    {state.lastEncapsulation.layersDecoded}/7 layers · L2 FCS{' '}
                    {state.lastEncapsulation.l2FcsValid ? 'OK' : 'ERR'} · L3 IPv4{' '}
                    {state.lastEncapsulation.l3ChecksumValid ? 'OK' : 'ERR'} · L4{' '}
                    {state.lastEncapsulation.l4ChecksumOk ? 'OK' : 'ERR'}
                  </span>
                  {state.lastEncapsulation.l7Text && (
                    <span className="text-slate-600 dark:text-slate-400 truncate max-w-md">
                      Decoded L7: {state.lastEncapsulation.l7Text}
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                  {state.lastEncapsulation.stack.layers.map((layer) => (
                    <div
                      key={layer.layer}
                      className="px-3 py-1.5 flex flex-col md:flex-row md:items-center justify-between gap-1 font-mono text-[11px]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-bold text-blue-700 dark:text-blue-400 shrink-0">
                          {layer.code}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                          {layer.protocol}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          {layer.summary}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                        <span>{layer.pduSizeBytes}B</span>
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {layer.checksumStatus}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(state.lastArpProbe || state.lastIcmpProbe) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                {state.lastArpProbe && (
                  <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
                    L2 ARP ({state.lastArpProbe.frameBytes}B, FCS={state.lastArpProbe.fcsValid ? 'OK' : 'BAD'}):{' '}
                    {state.lastArpProbe.decoded.opcodeName} {state.lastArpProbe.decoded.senderIp} → {state.lastArpProbe.decoded.targetIp}
                  </div>
                )}
                {state.lastIcmpProbe && (
                  <div className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
                    L3 ICMPv4 Echo ({state.lastIcmpProbe.packetBytes}B, CRC={state.lastIcmpProbe.ok ? 'OK' : 'BAD'}):{' '}
                    {state.lastIcmpProbe.srcIp} → {state.lastIcmpProbe.dstIp} seq={state.lastIcmpProbe.sequence}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live External L7 DNS & L6 TLS Handshake Probes */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Live External L7 DNS &amp; L6 TLS Handshake Inspector
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Queries public DNS A/AAAA/TXT records and verifies real TLS 1.3 cipher &amp; certificate chains (restricted private/metadata hosts blocked).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <input
                  type="text"
                  value={probeHost}
                  onChange={(e) => setProbeHost(e.target.value)}
                  placeholder="example.com"
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 w-44"
                />
                <button
                  type="button"
                  disabled={state.busy || !probeHost.trim()}
                  onClick={() => void osiLayerClient.probeDns(probeHost)}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold whitespace-nowrap cursor-pointer"
                >
                  Probe L7 DNS
                </button>
                <button
                  type="button"
                  disabled={state.busy || !probeHost.trim()}
                  onClick={() => void osiLayerClient.probeTls(probeHost, 443)}
                  className="px-2.5 py-1.5 rounded-md bg-slate-900 dark:bg-slate-800 text-white font-semibold whitespace-nowrap cursor-pointer"
                >
                  Probe L6 TLS
                </button>
              </div>
            </div>

            {state.lastDnsProbe && (
              <div className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
                L7 DNS ({state.lastDnsProbe.hostname}, {state.lastDnsProbe.durationMs}ms):{' '}
                {state.lastDnsProbe.ok
                  ? `A=[${(state.lastDnsProbe.aRecords || []).join(', ')}] AAAA=[${(state.lastDnsProbe.aaaaRecords || []).join(', ')}]`
                  : state.lastDnsProbe.error}
              </div>
            )}

            {state.lastTlsProbe && (
              <div className="text-[11px] font-mono tabular-nums text-slate-700 dark:text-slate-300">
                L6 TLS ({state.lastTlsProbe.hostname}:{state.lastTlsProbe.port}, {state.lastTlsProbe.durationMs}ms):{' '}
                {state.lastTlsProbe.ok
                  ? `${state.lastTlsProbe.protocol} · ${state.lastTlsProbe.cipher} · ALPN=${String(state.lastTlsProbe.alpnProtocol)} · Subject=${state.lastTlsProbe.subjectCN} · Issuer=${state.lastTlsProbe.issuerO}`
                  : state.lastTlsProbe.error}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 3: FRAMEWORK MODELS (UCM-6, UMCF-5 REAL-TIME ENGINE, TCP/IP-4 & CUSTOM MODEL STUDIO) */}
      {viewMode === 'framework_models' && (
        <div className="space-y-4">
          {/* Model Selector Bar */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Active Control Framework Model: {activeModel.name}
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {activeModel.description}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      JSON.stringify(activeModel, null, 2),
                      `${activeModel.shortCode.toLowerCase()}-framework-model.json`,
                      'application/json'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Model JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBuilder((v) => !v)}
                  className="px-2.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showBuilder ? 'Close Model Builder' : 'New Custom Model'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {models.map((m) => (
                <div key={m.id} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => handleSelectModel(m.id)}
                    className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer ${
                      m.id === activeModel.id
                        ? 'bg-slate-900 dark:bg-blue-600 border-slate-900 dark:border-blue-600 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="font-mono">{m.shortCode}</span> · {m.planes.length} Planes
                  </button>
                  {!m.isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => {
                        deleteCustomFrameworkModel(m.id);
                        setModels(loadFrameworkModels());
                        setActiveModelIdState(getActiveFrameworkModelId());
                      }}
                      title="Delete custom model"
                      className="ml-1 p-1 text-rose-600 hover:text-rose-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {showBuilder && (
              <form
                onSubmit={handleCreateCustomModel}
                className="p-3 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20 space-y-2.5"
              >
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Create Custom Framework Model
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Model Name (e.g. Zero-Trust Edge Model)"
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={draftShortCode}
                    onChange={(e) => setDraftShortCode(e.target.value)}
                    placeholder="Short Code (e.g. EDGE-4)"
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={draftDesc}
                    onChange={(e) => setDraftDesc(e.target.value)}
                    placeholder="Architecture description"
                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  {draftPlanes.map((dp, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5">
                      <input
                        type="text"
                        value={dp.code}
                        onChange={(e) => {
                          const next = [...draftPlanes];
                          next[idx] = { ...dp, code: e.target.value };
                          setDraftPlanes(next);
                        }}
                        placeholder="Code"
                        className="col-span-2 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
                      />
                      <input
                        type="text"
                        value={dp.name}
                        onChange={(e) => {
                          const next = [...draftPlanes];
                          next[idx] = { ...dp, name: e.target.value };
                          setDraftPlanes(next);
                        }}
                        placeholder="Plane Name"
                        className="col-span-4 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                      />
                      <input
                        type="text"
                        value={dp.osi}
                        onChange={(e) => {
                          const next = [...draftPlanes];
                          next[idx] = { ...dp, osi: e.target.value };
                          setDraftPlanes(next);
                        }}
                        placeholder="OSI (e.g. 3,4)"
                        className="col-span-2 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
                      />
                      <input
                        type="text"
                        value={dp.protocols}
                        onChange={(e) => {
                          const next = [...draftPlanes];
                          next[idx] = { ...dp, protocols: e.target.value };
                          setDraftPlanes(next);
                        }}
                        placeholder="Protocols & Bridges"
                        className="col-span-4 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                      />
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDraftPlanes((prev) => [
                        ...prev,
                        {
                          code: `P${prev.length + 1}`,
                          name: `Plane ${prev.length + 1}`,
                          osi: '7',
                          protocols: 'Custom Telemetry',
                        },
                      ])
                    }
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px] font-semibold cursor-pointer"
                  >
                    + Add Plane
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Save &amp; Activate Custom Model
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Active Model Plane Telemetry Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {activeModel.planes.map((plane) => {
              const stat = coverageMetrics.find((m) => m.planeId === plane.id);
              return (
                <div
                  key={plane.id}
                  className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5 min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      <span className="font-mono text-blue-700 dark:text-blue-400 mr-1.5">
                        {plane.code}
                      </span>
                      {plane.name}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[10px] font-semibold shrink-0 ${
                        stat?.healthStatus === 'degraded'
                          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                          : stat?.healthStatus === 'active'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {stat?.totalHits || 0} hits · {stat?.healthStatus.toUpperCase() || 'IDLE'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    {plane.tagline}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    OSI: {plane.mappedOsiLayers.map((l) => `L${l}`).join('/')} · TCP/IP: {plane.mappedTcpIpLayer}
                  </div>
                  <div className="text-[11px] text-slate-700 dark:text-slate-300 break-words">
                    {plane.protocolsAndBridges.slice(0, 5).join(' · ')}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live PowerStage UMCF-5 Priority Bus & P4 Rollback Engine */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>Live UMCF Engine State Bus (`PowerStageUMCFEngine`)</span>
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Snapshots: {sharedUmcfEngine.getHistoryDepth()}/50 · Last Commit: {umcfState.telemetry.lastCommittedId?.slice(0, 8) || 'genesis'} · Bus Latency: {umcfState.telemetry.metrics.busLatencyMs}ms · Power: {umcfState.hardware.powerProfile}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {(['PERFORMANCE', 'BALANCED', 'ECO'] as const).map((prof) => (
                  <button
                    key={prof}
                    type="button"
                    onClick={() => setPowerProfile(prof)}
                    className={`px-2 py-1 rounded border font-mono text-[10px] font-semibold cursor-pointer ${
                      umcfState.hardware.powerProfile === prof
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {prof}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => runUmcfTool('usb_mesh_diagnostics', { triggeredBy: 'inspector' })}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[10px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  Run P3 Tool Pipeline
                </button>
                <button
                  type="button"
                  onClick={() => recoverUnfinishedEdits()}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-600" />
                  <span>Rollback Last Stable (P4_STATE)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {UMCF_PLANE_DESCRIPTORS.map((desc) => {
                const status = umcfState.telemetry.planeHealth[desc.id];
                return (
                  <div
                    key={desc.id}
                    className="p-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[10px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-slate-100">{desc.code}</span>
                      <span
                        className={
                          status === 'DEGRADED'
                            ? 'text-rose-600 font-bold'
                            : status === 'ACTIVE'
                              ? 'text-blue-600 font-bold'
                              : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                        }
                      >
                        {status}
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 truncate mt-0.5">{desc.name}</div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end">
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Source Plane</label>
                <select
                  value={umcfDispatchSource}
                  onChange={(e) => setUmcfDispatchSource(e.target.value as PlaneId)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                >
                  {UMCF_PLANE_DESCRIPTORS.map((d) => (
                    <option key={d.id} value={d.id}>{d.id}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Target Plane</label>
                <select
                  value={umcfDispatchTarget}
                  onChange={(e) => setUmcfDispatchTarget(e.target.value as PlaneId)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                >
                  {UMCF_PLANE_DESCRIPTORS.map((d) => (
                    <option key={d.id} value={d.id}>{d.id}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Priority</label>
                <select
                  value={umcfDispatchPriority}
                  onChange={(e) => setUmcfDispatchPriority(e.target.value as StreamPriority)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                >
                  <option value="REALTIME">REALTIME (0)</option>
                  <option value="SYNC">SYNC (1)</option>
                  <option value="BACKGROUND">BACKGROUND (2)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Frame Action</label>
                <input
                  type="text"
                  value={umcfDispatchAction}
                  onChange={(e) => setUmcfDispatchAction(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
              </div>
              <button
                type="button"
                onClick={handleDispatchUmcfFrame}
                className="px-3 py-1.5 rounded-md bg-slate-900 dark:bg-blue-600 text-white font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Dispatch StreamFrame</span>
              </button>
            </div>
          </div>

          {/* Universal Device Interceptor & Authorized State Mutation Console */}
          <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Universal Device Interceptor &amp; State Change Pipeline (Paired / Authorized Targets)
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Intercepts attached USB ADB, Fastboot, Host Bridge, Serial, Apple iOS, Universal USB &amp; Wireless targets across P2_TRANSPORT, creates a P4_STATE checkpoint, and applies authorized configuration changes.
                </p>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400 shrink-0">
                {interceptedDevices.filter((d) => d.status !== 'detached').length} active / {interceptedDevices.length} tracked · {interceptorRules.filter((r) => r.enabled).length} rules armed
              </span>
            </div>

            {interceptedDevices.length === 0 ? (
              <div className="p-3 rounded-md border border-dashed border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                No hardware or network endpoints intercepted yet. Connect any USB ADB, Fastboot, Serial COM, Apple iOS, Host Bridge, or Datagram transport above to attach a target, or register a manual bench endpoint below.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {interceptedDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className={`p-2.5 rounded-md border text-[11px] space-y-1 ${
                      selectedDeviceId === dev.id
                        ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedDeviceId(dev.id)}
                        className="font-semibold text-slate-900 dark:text-slate-100 text-left truncate cursor-pointer hover:underline"
                      >
                        {dev.label}
                      </button>
                      <span className="font-mono text-[10px] uppercase text-blue-700 dark:text-blue-400 shrink-0">
                        {dev.status} · {dev.channelId}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      Plane: {dev.targetPlane} · Mutations: {dev.mutationCount} {dev.serial ? `· S/N: ${dev.serial}` : ''}
                    </div>
                    {dev.lastMutation && (
                      <div className="font-mono text-[10px] text-slate-700 dark:text-slate-300 truncate">
                        Last: {dev.lastMutation.ok ? 'OK' : 'ERR'} · {dev.lastMutation.command}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center pt-1">
              <input
                type="text"
                value={manualTargetLabel}
                onChange={(e) => setManualTargetLabel(e.target.value)}
                placeholder="Attach Endpoint Label (e.g. Lab Pixel 9 / LAN 192.168.1.44)"
                className="sm:col-span-4 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px]"
              />
              <input
                type="text"
                value={manualTargetSerial}
                onChange={(e) => setManualTargetSerial(e.target.value)}
                placeholder="Serial / IP (optional)"
                className="sm:col-span-3 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
              />
              <select
                value={manualTargetChannel}
                onChange={(e) => setManualTargetChannel(e.target.value)}
                className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
              >
                <option value="host_bridge">host_bridge</option>
                <option value="webusb_adb">webusb_adb</option>
                <option value="switchboard_wss">switchboard_wss</option>
                <option value="hotspot_tcp">hotspot_tcp</option>
                <option value="webserial_at">webserial_at</option>
                <option value="apple_usbmuxd">apple_usbmuxd</option>
              </select>
              <select
                value={manualTargetPlane}
                onChange={(e) => setManualTargetPlane(e.target.value)}
                className="sm:col-span-1 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
              >
                <option value="adb">adb</option>
                <option value="host">host</option>
                <option value="fastboot">fastboot</option>
                <option value="serial">serial</option>
                <option value="ios">ios</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const rec = sharedUmcfEngine.registerManualDeviceTarget({
                    label: manualTargetLabel.trim() || `Bench Target (${manualTargetChannel})`,
                    serial: manualTargetSerial.trim() || undefined,
                    channelId: manualTargetChannel,
                    targetPlane: manualTargetPlane,
                    mode: 'manual_intercept',
                  });
                  setSelectedDeviceId(rec.id);
                  setManualTargetLabel('');
                  setManualTargetSerial('');
                }}
                className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-[11px] font-semibold cursor-pointer"
              >
                + Intercept Target
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Intercepted Target</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                >
                  <option value="">Auto (Active Connected Channel)</option>
                  {interceptedDevices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({d.targetPlane})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-5">
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Authorized Device Change Command</label>
                <input
                  type="text"
                  value={mutationCmd}
                  onChange={(e) => setMutationCmd(e.target.value)}
                  placeholder="e.g. adb: settings put global ... | fastboot: getvar all"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono text-slate-500 mb-1">Audit Note</label>
                <input
                  type="text"
                  value={mutationDesc}
                  onChange={(e) => setMutationDesc(e.target.value)}
                  className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px]"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={() => {
                    void mutateDevice({
                      deviceId: selectedDeviceId || undefined,
                      command: mutationCmd,
                      description: mutationDesc,
                      priority: 'REALTIME',
                    }).then((res) => {
                      setMutationStatus(`${res.ok ? 'Applied' : 'Notice'} [${res.plane}]: ${res.output}`);
                    });
                  }}
                  className="w-full px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  Apply Change
                </button>
              </div>
            </div>

            {mutationStatus && (
              <div className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                {mutationStatus}
              </div>
            )}

            {/* Auto-Intercept Rule Builder */}
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                Attach Auto-Intercept Rules (runs automatically with P4 checkpoint when a matching device connects)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  value={newRuleName}
                  onChange={(e) => setNewRuleName(e.target.value)}
                  placeholder="Rule Name (e.g. Stage Samsung Bench)"
                  className="sm:col-span-3 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px]"
                />
                <input
                  type="text"
                  value={newRuleChannel}
                  onChange={(e) => setNewRuleChannel(e.target.value)}
                  placeholder="Channel (any or webusb_adb)"
                  className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
                <input
                  type="text"
                  value={newRulePattern}
                  onChange={(e) => setNewRulePattern(e.target.value)}
                  placeholder="Match (* or SM-)"
                  className="sm:col-span-2 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
                <input
                  type="text"
                  value={newRuleCmds}
                  onChange={(e) => setNewRuleCmds(e.target.value)}
                  placeholder="Commands (; separated)"
                  className="sm:col-span-3 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    addInterceptorRule({
                      name: newRuleName || 'Custom Attach Rule',
                      matchChannel: newRuleChannel || 'any',
                      matchPattern: newRulePattern || '*',
                      autoCommands: newRuleCmds
                        .split(';')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    });
                    setNewRuleName('');
                  }}
                  className="sm:col-span-2 px-2.5 py-1.5 rounded bg-slate-900 dark:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  + Add Rule
                </button>
              </div>
              {interceptorRules.length > 0 && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded border border-slate-200 dark:border-slate-800">
                  {interceptorRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{rule.name}</span>
                        <span className="ml-2 font-mono text-[10px] text-slate-500">
                          {rule.matchChannel} · pattern=&quot;{rule.matchPattern}&quot; · {rule.autoCommands.length} cmd(s) · {rule.triggerCount} hits
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleInterceptorRule(rule.id)}
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold cursor-pointer ${
                            rule.enabled
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {rule.enabled ? 'ENABLED' : 'PAUSED'}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeInterceptorRule(rule.id)}
                          className="text-rose-600 hover:text-rose-700 cursor-pointer"
                          title="Delete rule"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Cross-Model Alignment Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3 font-semibold">UCM-6 Plane</th>
                  <th className="py-2 px-3 font-semibold">OSI 7-Layer</th>
                  <th className="py-2 px-3 font-semibold">Imperva Group</th>
                  <th className="py-2 px-3 font-semibold">TCP/IP-4</th>
                  <th className="py-2 px-3 font-semibold">Mobile Device Control Artifacts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                {CROSS_MODEL_ALIGNMENT_MATRIX.map((row) => (
                  <tr key={row.ucm6Code}>
                    <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      <span className="font-mono text-blue-700 dark:text-blue-400 mr-1">{row.ucm6Code}</span>
                      {row.ucm6Name}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.osiLayers}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.impervaGroup}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.tcpIpLayer}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                      {row.mobileControlArtifact}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 4: IMPERVA BOTTOM-UP L1->L7 FAULT TRIAGE PLAYBOOK */}
      {viewMode === 'fault_triage' && (
        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>Imperva Bottom-Up OSI Fault Triage (L1 Physical → L7 Application)</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Isolate mobile/network failures systematically starting from L1 cables/radios up to L7 APIs.
              </p>
            </div>
            <input
              type="text"
              value={triageFilter}
              onChange={(e) => setTriageFilter(e.target.value)}
              placeholder="Filter error (e.g. 403, SecurityError, timeout)..."
              className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs w-full sm:w-64"
            />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800">
            {filteredTriage.map((step) => (
              <div key={step.layer} className="p-3 space-y-1 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    <span className="font-mono text-blue-700 dark:text-blue-400 mr-1.5">{step.code}</span>
                    {step.name}
                    <span className="ml-2 font-mono text-[10px] text-slate-500">
                      ({step.impervaGroup})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 font-mono text-[10px]">
                    {step.typicalErrorSignatures.map((sig) => (
                      <span
                        key={sig}
                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                      >
                        {sig}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="text-slate-700 dark:text-slate-300">{step.diagnosticQuestion}</div>
                <div className="font-mono text-slate-600 dark:text-slate-400">
                  <Activity className="w-3 h-3 inline mr-1 text-blue-600" />
                  {step.powerStageCheck}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
