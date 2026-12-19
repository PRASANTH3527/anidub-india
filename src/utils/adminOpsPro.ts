/**
 * Pure Domain Logic, Validators & Normalizers for AniDub India — Admin Dashboard 2.0 (Phase 2: Content Operations Pro)
 *
 * Shared across Cloudflare Pages Functions (/api/admin/*), React Admin Workspace components, and unit tests.
 */

import { isTvBroadcastPlatformName } from './ottHub';

export type DubAvailabilityStatus =
  | 'complete'
  | 'partial'
  | 'ongoing'
  | 'discontinued'
  | 'announced'
  | 'unavailable'
  | 'unverified';

export const VALID_DUB_AVAILABILITY_STATUSES: readonly DubAvailabilityStatus[] = [
  'complete',
  'partial',
  'ongoing',
  'discontinued',
  'announced',
  'unavailable',
  'unverified',
] as const;

export interface DubMatrixLanguageMeta {
  code: string;
  name: string;
  nativeName: string;
  primary: boolean;
}

export const DUB_MATRIX_LANGUAGES: readonly DubMatrixLanguageMeta[] = [
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', primary: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', primary: true },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', primary: true },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', primary: true },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', primary: true },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', primary: true },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', primary: false },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', primary: false },
] as const;

export function languageCodeToName(codeOrName: string): string {
  const clean = String(codeOrName || '').trim().toLowerCase();
  const found = DUB_MATRIX_LANGUAGES.find(
    (l) => l.code.toLowerCase() === clean || l.name.toLowerCase() === clean
  );
  return found ? found.name : String(codeOrName || '').trim();
}

export function languageNameToCode(nameOrCode: string): string {
  const clean = String(nameOrCode || '').trim().toLowerCase();
  const found = DUB_MATRIX_LANGUAGES.find(
    (l) => l.name.toLowerCase() === clean || l.code.toLowerCase() === clean
  );
  return found ? found.code : clean;
}

export interface DubMatrixRowInput {
  id?: number;
  anime_id: string | number;
  season_number?: number;
  language_code: string;
  platform_name?: string | null;
  region?: string;
  dubbed_episodes?: number | string | null;
  total_episodes?: number | string | null;
  availability_status?: string;
  source_url?: string | null;
  evidence_note?: string | null;
  verified_at?: string | null;
  verified_by?: string | null;
  updated_at?: string;
}

export interface NormalizedDubMatrixRow {
  anime_id: string;
  season_number: number;
  language_code: string;
  platform_name: string;
  region: string;
  dubbed_episodes: number | null;
  total_episodes: number | null;
  availability_status: DubAvailabilityStatus;
  source_url: string | null;
  evidence_note: string | null;
  verified_at: string | null;
  verified_by: string | null;
}

/**
 * Distinguishes 0 episodes (explicit 0) from unknown/NULL (empty string, undefined, null).
 */
export function parseNullableEpisodeCount(val: unknown): {
  ok: boolean;
  value: number | null;
  error?: string;
} {
  if (val === null || val === undefined || val === '') {
    return { ok: true, value: null };
  }
  if (typeof val === 'string' && val.trim() === '') {
    return { ok: true, value: null };
  }
  const num = Number(val);
  if (!Number.isInteger(num) || num < 0 || num > 5000) {
    return {
      ok: false,
      value: null,
      error: 'Episode count must be a non-negative integer (0–5000) or left blank for unknown.',
    };
  }
  return { ok: true, value: num };
}

/**
 * Validates a Dub Matrix row, enforcing that:
 * - 0 episodes is preserved distinctly from NULL/unknown
 * - 'complete' status is never allowed without verified positive dubbed_episodes == total_episodes
 * - dubbed_episodes never exceeds total_episodes
 */
export function validateDubMatrixEntry(
  input: DubMatrixRowInput
): { ok: true; data: NormalizedDubMatrixRow } | { ok: false; error: string } {
  const animeId = String(input.anime_id ?? '').trim();
  if (!animeId) {
    return { ok: false, error: 'anime_id is required for dub matrix entry.' };
  }

  const seasonNum =
    input.season_number !== undefined && input.season_number !== null
      ? Number(input.season_number)
      : 1;
  if (!Number.isInteger(seasonNum) || seasonNum < 1 || seasonNum > 100) {
    return { ok: false, error: 'season_number must be an integer between 1 and 100.' };
  }

  const langCode = languageNameToCode(input.language_code);
  if (!langCode) {
    return { ok: false, error: 'language_code is required.' };
  }

  const rawStatus = String(input.availability_status || 'unverified')
    .trim()
    .toLowerCase() as DubAvailabilityStatus;
  if (!VALID_DUB_AVAILABILITY_STATUSES.includes(rawStatus)) {
    return {
      ok: false,
      error: `Invalid availability_status "${rawStatus}". Must be one of: ${VALID_DUB_AVAILABILITY_STATUSES.join(', ')}.`,
    };
  }

  const dubbedParsed = parseNullableEpisodeCount(input.dubbed_episodes);
  if (!dubbedParsed.ok) {
    return { ok: false, error: `dubbed_episodes: ${dubbedParsed.error}` };
  }

  const totalParsed = parseNullableEpisodeCount(input.total_episodes);
  if (!totalParsed.ok) {
    return { ok: false, error: `total_episodes: ${totalParsed.error}` };
  }

  const dubbedEpisodes = dubbedParsed.value;
  const totalEpisodes = totalParsed.value;

  if (
    dubbedEpisodes !== null &&
    totalEpisodes !== null &&
    totalEpisodes > 0 &&
    dubbedEpisodes > totalEpisodes
  ) {
    return {
      ok: false,
      error: `Dubbed episodes (${dubbedEpisodes}) cannot exceed total episodes (${totalEpisodes}).`,
    };
  }

  // Never allow 'complete' status without verified episode counts supporting completion
  if (rawStatus === 'complete') {
    if (dubbedEpisodes === null || totalEpisodes === null || totalEpisodes <= 0) {
      return {
        ok: false,
        error:
          'Cannot mark dub status as "Complete" without specifying both dubbed_episodes and total_episodes (> 0). Use "Partial", "Announced", or "Unverified" instead.',
      };
    }
    if (dubbedEpisodes < totalEpisodes) {
      return {
        ok: false,
        error: `Cannot mark dub status as "Complete" when dubbed_episodes (${dubbedEpisodes}) is less than total_episodes (${totalEpisodes}). Use "Partial" instead.`,
      };
    }
  }

  if (rawStatus === 'unavailable' && dubbedEpisodes !== null && dubbedEpisodes > 0) {
    return {
      ok: false,
      error: 'Cannot mark dub status as "Unavailable" when dubbed_episodes is greater than 0.',
    };
  }

  const platformName = String(input.platform_name ?? '').trim();
  const region = String(input.region || 'IN').trim().toUpperCase() || 'IN';
  const sourceUrl = input.source_url ? String(input.source_url).trim() : null;
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
    return {
      ok: false,
      error: 'Official source_url must start with http:// or https://',
    };
  }

  const evidenceNote = input.evidence_note ? String(input.evidence_note).trim().slice(0, 500) : null;
  const verifiedAt = input.verified_at ? String(input.verified_at).trim() : null;
  const verifiedBy = input.verified_by ? String(input.verified_by).trim() : null;

  return {
    ok: true,
    data: {
      anime_id: animeId,
      season_number: seasonNum,
      language_code: langCode,
      platform_name: platformName,
      region,
      dubbed_episodes: dubbedEpisodes,
      total_episodes: totalEpisodes,
      availability_status: rawStatus,
      source_url: sourceUrl || null,
      evidence_note: evidenceNote || null,
      verified_at: verifiedAt,
      verified_by: verifiedBy,
    },
  };
}

export type AnimeEditorTabId =
  | 'identity'
  | 'artwork'
  | 'metadata'
  | 'dubs'
  | 'seasons'
  | 'translations'
  | 'publish';

export interface AdminActivityLogItem {
  id: number;
  actor_id: string;
  actor_email?: string | null;
  action: string;
  action_type?: string;
  entity_type: string;
  entity_id: string;
  summary?: string | null;
  diff_json?: string | Record<string, any> | null;
  created_at: string;
}

/**
 * ELIGIBLE EXTERNAL METADATA AUTO-FILL CANDIDATE
 * Strictly excludes Indian dub languages, Indian OTT platforms, regional dubbed episode counts, or Indian release dates.
 */
export interface ExternalMetadataCandidate {
  externalId: string;
  provider: 'anilist' | 'jikan';
  title: string;
  alternativeTitles: string[];
  posterUrl: string;
  bannerUrl: string;
  releaseYear: number | null;
  year: number | null;
  format: 'TV Series' | 'Movie' | 'OVA' | 'ONA' | 'Special';
  studio: string;
  genres: string[];
  episodesCount: number | null;
  episodes: number | null;
  synopsis: string;
}

export function stripHtmlTags(raw: unknown): string {
  if (!raw) return '';
  return String(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\[Written by MAL Rewrite\]/gi, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function mapExternalFormat(rawFormat: unknown): ExternalMetadataCandidate['format'] {
  const up = String(rawFormat || '').trim().toUpperCase();
  if (up === 'MOVIE') return 'Movie';
  if (up === 'OVA') return 'OVA';
  if (up === 'ONA') return 'ONA';
  if (up === 'SPECIAL' || up === 'MUSIC') return 'Special';
  return 'TV Series';
}

export function normalizeAniListCandidate(media: Record<string, any>): ExternalMetadataCandidate {
  const titleObj = media?.title || {};
  const primaryTitle = String(
    titleObj.english || titleObj.romaji || titleObj.native || 'Untitled'
  ).trim();

  const altSet = new Set<string>();
  if (titleObj.romaji && titleObj.romaji !== primaryTitle) altSet.add(String(titleObj.romaji).trim());
  if (titleObj.english && titleObj.english !== primaryTitle) altSet.add(String(titleObj.english).trim());
  if (titleObj.native && titleObj.native !== primaryTitle) altSet.add(String(titleObj.native).trim());
  if (Array.isArray(media?.synonyms)) {
    for (const syn of media.synonyms.slice(0, 4)) {
      if (syn && String(syn).trim() !== primaryTitle) altSet.add(String(syn).trim());
    }
  }

  const studioNodes = media?.studios?.nodes || [];
  const primaryStudio =
    Array.isArray(studioNodes) && studioNodes.length > 0 && studioNodes[0]?.name
      ? String(studioNodes[0].name).trim()
      : '';

  const year =
    Number(media?.seasonYear || media?.startDate?.year) > 1900
      ? Number(media?.seasonYear || media?.startDate?.year)
      : null;

  const episodes =
    Number.isInteger(Number(media?.episodes)) && Number(media?.episodes) > 0
      ? Number(media.episodes)
      : null;

  return {
    externalId: `anilist:${String(media?.id || '')}`,
    provider: 'anilist',
    title: primaryTitle,
    alternativeTitles: Array.from(altSet).filter(Boolean),
    posterUrl: String(media?.coverImage?.extraLarge || media?.coverImage?.large || '').trim(),
    bannerUrl: String(media?.bannerImage || '').trim(),
    releaseYear: year,
    year,
    format: mapExternalFormat(media?.format),
    studio: primaryStudio,
    genres: Array.isArray(media?.genres)
      ? media.genres.map((g: unknown) => String(g || '').trim()).filter(Boolean)
      : [],
    episodesCount: episodes,
    episodes,
    synopsis: stripHtmlTags(media?.description),
  };
}

export function normalizeJikanCandidate(item: Record<string, any>): ExternalMetadataCandidate {
  const primaryTitle = String(
    item?.title_english || item?.title || item?.title_japanese || 'Untitled'
  ).trim();

  const altSet = new Set<string>();
  if (item?.title && item.title !== primaryTitle) altSet.add(String(item.title).trim());
  if (item?.title_japanese && item.title_japanese !== primaryTitle) {
    altSet.add(String(item.title_japanese).trim());
  }
  if (Array.isArray(item?.title_synonyms)) {
    for (const syn of item.title_synonyms.slice(0, 4)) {
      if (syn && String(syn).trim() !== primaryTitle) altSet.add(String(syn).trim());
    }
  }

  const studios = Array.isArray(item?.studios) ? item.studios : [];
  const primaryStudio = studios.length > 0 && studios[0]?.name ? String(studios[0].name).trim() : '';

  const rawYear = Number(item?.year || item?.aired?.prop?.from?.year);
  const year = rawYear > 1900 ? rawYear : null;
  const episodes =
    Number.isInteger(Number(item?.episodes)) && Number(item?.episodes) > 0
      ? Number(item.episodes)
      : null;

  const genres = Array.isArray(item?.genres)
    ? item.genres.map((g: any) => String(g?.name || '').trim()).filter(Boolean)
    : [];

  return {
    externalId: `mal:${String(item?.mal_id || '')}`,
    provider: 'jikan',
    title: primaryTitle,
    alternativeTitles: Array.from(altSet).filter(Boolean),
    posterUrl: String(
      item?.images?.webp?.large_image_url ||
        item?.images?.jpg?.large_image_url ||
        item?.images?.jpg?.image_url ||
        ''
    ).trim(),
    bannerUrl: String(item?.trailer?.images?.maximum_image_url || '').trim(),
    releaseYear: year,
    year,
    format: mapExternalFormat(item?.type),
    studio: primaryStudio,
    genres,
    episodesCount: episodes,
    episodes,
    synopsis: stripHtmlTags(item?.synopsis),
  };
}

export interface MetadataFieldDiffItem {
  field:
    | 'title'
    | 'alternative_titles'
    | 'cover_image'
    | 'banner_image'
    | 'year'
    | 'type'
    | 'studio'
    | 'genres'
    | 'episodes_count'
    | 'synopsis'
    | 'external_id';
  label: string;
  currentValue: string;
  fetchedValue: string;
  hasCurrentValue: boolean;
  defaultSelected: boolean;
}

export type MetadataFieldDiff = MetadataFieldDiffItem;

/**
 * Computes field-level diff items between current editor form values and fetched candidate.
 * Fields that already have a non-empty manual value default to `defaultSelected: false`
 * so manually edited fields are NEVER overwritten without explicit user approval.
 */
export function computeMetadataFieldDiffs(
  current: {
    title?: string;
    alternativeTitles?: string;
    alternative_titles?: string;
    posterUrl?: string;
    cover_image?: string;
    bannerUrl?: string;
    banner_image?: string;
    releaseYear?: string | number | null;
    year?: string | number | null;
    type?: string;
    studio?: string;
    genres?: string | string[];
    episodesCount?: string | number | null;
    episodes_count?: string | number | null;
    synopsis?: string;
    externalId?: string;
    external_id?: string;
  },
  candidate: ExternalMetadataCandidate
): MetadataFieldDiffItem[] {
  const currGenres = Array.isArray(current.genres)
    ? current.genres.join(', ')
    : String(current.genres || '').trim();
  const fetchedGenres = candidate.genres.join(', ');
  const currAltTitles = current.alternative_titles ?? current.alternativeTitles ?? '';
  const currCover = current.cover_image ?? current.posterUrl ?? '';
  const currBanner = current.banner_image ?? current.bannerUrl ?? '';
  const currYear = current.year ?? current.releaseYear ?? null;
  const currEpisodes = current.episodes_count ?? current.episodesCount ?? null;
  const currExternalId = current.external_id ?? current.externalId ?? '';

  const rawRows: Array<{
    field: MetadataFieldDiffItem['field'];
    label: string;
    currentVal: string;
    fetchedVal: string;
  }> = [
    {
      field: 'title',
      label: 'Official Title',
      currentVal: String(current.title || '').trim(),
      fetchedVal: candidate.title,
    },
    {
      field: 'alternative_titles',
      label: 'Alternative Titles',
      currentVal: String(currAltTitles).trim(),
      fetchedVal: candidate.alternativeTitles.join(' | '),
    },
    {
      field: 'cover_image',
      label: 'Poster Artwork URL',
      currentVal: String(currCover).trim(),
      fetchedVal: candidate.posterUrl,
    },
    {
      field: 'banner_image',
      label: 'Banner Artwork URL',
      currentVal: String(currBanner).trim(),
      fetchedVal: candidate.bannerUrl,
    },
    {
      field: 'year',
      label: 'Release Year',
      currentVal: currYear ? String(currYear).trim() : '',
      fetchedVal: candidate.releaseYear ? String(candidate.releaseYear) : '',
    },
    {
      field: 'type',
      label: 'Media Format',
      currentVal: String(current.type || '').trim(),
      fetchedVal: candidate.format,
    },
    {
      field: 'studio',
      label: 'Animation Studio',
      currentVal: String(current.studio || '').trim(),
      fetchedVal: candidate.studio,
    },
    {
      field: 'genres',
      label: 'Genres',
      currentVal: currGenres,
      fetchedVal: fetchedGenres,
    },
    {
      field: 'episodes_count',
      label: 'Original Episode Count',
      currentVal:
        currEpisodes !== null &&
        currEpisodes !== undefined &&
        String(currEpisodes).trim() !== ''
          ? String(currEpisodes).trim()
          : '',
      fetchedVal: candidate.episodesCount !== null ? String(candidate.episodesCount) : '',
    },
    {
      field: 'synopsis',
      label: 'English Synopsis',
      currentVal: String(current.synopsis || '').trim(),
      fetchedVal: candidate.synopsis,
    },
    {
      field: 'external_id',
      label: 'External Provider ID',
      currentVal: String(currExternalId).trim(),
      fetchedVal: candidate.externalId,
    },
  ];

  return rawRows
    .filter((r) => Boolean(r.fetchedVal))
    .map((r) => {
      const hasCurrentValue = Boolean(r.currentVal);
      return {
        field: r.field,
        label: r.label,
        currentValue: r.currentVal,
        fetchedValue: r.fetchedVal,
        hasCurrentValue,
        defaultSelected: !hasCurrentValue,
      };
    });
}

/**
 * DATA HEALTH & QA SCANNER
 */
export type QaIssueCategory =
  | 'missing_artwork'
  | 'non_imgbb_images'
  | 'missing_synopsis'
  | 'missing_platform_links'
  | 'duplicate_titles'
  | 'inconsistent_episodes'
  | 'unverified_dubs'
  | 'stale_verification';

export type DataHealthIssueCategory = QaIssueCategory;

export interface QaIssueDetail {
  category: QaIssueCategory;
  severity: 'critical' | 'warning';
  label: string;
  badges?: string[];
  detail: string;
  targetEditorTab:
    | 'identity'
    | 'artwork'
    | 'metadata'
    | 'dubs'
    | 'seasons';
}

export interface QaFlaggedIssueRow extends QaIssueDetail {
  animeId: string;
  title: string;
  slug: string;
  cover_image: string;
  rawRow?: Record<string, any>;
}

export interface QaFlaggedAnimeItem {
  animeId: string;
  title: string;
  slug: string;
  posterUrl: string;
  status: string;
  languages: string[];
  platform: string;
  lastVerifiedAt: string | null;
  rawRow?: Record<string, any>;
  issues: QaIssueDetail[];
}

export interface QaHealthScanReport {
  scannedAt: string;
  totalCatalogScanned: number;
  totalScanned: number;
  healthyCount: number;
  flaggedCount: number;
  categoryCounts: Record<QaIssueCategory, number>;
  countsByCategory: Record<QaIssueCategory, number>;
  items: QaFlaggedAnimeItem[];
  issues: QaFlaggedIssueRow[];
}

export type DataHealthScanReport = QaHealthScanReport;

const PLACEHOLDER_PLATFORM_TOKENS = new Set([
  '',
  'none',
  'n/a',
  'na',
  'null',
  'undefined',
  'unknown',
  'tba',
  'tbd',
  '-',
]);

export function isValidHttpWatchUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (!/^https?:\/\/\S+/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export type ImgbbImageCheckStatus =
  | 'valid'
  | 'page_link'
  | 'insecure_http'
  | 'external'
  | 'invalid';

export interface ImgbbImageCheckResult {
  status: ImgbbImageCheckStatus;
  isValid: boolean;
  hostLabel: string;
}

const VALID_IMGBB_IMAGE_HOSTS = new Set(['i.ibb.co', 'image.ibb.co']);
const IMGBB_PAGE_HOSTS = new Set(['ibb.co', 'www.ibb.co']);

/**
 * Checks whether an image URL is a direct HTTPS ImgBB asset hosted on
 * `i.ibb.co` or `image.ibb.co`. Strictly read-only classification.
 */
export function inspectImgbbImageUrl(rawUrl: unknown): ImgbbImageCheckResult {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return { status: 'invalid', isValid: false, hostLabel: 'empty' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      status: 'invalid',
      isValid: false,
      hostLabel: trimmed.startsWith('/') ? 'relative path' : 'invalid URL',
    };
  }
  const hostname = parsed.hostname.toLowerCase();
  const protocol = parsed.protocol.toLowerCase();

  if (protocol === 'https:' && VALID_IMGBB_IMAGE_HOSTS.has(hostname)) {
    return { status: 'valid', isValid: true, hostLabel: hostname };
  }
  if (IMGBB_PAGE_HOSTS.has(hostname)) {
    return {
      status: 'page_link',
      isValid: false,
      hostLabel: `${hostname} (page link)`,
    };
  }
  if (protocol === 'http:' && VALID_IMGBB_IMAGE_HOSTS.has(hostname)) {
    return {
      status: 'insecure_http',
      isValid: false,
      hostLabel: `http://${hostname} (use https://)`,
    };
  }
  if (protocol !== 'https:' && protocol !== 'http:') {
    return {
      status: 'invalid',
      isValid: false,
      hostLabel: protocol.replace(':', '') || 'invalid URL',
    };
  }
  return {
    status: 'external',
    isValid: false,
    hostLabel: hostname,
  };
}

function parsePlatformsDataArray(rawPlatformsData: unknown): Array<Record<string, any>> {
  if (!rawPlatformsData) return [];
  const normalizeEntry = (item: unknown): Record<string, any> | null => {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      return trimmed ? { name: trimmed, url: '' } : null;
    }
    if (item && typeof item === 'object') {
      return item as Record<string, any>;
    }
    return null;
  };

  if (Array.isArray(rawPlatformsData)) {
    return rawPlatformsData.map(normalizeEntry).filter((item): item is Record<string, any> => item !== null);
  }
  if (typeof rawPlatformsData === 'string') {
    const trimmed = rawPlatformsData.trim();
    if (!trimmed || trimmed === '[]' || trimmed === 'null') return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeEntry).filter((item): item is Record<string, any> => item !== null);
      }
      if (parsed && typeof parsed === 'object') {
        return Object.entries(parsed).map(([key, val]) => {
          if (typeof val === 'string') {
            return { name: key, url: val };
          }
          if (val && typeof val === 'object') {
            return { name: key, ...(val as Record<string, any>) };
          }
          return { name: key, url: '' };
        });
      }
    } catch {
      return [];
    }
  }
  return [];
}

function parsePlatformNamesList(rawPlatform: unknown): string[] {
  if (!rawPlatform) return [];
  const rawTokens: string[] = Array.isArray(rawPlatform)
    ? rawPlatform.map((v) => String(v ?? ''))
    : String(rawPlatform).split(/[|,]/);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const token of rawTokens) {
    const cleaned = token.trim();
    const lower = cleaned.toLowerCase();
    if (!cleaned || PLACEHOLDER_PLATFORM_TOKENS.has(lower)) continue;
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(cleaned);
    }
  }
  return result;
}

const EXEMPT_NON_OTT_SUBSTRINGS = [
  'sony yay',
  'hungama',
  'super hungama',
  'cartoon network',
  'pogo',
  'disney channel',
  'disney xd',
  'disney junior',
  'marvel hq',
  'sonic',
  'nickelodeon',
  'animax',
  'etv bal bharat',
  'chutti tv',
  'kushi tv',
  'kochu tv',
  'chintu tv',
  'gubbare',
  'discovery kids',
  'toonami',
  'jetix',
  'indian theatrical',
  'theatrical',
  'cinema',
  'pvr',
  'inox',
  'theatre',
  'theater',
];

export function isExemptNonOttPlatform(
  rawPlatformName: unknown,
  item?: Record<string, any>
): boolean {
  if (item && typeof item === 'object') {
    if (item.isTvBroadcast === true) return true;
    const itemType = String(item.deliveryType ?? item.type ?? '')
      .trim()
      .toLowerCase();
    if (
      itemType === 'tv' ||
      itemType === 'telecast' ||
      itemType === 'broadcast' ||
      itemType === 'theatrical' ||
      itemType === 'cinema'
    ) {
      return true;
    }
  }

  const raw = String(rawPlatformName ?? '').trim();
  if (!raw) return true;

  const cleaned = raw
    .toLowerCase()
    .replace(/[!.,+]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || PLACEHOLDER_PLATFORM_TOKENS.has(cleaned)) return true;

  // Explicit OTT streaming platforms that contain "TV" in their brand name
  if (cleaned === 'apple tv' || cleaned.startsWith('apple tv ')) {
    return false;
  }

  // Exact or word-boundary matches for short TV/cinema tokens (CN, TV, Nick, PVR, INOX)
  if (
    cleaned === 'cn' ||
    cleaned === 'tv' ||
    cleaned === 'nick' ||
    /\b(cn|nick|pvr|inox)\b/i.test(cleaned)
  ) {
    return true;
  }

  // Any platform name ending with "TV" (e.g., Hungama TV, Chutti TV, Kushi TV, Kochu TV, Chintu TV)
  if (/(^|\s)tv$/i.test(cleaned)) {
    return true;
  }

  // Any platform name containing Channel, Telecast, Broadcast, Theatrical, Cinema, Theatre, Theater
  if (
    /\b(channel|telecast|broadcast|theatrical|cinema|theatre|theater)s?\b/i.test(
      cleaned
    )
  ) {
    return true;
  }

  // Substring match against known TV channels & theatrical releases
  for (const sub of EXEMPT_NON_OTT_SUBSTRINGS) {
    if (cleaned.includes(sub)) {
      return true;
    }
  }

  return false;
}

export function findMissingPlatformLinksForRow(row: Record<string, any>): string[] {
  const platformsDataItems = parsePlatformsDataArray(
    row.platforms_data ?? row.platformsData ?? row.streaming_partners ?? row.streamingPartners
  );
  const platformsWithValidUrl = new Set<string>();
  const platformsSeenInData = new Set<string>();
  const validUrlsInPlatformsData = new Set<string>();
  const missingMap = new Map<string, string>();

  for (const item of platformsDataItems) {
    const rawName = String(
      item?.name ?? item?.platform ?? item?.provider ?? item?.title ?? item?.label ?? ''
    ).trim();
    if (!rawName) continue;
    const lowerName = rawName.toLowerCase();
    if (PLACEHOLDER_PLATFORM_TOKENS.has(lowerName)) continue;

    // Skip TV telecast channels and theatrical releases (they do not have clickable watch URLs)
    if (isExemptNonOttPlatform(rawName, item)) {
      platformsSeenInData.add(lowerName);
      continue;
    }

    platformsSeenInData.add(lowerName);
    const rawUrl =
      item?.url ?? item?.watch_url ?? item?.watchUrl ?? item?.link ?? item?.href ?? item?.streamUrl ?? '';

    if (isValidHttpWatchUrl(rawUrl)) {
      platformsWithValidUrl.add(lowerName);
      validUrlsInPlatformsData.add(String(rawUrl).trim());
      missingMap.delete(lowerName);
    } else if (!platformsWithValidUrl.has(lowerName)) {
      if (!missingMap.has(lowerName)) {
        missingMap.set(lowerName, rawName);
      }
    }
  }

  const textPlatforms = parsePlatformNamesList(row.platform ?? row.platforms);
  const ottTextPlatforms = textPlatforms.filter((pName) => !isExemptNonOttPlatform(pName));
  const ottPlatformsDataItems = platformsDataItems.filter((item) => {
    const rawName = String(
      item?.name ?? item?.platform ?? item?.provider ?? item?.title ?? item?.label ?? ''
    ).trim();
    return Boolean(rawName) && !isExemptNonOttPlatform(rawName, item);
  });

  const topLevelWatchUrl = String(
    row.watch_url ?? row.watchUrl ?? row.streamUrl ?? row.official_source_url ?? ''
  ).trim();
  const hasValidTopLevelWatchUrl = isValidHttpWatchUrl(topLevelWatchUrl);
  // A single top-level watch_url covers an unlisted OTT platform when no OTT entries exist in platforms_data
  // and only a single OTT platform is listed in `platform` (even if TV channels are also present).
  const canUseTopLevelWatchUrlFallback =
    hasValidTopLevelWatchUrl &&
    ottPlatformsDataItems.length === 0 &&
    ottTextPlatforms.length === 1 &&
    !validUrlsInPlatformsData.has(topLevelWatchUrl);

  for (const platformName of ottTextPlatforms) {
    const lowerName = platformName.toLowerCase();
    if (platformsWithValidUrl.has(lowerName)) {
      continue;
    }
    if (platformsSeenInData.has(lowerName)) {
      if (!missingMap.has(lowerName)) {
        missingMap.set(lowerName, platformName);
      }
      continue;
    }
    if (!canUseTopLevelWatchUrlFallback) {
      if (!missingMap.has(lowerName)) {
        missingMap.set(lowerName, platformName);
      }
    }
  }

  return Array.from(missingMap.values());
}

export function scanCatalogDataHealth(
  animeRows: Array<Record<string, any>>,
  translationRowsOrOptions:
    | Array<{ anime_id: string | number; locale: string; translation_status?: string }>
    | {
        translationCountsByAnime?: Record<string, number>;
        nowMs?: number;
      } = [],
  dubMatrixRows: Array<{ anime_id: string | number; availability_status?: string; verified_at?: string | null }> = [],
  nowMsParam: number = Date.now()
): QaHealthScanReport {
  let nowMs = nowMsParam;

  if (
    !Array.isArray(translationRowsOrOptions) &&
    translationRowsOrOptions &&
    typeof translationRowsOrOptions === 'object' &&
    typeof translationRowsOrOptions.nowMs === 'number'
  ) {
    nowMs = translationRowsOrOptions.nowMs;
  }

  const categoryCounts: Record<QaIssueCategory, number> = {
    missing_artwork: 0,
    non_imgbb_images: 0,
    missing_synopsis: 0,
    missing_platform_links: 0,
    duplicate_titles: 0,
    inconsistent_episodes: 0,
    unverified_dubs: 0,
    stale_verification: 0,
  };

  // Detect duplicate normalized titles
  const titleFrequency = new Map<string, string[]>();
  for (const row of animeRows) {
    const normTitle = String(row.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .trim();
    if (!normTitle) continue;
    const list = titleFrequency.get(normTitle) || [];
    list.push(String(row.id));
    titleFrequency.set(normTitle, list);
  }

  // Index dub matrix rows per anime
  const matrixByAnime = new Map<string, Array<{ availability_status?: string; verified_at?: string | null }>>();
  for (const dm of dubMatrixRows) {
    const aid = String(dm.anime_id);
    const list = matrixByAnime.get(aid) || [];
    list.push(dm);
    matrixByAnime.set(aid, list);
  }

  const STALE_THRESHOLD_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
  const flaggedItems: QaFlaggedAnimeItem[] = [];
  const flatIssues: QaFlaggedIssueRow[] = [];

  for (const row of animeRows) {
    const animeId = String(row.id ?? '');
    const title = String(row.title || 'Untitled');
    const slug = String(row.slug || '');
    const posterUrl = String(
      row.cover_image || row.posterUrl || row.poster_url || row.poster || row.image || ''
    ).trim();
    const bannerUrl = String(row.banner_image || row.bannerUrl || '').trim();
    const synopsis = String(row.synopsis || row.description || '').trim();
    const status = String(row.status || row.airing_status || 'Airing');
    const rawLangs = Array.isArray(row.languages)
      ? row.languages.map(String).filter(Boolean)
      : typeof row.languages === 'string' && row.languages.trim()
        ? row.languages
            .split(',')
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];
    const parsedDataPlatformNames = parsePlatformsDataArray(
      row.platforms_data ?? row.platformsData
    )
      .map((item) =>
        String(item?.name ?? item?.platform ?? item?.provider ?? item?.title ?? item?.label ?? '').trim()
      )
      .filter(Boolean);
    const platform = String(
      row.platform || (parsedDataPlatformNames.length > 0 ? parsedDataPlatformNames.join(', ') : '')
    ).trim();
    const watchUrl = String(row.watch_url || row.streamUrl || row.official_source_url || '').trim();
    const rawLastVerified =
      row.last_verified_date ||
      row.last_verified_at ||
      row.lastVerifiedDate ||
      row.lastVerifiedAt ||
      null;
    const lastVerifiedAt = rawLastVerified ? String(rawLastVerified).trim() || null : null;

    const issues: QaIssueDetail[] = [];

    // 1. Missing posters / banners
    const hasValidPoster =
      Boolean(posterUrl) &&
      posterUrl !== '/logo.png' &&
      !posterUrl.includes('picsum.photos') &&
      !posterUrl.includes('placeholder');
    const hasValidBanner = Boolean(bannerUrl) && bannerUrl !== '/logo.png';
    if (!hasValidPoster || !hasValidBanner) {
      issues.push({
        category: 'missing_artwork',
        severity: !hasValidPoster ? 'critical' : 'warning',
        label: !hasValidPoster ? 'Missing Poster Artwork' : 'Missing Banner Artwork',
        detail: !hasValidPoster
          ? 'Primary vertical poster URL is missing or using a fallback logo.'
          : 'Wide hero banner image URL is missing.',
        targetEditorTab: 'artwork',
      });
    }

    // 1b. Non-ImgBB image URLs (only check non-empty non-fallback poster/banner URLs to avoid duplicating missing_artwork)
    const posterImgbbCheck = hasValidPoster ? inspectImgbbImageUrl(posterUrl) : null;
    const bannerImgbbCheck = hasValidBanner ? inspectImgbbImageUrl(bannerUrl) : null;
    const nonImgbbBadges: string[] = [];
    const nonImgbbNotes: string[] = [];

    if (posterImgbbCheck && !posterImgbbCheck.isValid) {
      nonImgbbBadges.push('POSTER NOT IMGBB');
      if (
        posterImgbbCheck.status === 'page_link' &&
        !nonImgbbBadges.includes('INVALID IMGBB PAGE LINK')
      ) {
        nonImgbbBadges.push('INVALID IMGBB PAGE LINK');
      }
      nonImgbbNotes.push(`Poster: ${posterImgbbCheck.hostLabel}`);
    }

    if (bannerImgbbCheck && !bannerImgbbCheck.isValid) {
      nonImgbbBadges.push('BANNER NOT IMGBB');
      if (
        bannerImgbbCheck.status === 'page_link' &&
        !nonImgbbBadges.includes('INVALID IMGBB PAGE LINK')
      ) {
        nonImgbbBadges.push('INVALID IMGBB PAGE LINK');
      }
      nonImgbbNotes.push(`Banner: ${bannerImgbbCheck.hostLabel}`);
    }

    if (nonImgbbBadges.length > 0) {
      issues.push({
        category: 'non_imgbb_images',
        severity: 'warning',
        label: nonImgbbBadges.join(' · '),
        badges: nonImgbbBadges,
        detail: nonImgbbNotes.join(' · '),
        targetEditorTab: 'artwork',
      });
    }

    // 2. Missing synopsis
    if (!synopsis || synopsis.length < 30 || synopsis.toLowerCase() === 'exciting anime series') {
      issues.push({
        category: 'missing_synopsis',
        severity: 'critical',
        label: 'Missing / Stub Synopsis',
        detail: 'English synopsis is empty or under 30 characters.',
        targetEditorTab: 'metadata',
      });
    }

    // 3. Missing platform links
    const missingPlatformNames = findMissingPlatformLinksForRow(row);
    if (missingPlatformNames.length > 0) {
      issues.push({
        category: 'missing_platform_links',
        severity: 'warning',
        label: 'MISSING PLATFORM LINK',
        detail: `Platform link is empty for: ${missingPlatformNames.join(', ')}`,
        targetEditorTab: 'dubs',
      });
    }

    // 4. Potential duplicate titles
    const normTitle = title.toLowerCase().replace(/[^a-z0-9]+/g, '').trim();
    const dupIds = normTitle ? titleFrequency.get(normTitle) || [] : [];
    if (dupIds.length > 1) {
      issues.push({
        category: 'duplicate_titles',
        severity: 'critical',
        label: 'Potential Duplicate Title',
        detail: `Collides with ID(s): ${dupIds.filter((id) => id !== animeId).join(', ')}`,
        targetEditorTab: 'identity',
      });
    }

    // 5. Inconsistent episode counts
    const epCount = Number(row.episodes_count ?? row.episodes ?? row.episode_count ?? 0);
    const epsPerSeason = String(row.episodes_per_season || row.season_episode_count || '').trim();
    let seasonSum = 0;
    if (epsPerSeason) {
      const nums = epsPerSeason.match(/\d+/g);
      if (nums && nums.length > 1) {
        seasonSum = nums.map(Number).reduce((a, b) => a + b, 0);
      }
    }
    if (!Number.isFinite(epCount) || epCount <= 0) {
      issues.push({
        category: 'inconsistent_episodes',
        severity: 'warning',
        label: 'Missing Episode Count',
        detail: 'Total episode count is missing or 0.',
        targetEditorTab: 'seasons',
      });
    } else if (seasonSum > 0 && epCount < seasonSum && !epsPerSeason.includes('S1')) {
      issues.push({
        category: 'inconsistent_episodes',
        severity: 'warning',
        label: 'Episode Count Mismatch',
        detail: `Total episodes (${epCount}) is less than season breakdown sum (${seasonSum}).`,
        targetEditorTab: 'seasons',
      });
    }

    // 6. Unverified dub claims
    const matrixEntries = matrixByAnime.get(animeId) || [];
    const hasVerifiedMatrix = matrixEntries.some(
      (m) => m.availability_status === 'complete' || m.availability_status === 'partial'
    );
    const hasValidPlatformsDataUrl = parsePlatformsDataArray(
      row.platforms_data ?? row.platformsData
    ).some((item) =>
      isValidHttpWatchUrl(
        item?.url ?? item?.watch_url ?? item?.watchUrl ?? item?.link ?? item?.href ?? item?.streamUrl
      )
    );
    if (rawLangs.length === 0 && !hasVerifiedMatrix) {
      issues.push({
        category: 'unverified_dubs',
        severity: 'critical',
        label: 'Unverified Dub Languages',
        detail: 'No verified Indian dub languages or matrix records assigned.',
        targetEditorTab: 'dubs',
      });
    } else if (rawLangs.length > 0 && !platform && !watchUrl && !hasValidPlatformsDataUrl && !hasVerifiedMatrix) {
      issues.push({
        category: 'unverified_dubs',
        severity: 'warning',
        label: 'Dub Claim Missing OTT / Source URL',
        detail: `Lists ${rawLangs.join(', ')} without an official OTT platform or source URL.`,
        targetEditorTab: 'dubs',
      });
    }

    // 7. Stale OTT verification dates (> 90 days)
    const latestMatrixVerified = matrixEntries
      .map((m) => (m.verified_at ? Date.parse(m.verified_at) : NaN))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => b - a)[0];
    const verifiedTimestamp = lastVerifiedAt
      ? Date.parse(lastVerifiedAt)
      : latestMatrixVerified || NaN;

    if (!Number.isFinite(verifiedTimestamp)) {
      issues.push({
        category: 'stale_verification',
        severity: 'warning',
        label: 'Never Verified Timestamp',
        detail: 'OTT dub availability has no recorded verification timestamp.',
        targetEditorTab: 'dubs',
      });
    } else if (nowMs - verifiedTimestamp > STALE_THRESHOLD_MS) {
      const daysOld = Math.floor((nowMs - verifiedTimestamp) / (24 * 60 * 60 * 1000));
      issues.push({
        category: 'stale_verification',
        severity: 'warning',
        label: `Stale Verification (${daysOld}d old)`,
        detail: 'OTT verification timestamp is older than 90 days.',
        targetEditorTab: 'dubs',
      });
    }

    if (issues.length > 0) {
      const seenCats = new Set<QaIssueCategory>();
      for (const iss of issues) {
        if (!seenCats.has(iss.category)) {
          seenCats.add(iss.category);
          categoryCounts[iss.category] += 1;
        }
        flatIssues.push({
          ...iss,
          animeId,
          title,
          slug,
          cover_image: posterUrl || '/logo.png',
          rawRow: row,
        });
      }
      flaggedItems.push({
        animeId,
        title,
        slug,
        posterUrl,
        status,
        languages: rawLangs,
        platform,
        lastVerifiedAt,
        rawRow: row,
        issues,
      });
    }
  }

  return {
    scannedAt: new Date(nowMs).toISOString(),
    totalCatalogScanned: animeRows.length,
    totalScanned: animeRows.length,
    healthyCount: Math.max(0, animeRows.length - flaggedItems.length),
    flaggedCount: flaggedItems.length,
    categoryCounts,
    countsByCategory: categoryCounts,
    items: flaggedItems,
    issues: flatIssues,
  };
}

/**
 * Ensures any server or cached QaHealthScanReport strictly excludes non-OTT TV channels
 * and theatrical releases from `missing_platform_links`, recalculating category counts,
 * `flaggedCount`, and `healthyCount` accurately.
 */
export function sanitizeDataHealthReportForOttOnly(
  report: QaHealthScanReport
): QaHealthScanReport {
  if (!report || !Array.isArray(report.issues)) return report;

  const sanitizeIssueDetail = <T extends QaIssueDetail & { rawRow?: Record<string, any> }>(
    iss: T
  ): T | null => {
    if (iss.category !== 'missing_platform_links') return iss;
    if (iss.rawRow && typeof iss.rawRow === 'object') {
      const missingOtt = findMissingPlatformLinksForRow(iss.rawRow);
      if (missingOtt.length === 0) return null;
      return {
        ...iss,
        label: 'MISSING PLATFORM LINK',
        detail: `Platform link is empty for: ${missingOtt.join(', ')}`,
      };
    }
    const prefix = 'Platform link is empty for:';
    const rawList = iss.detail.startsWith(prefix)
      ? iss.detail.slice(prefix.length)
      : iss.detail;
    const remainingOtt = rawList
      .split(',')
      .map((s) => s.trim())
      .filter((name) => Boolean(name) && !isExemptNonOttPlatform(name));
    if (remainingOtt.length === 0) return null;
    return {
      ...iss,
      label: 'MISSING PLATFORM LINK',
      detail: `Platform link is empty for: ${remainingOtt.join(', ')}`,
    };
  };

  const sanitizedIssues: QaFlaggedIssueRow[] = [];
  for (const iss of report.issues) {
    const cleaned = sanitizeIssueDetail(iss);
    if (cleaned) sanitizedIssues.push(cleaned);
  }

  const sanitizedItems: QaFlaggedAnimeItem[] = [];
  for (const item of report.items || []) {
    const itemIssues = (item.issues || [])
      .map((iss) =>
        sanitizeIssueDetail(
          item.rawRow ? { ...iss, rawRow: item.rawRow } : iss
        )
      )
      .filter((iss): iss is QaIssueDetail => iss !== null);
    if (itemIssues.length > 0) {
      sanitizedItems.push({
        ...item,
        issues: itemIssues,
      });
    }
  }

  const baseCounts = (report.countsByCategory || report.categoryCounts || {}) as Partial<
    Record<QaIssueCategory, number>
  >;
  const nextCounts: Record<QaIssueCategory, number> = {
    ...baseCounts,
    missing_artwork: baseCounts.missing_artwork ?? 0,
    non_imgbb_images: baseCounts.non_imgbb_images ?? 0,
    missing_synopsis: baseCounts.missing_synopsis ?? 0,
    missing_platform_links: 0,
    duplicate_titles: baseCounts.duplicate_titles ?? 0,
    inconsistent_episodes: baseCounts.inconsistent_episodes ?? 0,
    unverified_dubs: baseCounts.unverified_dubs ?? 0,
    stale_verification: baseCounts.stale_verification ?? 0,
  };

  const missingPlatformAnimeIds = new Set<string>();
  const allFlaggedAnimeIds = new Set<string>();
  for (const iss of sanitizedIssues) {
    allFlaggedAnimeIds.add(String(iss.animeId));
    if (iss.category === 'missing_platform_links') {
      missingPlatformAnimeIds.add(String(iss.animeId));
    }
  }
  nextCounts.missing_platform_links = missingPlatformAnimeIds.size;

  const totalScanned =
    Number(report.totalScanned ?? report.totalCatalogScanned ?? 0) || 0;
  const orphanCount = Number(
    (report.countsByCategory as any)?.orphan_franchise_links ??
      (report.categoryCounts as any)?.orphan_franchise_links ??
      0
  );
  const conflictAnimeIds = new Set<string>();
  const rawConflicts = (report as any)?.extended?.conflictingWatchOrders;
  if (Array.isArray(rawConflicts)) {
    for (const c of rawConflicts) {
      if (Array.isArray(c?.anime_ids)) {
        for (const aid of c.anime_ids) {
          conflictAnimeIds.add(String(aid));
        }
      }
    }
  }
  for (const aid of conflictAnimeIds) {
    allFlaggedAnimeIds.add(aid);
  }

  const flaggedCount = allFlaggedAnimeIds.size + orphanCount;
  const healthyCount =
    totalScanned > 0
      ? Math.max(0, totalScanned - allFlaggedAnimeIds.size)
      : report.healthyCount;

  return {
    ...report,
    healthyCount,
    flaggedCount,
    categoryCounts: nextCounts,
    countsByCategory: nextCounts,
    items: sanitizedItems,
    issues: sanitizedIssues,
  };
}

/**
 * CSV DRY-RUN VALIDATOR
 */
export interface CsvDryRunRowResult {
  rowIndex: number;
  title: string;
  slug: string;
  year: number;
  type: string;
  status: 'valid' | 'duplicate' | 'invalid';
  airingStatus: string;
  studio: string;
  languages: string;
  languageList: string[];
  platform: string;
  episodesCount: number | null;
  statusTag: 'valid' | 'duplicate_db' | 'duplicate_batch' | 'error';
  errors: string[];
  warnings: string[];
  normalizedRow: Record<string, any>;
}

export interface CsvDryRunSummary {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  invalidCount: number;
  rows: CsvDryRunRowResult[];
}

export function validateCsvDryRunRows(
  rawRows: Array<Record<string, any>>,
  existingTitlesOrList: Set<string> | Array<Record<string, any>> = new Set<string>()
): CsvDryRunSummary {
  const existingLowerTitles =
    existingTitlesOrList instanceof Set
      ? existingTitlesOrList
      : new Set(
          (Array.isArray(existingTitlesOrList) ? existingTitlesOrList : [])
            .map((a) => String(a?.title || '').trim().toLowerCase())
            .filter(Boolean)
        );
  const seenInBatch = new Set<string>();
  const results: CsvDryRunRowResult[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;

  rawRows.forEach((row, index) => {
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawTitle = String(
      row.title ||
        row.Title ||
        row.Name ||
        row.name ||
        row['Anime Title'] ||
        row.anime_title ||
        ''
    ).trim();

    if (!rawTitle) {
      errors.push('Missing anime Title.');
    }

    const lowerTitle = rawTitle.toLowerCase();
    const slug =
      lowerTitle.replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || `anime-${index + 1}`;

    const rawYear = Number(row.releaseYear || row.year || row['Release Year'] || row.Year || 2024);
    const year = Number.isInteger(rawYear) && rawYear >= 1960 && rawYear <= 2035 ? rawYear : 2024;
    if (!Number.isInteger(rawYear) || rawYear < 1960 || rawYear > 2035) {
      warnings.push(`Invalid release year "${row.year ?? ''}", defaulted to 2024.`);
    }

    // Never auto-populate Tamil/Hindi/Telugu when languages column is empty!
    const rawLangStr = Array.isArray(row.languages)
      ? row.languages.join(', ')
      : String(row.languages || row.Languages || '').trim();
    const parsedLangs = rawLangStr
      ? rawLangStr
          .split(/[|,]/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    if (parsedLangs.length === 0) {
      warnings.push('No dub languages specified (will import as Unverified).');
    }

    const platform = String(row.platforms || row.Platforms || row.platform || row.Platform || '').trim();
    const rawEp = row.episodes ?? row.episodes_count ?? row.Episodes ?? null;
    const epNum = rawEp !== null && rawEp !== '' ? parseInt(String(rawEp), 10) : null;
    const episodesCount = epNum !== null && !Number.isNaN(epNum) && epNum > 0 ? epNum : null;

    let statusTag: CsvDryRunRowResult['statusTag'] = 'valid';
    let rowStatus: CsvDryRunRowResult['status'] = 'valid';
    if (errors.length > 0) {
      statusTag = 'error';
      rowStatus = 'invalid';
      errorCount++;
    } else if (seenInBatch.has(lowerTitle)) {
      statusTag = 'duplicate_batch';
      rowStatus = 'duplicate';
      errors.push('Duplicate title within this CSV file.');
      duplicateCount++;
    } else if (existingLowerTitles.has(lowerTitle)) {
      statusTag = 'duplicate_db';
      rowStatus = 'duplicate';
      errors.push('Title already exists in Cloudflare D1 catalog.');
      duplicateCount++;
    } else {
      seenInBatch.add(lowerTitle);
      validCount++;
    }

    const languagesString = parsedLangs.join(', ');

    results.push({
      rowIndex: index + 1,
      title: rawTitle || '(Missing Title)',
      slug,
      year,
      type: String(row.type || row.Type || 'TV Series').trim(),
      status: rowStatus,
      airingStatus: String(row.status || row.Status || 'Completed').trim(),
      studio: String(row.studio || row.Studio || 'Unknown Studio').trim(),
      languages: languagesString,
      languageList: parsedLangs,
      platform,
      episodesCount,
      statusTag,
      errors,
      warnings,
      normalizedRow: {
        ...row,
        title: rawTitle,
        languages: languagesString,
      },
    });
  });

  return {
    totalRows: rawRows.length,
    validCount,
    duplicateCount,
    errorCount,
    invalidCount: errorCount,
    rows: results,
  };
}

// ============================================================================
// ADMIN EDITOR CROSS-FIELD AUTO-CHECKS (Platform/URL, Title/Slug, Duplicates)
// ============================================================================

export type AdminCrossFieldCheckCode =
  | 'platform_url_mismatch'
  | 'title_slug_mismatch'
  | 'duplicate_entry';

export interface AdminCrossFieldWarning {
  id: string;
  code: AdminCrossFieldCheckCode;
  tab: AnimeEditorTabId;
  message: string;
}

const PLATFORM_EXPECTED_DOMAINS: Record<string, string[]> = {
  crunchyroll: ['crunchyroll.com'],
  netflix: ['netflix.com'],
  jiohotstar: ['hotstar.com', 'jiocinema.com', 'jiohotstar.com'],
  jiocinema: ['jiocinema.com', 'hotstar.com', 'jiohotstar.com'],
  hotstar: ['hotstar.com', 'jiohotstar.com'],
  'prime video': ['primevideo.com', 'amazon.in', 'amazon.com'],
  'amazon prime': ['primevideo.com', 'amazon.in', 'amazon.com'],
  'anime times': ['primevideo.com', 'amazon.in', 'amazon.com', 'animetimes.com'],
  'muse india': ['youtube.com', 'youtu.be'],
  'muse asia': ['youtube.com', 'youtu.be'],
  'ani-one india': ['youtube.com', 'youtu.be'],
  'ani-one': ['youtube.com', 'youtu.be'],
  youtube: ['youtube.com', 'youtu.be'],
  'sony liv': ['sonyliv.com'],
  sonyliv: ['sonyliv.com'],
  zee5: ['zee5.com'],
  bilibili: ['bilibili.tv', 'bilibili.com'],
};

function extractHostnameSafe(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

const SLUG_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'in',
  'to',
  'and',
  'or',
  'no',
  'wa',
  'season',
  'dub',
  'hindi',
  'tamil',
  'telugu',
  'india',
  'anime',
]);

function tokenizeForSlugComparison(input: string): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length > 0 && !SLUG_STOP_WORDS.has(tok));
}

export interface AdminCrossFieldCheckInput {
  animeId?: number | string | null;
  title?: string;
  slug?: string;
  type?: string;
  primaryPlatform?: string;
  watchUrl?: string;
  partners?: Array<{ name?: string; url?: string }>;
  seasonEntries?: Array<{
    type?: string;
    entryType?: string;
    name?: string;
    displayTitle?: string;
    seasonNumber?: string;
    releaseYear?: string | number | null;
  }>;
  existingCatalog?: Array<{
    id?: number | string;
    title?: string;
    slug?: string;
    type?: string;
  }>;
}

/**
 * Runs 3 focused cross-field auto-checks inside the existing Admin Anime Editor:
 * 1. Platform name vs URL domain match warning
 * 2. Title vs URL slug mismatch warning
 * 3. Duplicate movie/season entry detection
 */
export function runAdminEditorCrossFieldChecks(
  input: AdminCrossFieldCheckInput
): AdminCrossFieldWarning[] {
  const warnings: AdminCrossFieldWarning[] = [];

  // 1. Platform name vs URL domain match check
  // Skip completely for Indian TV broadcast channels when URL is blank (no watch link required).
  const checkPlatformUrl = (
    platformName: string,
    url: string,
    keyPrefix: string,
    explicitTvBroadcast = false
  ) => {
    const cleanPlatform = String(platformName || '').trim();
    const cleanUrl = String(url || '').trim();
    if (!cleanPlatform || !cleanUrl) return;
    if (explicitTvBroadcast || isTvBroadcastPlatformName(cleanPlatform)) return;
    const expectedDomains = PLATFORM_EXPECTED_DOMAINS[cleanPlatform.toLowerCase()];
    if (!expectedDomains || expectedDomains.length === 0) return;

    const hostname = extractHostnameSafe(cleanUrl);
    if (!hostname) return;

    const matches = expectedDomains.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
    );
    if (!matches) {
      warnings.push({
        id: `${keyPrefix}:${cleanPlatform.toLowerCase()}:${hostname}`,
        code: 'platform_url_mismatch',
        tab: 'dubs',
        message: `Platform is set to "${cleanPlatform}", but URL points to "${hostname}".`,
      });
    }
  };

  if (input.primaryPlatform && input.watchUrl) {
    checkPlatformUrl(input.primaryPlatform, input.watchUrl, 'primary');
  }
  if (Array.isArray(input.partners)) {
    input.partners.forEach((partner, idx) => {
      if (partner?.name && partner?.url) {
        checkPlatformUrl(
          partner.name,
          partner.url,
          `partner-${idx}`,
          Boolean((partner as any).isTvBroadcast)
        );
      }
    });
  }

  // 2. Title vs URL slug mismatch check
  const cleanTitle = String(input.title || '').trim();
  const cleanSlug = String(input.slug || '').trim();
  if (cleanTitle && cleanSlug) {
    const titleTokens = tokenizeForSlugComparison(cleanTitle);
    const slugTokens = tokenizeForSlugComparison(cleanSlug);
    if (titleTokens.length > 0 && slugTokens.length > 0) {
      const slugSet = new Set(slugTokens);
      const overlap = titleTokens.filter(
        (t) => slugSet.has(t) || slugTokens.some((s) => s.includes(t) || t.includes(s))
      ).length;
      const overlapRatio = overlap / Math.min(titleTokens.length, slugTokens.length);

      // Allow standard initials abbreviation (e.g. "jjk" for "Jujutsu Kaisen")
      const initials = titleTokens.map((t) => t[0]).join('');
      const compactSlug = slugTokens.join('');
      const isInitialsMatch =
        initials.length >= 2 &&
        (compactSlug === initials || compactSlug.startsWith(initials));

      if (overlapRatio < 0.4 && !isInitialsMatch) {
        const expectedSlug = cleanTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
        warnings.push({
          id: `slug-mismatch:${cleanSlug}`,
          code: 'title_slug_mismatch',
          tab: 'identity',
          message: `URL slug "${cleanSlug}" does not match title "${cleanTitle}" (expected something like "${expectedSlug}").`,
        });
      }
    }
  }

  // 3a. Duplicate season / movie entry detection within structured seasonEntries
  if (Array.isArray(input.seasonEntries) && input.seasonEntries.length > 1) {
    const seenKeys = new Map<string, string>();
    input.seasonEntries.forEach((entry, idx) => {
      const rawType = String(entry.entryType || entry.type || 'TV Season')
        .trim()
        .toLowerCase()
        .replace(/^season$/, 'tv season');
      const displayLabel = String(
        entry.displayTitle || entry.name || entry.seasonNumber || ''
      ).trim();
      if (!displayLabel) return;
      const normLabel = displayLabel.toLowerCase().replace(/\s+/g, ' ');
      const compositeKey = `${rawType}::${normLabel}`;
      if (seenKeys.has(compositeKey)) {
        warnings.push({
          id: `dup-season:${idx}:${compositeKey}`,
          code: 'duplicate_entry',
          tab: 'seasons',
          message: `Duplicate ${entry.entryType || entry.type || 'Season'} entry detected: "${displayLabel}" appears more than once.`,
        });
      } else {
        seenKeys.set(compositeKey, displayLabel);
      }
    });
  }

  // 3b. Duplicate title / movie detection against existing catalog
  if (cleanTitle && Array.isArray(input.existingCatalog) && input.existingCatalog.length > 0) {
    const normTitle = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const normType = String(input.type || 'TV Series').trim().toLowerCase();
    const currentId = input.animeId !== undefined && input.animeId !== null ? String(input.animeId) : '';

    const match = input.existingCatalog.find((item) => {
      if (!item || !item.title) return false;
      if (currentId && item.id !== undefined && String(item.id) === currentId) return false;
      const itemTitle = String(item.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (itemTitle !== normTitle) return false;
      const itemType = String(item.type || 'TV Series').trim().toLowerCase();
      return itemType === normType || normType.includes('movie') || itemType.includes('movie');
    });

    if (match) {
      warnings.push({
        id: `dup-catalog:${String(match.id ?? match.title)}`,
        code: 'duplicate_entry',
        tab: 'identity',
        message: `Possible duplicate ${input.type || 'entry'}: "${match.title}" (#${match.id ?? '?'}) already exists in the catalog.`,
      });
    }
  }

  return warnings;
}

// ============================================================================
// STRUCTURED CORRECTION REPORT METADATA (ReportModal -> Admin Moderation Inbox)
// ============================================================================

export interface CorrectionReportMetadata {
  field: string | null;
  season: string | null;
  language: string | null;
  sourceUrl: string | null;
  cleanDescription: string;
}

/**
 * Formats optional affected season, language, field, and source URL cleanly into a
 * structured tag prefix that works seamlessly with existing D1 `reports` columns.
 */
export function buildStructuredReportDescription(params: {
  description: string;
  field?: string | null;
  season?: string | null;
  language?: string | null;
  sourceUrl?: string | null;
}): string {
  const metaParts: string[] = [];
  const field = String(params.field || '').trim();
  const season = String(params.season || '').trim();
  const language = String(params.language || '').trim();
  const sourceUrl = String(params.sourceUrl || '').trim();
  const body = String(params.description || '').trim();

  if (field) metaParts.push(`Field: ${field}`);
  if (season) metaParts.push(`Season: ${season}`);
  if (language) metaParts.push(`Language: ${language}`);

  const lines: string[] = [];
  if (metaParts.length > 0) {
    lines.push(`[META ${metaParts.join(' | ')}]`);
  }
  if (body) {
    lines.push(body);
  }
  if (sourceUrl && !body.includes(sourceUrl)) {
    lines.push(`Source: ${sourceUrl}`);
  }
  return lines.join('\n').trim();
}

/**
 * Parses structured affected field, season, language, and source URL from a
 * D1 `reports` row (supporting both explicit columns and `[META ...]` header tags).
 */
export function parseCorrectionReportMetadata(record: {
  issue_type?: string | null;
  issue_types?: string[] | string | null;
  description?: string | null;
  field?: string | null;
  affected_field?: string | null;
  affected_season?: string | null;
  season?: string | null;
  affected_language?: string | null;
  language?: string | null;
  official_source_url?: string | null;
  source_url?: string | null;
}): CorrectionReportMetadata {
  const joinedIssueTypes = Array.isArray(record.issue_types)
    ? record.issue_types.map((s) => String(s || '').trim()).filter(Boolean).join('; ')
    : typeof record.issue_types === 'string'
      ? record.issue_types.trim()
      : '';
  let field =
    String(record.affected_field ?? record.field ?? joinedIssueTypes ?? '').trim() || null;
  let season = String(record.affected_season ?? record.season ?? '').trim() || null;
  let language = String(record.affected_language ?? record.language ?? '').trim() || null;
  let sourceUrl =
    String(record.official_source_url ?? record.source_url ?? '').trim() || null;

  let rawDesc = String(record.description || '').trim();
  const metaMatch = rawDesc.match(/^\[META\s+([^\]]+)\]\s*/i);
  if (metaMatch) {
    const segments = metaMatch[1].split('|').map((s) => s.trim());
    for (const seg of segments) {
      const [k, ...rest] = seg.split(':');
      const val = rest.join(':').trim();
      if (!val) continue;
      const key = k.trim().toLowerCase();
      if (key === 'field' && !field) field = val;
      else if (key === 'season' && !season) season = val;
      else if (key === 'language' && !language) language = val;
    }
    rawDesc = rawDesc.slice(metaMatch[0].length).trim();
  }

  // Strip any leftover inline [META ...] or [Category: ... | Page: ...] wrappers
  rawDesc = rawDesc
    .replace(/\[META\s+[^\]]+\]\s*/gi, '')
    .replace(/\[(?:Category|Page|REPORT)\s*:[^\]]+\]\s*/gi, '')
    .trim();

  const sourceMatch = rawDesc.match(/\n?Source:\s*(https?:\/\/\S+)\s*$/i);
  if (sourceMatch) {
    if (!sourceUrl) sourceUrl = sourceMatch[1].trim();
    rawDesc = rawDesc.slice(0, sourceMatch.index).trim();
  }

  if (!field && record.issue_type) {
    const issueClean = String(record.issue_type).trim();
    if (issueClean && !issueClean.toLowerCase().startsWith('other')) {
      field = issueClean;
    }
  }

  return {
    field,
    season,
    language,
    sourceUrl,
    cleanDescription: rawDesc,
  };
}

// =============================================================================
// NON-DESTRUCTIVE ANIME_DUB_MATRIX AUTO-SYNC HELPER
// =============================================================================

const INDIAN_LANGUAGE_CODE_MAP: Readonly<Record<string, string>> = {
  tamil: 'ta',
  ta: 'ta',
  hindi: 'hi',
  hi: 'hi',
  telugu: 'te',
  te: 'te',
  malayalam: 'ml',
  ml: 'ml',
  kannada: 'kn',
  kn: 'kn',
  bengali: 'bn',
  bn: 'bn',
  marathi: 'mr',
  mr: 'mr',
  gujarati: 'gu',
  gu: 'gu',
};

/**
 * Maps a recognized Indian dub language name or 2-letter code (case-insensitive)
 * to its canonical lowercase 2-letter code ('ta' | 'hi' | 'te' | 'ml' | 'kn' | 'bn' | 'mr' | 'gu').
 * Returns null for 'Japanese', 'English', or any non-Indian audio tag.
 */
export function mapIndianDubLanguageToCode(rawLanguage: unknown): string | null {
  const clean = String(rawLanguage ?? '')
    .trim()
    .toLowerCase();
  if (!clean) return null;
  return INDIAN_LANGUAGE_CODE_MAP[clean] || null;
}

/**
 * Extracts deduplicated lowercase 2-letter Indian dub language codes from a
 * string ("Tamil, Hindi | Japanese"), JSON array string, array, or object map.
 */
export function extractIndianDubLanguageCodes(rawLanguages: unknown): string[] {
  if (rawLanguages === null || rawLanguages === undefined) return [];

  let candidate = rawLanguages;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (!trimmed) return [];
    if (
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))
    ) {
      try {
        candidate = JSON.parse(trimmed);
      } catch {
        // treat as delimited string
      }
    }
  }

  const tokens: string[] = [];
  if (typeof candidate === 'string') {
    tokens.push(
      ...candidate
        .split(/[,|/;•+]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
  } else if (Array.isArray(candidate)) {
    for (const item of candidate) {
      if (typeof item === 'string') {
        tokens.push(
          ...item
            .split(/[,|/;•+]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        );
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const langVal = obj.language ?? obj.language_code ?? obj.name ?? obj.code;
        if (typeof langVal === 'string' && langVal.trim()) {
          tokens.push(langVal.trim());
        }
      }
    }
  } else if (candidate && typeof candidate === 'object') {
    for (const [k, v] of Object.entries(candidate as Record<string, unknown>)) {
      if (v !== false && v !== 0 && v !== null) {
        tokens.push(k);
      }
    }
  }

  const seen = new Set<string>();
  const codes: string[] = [];
  for (const token of tokens) {
    const code = mapIndianDubLanguageToCode(token);
    if (code && !seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  return codes;
}

function parseAutoSyncPositiveInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function extractPrimaryPlatformNameForSync(animeRecord: Record<string, unknown>): string {
  const rawPlatform = animeRecord.platform ?? animeRecord.platforms ?? '';
  if (typeof rawPlatform === 'string' && rawPlatform.trim()) {
    return rawPlatform.split('|')[0].trim();
  }
  if (Array.isArray(rawPlatform) && rawPlatform.length > 0) {
    const first = rawPlatform[0];
    if (typeof first === 'string') {
      return first.split('|')[0].trim();
    }
    if (first && typeof first === 'object') {
      const firstObj = first as Record<string, unknown>;
      return String(firstObj.name ?? firstObj.platform ?? '').trim();
    }
  }
  return '';
}

function extractPrimarySourceUrlForSync(animeRecord: Record<string, unknown>): string {
  const directWatchUrl = String(
    animeRecord.watch_url ?? animeRecord.watchUrl ?? ''
  ).trim();
  if (/^https?:\/\//i.test(directWatchUrl)) {
    return directWatchUrl;
  }

  const partnerCandidates = [
    animeRecord.platforms_data,
    animeRecord.platformsData,
    animeRecord.streaming_partners,
    animeRecord.streamingPartners,
    animeRecord.watch_providers,
  ];

  for (const rawCandidate of partnerCandidates) {
    if (!rawCandidate) continue;
    let parsed: unknown = rawCandidate;
    if (typeof rawCandidate === 'string') {
      const trimmed = rawCandidate.trim();
      if (!trimmed.startsWith('[')) continue;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue;
      }
    }
    if (!Array.isArray(parsed)) continue;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const urlCandidate = String(
        obj.url ?? obj.watchUrl ?? obj.watch_url ?? obj.link ?? ''
      ).trim();
      if (/^https?:\/\//i.test(urlCandidate)) {
        return urlCandidate;
      }
    }
  }

  return '';
}

export interface AutoSyncDubMatrixRow {
  anime_id: string;
  season_number: number;
  language_code: string;
  platform_name: string;
  region: 'IN';
  dubbed_episodes: number | null;
  total_episodes: number;
  availability_status: 'complete' | 'partial';
  source_url: string;
  evidence_note: string;
  verified_at: string;
  verified_by: string;
}

/**
 * Pure builder that computes the non-destructive `anime_dub_matrix` rows for an anime record.
 */
export function buildAutoSyncDubMatrixRows(
  animeRecord: Record<string, unknown> | null | undefined,
  options?: { verifiedAt?: string }
): AutoSyncDubMatrixRow[] {
  if (!animeRecord || typeof animeRecord !== 'object') return [];

  const rawId = animeRecord.id ?? animeRecord.anime_id ?? animeRecord.animeId;
  const animeId = String(rawId ?? '').trim();
  if (!animeId || animeId === '0') return [];

  const platformName = extractPrimaryPlatformNameForSync(animeRecord);
  const sourceUrl = extractPrimarySourceUrlForSync(animeRecord);
  const verifiedAt =
    options?.verifiedAt && /^\d{4}-\d{2}-\d{2}$/.test(options.verifiedAt)
      ? options.verifiedAt
      : new Date().toISOString().slice(0, 10);

  const statusNorm = String(animeRecord.status ?? '')
    .trim()
    .toLowerCase();
  const airingStatusNorm = String(
    animeRecord.airing_status ?? animeRecord.airingStatus ?? ''
  )
    .trim()
    .toLowerCase();
  const typeNorm = String(animeRecord.type ?? animeRecord.Type ?? '')
    .trim()
    .toLowerCase();

  const completedStatuses = new Set([
    'completed',
    'finished',
    'finished airing',
    'complete',
  ]);
  const isCompletedOrMovie =
    completedStatuses.has(statusNorm) ||
    completedStatuses.has(airingStatusNorm) ||
    typeNorm.includes('movie');

  const topLangCodes = extractIndianDubLanguageCodes(animeRecord.languages);
  const topEpisodes =
    parseAutoSyncPositiveInt(
      animeRecord.episodes_count ??
        animeRecord.episodesCount ??
        animeRecord.episodes ??
        animeRecord.episode_count
    ) ?? 1;

  let rawMixed: unknown =
    animeRecord.mixed_entries ?? animeRecord.mixedEntries ?? null;
  if (typeof rawMixed === 'string' && rawMixed.trim()) {
    try {
      rawMixed = JSON.parse(rawMixed.trim());
    } catch {
      rawMixed = null;
    }
  }

  const slotSpecs: Array<{
    seasonNumber: number;
    languageCodes: string[];
    seasonEpisodes: number;
    isCompleted: boolean;
  }> = [];

  if (Array.isArray(rawMixed) && rawMixed.length > 0) {
    rawMixed.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') return;
      const eObj = entry as Record<string, unknown>;
      const entryStatusLower = String(
        eObj.status ?? eObj.airing_status ?? eObj.airingStatus ?? eObj.release_status ?? eObj.releaseStatus ?? ''
      )
        .trim()
        .toLowerCase();
      const entryNameLower = String(
        eObj.name ?? eObj.displayTitle ?? eObj.display_title ?? eObj.title ?? ''
      )
        .trim()
        .toLowerCase();
      const rawParts = Array.isArray(eObj.parts) ? eObj.parts : [];
      const hasOnlyUpcomingParts =
        rawParts.length > 0 &&
        rawParts.every((part) => {
          if (!part || typeof part !== 'object') return false;
          const pRec = part as Record<string, unknown>;
          const pStatus = String(
            pRec.status ?? pRec.airing_status ?? pRec.airingStatus ?? pRec.release_status ?? ''
          )
            .trim()
            .toLowerCase();
          return pStatus.includes('upcoming') || pStatus === 'announced' || pStatus === 'tba';
        });
      const hasExplicitNonUpcomingEntryStatus =
        completedStatuses.has(entryStatusLower) ||
        entryStatusLower === 'released' ||
        entryStatusLower.includes('airing') ||
        entryStatusLower.includes('ongoing') ||
        entryStatusLower.includes('simulcast');

      const isEntryUpcoming =
        entryStatusLower.includes('upcoming') ||
        entryStatusLower === 'announced' ||
        entryStatusLower === 'tba' ||
        entryNameLower.includes('upcoming') ||
        (!hasExplicitNonUpcomingEntryStatus && hasOnlyUpcomingParts);

      // Never auto-sync Upcoming seasons into anime_dub_matrix as fake 1/1 Complete/Partial rows.
      if (isEntryUpcoming) return;

      const entryLangs = extractIndianDubLanguageCodes(
        eObj.languages ?? eObj.dub_languages ?? eObj.dubs
      );
      const languageCodes = entryLangs.length > 0 ? entryLangs : topLangCodes;
      const parsedEntryEps = parseAutoSyncPositiveInt(
        eObj.episodes ??
          eObj.episodeCount ??
          eObj.episode_count ??
          eObj.total_episodes ??
          eObj.totalEpisodes
      );
      let releasedPartsEps: number | null = null;
      let allPartsEps = 0;
      let hasUpcomingParts = false;
      if (rawParts.length > 0) {
        let sum = 0;
        for (const part of rawParts) {
          if (!part || typeof part !== 'object') continue;
          const pRec = part as Record<string, unknown>;
          const pStatus = String(
            pRec.status ?? pRec.airing_status ?? pRec.airingStatus ?? pRec.release_status ?? ''
          )
            .trim()
            .toLowerCase();
          const pName = String(pRec.name ?? pRec.arcName ?? '').trim().toLowerCase();
          const pEps = parseAutoSyncPositiveInt(
            pRec.episodes ?? pRec.episodeCount ?? pRec.episode_count
          );
          if (pEps !== null) allPartsEps += pEps;
          if (
            pStatus.includes('upcoming') ||
            pStatus === 'announced' ||
            pStatus === 'tba' ||
            pName.includes('upcoming')
          ) {
            hasUpcomingParts = true;
            continue;
          }
          if (pEps !== null) sum += pEps;
        }
        if (sum > 0) releasedPartsEps = sum;
      }
      const resolvedPartsEpisodes =
        releasedPartsEps !== null &&
        releasedPartsEps > 0 &&
        (parsedEntryEps === null ||
          releasedPartsEps > parsedEntryEps ||
          (hasUpcomingParts && parsedEntryEps === allPartsEps))
          ? releasedPartsEps
          : null;
      const seasonEpisodes = Math.max(
        1,
        resolvedPartsEpisodes ?? parsedEntryEps ?? releasedPartsEps ?? (rawMixed.length === 1 ? topEpisodes : 1)
      );
      const isSlotCompleted =
        completedStatuses.has(entryStatusLower) || entryStatusLower === 'released'
          ? true
          : entryStatusLower.includes('airing') ||
              entryStatusLower.includes('ongoing') ||
              entryStatusLower.includes('simulcast')
            ? false
            : isCompletedOrMovie;

      slotSpecs.push({
        seasonNumber: idx + 1,
        languageCodes,
        seasonEpisodes,
        isCompleted: isSlotCompleted,
      });
    });
  } else {
    slotSpecs.push({
      seasonNumber: 1,
      languageCodes: topLangCodes,
      seasonEpisodes: Math.max(1, topEpisodes),
      isCompleted: isCompletedOrMovie,
    });
  }

  const rows: AutoSyncDubMatrixRow[] = [];
  const seenKeys = new Set<string>();

  for (const slot of slotSpecs) {
    const totalEpisodes = Math.max(1, slot.seasonEpisodes);
    const availabilityStatus: 'complete' | 'partial' = slot.isCompleted
      ? 'complete'
      : 'partial';
    const dubbedEpisodes: number | null = slot.isCompleted ? totalEpisodes : null;

    for (const langCode of slot.languageCodes) {
      const uniqueKey = `${animeId}::${slot.seasonNumber}::${langCode}::${platformName}`;
      if (seenKeys.has(uniqueKey)) continue;
      seenKeys.add(uniqueKey);

      rows.push({
        anime_id: animeId,
        season_number: slot.seasonNumber,
        language_code: langCode,
        platform_name: platformName,
        region: 'IN',
        dubbed_episodes: dubbedEpisodes,
        total_episodes: totalEpisodes,
        availability_status: availabilityStatus,
        source_url: sourceUrl,
        evidence_note: 'Auto-synced from admin catalog entry',
        verified_at: verifiedAt,
        verified_by: 'admin',
      });
    }
  }

  return rows;
}

export interface AutoSyncD1StatementLike {
  bind(...values: unknown[]): AutoSyncD1StatementLike;
  run(): Promise<unknown>;
  all?<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

export interface AutoSyncD1DatabaseLike {
  prepare(sql: string): AutoSyncD1StatementLike;
  batch?(statements: AutoSyncD1StatementLike[]): Promise<unknown[]>;
}

export interface ExistingDubMatrixRowForSync {
  id: number;
  anime_id: string;
  season_number: number;
  language_code: string;
  platform_name?: string | null;
  dubbed_episodes?: number | null;
  total_episodes?: number | null;
  availability_status?: string | null;
  source_url?: string | null;
  evidence_note?: string | null;
}

export const MANUAL_DUB_MATRIX_DEFAULT_NOTE = 'Manually verified in admin dub matrix';

/**
 * Returns true if the evidence note is an internal auto-sync marker (`'Auto-synced...'`).
 */
export function isAutoSyncedEvidenceNote(note: unknown): boolean {
  return typeof note === 'string' && note.trim().toLowerCase().startsWith('auto-synced');
}

/**
 * Returns true when an existing `anime_dub_matrix` row should be treated as
 * manually curated and protected from destructive auto-sync overwrites:
 * - `evidence_note` does NOT start with `'Auto-synced'` (e.g., manual note or empty note), OR
 * - `dubbed_episodes < total_episodes` (partial dub count), OR
 * - `availability_status` is not `'complete'` (e.g., `'partial'`, `'ongoing'`, `'discontinued'`, etc.).
 */
export function isManuallyCuratedDubMatrixRow(row: {
  evidence_note?: string | null;
  dubbed_episodes?: number | null;
  total_episodes?: number | null;
  availability_status?: string | null;
}): boolean {
  if (!isAutoSyncedEvidenceNote(row.evidence_note)) return true;

  const status = String(row.availability_status || '')
    .trim()
    .toLowerCase();
  if (status !== 'complete') return true;

  const dubbed =
    row.dubbed_episodes !== null && row.dubbed_episodes !== undefined
      ? Number(row.dubbed_episodes)
      : null;
  const total =
    row.total_episodes !== null && row.total_episodes !== undefined
      ? Number(row.total_episodes)
      : null;
  if (
    dubbed !== null &&
    total !== null &&
    Number.isFinite(dubbed) &&
    Number.isFinite(total) &&
    total > 0 &&
    dubbed < total
  ) {
    return true;
  }

  return false;
}

export type AutoSyncDubMatrixPlanAction =
  | { type: 'insert'; row: AutoSyncDubMatrixRow }
  | {
      type: 'update_total_only';
      id: number;
      total_episodes: number;
      dubbed_episodes: number | null;
    }
  | {
      type: 'update_auto_synced';
      id: number;
      row: AutoSyncDubMatrixRow;
    };

/**
 * Pure reconciliation planner that compares desired auto-sync rows against existing
 * `anime_dub_matrix` rows by `(anime_id, season_number, language_code)`.
 *
 * - Missing `(anime_id, season_number, language_code)` -> inserts new auto-synced row.
 * - Existing manually curated row -> NEVER overwrites `dubbed_episodes`, `availability_status`,
 *   `platform_name`, `source_url`, or `evidence_note`. Only updates `total_episodes` if the
 *   season's total episode count changed, capping `dubbed_episodes <= total_episodes`.
 * - Existing untouched auto-synced row -> updates in place cleanly.
 */
export function planAutoSyncDubMatrixActions(
  desiredRows: AutoSyncDubMatrixRow[],
  existingRows: ExistingDubMatrixRowForSync[]
): AutoSyncDubMatrixPlanAction[] {
  const existingByKey = new Map<string, ExistingDubMatrixRowForSync[]>();
  for (const existing of existingRows) {
    const key = `${String(existing.anime_id).trim()}::${Number(existing.season_number) || 1}::${String(existing.language_code || '').trim().toLowerCase()}`;
    const bucket = existingByKey.get(key) || [];
    bucket.push(existing);
    existingByKey.set(key, bucket);
  }

  const actions: AutoSyncDubMatrixPlanAction[] = [];
  const handledSlotKeys = new Set<string>();

  for (const desired of desiredRows) {
    const key = `${desired.anime_id}::${desired.season_number}::${desired.language_code.toLowerCase()}`;
    if (handledSlotKeys.has(key)) continue;
    handledSlotKeys.add(key);

    const matches = existingByKey.get(key);
    if (!matches || matches.length === 0) {
      actions.push({ type: 'insert', row: desired });
      continue;
    }

    for (const existing of matches) {
      if (isManuallyCuratedDubMatrixRow(existing)) {
        const existingTotal =
          existing.total_episodes !== null && existing.total_episodes !== undefined
            ? Number(existing.total_episodes)
            : null;
        const existingDubbed =
          existing.dubbed_episodes !== null && existing.dubbed_episodes !== undefined
            ? Number(existing.dubbed_episodes)
            : null;
        if (desired.total_episodes > 0 && existingTotal !== desired.total_episodes) {
          const cappedDubbed =
            existingDubbed !== null && Number.isFinite(existingDubbed)
              ? Math.min(Math.max(0, existingDubbed), desired.total_episodes)
              : null;
          actions.push({
            type: 'update_total_only',
            id: existing.id,
            total_episodes: desired.total_episodes,
            dubbed_episodes: cappedDubbed,
          });
        }
      } else {
        actions.push({
          type: 'update_auto_synced',
          id: existing.id,
          row: desired,
        });
      }
    }
  }

  return actions;
}

export const AUTO_SYNC_DUB_MATRIX_INSERT_SQL = `INSERT INTO "anime_dub_matrix" (
  anime_id,
  season_number,
  language_code,
  platform_name,
  region,
  dubbed_episodes,
  total_episodes,
  availability_status,
  source_url,
  evidence_note,
  verified_at,
  verified_by,
  updated_at
) VALUES (?, ?, ?, ?, 'IN', ?, ?, ?, ?, 'Auto-synced from admin catalog entry', ?, 'admin', datetime('now'))
ON CONFLICT(anime_id, season_number, language_code, platform_name) DO NOTHING`;

export const AUTO_SYNC_DUB_MATRIX_UPDATE_TOTAL_ONLY_SQL = `UPDATE "anime_dub_matrix"
SET total_episodes = ?,
    dubbed_episodes = ?,
    updated_at = datetime('now')
WHERE id = ?`;

export const AUTO_SYNC_DUB_MATRIX_UPDATE_UNTOUCHED_SQL = `UPDATE "anime_dub_matrix"
SET platform_name = ?,
    dubbed_episodes = ?,
    total_episodes = ?,
    availability_status = ?,
    source_url = ?,
    verified_at = ?,
    updated_at = datetime('now')
WHERE id = ?`;

async function fetchExistingDubMatrixRowsForAnimeIds(
  db: AutoSyncD1DatabaseLike,
  animeIds: string[]
): Promise<{ supported: boolean; rows: ExistingDubMatrixRowForSync[] }> {
  if (animeIds.length === 0) return { supported: true, rows: [] };
  const allRows: ExistingDubMatrixRowForSync[] = [];
  const CHUNK_SIZE = 70;

  for (let i = 0; i < animeIds.length; i += CHUNK_SIZE) {
    const chunk = animeIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const stmt = db
      .prepare(
        `SELECT id, anime_id, season_number, language_code, platform_name, dubbed_episodes, total_episodes, availability_status, source_url, evidence_note
         FROM "anime_dub_matrix"
         WHERE anime_id IN (${placeholders})`
      )
      .bind(...chunk);
    if (typeof stmt.all !== 'function') {
      return { supported: false, rows: [] };
    }
    const res = await stmt.all<ExistingDubMatrixRowForSync>();
    if (Array.isArray(res?.results)) {
      allRows.push(...res.results);
    }
  }

  return { supported: true, rows: allRows };
}

function buildStatementsFromAutoSyncActions(
  db: AutoSyncD1DatabaseLike,
  actions: AutoSyncDubMatrixPlanAction[]
): AutoSyncD1StatementLike[] {
  const statements: AutoSyncD1StatementLike[] = [];
  for (const action of actions) {
    if (action.type === 'insert') {
      const row = action.row;
      statements.push(
        db.prepare(AUTO_SYNC_DUB_MATRIX_INSERT_SQL).bind(
          row.anime_id,
          row.season_number,
          row.language_code,
          row.platform_name,
          row.dubbed_episodes,
          row.total_episodes,
          row.availability_status,
          row.source_url,
          row.verified_at
        )
      );
    } else if (action.type === 'update_total_only') {
      statements.push(
        db
          .prepare(AUTO_SYNC_DUB_MATRIX_UPDATE_TOTAL_ONLY_SQL)
          .bind(action.total_episodes, action.dubbed_episodes, action.id)
      );
    } else if (action.type === 'update_auto_synced') {
      const row = action.row;
      statements.push(
        db.prepare(AUTO_SYNC_DUB_MATRIX_UPDATE_UNTOUCHED_SQL).bind(
          row.platform_name,
          row.dubbed_episodes,
          row.total_episodes,
          row.availability_status,
          row.source_url,
          row.verified_at,
          action.id
        )
      );
    }
  }
  return statements;
}

/**
 * Automatically and non-destructively reconciles `anime_dub_matrix` rows for a single anime
 * record by `(anime_id, season_number, language_code)`, strictly preserving manually curated rows.
 * Never throws—logs any unexpected database error safely.
 */
export async function autoSyncAnimeDubMatrix(
  db: AutoSyncD1DatabaseLike | null | undefined,
  animeRecord: Record<string, unknown> | null | undefined,
  options?: { verifiedAt?: string }
): Promise<{ attemptedRows: number }> {
  try {
    if (!db || !animeRecord) return { attemptedRows: 0 };
    const rows = buildAutoSyncDubMatrixRows(animeRecord, options);
    if (rows.length === 0) return { attemptedRows: 0 };

    const animeIds = Array.from(new Set(rows.map((r) => r.anime_id)));
    const existingLookup = await fetchExistingDubMatrixRowsForAnimeIds(db, animeIds).catch(() => ({
      supported: false,
      rows: [] as ExistingDubMatrixRowForSync[],
    }));

    const actions: AutoSyncDubMatrixPlanAction[] = existingLookup.supported
      ? planAutoSyncDubMatrixActions(rows, existingLookup.rows)
      : rows.map((row) => ({ type: 'insert', row }));

    if (actions.length === 0) return { attemptedRows: 0 };

    const statements = buildStatementsFromAutoSyncActions(db, actions);
    const BATCH_CHUNK_SIZE = 40;
    if (typeof db.batch === 'function' && statements.length > 1) {
      for (let i = 0; i < statements.length; i += BATCH_CHUNK_SIZE) {
        await db.batch(statements.slice(i, i + BATCH_CHUNK_SIZE));
      }
    } else {
      for (const stmt of statements) {
        await stmt.run();
      }
    }

    return { attemptedRows: actions.length };
  } catch (err) {
    console.warn('[autoSyncAnimeDubMatrix non-fatal warning]:', err);
    return { attemptedRows: 0 };
  }
}

/**
 * Batch variant of `autoSyncAnimeDubMatrix` for bulk CSV imports.
 * Checks existing rows first so manually curated dub matrix entries are never overwritten,
 * and executes statements in chunked D1 batches (max 40 statements per batch). Never throws.
 */
export async function autoSyncAnimeDubMatrixBatch(
  db: AutoSyncD1DatabaseLike | null | undefined,
  animeRecords: Array<Record<string, unknown> | null | undefined>,
  options?: { verifiedAt?: string; chunkSize?: number }
): Promise<{ attemptedRows: number }> {
  try {
    if (!db || !Array.isArray(animeRecords) || animeRecords.length === 0) {
      return { attemptedRows: 0 };
    }

    const allRows: AutoSyncDubMatrixRow[] = [];
    for (const rec of animeRecords) {
      if (!rec) continue;
      const rows = buildAutoSyncDubMatrixRows(rec, options);
      if (rows.length > 0) {
        allRows.push(...rows);
      }
    }

    if (allRows.length === 0) return { attemptedRows: 0 };

    const animeIds = Array.from(new Set(allRows.map((r) => r.anime_id)));
    const existingLookup = await fetchExistingDubMatrixRowsForAnimeIds(db, animeIds).catch(() => ({
      supported: false,
      rows: [] as ExistingDubMatrixRowForSync[],
    }));

    const actions: AutoSyncDubMatrixPlanAction[] = existingLookup.supported
      ? planAutoSyncDubMatrixActions(allRows, existingLookup.rows)
      : allRows.map((row) => ({ type: 'insert', row }));

    if (actions.length === 0) return { attemptedRows: 0 };

    const statements = buildStatementsFromAutoSyncActions(db, actions);
    const chunkSize = Math.max(1, Math.min(50, options?.chunkSize ?? 40));
    if (typeof db.batch === 'function') {
      for (let i = 0; i < statements.length; i += chunkSize) {
        await db.batch(statements.slice(i, i + chunkSize));
      }
    } else {
      for (const stmt of statements) {
        await stmt.run();
      }
    }

    return { attemptedRows: actions.length };
  } catch (err) {
    console.warn('[autoSyncAnimeDubMatrixBatch non-fatal warning]:', err);
    return { attemptedRows: 0 };
  }
}


