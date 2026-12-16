import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Save,
  Send,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Search,
  Loader2,
  Plus,
  Trash2,
  Eye,
  Film,
  Image as ImageIcon,
  Globe,
  Layers,
  Languages,
  ShieldCheck,
  X,
  History,
  RotateCcw,
  RefreshCw,
  Tv,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { cloudflareApi, type AnimeRevisionRecord } from '../../services/cloudflareApi';
import {
  computeMetadataFieldDiffs,
  runAdminEditorCrossFieldChecks,
  type ExternalMetadataCandidate,
  type MetadataFieldDiff,
  type AnimeEditorTabId,
} from '../../utils/adminOpsPro';
import {
  SEASON_ENTRY_TYPE_OPTIONS,
  normalizeSeasonEntryType,
} from '../../utils/animeContentType';
import { isTvBroadcastPlatformName } from '../../utils/ottHub';
import {
  inferPlatformNameFromUrl,
  normalizePlatformString,
  sanitizePlatformAiringStartDate,
  sanitizePlatformBroadcastDay,
  sanitizePlatformCurrentEpisode,
  sanitizePlatformEpisodeOffset,
  sanitizePlatformEpisodesPerAir,
  sanitizePlatformSeasonLabel,
  sanitizePlatformStartEpisode,
} from '../../utils/dataNormalization';
import { computeAnimeRevisionDiff } from '../../utils/adminPhase35Polish';
import { extractEffectiveAiringStartDate, formatShortMonthDay } from '../../utils/animeStatus';
import {
  resolveSeasonTotalWithParts,
  serializeSeasonPartDrafts,
  toSeasonPartDrafts,
  type SeasonPartDraft,
} from '../../utils/seasonParts';
import {
  EDITABLE_SEASON_STATUS_OPTIONS,
  computeEpisodesPerSeasonString,
  computeTotalReleasedEpisodesFromMixedEntries,
  normalizeEditableSeasonStatus,
} from '../../utils/mixedEntriesEditor';
import { SeasonPartsEditorSection } from './SeasonPartsEditorSection';
import { OFFICIAL_INDIAN_LANGUAGES } from './types';

export interface AdminAnimeEditorViewProps {
  initialAnime?: any | null;
  initialTab?: AnimeEditorTabId;
  existingCatalog?: Array<{ id?: number | string; title?: string; slug?: string; type?: string }>;
  onCancel: () => void;
  onSaved: (savedAnime: any, isNew: boolean) => void;
  onOpenFranchiseBuilder?: (franchiseKey?: string) => void;
}

interface PartnerDraft {
  name: string;
  url: string;
  label: string;
  languages: string[];
  episodeCount: string;
  isTvBroadcast?: boolean;
  status: '' | 'Upcoming' | 'Airing' | 'Completed' | 'Partial';
  broadcastDay: string;
  broadcastTime: string;
  note: string;
  seasonLabel: string;
  airingStartDate: string;
  startEpisode: string;
  currentEpisode: string;
  episodeOffset: string;
  episodesPerAir: string;
}

const PLATFORM_BROADCAST_DAY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Daily', label: 'Daily' },
  { value: 'Mon-Fri', label: 'Mon–Fri (Weekdays)' },
  { value: 'Sat-Sun', label: 'Sat–Sun (Weekends)' },
  { value: 'Monday', label: 'Monday' },
  { value: 'Tuesday', label: 'Tuesday' },
  { value: 'Wednesday', label: 'Wednesday' },
  { value: 'Thursday', label: 'Thursday' },
  { value: 'Friday', label: 'Friday' },
  { value: 'Saturday', label: 'Saturday' },
  { value: 'Sunday', label: 'Sunday' },
];

interface SeasonEntryDraft {
  id?: string | number;
  seasonNumber?: string;
  status?: string;
  type: string;
  name: string;
  displayTitle: string;
  releaseYear: string;
  episodes: string;
  languages?: string[];
  parts: SeasonPartDraft[];
}

const EDITOR_TABS: Array<{ id: AnimeEditorTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'identity', label: 'Identity', icon: Film },
  { id: 'artwork', label: 'Artwork', icon: ImageIcon },
  { id: 'metadata', label: 'Metadata', icon: Layers },
  { id: 'dubs', label: 'Regional Dubs & OTT', icon: Globe },
  { id: 'seasons', label: 'Seasons & Episodes', icon: Layers },
  { id: 'translations', label: 'Translations', icon: Languages },
  { id: 'publish', label: 'Review & Publish', icon: ShieldCheck },
];

const GENRE_PRESETS = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Horror',
  'Mecha',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

const OTT_PRESETS = [
  'Crunchyroll',
  'Netflix',
  'JioHotstar',
  'Prime Video',
  'Muse India (YouTube)',
  'Ani-One India (YouTube)',
  'Cartoon Network India',
  'Hungama TV',
  'Super Hungama',
  'Sony YAY!',
  'Pogo',
  'Disney Channel',
  'Sonic',
  'Marvel HQ',
  'ETV Bal Bharat',
];

export const AdminAnimeEditorView: React.FC<AdminAnimeEditorViewProps> = ({
  initialAnime,
  initialTab = 'identity',
  existingCatalog = [],
  onCancel,
  onSaved,
  onOpenFranchiseBuilder,
}) => {
  const isEditing = Boolean(initialAnime && (initialAnime.id || initialAnime._id));
  const [activeTab, setActiveTab] = useState<AnimeEditorTabId>(initialTab);
  const [isDirty, setIsDirty] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showExitConfirm, setShowExitConfirm] = useState(false);

  // Core Form State — NEVER auto-populate Tamil/Hindi/Telugu defaults on new entries!
  const [title, setTitle] = useState('');
  const [alternativeTitles, setAlternativeTitles] = useState('');
  const [slug, setSlug] = useState('');
  const [externalId, setExternalId] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [bannerImage, setBannerImage] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [animeType, setAnimeType] = useState('TV Series');
  const [airingStatus, setAiringStatus] = useState<'Airing' | 'Completed' | 'Upcoming'>('Airing');
  const [releaseYear, setReleaseYear] = useState<string>(String(new Date().getFullYear()));
  const [seasonName, setSeasonName] = useState('');
  const [studio, setStudio] = useState('');
  const [rating, setRating] = useState<string>('8.5');
  const [genres, setGenres] = useState<string[]>([]);
  const [episodesCount, setEpisodesCount] = useState<string>('');
  const [seasonEpisodeCount, setSeasonEpisodeCount] = useState<string>('');
  const [broadcastDay, setBroadcastDay] = useState<string>('');
  const [broadcastTime, setBroadcastTime] = useState<string>('');
  const [mainAiringStartDate, setMainAiringStartDate] = useState<string>('');
  const [franchiseId, setFranchiseId] = useState<string>('');
  const [relationType, setRelationType] = useState<string>('');
  const [sequenceNumber, setSequenceNumber] = useState<string>('');

  // Regional Dubs & OTT State (Starts EMPTY [] / Unverified by default)
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>([]);
  const [dubVerificationStatus, setDubVerificationStatus] = useState<
    'unverified' | 'complete' | 'partial' | 'announced'
  >('unverified');
  const [primaryPlatform, setPrimaryPlatform] = useState<string>('');
  const [watchUrl, setWatchUrl] = useState<string>('');
  const [officialSourceUrl, setOfficialSourceUrl] = useState<string>('');
  const [lastVerifiedAt, setLastVerifiedAt] = useState<string>('');
  const [partners, setPartners] = useState<PartnerDraft[]>([]);
  const [expandedPartnerDetails, setExpandedPartnerDetails] = useState<Record<number, boolean>>({});
  const [seasonEntries, setSeasonEntries] = useState<SeasonEntryDraft[]>([]);

  // 1-Click Auto-Fill Metadata Drawer State
  const [isAutoFillOpen, setIsAutoFillOpen] = useState(false);
  const [autoFillProvider, setAutoFillProvider] = useState<'anilist' | 'jikan'>('anilist');
  const [autoFillQuery, setAutoFillQuery] = useState('');
  const [isSearchingMeta, setIsSearchingMeta] = useState(false);
  const [metaSearchError, setMetaSearchError] = useState<string | null>(null);
  const [metaCandidates, setMetaCandidates] = useState<ExternalMetadataCandidate[]>([]);
  const [selectedCandidate, setSelectedCandidate] = useState<ExternalMetadataCandidate | null>(null);
  const [fieldDiffs, setFieldDiffs] = useState<MetadataFieldDiff[]>([]);

  // Phase 3.5: Optimistic Concurrency Conflict & Revision History
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState<string>('');
  const [conflictState, setConflictState] = useState<{
    message: string;
    currentUpdatedAt?: string;
    currentRecord?: any;
    pendingPublishLive: boolean;
  } | null>(null);
  const [isRevisionsOpen, setIsRevisionsOpen] = useState(false);
  const [loadingRevisions, setLoadingRevisions] = useState(false);
  const [revisionsList, setRevisionsList] = useState<AnimeRevisionRecord[]>([]);
  const [restoringRevisionId, setRestoringRevisionId] = useState<number | null>(null);
  const [expandedRevisionId, setExpandedRevisionId] = useState<number | null>(null);
  const [hydratedSource, setHydratedSource] = useState<any | null>(initialAnime || null);

  // Inline Localized Synopsis Editor State (`anime_synopsis_translations` manual override)
  const [activeSynopsisLang, setActiveSynopsisLang] = useState<string>('ta');
  const [localizedSynopsesMap, setLocalizedSynopsesMap] = useState<
    Record<string, { synopsis: string; source: 'manual' | 'auto'; updated_at?: string }>
  >({});
  const [localizedSynopsisDraft, setLocalizedSynopsisDraft] = useState<string>('');
  const [loadingLocalizedSynopses, setLoadingLocalizedSynopses] = useState<boolean>(false);
  const [savingLocalizedSynopsis, setSavingLocalizedSynopsis] = useState<boolean>(false);
  const [autoTranslatingPreview, setAutoTranslatingPreview] = useState<boolean>(false);
  const [localizedSynopsisNotice, setLocalizedSynopsisNotice] = useState<string | null>(null);

  useEffect(() => {
    const targetId = initialAnime?.id || initialAnime?._id;
    if (!isEditing || !targetId) {
      setLocalizedSynopsesMap({});
      setLocalizedSynopsisDraft('');
      return;
    }
    let cancelled = false;
    setLoadingLocalizedSynopses(true);
    cloudflareApi
      .fetchAdminAnimeSynopses(targetId)
      .then((items) => {
        if (cancelled) return;
        const map: Record<string, { synopsis: string; source: 'manual' | 'auto'; updated_at?: string }> = {};
        for (const item of items) {
          if (item.lang && item.synopsis) {
            map[item.lang] = {
              synopsis: item.synopsis,
              source: item.source === 'manual' ? 'manual' : 'auto',
              updated_at: item.updated_at,
            };
          }
        }
        setLocalizedSynopsesMap(map);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLocalizedSynopses(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isEditing, initialAnime?.id, initialAnime?._id]);

  useEffect(() => {
    setLocalizedSynopsisNotice(null);
    setLocalizedSynopsisDraft(localizedSynopsesMap[activeSynopsisLang]?.synopsis || '');
  }, [activeSynopsisLang, localizedSynopsesMap]);

  const handleAutoTranslateSynopsisPreview = async () => {
    const targetId = initialAnime?.id || initialAnime?._id;
    if (!targetId) return;
    setAutoTranslatingPreview(true);
    setLocalizedSynopsisNotice(null);
    try {
      const res = await cloudflareApi.fetchAnimeSynopsis(targetId, activeSynopsisLang, synopsis);
      if (res.synopsis && res.is_translated) {
        setLocalizedSynopsisDraft(res.synopsis);
        setLocalizedSynopsesMap((prev) => ({
          ...prev,
          [activeSynopsisLang]: {
            synopsis: res.synopsis,
            source: res.source === 'manual' ? 'manual' : 'auto',
          },
        }));
        setLocalizedSynopsisNotice(
          `Loaded ${res.source === 'manual' ? 'manual' : 'auto-translated'} synopsis. Edit and click "Save Manual Synopsis" to lock as manual.`
        );
      } else {
        setLocalizedSynopsisNotice('Auto-translation could not generate a new result; you can type or paste a manual translation below.');
      }
    } catch (err: any) {
      setLocalizedSynopsisNotice(err?.message || 'Failed to fetch auto-translation preview.');
    } finally {
      setAutoTranslatingPreview(false);
    }
  };

  const handleSaveManualSynopsis = async () => {
    const targetId = initialAnime?.id || initialAnime?._id;
    if (!targetId || !localizedSynopsisDraft.trim()) return;
    setSavingLocalizedSynopsis(true);
    setLocalizedSynopsisNotice(null);
    try {
      const saved = await cloudflareApi.saveAdminAnimeSynopsis(targetId, {
        lang: activeSynopsisLang,
        synopsis: localizedSynopsisDraft.trim(),
      });
      setLocalizedSynopsesMap((prev) => ({
        ...prev,
        [activeSynopsisLang]: {
          synopsis: saved.synopsis,
          source: 'manual',
          updated_at: new Date().toISOString(),
        },
      }));
      setLocalizedSynopsisNotice(
        `Saved manual ${activeSynopsisLang.toUpperCase()} synopsis (source = 'manual'). Manual edits always take priority over auto-translations.`
      );
    } catch (err: any) {
      setLocalizedSynopsisNotice(err?.message || 'Failed to save manual localized synopsis.');
    } finally {
      setSavingLocalizedSynopsis(false);
    }
  };

  useEffect(() => {
    setHydratedSource(initialAnime || null);
  }, [initialAnime]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Hydrate hydratedSource when editing or reloading after conflict/restore
  useEffect(() => {
    const src = hydratedSource;
    if (!src) {
      setLoadedUpdatedAt('');
      setConflictState(null);
      setTitle('');
      setAlternativeTitles('');
      setSlug('');
      setExternalId('');
      setCoverImage('');
      setBannerImage('');
      setSynopsis('');
      setAnimeType('TV Series');
      setAiringStatus('Airing');
      setReleaseYear(String(new Date().getFullYear()));
      setSeasonName('');
      setStudio('');
      setRating('8.5');
      setGenres([]);
      setEpisodesCount('');
      setSeasonEpisodeCount('');
      setBroadcastDay('');
      setBroadcastTime('');
      setMainAiringStartDate('');
      setFranchiseId('');
      setRelationType('');
      setSequenceNumber('');
      setSelectedLanguages([]);
      setDubVerificationStatus('unverified');
      setPrimaryPlatform('');
      setWatchUrl('');
      setOfficialSourceUrl('');
      setLastVerifiedAt('');
      setPartners([]);
      setSeasonEntries([]);
      setIsDirty(false);
      return;
    }

    setLoadedUpdatedAt(String(src.updated_at || src.last_verified_at || ''));
    setConflictState(null);
    setTitle(String(src.title || '').trim());
    setAlternativeTitles(String(src.hindiTitle || src.alternative_titles || '').trim());
    setSlug(String(src.slug || '').trim());
    setExternalId(String(src.external_id || src.imdbID || '').trim());
    setCoverImage(
      String(
        src.cover_image ||
          src.posterUrl ||
          src.image ||
          src.poster ||
          ''
      ).trim()
    );
    setBannerImage(String(src.banner_image || '').trim());
    setSynopsis(String(src.synopsis || src.description || '').trim());
    setAnimeType(String(src.type || src.Type || 'TV Series').trim() || 'TV Series');

    const rawStatus = String(src.airing_status || src.status || '').toLowerCase();
    if (rawStatus.includes('upcoming')) setAiringStatus('Upcoming');
    else if (rawStatus.includes('complete') || rawStatus.includes('finished')) setAiringStatus('Completed');
    else setAiringStatus('Airing');

    setReleaseYear(
      src.year || src.releaseYear ? String(src.year || src.releaseYear) : ''
    );
    setSeasonName(String(src.season || src.current_season || '').trim());
    setStudio(String(src.studio || '').trim());
    setRating(src.rating !== undefined && src.rating !== null ? String(src.rating) : '8.5');

    const rawGenres = src.genres || src.genre || '';
    const parsedGenres = Array.isArray(rawGenres)
      ? rawGenres
      : String(rawGenres)
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean);
    setGenres(parsedGenres);

    const rawEp = src.episodes_count ?? src.episodes ?? src.episode_count;
    setEpisodesCount(rawEp !== undefined && rawEp !== null && Number(rawEp) > 0 ? String(rawEp) : '');
    setSeasonEpisodeCount(String(src.season_episode_count || '').trim());
    setBroadcastDay(String(src.broadcast_day || src.releaseDay || '').trim());
    setBroadcastTime(String(src.broadcast_time || src.airTime || '').trim());
    setMainAiringStartDate(extractEffectiveAiringStartDate(src) || '');
    setFranchiseId(String(src.franchise_id || '').trim());
    setRelationType(String(src.relation_type || '').trim());
    setSequenceNumber(
      src.sequence_number !== undefined && src.sequence_number !== null
        ? String(src.sequence_number)
        : ''
    );

    const rawLangs = src.languages;
    const parsedLangs = Array.isArray(rawLangs)
      ? rawLangs.map((l) => String(l).trim()).filter(Boolean)
      : typeof rawLangs === 'string' && rawLangs.trim()
        ? rawLangs
            .split(',')
            .map((l) => l.trim())
            .filter(Boolean)
        : [];
    setSelectedLanguages(parsedLangs);

    const hasOfficialProof = Boolean(src.official_source_url || src.last_verified_at);
    if (parsedLangs.length === 0) {
      setDubVerificationStatus('unverified');
    } else if (hasOfficialProof && Number(rawEp) > 0) {
      setDubVerificationStatus('complete');
    } else if (hasOfficialProof) {
      setDubVerificationStatus('partial');
    } else {
      setDubVerificationStatus('unverified');
    }

    setPrimaryPlatform(String(src.platform || '').trim());
    setWatchUrl(String(src.watch_url || src.streamUrl || '').trim());
    setOfficialSourceUrl(String(src.official_source_url || '').trim());
    setLastVerifiedAt(String(src.last_verified_at || '').slice(0, 10));

    const mapRawPartnerDraft = (p: any): PartnerDraft => {
      const pName =
        String(p.name || '').trim() ||
        String(p.platform || '').trim() ||
        inferPlatformNameFromUrl(p.url);
      const rawStatus = String(p.status || p.airing_status || '').trim();
      const normStatus: '' | 'Upcoming' | 'Airing' | 'Completed' | 'Partial' =
        rawStatus === 'Upcoming' ||
        rawStatus === 'Airing' ||
        rawStatus === 'Completed' ||
        rawStatus === 'Partial'
          ? rawStatus
          : '';
      const rawCurrentEp = sanitizePlatformCurrentEpisode(
        p.currentEpisode ?? p.current_episode
      );
      const rawStartEp = sanitizePlatformStartEpisode(
        p.startEpisode ?? p.start_episode ?? p.startingEpisode ?? p.starting_episode
      );
      const rawOffset = sanitizePlatformEpisodeOffset(
        p.episodeOffset ?? p.episode_offset
      );
      const rawEpsPerAir = sanitizePlatformEpisodesPerAir(
        p.episodesPerAir ?? p.episodes_per_air
      );
      return {
        name: pName,
        url: String(p.url || '').trim(),
        label: String(p.label || '').trim(),
        languages: Array.isArray(p.languages) ? p.languages : [],
        episodeCount: p.episodeCount !== undefined && p.episodeCount !== null ? String(p.episodeCount) : '',
        isTvBroadcast: Boolean(p.isTvBroadcast || p.is_tv_broadcast || isTvBroadcastPlatformName(pName)),
        status: normStatus,
        broadcastDay:
          sanitizePlatformBroadcastDay(p.broadcastDay || p.broadcast_day) ||
          String(p.broadcastDay || p.broadcast_day || '').trim(),
        broadcastTime: String(p.broadcastTime || p.broadcast_time || '').trim(),
        note: String(p.note || p.airing_note || '').trim(),
        seasonLabel: sanitizePlatformSeasonLabel(p.seasonLabel ?? p.season_label) || '',
        airingStartDate: sanitizePlatformAiringStartDate(p.airingStartDate ?? p.airing_start_date) || '',
        startEpisode: rawStartEp !== undefined ? String(rawStartEp) : '',
        currentEpisode: rawCurrentEp !== undefined ? String(rawCurrentEp) : '',
        episodeOffset: rawOffset !== undefined && rawOffset !== 0 ? String(rawOffset) : '',
        episodesPerAir: rawEpsPerAir !== undefined ? String(rawEpsPerAir) : '',
      };
    };

    const rawPartners =
      src.streaming_partners || src.platforms_data || src.streamingPartners || [];
    let parsedPartners: PartnerDraft[] = [];
    if (Array.isArray(rawPartners)) {
      parsedPartners = rawPartners
        .filter((p) => p && typeof p === 'object')
        .map(mapRawPartnerDraft);
    } else if (typeof rawPartners === 'string' && rawPartners.trim().startsWith('[')) {
      try {
        const arr = JSON.parse(rawPartners);
        if (Array.isArray(arr)) {
          parsedPartners = arr
            .filter((p) => p && typeof p === 'object')
            .map(mapRawPartnerDraft);
        }
      } catch {
        parsedPartners = [];
      }
    }
    setPartners(parsedPartners);

    const rawMixed = src.mixed_entries || src.mixedEntries || [];
    const mapSeasonDraft = (m: any): SeasonEntryDraft => {
      const rawEp =
        m.episodes !== undefined && m.episodes !== null
          ? m.episodes
          : m.episodeCount !== undefined && m.episodeCount !== null
            ? m.episodeCount
            : undefined;
      return {
        id: m.id,
        seasonNumber:
          m.seasonNumber !== undefined && m.seasonNumber !== null
            ? String(m.seasonNumber)
            : undefined,
        status: normalizeEditableSeasonStatus(
          m.status ?? m.airing_status ?? m.airingStatus,
          {
            name: m.name,
            displayTitle: m.displayTitle ?? m.display_title ?? m.arcName ?? m.arc_name,
            episodes: rawEp,
            parentStatus: src.status ?? src.airing_status,
          }
        ),
        type: normalizeSeasonEntryType(m.entryType || m.entry_type || m.type || 'TV Season'),
        name: String(m.name || m.label || '').trim(),
        displayTitle: String(m.displayTitle || m.display_title || m.arcName || m.arc_name || '').trim(),
        releaseYear:
          m.releaseYear !== undefined && m.releaseYear !== null
            ? String(m.releaseYear)
            : m.release_year !== undefined && m.release_year !== null
              ? String(m.release_year)
              : m.year !== undefined && m.year !== null
                ? String(m.year)
                : '',
        episodes: rawEp !== undefined ? String(rawEp) : '',
        languages: Array.isArray(m.languages)
          ? m.languages.filter((l: unknown): l is string => typeof l === 'string' && Boolean(l.trim()))
          : typeof m.languages === 'string' && m.languages.trim()
            ? m.languages.split(',').map((s: string) => s.trim()).filter(Boolean)
            : undefined,
        parts: toSeasonPartDrafts(m.parts),
      };
    };
    let parsedSeasons: SeasonEntryDraft[] = [];
    if (Array.isArray(rawMixed)) {
      parsedSeasons = rawMixed.map(mapSeasonDraft);
    } else if (typeof rawMixed === 'string' && rawMixed.trim().startsWith('[')) {
      try {
        const arr = JSON.parse(rawMixed);
        if (Array.isArray(arr)) {
          parsedSeasons = arr.map(mapSeasonDraft);
        }
      } catch {
        parsedSeasons = [];
      }
    }
    setSeasonEntries(parsedSeasons);
    setIsDirty(false);
  }, [hydratedSource]);

  // Warn before closing browser tab if dirty
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  // Cross-field auto-checks (Platform vs URL domain, Title vs Slug, Duplicate season/movie entries)
  const crossFieldWarnings = useMemo(
    () =>
      runAdminEditorCrossFieldChecks({
        animeId: initialAnime?.id ?? initialAnime?._id ?? null,
        title,
        slug,
        type: animeType,
        primaryPlatform,
        watchUrl,
        partners: partners.map((p) => ({
          name: p.name,
          url: p.url,
          isTvBroadcast: Boolean(p.isTvBroadcast || isTvBroadcastPlatformName(p.name)),
        })),
        seasonEntries: seasonEntries.map((s) => ({
          type: s.type,
          entryType: s.type,
          name: s.name,
          displayTitle: s.displayTitle,
        })),
        existingCatalog,
      }),
    [initialAnime, title, slug, animeType, primaryPlatform, watchUrl, partners, seasonEntries, existingCatalog]
  );

  const isPrimaryTvBroadcast = isTvBroadcastPlatformName(primaryPlatform);

  // Field-level validation & missing field indicators per tab
  const tabValidation = useMemo(() => {
    const identityMissing: string[] = [];
    if (!title.trim()) identityMissing.push('Official Title is required');
    crossFieldWarnings
      .filter((w) => w.tab === 'identity')
      .forEach((w) => identityMissing.push(w.message));

    const artworkMissing: string[] = [];
    if (!coverImage.trim()) artworkMissing.push('Poster Artwork URL is missing');
    if (!bannerImage.trim()) artworkMissing.push('Wide Hero Banner URL is missing');

    const metadataMissing: string[] = [];
    if (!synopsis.trim() || synopsis.trim().length < 25) {
      metadataMissing.push('English Synopsis (< 25 chars)');
    }
    if (genres.length === 0) metadataMissing.push('At least 1 Genre');
    if (!releaseYear.trim()) metadataMissing.push('Release Year');

    const dubsMissing: string[] = [];
    if (selectedLanguages.length > 0 && !primaryPlatform.trim() && partners.length === 0) {
      dubsMissing.push('Dub languages claimed without an OTT platform or TV channel');
    }
    if (dubVerificationStatus === 'complete' && (!episodesCount.trim() || Number(episodesCount) <= 0)) {
      dubsMissing.push('Complete Dub requires a positive episode count');
    }
    crossFieldWarnings
      .filter((w) => w.tab === 'dubs')
      .forEach((w) => dubsMissing.push(w.message));

    const seasonsMissing: string[] = [];
    if (!episodesCount.trim() && seasonEntries.length === 0 && animeType.toLowerCase() !== 'movie') {
      seasonsMissing.push('Original Episode Count not specified');
    }
    crossFieldWarnings
      .filter((w) => w.tab === 'seasons')
      .forEach((w) => seasonsMissing.push(w.message));

    return {
      identity: identityMissing,
      artwork: artworkMissing,
      metadata: metadataMissing,
      dubs: dubsMissing,
      seasons: seasonsMissing,
      translations: [] as string[],
      publish: [...identityMissing, ...dubsMissing, ...seasonsMissing.filter((m) => m.includes('Duplicate'))],
    };
  }, [
    title,
    coverImage,
    bannerImage,
    synopsis,
    genres,
    releaseYear,
    selectedLanguages,
    primaryPlatform,
    partners,
    dubVerificationStatus,
    episodesCount,
    seasonEntries,
    animeType,
    crossFieldWarnings,
  ]);

  const handleToggleLanguage = (lang: string) => {
    setIsDirty(true);
    setSelectedLanguages((prev) =>
      prev.includes(lang) ? prev.filter((item) => item !== lang) : [...prev, lang]
    );
  };

  const handleToggleGenre = (genre: string) => {
    setIsDirty(true);
    setGenres((prev) => (prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre]));
  };

  // Auto-Fill Metadata Search
  const handleRunMetadataSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = (autoFillQuery || title).trim();
    if (q.length < 2) {
      setMetaSearchError('Enter at least 2 characters to search external metadata.');
      return;
    }
    setIsSearchingMeta(true);
    setMetaSearchError(null);
    setSelectedCandidate(null);
    setFieldDiffs([]);
    try {
      const res = await cloudflareApi.searchExternalMetadata(q, autoFillProvider);
      setMetaCandidates(res.candidates || []);
      if ((res.candidates || []).length === 0) {
        setMetaSearchError(`No matching titles found on ${autoFillProvider === 'anilist' ? 'AniList' : 'Jikan (MAL)'}.`);
      }
    } catch (err: any) {
      setMetaSearchError(err?.message || 'External metadata search failed.');
    } finally {
      setIsSearchingMeta(false);
    }
  };

  const handleSelectCandidate = (candidate: ExternalMetadataCandidate) => {
    setSelectedCandidate(candidate);
    const currentSnapshot = {
      title,
      alternative_titles: alternativeTitles,
      cover_image: coverImage,
      banner_image: bannerImage,
      year: releaseYear ? Number(releaseYear) : null,
      type: animeType,
      studio,
      genres: genres.join(', '),
      episodes_count: episodesCount ? Number(episodesCount) : null,
      synopsis,
      external_id: externalId,
    };
    const diffs = computeMetadataFieldDiffs(currentSnapshot, candidate);
    setFieldDiffs(diffs);
  };

  const handleToggleDiffField = (field: MetadataFieldDiff['field']) => {
    setFieldDiffs((prev) =>
      prev.map((d) => (d.field === field ? { ...d, defaultSelected: !d.defaultSelected } : d))
    );
  };

  const handleApplySelectedDiffs = () => {
    for (const diff of fieldDiffs) {
      if (!diff.defaultSelected) continue;
      switch (diff.field) {
        case 'title':
          setTitle(diff.fetchedValue);
          if (!slug.trim()) {
            setSlug(
              diff.fetchedValue
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
            );
          }
          break;
        case 'alternative_titles':
          setAlternativeTitles(diff.fetchedValue);
          break;
        case 'cover_image':
          setCoverImage(diff.fetchedValue);
          break;
        case 'banner_image':
          setBannerImage(diff.fetchedValue);
          break;
        case 'year':
          setReleaseYear(diff.fetchedValue);
          break;
        case 'type':
          setAnimeType(diff.fetchedValue);
          break;
        case 'studio':
          setStudio(diff.fetchedValue);
          break;
        case 'genres':
          setGenres(
            diff.fetchedValue
              .split(',')
              .map((g) => g.trim())
              .filter(Boolean)
          );
          break;
        case 'episodes_count':
          setEpisodesCount(diff.fetchedValue);
          break;
        case 'synopsis':
          setSynopsis(diff.fetchedValue);
          break;
        case 'external_id':
          setExternalId(diff.fetchedValue);
          break;
      }
    }
    setIsDirty(true);
    setIsAutoFillOpen(false);
    setSelectedCandidate(null);
  };

  const handleOpenRevisions = async () => {
    if (!isEditing) return;
    const targetId = initialAnime.id || initialAnime._id;
    setIsRevisionsOpen(true);
    setLoadingRevisions(true);
    try {
      const res = await cloudflareApi.fetchAdminAnimeRevisions(targetId);
      setRevisionsList(res.revisions || []);
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to load revision history.');
      setRevisionsList([]);
    } finally {
      setLoadingRevisions(false);
    }
  };

  const handleRestoreRevision = async (revisionId: number) => {
    if (!isEditing) return;
    const targetId = initialAnime.id || initialAnime._id;
    setRestoringRevisionId(revisionId);
    setSubmitError(null);
    try {
      const res = await cloudflareApi.restoreAdminAnimeRevision(targetId, revisionId);
      if (res.anime) {
        setHydratedSource(res.anime);
      }
      setIsRevisionsOpen(false);
      onSaved(res.anime || { ...initialAnime, id: targetId }, false);
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to restore revision.');
    } finally {
      setRestoringRevisionId(null);
    }
  };

  const handleSave = async (publishLive: boolean, forceOverwrite = false) => {
    setSubmitError(null);
    setConflictState(null);
    if (!title.trim()) {
      setSubmitError('Official Anime Title is required before saving.');
      setActiveTab('identity');
      return;
    }
    if (
      dubVerificationStatus === 'complete' &&
      (!episodesCount.trim() || Number(episodesCount) <= 0)
    ) {
      setSubmitError('Cannot mark Dub Verification Status as "Complete" without a valid episode count.');
      setActiveTab('dubs');
      return;
    }

    setIsSubmitting(true);
    try {
      const normalizedPartners = partners
        .map((p) => ({
          ...p,
          resolvedName: p.name.trim() || inferPlatformNameFromUrl(p.url),
        }))
        .filter((p) => p.resolvedName)
        .map((p) => {
          const cleanName = p.resolvedName;
          const cleanLabel = String(p.label || '').trim().slice(0, 80);
          const tvChannel = Boolean(p.isTvBroadcast || isTvBroadcastPlatformName(cleanName));
          const cleanStatus =
            p.status === 'Upcoming' ||
            p.status === 'Airing' ||
            p.status === 'Completed' ||
            p.status === 'Partial'
              ? p.status
              : undefined;
          const cleanBroadcastDay =
            sanitizePlatformBroadcastDay(p.broadcastDay) ||
            String(p.broadcastDay || '').trim().slice(0, 40);
          const cleanBroadcastTime = String(p.broadcastTime || '').trim().slice(0, 40);
          const cleanNote = String(p.note || '').trim().slice(0, 160);
          const cleanSeasonLabel = sanitizePlatformSeasonLabel(p.seasonLabel);
          const cleanStartDate = sanitizePlatformAiringStartDate(p.airingStartDate);
          const cleanStartEp = sanitizePlatformStartEpisode(p.startEpisode);
          const cleanCurrentEp = sanitizePlatformCurrentEpisode(p.currentEpisode);
          const cleanOffset = sanitizePlatformEpisodeOffset(p.episodeOffset);
          const cleanEpsPerAir = sanitizePlatformEpisodesPerAir(p.episodesPerAir);
          return {
            name: cleanName,
            platform: cleanName,
            url: p.url.trim(),
            ...(cleanLabel ? { label: cleanLabel } : {}),
            languages: p.languages,
            episodeCount: p.episodeCount.trim() ? Number(p.episodeCount) : null,
            ...(tvChannel ? { isTvBroadcast: true, deliveryType: 'tv' } : {}),
            ...(cleanStatus ? { status: cleanStatus } : {}),
            ...(cleanBroadcastDay ? { broadcastDay: cleanBroadcastDay } : {}),
            ...(cleanBroadcastTime ? { broadcastTime: cleanBroadcastTime } : {}),
            ...(cleanNote ? { note: cleanNote } : {}),
            ...(cleanSeasonLabel ? { seasonLabel: cleanSeasonLabel } : {}),
            ...(cleanStartDate ? { airingStartDate: cleanStartDate } : {}),
            ...(cleanStartEp !== undefined ? { startEpisode: cleanStartEp } : {}),
            ...(cleanCurrentEp !== undefined ? { currentEpisode: cleanCurrentEp } : {}),
            ...(cleanOffset !== undefined && cleanOffset !== 0
              ? { episodeOffset: cleanOffset }
              : {}),
            ...(cleanEpsPerAir !== undefined ? { episodesPerAir: cleanEpsPerAir } : {}),
          };
        });

      const cleanMainStartDate = sanitizePlatformAiringStartDate(mainAiringStartDate);
      const isMainScheduled = airingStatus === 'Upcoming' || airingStatus === 'Airing';
      if (isMainScheduled && cleanMainStartDate) {
        const hasAnyPlatformStartDate = normalizedPartners.some((p) => Boolean(p.airingStartDate));
        if (!hasAnyPlatformStartDate) {
          for (const targetPartner of normalizedPartners) {
            if (targetPartner.status !== 'Completed' && targetPartner.status !== 'Partial') {
              targetPartner.airingStartDate = cleanMainStartDate;
            }
          }
        }
      }

      const normalizedMixed = seasonEntries
        .filter(
          (s) =>
            s.displayTitle.trim() ||
            s.name.trim() ||
            s.episodes.trim() ||
            s.status === 'Upcoming' ||
            (Array.isArray(s.parts) && s.parts.length > 0)
        )
        .map((s, idx) => {
          const normalizedType = normalizeSeasonEntryType(s.type);
          const parsedYear = s.releaseYear.trim() ? Number(s.releaseYear) : null;
          const cleanParts = serializeSeasonPartDrafts(s.parts);
          const entryStatus = normalizeEditableSeasonStatus(s.status, {
            name: s.name,
            displayTitle: s.displayTitle,
            episodes: s.episodes,
          });
          const parsedEpisodes =
            s.episodes.trim() !== '' && Number.isFinite(Number(s.episodes))
              ? Math.max(0, Math.floor(Number(s.episodes)))
              : entryStatus === 'Upcoming'
                ? 0
                : null;
          const resolvedSeasonEpisodes =
            entryStatus === 'Upcoming'
              ? parsedEpisodes
              : cleanParts.length > 0
                ? (resolveSeasonTotalWithParts(parsedEpisodes, cleanParts) ?? parsedEpisodes)
                : parsedEpisodes;
          return {
            ...(s.id !== undefined ? { id: s.id } : {}),
            ...(s.seasonNumber ? { seasonNumber: s.seasonNumber } : {}),
            status: entryStatus,
            type: normalizedType,
            entryType: normalizedType,
            name: s.name.trim() || s.displayTitle.trim() || `Season ${idx + 1}`,
            displayTitle: s.displayTitle.trim() || undefined,
            releaseYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : undefined,
            episodes: resolvedSeasonEpisodes,
            ...(Array.isArray(s.languages) && s.languages.length > 0
              ? { languages: s.languages }
              : {}),
            ...(cleanParts.length > 0 ? { parts: cleanParts } : {}),
          };
        });

      const releasedFromMixed = computeTotalReleasedEpisodesFromMixedEntries(normalizedMixed);
      const hasUpcomingInMixed = normalizedMixed.some(
        (s) =>
          s.status === 'Upcoming' ||
          (Array.isArray(s.parts) && s.parts.some((p) => p.status === 'Upcoming'))
      );
      const hasNestedPartsInMixed = normalizedMixed.some(
        (s) => Array.isArray(s.parts) && s.parts.length > 0
      );
      const numericManualCount = Number(episodesCount);
      const resolvedEpisodesCount =
        episodesCount.trim() === ''
          ? releasedFromMixed > 0
            ? releasedFromMixed
            : null
          : (hasUpcomingInMixed ||
                (hasNestedPartsInMixed &&
                  releasedFromMixed > (Number.isFinite(numericManualCount) ? numericManualCount : 0))) &&
              releasedFromMixed > 0
            ? releasedFromMixed
            : numericManualCount;
      const resolvedEpisodesPerSeason =
        normalizedMixed.length > 0 ? computeEpisodesPerSeasonString(normalizedMixed) : undefined;

      const payload: Record<string, any> = {
        title: title.trim(),
        hindiTitle: alternativeTitles.trim() || undefined,
        slug:
          slug.trim() ||
          title
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, ''),
        cover_image: coverImage.trim() || '/logo.png',
        banner_image: bannerImage.trim() || coverImage.trim() || '/logo.png',
        synopsis: synopsis.trim(),
        type: animeType,
        status: airingStatus,
        airing_status: airingStatus,
        year: releaseYear.trim() ? Number(releaseYear) : new Date().getFullYear(),
        season: seasonName.trim() || null,
        studio: studio.trim() || 'Unknown Studio',
        rating: rating.trim() ? Number(rating) : 8.5,
        genres: genres.length > 0 ? genres.join(', ') : 'Action',
        episodes_count: resolvedEpisodesCount,
        ...(resolvedEpisodesPerSeason ? { episodes_per_season: resolvedEpisodesPerSeason } : {}),
        season_episode_count: seasonEpisodeCount.trim() || undefined,
        broadcast_day:
          airingStatus === 'Airing' || airingStatus === 'Upcoming'
            ? broadcastDay.trim() || null
            : null,
        broadcast_time:
          airingStatus === 'Airing' || airingStatus === 'Upcoming'
            ? broadcastTime.trim() || null
            : null,
        franchise_id: franchiseId.trim() || undefined,
        relation_type: relationType.trim() || undefined,
        sequence_number: sequenceNumber.trim() ? Number(sequenceNumber) : null,
        // Never auto-default Tamil/Hindi/Telugu: use only explicitly selected languages
        languages: selectedLanguages.join(', '),
        platform:
          primaryPlatform.trim() ||
          normalizePlatformString(normalizedPartners.map((p) => p.name)) ||
          '',
        watch_url: watchUrl.trim() || normalizedPartners.find((p) => p.url)?.url || '',
        official_source_url: officialSourceUrl.trim() || '',
        last_verified_at:
          lastVerifiedAt.trim() ||
          (dubVerificationStatus === 'complete' || dubVerificationStatus === 'partial'
            ? new Date().toISOString().slice(0, 10)
            : null),
        streaming_partners: normalizedPartners,
        platforms_data: normalizedPartners,
        mixed_entries: normalizedMixed,
        mixedEntries: normalizedMixed,
        is_published: publishLive ? 1 : 0,
        submissionStatus: publishLive ? 'approved' : 'pending',
        approval_status: publishLive ? 'approved' : 'pending',
      };

      if (isEditing && !forceOverwrite && loadedUpdatedAt) {
        payload.expected_updated_at = loadedUpdatedAt;
      }

      if (isEditing) {
        const targetId = initialAnime.id || initialAnime._id;
        const res = await cloudflareApi.updateAnime(targetId, payload);
        setIsDirty(false);
        onSaved({ ...initialAnime, ...payload, id: targetId, ...(res?.data || {}) }, false);
      } else {
        const res = await cloudflareApi.createAnime(payload as any);
        setIsDirty(false);
        onSaved({ ...payload, id: res.animeId || (res as any).id }, true);
      }
    } catch (err: any) {
      if (err?.status === 409 || err?.conflict) {
        setConflictState({
          message:
            err?.message ||
            'Another admin updated this anime while you were editing. Reload the latest version or force overwrite.',
          currentUpdatedAt: err?.currentUpdatedAt,
          currentRecord: err?.currentRecord,
          pendingPublishLive: publishLive,
        });
      } else {
        setSubmitError(err?.message || 'Failed to save anime entry.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestCancel = () => {
    if (isDirty) {
      setShowExitConfirm(true);
    } else {
      onCancel();
    }
  };

  return (
    <div data-testid="admin-modular-anime-editor" className="space-y-5 text-[var(--text-primary)] pb-12">
      {/* Top Sticky Action Header */}
      <div className="sticky top-16 z-20 rounded-2xl bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--border-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleRequestCancel}
            className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Catalog</span>
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] truncate">
                {isEditing ? `Edit Anime: ${title || `#${initialAnime?.id}`}` : 'New Catalog Entry'}
              </h2>
              {isDirty && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">
                  Unsaved Changes
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-secondary)] truncate">
              Modular Content Operations Editor · Publication status &amp; Indian dub verification are tracked independently.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isEditing && (
            <button
              type="button"
              data-testid="open-anime-revisions-btn"
              onClick={handleOpenRevisions}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Revisions</span>
            </button>
          )}

          <button
            type="button"
            data-testid="open-autofill-metadata-btn"
            onClick={() => {
              setAutoFillQuery(title);
              setIsAutoFillOpen(true);
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-primary)]/40 text-xs font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Auto-Fill Metadata</span>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => handleSave(false)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Draft</span>
          </button>

          <button
            type="button"
            data-testid="editor-publish-btn"
            disabled={isSubmitting}
            onClick={() => handleSave(true)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary,#fff)] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
          >
            {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{isEditing ? 'Save & Publish' : 'Publish Live'}</span>
          </button>
        </div>
      </div>

      {/* 409 Optimistic Concurrency Conflict Resolution Banner */}
      {conflictState && (
        <div
          data-testid="editor-optimistic-conflict-banner"
          className="p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 space-y-3"
        >
          <div className="flex items-start gap-2.5 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-extrabold text-[var(--text-primary)]">
                Edit Conflict Detected (HTTP 409)
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {conflictState.message}
                {conflictState.currentUpdatedAt
                  ? ` Server timestamp: ${new Date(conflictState.currentUpdatedAt).toLocaleString()}.`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {conflictState.currentRecord && (
              <button
                type="button"
                onClick={() => setHydratedSource(conflictState.currentRecord)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Reload Latest Version</span>
              </button>
            )}
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleSave(conflictState.pendingPublishLive, true)}
              className="min-h-[40px] px-3.5 rounded-xl bg-amber-500 text-black text-xs font-extrabold cursor-pointer"
            >
              Force Overwrite Server Record
            </button>
          </div>
        </div>
      )}

      {submitError && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-500 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      {/* 7 Modular Section Tabs with Missing-Field Indicators */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {EDITOR_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const missingCount = tabValidation[tab.id]?.length || 0;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`editor-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition-all inline-flex items-center gap-2 cursor-pointer ${
                isActive
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {missingCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                    isActive
                      ? 'bg-black/25 text-white'
                      : 'bg-amber-500/20 text-amber-500 border border-amber-500/30'
                  }`}
                >
                  {missingCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Two-Column Desktop / Full-Screen Mobile Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 8 Columns: Active Section Form */}
        <div className="lg:col-span-8 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 sm:p-6 space-y-5">
          {activeTab === 'identity' && (
            <div className="space-y-4">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  1. Core Title &amp; Publication Identity
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Official anime titles remain in English/Romaji across all UI languages.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Official Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., Solo Leveling Season 2: Arise from the Shadow"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Alternative / Native / Search Titles
                  </label>
                  <input
                    type="text"
                    value={alternativeTitles}
                    onChange={(e) => {
                      setAlternativeTitles(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., Ore dake Level Up na Ken, 나 혼자만 레벨업"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Deep-Link URL Slug
                  </label>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="auto-generated-from-title"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm font-mono text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    External Reference ID (AniList / MAL)
                  </label>
                  <input
                    type="text"
                    value={externalId}
                    onChange={(e) => {
                      setExternalId(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., anilist:151807 or mal:52299"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm font-mono text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Format / Type
                  </label>
                  <select
                    value={animeType}
                    onChange={(e) => {
                      setAnimeType(e.target.value);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  >
                    <option value="TV Series">TV Series</option>
                    <option value="Movie">Movie</option>
                    <option value="OVA">OVA</option>
                    <option value="ONA">ONA</option>
                    <option value="Special">Special</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Original Broadcast Status (Separate from Dub Status)
                  </label>
                  <select
                    value={airingStatus}
                    onChange={(e) => {
                      setAiringStatus(e.target.value as any);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  >
                    <option value="Airing">Airing (Simulcast / Ongoing)</option>
                    <option value="Completed">Completed</option>
                    <option value="Upcoming">Upcoming</option>
                  </select>
                </div>

                {(airingStatus === 'Upcoming' || airingStatus === 'Airing') && (
                  <div className="sm:col-span-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <label
                        htmlFor="editor-main-airing-start-date"
                        className="block text-xs font-bold text-[var(--text-primary)]"
                      >
                        Airing Start Date (IST)
                      </label>
                      <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                        Auto-flips from Upcoming to Airing on this date in IST and starts episode counting automatically.
                      </p>
                    </div>
                    <input
                      id="editor-main-airing-start-date"
                      type="date"
                      value={mainAiringStartDate}
                      data-testid="editor-main-airing-start-date"
                      onChange={(e) => {
                        setMainAiringStartDate(e.target.value);
                        setIsDirty(true);
                      }}
                      className="sm:w-52 min-h-[42px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] shrink-0"
                    />
                  </div>
                )}
              </div>

              {crossFieldWarnings.filter((w) => w.tab === 'identity').length > 0 && (
                <div
                  data-testid="editor-identity-autochecks"
                  className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Auto-Check Warnings</span>
                  </div>
                  <ul className="space-y-1 text-xs text-amber-200/90">
                    {crossFieldWarnings
                      .filter((w) => w.tab === 'identity')
                      .map((w) => (
                        <li key={w.id}>• {w.message}</li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'artwork' && (
            <div className="space-y-4">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  2. Official Poster &amp; Wide Hero Banner
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  High-resolution official key visuals. Original artwork colors are never altered by themes.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Vertical Poster URL (2:3 Ratio)
                  </label>
                  <input
                    type="url"
                    value={coverImage}
                    onChange={(e) => {
                      setCoverImage(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Wide Hero Banner URL (16:9 Ratio)
                  </label>
                  <input
                    type="url"
                    value={bannerImage}
                    onChange={(e) => {
                      setBannerImage(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="https://s4.anilist.co/file/anilistcdn/media/anime/banner/..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>
          )}

          {activeTab === 'metadata' && (
            <div className="space-y-4">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  3. Synopsis, Studio, Release Year &amp; Franchise Universe
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Canonical English metadata used for discovery filters and Anime Universe watch orders.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-[var(--text-primary)]">
                    English Synopsis
                  </label>
                  <span className="text-[11px] text-[var(--text-secondary)]">{synopsis.length} chars</span>
                </div>
                <textarea
                  rows={5}
                  value={synopsis}
                  onChange={(e) => {
                    setSynopsis(e.target.value);
                    setIsDirty(true);
                  }}
                  placeholder="Write or import the official English synopsis..."
                  className="w-full p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-sm text-[var(--text-primary)] leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Release Year
                  </label>
                  <input
                    type="number"
                    min={1960}
                    max={2035}
                    value={releaseYear}
                    onChange={(e) => {
                      setReleaseYear(e.target.value);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Animation Studio
                  </label>
                  <input
                    type="text"
                    value={studio}
                    onChange={(e) => {
                      setStudio(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., A-1 Pictures, MAPPA, Ufotable"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Catalog Score (1–10)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={1}
                    max={10}
                    value={rating}
                    onChange={(e) => {
                      setRating(e.target.value);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--text-primary)] mb-2">
                  Genres
                </label>
                <div className="flex flex-wrap gap-2">
                  {GENRE_PRESETS.map((g) => {
                    const active = genres.includes(g);
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => handleToggleGenre(g)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Franchise Universe ID
                  </label>
                  <input
                    type="text"
                    value={franchiseId}
                    onChange={(e) => {
                      setFranchiseId(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., demon-slayer"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm font-mono text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Relation Type
                  </label>
                  <input
                    type="text"
                    value={relationType}
                    onChange={(e) => {
                      setRelationType(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="Season 1 / Sequel / Movie"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Watch Sequence #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={sequenceNumber}
                    onChange={(e) => {
                      setSequenceNumber(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="1"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {onOpenFranchiseBuilder && (
                <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Manage multi-season watch orders in the Franchise &amp; Watch Order Builder:
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="editor-open-franchise-builder-btn"
                      onClick={() =>
                        onOpenFranchiseBuilder(
                          franchiseId.trim() ||
                            slug.trim() ||
                            title
                              .trim()
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '-')
                              .replace(/^-|-$/g, '')
                        )
                      }
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Open in Franchise &amp; Watch Order Builder</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'dubs' && (
            <div className="space-y-5">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  4. Indian Regional Dub Intelligence &amp; Official OTT Partners
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Never auto-select languages without verification. New entries start empty (Unverified) until explicitly chosen.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Dub Verification Status
                  </label>
                  <select
                    value={dubVerificationStatus}
                    onChange={(e) => {
                      setDubVerificationStatus(e.target.value as any);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  >
                    <option value="unverified">Unverified / Listed</option>
                    <option value="complete">Complete Dub (Season/Episodes Verified)</option>
                    <option value="partial">Partial Dub (Simulcast / Ongoing Dub)</option>
                    <option value="announced">Announced (Official OTT Announcement)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Last Verified Date
                  </label>
                  <input
                    type="date"
                    value={lastVerifiedAt}
                    onChange={(e) => {
                      setLastVerifiedAt(e.target.value);
                      setIsDirty(true);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-bold text-[var(--text-primary)]">
                    Confirmed Indian Audio Languages ({selectedLanguages.length} selected)
                  </label>
                  {selectedLanguages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedLanguages([]);
                        setDubVerificationStatus('unverified');
                        setIsDirty(true);
                      }}
                      className="text-xs font-bold text-red-500 hover:underline cursor-pointer"
                    >
                      Clear All
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {OFFICIAL_INDIAN_LANGUAGES.map((lang) => {
                    const active = selectedLanguages.includes(lang);
                    return (
                      <button
                        key={lang}
                        type="button"
                        data-testid={`editor-dub-lang-${lang.toLowerCase()}`}
                        onClick={() => handleToggleLanguage(lang)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-500 border-emerald-500/40'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {active ? `✓ ${lang}` : lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Primary Indian OTT Platform / TV Channel
                  </label>
                  <input
                    type="text"
                    list="ott-platform-presets"
                    value={primaryPlatform}
                    onChange={(e) => {
                      setPrimaryPlatform(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., Crunchyroll, Netflix, Cartoon Network India"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                  <datalist id="ott-platform-presets">
                    {OTT_PRESETS.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-[var(--text-primary)]">
                      Primary Watch / Stream URL
                    </label>
                    {isPrimaryTvBroadcast && (
                      <span
                        data-testid="editor-tv-url-optional-badge"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-secondary)]"
                      >
                        <Tv className="w-3 h-3" />
                        Optional for TV Broadcast
                      </span>
                    )}
                  </div>
                  <input
                    type="url"
                    value={watchUrl}
                    onChange={(e) => {
                      setWatchUrl(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder={
                      isPrimaryTvBroadcast
                        ? 'Optional — leave blank for Indian TV broadcast channels'
                        : 'https://www.crunchyroll.com/series/...'
                    }
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                  {isPrimaryTvBroadcast && !watchUrl.trim() && (
                    <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                      TV broadcast channel detected — no external stream URL required.
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Official Verification Source URL
                  </label>
                  <input
                    type="url"
                    value={officialSourceUrl}
                    onChange={(e) => {
                      setOfficialSourceUrl(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="Official OTT show page or announcement URL"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {/* Per-Platform Streaming Partners / TV Channels List */}
              <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                    Platform / TV Channel Dub Breakdown ({partners.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setPartners((prev) => [
                        ...prev,
                        {
                          name: '',
                          url: '',
                          label: '',
                          languages: [],
                          episodeCount: '',
                          isTvBroadcast: false,
                          status: '',
                          broadcastDay: '',
                          broadcastTime: '',
                          note: '',
                          seasonLabel: '',
                          airingStartDate: '',
                          startEpisode: '',
                          currentEpisode: '',
                          episodeOffset: '',
                          episodesPerAir: '',
                        },
                      ]);
                      setIsDirty(true);
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add OTT / TV Channel</span>
                  </button>
                </div>

                {partners.map((partner, idx) => {
                  const isPartnerTv = Boolean(
                    partner.isTvBroadcast || isTvBroadcastPlatformName(partner.name)
                  );
                  return (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                        <input
                          type="text"
                          list="ott-platform-presets"
                          value={partner.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPartners((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      name: val,
                                      isTvBroadcast: isTvBroadcastPlatformName(val)
                                        ? true
                                        : item.isTvBroadcast,
                                    }
                                  : item
                              )
                            );
                            setIsDirty(true);
                          }}
                          placeholder="Platform or TV Channel (e.g., Cartoon Network India)"
                          className="sm:col-span-4 min-h-[40px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                        />
                        <input
                          type="url"
                          value={partner.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPartners((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, url: val } : item))
                            );
                            setIsDirty(true);
                          }}
                          placeholder={
                            isPartnerTv
                              ? 'Optional for TV Broadcast (leave blank)'
                              : 'https://...'
                          }
                          className="sm:col-span-5 min-h-[40px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                        />
                        <input
                          type="number"
                          min={0}
                          value={partner.episodeCount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPartners((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, episodeCount: val } : item))
                            );
                            setIsDirty(true);
                          }}
                          placeholder="Dubbed Eps"
                          className="sm:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setPartners((prev) => prev.filter((_, i) => i !== idx));
                            setIsDirty(true);
                          }}
                          className="sm:col-span-1 min-h-[40px] rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-500 flex items-center justify-center cursor-pointer"
                          aria-label="Remove OTT partner"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Collapsible Schedule & Status Details Toggle (collapsed by default) */}
                      {(() => {
                        const isDetailsExpanded = Boolean(expandedPartnerDetails[idx]);
                        const summaryParts: string[] = [];
                        if (partner.status) summaryParts.push(partner.status);
                        if (partner.airingStartDate?.trim()) {
                          const shortDt = formatShortMonthDay(partner.airingStartDate.trim());
                          if (shortDt) summaryParts.push(`Starts ${shortDt}`);
                        }
                        if (partner.broadcastDay) summaryParts.push(partner.broadcastDay);
                        if (partner.startEpisode?.trim()) {
                          summaryParts.push(`From EP ${partner.startEpisode.trim()}`);
                        }
                        if (summaryParts.length === 0 && partner.label?.trim()) {
                          summaryParts.push(partner.label.trim());
                        }
                        const summaryText = summaryParts.join(' • ');
                        const isAiringPill = partner.status === 'Airing';
                        const isUpcomingPill = partner.status === 'Upcoming';

                        return (
                          <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]/70">
                            <button
                              type="button"
                              data-testid={`partner-details-toggle-${idx}`}
                              aria-expanded={isDetailsExpanded}
                              onClick={() =>
                                setExpandedPartnerDetails((prev) => ({
                                  ...prev,
                                  [idx]: !prev[idx],
                                }))
                              }
                              className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--bg-surface)]/80 hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                <span className="text-xs font-bold text-[var(--text-secondary)]">
                                  Schedule &amp; Status Details
                                </span>
                                {!isDetailsExpanded && summaryText && (
                                  <span
                                    data-testid={`partner-details-summary-${idx}`}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold truncate max-w-[240px] ${
                                      isAiringPill
                                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                        : isUpcomingPill
                                          ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                          : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border border-[var(--accent-primary)]/25'
                                    }`}
                                  >
                                    {isAiringPill && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                                    )}
                                    {isUpcomingPill && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                                    )}
                                    <span className="truncate">{summaryText}</span>
                                  </span>
                                )}
                              </div>
                              {isDetailsExpanded ? (
                                <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                              )}
                            </button>

                            {isDetailsExpanded && (
                              <div
                                data-testid={`partner-details-panel-${idx}`}
                                className="space-y-2.5 p-2.5 rounded-lg bg-[var(--bg-surface)]/40 border border-[var(--border-subtle)]/70"
                              >
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                                  <input
                                    type="text"
                                    value={partner.label || ''}
                                    maxLength={80}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPartners((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, label: val } : item))
                                      );
                                      setIsDirty(true);
                                    }}
                                    placeholder="Optional label (e.g. S1, Tamil Playlist)"
                                    aria-label={`Optional label for platform row ${idx + 1}`}
                                    className="sm:col-span-6 min-h-[36px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                  />
                                  <label className="sm:col-span-6 inline-flex items-center gap-2 text-[11px] font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={isPartnerTv}
                                      onChange={(e) => {
                                        const checked = e.target.checked;
                                        setPartners((prev) =>
                                          prev.map((item, i) =>
                                            i === idx ? { ...item, isTvBroadcast: checked } : item
                                          )
                                        );
                                        setIsDirty(true);
                                      }}
                                      className="rounded border-[var(--border-subtle)] accent-[var(--accent-primary)]"
                                    />
                                    <Tv className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                    <span>TV Broadcast (Watch URL optional)</span>
                                  </label>
                                </div>

                                {/* Platform-Specific Airing Status, Schedule, Start Episode & Note */}
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                  <select
                                    value={partner.status || ''}
                                    data-testid={`partner-status-select-${idx}`}
                                    aria-label={`Platform airing status for row ${idx + 1}`}
                                    onChange={(e) => {
                                      const val = e.target.value as '' | 'Upcoming' | 'Airing' | 'Completed' | 'Partial';
                                      setPartners((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, status: val } : item))
                                      );
                                      setIsDirty(true);
                                    }}
                                    className="sm:col-span-3 min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] cursor-pointer"
                                  >
                                    <option value="">Status: Default (Anime)</option>
                                    <option value="Upcoming">Status: Upcoming</option>
                                    <option value="Airing">Status: Airing</option>
                                    <option value="Completed">Status: Completed</option>
                                    <option value="Partial">Status: Partial</option>
                                  </select>
                                  <select
                                    value={partner.broadcastDay || ''}
                                    data-testid={`partner-broadcast-day-${idx}`}
                                    aria-label={`Broadcast day for platform row ${idx + 1}`}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPartners((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, broadcastDay: val } : item))
                                      );
                                      setIsDirty(true);
                                    }}
                                    className="sm:col-span-3 min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] cursor-pointer"
                                  >
                                    <option value="">Broadcast Day (Optional)</option>
                                    {PLATFORM_BROADCAST_DAY_OPTIONS.map((d) => (
                                      <option key={d.value} value={d.value}>
                                        {d.label}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="text"
                                    value={partner.broadcastTime || ''}
                                    maxLength={40}
                                    data-testid={`partner-broadcast-time-${idx}`}
                                    aria-label={`Broadcast time for platform row ${idx + 1}`}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPartners((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, broadcastTime: val } : item))
                                      );
                                      setIsDirty(true);
                                    }}
                                    placeholder="Time (e.g. 05:30 PM IST)"
                                    className="sm:col-span-3 min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={5000}
                                    value={partner.startEpisode || ''}
                                    data-testid={`partner-start-ep-${idx}`}
                                    aria-label={`Starting episode number for platform row ${idx + 1}`}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setPartners((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, startEpisode: val } : item))
                                      );
                                      setIsDirty(true);
                                    }}
                                    placeholder="Start from Ep # (e.g. 13, 391)"
                                    className="sm:col-span-3 min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                  />
                                </div>

                                <input
                                  type="text"
                                  value={partner.note || ''}
                                  maxLength={160}
                                  data-testid={`partner-note-${idx}`}
                                  aria-label={`Platform airing note for row ${idx + 1}`}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setPartners((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, note: val } : item))
                                    );
                                    setIsDirty(true);
                                  }}
                                  placeholder="Note (e.g. Hindi only; S3 airing)"
                                  className="w-full min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                />

                                {/* Schedule Episode Tracking (Upcoming & Airing Platforms) */}
                                {(partner.status === 'Upcoming' ||
                                  partner.status === 'Airing' ||
                                  (!partner.status &&
                                    (airingStatus === 'Upcoming' || airingStatus === 'Airing')) ||
                                  Boolean(
                                    partner.seasonLabel ||
                                      partner.airingStartDate ||
                                      partner.currentEpisode ||
                                      partner.episodeOffset ||
                                      partner.episodesPerAir
                                  )) && (
                                  <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end pt-1.5 border-t border-[var(--border-subtle)]/50">
                                    <label className="col-span-1 sm:col-span-2 flex flex-col gap-1">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        Season Label
                                      </span>
                                      <input
                                        type="text"
                                        value={partner.seasonLabel || ''}
                                        maxLength={24}
                                        data-testid={`partner-season-label-${idx}`}
                                        aria-label={`Season label for platform row ${idx + 1}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPartners((prev) =>
                                            prev.map((item, i) =>
                                              i === idx ? { ...item, seasonLabel: val } : item
                                            )
                                          );
                                          setIsDirty(true);
                                        }}
                                        placeholder="e.g. S3"
                                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                      />
                                    </label>
                                    <label className="col-span-1 sm:col-span-3 flex flex-col gap-1">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        Start Date
                                      </span>
                                      <input
                                        type="date"
                                        value={partner.airingStartDate || ''}
                                        data-testid={`partner-start-date-${idx}`}
                                        aria-label={`Airing start date for platform row ${idx + 1}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPartners((prev) =>
                                            prev.map((item, i) =>
                                              i === idx ? { ...item, airingStartDate: val } : item
                                            )
                                          );
                                          setIsDirty(true);
                                        }}
                                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                                      />
                                    </label>
                                    <label className="col-span-1 sm:col-span-2 flex flex-col gap-1">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        EPS / AIRING
                                      </span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={24}
                                        value={partner.episodesPerAir || ''}
                                        data-testid={`partner-eps-per-air-${idx}`}
                                        aria-label={`Episodes per airing for platform row ${idx + 1}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPartners((prev) =>
                                            prev.map((item, i) =>
                                              i === idx ? { ...item, episodesPerAir: val } : item
                                            )
                                          );
                                          setIsDirty(true);
                                        }}
                                        placeholder="1"
                                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                      />
                                    </label>
                                    <label className="col-span-1 sm:col-span-3 flex flex-col gap-1">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        Current Ep #
                                      </span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={5000}
                                        value={partner.currentEpisode || ''}
                                        data-testid={`partner-current-ep-${idx}`}
                                        aria-label={`Current episode override for platform row ${idx + 1}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPartners((prev) =>
                                            prev.map((item, i) =>
                                              i === idx ? { ...item, currentEpisode: val } : item
                                            )
                                          );
                                          setIsDirty(true);
                                        }}
                                        placeholder="Auto / Override"
                                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                      />
                                    </label>
                                    <label className="col-span-1 sm:col-span-2 flex flex-col gap-1">
                                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                        Delay Offset
                                      </span>
                                      <input
                                        type="number"
                                        min={-500}
                                        max={500}
                                        value={partner.episodeOffset || ''}
                                        data-testid={`partner-ep-offset-${idx}`}
                                        aria-label={`Episode hiatus delay offset for platform row ${idx + 1}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPartners((prev) =>
                                            prev.map((item, i) =>
                                              i === idx ? { ...item, episodeOffset: val } : item
                                            )
                                          );
                                          setIsDirty(true);
                                        }}
                                        placeholder="0"
                                        className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                                      />
                                    </label>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]/70">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mr-1">
                          Dubs on this link:
                        </span>
                        {OFFICIAL_INDIAN_LANGUAGES.slice(0, 6).map((lang) => {
                          const checked = Array.isArray(partner.languages) && partner.languages.includes(lang);
                          return (
                            <button
                              key={`${idx}-${lang}`}
                              type="button"
                              onClick={() => {
                                setPartners((prev) =>
                                  prev.map((item, i) => {
                                    if (i !== idx) return item;
                                    const langs = Array.isArray(item.languages) ? item.languages : [];
                                    return {
                                      ...item,
                                      languages: langs.includes(lang)
                                        ? langs.filter((l) => l !== lang)
                                        : [...langs, lang],
                                    };
                                  })
                                );
                                setIsDirty(true);
                              }}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                                checked
                                  ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {lang}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {crossFieldWarnings.filter((w) => w.tab === 'dubs').length > 0 && (
                <div
                  data-testid="editor-dubs-autochecks"
                  className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-1.5"
                >
                  <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Platform &amp; URL Auto-Check Warnings</span>
                  </div>
                  <ul className="space-y-1 text-xs text-amber-200/90">
                    {crossFieldWarnings
                      .filter((w) => w.tab === 'dubs')
                      .map((w) => (
                        <li key={w.id}>• {w.message}</li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {activeTab === 'seasons' && (
            <div className="space-y-5">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  5. Seasons, Episode Counts &amp; Simulcast Schedule
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Configure total episodes, season breakdown, and weekly IST broadcast schedule.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Total Original Episodes
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={episodesCount}
                    onChange={(e) => {
                      setEpisodesCount(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., 12 or 24"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Release Season Label
                  </label>
                  <input
                    type="text"
                    value={seasonName}
                    onChange={(e) => {
                      setSeasonName(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., Winter 2025"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                    Season &amp; Episode Summary
                  </label>
                  <input
                    type="text"
                    value={seasonEpisodeCount}
                    onChange={(e) => {
                      setSeasonEpisodeCount(e.target.value);
                      setIsDirty(true);
                    }}
                    placeholder="e.g., S1: 12 Eps | S2: 13 Eps"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {(airingStatus === 'Airing' || airingStatus === 'Upcoming') && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div>
                    <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                      Weekly Broadcast Day (IST)
                    </label>
                    <select
                      value={broadcastDay}
                      onChange={(e) => {
                        setBroadcastDay(e.target.value);
                        setIsDirty(true);
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                    >
                      <option value="">Select Day...</option>
                      <option value="Daily">Daily</option>
                      <option value="Mon-Fri">Mon–Fri (Weekdays)</option>
                      <option value="Sat-Sun">Sat–Sun (Weekends)</option>
                      <option value="Monday">Monday</option>
                      <option value="Tuesday">Tuesday</option>
                      <option value="Wednesday">Wednesday</option>
                      <option value="Thursday">Thursday</option>
                      <option value="Friday">Friday</option>
                      <option value="Saturday">Saturday</option>
                      <option value="Sunday">Sunday</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                      Broadcast Time (IST)
                    </label>
                    <input
                      type="text"
                      value={broadcastTime}
                      onChange={(e) => {
                        setBroadcastTime(e.target.value);
                        setIsDirty(true);
                      }}
                      placeholder="e.g., 9:30 PM IST"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[var(--text-primary)] mb-1.5">
                      Airing Start Date (IST)
                    </label>
                    <input
                      type="date"
                      value={mainAiringStartDate}
                      onChange={(e) => {
                        setMainAiringStartDate(e.target.value);
                        setIsDirty(true);
                      }}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}

              {/* Structured Season, Arc & Side Story Entries */}
              <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                      Structured Seasons, Arcs &amp; Side Stories ({seasonEntries.length})
                    </h4>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      Optional custom arc title (e.g., &ldquo;Unwavering Resolve Arc&rdquo;), entry type, and release year.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="editor-add-season-entry-btn"
                    onClick={() => {
                      setSeasonEntries((prev) => [
                        ...prev,
                        {
                          type: 'TV Season',
                          status: 'Completed',
                          name: `Season ${prev.length + 1}`,
                          displayTitle: '',
                          releaseYear: '',
                          episodes: '',
                          parts: [],
                        },
                      ]);
                      setIsDirty(true);
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Entry</span>
                  </button>
                </div>

                {seasonEntries.map((entry, idx) => {
                  const entryStatus = normalizeEditableSeasonStatus(entry.status, {
                    name: entry.name,
                    displayTitle: entry.displayTitle,
                    episodes: entry.episodes,
                  });
                  return (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                      <select
                        aria-label={`Entry ${idx + 1} type`}
                        value={normalizeSeasonEntryType(entry.type)}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, type: val } : s))
                          );
                          setIsDirty(true);
                        }}
                        className="sm:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                      >
                        {SEASON_ENTRY_TYPE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        aria-label={`Entry ${idx + 1} custom display title or arc name`}
                        value={entry.displayTitle}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, displayTitle: val } : s))
                          );
                          setIsDirty(true);
                        }}
                        placeholder="Custom Display Title / Arc Name (optional)"
                        className="sm:col-span-3 min-h-[40px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        min={1960}
                        max={2035}
                        aria-label={`Entry ${idx + 1} release year`}
                        value={entry.releaseYear}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, releaseYear: val } : s))
                          );
                          setIsDirty(true);
                        }}
                        placeholder="Year"
                        className="sm:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                      />
                      <input
                        type="number"
                        min={0}
                        aria-label={`Entry ${idx + 1} episodes`}
                        value={entry.episodes}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, episodes: val } : s))
                          );
                          setIsDirty(true);
                        }}
                        placeholder={entryStatus === 'Upcoming' ? 'TBA (0)' : 'Episodes'}
                        className="sm:col-span-2 min-h-[40px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                      />
                      <select
                        aria-label={`Entry ${idx + 1} status`}
                        data-testid={`editor-entry-status-${idx}`}
                        value={entryStatus}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, status: val } : s))
                          );
                          setIsDirty(true);
                        }}
                        className={`sm:col-span-2 min-h-[40px] px-2.5 rounded-lg border text-xs font-bold cursor-pointer outline-none ${
                          entryStatus === 'Upcoming'
                            ? 'bg-amber-500/15 border-amber-500/45 text-amber-700 dark:text-amber-300'
                            : entryStatus === 'Airing'
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)]'
                        }`}
                      >
                        {EDITABLE_SEASON_STATUS_OPTIONS.map((statusOpt) => (
                          <option key={statusOpt} value={statusOpt}>
                            {statusOpt}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          setSeasonEntries((prev) => prev.filter((_, i) => i !== idx));
                          setIsDirty(true);
                        }}
                        aria-label={`Remove season entry ${idx + 1}`}
                        className="sm:col-span-1 min-h-[40px] rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-500 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {entryStatus === 'Upcoming' && (
                      <div
                        data-testid={`editor-entry-upcoming-hint-${idx}`}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2"
                      >
                        <span>Upcoming season · Episodes optional (TBA)</span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-extrabold uppercase tracking-wide">
                          TBA
                        </span>
                      </div>
                    )}

                    {normalizeSeasonEntryType(entry.type) === 'TV Season' && (
                      <SeasonPartsEditorSection
                        seasonIndex={idx}
                        parts={entry.parts || []}
                        defaultLanguages={entry.languages && entry.languages.length > 0 ? entry.languages : selectedLanguages}
                        onChange={(nextParts) => {
                          setSeasonEntries((prev) =>
                            prev.map((s, i) => {
                              if (i !== idx) return s;
                              const sStatus = normalizeEditableSeasonStatus(s.status, {
                                name: s.name,
                                displayTitle: s.displayTitle,
                                episodes: s.episodes,
                              });
                              if (sStatus === 'Upcoming') {
                                return { ...s, parts: nextParts };
                              }
                              const serializedParts = serializeSeasonPartDrafts(nextParts);
                              const curEp = Number(s.episodes);
                              const syncedTotal = resolveSeasonTotalWithParts(
                                Number.isFinite(curEp) && curEp > 0 ? curEp : null,
                                serializedParts
                              );
                              return {
                                ...s,
                                parts: nextParts,
                                ...(syncedTotal !== null && syncedTotal > 0
                                  ? { episodes: String(syncedTotal) }
                                  : {}),
                              };
                            })
                          );
                          setIsDirty(true);
                        }}
                      />
                    )}
                  </div>
                  );
                })}

                {crossFieldWarnings.filter((w) => w.tab === 'seasons').length > 0 && (
                  <div
                    data-testid="editor-seasons-autochecks"
                    className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-1.5"
                  >
                    <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Duplicate Entry Auto-Check Warning</span>
                    </div>
                    <ul className="space-y-1 text-xs text-amber-200/90">
                      {crossFieldWarnings
                        .filter((w) => w.tab === 'seasons')
                        .map((w) => (
                          <li key={w.id}>• {w.message}</li>
                        ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'translations' && (
            <div className="space-y-4">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  6. Regional Synopsis Translations (`ta`, `hi`, `te`, `ml`, `kn`, `bn`)
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Localized synopses are stored in `anime_synopsis_translations` and `anime_translations` so the canonical English synopsis is never overwritten. Manual edits save with `source = 'manual'` and always take priority over auto-translations.
                </p>
              </div>

              {isEditing && (initialAnime?.id || initialAnime?._id) ? (
                <div className="space-y-4">
                  {/* Inline Localized Synopsis Editor (`source = 'manual'`) */}
                  <div
                    data-testid="admin-inline-localized-synopsis-editor"
                    className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-[var(--text-primary)]">
                          Direct Localized Synopsis Editor
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                          Select a language to view or manually override its localized synopsis (`source = 'manual'`).
                        </p>
                      </div>

                      {localizedSynopsesMap[activeSynopsisLang] ? (
                        <span
                          data-testid="admin-localized-synopsis-source-badge"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                            localizedSynopsesMap[activeSynopsisLang].source === 'manual'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                              : 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30'
                          }`}
                        >
                          {localizedSynopsesMap[activeSynopsisLang].source === 'manual'
                            ? "Manual Override (source = 'manual')"
                            : "Auto-Translated Cache (source = 'auto')"}
                        </span>
                      ) : (
                        <span
                          data-testid="admin-localized-synopsis-source-badge"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-subtle)]"
                        >
                          {loadingLocalizedSynopses ? 'Loading…' : 'Not yet cached in D1'}
                        </span>
                      )}
                    </div>

                    {/* Regional language pill selector */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        { code: 'ta', label: 'Tamil (தமிழ்)' },
                        { code: 'hi', label: 'Hindi (हिन्दी)' },
                        { code: 'te', label: 'Telugu (తెలుగు)' },
                        { code: 'ml', label: 'Malayalam (മലയാളം)' },
                        { code: 'kn', label: 'Kannada (ಕನ್ನಡ)' },
                        { code: 'bn', label: 'Bengali (বাংলা)' },
                      ].map((loc) => {
                        const isSelected = activeSynopsisLang === loc.code;
                        const entry = localizedSynopsesMap[loc.code];
                        return (
                          <button
                            key={loc.code}
                            type="button"
                            data-testid={`admin-synopsis-lang-${loc.code}`}
                            onClick={() => setActiveSynopsisLang(loc.code)}
                            className={`min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] border-[var(--accent-primary)]'
                                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
                            }`}
                          >
                            <span>{loc.label}</span>
                            {entry && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                                  isSelected
                                    ? 'bg-black/20 text-white'
                                    : entry.source === 'manual'
                                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                                      : 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                                }`}
                              >
                                {entry.source}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Canonical English reference */}
                    <div className="p-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        English Synopsis Reference (Read-Only)
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {synopsis || initialAnime?.synopsis || 'No English synopsis entered yet.'}
                      </p>
                    </div>

                    {/* Editable localized synopsis textarea */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="admin-localized-synopsis-textarea"
                          className="text-xs font-bold text-[var(--text-primary)]"
                        >
                          Localized Synopsis ({activeSynopsisLang.toUpperCase()})
                        </label>
                        <button
                          type="button"
                          data-testid="admin-auto-translate-synopsis-btn"
                          disabled={autoTranslatingPreview}
                          onClick={handleAutoTranslateSynopsisPreview}
                          className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>
                            {autoTranslatingPreview ? 'Translating…' : 'Fetch / Auto-Translate Preview'}
                          </span>
                        </button>
                      </div>
                      <textarea
                        id="admin-localized-synopsis-textarea"
                        data-testid="admin-localized-synopsis-textarea"
                        rows={4}
                        value={localizedSynopsisDraft}
                        onChange={(e) => setLocalizedSynopsisDraft(e.target.value)}
                        placeholder={`Enter or edit the ${activeSynopsisLang.toUpperCase()} synopsis here...`}
                        className="w-full rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                      />
                    </div>

                    {localizedSynopsisNotice && (
                      <div
                        data-testid="admin-localized-synopsis-notice"
                        className="px-3 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)]"
                      >
                        {localizedSynopsisNotice}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        data-testid="admin-save-manual-synopsis-btn"
                        disabled={savingLocalizedSynopsis || !localizedSynopsisDraft.trim()}
                        onClick={handleSaveManualSynopsis}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary,#fff)] text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {savingLocalizedSynopsis
                            ? 'Saving Manual Synopsis…'
                            : `Save Manual Synopsis (${activeSynopsisLang.toUpperCase()})`}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                  Save or publish this anime entry first to edit localized synopses.
                </div>
              )}
            </div>
          )}

          {activeTab === 'publish' && (
            <div className="space-y-5">
              <div className="border-b border-[var(--border-subtle)] pb-3">
                <h3 className="text-sm font-extrabold text-[var(--text-primary)]">
                  7. Pre-Publish Quality Checklist
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Verify completeness before publishing to the live AniDub India catalog.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {EDITOR_TABS.filter((t) => t.id !== 'publish').map((tab) => {
                  const issues = tabValidation[tab.id] || [];
                  const passed = issues.length === 0;
                  return (
                    <div
                      key={tab.id}
                      className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 ${
                        passed
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-amber-500/10 border-amber-500/30'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[var(--text-primary)] flex items-center gap-1.5">
                          {passed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                          )}
                          <span>{tab.label}</span>
                        </div>
                        {issues.length > 0 ? (
                          <ul className="mt-1.5 space-y-0.5 text-[11px] text-amber-500 font-semibold">
                            {issues.map((iss, i) => (
                              <li key={i}>• {iss}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                            All required fields verified
                          </p>
                        )}
                      </div>
                      {!passed && (
                        <button
                          type="button"
                          onClick={() => setActiveTab(tab.id)}
                          className="text-[11px] font-bold text-[var(--accent-primary)] hover:underline shrink-0 cursor-pointer"
                        >
                          Fix
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleSave(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>Save as Unpublished Draft</span>
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleSave(true)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[var(--accent-primary)] hover:opacity-95 text-[var(--accent-on-primary,#fff)] text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer shadow-sm"
                >
                  {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{isEditing ? 'Update & Publish Live' : 'Publish to Live Catalog'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right 4 Columns: Live Public Card & Detail Preview */}
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                Live Public Card Preview
              </span>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                {airingStatus}
              </span>
            </div>

            {/* Banner + Poster Preview */}
            <div className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              <div className="h-28 w-full bg-[var(--bg-primary)] relative overflow-hidden">
                {bannerImage || coverImage ? (
                  <img
                    src={bannerImage || coverImage}
                    alt={title || 'Preview banner'}
                    className="w-full h-full object-cover opacity-80"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[var(--text-secondary)]">
                    No Banner Set
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
              </div>

              <div className="p-3.5 -mt-10 relative flex items-end gap-3">
                <div className="w-16 h-24 rounded-lg overflow-hidden border-2 border-[var(--bg-surface)] bg-[var(--bg-primary)] shrink-0 shadow-md">
                  {coverImage ? (
                    <img
                      src={coverImage}
                      alt={title || 'Poster preview'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[10px] text-[var(--text-secondary)] text-center p-1">
                      No Poster
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1 pb-0.5">
                  <div className="text-sm font-extrabold text-[var(--text-primary)] truncate">
                    {title || 'Untitled Anime Entry'}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] truncate">
                    {animeType} · {releaseYear || 'Year N/A'} ·{' '}
                    {episodesCount ? `${episodesCount} Eps` : 'Eps Unverified'}
                  </div>
                </div>
              </div>

              <div className="px-3.5 pb-3.5 space-y-2.5">
                {/* Dub Status Preview Badge */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase border ${
                      dubVerificationStatus === 'complete'
                        ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                        : dubVerificationStatus === 'partial'
                          ? 'bg-sky-500/15 text-sky-500 border-sky-500/30'
                          : dubVerificationStatus === 'announced'
                            ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    Dub: {dubVerificationStatus}
                  </span>
                  {primaryPlatform && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-primary)]/30">
                      {primaryPlatform}
                    </span>
                  )}
                </div>

                {/* Selected Indian Languages */}
                {selectedLanguages.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {selectedLanguages.map((lang) => (
                      <span
                        key={lang}
                        className="px-2 py-0.5 rounded text-[10px] font-bold bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                      >
                        {lang}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-[var(--text-secondary)] italic">
                    No Indian dub languages selected (Unverified)
                  </div>
                )}

                <p className="text-xs text-[var(--text-secondary)] line-clamp-3 leading-relaxed">
                  {synopsis || 'English synopsis preview will appear here...'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 1-Click Auto-Fill Metadata Drawer / Modal with Field-Level Diff Preview */}
      {isAutoFillOpen && (
        <div
          data-testid="autofill-metadata-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="w-full max-w-3xl rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden my-8">
            <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-[var(--text-primary)] truncate">
                    1-Click Metadata Auto-Fill (AniList / Jikan)
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] truncate">
                    Imports canonical artwork, synopsis, studio &amp; episode count. Never overwrites Indian dub or OTT fields.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAutoFillOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Search Bar & Provider Switch */}
              <form onSubmit={handleRunMetadataSearch} className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={autoFillQuery}
                    onChange={(e) => setAutoFillQuery(e.target.value)}
                    placeholder="Search anime title (e.g., Dandadan, Demon Slayer)..."
                    className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                  />
                </div>
                <select
                  value={autoFillProvider}
                  onChange={(e) => setAutoFillProvider(e.target.value as 'anilist' | 'jikan')}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
                >
                  <option value="anilist">AniList GraphQL</option>
                  <option value="jikan">Jikan (MyAnimeList)</option>
                </select>
                <button
                  type="submit"
                  disabled={isSearchingMeta}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSearchingMeta ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Search</span>
                </button>
              </form>

              {metaSearchError && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs font-semibold text-amber-500">
                  {metaSearchError}
                </div>
              )}

              {/* Candidate List OR Field-Level Diff Preview */}
              {!selectedCandidate ? (
                <div className="space-y-2.5">
                  {metaCandidates.map((cand) => (
                    <div
                      key={`${cand.provider}-${cand.externalId}`}
                      className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {cand.posterUrl ? (
                          <img
                            src={cand.posterUrl}
                            alt={cand.title}
                            className="w-11 h-16 rounded-lg object-cover shrink-0 border border-[var(--border-subtle)]"
                          />
                        ) : (
                          <div className="w-11 h-16 rounded-lg bg-[var(--bg-surface)] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {cand.title}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)] truncate">
                            {cand.format} · {cand.year || 'N/A'} ·{' '}
                            {cand.episodes !== null ? `${cand.episodes} Eps` : 'Eps Unknown'} ·{' '}
                            {cand.studio || 'Studio N/A'}
                          </div>
                          <div className="text-[10px] font-mono text-[var(--text-secondary)] mt-0.5">
                            {cand.provider.toUpperCase()} ID #{cand.externalId}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectCandidate(cand)}
                        className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 border border-[var(--accent-primary)]/30 text-xs font-bold text-[var(--accent-primary)] shrink-0 cursor-pointer"
                      >
                        Review Diff
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                        Field-Level Diff Preview
                      </div>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {selectedCandidate.title} ({selectedCandidate.provider.toUpperCase()} #{selectedCandidate.externalId})
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCandidate(null)}
                      className="text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      ← Back to Results
                    </button>
                  </div>

                  {fieldDiffs.length === 0 ? (
                    <div className="p-4 rounded-xl bg-[var(--bg-elevated)] text-xs text-[var(--text-secondary)]">
                      All eligible metadata fields already match this candidate.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {fieldDiffs.map((diff) => (
                        <label
                          key={diff.field}
                          className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-start gap-3 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={diff.defaultSelected}
                            onChange={() => handleToggleDiffField(diff.field)}
                            className="mt-1 w-4 h-4 accent-[var(--accent-primary)]"
                          />
                          <div className="min-w-0 flex-1 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-extrabold text-[var(--text-primary)]">{diff.label}</span>
                              {diff.hasCurrentValue && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-500">
                                  Existing Value Protected by Default
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                              <div className="p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                                <div className="text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                                  Current Value
                                </div>
                                <div className="text-[11px] text-[var(--text-primary)] break-words line-clamp-2 mt-0.5">
                                  {diff.currentValue || '(Empty)'}
                                </div>
                              </div>
                              <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                                <div className="text-[10px] font-bold uppercase text-emerald-500">
                                  Fetched Value
                                </div>
                                <div className="text-[11px] text-[var(--text-primary)] break-words line-clamp-2 mt-0.5">
                                  {diff.fetchedValue}
                                </div>
                              </div>
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                    <button
                      type="button"
                      onClick={() => setSelectedCandidate(null)}
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-secondary)] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleApplySelectedDiffs}
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-on-primary,#fff)] text-xs font-extrabold cursor-pointer"
                    >
                      Apply Selected Fields ({fieldDiffs.filter((d) => d.defaultSelected).length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Revision History Slide-Over Drawer */}
      {isRevisionsOpen && isEditing && (
        <div
          data-testid="anime-revisions-drawer"
          className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-xs flex justify-end"
          onClick={() => setIsRevisionsOpen(false)}
        >
          <div
            className="w-full max-w-xl h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <History className="w-4 h-4 text-[var(--accent-primary)]" />
                  <span>Anime Revision History</span>
                </h3>
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  {title || `#${initialAnime?.id}`} · Automatic pre-save snapshots with field diff &amp; 1-click restore.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsRevisionsOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
              {loadingRevisions ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)] flex flex-col items-center gap-2">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-primary)]" />
                  <span>Loading revision snapshots...</span>
                </div>
              ) : revisionsList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
                  No revisions recorded yet. Future edits automatically save snapshots before overwriting.
                </div>
              ) : (
                revisionsList.map((rev) => {
                  const isExpanded = expandedRevisionId === rev.id;
                  const parsedSnap: Record<string, unknown> =
                    rev.snapshot && typeof rev.snapshot === 'object' ? rev.snapshot : {};
                  const currentEditorSnapshot: Record<string, unknown> = {
                    title,
                    slug,
                    status: airingStatus,
                    dub_languages: selectedLanguages,
                    episodes_count: episodesCount ? Number(episodesCount) : null,
                    synopsis,
                    poster_url: coverImage,
                    banner_url: bannerImage,
                    rating: rating ? Number(rating) : null,
                  };
                  const diffResult = computeAnimeRevisionDiff(parsedSnap, currentEditorSnapshot);
                  const diffs = diffResult.changes;

                  return (
                    <div
                      key={rev.id}
                      className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-[var(--text-primary)]">
                            {rev.revision_summary || `Revision #${rev.id}`}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] font-mono mt-0.5">
                            By {rev.edited_by || 'admin'} ·{' '}
                            {rev.created_at ? new Date(rev.created_at).toLocaleString() : '—'}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-secondary)] shrink-0">
                          {diffs.length} diff{diffs.length === 1 ? '' : 's'}
                        </span>
                      </div>

                      {isExpanded && (
                        <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
                          {diffs.length === 0 ? (
                            <div className="text-[11px] text-[var(--text-secondary)]">
                              Snapshot matches your current form state.
                            </div>
                          ) : (
                            diffs.map((d) => (
                              <div
                                key={d.field}
                                className="p-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] space-y-0.5"
                              >
                                <div className="font-bold text-[var(--text-primary)]">
                                  {d.field.replace(/_/g, ' ')}
                                </div>
                                <div className="text-amber-500 break-words line-clamp-2">
                                  Snapshot: {d.before !== null && d.before !== undefined && String(d.before) !== '' ? (typeof d.before === 'object' ? JSON.stringify(d.before) : String(d.before)) : '(empty)'}
                                </div>
                                <div className="text-emerald-500 break-words line-clamp-2">
                                  Current: {d.after !== null && d.after !== undefined && String(d.after) !== '' ? (typeof d.after === 'object' ? JSON.stringify(d.after) : String(d.after)) : '(empty)'}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setExpandedRevisionId(isExpanded ? null : rev.id)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {isExpanded ? 'Hide Field Diff' : 'Compare Field Diff'}
                        </button>
                        <button
                          type="button"
                          disabled={restoringRevisionId === rev.id}
                          onClick={() => handleRestoreRevision(rev.id)}
                          className="min-h-[36px] px-3 rounded-lg bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-primary)]/40 text-xs font-bold text-[var(--accent-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {restoringRevisionId === rev.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>Restore Revision</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unsaved Changes Exit Warning Modal */}
      {showExitConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-4">
            <div className="flex items-center gap-2.5 text-amber-500">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                Discard Unsaved Changes?
              </h3>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              You have unsaved edits in the Modular Anime Editor. Leaving now will discard your changes.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-primary)] cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsDirty(false);
                  setShowExitConfirm(false);
                  onCancel();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-red-500 text-white text-xs font-extrabold cursor-pointer"
              >
                Discard &amp; Exit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
