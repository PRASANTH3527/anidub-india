import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Download, Loader2, Smartphone, Sparkles, Tv, X } from 'lucide-react';
import {
  FREE_OFFICIAL_OTT_IDS,
  SUBSCRIPTION_OTT_IDS,
  normalizeCanonicalOttName,
  type SubscriptionCoverageResult,
} from '../utils/ottHub';
import {
  getIndianOttPriceInfo,
  type BestValueOttRecommendation,
} from '../utils/ottOptimizer';

export type OfficialPlatformId =
  | (typeof SUBSCRIPTION_OTT_IDS)[number]
  | (typeof FREE_OFFICIAL_OTT_IDS)[number];

export interface OfficialPlatformVisual {
  id: OfficialPlatformId;
  name: string;
  shortLabel: string;
  group: 'subscription' | 'free';
  bgClass: string;
  textClass: string;
  borderClass: string;
  glyph: React.ReactNode;
}

export const SUBSCRIPTION_PLATFORM_CONFIGS: readonly OfficialPlatformVisual[] = [
  {
    id: 'Crunchyroll',
    name: 'Crunchyroll',
    shortLabel: 'CR',
    group: 'subscription',
    bgClass: 'bg-[#F47521]',
    textClass: 'text-white',
    borderClass: 'border-[#F47521]/70',
    glyph: (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
        <path d="M12 2.75a9.25 9.25 0 1 0 9.04 11.2 6.85 6.85 0 1 1-7.08-11.12A9.35 9.35 0 0 0 12 2.75Z" />
        <circle cx="15.3" cy="11.8" r="2.1" className="fill-[#F47521]" />
      </svg>
    ),
  },
  {
    id: 'Netflix',
    name: 'Netflix',
    shortLabel: 'N',
    group: 'subscription',
    bgClass: 'bg-[#141414]',
    textClass: 'text-[#E50914]',
    borderClass: 'border-[#E50914]/65',
    glyph: (
      <span className="font-black text-[13px] leading-none tracking-tighter" aria-hidden="true">
        N
      </span>
    ),
  },
  {
    id: 'JioHotstar',
    name: 'JioHotstar',
    shortLabel: 'JH',
    group: 'subscription',
    bgClass: 'bg-gradient-to-br from-[#0C5DFF] via-[#0B84F3] to-[#22D3EE]',
    textClass: 'text-white',
    borderClass: 'border-[#0B84F3]/70',
    glyph: (
      <span className="font-extrabold text-[9.5px] leading-none tracking-tight" aria-hidden="true">
        JH
      </span>
    ),
  },
  {
    id: 'Prime Video',
    name: 'Prime Video',
    shortLabel: 'PV',
    group: 'subscription',
    bgClass: 'bg-[#00A8E1]',
    textClass: 'text-white',
    borderClass: 'border-[#00A8E1]/70',
    glyph: (
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" aria-hidden="true">
        <path
          d="M5 13c3.5 3.1 9.8 3.1 13.6.2"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
        />
        <path
          d="M16.4 11.7 19 13l-.9 2.6"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text
          x="12"
          y="10.2"
          textAnchor="middle"
          fill="currentColor"
          fontSize="6.4"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          prime
        </text>
      </svg>
    ),
  },
  {
    id: 'Sony LIV',
    name: 'Sony LIV',
    shortLabel: 'SL',
    group: 'subscription',
    bgClass: 'bg-gradient-to-br from-[#5B21B6] via-[#7C3AED] to-[#06B6D4]',
    textClass: 'text-white',
    borderClass: 'border-[#7C3AED]/70',
    glyph: (
      <span className="font-black text-[8.5px] leading-none tracking-tight" aria-hidden="true">
        LIV
      </span>
    ),
  },
  {
    id: 'Anime Times',
    name: 'Anime Times',
    shortLabel: 'AT',
    group: 'subscription',
    bgClass: 'bg-gradient-to-br from-[#D97706] to-[#F59E0B]',
    textClass: 'text-white',
    borderClass: 'border-[#F59E0B]/70',
    glyph: (
      <span className="font-black text-[9.5px] leading-none tracking-tight" aria-hidden="true">
        AT
      </span>
    ),
  },
] as const;

export const FREE_OFFICIAL_PLATFORM_CONFIGS: readonly OfficialPlatformVisual[] = [
  {
    id: 'Muse India',
    name: 'Muse India',
    shortLabel: 'MI',
    group: 'free',
    bgClass: 'bg-gradient-to-br from-[#059669] to-[#10B981]',
    textClass: 'text-white',
    borderClass: 'border-[#10B981]/70',
    glyph: (
      <span className="font-black text-[9.5px] leading-none tracking-tight" aria-hidden="true">
        MI
      </span>
    ),
  },
  {
    id: 'Ani-One India',
    name: 'Ani-One India',
    shortLabel: 'A1',
    group: 'free',
    bgClass: 'bg-gradient-to-br from-[#0D9488] to-[#06B6D4]',
    textClass: 'text-white',
    borderClass: 'border-[#14B8A6]/70',
    glyph: (
      <span className="font-black text-[9.5px] leading-none tracking-tight" aria-hidden="true">
        A1
      </span>
    ),
  },
  {
    id: 'Amazon MX Player',
    name: 'Amazon MX Player',
    shortLabel: 'MX',
    group: 'free',
    bgClass: 'bg-[#0073E6]',
    textClass: 'text-white',
    borderClass: 'border-[#38BDF8]/70',
    glyph: (
      <span className="font-black text-[9.5px] leading-none tracking-tight" aria-hidden="true">
        MX
      </span>
    ),
  },
  {
    id: 'Sony YAY!',
    name: 'Sony YAY!',
    shortLabel: 'YAY',
    group: 'free',
    bgClass: 'bg-gradient-to-br from-[#DB2777] to-[#A855F7]',
    textClass: 'text-white',
    borderClass: 'border-[#EC4899]/70',
    glyph: (
      <span className="font-black text-[7.5px] leading-none tracking-tight" aria-hidden="true">
        YAY
      </span>
    ),
  },
  {
    id: 'YouTube',
    name: 'YouTube',
    shortLabel: 'YT',
    group: 'free',
    bgClass: 'bg-[#FF0000]',
    textClass: 'text-white',
    borderClass: 'border-[#EF4444]/75',
    glyph: (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
        <path d="M9.5 7.5v9l7-4.5-7-4.5Z" />
      </svg>
    ),
  },
] as const;

export const ALL_PLATFORM_VISUALS: readonly OfficialPlatformVisual[] = [
  ...SUBSCRIPTION_PLATFORM_CONFIGS,
  ...FREE_OFFICIAL_PLATFORM_CONFIGS,
];

const PLATFORM_VISUAL_MAP = new Map<string, OfficialPlatformVisual>(
  ALL_PLATFORM_VISUALS.map((item) => [item.id.toLowerCase(), item])
);

export function formatPlatformsTriggerLabel(selectedPlatforms: readonly string[]): string {
  const clean = (selectedPlatforms || []).filter(Boolean);
  if (clean.length === 0) return 'Platforms';
  if (clean.length === 1) return clean[0];
  return `${clean[0]} +${clean.length - 1}`;
}

export interface PlatformsPickerProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  selectedPlatforms: string[];
  onTogglePlatform: (platformId: string) => void;
  onClearPlatforms: () => void;
  saveAsMyOtts: boolean;
  onToggleSaveAsMyOtts: (save: boolean) => void;
  coveragePercentage?: number | null;
  coverageData?: SubscriptionCoverageResult | null;
  bestValueRecommendation?: BestValueOttRecommendation | null;
  onShareCoverageCard?: () => Promise<void> | void;
}

export const PlatformsPicker: React.FC<PlatformsPickerProps> = ({
  isOpen,
  onToggleOpen,
  onClose,
  selectedPlatforms,
  onTogglePlatform,
  onClearPlatforms,
  saveAsMyOtts,
  onToggleSaveAsMyOtts,
  coveragePercentage = null,
  coverageData = null,
  bestValueRecommendation = null,
  onShareCoverageCard,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [coverageCardState, setCoverageCardState] = useState<'idle' | 'generating' | 'saved'>('idle');
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(max-width: 639px)').matches;
    }
    return window.innerWidth < 640;
  });
  const [dragOffsetY, setDragOffsetY] = useState<number>(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState<boolean>(false);
  const dragStartYRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateViewport = () => {
      if (typeof window.matchMedia === 'function') {
        setIsMobileViewport(window.matchMedia('(max-width: 639px)').matches);
      } else {
        setIsMobileViewport(window.innerWidth < 640);
      }
    };
    updateViewport();
    if (typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(max-width: 639px)');
      const listener = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', listener);
        return () => mql.removeEventListener('change', listener);
      }
      mql.addListener(listener);
      return () => mql.removeListener(listener);
    }
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setDragOffsetY(0);
      setIsDraggingSheet(false);
      dragStartYRef.current = null;
      activePointerIdRef.current = null;
    }
  }, [isOpen]);

  const handleSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    activePointerIdRef.current = e.pointerId;
    setIsDraggingSheet(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }
  };

  const handleSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
    const deltaY = Math.max(0, e.clientY - dragStartYRef.current);
    setDragOffsetY(deltaY);
  };

  const finishSheetDrag = (finalY?: number) => {
    const startY = dragStartYRef.current;
    const delta =
      typeof finalY === 'number' && startY !== null ? Math.max(0, finalY - startY) : dragOffsetY;
    dragStartYRef.current = null;
    activePointerIdRef.current = null;
    setIsDraggingSheet(false);
    if (delta >= 80) {
      setDragOffsetY(0);
      onClose();
    } else {
      setDragOffsetY(0);
    }
  };

  const normalizedSelected = selectedPlatforms.map((id) => normalizeCanonicalOttName(id) || id);
  const selectedVisuals = normalizedSelected
    .map((id) => PLATFORM_VISUAL_MAP.get(id.toLowerCase()))
    .filter((v): v is OfficialPlatformVisual => Boolean(v));
  const selectedSet = new Set(normalizedSelected.map((id) => id.toLowerCase()));
  const selectedCount = selectedPlatforms.length;
  const triggerLabel = formatPlatformsTriggerLabel(normalizedSelected);

  // Close on Escape key & outside click (desktop popover)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (isMobileViewport) return; // Mobile uses explicit backdrop click / swipe-down
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen, isMobileViewport, onClose]);

  const renderPlatformOption = (platform: OfficialPlatformVisual) => {
    const isSelected = selectedSet.has(platform.id.toLowerCase());
    return (
      <button
        key={platform.id}
        type="button"
        onClick={() => onTogglePlatform(platform.id)}
        aria-pressed={isSelected}
        data-testid={`platform-option-${platform.id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
        className={`min-h-[48px] px-2.5 py-2 rounded-[12px] border flex items-center gap-2.5 text-left transition-all duration-150 active:scale-[0.98] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
          isSelected
            ? 'bg-[var(--accent-soft)] border-[var(--accent-primary)] text-[var(--text-primary)] shadow-xs'
            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 text-[var(--text-primary)]'
        }`}
      >
        <span
          className={`relative w-8 h-8 rounded-full border flex items-center justify-center shrink-0 shadow-xs ${platform.bgClass} ${platform.textClass} ${platform.borderClass}`}
        >
          {platform.glyph}
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[12px] font-bold leading-tight truncate">
            {platform.name}
          </span>
          {platform.group === 'free' ? (
            <span className="block text-[9.5px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 leading-tight mt-0.5">
              Free Official
            </span>
          ) : (() => {
            const priceInfo = getIndianOttPriceInfo(platform.id);
            return priceInfo ? (
              <span className="block text-[9.5px] font-semibold text-[var(--text-secondary)] leading-tight mt-0.5 tabular-nums">
                From {priceInfo.priceLabel}
              </span>
            ) : null;
          })()}
        </span>
        <span
          aria-hidden="true"
          className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
            isSelected
              ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-[var(--accent-on-primary)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
          }`}
        >
          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
        </span>
      </button>
    );
  };

  const pickerBody = (
    <div className="flex flex-col max-h-[82vh] sm:max-h-[70vh]">
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-4 pt-3 pb-2.5 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          <Tv className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-[14px] font-bold text-[var(--text-primary)] leading-tight truncate">
              Official Indian Platforms
            </h2>
            {typeof coveragePercentage === 'number' && selectedCount > 0 && (
              <p className="text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400 leading-tight tabular-nums">
                Covers {coveragePercentage}% of catalog in selected view
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close platforms picker"
          data-testid="platforms-picker-close-btn"
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 flex items-center justify-center cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Platform Groups */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {/* Subscription OTTs */}
        <section aria-label="Subscription OTTs" className="space-y-2">
          <h3 className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
            Subscription OTTs
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {SUBSCRIPTION_PLATFORM_CONFIGS.map(renderPlatformOption)}
          </div>
        </section>

        {/* Free Official OTTs */}
        <section aria-label="Free Official OTTs" className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-emerald-500" aria-hidden="true" />
            <h3 className="text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Free Official OTTs
            </h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {FREE_OFFICIAL_PLATFORM_CONFIGS.map(renderPlatformOption)}
          </div>
        </section>

        {/* Best Value for [Selected Language] Optimizer Recommendation */}
        {bestValueRecommendation && (
          <div
            data-testid="platforms-best-value-optimizer"
            className="rounded-[12px] bg-emerald-500/10 border border-emerald-500/35 px-3 py-2.5 space-y-1"
          >
            <div className="flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Best Value for {bestValueRecommendation.displayLanguage}</span>
            </div>
            <p className="text-[11.5px] font-semibold text-[var(--text-primary)] leading-snug">
              {bestValueRecommendation.summaryLine}
            </p>
          </div>
        )}

        {/* Shareable 9:16 "My OTT Coverage" Story Card */}
        {onShareCoverageCard && (
          <button
            type="button"
            disabled={coverageCardState === 'generating' || !coverageData || coverageData.totalCount === 0}
            data-testid="platforms-share-coverage-card-btn"
            onClick={() => {
              if (coverageCardState === 'generating') return;
              setCoverageCardState('generating');
              Promise.resolve(onShareCoverageCard())
                .then(() => {
                  setCoverageCardState('saved');
                  window.setTimeout(() => {
                    setCoverageCardState((prev) => (prev === 'saved' ? 'idle' : prev));
                  }, 2200);
                })
                .catch(() => {
                  setCoverageCardState('idle');
                });
            }}
            className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-[12px] border text-xs font-bold flex items-center justify-between gap-2.5 transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              coverageCardState === 'saved'
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300'
                : 'bg-gradient-to-r from-[#19142B] via-[#22193C] to-[#161227] border-[var(--accent-primary)]/45 text-white hover:from-[#211A38] hover:to-[#1E1734]'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {coverageCardState === 'generating' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[var(--accent-hover)]" />
              ) : coverageCardState === 'saved' ? (
                <Check className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : (
                <Smartphone className="w-4 h-4 shrink-0 text-[#C4B5FD]" />
              )}
              <span className="truncate">
                {coverageCardState === 'generating'
                  ? 'Generating 9:16 Card...'
                  : coverageCardState === 'saved'
                    ? 'Coverage Card Saved!'
                    : 'Share My Coverage Card (9:16)'}
              </span>
            </span>
            <Download className="w-3.5 h-3.5 shrink-0 opacity-90" />
          </button>
        )}

        {/* Save as My OTTs Toggle */}
        <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-[var(--text-primary)] leading-tight">
              Save as My OTTs
            </div>
            <div className="text-[10.5px] text-[var(--text-secondary)] leading-tight mt-0.5">
              {saveAsMyOtts
                ? 'Remembered on this device in localStorage'
                : 'Temporary filter for this session only'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={saveAsMyOtts}
            aria-label="Save as My OTTs"
            data-testid="platforms-save-my-otts-toggle"
            onClick={() => onToggleSaveAsMyOtts(!saveAsMyOtts)}
            className="min-w-[48px] min-h-[44px] flex items-center justify-center shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] rounded-full"
          >
            <span
              className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                saveAsMyOtts ? 'bg-[var(--accent-primary)] justify-end' : 'bg-[var(--border-strong)] justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
            </span>
          </button>
        </div>
      </div>

      {/* Footer Actions */}
      <div
        className="shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] px-4 py-2.5 flex items-center gap-2.5"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 0.625rem)' }}
      >
        <button
          type="button"
          onClick={onClearPlatforms}
          disabled={selectedCount === 0}
          data-testid="platforms-picker-clear-btn"
          className="min-h-[44px] px-4 rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={onClose}
          data-testid="platforms-picker-done-btn"
          className="min-h-[44px] flex-1 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-xs font-bold inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          Done{selectedCount > 0 ? ` (${selectedCount})` : ''}
        </button>
      </div>
    </div>
  );

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Single Compact Platforms ▾ Pill Button (>= 44px touch target) */}
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        data-testid="platforms-picker-trigger"
        aria-label={
          selectedCount > 0
            ? `Platforms filter active: ${selectedPlatforms.join(', ')}`
            : 'Select official Indian anime platforms'
        }
        title={selectedCount > 0 ? selectedPlatforms.join(', ') : 'Filter by Indian OTT platforms'}
        className={`h-[44px] min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-full border inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 transition-all duration-150 active:scale-[0.97] cursor-pointer whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
          isOpen || selectedCount > 0
            ? 'bg-[var(--bg-elevated)] border-[var(--accent-primary)] text-[var(--text-primary)] shadow-xs'
            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]'
        }`}
      >
        {selectedVisuals.length > 0 ? (
          <span className="inline-flex items-center -space-x-2 shrink-0" aria-hidden="true">
            {selectedVisuals.slice(0, 3).map((vis) => (
              <span
                key={vis.id}
                className={`w-[22px] h-[22px] rounded-full border flex items-center justify-center ring-2 ring-[var(--bg-elevated)] ${vis.bgClass} ${vis.textClass} ${vis.borderClass} scale-95`}
              >
                <span className="scale-[0.68] flex items-center justify-center">{vis.glyph}</span>
              </span>
            ))}
          </span>
        ) : (
          <Tv className="w-4 h-4 text-[var(--accent-primary)] shrink-0" aria-hidden="true" />
        )}

        <span className="max-w-[96px] sm:max-w-[144px] truncate">
          {triggerLabel}
        </span>

        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[var(--accent-primary)]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {/* Single Conditionally Mounted Dialog: Mobile Bottom Sheet OR Desktop Popover */}
      {isOpen &&
        (isMobileViewport ? (
          <div className="fixed inset-0 z-[76] flex items-end justify-center">
            <div
              onClick={onClose}
              aria-hidden="true"
              className="fixed inset-0 bg-black/65 backdrop-blur-xs animate-backdrop-fade"
              style={
                dragOffsetY > 0
                  ? { opacity: Math.max(0.25, 1 - dragOffsetY / 320) }
                  : undefined
              }
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Official Indian Platforms"
              data-testid="platforms-picker-sheet"
              style={{
                transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
                transition: isDraggingSheet ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              className="relative z-10 w-full rounded-t-2xl bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] shadow-2xl overflow-hidden animate-sheet-up"
            >
              <div
                data-testid="platforms-picker-drag-handle"
                role="presentation"
                onPointerDown={handleSheetPointerDown}
                onPointerMove={handleSheetPointerMove}
                onPointerUp={(e) => finishSheetDrag(e.clientY)}
                onPointerCancel={() => finishSheetDrag()}
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (t) {
                    dragStartYRef.current = t.clientY;
                    setIsDraggingSheet(true);
                  }
                }}
                onTouchMove={(e) => {
                  const t = e.touches[0];
                  if (t && dragStartYRef.current !== null) {
                    setDragOffsetY(Math.max(0, t.clientY - dragStartYRef.current));
                  }
                }}
                onTouchEnd={(e) => {
                  const t = e.changedTouches[0];
                  finishSheetDrag(t?.clientY);
                }}
                className="pt-3 pb-2 flex justify-center bg-[var(--bg-surface)] shrink-0 touch-none cursor-grab active:cursor-grabbing select-none"
                aria-label="Swipe down to close platforms sheet"
              >
                <div className="w-11 h-1.5 rounded-full bg-[var(--border-strong)]/80" />
              </div>
              {pickerBody}
            </div>
          </div>
        ) : (
          <div
            role="dialog"
            aria-modal="false"
            aria-label="Official Indian Platforms"
            data-testid="platforms-picker-popover"
            className="absolute right-0 top-[calc(100%+8px)] z-[76] w-[390px] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
          >
            {pickerBody}
          </div>
        ))}
    </div>
  );
};
