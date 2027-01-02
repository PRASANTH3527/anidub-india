import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { cloudflareApi } from '../../services/cloudflareApi';
import {
  PERSONAL_TRACKER_LANGUAGE_FILTERS,
  PERSONAL_TRACKER_LIMIT_OPTIONS,
  PERSONAL_TRACKER_RANGE_FILTERS,
  type PersonalTrackerInsightsResponse,
  type PersonalTrackerLanguageFilter,
  type PersonalTrackerLimitOption,
  type PersonalTrackerRangeFilter,
  type PersonalTrackerTopItem,
} from '../../utils/personalTrackerInsights';

export interface AdminPersonalTrackerInsightsTabProps {
  onAddMissingAnimeTitle?: (title: string) => void;
}

const LIMIT_LABELS: Record<PersonalTrackerLimitOption, string> = {
  '10': 'Top 10',
  '20': 'Top 20',
  '50': 'Top 50',
  '100': 'Top 100',
  all: 'All',
};

const RANGE_LABELS: Record<PersonalTrackerRangeFilter, string> = {
  all: 'All Time',
  '30d': '30 Days',
  '7d': '7 Days',
};

function getTitleInitials(title: string): string {
  const words = title
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'AN';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
}

const PosterThumb: React.FC<{ title: string; posterUrl: string }> = ({ title, posterUrl }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(posterUrl) && !imgFailed;

  if (!showImage) {
    return (
      <div
        data-testid="insights-poster-fallback"
        aria-hidden="true"
        className="w-12 h-16 rounded-xl shrink-0 bg-gradient-to-br from-purple-900/90 via-indigo-950 to-slate-950 border border-purple-500/35 flex flex-col items-center justify-center shadow-inner"
      >
        <span className="text-xs font-black tracking-wider text-purple-200">
          {getTitleInitials(title)}
        </span>
      </div>
    );
  }

  return (
    <img
      src={posterUrl}
      alt={title}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className="w-12 h-16 rounded-xl object-cover shrink-0 border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
    />
  );
};

export const AdminPersonalTrackerInsightsTab: React.FC<
  AdminPersonalTrackerInsightsTabProps
> = ({ onAddMissingAnimeTitle }) => {
  const [limit, setLimit] = useState<PersonalTrackerLimitOption>('10');
  const [language, setLanguage] = useState<PersonalTrackerLanguageFilter>('all');
  const [range, setRange] = useState<PersonalTrackerRangeFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [data, setData] = useState<PersonalTrackerInsightsResponse | null>(null);
  const [items, setItems] = useState<PersonalTrackerTopItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadInsights = useCallback(
    async (opts?: { append?: boolean; offset?: number }) => {
      const append = Boolean(opts?.append);
      const offset = append ? Math.max(0, Number(opts?.offset || 0)) : 0;
      const seq = ++requestSeqRef.current;

      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const res = await cloudflareApi.fetchAdminPersonalTrackerTop({
          limit,
          offset,
          language,
          range,
          search: debouncedSearch,
        });
        if (seq !== requestSeqRef.current) return;
        setData(res);
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load Personal Tracker insights.');
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    [limit, language, range, debouncedSearch]
  );

  // Lazy-loads only when this tab mounts or filter state changes.
  useEffect(() => {
    void loadInsights({ append: false, offset: 0 });
  }, [loadInsights]);

  const handleLoadMore = () => {
    if (!data?.pagination.has_more || data.pagination.next_offset === null || isLoadingMore) {
      return;
    }
    void loadInsights({ append: true, offset: data.pagination.next_offset });
  };

  const summary = data?.summary || {
    total_entries: 0,
    unique_titles: 0,
    active_tracker_users: 0,
  };

  return (
    <div
      data-testid="admin-personal-tracker-insights"
      className="space-y-4 sm:space-y-5 w-full max-w-full overflow-x-clip"
    >
      {/* HEADER BAR */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4 text-purple-400" />
            </div>
            <h2 className="text-base sm:text-lg font-black text-[var(--text-primary)] tracking-tight">
              Personal Tracker Insights
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-[10px] font-extrabold inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 shrink-0" />
              Privacy-Safe Aggregates
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Most-saved anime across user personal trackers. Aggregated counts only — no personal
            notes, emails, or user IDs are queried or exposed.
          </p>
        </div>

        <button
          type="button"
          data-testid="insights-refresh-btn"
          onClick={() => void loadInsights({ append: false, offset: 0 })}
          disabled={isLoading || isLoadingMore}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-extrabold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-purple-400' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* KPI SUMMARY CARDS */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div
          data-testid="insights-kpi-total-entries"
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:p-4 flex items-center justify-between gap-2 sm:gap-3"
        >
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate">
              Saved Entries
            </div>
            <div className="mt-1 text-lg sm:text-2xl font-black font-mono tabular-nums text-[var(--text-primary)]">
              {summary.total_entries.toLocaleString()}
            </div>
          </div>
          <div className="hidden sm:flex w-10 h-10 rounded-xl bg-purple-500/15 border border-purple-500/25 items-center justify-center shrink-0">
            <Bookmark className="w-5 h-5 text-purple-400" />
          </div>
        </div>

        <div
          data-testid="insights-kpi-unique-titles"
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:p-4 flex items-center justify-between gap-2 sm:gap-3"
        >
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate">
              Unique Titles
            </div>
            <div className="mt-1 text-lg sm:text-2xl font-black font-mono tabular-nums text-[var(--text-primary)]">
              {summary.unique_titles.toLocaleString()}
            </div>
          </div>
          <div className="hidden sm:flex w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/25 items-center justify-center shrink-0">
            <Film className="w-5 h-5 text-sky-400" />
          </div>
        </div>

        <div
          data-testid="insights-kpi-active-users"
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 sm:p-4 flex items-center justify-between gap-2 sm:gap-3"
        >
          <div className="min-w-0">
            <div className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate">
              Active Users
            </div>
            <div className="mt-1 text-lg sm:text-2xl font-black font-mono tabular-nums text-[var(--text-primary)]">
              {summary.active_tracker_users.toLocaleString()}
            </div>
          </div>
          <div className="hidden sm:flex w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 items-center justify-center shrink-0">
            <Users className="w-5 h-5 text-emerald-400" />
          </div>
        </div>
      </div>

      {/* FILTER CONTROLS */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 sm:p-4 space-y-3">
        {/* Row 1: Limit Selector + Search */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
              Result Limit
            </div>
            <div
              role="group"
              aria-label="Top result limit"
              className="flex flex-wrap items-center gap-1.5"
            >
              {PERSONAL_TRACKER_LIMIT_OPTIONS.map((opt) => {
                const active = limit === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    data-testid={`insights-limit-${opt}`}
                    aria-pressed={active}
                    onClick={() => setLimit(opt)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#c084fc] text-[#090d16] shadow-sm shadow-purple-500/20'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    }`}
                  >
                    {LIMIT_LABELS[opt]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative w-full lg:w-72 shrink-0">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              data-testid="insights-search-input"
              placeholder="Search tracked anime title..."
              aria-label="Search tracked anime title"
              className="w-full min-h-[40px] pl-9 pr-9 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:outline-none focus:border-purple-500/60"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput('')}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Language Filter + Time Range */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] mr-1">
              Language:
            </span>
            {PERSONAL_TRACKER_LANGUAGE_FILTERS.map((lang) => {
              const active = language === lang;
              const slug = lang.toLowerCase().replace(/\s+/g, '-');
              return (
                <button
                  key={lang}
                  type="button"
                  data-testid={`insights-lang-${slug}`}
                  aria-pressed={active}
                  onClick={() => setLanguage(lang)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-purple-600 text-white'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {lang === 'all' ? 'All Languages' : lang}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] mr-1">
              Range:
            </span>
            {PERSONAL_TRACKER_RANGE_FILTERS.map((rng) => {
              const active = range === rng;
              return (
                <button
                  key={rng}
                  type="button"
                  data-testid={`insights-range-${rng}`}
                  aria-pressed={active}
                  onClick={() => setRange(rng)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                  }`}
                >
                  {RANGE_LABELS[rng]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ERROR BANNER */}
      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p className="text-xs font-bold text-rose-500 dark:text-rose-300">{error}</p>
          <button
            type="button"
            onClick={() => void loadInsights({ append: false, offset: 0 })}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-200 text-xs font-extrabold cursor-pointer shrink-0"
          >
            Try Again
          </button>
        </div>
      )}

      {/* RANKED LIST */}
      {isLoading ? (
        <div className="space-y-2.5">
          {[1, 2, 3, 4].map((skeletonIdx) => (
            <div
              key={skeletonIdx}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 animate-pulse flex items-center gap-3"
            >
              <div className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] shrink-0" />
              <div className="w-12 h-16 rounded-xl bg-[var(--bg-elevated)] shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-44 rounded bg-[var(--bg-elevated)]" />
                <div className="h-3 w-64 max-w-full rounded bg-[var(--bg-elevated)]" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div
          data-testid="insights-empty-state"
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center space-y-2"
        >
          <Sparkles className="w-8 h-8 text-purple-400 mx-auto" />
          <div className="text-sm font-extrabold text-[var(--text-primary)]">
            {data && !data.tableReady
              ? 'Personal Tracker table has no entries yet'
              : 'No matching tracked anime found'}
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            {debouncedSearch || language !== 'all' || range !== 'all'
              ? 'Try clearing your search or switching to All Languages / All Time.'
              : 'As signed-in users save anime to their Personal Tracker, the most-requested titles will rank here automatically.'}
          </p>
        </div>
      ) : (
        <div data-testid="insights-ranked-list" className="space-y-2.5">
          <div className="flex items-center justify-between px-1 text-[11px] font-bold text-[var(--text-secondary)]">
            <span>
              Showing <strong className="text-[var(--text-primary)] tabular-nums">{items.length}</strong>{' '}
              ranked title{items.length === 1 ? '' : 's'}
            </span>
            {data?.pagination.has_more && <span>More titles available</span>}
          </div>

          {items.map((item) => {
            const rankBadgeClass =
              item.rank === 1
                ? 'bg-amber-400/20 text-amber-700 dark:text-amber-300 border-amber-500/45'
                : item.rank === 2
                  ? 'bg-slate-400/20 text-slate-700 dark:text-slate-200 border-slate-400/45'
                  : item.rank === 3
                    ? 'bg-orange-400/20 text-orange-700 dark:text-orange-300 border-orange-500/45'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]';

            return (
              <article
                key={`${item.normalized_title}-${item.rank}`}
                data-testid={`insights-row-${item.rank}`}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center gap-3 hover:border-purple-500/35 transition-colors"
              >
                {/* Left cluster: Rank + Poster + Main Meta */}
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div
                    className={`min-w-[36px] h-9 px-2 rounded-xl border font-mono tabular-nums text-xs font-black flex items-center justify-center shrink-0 ${rankBadgeClass}`}
                  >
                    #{item.rank}
                  </div>

                  <PosterThumb title={item.title} posterUrl={item.poster_url} />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-black text-[var(--text-primary)] leading-snug break-words">
                        {item.title}
                      </h3>
                      <span className="px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-secondary)] shrink-0">
                        {item.media_type}
                      </span>
                      {item.in_main_catalog ? (
                        <span
                          data-testid={`insights-catalog-badge-${item.rank}`}
                          className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-extrabold inline-flex items-center gap-1 shrink-0"
                        >
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          In Catalog
                        </span>
                      ) : (
                        <span
                          data-testid={`insights-catalog-badge-${item.rank}`}
                          className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[10px] font-extrabold shrink-0"
                        >
                          Not in Catalog
                        </span>
                      )}
                    </div>

                    {/* Language Split Pills */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {item.japanese_sub_count > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-bold tabular-nums">
                          JP Sub · {item.japanese_sub_count}
                        </span>
                      )}
                      {item.english_dub_count > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-300 font-bold tabular-nums">
                          Eng Dub · {item.english_dub_count}
                        </span>
                      )}
                      {item.other_lang_count > 0 && (
                        <span className="px-2 py-0.5 rounded-md bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-300 font-bold tabular-nums">
                          Other · {item.other_lang_count}
                        </span>
                      )}
                      {item.avg_personal_rating !== null && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-300 font-extrabold inline-flex items-center gap-1 tabular-nums">
                          <Star className="w-3 h-3 fill-current shrink-0" />
                          {item.avg_personal_rating.toFixed(1)}
                          <span className="opacity-75 font-semibold">({item.rated_count})</span>
                        </span>
                      )}
                    </div>

                    {/* Watch Status Split */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)] font-semibold tabular-nums">
                      <span>Watching: {item.watching_count}</span>
                      <span>Completed: {item.completed_count}</span>
                      <span>Plan: {item.plan_to_watch_count}</span>
                    </div>
                  </div>
                </div>

                {/* Right cluster: Users Saved Badge + Optional Add Action */}
                <div className="flex flex-wrap md:flex-col items-center md:items-end justify-between gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-[var(--border-subtle)] shrink-0">
                  <div
                    data-testid={`insights-users-saved-${item.rank}`}
                    className="px-3 py-1.5 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-600 dark:text-purple-300 inline-flex items-center gap-1.5"
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-sm font-black font-mono tabular-nums">
                      {item.unique_users.toLocaleString()}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                      {item.unique_users === 1 ? 'User' : 'Users'}
                    </span>
                  </div>

                  {!item.in_main_catalog && onAddMissingAnimeTitle && (
                    <button
                      type="button"
                      data-testid={`insights-add-catalog-${item.rank}`}
                      onClick={() => onAddMissingAnimeTitle(item.title)}
                      className="min-h-[44px] w-full sm:w-auto px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-purple-600 hover:text-white border border-[var(--border-subtle)] text-[11px] font-extrabold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Add to Catalog</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}

          {/* LOAD MORE PAGINATION */}
          {data?.pagination.has_more && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                data-testid="insights-load-more-btn"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors shadow-sm shadow-purple-600/25"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading more...</span>
                  </>
                ) : (
                  <span>Load More Titles</span>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
