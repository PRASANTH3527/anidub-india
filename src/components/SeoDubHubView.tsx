import React, { useState, useMemo, useEffect } from 'react';
import {
  ArrowLeft,
  Film,
  Flame,
  Globe,
  Mic,
  MicOff,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Tv,
  X,
} from 'lucide-react';
import { AnimeCard } from './AnimeCard';
import { OttComparisonHubView } from './OttComparisonHubView';
import { cloudflareApi } from '../services/cloudflareApi';
import {
  DUB_HUB_LANGUAGES,
  DUB_HUB_PLATFORMS,
  ParsedDubHubRoute,
  DubHubSortBy,
  DubHubMediaType,
  buildDubHubPath,
  buildDubHubSeoMeta,
  filterCatalogForDubHub,
} from '../utils/dubHubs';
import { resolveActiveSiteOrigin, updateDocumentSeoMeta } from '../utils/seoMeta';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from './Toast';
import { useVoiceSearch } from '../hooks/useVoiceSearch';
import { VoiceVisualizer } from './VoiceVisualizer';
import { MicPermissionBottomSheet } from './MicPermissionBottomSheet';

export interface SeoDubHubViewProps {
  hubRoute: ParsedDubHubRoute;
  catalogList: any[];
  watchlist: number[];
  onToggleWatchlist: (animeId: number) => void;
  onSelectAnime: (anime: any) => void;
  onNavigateHub: (path: string) => void;
  onBackToCatalog: () => void;
}

const HUB_OTT_PILLS = [
  { slug: null, label: 'All OTTs' },
  { slug: 'crunchyroll', label: 'Crunchyroll' },
  { slug: 'jiohotstar', label: 'JioHotstar' },
  { slug: 'netflix', label: 'Netflix' },
  { slug: 'prime-video', label: 'Prime Video' },
  { slug: 'anime-times', label: 'Anime Times' },
  { slug: 'muse-india', label: 'Muse India' },
] as const;

export const SeoDubHubView: React.FC<SeoDubHubViewProps> = ({
  hubRoute,
  catalogList,
  watchlist,
  onToggleWatchlist,
  onSelectAnime,
  onNavigateHub,
  onBackToCatalog,
}) => {
  const { language: uiLocale } = useLanguage();
  const toast = useToast();
  const [sortBy, setSortBy] = useState<DubHubSortBy>('rating');
  const [mediaType, setMediaType] = useState<DubHubMediaType>('ALL');
  const [upcomingOnly, setUpcomingOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState<number>(24);
  const [remoteHubItems, setRemoteHubItems] = useState<any[]>([]);
  const [remoteHubMeta, setRemoteHubMeta] = useState<{
    catalogCount?: number;
    paginationTotal?: number;
  } | null>(null);

  const voiceSearch = useVoiceSearch({
    locale: uiLocale,
    onTranscript: (cleaned) => {
      setSearchQuery(cleaned);
    },
    onError: (msg) => toast.error('Voice Search', msg),
    onUnsupported: (msg) => toast.info('Voice Search', msg),
  });

  // Reset search & filters when route changes and dynamically update document.title + meta description
  useEffect(() => {
    setSearchQuery('');
    setUpcomingOnly(false);
    setVisibleCount(24);
    setRemoteHubItems([]);
    setRemoteHubMeta(null);
    const origin = resolveActiveSiteOrigin();
    const seoPayload = buildDubHubSeoMeta(hubRoute, origin);
    updateDocumentSeoMeta(seoPayload);
  }, [hubRoute]);

  // Also fetch matching catalog slice from D1 API if preloaded catalogList is still small/empty on direct URL landing
  useEffect(() => {
    if (hubRoute.kind === 'ott-comparison') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await cloudflareApi.fetchCatalog({
          page: 1,
          limit: 48,
          language: hubRoute.languageLabel || undefined,
          platform: hubRoute.canonicalPlatform || undefined,
          freeLegal: hubRoute.freeOnly || undefined,
          status: hubRoute.completedOnly
            ? 'Completed'
            : upcomingOnly
              ? 'Upcoming'
              : undefined,
        });
        if (!cancelled) {
          if (res?.meta) {
            setRemoteHubMeta({
              catalogCount:
                typeof res.meta.catalogCount === 'number'
                  ? res.meta.catalogCount
                  : typeof res.meta.releasedTotal === 'number'
                    ? res.meta.releasedTotal
                    : undefined,
              paginationTotal:
                typeof res.meta.paginationTotal === 'number'
                  ? res.meta.paginationTotal
                  : typeof res.meta.totalItems === 'number'
                    ? res.meta.totalItems
                    : undefined,
            });
          }
          if (Array.isArray(res?.data) && res.data.length > 0) {
            setRemoteHubItems(res.data);
          } else if (res?.ok) {
            setRemoteHubItems([]);
          }
        }
      } catch {
        // Fallback to preloaded catalogList
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    hubRoute.kind,
    hubRoute.languageLabel,
    hubRoute.canonicalPlatform,
    hubRoute.freeOnly,
    hubRoute.completedOnly,
    upcomingOnly,
  ]);

  const combinedSourceCatalog = useMemo(() => {
    const byId = new Map<string, any>();
    for (const item of catalogList || []) {
      if (item && item.id !== undefined) byId.set(String(item.id), item);
    }
    for (const item of remoteHubItems) {
      if (item && item.id !== undefined && !byId.has(String(item.id))) {
        byId.set(String(item.id), item);
      }
    }
    return Array.from(byId.values());
  }, [catalogList, remoteHubItems]);

  const hasActiveSearchQuery = Boolean(searchQuery.trim());
  const excludePurelyUpcoming = !upcomingOnly && !hasActiveSearchQuery;

  const matchingAnime = useMemo(() => {
    return filterCatalogForDubHub(combinedSourceCatalog, hubRoute, {
      sortBy,
      mediaType,
      upcomingOnly,
      excludePurelyUpcoming,
      searchQuery,
    });
  }, [combinedSourceCatalog, hubRoute, sortBy, mediaType, upcomingOnly, excludePurelyUpcoming, searchQuery]);

  const hubDisplayCount = matchingAnime.length;

  const heroTitle = useMemo(() => {
    const seoYear = String(new Date().getFullYear());
    if (hubRoute.kind === 'ott-comparison') {
      return `Best OTT for Dubbed Anime in India (${seoYear})`;
    }
    if (hubRoute.kind === 'completed-language') {
      return `Completed ${hubRoute.languageLabel || 'Regional'} Dubbed Anime (${seoYear})`;
    }
    if (hubRoute.kind === 'free') {
      return hubRoute.languageLabel
        ? `Free Official ${hubRoute.languageLabel} Dubbed Anime in India (${seoYear})`
        : `Free Official Indian Dubbed Anime (${seoYear})`;
    }
    if (hubRoute.kind === 'ott' && hubRoute.platformLabel) {
      return hubRoute.languageLabel
        ? `${hubRoute.platformLabel} ${hubRoute.languageLabel} Dubbed Anime`
        : `${hubRoute.platformLabel} Regional Dubbed Anime`;
    }
    return `${hubRoute.languageLabel || 'Regional'} Dubbed Anime List`;
  }, [hubRoute]);

  const heroSubtitle = useMemo(() => {
    if (hubRoute.kind === 'completed-language') {
      return `100% completed ${hubRoute.languageLabel || 'Indian regional'} dubbed anime you can binge start-to-finish on official Indian OTTs.`;
    }
    if (hubRoute.kind === 'free') {
      return 'Official regional dubbed anime streaming free on Muse India, Ani-One India, Amazon MX Player, YouTube, and free JioHotstar streams in India.';
    }
    if (hubRoute.kind === 'ott' && hubRoute.platformLabel) {
      const platformMeta = DUB_HUB_PLATFORMS.find((p) => p.slug === hubRoute.platformSlug);
      if (hubRoute.languageLabel) {
        return `Verified ${hubRoute.languageLabel} audio anime series and movies streaming on ${hubRoute.platformLabel} India.`;
      }
      return (
        platformMeta?.tagline ||
        `Official Tamil, Hindi, Telugu & Malayalam dubbed anime streaming on ${hubRoute.platformLabel}.`
      );
    }
    return `Explore verified ${hubRoute.languageLabel || 'Indian regional'} dubbed anime across Crunchyroll, JioHotstar, Netflix, Prime Video & Anime Times.`;
  }, [hubRoute]);

  const badgeLabel = useMemo(() => {
    if (hubRoute.kind === 'completed-language') {
      return `COMPLETED ${(hubRoute.languageLabel || 'REGIONAL').toUpperCase()} DUBS`;
    }
    if (hubRoute.kind === 'free') return 'FREE OFFICIAL DUBS';
    if (hubRoute.platformLabel && hubRoute.languageLabel) {
      return `${hubRoute.platformLabel.toUpperCase()} · ${hubRoute.languageLabel.toUpperCase()}`;
    }
    if (hubRoute.platformLabel) {
      const upperPlatform = hubRoute.platformLabel.toUpperCase();
      return /\bINDIA\b/.test(upperPlatform) ? `${upperPlatform} HUB` : `${upperPlatform} INDIA HUB`;
    }
    return `${(hubRoute.languageLabel || 'REGIONAL').toUpperCase()} DUB HUB`;
  }, [hubRoute]);

  const handleLanguagePillClick = (langSlug: string | 'free') => {
    if (langSlug === 'free') {
      onNavigateHub('/free-dubbed-anime-india');
      return;
    }
    if (hubRoute.kind === 'completed-language') {
      onNavigateHub(`/completed-${langSlug}-dubbed-anime`);
      return;
    }
    if (hubRoute.platformSlug) {
      // Toggle language inside current OTT hub
      const nextLang = hubRoute.languageSlug === langSlug ? null : langSlug;
      onNavigateHub(
        buildDubHubPath({
          platformSlug: hubRoute.platformSlug,
          languageSlug: nextLang,
        })
      );
      return;
    }
    onNavigateHub(`/dubs/${langSlug}`);
  };

  const handleOttPillClick = (platformSlug: string | null) => {
    if (!platformSlug) {
      if (hubRoute.languageSlug) {
        onNavigateHub(`/dubs/${hubRoute.languageSlug}`);
      } else {
        onNavigateHub('/free-dubbed-anime-india');
      }
      return;
    }
    onNavigateHub(
      buildDubHubPath({
        platformSlug,
        languageSlug: hubRoute.languageSlug,
      })
    );
  };

  if (hubRoute.kind === 'ott-comparison') {
    return (
      <OttComparisonHubView
        catalogList={combinedSourceCatalog}
        onNavigateHub={onNavigateHub}
        onBackToCatalog={onBackToCatalog}
      />
    );
  }

  return (
    <section
      data-testid="seo-dub-hub-view"
      className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3 pb-24 text-[var(--text-primary)] overflow-x-clip box-border space-y-4"
    >
      {/* Top Breadcrumb + Back to Full Catalog */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBackToCatalog}
          data-testid="dub-hub-back-btn"
          className="min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>Explore All Dubs</span>
        </button>

        <div className="text-[11px] font-semibold text-[var(--text-secondary)] truncate">
          AniDub India <span className="mx-1">/</span>
          <span className="text-[var(--accent-hover)] font-bold">{heroTitle}</span>
        </div>
      </div>

      {/* Compact Themed Hero Header */}
      <div
        data-testid="dub-hub-hero"
        className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-6 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            data-testid="dub-hub-badge"
            className="px-2.5 py-1 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[10px] sm:text-[11px] font-extrabold tracking-wider uppercase text-[var(--accent-hover)] inline-flex items-center gap-1.5"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{badgeLabel}</span>
          </span>

          <span
            data-testid="dub-hub-count-badge"
            className="px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] font-extrabold text-[var(--text-primary)] tabular-nums"
          >
            {hubDisplayCount} {hubDisplayCount === 1 ? 'Anime Title' : 'Anime Titles'}
          </span>
        </div>

        <div>
          <h1
            data-testid="dub-hub-heading"
            className="text-[20px] sm:text-[28px] font-extrabold text-[var(--text-primary)] tracking-tight leading-tight"
          >
            {heroTitle}
          </h1>
          <p className="text-[12px] sm:text-[13.5px] text-[var(--text-secondary)] mt-1 max-w-3xl leading-relaxed">
            {heroSubtitle}
          </p>
        </div>

        {/* Cross-Link Row 1: Languages + Free Dubs */}
        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] shrink-0 mr-1">
              Language:
            </span>
            {DUB_HUB_LANGUAGES.map((lang) => {
              const active = !hubRoute.freeOnly && hubRoute.languageSlug === lang.slug;
              return (
                <button
                  key={lang.slug}
                  type="button"
                  data-testid={`hub-lang-pill-${lang.slug}`}
                  onClick={() => handleLanguagePillClick(lang.slug)}
                  className={`min-h-[44px] px-3.5 rounded-full text-[11.5px] font-bold shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
                  }`}
                >
                  <span>{lang.label}</span>
                  <span
                    className={`hidden sm:inline text-[10px] ${
                      active ? 'text-[var(--accent-on-primary)]/85' : 'text-[var(--accent-hover)]'
                    }`}
                  >
                    {lang.native}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              data-testid="hub-lang-pill-free"
              onClick={() => handleLanguagePillClick('free')}
              className={`min-h-[44px] px-3.5 rounded-full text-[11.5px] font-bold shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                hubRoute.freeOnly
                  ? 'bg-emerald-500 text-black border-emerald-400'
                  : 'bg-emerald-500/12 text-[#34D399] border-emerald-500/30 hover:border-emerald-400'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>Free Dubs</span>
            </button>
          </div>

          {/* Cross-Link Row 2: OTT Platforms */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] shrink-0 mr-1">
              Platform:
            </span>
            {HUB_OTT_PILLS.map((ott) => {
              const active =
                ott.slug === null
                  ? !hubRoute.platformSlug && !hubRoute.freeOnly
                  : hubRoute.platformSlug === ott.slug;
              return (
                <button
                  key={ott.slug || 'all-otts'}
                  type="button"
                  data-testid={`hub-ott-pill-${ott.slug || 'all'}`}
                  onClick={() => handleOttPillClick(ott.slug)}
                  className={`min-h-[44px] px-3.5 rounded-full text-[11.5px] font-bold shrink-0 border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
                  }`}
                >
                  <Tv className="w-3 h-3 shrink-0" />
                  <span>{ott.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Search, Sort & Media Type Controls Bar */}
      <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2.5 sm:p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        {/* Search within Hub */}
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-[var(--accent-primary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              voiceSearch.isListening
                ? 'Listening… speak an anime title'
                : `Search inside ${heroTitle}...`
            }
            data-testid="dub-hub-search-input"
            className={`w-full h-[38px] pl-8 ${
              searchQuery ? 'pr-16' : 'pr-9'
            } rounded-lg bg-[var(--bg-elevated)] border ${
              voiceSearch.isListening
                ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/25'
                : 'border-[var(--border-subtle)] focus:border-[var(--accent-primary)]'
            } text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] outline-none`}
          />
          <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear hub search"
                className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={voiceSearch.toggleListening}
              data-testid="dub-hub-voice-search-btn"
              aria-label={
                voiceSearch.isListening
                  ? 'Stop voice search'
                  : voiceSearch.isSupported
                    ? 'Search hub by voice'
                    : 'Voice search unavailable in this browser'
              }
              aria-pressed={voiceSearch.isListening}
              title={
                voiceSearch.isListening
                  ? 'Stop voice search'
                  : voiceSearch.isSupported
                    ? 'Search by voice'
                    : 'Voice search is not supported in this browser'
              }
              className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                voiceSearch.isListening
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] animate-pulse'
                  : voiceSearch.isSupported
                    ? 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-surface)]'
                    : 'text-[var(--text-muted)] opacity-60'
              }`}
            >
              {voiceSearch.isSupported ? (
                <Mic className="w-4 h-4" />
              ) : (
                <MicOff className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          {/* Media Type Chips (All / TV Series / Movies) */}
          <div className="inline-flex items-center rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-0.5">
            {(
              [
                { id: 'ALL', label: 'All' },
                { id: 'TV', label: 'TV Series' },
                { id: 'MOVIE', label: 'Movies' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`hub-type-${item.id.toLowerCase()}`}
                onClick={() => {
                  setMediaType(item.id);
                  setVisibleCount(24);
                }}
                className={`min-h-[44px] px-3 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  mediaType === item.id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Upcoming Toggle Filter */}
          <button
            type="button"
            data-testid="hub-filter-upcoming"
            aria-pressed={upcomingOnly}
            onClick={() => {
              setUpcomingOnly((prev) => !prev);
              setVisibleCount(24);
            }}
            className={`min-h-[44px] px-3.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
              upcomingOnly
                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
            }`}
          >
            Upcoming
          </button>

          {/* Sort Chips (Top Rated / Newest / Popular) */}
          <div className="inline-flex items-center rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-0.5">
            {(
              [
                { id: 'rating', label: 'Top Rated', icon: Star },
                { id: 'newest', label: 'Newest', icon: Sparkles },
                { id: 'popularity', label: 'Popular', icon: Flame },
              ] as const
            ).map((s) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`hub-sort-${s.id}`}
                  onClick={() => {
                    setSortBy(s.id);
                    setVisibleCount(24);
                  }}
                  className={`min-h-[44px] px-3 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    sortBy === s.id
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Responsive Anime Grid or Clean Empty State */}
      {matchingAnime.length > 0 ? (
        <section aria-labelledby="dub-hub-results-heading" className="space-y-3">
          <h2
            id="dub-hub-results-heading"
            data-testid="dub-hub-results-heading"
            className="text-sm sm:text-base font-bold text-[var(--text-primary)] tracking-tight"
          >
            {heroTitle} Catalog ({matchingAnime.length})
          </h2>
          <div
            data-testid="dub-hub-grid"
            className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 lg:gap-5"
          >
            {matchingAnime.slice(0, visibleCount).map((anime: any, idx: number) => (
              <AnimeCard
                key={anime.id}
                anime={anime}
                index={idx}
                priority={idx < 4}
                onSelect={onSelectAnime}
                isBookmarked={watchlist.includes(Number(anime.id))}
                onToggleBookmark={onToggleWatchlist}
                priorityPlatform={hubRoute.canonicalPlatform || null}
              />
            ))}
          </div>
          {matchingAnime.length > visibleCount && (
            <div className="flex justify-center pt-4">
              <button
                type="button"
                data-testid="dub-hub-load-more-btn"
                onClick={() => setVisibleCount((prev) => prev + 24)}
                className="min-h-[44px] px-6 rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                Show More ({matchingAnime.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </section>
      ) : (
        <div
          data-testid="dub-hub-empty-state"
          className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-8 sm:p-12 text-center max-w-xl mx-auto space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center mx-auto">
            <Film className="w-6 h-6 text-[var(--accent-primary)]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-[17px] font-extrabold text-[var(--text-primary)]">
              No titles found for {heroTitle}
            </h2>
            <p className="text-[12.5px] text-[var(--text-secondary)] leading-relaxed">
              We haven&apos;t indexed verified titles for this specific OTT + Language filter combination yet. Try browsing all OTTs for this language or reset filters.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {(mediaType !== 'ALL' || upcomingOnly || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setMediaType('ALL');
                  setUpcomingOnly(false);
                  setSearchQuery('');
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Sub-Filters</span>
              </button>
            )}
            {hubRoute.languageSlug && hubRoute.platformSlug && (
              <button
                type="button"
                onClick={() => onNavigateHub(`/dubs/${hubRoute.languageSlug}`)}
                className="min-h-[40px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[12px] font-bold cursor-pointer"
              >
                View All {hubRoute.languageLabel} Dubs
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateHub('/dubs/tamil')}
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--accent-hover)] cursor-pointer"
            >
              Browse Tamil Dubs
            </button>
            <button
              type="button"
              onClick={onBackToCatalog}
              className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] cursor-pointer"
            >
              Full Explore Catalog
            </button>
          </div>
        </div>
      )}

      {hubRoute.kind === 'free' && (
        <section
          aria-labelledby="free-india-platforms-heading"
          data-testid="free-hub-platform-breakdown"
          className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-3"
        >
          <h2
            id="free-india-platforms-heading"
            className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight"
          >
            Where to Watch Free Official Anime Dubs in India
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Muse India</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Free licensed regional dubs on YouTube with Hindi, Tamil, and Telugu simulcasts.
              </p>
            </article>
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Ani-One India</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Official ad-supported YouTube channel with rotating free Indian-dubbed episodes.
              </p>
            </article>
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Amazon MX Player</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Ad-supported free streaming of popular Hindi, Tamil, and Telugu anime dubs.
              </p>
            </article>
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400">YouTube &amp; Free JioHotstar</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Official publisher YouTube uploads and select free-tier JioHotstar dubbed series.
              </p>
            </article>
          </div>
        </section>
      )}

      {hubRoute.kind === 'completed-language' && (
        <section
          aria-labelledby="completed-hub-guide-heading"
          data-testid="completed-hub-guide"
          className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-3"
        >
          <h2
            id="completed-hub-guide-heading"
            className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight"
          >
            About Completed {hubRoute.languageLabel} Dubbed Anime ({new Date().getFullYear()})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-[var(--accent-hover)]">No Mid-Series Drops</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Every title here is marked 100% complete so you never hit an undubbed season finale midway.
              </p>
            </article>
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-[var(--accent-hover)]">Compare Official OTTs</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Use our{' '}
                <button
                  type="button"
                  onClick={() => onNavigateHub('/ott-comparison-india')}
                  className="text-[var(--accent-primary)] font-bold hover:underline cursor-pointer"
                >
                  OTT Comparison India Calculator
                </button>{' '}
                to see which subscription unlocks the most {hubRoute.languageLabel} dubs.
              </p>
            </article>
            <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 space-y-1">
              <h3 className="text-xs font-bold text-[var(--accent-hover)]">Free Legal Streams</h3>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                Prefer zero-cost watching? Browse{' '}
                <button
                  type="button"
                  onClick={() => onNavigateHub('/free-dubbed-anime-india')}
                  className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline cursor-pointer"
                >
                  Free Official Dubs in India
                </button>{' '}
                on Muse India, Ani-One &amp; MX Player.
              </p>
            </article>
          </div>
        </section>
      )}

      <VoiceVisualizer
        isListening={voiceSearch.isListening}
        transcript={voiceSearch.transcript}
        languageLabel={voiceSearch.speechLang}
        onClose={voiceSearch.stopListening}
      />
      <MicPermissionBottomSheet
        isOpen={voiceSearch.showPermissionSheet}
        isPermanentlyBlocked={voiceSearch.isPermanentlyBlocked}
        onClose={voiceSearch.closePermissionSheet}
        onAllow={voiceSearch.retryPermission}
      />
    </section>
  );
};
