/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';

export const OfflineConnectivityBanner: React.FC = () => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-[110] max-w-md rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/95 px-3.5 py-2.5 shadow-lg text-xs text-amber-950 dark:text-amber-100 flex items-center gap-2.5"
    >
      <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
      <div className="min-w-0">
        <span className="font-semibold">Offline Cleanroom Mode</span>
        <span className="mx-1.5 opacity-60">·</span>
        <span>Local WebUSB &amp; cached workbenches remain active; cloud sync will resume automatically.</span>
      </div>
      <button
        type="button"
        onClick={() => setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : true)}
        aria-label="Check connection"
        className="p-1 rounded-md hover:bg-amber-200/70 dark:hover:bg-amber-900/60 shrink-0 cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
