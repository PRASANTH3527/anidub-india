import React, { useState, useRef, useEffect } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { 
  X, 
  Search, 
  CheckCircle2, 
  ShieldAlert, 
  Tv, 
  Film,
  Sparkles,
  Upload,
  Plus,
  Trash2,
  Loader2,
  Send,
  AlertCircle,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { AnimeRecord, DubLanguage, dbService } from '../services/databaseService';
import { cloudflareApi } from '../services/cloudflareApi';
import { useToast } from './Toast';
import { useUser } from '../lib/clerk';
import { isAuthorizedClerkAdmin } from '../utils/auth';
import { validateImageUpload } from '../utils/imgbb';
import {
  validateExternalImageUrl,
  validateOfficialSourceUrl,
  validateOptionalExternalWebUrl,
} from '../utils/submissionValidation';
import {
  CANONICAL_STREAMING_PLATFORMS,
  inferPlatformNameFromUrl,
  matchCanonicalPlatformName,
  normalizePlatformString,
  normalizePartnerLanguages,
  resolveAnimeStreamingPartners,
  buildStreamingPartnersPayload,
  normalizeBroadcastScheduleDay,
  normalizeBroadcastTime,
  sanitizePlatformBroadcastDay,
  sanitizePlatformEpisodesPerAir,
  deriveSeasonEpisodeCountSummary,
  deriveOfficialSourceUrlFromPartners,
  extractPersistedCurrentSeason,
  extractPersistedLiveEpisode,
  stampAiringDetailsIntoJsonFields,
  hasExplicitPlatformsData,
} from '../utils/dataNormalization';
import { runAdminEditorCrossFieldChecks } from '../utils/adminOpsPro';
import { isTvBroadcastPlatformName } from '../utils/ottHub';
import { extractEffectiveAiringStartDate, formatShortMonthDay } from '../utils/animeStatus';
import { SEASON_ENTRY_TYPE_OPTIONS, normalizeSeasonEntryType } from '../utils/animeContentType';
import { AdminAnimeDubMatrixSection } from './admin/AdminAnimeDubMatrixSection';
import {
  EditableStreamingPartner,
  createStreamingPartnerRowId,
  createEmptyStreamingPartnerRow,
  appendStreamingPartnerRow,
  toggleStreamingPartnerLanguage,
  stripPartnerRowIdForSave,
} from '../utils/dubInfoModalPartners';
import {
  resolveSeasonTotalWithParts,
  serializeSeasonPartDrafts,
  type SeasonPartDraft,
} from '../utils/seasonParts';
import {
  EDITABLE_SEASON_STATUS_OPTIONS,
  computeEpisodesPerSeasonString,
  computeTotalReleasedEpisodesFromMixedEntries,
  normalizeEditableSeasonStatus,
  parseEditableMixedEntries,
  serializeEditableMixedEntries,
  type EditableMixedEntry,
  type EditableSeasonStatus,
} from '../utils/mixedEntriesEditor';
import { SeasonPartsEditorSection } from './admin/SeasonPartsEditorSection';
import { useTranslation } from 'react-i18next';

interface DubInfoModalProps {
  isOpen: boolean;
  mode?: 'submit' | 'create' | 'edit';
  allowAdminDirectPublish?: boolean;
  isAdminVerified?: boolean;
  initialData?: any;
  existingCatalog?: Array<{ id?: number | string; title?: string; slug?: string; type?: string }>;
  onClose: () => void;
  onSubmit: (updatedAnime?: any) => void;
}

const ALL_LANGS: DubLanguage[] = ['Tamil', 'Telugu', 'Hindi', 'Malayalam', 'Kannada'];
const PLATFORM_LANGS = ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'English'] as const;
const SCHEDULE_DAY_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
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
const AVAILABLE_GENRES = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Isekai', 
  'Mystery', 'Romance', 'Sci-Fi', 'Shonen', 'Seinen', 'Shoujo', 'Josei', 
  'Slice of Life', 'Sports', 'Supernatural', 'Thriller', 'Mecha', 'Psychological',
  'Music', 'Military', 'Historical', 'Martial Arts', 'Ecchi', 'Gourmet', 'Workplace',
  'School', 'Mythology', 'Parody'
];

const normalizeAnimeType = (val: any): string => {
  if (!val || typeof val !== 'string') return 'TV Series';
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (lower.includes('movie')) return 'Movie';
  if (lower.includes('ova/special')) return 'OVA/Special';
  if (lower.includes('ova') || lower.includes('special')) return 'OVA/Special';
  if (lower.includes('ona')) return 'ONA';
  if (lower.includes('tv') || lower.length > 0) return 'TV Series';
  return 'TV Series';
};

export const normalizeBareSeasonNumber = (val: unknown): string => {
  const trimmed = String(val ?? '').trim();
  if (!trimmed) return '';
  const bareMatch = /^(\d{1,2})$/.exec(trimmed);
  if (bareMatch) {
    const num = Number(bareMatch[1]);
    if (Number.isFinite(num) && num >= 1) {
      return `Season ${num}`;
    }
    return '';
  }
  return trimmed;
};

const countSeasonTypeEntries = (
  entries: Array<{ entryType?: string; type?: string }>
): number =>
  entries.filter(
    (entry) =>
      normalizeSeasonEntryType(entry.entryType || entry.type || 'TV Season') === 'TV Season'
  ).length;

const resolveEditableStatus = (animeObj: any, resolvedType?: string): string => {
  const raw = String(animeObj?.status || animeObj?.airing_status || '').trim().toLowerCase();
  if (raw.includes('complete') || raw === 'finished' || raw === 'ended') return 'Completed';
  if (raw.includes('upcoming')) return 'Upcoming';
  if (raw.includes('ongoing') || raw.includes('simulcast')) return 'Ongoing';
  if (raw.includes('airing')) return 'Airing';
  const typeLower = String(resolvedType || animeObj?.type || animeObj?.Type || '').trim().toLowerCase();
  return typeLower.includes('movie') ? 'Completed' : 'Airing';
};

export const DubInfoModal: React.FC<DubInfoModalProps> = ({
  isOpen,
  mode = 'submit',
  allowAdminDirectPublish = false,
  isAdminVerified = false,
  initialData,
  existingCatalog = [],
  onClose,
  onSubmit,
}) => {
  const { isSignedIn, user: clerkUser } = useUser();
  const isAdminSessionVerified = Boolean(
    isAdminVerified || (isSignedIn && clerkUser && isAuthorizedClerkAdmin(clerkUser))
  );
  const isEditMode = mode === 'edit';
  const isAdminDirectMode = Boolean(
    !isEditMode &&
      (mode === 'create' || allowAdminDirectPublish) &&
      isAdminSessionVerified
  );
  const isPublicSubmitMode = !isEditMode && !isAdminDirectMode;
  const { t } = useTranslation(['forms', 'common']);

  const initDataAny = initialData as any;

  // Form Fields & formData state for strict select binding
  const initialResolvedType = normalizeAnimeType(
    initDataAny?.type || initDataAny?.Type || (initialData as any)?.type || (initialData as any)?.Type || 'TV Series'
  );
  const [formData, setFormData] = useState<any>(() => ({
    ...(initialData || {}),
    type: initialResolvedType
  }));
  const [title, setTitle] = useState(initialData?.title || '');
  const [synopsis, setSynopsis] = useState<string>(
    initialData?.synopsis || initDataAny?.synopsis || initDataAny?.description || ''
  );
  const [romajiTitle, setRomajiTitle] = useState(initialData?.japanese_title || '');
  const rawInitialPoster = initialData?.poster_url || initDataAny?.cover_image || '';
  const [poster, setPoster] = useState(rawInitialPoster === '/logo.png' ? '' : rawInitialPoster);
  const [releaseYear, setReleaseYear] = useState<number | ''>(
    initialData?.release_year || initDataAny?.year || ''
  );
  const [rating, setRating] = useState<number | ''>(
    initialData?.rating !== undefined && initialData?.rating !== null ? initialData.rating : ''
  );
  const [type, setType] = useState<string>(initialResolvedType);
  const [studio, setStudio] = useState(initialData?.studio || '');
  const [genres, setGenres] = useState<string[]>(
    initialData?.genres 
      ? (typeof initialData.genres === 'string' ? initialData.genres.split(',').map((g: string) => g.trim()).filter(Boolean) : initialData.genres)
      : []
  );
  const [hasTouchedStreamingPartners, setHasTouchedStreamingPartners] = useState<boolean>(Boolean(initialData));
  
  // Helper to safely parse and reconstruct mixed entries / seasons from initialData
  const parseMixedEntries = (data: any): EditableMixedEntry[] =>
    parseEditableMixedEntries(data, resolveEditableStatus(data));

  // Advanced Progress Tracking (Mixed Entries)
  const [mixedEntries, setMixedEntries] = useState<EditableMixedEntry[]>(() =>
    parseMixedEntries(initialData)
  );

  const seasonDetails = mixedEntries.map((entry) => ({
    type: normalizeSeasonEntryType(entry.entryType),
    label: entry.seasonNumber || '1',
    displayTitle: entry.displayTitle || '',
    releaseYear: entry.releaseYear || '',
    episodeCount: entry.episodes === '' ? '' : Number(entry.episodes) || 0,
    status: entry.status || 'Completed',
    languages: entry.languages || [],
    parts: entry.parts || [],
  }));

  const [currentSeason, setCurrentSeason] = useState<string>(() => {
    const persistedSeason = extractPersistedCurrentSeason(initDataAny);
    const normalized = normalizeBareSeasonNumber(
      persistedSeason ||
        initDataAny?.current_season ||
        initialData?.release_season ||
        initDataAny?.season ||
        ''
    );
    if (normalized) return normalized;
    const seasonCount = countSeasonTypeEntries(mixedEntries);
    return seasonCount > 0 ? `Season ${seasonCount}` : '';
  });
  const [currentlyAiringEpisode, setCurrentlyAiringEpisode] = useState<number | ''>(() => {
    const persistedSeason = extractPersistedCurrentSeason(initDataAny);
    const persistedLiveEp = extractPersistedLiveEpisode(initDataAny, persistedSeason);
    if (persistedLiveEp !== null) return persistedLiveEp;
    const last = mixedEntries[mixedEntries.length - 1];
    if (last && last.episodes) return Number(last.episodes) || '';
    return initialData?.episodes_count || '';
  });
  const hasEditedCurrentSeasonRef = useRef<boolean>(false);
  const hasEditedLiveEpisodeRef = useRef<boolean>(false);
  const hasEditedStreamingPartnersRef = useRef<boolean>(false);
  const hasEditedMixedEntriesRef = useRef<boolean>(false);
  const touchedPartnerCurrentEpIndicesRef = useRef<Set<number>>(new Set());

  // Helper to safely parse and reconstruct streaming partners from initialData across all D1 OTT link columns
  const parseStreamingPartners = (data: any): EditableStreamingPartner[] => {
    if (!data) {
      return [createEmptyStreamingPartnerRow()];
    }
    const hasAuthoritative = hasExplicitPlatformsData(data);
    const resolved = resolveAnimeStreamingPartners(data, {
      fallbackLanguages: data.languages,
      defaultWhenEmpty: true,
      includePlatformNamesFallback: !hasAuthoritative,
      authoritativeOnly: hasAuthoritative,
    });
    return resolved.map((partner) => {
      const epsPerAir = sanitizePlatformEpisodesPerAir(partner.episodesPerAir);
      const rawPartnerName =
        String(partner.name || '').trim() ||
        String(partner.platform || '').trim() ||
        inferPlatformNameFromUrl(partner.url);
      return {
        rowId: createStreamingPartnerRowId(),
        name: matchCanonicalPlatformName(rawPartnerName) || 'Crunchyroll',
        url: String(partner.url || '').trim(),
        languages: Array.isArray(partner.languages) ? partner.languages : [],
        label: String(partner.label || '').trim(),
        status:
          partner.status === 'Upcoming' ||
          partner.status === 'Airing' ||
          partner.status === 'Completed' ||
          partner.status === 'Partial'
            ? partner.status
            : '',
        broadcastDay: String(partner.broadcastDay || '').trim(),
        broadcastTime: String(partner.broadcastTime || '').trim(),
        note: String(partner.note || '').trim(),
        seasonLabel: normalizeBareSeasonNumber(partner.seasonLabel),
        airingStartDate: String(partner.airingStartDate || '').trim(),
        startEpisode:
          partner.startEpisode !== undefined && partner.startEpisode !== null
            ? String(partner.startEpisode)
            : '',
        currentEpisode:
          partner.currentEpisode !== undefined && partner.currentEpisode !== null
            ? String(partner.currentEpisode)
            : '',
        episodeOffset:
          partner.episodeOffset !== undefined &&
          partner.episodeOffset !== null &&
          Number(partner.episodeOffset) !== 0
            ? String(partner.episodeOffset)
            : '',
        episodesPerAir: epsPerAir !== undefined ? String(epsPerAir) : '',
      };
    });
  };

  // Multi-Platform Links
  const [streamingPartners, setStreamingPartners] = useState<EditableStreamingPartner[]>(() =>
    parseStreamingPartners(initialData)
  );
  const [expandedPartnerDetails, setExpandedPartnerDetails] = useState<Record<string, boolean>>({});

  const [statusState, setStatusState] = useState<string>(() => resolveEditableStatus(initialData));
  const [releaseDay, setReleaseDay] = useState<string>(() => {
    const st = resolveEditableStatus(initialData);
    return st === 'Airing' || st === 'Ongoing' || st === 'Upcoming'
      ? normalizeBroadcastScheduleDay(initialData) || ''
      : '';
  });
  const [broadcastTime, setBroadcastTime] = useState<string>(() => {
    const st = resolveEditableStatus(initialData);
    return st === 'Airing' || st === 'Ongoing' || st === 'Upcoming'
      ? normalizeBroadcastTime(initialData) || ''
      : '';
  });
  const [mainAiringStartDate, setMainAiringStartDate] = useState<string>(() => {
    const st = resolveEditableStatus(initialData);
    return st === 'Airing' || st === 'Ongoing' || st === 'Upcoming'
      ? extractEffectiveAiringStartDate(initialData as any) || ''
      : '';
  });

  useEffect(() => {
    if (initialData) {
      setTitle(initialData.title || '');
      setSynopsis(initialData.synopsis || initDataAny?.synopsis || initDataAny?.description || '');
      setRomajiTitle(initialData.japanese_title || '');
      const nextPoster = initialData.poster_url || initDataAny?.cover_image || '';
      setPoster(nextPoster === '/logo.png' ? '' : nextPoster);
      setReleaseYear(initialData.release_year || initDataAny?.year || '');
      setRating(initialData.rating !== undefined && initialData.rating !== null ? initialData.rating : '');
      setHasTouchedStreamingPartners(true);
      
      const rawType = initDataAny?.type || initDataAny?.Type || (initialData as any)?.type || (initialData as any)?.Type || 'TV Series';
      let cleanType = 'TV Series';
      if (rawType && typeof rawType === 'string') {
        const trimmed = rawType.trim();
        const lower = trimmed.toLowerCase();
        if (lower === 'movie' || lower === 'film' || lower.includes('movie')) cleanType = 'Movie';
        else if (lower === 'ova/special') cleanType = 'OVA/Special';
        else if (lower === 'ova') cleanType = 'OVA';
        else if (lower === 'ona') cleanType = 'ONA';
        else if (lower === 'special' || lower === 'specials') cleanType = 'Special';
        else if (lower.includes('ova') || lower.includes('special')) cleanType = 'OVA/Special';
        else if (lower === 'tv' || lower === 'tv series' || lower === 'series' || lower.includes('tv') || lower.length > 0) cleanType = 'TV Series';
        else cleanType = trimmed;
      }
      setType(cleanType);

      // State Initialization: Read actual database status directly without overriding valid Completed/Upcoming values
      const anime = initialData as any;
      const initialStatus = resolveEditableStatus(initDataAny, cleanType);
      const isAiringInitial = initialStatus === 'Airing' || initialStatus === 'Ongoing';
      const isScheduledInitial = isAiringInitial || initialStatus === 'Upcoming';
      setStatusState(initialStatus);
      setReleaseDay(isScheduledInitial ? normalizeBroadcastScheduleDay(initDataAny) || '' : '');
      setBroadcastTime(isScheduledInitial ? normalizeBroadcastTime(initDataAny) || '' : '');
      setMainAiringStartDate(
        isScheduledInitial ? extractEffectiveAiringStartDate(initDataAny) || '' : ''
      );

      setFormData({ 
        ...anime, 
        type: cleanType,
        status: initialStatus,
        airing_status: initialStatus
      });

      // Reset edit trackers whenever a fresh record is loaded into the modal
      hasEditedCurrentSeasonRef.current = false;
      hasEditedLiveEpisodeRef.current = false;
      hasEditedStreamingPartnersRef.current = false;
      hasEditedMixedEntriesRef.current = false;
      touchedPartnerCurrentEpIndicesRef.current = new Set();
      setExpandedPartnerDetails({});

      // Re-populate mixed entries / seasons from initialData
      const parsedMixed = parseMixedEntries(initialData);
      setMixedEntries(parsedMixed);
      if (isAiringInitial) {
        const persistedSeason = extractPersistedCurrentSeason(initDataAny);
        const normalizedCandidate = normalizeBareSeasonNumber(
          persistedSeason || initDataAny?.current_season || initDataAny?.season || ''
        );
        const seasonCount = countSeasonTypeEntries(parsedMixed);
        const resolvedInitSeason =
          normalizedCandidate || (seasonCount > 0 ? `Season ${seasonCount}` : '');
        setCurrentSeason(resolvedInitSeason);
        const persistedLiveEp = extractPersistedLiveEpisode(initDataAny, resolvedInitSeason);
        const last = parsedMixed[parsedMixed.length - 1];
        const fallbackTotalEp = last && last.episodes ? Number(last.episodes) : '';
        const liveEp = persistedLiveEp !== null ? persistedLiveEp : fallbackTotalEp;
        setCurrentlyAiringEpisode(
          liveEp !== '' && liveEp !== null && liveEp !== undefined ? Number(liveEp) || '' : ''
        );
      } else {
        setCurrentSeason('');
        setCurrentlyAiringEpisode('');
      }

      // Re-populate streaming partners from initialData
      setStreamingPartners(parseStreamingPartners(initialData));
    } else {
      setTitle('');
      setSynopsis('');
      setRomajiTitle('');
      setPoster('');
      setReleaseYear('');
      setRating('');
      setType('TV Series');
      setStatusState('Airing');
      setReleaseDay('');
      setBroadcastTime('');
      setMainAiringStartDate('');
      setStudio('');
      setGenres([]);
      setHasTouchedStreamingPartners(false);
      setMixedEntries([
        {
          id: Date.now() + 1,
          entryType: 'TV Season',
          seasonNumber: '1',
          displayTitle: '',
          releaseYear: '',
          episodes: '',
          status: 'Airing',
          languages: [] as DubLanguage[],
          parts: [] as SeasonPartDraft[],
        }
      ]);
      setStreamingPartners([createEmptyStreamingPartnerRow()]);
      setExpandedPartnerDetails({});
      setFormData({ type: 'TV Series', status: 'Airing' });
    }
  }, [initialData]);

  // Hydrate full anime record from Cloudflare D1 when opening Edit Anime Info so no OTT links or fields are missing
  useEffect(() => {
    if (!isOpen || mode !== 'edit') return;
    const lookupId = initialData?.id ?? initialData?.slug;
    if (lookupId === undefined || lookupId === null || String(lookupId).trim() === '') return;

    let cancelled = false;
    cloudflareApi
      .getAnimeById(lookupId, undefined, { fresh: true })
      .then((res) => {
        if (cancelled || !res) return;
        const fullRecord =
          (res as any).data && typeof (res as any).data === 'object' ? (res as any).data : res;
        if (!fullRecord || typeof fullRecord !== 'object') return;

        // Replace streaming partners from the fresh authoritative D1 record ONLY if the admin has
        // not already edited/deleted platforms since opening the modal (never merge stale entries back).
        if (!hasEditedStreamingPartnersRef.current) {
          const hasAuthoritativeHydrated = hasExplicitPlatformsData(fullRecord);
          const hydratedPartners = parseStreamingPartners(fullRecord);
          if (hasAuthoritativeHydrated || hydratedPartners.some((p) => Boolean(p.url)) || hydratedPartners.length > 0) {
            setStreamingPartners(hydratedPartners);
          }
        }

        if (
          !hasEditedMixedEntriesRef.current &&
          (fullRecord.mixed_entries !== undefined || fullRecord.mixedEntries !== undefined)
        ) {
          const rawHydratedMixed = fullRecord.mixed_entries ?? fullRecord.mixedEntries;
          const hasHydratedMixedData =
            (Array.isArray(rawHydratedMixed) && rawHydratedMixed.length > 0) ||
            (typeof rawHydratedMixed === 'string' && rawHydratedMixed.trim().startsWith('[') && rawHydratedMixed.trim() !== '[]');
          if (hasHydratedMixedData) {
            setMixedEntries(parseMixedEntries(fullRecord));
          }
        }

        const hydratedStatus = resolveEditableStatus(fullRecord);
        if (hydratedStatus === 'Airing' || hydratedStatus === 'Ongoing') {
          const hydratedSeason = normalizeBareSeasonNumber(
            extractPersistedCurrentSeason(fullRecord)
          );
          if (!hasEditedCurrentSeasonRef.current && hydratedSeason) {
            setCurrentSeason(hydratedSeason);
          }
          const hydratedLiveEp = extractPersistedLiveEpisode(fullRecord, hydratedSeason);
          if (!hasEditedLiveEpisodeRef.current && hydratedLiveEp !== null) {
            setCurrentlyAiringEpisode(hydratedLiveEp);
          }
        }

        setFormData((prev: any) => ({
          ...fullRecord,
          ...prev,
          watch_url: fullRecord.watch_url ?? prev?.watch_url ?? '',
          official_source_url: fullRecord.official_source_url ?? prev?.official_source_url ?? '',
          platform: fullRecord.platform ?? prev?.platform ?? '',
          platforms_data:
            fullRecord.platforms_data !== undefined ? fullRecord.platforms_data : prev?.platforms_data,
          streaming_partners:
            fullRecord.streaming_partners !== undefined
              ? fullRecord.streaming_partners
              : prev?.streaming_partners,
        }));

        setSynopsis((prev: string) => (prev && prev.trim() ? prev : String(fullRecord.synopsis || '')));
        setStudio((prev: string) => (prev && prev.trim() ? prev : String(fullRecord.studio || '')));
      })
      .catch(() => {
        // Safe fallback when offline or in unit test mocks
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, initialData?.id, initialData?.slug]);

  // Submission State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const toast = useToast();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateImageUpload(file.size, file.type, file.name);
    if (!validation.valid) {
      toast.error('Invalid Image', validation.error || 'Please choose a valid JPG, PNG, or WebP image.');
      e.target.value = '';
      return;
    }

    setIsUploading(true);
    try {
      const reader = new FileReader();
      reader.onloadend = async () => {
        const dataUrl = reader.result as string;
        try {
          const data = await cloudflareApi.uploadImage(dataUrl, file.name, file.type);
          if (data && data.success) {
            const publicUrl = data.display_url || data.url;
            setPoster(publicUrl);
            setFormData((prev: any) => ({
              ...prev,
              poster: publicUrl,
              cover_image: publicUrl,
              posterUrl: publicUrl,
              image: publicUrl
            }));
          } else {
            toast.error('Upload Failed', 'Server did not return a valid image URL.');
          }
        } catch (err: any) {
          console.error('Cloudflare Proxy upload error:', err);
          toast.error('Upload Failed', err?.message || 'Could not upload image.');
        } finally {
          setIsUploading(false);
        }
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      console.error('Image processing error:', err);
      toast.error('Upload Failed', err?.message || 'Could not read image file.');
      setIsUploading(false);
    }
  };

  const addStreamingPartner = () => {
    setHasTouchedStreamingPartners(true);
    hasEditedStreamingPartnersRef.current = true;
    const globalSelectedLangs = Array.from(
      new Set(seasonDetails.flatMap((s) => s.languages || []))
    );
    setStreamingPartners((prev) => appendStreamingPartnerRow(prev, globalSelectedLangs));
  };

  const removeStreamingPartner = (index: number) => {
    setHasTouchedStreamingPartners(true);
    hasEditedStreamingPartnersRef.current = true;
    if (streamingPartners.length > 1) {
      const removedRowId = streamingPartners[index]?.rowId;
      setStreamingPartners((prev) => prev.filter((_, i) => i !== index));
      const nextTouched = new Set<number>();
      touchedPartnerCurrentEpIndicesRef.current.forEach((idx) => {
        if (idx < index) nextTouched.add(idx);
        else if (idx > index) nextTouched.add(idx - 1);
      });
      touchedPartnerCurrentEpIndicesRef.current = nextTouched;
      if (removedRowId) {
        setExpandedPartnerDetails((prev) => {
          if (!(removedRowId in prev)) return prev;
          const next = { ...prev };
          delete next[removedRowId];
          return next;
        });
      }
    }
  };

  const updateStreamingPartner = (
    index: number,
    field:
      | 'name'
      | 'url'
      | 'languages'
      | 'label'
      | 'status'
      | 'broadcastDay'
      | 'broadcastTime'
      | 'note'
      | 'seasonLabel'
      | 'airingStartDate'
      | 'startEpisode'
      | 'currentEpisode'
      | 'episodeOffset'
      | 'episodesPerAir',
    value: any
  ) => {
    setHasTouchedStreamingPartners(true);
    hasEditedStreamingPartnersRef.current = true;
    if (field === 'currentEpisode') {
      touchedPartnerCurrentEpIndicesRef.current.add(index);
    }
    setStreamingPartners((prev) => {
      const updated = [...prev];
      if (updated[index]) {
        updated[index] = { ...updated[index], [field]: value };
      }
      return updated;
    });
  };

  const toggleLangForPartner = (partnerIndex: number, lang: string) => {
    setHasTouchedStreamingPartners(true);
    hasEditedStreamingPartnersRef.current = true;
    setStreamingPartners((prev) => toggleStreamingPartnerLanguage(prev, partnerIndex, lang));
  };

  const addEntry = () => {
    hasEditedMixedEntriesRef.current = true;
    const isParentUpcoming = String(statusState || '').trim().toLowerCase() === 'upcoming';
    setMixedEntries(prev => {
      const lastEntry = prev[prev.length - 1];
      let nextNum = '1';
      if (lastEntry && !isNaN(parseInt(lastEntry.seasonNumber))) {
        nextNum = (parseInt(lastEntry.seasonNumber) + 1).toString();
      }
      return [...prev, {
        id: Date.now() + Math.random(),
        entryType: 'TV Season',
        seasonNumber: nextNum,
        displayTitle: '',
        releaseYear: '',
        episodes: isParentUpcoming ? '' : '12',
        status: isParentUpcoming ? 'Upcoming' : 'Completed',
        languages: lastEntry?.languages || [],
        parts: [] as SeasonPartDraft[],
      }];
    });
  };

  const removeEntry = (index: number) => {
    hasEditedMixedEntriesRef.current = true;
    setMixedEntries(prev => {
      if (prev.length > 1) {
        return prev.filter((_, i) => i !== index);
      }
      return prev;
    });
  };

  const updateEntryField = (index: number, field: string, value: any) => {
    hasEditedMixedEntriesRef.current = true;
    setMixedEntries(prev => {
      const updated = [...prev];
      if (!updated[index]) return prev;
      if (field === 'episodeCount' || field === 'episodes') {
        updated[index] = { ...updated[index], episodes: String(value) };
      } else if (field === 'label' || field === 'number' || field === 'seasonNumber') {
        updated[index] = { ...updated[index], seasonNumber: String(value) };
      } else if (field === 'displayTitle') {
        updated[index] = { ...updated[index], displayTitle: String(value) };
      } else if (field === 'releaseYear') {
        updated[index] = { ...updated[index], releaseYear: String(value) };
      } else if (field === 'status') {
        const nextStatus = normalizeEditableSeasonStatus(value) as EditableSeasonStatus;
        updated[index] = { ...updated[index], status: nextStatus };
      } else if (field === 'type' || field === 'entryType') {
        updated[index] = { ...updated[index], entryType: value };
      } else if (field === 'languages') {
        updated[index] = { ...updated[index], languages: value };
      } else if (field === 'parts') {
        const nextParts = value as SeasonPartDraft[];
        const currentEntry = updated[index];
        if (currentEntry.status !== 'Upcoming') {
          const serializedParts = serializeSeasonPartDrafts(nextParts);
          const curEp = Number(currentEntry.episodes);
          const syncedTotal = resolveSeasonTotalWithParts(
            Number.isFinite(curEp) && curEp > 0 ? curEp : null,
            serializedParts
          );
          updated[index] = {
            ...currentEntry,
            parts: nextParts,
            ...(syncedTotal !== null && syncedTotal > 0
              ? { episodes: String(syncedTotal) }
              : {}),
          };
        } else {
          updated[index] = { ...currentEntry, parts: nextParts };
        }
      }
      return updated;
    });
  };

  const toggleLangForEntry = (entryIdx: number, lang: DubLanguage) => {
    const currentLangs = seasonDetails[entryIdx].languages || [];
    let updatedLangs: DubLanguage[];
    if (currentLangs.includes(lang)) {
      updatedLangs = currentLangs.filter(l => l !== lang);
    } else {
      updatedLangs = [...currentLangs, lang];
    }
    updateEntryField(entryIdx, 'languages', updatedLangs);
  };

  const toggleGenre = (genre: string) => {
    if (genres.includes(genre)) {
      setGenres(genres.filter((g) => g !== genre));
    } else {
      setGenres([...genres, genre]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!title.trim()) {
      setFormError('Anime title is required.');
      return;
    }

    setIsSubmitting(true);

    // Duplicate Validation: verify if an anime with the same Title already exists
    if (mode === 'submit' || mode === 'create') {
      try {
        const { data: existing } = await cloudflareApi.fetchCatalog({ search: title.trim() });
        const cleanTitle = title.toLowerCase().replace(/\s+/g, ' ').trim();
        const isDuplicate = existing.some((item: any) => 
          (item.title || '').toLowerCase().replace(/\s+/g, ' ').trim() === cleanTitle
        );
        
        if (isDuplicate) {
          const dupMsg = 'This anime already exists in our database!';
          setFormError(dupMsg);
          toast.error('Anime Already Exists', dupMsg);
          setIsSubmitting(false);
          return;
        }
      } catch (err) {
        console.warn('Duplicate check failed, proceeding with safety fallbacks:', err);
      }
    }

    const seasonLanguages = Array.from(
      new Set(seasonDetails.flatMap((s) => s.languages || []))
    );

    // Ignore blank/untouched streaming partner rows (e.g. default pre-selected Crunchyroll with empty URL)
    const activeStreamingPartners = streamingPartners.filter((p) => {
      const hasUrl = Boolean(p.url && p.url.trim());
      const hasLabel = Boolean(p.label && p.label.trim());
      const hasLangs = Array.isArray(p.languages) && p.languages.length > 0;
      const hasScheduleMeta = Boolean(
        p.status ||
          p.broadcastDay?.trim() ||
          p.broadcastTime?.trim() ||
          p.note?.trim() ||
          p.seasonLabel?.trim() ||
          p.airingStartDate?.trim() ||
          p.startEpisode?.trim() ||
          p.currentEpisode?.trim() ||
          p.episodesPerAir?.trim()
      );
      if (hasUrl || hasLabel || hasLangs || hasScheduleMeta) return true;
      // Preserve an explicitly selected platform only when user intentionally edited partners (e.g. TV channel or edit mode)
      if (!isPublicSubmitMode && hasTouchedStreamingPartners && p.name?.trim()) return true;
      return false;
    });

    // Conditional HTTPS URL validation: validate streaming partner links ONLY when non-empty
    for (const partner of activeStreamingPartners) {
      const trimmedPartnerUrl = (partner.url || '').trim();
      if (trimmedPartnerUrl) {
        const partnerUrlCheck = validateOptionalExternalWebUrl(
          trimmedPartnerUrl,
          partner.name ? `${partner.name} URL` : 'Streaming Partner URL'
        );
        if (!partnerUrlCheck.ok) {
          const urlErr = partnerUrlCheck.error || 'Streaming Partner URL must be a valid HTTPS URL.';
          setFormError(urlErr);
          toast.error('Invalid Streaming Partner URL', urlErr);
          setIsSubmitting(false);
          return;
        }
      }
    }

    const normalizedStreamingPartnersForSave = activeStreamingPartners.map((partner) => ({
      ...stripPartnerRowIdForSave(partner),
      broadcastDay: sanitizePlatformBroadcastDay(partner.broadcastDay) || '',
      seasonLabel: normalizeBareSeasonNumber(partner.seasonLabel),
      episodesPerAir: sanitizePlatformEpisodesPerAir(partner.episodesPerAir),
    }));

    const { serializedPartners, derivedGlobalDubs } = buildStreamingPartnersPayload(
      normalizedStreamingPartnersForSave,
      seasonLanguages,
      'Crunchyroll',
      isPublicSubmitMode ? [] : ['Tamil', 'Hindi']
    );

    const rawPosterCandidate = (
      poster ||
      formData.posterUrl ||
      formData.poster ||
      formData.image ||
      formData.cover_image ||
      ''
    ).trim();
    const rawPoster = rawPosterCandidate === '/logo.png' ? '' : rawPosterCandidate;
    let validatedPosterUrl = '';
    if (rawPoster) {
      const posterCheck = validateExternalImageUrl(rawPoster, {
        required: false,
        fieldName: 'Cover Image URL',
      });
      if (!posterCheck.ok) {
        const posterErr = posterCheck.error || 'Cover Image URL must be a valid HTTPS URL.';
        setFormError(posterErr);
        toast.error('Invalid Cover Image URL', posterErr);
        setIsSubmitting(false);
        return;
      }
      validatedPosterUrl = posterCheck.url || '';
    }

    const derivedOfficialSourceUrl = deriveOfficialSourceUrlFromPartners(serializedPartners);
    // In edit mode, always recompute watch_url/official_source_url strictly from the remaining
    // streaming partners so deleting a primary platform never resurrects its old URL onto remaining rows.
    const fallbackExistingSourceUrl = isEditMode
      ? ''
      : String(
          formData?.official_source_url ||
            formData?.watch_url ||
            initialData?.official_source_url ||
            initialData?.watch_url ||
            ''
        ).trim();
    const effectiveOfficialSourceUrl = derivedOfficialSourceUrl || fallbackExistingSourceUrl;
    const sourceUrlCheck = effectiveOfficialSourceUrl
      ? validateOfficialSourceUrl(effectiveOfficialSourceUrl, 'Streaming Partner URL')
      : { ok: true, url: '' };
    if (!sourceUrlCheck.ok) {
      const urlErr = sourceUrlCheck.error || 'Primary streaming link must be a valid HTTP or HTTPS URL.';
      setFormError(urlErr);
      toast.error('Invalid Streaming Partner URL', urlErr);
      setIsSubmitting(false);
      return;
    }

    const resolvedPrimaryWatchUrl = (
      serializedPartners.find((p) => p.url?.trim())?.url ||
      serializedPartners[0]?.url ||
      (!isEditMode ? sourceUrlCheck.url : '') ||
      ''
    ).trim();
    const baseSerializedPartners =
      !isEditMode && serializedPartners.length === 1 && !serializedPartners[0].url && resolvedPrimaryWatchUrl
        ? [{ ...serializedPartners[0], url: resolvedPrimaryWatchUrl }]
        : serializedPartners;

    const cleanMainStartDate = /^\d{4}-\d{2}-\d{2}$/.test(mainAiringStartDate.trim())
      ? mainAiringStartDate.trim()
      : '';
    const isScheduledForStartDate =
      statusState === 'Upcoming' || statusState === 'Airing' || statusState === 'Ongoing';
    const hasAnyPlatformStartDate = baseSerializedPartners.some((p) =>
      Boolean(p.airingStartDate)
    );
    const finalSerializedPartners =
      isScheduledForStartDate && cleanMainStartDate && !hasAnyPlatformStartDate
        ? baseSerializedPartners.map((partner) => {
            if (
              !partner.airingStartDate &&
              partner.status !== 'Completed' &&
              partner.status !== 'Partial'
            ) {
              return { ...partner, airingStartDate: cleanMainStartDate };
            }
            return partner;
          })
        : baseSerializedPartners;

    const normalizedSeasonEpCount = deriveSeasonEpisodeCountSummary(mixedEntries);

    const safeCoverUrl = validatedPosterUrl;

    try {
      const totalEpisodes = computeTotalReleasedEpisodesFromMixedEntries(mixedEntries);
      const parsedRating =
        rating !== '' && rating !== undefined && rating !== null && Number.isFinite(Number(rating))
          ? Number(rating)
          : isPublicSubmitMode
            ? null
            : 7.8;
      const parsedYear =
        releaseYear !== '' && releaseYear !== undefined && releaseYear !== null && Number.isFinite(Number(releaseYear))
          ? Number(releaseYear)
          : isPublicSubmitMode
            ? null
            : new Date().getFullYear();
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

      const resolvedSubmissionStatus = isEditMode
        ? (initialData?.submissionStatus || initialData?.approval_status || 'approved')
        : (isAdminDirectMode ? 'approved' : 'pending');

      const hasAnyFilledMixedEntry = mixedEntries.some(
        (entry) =>
          Boolean(entry.episodes && String(entry.episodes).trim()) ||
          Boolean(entry.displayTitle && entry.displayTitle.trim()) ||
          Boolean(entry.releaseYear && String(entry.releaseYear).trim()) ||
          entry.status === 'Upcoming' ||
          (Array.isArray(entry.languages) && entry.languages.length > 0) ||
          (Array.isArray(entry.parts) && entry.parts.length > 0)
      );

      const formattedMixedEntries =
        isPublicSubmitMode && !hasAnyFilledMixedEntry
          ? []
          : serializeEditableMixedEntries(mixedEntries, derivedGlobalDubs);
      const episodesPerSeasonStr =
        formattedMixedEntries.length > 0 ? computeEpisodesPerSeasonString(mixedEntries) : '';

      const isAiringStatus = statusState === 'Airing' || statusState === 'Ongoing';
      const isScheduledStatus = isAiringStatus || statusState === 'Upcoming';
      const resolvedBroadcastDay = isScheduledStatus
        ? sanitizePlatformBroadcastDay(releaseDay) || releaseDay.trim() || null
        : null;
      const resolvedBroadcastTime = isScheduledStatus ? broadcastTime.trim() || null : null;
      const resolvedCurrentSeason = isAiringStatus
        ? normalizeBareSeasonNumber(currentSeason) || null
        : null;
      const resolvedLiveEpisode =
        isAiringStatus && currentlyAiringEpisode !== '' && Number.isFinite(Number(currentlyAiringEpisode))
          ? Math.floor(Number(currentlyAiringEpisode))
          : null;

      const stampedAiringData = stampAiringDetailsIntoJsonFields({
        partners: finalSerializedPartners,
        mixedEntries: formattedMixedEntries,
        currentSeason: resolvedCurrentSeason,
        liveEpisode: resolvedLiveEpisode,
        isAiring: isAiringStatus,
        preserveCurrentEpisodeIndices: touchedPartnerCurrentEpIndicesRef.current,
      });
      const persistedPartners = stampedAiringData.partners;
      const persistedMixedEntries = stampedAiringData.mixedEntries;

      const payload = {
        title: title.trim(),
        slug,
        synopsis: synopsis.trim(),
        cover_image: safeCoverUrl,
        banner_image: safeCoverUrl,
        rating: parsedRating,
        episodes_count: totalEpisodes > 0 ? totalEpisodes : null,
        status: statusState,
        airing_status: statusState,
        submissionStatus: resolvedSubmissionStatus,
        ...(isAdminDirectMode
          ? {
              approval_status: 'approved',
              is_published: 1,
            }
          : {}),
        languages: derivedGlobalDubs.join(', '),
        platform: normalizePlatformString(persistedPartners.map((p) => p.name).filter(Boolean)),
        watch_url: resolvedPrimaryWatchUrl,
        streaming_partners: persistedPartners,
        platforms_data: persistedPartners,
        watch_providers: persistedPartners,
        mixed_entries: persistedMixedEntries,
        mixedEntries: persistedMixedEntries,
        episodes_per_season: episodesPerSeasonStr,
        type: formData.type || type || (isPublicSubmitMode ? '' : 'TV Series'),
        season: resolvedCurrentSeason,
        current_season: resolvedCurrentSeason,
        currentSeason: resolvedCurrentSeason,
        live_episode: resolvedLiveEpisode,
        liveEpisode: resolvedLiveEpisode,
        year: parsedYear,
        genres: Array.isArray(genres) ? genres.filter(Boolean).join(',') : genres,
        popularity: 0,
        upvotes: 0,
        studio: studio.trim() || (isPublicSubmitMode ? '' : 'Unknown Studio'),
        broadcast_day: resolvedBroadcastDay,
        broadcast_time: resolvedBroadcastTime,
        releaseDay: resolvedBroadcastDay || '',
        airTime: resolvedBroadcastTime || '',
        season_episode_count: persistedMixedEntries.length > 0 ? normalizedSeasonEpCount : '',
        official_source_url: sourceUrlCheck.url || resolvedPrimaryWatchUrl || '',
      };

      let savedResult: any = null;
      if (isEditMode && initialData?.id) {
        savedResult = await cloudflareApi.updateAnime(initialData.id, payload);
      } else if (isAdminDirectMode) {
        savedResult = await cloudflareApi.createAnime(payload);
      } else {
        savedResult = await cloudflareApi.submitCommunityAnime(payload);
      }

      if (savedResult && savedResult.success === false) {
        throw new Error(savedResult.error || 'Server rejected the anime update.');
      }

      const savedPartners = Array.isArray(savedResult?.platforms_data)
        ? savedResult.platforms_data
        : persistedPartners;
      const savedPlatform =
        typeof savedResult?.platform === 'string' ? savedResult.platform : payload.platform;
      const savedWatchUrl =
        typeof savedResult?.watch_url === 'string' ? savedResult.watch_url : payload.watch_url;
      const savedPlatformNames = savedPartners
        .map((p: any) => p?.name || p?.platform)
        .filter(Boolean);

      const fullUpdatedItem = {
        ...payload,
        id: initialData?.id || savedResult?.animeId || savedResult?.id,
        streaming_partners: savedPartners,
        streamingPartners: savedPartners,
        platforms_data: savedPartners,
        platformsData: savedPartners,
        watch_providers: savedPartners,
        watchProviders: savedPartners,
        platforms: savedPlatformNames,
        platform: savedPlatform,
        watch_url: savedWatchUrl,
        watchUrl: savedWatchUrl,
        streaming_links: undefined,
        streamingLinks: undefined,
        platform_links: undefined,
        platformLinks: undefined,
        airing_platforms: undefined,
        mixed_entries: persistedMixedEntries,
        mixedEntries: persistedMixedEntries,
        episodes_per_season: episodesPerSeasonStr,
        synopsis: synopsis.trim(),
        status: statusState,
        airing_status: statusState,
        broadcast_day: resolvedBroadcastDay,
        broadcast_time: resolvedBroadcastTime,
        season: resolvedCurrentSeason,
        current_season: resolvedCurrentSeason,
        currentSeason: resolvedCurrentSeason,
        live_episode: resolvedLiveEpisode,
        liveEpisode: resolvedLiveEpisode,
        season_episode_count: payload.season_episode_count,
        official_source_url: sourceUrlCheck.url || savedWatchUrl || '',
        cover_image: safeCoverUrl,
        image: safeCoverUrl,
        poster: safeCoverUrl,
        posterUrl: safeCoverUrl,
        poster_url: safeCoverUrl,
        _savedToServer: true,
      };

      // Trigger parent state update immediately
      onSubmit(fullUpdatedItem);

      setIsSuccess(true);
      setTimeout(() => {
        setIsSuccess(false);
        onClose();
      }, 1500);
    } catch (err: any) {
      console.error('[Submission error]:', err);
      const errMsg = err?.message || 'Could not save to Cloudflare D1. Please check your connection and try again.';
      setFormError(errMsg);
      toast.error(
        mode === 'edit' ? 'Failed to Save Changes' : 'Submission Failed',
        errMsg
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const platformOptions: string[] = [...CANONICAL_STREAMING_PLATFORMS];

  const shouldReduceMotion = useReducedMotion();
  const [activeGuidedStep, setActiveGuidedStep] = useState<1 | 2 | 3>(1);
  const [showUnsavedConfirm, setShowUnsavedConfirm] = useState<boolean>(false);

  const hasUnsavedChanges = Boolean(
    !isSuccess &&
      (mode === 'submit' || mode === 'create') &&
      (title.trim().length > 0 || synopsis.trim().length > 0)
  );

  const handleRequestClose = () => {
    if (hasUnsavedChanges) {
      setShowUnsavedConfirm(true);
    } else {
      onClose();
    }
  };

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (hasUnsavedChanges) {
          setShowUnsavedConfirm(true);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, hasUnsavedChanges, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 overflow-hidden font-sans">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        onClick={handleRequestClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
      />

      <motion.div 
        role="dialog"
        aria-modal="true"
        aria-label={isEditMode ? 'Edit Anime Info' : isAdminDirectMode ? 'Add New Anime' : 'Submit Dub Info'}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
        animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="relative w-full max-w-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-clip z-10 text-[var(--text-primary)] max-h-[90dvh] sm:max-h-[90vh] flex flex-col font-sans"
      >
        
        {/* HEADER */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-elevated)] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 text-white shadow-lg shadow-purple-500/25 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-heading font-black text-base sm:text-lg text-[var(--text-primary)] leading-tight">
                {isEditMode
                  ? 'Edit Anime Info'
                  : isAdminDirectMode
                    ? 'Add New Anime'
                    : t('forms:submitDub.title', 'Submit Dub Info')}
              </h3>
              {isPublicSubmitMode && (
                <p className="text-[11px] text-amber-700 dark:text-[#F9C876] font-semibold flex items-center gap-1 mt-0.5">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  <span>Only Anime Title is required · All other details are optional</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Close modal"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center transition-colors duration-150 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Step Guided Flow Progress Header (Public Community Submit Only) */}
        {!isSuccess && isPublicSubmitMode && (
          <div
            data-testid="dub-submit-guided-steps"
            className="px-4 py-2.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] grid grid-cols-3 gap-1.5 shrink-0"
          >
            {[
              { step: 1 as const, label: '1. Identify anime' },
              { step: 2 as const, label: '2. Dub info & OTT' },
              { step: 3 as const, label: '3. Verify & submit' },
            ].map((item) => {
              const isActive = activeGuidedStep === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => setActiveGuidedStep(item.step)}
                  className={`min-h-[44px] px-2.5 py-1.5 rounded-[10px] text-[11px] sm:text-[12px] font-bold border transition-colors ${
                    isActive
                      ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/50'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Unsaved Changes Confirmation Banner */}
        {showUnsavedConfirm && (
          <div
            role="alert"
            data-testid="unsaved-changes-confirm"
            className="px-4 py-3 bg-[var(--bg-elevated)] border-b border-[#F9C876]/40 flex flex-wrap items-center justify-between gap-3 shrink-0"
          >
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Discard unsaved dub submission changes?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowUnsavedConfirm(false)}
                className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] text-xs font-semibold"
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowUnsavedConfirm(false);
                  onClose();
                }}
                className="min-h-[44px] px-3 rounded-[10px] bg-red-500/20 text-[#F87171] border border-red-500/30 text-xs font-bold"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* SCROLLING BODY */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="p-5 sm:p-6 space-y-4">
            {isSuccess ? (
              <div className="py-8 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-[#34D399]/15 border border-[#34D399]/35 flex items-center justify-center mx-auto text-[#34D399]">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <h4 className="font-heading font-black text-xl text-[var(--text-primary)]">
                  {isEditMode
                    ? 'Changes Saved Successfully!'
                    : isAdminDirectMode
                      ? 'Anime Published to Catalog!'
                      : 'Submitted for Review!'}
                </h4>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                  {isEditMode
                    ? 'Your edits have been successfully saved and updated directly in the live catalog.'
                    : isAdminDirectMode
                      ? 'The new anime entry has been saved and published to the live catalog.'
                      : 'Your submission is queued under moderation. An admin will review and enrich any missing details before publishing it to the catalog.'}
                </p>
              </div>
            ) : (
              <form id="dub-info-form" onSubmit={handleSubmit} className="space-y-4 text-xs">
                {formError && (
                  <div
                    role="alert"
                    className="p-3 rounded-[12px] bg-[#F87171]/10 border border-[#F87171]/35 text-[#F87171] text-xs flex items-start justify-between gap-2"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F87171]" />
                      <span>{formError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFormError(null)}
                      aria-label="Dismiss form error"
                      className="text-[#F87171] hover:text-[var(--text-primary)] p-0.5 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Title Field */}
                <div>
                  <label className="block font-bold text-[var(--text-primary)] mb-1.5 flex items-center justify-between">
                    <span>{t('forms:submitDub.animeTitleLabel', 'Anime Title')} <span className="text-[var(--accent-primary)]">*</span></span>
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        if (formError) setFormError(null);
                      }}
                      placeholder="e.g. Solo Leveling, Demon Slayer, Jujutsu Kaisen..."
                      className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-[12px] py-2.5 pl-3.5 pr-9 text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors duration-180"
                    />
                    <Search className="w-4 h-4 text-[var(--text-secondary)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                {/* Synopsis Field */}
                <div>
                  <label className="block font-bold text-[var(--text-primary)] mb-1.5 flex items-center justify-between">
                    <span>Synopsis</span>
                    <span className="text-[10px] text-[var(--text-secondary)] font-normal">Optional · Plot summary &amp; overview</span>
                  </label>
                  <textarea
                    rows={4}
                    value={synopsis}
                    onChange={(e) => setSynopsis(e.target.value)}
                    placeholder="Optional: Type or paste a summary of the anime..."
                    className="w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-[12px] py-2.5 px-3.5 text-xs sm:text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors duration-180 resize-y leading-relaxed font-sans"
                  />
                </div>

                {/* Poster Upload Area */}
                <div>
                  <label className="block font-bold text-[var(--text-primary)] mb-1 flex items-center justify-between">
                    <span>Anime Poster (Upload File or Enter URL)</span>
                    <span className="text-[10px] text-[var(--text-secondary)] font-normal">Optional</span>
                  </label>
                  <div className="space-y-2">
                    <div className="flex gap-3 items-center">
                      <div 
                        onClick={() => !isUploading && fileInputRef.current?.click()}
                        className="flex-1 h-16 border border-dashed border-[var(--border-subtle)] hover:border-[var(--accent-primary)] rounded-xl bg-[var(--bg-elevated)] flex flex-col items-center justify-center cursor-pointer transition-colors duration-150 group"
                      >
                        {isUploading ? (
                          <>
                            <Loader2 className="w-4 h-4 text-[var(--accent-primary)] animate-spin mb-0.5" />
                            <span className="text-[10px] text-[var(--text-primary)] font-bold uppercase tracking-wider">
                              Uploading...
                            </span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[var(--accent-primary)] mb-0.5" />
                            <span className="text-[10px] text-[var(--text-secondary)] font-bold uppercase tracking-wider group-hover:text-[var(--text-primary)]">
                              {poster ? 'Change Uploaded Photo' : 'Upload Image File'}
                            </span>
                          </>
                        )}
                        <input 
                          type="file" 
                          ref={fileInputRef}
                          onChange={handleImageUpload}
                          accept="image/*"
                          className="hidden" 
                        />
                      </div>
                      {(poster || formData.poster) && (
                        <div className="relative shrink-0">
                          <img
                            src={poster || formData.poster || undefined}
                            alt="Preview"
                            className="w-12 h-16 object-cover rounded-xl border border-[var(--accent-primary)]/50"
                          />
                          <button 
                            type="button"
                            onClick={() => {
                              setPoster('');
                              setFormData((prev: any) => ({
                                ...prev,
                                poster: '',
                                cover_image: '',
                                posterUrl: '',
                                image: ''
                              }));
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                            className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-[var(--accent-primary)] rounded-full flex items-center justify-center text-[var(--accent-on-primary)] border border-[var(--bg-canvas)] hover:bg-[var(--accent-hover)] transition-colors"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={poster || formData.poster || ''}
                      onChange={(e) => {
                        setPoster(e.target.value);
                        setFormData((prev: any) => ({
                          ...prev,
                          poster: e.target.value,
                          cover_image: e.target.value,
                          posterUrl: e.target.value,
                          image: e.target.value
                        }));
                      }}
                      placeholder="Or paste poster image URL (https://...)"
                      className="w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-xl py-2 px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors duration-150"
                    />
                  </div>
                </div>

                {/* Streaming Partners */}
                <div className="space-y-2">
                  <label className="block font-bold text-[var(--text-primary)] mb-1 flex items-center justify-between">
                    <span>Streaming Partners &amp; Per-Platform Dubs</span>
                    <button 
                      type="button" 
                      onClick={addStreamingPartner}
                      className="text-[11px] text-[var(--accent-primary)] font-bold hover:text-[var(--accent-hover)] flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Platform
                    </button>
                  </label>
                  
                  <div className="space-y-3">
                    {streamingPartners.map((partner, idx) => {
                      const selectOptions =
                        partner.name && !platformOptions.includes(partner.name)
                          ? [partner.name, ...platformOptions]
                          : platformOptions;
                      const activePlatformLabel = partner.name?.trim() || selectOptions[0] || 'Platform';

                      return (
                        <div key={partner.rowId} className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl p-3 space-y-2.5">
                          <div className="flex gap-2 items-start">
                            <div className="w-1/3">
                              <select
                                value={partner.name}
                                onChange={(e) => updateStreamingPartner(idx, 'name', e.target.value)}
                                className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-2 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer"
                              >
                                {selectOptions.map((platOption) => (
                                  <option key={platOption} value={platOption}>{platOption}</option>
                                ))}
                              </select>
                            </div>
                            <div className="flex-1 relative">
                              <input
                                type="text"
                                inputMode="url"
                                value={partner.url}
                                onChange={(e) => updateStreamingPartner(idx, 'url', e.target.value)}
                                placeholder={
                                  isTvBroadcastPlatformName(partner.name)
                                    ? 'Optional — not required for TV broadcast channels'
                                    : 'Optional link (e.g. https://www.crunchyroll.com/...)'
                                }
                                className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-3 py-2 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                              />
                            </div>
                            {streamingPartners.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeStreamingPartner(idx)}
                                className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[#F87171] hover:border-[#F87171]/40 transition-colors cursor-pointer"
                                aria-label="Remove platform link"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {/* Collapsible Schedule & Status Details Toggle (collapsed by default) */}
                          {(() => {
                            const isDetailsExpanded = Boolean(expandedPartnerDetails[partner.rowId]);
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
                            if (sanitizePlatformEpisodesPerAir(partner.episodesPerAir)) {
                              summaryParts.push(`${sanitizePlatformEpisodesPerAir(partner.episodesPerAir)} eps/airing`);
                            }
                            if (summaryParts.length === 0 && partner.label?.trim()) {
                              summaryParts.push(partner.label.trim());
                            }
                            const summaryText = summaryParts.join(' • ');
                            const isAiringPill = partner.status === 'Airing';
                            const isUpcomingPill = partner.status === 'Upcoming';

                            return (
                              <div className="space-y-2">
                                <button
                                  type="button"
                                  data-testid={`modal-partner-toggle-${idx}`}
                                  aria-expanded={isDetailsExpanded}
                                  onClick={() =>
                                    setExpandedPartnerDetails((prev) => ({
                                      ...prev,
                                      [partner.rowId]: !prev[partner.rowId],
                                    }))
                                  }
                                  className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)]/80 hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                    <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                                      Schedule &amp; Status Details
                                    </span>
                                    {!isDetailsExpanded && summaryText && (
                                      <span
                                        data-testid={`modal-partner-summary-${idx}`}
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold truncate max-w-[200px] ${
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
                                    <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                  )}
                                </button>

                                {isDetailsExpanded && (
                                  <div
                                    data-testid={`modal-partner-details-${idx}`}
                                    className="space-y-2 pt-1.5 px-2.5 pb-2 rounded-lg bg-[var(--bg-surface)]/40 border border-[var(--border-subtle)]/70"
                                  >
                                    {/* 1. Optional label */}
                                    <input
                                      type="text"
                                      value={partner.label || ''}
                                      data-testid={`modal-partner-label-${idx}`}
                                      onChange={(e) => updateStreamingPartner(idx, 'label', e.target.value)}
                                      maxLength={80}
                                      placeholder="Optional label (e.g. S1, Tamil Playlist)"
                                      aria-label={`Optional label for ${activePlatformLabel} link ${idx + 1}`}
                                      className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                    />

                                    {/* 2–5. Status, Broadcast Day, Broadcast Time, Starting Episode # */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <select
                                        value={partner.status || ''}
                                        data-testid={`modal-partner-status-${idx}`}
                                        aria-label={`Airing status for ${activePlatformLabel} link ${idx + 1}`}
                                        onChange={(e) => updateStreamingPartner(idx, 'status', e.target.value)}
                                        className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer"
                                      >
                                        <option value="">Status: Default (Anime)</option>
                                        <option value="Upcoming">Status: Upcoming</option>
                                        <option value="Airing">Status: Airing</option>
                                        <option value="Completed">Status: Completed</option>
                                        <option value="Partial">Status: Partial</option>
                                      </select>
                                      <select
                                        value={partner.broadcastDay || ''}
                                        data-testid={`modal-partner-day-${idx}`}
                                        aria-label={`Broadcast day for ${activePlatformLabel} link ${idx + 1}`}
                                        onChange={(e) => updateStreamingPartner(idx, 'broadcastDay', e.target.value)}
                                        className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer"
                                      >
                                        <option value="">Broadcast Day (Optional)</option>
                                        {SCHEDULE_DAY_OPTIONS.map((dayOpt) => (
                                          <option key={dayOpt.value} value={dayOpt.value}>{dayOpt.label}</option>
                                        ))}
                                      </select>
                                      <input
                                        type="text"
                                        value={partner.broadcastTime || ''}
                                        data-testid={`modal-partner-time-${idx}`}
                                        onChange={(e) => updateStreamingPartner(idx, 'broadcastTime', e.target.value)}
                                        maxLength={40}
                                        placeholder="Broadcast Time (e.g. 05:30 PM IST)"
                                        aria-label={`Broadcast time for ${activePlatformLabel} link ${idx + 1}`}
                                        className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                      />
                                      <input
                                        type="number"
                                        min={1}
                                        max={5000}
                                        value={partner.startEpisode || ''}
                                        data-testid={`modal-partner-start-ep-${idx}`}
                                        onChange={(e) => updateStreamingPartner(idx, 'startEpisode', e.target.value)}
                                        placeholder="Start from Episode # (e.g., 13 for S2, 391 for Shippuden)"
                                        aria-label={`Starting episode number for ${activePlatformLabel} link ${idx + 1}`}
                                        className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                      />
                                    </div>

                                    {/* 6. Note */}
                                    <input
                                      type="text"
                                      value={partner.note || ''}
                                      data-testid={`modal-partner-note-${idx}`}
                                      onChange={(e) => updateStreamingPartner(idx, 'note', e.target.value)}
                                      maxLength={160}
                                      placeholder="Note (e.g. Hindi only; S3 actively airing)"
                                      aria-label={`Airing note for ${activePlatformLabel} link ${idx + 1}`}
                                      className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                    />

                                    {/* Advanced Schedule Episode Tracking (Upcoming & Airing Platforms) */}
                                    {(partner.status === 'Upcoming' ||
                                      partner.status === 'Airing' ||
                                      (!partner.status &&
                                        (statusState === 'Upcoming' ||
                                          statusState === 'Airing' ||
                                          statusState === 'Ongoing')) ||
                                      Boolean(
                                        partner.seasonLabel ||
                                          partner.airingStartDate ||
                                          partner.currentEpisode ||
                                          partner.episodeOffset ||
                                          partner.episodesPerAir
                                      )) && (
                                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1.5 border-t border-[var(--border-subtle)]/60">
                                        <label className="flex flex-col gap-0.5">
                                          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                            Season Label
                                          </span>
                                          <input
                                            type="text"
                                            value={partner.seasonLabel || ''}
                                            maxLength={24}
                                            data-testid={`modal-partner-season-label-${idx}`}
                                            onChange={(e) =>
                                              updateStreamingPartner(idx, 'seasonLabel', e.target.value)
                                            }
                                            onBlur={(e) => {
                                              const normalized = normalizeBareSeasonNumber(e.target.value);
                                              if (normalized !== e.target.value) {
                                                updateStreamingPartner(idx, 'seasonLabel', normalized);
                                              }
                                            }}
                                            placeholder="e.g. S3"
                                            aria-label={`Season label for ${activePlatformLabel} link ${idx + 1}`}
                                            className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                          />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                            Start Date
                                          </span>
                                          <input
                                            type="date"
                                            value={partner.airingStartDate || ''}
                                            data-testid={`modal-partner-start-date-${idx}`}
                                            onChange={(e) =>
                                              updateStreamingPartner(idx, 'airingStartDate', e.target.value)
                                            }
                                            aria-label={`Airing start date for ${activePlatformLabel} link ${idx + 1}`}
                                            className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                                          />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                            EPS / AIRING
                                          </span>
                                          <input
                                            type="number"
                                            min={1}
                                            max={24}
                                            value={partner.episodesPerAir || ''}
                                            data-testid={`modal-partner-eps-per-air-${idx}`}
                                            onChange={(e) =>
                                              updateStreamingPartner(idx, 'episodesPerAir', e.target.value)
                                            }
                                            placeholder="1"
                                            aria-label={`Episodes per airing for ${activePlatformLabel} link ${idx + 1}`}
                                            className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                          />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                            Current Ep #
                                          </span>
                                          <input
                                            type="number"
                                            min={1}
                                            max={5000}
                                            value={partner.currentEpisode || ''}
                                            data-testid={`modal-partner-current-ep-${idx}`}
                                            onChange={(e) =>
                                              updateStreamingPartner(idx, 'currentEpisode', e.target.value)
                                            }
                                            placeholder="Auto"
                                            aria-label={`Current episode override for ${activePlatformLabel} link ${idx + 1}`}
                                            className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                          />
                                        </label>
                                        <label className="flex flex-col gap-0.5">
                                          <span className="text-[9px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                                            Delay Offset
                                          </span>
                                          <input
                                            type="number"
                                            min={-500}
                                            max={500}
                                            value={partner.episodeOffset || ''}
                                            data-testid={`modal-partner-ep-offset-${idx}`}
                                            onChange={(e) =>
                                              updateStreamingPartner(idx, 'episodeOffset', e.target.value)
                                            }
                                            placeholder="0"
                                            aria-label={`Episode delay offset for ${activePlatformLabel} link ${idx + 1}`}
                                            className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                                          />
                                        </label>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          {/* Per-Platform Language Selection Checkboxes */}
                          {streamingPartners.length > 1 && (
                            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                                  Languages on {activePlatformLabel}
                                  {partner.label?.trim() ? ` (${partner.label.trim()})` : ''}
                                </span>
                                <span className="text-[10px] text-[var(--accent-primary)] font-semibold truncate max-w-[55%]">
                                  {partner.languages && partner.languages.length > 0
                                    ? partner.languages.join(', ')
                                    : 'Select dubs'}
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {PLATFORM_LANGS.map((lang) => {
                                  const isChecked = Array.isArray(partner.languages) && partner.languages.includes(lang);
                                  return (
                                    <button
                                      key={`${partner.rowId}_lang_${lang}`}
                                      type="button"
                                      role="checkbox"
                                      aria-checked={isChecked}
                                      onClick={() => toggleLangForPartner(idx, lang)}
                                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors duration-150 cursor-pointer select-none ${
                                        isChecked
                                          ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-bold border border-[var(--accent-primary)]'
                                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                                      }`}
                                    >
                                      <span
                                        aria-hidden="true"
                                        className={`w-3 h-3 rounded flex items-center justify-center text-[9px] font-black border ${
                                          isChecked
                                            ? 'bg-[var(--bg-canvas)] text-[var(--accent-primary)] border-[var(--bg-canvas)]'
                                            : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-transparent'
                                        }`}
                                      >
                                        ✓
                                      </span>
                                      <span>{lang}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Broadcast Metadata Grid (Type, Status, Broadcast Day, Broadcast Time, Airing Start Date) */}
                {(() => {
                  const showScheduleFields =
                    statusState === 'Airing' || statusState === 'Ongoing' || statusState === 'Upcoming';
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-[var(--text-primary)] mb-1">Type</label>
                          <select 
                            value={formData.type || type || 'TV Series'} 
                            onChange={(e) => {
                              const newType = e.target.value;
                              setFormData((prev: any) => ({ ...prev, type: newType }));
                              setType(newType);
                              if (newType === 'Movie') {
                                setStatusState('Completed');
                                setReleaseDay('');
                                setBroadcastTime('');
                                setMainAiringStartDate('');
                                setCurrentSeason('');
                                setCurrentlyAiringEpisode('');
                                setFormData((prev: any) => ({ ...prev, status: 'Completed', airing_status: 'Completed' }));
                              }
                            }}
                            className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer text-xs transition-colors duration-180"
                          >
                            <option value="TV Series">TV Series</option>
                            <option value="Movie">Movie</option>
                            <option value="OVA/Special">OVA/Special</option>
                          </select>
                        </div>

                        <div>
                          <label className="block font-bold text-[var(--text-primary)] mb-1">Status</label>
                          <select
                            aria-label="Anime Status"
                            data-testid="modal-main-status"
                            value={statusState}
                            onChange={(e) => {
                              const newStatus = e.target.value;
                              setStatusState(newStatus);
                              if (newStatus !== 'Airing' && newStatus !== 'Ongoing' && newStatus !== 'Upcoming') {
                                setReleaseDay('');
                                setBroadcastTime('');
                                setMainAiringStartDate('');
                                setCurrentSeason('');
                                setCurrentlyAiringEpisode('');
                              } else if (newStatus === 'Upcoming') {
                                setCurrentSeason('');
                                setCurrentlyAiringEpisode('');
                              }
                              setFormData((prev: any) => ({ ...prev, status: newStatus, airing_status: newStatus }));
                            }}
                            className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer text-xs transition-colors duration-180"
                          >
                            <option value="Airing">Airing</option>
                            <option value="Completed">Completed</option>
                            <option value="Ongoing">Ongoing (Simulcast)</option>
                            <option value="Upcoming">Upcoming</option>
                          </select>
                        </div>

                        {showScheduleFields && (
                          <div>
                            <label className="block font-bold text-[var(--text-primary)] mb-1">Broadcast Day</label>
                            <select
                              value={releaseDay}
                              onChange={(e) => setReleaseDay(e.target.value)}
                              aria-label="Broadcast Day"
                              className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer text-xs transition-colors duration-180"
                            >
                              <option value="">TBA / Unscheduled</option>
                              {SCHEDULE_DAY_OPTIONS.map((day) => (
                                <option key={day.value} value={day.value}>{day.label}</option>
                              ))}
                            </select>
                          </div>
                        )}

                        {showScheduleFields && (
                          <div>
                            <label className="block font-bold text-[var(--text-primary)] mb-1">Broadcast Time (IST)</label>
                            <input
                              type="text"
                              value={broadcastTime}
                              onChange={(e) => setBroadcastTime(e.target.value)}
                              placeholder="e.g. 08:30 PM IST"
                              aria-label="Broadcast Time"
                              maxLength={40}
                              className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[12px] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)] transition-colors duration-180"
                            />
                          </div>
                        )}
                      </div>

                      {showScheduleFields && (
                        <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <label
                              htmlFor="modal-main-airing-start-date"
                              className="block font-bold text-[var(--text-primary)] text-xs"
                            >
                              Airing Start Date (IST)
                            </label>
                            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              Auto-flips from Upcoming to Airing on this date in IST and starts episode counting automatically.
                            </p>
                          </div>
                          <input
                            id="modal-main-airing-start-date"
                            type="date"
                            value={mainAiringStartDate}
                            data-testid="modal-main-airing-start-date"
                            aria-label="Airing Start Date (IST)"
                            onChange={(e) => setMainAiringStartDate(e.target.value)}
                            className="sm:w-48 min-h-[40px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[10px] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)] shrink-0"
                          />
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Currently Airing Box */}
                {(statusState === 'Airing' || statusState === 'Ongoing') && (
                  <div className="bg-[var(--bg-elevated)] border border-[#F9C876]/35 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-[#F9C876] text-xs font-bold uppercase tracking-wider">
                        <Sparkles className="w-4 h-4 text-[#F9C876]" />
                        <span>Currently Airing Details</span>
                      </div>
                      <span className="w-2 h-2 rounded-full bg-[#F9C876]" />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--text-primary)] mb-1">Current Season</label>
                        <input
                          type="text"
                          value={currentSeason}
                          data-testid="modal-current-season"
                          aria-label="Current Season"
                          onChange={(e) => {
                            hasEditedCurrentSeasonRef.current = true;
                            setCurrentSeason(e.target.value);
                          }}
                          onBlur={(e) => {
                            const normalized = normalizeBareSeasonNumber(e.target.value);
                            if (normalized !== e.target.value) {
                              hasEditedCurrentSeasonRef.current = true;
                              setCurrentSeason(normalized);
                            }
                          }}
                          placeholder="e.g. Season 2"
                          className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[#F9C876] rounded-xl px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--text-primary)] mb-1">Live Episode</label>
                        <input
                          type="number"
                          min={1}
                          max={5000}
                          value={currentlyAiringEpisode}
                          data-testid="modal-live-episode"
                          aria-label="Live Episode"
                          onChange={(e) => {
                            hasEditedLiveEpisodeRef.current = true;
                            setCurrentlyAiringEpisode(e.target.value === '' ? '' : parseInt(e.target.value, 10) || '');
                          }}
                          placeholder="e.g. 5"
                          className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[#F9C876] rounded-xl px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Mixed Entries Section */}
                <div className="space-y-3">
                  <label className="block font-bold text-[var(--text-primary)] mb-1 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Tv className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                      <span>Mixed Entries (Seasons, OVAs, Movies)</span>
                    </div>
                    <button 
                      type="button" 
                      onClick={addEntry}
                      className="text-[11px] text-[var(--accent-primary)] font-bold hover:text-[var(--accent-hover)] flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Entry
                    </button>
                  </label>

                  <div className="space-y-2.5">
                    {seasonDetails.map((entry, idx) => (
                      <div key={`season_entry_${idx}`} className="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl p-3 space-y-2.5">
                        <div className="grid grid-cols-12 gap-2">
                          <div className="col-span-4">
                            <select
                              aria-label={`Entry ${idx + 1} type`}
                              value={entry.type}
                              onChange={(e) => updateEntryField(idx, 'type', e.target.value)}
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2 py-1.5 text-[11px] text-[var(--text-primary)] outline-none cursor-pointer"
                            >
                              {SEASON_ENTRY_TYPE_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-3">
                            <input
                              type="text"
                              value={entry.label}
                              onChange={(e) => updateEntryField(idx, 'label', e.target.value)}
                              placeholder="Season #"
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2 py-1.5 text-[11px] text-[var(--text-primary)] outline-none"
                            />
                          </div>
                          <div className="col-span-3">
                            <input
                              type="number"
                              min={0}
                              aria-label={`Entry ${idx + 1} episodes`}
                              data-testid={`modal-entry-episodes-${idx}`}
                              value={entry.episodeCount}
                              onChange={(e) => updateEntryField(idx, 'episodeCount', e.target.value)}
                              placeholder={entry.status === 'Upcoming' ? 'TBA (0)' : 'Eps'}
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2 py-1.5 text-[11px] text-[var(--text-primary)] outline-none"
                            />
                          </div>
                          <div className="col-span-2 flex justify-center items-center">
                            {seasonDetails.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeEntry(idx)}
                                className="p-1.5 rounded-xl text-[var(--text-secondary)] hover:text-[#F87171] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Optional Custom Display Title (Arc Name), Release Year & Per-Season Status */}
                        <div className="grid grid-cols-12 gap-2">
                          <div className="col-span-12 sm:col-span-5">
                            <input
                              type="text"
                              aria-label={`Entry ${idx + 1} display title`}
                              value={entry.displayTitle}
                              onChange={(e) => updateEntryField(idx, 'displayTitle', e.target.value)}
                              placeholder="Custom Arc / Display Title (opt)"
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                            />
                          </div>
                          <div className="col-span-6 sm:col-span-3">
                            <input
                              type="number"
                              min={1960}
                              max={2035}
                              aria-label={`Entry ${idx + 1} release year`}
                              data-testid={`modal-entry-year-${idx}`}
                              value={entry.releaseYear}
                              onChange={(e) => updateEntryField(idx, 'releaseYear', e.target.value)}
                              placeholder="Year (opt)"
                              className="w-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
                            />
                          </div>
                          <div className="col-span-6 sm:col-span-4">
                            <select
                              aria-label={`Entry ${idx + 1} status`}
                              data-testid={`modal-entry-status-${idx}`}
                              value={entry.status}
                              onChange={(e) => updateEntryField(idx, 'status', e.target.value)}
                              className={`w-full rounded-xl px-2 py-1.5 text-[11px] font-bold outline-none cursor-pointer border transition-colors ${
                                entry.status === 'Upcoming'
                                  ? 'bg-amber-500/15 border-amber-500/45 text-amber-700 dark:text-amber-300'
                                  : entry.status === 'Airing'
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
                          </div>
                        </div>

                        {entry.status === 'Upcoming' && (
                          <div
                            data-testid={`modal-entry-upcoming-hint-${idx}`}
                            className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2"
                          >
                            <span>Upcoming season · Episodes optional (TBA)</span>
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-extrabold uppercase tracking-wide">
                              TBA
                            </span>
                          </div>
                        )}

                        {/* Language Pill Toggles */}
                        <div>
                          <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block mb-1">Available Languages:</span>
                          <div className="flex flex-wrap gap-1.5">
                            {ALL_LANGS.map(sl => {
                              const isSel = entry.languages.includes(sl);
                              return (
                                <button
                                  key={sl}
                                  type="button"
                                  role="checkbox"
                                  aria-checked={isSel}
                                  onClick={() => toggleLangForEntry(idx, sl)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors duration-150 cursor-pointer ${
                                    isSel
                                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-bold border border-[var(--accent-primary)]'
                                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                                  }`}
                                >
                                  {sl}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {entry.type === 'TV Season' && (
                          <SeasonPartsEditorSection
                            seasonIndex={idx}
                            parts={entry.parts || []}
                            defaultLanguages={entry.languages || []}
                            compact
                            onChange={(nextParts) => updateEntryField(idx, 'parts', nextParts)}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Genres */}
                <div>
                  <label className="block font-bold text-[var(--text-primary)] mb-1.5 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span>Genres</span>
                      <span className="text-[10px] text-[var(--text-secondary)] font-normal">(Select all that apply)</span>
                    </span>
                    <span className="text-[10px] text-[var(--accent-primary)] font-bold">{genres.length} selected</span>
                  </label>
                  <div className="flex flex-wrap gap-2 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] max-h-48 overflow-y-auto no-scrollbar">
                    {AVAILABLE_GENRES.map((g) => {
                      const isSelected = genres.includes(g);
                      return (
                        <button
                          type="button"
                          key={g}
                          onClick={() => toggleGenre(g)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors duration-150 cursor-pointer flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border border-[var(--accent-primary)]'
                              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                          }`}
                        >
                          {isSelected && <span className="text-[var(--accent-on-primary)] text-xs font-black">✓</span>}
                          <span>{g}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Studio, Year, Rating */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-[var(--text-secondary)] mb-1">Studio</label>
                    <input
                      type="text"
                      value={studio}
                      onChange={(e) => setStudio(e.target.value)}
                      placeholder="e.g. Ufotable"
                      className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] text-xs outline-none transition-colors duration-180"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[var(--text-secondary)] mb-1">Year</label>
                    <input
                      type="number"
                      value={releaseYear}
                      onChange={(e) => setReleaseYear(e.target.value === '' ? '' : parseInt(e.target.value) || '')}
                      placeholder="2025"
                      className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] text-xs outline-none transition-colors duration-180"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[var(--text-secondary)] mb-1">Rating</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={rating}
                      onChange={(e) => setRating(e.target.value === '' ? '' : parseFloat(e.target.value))}
                      placeholder="8.5"
                      className="w-full min-h-[44px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] rounded-[12px] px-3 py-2 text-[var(--text-primary)] text-xs outline-none transition-colors duration-180"
                    />
                  </div>
                </div>

                {/* Mobile-Friendly Per-Language Dub Matrix Editor (Admin Edit Mode Only, Lazy-Loaded) */}
                {isEditMode && isAdminSessionVerified && initialData?.id && (() => {
                  const seasonEpisodesMap: Record<number, number> = {};
                  mixedEntries.forEach((entry, idx) => {
                    const parsedSeason = parseInt(String(entry.seasonNumber || '').replace(/[^\d]/g, ''), 10);
                    const sNum = Number.isInteger(parsedSeason) && parsedSeason > 0 ? parsedSeason : idx + 1;
                    const parsedEps = parseInt(String(entry.episodes || ''), 10);
                    if (Number.isInteger(parsedEps) && parsedEps > 0) {
                      seasonEpisodesMap[sNum] = parsedEps;
                    }
                  });
                  const primaryPartnerName =
                    streamingPartners.find((p) => Boolean(p.name?.trim()))?.name?.trim() ||
                    (typeof initialData?.platform === 'string'
                      ? initialData.platform.split('|')[0]?.trim() || ''
                      : '');
                  const activeLanguages = Array.from(
                    new Set(
                      mixedEntries.flatMap((m) => (Array.isArray(m.languages) ? m.languages : []))
                    )
                  );
                  return (
                    <AdminAnimeDubMatrixSection
                      animeId={initialData.id}
                      defaultPlatform={primaryPartnerName}
                      seasonEpisodesMap={seasonEpisodesMap}
                      defaultLanguages={activeLanguages}
                    />
                  );
                })()}

                {/* Inline Cross-Field Auto-Check Warnings (Platform/URL, Title/Slug, Duplicates) */}
                {(() => {
                  const partnersForCheck = streamingPartners
                    .filter((p) => Boolean(p.url?.trim()) || (!isPublicSubmitMode && hasTouchedStreamingPartners))
                    .map((p) => ({ name: p.name, url: p.url }));
                  const modalWarnings = runAdminEditorCrossFieldChecks({
                    animeId: initialData?.id ?? null,
                    title,
                    slug: formData?.slug || initialData?.slug || '',
                    type: formData?.type || type || 'TV Series',
                    partners: partnersForCheck,
                    seasonEntries: mixedEntries.map((m) => ({
                      type: m.entryType,
                      entryType: m.entryType,
                      name: m.seasonNumber,
                      displayTitle: m.displayTitle,
                      seasonNumber: m.seasonNumber,
                    })),
                    existingCatalog,
                  });
                  if (modalWarnings.length === 0) return null;
                  return (
                    <div
                      data-testid="dub-modal-autocheck-warnings"
                      className="rounded-xl p-3.5 bg-amber-500/10 border border-amber-500/35 space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-amber-400 text-xs font-bold">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        <span>Auto-Check Warnings ({modalWarnings.length})</span>
                      </div>
                      <ul className="space-y-1 text-[11px] text-amber-200/90 leading-relaxed">
                        {modalWarnings.map((w) => (
                          <li key={w.id}>• {w.message}</li>
                        ))}
                      </ul>
                    </div>
                  );
                })()}

                {/* Strict Moderation Gate Card (Public Community Submit Only) */}
                {isPublicSubmitMode && (
                  <div className="rounded-xl p-4 bg-[var(--bg-elevated)] border border-[#F9C876]/35 space-y-1.5">
                    <div className="flex items-center gap-2 text-[#F9C876] text-xs font-bold">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>Strict Moderation Gate</span>
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      This submission will be saved with <span className="text-[#F9C876] font-bold">approval status: "pending"</span>. It will <span className="text-[#F87171] font-bold">NEVER</span> appear on the public website until approved by the admin.
                    </p>
                  </div>
                )}

              </form>
            )}
          </div>
        </div>

        {/* STICKY FOOTER BUTTON */}
        {!isSuccess && (
          <div className="shrink-0 p-4 sm:p-5 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)]">
            <button
              type="submit"
              form="dub-info-form"
              disabled={isSubmitting || !title.trim()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-gradient-to-r from-purple-700 via-violet-600 to-indigo-600 hover:from-purple-600 hover:via-violet-500 hover:to-indigo-500 text-white shadow-lg shadow-purple-600/25 font-black text-sm flex items-center justify-center gap-2.5 cursor-pointer transition-all duration-150 disabled:opacity-55 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <div className="flex items-center gap-2 text-white">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>
                    {isEditMode
                      ? 'Saving changes...'
                      : isAdminDirectMode
                        ? 'Publishing anime...'
                        : t('forms:submitDub.submitting', 'Submitting...')}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2.5">
                  <Send className="w-4 h-4" />
                  <span>
                    {isEditMode
                      ? 'Save Anime Changes'
                      : isAdminDirectMode
                        ? 'Publish Anime to Catalog'
                        : t('forms:submitDub.submitCta', 'Submit for Review')}
                  </span>
                </div>
              )}
            </button>
          </div>
        )}

      </motion.div>
    </div>
  );
};
