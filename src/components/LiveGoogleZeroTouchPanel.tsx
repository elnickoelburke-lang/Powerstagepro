/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cloud,
  ExternalLink,
  KeyRound,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  ParsedGoogleApiError,
  ZeroTouchApiError,
  ZeroTouchCompany,
  ZeroTouchConfiguration,
  ZeroTouchDevice,
  ZeroTouchDeviceIdentifier,
  applyZeroTouchConfiguration,
  createZeroTouchConfiguration,
  listZeroTouchConfigurations,
  listZeroTouchCustomers,
  listZeroTouchDevices,
  parseGoogleCloudApiError,
  removeZeroTouchConfiguration,
  unclaimZeroTouchDevice,
} from '../utils/googleZeroTouchApi';

export interface LiveGoogleZeroTouchPanelProps {
  defaultDpcConfig?: {
    companyName?: string;
    contactEmail?: string;
    dpcExtras?: string;
  };
  onSyncDevicesToFleet?: (
    devices: Array<{
      id: string;
      imei: string;
      serial: string;
      model: string;
      status: 'Ready' | 'Provisioned';
    }>
  ) => void;
  initialView?: 'devices' | 'configurations';
}

type PendingZteMutation =
  | {
      kind: 'apply_config';
      customerParent: string;
      deviceLabel: string;
      deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier };
      configurationName: string;
      configurationLabel: string;
    }
  | {
      kind: 'remove_config';
      customerParent: string;
      deviceLabel: string;
      deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier };
    }
  | {
      kind: 'unclaim_device';
      customerParent: string;
      deviceLabel: string;
      deviceReference: { deviceId?: string; deviceIdentifier?: ZeroTouchDeviceIdentifier };
    }
  | {
      kind: 'create_config';
      customerParent: string;
      payload: {
        configurationName: string;
        dpcResourcePath: string;
        companyName: string;
        contactEmail: string;
        contactPhone: string;
        customMessage?: string;
        dpcExtras?: string;
        isDefault?: boolean;
      };
    };

function formatDeviceRef(dev: ZeroTouchDevice): {
  deviceId?: string;
  deviceIdentifier?: ZeroTouchDeviceIdentifier;
} {
  if (dev.deviceId) {
    return { deviceId: dev.deviceId };
  }
  return { deviceIdentifier: dev.deviceIdentifier };
}

function formatDeviceLabel(dev: ZeroTouchDevice): string {
  const id = dev.deviceIdentifier;
  const primary = id?.imei || id?.serialNumber || dev.deviceId || dev.name;
  const model = [id?.manufacturer, id?.model].filter(Boolean).join(' ');
  return model ? `${model} (${primary})` : primary;
}

export const LiveGoogleZeroTouchPanel: React.FC<LiveGoogleZeroTouchPanelProps> = ({
  defaultDpcConfig,
  onSyncDevicesToFleet,
  initialView = 'devices',
}) => {
  const {
    user,
    zteAccessToken,
    connectGoogleZeroTouch,
    clearZteAccessToken,
    isSigningIn,
    authError,
  } = useFirebaseAuth();

  const [activeTab, setActiveTab] = useState<'devices' | 'configurations'>(initialView);
  const [customers, setCustomers] = useState<ZeroTouchCompany[]>([]);
  const [selectedCustomerParent, setSelectedCustomerParent] = useState<string>('');
  const [configurations, setConfigurations] = useState<ZeroTouchConfiguration[]>([]);
  const [devices, setDevices] = useState<ZeroTouchDevice[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);

  const [isLoadingCustomers, setIsLoadingCustomers] = useState(false);
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [apiError, setApiError] = useState<ParsedGoogleApiError | null>(null);
  const [actionBanner, setActionBanner] = useState<{ ok: boolean; message: string } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedConfigToApply, setSelectedConfigToApply] = useState<string>('');

  // Manual identifier lookup / quick action
  const [manualImei, setManualImei] = useState('');
  const [manualSerial, setManualSerial] = useState('');
  const [manualManufacturer, setManualManufacturer] = useState('');

  // Create Configuration Form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [cfgName, setCfgName] = useState('PowerStage Enterprise DPC');
  const [cfgDpcResourcePath, setCfgDpcResourcePath] = useState(
    'customers/0/dpcs/com.afwsamples.testdpc'
  );
  const [cfgCompanyName, setCfgCompanyName] = useState(
    defaultDpcConfig?.companyName || 'PowerStage Fleet Operations'
  );
  const [cfgContactEmail, setCfgContactEmail] = useState(
    defaultDpcConfig?.contactEmail || user?.email || 'it-ops@enterprise.local'
  );
  const [cfgContactPhone, setCfgContactPhone] = useState('+1-800-555-0199');
  const [cfgCustomMessage, setCfgCustomMessage] = useState(
    'Managed by PowerStage Pro Zero-Touch Operations.'
  );
  const [cfgDpcExtras, setCfgDpcExtras] = useState(defaultDpcConfig?.dpcExtras || '');
  const [cfgIsDefault, setCfgIsDefault] = useState(false);

  // Mandatory explicit confirmation state (replaces window.confirm)
  const [pendingAction, setPendingAction] = useState<PendingZteMutation | null>(null);

  // Batch CSV / Line-by-Line Customer API Runner
  const [batchInputText, setBatchInputText] = useState('');
  const [batchPendingOp, setBatchPendingOp] = useState<'apply_config' | 'unclaim_device' | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ total: number; done: number } | null>(null);
  const [batchResults, setBatchResults] = useState<
    Array<{ identifier: string; ok: boolean; detail: string }>
  >([]);

  const handleApiFailure = useCallback(
    (err: unknown) => {
      if (err instanceof ZeroTouchApiError) {
        if (err.status === 401) {
          clearZteAccessToken();
        }
        setApiError(parseGoogleCloudApiError(err.message, err.status, user?.email));
        return;
      }
      setApiError(
        parseGoogleCloudApiError(
          err instanceof Error ? err.message : 'Unexpected Zero-Touch API request error.',
          undefined,
          user?.email
        )
      );
    },
    [clearZteAccessToken, user?.email]
  );

  const loadCustomers = useCallback(async () => {
    if (!zteAccessToken) return;
    setIsLoadingCustomers(true);
    setApiError(null);
    try {
      const list = await listZeroTouchCustomers(zteAccessToken);
      setCustomers(list);
      if (list.length > 0) {
        setSelectedCustomerParent((prev) =>
          prev && list.some((c) => c.name === prev) ? prev : list[0].name
        );
      } else {
        setSelectedCustomerParent('');
        setConfigurations([]);
        setDevices([]);
      }
    } catch (err) {
      handleApiFailure(err);
    } finally {
      setIsLoadingCustomers(false);
    }
  }, [zteAccessToken, handleApiFailure]);

  const loadCustomerWorkspace = useCallback(
    async (customerParent: string, appendPageToken?: string) => {
      if (!zteAccessToken || !customerParent) return;
      setIsLoadingWorkspace(true);
      setApiError(null);
      try {
        if (appendPageToken) {
          const devPage = await listZeroTouchDevices(
            zteAccessToken,
            customerParent,
            appendPageToken
          );
          setDevices((prev) => [...prev, ...devPage.devices]);
          setNextPageToken(devPage.nextPageToken);
        } else {
          const [cfgs, devPage] = await Promise.all([
            listZeroTouchConfigurations(zteAccessToken, customerParent),
            listZeroTouchDevices(zteAccessToken, customerParent),
          ]);
          setConfigurations(cfgs);
          setDevices(devPage.devices);
          setNextPageToken(devPage.nextPageToken);
          setSelectedConfigToApply((prev) => {
            if (prev && cfgs.some((c) => c.name === prev)) return prev;
            return cfgs[0]?.name || '';
          });
        }
      } catch (err) {
        handleApiFailure(err);
      } finally {
        setIsLoadingWorkspace(false);
      }
    },
    [zteAccessToken, handleApiFailure]
  );

  useEffect(() => {
    if (zteAccessToken) {
      loadCustomers();
    } else {
      setCustomers([]);
      setSelectedCustomerParent('');
      setConfigurations([]);
      setDevices([]);
      setNextPageToken(undefined);
    }
  }, [zteAccessToken, loadCustomers]);

  useEffect(() => {
    if (zteAccessToken && selectedCustomerParent) {
      loadCustomerWorkspace(selectedCustomerParent);
    }
  }, [zteAccessToken, selectedCustomerParent, loadCustomerWorkspace]);

  const configNameByResource = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of configurations) {
      map.set(c.name, c.configurationName || c.configurationId || c.name);
    }
    return map;
  }, [configurations]);

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((dev) => {
      const id = dev.deviceIdentifier;
      const hay = [
        dev.deviceId,
        dev.name,
        id?.imei,
        id?.imei2,
        id?.serialNumber,
        id?.manufacturer,
        id?.model,
        dev.configuration ? configNameByResource.get(dev.configuration) : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [devices, searchQuery, configNameByResource]);

  const handleConfirmPendingAction = async () => {
    if (!pendingAction || !zteAccessToken) return;
    setIsMutating(true);
    setActionBanner(null);
    setApiError(null);
    try {
      if (pendingAction.kind === 'create_config') {
        const created = await createZeroTouchConfiguration(
          zteAccessToken,
          pendingAction.customerParent,
          pendingAction.payload
        );
        setActionBanner({
          ok: true,
          message: `Created Zero-Touch configuration "${created.configurationName || pendingAction.payload.configurationName}" (${created.name}).`,
        });
        setShowCreateForm(false);
      } else if (pendingAction.kind === 'apply_config') {
        await applyZeroTouchConfiguration(
          zteAccessToken,
          pendingAction.customerParent,
          pendingAction.deviceReference,
          pendingAction.configurationName
        );
        setActionBanner({
          ok: true,
          message: `Applied "${pendingAction.configurationLabel}" to ${pendingAction.deviceLabel}.`,
        });
      } else if (pendingAction.kind === 'remove_config') {
        await removeZeroTouchConfiguration(
          zteAccessToken,
          pendingAction.customerParent,
          pendingAction.deviceReference
        );
        setActionBanner({
          ok: true,
          message: `Removed configuration assignment from ${pendingAction.deviceLabel}.`,
        });
      } else if (pendingAction.kind === 'unclaim_device') {
        await unclaimZeroTouchDevice(
          zteAccessToken,
          pendingAction.customerParent,
          pendingAction.deviceReference
        );
        setActionBanner({
          ok: true,
          message: `Unclaimed ${pendingAction.deviceLabel} from ${pendingAction.customerParent}.`,
        });
      }
      setPendingAction(null);
      await loadCustomerWorkspace(pendingAction.customerParent);
    } catch (err) {
      setPendingAction(null);
      handleApiFailure(err);
    } finally {
      setIsMutating(false);
    }
  };

  const handleSyncToFleetTable = () => {
    if (!onSyncDevicesToFleet || devices.length === 0) return;
    const mapped = devices.map((dev, idx) => ({
      id: `zte-${dev.deviceId || idx}-${Date.now()}`,
      imei:
        dev.deviceIdentifier?.imei ||
        dev.deviceIdentifier?.meid ||
        dev.deviceIdentifier?.chromeOsAttestedDeviceId ||
        'UNSPECIFIED',
      serial: dev.deviceIdentifier?.serialNumber || dev.deviceId || `ZTE-${idx + 1}`,
      model:
        [dev.deviceIdentifier?.manufacturer, dev.deviceIdentifier?.model]
          .filter(Boolean)
          .join(' ') || 'Android Enterprise Device',
      status: dev.configuration ? ('Provisioned' as const) : ('Ready' as const),
    }));
    onSyncDevicesToFleet(mapped);
    setActionBanner({
      ok: true,
      message: `Synced ${mapped.length} live Zero-Touch device record${mapped.length === 1 ? '' : 's'} into the Fleet CSV table below.`,
    });
  };

  const buildManualRef = (): {
    ref: { deviceIdentifier: ZeroTouchDeviceIdentifier };
    label: string;
  } | null => {
    const imei = manualImei.trim();
    const serialNumber = manualSerial.trim();
    const manufacturer = manualManufacturer.trim();
    if (!imei && !serialNumber) return null;
    const deviceIdentifier: ZeroTouchDeviceIdentifier = {};
    if (imei) deviceIdentifier.imei = imei;
    if (serialNumber) deviceIdentifier.serialNumber = serialNumber;
    if (manufacturer) deviceIdentifier.manufacturer = manufacturer;
    return {
      ref: { deviceIdentifier },
      label: [manufacturer, imei || serialNumber].filter(Boolean).join(' · '),
    };
  };

  const parsedBatchTargets = useMemo(() => {
    return batchInputText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 50)
      .map((line) => {
        const parts = line.split(/[,\t]/).map((s) => s.trim());
        const col1 = parts[0] || '';
        const col2 = parts[1] || '';
        const col3 = parts[2] || '';
        const deviceIdentifier: ZeroTouchDeviceIdentifier = {};
        if (parts.length === 1) {
          if (/^\d{14,16}$/.test(col1)) deviceIdentifier.imei = col1;
          else if (col1) deviceIdentifier.serialNumber = col1;
        } else {
          if (col1) {
            if (/^\d{14,16}$/.test(col1)) deviceIdentifier.imei = col1;
            else deviceIdentifier.serialNumber = col1;
          }
          if (col2 && !deviceIdentifier.serialNumber) deviceIdentifier.serialNumber = col2;
          if (col3) deviceIdentifier.manufacturer = col3;
        }
        if (manualManufacturer.trim() && !deviceIdentifier.manufacturer) {
          deviceIdentifier.manufacturer = manualManufacturer.trim();
        }
        return {
          raw: line,
          label: deviceIdentifier.imei || deviceIdentifier.serialNumber || line,
          deviceIdentifier,
        };
      })
      .filter((entry) => Boolean(entry.deviceIdentifier.imei || entry.deviceIdentifier.serialNumber));
  }, [batchInputText, manualManufacturer]);

  const executeBatchZteOperation = async (op: 'apply_config' | 'unclaim_device') => {
    if (!zteAccessToken || !selectedCustomerParent || parsedBatchTargets.length === 0) return;
    if (op === 'apply_config' && !selectedConfigToApply) return;

    setBatchPendingOp(null);
    setIsMutating(true);
    setApiError(null);
    setActionBanner(null);
    setBatchResults([]);
    setBatchProgress({ total: parsedBatchTargets.length, done: 0 });

    const results: Array<{ identifier: string; ok: boolean; detail: string }> = [];
    for (let i = 0; i < parsedBatchTargets.length; i += 1) {
      const target = parsedBatchTargets[i];
      try {
        if (op === 'apply_config') {
          await applyZeroTouchConfiguration(
            zteAccessToken,
            selectedCustomerParent,
            { deviceIdentifier: target.deviceIdentifier },
            selectedConfigToApply
          );
          results.push({
            identifier: target.label,
            ok: true,
            detail: `Applied ${configNameByResource.get(selectedConfigToApply) || selectedConfigToApply}`,
          });
        } else {
          await unclaimZeroTouchDevice(zteAccessToken, selectedCustomerParent, {
            deviceIdentifier: target.deviceIdentifier,
          });
          results.push({ identifier: target.label, ok: true, detail: 'Unclaimed from Customer Portal' });
        }
      } catch (err: any) {
        results.push({
          identifier: target.label,
          ok: false,
          detail: err?.message || 'Zero-Touch API rejected target.',
        });
      }
      setBatchProgress({ total: parsedBatchTargets.length, done: i + 1 });
      setBatchResults([...results]);
    }

    const okCount = results.filter((r) => r.ok).length;
    setActionBanner({
      ok: okCount > 0,
      message: `Batch ${op === 'apply_config' ? 'Apply Configuration' : 'Unclaim'} finished: ${okCount}/${results.length} succeeded.`,
    });
    setIsMutating(false);
    await loadCustomerWorkspace(selectedCustomerParent);
  };

  const selectedCustomer = customers.find((c) => c.name === selectedCustomerParent);

  return (
    <div className="p-4 sm:p-5 rounded-xl bg-white border border-slate-200 shadow-sm space-y-5 min-w-0 max-w-full overflow-hidden">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-700 min-w-0">
            <Cloud className="w-4 h-4 shrink-0" />
            <span className="break-words">Live Google Android Device Provisioning API v1</span>
          </div>
          <h3 className="text-base font-bold text-slate-900 tracking-tight break-words">
            Google Zero-Touch Enrollment Customer Console
          </h3>
          <p className="text-xs text-slate-600 max-w-2xl leading-relaxed break-words">
            Authenticate with your enterprise Google account to query live Zero-Touch customer accounts, manage DPC configurations, apply or remove device bindings, and execute verified <code className="font-mono text-slate-800 break-all">devices:unclaim</code> operations directly against <code className="font-mono text-slate-800 break-all">androiddeviceprovisioning.googleapis.com/v1</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 max-w-full">
          {!zteAccessToken ? (
            <button
              type="button"
              onClick={connectGoogleZeroTouch}
              disabled={isSigningIn}
              className="gsi-material-button inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 shadow-sm text-sm font-medium text-slate-800 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              aria-label="Sign in with Google for Zero-Touch Enrollment"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper flex items-center gap-2.5">
                <div className="gsi-material-button-icon shrink-0">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block', width: 18, height: 18 }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {isSigningIn ? 'Authorizing...' : 'Sign in with Google'}
                </span>
              </div>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={loadCustomers}
                disabled={isLoadingCustomers || isLoadingWorkspace}
                className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isLoadingCustomers || isLoadingWorkspace ? 'animate-spin' : ''
                  }`}
                />
                <span>Refresh API</span>
              </button>
              <button
                type="button"
                onClick={clearZteAccessToken}
                className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Disconnect OAuth Token</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Auth / API Feedback Banners */}
      {authError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5 min-w-0">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span className="min-w-0 flex-1 break-words">{authError}</span>
        </div>
      )}

      {apiError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start justify-between gap-2.5 min-w-0 overflow-hidden">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <div className="space-y-2 min-w-0 flex-1">
              <div className="font-semibold break-words">{apiError.title}</div>
              <p className="leading-relaxed break-words">{apiError.summary}</p>
              {apiError.steps.length > 0 && (
                <ul className="space-y-1 pl-4 list-disc text-rose-800 break-words">
                  {apiError.steps.map((step, i) => (
                    <li key={i} className="leading-relaxed break-words">
                      {step}
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {apiError.activationUrl && (
                  <a
                    href={apiError.activationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Enable API in Cloud Console</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void loadCustomers()}
                  disabled={isLoadingCustomers}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-100 border border-rose-300 text-rose-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingCustomers ? 'animate-spin' : ''}`} />
                  <span>Retry API Check</span>
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setApiError(null)}
            className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {actionBanner && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 min-w-0 ${
            actionBanner.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span className="min-w-0 flex-1 break-words">{actionBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-slate-500 hover:text-slate-700 p-1 cursor-pointer shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Disconnected State */}
      {!zteAccessToken && (
        <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <KeyRound className="w-4 h-4 text-blue-600" />
              <span>OAuth Scope Required: androidworkzerotouchemm</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              {user?.email
                ? `Signed in as ${user.email}. Click "Sign in with Google" to grant an in-memory OAuth access token for Google Zero-Touch Customer API operations. Tokens are never persisted to browser storage.`
                : 'Click "Sign in with Google" to authenticate via Google OAuth and acquire an in-memory bearer token for Google Zero-Touch Customer API calls.'}
            </p>
          </div>
        </div>
      )}

      {/* Connected Workspace */}
      {zteAccessToken && (
        <div className="space-y-5">
          {/* Customer Selector & Summary Bar */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 shrink-0">
                <Building2 className="w-4 h-4 text-blue-600" />
                <span>Customer Account</span>
              </div>
              {isLoadingCustomers ? (
                <span className="text-xs text-slate-500 font-mono break-words">
                  Querying /v1/customers...
                </span>
              ) : apiError && customers.length === 0 ? (
                <span className="text-xs text-rose-800 font-medium break-words">
                  Customer accounts cannot be queried until the HTTP {apiError.status || 'API'} error above is resolved.
                </span>
              ) : customers.length === 0 ? (
                <span className="text-xs text-amber-800 font-medium break-words">
                  No Zero-Touch customer accounts returned for {user?.email || 'this Google identity'}.
                </span>
              ) : (
                <select
                  value={selectedCustomerParent}
                  onChange={(e) => setSelectedCustomerParent(e.target.value)}
                  className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500 w-full sm:max-w-md min-w-0"
                >
                  {customers.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.companyName || c.name} ({c.name})
                    </option>
                  ))}
                </select>
              )}
              {selectedCustomer && (
                <span className="text-[11px] font-mono tabular-nums text-slate-600">
                  {selectedCustomer.termsStatus || 'ACTIVE'} · {devices.length} devices ·{' '}
                  {configurations.length} configs
                </span>
              )}
            </div>

            {onSyncDevicesToFleet && devices.length > 0 && (
              <button
                type="button"
                onClick={handleSyncToFleetTable}
                className="px-3.5 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Sync Loaded Devices to Fleet Table</span>
              </button>
            )}
          </div>

          {customers.length === 0 && !isLoadingCustomers && !apiError && (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600 space-y-2">
              <div className="font-semibold text-slate-900">
                No Zero-Touch Customer Account Linked
              </div>
              <p className="leading-relaxed">
                Google&apos;s <code className="font-mono">/v1/customers</code> endpoint returned 0 accounts for your signed-in Google user. Ensure your reseller has provisioned a Zero-Touch Customer account under your corporate email in <span className="font-medium text-slate-800">partner.android.com/zerotouch</span> and accepted Zero-Touch Terms of Service.
              </p>
            </div>
          )}

          {selectedCustomerParent && (
            <>
              {/* Sub-view Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('devices')}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      activeTab === 'devices'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Enrolled Devices ({devices.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('configurations')}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                      activeTab === 'configurations'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>DPC Configurations ({configurations.length})</span>
                  </button>
                </div>

                {activeTab === 'devices' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Filter IMEI, serial, model..."
                        className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                    {configurations.length > 0 && (
                      <select
                        value={selectedConfigToApply}
                        onChange={(e) => setSelectedConfigToApply(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500 max-w-xs"
                        aria-label="Target configuration to apply"
                      >
                        {configurations.map((c) => (
                          <option key={c.name} value={c.name}>
                            Apply target: {c.configurationName || c.configurationId || c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {/* TAB 1: DEVICES */}
              {activeTab === 'devices' && (
                <div className="space-y-4">
                  {/* Live Devices Table */}
                  <div className="rounded-xl border border-slate-200 overflow-x-auto bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-mono text-[11px] border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5">IMEI / ID</th>
                          <th className="px-4 py-2.5">Serial Number</th>
                          <th className="px-4 py-2.5">Hardware Model</th>
                          <th className="px-4 py-2.5">Assigned Configuration</th>
                          <th className="px-4 py-2.5 text-right">Live Customer API Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 font-mono tabular-nums text-slate-800">
                        {isLoadingWorkspace && devices.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-500 font-sans">
                              Loading live Zero-Touch inventory from {selectedCustomerParent}...
                            </td>
                          </tr>
                        ) : filteredDevices.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-500 font-sans">
                              No devices matched in {selectedCustomerParent}.
                            </td>
                          </tr>
                        ) : (
                          filteredDevices.map((dev) => {
                            const id = dev.deviceIdentifier;
                            const assignedCfgName = dev.configuration
                              ? configNameByResource.get(dev.configuration) || dev.configuration
                              : 'Unassigned';
                            const deviceRef = formatDeviceRef(dev);
                            const deviceLabel = formatDeviceLabel(dev);

                            return (
                              <tr key={dev.name} className="hover:bg-slate-50">
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  {id?.imei || id?.meid || dev.deviceId || '—'}
                                </td>
                                <td className="px-4 py-2.5 text-slate-700">
                                  {id?.serialNumber || '—'}
                                </td>
                                <td className="px-4 py-2.5 font-sans text-slate-800">
                                  {[id?.manufacturer, id?.model].filter(Boolean).join(' ') || '—'}
                                </td>
                                <td className="px-4 py-2.5 font-sans">
                                  <span
                                    className={
                                      dev.configuration
                                        ? 'text-emerald-700 font-medium'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {assignedCfgName}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-right font-sans">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={!selectedConfigToApply || isMutating}
                                      onClick={() =>
                                        setPendingAction({
                                          kind: 'apply_config',
                                          customerParent: selectedCustomerParent,
                                          deviceLabel,
                                          deviceReference: deviceRef,
                                          configurationName: selectedConfigToApply,
                                          configurationLabel:
                                            configNameByResource.get(selectedConfigToApply) ||
                                            selectedConfigToApply,
                                        })
                                      }
                                      className="px-2.5 py-1 rounded bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 font-medium text-[11px] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                    >
                                      Apply Config
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!dev.configuration || isMutating}
                                      onClick={() =>
                                        setPendingAction({
                                          kind: 'remove_config',
                                          customerParent: selectedCustomerParent,
                                          deviceLabel,
                                          deviceReference: deviceRef,
                                        })
                                      }
                                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-medium text-[11px] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                    >
                                      Remove Config
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isMutating}
                                      onClick={() =>
                                        setPendingAction({
                                          kind: 'unclaim_device',
                                          customerParent: selectedCustomerParent,
                                          deviceLabel,
                                          deviceReference: deviceRef,
                                        })
                                      }
                                      className="px-2.5 py-1 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-medium text-[11px] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                                    >
                                      Unclaim
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {nextPageToken && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        disabled={isLoadingWorkspace}
                        onClick={() =>
                          loadCustomerWorkspace(selectedCustomerParent, nextPageToken)
                        }
                        className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {isLoadingWorkspace ? 'Loading Next Page...' : 'Load Next 50 Devices'}
                      </button>
                    </div>
                  )}

                  {/* Direct Identifier Operation */}
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-900">
                          Direct Device Operation by Hardware Identifier
                        </h4>
                        <p className="text-[11px] text-slate-600">
                          Target a specific IMEI or serial number owned by {selectedCustomerParent} directly via <code className="font-mono">deviceIdentifier</code>.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
                      <input
                        type="text"
                        value={manualImei}
                        onChange={(e) => setManualImei(e.target.value)}
                        placeholder="15-digit IMEI"
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={manualSerial}
                        onChange={(e) => setManualSerial(e.target.value)}
                        placeholder="Hardware Serial Number"
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={manualManufacturer}
                        onChange={(e) => setManualManufacturer(e.target.value)}
                        placeholder="Manufacturer (e.g. Google, Samsung)"
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                      />
                      <div className="sm:col-span-3 flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={
                            (!manualImei.trim() && !manualSerial.trim()) ||
                            !selectedConfigToApply ||
                            isMutating
                          }
                          onClick={() => {
                            const built = buildManualRef();
                            if (!built) return;
                            setPendingAction({
                              kind: 'apply_config',
                              customerParent: selectedCustomerParent,
                              deviceLabel: built.label,
                              deviceReference: built.ref,
                              configurationName: selectedConfigToApply,
                              configurationLabel:
                                configNameByResource.get(selectedConfigToApply) ||
                                selectedConfigToApply,
                            });
                          }}
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          disabled={(!manualImei.trim() && !manualSerial.trim()) || isMutating}
                          onClick={() => {
                            const built = buildManualRef();
                            if (!built) return;
                            setPendingAction({
                              kind: 'unclaim_device',
                              customerParent: selectedCustomerParent,
                              deviceLabel: built.label,
                              deviceReference: built.ref,
                            });
                          }}
                          className="flex-1 py-1.5 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Unclaim
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Bulk Batch CSV Operation */}
                  <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-900">
                          Bulk Zero-Touch Batch Runner (Up to 50 IMEI / Serial Rows)
                        </h4>
                        <p className="text-[11px] text-slate-600">
                          Paste 1 device per line (<code className="font-mono">imei</code> or <code className="font-mono">imei,serialNumber,manufacturer</code>) to batch apply the selected configuration or unclaim devices under {selectedCustomerParent}.
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-600">
                        {parsedBatchTargets.length}/50 valid targets
                      </span>
                    </div>

                    <textarea
                      rows={4}
                      value={batchInputText}
                      onChange={(e) => setBatchInputText(e.target.value)}
                      placeholder={'352099110011223\n352099110011224,R58X1102,Samsung'}
                      className="w-full p-2.5 rounded-lg border border-slate-300 bg-slate-50 font-mono text-xs text-slate-900"
                    />

                    {batchPendingOp && (
                      <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                        <span>
                          Confirm live batch <strong>{batchPendingOp === 'apply_config' ? 'Apply Config' : 'Unclaim'}</strong> across{' '}
                          <strong className="font-mono tabular-nums">{parsedBatchTargets.length}</strong> device(s)?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setBatchPendingOp(null)}
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void executeBatchZteOperation(batchPendingOp)}
                            className={`px-3 py-1 rounded text-white font-semibold cursor-pointer ${
                              batchPendingOp === 'unclaim_device'
                                ? 'bg-rose-600 hover:bg-rose-700'
                                : 'bg-blue-600 hover:bg-blue-700'
                            }`}
                          >
                            Execute Batch Now
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {batchProgress
                          ? `Progress: ${batchProgress.done}/${batchProgress.total} dispatched`
                          : 'Sequential Google Customer API execution'}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isMutating || parsedBatchTargets.length === 0 || !selectedConfigToApply}
                          onClick={() => setBatchPendingOp('apply_config')}
                          className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Batch Apply Config ({parsedBatchTargets.length})
                        </button>
                        <button
                          type="button"
                          disabled={isMutating || parsedBatchTargets.length === 0}
                          onClick={() => setBatchPendingOp('unclaim_device')}
                          className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Batch Unclaim ({parsedBatchTargets.length})
                        </button>
                      </div>
                    </div>

                    {batchResults.length > 0 && (
                      <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-40 overflow-y-auto text-xs">
                        {batchResults.map((row, idx) => (
                          <div key={`${row.identifier}-${idx}`} className="px-3 py-1.5 flex items-center justify-between gap-2">
                            <span className="font-mono text-slate-900">{row.identifier}</span>
                            <span className={row.ok ? 'text-emerald-700 font-medium' : 'text-rose-700 font-medium'}>
                              {row.ok ? 'OK' : 'ERR'} · {row.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: CONFIGURATIONS */}
              {activeTab === 'configurations' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-600">
                      Zero-Touch DPC profiles registered under{' '}
                      <code className="font-mono text-slate-900">{selectedCustomerParent}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCreateForm((v) => !v)}
                      className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showCreateForm ? 'Close Form' : 'New Configuration'}</span>
                    </button>
                  </div>

                  {showCreateForm && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-bold text-slate-900">
                          Create Zero-Touch Configuration
                        </h4>
                        {defaultDpcConfig?.dpcExtras && (
                          <button
                            type="button"
                            onClick={() => {
                              if (defaultDpcConfig.dpcExtras) {
                                setCfgDpcExtras(defaultDpcConfig.dpcExtras);
                              }
                              if (defaultDpcConfig.companyName) {
                                setCfgCompanyName(defaultDpcConfig.companyName);
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-white hover:bg-slate-100 border border-slate-300 text-blue-700 font-medium cursor-pointer"
                          >
                            Prefill Active DPC Extras
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            Configuration Display Name *
                          </label>
                          <input
                            type="text"
                            value={cfgName}
                            onChange={(e) => setCfgName(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            DPC Resource Path *
                          </label>
                          <input
                            type="text"
                            value={cfgDpcResourcePath}
                            onChange={(e) => setCfgDpcResourcePath(e.target.value)}
                            placeholder="customers/{id}/dpcs/{packageName}"
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            Company Name *
                          </label>
                          <input
                            type="text"
                            value={cfgCompanyName}
                            onChange={(e) => setCfgCompanyName(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            Support Email *
                          </label>
                          <input
                            type="email"
                            value={cfgContactEmail}
                            onChange={(e) => setCfgContactEmail(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            Support Phone *
                          </label>
                          <input
                            type="text"
                            value={cfgContactPhone}
                            onChange={(e) => setCfgContactPhone(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="text-slate-700 font-medium block mb-1">
                            Custom Setup Screen Message
                          </label>
                          <input
                            type="text"
                            value={cfgCustomMessage}
                            onChange={(e) => setCfgCustomMessage(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-slate-700 font-medium block mb-1">
                          DPC Extras (JSON string passed to Device Policy Controller)
                        </label>
                        <textarea
                          rows={4}
                          value={cfgDpcExtras}
                          onChange={(e) => setCfgDpcExtras(e.target.value)}
                          placeholder='{"android.app.extra.PROVISIONING_SKIP_USER_SETUP": true}'
                          className="w-full p-2.5 rounded-lg border border-slate-300 bg-white font-mono text-[11px] text-slate-900"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfgIsDefault}
                            onChange={(e) => setCfgIsDefault(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span>Set as default configuration for new claimed devices</span>
                        </label>

                        <button
                          type="button"
                          disabled={
                            !cfgName.trim() ||
                            !cfgDpcResourcePath.trim() ||
                            !cfgCompanyName.trim() ||
                            !cfgContactEmail.trim() ||
                            !cfgContactPhone.trim()
                          }
                          onClick={() =>
                            setPendingAction({
                              kind: 'create_config',
                              customerParent: selectedCustomerParent,
                              payload: {
                                configurationName: cfgName.trim(),
                                dpcResourcePath: cfgDpcResourcePath.trim(),
                                companyName: cfgCompanyName.trim(),
                                contactEmail: cfgContactEmail.trim(),
                                contactPhone: cfgContactPhone.trim(),
                                customMessage: cfgCustomMessage.trim() || undefined,
                                dpcExtras: cfgDpcExtras.trim() || undefined,
                                isDefault: cfgIsDefault,
                              },
                            })
                          }
                          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold cursor-pointer"
                        >
                          Review &amp; Create Configuration
                        </button>
                      </div>
                    </div>
                  )}

                  {configurations.length === 0 ? (
                    <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-500 text-center">
                      No Zero-Touch configurations exist under {selectedCustomerParent}. Create one above to start assigning DPC profiles.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {configurations.map((cfg) => (
                        <div
                          key={cfg.name}
                          className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-bold text-slate-900">
                                {cfg.configurationName || cfg.name}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {cfg.name}
                              </div>
                            </div>
                            {cfg.isDefault && (
                              <span className="text-[11px] font-mono font-semibold text-emerald-700">
                                Default
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-700 space-y-0.5">
                            <div>
                              <span className="text-slate-500">DPC:</span>{' '}
                              <span className="font-mono">{cfg.dpcResourcePath || '—'}</span>
                            </div>
                            <div>
                              <span className="text-slate-500">Support:</span>{' '}
                              <span>
                                {[cfg.companyName, cfg.contactEmail, cfg.contactPhone]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </span>
                            </div>
                          </div>
                          {cfg.dpcExtras && (
                            <pre className="p-2 rounded bg-white border border-slate-200 font-mono text-[10px] text-slate-700 max-h-24 overflow-y-auto">
                              {cfg.dpcExtras}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* MANDATORY EXPLICIT CUSTOM CONFIRMATION MODAL (No window.confirm) */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="zte-confirm-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  pendingAction.kind === 'unclaim_device'
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-blue-100 text-blue-700'
                }`}
              >
                {pendingAction.kind === 'unclaim_device' ? (
                  <Unlink className="w-5 h-5" />
                ) : pendingAction.kind === 'remove_config' ? (
                  <Trash2 className="w-5 h-5" />
                ) : (
                  <ShieldCheck className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h4 id="zte-confirm-title" className="text-base font-bold text-slate-900">
                  {pendingAction.kind === 'unclaim_device' &&
                    'Confirm Zero-Touch Device Unclaim'}
                  {pendingAction.kind === 'remove_config' &&
                    'Confirm Remove Device Configuration'}
                  {pendingAction.kind === 'apply_config' &&
                    'Confirm Apply Zero-Touch Configuration'}
                  {pendingAction.kind === 'create_config' &&
                    'Confirm Create Zero-Touch Configuration'}
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {pendingAction.kind === 'unclaim_device'
                    ? 'This sends a live POST devices:unclaim call to Google Zero-Touch servers. Once unclaimed, future factory resets will no longer auto-enroll this device into your organization.'
                    : pendingAction.kind === 'remove_config'
                    ? 'This detaches the currently assigned DPC configuration from the selected device while keeping the hardware claimed under your customer account.'
                    : pendingAction.kind === 'apply_config'
                    ? 'This assigns the chosen DPC configuration to the device so its next factory reset or out-of-box setup enforces this policy.'
                    : 'This creates a new persistent Zero-Touch DPC configuration under your authorized customer account.'}
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5 font-mono">
              <div>
                <span className="text-slate-500 font-sans">Customer Account: </span>
                <span className="text-slate-900 font-semibold">{pendingAction.customerParent}</span>
              </div>
              {pendingAction.kind === 'create_config' ? (
                <>
                  <div>
                    <span className="text-slate-500 font-sans">Config Name: </span>
                    <span className="text-slate-900">{pendingAction.payload.configurationName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 font-sans">DPC Path: </span>
                    <span className="text-slate-900">{pendingAction.payload.dpcResourcePath}</span>
                  </div>
                </>
              ) : (
                <div>
                  <span className="text-slate-500 font-sans">Target Device: </span>
                  <span className="text-slate-900 font-semibold">{pendingAction.deviceLabel}</span>
                </div>
              )}
              {pendingAction.kind === 'apply_config' && (
                <div>
                  <span className="text-slate-500 font-sans">Configuration: </span>
                  <span className="text-blue-700 font-semibold">
                    {pendingAction.configurationLabel}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={isMutating}
                onClick={() => setPendingAction(null)}
                className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={handleConfirmPendingAction}
                className={`px-4 py-2 rounded-lg text-white text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                  pendingAction.kind === 'unclaim_device'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {isMutating ? 'Executing API Call...' : 'Confirm & Execute'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
