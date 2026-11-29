import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt: () => Promise<void>;
}

const DISMISS_STORAGE_KEY = 'anidub_pwa_banner_dismissed_v1';

let globalDeferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    globalDeferredPrompt = e as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    globalDeferredPrompt = null;
    notifyListeners();
  });
}

export function checkIsStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const isStandaloneDisplay =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const isIosStandalone = Boolean((window.navigator as any)?.standalone);
    return isStandaloneDisplay || isIosStandalone;
  } catch {
    return false;
  }
}

export function checkIsIosDevice(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => globalDeferredPrompt
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() => checkIsStandalonePwa());
  const [isIos] = useState<boolean>(() => checkIsIosDevice());
  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISMISS_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [isGuideModalOpen, setIsGuideModalOpen] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDeferredPrompt(globalDeferredPrompt);
      setIsStandalone(checkIsStandalonePwa());
    };
    listeners.add(sync);

    let mql: MediaQueryList | null = null;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(display-mode: standalone)');
      mql.addEventListener?.('change', sync);
    }

    return () => {
      listeners.delete(sync);
      mql?.removeEventListener?.('change', sync);
    };
  }, []);

  const dismissBanner = useCallback(() => {
    setIsBannerDismissed(true);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    if (!globalDeferredPrompt) return false;
    await globalDeferredPrompt.prompt();
    const { outcome } = await globalDeferredPrompt.userChoice;
    if (outcome === 'accepted') {
      globalDeferredPrompt = null;
      notifyListeners();
      return true;
    }
    return false;
  }, []);

  const triggerInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'guide'> => {
    if (globalDeferredPrompt) {
      try {
        await globalDeferredPrompt.prompt();
        const choice = await globalDeferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          globalDeferredPrompt = null;
          notifyListeners();
          return 'accepted';
        }
        return 'dismissed';
      } catch {
        setIsGuideModalOpen(true);
        return 'guide';
      }
    }
    setIsGuideModalOpen(true);
    return 'guide';
  }, []);

  const shouldShowBanner = !isStandalone && !isBannerDismissed;

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled: isStandalone,
    isIOS: isIos,
    install,
    canNativePrompt: Boolean(deferredPrompt),
    isStandalone,
    isIos,
    shouldShowBanner,
    isGuideModalOpen,
    setIsGuideModalOpen,
    dismissBanner,
    triggerInstall,
  };
}

export const usePwaInstall = usePWAInstall;

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
