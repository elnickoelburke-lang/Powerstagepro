/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  KeyRound,
  Layers,
  Lock,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Send,
  Shield,
  Smartphone,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { OEMProfile } from '../../types';
import { useFirebaseAuth } from '../../contexts/FirebaseAuthContext';
import {
  saveAmapiEnterprise,
  subscribeAmapiEnterprises,
  type AmapiEnterpriseRecord,
  type SyncedAmapiPolicyTemplate,
} from '../../services/firestoreSyncService';
import { QrCodeGenerator } from '../QrCodeGenerator';
import {
  AMAPI_SUPER_POLICY_PRESETS,
  buildAndroidKotlinDpcSnippet,
  callSdkGateway,
  sha256HexToBase64UrlClient,
  type AmapiDeviceItem,
  type AmapiEnrollmentTokenItem,
  type AmapiPrepareDpcResponse,
  type HydratedDeviceContext,
} from './sdkCatalog';
import { parseGoogleCloudApiError } from '../../utils/googleZeroTouchApi';

interface GoogleAndroidSdkPaneProps {
  selectedProfile: OEMProfile;
  deviceCtx: HydratedDeviceContext;
  googleBearerToken: string | null;
  onRequestGoogleScopes: () => Promise<string | null>;
  onAuditCompleted?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', message: string, command?: string) => void;
}

type AndroidWorkbenchMode = 'onboarding' | 'policies' | 'tokens' | 'devices' | 'custom_dpc' | 'zte';
type RightInspectorView = 'response' | 'qr' | 'manifest' | 'kotlin';

interface AmapiPubsubEventItem {
  id: string;
  receivedAtIso: string;
  notificationType: string;
  enterpriseName: string;
  deviceName: string;
  subscription?: string;
  payload: unknown;
}

function triggerJsonDownload(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const GoogleAndroidSdkPane: React.FC<GoogleAndroidSdkPaneProps> = ({
  selectedProfile,
  deviceCtx,
  googleBearerToken,
  onRequestGoogleScopes,
  onAuditCompleted,
  onLogTelemetry,
}) => {
  const { user, activeTeamEmails, orgGovernance, canWriteFleet, canAuthorBlueprints } = useFirebaseAuth();

  const [mode, setMode] = useState<AndroidWorkbenchMode>('onboarding');
  const [savedEnterprises, setSavedEnterprises] = useState<AmapiEnterpriseRecord[]>([]);
  const [selectedEnterpriseDocId, setSelectedEnterpriseDocId] = useState<string>('');

  // Shared Enterprise / Project fields
  const [projectId, setProjectId] = useState<string>('');
  const [enterpriseId, setEnterpriseId] = useState<string>('enterprises/LC00000001');
  const [enterpriseDisplayName, setEnterpriseDisplayName] = useState<string>('PowerStage Enterprise Fleet');

  // 1. Onboarding Wizard state
  const [signupUrl, setSignupUrl] = useState<string>('');
  const [signupUrlName, setSignupUrlName] = useState<string>('');
  const [enterpriseToken, setEnterpriseToken] = useState<string>('');

  // 2. Super Policy Composer state
  const [policyId, setPolicyId] = useState<string>('fleet_fully_managed');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('FULLY_MANAGED');
  const [policyJsonText, setPolicyJsonText] = useState<string>(() =>
    JSON.stringify(AMAPI_SUPER_POLICY_PRESETS[0].policyJson, null, 2)
  );
  const [livePolicies, setLivePolicies] = useState<Array<{ name: string; version?: string; [key: string]: unknown }>>([]);

  // 3. Live afw#setup Token Minter & Ledger state
  const [tokenPolicyName, setTokenPolicyName] = useState<string>('fleet_fully_managed');
  const [tokenDurationSeconds, setTokenDurationSeconds] = useState<number>(3600);
  const [tokenOneTimeOnly, setTokenOneTimeOnly] = useState<boolean>(false);
  const [tokenAllowPersonal, setTokenAllowPersonal] = useState<
    'PERSONAL_USAGE_ALLOWED' | 'PERSONAL_USAGE_DISALLOWED' | 'PERSONAL_USAGE_DISALLOWED_USERLESS'
  >('PERSONAL_USAGE_ALLOWED');
  const [tokenAdditionalData, setTokenAdditionalData] = useState<string>('');
  const [liveTokens, setLiveTokens] = useState<AmapiEnrollmentTokenItem[]>([]);
  const [selectedTokenQr, setSelectedTokenQr] = useState<AmapiEnrollmentTokenItem | null>(null);

  // 4. Enrolled Fleet Supervision state
  const [liveDevices, setLiveDevices] = useState<AmapiDeviceItem[]>([]);
  const [deviceSearch, setDeviceSearch] = useState<string>('');
  const [selectedDeviceName, setSelectedDeviceName] = useState<string>('');
  const [swapPolicyId, setSwapPolicyId] = useState<string>('fleet_fully_managed');
  const [disabledReason, setDisabledReason] = useState<string>('Suspended from PowerStage Super Console');
  const [commandType, setCommandType] = useState<
    'LOCK' | 'REBOOT' | 'RESET_PASSWORD' | 'START_LOST_MODE' | 'STOP_LOST_MODE' | 'RELINQUISH_OWNERSHIP' | 'WIPE'
  >('LOCK');
  const [newPassword, setNewPassword] = useState<string>('');
  const [lostModeMessage, setLostModeMessage] = useState<string>('Corporate device locked. Contact IT Security.');
  const [lostModePhone, setLostModePhone] = useState<string>('');
  const [confirmWipe, setConfirmWipe] = useState<boolean>(false);

  // 5. Custom afw# DPC Prep state
  const [customTag, setCustomTag] = useState<string>('myfleet');
  const [dpcPackageName, setDpcPackageName] = useState<string>('com.enterprise.customdpc');
  const [dpcReceiverClass, setDpcReceiverClass] = useState<string>('.DeviceAdminReceiver');
  const [dpcDownloadUrl, setDpcDownloadUrl] = useState<string>('https://mdm.enterprise.local/apk/myfleet-dpc-release.apk');
  const [dpcCertHex, setDpcCertHex] = useState<string>('');
  const [dpcEnrollmentServerUrl, setDpcEnrollmentServerUrl] = useState<string>('https://mdm.enterprise.local/enroll');
  const [dpcWifiSsid, setDpcWifiSsid] = useState<string>('');
  const [dpcPrepResult, setDpcPrepResult] = useState<AmapiPrepareDpcResponse | null>(null);

  // 6. Zero-Touch ZTE state
  const [partnerId, setPartnerId] = useState<string>('');
  const [customerId, setCustomerId] = useState<string>('');
  const [imei, setImei] = useState<string>(deviceCtx.imei || '');
  const [serialNumber, setSerialNumber] = useState<string>(deviceCtx.serial || '');
  const [manufacturer, setManufacturer] = useState<string>(deviceCtx.manufacturer || 'Google');
  const [zteBatchCsvText, setZteBatchCsvText] = useState<string>('');

  // Shared Inspector & UI feedback
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [responseMeta, setResponseMeta] = useState<{ status: number; ok: boolean; durationMs: number } | null>(null);
  const [responseJson, setResponseJson] = useState<string>('');
  const [rightView, setRightView] = useState<RightInspectorView>('response');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  // Live AMAPI Cloud Pub/Sub SSE Feed state
  const [pubsubEvents, setPubsubEvents] = useState<AmapiPubsubEventItem[]>([]);
  const [isSseLive, setIsSseLive] = useState<boolean>(false);
  const [isSendingTestPush, setIsSendingTestPush] = useState<boolean>(false);
  const [pubsubStatusMsg, setPubsubStatusMsg] = useState<string | null>(null);

  const callbackUrlPreview = useMemo(() => {
    if (typeof window === 'undefined') return 'https://localhost:3000/api/sdk/android/emm/signup-callback';
    return `${window.location.origin}/api/sdk/android/emm/signup-callback`;
  }, []);

  const pubsubWebhookUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://localhost:3000/api/sdk/android/emm/pubsub';
    return `${window.location.origin}/api/sdk/android/emm/pubsub`;
  }, []);

  // Subscribe to Firestore saved AMAPI enterprises
  useEffect(() => {
    if (!user?.uid) {
      setSavedEnterprises([]);
      return;
    }
    const unsub = subscribeAmapiEnterprises(
      user.uid,
      (items) => {
        setSavedEnterprises(items);
        if (items.length > 0 && !selectedEnterpriseDocId) {
          const first = items[0];
          setSelectedEnterpriseDocId(first.id);
          setEnterpriseId(first.enterpriseName);
          setEnterpriseDisplayName(first.displayName);
          if (first.projectId) setProjectId(first.projectId);
          if (first.primaryPolicyId) {
            setPolicyId(first.primaryPolicyId);
            setTokenPolicyName(first.primaryPolicyId);
            setSwapPolicyId(first.primaryPolicyId);
          }
          if (first.customDpcTag) setCustomTag(first.customDpcTag);
          if (first.customDpcPackage) setDpcPackageName(first.customDpcPackage);
        }
      },
      orgGovernance.sharedWorkspaceEnabled ? user.email : null
    );
    return () => unsub();
  }, [user?.uid, user?.email, orgGovernance.sharedWorkspaceEnabled, selectedEnterpriseDocId]);

  // Listen for postMessage from Google Admin Signup callback tab
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'POWERSTAGE_AMAPI_ENTERPRISE_TOKEN' && typeof event.data.enterpriseToken === 'string') {
        setEnterpriseToken(event.data.enterpriseToken);
        setBanner({
          ok: true,
          message: 'Received enterpriseToken from Google Enterprise Signup callback. Click Bind Enterprise to complete.',
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const fetchPubsubEvents = useCallback(async () => {
    try {
      const resp = await callSdkGateway<{ ok?: boolean; events?: AmapiPubsubEventItem[] }>(
        '/api/sdk/android/emm/events',
        { method: 'GET' }
      );
      if (resp.ok && Array.isArray(resp.data?.events)) {
        setPubsubEvents(resp.data.events);
      }
    } catch {
      // ignore initial poll errors when offline
    }
  }, []);

  useEffect(() => {
    void fetchPubsubEvents();
  }, [fetchPubsubEvents]);

  useEffect(() => {
    if (!isSseLive || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/sdk/android/emm/events?stream=1');

    const handleSnapshot = (evt: MessageEvent) => {
      try {
        const list = JSON.parse(evt.data);
        if (Array.isArray(list)) {
          setPubsubEvents(list);
          setPubsubStatusMsg('Connected to live SSE telemetry stream.');
        }
      } catch {}
    };

    const handleAmapiEvent = (evt: MessageEvent) => {
      try {
        const item = JSON.parse(evt.data) as AmapiPubsubEventItem;
        if (item?.id) {
          setPubsubEvents((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 80));
          onLogTelemetry?.(
            'info',
            `AMAPI Pub/Sub ${item.notificationType}: ${item.deviceName || item.enterpriseName}`
          );
        }
      } catch {}
    };

    es.addEventListener('snapshot', handleSnapshot as EventListener);
    es.addEventListener('amapi_event', handleAmapiEvent as EventListener);
    es.onerror = () => {
      setPubsubStatusMsg('SSE connection interrupted — retrying automatically.');
    };

    return () => {
      es.close();
    };
  }, [isSseLive, onLogTelemetry]);

  const handleDispatchTestPubsub = async () => {
    setIsSendingTestPush(true);
    setPubsubStatusMsg(null);
    try {
      const resp = await fetch('/api/sdk/android/emm/pubsub', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notificationType: 'ENROLLMENT_STATUS_REPORT',
          enterpriseName: enterpriseId,
          deviceName: `${enterpriseId}/devices/${(deviceCtx.serial || 'DEMO-SERIAL').replace(/[^a-zA-Z0-9_-]/g, '')}`,
          payload: {
            source: 'PowerStage Console Webhook Verifier',
            appliedState: 'ACTIVE',
            policyCompliant: true,
            serialNumber: deviceCtx.serial || 'DEMO-SERIAL',
          },
        }),
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.event) {
        if (!isSseLive) {
          setPubsubEvents((prev) => [data.event, ...prev.filter((p) => p.id !== data.event.id)].slice(0, 80));
        }
        setPubsubStatusMsg(`Webhook accepted event (${data.event.notificationType}).`);
      } else {
        setPubsubStatusMsg(data?.error || `Webhook returned HTTP ${resp.status}.`);
      }
    } catch (err: any) {
      setPubsubStatusMsg(err?.message || 'Webhook dispatch failed.');
    } finally {
      setIsSendingTestPush(false);
    }
  };

  const selectedEnterpriseRecord = useMemo(
    () =>
      savedEnterprises.find((e) => e.id === selectedEnterpriseDocId) ||
      savedEnterprises.find((e) => e.enterpriseName === enterpriseId) ||
      null,
    [savedEnterprises, selectedEnterpriseDocId, enterpriseId]
  );

  const handleSelectSavedEnterprise = (docId: string) => {
    setSelectedEnterpriseDocId(docId);
    const found = savedEnterprises.find((e) => e.id === docId);
    if (!found) return;
    setEnterpriseId(found.enterpriseName);
    setEnterpriseDisplayName(found.displayName);
    if (found.projectId) setProjectId(found.projectId);
    if (found.primaryPolicyId) {
      setPolicyId(found.primaryPolicyId);
      setTokenPolicyName(found.primaryPolicyId);
      setSwapPolicyId(found.primaryPolicyId);
    }
    if (found.policies.length > 0) {
      setPolicyJsonText(JSON.stringify(found.policies[0].policyJson, null, 2));
    }
    if (found.customDpcTag) setCustomTag(found.customDpcTag);
    if (found.customDpcPackage) setDpcPackageName(found.customDpcPackage);
  };

  const persistEnterpriseToCloud = useCallback(
    async (overrides?: Partial<AmapiEnterpriseRecord>) => {
      if (!user?.uid || !canWriteFleet) return;
      const targetEnterprise = (overrides?.enterpriseName || enterpriseId).trim();
      if (!/^enterprises\/[a-zA-Z0-9_-]{3,80}$/.test(targetEnterprise)) return;

      const existing = savedEnterprises.find((e) => e.enterpriseName === targetEnterprise);
      const record: AmapiEnterpriseRecord = {
        id: overrides?.id || existing?.id || targetEnterprise.replace('enterprises/', 'amapi_'),
        enterpriseName: targetEnterprise,
        displayName: (overrides?.displayName || existing?.displayName || enterpriseDisplayName || targetEnterprise).trim(),
        projectId: (overrides?.projectId || existing?.projectId || projectId || 'powerstage-emm').trim(),
        primaryPolicyId: (overrides?.primaryPolicyId || existing?.primaryPolicyId || policyId || 'default').trim(),
        policies: overrides?.policies || existing?.policies || [],
        customDpcTag: overrides?.customDpcTag ?? existing?.customDpcTag ?? customTag,
        customDpcPackage: overrides?.customDpcPackage ?? existing?.customDpcPackage ?? dpcPackageName,
        sharedWithEmails: orgGovernance.sharedWorkspaceEnabled ? activeTeamEmails : undefined,
      };
      const savedId = await saveAmapiEnterprise(user.uid, record);
      if (savedId) setSelectedEnterpriseDocId(savedId);
    },
    [
      user?.uid,
      canWriteFleet,
      enterpriseId,
      enterpriseDisplayName,
      projectId,
      policyId,
      customTag,
      dpcPackageName,
      savedEnterprises,
      orgGovernance.sharedWorkspaceEnabled,
      activeTeamEmails,
    ]
  );

  const runSdk = async (
    route: string,
    body: Record<string, unknown>,
    label: string,
    onSuccess?: (data: any) => void | Promise<void>
  ) => {
    setIsRunning(true);
    setBanner(null);
    try {
      const res = await callSdkGateway(route, { method: 'POST', body, googleBearerToken });
      setResponseMeta({ status: res.status, ok: res.ok, durationMs: res.durationMs });
      setResponseJson(JSON.stringify(res.data, null, 2));
      onAuditCompleted?.();
      onLogTelemetry?.(res.ok ? 'success' : 'warn', `Android ${label} -> HTTP ${res.status} (${res.durationMs}ms)`);
      if (!res.ok) {
        setBanner({ ok: false, message: res.data?.error || `${label} failed (HTTP ${res.status}).` });
        setRightView('response');
      } else if (onSuccess) {
        await onSuccess(res.data);
      }
    } catch (err: any) {
      setResponseMeta({ status: 500, ok: false, durationMs: 0 });
      setResponseJson(JSON.stringify({ ok: false, error: err?.message || 'Request failed' }, null, 2));
      setBanner({ ok: false, message: err?.message || 'Request failed.' });
      setRightView('response');
    } finally {
      setIsRunning(false);
    }
  };

  // Visual policy toggle helpers synchronized with policyJsonText
  const parsedPolicyObj = useMemo<Record<string, unknown>>(() => {
    try {
      const parsed = JSON.parse(policyJsonText);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }, [policyJsonText]);

  const togglePolicyBool = (field: string) => {
    const next = { ...parsedPolicyObj, [field]: !Boolean(parsedPolicyObj[field]) };
    setPolicyJsonText(JSON.stringify(next, null, 2));
  };

  const applyPolicyPreset = (presetId: string) => {
    const preset = AMAPI_SUPER_POLICY_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setPolicyId(preset.policyId);
    setPolicyJsonText(JSON.stringify(preset.policyJson, null, 2));
  };

  const handleGenerateSignupUrl = () => {
    void runSdk(
      '/api/sdk/android/emm',
      {
        action: 'create_signup_url',
        projectId: projectId.trim(),
        callbackUrl: callbackUrlPreview,
      },
      'Create AMAPI Signup URL',
      (resp) => {
        if (resp?.data?.url) {
          setSignupUrl(String(resp.data.url));
          setSignupUrlName(String(resp.data.name || ''));
          setBanner({
            ok: true,
            message: 'Google Enterprise signup URL ready. Click Open Google Signup Portal to bind your domain/org.',
          });
        }
      }
    );
  };

  const handleBindEnterprise = () => {
    void runSdk(
      '/api/sdk/android/emm',
      {
        action: 'create_enterprise',
        projectId: projectId.trim(),
        signupUrlName: signupUrlName.trim(),
        enterpriseToken: enterpriseToken.trim(),
        enterpriseDisplayName: enterpriseDisplayName.trim(),
      },
      'Create Enterprise',
      async (resp) => {
        const createdName = resp?.data?.name;
        if (typeof createdName === 'string' && createdName.startsWith('enterprises/')) {
          setEnterpriseId(createdName);
          await persistEnterpriseToCloud({
            enterpriseName: createdName,
            displayName: resp?.data?.enterpriseDisplayName || enterpriseDisplayName,
            projectId: projectId.trim() || 'powerstage-emm',
          });
          setBanner({ ok: true, message: `Bound & synced live Enterprise: ${createdName}` });
        }
      }
    );
  };

  const handlePushPolicyLive = () => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(policyJsonText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Policy must be a JSON object.');
      }
    } catch (err: any) {
      setBanner({ ok: false, message: `Invalid Policy JSON: ${err?.message || 'Syntax error'}` });
      return;
    }

    const cleanPolicyId = policyId.trim() || 'default';
    void runSdk(
      '/api/sdk/android/emm',
      {
        action: 'patch_policy',
        enterpriseId,
        policyName: cleanPolicyId,
        policyJson: parsed,
      },
      `Patch Policy ${cleanPolicyId}`,
      async () => {
        setTokenPolicyName(cleanPolicyId);
        setSwapPolicyId(cleanPolicyId);
        const existingPolicies = selectedEnterpriseRecord?.policies || [];
        const tpl: SyncedAmapiPolicyTemplate = {
          policyId: cleanPolicyId,
          label:
            AMAPI_SUPER_POLICY_PRESETS.find((p) => p.policyId === cleanPolicyId)?.label || cleanPolicyId,
          mode: selectedPresetId,
          policyJson: parsed,
          updatedAtIso: new Date().toISOString(),
        };
        const nextPolicies = [tpl, ...existingPolicies.filter((p) => p.policyId !== cleanPolicyId)];
        await persistEnterpriseToCloud({
          primaryPolicyId: cleanPolicyId,
          policies: nextPolicies,
        });
        setBanner({ ok: true, message: `Policy "${cleanPolicyId}" pushed live to AMAPI and saved in Firestore.` });
      }
    );
  };

  const handleMintToken = () => {
    void runSdk(
      '/api/sdk/android/emm',
      {
        action: 'create_enrollment_token',
        enterpriseId,
        policyName: tokenPolicyName.trim() || undefined,
        durationSeconds: tokenDurationSeconds,
        oneTimeOnly: tokenOneTimeOnly,
        allowPersonalUsage: tokenAllowPersonal,
        additionalData: tokenAdditionalData.trim() || undefined,
      },
      'Mint afw#setup Token',
      (resp) => {
        const tok = resp?.data as AmapiEnrollmentTokenItem | undefined;
        if (tok?.value) {
          setLiveTokens((prev) => [tok, ...prev.filter((t) => t.name !== tok.name)]);
          setSelectedTokenQr(tok);
          setRightView('qr');
          setBanner({ ok: true, message: `Minted live afw#setup token: ${tok.value}` });
        }
      }
    );
  };

  const handleListTokens = () => {
    void runSdk(
      '/api/sdk/android/emm',
      { action: 'list_enrollment_tokens', enterpriseId },
      'List Enrollment Tokens',
      (resp) => {
        const list = Array.isArray(resp?.data?.enrollmentTokens) ? (resp.data.enrollmentTokens as AmapiEnrollmentTokenItem[]) : [];
        setLiveTokens(list);
        if (list[0]) setSelectedTokenQr(list[0]);
      }
    );
  };

  const handleRevokeToken = (tokenName: string) => {
    void runSdk(
      '/api/sdk/android/emm',
      { action: 'delete_enrollment_token', enterpriseId, tokenName },
      'Revoke Enrollment Token',
      () => {
        setLiveTokens((prev) => prev.filter((t) => t.name !== tokenName));
        if (selectedTokenQr?.name === tokenName) setSelectedTokenQr(null);
        setBanner({ ok: true, message: `Revoked enrollment token ${tokenName.split('/').pop()}.` });
      }
    );
  };

  const handleListDevices = () => {
    void runSdk(
      '/api/sdk/android/emm',
      { action: 'list_devices', enterpriseId },
      'List Enrolled Devices',
      (resp) => {
        const devs = Array.isArray(resp?.data?.devices) ? (resp.data.devices as AmapiDeviceItem[]) : [];
        setLiveDevices(devs);
        if (devs[0] && !selectedDeviceName) {
          setSelectedDeviceName(devs[0].name);
        }
      }
    );
  };

  const handlePrepareCustomDpc = () => {
    void runSdk(
      '/api/sdk/android/afw/prepare-dpc',
      {
        customTag: customTag.trim(),
        packageName: dpcPackageName.trim(),
        adminReceiverClass: dpcReceiverClass.trim(),
        downloadUrl: dpcDownloadUrl.trim(),
        sha256CertFingerprintHex: dpcCertHex.trim(),
        enrollmentServerUrl: dpcEnrollmentServerUrl.trim(),
        wifiSsid: dpcWifiSsid.trim(),
      },
      'Prepare Custom afw# DPC',
      (resp) => {
        const parsed = resp as AmapiPrepareDpcResponse;
        setDpcPrepResult(parsed);
        setRightView('manifest');
        setBanner({
          ok: true,
          message: `Prepared ${parsed.afwCode} manifest, Base64URL checksum, and Play DPC registration dossier.`,
        });
      }
    );
  };

  const filteredDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    if (!q) return liveDevices;
    return liveDevices.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.hardwareInfo?.model || '').toLowerCase().includes(q) ||
        (d.hardwareInfo?.serialNumber || '').toLowerCase().includes(q) ||
        (d.networkInfo?.imei || '').toLowerCase().includes(q) ||
        (d.policyName || '').toLowerCase().includes(q)
    );
  }, [liveDevices, deviceSearch]);

  const selectedDevice = useMemo(
    () => liveDevices.find((d) => d.name === selectedDeviceName) || filteredDevices[0] || null,
    [liveDevices, selectedDeviceName, filteredDevices]
  );

  const clientCalculatedChecksum = useMemo(() => sha256HexToBase64UrlClient(dpcCertHex), [dpcCertHex]);

  const activeQrPayload = useMemo<string | Record<string, unknown>>(() => {
    if (mode === 'custom_dpc' && dpcPrepResult?.sixTapQrPayload) {
      return dpcPrepResult.sixTapQrPayload;
    }
    if (selectedTokenQr?.qrCode) {
      try {
        return JSON.parse(selectedTokenQr.qrCode) as Record<string, unknown>;
      } catch {
        return selectedTokenQr.qrCode;
      }
    }
    if (selectedTokenQr?.value) {
      return {
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
          'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
          'https://play.google.com/managed/downloadManagingApp?identifier=setup',
        'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM':
          'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg',
        'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
          'com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN': selectedTokenQr.value,
        },
      };
    }
    return {
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME':
        'com.google.android.apps.work.clouddpc/.receivers.CloudDeviceAdminReceiver',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION':
        'https://play.google.com/managed/downloadManagingApp?identifier=setup',
      'android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM':
        'I5YvS0O5hXY46mb01BlRjq4oJJGs2kuUcHvVkAPEXlg',
      'android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE': {
        'com.google.android.apps.work.clouddpc.EXTRA_ENROLLMENT_TOKEN': 'MINT_TOKEN_FIRST',
      },
    };
  }, [mode, dpcPrepResult, selectedTokenQr]);

  const kotlinSnippet = buildAndroidKotlinDpcSnippet(selectedProfile, {
    ...deviceCtx,
    imei: imei || deviceCtx.imei,
    serial: serialNumber || deviceCtx.serial,
  });

  const handleCopy = async (text: string, id = 'copy') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {}
  };

  return (
    <div className="space-y-4">
      {/* Header Bar + Active Enterprise Context */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Smartphone className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Google Android Super Enrollment Management &amp; AMAPI Console
              </h3>
              <span
                className={`px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${
                  googleBearerToken
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                }`}
              >
                {googleBearerToken ? 'GOOGLE OAUTH READY' : 'SIGN IN REQUIRED'}
              </span>
              {user && (
                <span className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-slate-100 text-slate-700 border border-slate-200 tabular-nums">
                  {savedEnterprises.length} Cloud Enterprises
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              End-to-end Android Management API v1 onboarding, policy authoring, live <span className="font-mono">afw#setup</span> token minting, fleet supervision, custom <span className="font-mono">afw#</span> DPC prep, and Zero-Touch ZTE.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {savedEnterprises.length > 0 && (
              <select
                value={selectedEnterpriseDocId}
                onChange={(e) => handleSelectSavedEnterprise(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 max-w-[230px]"
                title="Saved Cloud Enterprises"
              >
                {savedEnterprises.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.displayName} ({ent.enterpriseName.replace('enterprises/', '')})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void onRequestGoogleScopes()}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
            >
              {googleBearerToken ? 'Refresh OAuth' : 'Authorize Android Scopes'}
            </button>
          </div>
        </div>

        {/* Single-Row Sub-Mode Switcher */}
        <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-slate-200">
          {(
            [
              { id: 'onboarding', label: 'Enterprise Onboarding', icon: Building2 },
              { id: 'policies', label: 'Super Policy Composer', icon: Layers },
              { id: 'tokens', label: 'Live afw#setup Tokens', icon: KeyRound },
              { id: 'devices', label: 'Fleet Supervision', icon: Shield },
              { id: 'custom_dpc', label: 'Custom afw# DPC Prep', icon: Wrench },
              { id: 'zte', label: 'Zero-Touch ZTE', icon: Terminal },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  mode === item.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {banner && (() => {
        const parsedErr = !banner.ok
          ? parseGoogleCloudApiError(banner.message, responseMeta?.status, user?.email)
          : null;
        return (
          <div
            className={`px-4 py-3 rounded-lg border text-xs flex items-start justify-between gap-2.5 min-w-0 overflow-hidden ${
              banner.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="font-semibold break-words">
                {parsedErr ? parsedErr.title : banner.message}
              </div>
              {parsedErr && (
                <p className="leading-relaxed break-words">{parsedErr.summary}</p>
              )}
              {parsedErr?.activationUrl && (
                <div className="pt-0.5 flex flex-wrap items-center gap-2">
                  <a
                    href={parsedErr.activationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-md bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Enable API in Cloud Console</span>
                  </a>
                  {parsedErr.projectId && (
                    <span className="text-[11px] font-mono text-rose-700">
                      Project: {parsedErr.projectId}
                    </span>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[11px] font-semibold underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        );
      })()}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-w-0">
        {/* Left Workbench Column */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-4 space-y-3.5 min-w-0">
          {/* Active Context Header inside form */}
          {mode !== 'zte' && mode !== 'custom_dpc' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-3 border-b border-slate-200">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">GCP Project ID</label>
                <input
                  type="text"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="fleet-emm-project"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Enterprise Resource Name</label>
                <input
                  type="text"
                  value={enterpriseId}
                  onChange={(e) => setEnterpriseId(e.target.value)}
                  placeholder="enterprises/LC00000001"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
              </div>
            </div>
          )}

          {/* MODE 1: ENTERPRISE ONBOARDING WIZARD */}
          {mode === 'onboarding' && (
            <div className="space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">1. Google Android Enterprise Signup &amp; Binding</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Generate an official Google AMAPI signup URL, complete Enterprise consent, and persist the bound Enterprise in Firestore.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-[11px] font-medium text-slate-600">
                  OAuth Redirect Callback: <span className="font-mono text-slate-800 break-all">{callbackUrlPreview}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={handleGenerateSignupUrl}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Generate Signup URL</span>
                  </button>
                  {signupUrl && (
                    <a
                      href={signupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Google Signup Portal</span>
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() =>
                      void runSdk('/api/sdk/android/emm', { action: 'list_enterprises', projectId }, 'List Enterprises')
                    }
                    className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    List GCP Enterprises
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Signup URL Resource (`signupUrls/...`)</label>
                  <input
                    type="text"
                    value={signupUrlName}
                    onChange={(e) => setSignupUrlName(e.target.value)}
                    placeholder="signupUrls/C9f..."
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Enterprise Display Name</label>
                  <input
                    type="text"
                    value={enterpriseDisplayName}
                    onChange={(e) => setEnterpriseDisplayName(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Returned Enterprise Token (auto-filled by callback or paste manually)
                  </label>
                  <input
                    type="text"
                    value={enterpriseToken}
                    onChange={(e) => setEnterpriseToken(e.target.value)}
                    placeholder="enterpriseToken returned after Google Admin signup"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning || !signupUrlName.trim() || !enterpriseToken.trim()}
                  onClick={handleBindEnterprise}
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  Bind Enterprise (`enterprises.create`)
                </button>
                <button
                  type="button"
                  disabled={!user?.uid || !canWriteFleet}
                  onClick={() => {
                    void persistEnterpriseToCloud().then(() => {
                      setBanner({ ok: true, message: `Saved ${enterpriseId} to Firestore team workspace.` });
                    });
                  }}
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Save Enterprise ID to Firestore
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runSdk('/api/sdk/android/emm', { action: 'get_enterprise', enterpriseId }, 'Inspect Enterprise')
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Verify Live Binding
                </button>
              </div>
            </div>
          )}

          {/* MODE 2: SUPER POLICY COMPOSER */}
          {mode === 'policies' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">2. Super Policy Composer &amp; Firestore Templates</h4>
                  <p className="text-[11px] text-slate-500">
                    Load presets, toggle device restrictions visually, edit JSON directly, and push live to AMAPI.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runSdk('/api/sdk/android/emm', { action: 'list_policies', enterpriseId }, 'List Policies', (resp) => {
                      const list = Array.isArray(resp?.data?.policies) ? resp.data.policies : [];
                      setLivePolicies(list);
                    })
                  }
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Load Live Policies
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Preset Mode</label>
                  <select
                    value={selectedPresetId}
                    onChange={(e) => applyPolicyPreset(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    {AMAPI_SUPER_POLICY_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} ({p.mode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Policy ID</label>
                  <input
                    type="text"
                    value={policyId}
                    onChange={(e) => setPolicyId(e.target.value)}
                    placeholder="fleet_fully_managed"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              {/* Saved & Live Quick Policy Pills */}
              {(selectedEnterpriseRecord?.policies.length || livePolicies.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Saved/Live:</span>
                  {selectedEnterpriseRecord?.policies.map((p) => (
                    <button
                      key={`fs-${p.policyId}`}
                      type="button"
                      onClick={() => {
                        setPolicyId(p.policyId);
                        setPolicyJsonText(JSON.stringify(p.policyJson, null, 2));
                      }}
                      className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono text-slate-800 cursor-pointer"
                    >
                      {p.policyId}
                    </button>
                  ))}
                  {livePolicies.map((lp) => {
                    const shortId = String(lp.name || '').split('/').pop() || 'policy';
                    return (
                      <button
                        key={`live-${lp.name}`}
                        type="button"
                        onClick={() => {
                          setPolicyId(shortId);
                          const { name: _n, version: _v, ...rest } = lp;
                          setPolicyJsonText(JSON.stringify(rest, null, 2));
                        }}
                        className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-mono text-blue-800 cursor-pointer"
                      >
                        live:{shortId}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Quick Boolean Restriction Switches */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                {[
                  { key: 'cameraDisabled', label: 'Disable Camera' },
                  { key: 'screenCaptureDisabled', label: 'Block Screenshot' },
                  { key: 'usbFileTransferDisabled', label: 'Block USB Transfer' },
                  { key: 'factoryResetDisabled', label: 'Block Factory Reset' },
                  { key: 'safeBootDisabled', label: 'Block Safe Boot' },
                  { key: 'debuggingFeaturesAllowed', label: 'Allow ADB Debug' },
                ].map((toggle) => (
                  <label key={toggle.key} className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(parsedPolicyObj[toggle.key])}
                      onChange={() => togglePolicyBool(toggle.key)}
                      className="rounded border-slate-300"
                    />
                    <span>{toggle.label}</span>
                  </label>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">AMAPI Policy JSON</label>
                <textarea
                  value={policyJsonText}
                  onChange={(e) => setPolicyJsonText(e.target.value)}
                  rows={8}
                  className="w-full p-2.5 rounded-lg border border-slate-300 font-mono text-[11px] text-slate-900 leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isRunning || !canAuthorBlueprints}
                  onClick={handlePushPolicyLive}
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Push Policy Live (`policies.patch`)</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning || !policyId.trim()}
                  onClick={() =>
                    void runSdk(
                      '/api/sdk/android/emm',
                      { action: 'delete_policy', enterpriseId, policyName: policyId.trim() },
                      `Delete Policy ${policyId.trim()}`
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Policy</span>
                </button>
              </div>
            </div>
          )}

          {/* MODE 3: LIVE afw#setup TOKEN MINTER & LEDGER */}
          {mode === 'tokens' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">3. Live `afw#setup` Enrollment Token Minter</h4>
                  <p className="text-[11px] text-slate-500">
                    Mint Google-signed enrollment tokens for <span className="font-mono">afw#setup</span> OOBE entry or 6-Tap QR staging.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={handleListTokens}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  List Active Tokens
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Attached Policy ID</label>
                  <input
                    type="text"
                    value={tokenPolicyName}
                    onChange={(e) => setTokenPolicyName(e.target.value)}
                    placeholder="fleet_fully_managed"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Validity TTL</label>
                  <select
                    value={tokenDurationSeconds}
                    onChange={(e) => setTokenDurationSeconds(Number(e.target.value))}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  >
                    <option value={3600}>1 Hour (3600s)</option>
                    <option value={86400}>24 Hours</option>
                    <option value={259200}>3 Days</option>
                    <option value={604800}>7 Days</option>
                    <option value={2592000}>30 Days</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Personal Usage Policy</label>
                  <select
                    value={tokenAllowPersonal}
                    onChange={(e) => setTokenAllowPersonal(e.target.value as any)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    <option value="PERSONAL_USAGE_ALLOWED">PERSONAL_USAGE_ALLOWED</option>
                    <option value="PERSONAL_USAGE_DISALLOWED">PERSONAL_USAGE_DISALLOWED</option>
                    <option value="PERSONAL_USAGE_DISALLOWED_USERLESS">DISALLOWED_USERLESS (Dedicated)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Additional Data (opt.)</label>
                  <input
                    type="text"
                    value={tokenAdditionalData}
                    onChange={(e) => setTokenAdditionalData(e.target.value)}
                    placeholder="SITE=SYD-01"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tokenOneTimeOnly}
                  onChange={(e) => setTokenOneTimeOnly(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Single-device use only (`oneTimeOnly: true`)</span>
              </label>

              <button
                type="button"
                disabled={isRunning || !canWriteFleet}
                onClick={handleMintToken}
                className="w-full h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Mint Live `afw#setup` Enrollment Token</span>
              </button>

              {/* Token Ledger */}
              <div className="border-t border-slate-200 pt-3 space-y-2">
                <div className="text-xs font-semibold text-slate-900">Active Token Ledger ({liveTokens.length})</div>
                {liveTokens.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Mint a token above or click List Active Tokens to inspect active Google AMAPI enrollment tokens.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-52 overflow-y-auto">
                    {liveTokens.map((tok) => (
                      <div
                        key={tok.name}
                        onClick={() => {
                          setSelectedTokenQr(tok);
                          setRightView('qr');
                        }}
                        className={`p-2.5 flex items-center justify-between gap-2 cursor-pointer ${
                          selectedTokenQr?.name === tok.name ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900 truncate">{tok.value}</span>
                            {tok.oneTimeOnly && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-mono">
                                1x
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            {tok.policyName ? tok.policyName.split('/').pop() : 'default'} ·{' '}
                            {tok.expirationTimestamp ? new Date(tok.expirationTimestamp).toLocaleString() : 'Active'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => void handleCopy(tok.value, tok.name)}
                            className="p-1.5 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                            title="Copy Token"
                          >
                            {copiedId === tok.name ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeToken(tok.name)}
                            className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 text-rose-700 cursor-pointer"
                            title="Revoke Token"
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
          )}

          {/* MODE 4: ENROLLED FLEET SUPERVISION */}
          {mode === 'devices' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">4. Enrolled Fleet Supervision &amp; Remote Actions</h4>
                  <p className="text-[11px] text-slate-500">
                    Inspect enrolled AMAPI devices, swap applied policies, suspend lost devices, or execute MDM commands.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={handleListDevices}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
                  <span>Refresh Fleet</span>
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deviceSearch}
                  onChange={(e) => setDeviceSearch(e.target.value)}
                  placeholder="Filter by model, serial, IMEI, or policy..."
                  className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-300 text-xs text-slate-900"
                />
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden max-h-48 overflow-y-auto">
                {filteredDevices.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500">
                    No enrolled devices loaded. Click Refresh Fleet or type a device resource path below.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                      <tr>
                        <th className="py-2 px-2.5 font-semibold">Hardware</th>
                        <th className="py-2 px-2.5 font-semibold">Serial / IMEI</th>
                        <th className="py-2 px-2.5 font-semibold">Policy</th>
                        <th className="py-2 px-2.5 font-semibold text-right">State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDevices.map((dev) => {
                        const isSel = selectedDevice?.name === dev.name;
                        return (
                          <tr
                            key={dev.name}
                            onClick={() => setSelectedDeviceName(dev.name)}
                            className={`cursor-pointer ${isSel ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                          >
                            <td className="py-2 px-2.5 font-medium text-slate-900">
                              {dev.hardwareInfo?.model || dev.name.split('/').pop()}
                            </td>
                            <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600">
                              {dev.hardwareInfo?.serialNumber || dev.networkInfo?.imei || '—'}
                            </td>
                            <td className="py-2 px-2.5 font-mono text-[11px] text-slate-600">
                              {(dev.appliedPolicyName || dev.policyName || 'default').split('/').pop()}
                            </td>
                            <td className="py-2 px-2.5 text-right">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                                  dev.state === 'ACTIVE'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {dev.state || 'ACTIVE'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Device Action Workbench */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Target Device Resource Path</label>
                  <input
                    type="text"
                    value={selectedDeviceName}
                    onChange={(e) => setSelectedDeviceName(e.target.value)}
                    placeholder="enterprises/LC00000001/devices/38c1..."
                    className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                  />
                </div>

                {/* Swap Policy & Suspend/Activate */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Swap Applied Policy</label>
                    <input
                      type="text"
                      value={swapPolicyId}
                      onChange={(e) => setSwapPolicyId(e.target.value)}
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-7 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={isRunning || !selectedDeviceName.trim()}
                      onClick={() =>
                        void runSdk(
                          '/api/sdk/android/emm',
                          { action: 'patch_device', enterpriseId, deviceName: selectedDeviceName.trim(), policyName: swapPolicyId.trim() },
                          'Swap Device Policy'
                        )
                      }
                      className="h-8 px-2.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Apply Policy
                    </button>
                    <button
                      type="button"
                      disabled={isRunning || !selectedDeviceName.trim()}
                      onClick={() =>
                        void runSdk(
                          '/api/sdk/android/emm',
                          {
                            action: 'patch_device',
                            enterpriseId,
                            deviceName: selectedDeviceName.trim(),
                            deviceState: 'DISABLED',
                            disabledReason,
                          },
                          'Disable Device'
                        )
                      }
                      className="h-8 px-2.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 cursor-pointer"
                    >
                      Suspend
                    </button>
                    <button
                      type="button"
                      disabled={isRunning || !selectedDeviceName.trim()}
                      onClick={() =>
                        void runSdk(
                          '/api/sdk/android/emm',
                          {
                            action: 'patch_device',
                            enterpriseId,
                            deviceName: selectedDeviceName.trim(),
                            deviceState: 'ACTIVE',
                          },
                          'Activate Device'
                        )
                      }
                      className="h-8 px-2.5 rounded border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800 cursor-pointer"
                    >
                      Activate
                    </button>
                  </div>
                </div>

                {/* Remote Command Dispatch */}
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Remote Command</label>
                      <select
                        value={commandType}
                        onChange={(e) => {
                          setCommandType(e.target.value as any);
                          setConfirmWipe(false);
                        }}
                        className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                      >
                        <option value="LOCK">LOCK</option>
                        <option value="REBOOT">REBOOT</option>
                        <option value="RESET_PASSWORD">RESET_PASSWORD</option>
                        <option value="START_LOST_MODE">START_LOST_MODE</option>
                        <option value="STOP_LOST_MODE">STOP_LOST_MODE</option>
                        <option value="RELINQUISH_OWNERSHIP">RELINQUISH_OWNERSHIP</option>
                        <option value="WIPE">WIPE (Factory Reset)</option>
                      </select>
                    </div>
                    {commandType === 'RESET_PASSWORD' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Temporary Passcode</label>
                        <input
                          type="password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Min 6 chars"
                          className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                        />
                      </div>
                    )}
                    {commandType === 'START_LOST_MODE' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">IT Contact Phone (opt.)</label>
                        <input
                          type="text"
                          value={lostModePhone}
                          onChange={(e) => setLostModePhone(e.target.value)}
                          placeholder="+61 2 9000 0000"
                          className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs font-mono text-slate-900"
                        />
                      </div>
                    )}
                  </div>

                  {commandType === 'START_LOST_MODE' && (
                    <input
                      type="text"
                      value={lostModeMessage}
                      onChange={(e) => setLostModeMessage(e.target.value)}
                      placeholder="Lost Mode lock screen message"
                      className="w-full h-8 px-2.5 rounded border border-slate-300 bg-white text-xs text-slate-900"
                    />
                  )}

                  {commandType === 'WIPE' && (
                    <label className="flex items-center gap-2 p-2 rounded border border-rose-200 bg-rose-50 text-[11px] font-semibold text-rose-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmWipe}
                        onChange={(e) => setConfirmWipe(e.target.checked)}
                        className="rounded border-rose-300"
                      />
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Confirm permanent factory WIPE of target device</span>
                    </label>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isRunning || !selectedDeviceName.trim() || (commandType === 'WIPE' && !confirmWipe)}
                      onClick={() =>
                        void runSdk(
                          '/api/sdk/android/emm',
                          {
                            action: 'issue_device_command',
                            enterpriseId,
                            deviceName: selectedDeviceName.trim(),
                            commandType,
                            newPassword: newPassword || undefined,
                            lostModeMessage: lostModeMessage || undefined,
                            lostModePhoneNumber: lostModePhone || undefined,
                            confirmWipe,
                          },
                          `Command ${commandType}`
                        )
                      }
                      className={`h-8 px-3 rounded text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                        commandType === 'WIPE'
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Dispatch {commandType}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isRunning || !selectedDeviceName.trim()}
                      onClick={() =>
                        void runSdk(
                          '/api/sdk/android/emm',
                          { action: 'get_device', enterpriseId, deviceName: selectedDeviceName.trim() },
                          'Inspect Device'
                        )
                      }
                      className="h-8 px-3 rounded border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                    >
                      Get Device Telemetry
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* MODE 5: CUSTOM afw# DPC PREP & SIGNING CHECKSUM */}
          {mode === 'custom_dpc' && (
            <div className="space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">5. Custom `afw#` DPC Readiness &amp; Signature Converter</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Convert APK SHA-256 certificate fingerprints into Base64URL checksums, generate required AndroidManifest activities, 6-Tap QR JSON, and Play DPC Registration Dossiers.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Custom `afw#` Tag</label>
                  <input
                    type="text"
                    value={customTag}
                    onChange={(e) => setCustomTag(e.target.value)}
                    placeholder="myfleet"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">DPC Package Name</label>
                  <input
                    type="text"
                    value={dpcPackageName}
                    onChange={(e) => setDpcPackageName(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Admin Receiver Class</label>
                  <input
                    type="text"
                    value={dpcReceiverClass}
                    onChange={(e) => setDpcReceiverClass(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Pre-Stage Wi-Fi SSID (opt.)</label>
                  <input
                    type="text"
                    value={dpcWifiSsid}
                    onChange={(e) => setDpcWifiSsid(e.target.value)}
                    placeholder="Staging_5G"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">APK HTTPS Download URL</label>
                  <input
                    type="url"
                    value={dpcDownloadUrl}
                    onChange={(e) => setDpcDownloadUrl(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Signing Cert SHA-256 Hex (64 hex chars from `apksigner verify --print-certs`)
                  </label>
                  <input
                    type="text"
                    value={dpcCertHex}
                    onChange={(e) => setDpcCertHex(e.target.value)}
                    placeholder="Optional 64-char hex digest (auto-converts to Base64URL checksum)"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                  {clientCalculatedChecksum && (
                    <div className="mt-1 text-[11px] font-mono text-emerald-700">
                      Base64URL Checksum: {clientCalculatedChecksum}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={handlePrepareCustomDpc}
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Generate Custom `afw#` DPC Bundle</span>
                </button>
                {dpcPrepResult?.playDpcRegistrationDossier && (
                  <button
                    type="button"
                    onClick={() =>
                      triggerJsonDownload(`play_dpc_dossier_${dpcPrepResult.afwCode}.json`, dpcPrepResult.playDpcRegistrationDossier)
                    }
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Play Dossier</span>
                  </button>
                )}
                {user?.uid && canWriteFleet && (
                  <button
                    type="button"
                    onClick={() => {
                      const cleanTag = customTag.trim().replace(/^afw#/i, '');
                      void persistEnterpriseToCloud({
                        customDpcTag: `afw#${cleanTag}`,
                        customDpcPackage: dpcPackageName.trim(),
                      }).then(() => {
                        setBanner({ ok: true, message: `Saved custom DPC tag afw#${cleanTag} to Firestore Enterprise config.` });
                      });
                    }}
                    className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    Save to Enterprise
                  </button>
                )}
              </div>
            </div>
          )}

          {/* MODE 6: ZERO-TOUCH ZTE */}
          {mode === 'zte' && (
            <div className="space-y-3">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">6. Android Zero-Touch Provisioning API v1</h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Look up Zero-Touch customer accounts, search hardware identifiers, or claim devices for automated OOBE enrollment.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Partner ID</label>
                  <input
                    type="text"
                    value={partnerId}
                    onChange={(e) => setPartnerId(e.target.value)}
                    placeholder="123456789"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Customer ID</label>
                  <input
                    type="text"
                    value={customerId}
                    onChange={(e) => setCustomerId(e.target.value)}
                    placeholder="987654321"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">IMEI</label>
                  <input
                    type="text"
                    value={imei}
                    onChange={(e) => setImei(e.target.value)}
                    placeholder="35..."
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Serial Number</label>
                  <input
                    type="text"
                    value={serialNumber}
                    onChange={(e) => setSerialNumber(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Hardware Manufacturer</label>
                  <input
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-900"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => void runSdk('/api/sdk/android/zte', { action: 'list_customers' }, 'List ZTE Customers')}
                  className="h-9 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>List Customers</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runSdk('/api/sdk/android/zte', { action: 'list_vendors', partnerId }, 'List ZTE Vendors')
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Vendors
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runSdk(
                      '/api/sdk/android/zte',
                      { action: 'find_devices', partnerId, imei, serialNumber, manufacturer },
                      'Find ZTE Device'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  Find Device
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() =>
                    void runSdk(
                      '/api/sdk/android/zte',
                      { action: 'claim_device', partnerId, customerId, imei, serialNumber, manufacturer },
                      'Claim ZTE Device'
                    )
                  }
                  className="h-9 px-3 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 cursor-pointer"
                >
                  Claim Device
                </button>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <label className="text-[11px] font-semibold text-slate-700 min-w-0 break-words">
                    Reseller Batch Claim CSV (1 per line: `imei,serialNumber,manufacturer`, max 50)
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0 whitespace-nowrap">
                    {zteBatchCsvText
                      .split(/\r?\n/)
                      .map((l) => l.trim())
                      .filter(Boolean).length}{' '}
                    rows
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={zteBatchCsvText}
                  onChange={(e) => setZteBatchCsvText(e.target.value)}
                  placeholder={'352099110011223,R58X1101,Samsung\n352099110011224,R58X1102,Samsung'}
                  className="w-full p-2.5 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                />
                <button
                  type="button"
                  disabled={isRunning || !zteBatchCsvText.trim()}
                  onClick={() => {
                    const devices = zteBatchCsvText
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .filter(Boolean)
                      .slice(0, 50)
                      .map((line) => {
                        const [col1 = '', col2 = '', col3 = ''] = line.split(/[,\t]/).map((s) => s.trim());
                        const isLikelyImei = /^\d{14,16}$/.test(col1);
                        return {
                          ...(col1 ? (isLikelyImei ? { imei: col1 } : { serialNumber: col1 }) : {}),
                          ...(col2 ? { serialNumber: col2 } : {}),
                          ...(col3 ? { manufacturer: col3 } : manufacturer ? { manufacturer } : {}),
                        };
                      });
                    void runSdk(
                      '/api/sdk/android/zte',
                      { action: 'batch_claim_devices', partnerId, customerId, manufacturer, devices },
                      `Batch Claim (${devices.length})`
                    );
                  }}
                  className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Execute Reseller Batch Claim (Up to 50)</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Response, QR Preview, DPC Manifest, Kotlin SDK */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col min-h-[420px] min-w-0">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setRightView('response')}
                className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer ${
                  rightView === 'response' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Response JSON
              </button>
              <button
                type="button"
                onClick={() => setRightView('qr')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'qr' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>6-Tap QR</span>
              </button>
              <button
                type="button"
                onClick={() => setRightView('manifest')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'manifest' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>DPC Manifest</span>
              </button>
              <button
                type="button"
                onClick={() => setRightView('kotlin')}
                className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  rightView === 'kotlin' ? 'bg-white text-blue-700 border border-slate-200' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Kotlin DPC SDK</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {responseMeta && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-semibold ${
                    responseMeta.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  HTTP {responseMeta.status} · {responseMeta.durationMs}ms
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    rightView === 'kotlin'
                      ? kotlinSnippet
                      : rightView === 'manifest'
                      ? dpcPrepResult?.androidManifestXml || ''
                      : rightView === 'qr'
                      ? JSON.stringify(activeQrPayload, null, 2)
                      : responseJson || '{}',
                    'inspector'
                  )
                }
                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'inspector' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'inspector' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          {rightView === 'qr' ? (
            <div className="flex-1 p-4 bg-slate-50 overflow-auto flex flex-col items-center justify-center space-y-3">
              <QrCodeGenerator
                payload={activeQrPayload}
                title={
                  mode === 'custom_dpc' && dpcPrepResult
                    ? `Custom DPC 6-Tap QR (${dpcPrepResult.afwCode})`
                    : selectedTokenQr?.value
                    ? `Live AMAPI Enrollment QR (afw#setup)`
                    : 'Android Enterprise 6-Tap QR Preview'
                }
                subtitle={
                  selectedTokenQr?.value
                    ? `Manual Token: ${selectedTokenQr.value}`
                    : 'Tap Welcome screen 6 times on factory-reset Android to scan'
                }
                size={210}
              />
            </div>
          ) : (
            <div className="flex-1 p-4 overflow-auto bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed">
              {isRunning ? (
                <div className="flex items-center gap-2 text-slate-400">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Executing Google Android Enterprise API...</span>
                </div>
              ) : rightView === 'kotlin' ? (
                <pre className="whitespace-pre-wrap break-words">{kotlinSnippet}</pre>
              ) : rightView === 'manifest' ? (
                dpcPrepResult ? (
                  <div className="space-y-4">
                    <pre className="whitespace-pre-wrap break-words">{dpcPrepResult.androidManifestXml}</pre>
                    <div className="border-t border-slate-800 pt-3">
                      <div className="text-[11px] text-slate-400 mb-1.5">ADB Direct Staging Commands:</div>
                      {dpcPrepResult.adbStageCommands.map((cmd, idx) => (
                        <div key={idx} className="text-emerald-300">
                          $ {cmd}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="text-slate-400">
                    Switch to the Custom afw# DPC Prep tab and click Generate Custom afw# DPC Bundle to inspect AndroidManifest XML and ADB commands.
                  </div>
                )
              ) : responseJson ? (
                <pre className="whitespace-pre-wrap break-all">{responseJson}</pre>
              ) : (
                <div className="text-slate-400 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>
                    Context ready for {selectedProfile.name} ({deviceCtx.serial}). Run any AMAPI Onboarding, Policy, Token, Supervision, Custom DPC, or Zero-Touch call.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live AMAPI Cloud Pub/Sub Real-Time Fleet Feed */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Radio className={`w-4 h-4 ${isSseLive ? 'text-emerald-600' : 'text-slate-500'}`} />
              <h4 className="text-xs font-semibold text-slate-900">
                Real-Time AMAPI Cloud Pub/Sub Webhook &amp; Live Fleet Feed
              </h4>
              <span
                className={`text-[11px] font-mono font-semibold tabular-nums ${
                  isSseLive ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {isSseLive ? 'SSE LIVE' : 'POLLING / IDLE'} · {pubsubEvents.length} events
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span>Webhook Endpoint:</span>
              <code className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-slate-800 break-all">
                {pubsubWebhookUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopy(pubsubWebhookUrl, 'pubsub-url')}
                className="px-2 py-0.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'pubsub-url' ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedId === 'pubsub-url' ? 'Copied' : 'Copy Webhook URL'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSseLive((v) => !v)}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                isSseLive
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{isSseLive ? 'Disconnect Live SSE' : 'Connect Live SSE'}</span>
            </button>
            <button
              type="button"
              onClick={() => void fetchPubsubEvents()}
              className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              disabled={isSendingTestPush}
              onClick={() => void handleDispatchTestPubsub()}
              className="h-8 px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-blue-600" />
              <span>{isSendingTestPush ? 'Dispatching...' : 'Send Webhook Smoke Event'}</span>
            </button>
          </div>
        </div>

        {pubsubStatusMsg && (
          <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-1.5">
            {pubsubStatusMsg}
          </div>
        )}

        {pubsubEvents.length === 0 ? (
          <div className="p-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500">
            Point a Google Cloud Pub/Sub Push Subscription for AMAPI topic notifications to the Webhook URL above (authenticated via <code className="font-mono">POWERSTAGE_PUBSUB_TOKEN</code>), or trigger a same-origin smoke event.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg max-h-60 overflow-y-auto">
            {pubsubEvents.map((ev) => (
              <div key={ev.id} className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-slate-50">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-blue-700">{ev.notificationType}</span>
                    <span className="font-mono text-slate-800 truncate">{ev.deviceName || ev.enterpriseName}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">
                    {typeof ev.payload === 'string' ? ev.payload : JSON.stringify(ev.payload)}
                  </div>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                  {new Date(ev.receivedAtIso).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
