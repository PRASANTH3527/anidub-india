import React, { useMemo } from 'react';
import { Flame, PlaySquare, ShieldCheck, Sparkles, Timer, X } from 'lucide-react';
import {
  STARTER_COLLECTIONS,
  computeStarterCollectionCounts,
  type StarterCollectionId,
} from '../utils/starterCollections';

export interface StarterCollectionsStripProps {
  catalogAnimePool: readonly Record<string, any>[];
  preferredLanguage?: string;
  activeCollection: StarterCollectionId | null;
  onSelectCollection: (collectionId: StarterCollectionId | null) => void;
}

const COLLECTION_ICON_MAP: Record<StarterCollectionId, React.ComponentType<{ className?: string }>> = {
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
};

const IDLE_ICON_COLOR_MAP: Record<string, string> = {
  emerald: 'text-emerald-600 dark:text-emerald-400',
  violet: 'text-[var(--accent-primary)]',
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
};

export const StarterCollectionsStrip: React.FC<StarterCollectionsStripProps> = ({
  catalogAnimePool,
  preferredLanguage = 'All',
  activeCollection,
  onSelectCollection,
}) => {
  const counts = useMemo(
    () => computeStarterCollectionCounts(catalogAnimePool, preferredLanguage),
    [catalogAnimePool, preferredLanguage]
  );

  const hasAnyMatches = Object.values(counts).some((c) => c > 0);
  if (!hasAnyMatches && !activeCollection) return null;

  const langTag =
    preferredLanguage && preferredLanguage.toLowerCase() !== 'all'
      ? preferredLanguage
      : 'All 6 Languages';

  return (
    <section
      aria-label="Pan-Indian Starter Collections"
      data-testid="starter-collections-strip"
      className="pt-1.5 pb-0.5 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <h2 className="text-[12px] sm:text-[13px] font-extrabold text-[var(--text-primary)] tracking-tight truncate">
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

      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {STARTER_COLLECTIONS.map((col) => {
          const Icon = COLLECTION_ICON_MAP[col.id];
          const isActive = activeCollection === col.id;
          const count = counts[col.id] || 0;
          return (
            <button
              key={col.id}
              type="button"
              data-testid={`starter-collection-pill-${col.id}`}
              aria-pressed={isActive}
              title={col.description}
              onClick={() => onSelectCollection(isActive ? null : col.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-[11px] border inline-flex items-center gap-1.5 text-[11.5px] sm:text-[12px] font-bold whitespace-nowrap transition-all shrink-0 cursor-pointer ${
                isActive
                  ? ACTIVE_COLOR_MAP[col.accentClass] || ACTIVE_COLOR_MAP.violet
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[var(--text-primary)]'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-current' : IDLE_ICON_COLOR_MAP[col.accentClass] || ''
                }`}
              />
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
