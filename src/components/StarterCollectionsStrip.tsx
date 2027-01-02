import React, { useMemo } from 'react';
import { Flame, PlaySquare, ShieldCheck, Sparkles, Timer, X } from 'lucide-react';
import {
  DEFAULT_STARTER_COLLECTIONS_CONFIG,
  computeStarterCollectionCounts,
  type StarterCollectionId,
  type StarterCollectionMeta,
  type StarterCollectionsConfig,
} from '../utils/starterCollections';

export interface StarterCollectionsStripProps {
  /** Full catalog pool (NEVER a paginated 12-item slice). Pass empty array when full index is not loaded yet. */
  catalogAnimePool: readonly Record<string, any>[];
  /** Admin-controlled config delivered from the cached catalog summary payload. */
  config?: StarterCollectionsConfig | null;
  /** Precomputed full-catalog counts from cached catalog summary payload (for preferredLanguage). */
  serverCounts?: Record<string, number> | null;
  preferredLanguage?: string;
  activeCollection: StarterCollectionId | null;
  onSelectCollection: (collectionId: StarterCollectionId | null) => void;
}

const LEGACY_LUCIDE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  'free-youtube': PlaySquare,
  'weekend-binge': Timer,
  'completed-shonen': Flame,
  'family-safe': ShieldCheck,
};

const ACTIVE_COLOR_MAP: Record<string, string> = {
  emerald: 'bg-emerald-500/18 border-emerald-500/60 text-emerald-700 dark:text-emerald-300',
  violet: 'bg-[var(--accent-primary)]/18 border-[var(--accent-primary)]/60 text-[var(--accent-hover)]',
  amber: 'bg-amber-500/18 border-amber-500/60 text-amber-700 dark:text-amber-300',
  sky: 'bg-sky-500/18 border-sky-500/60 text-sky-700 dark:text-sky-300',
  rose: 'bg-rose-500/18 border-rose-500/60 text-rose-700 dark:text-rose-300',
  indigo: 'bg-indigo-500/18 border-indigo-500/60 text-indigo-700 dark:text-indigo-300',
};

const IDLE_ICON_COLOR_MAP: Record<string, string> = {
  emerald: 'text-emerald-600 dark:text-emerald-400',
  violet: 'text-[var(--accent-primary)]',
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
  rose: 'text-rose-600 dark:text-rose-400',
  indigo: 'text-indigo-600 dark:text-indigo-400',
};

function renderCollectionIcon(
  col: StarterCollectionMeta,
  isActive: boolean
): React.ReactNode {
  const iconKey = String(col.icon || col.id || '').trim();
  const LegacyIcon = LEGACY_LUCIDE_ICON_MAP[iconKey];
  if (LegacyIcon) {
    return (
      <LegacyIcon
        className={`w-3.5 h-3.5 shrink-0 ${
          isActive ? 'text-current' : IDLE_ICON_COLOR_MAP[col.accentClass] || ''
        }`}
      />
    );
  }
  return (
    <span className="text-[13px] leading-none shrink-0" aria-hidden="true">
      {iconKey || '✨'}
    </span>
  );
}

export const StarterCollectionsStrip: React.FC<StarterCollectionsStripProps> = ({
  catalogAnimePool,
  config,
  serverCounts = null,
  preferredLanguage = 'All',
  activeCollection,
  onSelectCollection,
}) => {
  const effectiveConfig = config ?? DEFAULT_STARTER_COLLECTIONS_CONFIG;
  const enabledCollections = useMemo(
    () => (Array.isArray(effectiveConfig.collections) ? effectiveConfig.collections.filter((c) => c.enabled) : []),
    [effectiveConfig.collections]
  );

  // Prefer live counts computed over the full client catalog index when loaded;
  // otherwise use server-precomputed full-catalog counts from the cached summary payload.
  const counts = useMemo(() => {
    if (Array.isArray(catalogAnimePool) && catalogAnimePool.length > 0) {
      return computeStarterCollectionCounts(
        catalogAnimePool,
        preferredLanguage,
        enabledCollections
      );
    }
    return serverCounts ?? {};
  }, [catalogAnimePool, serverCounts, preferredLanguage, enabledCollections]);

  // Hide any collection with 0 matches (unless currently selected so user can clear it)
  const visibleCollections = useMemo(
    () =>
      enabledCollections.filter((col) => {
        const count = Number(counts[col.id]) || 0;
        return count > 0 || activeCollection === col.id;
      }),
    [enabledCollections, counts, activeCollection]
  );

  if (effectiveConfig.enabled === false) return null;
  if (visibleCollections.length === 0 && !activeCollection) return null;

  const langTag =
    preferredLanguage && preferredLanguage.toLowerCase() !== 'all'
      ? preferredLanguage
      : 'All 6 Languages';

  return (
    <section
      aria-label="Pan-Indian Starter Collections"
      data-testid="starter-collections-strip"
      className="pt-1 pb-0 space-y-1"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <h2 className="text-[11.5px] sm:text-[12.5px] font-extrabold text-[var(--text-primary)] tracking-tight truncate">
            Starter Collections
          </h2>
          <span className="hidden sm:inline text-[10.5px] font-semibold text-[var(--text-muted)]">
            • {langTag}
          </span>
        </div>

        {activeCollection && (
          <button
            type="button"
            data-testid="starter-collection-clear-btn"
            onClick={() => onSelectCollection(null)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10.5px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {visibleCollections.map((col) => {
          const isActive = activeCollection === col.id;
          const count = Number(counts[col.id]) || 0;
          return (
            <button
              key={col.id}
              type="button"
              data-testid={`starter-collection-pill-${col.id}`}
              aria-pressed={isActive}
              title={col.description || col.label}
              onClick={() => onSelectCollection(isActive ? null : col.id)}
              className={`min-h-[34px] px-2.5 py-1 rounded-[10px] border inline-flex items-center gap-1.5 text-[11px] sm:text-[12px] font-bold whitespace-nowrap transition-all shrink-0 cursor-pointer ${
                isActive
                  ? ACTIVE_COLOR_MAP[col.accentClass] || ACTIVE_COLOR_MAP.violet
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[var(--text-primary)]'
              }`}
            >
              {renderCollectionIcon(col, isActive)}
              <span>{col.label}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold tabular-nums ${
                  isActive
                    ? 'bg-black/15 dark:bg-white/15 text-current'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
