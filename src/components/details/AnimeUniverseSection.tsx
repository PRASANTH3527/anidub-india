import React from 'react';
import { Layers, ArrowRight, ChevronRight, Compass, GitBranch } from 'lucide-react';
import { OptimizedImage } from '../OptimizedImage';
import type { FranchiseLinkItem } from '../../utils/animeDetailsV2';
import type { FranchiseEntry } from '../AnimeDetailPage';

export interface AnimeUniverseSectionProps {
  d1Entries: FranchiseLinkItem[];
  fallbackEntries: FranchiseEntry[];
  currentAnimeId: string;
  allAnime: any[];
  onSelectAnime?: (anime: any) => void;
  titleLabel?: string;
  'data-testid'?: string;
}

export type UniverseFilterTab = 'all' | 'main' | 'extras';

export type UniverseCategory = 'main' | 'extras';

export type UniverseBadgeKind =
  | 'Main Story'
  | 'Optional'
  | 'Recap'
  | 'Spin-off'
  | 'Separate Timeline';

export interface UniverseEntryClassification {
  category: UniverseCategory;
  badgeKind: UniverseBadgeKind;
  isAlternateTimeline: boolean;
}

/**
 * Pure classifier for Anime Universe 2.0 entries using `relation_label` and `note` (case-insensitive)
 * with ZERO database schema changes:
 * - Main Story: `Main Series`, `Sequel`, `Sequel Series`, `Sequel Movie`, or `Movie` entries
 *   whose `note` does NOT contain "optional", "recap", or "remake".
 * - Extras: `Spin-off`, `Prequel Spin-off`, `Side Story Movie`, `TV Special`, `Crossover Movie`,
 *   `Recap Movie`, `Recap Special`, `Alternate Continuity`, `Alternate Adaptation`, or any `Movie`
 *   whose `note` contains "optional", "recap", or "remake".
 */
export function classifyUniverseEntry(input: {
  relationLabel?: string | null;
  note?: string | null;
}): UniverseEntryClassification {
  const label = String(input.relationLabel || 'Main Series').trim().toLowerCase();
  const note = String(input.note || '').trim().toLowerCase();

  const isAlternateTimeline =
    label.includes('alternate continuity') ||
    label.includes('alternate adaptation') ||
    label.includes('alternate timeline') ||
    label === 'alternate';

  if (isAlternateTimeline) {
    return {
      category: 'extras',
      badgeKind: 'Separate Timeline',
      isAlternateTimeline: true,
    };
  }

  const hasRecapKeyword = label.includes('recap') || note.includes('recap');
  const hasOptionalOrRemakeInNote =
    note.includes('optional') || note.includes('recap') || note.includes('remake');
  const hasOptionalBadgeHint =
    note.includes('optional') ||
    note.includes('crossover') ||
    note.includes('remake') ||
    label.includes('crossover');

  const isMainRelationLabel =
    label === 'main series' ||
    label === 'sequel' ||
    label === 'sequel series' ||
    label === 'sequel movie' ||
    label === 'movie' ||
    label === 'main story';

  const isExplicitExtraLabel =
    label.includes('spin-off') ||
    label.includes('spinoff') ||
    label.includes('prequel') ||
    label.includes('side story') ||
    label.includes('tv special') ||
    label.includes('special') ||
    label.includes('ova') ||
    label.includes('crossover') ||
    label.includes('recap');

  const isMainStory =
    isMainRelationLabel && !isExplicitExtraLabel && !hasOptionalOrRemakeInNote;

  if (isMainStory) {
    return {
      category: 'main',
      badgeKind: 'Main Story',
      isAlternateTimeline: false,
    };
  }

  let badgeKind: UniverseBadgeKind = 'Spin-off';
  if (hasRecapKeyword) {
    badgeKind = 'Recap';
  } else if (hasOptionalBadgeHint) {
    badgeKind = 'Optional';
  } else if (
    label.includes('spin-off') ||
    label.includes('spinoff') ||
    label.includes('prequel') ||
    label.includes('side story')
  ) {
    badgeKind = 'Spin-off';
  } else {
    badgeKind = 'Optional';
  }

  return {
    category: 'extras',
    badgeKind,
    isAlternateTimeline: false,
  };
}

/**
 * Computes franchise-level Anime Universe 2.0 metadata:
 * - Whether to show filter tabs (`All` | `Main Story` | `Extras`): ONLY when total entries >= 4
 *   AND the franchise contains both Main Story and Extras.
 * - Default tab: always `all` (especially guaranteed when the currently open anime is in `Extras`).
 * - Whether the franchise consists purely of independent timelines (e.g. Gundam, Fullmetal Alchemist,
 *   Ghost in the Shell where every non-root entry is an alternate continuity/adaptation).
 */
export function resolveUniverseTimelineMeta(
  entries: Array<{
    relationLabel?: string | null;
    note?: string | null;
    isCurrent?: boolean;
  }>
): {
  mainCount: number;
  extrasCount: number;
  alternateCount: number;
  showFilterTabs: boolean;
  defaultTab: UniverseFilterTab;
  isPureIndependentTimelines: boolean;
} {
  let mainCount = 0;
  let extrasCount = 0;
  let alternateCount = 0;

  entries.forEach((entry) => {
    const c = classifyUniverseEntry(entry);
    if (c.category === 'main') mainCount += 1;
    else extrasCount += 1;
    if (c.isAlternateTimeline) alternateCount += 1;
  });

  const showFilterTabs = entries.length >= 4 && mainCount > 0 && extrasCount > 0;
  const nonAlternateMainCount = entries.filter((e) => {
    const c = classifyUniverseEntry(e);
    return c.category === 'main' && !c.isAlternateTimeline;
  }).length;

  // Purely independent timelines: either all entries are alternate timelines, or 1 anchor Main Series
  // alongside exclusively Alternate Continuity / Alternate Adaptation branches (0 sequels/movies).
  const isPureIndependentTimelines =
    entries.length >= 2 &&
    alternateCount > 0 &&
    alternateCount + (nonAlternateMainCount === 1 ? 1 : 0) === entries.length &&
    extrasCount === alternateCount;

  return {
    mainCount,
    extrasCount,
    alternateCount,
    showFilterTabs,
    defaultTab: 'all',
    isPureIndependentTimelines,
  };
}

function getClassificationBadgeStyles(badgeKind: UniverseBadgeKind): string {
  switch (badgeKind) {
    case 'Main Story':
      return 'bg-emerald-500/12 text-emerald-400 border-emerald-500/30';
    case 'Optional':
      return 'bg-amber-500/12 text-amber-300 border-amber-500/30';
    case 'Recap':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'Spin-off':
      return 'bg-sky-500/12 text-sky-300 border-sky-500/30';
    case 'Separate Timeline':
      return 'bg-fuchsia-500/12 text-fuchsia-300 border-fuchsia-500/30';
  }
}

interface UnifiedUniverseCard {
  id: string;
  title: string;
  watchOrder: number;
  relationLabel: string;
  contentType?: string;
  releaseYear?: number;
  poster?: string;
  note?: string | null;
  isCurrent: boolean;
  slug?: string;
  languages?: string[];
  classification: UniverseEntryClassification;
}

/**
 * Public Anime Details "Anime Universe 2.0" Franchise Navigator & Watch Order Card.
 * Prefers verified D1 anime_franchise_links joined with approved/published catalog records,
 * gracefully falls back to verified catalog-matched franchise entries, and renders NOTHING
 * when fewer than 2 entries exist.
 */
export const AnimeUniverseSection: React.FC<AnimeUniverseSectionProps> = ({
  d1Entries,
  fallbackEntries,
  currentAnimeId,
  allAnime,
  onSelectAnime,
  titleLabel = 'Franchise Watch Order',
  'data-testid': testId = 'franchise-watch-order',
}) => {
  const unifiedEntries: UnifiedUniverseCard[] = React.useMemo(() => {
    const hasD1Related =
      Array.isArray(d1Entries) &&
      (d1Entries.length >= 2 ||
        (d1Entries.length === 1 && String(d1Entries[0].anime_id) !== String(currentAnimeId)));

    if (hasD1Related) {
      return d1Entries.map((entry, idx) => {
        const matchedCatalog = allAnime.find((a) => String(a.id) === String(entry.anime_id));
        const rawType = String((entry as any).type || matchedCatalog?.type || '').trim();
        const relationLabel = entry.relation_label || 'Main Series';
        const classification = classifyUniverseEntry({
          relationLabel,
          note: entry.note,
        });
        return {
          id: String(entry.anime_id),
          title: entry.title,
          watchOrder: entry.watch_order || idx + 1,
          relationLabel,
          contentType: rawType || undefined,
          releaseYear: entry.release_year,
          poster: entry.poster,
          note: entry.note,
          isCurrent: Boolean(entry.is_current) || String(entry.anime_id) === String(currentAnimeId),
          slug: entry.slug,
          languages: entry.languages,
          classification,
        };
      });
    }

    if (Array.isArray(fallbackEntries) && fallbackEntries.length >= 2) {
      return fallbackEntries.map((entry, idx) => {
        const matchedCatalog = allAnime.find((a) => String(a.id) === String(entry.id));
        const rawType = String(matchedCatalog?.type || '').trim();
        const relationLabel = entry.relationType || 'Main Series';
        const classification = classifyUniverseEntry({
          relationLabel,
          note: null,
        });
        return {
          id: String(entry.id),
          title: entry.title,
          watchOrder: entry.seasonNumber || idx + 1,
          relationLabel,
          contentType: rawType || undefined,
          releaseYear: entry.releaseYear,
          poster: entry.poster,
          note: null,
          isCurrent: String(entry.id) === String(currentAnimeId),
          slug: matchedCatalog?.slug,
          languages: Array.isArray(matchedCatalog?.languages)
            ? matchedCatalog.languages
            : typeof matchedCatalog?.languages === 'string'
              ? matchedCatalog.languages
                  .split(/[,/|•]+/)
                  .map((s: string) => s.trim())
                  .filter(Boolean)
              : undefined,
          classification,
        };
      });
    }

    return [];
  }, [d1Entries, fallbackEntries, currentAnimeId, allAnime]);

  const timelineMeta = React.useMemo(
    () => resolveUniverseTimelineMeta(unifiedEntries),
    [unifiedEntries]
  );

  const [activeTab, setActiveTab] = React.useState<UniverseFilterTab>(timelineMeta.defaultTab);

  // Reset active filter tab to 'all' whenever currentAnimeId changes (especially if current anime is in Extras)
  React.useEffect(() => {
    setActiveTab('all');
  }, [currentAnimeId]);

  const filteredEntries = React.useMemo(() => {
    if (!timelineMeta.showFilterTabs || activeTab === 'all') {
      return unifiedEntries;
    }
    return unifiedEntries.filter((entry) => entry.classification.category === activeTab);
  }, [unifiedEntries, timelineMeta.showFilterTabs, activeTab]);

  // Hide completely when no related entries exist
  if (unifiedEntries.length === 0) return null;

  const currentIdx = unifiedEntries.findIndex((e) => e.isCurrent);
  const candidateNext =
    currentIdx >= 0 && currentIdx + 1 < unifiedEntries.length
      ? unifiedEntries[currentIdx + 1]
      : null;
  const nextEntry =
    candidateNext &&
    !candidateNext.classification.isAlternateTimeline &&
    !timelineMeta.isPureIndependentTimelines
      ? candidateNext
      : null;

  const resolveClickableTarget = (entry: UnifiedUniverseCard) => {
    const fromCatalog = allAnime.find((a) => String(a.id) === String(entry.id));
    if (fromCatalog) return fromCatalog;
    return {
      id: entry.id,
      slug: entry.slug,
      title: entry.title,
      type: entry.contentType,
      poster: entry.poster,
      releaseYear: entry.releaseYear,
      languages: entry.languages || [],
    };
  };

  return (
    <section
      data-testid={testId}
      className="rounded-[var(--radius-card)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 mb-3.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-[9px] bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[15px] sm:text-[16px] font-bold text-[var(--text-primary)] truncate">
              {titleLabel}
            </h2>
            <p
              data-testid="universe-header-subtitle"
              className="text-[11px] text-[var(--text-secondary)] truncate"
            >
              {timelineMeta.isPureIndependentTimelines
                ? 'Independent timelines — you can start with any branch.'
                : 'Jump between related series, movies & spin-offs'}
            </p>
          </div>
        </div>

        <span className="text-[12px] font-semibold text-[var(--text-secondary)] tabular-nums shrink-0">
          {unifiedEntries.length} {unifiedEntries.length === 1 ? 'entry' : 'entries'}
        </span>
      </div>

      {/* Smart Filter Tabs ("All" | "Main Story" | "Extras") — shown ONLY when >= 4 entries AND both Main Story & Extras exist */}
      {timelineMeta.showFilterTabs && (
        <div
          role="tablist"
          aria-label="Filter franchise entries"
          data-testid="universe-filter-tabs"
          className="mb-3 flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: 'all' as const, label: 'All', count: unifiedEntries.length },
              { id: 'main' as const, label: 'Main Story', count: timelineMeta.mainCount },
              { id: 'extras' as const, label: 'Extras', count: timelineMeta.extrasCount },
            ] as const
          ).map((tab) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`universe-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[32px] px-2.5 py-1 rounded-[9px] text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-[5px] text-[10px] font-extrabold tabular-nums ${
                    isSelected
                      ? 'bg-black/20 text-[var(--accent-on-primary)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-muted)]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Smart "Watch Next" guidance bar when a verified linear next title follows the current entry */}
      {nextEntry && onSelectAnime && (
        <div
          data-testid="smart-watch-next-banner"
          className="mb-3 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 py-2 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <span className="text-[12px] font-semibold text-[var(--text-secondary)] shrink-0">
              Next:
            </span>
            <span className="text-[13px] font-bold text-[var(--text-primary)] truncate">
              #{nextEntry.watchOrder} {nextEntry.title}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              const target = resolveClickableTarget(nextEntry);
              if (target) onSelectAnime(target);
            }}
            className="min-h-[36px] px-3 rounded-[9px] bg-[var(--accent-soft)] hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/30 text-[12px] font-bold inline-flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
          >
            <span>Open</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Compact Vertical Watch Order Timeline (0px horizontal overflow on mobile & all 12 themes) */}
      <ol className="space-y-2">
        {filteredEntries.map((entry, idx) => {
          const targetAnime = resolveClickableTarget(entry);
          const isClickable = !entry.isCurrent && Boolean(targetAnime) && Boolean(onSelectAnime);
          const showTypeBadge =
            Boolean(entry.contentType) &&
            entry.contentType!.toLowerCase() !== entry.relationLabel.toLowerCase();
          const showBranchIcon =
            entry.classification.isAlternateTimeline || timelineMeta.isPureIndependentTimelines;

          return (
            <li key={`${entry.id}-${entry.watchOrder}`}>
              <button
                type="button"
                data-testid={`universe-entry-${entry.watchOrder}`}
                disabled={!isClickable}
                onClick={() => {
                  if (isClickable && targetAnime && onSelectAnime) {
                    onSelectAnime(targetAnime);
                  }
                }}
                className={`w-full text-left rounded-[12px] border p-2.5 flex items-center gap-2.5 transition-colors ${
                  entry.isCurrent
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-primary)]/60 cursor-default'
                    : isClickable
                      ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 cursor-pointer'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] opacity-90 cursor-default'
                }`}
              >
                {/* Left Badge Slot: Sequential Order Number OR Separate Timeline Branch Icon */}
                <span
                  data-testid={
                    showBranchIcon
                      ? `universe-branch-icon-${entry.watchOrder}`
                      : `universe-order-badge-${entry.watchOrder}`
                  }
                  className={`w-8 h-8 rounded-[8px] text-[12px] font-extrabold flex items-center justify-center shrink-0 tabular-nums ${
                    entry.isCurrent
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                      : showBranchIcon
                        ? 'bg-fuchsia-500/12 border border-fuchsia-500/30 text-fuchsia-300'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]'
                  }`}
                >
                  {showBranchIcon ? (
                    <GitBranch className="w-4 h-4" aria-label="Separate timeline branch" />
                  ) : (
                    `#${entry.watchOrder || idx + 1}`
                  )}
                </span>

                {/* Poster Thumbnail */}
                <div className="w-10 h-14 rounded-[8px] overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)] shrink-0 flex items-center justify-center">
                  {entry.poster ? (
                    <OptimizedImage
                      src={entry.poster}
                      alt={entry.title}
                      width={40}
                      height={56}
                      loading="lazy"
                      className="w-full h-full object-cover"
                      aspectRatio="portrait"
                    />
                  ) : showBranchIcon ? (
                    <GitBranch className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  ) : (
                    <span className="text-[11px] font-bold text-[var(--text-muted)] tabular-nums">
                      #{entry.watchOrder}
                    </span>
                  )}
                </div>

                {/* Title, Relation & Classification Badges, Dubs & Optional Note */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] sm:text-[14px] font-bold text-[var(--text-primary)] truncate">
                      {entry.title}
                    </span>
                    {entry.isCurrent && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded-[6px] bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-bold uppercase tracking-wide">
                        Current
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <span className="px-1.5 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-semibold text-[var(--text-secondary)]">
                      {entry.relationLabel}
                    </span>
                    <span
                      data-testid={`universe-classification-badge-${entry.watchOrder}`}
                      className={`px-1.5 py-0.5 rounded-[6px] border font-semibold ${getClassificationBadgeStyles(
                        entry.classification.badgeKind
                      )}`}
                    >
                      {entry.classification.badgeKind}
                    </span>
                    {showTypeBadge && (
                      <span className="px-1.5 py-0.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-semibold text-[var(--accent-primary)]">
                        {entry.contentType}
                      </span>
                    )}
                    {entry.releaseYear ? (
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {entry.releaseYear}
                      </span>
                    ) : null}
                    {entry.languages && entry.languages.length > 0 && (
                      <span className="text-[10px] font-medium text-[var(--text-muted)] truncate">
                        • {entry.languages.slice(0, 3).join(', ')}
                        {entry.languages.length > 3 ? ` +${entry.languages.length - 3}` : ''}
                      </span>
                    )}
                  </div>

                  {entry.note && (
                    <p className="mt-1 text-[11px] text-[var(--text-muted)] line-clamp-2 leading-snug">
                      {entry.note}
                    </p>
                  )}
                </div>

                {isClickable && (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
