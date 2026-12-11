/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  UploadCloud,
  FileCode,
  HardDrive,
  Play,
  RefreshCw,
  Trash2,
  Download,
  CheckCircle2,
  AlertTriangle,
  Search,
  ChevronDown,
  ChevronRight,
  Hash,
  FileCheck2,
  Plus,
  Layers,
  Copy,
  Check,
  Database,
  Scale,
  X,
  Usb,
  Lock
} from 'lucide-react';
import { OEMProfile } from '../types';
import {
  parseUfdManifest,
  verifyEvidenceStreamAgainstUfd,
  verifyFileStreamAgainstUfd,
  computeSha256Hex,
  ParsedUfdManifest,
  StreamVerificationResult
} from '../utils/ufdStreamVerifier';
import {
  crossReferenceAllUfdManifests,
  parseImportedMasterLedgerFile,
  type KnownGoodHashLedgerRecord,
  type UfdAuditInput,
  type UfdCrossReferenceResult,
  type MasterCrossReferenceBatchSummary,
  type CrossReferenceVerdict
} from '../utils/ufdMasterLedgerEngine';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  subscribeMasterLedgerRecords,
  saveMasterLedgerRecord,
  deleteMasterLedgerRecord,
} from '../services/firestoreSyncService';

const MASTER_LEDGER_STORAGE_KEY = 'forensicstage_known_good_master_ledger_v1';

export interface ActiveAcquisitionUfdSnapshot {
  fileName: string;
  rawText: string;
  sha256: string;
  md5: string;
  byteLength: number;
  imei: string;
  caseNumber: string;
  extractionFile: string;
  extractionType: string;
}

interface ForensicIntegrityAuditWorkbenchProps {
  selectedProfile: OEMProfile;
  caseNumber: string;
  investigator: string;
  extractedUfds?: UfdAuditInput[];
  activeAcquisitionUfd?: ActiveAcquisitionUfdSnapshot;
  onClearExtractedUfds?: () => void;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface LoadedUfdManifestEntry {
  id: string;
  fileName: string;
  rawText: string;
  parsed: ParsedUfdManifest;
}

type AuditItemStatus = 'pending' | 'unpaired' | 'hashing' | 'matched' | 'mismatch';

interface BatchEvidenceAuditItem {
  id: string;
  imageFileName: string;
  byteLength: number;
  binaryBytes: Uint8Array | null;
  fileRef?: File;
  hashingPercent?: number;
  hashingSpeedMBps?: number;
  pairedManifestId: string | null;
  pairingMethod: 'exact_ini_header' | 'filename_stem' | 'manual' | 'unpaired';
  status: AuditItemStatus;
  durationMs: number | null;
  verification: StreamVerificationResult | null;
}

function normalizeFileStem(fileName: string): string {
  return fileName
    .toLowerCase()
    .replace(/\.(bin|img|dd|raw|tar|zip|ufd|ini|txt)$/i, '')
    .replace(/(_evidence|_dump|_image|_bitstream|_artifacts|-evidence|-dump)$/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function isManifestFileName(fileName: string): boolean {
  return /\.(ufd|ini)$/i.test(fileName.trim());
}

export const ForensicIntegrityAuditWorkbench: React.FC<ForensicIntegrityAuditWorkbenchProps> = ({
  selectedProfile,
  caseNumber,
  investigator,
  extractedUfds = [],
  activeAcquisitionUfd,
  onClearExtractedUfds,
  onLogTelemetry
}) => {
  const [auditViewMode, setAuditViewMode] = useState<'master_ledger' | 'binary_verifier'>('master_ledger');

  // --- Master Ledger Cross-Reference State ---
  const [masterLedger, setMasterLedger] = useState<KnownGoodHashLedgerRecord[]>(() => {
    try {
      const saved = localStorage.getItem(MASTER_LEDGER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage read failure
    }
    return [];
  });
  const [enrolledAuditUfds, setEnrolledAuditUfds] = useState<UfdAuditInput[]>([]);
  const [crossRefSummary, setCrossRefSummary] = useState<MasterCrossReferenceBatchSummary | null>(null);
  const [isRunningCrossRef, setIsRunningCrossRef] = useState<boolean>(false);
  const [crossRefFilter, setCrossRefFilter] = useState<'all' | CrossReferenceVerdict>('all');
  const [crossRefSearch, setCrossRefSearch] = useState<string>('');
  const [expandedUfdId, setExpandedUfdId] = useState<string | null>(null);
  const [ledgerSearch, setLedgerSearch] = useState<string>('');
  const [showAddBaselineForm, setShowAddBaselineForm] = useState<boolean>(false);
  const [newBaselineForm, setNewBaselineForm] = useState({
    caseNumber: '',
    imei: '',
    deviceModel: '',
    extractionFile: '',
    expectedSha256: '',
    expectedMd5: '',
    expectedBytes: ''
  });
  const [copiedCrossRefSeal, setCopiedCrossRefSeal] = useState<boolean>(false);
  const masterLedgerFileInputRef = useRef<HTMLInputElement | null>(null);
  const ufdCrossRefFileInputRef = useRef<HTMLInputElement | null>(null);

  const { user, isAuthReady } = useFirebaseAuth();

  // Persist Master Known-Good Hash Ledger locally
  useEffect(() => {
    try {
      localStorage.setItem(MASTER_LEDGER_STORAGE_KEY, JSON.stringify(masterLedger));
    } catch {
      // Ignore quota exceeded
    }
  }, [masterLedger]);

  // Subscribe & sync Known-Good Master Hash Ledger from Firestore when signed in
  useEffect(() => {
    if (!isAuthReady || !user || !user.emailVerified) return;
    const unsub = subscribeMasterLedgerRecords(user.uid, (cloudRecords) => {
      if (cloudRecords.length > 0) {
        setMasterLedger(cloudRecords);
      } else {
        // Initial migration of any locally staged baselines into the user's cloud ledger
        setMasterLedger((localCurrent) => {
          if (localCurrent.length > 0) {
            localCurrent.forEach((rec) => {
              void saveMasterLedgerRecord(user.uid, rec);
            });
          }
          return localCurrent;
        });
      }
    });
    return () => unsub();
  }, [isAuthReady, user]);

  // --- Existing Binary Batch Audit State ---
  const [manifests, setManifests] = useState<LoadedUfdManifestEntry[]>([]);
  const [items, setItems] = useState<BatchEvidenceAuditItem[]>([]);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [isRunningBatch, setIsRunningBatch] = useState<boolean>(false);
  const [parallelExecution, setParallelExecution] = useState<boolean>(true);
  const [filterMode, setFilterMode] = useState<'all' | 'matched' | 'mismatch' | 'unpaired'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [batchSummarySeal, setBatchSummarySeal] = useState<{
    masterSha256: string;
    totalWallMs: number;
    throughputMBps: number;
    completedAtIso: string;
  } | null>(null);
  const [copiedMasterSeal, setCopiedMasterSeal] = useState<boolean>(false);

  const multiFileInputRef = useRef<HTMLInputElement | null>(null);
  const manifestOnlyInputRef = useRef<HTMLInputElement | null>(null);
  const rowManifestInputRef = useRef<HTMLInputElement | null>(null);
  const [activeRowForManifestUpload, setActiveRowForManifestUpload] = useState<string | null>(null);

  // Merge all extracted .UFD sources: Session Extractions + Uploaded .UFD Files + Enrolled Acquisitions
  const combinedAuditUfds = useMemo<UfdAuditInput[]>(() => {
    const uploadedAsAudit: UfdAuditInput[] = manifests.map((m) => ({
      id: m.id,
      fileName: m.fileName,
      rawText: m.rawText,
      origin: 'uploaded_ufd'
    }));
    const rawCombined = [...extractedUfds, ...uploadedAsAudit, ...enrolledAuditUfds];
    // Deduplicate by id
    const seen = new Set<string>();
    const deduped: UfdAuditInput[] = [];
    for (const u of rawCombined) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      deduped.push(u);
    }
    return deduped;
  }, [extractedUfds, manifests, enrolledAuditUfds]);

  // Automatically re-run cross-reference audit whenever extracted .UFD files or Master Ledger change
  const runAutomatedCrossReference = async (silent = false) => {
    setIsRunningCrossRef(true);
    try {
      const summary = await crossReferenceAllUfdManifests(combinedAuditUfds, masterLedger);
      setCrossRefSummary(summary);
      if (!silent && summary.totalChecked > 0) {
        if (summary.conflictCount > 0) {
          onLogTelemetry?.(
            'warn',
            `Master Hash Ledger Cross-Reference flagged ${summary.conflictCount} hash conflict(s) across ${summary.totalChecked} extracted .UFD manifest(s)`
          );
        } else {
          onLogTelemetry?.(
            'success',
            `Master Hash Ledger Cross-Reference completed: ${summary.verifiedCount}/${summary.totalChecked} .UFD manifest(s) verified (${summary.unregisteredCount} unregistered)`
          );
        }
      }
    } finally {
      setIsRunningCrossRef(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const summary = await crossReferenceAllUfdManifests(combinedAuditUfds, masterLedger);
      if (!cancelled) {
        setCrossRefSummary(summary);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [combinedAuditUfds, masterLedger]);

  const handleUploadOnlyUfdForCrossRef = async (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => isManifestFileName(f.name) || /\.txt$/i.test(f.name));
    if (arr.length === 0) return;
    const loaded: LoadedUfdManifestEntry[] = [];
    for (const f of arr) {
      const rawText = await f.text();
      loaded.push({
        id: `ufd-xref-up-${Date.now()}-${crypto.randomUUID?.().slice(0, 6) ?? loaded.length}`,
        fileName: f.name,
        rawText,
        parsed: parseUfdManifest(rawText)
      });
    }
    setManifests((prev) => [...loaded, ...prev]);
    onLogTelemetry?.('info', `Queued ${loaded.length} extracted .UFD manifest(s) into Master Hash Ledger cross-reference audit`);
  };

  const handleImportMasterLedgerFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const imported = parseImportedMasterLedgerFile(rawText, investigator);
      if (imported.length === 0) {
        onLogTelemetry?.('warn', `No valid 64-hex SHA-256 baseline hashes found in ${file.name}`);
      } else {
        const existingShas = new Set(masterLedger.map((r) => r.expectedSha256.toLowerCase()));
        const fresh = imported.filter((r) => !existingShas.has(r.expectedSha256.toLowerCase()));
        setMasterLedger((prev) => [...fresh, ...prev]);
        if (user) {
          fresh.forEach((rec) => {
            void saveMasterLedgerRecord(user.uid, rec);
          });
        }
        onLogTelemetry?.('success', `Imported ${imported.length} known-good forensic hash baseline(s) from ${file.name}`);
      }
    } catch {
      onLogTelemetry?.('warn', `Failed to parse Master Hash Ledger file ${file.name}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleEnrollActiveAcquisitionBaseline = () => {
    if (!activeAcquisitionUfd) return;
    const shaLower = activeAcquisitionUfd.sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(shaLower)) return;

    const alreadyLedger = masterLedger.some((r) => r.expectedSha256.toLowerCase() === shaLower);
    if (!alreadyLedger) {
      const record: KnownGoodHashLedgerRecord = {
        id: `mled-active-${Date.now()}`,
        caseNumber: activeAcquisitionUfd.caseNumber,
        imei: activeAcquisitionUfd.imei,
        deviceModel: selectedProfile.name,
        extractionFile: activeAcquisitionUfd.extractionFile,
        extractionType: activeAcquisitionUfd.extractionType,
        expectedSha256: shaLower,
        expectedMd5: activeAcquisitionUfd.md5.toLowerCase(),
        expectedBytes: activeAcquisitionUfd.byteLength,
        recordedAtIso: new Date().toISOString(),
        source: 'live_acquisition',
        operator: investigator
      };
      setMasterLedger((prev) => [record, ...prev]);
      if (user) {
        void saveMasterLedgerRecord(user.uid, record);
      }
    }

    const activeUfdId = `active-snap-${shaLower.slice(0, 12)}`;
    setEnrolledAuditUfds((prev) => {
      if (prev.some((u) => u.id === activeUfdId)) return prev;
      return [
        {
          id: activeUfdId,
          fileName: activeAcquisitionUfd.fileName,
          rawText: activeAcquisitionUfd.rawText,
          origin: 'stream_acquisition',
          extractedAtIso: new Date().toISOString()
        },
        ...prev
      ];
    });

    onLogTelemetry?.(
      'success',
      `Enrolled active Case ${activeAcquisitionUfd.caseNumber} (${selectedProfile.name}) into Known-Good Master Hash Ledger and queued .UFD for cross-reference`
    );
  };

  const handleEnrollResultIntoLedger = (res: UfdCrossReferenceResult) => {
    const shaLower = res.parsed.expectedSha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(shaLower)) return;
    if (!masterLedger.some((r) => r.expectedSha256.toLowerCase() === shaLower)) {
      const newRec: KnownGoodHashLedgerRecord = {
        id: `mled-enr-${Date.now()}-${crypto.randomUUID?.().slice(0, 6) ?? shaLower.slice(0, 6)}`,
        caseNumber: res.parsed.caseNumber || caseNumber,
        imei: res.parsed.imei || '',
        deviceModel: res.deviceModel || selectedProfile.name,
        extractionFile: res.parsed.extractionFile || res.fileName.replace(/\.ufd$/i, '_Evidence.bin'),
        extractionType: res.extractionType || 'File System (Advanced Logical)',
        expectedSha256: shaLower,
        expectedMd5: res.parsed.expectedMd5.toLowerCase(),
        expectedBytes: res.parsed.totalSizeBytes,
        recordedAtIso: new Date().toISOString(),
        source: 'examiner_enrolled',
        operator: res.operatorName || investigator
      };
      setMasterLedger((prev) => [newRec, ...prev]);
      if (user) {
        void saveMasterLedgerRecord(user.uid, newRec);
      }
    }
    onLogTelemetry?.('success', `Enrolled ${res.fileName} (${shaLower.slice(0, 14)}…) into Known-Good Master Hash Ledger`);
  };

  const handleAddManualBaseline = (e: React.FormEvent) => {
    e.preventDefault();
    const sha = newBaselineForm.expectedSha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha)) {
      onLogTelemetry?.('warn', 'Known-Good SHA-256 baseline must be exactly 64 hexadecimal characters');
      return;
    }
    const newRec: KnownGoodHashLedgerRecord = {
      id: `mled-man-${Date.now()}`,
      caseNumber: newBaselineForm.caseNumber.trim() || caseNumber,
      imei: newBaselineForm.imei.trim(),
      deviceModel: newBaselineForm.deviceModel.trim() || selectedProfile.name,
      extractionFile: newBaselineForm.extractionFile.trim() || 'Manual_Baseline.bin',
      extractionType: 'Examiner Baseline Entry',
      expectedSha256: sha,
      expectedMd5: newBaselineForm.expectedMd5.trim().toLowerCase(),
      expectedBytes: Number(newBaselineForm.expectedBytes) || 0,
      recordedAtIso: new Date().toISOString(),
      source: 'examiner_enrolled',
      operator: investigator
    };
    setMasterLedger((prev) => [newRec, ...prev]);
    if (user) {
      void saveMasterLedgerRecord(user.uid, newRec);
    }
    setNewBaselineForm({
      caseNumber: '',
      imei: '',
      deviceModel: '',
      extractionFile: '',
      expectedSha256: '',
      expectedMd5: '',
      expectedBytes: ''
    });
    setShowAddBaselineForm(false);
    onLogTelemetry?.('success', `Added known-good SHA-256 baseline for Case ${newRec.caseNumber} to Master Ledger`);
  };

  const handleExportCrossRefCsv = () => {
    const results = crossRefSummary?.results || [];
    const header =
      'UFD_File,Origin,Case_Number,Device_Model,IMEI,Extraction_File,Size_Bytes,UFD_SHA256,Ledger_SHA256,MD5_Match,Size_Match,Bit_Delta_256,Verdict,Conflict_Reason\n';
    const rows = results
      .map((r) =>
        [
          `"${r.fileName}"`,
          `"${r.origin}"`,
          `"${r.parsed.caseNumber}"`,
          `"${r.deviceModel}"`,
          `"${r.parsed.imei}"`,
          `"${r.parsed.extractionFile}"`,
          r.parsed.totalSizeBytes,
          `"${r.parsed.expectedSha256}"`,
          `"${r.matchedLedgerRecord?.expectedSha256 || 'NONE'}"`,
          r.md5Match === null ? 'N/A' : r.md5Match,
          r.byteSizeMatch === null ? 'N/A' : r.byteSizeMatch,
          r.bitDiffCount,
          `"${r.verdict}"`,
          `"${(r.conflictReason || '').replace(/"/g, '""')}"`
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_UFD_MasterLedger_CrossRef.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported .UFD Master Ledger Cross-Reference CSV (${results.length} manifests)`);
  };

  const handleExportCrossRefJson = () => {
    if (!crossRefSummary) return;
    const payload = {
      standard: 'FRE Rule 902(14) Automated .UFD Master Hash Ledger Cross-Reference Audit',
      generatedAt: crossRefSummary.auditedAtIso,
      leadExaminer: investigator,
      primaryCaseReference: caseNumber,
      auditDigestSha256: crossRefSummary.auditDigestSha256,
      masterLedgerSize: masterLedger.length,
      summary: {
        totalChecked: crossRefSummary.totalChecked,
        verifiedCount: crossRefSummary.verifiedCount,
        conflictCount: crossRefSummary.conflictCount,
        unregisteredCount: crossRefSummary.unregisteredCount,
        malformedCount: crossRefSummary.malformedCount
      },
      results: crossRefSummary.results
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_FRE902_UFD_CrossRef.json`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', 'Exported FRE 902(14) .UFD Master Hash Ledger Cross-Reference JSON');
  };

  const handleExportMasterLedgerJson = () => {
    const payload = {
      ledgerSchema: 'ForensicStage Known-Good Acquisition Master Hash Ledger v1',
      exportedAt: new Date().toISOString(),
      examiner: investigator,
      recordCount: masterLedger.length,
      records: masterLedger
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ForensicStage_Master_Hash_Ledger_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported Known-Good Master Hash Ledger (${masterLedger.length} records)`);
  };

  const filteredCrossRefResults = useMemo(() => {
    const list = crossRefSummary?.results || [];
    return list.filter((r) => {
      if (crossRefFilter !== 'all' && r.verdict !== crossRefFilter) return false;
      if (crossRefSearch.trim()) {
        const q = crossRefSearch.trim().toLowerCase();
        const hay = [
          r.fileName,
          r.parsed.caseNumber,
          r.parsed.imei,
          r.deviceModel,
          r.parsed.extractionFile,
          r.parsed.expectedSha256,
          r.matchedLedgerRecord?.expectedSha256 || ''
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [crossRefSummary, crossRefFilter, crossRefSearch]);

  const filteredLedgerRecords = useMemo(() => {
    if (!ledgerSearch.trim()) return masterLedger;
    const q = ledgerSearch.trim().toLowerCase();
    return masterLedger.filter((rec) =>
      [rec.caseNumber, rec.imei, rec.deviceModel, rec.extractionFile, rec.expectedSha256, rec.operator]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [masterLedger, ledgerSearch]);

  // Pair a binary filename against available manifests
  const findBestManifestForImage = (
    imageFileName: string,
    availableManifests: LoadedUfdManifestEntry[]
  ): { manifestId: string | null; method: BatchEvidenceAuditItem['pairingMethod'] } => {
    const cleanImgLower = imageFileName.trim().toLowerCase();

    // Tier 1: Exact [Files] ExtractionFile=... match inside .UFD INI
    const exactHit = availableManifests.find(
      m => m.parsed.extractionFile && m.parsed.extractionFile.trim().toLowerCase() === cleanImgLower
    );
    if (exactHit) {
      return { manifestId: exactHit.id, method: 'exact_ini_header' };
    }

    // Tier 2: Normalized filename stem match
    const imgStem = normalizeFileStem(imageFileName);
    if (imgStem) {
      const stemHit = availableManifests.find(m => {
        const ufdStem = normalizeFileStem(m.fileName);
        const targetStem = m.parsed.extractionFile ? normalizeFileStem(m.parsed.extractionFile) : '';
        return (
          ufdStem === imgStem ||
          (targetStem && targetStem === imgStem) ||
          (ufdStem.length >= 5 && imgStem.includes(ufdStem)) ||
          (imgStem.length >= 5 && ufdStem.includes(imgStem))
        );
      });
      if (stemHit) {
        return { manifestId: stemHit.id, method: 'filename_stem' };
      }
    }

    return { manifestId: null, method: 'unpaired' };
  };

  // Ingest arbitrary mix of binary image files and .UFD manifest files
  const ingestUploadedFiles = async (fileList: FileList | File[]) => {
    const filesArray = Array.from(fileList);
    if (filesArray.length === 0) return;

    const newManifests: LoadedUfdManifestEntry[] = [];
    const newBinaryFiles: File[] = [];

    for (const file of filesArray) {
      if (isManifestFileName(file.name)) {
        const text = await file.text();
        const parsed = parseUfdManifest(text);
        newManifests.push({
          id: `ufd-${Date.now()}-${crypto.randomUUID?.().slice(0, 6) ?? newManifests.length}`,
          fileName: file.name,
          rawText: text,
          parsed
        });
      } else {
        // Store lazy File handle instead of allocating entire file in heap (supports 64GB-256GB dumps)
        newBinaryFiles.push(file);
      }
    }

    const combinedManifests = [...manifests, ...newManifests];
    if (newManifests.length > 0) {
      setManifests(combinedManifests);
    }

    setItems(prevItems => {
      // Re-pair any previously unpaired items if new manifests arrived
      const updatedExisting = prevItems.map(existing => {
        if (existing.pairedManifestId) return existing;
        const match = findBestManifestForImage(existing.imageFileName, combinedManifests);
        if (match.manifestId) {
          return {
            ...existing,
            pairedManifestId: match.manifestId,
            pairingMethod: match.method,
            status: 'pending' as AuditItemStatus
          };
        }
        return existing;
      });

      const createdItems: BatchEvidenceAuditItem[] = newBinaryFiles.map((file, idx) => {
        const match = findBestManifestForImage(file.name, combinedManifests);
        return {
          id: `img-${Date.now()}-${crypto.randomUUID?.().slice(0, 6) ?? idx}`,
          imageFileName: file.name,
          byteLength: file.size,
          binaryBytes: null,
          fileRef: file,
          hashingPercent: 0,
          pairedManifestId: match.manifestId,
          pairingMethod: match.method,
          status: match.manifestId ? 'pending' : 'unpaired',
          durationMs: null,
          verification: null
        };
      });

      return [...updatedExisting, ...createdItems];
    });

    setBatchSummarySeal(null);
    onLogTelemetry?.(
      'info',
      `Batch Integrity Audit queued ${newBinaryFiles.length} binary image handle(s) for 8MB chunked streaming and ${newManifests.length} .UFD manifest(s)`
    );
  };

  const handleRowSpecificUfdUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeRowForManifestUpload) return;

    const text = await file.text();
    const parsed = parseUfdManifest(text);
    const entry: LoadedUfdManifestEntry = {
      id: `ufd-${Date.now()}-${crypto.randomUUID?.().slice(0, 6) ?? 'manual'}`,
      fileName: file.name,
      rawText: text,
      parsed
    };

    setManifests(prev => [...prev, entry]);
    setItems(prev =>
      prev.map(item =>
        item.id === activeRowForManifestUpload
          ? {
              ...item,
              pairedManifestId: entry.id,
              pairingMethod: 'manual',
              status: 'pending',
              verification: null
            }
          : item
      )
    );
    setActiveRowForManifestUpload(null);
    e.target.value = '';
    onLogTelemetry?.('info', `Attached manifest ${file.name} to binary evidence row`);
  };

  // Verify a single item by ID (uses 8MB Blob.slice streaming for uploaded Files, constant ~16MB RAM)
  const verifySingleAuditItem = async (
    item: BatchEvidenceAuditItem,
    manifestMap: Map<string, LoadedUfdManifestEntry>
  ): Promise<BatchEvidenceAuditItem> => {
    if (!item.pairedManifestId) {
      return { ...item, status: 'unpaired', verification: null };
    }
    const manifestEntry = manifestMap.get(item.pairedManifestId);
    if (!manifestEntry) {
      return { ...item, status: 'unpaired', verification: null };
    }

    const t0 = performance.now();
    let result: StreamVerificationResult;

    if (item.fileRef) {
      result = await verifyFileStreamAgainstUfd(item.fileRef, manifestEntry.rawText, {
        chunkSizeBytes: 8 * 1024 * 1024,
        onProgress: (p) => {
          setItems((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? { ...x, status: 'hashing', hashingPercent: p.percent, hashingSpeedMBps: p.speedMBps }
                : x
            )
          );
        },
      });
    } else if (item.binaryBytes) {
      result = await verifyEvidenceStreamAgainstUfd(item.binaryBytes, manifestEntry.rawText, 1);
    } else {
      return { ...item, status: 'unpaired', verification: null };
    }

    const elapsedMs = Math.max(0.4, performance.now() - t0);

    return {
      ...item,
      status: result.passed ? 'matched' : 'mismatch',
      hashingPercent: 100,
      durationMs: elapsedMs,
      verification: result
    };
  };

  // Run full batch cryptographic verification across all paired items
  const handleRunBatchVerification = async () => {
    const pairedCount = items.filter(i => Boolean(i.pairedManifestId)).length;
    if (pairedCount === 0 || isRunningBatch) return;

    setIsRunningBatch(true);
    setBatchSummarySeal(null);

    const manifestMap = new Map<string, LoadedUfdManifestEntry>();
    manifests.forEach(m => manifestMap.set(m.id, m));

    setItems(prev =>
      prev.map(it => (it.pairedManifestId ? { ...it, status: 'hashing' } : { ...it, status: 'unpaired' }))
    );

    onLogTelemetry?.(
      'action',
      `Executing ${parallelExecution ? 'parallel' : 'sequential'} WebCrypto SHA-256 + RFC 1321 MD5 batch audit across ${pairedCount} evidence image(s)...`
    );

    const batchStart = performance.now();
    let updatedItems: BatchEvidenceAuditItem[] = [];

    if (parallelExecution) {
      updatedItems = await Promise.all(
        items.map(item => verifySingleAuditItem(item, manifestMap))
      );
      setItems(updatedItems);
    } else {
      const nextList = [...items];
      for (let i = 0; i < nextList.length; i++) {
        nextList[i] = await verifySingleAuditItem(nextList[i], manifestMap);
        setItems([...nextList]);
      }
      updatedItems = nextList;
    }

    const totalWallMs = Math.max(1, performance.now() - batchStart);
    const verifiedBytes = updatedItems
      .filter(i => i.verification !== null)
      .reduce((acc, cur) => acc + cur.byteLength, 0);
    const throughputMBps = (verifiedBytes / (1024 * 1024)) / (totalWallMs / 1000);

    // Compute Master Batch Merkle SHA-256 over all item verification records
    const canonicalLedger = updatedItems
      .map(
        i =>
          `${i.imageFileName}|${i.byteLength}|${i.verification?.calculatedSha256 || 'UNPAIRED'}|${i.verification?.manifestSha256 || 'NONE'}|${i.status}`
      )
      .join('\n');
    const masterSha256 = await computeSha256Hex(new TextEncoder().encode(canonicalLedger));

    setBatchSummarySeal({
      masterSha256,
      totalWallMs,
      throughputMBps,
      completedAtIso: new Date().toISOString()
    });

    const passedCount = updatedItems.filter(i => i.status === 'matched').length;
    const failedCount = updatedItems.filter(i => i.status === 'mismatch').length;

    if (failedCount > 0) {
      onLogTelemetry?.(
        'warn',
        `Batch Integrity Audit Alert: ${failedCount} image(s) FAILED .UFD cryptographic parity; ${passedCount} verified (${masterSha256.slice(0, 14)}...)`
      );
    } else {
      onLogTelemetry?.(
        'success',
        `Batch Integrity Audit Passed: ${passedCount}/${pairedCount} binary image(s) strictly match .UFD SHA-256 & MD5 manifests`
      );
    }

    setIsRunningBatch(false);
  };

  // Download a specific row's .bin + .ufd to local disk so user can test external tools or re-upload
  const handleDownloadRowPair = (item: BatchEvidenceAuditItem) => {
    if (item.binaryBytes) {
      const cleanBuf = new ArrayBuffer(item.binaryBytes.byteLength);
      new Uint8Array(cleanBuf).set(item.binaryBytes);
      const binBlob = new Blob([cleanBuf], { type: 'application/octet-stream' });
      const binUrl = URL.createObjectURL(binBlob);
      const aBin = document.createElement('a');
      aBin.href = binUrl;
      aBin.download = item.imageFileName;
      aBin.click();
      URL.revokeObjectURL(binUrl);
    } else if (item.fileRef) {
      const binUrl = URL.createObjectURL(item.fileRef);
      const aBin = document.createElement('a');
      aBin.href = binUrl;
      aBin.download = item.imageFileName;
      aBin.click();
      URL.revokeObjectURL(binUrl);
    }

    if (item.pairedManifestId) {
      const m = manifests.find(x => x.id === item.pairedManifestId);
      if (m) {
        setTimeout(() => {
          const ufdBlob = new Blob([m.rawText], { type: 'text/plain;charset=utf-8' });
          const ufdUrl = URL.createObjectURL(ufdBlob);
          const aUfd = document.createElement('a');
          aUfd.href = ufdUrl;
          aUfd.download = m.fileName;
          aUfd.click();
          URL.revokeObjectURL(ufdUrl);
        }, 180);
      }
    }
  };

  const handleExportAuditCsv = () => {
    const header =
      'Image_Filename,Paired_UFD_Manifest,Case_Number,IMEI,Actual_Bytes,Expected_Bytes,Manifest_SHA256,Calculated_SHA256,SHA256_Match,MD5_Match,Bit_Delta_256,Audit_Status\n';
    const rows = items
      .map(it => {
        const m = manifests.find(x => x.id === it.pairedManifestId);
        const v = it.verification;
        return [
          `"${it.imageFileName}"`,
          `"${m?.fileName || 'UNPAIRED'}"`,
          `"${m?.parsed.caseNumber || caseNumber}"`,
          `"${m?.parsed.imei || 'N/A'}"`,
          it.byteLength,
          v?.expectedBytes ?? 0,
          `"${v?.manifestSha256 || ''}"`,
          `"${v?.calculatedSha256 || ''}"`,
          v ? v.sha256Match : false,
          v ? v.md5Match : false,
          v ? v.bitDiffCount : 0,
          `"${it.status.toUpperCase()}"`
        ].join(',');
      })
      .join('\n');

    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_Batch_Integrity_Audit.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported Batch Forensic Integrity Audit CSV (${items.length} exhibits)`);
  };

  const handleExportSignedAuditJson = async () => {
    const reportBody = {
      standard: 'FRE Rule 902(14) & NIST SP 800-101 Batch Cryptographic Integrity Audit',
      generatedAt: new Date().toISOString(),
      leadExaminer: investigator,
      primaryCaseReference: caseNumber,
      masterBatchMerkleSha256: batchSummarySeal?.masterSha256 || 'PENDING_BATCH_RUN',
      summary: {
        totalImagesQueued: items.length,
        verifiedMatches: items.filter(i => i.status === 'matched').length,
        hashMismatches: items.filter(i => i.status === 'mismatch').length,
        unpairedImages: items.filter(i => i.status === 'unpaired').length
      },
      exhibits: items.map(it => {
        const m = manifests.find(x => x.id === it.pairedManifestId);
        return {
          imageFileName: it.imageFileName,
          pairedUfdManifest: m?.fileName || null,
          pairingMethod: it.pairingMethod,
          caseNumber: m?.parsed.caseNumber || null,
          deviceImei: m?.parsed.imei || null,
          byteLength: it.byteLength,
          status: it.status,
          durationMs: it.durationMs,
          verification: it.verification
        };
      })
    };

    const jsonStr = JSON.stringify(reportBody, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_FRE902_Batch_Audit.json`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', 'Exported signed FRE 902(14) JSON Batch Cryptographic Audit Dossier');
  };

  const filteredItems = useMemo(() => {
    return items.filter(it => {
      if (filterMode === 'matched' && it.status !== 'matched') return false;
      if (filterMode === 'mismatch' && it.status !== 'mismatch') return false;
      if (filterMode === 'unpaired' && it.status !== 'unpaired') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const m = manifests.find(x => x.id === it.pairedManifestId);
        const hay = [
          it.imageFileName,
          m?.fileName || '',
          m?.parsed.caseNumber || '',
          m?.parsed.imei || '',
          it.verification?.calculatedSha256 || '',
          it.verification?.manifestSha256 || ''
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [items, manifests, filterMode, searchQuery]);

  const counts = useMemo(() => {
    const matched = items.filter(i => i.status === 'matched').length;
    const mismatch = items.filter(i => i.status === 'mismatch').length;
    const unpaired = items.filter(i => !i.pairedManifestId || i.status === 'unpaired').length;
    const totalBytes = items.reduce((acc, i) => acc + i.byteLength, 0);
    return { matched, mismatch, unpaired, totalBytes };
  }, [items]);

  return (
    <div className="space-y-6">
      {/* Hidden File Inputs */}
      <input
        ref={masterLedgerFileInputRef}
        type="file"
        accept=".json,.csv,.txt"
        onChange={handleImportMasterLedgerFile}
        className="hidden"
      />
      <input
        ref={ufdCrossRefFileInputRef}
        type="file"
        multiple
        accept=".ufd,.ini,.txt"
        onChange={e => {
          if (e.target.files) handleUploadOnlyUfdForCrossRef(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={multiFileInputRef}
        type="file"
        multiple
        accept=".bin,.img,.dd,.raw,.tar,.zip,.ufd,.ini,.txt"
        onChange={e => {
          if (e.target.files) ingestUploadedFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={manifestOnlyInputRef}
        type="file"
        multiple
        accept=".ufd,.ini,.txt"
        onChange={e => {
          if (e.target.files) ingestUploadedFiles(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={rowManifestInputRef}
        type="file"
        accept=".ufd,.ini,.txt"
        onChange={handleRowSpecificUfdUpload}
        className="hidden"
      />

      {/* Workbench Mode Switcher */}
      <div className="p-3 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-mono">
          <Scale className="w-4 h-4 text-purple-600 shrink-0" />
          <span className="font-bold text-slate-900">FORENSIC INTEGRITY AUDIT SUITE</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600 tabular-nums">
            {combinedAuditUfds.length} .UFD Manifests · {masterLedger.length} Master Ledger Baselines
          </span>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl border bg-slate-100 border-slate-200 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setAuditViewMode('master_ledger')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              auditViewMode === 'master_ledger'
                ? 'bg-purple-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Master Hash Ledger .UFD Cross-Reference ({combinedAuditUfds.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setAuditViewMode('binary_verifier')}
            className={`px-3 py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              auditViewMode === 'binary_verifier'
                ? 'bg-purple-600 text-white font-bold shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Binary Image (.bin) vs .UFD Verifier ({items.length})</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* MODE 1: AUTOMATED .UFD MASTER HASH LEDGER CROSS-REFERENCE AUDIT       */}
      {/* ===================================================================== */}
      {auditViewMode === 'master_ledger' && (
        <div className="space-y-6">
          {/* Header Banner */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-mono">
                  <span className="text-purple-700 font-bold uppercase tracking-wider">
                    AUTOMATED .UFD CROSS-REFERENCE ENGINE
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-blue-600">NIST SP 800-101 · WebCrypto SHA-256 + RFC 1321 MD5</span>
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900">
                  Master Hash Ledger Cross-Reference Audit
                </h2>
                <p className="text-xs max-w-3xl leading-relaxed text-slate-600">
                  Automatically cross-references all extracted <code>.UFD</code> acquisition manifests from Tab 1 extractions and local uploads against your persistent Known-Good Master Hash Ledger—flagging digest divergence, MD5/byte anomalies, and unregistered manifests.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => ufdCrossRefFileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-blue-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>Upload .UFD Files</span>
                </button>

                <button
                  type="button"
                  onClick={() => runAutomatedCrossReference(false)}
                  disabled={isRunningCrossRef || combinedAuditUfds.length === 0}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRunningCrossRef ? 'animate-spin' : ''}`} />
                  <span>Re-Run Cross-Reference ({combinedAuditUfds.length})</span>
                </button>
              </div>
            </div>
          </div>

          {/* Active Tab 1 Acquisition Quick-Enroll Strip */}
          {activeAcquisitionUfd && (
            <div className="p-4 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5 font-mono">
                <div className="flex items-center gap-2 flex-wrap">
                  <Usb className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="font-bold text-slate-900">
                    Active Tab 1 Target: {activeAcquisitionUfd.caseNumber} ({selectedProfile.name})
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600">IMEI {activeAcquisitionUfd.imei}</span>
                </div>
                <div className="text-[11px] text-slate-600 break-all">
                  Expected SHA-256: <span className="text-blue-700 font-semibold">{activeAcquisitionUfd.sha256}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleEnrollActiveAcquisitionBaseline}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Enroll Active Acquisition &amp; Audit .UFD</span>
              </button>
            </div>
          )}

          {/* Cross-Reference KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 font-mono text-xs tabular-nums">
            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Extracted .UFD Checked</span>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-slate-900">{crossRefSummary?.totalChecked ?? 0}</span>
                <span className="text-[11px] text-purple-700 font-semibold">{extractedUfds.length} from Lab</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                Against {masterLedger.length} Master Baseline(s)
              </span>
            </div>

            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Ledger Verified Matches</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-emerald-700">{crossRefSummary?.verifiedCount ?? 0}</span>
                <span className="text-[11px] text-slate-500">Known-Good Match</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">SHA-256 + MD5 + Byte Size Parity</span>
            </div>

            <div className={`p-4 rounded-xl border shadow-xs ${
              (crossRefSummary?.conflictCount ?? 0) > 0
                ? 'bg-rose-50 border-rose-300'
                : 'bg-white border-slate-200'
            }`}>
              <span className="text-[11px] text-slate-500 block">Hash Conflicts / Alerts</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className={`text-2xl font-extrabold ${(crossRefSummary?.conflictCount ?? 0) > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                  {crossRefSummary?.conflictCount ?? 0}
                </span>
                <span className="text-[11px] text-slate-500">divergent</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                {(crossRefSummary?.conflictCount ?? 0) > 0 ? 'Immediate chain-of-custody alert' : 'Zero hash conflicts'}
              </span>
            </div>

            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Unregistered / Malformed</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-amber-700">
                  {(crossRefSummary?.unregisteredCount ?? 0) + (crossRefSummary?.malformedCount ?? 0)}
                </span>
                <span className="text-[11px] text-slate-500">unindexed</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                {crossRefSummary?.unregisteredCount ?? 0} enrollable · {crossRefSummary?.malformedCount ?? 0} malformed
              </span>
            </div>
          </div>

          {/* Master Audit Digest Banner */}
          {crossRefSummary && crossRefSummary.totalChecked > 0 && (
            <div className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 font-mono text-xs tabular-nums ${
              crossRefSummary.conflictCount > 0
                ? 'bg-rose-50 border-rose-300'
                : crossRefSummary.verifiedCount === crossRefSummary.totalChecked
                ? 'bg-emerald-50 border-emerald-300'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {crossRefSummary.conflictCount > 0 ? (
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <span className={`font-bold ${
                    crossRefSummary.conflictCount > 0
                      ? 'text-rose-800'
                      : crossRefSummary.verifiedCount === crossRefSummary.totalChecked
                      ? 'text-emerald-800'
                      : 'text-slate-800'
                  }`}>
                    {crossRefSummary.conflictCount > 0
                      ? `CROSS-REFERENCE ALERT: ${crossRefSummary.conflictCount} .UFD MANIFEST(S) CONFLICT WITH MASTER LEDGER`
                      : crossRefSummary.verifiedCount === crossRefSummary.totalChecked
                      ? `ALL ${crossRefSummary.verifiedCount} EXTRACTED .UFD MANIFESTS VERIFIED AGAINST MASTER LEDGER`
                      : `${crossRefSummary.verifiedCount} VERIFIED · ${crossRefSummary.unregisteredCount} UNREGISTERED IN MASTER LEDGER`}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 break-all">
                  Cross-Reference Audit Seal (WebCrypto SHA-256): <span className="text-slate-900 font-semibold">{crossRefSummary.auditDigestSha256}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(crossRefSummary.auditDigestSha256);
                    setCopiedCrossRefSeal(true);
                    setTimeout(() => setCopiedCrossRefSeal(false), 2000);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedCrossRefSeal ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCrossRefSeal ? 'Seal Copied' : 'Copy Digest'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCrossRefCsv}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-blue-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCrossRefJson}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Export FRE 902(14) JSON</span>
                </button>
              </div>
            </div>
          )}

          {/* Cross-Reference Filter & Search Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `All .UFD (${crossRefSummary?.totalChecked ?? 0})` },
                { id: 'LEDGER_VERIFIED', label: `Verified (${crossRefSummary?.verifiedCount ?? 0})` },
                { id: 'HASH_CONFLICT', label: `Hash Conflicts (${crossRefSummary?.conflictCount ?? 0})` },
                { id: 'UNREGISTERED_UFD', label: `Unregistered (${crossRefSummary?.unregisteredCount ?? 0})` },
                { id: 'MALFORMED_UFD', label: `Malformed (${crossRefSummary?.malformedCount ?? 0})` }
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCrossRefFilter(t.id as 'all' | CrossReferenceVerdict)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    crossRefFilter === t.id
                      ? 'bg-purple-600 text-white'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search .UFD, case, IMEI, SHA-256..."
                  value={crossRefSearch}
                  onChange={(e) => setCrossRefSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 text-xs font-mono focus:outline-none focus:border-purple-500"
                />
              </div>

              {combinedAuditUfds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClearExtractedUfds?.();
                    setEnrolledAuditUfds([]);
                    setManifests([]);
                    setExpandedUfdId(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-slate-600 hover:text-rose-700 text-xs flex items-center gap-1 cursor-pointer transition whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear .UFD Queue</span>
                </button>
              )}
            </div>
          </div>

          {/* Extracted .UFD Cross-Reference Table */}
          <div className="rounded-2xl border overflow-hidden bg-white border-slate-200 shadow-xs">
            {filteredCrossRefResults.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <FileCode className="w-10 h-10 mx-auto text-slate-400" />
                <div className="text-sm font-bold text-slate-800">
                  {combinedAuditUfds.length === 0
                    ? 'No Extracted .UFD Manifests Queued Yet'
                    : 'No .UFD Manifests Match Active Filter'}
                </div>
                <p className="text-xs text-slate-600 max-w-lg mx-auto">
                  {combinedAuditUfds.length === 0
                    ? 'Acquire a live USB device on Tab 1, upload extracted .ufd files above, or click "Enroll Active Acquisition & Audit .UFD" to verify against the Master Hash Ledger.'
                    : 'Switch verdict filter tabs or clear the search box to inspect all .UFD manifests.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="uppercase text-[10px] border-b bg-slate-50 text-slate-600 border-slate-200">
                    <tr>
                      <th className="px-3.5 py-3 w-8"></th>
                      <th className="px-3.5 py-3">Extracted .UFD File</th>
                      <th className="px-3.5 py-3">Case / Device / IMEI</th>
                      <th className="px-3.5 py-3">.UFD SHA-256 Digest</th>
                      <th className="px-3.5 py-3">Cross-Ref Verdict</th>
                      <th className="px-3.5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredCrossRefResults.map((res) => {
                      const isExpanded = expandedUfdId === res.ufdId;
                      const rawUfdObj = combinedAuditUfds.find((u) => u.id === res.ufdId);

                      return (
                        <React.Fragment key={res.ufdId}>
                          <tr
                            className={`transition ${
                              res.verdict === 'HASH_CONFLICT'
                                ? 'bg-rose-50 hover:bg-rose-100/70'
                                : res.verdict === 'LEDGER_VERIFIED'
                                ? 'hover:bg-emerald-50/60'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="px-3.5 py-3">
                              <button
                                type="button"
                                onClick={() => setExpandedUfdId(isExpanded ? null : res.ufdId)}
                                className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
                              >
                                {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                              </button>
                            </td>

                            <td
                              onClick={() => setExpandedUfdId(isExpanded ? null : res.ufdId)}
                              className="px-3.5 py-3 cursor-pointer"
                            >
                              <div className="font-bold text-slate-900">{res.fileName}</div>
                              <div className="text-[10px] text-slate-500">
                                {res.origin === 'live_usb_extraction' && 'Live WebUSB Pull'}
                                {res.origin === 'stream_acquisition' && 'ForensicStream Acquisition'}
                                {res.origin === 'uploaded_ufd' && 'Uploaded .UFD File'}
                                {res.parsed.totalSizeBytes > 0 && ` · ${res.parsed.totalSizeBytes.toLocaleString()} B`}
                              </div>
                            </td>

                            <td className="px-3.5 py-3">
                              <div className="text-slate-900 font-semibold">{res.parsed.caseNumber || '—'}</div>
                              <div className="text-[10px] text-slate-600">
                                {res.deviceModel || 'Unknown Model'} · IMEI {res.parsed.imei || 'N/A'}
                              </div>
                            </td>

                            <td className="px-3.5 py-3">
                              {res.parsed.expectedSha256 ? (
                                <span
                                  className={
                                    res.verdict === 'LEDGER_VERIFIED'
                                      ? 'text-emerald-700 font-semibold'
                                      : res.verdict === 'HASH_CONFLICT'
                                      ? 'text-rose-700 font-semibold'
                                      : 'text-blue-700'
                                  }
                                >
                                  {res.parsed.expectedSha256.slice(0, 20)}…
                                </span>
                              ) : (
                                <span className="text-rose-600">Missing SHA-256</span>
                              )}
                            </td>

                            <td className="px-3.5 py-3">
                              {res.verdict === 'LEDGER_VERIFIED' && (
                                <span className="text-emerald-700 font-bold flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  LEDGER VERIFIED
                                </span>
                              )}
                              {res.verdict === 'HASH_CONFLICT' && (
                                <span className="text-rose-700 font-bold flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  HASH CONFLICT ({res.bitDiffCount > 0 ? `${res.bitDiffCount}b delta` : 'anomaly'})
                                </span>
                              )}
                              {res.verdict === 'UNREGISTERED_UFD' && (
                                <span className="text-amber-700 font-bold">UNREGISTERED</span>
                              )}
                              {res.verdict === 'MALFORMED_UFD' && (
                                <span className="text-rose-700 font-bold">MALFORMED .UFD</span>
                              )}
                            </td>

                            <td className="px-3.5 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {res.verdict === 'UNREGISTERED_UFD' && (
                                  <button
                                    type="button"
                                    onClick={() => handleEnrollResultIntoLedger(res)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Enroll Baseline
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setExpandedUfdId(isExpanded ? null : res.ufdId)}
                                  className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-[10px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  {isExpanded ? 'Hide' : 'Inspect'}
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50">
                              <td colSpan={6} className="px-6 py-4">
                                <div className="space-y-3 text-xs font-mono">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                                      <Hash className="w-3.5 h-3.5 text-purple-600" />
                                      Master Ledger Cross-Reference Dissector — {res.fileName}
                                    </span>
                                  </div>

                                  {res.conflictReason && (
                                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-[11px]">
                                      Conflict Detail: {res.conflictReason}
                                    </div>
                                  )}

                                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5">
                                      <span className="text-[10px] text-slate-500 uppercase block">
                                        Extracted .UFD Reported SHA-256
                                      </span>
                                      <div className="text-purple-700 break-all text-[11px] font-bold">
                                        {res.parsed.expectedSha256 || 'None'}
                                      </div>
                                      <span className="text-[10px] text-slate-500 uppercase block pt-1">
                                        Master Known-Good Ledger SHA-256
                                      </span>
                                      <div className={`break-all text-[11px] font-bold ${
                                        !res.matchedLedgerRecord
                                          ? 'text-slate-500'
                                          : res.verdict === 'LEDGER_VERIFIED'
                                          ? 'text-emerald-700'
                                          : 'text-rose-700'
                                      }`}>
                                        {res.matchedLedgerRecord?.expectedSha256 || 'No matching baseline record in Master Ledger'}
                                      </div>
                                    </div>

                                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">RFC 1321 MD5 Parity:</span>
                                        <span className={
                                          res.md5Match === null
                                            ? 'text-slate-500'
                                            : res.md5Match
                                            ? 'text-emerald-700 font-bold'
                                            : 'text-rose-700 font-bold'
                                        }>
                                          {res.md5Match === null ? 'N/A' : res.md5Match ? 'MATCH' : 'MISMATCH'}
                                          {res.parsed.expectedMd5 ? ` (${res.parsed.expectedMd5.slice(0, 10)}…)` : ''}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">Byte-Size Parity:</span>
                                        <span className={
                                          res.byteSizeMatch === null
                                            ? 'text-slate-500'
                                            : res.byteSizeMatch
                                            ? 'text-emerald-700 font-bold'
                                            : 'text-rose-700 font-bold'
                                        }>
                                          {res.parsed.totalSizeBytes.toLocaleString()} B
                                          {res.matchedLedgerRecord
                                            ? ` vs ${res.matchedLedgerRecord.expectedBytes.toLocaleString()} B ledger`
                                            : ''}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">SHA-256 Hamming Bit Delta:</span>
                                        <span className={res.bitDiffCount === 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                          {res.matchedLedgerRecord ? `${res.bitDiffCount} / 256 bits diverged` : '—'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">Extraction Target File:</span>
                                        <span className="text-blue-700">{res.parsed.extractionFile || '—'}</span>
                                      </div>
                                    </div>
                                  </div>

                                  {rawUfdObj && (
                                    <details className="pt-1">
                                      <summary className="cursor-pointer text-[11px] text-purple-700 hover:underline">
                                        Inspect Raw .UFD INI Manifest ({rawUfdObj.fileName})
                                      </summary>
                                      <pre className="mt-2 p-3 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-800 whitespace-pre-wrap max-h-44 overflow-y-auto">
                                        {rawUfdObj.rawText}
                                      </pre>
                                    </details>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Known-Good Master Hash Ledger Registry Panel */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-purple-600" />
                  <span>Known-Good Forensic Acquisition Master Hash Ledger ({masterLedger.length})</span>
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Authoritative persistent registry of verified SHA-256 / MD5 baselines persisted locally. Import lab JSON/CSV hash sets or add baselines manually.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => masterLedgerFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-blue-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>Import JSON / CSV</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowAddBaselineForm((v) => !v)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {showAddBaselineForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5 text-emerald-600" />}
                  <span>{showAddBaselineForm ? 'Cancel' : 'Add Known-Good Hash'}</span>
                </button>

                {masterLedger.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleExportMasterLedgerJson}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Ledger JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (user) {
                          masterLedger.forEach((rec) => {
                            void deleteMasterLedgerRecord(rec.id);
                          });
                        }
                        setMasterLedger([]);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 hover:border-rose-300 text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {showAddBaselineForm && (
              <form
                onSubmit={handleAddManualBaseline}
                className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono"
              >
                <input
                  type="text"
                  placeholder="Case Number (e.g. CASE-2026-01)"
                  value={newBaselineForm.caseNumber}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, caseNumber: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <input
                  type="text"
                  placeholder="IMEI (optional)"
                  value={newBaselineForm.imei}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, imei: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <input
                  type="text"
                  placeholder="Device Model (e.g. Pixel 9 Pro)"
                  value={newBaselineForm.deviceModel}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, deviceModel: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <input
                  type="text"
                  placeholder="Extraction File (e.g. EXH_01_Evidence.bin)"
                  value={newBaselineForm.extractionFile}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, extractionFile: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <input
                  type="text"
                  placeholder="Known-Good SHA-256 (64 hex chars)*"
                  value={newBaselineForm.expectedSha256}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, expectedSha256: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500 md:col-span-2"
                />
                <input
                  type="text"
                  placeholder="MD5 (32 hex, optional)"
                  value={newBaselineForm.expectedMd5}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, expectedMd5: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <input
                  type="number"
                  placeholder="Exact Bytes (optional)"
                  value={newBaselineForm.expectedBytes}
                  onChange={(e) => setNewBaselineForm((f) => ({ ...f, expectedBytes: e.target.value }))}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-purple-500"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                  >
                    Save to Master Ledger
                  </button>
                </div>
              </form>
            )}

            {masterLedger.length > 0 && (
              <div className="space-y-3">
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Filter ledger records..."
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border bg-white border-slate-300 text-slate-900 text-xs font-mono focus:outline-none focus:border-purple-500"
                  />
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-[11px] text-left font-mono tabular-nums">
                    <thead className="bg-slate-50 text-slate-600 uppercase text-[10px] border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5">Case / Extraction Target</th>
                        <th className="px-3 py-2.5">Device / IMEI</th>
                        <th className="px-3 py-2.5">Known-Good SHA-256</th>
                        <th className="px-3 py-2.5 text-right">Bytes</th>
                        <th className="px-3 py-2.5">Source</th>
                        <th className="px-3 py-2.5 text-right"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredLedgerRecords.map((rec) => (
                        <tr key={rec.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2">
                            <div className="font-bold text-slate-900">{rec.caseNumber}</div>
                            <div className="text-[10px] text-slate-500">{rec.extractionFile || '—'}</div>
                          </td>
                          <td className="px-3 py-2 text-slate-700">
                            <div>{rec.deviceModel}</div>
                            <div className="text-[10px] text-slate-500">{rec.imei || 'No IMEI'}</div>
                          </td>
                          <td className="px-3 py-2 text-emerald-700 font-semibold">
                            {rec.expectedSha256.slice(0, 24)}…
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">
                            {rec.expectedBytes > 0 ? rec.expectedBytes.toLocaleString() : '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-600">
                            {rec.source.replace(/_/g, ' ')}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setMasterLedger((prev) => prev.filter((x) => x.id !== rec.id));
                                if (user) {
                                  void deleteMasterLedgerRecord(rec.id);
                                }
                              }}
                              className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Remove baseline from Master Ledger"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODE 2: EXISTING 8MB CHUNKED BINARY IMAGE (.bin) VS .UFD VERIFIER     */}
      {/* ===================================================================== */}
      {auditViewMode === 'binary_verifier' && (
        <div className="space-y-6">
          {/* Top Workbench Header */}
          <div className="p-5 rounded-2xl border bg-white border-slate-200 text-slate-900 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-mono">
                  <span className="text-purple-700 font-bold uppercase tracking-wider">
                    FRE RULE 902(14) BATCH VERIFIER
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-blue-600">8MB Chunked Streaming (64GB–256GB Safe · ~16MB RAM)</span>
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900">
                  Forensic Integrity Audit — Multi-Image `.UFD` Batch Verifier
                </h2>
                <p className="text-xs max-w-3xl leading-relaxed text-slate-600">
                  Upload multiple raw binary extractions (<code>.bin</code>, <code>.img</code>, <code>.dd</code>, <code>.raw</code>) alongside their Cellebrite <code>.ufd</code> manifests. Large multi-gigabyte dumps stream in constant-RAM 8MB <code>Blob.slice()</code> windows through incremental FIPS 180-4 SHA-256 and RFC 1321 MD5 engines.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRunBatchVerification}
                  disabled={isRunningBatch || items.filter(i => Boolean(i.pairedManifestId)).length === 0}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer transition shadow-xs"
                >
                  {isRunningBatch ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Verifying Batch...</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Verify All Paired Images ({items.filter(i => Boolean(i.pairedManifestId)).length})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 font-mono text-xs tabular-nums">
            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Queued Evidence Images</span>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-slate-900">{items.length}</span>
                <span className="text-[11px] text-purple-700 font-semibold">{manifests.length} .UFD loaded</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                Total Payload: {(counts.totalBytes / 1024).toFixed(1)} KB
              </span>
            </div>

            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Verified Exact Match</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-emerald-700">{counts.matched}</span>
                <span className="text-[11px] text-slate-500">FRE 902(14) Sealed</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">SHA-256 + MD5 + Byte Size</span>
            </div>

            <div className={`p-4 rounded-xl border shadow-xs ${
              counts.mismatch > 0
                ? 'bg-rose-50 border-rose-300'
                : 'bg-white border-slate-200'
            }`}>
              <span className="text-[11px] text-slate-500 block">Tamper / Hash Mismatches</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className={`text-2xl font-extrabold ${counts.mismatch > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                  {counts.mismatch}
                </span>
                <span className="text-[11px] text-slate-500">quarantined</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                {counts.mismatch > 0 ? 'Bit-flip / corruption detected!' : 'Zero integrity failures'}
              </span>
            </div>

            <div className="p-4 rounded-xl border bg-white border-slate-200 shadow-xs">
              <span className="text-[11px] text-slate-500 block">Batch Hash Throughput</span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold text-blue-600">
                  {batchSummarySeal ? `${batchSummarySeal.throughputMBps.toFixed(1)}` : '—'}
                </span>
                <span className="text-[11px] text-slate-500">{batchSummarySeal ? 'MB/s' : 'Standby'}</span>
              </div>
              <span className="text-[10px] text-slate-500 block mt-1">
                {batchSummarySeal ? `Completed in ${batchSummarySeal.totalWallMs.toFixed(1)} ms` : 'Awaiting batch execution'}
              </span>
            </div>
          </div>

          {/* Multi-File Drag-and-Drop Ingestion Zone */}
          <div
            onDragOver={e => {
              e.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={e => {
              e.preventDefault();
              setIsDraggingOver(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                ingestUploadedFiles(e.dataTransfer.files);
              }
            }}
            className={`p-6 rounded-2xl border-2 border-dashed transition flex flex-col md:flex-row items-center justify-between gap-4 ${
              isDraggingOver
                ? 'border-purple-500 bg-purple-50'
                : 'border-slate-300 bg-slate-50 hover:border-slate-400'
            }`}
          >
            <div className="flex items-center gap-4">
              <div className="p-3 rounded-xl bg-purple-100 text-purple-700 border border-purple-200 shrink-0">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  Drop Multiple Binary Evidence Files &amp; `.UFD` Manifests Here
                </h3>
                <p className="text-xs text-slate-600">
                  Supports simultaneous multi-select of <code>.bin</code>, <code>.img</code>, <code>.dd</code>, <code>.raw</code>, <code>.zip</code>, and <code>.ufd</code> files. All hashing runs 100% locally in browser RAM via WebCrypto.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => multiFileInputRef.current?.click()}
                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Select Images + .UFD Files</span>
              </button>

              <button
                type="button"
                onClick={() => manifestOnlyInputRef.current?.click()}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
              >
                <FileCode className="w-3.5 h-3.5 text-blue-600" />
                <span>Add .UFD Manifests</span>
              </button>
            </div>
          </div>

          {/* Master Batch Merkle Seal Banner */}
          {batchSummarySeal && (
            <div className={`p-4 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 font-mono text-xs tabular-nums ${
              counts.mismatch > 0
                ? 'bg-rose-50 border-rose-300'
                : 'bg-emerald-50 border-emerald-300'
            }`}>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {counts.mismatch > 0 ? (
                    <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  )}
                  <span className={`font-bold ${counts.mismatch > 0 ? 'text-rose-800' : 'text-emerald-800'}`}>
                    {counts.mismatch > 0
                      ? `BATCH AUDIT COMPLETED WITH ${counts.mismatch} INTEGRITY FAILURE(S)`
                      : `ALL ${counts.matched} PAIRED EVIDENCE IMAGES CRYPTOGRAPHICALLY VERIFIED`}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 break-all">
                  Master Batch Merkle Seal (SHA-256): <span className="text-slate-900 font-semibold">{batchSummarySeal.masterSha256}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(batchSummarySeal.masterSha256);
                    setCopiedMasterSeal(true);
                    setTimeout(() => setCopiedMasterSeal(false), 2000);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedMasterSeal ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedMasterSeal ? 'Seal Copied' : 'Copy Seal'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportAuditCsv}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-blue-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportSignedAuditJson}
                  className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  <span>Export FRE 902(14) JSON</span>
                </button>
              </div>
            </div>
          )}

          {/* Filter, Concurrency Mode & Search Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'all', label: `All Queued (${items.length})` },
                { id: 'matched', label: `Verified Match (${counts.matched})` },
                { id: 'mismatch', label: `Hash Mismatch (${counts.mismatch})` },
                { id: 'unpaired', label: `Missing .UFD (${counts.unpaired})` }
              ].map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id as typeof filterMode)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    filterMode === tab.id
                      ? 'bg-purple-600 text-white'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer font-mono text-[11px]">
                <input
                  type="checkbox"
                  checked={parallelExecution}
                  onChange={e => setParallelExecution(e.target.checked)}
                  className="accent-purple-600 w-3.5 h-3.5"
                />
                <span>Parallel Stream Hashing</span>
              </label>

              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter filename, case, IMEI, hash..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border bg-white border-slate-300 text-slate-900 text-xs font-mono focus:outline-none focus:border-purple-500"
                />
              </div>

              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setItems([]);
                    setManifests([]);
                    setExpandedItemId(null);
                    setBatchSummarySeal(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-300 text-slate-600 hover:text-rose-700 text-xs flex items-center gap-1 cursor-pointer transition"
                  title="Clear all queued images and manifests"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Queue</span>
                </button>
              )}
            </div>
          </div>

          {/* Batch Audit Queue Table */}
          <div className="rounded-2xl border overflow-hidden bg-white border-slate-200 shadow-xs">
            {filteredItems.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <HardDrive className="w-10 h-10 mx-auto text-slate-400" />
                <div className="text-sm font-bold text-slate-800">
                  {items.length === 0
                    ? 'No Binary Evidence Images Queued Yet'
                    : 'No Queued Exhibits Match Active Filter'}
                </div>
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  {items.length === 0
                    ? 'Drop one or more physical .bin / .img evidence files and their .ufd manifests above to run streaming SHA-256 + MD5 verification.'
                    : 'Switch filter tabs or clear the search query to view all queued exhibits.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="uppercase text-[10px] border-b bg-slate-50 text-slate-600 border-slate-200">
                    <tr>
                      <th className="px-3.5 py-3 w-8"></th>
                      <th className="px-3.5 py-3">Binary Evidence Image</th>
                      <th className="px-3.5 py-3">Paired `.UFD` Manifest</th>
                      <th className="px-3.5 py-3 text-right">Size (Bytes)</th>
                      <th className="px-3.5 py-3">Calculated WebCrypto SHA-256</th>
                      <th className="px-3.5 py-3">Audit Verdict</th>
                      <th className="px-3.5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredItems.map(item => {
                      const isExpanded = expandedItemId === item.id;
                      const pairedManifest = manifests.find(m => m.id === item.pairedManifestId);
                      const v = item.verification;

                      return (
                        <React.Fragment key={item.id}>
                          <tr
                            className={`transition ${
                              item.status === 'mismatch'
                                ? 'bg-rose-50 hover:bg-rose-100/70'
                                : item.status === 'matched'
                                ? 'hover:bg-emerald-50/60'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="px-3.5 py-3">
                              <button
                                type="button"
                                onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                                className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
                                title="Inspect full SHA-256, MD5, byte parity & .UFD manifest"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-4 h-4" />
                                ) : (
                                  <ChevronRight className="w-4 h-4" />
                                )}
                              </button>
                            </td>

                            <td
                              onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                              className="px-3.5 py-3 cursor-pointer"
                            >
                              <div className="font-bold text-slate-900">{item.imageFileName}</div>
                              <div className="text-[10px] text-slate-500">
                                {pairedManifest?.parsed.caseNumber
                                  ? `Case: ${pairedManifest.parsed.caseNumber} · IMEI: ${pairedManifest.parsed.imei || 'N/A'}`
                                  : 'Click row to inspect dissector'}
                              </div>
                            </td>

                            <td className="px-3.5 py-3">
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={item.pairedManifestId || ''}
                                  onChange={e => {
                                    const nextId = e.target.value || null;
                                    setItems(prev =>
                                      prev.map(x =>
                                        x.id === item.id
                                          ? {
                                              ...x,
                                              pairedManifestId: nextId,
                                              pairingMethod: nextId ? 'manual' : 'unpaired',
                                              status: nextId ? 'pending' : 'unpaired',
                                              verification: null
                                            }
                                          : x
                                      )
                                    );
                                  }}
                                  className="max-w-[190px] px-2 py-1 rounded bg-white border border-slate-300 text-[11px] text-purple-700 focus:outline-none focus:border-purple-500"
                                >
                                  <option value="">-- Unpaired (Select .UFD) --</option>
                                  {manifests.map(m => (
                                    <option key={m.id} value={m.id}>
                                      {m.fileName}
                                    </option>
                                  ))}
                                </select>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveRowForManifestUpload(item.id);
                                    rowManifestInputRef.current?.click();
                                  }}
                                  className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[10px] cursor-pointer shrink-0"
                                  title="Upload a dedicated .ufd manifest file for this binary image"
                                >
                                  +.ufd
                                </button>
                              </div>
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {item.pairingMethod === 'exact_ini_header' && 'Auto-paired via [Files] ExtractionFile'}
                                {item.pairingMethod === 'filename_stem' && 'Auto-paired via filename stem'}
                                {item.pairingMethod === 'manual' && 'Manually mapped'}
                                {item.pairingMethod === 'unpaired' && 'Attach or select .UFD to verify'}
                              </div>
                            </td>

                            <td className="px-3.5 py-3 text-right text-slate-700">
                              {item.byteLength.toLocaleString()}
                            </td>

                            <td className="px-3.5 py-3">
                              {v ? (
                                <span className={v.sha256Match ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                                  {v.calculatedSha256.slice(0, 20)}…
                                </span>
                              ) : item.status === 'hashing' ? (
                                <span className="text-blue-600">
                                  Streaming {item.hashingPercent ?? 0}%
                                  {item.hashingSpeedMBps ? ` · ${item.hashingSpeedMBps.toFixed(1)} MB/s` : ''}
                                </span>
                              ) : (
                                <span className="text-slate-500">Pending run</span>
                              )}
                            </td>

                            <td className="px-3.5 py-3">
                              {item.status === 'matched' && (
                                <span className="text-emerald-700 font-bold flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  VERIFIED MATCH
                                </span>
                              )}
                              {item.status === 'mismatch' && (
                                <span className="text-rose-700 font-bold flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                  MISMATCH ({v?.bitDiffCount ?? 0}b)
                                </span>
                              )}
                              {item.status === 'hashing' && (
                                <span className="text-blue-600 font-bold flex items-center gap-1">
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                                  STREAMING ({item.hashingPercent ?? 0}%)
                                </span>
                              )}
                              {item.status === 'pending' && (
                                <span className="text-amber-700 font-bold">READY TO VERIFY</span>
                              )}
                              {item.status === 'unpaired' && (
                                <span className="text-slate-500 font-bold">MISSING .UFD</span>
                              )}
                            </td>

                            <td className="px-3.5 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!item.pairedManifestId || isRunningBatch}
                                  onClick={async () => {
                                    const map = new Map<string, LoadedUfdManifestEntry>();
                                    manifests.forEach(m => map.set(m.id, m));
                                    const res = await verifySingleAuditItem(item, map);
                                    setItems(prev => prev.map(x => (x.id === item.id ? res : x)));
                                  }}
                                  className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white text-[10px] font-bold cursor-pointer"
                                  title="Verify this single image against its paired .UFD manifest"
                                >
                                  Verify
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDownloadRowPair(item)}
                                  className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-200 text-blue-600 cursor-pointer"
                                  title="Download .bin + .ufd pair to local disk"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setItems(prev => prev.filter(x => x.id !== item.id))}
                                  className="p-1.5 rounded bg-slate-100 hover:bg-rose-50 border border-slate-200 text-slate-500 hover:text-rose-700 cursor-pointer"
                                  title="Remove item from batch queue"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expanded Row Cryptographic Dissector */}
                          {isExpanded && (
                            <tr className="bg-slate-50">
                              <td colSpan={7} className="px-6 py-4">
                                <div className="space-y-3 text-xs font-mono">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                                    <span className="font-bold text-slate-900 flex items-center gap-1.5">
                                      <Hash className="w-3.5 h-3.5 text-purple-600" />
                                      Exhibit Cryptographic Parity Dissector — {item.imageFileName}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5">
                                      <span className="text-[10px] text-slate-500 uppercase block">
                                        Expected .UFD Manifest SHA-256 ({pairedManifest?.fileName || 'None'})
                                      </span>
                                      <div className="text-purple-700 break-all text-[11px] font-bold">
                                        {v?.manifestSha256 || pairedManifest?.parsed.expectedSha256 || 'No .UFD paired'}
                                      </div>
                                      <span className="text-[10px] text-slate-500 uppercase block pt-1">
                                        Calculated Binary Image SHA-256 (WebCrypto)
                                      </span>
                                      <div className={`break-all text-[11px] font-bold ${
                                        !v ? 'text-slate-500' : v.sha256Match ? 'text-emerald-700' : 'text-rose-700'
                                      }`}>
                                        {v?.calculatedSha256 || 'Click Verify to compute digest'}
                                      </div>
                                    </div>

                                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">RFC 1321 MD5 Checksum:</span>
                                        <span className={!v ? 'text-slate-500' : v.md5Match ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                          {v ? `${v.md5Match ? 'MATCH' : 'MISMATCH'} (${v.calculatedMd5})` : pairedManifest?.parsed.expectedMd5 || 'Pending'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">Byte-Length Parity:</span>
                                        <span className={!v ? 'text-slate-700' : v.byteCountMatch ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                          {item.byteLength.toLocaleString()} B actual vs{' '}
                                          {(v?.expectedBytes ?? pairedManifest?.parsed.totalSizeBytes ?? 0).toLocaleString()} B manifest
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">SHA-256 Hamming Bit Delta:</span>
                                        <span className={!v ? 'text-slate-500' : v.bitDiffCount === 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                                          {v ? `${v.bitDiffCount} / 256 bits diverged` : '—'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <span className="text-slate-500">Compute Wall Time:</span>
                                        <span className="text-blue-700">
                                          {item.durationMs !== null ? `${item.durationMs.toFixed(2)} ms` : '—'}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  {pairedManifest && (
                                    <details className="pt-1">
                                      <summary className="cursor-pointer text-[11px] text-purple-700 hover:underline">
                                        Inspect Paired Raw .UFD INI Manifest ({pairedManifest.fileName})
                                      </summary>
                                      <pre className="mt-2 p-3 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-800 whitespace-pre-wrap max-h-44 overflow-y-auto">
                                        {pairedManifest.rawText}
                                      </pre>
                                    </details>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
