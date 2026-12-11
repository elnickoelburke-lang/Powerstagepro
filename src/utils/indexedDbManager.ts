/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * PowerStage Vault — High-Throughput Client-Side IndexedDB Storage Engine
 * 
 * Overcomes browser localStorage 5MB quota ceilings when handling:
 * • 16-Port concurrent USB batch staging telemetry logs
 * • DFIR logical acquisition archives & SHA-256 container hashes
 * • NIST SP 800-88 KeyMint cryptographic wipe certificates
 * • Outreach delivery receipts & proof ledgers
 */

const DB_NAME = 'PowerStageVaultDB';
const DB_VERSION = 1;

export const STORES = {
  BATCH_LOGS: 'batch_logs',
  FORENSIC_ACQUISITIONS: 'forensic_acquisitions',
  WIPE_CERTIFICATES: 'wipe_certificates',
  OUTREACH_RECEIPTS: 'outreach_receipts'
} as const;

export type StoreName = typeof STORES[keyof typeof STORES];

let dbInstance: IDBDatabase | null = null;

// Initialize or open IndexedDB
export async function getVaultDb(): Promise<IDBDatabase> {
  if (dbInstance) return dbInstance;

  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB not supported in this runtime environment'));
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // 1. 16-Port batch staging operations
      if (!db.objectStoreNames.contains(STORES.BATCH_LOGS)) {
        db.createObjectStore(STORES.BATCH_LOGS, { keyPath: 'id' });
      }

      // 2. DFIR Forensics archives
      if (!db.objectStoreNames.contains(STORES.FORENSIC_ACQUISITIONS)) {
        db.createObjectStore(STORES.FORENSIC_ACQUISITIONS, { keyPath: 'id' });
      }

      // 3. NIST SP 800-88 certificates
      if (!db.objectStoreNames.contains(STORES.WIPE_CERTIFICATES)) {
        db.createObjectStore(STORES.WIPE_CERTIFICATES, { keyPath: 'id' });
      }

      // 4. Outreach delivery receipts
      if (!db.objectStoreNames.contains(STORES.OUTREACH_RECEIPTS)) {
        db.createObjectStore(STORES.OUTREACH_RECEIPTS, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open PowerStageVaultDB'));
    };
  });
}

// Store a record in IndexedDB
export async function saveVaultRecord<T extends { id: string }>(
  storeName: StoreName,
  record: T
): Promise<void> {
  try {
    const db = await getVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(record);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    // Fallback to localStorage if IndexedDB is blocked in sandboxed iframe
    try {
      const key = `vault_fallback_${storeName}_${record.id}`;
      localStorage.setItem(key, JSON.stringify(record));
    } catch {}
  }
}

// Retrieve all records from a store
export async function getAllVaultRecords<T>(storeName: StoreName): Promise<T[]> {
  try {
    const db = await getVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();

      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    // Fallback scan from localStorage
    const results: T[] = [];
    try {
      const prefix = `vault_fallback_${storeName}_`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) {
          const val = localStorage.getItem(k);
          if (val) results.push(JSON.parse(val));
        }
      }
    } catch {}
    return results;
  }
}

// Delete a single record
export async function deleteVaultRecord(storeName: StoreName, id: string): Promise<void> {
  try {
    const db = await getVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(id);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    try {
      localStorage.removeItem(`vault_fallback_${storeName}_${id}`);
    } catch {}
  }
}

// Clear an entire store
export async function clearVaultStore(storeName: StoreName): Promise<void> {
  try {
    const db = await getVaultDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {}
}
