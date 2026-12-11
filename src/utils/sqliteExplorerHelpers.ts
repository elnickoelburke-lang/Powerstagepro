/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface SqlValidationResult {
  valid: boolean;
  statementType: string;
  reason?: string;
}

export interface SelectBuilderOptions {
  table: string;
  columns: string[];
  whereCol?: string;
  whereOp?: '=' | '!=' | 'LIKE' | 'NOT LIKE' | '>' | '<' | '>=' | '<=' | 'IS NULL' | 'IS NOT NULL';
  whereVal?: string;
  orderCol?: string;
  orderDir?: 'ASC' | 'DESC';
  limit?: number;
}

export interface DecodedTimestampCandidate {
  format: string;
  utcIso: string;
}

const READ_ONLY_PRAGMA_ALLOWLIST = new Set([
  'table_info',
  'table_xinfo',
  'index_list',
  'index_info',
  'index_xinfo',
  'foreign_key_list',
  'database_list',
  'compile_options',
  'collation_list',
  'function_list',
  'module_list',
  'page_count',
  'page_size',
  'freelist_count',
  'encoding',
  'user_version',
  'application_id',
  'journal_mode',
]);

const MUTATING_SQL_KEYWORDS = new RegExp(
  '\\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|VACUUM|REINDEX|ANALYZE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\\b',
  'i'
);

/**
 * Strip SQL line comments (`-- ...`) and block comments (`/* ... *\/`) while
 * preserving single/double-quoted string literals so keyword checks stay accurate.
 */
export function stripSqlCommentsAndLiterals(sql: string, stripStringContents = false): string {
  let out = '';
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = i + 1 < n ? sql[i + 1] : '';

    // Line comment --
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      let lit = "'";
      i++;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          lit += "''";
          i += 2;
        } else if (sql[i] === "'") {
          lit += "'";
          i++;
          break;
        } else {
          lit += sql[i];
          i++;
        }
      }
      out += stripStringContents ? "''" : lit;
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      let id = '"';
      i++;
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          id += '""';
          i += 2;
        } else if (sql[i] === '"') {
          id += '"';
          i++;
          break;
        } else {
          id += sql[i];
          i++;
        }
      }
      out += stripStringContents ? '""' : id;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Enforces FRE 902(14) / Daubert read-only forensic query integrity.
 * Allows SELECT, WITH (... SELECT), EXPLAIN [QUERY PLAN] SELECT, and read-only PRAGMA introspection.
 */
export function validateReadOnlySql(rawSql: string): SqlValidationResult {
  const trimmed = rawSql.trim();
  if (!trimmed) {
    return { valid: false, statementType: 'EMPTY', reason: 'Enter a SQL SELECT query to execute.' };
  }

  const sanitizedForTokens = stripSqlCommentsAndLiterals(trimmed, true).trim();
  if (!sanitizedForTokens) {
    return { valid: false, statementType: 'EMPTY', reason: 'Query contains only comments.' };
  }

  // Reject multi-statement batches (except a single optional trailing semicolon)
  const withoutTrailingSemi = sanitizedForTokens.replace(/;+\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    return {
      valid: false,
      statementType: 'MULTI_STATEMENT',
      reason: 'Multi-statement SQL batches are blocked in Forensic Read-Only Explorer. Run one SELECT query at a time.',
    };
  }

  const upper = withoutTrailingSemi.toUpperCase();
  const firstTokenMatch = upper.match(/^([A-Z_]+)/);
  const firstToken = firstTokenMatch ? firstTokenMatch[1] : 'UNKNOWN';

  if (MUTATING_SQL_KEYWORDS.test(withoutTrailingSemi)) {
    return {
      valid: false,
      statementType: firstToken,
      reason: 'Read-Only Violation (FRE 902(14)): Write/DDL statements (INSERT, UPDATE, DELETE, DROP, ALTER, CREATE, ATTACH) are blocked on mounted evidence databases.',
    };
  }

  if (firstToken === 'SELECT' || firstToken === 'VALUES') {
    return { valid: true, statementType: firstToken };
  }

  if (firstToken === 'WITH') {
    if (!/\bSELECT\b/i.test(withoutTrailingSemi)) {
      return {
        valid: false,
        statementType: 'WITH',
        reason: 'CTE (WITH) queries must conclude with a read-only SELECT statement.',
      };
    }
    return { valid: true, statementType: 'WITH_SELECT' };
  }

  if (firstToken === 'EXPLAIN') {
    const remainder = withoutTrailingSemi.replace(/^EXPLAIN(\s+QUERY\s+PLAN)?\s*/i, '').trim();
    if (!/^(SELECT|WITH)\b/i.test(remainder)) {
      return {
        valid: false,
        statementType: 'EXPLAIN',
        reason: 'EXPLAIN is only permitted on SELECT or WITH queries.',
      };
    }
    return { valid: true, statementType: 'EXPLAIN' };
  }

  if (firstToken === 'PRAGMA') {
    const pragmaNameMatch = withoutTrailingSemi.match(/^PRAGMA\s+(?:[A-Za-z0-9_]+\.)?([A-Za-z0-9_]+)/i);
    const pragmaName = pragmaNameMatch ? pragmaNameMatch[1].toLowerCase() : '';
    const hasAssignment = /=/.test(withoutTrailingSemi);
    if (hasAssignment || !READ_ONLY_PRAGMA_ALLOWLIST.has(pragmaName)) {
      return {
        valid: false,
        statementType: 'PRAGMA',
        reason: `PRAGMA "${pragmaName || 'unknown'}" is restricted. Allowed read-only introspection PRAGMAs: table_info, index_list, database_list, page_count.`,
      };
    }
    return { valid: true, statementType: `PRAGMA_${pragmaName.toUpperCase()}` };
  }

  return {
    valid: false,
    statementType: firstToken,
    reason: `Statement "${firstToken}" is not allowed. Forensic SQL Explorer only executes read-only SELECT, WITH, EXPLAIN SELECT, or read-only PRAGMA queries.`,
  };
}

export function quoteSqliteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export function escapeSqlStringLiteral(val: string): string {
  return `'${val.replace(/'/g, "''")}'`;
}

export function buildSelectSqlFromBuilder(opts: SelectBuilderOptions): string {
  const safeTable = quoteSqliteIdent(opts.table);
  const colsClause =
    opts.columns.length > 0 ? opts.columns.map((c) => quoteSqliteIdent(c)).join(', ') : '*';

  let sql = `SELECT ${colsClause}\nFROM ${safeTable}`;

  if (opts.whereCol) {
    const safeWhereCol = quoteSqliteIdent(opts.whereCol);
    const op = opts.whereOp || '=';
    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      sql += `\nWHERE ${safeWhereCol} ${op}`;
    } else if (opts.whereVal !== undefined && opts.whereVal !== '') {
      const trimmedVal = opts.whereVal.trim();
      const formattedVal =
        (op === '=' || op === '!=' || op === '>' || op === '<' || op === '>=' || op === '<=') &&
        /^-?\d+(\.\d+)?$/.test(trimmedVal)
          ? trimmedVal
          : op === 'LIKE' || op === 'NOT LIKE'
          ? escapeSqlStringLiteral(trimmedVal.includes('%') ? trimmedVal : `%${trimmedVal}%`)
          : escapeSqlStringLiteral(trimmedVal);
      sql += `\nWHERE ${safeWhereCol} ${op} ${formattedVal}`;
    }
  }

  if (opts.orderCol) {
    sql += `\nORDER BY ${quoteSqliteIdent(opts.orderCol)} ${opts.orderDir === 'ASC' ? 'ASC' : 'DESC'}`;
  }

  const limitNum = opts.limit && opts.limit > 0 ? Math.min(5000, Math.floor(opts.limit)) : 200;
  sql += `\nLIMIT ${limitNum};`;

  return sql;
}

/**
 * Decodes plausible mobile forensic epoch values (Android Unix ms/sec, iOS Cocoa sec, Chrome WebKit µs).
 */
export function decodeForensicTimestampCandidates(rawValue: unknown): DecodedTimestampCandidate[] {
  const num = typeof rawValue === 'number' ? rawValue : typeof rawValue === 'string' && /^-?\d+(\.\d+)?$/.test(rawValue.trim()) ? Number(rawValue.trim()) : NaN;
  if (!Number.isFinite(num) || num <= 0) return [];

  const candidates: DecodedTimestampCandidate[] = [];
  const minYearMs = Date.UTC(2005, 0, 1);
  const maxYearMs = Date.UTC(2036, 0, 1);

  // 1. Unix seconds (~1.1e9 to ~2.1e9)
  if (num * 1000 >= minYearMs && num * 1000 <= maxYearMs) {
    candidates.push({
      format: 'Unix Epoch (seconds)',
      utcIso: new Date(num * 1000).toISOString(),
    });
  }

  // 2. Unix milliseconds (Android SMS/Call/WhatsApp, ~1.1e12 to ~2.1e12)
  if (num >= minYearMs && num <= maxYearMs) {
    candidates.push({
      format: 'Unix Epoch (ms · Android)',
      utcIso: new Date(num).toISOString(),
    });
  }

  // 3. Unix microseconds (~1.1e15 to ~2.1e15)
  if (num / 1000 >= minYearMs && num / 1000 <= maxYearMs) {
    candidates.push({
      format: 'Unix Epoch (µs)',
      utcIso: new Date(num / 1000).toISOString(),
    });
  }

  // 4. Apple Cocoa / CoreData seconds since 2001-01-01T00:00:00Z (978307200s offset)
  const cocoaMs = (num + 978307200) * 1000;
  if (cocoaMs >= minYearMs && cocoaMs <= maxYearMs) {
    candidates.push({
      format: 'Apple Cocoa / CoreData (sec since 2001)',
      utcIso: new Date(cocoaMs).toISOString(),
    });
  }

  // 5. Chromium / WebKit microseconds since 1601-01-01T00:00:00Z (11644473600s offset)
  const webkitMs = num / 1000 - 11644473600 * 1000;
  if (webkitMs >= minYearMs && webkitMs <= maxYearMs) {
    candidates.push({
      format: 'Chrome / WebKit (µs since 1601)',
      utcIso: new Date(webkitMs).toISOString(),
    });
  }

  return candidates;
}

export function formatBlobHexPreview(bytes: Uint8Array, maxBytes = 64): string {
  const slice = bytes.slice(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
  const ascii = Array.from(slice)
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
    .join('');
  return `${hex}${bytes.byteLength > maxBytes ? ' …' : ''}\nASCII: ${ascii}`;
}

export function formatQueryResultsAsCsv(
  columns: string[],
  rows: Array<Array<string | number | Uint8Array | null>>
): string {
  const escapeCsvCell = (raw: string | number | Uint8Array | null): string => {
    if (raw === null || raw === undefined) return '';
    const str = raw instanceof Uint8Array ? `[BLOB ${raw.byteLength}B]` : String(raw);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headerLine = columns.map((c) => escapeCsvCell(c)).join(',');
  const bodyLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  return [headerLine, ...bodyLines].join('\n');
}
