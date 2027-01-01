import React, { useMemo, useState } from 'react';
import { Sparkles, Star } from 'lucide-react';
import {
  NEW_DUBS_MAX_ITEMS,
  selectNewDubsThisWeek,
  type NewDubCandidateRecord,
} from '../utils/newDubsThisWeek';

export interface NewDubsThisWeekStripProps<T extends NewDubCandidateRecord = NewDubCandidateRecord> {
  catalogAnimePool: readonly T[];
  preferredLanguage?: string;
  onSelectAnime: (anime: T) => void;
  maxItems?: number;
}

const NewDubPoster: React.FC<{
  src: string;
  title: string;
}> = ({ src, title }) => {
  const [hasError, setHasError] = useState(false);

  const initials = useMemo(() => {
    const words = String(title || 'AD')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) return 'AD';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }, [title]);

  if (!src || hasError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-indigo-950 via-violet-950 to-slate-900 text-indigo-100 select-none">
        <span className="text-sm font-black tracking-tight">{initials}</span>
        <span className="text-[8px] font-bold uppercase tracking-widest text-indigo-300/80 mt-0.5">
          AniDub
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
    />
  );
};

export function NewDubsThisWeekStrip<T extends NewDubCandidateRecord = NewDubCandidateRecord>({
  catalogAnimePool,
  preferredLanguage,
  onSelectAnime,
  maxItems = NEW_DUBS_MAX_ITEMS,
}: NewDubsThisWeekStripProps<T>): React.ReactElement | null {
  const items = useMemo(
    () =>
      selectNewDubsThisWeek(catalogAnimePool, {
        maxItems,
        preferredLanguage,
      }),
    [catalogAnimePool, maxItems, preferredLanguage]
  );

  if (items.length === 0) return null;

  return (
    <section
      aria-label="New Dubs This Week"
      data-testid="new-dubs-this-week-strip"
      className="pt-1 pb-0.5"
    >
      <div className="flex items-center justify-between gap-2 mb-1.5 px-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-500 dark:text-emerald-300 shrink-0">
            <Sparkles className="w-3 h-3" aria-hidden="true" />
          </span>
          <h2 className="text-[12px] sm:text-[13px] font-extrabold tracking-tight text-[var(--text-primary)] truncate">
            New Dubs This Week
          </h2>
        </div>
        <span
          data-testid="new-dubs-strip-count"
          className="text-[10.5px] font-bold text-[var(--text-secondary)] tabular-nums shrink-0"
        >
          {items.length} fresh {items.length === 1 ? 'drop' : 'drops'}
        </span>
      </div>

      <div className="relative">
        <div className="flex items-stretch gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar snap-x snap-mandatory pr-6 pb-1">
          {items.map((entry) => {
            const numericRating = Number(entry.anime.rating);
            const hasRating = Number.isFinite(numericRating) && numericRating > 0;

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onSelectAnime(entry.anime)}
                title={`${entry.title} • ${entry.dubLanguages.join(', ') || 'Indian Dub'}`}
                aria-label={`${entry.title} — New dub (${entry.compactLangLabel})`}
                data-testid="new-dubs-strip-card"
                className="group w-[92px] sm:w-[104px] shrink-0 snap-start text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] rounded-[10px] transition-transform duration-150 active:scale-[0.97] cursor-pointer"
              >
                <div className="relative aspect-[2/3] w-full rounded-[10px] overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] group-hover:border-[var(--accent-primary)]/60 shadow-xs">
                  <NewDubPoster src={entry.posterSrc} title={entry.title} />

                  {/* Crisp NEW DUB / AIRING pill */}
                  <span
                    data-testid="new-dubs-strip-new-badge"
                    className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-[5px] text-white text-[8.5px] font-black uppercase leading-none tracking-wider shadow-sm ${
                      entry.isAiring ? 'bg-violet-600' : 'bg-emerald-600'
                    }`}
                  >
                    {entry.pillLabel}
                  </span>

                  {/* Subtle rating pill when available */}
                  {hasRating && (
                    <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 px-1 py-0.5 rounded-[5px] bg-black/75 backdrop-blur-xs text-amber-300 text-[9px] font-extrabold leading-none tabular-nums">
                      <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                      {numericRating.toFixed(1)}
                    </span>
                  )}

                  {/* Bottom gradient scrim for subtle depth */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/55 to-transparent"
                  />
                </div>

                <div className="mt-1 px-0.5 space-y-0.5">
                  <div className="text-[11px] font-bold text-[var(--text-primary)] leading-tight truncate group-hover:text-[var(--accent-primary)] transition-colors">
                    {entry.title}
                  </div>
                  <div className="text-[9.5px] font-semibold text-[var(--text-secondary)] leading-tight truncate">
                    {entry.compactLangLabel}
                  </div>
                  {entry.primaryPlatformLabel && (
                    <div
                      data-testid="new-dubs-strip-ott-badge"
                      className="inline-flex items-center max-w-full px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[8.5px] font-bold text-[var(--text-secondary)] leading-none truncate"
                    >
                      {entry.primaryPlatformLabel}
                      {entry.extraPlatformCount > 0 ? ` +${entry.extraPlatformCount}` : ''}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Right-edge fade cue matching OttLogoStrip */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-0 bottom-0 w-6 bg-gradient-to-l from-[var(--bg-canvas)] via-[var(--bg-canvas)]/75 to-transparent"
        />
      </div>
    </section>
  );
}
