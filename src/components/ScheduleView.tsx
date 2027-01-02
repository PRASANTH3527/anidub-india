import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Calendar, CalendarPlus, Clock, Download, RefreshCw, Tv, ChevronRight, Search, X, Globe, Smartphone } from 'lucide-react';
import { Anime, normalizeAnimeList } from '../types';
import { PlatformIcon } from './PlatformIcons';
import { SchedulePageSkeleton } from './ui/EclipseState';
import {
  countAiringSimulcasts,
  getIstDateParts,
  getScheduleDateForWeekday,
  isSlotVisibleOnScheduleDate,
  matchesScheduleLanguageFilter,
  resolveAnimeScheduleSlots,
  resolveScheduleEpisodeRelease,
  sortScheduleSlotsChronologically,
  type DayName,
  type ResolvedAnimeScheduleSlot,
} from '../utils/schedule';
import {
  computeNextEpisodeIstCountdown,
  downloadAnimeEpisodeIcs,
} from '../utils/scheduleRetention';
import {
  downloadWeeklyScheduleCardPng,
  type WeeklyScheduleCardItem,
} from '../utils/storyCardGenerator';
import {
  extractEffectiveAiringStartDate,
  getEffectiveStatus,
  isEffectivelyAiring,
  isFinaleDayOnSchedule,
} from '../utils/animeStatus';
import { getUpcomingPlatformEntries } from '../utils/ottHub';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../context/LanguageContext';
import { formatLocaleNumber } from '../i18n/languageRegistry';
import { cloudflareApi } from '../services/cloudflareApi';

export interface ScheduleViewProps {
  animeList?: any[];
  catalogList?: any[];
  watchlist?: any[];
  onToggleWatchlist?: (id: any, e?: any) => void;
  onOpenSubmitDubModal?: () => void;
  onSelectAnime: (anime: any) => void;
  onRefresh?: () => void;
  isLoading?: boolean;
  onNavigateCatalog?: () => void;
}

const DAYS = [
  { id: 'Monday', short: 'Mon' },
  { id: 'Tuesday', short: 'Tue' },
  { id: 'Wednesday', short: 'Wed' },
  { id: 'Thursday', short: 'Thu' },
  { id: 'Friday', short: 'Fri' },
  { id: 'Saturday', short: 'Sat' },
  { id: 'Sunday', short: 'Sun' },
] as const;

const PRIMARY_LANG_FILTERS = ['All', 'Tamil', 'Hindi', 'Telugu'] as const;
const EXTRA_LANG_FILTERS = ['Malayalam', 'Kannada', 'Bengali'] as const;

const GRAPHIC_LANG_OPTIONS = [
  { code: 'All', full: 'All' },
  { code: 'HI', full: 'Hindi' },
  { code: 'TA', full: 'Tamil' },
  { code: 'TE', full: 'Telugu' },
  { code: 'ML', full: 'Malayalam' },
  { code: 'KN', full: 'Kannada' },
  { code: 'BN', full: 'Bengali' },
] as const;

function getLanguageAbbrev(lang: string): string {
  const map: Record<string, string> = {
    Tamil: 'TAM',
    Hindi: 'HIN',
    Telugu: 'TEL',
    Malayalam: 'MAL',
    Kannada: 'KAN',
    Bengali: 'BEN',
    Japanese: 'JPN',
    English: 'ENG',
  };
  return map[lang] || lang.slice(0, 3).toUpperCase();
}

export function collectSchedulePosterCandidates(anime: Partial<Anime> & Record<string, any>): string[] {
  const rawList = [
    anime.poster,
    anime.cover_image,
    anime.posterUrl,
    anime.poster_url,
    anime.image,
    anime.banner_image,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of rawList) {
    const clean = typeof val === 'string' ? val.trim() : '';
    if (!clean || clean === '/logo.png' || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

const SchedulePosterImage: React.FC<{ anime: Anime }> = ({ anime }) => {
  const candidates = useMemo(() => collectSchedulePosterCandidates(anime), [anime]);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [allFailed, setAllFailed] = useState(false);

  const candidatesKey = candidates.join('|');
  useEffect(() => {
    setCandidateIdx(0);
    setAllFailed(false);
  }, [candidatesKey]);

  const currentSrc = !allFailed && candidates[candidateIdx] ? candidates[candidateIdx] : '';

  if (!currentSrc) {
    return (
      <div
        data-testid="schedule-poster-fallback"
        aria-label={anime.title}
        className="w-full h-full flex flex-col items-center justify-center p-1.5 text-center bg-gradient-to-br from-[#231942] via-[#1B1633] to-[#0F1020] text-[#E9E6FF]"
      >
        <Tv className="w-4 h-4 text-[#B49AF8] mb-1 shrink-0 opacity-85" />
        <span className="text-[9px] font-bold leading-tight line-clamp-3 break-words">
          {anime.title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={currentSrc}
      alt={anime.title}
      width={144}
      height={216}
      loading="eager"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (candidateIdx + 1 < candidates.length) {
          setCandidateIdx((prev) => prev + 1);
        } else {
          setAllFailed(true);
        }
      }}
      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-180"
    />
  );
};

type ResolvedScheduleSlot = ResolvedAnimeScheduleSlot<Anime>;

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  animeList: animeListProp,
  catalogList,
  onSelectAnime,
  onRefresh,
  isLoading,
}) => {
  const { t } = useTranslation(['schedule', 'common']);
  const { language: uiLocale } = useLanguage();
  const [fetchedSchedule, setFetchedSchedule] = useState<any[] | null>(null);
  const [isScheduleFetching, setIsScheduleFetching] = useState<boolean>(false);

  const loadScheduleFromEdge = useCallback(async (forceRefresh = false) => {
    if (animeListProp !== undefined) return;
    setIsScheduleFetching(true);
    try {
      const items = await cloudflareApi.fetchSchedule(forceRefresh);
      setFetchedSchedule(items);
    } catch (err) {
      console.warn('[ScheduleView Notice]:', err);
    } finally {
      setIsScheduleFetching(false);
    }
  }, [animeListProp]);

  useEffect(() => {
    if (animeListProp !== undefined) return;
    void loadScheduleFromEdge(false);
  }, [animeListProp, loadScheduleFromEdge]);

  const handleRefreshSchedule = useCallback(() => {
    if (animeListProp === undefined) {
      void loadScheduleFromEdge(true);
    }
    onRefresh?.();
  }, [animeListProp, loadScheduleFromEdge, onRefresh]);

  const animeList = useMemo(
    () =>
      normalizeAnimeList(
        animeListProp !== undefined
          ? animeListProp
          : fetchedSchedule !== null
            ? fetchedSchedule
            : catalogList || []
      ),
    [animeListProp, fetchedSchedule, catalogList]
  );

  const [istNowDate, setIstNowDate] = useState<Date>(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setIstNowDate(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const airingSimulcastCount = useMemo(
    () => countAiringSimulcasts(animeList, undefined, istNowDate),
    [animeList, istNowDate]
  );

  const todayIst = useMemo(() => getIstDateParts(istNowDate), [istNowDate]);
  const todayId: DayName = todayIst.dayName;
  const weekEndIso = useMemo(
    () => getScheduleDateForWeekday('Sunday', istNowDate).isoDate,
    [istNowDate]
  );

  const [selectedDay, setSelectedDay] = useState<DayName>(() => getIstDateParts(new Date()).dayName);
  const [selectedLang, setSelectedLang] = useState<string>('All');
  const [showMoreLangs, setShowMoreLangs] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'day' | 'weekly'>('day');
  const [isGraphicModalOpen, setIsGraphicModalOpen] = useState<boolean>(false);
  const [graphicScope, setGraphicScope] = useState<'day' | 'week'>('day');
  const [graphicLangCode, setGraphicLangCode] = useState<string>('All');
  const [isExportingGraphic, setIsExportingGraphic] = useState<boolean>(false);
  const [scheduleToast, setScheduleToast] = useState<string | null>(null);

  useEffect(() => {
    if (!scheduleToast) return;
    const tId = window.setTimeout(() => setScheduleToast(null), 2800);
    return () => window.clearTimeout(tId);
  }, [scheduleToast]);

  useEffect(() => {
    if (!isGraphicModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsGraphicModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGraphicModalOpen]);

  const resolvedAiringSlots = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return animeList
      .filter((a) => {
        const rec = a as Record<string, unknown>;
        if (isEffectivelyAiring(rec, istNowDate)) return true;
        if (isFinaleDayOnSchedule(rec, istNowDate)) return true;
        // Also allow Upcoming anime/platforms premiering later in the active IST week
        // so selecting a day >= airingStartDate reveals their premiere, while earlier days stay hidden.
        const upcomingStart =
          getUpcomingPlatformEntries(rec, istNowDate).find((p) => Boolean(p.airingStartDate))
            ?.airingStartDate ||
          (getEffectiveStatus(rec, istNowDate) === 'Upcoming'
            ? extractEffectiveAiringStartDate(rec)
            : null);
        return Boolean(upcomingStart && upcomingStart <= weekEndIso);
      })
      .flatMap((a) =>
        resolveAnimeScheduleSlots(a, istNowDate, { includeUpcomingWithinIso: weekEndIso })
      )
      .filter((slot) => {
        if (!matchesScheduleLanguageFilter(slot.entryLanguages, selectedLang)) {
          return false;
        }
        if (q) {
          return (
            slot.anime.title.toLowerCase().includes(q) ||
            Boolean(slot.anime.japaneseTitle && slot.anime.japaneseTitle.toLowerCase().includes(q)) ||
            slot.platformName.toLowerCase().includes(q) ||
            slot.airingPlatforms.some((p) => p.name.toLowerCase().includes(q))
          );
        }
        return true;
      });
  }, [animeList, istNowDate, weekEndIso, selectedLang, searchQuery]);

  // Strict Data Honesty: Only effectively airing (or premiering this week) anime with an explicit verified broadcastDay
  const verifiedScheduledAnime = useMemo(
    () => resolvedAiringSlots.filter((slot) => slot.matchedDays.length > 0),
    [resolvedAiringSlots]
  );

  // Currently airing anime (excluding pre-premiere Upcoming titles)
  const currentlyAiringFallback = useMemo(
    () => resolvedAiringSlots.filter((slot) => slot.isCurrentlyAiringToday),
    [resolvedAiringSlots]
  );

  const scheduleByDay = useMemo(() => {
    const grouped: Record<string, ResolvedScheduleSlot[]> = {};
    const dayIsoMap: Record<string, string> = {};
    DAYS.forEach((d) => {
      grouped[d.id] = [];
      dayIsoMap[d.id] = getScheduleDateForWeekday(d.id as DayName, istNowDate).isoDate;
    });
    verifiedScheduledAnime.forEach((slot) => {
      slot.matchedDays.forEach((dayId) => {
        if (grouped[dayId] && isSlotVisibleOnScheduleDate(slot, dayIsoMap[dayId])) {
          grouped[dayId].push(slot);
        }
      });
    });
    DAYS.forEach((d) => {
      grouped[d.id] = sortScheduleSlotsChronologically(grouped[d.id]);
    });
    return grouped;
  }, [verifiedScheduledAnime, istNowDate]);

  const graphicLangMeta = useMemo(
    () => GRAPHIC_LANG_OPTIONS.find((opt) => opt.code === graphicLangCode) || GRAPHIC_LANG_OPTIONS[0],
    [graphicLangCode]
  );

  const graphicCardItems = useMemo<WeeklyScheduleCardItem[]>(() => {
    const targetDays = graphicScope === 'day' ? [selectedDay] : DAYS.map((d) => d.id as DayName);
    const items: WeeklyScheduleCardItem[] = [];
    for (const dayName of targetDays) {
      const slots = scheduleByDay[dayName] || [];
      for (const slot of slots) {
        if (!matchesScheduleLanguageFilter(slot.entryLanguages, graphicLangMeta.full)) {
          continue;
        }
        const release = resolveScheduleEpisodeRelease({
          anime: slot.anime as Record<string, any>,
          primaryAiringPlatform: slot.primaryAiringPlatform,
          isDaily: slot.isDaily,
          cadence: slot.cadence,
          episodesPerAir: slot.episodesPerAir,
          verifiedTime: slot.verifiedTime,
          targetDayName: dayName,
          now: istNowDate,
        });
        const verifiedPlatforms = Array.isArray(slot.anime.platforms)
          ? slot.anime.platforms.filter((p) => Boolean(p && p.trim().length > 0))
          : [];
        items.push({
          title: slot.anime.title,
          dayLabel: graphicScope === 'week' ? dayName : undefined,
          timeIst: release.formattedTimeIst,
          languages: slot.displayLanguages,
          platform: slot.primaryAiringPlatform?.name || verifiedPlatforms[0] || '',
          episodeLabel: release.episodeBadgeText || null,
        });
      }
    }
    return items;
  }, [graphicScope, selectedDay, scheduleByDay, graphicLangMeta.full, istNowDate]);

  const handleOpenGraphicModal = useCallback(() => {
    setGraphicScope(viewMode === 'weekly' ? 'week' : 'day');
    const matched = GRAPHIC_LANG_OPTIONS.find(
      (opt) => opt.full.toLowerCase() === selectedLang.toLowerCase()
    );
    setGraphicLangCode(matched ? matched.code : 'All');
    setIsGraphicModalOpen(true);
  }, [viewMode, selectedLang]);

  const handleDownloadScheduleGraphic = useCallback(async () => {
    if (isExportingGraphic) return;
    setIsExportingGraphic(true);
    try {
      const scopeLabel = graphicScope === 'day' ? `${selectedDay} Drops` : 'Weekly Dub Drops';
      await downloadWeeklyScheduleCardPng({
        scopeLabel,
        languageFilter: graphicLangMeta.full,
        items: graphicCardItems,
        origin: typeof window !== 'undefined' ? window.location.origin : undefined,
      });
      setScheduleToast('9:16 schedule card downloaded!');
      setIsGraphicModalOpen(false);
    } catch {
      setScheduleToast('Could not generate card. Please try again.');
    } finally {
      setIsExportingGraphic(false);
    }
  }, [isExportingGraphic, graphicScope, selectedDay, graphicLangMeta.full, graphicCardItems]);

  if (isLoading || (isScheduleFetching && animeList.length === 0)) {
    return (
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-6 pb-24">
        <SchedulePageSkeleton />
      </div>
    );
  }

  const currentDaySlots = scheduleByDay[selectedDay] || [];

  const renderScheduleCard = (
    slot: ResolvedScheduleSlot,
    targetDayName: DayName,
    isFallbackUnverified = false
  ) => {
    const {
      anime,
      airingPlatforms,
      primaryAiringPlatform,
      entryLanguages,
      entryNote,
      isPlatformOnlyAiring,
      isDaily,
      cadence,
      verifiedTime: slotVerifiedTime,
      displayLanguages,
    } = slot;
    const verifiedPlatforms = Array.isArray(anime.platforms)
      ? anime.platforms.filter((p) => Boolean(p && p.trim().length > 0))
      : [];
    const primaryPlatformName =
      primaryAiringPlatform?.name || verifiedPlatforms[0] || '';
    const effectiveRawTime =
      !isFallbackUnverified && slotVerifiedTime
        ? slotVerifiedTime
        : slotVerifiedTime && isPlatformOnlyAiring
          ? slotVerifiedTime
          : null;

    const release = resolveScheduleEpisodeRelease({
      anime: anime as Record<string, any>,
      primaryAiringPlatform,
      isDaily,
      cadence,
      episodesPerAir: slot.episodesPerAir,
      verifiedTime: effectiveRawTime,
      targetDayName,
      now: istNowDate,
    });

    const countdown = !isFallbackUnverified
      ? computeNextEpisodeIstCountdown({
          broadcastDay: targetDayName,
          broadcastTime: effectiveRawTime,
          isDaily,
          cadence,
          now: istNowDate,
        })
      : null;

    const handleAddToCalendar = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.preventDefault();
      try {
        downloadAnimeEpisodeIcs({
          title: anime.title,
          slugOrId: anime.slug || anime.id,
          broadcastDay: targetDayName,
          broadcastTime: effectiveRawTime,
          isDaily,
          cadence,
          dubLanguages: displayLanguages,
          platformName: primaryPlatformName || undefined,
          origin: typeof window !== 'undefined' ? window.location.origin : undefined,
          now: istNowDate,
        });
        setScheduleToast(`Added ${anime.title} (.ics)`);
      } catch {
        setScheduleToast('Could not export calendar file.');
      }
    };

    const airingPlatformTagText = primaryAiringPlatform
      ? `Airing on ${primaryAiringPlatform.name}${
          entryLanguages.length > 0 ? ` • ${entryLanguages.join(', ')}` : ''
        }`
      : '';
    const platformNote = entryNote;

    const isLivePill = release.releaseState === 'live';
    const isUpcomingTodayPill =
      release.releaseState === 'upcoming' && release.isToday && Boolean(release.formattedTimeIst);
    const isFutureOrScheduledTimePill =
      (release.releaseState === 'future' ||
        release.releaseState === 'aired' ||
        release.releaseState === 'upcoming') &&
      Boolean(release.formattedTimeIst);

    return (
      <div
        key={`${anime.id}-${slot.slotKey}-${targetDayName}`}
        onClick={() => onSelectAnime(anime)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectAnime(anime);
          }
        }}
        data-testid="schedule-anime-card"
        className="group rounded-[14px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 p-3 sm:p-3.5 flex items-center gap-3.5 transition-all duration-180 motion-reduce:transition-none cursor-pointer"
      >
        {/* 2:3 Mini Poster */}
        <div className="w-16 sm:w-[72px] aspect-[2/3] rounded-[10px] overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
          <SchedulePosterImage anime={anime} />
        </div>

        {/* Details */}
        <div className="flex-1 min-w-0 space-y-1.5">
          {/* IST Live / Upcoming Release Pill + Exact Episode Release Badge */}
          <div className="flex flex-wrap items-center gap-1.5">
            {isLivePill ? (
              <span
                data-testid="schedule-ep-status-pill"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-[#34D399]/15 text-[#059669] dark:text-[#34D399] border border-[#34D399]/40 text-[11px] font-bold tabular-nums"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse shrink-0" />
                {release.statusPillText}
              </span>
            ) : isUpcomingTodayPill ? (
              <span
                data-testid="schedule-ep-status-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 text-[11px] font-bold tabular-nums"
              >
                <Clock className="w-3 h-3 shrink-0" />
                {release.statusPillText}
              </span>
            ) : isFutureOrScheduledTimePill ? (
              <span
                data-testid="schedule-ep-status-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border border-[var(--accent-primary)]/30 text-[11px] font-bold tabular-nums"
              >
                <Clock className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                {release.statusPillText}
              </span>
            ) : (
              <span
                data-testid="schedule-ep-status-pill"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] text-[11px] font-medium tabular-nums"
              >
                <Clock className="w-3 h-3 text-[var(--text-secondary)] shrink-0" />
                {release.isToday ? 'Today' : 'TBA'}
              </span>
            )}

            {release.isFinale || (slot.isFinaleDayToday && release.isToday) ? (
              <span
                data-testid="schedule-finale-pill"
                className="inline-flex items-center px-1.5 py-0.5 rounded-[6px] bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wider"
              >
                Finale
              </span>
            ) : null}

            {(cadence === 'daily' || isDaily || cadence === 'mon-fri' || cadence === 'sat-sun') && (
              <span
                data-testid="schedule-cadence-pill"
                className="inline-flex items-center px-1.5 py-0.5 rounded-[6px] bg-[#34D399]/12 border border-[#34D399]/35 text-[#059669] dark:text-[#34D399] text-[10px] font-bold uppercase tracking-wider"
              >
                {cadence === 'mon-fri' ? 'Mon–Fri' : cadence === 'sat-sun' ? 'Sat–Sun' : 'Daily'}
              </span>
            )}

            {release.episodesPerAir > 1 && (
              <span
                data-testid="schedule-multi-ep-pill"
                className="inline-flex items-center px-1.5 py-0.5 rounded-[6px] bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wider"
              >
                {release.episodesPerAir}{' '}
                {cadence === 'daily' || cadence === 'mon-fri' || cadence === 'sat-sun'
                  ? 'EPS/DAY'
                  : 'EPS/AIR'}
              </span>
            )}

            {countdown && (
              <span
                data-testid="schedule-countdown-pill"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] border text-[11px] font-bold tabular-nums ${
                  countdown.state === 'drops-today'
                    ? 'bg-emerald-500/12 text-[#059669] dark:text-[#34D399] border-emerald-500/35'
                    : countdown.state === 'aired-today'
                      ? 'bg-[var(--bg-elevated)] text-[#059669] dark:text-[#34D399] border-emerald-500/25'
                      : 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" />
                {countdown.label}
              </span>
            )}

            <span
              data-testid="schedule-ep-count-pill"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] border text-[11px] tabular-nums ${
                release.episodeBadgeText
                  ? 'bg-[var(--accent-primary)]/10 text-[var(--text-primary)] border-[var(--accent-primary)]/25 font-bold'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] font-medium'
              }`}
            >
              <Tv className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
              {release.episodeBadgeText || release.fallbackCountText}
            </span>
          </div>

          {/* Anime Title (14px, max 2 lines) */}
          <h3 className="text-[14px] font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-hover)] leading-[20px] line-clamp-2 transition-colors">
            {anime.title}
          </h3>

          {/* Platform-Specific Airing Tag when an anime is airing on a specific platform */}
          {airingPlatforms.length > 0 && airingPlatformTagText && (
            <div className="space-y-0.5">
              <span
                data-testid="schedule-platform-airing-tag"
                title={airingPlatformTagText}
                className="inline-flex items-start gap-1.5 px-2 py-0.5 rounded-[6px] bg-[#34D399]/12 border border-[#34D399]/35 text-[#059669] dark:text-[#34D399] text-[10.5px] font-bold max-w-full"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] animate-pulse shrink-0 mt-1" />
                <span className="whitespace-normal break-words leading-snug">{airingPlatformTagText}</span>
              </span>
              {platformNote && (
                <p className="text-[10.5px] text-[var(--text-muted)] whitespace-normal break-words leading-relaxed">
                  {platformNote}
                </p>
              )}
            </div>
          )}

          {/* Regional Dub Badges & Verified OTT Badge */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1">
              {displayLanguages.length > 0 ? (
                displayLanguages.slice(0, 4).map((lang) => (
                  <span
                    key={lang}
                    className="px-1.5 py-0.5 rounded-[5px] bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-[10px] font-bold tracking-wider"
                  >
                    {getLanguageAbbrev(lang)}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-[var(--text-secondary)]">Dub language unverified</span>
              )}
            </div>

            <div className="flex items-center gap-1.5 ml-auto">
              {primaryPlatformName ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-primary)]">
                  <PlatformIcon platform={primaryPlatformName} className="w-3 h-3 text-[var(--accent-primary)]" />
                  <span className="truncate max-w-[115px]">{primaryPlatformName}</span>
                </span>
              ) : (
                <span className="text-[11px] text-[var(--text-secondary)]">OTT not verified</span>
              )}

              {!isFallbackUnverified && (
                <button
                  type="button"
                  data-testid="schedule-add-calendar-btn"
                  onClick={handleAddToCalendar}
                  onKeyDown={(e) => e.stopPropagation()}
                  aria-label={`Add ${anime.title} to calendar`}
                  title="Add to Calendar (.ics)"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 sm:px-3 py-1.5 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)]/15 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/45 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-hover)] transition-colors cursor-pointer shrink-0"
                >
                  <CalendarPlus className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">Add to Calendar</span>
                  <span className="sm:hidden">ICS</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <ChevronRight className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[var(--accent-primary)] shrink-0 transition-colors" />
      </div>
    );
  };

  return (
    <section
      aria-label="Release Schedule"
      className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-5 pb-24 text-[var(--text-primary)]"
    >
      {/* Compact Header & Controls */}
      <div className="flex flex-col gap-4 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                <Calendar className="w-3.5 h-3.5" />
                <span>Indian Standard Time (IST) • Official Streams</span>
              </div>
              <span
                data-testid="simulcast-airing-count"
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[6px] bg-emerald-500/10 border border-emerald-500/30 text-[#34D399] text-[11px] font-bold"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#34D399]" />
                {t('schedule:airingCount', {
                  count: formatLocaleNumber(airingSimulcastCount, uiLocale),
                  defaultValue: `${airingSimulcastCount} Airing`,
                })}
              </span>
            </div>
            <h1 className="text-[24px] sm:text-[30px] font-bold text-[var(--text-primary)] leading-[1.2] tracking-[-0.02em]">
              {t('schedule:title', 'Release Schedule')}
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t('schedule:subtitle', 'Verified weekly Indian regional dub simulcast schedule')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle: Day View vs Weekly Overview (44px targets) */}
            <div className="inline-flex rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-1">
              <button
                type="button"
                onClick={() => setViewMode('day')}
                className={`min-h-[44px] px-3.5 rounded-[10px] text-[12px] font-semibold transition-all duration-180 motion-reduce:transition-none ${
                  viewMode === 'day'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Day View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('weekly')}
                className={`min-h-[44px] px-3.5 rounded-[10px] text-[12px] font-semibold transition-all duration-180 motion-reduce:transition-none ${
                  viewMode === 'weekly'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Weekly Overview
              </button>
            </div>

            <button
              type="button"
              data-testid="schedule-download-graphic-btn"
              onClick={handleOpenGraphicModal}
              title="Download Weekly Schedule Card (9:16)"
              className="min-h-[44px] px-3.5 rounded-[12px] bg-[var(--accent-primary)]/12 hover:bg-[var(--accent-primary)]/20 text-[var(--accent-hover)] border border-[var(--accent-primary)]/35 flex items-center justify-center gap-1.5 text-[12px] font-bold transition-colors duration-180 cursor-pointer"
            >
              <Smartphone className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Download Card (9:16)</span>
              <span className="sm:hidden">9:16 Card</span>
            </button>

            {(onRefresh || animeListProp === undefined) && (
              <button
                type="button"
                onClick={handleRefreshSchedule}
                aria-label="Refresh schedule"
                title="Refresh schedule"
                className="min-h-[44px] min-w-[44px] px-3 rounded-[12px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] flex items-center justify-center gap-1.5 text-[12px] font-semibold transition-colors duration-180"
              >
                <RefreshCw className={`w-4 h-4 text-[var(--accent-primary)] ${isScheduleFetching ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
          </div>
        </div>

        {/* Search Input + Language Filter Pills (All 44px touch targets) */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Language Filter Pills */}
          <div
            role="group"
            aria-label="Filter schedule by dub language"
            className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
          >
            {PRIMARY_LANG_FILTERS.map((lang) => {
              const active = selectedLang === lang;
              const pillLabel =
                lang === 'All'
                  ? t('common:all', 'All')
                  : t(`common:languages.${lang.toLowerCase()}`, lang);
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setSelectedLang(lang)}
                  className={`min-h-[44px] px-4 rounded-[12px] text-[13px] font-semibold whitespace-nowrap border transition-all duration-180 motion-reduce:transition-none ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  {pillLabel}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setShowMoreLangs((prev) => !prev)}
              aria-expanded={showMoreLangs}
              className={`min-h-[44px] px-3.5 rounded-[12px] text-[13px] font-semibold whitespace-nowrap border transition-all duration-180 ${
                EXTRA_LANG_FILTERS.includes(selectedLang as any)
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              {EXTRA_LANG_FILTERS.includes(selectedLang as any)
                ? t(`common:languages.${selectedLang.toLowerCase()}`, selectedLang)
                : 'More'}
            </button>

            {showMoreLangs &&
              EXTRA_LANG_FILTERS.map((lang) => {
                const active = selectedLang === lang;
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSelectedLang(lang)}
                    className={`min-h-[44px] px-3.5 rounded-[12px] text-[13px] font-semibold whitespace-nowrap border transition-all duration-180 ${
                      active
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {t(`common:languages.${lang.toLowerCase()}`, lang)}
                  </button>
                );
              })}
          </div>

          {/* Search Input (44px height) */}
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter airing anime..."
              aria-label="Filter airing anime"
              className="w-full min-h-[44px] pl-10 pr-10 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear schedule filter"
                className="w-11 h-11 min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Clean 7-Day Selector (Mon-Sun) with 44px touch targets & NO repeated 0 badges */}
        {viewMode === 'day' && (
          <div
            role="tablist"
            aria-label="Select day of the week"
            className="grid grid-cols-7 gap-1.5 sm:gap-2 bg-[var(--bg-surface)] p-1.5 rounded-[14px] border border-[var(--border-subtle)]"
          >
            {DAYS.map((day) => {
              const isSelected = selectedDay === day.id;
              const isToday = todayId === day.id;
              const dayCount = scheduleByDay[day.id]?.length || 0;
              const dayKey = day.id.toLowerCase();
              return (
                <button
                  key={day.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedDay(day.id)}
                  className={`min-h-[44px] min-w-0 px-1 sm:px-3 py-2 rounded-[10px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-[11px] sm:text-[13px] font-semibold transition-all duration-180 motion-reduce:transition-none ${
                    isSelected
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-bold shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span className="truncate max-w-full">{t(`schedule:shortDays.${dayKey}`, day.short)}</span>
                  {isToday && !isSelected && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] shrink-0" title={t('schedule:today', 'Today')} />
                  )}
                  {dayCount > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold shrink-0 ${
                        isSelected ? 'bg-[var(--bg-canvas)]/20 text-[var(--accent-on-primary)]' : 'bg-[var(--bg-elevated)] text-[var(--accent-hover)]'
                      }`}
                    >
                      {dayCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Schedule Body */}
      {viewMode === 'day' ? (
        currentDaySlots.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {currentDaySlots.map((slot) => renderScheduleCard(slot, selectedDay, false))}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Calm, compact Eclipse empty banner for selected day (no duplicate CTAs) */}
            <div
              data-testid="schedule-empty-state"
              className="rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                  <Calendar className="w-5 h-5 text-[var(--accent-primary)]" />
                </div>
                <div>
                  <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                    {t('schedule:emptyTitle', {
                      day: t(`schedule:days.${selectedDay.toLowerCase()}`, selectedDay),
                      defaultValue: `No confirmed release today (${selectedDay})`,
                    })}
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    {t('schedule:emptySubtitle', 'Check another day or browse currently airing titles in Explore.')}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)] shrink-0">
                <Globe className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                Data Honesty Verified
              </span>
            </div>

            {/* Directly display "Currently airing" anime list so the screen still delivers immediate value */}
            {currentlyAiringFallback.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[18px] sm:text-[22px] font-bold text-[var(--text-primary)]">
                    Currently airing ({currentlyAiringFallback.length})
                  </h2>
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    Official Indian regional dubs in progress
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {currentlyAiringFallback.map((slot) => renderScheduleCard(slot, selectedDay, true))}
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        /* Weekly Overview Mode: Collapse empty days so we never render 7 dead columns */
        <div className="space-y-6">
          {verifiedScheduledAnime.length > 0 ? (
            DAYS.filter((d) => (scheduleByDay[d.id]?.length || 0) > 0).map((day) => (
              <div key={day.id} className="space-y-3">
                <h2 className="text-[18px] font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <span>{t(`schedule:days.${day.id.toLowerCase()}`, day.id)}</span>
                  <span className="px-2 py-0.5 rounded-[6px] bg-[var(--bg-elevated)] text-[var(--accent-primary)] text-[12px]">
                    {scheduleByDay[day.id].length}
                  </span>
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {scheduleByDay[day.id].map((slot) => renderScheduleCard(slot, day.id, false))}
                </div>
              </div>
            ))
          ) : (
            <div className="space-y-6">
              <div
                data-testid="schedule-empty-state"
                className="rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-5 py-4 flex items-center gap-3.5"
              >
                <Calendar className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
                <div>
                  <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
                    Broadcast times haven&apos;t been verified yet
                  </h2>
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    Showing all currently airing regional dub series across Indian OTT platforms.
                  </p>
                </div>
              </div>

              {currentlyAiringFallback.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {currentlyAiringFallback.map((slot) => renderScheduleCard(slot, todayId, true))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 9:16 Weekly Dub Drop Graphic Exporter Modal */}
      {isGraphicModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Download Weekly Schedule Card (9:16)"
          data-testid="schedule-graphic-modal"
          onClick={() => setIsGraphicModalOpen(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-[20px] sm:rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[17px] font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-[var(--accent-primary)]" />
                  Weekly Dub Drop Graphic (9:16)
                </h2>
                <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                  Crisp vertical PNG for WhatsApp Status, Instagram Reels, YouTube Shorts &amp; Telegram.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsGraphicModalOpen(false)}
                aria-label="Close graphic exporter"
                className="p-2 rounded-[10px] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scope Selector: Selected Day vs Full Week */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Schedule Scope
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setGraphicScope('day')}
                  className={`min-h-[42px] px-3 rounded-[10px] text-[13px] font-semibold border transition-colors cursor-pointer ${
                    graphicScope === 'day'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {selectedDay} Only
                </button>
                <button
                  type="button"
                  onClick={() => setGraphicScope('week')}
                  className={`min-h-[42px] px-3 rounded-[10px] text-[13px] font-semibold border transition-colors cursor-pointer ${
                    graphicScope === 'week'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Full Week
                </button>
              </div>
            </div>

            {/* Language Filter Chips */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Language Filter
              </label>
              <div className="flex flex-wrap gap-1.5">
                {GRAPHIC_LANG_OPTIONS.map((opt) => {
                  const active = graphicLangCode === opt.code;
                  return (
                    <button
                      key={opt.code}
                      type="button"
                      onClick={() => setGraphicLangCode(opt.code)}
                      className={`min-h-[36px] px-3 rounded-[9px] text-[12px] font-bold border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.code}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preview Summary */}
            <div className="rounded-[12px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3.5 py-2.5 flex items-center justify-between text-[12px]">
              <span className="text-[var(--text-secondary)]">
                Ready to render{' '}
                <strong className="text-[var(--text-primary)] tabular-nums">
                  {graphicCardItems.length}
                </strong>{' '}
                {graphicCardItems.length === 1 ? 'verified drop' : 'verified drops'}
              </span>
              <span className="text-[var(--accent-primary)] font-bold">1080×1920 PNG</span>
            </div>

            <button
              type="button"
              data-testid="schedule-export-png-confirm-btn"
              disabled={isExportingGraphic}
              onClick={handleDownloadScheduleGraphic}
              className="w-full min-h-[46px] rounded-[12px] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-[var(--accent-on-primary)] text-[14px] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              {isExportingGraphic ? 'Generating 9:16 PNG...' : 'Download Weekly Schedule Card (9:16)'}
            </button>
          </div>
        </div>
      )}

      {/* Compact Toast Feedback */}
      {scheduleToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/40 text-[var(--text-primary)] text-[12.5px] font-semibold shadow-xl whitespace-nowrap"
        >
          {scheduleToast}
        </div>
      )}
    </section>
  );
};
