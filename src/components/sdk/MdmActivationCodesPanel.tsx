/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Cloud,
  Copy,
  Download,
  FileCode2,
  KeyRound,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Usb,
} from 'lucide-react';
import type { OEMProfile } from '../../types';
import { useFirebaseAuth } from '../../contexts/FirebaseAuthContext';
import {
  saveMdmActivationCode,
  subscribeAmapiEnterprises,
  subscribeMdmActivationCodes,
  updateMdmActivationCodeLifecycle,
  type AmapiEnterpriseRecord,
  type SyncedMdmActivationCodeDoc,
} from '../../services/firestoreSyncService';
import { executeLiveAdbShell } from '../../utils/hardwareAdbBridge';
import { QrCodeGenerator } from '../QrCodeGenerator';
import {
  callSdkGateway,
  hydrateMdmRecordFromFirestoreDoc,
  sha256HexToBase64UrlClient,
  type CustomSettingDirective,
  type HydratedDeviceContext,
  type MdmActivationCodeRecord,
  type MdmActivationPlatform,
  type MdmDeployChannel,
} from './sdkCatalog';

interface MdmActivationCodesPanelProps {
  selectedProfile: OEMProfile;
  deviceCtx?: HydratedDeviceContext;
  googleBearerToken?: string | null;
  onRequestGoogleScopes?: () => Promise<string | null>;
  onAuditCompleted?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

const PLATFORM_OPTIONS: Array<{
  id: MdmActivationPlatform;
  label: string;
  afwHint: string;
}> = [
  { id: 'intune', label: 'Microsoft Intune', afwHint: 'afw#setup · CloudDPC' },
  { id: 'android_amapi', label: 'Android Management (AMAPI)', afwHint: 'afw#setup · Live EMM Token' },
  { id: 'soti', label: 'SOTI MobiControl', afwHint: 'afw#mobicontrol · Agent' },
  { id: 'workspace_one', label: 'Omnissa Workspace ONE', afwHint: 'afw#hub · Intelligent Hub' },
  { id: 'esper', label: 'Esper.io', afwHint: 'afw#esper · Seamless' },
  { id: 'samsung_kme', label: 'Samsung Knox KME / KG', afwHint: 'afw#knox · Knox Mobile Enroll' },
  { id: 'apple_abm_mdm', label: 'Apple ABM / .mobileconfig', afwHint: 'com.apple.mdm + Cellular APN' },
  { id: 'custom_dpc', label: 'Custom / TestDPC', afwHint: 'afw#testdpc · Custom DPC' },
];

const CARRIER_APN_PRESETS: Array<{
  id: string;
  label: string;
  carrierName: string;
  apn: string;
  mcc: string;
  mnc: string;
}> = [
  { id: 'custom', label: 'Custom / Manual Carrier APN & SM-DP+', carrierName: '', apn: '', mcc: '', mnc: '' },
  { id: 'telstra', label: 'Telstra AU (505/01 · telstra.internet)', carrierName: 'Telstra Mobile AU', apn: 'telstra.internet', mcc: '505', mnc: '01' },
  { id: 'optus', label: 'Optus AU (505/02 · yesinternet)', carrierName: 'Optus AU', apn: 'yesinternet', mcc: '505', mnc: '02' },
  { id: 'vodafone_au', label: 'Vodafone AU (505/03 · live.vodafone.com)', carrierName: 'Vodafone AU', apn: 'live.vodafone.com', mcc: '505', mnc: '03' },
  { id: 'private_cbrs', label: 'Private 5G / CBRS Enterprise (315/010)', carrierName: 'Private 5G CBRS', apn: 'cbrs.enterprise', mcc: '315', mnc: '010' },
];

function triggerTextDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const MdmActivationCodesPanel: React.FC<MdmActivationCodesPanelProps> = ({
  selectedProfile,
  deviceCtx,
  googleBearerToken,
  onRequestGoogleScopes,
  onAuditCompleted,
  onLogTelemetry,
}) => {
  const { user, activeTeamEmails, orgGovernance, canWriteFleet } = useFirebaseAuth();

  const [serverCodes, setServerCodes] = useState<MdmActivationCodeRecord[]>([]);
  const [cloudCodes, setCloudCodes] = useState<SyncedMdmActivationCodeDoc[]>([]);
  const [savedEnterprises, setSavedEnterprises] = useState<AmapiEnterpriseRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedCodeId, setSelectedCodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Create form state
  const [platform, setPlatform] = useState<MdmActivationPlatform>('intune');
  const [label, setLabel] = useState<string>(`${selectedProfile.name} Staging Activation`);
  const [siteOrFleet, setSiteOrFleet] = useState<string>('AU-SYD-DEPOT-01');
  const [enrollmentServerUrl, setEnrollmentServerUrl] = useState<string>('');
  const [groupId, setGroupId] = useState<string>('FLEET-PROD');
  const [targetSerialOrImei, setTargetSerialOrImei] = useState<string>(deviceCtx?.imei || deviceCtx?.serial || '');
  const [customAfwTag, setCustomAfwTag] = useState<string>('myfleet');
  const [dpcCertHex, setDpcCertHex] = useState<string>('');
  const [dpcComponent, setDpcComponent] = useState<string>('');
  const [downloadUrl, setDownloadUrl] = useState<string>('');
  const [wifiSsid, setWifiSsid] = useState<string>('');
  // Session-only Wi-Fi passphrase: only merged client-side into scannable QR JSON, never transmitted or stored on server
  const [sessionWifiPassword, setSessionWifiPassword] = useState<string>('');
  const [maxUses, setMaxUses] = useState<number>(25);
  const [ttlHours, setTtlHours] = useState<number>(72);
  const [issueLiveAmapiToken, setIssueLiveAmapiToken] = useState<boolean>(true);
  const [oneTimeOnly, setOneTimeOnly] = useState<boolean>(false);
  const [allowPersonalUsage, setAllowPersonalUsage] = useState<
    'PERSONAL_USAGE_ALLOWED' | 'PERSONAL_USAGE_DISALLOWED' | 'PERSONAL_USAGE_DISALLOWED_USERLESS'
  >('PERSONAL_USAGE_ALLOWED');
  const [enterpriseId, setEnterpriseId] = useState<string>('enterprises/LC00000001');
  const [policyName, setPolicyName] = useState<string>('');

  // Custom Pre-Settings & Carrier SIM/APN/LPA Bundle state
  const [showPresettingsBuilder, setShowPresettingsBuilder] = useState<boolean>(true);
  const [skipSetupWizard, setSkipSetupWizard] = useState<boolean>(true);
  const [kioskPackage, setKioskPackage] = useState<string>('');
  const [disablePackagesText, setDisablePackagesText] = useState<string>(selectedProfile.setupPackage || '');
  const [customSettings, setCustomSettings] = useState<CustomSettingDirective[]>([
    { namespace: 'global', key: 'adb_enabled', value: '1' },
  ]);

  const [showCarrierBuilder, setShowCarrierBuilder] = useState<boolean>(false);
  const [carrierName, setCarrierName] = useState<string>('');
  const [carrierApn, setCarrierApn] = useState<string>('');
  const [carrierMcc, setCarrierMcc] = useState<string>('');
  const [carrierMnc, setCarrierMnc] = useState<string>('');
  const [carrierProtocol, setCarrierProtocol] = useState<'IPV4V6' | 'IPV4' | 'IPV6'>('IPV4V6');
  const [smdpHost, setSmdpHost] = useState<string>('');
  const [lpaMatchingId, setLpaMatchingId] = useState<string>('');

  const [isCreating, setIsCreating] = useState<boolean>(false);

  // Deploy state
  const [deployView, setDeployView] = useState<'qr' | 'usb_adb' | 'cloud_push' | 'mobileconfig'>('qr');
  const [qrMode, setQrMode] = useState<'mdm_6tap' | 'esim_lpa'>('mdm_6tap');
  const [deployTargetId, setDeployTargetId] = useState<string>(deviceCtx?.imei || deviceCtx?.serial || '');
  const [cloudEnterpriseId, setCloudEnterpriseId] = useState<string>('enterprises/LC00000001');
  const [cloudDeviceName, setCloudDeviceName] = useState<string>('');
  const [cloudKnoxToken, setCloudKnoxToken] = useState<string>('');
  const [cloudAbmToken, setCloudAbmToken] = useState<string>('');
  const [cloudAbmServerId, setCloudAbmServerId] = useState<string>('');
  const [isDeploying, setIsDeploying] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadCodes = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await callSdkGateway<{
        ok: boolean;
        codes: MdmActivationCodeRecord[];
      }>('/api/sdk/mdm/activation-codes', { method: 'GET' });
      if (res.ok && res.data?.codes) {
        setServerCodes(res.data.codes);
        setSelectedCodeId((prev) => prev || res.data.codes[0]?.id || null);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCodes();
  }, [loadCodes]);

  // Subscribe to Firestore saved AMAPI Enterprises and MDM Activation Codes
  useEffect(() => {
    if (!user?.uid) {
      setCloudCodes([]);
      setSavedEnterprises([]);
      return;
    }
    const unsubEnt = subscribeAmapiEnterprises(
      user.uid,
      (enterprises) => {
        setSavedEnterprises(enterprises);
        if (enterprises.length > 0 && enterpriseId === 'enterprises/LC00000001') {
          setEnterpriseId(enterprises[0].enterpriseName);
          setCloudEnterpriseId(enterprises[0].enterpriseName);
          if (enterprises[0].primaryPolicyId) {
            setPolicyName(enterprises[0].primaryPolicyId);
          }
        }
      },
      orgGovernance.sharedWorkspaceEnabled ? user.email : null
    );
    const unsubCodes = subscribeMdmActivationCodes(
      user.uid,
      (docs) => {
        setCloudCodes(docs);
      },
      orgGovernance.sharedWorkspaceEnabled ? user.email : null
    );
    return () => {
      unsubEnt();
      unsubCodes();
    };
  }, [user?.uid, user?.email, orgGovernance.sharedWorkspaceEnabled, enterpriseId]);

  // Merge Firestore-synced codes with active server-memory codes
  const codes = useMemo<MdmActivationCodeRecord[]>(() => {
    const merged = new Map<string, MdmActivationCodeRecord>();
    for (const cDoc of cloudCodes) {
      merged.set(cDoc.id, hydrateMdmRecordFromFirestoreDoc(cDoc));
    }
    for (const sRec of serverCodes) {
      merged.set(sRec.id, sRec);
    }
    return Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.createdAtIso || '') - Date.parse(a.createdAtIso || '')
    );
  }, [cloudCodes, serverCodes]);

  const counts = useMemo(
    () => ({
      total: codes.length,
      active: codes.filter((c) => c.status === 'active').length,
      deployed: codes.filter((c) => c.status === 'deployed').length,
      expired: codes.filter((c) => c.status === 'expired').length,
      revoked: codes.filter((c) => c.status === 'revoked').length,
    }),
    [codes]
  );

  const selectedEnterpriseRecord = useMemo(
    () => savedEnterprises.find((e) => e.enterpriseName === enterpriseId) || null,
    [savedEnterprises, enterpriseId]
  );

  const computedCustomChecksum = useMemo(() => sha256HexToBase64UrlClient(dpcCertHex), [dpcCertHex]);

  const selectedRecord = useMemo(
    () => codes.find((c) => c.id === selectedCodeId) || codes[0] || null,
    [codes, selectedCodeId]
  );

  const filteredCodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return codes.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.activationCode.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.siteOrFleet.toLowerCase().includes(q) ||
        item.platform.toLowerCase().includes(q)
      );
    });
  }, [codes, searchQuery, statusFilter]);

  const qrPayloadWithSessionWifi = useMemo(() => {
    if (!selectedRecord) return {};
    if (qrMode === 'esim_lpa' && selectedRecord.carrierPreset?.lpaString) {
      return selectedRecord.carrierPreset.lpaString;
    }
    const base = { ...selectedRecord.qrPayload };
    if (selectedRecord.wifiSsid && sessionWifiPassword.trim()) {
      base['android.app.extra.PROVISIONING_WIFI_SECURITY_TYPE'] = 'WPA';
      base['android.app.extra.PROVISIONING_WIFI_PASSWORD'] = sessionWifiPassword;
    }
    return base;
  }, [selectedRecord, sessionWifiPassword, qrMode]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {}
  };

  const handleSelectCarrierPreset = (presetId: string) => {
    const found = CARRIER_APN_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setCarrierName(found.carrierName);
    setCarrierApn(found.apn);
    setCarrierMcc(found.mcc);
    setCarrierMnc(found.mnc);
  };

  const handleCreateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreating(true);
    setFeedback(null);
    try {
      const disablePackages = disablePackagesText
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await callSdkGateway<{ ok: boolean; code?: MdmActivationCodeRecord; error?: string }>(
        '/api/sdk/mdm/activation-codes',
        {
          method: 'POST',
          googleBearerToken,
          body: {
            platform,
            label: label.trim() || `${selectedProfile.name} Activation`,
            siteOrFleet: siteOrFleet.trim() || 'Staging Depot',
            customAfwTag: platform === 'custom_dpc' ? customAfwTag.trim() : undefined,
            signatureChecksum: platform === 'custom_dpc' && computedCustomChecksum ? computedCustomChecksum : undefined,
            enrollmentServerUrl: enrollmentServerUrl.trim() || undefined,
            groupId: groupId.trim() || undefined,
            dpcComponent: dpcComponent.trim() || undefined,
            downloadUrl: downloadUrl.trim() || undefined,
            wifiSsid: wifiSsid.trim() || undefined,
            targetSerialOrImei: targetSerialOrImei.trim() || undefined,
            maxUses: platform === 'android_amapi' && oneTimeOnly ? 1 : maxUses,
            ttlHours,
            createdBy: user?.email || user?.displayName || 'Operator',
            issueLiveAmapiToken: platform === 'android_amapi' && issueLiveAmapiToken,
            enterpriseId: enterpriseId.trim() || undefined,
            policyName: policyName.trim() || undefined,
            oneTimeOnly: platform === 'android_amapi' ? oneTimeOnly : undefined,
            allowPersonalUsage: platform === 'android_amapi' ? allowPersonalUsage : undefined,
            customPresettings: showPresettingsBuilder
              ? {
                  settings: customSettings.filter((s) => s.key.trim() && s.value.trim()),
                  disablePackages,
                  kioskPackage: kioskPackage.trim() || undefined,
                  skipSetupWizard,
                }
              : undefined,
            carrierPreset: showCarrierBuilder
              ? {
                  carrierName: carrierName.trim() || undefined,
                  apn: carrierApn.trim() || undefined,
                  mcc: carrierMcc.trim() || undefined,
                  mnc: carrierMnc.trim() || undefined,
                  protocol: carrierProtocol,
                  smdpHost: smdpHost.trim() || undefined,
                  lpaMatchingId: lpaMatchingId.trim() || undefined,
                }
              : undefined,
          },
        }
      );

      if (!res.ok || !res.data?.code) {
        setFeedback({ ok: false, message: res.data?.error || 'Failed to create MDM activation code.' });
        return;
      }

      const created = res.data.code;
      setServerCodes((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setSelectedCodeId(created.id);
      setQrMode(created.carrierPreset?.lpaString ? 'esim_lpa' : 'mdm_6tap');

      if (user?.uid && canWriteFleet) {
        void saveMdmActivationCode(user.uid, {
          id: created.id,
          activationCode: created.activationCode,
          afwCode: created.afwCode,
          platform: created.platform,
          label: created.label,
          siteOrFleet: created.siteOrFleet,
          enterpriseName: created.enterpriseName || '',
          policyName: created.policyName || '',
          dpcPackage: created.dpcPackage,
          dpcComponent: created.dpcComponent,
          downloadUrl: created.downloadUrl,
          signatureChecksum: created.signatureChecksum,
          enrollmentServerUrl: created.enrollmentServerUrl,
          groupId: created.groupId,
          wifiSsid: created.wifiSsid,
          targetSerialOrImei: created.targetSerialOrImei,
          maxUses: created.maxUses,
          usedCount: created.usedCount,
          status: created.status,
          createdAtIso: created.createdAtIso,
          expiresAtIso: created.expiresAtIso,
          createdBy: created.createdBy,
          signatureHex: created.signatureHex,
          customPresettings: (created.customPresettings || {}) as Record<string, unknown>,
          carrierPreset: created.carrierPreset as Record<string, unknown> | undefined,
          deployments: created.deployments,
          sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : undefined,
        });
      }

      setFeedback({ ok: true, message: `Created MDM activation code ${created.activationCode} (${created.afwCode}).` });
      onAuditCompleted?.();
      onLogTelemetry?.('success', `Created MDM activation code ${created.activationCode} (${created.platform})`);
    } catch (err: any) {
      setFeedback({ ok: false, message: err?.message || 'Error creating MDM activation code.' });
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeployChannel = async (
    channel: MdmDeployChannel,
    options: { adbTransportSummary?: string } = {}
  ) => {
    if (!selectedRecord) return;
    setIsDeploying(true);
    setFeedback(null);
    try {
      const res = await callSdkGateway<{ ok: boolean; code?: MdmActivationCodeRecord; error?: string }>(
        `/api/sdk/mdm/activation-codes/${encodeURIComponent(selectedRecord.id)}/deploy`,
        {
          method: 'POST',
          googleBearerToken,
          body: {
            channel,
            targetIdentifier: deployTargetId.trim() || selectedRecord.targetSerialOrImei || selectedRecord.siteOrFleet,
            adbTransportSummary: options.adbTransportSummary,
            enterpriseId: (cloudEnterpriseId.trim() || selectedRecord.enterpriseName || '').trim() || undefined,
            deviceName: cloudDeviceName.trim() || undefined,
            knoxAccessToken: cloudKnoxToken.trim() || undefined,
            appleAbmToken: cloudAbmToken.trim() || undefined,
            appleMdmServerId: cloudAbmServerId.trim() || undefined,
            fallbackRecord: selectedRecord,
          },
        }
      );

      if (!res.ok || !res.data?.code) {
        setFeedback({ ok: false, message: res.data?.error || `Deployment via ${channel} failed.` });
        return;
      }

      const updated = res.data.code;
      setServerCodes((prev) => {
        const exists = prev.some((c) => c.id === updated.id);
        return exists ? prev.map((c) => (c.id === updated.id ? updated : c)) : [updated, ...prev];
      });
      if (user?.uid && canWriteFleet) {
        void updateMdmActivationCodeLifecycle(updated.id, {
          status: updated.status,
          usedCount: updated.usedCount,
          deployments: updated.deployments,
        });
      }
      setFeedback({
        ok: true,
        message: `Deployed ${updated.activationCode} via ${channel} (${updated.usedCount}/${updated.maxUses} uses).`,
      });
      onAuditCompleted?.();
      onLogTelemetry?.('success', `Deployed MDM activation code ${updated.activationCode} via ${channel}`);
    } catch (err: any) {
      setFeedback({ ok: false, message: err?.message || 'Deployment failed.' });
    } finally {
      setIsDeploying(false);
    }
  };

  const handleDeployViaUsbAdb = async () => {
    if (!selectedRecord) return;
    setIsDeploying(true);
    setFeedback(null);
    try {
      const outputs: string[] = [];
      for (const cmd of selectedRecord.adbDeployCommands) {
        if (cmd.startsWith('#') || cmd.startsWith('cfgutil')) {
          outputs.push(cmd);
          continue;
        }
        const adbRes = await executeLiveAdbShell(cmd);
        if (!adbRes.ok) {
          setFeedback({
            ok: false,
            message: `USB ADB unavailable: ${adbRes.error || 'Connect an authorized Android device over WebUSB or Host Bridge.'}`,
          });
          setIsDeploying(false);
          return;
        }
        outputs.push(`[${adbRes.transport}] ${adbRes.stdout.trim() || 'OK'}`);
      }
      await handleDeployChannel('usb_adb', {
        adbTransportSummary: `USB ADB executed: ${outputs.join(' | ')}`,
      });
    } finally {
      setIsDeploying(false);
    }
  };

  const handleRevokeCode = async (codeId: string) => {
    const targetRecord = codes.find((c) => c.id === codeId);
    try {
      const res = await callSdkGateway<{ ok: boolean; code?: MdmActivationCodeRecord; error?: string }>(
        `/api/sdk/mdm/activation-codes/${encodeURIComponent(codeId)}/revoke`,
        {
          method: 'POST',
          googleBearerToken,
          body: {
            revokeLiveAmapiToken: Boolean(targetRecord?.liveAmapiTokenName),
            tokenName: targetRecord?.liveAmapiTokenName,
            fallbackRecord: targetRecord,
          },
        }
      );
      if (res.ok && res.data?.code) {
        const updated = res.data.code;
        setServerCodes((prev) => {
          const exists = prev.some((c) => c.id === updated.id);
          return exists ? prev.map((c) => (c.id === updated.id ? updated : c)) : [updated, ...prev];
        });
        if (user?.uid && canWriteFleet) {
          void updateMdmActivationCodeLifecycle(updated.id, {
            status: updated.status,
            usedCount: updated.usedCount,
            deployments: updated.deployments,
          });
        }
        setFeedback({ ok: true, message: `Revoked activation code ${updated.activationCode}.` });
        onAuditCompleted?.();
        onLogTelemetry?.('warn', `Revoked MDM activation code ${updated.activationCode}`);
      }
    } catch {}
  };

  return (
    <div className="space-y-4">
      {/* Header & Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              MDM Activation Code, Custom Pre-Settings &amp; Carrier APN / eSIM LPA Studio
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            Create signed enrollment codes carrying custom Android/iOS pre-settings, Carrier APN profiles, and SGP.22 eSIM LPA strings — deploy via QR, USB ADB, Apple .mobileconfig, or Cloud UEM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0 text-xs tabular-nums">
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
            <span className="text-slate-500">Active: </span>
            <strong className="font-mono text-emerald-700">{counts.active}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
            <span className="text-slate-500">Deployed: </span>
            <strong className="font-mono text-blue-700">{counts.deployed}</strong>
          </div>
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
            <span className="text-slate-500">Revoked: </span>
            <strong className="font-mono text-slate-700">{counts.revoked}</strong>
          </div>
          <button
            type="button"
            onClick={() => void loadCodes()}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left Column: Create Form & Ledger */}
        <div className="xl:col-span-5 space-y-4">
          <form onSubmit={handleCreateCode} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-900">Create Activation Code &amp; Payload Bundle</h4>
              <span className="text-[11px] font-mono text-slate-500">HMAC-SHA256</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Target MDM / UEM Platform</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as MdmActivationPlatform)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                >
                  {PLATFORM_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label} ({opt.afwHint})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Activation Label</label>
                <input
                  type="text"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Fleet / Site Tag</label>
                <input
                  type="text"
                  value={siteOrFleet}
                  onChange={(e) => setSiteOrFleet(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Group / Policy ID</label>
                <input
                  type="text"
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Target Serial / IMEI (opt.)</label>
                <input
                  type="text"
                  value={targetSerialOrImei}
                  onChange={(e) => setTargetSerialOrImei(e.target.value)}
                  placeholder="Optional device binding"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Enrollment Server URL (optional override)</label>
                <input
                  type="url"
                  value={enrollmentServerUrl}
                  onChange={(e) => setEnrollmentServerUrl(e.target.value)}
                  placeholder="Uses selected vendor default endpoint if blank"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Max Uses</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={maxUses}
                  onChange={(e) => setMaxUses(Number(e.target.value) || 1)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono tabular-nums text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Validity TTL</label>
                <select
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value))}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                >
                  <option value={1}>1 Hour</option>
                  <option value={24}>24 Hours</option>
                  <option value={72}>72 Hours (3 Days)</option>
                  <option value={168}>7 Days</option>
                  <option value={720}>30 Days</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Pre-Stage Wi-Fi SSID (opt.)</label>
                <input
                  type="text"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="Depot_Staging_5G"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Session Wi-Fi Key (QR only)</label>
                <input
                  type="password"
                  value={sessionWifiPassword}
                  onChange={(e) => setSessionWifiPassword(e.target.value)}
                  placeholder="Stays in browser memory"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>

              {(platform === 'custom_dpc' || platform === 'soti' || platform === 'workspace_one') && (
                <>
                  {platform === 'custom_dpc' && (
                    <div className="sm:col-span-2 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">Custom `afw#` Identifier</label>
                          <input
                            type="text"
                            value={customAfwTag}
                            onChange={(e) => setCustomAfwTag(e.target.value)}
                            placeholder="myfleet"
                            className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">SHA-256 Cert Hex (opt.)</label>
                          <input
                            type="text"
                            value={dpcCertHex}
                            onChange={(e) => setDpcCertHex(e.target.value)}
                            placeholder="64 hex chars -> Base64URL"
                            className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                          />
                        </div>
                      </div>
                      {computedCustomChecksum && (
                        <div className="text-[11px] font-mono text-emerald-700">
                          Signature Checksum: {computedCustomChecksum}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Custom DPC Component (optional)</label>
                    <input
                      type="text"
                      value={dpcComponent}
                      onChange={(e) => setDpcComponent(e.target.value)}
                      placeholder="pkg/.DeviceAdminReceiver"
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Agent APK HTTPS URL (optional)</label>
                    <input
                      type="url"
                      value={downloadUrl}
                      onChange={(e) => setDownloadUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                    />
                  </div>
                </>
              )}

              {platform === 'android_amapi' && (
                <div className="sm:col-span-2 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={issueLiveAmapiToken}
                      onChange={(e) => setIssueLiveAmapiToken(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Mint live Google Android Management API `afw#setup` token</span>
                  </label>
                  {issueLiveAmapiToken && (
                    <div className="space-y-2">
                      {savedEnterprises.length > 0 && (
                        <select
                          value={enterpriseId}
                          onChange={(e) => {
                            const entName = e.target.value;
                            setEnterpriseId(entName);
                            setCloudEnterpriseId(entName);
                            const match = savedEnterprises.find((ent) => ent.enterpriseName === entName);
                            if (match?.primaryPolicyId) setPolicyName(match.primaryPolicyId);
                          }}
                          className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                        >
                          {savedEnterprises.map((ent) => (
                            <option key={ent.id} value={ent.enterpriseName}>
                              {ent.displayName} ({ent.enterpriseName})
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={enterpriseId}
                          onChange={(e) => setEnterpriseId(e.target.value)}
                          placeholder="enterprises/LC..."
                          className="h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                        />
                        {selectedEnterpriseRecord && selectedEnterpriseRecord.policies.length > 0 ? (
                          <select
                            value={policyName}
                            onChange={(e) => setPolicyName(e.target.value)}
                            className="h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                          >
                            <option value="">Default Enterprise Policy</option>
                            {selectedEnterpriseRecord.policies.map((p) => (
                              <option key={p.policyId} value={p.policyId}>
                                {p.policyId} ({p.mode})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={policyName}
                            onChange={(e) => setPolicyName(e.target.value)}
                            placeholder="Policy ID (optional)"
                            className="h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                          />
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                        <select
                          value={allowPersonalUsage}
                          onChange={(e) => setAllowPersonalUsage(e.target.value as any)}
                          className="h-8 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-900"
                        >
                          <option value="PERSONAL_USAGE_ALLOWED">Personal Usage Allowed</option>
                          <option value="PERSONAL_USAGE_DISALLOWED">Corporate Only (Disallowed)</option>
                          <option value="PERSONAL_USAGE_DISALLOWED_USERLESS">Dedicated / Userless</option>
                        </select>
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={oneTimeOnly}
                            onChange={(e) => setOneTimeOnly(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span>Single-use (`oneTimeOnly`)</span>
                        </label>
                      </div>
                      {!googleBearerToken && onRequestGoogleScopes && (
                        <button
                          type="button"
                          onClick={() => void onRequestGoogleScopes()}
                          className="w-full h-8 px-2.5 rounded border border-blue-300 bg-blue-50 text-xs font-semibold text-blue-700 cursor-pointer"
                        >
                          Connect Google OAuth for Live AMAPI Tokens
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Custom Pre-Settings Accordion */}
              <div className="sm:col-span-2 border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showPresettingsBuilder}
                      onChange={(e) => setShowPresettingsBuilder(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
                    <span>Attach Custom Device Pre-Settings</span>
                  </label>
                  <span className="text-[10px] font-mono text-slate-500">{customSettings.length} rules</span>
                </div>

                {showPresettingsBuilder && (
                  <div className="space-y-2 pt-1 border-t border-slate-200">
                    <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipSetupWizard}
                        onChange={(e) => setSkipSetupWizard(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>Auto-set device_provisioned=1 &amp; user_setup_complete=1</span>
                    </label>

                    <div className="space-y-1.5">
                      {customSettings.map((item, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                          <select
                            value={item.namespace}
                            onChange={(e) =>
                              setCustomSettings((prev) =>
                                prev.map((row, rIdx) =>
                                  rIdx === idx ? { ...row, namespace: e.target.value as any } : row
                                )
                              )
                            }
                            className="col-span-3 h-7 px-1.5 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                          >
                            <option value="global">global</option>
                            <option value="secure">secure</option>
                            <option value="system">system</option>
                          </select>
                          <input
                            type="text"
                            value={item.key}
                            onChange={(e) =>
                              setCustomSettings((prev) =>
                                prev.map((row, rIdx) => (rIdx === idx ? { ...row, key: e.target.value } : row))
                              )
                            }
                            placeholder="setting_key"
                            className="col-span-4 h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                          />
                          <input
                            type="text"
                            value={item.value}
                            onChange={(e) =>
                              setCustomSettings((prev) =>
                                prev.map((row, rIdx) => (rIdx === idx ? { ...row, value: e.target.value } : row))
                              )
                            }
                            placeholder="value"
                            className="col-span-4 h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => setCustomSettings((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                            className="col-span-1 h-7 flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setCustomSettings((prev) => [...prev, { namespace: 'system', key: 'screen_off_timeout', value: '600000' }])
                        }
                        className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        + Add Setting Rule
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Disable Packages (comma-sep)</label>
                        <input
                          type="text"
                          value={disablePackagesText}
                          onChange={(e) => setDisablePackagesText(e.target.value)}
                          placeholder="com.google.android.setupwizard"
                          className="w-full h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Kiosk Home Activity (opt.)</label>
                        <input
                          type="text"
                          value={kioskPackage}
                          onChange={(e) => setKioskPackage(e.target.value)}
                          placeholder="com.enterprise.pos/.Main"
                          className="w-full h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Carrier SIM / APN / eSIM LPA Accordion */}
              <div className="sm:col-span-2 border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCarrierBuilder}
                      onChange={(e) => setShowCarrierBuilder(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <Radio className="w-3.5 h-3.5 text-blue-600" />
                    <span>Attach Carrier APN / eSIM LPA Profile</span>
                  </label>
                  <span className="text-[10px] font-mono text-slate-500">SGP.22 + APN</span>
                </div>

                {showCarrierBuilder && (
                  <div className="space-y-2 pt-1 border-t border-slate-200">
                    <select
                      onChange={(e) => handleSelectCarrierPreset(e.target.value)}
                      defaultValue="custom"
                      className="w-full h-8 px-2 rounded border border-slate-300 bg-white text-xs text-slate-900"
                    >
                      {CARRIER_APN_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={carrierName}
                        onChange={(e) => setCarrierName(e.target.value)}
                        placeholder="Carrier Display Name"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-900"
                      />
                      <input
                        type="text"
                        value={carrierApn}
                        onChange={(e) => setCarrierApn(e.target.value)}
                        placeholder="APN (e.g. telstra.internet)"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={carrierMcc}
                        onChange={(e) => setCarrierMcc(e.target.value)}
                        placeholder="MCC (e.g. 505)"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={carrierMnc}
                        onChange={(e) => setCarrierMnc(e.target.value)}
                        placeholder="MNC (e.g. 01)"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={smdpHost}
                        onChange={(e) => setSmdpHost(e.target.value)}
                        placeholder="SM-DP+ Host (opt. e.g. smdp.carrier.com)"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={lpaMatchingId}
                        onChange={(e) => setLpaMatchingId(e.target.value)}
                        placeholder="LPA Matching ID (opt.)"
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={carrierProtocol}
                        onChange={(e) => setCarrierProtocol(e.target.value as any)}
                        className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] font-mono text-slate-900"
                      >
                        <option value="IPV4V6">Protocol: IPV4V6</option>
                        <option value="IPV4">Protocol: IPV4</option>
                        <option value="IPV6">Protocol: IPV6</option>
                      </select>
                      <span className="text-[10px] text-slate-500">
                        Retail eSIM profiles require a GSMA-accredited SM-DP+ host; APNs &amp; private test eUICCs push immediately.
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={isCreating}
              className="w-full h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isCreating ? 'Creating Activation Code...' : 'Create MDM Activation Code'}</span>
            </button>
          </form>

          {/* Issued Activation Codes List */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">Issued Codes ({filteredCodes.length})</span>
              <div className="flex items-center gap-1.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search code..."
                    className="h-7 pl-7 pr-2 rounded border border-slate-300 text-[11px] text-slate-900 w-32"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-7 px-2 rounded border border-slate-300 bg-white text-[11px] text-slate-800"
                >
                  <option value="all">All</option>
                  <option value="active">Active</option>
                  <option value="deployed">Deployed</option>
                  <option value="revoked">Revoked</option>
                </select>
              </div>
            </div>

            {isLoading ? (
              <div className="p-4 space-y-2">
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
              </div>
            ) : filteredCodes.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No MDM activation codes created yet. Create a code above to generate QR, USB ADB, Carrier APN/eSIM, and .mobileconfig payloads.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                {filteredCodes.map((item) => {
                  const isSelected = selectedRecord?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setSelectedCodeId(item.id);
                        setQrMode(item.carrierPreset?.lpaString ? 'esim_lpa' : 'mdm_6tap');
                      }}
                      className={`p-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900 truncate">
                            {item.activationCode}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase ${
                              item.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700'
                                : item.status === 'deployed'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.label} · {item.platform} · <span className="font-mono tabular-nums">{item.usedCount}/{item.maxUses}</span> uses
                          {item.carrierPreset?.apn ? ` · APN ${item.carrierPreset.apn}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.activationCode, item.id)}
                          className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                          title="Copy Activation Code"
                        >
                          {copiedKey === item.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        {item.status !== 'revoked' && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeCode(item.id)}
                            className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 text-rose-700 cursor-pointer"
                            title="Revoke Code"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Multi-Channel Deployment Workbench */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'qr', label: 'QR & eSIM LPA', icon: QrCode },
                  { id: 'usb_adb', label: 'USB ADB + Presettings', icon: Usb },
                  { id: 'cloud_push', label: 'Cloud UEM Push', icon: Cloud },
                  { id: 'mobileconfig', label: '.mobileconfig & XML', icon: FileCode2 },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDeployView(tab.id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      deployView === tab.id
                        ? 'bg-white text-blue-700 border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {selectedRecord && (
              <div className="font-mono text-[11px] font-semibold text-slate-800">
                {selectedRecord.activationCode}
              </div>
            )}
          </div>

          {!selectedRecord ? (
            <div className="flex-1 p-8 flex flex-col items-center justify-center text-center space-y-2">
              <Rocket className="w-8 h-8 text-slate-300" />
              <div className="text-xs font-semibold text-slate-900">No Activation Code Selected</div>
              <p className="text-xs text-slate-500 max-w-sm">
                Create an activation code on the left to dispatch custom pre-settings, Carrier APNs, eSIM LPA strings, Apple .mobileconfig profiles, and Cloud EMM enrollments.
              </p>
            </div>
          ) : (
            <div className="p-4 space-y-4 flex-1">
              {/* Target Identifier Strip */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900">
                    {selectedRecord.label} · <span className="font-mono text-blue-700">{selectedRecord.afwCode}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">
                    {selectedRecord.customPresettings?.settings.length || 0} custom settings ·{' '}
                    {selectedRecord.carrierPreset?.apn ? `APN ${selectedRecord.carrierPreset.apn} · ` : ''}
                    HMAC {selectedRecord.signatureHex.slice(0, 14)}...
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={deployTargetId}
                    onChange={(e) => setDeployTargetId(e.target.value)}
                    placeholder="Target Serial / IMEI / Site"
                    className="h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900 w-44"
                  />
                </div>
              </div>

              {deployView === 'qr' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-6 space-y-2">
                    {selectedRecord.carrierPreset?.lpaString && (
                      <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200 w-full">
                        <button
                          type="button"
                          onClick={() => setQrMode('mdm_6tap')}
                          className={`flex-1 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                            qrMode === 'mdm_6tap' ? 'bg-white text-blue-700' : 'text-slate-600'
                          }`}
                        >
                          MDM 6-Tap QR
                        </button>
                        <button
                          type="button"
                          onClick={() => setQrMode('esim_lpa')}
                          className={`flex-1 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                            qrMode === 'esim_lpa' ? 'bg-white text-blue-700' : 'text-slate-600'
                          }`}
                        >
                          eSIM LPA:1$ QR
                        </button>
                      </div>
                    )}
                    <QrCodeGenerator
                      payload={qrPayloadWithSessionWifi}
                      title={
                        qrMode === 'esim_lpa' && selectedRecord.carrierPreset?.lpaString
                          ? 'GSMA SGP.22 eSIM Activation QR'
                          : `${selectedRecord.platform.toUpperCase()} Enrollment QR`
                      }
                      subtitle={
                        qrMode === 'esim_lpa' && selectedRecord.carrierPreset?.lpaString
                          ? selectedRecord.carrierPreset.lpaString
                          : `Code ${selectedRecord.activationCode} · ${selectedRecord.afwCode}`
                      }
                      size={215}
                    />
                  </div>
                  <div className="lg:col-span-6 space-y-3">
                    <div className="p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {selectedRecord.platform === 'android_amapi'
                          ? 'Live Google afw#setup Enrollment Token'
                          : 'MDM Activation Code'}
                      </div>
                      <div className="flex items-center justify-between gap-2 p-2 rounded bg-slate-50 border border-slate-200">
                        <code className="text-xs font-mono font-semibold text-slate-900 break-all">
                          {selectedRecord.activationCode}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy(selectedRecord.activationCode, 'token-copy')}
                          className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer shrink-0"
                        >
                          {copiedKey === 'token-copy' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-600 space-y-1">
                        <div>
                          1. On factory-reset Android Sign-In, enter <strong className="font-mono">{selectedRecord.afwCode}</strong> — or tap Welcome 6 times and scan the QR code.
                        </div>
                        {selectedRecord.enterpriseName && (
                          <div className="font-mono text-[10px] text-slate-500">
                            Enterprise: {selectedRecord.enterpriseName}
                            {selectedRecord.policyName ? ` · Policy: ${selectedRecord.policyName.split('/').pop()}` : ''}
                          </div>
                        )}
                      </div>
                    </div>

                    {selectedRecord.carrierPreset?.lpaString && (
                      <div className="p-3 rounded-lg border border-slate-200 space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-700">Manual eSIM LPA Activation String</div>
                        <div className="flex items-center justify-between gap-2 p-2 rounded bg-slate-50 border border-slate-200">
                          <code className="text-[11px] font-mono text-slate-900 break-all">
                            {selectedRecord.carrierPreset.lpaString}
                          </code>
                          <button
                            type="button"
                            onClick={() => void handleCopy(selectedRecord.carrierPreset!.lpaString!, 'lpa-copy')}
                            className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 cursor-pointer shrink-0"
                          >
                            {copiedKey === 'lpa-copy' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={isDeploying || selectedRecord.status === 'revoked'}
                      onClick={() => void handleDeployChannel('qr_nfc_bench')}
                      className="w-full h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{isDeploying ? 'Recording Deployment...' : 'Mark Bench QR / OOBE Deployed'}</span>
                    </button>
                  </div>
                </div>
              )}

              {deployView === 'usb_adb' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs space-y-1.5 overflow-x-auto max-h-64">
                    {selectedRecord.adbDeployCommands.map((cmd, idx) => (
                      <div key={idx} className="whitespace-pre-wrap break-all">
                        $ {cmd}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isDeploying || selectedRecord.status === 'revoked'}
                      onClick={() => void handleDeployViaUsbAdb()}
                      className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>{isDeploying ? 'Executing USB ADB...' : 'Deploy Code + Pre-Settings + APN via USB ADB'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(selectedRecord.adbDeployCommands.join('\n'), 'adb-copy')}
                      className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'adb-copy' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>Copy ADB Script</span>
                    </button>
                  </div>
                </div>
              )}

              {deployView === 'cloud_push' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">Google Android EMM Push</div>
                      <input
                        type="text"
                        value={cloudEnterpriseId}
                        onChange={(e) => setCloudEnterpriseId(e.target.value)}
                        placeholder="enterprises/LC00000001"
                        className="w-full h-8 px-2.5 rounded border border-slate-300 text-xs font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={cloudDeviceName}
                        onChange={(e) => setCloudDeviceName(e.target.value)}
                        placeholder="Optional device path"
                        className="w-full h-8 px-2.5 rounded border border-slate-300 text-xs font-mono text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={isDeploying}
                        onClick={() => void handleDeployChannel('android_emm_push')}
                        className="w-full h-8 px-3 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                      >
                        Push to Android EMM
                      </button>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">Samsung Knox KME Push</div>
                      <input
                        type="password"
                        value={cloudKnoxToken}
                        onChange={(e) => setCloudKnoxToken(e.target.value)}
                        placeholder="Knox Access Token (or server env)"
                        className="w-full h-8 px-2.5 rounded border border-slate-300 text-xs font-mono text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={isDeploying}
                        onClick={() => void handleDeployChannel('samsung_kme_push')}
                        className="w-full h-8 px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-900 cursor-pointer"
                      >
                        Upload &amp; Bind to Knox KME
                      </button>
                    </div>

                    <div className="sm:col-span-2 p-3 rounded-lg border border-slate-200 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">Apple ABM MDM Server Assignment</div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="password"
                          value={cloudAbmToken}
                          onChange={(e) => setCloudAbmToken(e.target.value)}
                          placeholder="ABM Bearer Token"
                          className="h-8 px-2.5 rounded border border-slate-300 text-xs font-mono text-slate-900"
                        />
                        <input
                          type="text"
                          value={cloudAbmServerId}
                          onChange={(e) => setCloudAbmServerId(e.target.value)}
                          placeholder="ABM MDM Server ID"
                          className="h-8 px-2.5 rounded border border-slate-300 text-xs font-mono text-slate-900"
                        />
                        <button
                          type="button"
                          disabled={isDeploying}
                          onClick={() => void handleDeployChannel('apple_abm_assign')}
                          className="h-8 px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-900 cursor-pointer"
                        >
                          Assign in Apple ABM
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {deployView === 'mobileconfig' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        triggerTextDownload(
                          `${selectedRecord.activationCode}.mobileconfig`,
                          selectedRecord.appleMobileConfigXml,
                          'application/x-apple-aspen-config'
                        );
                        void handleDeployChannel('mobileconfig_download');
                      }}
                      className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download .mobileconfig (MDM + APN)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerTextDownload(`${selectedRecord.activationCode}_stagenow.xml`, selectedRecord.stageNowXml, 'application/xml')
                      }
                      className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download StageNow XML</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] max-h-56 overflow-auto whitespace-pre-wrap break-words">
                    {selectedRecord.appleMobileConfigXml}
                  </pre>
                </div>
              )}

              {/* Deployment History for Selected Code */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Deployment History ({selectedRecord.deployments.length})</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {selectedRecord.usedCount} / {selectedRecord.maxUses} Redeemed
                  </span>
                </div>
                {selectedRecord.deployments.length === 0 ? (
                  <p className="text-[11px] text-slate-500">Not deployed yet. Select a channel above to deploy this code.</p>
                ) : (
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {selectedRecord.deployments.map((dep) => (
                      <div
                        key={dep.id}
                        className="px-2.5 py-1.5 rounded border border-slate-200 bg-slate-50 text-[11px] flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-800 truncate">{dep.summary}</span>
                        <span className="font-mono text-slate-500 shrink-0">
                          {new Date(dep.deployedAtIso).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
