import React, { useEffect, useState } from 'react';
import { Download, Share, PlusSquare, Smartphone, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePwaInstall } from '../hooks/usePWAInstall';
import { useMediaQuery } from '../hooks/useMediaQuery';

export const PWA_MIN_VIEWPORT_HEIGHT = 500;

export function isAnimeDetailPathname(pathname: string): boolean {
  return /^\/anime\/[^/]+/i.test(String(pathname || '').trim());
}

export function shouldSuppressPwaInstallBanner(params: {
  isStandalone: boolean;
  isDetailRoute: boolean;
  isShortViewport: boolean;
}): boolean {
  return Boolean(params.isStandalone || params.isDetailRoute || params.isShortViewport);
}

export interface PwaInstallBannerProps {
  isAnimeDetailRoute?: boolean;
}

export interface PwaInstallGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  isIos?: boolean;
}

export const PwaInstallGuideModal: React.FC<PwaInstallGuideModalProps> = ({
  isOpen,
  onClose,
  isIos = false,
}) => {
  const { t } = useTranslation(['common']);
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('common:pwa.installTitle', 'Install AniDub India App')}
      data-testid="pwa-install-guide-modal"
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm text-[var(--text-primary)]"
    >
      <div className="w-full sm:max-w-[420px] rounded-t-[20px] sm:rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[var(--accent-hover)]" />
            </div>
            <div>
              <h3 className="text-[16px] font-extrabold text-[var(--text-primary)]">
                {t('common:pwa.installTitle', 'Install AniDub India App')}
              </h3>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Full-screen home screen experience — no Play Store needed
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            data-testid="close-pwa-guide-modal"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Step Visual Guide */}
        <div className="space-y-2.5">
          <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-hover)] font-extrabold text-[13px] shrink-0">
              1
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                <span>Tap</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--accent-hover)]">
                  <Share className="w-3 h-3" />
                  Share ⬆
                </span>
                <span>{isIos ? 'in Safari toolbar' : 'or Browser Menu ⋮'}</span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                Open your browser&apos;s share or options menu at the top or bottom bar.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-hover)] font-extrabold text-[13px] shrink-0">
              2
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-bold text-[var(--text-primary)] flex items-center gap-1.5 flex-wrap">
                <span>Select</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--accent-hover)]">
                  <PlusSquare className="w-3 h-3" />
                  Add to Home Screen
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                Launch AniDub India anytime from your Home Screen like a native app.
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[13px] font-extrabold transition-colors cursor-pointer"
        >
          Got it
        </button>
      </div>
    </div>
  );
};

export const PwaInstallBanner: React.FC<PwaInstallBannerProps> = ({
  isAnimeDetailRoute = false,
}) => {
  const { t } = useTranslation(['common']);
  const {
    isStandalone,
    isIos,
    shouldShowBottomSheetPrompt,
    isGuideModalOpen,
    setIsGuideModalOpen,
    dismissBanner,
    triggerInstall,
  } = usePwaInstall();
  const isShortMedia = useMediaQuery(`(max-height: ${PWA_MIN_VIEWPORT_HEIGHT - 1}px)`);
  const [isShortWindow, setIsShortWindow] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight < PWA_MIN_VIEWPORT_HEIGHT : false
  );
  const [isDetailPath, setIsDetailPath] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isAnimeDetailPathname(window.location.pathname) : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncViewportAndRoute = () => {
      setIsShortWindow(window.innerHeight < PWA_MIN_VIEWPORT_HEIGHT);
      setIsDetailPath(isAnimeDetailPathname(window.location.pathname));
    };
    syncViewportAndRoute();
    window.addEventListener('resize', syncViewportAndRoute);
    window.addEventListener('orientationchange', syncViewportAndRoute);
    window.addEventListener('popstate', syncViewportAndRoute);
    return () => {
      window.removeEventListener('resize', syncViewportAndRoute);
      window.removeEventListener('orientationchange', syncViewportAndRoute);
      window.removeEventListener('popstate', syncViewportAndRoute);
    };
  }, []);

  if (
    shouldSuppressPwaInstallBanner({
      isStandalone,
      isDetailRoute: Boolean(isAnimeDetailRoute || isDetailPath),
      isShortViewport: Boolean(isShortMedia || isShortWindow),
    })
  ) {
    return null;
  }

  return (
    <>
      {shouldShowBottomSheetPrompt && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('common:pwa.installTitle', 'Install AniDub India App')}
          data-testid="pwa-install-bottom-sheet"
          className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+72px)] lg:bottom-4 z-[65] flex justify-center px-3 sm:px-6 pointer-events-none"
        >
          <div className="pointer-events-auto w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 shadow-2xl space-y-3 animate-sheet-up motion-reduce:animate-none">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5 text-[var(--accent-hover)]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-extrabold text-[var(--text-primary)] leading-snug">
                  {t('common:pwa.installTitle', 'Install AniDub India App')}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)] leading-snug mt-0.5">
                  {t('common:pwa.installSubtitle', 'Fast, standalone regional dub tracker on your Home Screen')}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={dismissBanner}
                data-testid="pwa-sheet-later-btn"
                className="min-h-[44px] px-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-semibold transition-colors cursor-pointer"
              >
                {t('common:notNow', 'Not now')}
              </button>
              <button
                type="button"
                onClick={() => void triggerInstall()}
                data-testid="pwa-banner-install-btn"
                className="flex-1 min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>{t('common:pwa.installCta', 'Install App')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <PwaInstallGuideModal
        isOpen={isGuideModalOpen}
        onClose={() => setIsGuideModalOpen(false)}
        isIos={isIos}
      />
    </>
  );
};
