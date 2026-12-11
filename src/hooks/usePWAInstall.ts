import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export interface PWAInstallState {
  isInstallable: boolean;
  hasNativePrompt: boolean;
  isInstalled: boolean;
  isAndroid: boolean;
  isIos: boolean;
  isStandalone: boolean;
  platformName: string;
  promptInstall: () => Promise<boolean>;
}

// Module-level singleton capture so early `beforeinstallprompt` events fired on page
// load are never missed by lazy-mounted modals or buttons.
let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let cachedIsInstalled = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    cachedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    cachedIsInstalled = true;
    cachedDeferredPrompt = null;
    notifyListeners();
  });
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    (window.navigator as unknown as { standalone?: boolean })?.standalone === true ||
    (typeof document !== 'undefined' &&
      typeof document.referrer === 'string' &&
      document.referrer.startsWith('android-app://'))
  );
}

export function usePWAInstall(): PWAInstallState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => cachedDeferredPrompt
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() => detectStandalone());
  const [isInstalled, setIsInstalled] = useState<boolean>(
    () => cachedIsInstalled || detectStandalone()
  );

  const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
  const isIos = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  const platformName = isAndroid ? 'Android (WebAPK)' : isIos ? 'iOS (Safari)' : 'Desktop Chrome';

  useEffect(() => {
    const sync = () => {
      const standaloneNow = detectStandalone();
      setIsStandalone(standaloneNow);
      setDeferredPrompt(cachedDeferredPrompt);
      if (standaloneNow || cachedIsInstalled) {
        setIsInstalled(true);
      }
    };

    sync();
    listeners.add(sync);

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const onDisplayModeChange = () => sync();
    mediaQuery.addEventListener?.('change', onDisplayModeChange);

    return () => {
      listeners.delete(sync);
      mediaQuery.removeEventListener?.('change', onDisplayModeChange);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<boolean> => {
    const promptEvent = cachedDeferredPrompt || deferredPrompt;
    if (!promptEvent) {
      return false;
    }

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        cachedIsInstalled = true;
        cachedDeferredPrompt = null;
        setIsInstalled(true);
        setDeferredPrompt(null);
        notifyListeners();
        return true;
      }
      return false;
    } catch (err) {
      console.error('Failed to trigger PWA installation:', err);
      return false;
    }
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    hasNativePrompt: Boolean(deferredPrompt),
    isInstalled,
    isAndroid,
    isIos,
    isStandalone,
    platformName,
    promptInstall,
  };
}
