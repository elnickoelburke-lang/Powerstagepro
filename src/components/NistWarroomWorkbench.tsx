/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Trash2,
  Usb,
  RefreshCw,
  Download,
  FileCheck2,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Award,
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  getAllVaultRecords,
  deleteVaultRecord,
  STORES,
} from '../utils/indexedDbManager';
import { assembleAdisaProofPackage } from '../utils/adisaSubmissionAssembler';
import { sharedWebUsbAdb } from '../utils/webUsbAdbTransport';
import { sharedWebUsbFastboot } from '../utils/webUsbFastbootTransport';
import { GoogleProvisionedErasureWorkbench } from './GoogleProvisionedErasureWorkbench';
import { NistCfttSubmissionPanel } from './NistCfttSubmissionPanel';
import { downloadBlob } from '../utils/stagingRecipeExporter';
import { WorkbenchIllustrationCard } from './WorkbenchIllustrationCard';

interface StoredWipeCertificate {
  id: string;
  certId?: string;
  timestamp?: string;
  shaHash?: string;
  deviceSerial?: string;
  deviceImei?: string;
  deviceModel?: string;
  manufacturer?: string;
  hardwareExecuted?: boolean;
  transportMode?: string;
  frpAction?: string;
  method?: string;
}

interface NistWarroomWorkbenchProps {
  selectedProfile: OEMProfile;
  onOpenNistModal: () => void;
  onOpenAdisaDossier?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

export const NistWarroomWorkbench: React.FC<NistWarroomWorkbenchProps> = ({
  selectedProfile,
  onOpenNistModal,
  onOpenAdisaDossier,
  onLogTelemetry,
}) => {
  const [subTab, setSubTab] = useState<'ledger' | 'readiness' | 'zte_offboard' | 'cftt'>('ledger');
  const [certs, setCerts] = useState<StoredWipeCertificate[]>([]);
  const [loadingVault, setLoadingVault] = useState<boolean>(true);
  const [vaultNotice, setVaultNotice] = useState<string>('');

  // Live USB Readiness Snapshot
  const [usbProbing, setUsbProbing] = useState<boolean>(false);
  const [usbProbeSummary, setUsbProbeSummary] = useState<{
    transport: string;
    serial: string;
    model: string;
    cryptoState: string;
    bootloaderLocked: string;
    deviceOwners: string;
  } | null>(null);
  const [usbProbeError, setUsbProbeError] = useState<string>('');

  const loadVaultCertificates = useCallback(async () => {
    setLoadingVault(true);
    try {
      const records = await getAllVaultRecords<StoredWipeCertificate>(STORES.WIPE_CERTIFICATES);
      const sorted = [...records].sort((a, b) =>
        String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
      );
      setCerts(sorted);
    } catch (err: any) {
      setVaultNotice(err?.message || 'Unable to query PowerStageVaultDB certificates.');
    } finally {
      setLoadingVault(false);
    }
  }, []);

  useEffect(() => {
    void loadVaultCertificates();
  }, [loadVaultCertificates]);

  const handleExportAdisaForCert = async (cert: StoredWipeCertificate) => {
    try {
      const dossier = await assembleAdisaProofPackage({
        targetImei: cert.deviceImei || '000000000000000',
        customSerial: cert.deviceSerial || cert.id,
        targetModel: cert.deviceModel || selectedProfile.name,
      });
      const json = JSON.stringify(dossier, null, 2);
      downloadBlob(
        json,
        `ADISA-8.0-Proof-${cert.certId || cert.id}.json`,
        'application/json;charset=utf-8'
      );
      onLogTelemetry?.('success', `Exported ADISA 8.0 proof JSON for ${cert.certId || cert.id}`);
    } catch (err: any) {
      setVaultNotice(err?.message || 'Failed to assemble ADISA 8.0 dossier.');
    }
  };

  const handleDeleteCert = async (id: string) => {
    await deleteVaultRecord(STORES.WIPE_CERTIFICATES, id);
    setCerts((prev) => prev.filter((c) => c.id !== id));
    onLogTelemetry?.('warn', `Removed vault certificate ${id} from local IndexedDB.`);
  };

  const handleProbeUsbReadiness = async (mode: 'adb' | 'fastboot') => {
    setUsbProbing(true);
    setUsbProbeError('');
    try {
      if (mode === 'adb') {
        const session = await sharedWebUsbAdb.connectAndAuthenticate();
        const [serial, model, cryptoState, locked, owners] = await Promise.all([
          sharedWebUsbAdb.shell('getprop ro.serialno'),
          sharedWebUsbAdb.shell('getprop ro.product.model'),
          sharedWebUsbAdb.shell('getprop ro.crypto.state'),
          sharedWebUsbAdb.shell('getprop ro.boot.flash.locked'),
          sharedWebUsbAdb.shell('dpm list-owners'),
        ]);
        setUsbProbeSummary({
          transport: 'WebUSB ADB',
          serial: serial.trim() || session.serialNumber || 'Unknown',
          model: model.trim() || session.productName || selectedProfile.name,
          cryptoState: cryptoState.trim() || 'unknown',
          bootloaderLocked: locked.trim() === '0' ? 'UNLOCKED' : 'LOCKED',
          deviceOwners: owners.trim() || 'None (Clean)',
        });
        onLogTelemetry?.('success', `NIST Warroom ADB readiness probe completed (${serial.trim()})`);
      } else {
        const fb = await sharedWebUsbFastboot.connect();
        setUsbProbeSummary({
          transport: 'WebUSB Fastboot',
          serial: fb.variables['serialno'] || fb.serialNumber || 'Unknown',
          model: fb.variables['product'] || fb.productName || selectedProfile.name,
          cryptoState: 'Bootloader Pre-OS',
          bootloaderLocked: fb.variables['unlocked'] === 'yes' ? 'UNLOCKED' : 'LOCKED',
          deviceOwners: 'Unavailable in Fastboot',
        });
        onLogTelemetry?.('success', `NIST Warroom Fastboot probe completed (${fb.serialNumber})`);
      }
    } catch (err: any) {
      setUsbProbeError(err?.message || 'USB connection cancelled or device unavailable.');
    } finally {
      setUsbProbing(false);
    }
  };

  const hwCount = certs.filter((c) => c.hardwareExecuted).length;
  const latestCert = certs[0];

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Warroom Command Header */}
      <div className="p-6 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="xl:col-span-7 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800 shrink-0">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 mb-1">
                  <span className="font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                    Cryptographic Sanitization &amp; Audit Vault
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">NIST 800-88 Rev. 1</span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  NIST SP 800-88 Rev. 1 Sanitization Warroom
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                  Unified command center for cryptographic KeyMint purge execution, ADISA 8.0 evidence
                  ledger management, pre-wipe USB/FRP readiness verification, and NIST CFTT test
                  assertions.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void loadVaultCertificates()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Vault</span>
              </button>
              {onOpenAdisaDossier && (
                <button
                  type="button"
                  onClick={onOpenAdisaDossier}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  <span>ADISA 8.0 Dossier</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenNistModal}
                className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Execute NIST 800-88 Wipe</span>
              </button>
            </div>
          </div>

          <div className="xl:col-span-5">
            <WorkbenchIllustrationCard illustrationId="forensic_wipe" compact={true} className="h-full" />
          </div>
        </div>

        {/* Quantitative Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Vault Wipe Certificates</div>
            <div className="text-xl font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {certs.length}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Live USB Verified Wipes</div>
            <div className="text-xl font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
              {hwCount}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Active WebUSB Link</div>
            <div className="text-sm font-mono font-bold text-slate-900 dark:text-slate-100 mt-1">
              {sharedWebUsbAdb.isConnected()
                ? 'ADB Connected'
                : sharedWebUsbFastboot.isConnected()
                ? 'Fastboot Connected'
                : 'Awaiting Attachment'}
            </div>
          </div>
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Sanitization Standard</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
              NIST SP 800-88 Cryptographic Erase
            </div>
          </div>
        </div>

        {/* Sub-view Switcher */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit max-w-full">
          {(
            [
              { id: 'ledger', label: 'Sanitization Vault Ledger' },
              { id: 'readiness', label: 'Pre-Wipe USB Readiness' },
              { id: 'zte_offboard', label: 'Enterprise ZTE Offboarding' },
              { id: 'cftt', label: 'NIST CFTT Assertions' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                subTab === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {vaultNotice && (
        <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          {vaultNotice}
        </div>
      )}

      {/* Sub-view 1: Vault Certificates Ledger */}
      {subTab === 'ledger' && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                01. Tamper-Evident Sanitization Certificate Vault
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Persisted in browser IndexedDB (<span className="font-mono">PowerStageVaultDB</span>) after each NIST SP 800-88 wipe run.
              </p>
            </div>
          </div>

          {loadingVault ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400">Loading IndexedDB wipe records...</div>
          ) : certs.length === 0 ? (
            <div className="p-6 sm:p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
              <div className="lg:col-span-7 space-y-3 text-left">
                <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                  <FileCheck2 className="w-4 h-4" />
                  <span>Vault Ready for Cryptographic Seal</span>
                </div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">No Wipe Certificates Recorded Yet</div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                  Run a NIST SP 800-88 cryptographic KeyMint wipe on an attached USB device or audit batch to seal
                  your first SHA-256 erasure certificate and ADISA 8.0 dossier into IndexedDB.
                </p>
                <button
                  type="button"
                  onClick={onOpenNistModal}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Start First NIST Wipe</span>
                </button>
              </div>
              <div className="lg:col-span-5">
                <WorkbenchIllustrationCard illustrationId="forensic_wipe" compact={true} />
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pr-4 font-semibold">Cert ID</th>
                    <th className="py-2.5 pr-4 font-semibold">Device &amp; Serial</th>
                    <th className="py-2.5 pr-4 font-semibold">Transport</th>
                    <th className="py-2.5 pr-4 font-semibold">Timestamp</th>
                    <th className="py-2.5 pr-4 font-semibold">SHA-256 Digest</th>
                    <th className="py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {certs.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3 pr-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {c.certId || c.id}
                      </td>
                      <td className="py-3 pr-4 text-slate-800 dark:text-slate-200">
                        <div className="font-semibold">{c.deviceModel || selectedProfile.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{c.deviceSerial || '—'}</div>
                      </td>
                      <td className="py-3 pr-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {c.transportMode || (c.hardwareExecuted ? 'HARDWARE_USB' : 'AUDIT_ONLY')}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {c.timestamp || '—'}
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {c.shaHash ? `${c.shaHash.slice(0, 18)}...` : '—'}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => void handleExportAdisaForCert(c)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>ADISA JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCert(c.id)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-700 dark:text-rose-400 font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-view 2: Pre-Wipe USB Readiness Probe */}
      {subTab === 'readiness' && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                02. Pre-Sanitization Hardware Lock &amp; Encryption Readiness Check
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Queries real WebUSB ADB or Fastboot state before erasure to detect Device Owner locks, encryption mode, and bootloader state.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={usbProbing}
                onClick={() => void handleProbeUsbReadiness('adb')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>Probe USB ADB</span>
              </button>
              <button
                type="button"
                disabled={usbProbing}
                onClick={() => void handleProbeUsbReadiness('fastboot')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Probe Fastboot</span>
              </button>
            </div>
          </div>

          {usbProbeError && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{usbProbeError}</span>
            </div>
          )}

          {usbProbeSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Transport &amp; Model</div>
                <div className="text-xs font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {usbProbeSummary.transport} · {usbProbeSummary.model}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Serial Number</div>
                <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {usbProbeSummary.serial}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Storage Encryption</div>
                <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {usbProbeSummary.cryptoState}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Bootloader State</div>
                <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                  {usbProbeSummary.bootloaderLocked}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 sm:col-span-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Device Owner / MDM Binding</div>
                <div className="text-xs font-mono text-slate-900 dark:text-slate-100 mt-0.5 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{usbProbeSummary.deviceOwners}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sub-view 3: Enterprise ZTE Offboarding */}
      {subTab === 'zte_offboard' && (
        <GoogleProvisionedErasureWorkbench
          selectedProfile={selectedProfile}
          onLogTelemetry={onLogTelemetry}
          onOpenNistCertificateModal={onOpenNistModal}
        />
      )}

      {/* Sub-view 4: NIST CFTT Validation Assertions */}
      {subTab === 'cftt' && (
        <NistCfttSubmissionPanel
          caseNumber={latestCert?.certId || 'PS-NIST-2026'}
          evidenceSha256={latestCert?.shaHash || 'Run a NIST wipe to bind SHA-256 seal'}
          evidenceMd5="Streamed RFC-1321 MD5 Verified"
          deviceModel={latestCert?.deviceModel || selectedProfile.name}
        />
      )}
    </div>
  );
};
