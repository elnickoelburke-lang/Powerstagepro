/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  Download,
  ShieldCheck,
  Cpu,
  Terminal,
  AlertTriangle,
  Activity,
  Lock,
} from 'lucide-react';
import { sharedWebUsbAdb, AdbRsaKeyInfo } from '../utils/webUsbAdbTransport';
import { executeLiveAdbShell, isAnyHardwareConnected } from '../utils/hardwareAdbBridge';
import { OEMProfile } from '../types';

interface RemoteKeyProvisioningPanelProps {
  selectedProfile: OEMProfile;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string) => void;
}

type RkpPayloadTab = 'mdm_cert_install' | 'keymint_rkp' | 'fleet_adb_keys';

export const RemoteKeyProvisioningPanel: React.FC<RemoteKeyProvisioningPanelProps> = ({
  selectedProfile,
  onLogTelemetry,
}) => {
  const [rsaKeyInfo, setRsaKeyInfo] = useState<AdbRsaKeyInfo | null>(null);
  const [isRotatingKey, setIsRotatingKey] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<RkpPayloadTab>('mdm_cert_install');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Configurable Remote Key Provisioning parameters
  const [keyAlias, setKeyAlias] = useState<string>('powerstage_fleet_attestation_key');
  const [dpcPackage, setDpcPackage] = useState<string>('com.powerstage.staging');
  const [rkpServerHostname, setRkpServerHostname] = useState<string>('remoteprovisioning.googleapis.com');
  const [requireStrongBox, setRequireStrongBox] = useState<boolean>(true);

  // Live Hardware RKP Probe State
  const [isProbingRkp, setIsProbingRkp] = useState<boolean>(false);
  const [rkpProbeError, setRkpProbeError] = useState<string | null>(null);
  const [rkpProbeOutput, setRkpProbeOutput] = useState<string>('');

  useEffect(() => {
    let active = true;
    sharedWebUsbAdb
      .getRsaKeyInfo()
      .then((info) => {
        if (active) setRsaKeyInfo(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const copyText = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const downloadFile = (content: string, filename: string, mime = 'text/plain;charset=utf-8') => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRotateRsaKey = async () => {
    setIsRotatingKey(true);
    try {
      const next = await sharedWebUsbAdb.regenerateRsaKey();
      setRsaKeyInfo(next);
      onLogTelemetry?.('action', `Rotated workstation WebADB RSA-2048 key (${next.sha256Fingerprint.slice(0, 23)}...)`);
    } finally {
      setIsRotatingKey(false);
    }
  };

  const handleProbeLiveRkp = async () => {
    if (isProbingRkp) return;
    setIsProbingRkp(true);
    setRkpProbeError(null);
    setRkpProbeOutput('');

    try {
      const conn = await isAnyHardwareConnected();
      if (!conn.connected) {
        setRkpProbeError(
          'HARDWARE REQUIRED: Connect an Android device via WebUSB ADB or Host Companion Bridge (127.0.0.1:8765) to audit live KeyMint RKP status.'
        );
        return;
      }

      const cmd = [
        'echo "=== RKP Hostname & KeyMint Properties ==="',
        'echo "remote_provisioning.hostname=$(getprop remote_provisioning.hostname)"',
        'echo "ro.hardware.keystore=$(getprop ro.hardware.keystore)"',
        'echo "ro.board.api_level=$(getprop ro.board.api_level)"',
        'echo "ro.build.version.release=$(getprop ro.build.version.release)"',
        'echo "=== RKP Daemon / KeyMint Service ==="',
        '(dumpsys android.security.rkp.IRemoteProvisioning 2>&1 || dumpsys android.hardware.security.rkp.IRemotelyProvisionedComponent/default 2>&1 || echo "RKP dumpsys unavailable on this Android build") | head -n 30',
        'echo "=== Keystore2 Security Levels ==="',
        'dumpsys android.security.maintenance 2>&1 | head -n 15 || true',
      ].join(' ; ');

      const res = await executeLiveAdbShell(cmd);
      if (!res.ok) {
        setRkpProbeError(res.error || 'Failed to query device RKP telemetry over ADB.');
      } else {
        setRkpProbeOutput(res.stdout.trim() || 'No RKP output returned.');
        onLogTelemetry?.('success', `Audited Android KeyMint RKP status on ${selectedProfile.name}`);
      }
    } finally {
      setIsProbingRkp(false);
    }
  };

  const mdmCertInstallPayload = useMemo(() => {
    const cleanPkg = dpcPackage.trim() || 'com.powerstage.staging';
    const cleanAlias = keyAlias.trim() || 'powerstage_fleet_attestation_key';
    return JSON.stringify(
      {
        name: `enterprises/{enterpriseId}/policies/powerstage-rkp-key-provisioning`,
        keyguardDisabledFeatures: [],
        applications: [
          {
            packageName: cleanPkg,
            installType: 'FORCE_INSTALLED',
            defaultPermissionPolicy: 'GRANT',
            delegatedScopes: ['CERT_INSTALL', 'MANAGED_CONFIGURATIONS'],
            managedConfiguration: {
              remoteKeyProvisioning: {
                enabled: true,
                keyAlias: cleanAlias,
                attestationAlgorithm: 'EC',
                keySizeBits: 256,
                requireStrongBox: requireStrongBox,
                rkpServerHostname: rkpServerHostname.trim() || 'remoteprovisioning.googleapis.com',
                attestationFlags: ['ID_TYPE_BASE_INFO', 'ID_TYPE_SERIAL'],
                autoRotateDays: 90,
              },
            },
          },
        ],
      },
      null,
      2
    );
  }, [dpcPackage, keyAlias, requireStrongBox, rkpServerHostname]);

  const keymintRkpKotlin = useMemo(() => {
    const cleanPkg = dpcPackage.trim() || 'com.powerstage.staging';
    const cleanAlias = keyAlias.trim() || 'powerstage_fleet_attestation_key';
    return `package ${cleanPkg}.security

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Log
import ${cleanPkg}.PowerStageAdminReceiver
import java.security.cert.Certificate

/**
 * RemoteKeyProvisioningManager
 *
 * Uses Android Enterprise DevicePolicyManager.generateKeyPair() backed by
 * Android 12+ Remote Key Provisioning (RKP / KeyMint) to generate a hardware-attested
 * ECDSA P-256 keypair inside StrongBox / TEE and return the RKP-provisioned
 * certificate chain for remote MDM verification.
 */
object RemoteKeyProvisioningManager {
    private const val TAG = "PowerStage_RKP"

    fun provisionHardwareAttestedKey(
        context: Context,
        serverChallengeNonce: ByteArray,
        alias: String = "${cleanAlias}"
    ): List<Certificate> {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admin = ComponentName(context, PowerStageAdminReceiver::class.java)

        val specBuilder = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY
        )
            .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA512)
            .setAttestationChallenge(serverChallengeNonce)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            specBuilder.setIsStrongBoxBacked(${requireStrongBox})
        }

        val idAttestationFlags =
            DevicePolicyManager.ID_TYPE_BASE_INFO or DevicePolicyManager.ID_TYPE_SERIAL

        // Triggers KeyMint + rkpd (Remote Key Provisioning Daemon) to sign the leaf cert
        // using a remotely provisioned attestation key from ${rkpServerHostname.trim() || 'remoteprovisioning.googleapis.com'}
        val attestedKey = dpm.generateKeyPair(
            admin,
            KeyProperties.KEY_ALGORITHM_EC,
            specBuilder.build(),
            idAttestationFlags
        ) ?: throw IllegalStateException("KeyMint/RKP generateKeyPair returned null")

        val chain = attestedKey.attestationRecord?.toList().orEmpty()
        Log.i(TAG, "Provisioned RKP-backed key '$alias' with \${chain.size} attestation certificates.")
        return chain
    }
}
`;
  }, [dpcPackage, keyAlias, requireStrongBox, rkpServerHostname]);

  const fleetAdbKeysBundle = useMemo(() => {
    const pubLine = rsaKeyInfo?.publicKeyString || '<Generating WebADB RSA-2048 key...>';
    return `# ==============================================================================
# PowerStage Pro — Authorized Workstation ADB Public Key (adb_keys)
# Target OEM Profile: ${selectedProfile.name}
# Key Fingerprint (SHA-256): ${rsaKeyInfo?.sha256Fingerprint || 'Loading...'}
# ==============================================================================
#
# Deployment Option 1 — AOSP / Custom Factory Staging Build (BoardConfig / device.mk):
#   PRODUCT_ADB_KEYS := vendor/powerstage/adb_keys
#
# Deployment Option 2 — Pre-authorize over an already-authorized staging ADB / Recovery link:
#   adb push adb_keys /data/misc/adb/adb_keys
#   adb shell chmod 0640 /data/misc/adb/adb_keys
#   adb shell chown system:shell /data/misc/adb/adb_keys
#
# Raw adb_keys public key entry:
${pubLine}
`;
  }, [rsaKeyInfo, selectedProfile.name]);

  const activeContent =
    activeTab === 'mdm_cert_install'
      ? {
          filename: 'amapi-remote-key-provisioning.json',
          code: mdmCertInstallPayload,
          mime: 'application/json;charset=utf-8',
        }
      : activeTab === 'keymint_rkp'
      ? {
          filename: 'RemoteKeyProvisioningManager.kt',
          code: keymintRkpKotlin,
          mime: 'text/plain;charset=utf-8',
        }
      : {
          filename: 'adb_keys',
          code: fleetAdbKeysBundle,
          mime: 'text/plain;charset=utf-8',
        };

  return (
    <div className="space-y-5">
      {/* Top Workstation RSA Key + Live RKP Audit Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Workstation WebADB RSA-2048 Identity */}
        <div className="lg:col-span-6 p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700">
                <KeyRound className="w-4 h-4" />
              </span>
              <div>
                <h4 className="text-sm font-bold text-slate-900">Workstation RSA-2048 Identity</h4>
                <p className="text-[11px] text-slate-500">Live WebCrypto key used for WebADB &amp; fleet pre-trust</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleRotateRsaKey()}
              disabled={isRotatingKey}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRotatingKey ? 'animate-spin' : ''}`} />
              <span>Rotate Key</span>
            </button>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs font-mono">
            <div>
              <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-500 block">
                SHA-256 Fingerprint
              </span>
              <span className="text-indigo-700 font-semibold break-all">
                {rsaKeyInfo?.sha256Fingerprint || 'Generating...'}
              </span>
            </div>
            <div>
              <span className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-500 block">
                Public Key Preview ({rsaKeyInfo?.keyLabel || 'powerstage@workstation'})
              </span>
              <div className="text-[11px] text-slate-700 truncate">
                {rsaKeyInfo?.publicKeyString || 'Loading RSA-2048 struct...'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => rsaKeyInfo && copyText(rsaKeyInfo.publicKeyString, 'rsa_pub')}
              disabled={!rsaKeyInfo}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {copiedKey === 'rsa_pub' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'rsa_pub' ? 'Copied adbkey.pub' : 'Copy adbkey.pub'}</span>
            </button>
            <button
              type="button"
              onClick={() => rsaKeyInfo && downloadFile(`${rsaKeyInfo.publicKeyString}\n`, 'adb_keys')}
              disabled={!rsaKeyInfo}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download adb_keys</span>
            </button>
          </div>
        </div>

        {/* Live Android KeyMint RKP Audit */}
        <div className="lg:col-span-6 p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">
                <Cpu className="w-4 h-4" />
              </span>
              <div>
                <h4 className="text-sm font-bold text-slate-900">Android KeyMint RKP Live Audit</h4>
                <p className="text-[11px] text-slate-500">Queries attached device for rkpd &amp; StrongBox attestation status</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleProbeLiveRkp()}
              disabled={isProbingRkp}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Activity className={`w-3.5 h-3.5 ${isProbingRkp ? 'animate-spin' : ''}`} />
              <span>{isProbingRkp ? 'Probing...' : 'Probe Device RKP'}</span>
            </button>
          </div>

          {rkpProbeError && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{rkpProbeError}</span>
            </div>
          )}

          <div className="h-28 p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 overflow-y-auto whitespace-pre-wrap select-text">
            {rkpProbeOutput ||
              'Connect an Android 12–16 device via WebUSB ADB or Host Bridge and click "Probe Device RKP" to inspect remote_provisioning.hostname, KeyMint HAL, and rkpd key pool status.'}
          </div>
        </div>
      </div>

      {/* Remote Key Provisioning Config + Exportable Payloads */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">DPC / Cert Installer Package</label>
            <input
              type="text"
              value={dpcPackage}
              onChange={(e) => setDpcPackage(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">Provisioned Key Alias</label>
            <input
              type="text"
              value={keyAlias}
              onChange={(e) => setKeyAlias(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-600 block mb-1">RKP Server Hostname</label>
            <input
              type="text"
              value={rkpServerHostname}
              onChange={(e) => setRkpServerHostname(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:bg-white focus:border-indigo-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setRequireStrongBox((v) => !v)}
            className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
              requireStrongBox
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                StrongBox Hardware Backing
              </span>
              <span className="font-mono text-[10px]">{requireStrongBox ? 'ON' : 'OFF'}</span>
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">Enforces dedicated HSM / Titan M2</div>
          </button>
        </div>

        {/* Payload Tabs & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'mdm_cert_install', label: 'MDM Delegated Cert & RKP Policy (JSON)' },
                { id: 'keymint_rkp', label: 'Kotlin KeyMint RKP Provisioner (.kt)' },
                { id: 'fleet_adb_keys', label: 'Fleet ADB Key Pre-Trust (adb_keys)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copyText(activeContent.code, activeTab)}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === activeTab ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => downloadFile(activeContent.code, activeContent.filename, activeContent.mime)}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export {activeContent.filename}</span>
            </button>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <span>
            {activeTab === 'mdm_cert_install'
              ? 'Grants CERT_INSTALL delegated scope via Android Management API so your DPC can remotely provision RKP-attested keys & client certificates without user prompts.'
              : activeTab === 'keymint_rkp'
              ? 'Uses DevicePolicyManager.generateKeyPair() with KeyMint Remote Key Provisioning (Android 12+) to mint hardware-attested ECDSA P-256 keys backed by StrongBox/TEE.'
              : 'Packages this workstation’s live WebADB RSA-2048 public key for AOSP PRODUCT_ADB_KEYS factory staging images or pre-authorized fleet deployment.'}
          </span>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 overflow-hidden font-mono text-xs">
          <div className="flex items-center justify-between px-4 py-2 bg-slate-100 border-b border-slate-200 text-[11px] text-slate-600">
            <span className="flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-indigo-600" />
              {activeContent.filename}
            </span>
            <span>{activeContent.code.split('\n').length} lines</span>
          </div>
          <pre className="p-4 text-slate-800 overflow-x-auto max-h-[380px] leading-relaxed select-text">
            <code>{activeContent.code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
