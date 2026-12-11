/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import initSqlJs, { Database, SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import {
  Database as DatabaseIcon,
  UploadCloud,
  Play,
  Download,
  FileCode,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Table,
  Terminal,
  Sparkles,
  Trash2,
  FolderArchive,
  Cpu,
  ChevronRight,
  ChevronDown,
  Bookmark,
  Copy,
  Check,
  SlidersHorizontal,
  ArrowUpDown,
  Clock,
  Lock,
  Layers,
  X,
  MapPin,
  BarChart3,
  Zap
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { computeSha256Hex } from '../utils/ufdStreamVerifier';
import {
  parseAndroidBackupArchive,
  type ExtractedAbFileEntry,
} from '../utils/androidBackupParser';
import {
  carveSqliteDeletedAndFreelistPages,
  type SqliteDeepCarveReport,
} from '../utils/forensicMerkleEngine';
import {
  validateReadOnlySql,
  buildSelectSqlFromBuilder,
  decodeForensicTimestampCandidates,
  formatBlobHexPreview,
  formatQueryResultsAsCsv,
  quoteSqliteIdent,
  type SelectBuilderOptions,
} from '../utils/sqliteExplorerHelpers';
import { EvidenceArchiveCryptoVault } from './EvidenceArchiveCryptoVault';
import { generateRule702SqlitePdfReport } from '../utils/forensicPdfReportGenerator';
import { encryptForensicArchive, generateForensicSessionKey } from '../utils/forensicArchiveCrypto';
import { useFirebaseAuth } from '../contexts/FirebaseAuthContext';
import {
  subscribeSavedSqlQueries,
  saveSavedSqlQuery,
  deleteSavedSqlQuery,
  saveArchiveManifest,
} from '../services/firestoreSyncService';

interface SqliteForensicWasmViewerProps {
  caseNumber: string;
  investigator: string;
  onLogTelemetry?: (level: 'info' | 'success' | 'warn' | 'action', msg: string, cmd?: string) => void;
}

interface SqliteColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: boolean;
  pk: boolean;
}

interface SqliteTableInfo {
  name: string;
  ddl: string;
  rowCount: number;
  columns: SqliteColumnInfo[];
}

interface MountedDatabaseEntry {
  id: string;
  fileName: string;
  byteLength: number;
  sha256: string;
  sourceLabel: string;
  bytes: Uint8Array;
}

interface SavedSqlQuery {
  id: string;
  name: string;
  sql: string;
  createdAt: string;
}

interface QueryAuditRecord {
  id: string;
  timestampIso: string;
  databaseFile: string;
  databaseSha256: string;
  sqlStatement: string;
  rowCount: number;
  elapsedMs: number;
}

interface ParsedWalSummary {
  fileName: string;
  byteLength: number;
  sha256: string;
  magicHex: string;
  endianness: 'big_endian_0x377f0682' | 'little_endian_0x377f0683' | 'unknown';
  formatVersion: number;
  pageSize: number;
  checkpointSeq: number;
  estimatedFrames: number;
  recoveredStrings: string[];
}

type SqlCellRaw = string | number | Uint8Array | null;

const SAVED_QUERIES_STORAGE_KEY = 'forensicstage_saved_sql_queries_v1';

const PRESET_TRIAGE_PACKS = [
  {
    id: 'sms_timeline',
    label: 'ALEAPP: SMS / MMS',
    sql: 'SELECT _id, address, datetime(date/1000, "unixepoch") AS utc_time, CASE type WHEN 1 THEN "RECEIVED" WHEN 2 THEN "SENT" ELSE "DRAFT_OR_OTHER" END AS direction, body FROM sms ORDER BY date DESC LIMIT 200;',
  },
  {
    id: 'call_log',
    label: 'ALEAPP: Call Logs',
    sql: 'SELECT _id, number, cached_name, datetime(date/1000, "unixepoch") AS utc_time, duration AS duration_sec, CASE type WHEN 1 THEN "INCOMING" WHEN 2 THEN "OUTGOING" WHEN 3 THEN "MISSED" ELSE "OTHER" END AS call_type FROM calls ORDER BY date DESC LIMIT 200;',
  },
  {
    id: 'wa_chats',
    label: 'ALEAPP: WhatsApp / Signal',
    sql: 'SELECT msg_id, chat_jid, sender_jid, datetime(timestamp_ms/1000, "unixepoch") AS utc_time, text_data, deleted_flag FROM wa_messages ORDER BY timestamp_ms DESC LIMIT 200;',
  },
  {
    id: 'location_timeline',
    label: 'ALEAPP: Location History',
    sql: 'SELECT _id, latitude, longitude, accuracy_m, provider, datetime(timestamp_ms/1000, "unixepoch") AS utc_time, wifi_ssid, cell_id, location_label FROM location_history ORDER BY timestamp_ms ASC LIMIT 200;',
  },
  {
    id: 'ios_manifest',
    label: 'iLEAPP: iOS Manifest.db Map',
    sql: 'SELECT fileID, domain, relativePath, flags FROM Files ORDER BY domain, relativePath LIMIT 300;',
  },
  {
    id: 'chrome_history',
    label: 'Browser URLs & Visits',
    sql: 'SELECT id, url, title, visit_count, last_visit_time FROM urls ORDER BY last_visit_time DESC LIMIT 200;',
  },
  {
    id: 'schema_master',
    label: 'Full Schema & Index DDL',
    sql: 'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name;',
  },
];

function extractPrintableAsciiAndUtf8Strings(bytes: Uint8Array, minLen = 7, maxResults = 40): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  let current = '';

  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      current += String.fromCharCode(b);
    } else {
      if (current.length >= minLen) {
        const clean = current.trim();
        if (clean.length >= minLen && !seen.has(clean)) {
          seen.add(clean);
          results.push(clean);
          if (results.length >= maxResults) break;
        }
      }
      current = '';
    }
  }
  if (current.length >= minLen && results.length < maxResults) {
    const clean = current.trim();
    if (!seen.has(clean)) results.push(clean);
  }
  return results;
}

export const SqliteForensicWasmViewer: React.FC<SqliteForensicWasmViewerProps> = ({
  caseNumber,
  investigator,
  onLogTelemetry,
}) => {
  const [sqlEngine, setSqlEngine] = useState<SqlJsStatic | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [dbInstance, setDbInstance] = useState<Database | null>(null);
  const [dbFileName, setDbFileName] = useState<string>('');
  const [dbByteSize, setDbByteSize] = useState<number>(0);
  const [dbSha256, setDbSha256] = useState<string>('');
  const [mountedDatabases, setMountedDatabases] = useState<MountedDatabaseEntry[]>([]);

  const [tables, setTables] = useState<SqliteTableInfo[]>([]);
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [schemaSearch, setSchemaSearch] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<string>('');
  const [showDdlModalTable, setShowDdlModalTable] = useState<SqliteTableInfo | null>(null);

  // SQL Explorer Workspace state
  const [explorerMode, setExplorerMode] = useState<'sql_editor' | 'visual_builder' | 'saved_history'>('sql_editor');
  const [sqlQuery, setSqlQuery] = useState<string>('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name;');
  const [queryError, setQueryError] = useState<string | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const [copiedSql, setCopiedSql] = useState<boolean>(false);

  // Visual SELECT Query Builder state
  const [builderTable, setBuilderTable] = useState<string>('');
  const [builderColumns, setBuilderColumns] = useState<string[]>([]);
  const [builderWhereCol, setBuilderWhereCol] = useState<string>('');
  const [builderWhereOp, setBuilderWhereOp] = useState<NonNullable<SelectBuilderOptions['whereOp']>>('LIKE');
  const [builderWhereVal, setBuilderWhereVal] = useState<string>('');
  const [builderOrderCol, setBuilderOrderCol] = useState<string>('');
  const [builderOrderDir, setBuilderOrderDir] = useState<'ASC' | 'DESC'>('DESC');
  const [builderLimit, setBuilderLimit] = useState<number>(200);

  // Saved Custom Queries
  const [savedQueryName, setSavedQueryName] = useState<string>('');
  const [savedQueries, setSavedQueries] = useState<SavedSqlQuery[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_QUERIES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore storage read error
    }
    return [];
  });

  // Result grid + sorting + row detail inspector + visual analyzer
  const [resultViewMode, setResultViewMode] = useState<'table' | 'visualize'>('table');
  const [selectedGeoPointIdx, setSelectedGeoPointIdx] = useState<number | null>(null);
  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<SqlCellRaw[][]>([]);
  const [rowSearch, setRowSearch] = useState<string>('');
  const [sortColIdx, setSortColIdx] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);

  const [auditLedger, setAuditLedger] = useState<QueryAuditRecord[]>([]);
  const [walSummary, setWalSummary] = useState<ParsedWalSummary | null>(null);
  const [abFiles, setAbFiles] = useState<ExtractedAbFileEntry[]>([]);
  const [abMeta, setAbMeta] = useState<{ fileName: string; version: number; compressed: boolean } | null>(null);
  const [carveReport, setCarveReport] = useState<SqliteDeepCarveReport | null>(null);
  const [isLoadingSample, setIsLoadingSample] = useState<boolean>(false);

  // Real-time live SELECT execution state
  const [liveAutoRun, setLiveAutoRun] = useState<boolean>(true);
  const [liveStatus, setLiveStatus] = useState<'idle' | 'typing' | 'synced' | 'syntax_wait' | 'blocked'>('idle');
  const [liveDiagnostic, setLiveDiagnostic] = useState<string | null>(null);
  const [showArchiveVault, setShowArchiveVault] = useState<boolean>(false);

  const { user } = useFirebaseAuth();
  const [quickSealBanner, setQuickSealBanner] = useState<{
    fileName: string;
    sessionKey: string;
    sha256: string;
  } | null>(null);
  const [copiedSealKey, setCopiedSealKey] = useState<boolean>(false);

  const dbInputRef = useRef<HTMLInputElement | null>(null);
  const walInputRef = useRef<HTMLInputElement | null>(null);
  const abInputRef = useRef<HTMLInputElement | null>(null);
  const sqlTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasAutoMountedRef = useRef<boolean>(false);
  const lastExecutedSqlRef = useRef<string>('');

  useEffect(() => {
    if (!user || !user.emailVerified) return;
    return subscribeSavedSqlQueries(user.uid, (cloudQueries) => {
      setSavedQueries((prev) => {
        const merged = new Map<string, SavedSqlQuery>();
        cloudQueries.forEach((cq) => {
          merged.set(cq.id, {
            id: cq.id,
            name: cq.name,
            sql: cq.sql,
            createdAt: cq.createdAtIso || new Date().toISOString(),
          });
        });
        prev.forEach((lq) => {
          if (!merged.has(lq.id)) merged.set(lq.id, lq);
        });
        return Array.from(merged.values()).slice(0, 40);
      });
    });
  }, [user]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const SQL = await initSqlJs({
          locateFile: () => sqlWasmUrl,
        });
        if (mounted) {
          setSqlEngine(SQL);
        }
      } catch (err: any) {
        if (mounted) {
          setEngineError(err?.message || 'Failed to initialize SQLite WebAssembly engine.');
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_QUERIES_STORAGE_KEY, JSON.stringify(savedQueries));
    } catch {
      // ignore quota errors
    }
  }, [savedQueries]);

  const refreshSchemaAndRun = (db: Database, fileName: string, sha256: string, initialSql: string) => {
    const masterRes = db.exec(`SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name;`);
    const discovered: SqliteTableInfo[] = [];

    if (masterRes.length > 0) {
      for (const row of masterRes[0].values) {
        const tName = String(row[0]);
        const ddl = String(row[1] || '');
        const safeName = quoteSqliteIdent(tName);
        let cnt = 0;
        const cols: SqliteColumnInfo[] = [];

        try {
          const cRes = db.exec(`SELECT COUNT(*) FROM ${safeName};`);
          if (cRes.length > 0 && cRes[0].values.length > 0) {
            cnt = Number(cRes[0].values[0][0]) || 0;
          }
        } catch {
          cnt = 0;
        }

        try {
          const pragmaRes = db.exec(`PRAGMA table_info(${safeName});`);
          if (pragmaRes.length > 0) {
            for (const colRow of pragmaRes[0].values) {
              cols.push({
                cid: Number(colRow[0]),
                name: String(colRow[1]),
                type: String(colRow[2] || 'ANY'),
                notnull: Number(colRow[3]) === 1,
                pk: Number(colRow[5]) > 0,
              });
            }
          }
        } catch {
          // ignore PRAGMA errors
        }

        discovered.push({ name: tName, ddl, rowCount: cnt, columns: cols });
      }
    }

    setTables(discovered);
    if (discovered.length > 0) {
      setSelectedTable(discovered[0].name);
      setBuilderTable(discovered[0].name);
      setBuilderColumns([]);
      setBuilderWhereCol('');
      setBuilderOrderCol(discovered[0].columns[0]?.name || '');
      setExpandedTables({ [discovered[0].name]: true });
    } else {
      setSelectedTable('');
      setBuilderTable('');
      setBuilderColumns([]);
    }

    executeSqlQuery(db, fileName, sha256, initialSql);
  };

  const executeSqlQuery = (
    targetDb: Database | null,
    fileName: string,
    sha256: string,
    queryText: string,
    options?: { silentTelemetry?: boolean; isLive?: boolean }
  ) => {
    if (!targetDb) return;
    const isLive = Boolean(options?.isLive);

    const guard = validateReadOnlySql(queryText);
    if (!guard.valid) {
      setLiveStatus('blocked');
      setLiveDiagnostic(guard.reason || 'Blocked non-SELECT SQL query.');
      setQueryError(guard.reason || 'Blocked non-SELECT SQL query.');
      if (!isLive && !options?.silentTelemetry) {
        onLogTelemetry?.('warn', `[SQLite Explorer] Blocked non-read-only SQL (${guard.statementType}): ${guard.reason}`, queryText.trim());
      }
      return;
    }

    const t0 = performance.now();

    try {
      const res = targetDb.exec(queryText);
      const elapsedMs = Math.max(0.1, performance.now() - t0);
      setLastElapsedMs(elapsedMs);
      setQueryError(null);
      setLiveDiagnostic(null);
      setLiveStatus('synced');
      setSelectedRowIdx(null);
      setSortColIdx(null);
      lastExecutedSqlRef.current = queryText.trim();

      if (res.length === 0) {
        setColumns([]);
        setRows([]);
      } else {
        setColumns(res[0].columns);
        setRows(
          res[0].values.map((r) =>
            r.map((cell) => {
              if (cell === null || cell === undefined) return null;
              if (cell instanceof Uint8Array) return cell;
              return cell as string | number;
            })
          )
        );
      }

      const rowCount = res.length > 0 ? res[0].values.length : 0;
      const trimmedSql = queryText.trim();
      setAuditLedger((prev) => {
        if (isLive && prev[0]?.sqlStatement === trimmedSql && prev[0]?.databaseFile === fileName) {
          return prev;
        }
        const entry: QueryAuditRecord = {
          id: `q-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          timestampIso: new Date().toISOString(),
          databaseFile: fileName,
          databaseSha256: sha256,
          sqlStatement: trimmedSql,
          rowCount,
          elapsedMs,
        };
        return [entry, ...prev.slice(0, 49)];
      });

      if (!isLive && !options?.silentTelemetry) {
        onLogTelemetry?.('action', `[SQLite WASM Explorer] Executed read-only ${guard.statementType} on ${fileName} (${rowCount} rows in ${elapsedMs.toFixed(1)}ms)`, trimmedSql);
      }
    } catch (err: any) {
      const msg = err?.message || 'SQLite query execution error.';
      if (isLive) {
        setLiveStatus('syntax_wait');
        setLiveDiagnostic(msg);
      } else {
        setLiveStatus('syntax_wait');
        setLiveDiagnostic(msg);
        setQueryError(msg);
      }
    }
  };

  const handleOpenDatabaseBytes = async (
    fileName: string,
    bytes: Uint8Array,
    defaultQuery?: string,
    sourceLabel = 'Local Upload'
  ) => {
    if (!sqlEngine) return;
    try {
      dbInstance?.close();
    } catch {
      // ignore close errors
    }

    const sha256 = await computeSha256Hex(bytes);
    const db = new sqlEngine.Database(bytes);
    setDbInstance(db);
    setDbFileName(fileName);
    setDbByteSize(bytes.byteLength);
    setDbSha256(sha256);

    setMountedDatabases((prev) => {
      const filtered = prev.filter((item) => !(item.fileName === fileName && item.sha256 === sha256));
      return [
        {
          id: `${fileName}-${sha256.slice(0, 10)}`,
          fileName,
          byteLength: bytes.byteLength,
          sha256,
          sourceLabel,
          bytes,
        },
        ...filtered,
      ].slice(0, 12);
    });

    // Run real SQLite 3 Freelist & B-Tree unallocated slack carving + Merkle root sealing
    try {
      const carved = await carveSqliteDeletedAndFreelistPages(bytes);
      setCarveReport(carved);
    } catch {
      setCarveReport(null);
    }

    // Auto-select appropriate initial SELECT query for known schemas
    let resolvedDefault = defaultQuery;
    if (!resolvedDefault) {
      try {
        const chkManifest = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='Files';`);
        const chkSms = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name='sms';`);
        if (chkManifest.length > 0 && chkManifest[0].values.length > 0) {
          resolvedDefault = PRESET_TRIAGE_PACKS.find((p) => p.id === 'ios_manifest')?.sql;
        } else if (chkSms.length > 0 && chkSms[0].values.length > 0) {
          resolvedDefault = PRESET_TRIAGE_PACKS.find((p) => p.id === 'sms_timeline')?.sql;
        }
      } catch {
        // ignore check errors
      }
    }

    const startQuery = resolvedDefault || 'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name;';
    setSqlQuery(startQuery);
    refreshSchemaAndRun(db, fileName, sha256, startQuery);
    onLogTelemetry?.('success', `Mounted SQLite database ${fileName} (${bytes.byteLength.toLocaleString()} B · SHA-256 ${sha256.slice(0, 16)}…) inside WASM RAM`);
  };

  const handleDbFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    await handleOpenDatabaseBytes(file.name, new Uint8Array(buf), undefined, 'Uploaded File');
    e.target.value = '';
  };

  const handleAbFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQueryError(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseAndroidBackupArchive(buf);
      setAbFiles(parsed.files);
      setAbMeta({
        fileName: file.name,
        version: parsed.formatVersion,
        compressed: parsed.compressed,
      });
      onLogTelemetry?.(
        'success',
        `Unpacked Android Backup ${file.name} (${parsed.files.length} files extracted client-side via DecompressionStream)`
      );
      const sqliteEntries = parsed.files.filter((f) => f.isSqlite);
      if (sqliteEntries.length > 0 && sqlEngine) {
        // Pre-populate mounted database tray with extracted SQLite databases
        const extraMounted: MountedDatabaseEntry[] = await Promise.all(
          sqliteEntries.slice(0, 10).map(async (entry) => ({
            id: `${entry.path}-${entry.sha256.slice(0, 10)}`,
            fileName: entry.path,
            byteLength: entry.size,
            sha256: entry.sha256 || (await computeSha256Hex(entry.bytes)),
            sourceLabel: `Android .ab (${file.name})`,
            bytes: entry.bytes,
          }))
        );
        setMountedDatabases((prev) => {
          const map = new Map<string, MountedDatabaseEntry>();
          for (const item of [...extraMounted, ...prev]) {
            map.set(item.id, item);
          }
          return Array.from(map.values()).slice(0, 12);
        });
        await handleOpenDatabaseBytes(sqliteEntries[0].path, sqliteEntries[0].bytes, undefined, `Android .ab (${file.name})`);
      }
    } catch (err: any) {
      setQueryError(err?.message || 'Failed to unpack Android .ab backup.');
    } finally {
      e.target.value = '';
    }
  };

  const parseWalBuffer = async (fileName: string, bytes: Uint8Array) => {
    const sha256 = await computeSha256Hex(bytes);
    let magicHex = '0x00000000';
    let endianness: ParsedWalSummary['endianness'] = 'unknown';
    let formatVersion = 0;
    let pageSize = 0;
    let checkpointSeq = 0;
    let estimatedFrames = 0;

    if (bytes.byteLength >= 32) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const magic = view.getUint32(0, false);
      magicHex = '0x' + magic.toString(16).padStart(8, '0');
      if (magic === 0x377f0682) {
        endianness = 'big_endian_0x377f0682';
      } else if (magic === 0x377f0683) {
        endianness = 'little_endian_0x377f0683';
      }
      formatVersion = view.getUint32(4, false);
      pageSize = view.getUint32(8, false);
      checkpointSeq = view.getUint32(12, false);
      if (pageSize >= 512 && pageSize <= 65536) {
        estimatedFrames = Math.max(0, Math.floor((bytes.byteLength - 32) / (24 + pageSize)));
      }
    }

    const recoveredStrings = extractPrintableAsciiAndUtf8Strings(bytes, 8, 30);
    setWalSummary({
      fileName,
      byteLength: bytes.byteLength,
      sha256,
      magicHex,
      endianness,
      formatVersion,
      pageSize,
      checkpointSeq,
      estimatedFrames,
      recoveredStrings,
    });
    onLogTelemetry?.('info', `Parsed SQLite Write-Ahead Log ${fileName} (${estimatedFrames} uncommitted frames · SHA-256 ${sha256.slice(0, 14)}…)`);
  };

  const handleWalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    await parseWalBuffer(file.name, new Uint8Array(buf));
    e.target.value = '';
  };

  const handleLoadSampleForensicDb = async () => {
    if (!sqlEngine) return;
    setIsLoadingSample(true);
    try {
      const sampleDb = new sqlEngine.Database();
      sampleDb.run(`
        CREATE TABLE sms (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          address TEXT NOT NULL,
          date INTEGER NOT NULL,
          type INTEGER NOT NULL,
          read INTEGER NOT NULL,
          body TEXT NOT NULL
        );
        INSERT INTO sms (address, date, type, read, body) VALUES
          ('+14155550192', 1762901400000, 1, 1, 'Meet at pier 27 storage lockbox at 21:30. Bring the unlocked burner.'),
          ('+14155550192', 1762901640000, 2, 1, 'Confirmed. Disabled Wi-Fi and pulled SIM tray before leaving.'),
          ('+13105550148', 1762904100000, 1, 0, 'Package manifest code #4921 cleared custom inspection.'),
          ('+14155550111', 1762907800000, 3, 1, 'DRAFT_UNSENT: Wipe device via TestHarness if audit hits dock B.');

        CREATE TABLE calls (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          number TEXT NOT NULL,
          cached_name TEXT,
          date INTEGER NOT NULL,
          duration INTEGER NOT NULL,
          type INTEGER NOT NULL
        );
        INSERT INTO calls (number, cached_name, date, duration, type) VALUES
          ('+14155550192', 'Courier Ops 2', 1762901100000, 142, 2),
          ('+13105550148', 'Harbor Dispatch', 1762903900000, 0, 3),
          ('+12125550177', 'Unknown Burner', 1762908200000, 318, 1);

        CREATE TABLE wa_messages (
          msg_id INTEGER PRIMARY KEY,
          chat_jid TEXT NOT NULL,
          sender_jid TEXT NOT NULL,
          timestamp_ms INTEGER NOT NULL,
          text_data TEXT NOT NULL,
          deleted_flag INTEGER NOT NULL
        );
        INSERT INTO wa_messages VALUES
          (901, '14155550192@s.whatsapp.net', '14155550192@s.whatsapp.net', 1762902000000, 'Upload backup archive before midnight UTC.', 0),
          (902, '14155550192@s.whatsapp.net', 'self', 1762902180000, 'Done, verified .UFD checksum locally.', 1);

        CREATE TABLE device_accounts (
          account_id INTEGER PRIMARY KEY,
          account_name TEXT NOT NULL,
          account_type TEXT NOT NULL,
          last_sync_ms INTEGER NOT NULL,
          auth_token_blob BLOB
        );
        INSERT INTO device_accounts VALUES
          (1, 'courier.ops@proton.me', 'com.google', 1762900900000, X'5348413235365F4F415554485F544F4B454E5F4558414D504C45'),
          (2, 'dispatch_dock_b', 'com.whatsapp', 1762902100000, X'57415F53455353494F4E5F4B45595F3031');

        CREATE TABLE location_history (
          _id INTEGER PRIMARY KEY AUTOINCREMENT,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          accuracy_m REAL NOT NULL,
          provider TEXT NOT NULL,
          timestamp_ms INTEGER NOT NULL,
          wifi_ssid TEXT,
          cell_id TEXT,
          location_label TEXT NOT NULL
        );
        INSERT INTO location_history (latitude, longitude, accuracy_m, provider, timestamp_ms, wifi_ssid, cell_id, location_label) VALUES
          (37.7892, -122.4014, 14.5, 'gps', 1762900800000, 'MetroGuest_5G', '310-410-91822', 'Market St Staging Depot'),
          (37.7955, -122.3937, 22.0, 'wifi', 1762901280000, 'FerryBldg_Free', '310-410-91845', 'Embarcadero Ferry Corridor'),
          (37.8049, -122.4018, 8.2, 'gps', 1762901950000, 'None', '310-410-92004', 'Pier 27 Lockbox Approach'),
          (37.8086, -122.4126, 6.5, 'gps', 1762902300000, 'Pier27_Secure', '310-410-92019', 'Pier 27 Lockbox Drop Point'),
          (37.7844, -122.4079, 18.0, 'cell', 1762904300000, 'None', '310-410-91771', 'SoMa Transit Hub'),
          (37.7765, -122.3942, 11.4, 'gps', 1762908100000, 'DockB_Ops', '310-410-91602', 'Dock B Warehouse Perimeter');
      `);

      const exportedBytes = sampleDb.export();
      sampleDb.close();

      await handleOpenDatabaseBytes(
        'mmssms_sample_extracted.db',
        exportedBytes,
        PRESET_TRIAGE_PACKS[0].sql,
        'Sample Evidence DB'
      );

      // Build an authentic binary -wal header + frame buffer so examiners can inspect uncommitted WAL data too
      const walBytes = new Uint8Array(32 + 24 + 4096);
      const wView = new DataView(walBytes.buffer);
      wView.setUint32(0, 0x377f0682, false); // Big-endian SQLite WAL magic
      wView.setUint32(4, 3007000, false);    // SQLite WAL format v3007000
      wView.setUint32(8, 4096, false);       // 4096-byte page size
      wView.setUint32(12, 14, false);        // Checkpoint seq #14
      const enc = new TextEncoder().encode(
        'UNCOMMITTED_WAL_TXN|+14155550192|signal_ephemeral_msg:Delete local keystore after handoff UTC 22:15|GPS:37.8086,-122.4126'
      );
      walBytes.set(enc, 56);
      await parseWalBuffer('mmssms_sample_extracted.db-wal', walBytes);
    } finally {
      setIsLoadingSample(false);
    }
  };

  // Auto-mount sample forensic artifact database once WASM engine finishes loading
  useEffect(() => {
    if (sqlEngine && !dbInstance && !hasAutoMountedRef.current) {
      hasAutoMountedRef.current = true;
      void handleLoadSampleForensicDb();
    }
  }, [sqlEngine, dbInstance]);

  // Real-time debounced SQL SELECT execution as examiner types
  useEffect(() => {
    if (!liveAutoRun || !dbInstance || explorerMode !== 'sql_editor') return;
    const trimmed = sqlQuery.trim();
    if (!trimmed) {
      setLiveStatus('idle');
      setLiveDiagnostic(null);
      return;
    }
    if (trimmed === lastExecutedSqlRef.current) return;

    setLiveStatus('typing');
    const timer = window.setTimeout(() => {
      executeSqlQuery(dbInstance, dbFileName, dbSha256, sqlQuery, { silentTelemetry: true, isLive: true });
    }, 240);

    return () => window.clearTimeout(timer);
  }, [sqlQuery, liveAutoRun, dbInstance, dbFileName, dbSha256, explorerMode]);

  const formatCellDisplay = (cell: SqlCellRaw): string => {
    if (cell === null || cell === undefined) return 'NULL';
    if (cell instanceof Uint8Array) return `[BLOB ${cell.byteLength}B]`;
    return String(cell);
  };

  const buildRule702AuditPayload = (): { fileName: string; bytes: Uint8Array } | null => {
    if (!dbFileName) return null;
    const serializedRows = rows.map((r) => r.map((c) => (c instanceof Uint8Array ? `[BLOB ${c.byteLength}B]` : c)));
    const payload = {
      standard: 'FRE Rule 702 / Daubert Transparent SQLite WASM Extraction Report',
      exportedAtUtc: new Date().toISOString(),
      caseNumber,
      leadExaminer: investigator,
      sourceDatabase: {
        fileName: dbFileName,
        byteSize: dbByteSize,
        sha256: dbSha256,
        companionWal: walSummary
          ? {
              fileName: walSummary.fileName,
              sha256: walSummary.sha256,
              magic: walSummary.magicHex,
              estimatedUncommittedFrames: walSummary.estimatedFrames,
            }
          : null,
      },
      activeQuery: sqlQuery,
      columns,
      extractedRows: serializedRows,
      reproducibilityLedger: auditLedger,
    };

    const bytes = new TextEncoder().encode(JSON.stringify(payload, null, 2));
    return {
      fileName: `${caseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_SQLite_Rule702_Audit.json`,
      bytes,
    };
  };

  const handleExportRule702Json = () => {
    const built = buildRule702AuditPayload();
    if (!built) return;
    const cleanBuf = new ArrayBuffer(built.bytes.byteLength);
    new Uint8Array(cleanBuf).set(built.bytes);
    const blob = new Blob([cleanBuf], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = built.fileName;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported transparent Rule 702 SQLite WASM audit JSON for ${dbFileName}`);
  };

  const handleExportRule702Pdf = async () => {
    if (!dbFileName) return;
    await generateRule702SqlitePdfReport({
      caseNumber,
      investigator,
      dbFileName,
      dbByteSize,
      dbSha256,
      sqlQuery,
      columns,
      rows,
      elapsedMs: lastElapsedMs,
      walSummary,
    });
    onLogTelemetry?.('success', `Exported court-admissible Rule 702 SQLite Audit PDF for ${dbFileName}`);
  };

  const handleQuickSealRule702 = async () => {
    const built = buildRule702AuditPayload();
    if (!built) return;
    const sessionKey = generateForensicSessionKey();
    const sealed = await encryptForensicArchive({
      plaintextBytes: built.bytes,
      fileName: built.fileName,
      mimeType: 'application/json',
      caseNumber,
      mode: 'session_key',
      sessionKey,
    });

    const encBytes = new TextEncoder().encode(sealed.envelopeJson);
    const clean = new ArrayBuffer(encBytes.byteLength);
    new Uint8Array(clean).set(encBytes);
    const blob = new Blob([clean], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${built.fileName}.psenc.json`;
    a.click();
    URL.revokeObjectURL(url);

    setQuickSealBanner({
      fileName: `${built.fileName}.psenc.json`,
      sessionKey,
      sha256: sealed.envelope.plaintextSha256,
    });

    if (user && user.emailVerified) {
      void saveArchiveManifest(user.uid, {
        id: `arch_${Date.now()}_${sealed.envelope.plaintextSha256.slice(0, 8)}`,
        caseNumber,
        fileName: sealed.envelope.fileName,
        mimeType: sealed.envelope.mimeType,
        plaintextSha256: sealed.envelope.plaintextSha256,
        plaintextBytes: sealed.envelope.plaintextBytes,
        ciphertextBytes: sealed.envelope.ciphertextB64u.length,
        kdf: 'HKDF-SHA256',
        aad: sealed.envelope.aad,
        createdAtUtc: sealed.envelope.createdAtUtc,
      });
    }

    onLogTelemetry?.(
      'success',
      `Sealed Rule 702 audit package into ${built.fileName}.psenc.json (AES-256-GCM + HKDF-SHA256)`
    );
  };

  const handleExportCsv = () => {
    if (columns.length === 0) return;
    const csv = formatQueryResultsAsCsv(columns, filteredAndSortedRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(dbFileName || 'query_results').replace(/[^a-zA-Z0-9_-]/g, '_')}_export.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onLogTelemetry?.('success', `Exported ${filteredAndSortedRows.length} SQL query rows to CSV for ${dbFileName}`);
  };

  const handleInsertSqlToken = (token: string) => {
    const el = sqlTextareaRef.current;
    if (!el) {
      setSqlQuery((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${token}`);
      return;
    }
    const start = el.selectionStart ?? sqlQuery.length;
    const end = el.selectionEnd ?? sqlQuery.length;
    const next = sqlQuery.slice(0, start) + token + sqlQuery.slice(end);
    setSqlQuery(next);
    setExplorerMode('sql_editor');
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleApplyVisualBuilder = (runImmediately: boolean) => {
    if (!builderTable) return;
    const generated = buildSelectSqlFromBuilder({
      table: builderTable,
      columns: builderColumns,
      whereCol: builderWhereCol || undefined,
      whereOp: builderWhereOp,
      whereVal: builderWhereVal,
      orderCol: builderOrderCol || undefined,
      orderDir: builderOrderDir,
      limit: builderLimit,
    });
    setSqlQuery(generated);
    setExplorerMode('sql_editor');
    if (runImmediately && dbInstance) {
      executeSqlQuery(dbInstance, dbFileName, dbSha256, generated);
    }
  };

  const handleSaveCustomQuery = () => {
    const trimmedSql = sqlQuery.trim();
    if (!trimmedSql) return;
    const label = savedQueryName.trim() || `${selectedTable || 'Custom'} Query (${new Date().toLocaleTimeString()})`;
    const createdAt = new Date().toISOString();
    const item: SavedSqlQuery = {
      id: `sq-${Date.now()}`,
      name: label,
      sql: trimmedSql,
      createdAt,
    };
    setSavedQueries((prev) => [item, ...prev.slice(0, 29)]);
    setSavedQueryName('');
    if (user && user.emailVerified) {
      void saveSavedSqlQuery(user.uid, {
        id: item.id,
        name: item.name,
        sql: item.sql,
        databaseFile: dbFileName || 'sqlite.db',
        createdAtIso: createdAt,
      });
    }
    onLogTelemetry?.('info', `Saved custom forensic SELECT query "${label}"`);
  };

  const activeBuilderTableObj = useMemo(
    () => tables.find((t) => t.name === builderTable) || null,
    [tables, builderTable]
  );

  const selectedTableObj = useMemo(
    () => tables.find((t) => t.name === selectedTable) || null,
    [tables, selectedTable]
  );

  const liveSqlGuard = useMemo(() => validateReadOnlySql(sqlQuery), [sqlQuery]);

  const visibleSchemaTables = useMemo(() => {
    const q = schemaSearch.trim().toLowerCase();
    if (!q) return tables;
    return tables.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.columns.some((c) => c.name.toLowerCase().includes(q))
    );
  }, [tables, schemaSearch]);

  const filteredAndSortedRows = useMemo(() => {
    const q = rowSearch.trim().toLowerCase();
    const filtered = q
      ? rows.filter((r) => r.some((c) => formatCellDisplay(c).toLowerCase().includes(q)))
      : rows;

    if (sortColIdx === null) return filtered;
    const idx = sortColIdx;
    return [...filtered].sort((a, b) => {
      const va = a[idx];
      const vb = b[idx];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      const sa = formatCellDisplay(va);
      const sb = formatCellDisplay(vb);
      return sortDir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
  }, [rows, rowSearch, sortColIdx, sortDir]);

  const selectedRowData =
    selectedRowIdx !== null && filteredAndSortedRows[selectedRowIdx]
      ? filteredAndSortedRows[selectedRowIdx]
      : null;

  // Derived visualization datasets directly from active SQL query results
  const visualizationAnalysis = useMemo(() => {
    if (columns.length === 0 || filteredAndSortedRows.length === 0) {
      return null;
    }

    const lowerCols = columns.map((c) => c.toLowerCase());
    const latIdx = lowerCols.findIndex((c) => c === 'latitude' || c === 'lat' || c.endsWith('_lat'));
    const lonIdx = lowerCols.findIndex((c) => c === 'longitude' || c === 'lon' || c === 'lng' || c.endsWith('_lon') || c.endsWith('_lng'));
    const labelIdx = lowerCols.findIndex((c) =>
      /label|address|number|name|location|provider|title|url|ssid/.test(c)
    );
    const timeIdx = lowerCols.findIndex((c) => /utc_time|timestamp|date|time/.test(c));

    // 1. Geo coordinate extraction
    const geoPoints: Array<{
      rowIdx: number;
      lat: number;
      lon: number;
      label: string;
      timeStr: string;
      rawRow: SqlCellRaw[];
    }> = [];

    if (latIdx !== -1 && lonIdx !== -1) {
      filteredAndSortedRows.forEach((row, idx) => {
        const lat = Number(row[latIdx]);
        const lon = Number(row[lonIdx]);
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lon) &&
          lat >= -90 &&
          lat <= 90 &&
          lon >= -180 &&
          lon <= 180 &&
          !(lat === 0 && lon === 0)
        ) {
          const label = labelIdx !== -1 && row[labelIdx] != null ? String(row[labelIdx]) : `Point #${idx + 1}`;
          const timeStr = timeIdx !== -1 && row[timeIdx] != null ? String(row[timeIdx]) : '';
          geoPoints.push({ rowIdx: idx, lat, lon, label, timeStr, rawRow: row });
        }
      });
    }

    // 2. Frequency breakdown across primary grouping column
    const groupColIdx = lowerCols.findIndex((c) =>
      /address|cached_name|number|provider|direction|call_type|chat_jid|sender_jid|domain|account_type|location_label/.test(c)
    );
    const fallbackStringIdx = lowerCols.findIndex((_, i) =>
      filteredAndSortedRows.some((r) => typeof r[i] === 'string' && String(r[i]).trim().length > 0)
    );
    const activeGroupIdx = groupColIdx !== -1 ? groupColIdx : fallbackStringIdx;

    const groupCounts = new Map<string, number>();
    if (activeGroupIdx !== -1) {
      for (const r of filteredAndSortedRows) {
        const val = r[activeGroupIdx];
        const key = val === null || val === undefined || val === '' ? '(Empty)' : String(val).slice(0, 28);
        groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
      }
    }
    const categorySeries = Array.from(groupCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // 3. Timeline histogram buckets (by UTC date/hour if timestamp present)
    const timeBuckets = new Map<string, number>();
    if (timeIdx !== -1) {
      for (const r of filteredAndSortedRows) {
        const rawT = r[timeIdx];
        if (rawT === null || rawT === undefined) continue;
        let bucket = '';
        if (typeof rawT === 'number') {
          const ms = rawT > 1e14 ? rawT / 1000 : rawT > 1e11 ? rawT : rawT * 1000;
          if (ms > 1e11 && ms < 3e12) {
            bucket = new Date(ms).toISOString().slice(0, 13) + ':00';
          }
        } else {
          const s = String(rawT).trim();
          const m = s.match(/(\d{4}-\d{2}-\d{2})[T\s](\d{2})/);
          if (m) bucket = `${m[1]} ${m[2]}:00`;
          else if (/^\d{4}-\d{2}-\d{2}/.test(s)) bucket = s.slice(0, 10);
        }
        if (bucket) {
          timeBuckets.set(bucket, (timeBuckets.get(bucket) || 0) + 1);
        }
      }
    }
    const timelineSeries = Array.from(timeBuckets.entries())
      .map(([bucket, events]) => ({ bucket, events }))
      .sort((a, b) => a.bucket.localeCompare(b.bucket))
      .slice(0, 24);

    return {
      geoPoints,
      categorySeries,
      categoryColumnName: activeGroupIdx !== -1 ? columns[activeGroupIdx] : 'Group',
      timelineSeries,
      timeColumnName: timeIdx !== -1 ? columns[timeIdx] : '',
    };
  }, [columns, filteredAndSortedRows]);

  return (
    <div className="rounded-3xl border p-5 sm:p-6 space-y-5 bg-white border-slate-200 text-slate-900 shadow-sm">
      <input
        ref={dbInputRef}
        type="file"
        accept=".db,.sqlite,.sqlite3,.sqlitedb"
        onChange={handleDbFileChange}
        className="hidden"
      />
      <input
        ref={walInputRef}
        type="file"
        accept=".wal,.db-wal,.sqlite-wal"
        onChange={handleWalFileChange}
        className="hidden"
      />
      <input
        ref={abInputRef}
        type="file"
        accept=".ab"
        onChange={handleAbFileChange}
        className="hidden"
      />

      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-amber-700">
            <DatabaseIcon className="w-4 h-4" />
            <span>In-Browser SQLite WASM Explorer · Read-Only SELECT Guard · .ab Zlib Unpacker</span>
            <span className="text-slate-400">·</span>
            <span className="text-emerald-700 font-semibold">{sqlEngine ? 'WASM Engine Ready' : 'Loading WASM...'}</span>
          </div>
          <h3 className="text-lg font-extrabold tracking-tight text-slate-900">
            ForensicStage SQL Explorer &amp; Deep SQLite Artifact Triage
          </h3>
          <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
            Mount extracted Android/iOS SQLite databases (`mmssms.db`, `Manifest.db`, `.ab` archives), browse live column schemas, compose visual or custom read-only `SELECT` queries, decode mobile epochs, and seal results under FRE 902(14) / Rule 702.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!sqlEngine || isLoadingSample}
            onClick={handleLoadSampleForensicDb}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-900 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span>Load Sample .db + -wal</span>
          </button>

          <button
            type="button"
            disabled={!sqlEngine}
            onClick={() => dbInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Open .db / Manifest.db</span>
          </button>

          <button
            type="button"
            onClick={() => abInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Unpack .ab Backup</span>
          </button>

          <button
            type="button"
            onClick={() => walInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>Inspect -wal Sidecar</span>
          </button>

          <button
            type="button"
            onClick={() => setShowArchiveVault((prev) => !prev)}
            className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap shrink-0 ${
              showArchiveVault
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-slate-100 hover:bg-slate-200 text-emerald-700 border-slate-300'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>AES-256-GCM Archive Vault</span>
          </button>
        </div>
      </div>

      {engineError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{engineError}</span>
        </div>
      )}

      {/* Multi-Database Switcher Tray (when >1 extracted DB is mounted) */}
      {mountedDatabases.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <span className="text-slate-600 flex items-center gap-1.5 shrink-0">
            <Layers className="w-3.5 h-3.5 text-blue-600" />
            <span>Extracted Databases ({mountedDatabases.length}):</span>
          </span>
          {mountedDatabases.map((item) => {
            const isActive = item.fileName === dbFileName && item.sha256 === dbSha256;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleOpenDatabaseBytes(item.fileName, item.bytes, undefined, item.sourceLabel)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-amber-50 border-amber-300 text-amber-800 font-bold'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                <span className="max-w-[180px] truncate">{item.fileName}</span>
                <span className="text-slate-500 tabular-nums">{(item.byteLength / 1024).toFixed(1)} KB</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Database Identity Strip */}
      {dbFileName && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase block">Mounted Database</span>
            <span className="font-bold text-slate-900 truncate block mt-0.5">{dbFileName}</span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] text-slate-500 uppercase block">Size &amp; Schema</span>
            <span className="font-bold text-blue-700 block mt-0.5">
              {dbByteSize.toLocaleString()} B · {tables.length} tables
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 md:col-span-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] text-slate-500 uppercase block">Source File SHA-256 (FIPS 180-4)</span>
              <span className="font-bold text-emerald-700 truncate block mt-0.5">{dbSha256}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportRule702Json}
                className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Rule 702 JSON</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportRule702Pdf()}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Rule 702 PDF</span>
              </button>
              <button
                type="button"
                onClick={() => void handleQuickSealRule702()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Quick-Seal .psenc</span>
              </button>
              <button
                type="button"
                onClick={() => setShowArchiveVault((prev) => !prev)}
                className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-emerald-700 border border-slate-300 text-[11px] font-bold flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{showArchiveVault ? 'Hide Vault' : 'Crypto Vault'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {quickSealBanner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="text-emerald-800 font-bold truncate">
              Sealed {quickSealBanner.fileName} (SHA-256: {quickSealBanner.sha256.slice(0, 18)}…)
            </div>
            <div className="text-blue-700 text-[11px] truncate">
              256-bit Decryption Key: {quickSealBanner.sessionKey}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(quickSealBanner.sessionKey);
                setCopiedSealKey(true);
                setTimeout(() => setCopiedSealKey(false), 2000);
              }}
              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
            >
              {copiedSealKey ? 'Copied Key' : 'Copy Session Key'}
            </button>
            <button
              type="button"
              onClick={() => setQuickSealBanner(null)}
              className="text-slate-600 hover:text-slate-900 text-[11px] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Authenticated WebCrypto AES-256-GCM Evidence Archive Vault */}
      {showArchiveVault && (
        <EvidenceArchiveCryptoVault
          caseNumber={caseNumber}
          onGenerateRule702Payload={buildRule702AuditPayload}
          onLogTelemetry={onLogTelemetry}
        />
      )}

      {/* Main Split SQL Explorer Workbench */}
      {!dbInstance ? (
        <div className="p-10 rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-4">
          <DatabaseIcon className="w-10 h-10 mx-auto text-amber-600" />
          <div className="text-sm font-bold text-slate-900">
            {sqlEngine ? 'Mount or Load a SQLite Forensic Database' : 'Initializing In-Browser SQLite WASM Engine...'}
          </div>
          <p className="text-xs text-slate-600 max-w-lg mx-auto">
            Mount extracted Android/iOS SQLite databases (`mmssms.db`, `Manifest.db`, `.ab` archives) in browser RAM to browse live schemas and execute custom read-only `SELECT` queries.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={!sqlEngine || isLoadingSample}
              onClick={handleLoadSampleForensicDb}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Load Sample Evidence DB</span>
            </button>
            <button
              type="button"
              disabled={!sqlEngine}
              onClick={() => dbInputRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-900 border border-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Open .db / Manifest.db</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Rail: Interactive Schema Explorer (Tables + Expandable Columns + DDL) */}
          <div className="lg:col-span-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200 text-[11px] font-mono text-slate-800 font-bold">
              <span className="flex items-center gap-1.5">
                <Table className="w-3.5 h-3.5 text-amber-600" />
                <span>Schema Explorer ({tables.length})</span>
              </span>
              <span className="text-[10px] text-emerald-700 flex items-center gap-1 font-normal">
                <Lock className="w-3 h-3" /> Read-Only
              </span>
            </div>

            <div className="relative">
              <Search className="w-3 h-3 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={schemaSearch}
                onChange={(e) => setSchemaSearch(e.target.value)}
                placeholder="Filter tables or columns..."
                className="w-full pl-7 pr-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[11px] font-mono text-slate-900 focus:outline-none focus:border-amber-600"
              />
            </div>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-0.5">
              {visibleSchemaTables.map((t) => {
                const active = selectedTable === t.name;
                const isExpanded = Boolean(expandedTables[t.name]);
                return (
                  <div
                    key={t.name}
                    className={`rounded-xl border transition ${
                      active
                        ? 'border-amber-300 bg-amber-50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1 px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTables((prev) => ({ ...prev, [t.name]: !prev[t.name] }))
                        }
                        title="Expand columns"
                        className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTable(t.name);
                          setBuilderTable(t.name);
                          setBuilderColumns([]);
                          setBuilderWhereCol('');
                          setBuilderOrderCol(t.columns[0]?.name || '');
                          const q = `SELECT * FROM ${quoteSqliteIdent(t.name)} LIMIT 200;`;
                          setSqlQuery(q);
                          executeSqlQuery(dbInstance, dbFileName, dbSha256, q);
                        }}
                        className={`flex-1 min-w-0 text-left text-xs font-mono flex items-center justify-between gap-2 cursor-pointer ${
                          active ? 'text-amber-800 font-bold' : 'text-slate-800 hover:text-slate-950'
                        }`}
                      >
                        <span className="truncate">{t.name}</span>
                        <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                          {t.rowCount}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowDdlModalTable(t)}
                        title={`Inspect DDL for ${t.name}`}
                        className="text-[10px] font-mono text-slate-500 hover:text-blue-700 px-1 cursor-pointer shrink-0"
                      >
                        DDL
                      </button>
                    </div>

                    {isExpanded && t.columns.length > 0 && (
                      <div className="px-2 pb-2 pt-1 border-t border-slate-200 space-y-0.5">
                        <div className="flex items-center justify-between pb-1">
                          <span className="text-[10px] font-mono text-slate-500">
                            {t.columns.length} columns (click to insert)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const explicitCols = t.columns.map((c) => quoteSqliteIdent(c.name)).join(', ');
                              const q = `SELECT ${explicitCols}\nFROM ${quoteSqliteIdent(t.name)}\nLIMIT 200;`;
                              setSqlQuery(q);
                              setExplorerMode('sql_editor');
                            }}
                            className="text-[10px] font-mono text-amber-700 hover:underline cursor-pointer font-semibold"
                          >
                            SELECT cols
                          </button>
                        </div>
                        {t.columns.map((col) => (
                          <button
                            key={col.name}
                            type="button"
                            onClick={() => handleInsertSqlToken(quoteSqliteIdent(col.name))}
                            title={`Insert ${col.name} into SQL editor`}
                            className="w-full px-2 py-1 rounded-md hover:bg-slate-100 text-left font-mono text-[11px] flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="text-slate-800 truncate">
                              {col.pk ? '* ' : ''}
                              {col.name}
                            </span>
                            <span className="text-[10px] text-slate-500 shrink-0">
                              {col.type}{col.pk ? ' PK' : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Main Pane: SQL Explorer Mode Switcher, Query Editor / Builder & Results */}
          <div className="lg:col-span-9 space-y-4">
            {/* Explorer Mode Segmented Bar + Quick Custom SELECT Templates */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200 w-fit">
                <button
                  type="button"
                  onClick={() => setExplorerMode('sql_editor')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    explorerMode === 'sql_editor'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Custom SQL Editor</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerMode('visual_builder')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    explorerMode === 'visual_builder'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Visual SELECT Builder</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerMode('saved_history')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    explorerMode === 'saved_history'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>Saved &amp; History ({savedQueries.length + auditLedger.length})</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600">
                <button
                  type="button"
                  onClick={() => setLiveAutoRun((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 cursor-pointer transition ${
                    liveAutoRun
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                      : 'bg-white border-slate-300 text-slate-600 hover:text-slate-900'
                  }`}
                  title="Automatically execute valid read-only SELECT queries as you type"
                >
                  <Zap className="w-3 h-3" />
                  <span>Live Results: {liveAutoRun ? 'ON' : 'OFF'}</span>
                </button>
                <span aria-hidden="true">·</span>
                <span>Ctrl+Enter runs immediately</span>
              </div>
            </div>

            {/* MODE 1: CUSTOM SQL EDITOR */}
            {explorerMode === 'sql_editor' && (
              <div className="space-y-3">
                {/* Preset Triage Packs */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-[11px] font-mono text-slate-600 mr-1">Triage Presets:</span>
                  {PRESET_TRIAGE_PACKS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSqlQuery(p.sql);
                        executeSqlQuery(dbInstance, dbFileName, dbSha256, p.sql);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-[11px] font-medium cursor-pointer transition whitespace-nowrap shrink-0"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* SQL Textarea */}
                <textarea
                  ref={sqlTextareaRef}
                  rows={4}
                  value={sqlQuery}
                  onChange={(e) => setSqlQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      executeSqlQuery(dbInstance, dbFileName, dbSha256, sqlQuery);
                    }
                  }}
                  className="w-full p-3.5 rounded-xl bg-slate-50 border border-slate-300 focus:border-amber-600 focus:outline-none font-mono text-xs text-slate-900 leading-relaxed"
                  placeholder="Enter custom read-only SQLite SELECT, WITH, EXPLAIN, or PRAGMA table_info query..."
                />

                {/* Live Query Validation & Selected Table Column Insert Strip */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    {!liveSqlGuard.valid ? (
                      <span className="text-rose-700 font-semibold truncate">
                        Guard: {liveSqlGuard.reason}
                      </span>
                    ) : liveAutoRun && liveStatus === 'typing' ? (
                      <span className="text-amber-700">Evaluating SQL query...</span>
                    ) : liveAutoRun && liveStatus === 'syntax_wait' && liveDiagnostic ? (
                      <span className="text-amber-700 truncate">
                        Live preview paused ({liveDiagnostic})
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-semibold">
                        Read-Only {liveSqlGuard.statementType} Verified
                        {lastElapsedMs !== null ? ` · Synced in ${lastElapsedMs.toFixed(1)} ms` : ''}
                      </span>
                    )}
                  </div>

                  {selectedTableObj && selectedTableObj.columns.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      <span className="text-slate-500 mr-0.5">{selectedTableObj.name}:</span>
                      {selectedTableObj.columns.slice(0, 8).map((col) => (
                        <button
                          key={col.name}
                          type="button"
                          onClick={() => handleInsertSqlToken(quoteSqliteIdent(col.name))}
                          className="px-1.5 py-0.5 rounded bg-white hover:bg-blue-50 border border-slate-300 text-[10px] text-blue-700 cursor-pointer"
                          title={`Insert column ${col.name} (${col.type}) at cursor`}
                        >
                          {col.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quick Snippet Helpers & Save Query */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500">Insert:</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSqlQuery(
                          selectedTable
                            ? `SELECT COUNT(*) AS total_rows FROM ${quoteSqliteIdent(selectedTable)};`
                            : 'SELECT name, type FROM sqlite_master ORDER BY name;'
                        )
                      }
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 cursor-pointer"
                    >
                      COUNT(*)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInsertSqlToken("datetime(date/1000, 'unixepoch') AS utc_time")}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 cursor-pointer"
                    >
                      Epoch ms &rarr; UTC
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInsertSqlToken("WHERE col LIKE '%keyword%'")}
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 cursor-pointer"
                    >
                      WHERE LIKE
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSqlQuery('PRAGMA freelist_count;')
                      }
                      className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 cursor-pointer"
                    >
                      PRAGMA freelist_count
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={savedQueryName}
                      onChange={(e) => setSavedQueryName(e.target.value)}
                      placeholder="Bookmark name..."
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-900 text-[11px] w-36 focus:outline-none focus:border-amber-600"
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomQuery}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Bookmark className="w-3 h-3 text-amber-600" />
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(sqlQuery);
                        setCopiedSql(true);
                        setTimeout(() => setCopiedSql(false), 1600);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      {copiedSql ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedSql ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* MODE 2: VISUAL SELECT QUERY BUILDER */}
            {explorerMode === 'visual_builder' && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-mono text-slate-600 block mb-1">Table (`FROM`)</label>
                    <select
                      value={builderTable}
                      onChange={(e) => {
                        const nextT = e.target.value;
                        setBuilderTable(nextT);
                        setBuilderColumns([]);
                        setBuilderWhereCol('');
                        const tbl = tables.find((x) => x.name === nextT);
                        setBuilderOrderCol(tbl?.columns[0]?.name || '');
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                    >
                      {tables.map((t) => (
                        <option key={t.name} value={t.name}>
                          {t.name} ({t.rowCount} rows)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-mono text-slate-600 block mb-1">Order By Column</label>
                    <div className="flex gap-1.5">
                      <select
                        value={builderOrderCol}
                        onChange={(e) => setBuilderOrderCol(e.target.value)}
                        className="flex-1 px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                      >
                        <option value="">None</option>
                        {activeBuilderTableObj?.columns.map((c) => (
                          <option key={c.name} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={builderOrderDir}
                        onChange={(e) => setBuilderOrderDir(e.target.value as 'ASC' | 'DESC')}
                        className="px-2 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                      >
                        <option value="DESC">DESC</option>
                        <option value="ASC">ASC</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-mono text-slate-600 block mb-1">Row Limit (`LIMIT`)</label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={builderLimit}
                      onChange={(e) => setBuilderLimit(Number(e.target.value) || 200)}
                      className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>

                {/* Column Picker */}
                {activeBuilderTableObj && activeBuilderTableObj.columns.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
                      <span>Projected Columns (none selected = `*`)</span>
                      <button
                        type="button"
                        onClick={() => setBuilderColumns([])}
                        className="text-amber-700 hover:underline cursor-pointer font-semibold"
                      >
                        Reset to *
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeBuilderTableObj.columns.map((col) => {
                        const checked = builderColumns.includes(col.name);
                        return (
                          <button
                            key={col.name}
                            type="button"
                            onClick={() =>
                              setBuilderColumns((prev) =>
                                prev.includes(col.name)
                                  ? prev.filter((x) => x !== col.name)
                                  : [...prev, col.name]
                              )
                            }
                            className={`px-2.5 py-1 rounded-md border font-mono text-[11px] cursor-pointer transition ${
                              checked
                                ? 'bg-amber-50 border-amber-400 text-amber-800 font-bold'
                                : 'bg-white border-slate-300 text-slate-700 hover:text-slate-900'
                            }`}
                          >
                            {col.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* WHERE Filter Row */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                  <select
                    value={builderWhereCol}
                    onChange={(e) => setBuilderWhereCol(e.target.value)}
                    className="px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs"
                  >
                    <option value="">No WHERE filter</option>
                    {activeBuilderTableObj?.columns.map((c) => (
                      <option key={c.name} value={c.name}>
                        WHERE {c.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={builderWhereOp}
                    onChange={(e) => setBuilderWhereOp(e.target.value as any)}
                    disabled={!builderWhereCol}
                    className="px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs disabled:opacity-40"
                  >
                    <option value="LIKE">LIKE (%val%)</option>
                    <option value="NOT LIKE">NOT LIKE</option>
                    <option value="=">=</option>
                    <option value="!=">!=</option>
                    <option value=">">&gt;</option>
                    <option value="<">&lt;</option>
                    <option value=">=">&gt;=</option>
                    <option value="<=">&lt;=</option>
                    <option value="IS NULL">IS NULL</option>
                    <option value="IS NOT NULL">IS NOT NULL</option>
                  </select>

                  <input
                    type="text"
                    value={builderWhereVal}
                    onChange={(e) => setBuilderWhereVal(e.target.value)}
                    disabled={!builderWhereCol || builderWhereOp === 'IS NULL' || builderWhereOp === 'IS NOT NULL'}
                    placeholder="Filter value..."
                    className="sm:col-span-2 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-xs disabled:opacity-40"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleApplyVisualBuilder(false)}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-semibold cursor-pointer"
                  >
                    Preview in SQL Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyVisualBuilder(true)}
                    className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Build &amp; Run SELECT</span>
                  </button>
                </div>
              </div>
            )}

            {/* MODE 3: SAVED BOOKMARKS & AUDIT HISTORY */}
            {explorerMode === 'saved_history' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-bold text-amber-800 flex items-center justify-between">
                    <span>Saved Custom Queries ({savedQueries.length})</span>
                  </div>
                  {savedQueries.length === 0 ? (
                    <div className="text-slate-500 text-[11px] py-4 text-center">
                      No saved queries yet. Save any custom SELECT query from the editor.
                    </div>
                  ) : (
                    <div className="max-h-40 overflow-y-auto space-y-1.5">
                      {savedQueries.map((sq) => (
                        <div key={sq.id} className="p-2 rounded-lg bg-white border border-slate-200 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 truncate">{sq.name}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setSqlQuery(sq.sql);
                                  setExplorerMode('sql_editor');
                                  executeSqlQuery(dbInstance, dbFileName, dbSha256, sq.sql);
                                }}
                                className="text-amber-700 hover:underline cursor-pointer text-[11px] font-semibold"
                              >
                                Run
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSavedQueries((prev) => prev.filter((x) => x.id !== sq.id));
                                  if (user && user.emailVerified) {
                                    void deleteSavedSqlQuery(sq.id);
                                  }
                                }}
                                className="text-slate-500 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <div className="text-[10px] text-blue-700 truncate">{sq.sql}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-bold text-purple-800">
                    Recent Session Execution Log ({auditLedger.length})
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1.5">
                    {auditLedger.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => {
                          setSqlQuery(entry.sqlStatement);
                          setExplorerMode('sql_editor');
                          executeSqlQuery(dbInstance, dbFileName, dbSha256, entry.sqlStatement);
                        }}
                        className="w-full text-left p-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 space-y-0.5 cursor-pointer"
                      >
                        <div className="text-blue-700 truncate text-[11px]">{entry.sqlStatement}</div>
                        <div className="text-[10px] text-slate-500 flex justify-between tabular-nums">
                          <span>{entry.databaseFile}</span>
                          <span>{entry.rowCount} rows · {entry.elapsedMs.toFixed(1)} ms</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Filter & Execute Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={rowSearch}
                  onChange={(e) => setRowSearch(e.target.value)}
                  placeholder="Filter returned rows..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-amber-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setResultViewMode('table')}
                    className={`px-2.5 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
                      resultViewMode === 'table'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Table className="w-3 h-3" />
                    <span>Table Explorer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResultViewMode('visualize')}
                    className={`px-2.5 py-1 rounded-md flex items-center gap-1 cursor-pointer transition ${
                      resultViewMode === 'visualize'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <BarChart3 className="w-3 h-3" />
                    <span>
                      Visualize{visualizationAnalysis?.geoPoints.length ? ' (Geo & Charts)' : ' Charts'}
                    </span>
                  </button>
                </div>

                <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                  {filteredAndSortedRows.length} row(s)
                  {lastElapsedMs !== null ? ` · ${lastElapsedMs.toFixed(1)} ms` : ''}
                </span>
                {columns.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Export CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => executeSqlQuery(dbInstance, dbFileName, dbSha256, sqlQuery)}
                  className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Run SELECT Query</span>
                </button>
              </div>
            </div>

            {queryError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-mono text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{queryError}</span>
              </div>
            )}

            {/* VISUAL ARTIFACT EXPLORER (GEO PLOT + TIMELINE & CORRESPONDENT CHARTS) */}
            {resultViewMode === 'visualize' && (
              <div className="space-y-4">
                {!visualizationAnalysis ? (
                  <div className="p-8 rounded-xl border border-slate-200 bg-slate-50 text-center text-xs text-slate-600 font-mono">
                    Run a SELECT query returning at least 1 row (for example SMS, Calls, or Location History) to visualize charts and coordinates.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Geo-Location Movement Plot (when latitude/longitude columns exist) */}
                    {visualizationAnalysis.geoPoints.length > 0 && (() => {
                      const pts = visualizationAnalysis.geoPoints;
                      const lats = pts.map((p) => p.lat);
                      const lons = pts.map((p) => p.lon);
                      const minLat = Math.min(...lats);
                      const maxLat = Math.max(...lats);
                      const minLon = Math.min(...lons);
                      const maxLon = Math.max(...lons);
                      const padLat = Math.max(0.002, (maxLat - minLat) * 0.18);
                      const padLon = Math.max(0.002, (maxLon - minLon) * 0.18);
                      const latSpan = (maxLat - minLat) + padLat * 2;
                      const lonSpan = (maxLon - minLon) + padLon * 2;

                      const toSvgX = (lon: number) => 36 + ((lon - (minLon - padLon)) / lonSpan) * 528;
                      const toSvgY = (lat: number) => 224 - ((lat - (minLat - padLat)) / latSpan) * 192;
                      const polylinePoints = pts.map((p) => `${toSvgX(p.lon).toFixed(1)},${toSvgY(p.lat).toFixed(1)}`).join(' ');
                      const activePoint = selectedGeoPointIdx !== null ? pts[selectedGeoPointIdx] || pts[0] : pts[0];

                      return (
                        <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 font-bold text-blue-800">
                              <MapPin className="w-4 h-4 text-blue-600" />
                              <span>Coordinate Path &amp; Geo-Fix Plot ({pts.length} fixes)</span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                              Bounds: {minLat.toFixed(4)}°..{maxLat.toFixed(4)}° N, {minLon.toFixed(4)}°..{maxLon.toFixed(4)}° E
                            </span>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
                            <div className="lg:col-span-8 rounded-xl bg-white border border-slate-200 overflow-hidden">
                              <svg viewBox="0 0 600 250" className="w-full h-56 select-none">
                                {[0, 1, 2, 3, 4].map((g) => (
                                  <line
                                    key={`h-${g}`}
                                    x1={36}
                                    x2={564}
                                    y1={32 + g * 48}
                                    y2={32 + g * 48}
                                    stroke="#e2e8f0"
                                    strokeDasharray="3 3"
                                  />
                                ))}
                                {[0, 1, 2, 3, 4, 5].map((g) => (
                                  <line
                                    key={`v-${g}`}
                                    y1={32}
                                    y2={224}
                                    x1={36 + g * 105.6}
                                    x2={36 + g * 105.6}
                                    stroke="#e2e8f0"
                                    strokeDasharray="3 3"
                                  />
                                ))}
                                {pts.length > 1 && (
                                  <polyline
                                    fill="none"
                                    stroke="#0284c7"
                                    strokeWidth="2"
                                    strokeDasharray="5 3"
                                    points={polylinePoints}
                                  />
                                )}
                                {pts.map((pt, idx) => {
                                  const cx = toSvgX(pt.lon);
                                  const cy = toSvgY(pt.lat);
                                  const isSel = activePoint?.rowIdx === pt.rowIdx;
                                  return (
                                    <g
                                      key={pt.rowIdx}
                                      className="cursor-pointer"
                                      onClick={() => setSelectedGeoPointIdx(idx)}
                                    >
                                      <circle
                                        cx={cx}
                                        cy={cy}
                                        r={isSel ? 12 : 8}
                                        fill={isSel ? 'rgba(217, 119, 6, 0.2)' : 'rgba(2, 132, 199, 0.14)'}
                                        stroke={isSel ? '#d97706' : '#0284c7'}
                                        strokeWidth={isSel ? 2 : 1.5}
                                      />
                                      <text
                                        x={cx}
                                        y={cy + 3}
                                        textAnchor="middle"
                                        fontSize="9"
                                        fontWeight="bold"
                                        fill={isSel ? '#b45309' : '#0f172a'}
                                      >
                                        {idx + 1}
                                      </text>
                                    </g>
                                  );
                                })}
                              </svg>
                            </div>

                            <div className="lg:col-span-4 p-3 rounded-xl bg-white border border-slate-200 space-y-2 text-xs font-mono">
                              <div className="text-[11px] font-bold text-amber-700">
                                Selected Fix Inspector
                              </div>
                              {activePoint && (
                                <div className="space-y-1.5 text-[11px]">
                                  <div className="text-slate-900 font-bold">{activePoint.label}</div>
                                  <div className="text-blue-700 tabular-nums">
                                    {activePoint.lat.toFixed(6)}, {activePoint.lon.toFixed(6)}
                                  </div>
                                  {activePoint.timeStr && (
                                    <div className="text-emerald-700">{activePoint.timeStr}</div>
                                  )}
                                  <div className="pt-1 border-t border-slate-200 space-y-1 max-h-28 overflow-y-auto">
                                    {columns.map((c, ci) => (
                                      <div key={c} className="flex justify-between gap-2 text-[10px]">
                                        <span className="text-slate-500">{c}:</span>
                                        <span className="text-slate-800 truncate">{formatCellDisplay(activePoint.rawRow[ci])}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Activity Timeline & Category Distribution Recharts */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {visualizationAnalysis.timelineSeries.length > 0 && (
                        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div className="text-xs font-bold text-slate-900 flex items-center justify-between">
                            <span>Activity Timeline ({visualizationAnalysis.timeColumnName})</span>
                            <span className="text-[11px] font-mono text-slate-500">Events per bucket</span>
                          </div>
                          <div className="h-52 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={visualizationAnalysis.timelineSeries}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                <XAxis dataKey="bucket" tick={{ fill: '#475569', fontSize: 10 }} />
                                <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 10 }} />
                                <Tooltip
                                  contentStyle={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', fontSize: 11, color: '#0f172a' }}
                                />
                                <Bar dataKey="events" fill="#d97706" radius={[4, 4, 0, 0]} />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )}

                      {visualizationAnalysis.categorySeries.length > 0 && (
                        <div className={`p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2 ${visualizationAnalysis.timelineSeries.length === 0 ? 'lg:col-span-2' : ''}`}>
                          <div className="text-xs font-bold text-slate-900 flex items-center justify-between">
                            <span>Distribution by {visualizationAnalysis.categoryColumnName}</span>
                            <span className="text-[11px] font-mono text-slate-500">Top {visualizationAnalysis.categorySeries.length} values</span>
                          </div>
                          <div className="h-52 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <BarChart data={visualizationAnalysis.categorySeries}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                <XAxis dataKey="name" tick={{ fill: '#475569', fontSize: 10 }} />
                                <YAxis allowDecimals={false} tick={{ fill: '#475569', fontSize: 10 }} />
                                <Tooltip
                                  contentStyle={{ backgroundColor: '#ffffff', borderColor: '#cbd5e1', fontSize: 11, color: '#0f172a' }}
                                />
                                <Bar dataKey="count" fill="#0284c7" radius={[4, 4, 0, 0]} />
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Query Result Grid */}
            {resultViewMode === 'table' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto max-h-80">
              {columns.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 font-mono">
                  Query returned 0 columns / rows.
                </div>
              ) : (
                <table className="w-full text-left text-xs font-mono tabular-nums">
                  <thead className="bg-slate-50 text-slate-600 text-[10px] uppercase border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-2.5 py-2 text-slate-500 w-10">#</th>
                      {columns.map((col, cIdx) => (
                        <th key={col} className="px-3 py-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              if (sortColIdx === cIdx) {
                                setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                              } else {
                                setSortColIdx(cIdx);
                                setSortDir('asc');
                              }
                            }}
                            className="flex items-center gap-1 hover:text-amber-700 cursor-pointer uppercase"
                          >
                            <span>{col}</span>
                            <ArrowUpDown className={`w-3 h-3 ${sortColIdx === cIdx ? 'text-amber-600' : 'text-slate-400'}`} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredAndSortedRows.map((row, rIdx) => {
                      const isSelected = selectedRowIdx === rIdx;
                      return (
                        <tr
                          key={rIdx}
                          onClick={() => setSelectedRowIdx(isSelected ? null : rIdx)}
                          className={`cursor-pointer transition ${
                            isSelected ? 'bg-amber-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-2.5 py-2 text-slate-500">{rIdx + 1}</td>
                          {row.map((val, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-3 py-2 text-slate-800 max-w-xs truncate"
                              title={formatCellDisplay(val)}
                            >
                              {val === null ? (
                                <span className="text-slate-400">NULL</span>
                              ) : val instanceof Uint8Array ? (
                                <span className="text-purple-700">[BLOB {val.byteLength}B]</span>
                              ) : (
                                String(val)
                              )}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            )}

            {/* Row & Forensic Timestamp / BLOB Detail Inspector */}
            {selectedRowData && (
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 space-y-3 text-xs font-mono">
                <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                  <div className="flex items-center gap-2 font-bold text-amber-800">
                    <Clock className="w-4 h-4" />
                    <span>Row #{(selectedRowIdx ?? 0) + 1} Forensic Value &amp; Epoch Inspector</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedRowIdx(null)}
                    className="text-slate-600 hover:text-slate-900 cursor-pointer flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Close</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {columns.map((col, idx) => {
                    const cell = selectedRowData[idx];
                    const tsCandidates =
                      cell !== null && !(cell instanceof Uint8Array)
                        ? decodeForensicTimestampCandidates(cell)
                        : [];
                    return (
                      <div key={col} className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-1">
                        <div className="text-[10px] text-slate-500 uppercase">{col}</div>
                        {cell === null ? (
                          <div className="text-slate-400">NULL</div>
                        ) : cell instanceof Uint8Array ? (
                          <pre className="text-[11px] text-purple-700 whitespace-pre-wrap break-all">
                            {formatBlobHexPreview(cell, 96)}
                          </pre>
                        ) : (
                          <div className="text-slate-900 break-words whitespace-pre-wrap">{String(cell)}</div>
                        )}
                        {tsCandidates.length > 0 && (
                          <div className="pt-1 border-t border-slate-200 text-[10px] text-emerald-700 space-y-0.5">
                            {tsCandidates.map((cand) => (
                              <div key={cand.format}>
                                {cand.format}: <span className="text-slate-800">{cand.utcIso}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Table DDL Modal/Drawer */}
      {showDdlModalTable && (
        <div className="p-4 rounded-2xl border border-blue-200 bg-blue-50/40 space-y-2 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="font-bold text-blue-800">
              CREATE DDL: {showDdlModalTable.name} ({showDdlModalTable.rowCount} rows)
            </span>
            <button
              type="button"
              onClick={() => setShowDdlModalTable(null)}
              className="text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Close
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-800 whitespace-pre-wrap overflow-x-auto">
            {showDdlModalTable.ddl || '-- No CREATE statement recorded in sqlite_master'}
          </pre>
        </div>
      )}

      {/* Extracted Android .ab Backup File List */}
      {abMeta && abFiles.length > 0 && (
        <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50 space-y-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200 pb-2">
            <div className="flex items-center gap-2 font-bold text-emerald-800">
              <FolderArchive className="w-4 h-4" />
              <span>
                Extracted Android Backup: {abMeta.fileName} (v{abMeta.version}, {abFiles.length} entries)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setAbMeta(null);
                setAbFiles([]);
              }}
              className="text-slate-600 hover:text-rose-700 cursor-pointer text-[11px]"
            >
              Close Archive
            </button>
          </div>
          <div className="max-h-40 overflow-y-auto space-y-1">
            {abFiles.map((f) => (
              <div
                key={f.path}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200"
              >
                <div className="min-w-0">
                  <div className="text-slate-900 truncate">{f.path}</div>
                  <div className="text-[10px] text-slate-500">
                    {f.size.toLocaleString()} B · SHA-256 {f.sha256.slice(0, 14)}…
                  </div>
                </div>
                {f.isSqlite && (
                  <button
                    type="button"
                    onClick={() => handleOpenDatabaseBytes(f.path, f.bytes, undefined, `Android .ab (${abMeta.fileName})`)}
                    className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Mount in SQLite
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SQLite 3 Binary Page Header & Freelist / B-Tree Slack Carver */}
      {carveReport && carveReport.isValidSqlite3Header && (
        <div className="p-4 rounded-2xl border border-purple-200 bg-purple-50/50 space-y-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-purple-800">
              <Cpu className="w-4 h-4 text-purple-600" />
              <span>
                Binary SQLite Page Carver: {carveReport.totalPages} pages × {carveReport.pageSize} B · Freelist Pages: {carveReport.declaredFreelistPages}
              </span>
            </div>
            <span className="text-[11px] text-emerald-700 truncate max-w-md">
              Carved Merkle Root: {carveReport.merkleRoot.slice(0, 22)}…
            </span>
          </div>

          {carveReport.carvedArtifacts.length > 0 ? (
            <div className="max-h-32 overflow-y-auto space-y-1">
              {carveReport.carvedArtifacts.map((art, i) => (
                <div key={i} className="p-2 rounded-lg bg-white border border-purple-200 text-[11px] space-y-0.5">
                  <div className="flex justify-between text-slate-600">
                    <span>
                      Page #{art.pageNumber} ({art.source}) · Offset 0x{art.offsetBytes.toString(16)}
                    </span>
                    <span className="text-purple-700">H={art.entropyBits} bits/B</span>
                  </div>
                  <div className="text-amber-700 truncate">{art.extractedText}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-slate-600">
              Zero uncommitted freelist or unallocated B-Tree slack fragments detected in this database snapshot.
            </div>
          )}
        </div>
      )}

      {/* Companion -wal Sidecar Forensic Dissector */}
      {walSummary && (
        <div className="p-4 rounded-2xl border border-blue-200 bg-blue-50/50 space-y-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200 pb-2">
            <div className="flex items-center gap-2 font-bold text-blue-800">
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              <span>Write-Ahead Log (-wal) Dissector: {walSummary.fileName}</span>
            </div>
            <button
              type="button"
              onClick={() => setWalSummary(null)}
              className="text-slate-600 hover:text-rose-700 flex items-center gap-1 cursor-pointer text-[11px]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Close WAL</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
            <div>
              <span className="text-slate-500 block">Magic Header</span>
              <span className="text-slate-900 font-bold">{walSummary.magicHex}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Page Size / Frames</span>
              <span className="text-emerald-700 font-bold">
                {walSummary.pageSize} B · {walSummary.estimatedFrames} frame(s)
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Checkpoint Sequence</span>
              <span className="text-slate-900 font-bold">#{walSummary.checkpointSeq}</span>
            </div>
            <div className="truncate">
              <span className="text-slate-500 block">WAL SHA-256</span>
              <span className="text-blue-700 font-bold">{walSummary.sha256.slice(0, 18)}…</span>
            </div>
          </div>

          {walSummary.recoveredStrings.length > 0 && (
            <div className="space-y-1">
              <span className="text-[10px] uppercase text-slate-600 block">
                Carved Uncommitted ASCII/UTF-8 Fragments in `-wal` Frames:
              </span>
              <div className="p-2.5 rounded-xl bg-white border border-blue-200 max-h-28 overflow-y-auto space-y-1 text-[11px] text-amber-800">
                {walSummary.recoveredStrings.map((str, idx) => (
                  <div key={idx} className="truncate">
                    {str}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Rule 702 Verbatim Query Ledger */}
      {auditLedger.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-[11px] font-mono tabular-nums">
          <div className="flex items-center justify-between text-slate-600">
            <span className="font-bold flex items-center gap-1.5 text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-purple-600" />
              Rule 702 / Daubert Verbatim SQL Execution Ledger ({auditLedger.length})
            </span>
            <span className="text-emerald-700 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Every query reproducible against DB SHA-256
            </span>
          </div>
          <div className="max-h-28 overflow-y-auto space-y-1">
            {auditLedger.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-3 text-slate-700 border-t border-slate-200 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSqlQuery(entry.sqlStatement);
                    setExplorerMode('sql_editor');
                  }}
                  className="truncate text-blue-700 hover:underline text-left cursor-pointer"
                >
                  {entry.sqlStatement}
                </button>
                <span className="text-slate-500 shrink-0">
                  {entry.rowCount} rows · {entry.elapsedMs.toFixed(1)} ms
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
