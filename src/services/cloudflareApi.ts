/**
 * ============================================================================
 * CLOUDFLARE API CLIENT (Workers + D1 / KV CRUD Service)
 * ============================================================================
 * 
 * Provides unified, production-grade CRUD methods for interacting with
 * Cloudflare Workers and D1 database.
 */

import {
  CLOUDFLARE_API_URL,
  getCloudflareUrl,
  CLOUDFLARE_ENDPOINTS,
  DEFAULT_FALLBACK_WORKER_URL,
  CHAT_WORKER_HTTP_URL,
} from '../config/cloudflare';
import { getClerkSessionToken } from '../lib/clerk';
import {
  normalizeWatchlistIds,
  readWatchlistFromStorage,
  toggleWatchlistIdLocally,
  writeWatchlistToStorage,
} from '../utils/watchlist';
import { CACHE_TTLS, queryCache } from './queryCache';
import type {
  StarterCollectionsConfig,
  StarterCollectionsSummaryPayload,
} from '../utils/starterCollections';
import {
  isAdminAnalyticsPath,
  isAnalyticsAdminSessionActive,
  normalizeCanonicalOttPlatform,
} from '../utils/analytics';
import {
  normalizePersonalAnimeRow,
  type PersonalAnimeInput,
  type PersonalAnimeItem,
} from '../utils/personalAnimeTracker';
import {
  normalizeCommunityAnimeRow,
  type CommunityAnimeRecord,
  type TrackerSuggestionItem,
} from '../utils/communityCatalog';

export interface PartnerEntry {
  name?: string;
  platform?: string;
  url?: string;
  languages?: string[];
  label?: string;
  title?: string;
  type?: string;
  episodeCount?: number | string | null;
  isTvBroadcast?: boolean;
  deliveryType?: string;
}

export interface SeasonPartEntry {
  id: string;
  partNumber: number;
  name: string;
  arcName: string;
  episodeRange: string;
  episodes: number | null;
  platform: string;
  languages: string[];
  status?: string;
  year?: number | null;
  releaseYear?: number | null;
}

export interface MixedEntry {
  id?: string | number;
  type?: string;
  entryType?: string;
  status?: string;
  name?: string;
  displayTitle?: string;
  releaseYear?: number | string | null;
  year?: number | string | null;
  seasonNumber?: string | number;
  label?: string;
  episodes?: number | string | null;
  episodeCount?: number | string | null;
  languages?: string[];
  parts?: SeasonPartEntry[];
}

export interface AnimePayload {
  id?: number | string;
  _id?: number | string;
  anime_id?: number | string;
  title: string;
  hindiTitle?: string;
  slug?: string;
  synopsis?: string;
  description?: string;
  cover_image?: string;
  banner_image?: string;
  posterUrl?: string;
  poster_url?: string;
  poster?: string;
  image?: string;
  rating?: number | string | null;
  popularity?: number;
  likes?: number;
  likesCount?: number;
  episodes_count?: number | null;
  episodes?: number | null;
  episode_count?: number | null;
  status?: string;
  airing_status?: string;
  submissionStatus?: string;
  approval_status?: string;
  is_published?: boolean | number;
  season?: string | null;
  year?: number | null;
  releaseYear?: number;
  release_year?: number;
  genres?: string;
  genre?: string;
  languages?: string | string[];
  platform?: string;
  platforms?: string[] | PartnerEntry[] | string;
  watch_url?: string;
  streamUrl?: string;
  type?: string;
  Type?: string;
  studio?: string;
  episodes_per_season?: string;
  mixedEntries?: MixedEntry[] | string;
  mixed_entries?: MixedEntry[] | string;
  streamingPartners?: PartnerEntry[] | string;
  streaming_partners?: PartnerEntry[] | string;
  platforms_data?: Record<string, unknown> | PartnerEntry[] | string;
  watch_providers?: PartnerEntry[] | string;
  hindi?: boolean;
  tamil?: boolean;
  telugu?: boolean;
  imdbID?: string;
  imdb_id?: string;
  imdbId?: string;
  community_rating?: number;
  communityRating?: number;
  community_votes?: number;
  communityVotes?: number;
  user_rating_avg?: number;
  user_rating_count?: number;
  user_rating?: number | null;
  userRating?: number | null;
  reviews?: AnimeReviewResponse[];
  broadcast_day?: string | null;
  broadcast_time?: string | null;
  current_season?: string | null;
  live_episode?: number | null;
  releaseDay?: string;
  airTime?: string;
  season_episode_count?: string;
  official_source_url?: string;
  last_verified_at?: string | null;
  franchise_id?: string;
  relation_type?: string;
  sequence_number?: number | null;
  franchise_entries?: Array<{
    id: number | string;
    title: string;
    slug?: string;
    cover_image?: string;
    year?: number | null;
    type?: string;
    languages?: string;
    relation_type?: string;
    sequence_number?: number | null;
    status?: string;
  }>;
  created_at?: string;
}

export interface AnimeReviewPayload {
  rating?: number;
  language?: string;
  comment?: string;
  spoiler?: boolean;
  spoilers?: boolean;
  is_spoiler?: boolean;
  user_name?: string;
  user_avatar?: string;
}

export interface AnimeReviewResponse {
  id: number;
  anime_id: number;
  user_id?: string;
  author?: string;
  user_name?: string;
  user_avatar?: string;
  rating: number;
  language?: string;
  comment?: string;
  is_spoiler?: boolean;
  spoilers?: boolean;
  likes?: number;
  date?: string;
  created_at?: string;
}

export interface DubUpdateRecord {
  id: number;
  anime_id: number | null;
  anime_title: string;
  update_type: string;
  summary: string;
  created_at: string;
}

export interface InAppAlertRecord {
  id: number;
  anime_id: number | null;
  anime_title: string;
  update_type: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface AdminLinkCheckItem {
  animeId: number;
  title: string;
  platform: string;
  url: string;
  status: 'Active' | 'Redirected' | 'Broken' | 'Region-restricted' | 'Unverified';
  httpStatus: number | null;
  detail: string;
}

export interface AdminLinkCheckResponse {
  success: boolean;
  checkedAt?: string;
  note?: string;
  error?: string;
  summary?: {
    total: number;
    active: number;
    redirected: number;
    broken: number;
    regionRestricted: number;
    unverified: number;
  };
  results: AdminLinkCheckItem[];
}

export interface FeedbackSubmitPayload {
  name?: string;
  email?: string;
  feedback?: string;
  message?: string;
  type?: string;
  website?: string;
}

export interface FeedbackRecord {
  id: number | string;
  name_or_insta?: string;
  email?: string;
  feedback_text?: string;
  created_at?: string;
  status?: string;
  // Safe aliases
  name?: string;
  message?: string;
  feedback?: string;
  type?: string;
}

export interface ChatMessagePayload {
  id?: string | number;
  type?: string;
  token?: string;
  user?: string;
  username?: string;
  user_name?: string;
  user_avatar?: string;
  avatar?: string;
  message?: string;
  text?: string;
  room?: string;
  time?: string;
  timestamp?: number | string;
  reactions?: Record<string, string[]>;
  isAdmin?: boolean;
  isReview?: boolean;
  rating?: number | null;
  language?: string | null;
  clerk_user_id?: string;
  user_id?: string;
  userId?: string;
  reply_to_id?: string | number;
  reply_to_user?: string;
  reply_to_message?: string;
  is_spoiler?: boolean;
}

export interface ChatMessageRecord extends ChatMessagePayload {
  user_id?: string;
  created_at?: string;
  is_admin?: boolean | number;
}

export interface TelegramStatusResponse {
  configured: boolean;
  botTokenSet?: boolean;
  chatIdSet?: boolean;
  hasToken?: boolean;
  hasChatId?: boolean;
  maskedToken?: string;
  chatIdMasked?: string;
  chatId?: string;
  source?: 'env' | 'd1' | 'none';
  error?: string;
}

export interface AdminCorrectionReport {
  id: number | string;
  display_id?: number | string;
  source_table?: 'anime_reports' | 'reports' | 'feedback';
  legacy_feedback_id?: number | null;
  anime_id?: number | string | null;
  anime_title: string;
  issue_type: string;
  issue_types?: string[];
  affected_season?: string | null;
  affected_language?: string | null;
  official_source_url?: string | null;
  source_url?: string | null;
  details?: string | null;
  description?: string | null;
  reporter_user_id?: string | null;
  reporter_name?: string | null;
  reporter_email?: string | null;
  status: 'open' | 'in_progress' | 'resolved' | 'dismissed' | string;
  created_at?: string;
  resolved_at?: string | null;
}

export interface HttpStatusError extends Error {
  status?: number;
  statusText?: string;
  alreadyVoted?: boolean;
  rawMessage?: string;
  url?: string;
}

export interface FetchCatalogOptions {
  page?: number;
  limit?: number;
  search?: string;
  language?: string;
  genre?: string;
  platform?: string;
  platforms?: string[];
  type?: string;
  status?: string;
  episodeLength?: string;
  minRating?: number;
  fullyDubbed?: boolean;
  verifiedOnly?: boolean;
  freeLegal?: boolean;
  tvBroadcast?: boolean;
  sort?: string;
  includePending?: boolean;
  adminCatalog?: boolean;
  includeSummary?: boolean;
  fresh?: boolean;
  locale?: string;
  signal?: AbortSignal;
}

export interface AnimeTranslationItem {
  id: number;
  anime_id: string;
  locale: string;
  localized_title: string | null;
  synopsis: string | null;
  description: string | null;
  source_hash: string | null;
  translation_status: 'draft' | 'reviewed' | 'published';
  updated_by: string | null;
  is_locked?: boolean;
  created_at: string;
  updated_at: string;
}

export interface LocaleCoverageItem {
  locale: string;
  totalAnime: number;
  published: number;
  reviewed: number;
  draft: number;
  missing: number;
  outdated: number;
  percentPublished: number;
}

export interface AdminTranslationsResponse {
  success: boolean;
  tableReady: boolean;
  notice?: string;
  totalAnime: number;
  translations: AnimeTranslationItem[];
  coverage: LocaleCoverageItem[];
  animeSourceHashes: Record<string, string>;
}

export interface CatalogMeta {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  paginationTotal?: number;
  catalogCount?: number;
  releasedTotal?: number;
  limit: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface CatalogSummary {
  totalAnime: number;
  catalogCount?: number;
  releasedTotal?: number;
  paginationTotal?: number;
  totalVotes: number;
  totalLanguages: number;
  airingCount?: number;
  languagesList: string[];
  languagesString: string;
  languageFilters?: { label: string; value: string; count: number }[];
  starterCollections?: StarterCollectionsSummaryPayload;
}

const CATALOG_INDEX_STORAGE_KEY = 'anidub_catalog_index_v1';

/**
 * Determines whether a request path + method is strictly public, non-personalized,
 * and safe for browser HTTP cache + Cloudflare Edge `caches.default`.
 *
 * NEVER returns true for authenticated, private, admin, DM, notification,
 * watchlist, progress, rate, or `fresh=1` / `includePending=true` endpoints.
 */
export function isPublicCacheableGet(path: string, method?: string): boolean {
  const upperMethod = (method || 'GET').toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') return false;

  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const [rawPathname, rawQuery = ''] = cleanPath.split('?');
  const pathname = rawPathname.toLowerCase();
  const queryLower = rawQuery.toLowerCase();

  // Bypass if caller explicitly requests fresh data or admin pending items
  if (
    queryLower.includes('fresh=1') ||
    queryLower.includes('fresh=true') ||
    queryLower.includes('includepending=true') ||
    queryLower.includes('includepending=1')
  ) {
    return false;
  }

  // Strictly exclude all private/authenticated namespaces
  if (
    pathname.startsWith('/api/admin') ||
    pathname.startsWith('/api/social/') ||
    pathname.startsWith('/api/profiles/me') ||
    pathname.startsWith('/api/watchlist') ||
    pathname.startsWith('/api/progress') ||
    pathname.startsWith('/api/watch-progress') ||
    pathname.startsWith('/api/follows') ||
    pathname.startsWith('/api/alerts') ||
    pathname.startsWith('/api/notifications') ||
    pathname.startsWith('/api/user/') ||
    pathname.startsWith('/api/chat') ||
    pathname.startsWith('/api/community/chat') ||
    pathname.startsWith('/api/community/blocks') ||
    pathname.startsWith('/api/community/posts/saved') ||
    pathname.startsWith('/api/rate') ||
    pathname.startsWith('/api/track') ||
    pathname.startsWith('/api/analytics') ||
    pathname.startsWith('/api/config') ||
    pathname.startsWith('/api/auth-config') ||
    pathname.endsWith('/vote-status') ||
    pathname.endsWith('/dub-reviews') ||
    pathname.endsWith('/user-ratings')
  ) {
    return false;
  }

  // Strictly allowlisted public GET endpoints
  if (
    pathname === '/api/anime' ||
    pathname === '/api/anime/index' ||
    pathname === '/api/anime/summary' ||
    pathname === '/api/schedule' ||
    pathname === '/api/dub-updates' ||
    pathname === '/api/dub-radar' ||
    pathname === '/sitemap.xml' ||
    pathname.startsWith('/api/community/pulse') ||
    pathname.startsWith('/api/community/polls') ||
    pathname.startsWith('/api/community/squads') ||
    pathname.startsWith('/api/community/dialogues') ||
    pathname.startsWith('/api/community/dub-requests') ||
    pathname.startsWith('/api/community/watch-parties')
  ) {
    return true;
  }

  // Public single anime detail, translations, franchise, cast, or public reviews
  if (pathname.startsWith('/api/anime/')) {
    const rest = pathname.slice('/api/anime/'.length);
    const segments = rest.split('/').filter(Boolean);
    if (segments.length === 1 && segments[0] !== 'submit') return true;
    if (
      segments.length === 2 &&
      (segments[1] === 'translations' ||
        segments[1] === 'translation' ||
        segments[1] === 'synopsis' ||
        segments[1] === 'franchise' ||
        segments[1] === 'cast' ||
        segments[1] === 'reviews')
    ) {
      return true;
    }
  }

  return false;
}

class CloudflareApiService {
  private catalogIndexCache: AnimePayload[] | null = null;
  private catalogIndexCachedAt = 0;
  private catalogIndexPromise: Promise<AnimePayload[]> | null = null;
  private readonly CATALOG_INDEX_TTL_MS = CACHE_TTLS.CATALOG_INDEX_MS;

  private readCatalogIndexFromSessionStorage(): AnimePayload[] | null {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    try {
      const raw = window.sessionStorage.getItem(CATALOG_INDEX_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        !Array.isArray(parsed.items) ||
        parsed.items.length === 0 ||
        typeof parsed.cachedAt !== 'number'
      ) {
        return null;
      }
      if (Date.now() - parsed.cachedAt >= this.CATALOG_INDEX_TTL_MS) {
        window.sessionStorage.removeItem(CATALOG_INDEX_STORAGE_KEY);
        return null;
      }
      return parsed.items as AnimePayload[];
    } catch {
      return null;
    }
  }

  private writeCatalogIndexToSessionStorage(items: AnimePayload[], cachedAt: number): void {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    try {
      window.sessionStorage.setItem(
        CATALOG_INDEX_STORAGE_KEY,
        JSON.stringify({ cachedAt, items })
      );
    } catch {
      // Ignore quota / private browsing errors
    }
  }

  private removeCatalogIndexFromSessionStorage(): void {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    try {
      window.sessionStorage.removeItem(CATALOG_INDEX_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Performs a fetch with automatic absolute URL fallback for robustness.
   * Public catalog/schedule/community read GETs omit automatic Authorization headers
   * and use `cache: 'default'` so browser + Cloudflare Edge `caches.default` can serve HITs.
   * Private/authenticated/admin/mutation requests always attach Clerk Bearer JWT and `cache: 'no-store'`.
   */
  private async smartFetch(path: string, options: RequestInit = {}): Promise<Response> {
    const url = getCloudflareUrl(path);
    const isRelative = !url.startsWith('http://') && !url.startsWith('https://');
    const mergedHeaders: Record<string, string> = {
      ...(options.headers as Record<string, string> | undefined),
    };

    const hasExplicitAuth = Boolean(mergedHeaders['Authorization'] || mergedHeaders['authorization']);
    const isPublicGet = !hasExplicitAuth && isPublicCacheableGet(path, options.method);

    if (!isPublicGet && !hasExplicitAuth) {
      const clerkJwt = await getClerkSessionToken();
      if (clerkJwt) {
        mergedHeaders['Authorization'] = `Bearer ${clerkJwt}`;
      }
    }

    const resolvedCache: RequestCache = options.cache ?? (isPublicGet ? 'default' : 'no-store');

    const fetchOptions: RequestInit = {
      ...options,
      headers: mergedHeaders,
      cache: resolvedCache,
      credentials: options.credentials || (isRelative ? 'same-origin' : 'include')
    };
    
    try {
      const res = await fetch(url, fetchOptions);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isJson = contentType.includes('application/json');

      // If valid JSON response, return immediately (whether 2xx or 4xx/5xx error JSON)
      if (isJson) {
        return res;
      }

      // Check if response is an HTML interstitial (e.g. Google Cloud Run cookie check, Cloudflare challenge, or 404/502 HTML)
      const text = await res.clone().text().catch(() => '');
      const isHtml = contentType.includes('text/html') || 
                     text.includes('<!doctype') || 
                     text.includes('<html') || 
                     text.includes('Cookie check');

      if (isHtml) {
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Backend proxy returned an HTML page instead of JSON. Ensure session cookies or API workers are available.',
            data: [],
          }),
          {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }

      if (res.ok) {
        return res;
      }

      return res;
    } catch (err: any) {
      if (err?.name === 'AbortError' || options.signal?.aborted) {
        throw err;
      }
      return new Response(
        JSON.stringify({
          success: false,
          error: err?.message || 'Network error communicating with backend API',
          data: [],
        }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
  }

  /**
   * Generates standard JSON headers; Clerk Bearer JWT is attached automatically in smartFetch
   * for authenticated/private routes and omitted for strictly public cacheable GETs.
   */
  private getHeaders(_includeAuth: boolean = false): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };
  }

  /**
   * READ: Fetches paginated anime catalog from Cloudflare Worker / D1
   */
  public async fetchCatalog(options: FetchCatalogOptions = {}): Promise<{
    ok: boolean;
    status: 'success' | 'empty' | 'error' | 'offline';
    error: string | null;
    data: AnimePayload[];
    meta: CatalogMeta;
    summary?: CatalogSummary | null;
    total: number;
    page: number;
    totalPages: number;
  }> {
    const requestedPage = Math.max(1, options.page || 1);
    const requestedLimit = Math.max(1, options.limit || 12);

    const queryParams = new URLSearchParams();
    queryParams.set('page', String(requestedPage));
    queryParams.set('limit', String(requestedLimit));
    if (options.search && options.search.trim()) queryParams.set('search', options.search.trim());
    if (options.language && options.language !== 'All') queryParams.set('language', options.language);
    if (options.genre && options.genre !== 'All' && options.genre !== 'All Genres') queryParams.set('genre', options.genre);
    if (options.platform && options.platform !== 'All' && options.platform !== 'All Platforms') queryParams.set('platform', options.platform);
    if (options.platforms && options.platforms.length > 0) queryParams.set('platforms', options.platforms.join(','));
    if (options.type && options.type !== 'All' && options.type !== 'All Types') queryParams.set('type', options.type);
    if (options.status && options.status !== 'All' && options.status !== 'All Status') queryParams.set('status', options.status);
    if (options.episodeLength && options.episodeLength !== 'any') queryParams.set('episodeLength', options.episodeLength);
    if (options.minRating && options.minRating > 0) queryParams.set('minRating', String(options.minRating));
    if (options.fullyDubbed) queryParams.set('fullyDubbed', 'true');
    if (options.verifiedOnly) queryParams.set('verifiedOnly', 'true');
    if (options.freeLegal) queryParams.set('freeLegal', 'true');
    if (options.tvBroadcast) queryParams.set('tvBroadcast', 'true');
    if (options.sort) queryParams.set('sort', options.sort);
    if (options.adminCatalog) {
      queryParams.set('adminCatalog', 'true');
    } else if (options.includePending) {
      queryParams.set('includePending', 'true');
    }
    if (options.includeSummary) queryParams.set('include_summary', '1');
    if (options.locale && options.locale !== 'en') queryParams.set('locale', options.locale);
    if (options.fresh || options.includePending || options.adminCatalog) {
      queryParams.set('fresh', '1');
      queryParams.set('_t', String(Date.now()));
    }

    const qs = queryParams.toString();
    const endpoint = `${CLOUDFLARE_ENDPOINTS.CATALOG}${qs ? `?${qs}` : ''}`;
    const url = getCloudflareUrl(endpoint);

    const fallbackMeta: CatalogMeta = {
      currentPage: requestedPage,
      totalPages: 1,
      totalItems: 0,
      limit: requestedLimit,
      hasNextPage: false,
      hasPrevPage: requestedPage > 1,
    };

    const isBrowserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

    if (isBrowserOffline()) {
      return {
        ok: false,
        status: 'offline',
        error: 'You appear to be offline. Reconnect to the internet and retry.',
        data: [],
        meta: fallbackMeta,
        summary: null,
        total: 0,
        page: requestedPage,
        totalPages: 1,
      };
    }

    const isAdminCatalogRequest = Boolean(options.includePending || options.adminCatalog);
    const canUseClientCache = !options.fresh && !isAdminCatalogRequest;
    const cacheKey = `catalog:${endpoint}`;

    const executeCatalogFetch = async () => {
      let res: Response;
      try {
        res = await this.smartFetch(endpoint, {
          method: 'GET',
          headers: this.getHeaders(isAdminCatalogRequest),
          // Do not bind a shared deduped fetch to a single caller's AbortSignal;
          // only forward signal on uncached fresh/admin requests.
          signal: canUseClientCache ? undefined : options.signal,
        });
      } catch (networkErr: any) {
        if (networkErr?.name === 'AbortError' || options.signal?.aborted) {
          throw networkErr;
        }
        const offline = isBrowserOffline();
        return {
          ok: false,
          status: (offline ? 'offline' : 'error') as 'offline' | 'error',
          error: offline
            ? 'You appear to be offline. Check your connection and try again.'
            : networkErr?.message || 'Unable to reach the catalog server. Please try again.',
          data: [] as AnimePayload[],
          meta: fallbackMeta,
          summary: null as CatalogSummary | null,
          total: 0,
          page: requestedPage,
          totalPages: 1,
        };
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        let serverMsg = '';
        try {
          const parsedErr = JSON.parse(errText);
          serverMsg = parsedErr.error || parsedErr.message || '';
        } catch {
          serverMsg = errText.slice(0, 140);
        }
        console.warn(`[API Notice] GET ${url} received status ${res.status}: ${errText}.`);
        return {
          ok: false,
          status: 'error' as const,
          error: serverMsg || `Catalog server returned HTTP ${res.status}. Please retry.`,
          data: [] as AnimePayload[],
          meta: fallbackMeta,
          summary: null as CatalogSummary | null,
          total: 0,
          page: requestedPage,
          totalPages: 1,
        };
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        console.warn(`[API Notice] Received non-JSON content type (${contentType}) from ${url}.`);
        return {
          ok: false,
          status: 'error' as const,
          error: 'Catalog API returned an unexpected response format. Please retry.',
          data: [] as AnimePayload[],
          meta: fallbackMeta,
          summary: null as CatalogSummary | null,
          total: 0,
          page: requestedPage,
          totalPages: 1,
        };
      }

      let json: any;
      try {
        json = await res.json();
      } catch {
        return {
          ok: false,
          status: 'error' as const,
          error: 'Failed to parse catalog response. Please retry.',
          data: [] as AnimePayload[],
          meta: fallbackMeta,
          summary: null as CatalogSummary | null,
          total: 0,
          page: requestedPage,
          totalPages: 1,
        };
      }

      const data = json?.data || (Array.isArray(json) ? json : []);
      const rawMeta = json?.meta || {};
      const rawPag = json?.pagination || {};

      const currentPage = Number(rawMeta.currentPage ?? rawPag.page ?? requestedPage) || 1;
      const totalItems = Number(rawMeta.totalItems ?? rawPag.total ?? data.length) || 0;
      const paginationTotal =
        Number(json?.paginationTotal ?? rawMeta.paginationTotal ?? rawPag.paginationTotal ?? totalItems) || 0;
      const rawCatalogCount =
        json?.catalogCount ??
        rawMeta.catalogCount ??
        rawPag.catalogCount ??
        json?.releasedTotal ??
        rawMeta.releasedTotal ??
        rawPag.releasedTotal;
      const catalogCount =
        rawCatalogCount !== undefined &&
        rawCatalogCount !== null &&
        Number.isFinite(Number(rawCatalogCount))
          ? Math.max(0, Number(rawCatalogCount))
          : paginationTotal;
      const resolvedLimit = Number(rawMeta.limit ?? rawPag.limit ?? requestedLimit) || requestedLimit;
      const totalPages = Math.max(
        1,
        Number(rawMeta.totalPages ?? rawPag.totalPages ?? Math.ceil(paginationTotal / resolvedLimit)) || 1
      );

      const meta: CatalogMeta = {
        currentPage,
        totalPages,
        totalItems: paginationTotal,
        paginationTotal,
        catalogCount,
        releasedTotal: catalogCount,
        limit: resolvedLimit,
        hasNextPage: rawMeta.hasNextPage !== undefined ? Boolean(rawMeta.hasNextPage) : currentPage < totalPages,
        hasPrevPage: rawMeta.hasPrevPage !== undefined ? Boolean(rawMeta.hasPrevPage) : currentPage > 1,
      };

      const result = {
        ok: true,
        status: (data.length === 0 ? 'empty' : 'success') as 'empty' | 'success',
        error: null as string | null,
        data,
        meta,
        summary: (json?.summary || null) as CatalogSummary | null,
        total: meta.totalItems,
        paginationTotal,
        catalogCount,
        releasedTotal: catalogCount,
        page: meta.currentPage,
        totalPages: meta.totalPages,
      };

      return result;
    };

    if (!canUseClientCache) {
      return executeCatalogFetch();
    }

    if (options.signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const dedupedPromise = queryCache.fetchDeduped(
      cacheKey,
      async () => {
        const result = await executeCatalogFetch();
        if (!result.ok) {
          // Do not retain error responses in the client cache
          queueMicrotask(() => queryCache.invalidate(cacheKey));
        }
        return result;
      },
      { ttlMs: CACHE_TTLS.EXPLORE_MS }
    );

    if (!options.signal) {
      return dedupedPromise;
    }

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        reject(abortErr);
      };
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener('abort', onAbort, { once: true });
      dedupedPromise.then(
        (res) => {
          options.signal?.removeEventListener('abort', onAbort);
          resolve(res);
        },
        (err) => {
          options.signal?.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
  }

  /**
   * READ BY IDS: Fetches full anime details for an array of saved IDs directly from D1 (bypasses pagination caps)
   */
  public async fetchAnimeByIds(ids: (number | string)[]): Promise<AnimePayload[]> {
    const cleanIds = Array.from(
      new Set(
        (ids || [])
          .map((raw) => Number(raw))
          .filter((n) => Number.isInteger(n) && n > 0)
      )
    );
    if (cleanIds.length === 0) return [];

    try {
      const endpoint = `${CLOUDFLARE_ENDPOINTS.CATALOG}?ids=${encodeURIComponent(cleanIds.join(','))}`;
      const res = await this.smartFetch(endpoint, {
        method: 'GET',
        headers: this.getHeaders(false),
      });
      if (!res.ok) return [];
      const json = await res.json().catch(() => ({ data: [] }));
      if (Array.isArray(json.data)) return json.data;
      if (Array.isArray(json)) return json;
    } catch (err) {
      console.warn('[fetchAnimeByIds Notice]:', err);
    }
    return [];
  }

  /**
   * READ LIGHTWEIGHT FULL INDEX: Fetches all published anime with lightweight fields
   * from `/api/anime/index` strictly on demand for Matchmaker, Tier List, Collections,
   * Compare, SEO Hubs, and Roulette.
   * Deduplicated & cached in memory + sessionStorage for 5 minutes.
   */
  public async fetchCatalogIndex(forceRefresh: boolean = false): Promise<AnimePayload[]> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.catalogIndexCache &&
      this.catalogIndexCache.length > 0 &&
      now - this.catalogIndexCachedAt < this.CATALOG_INDEX_TTL_MS
    ) {
      return this.catalogIndexCache;
    }

    if (!forceRefresh) {
      const stored = this.readCatalogIndexFromSessionStorage();
      if (stored && stored.length > 0) {
        this.catalogIndexCache = stored;
        this.catalogIndexCachedAt = now;
        return stored;
      }
    }

    if (!forceRefresh && this.catalogIndexPromise) {
      return this.catalogIndexPromise;
    }

    const reqPromise = (async () => {
      try {
        const indexEndpoint = forceRefresh
          ? `${CLOUDFLARE_ENDPOINTS.CATALOG_INDEX}?fresh=1&_t=${Date.now()}`
          : CLOUDFLARE_ENDPOINTS.CATALOG_INDEX;
        const res = await this.smartFetch(indexEndpoint, {
          method: 'GET',
          headers: this.getHeaders(false),
        });
        if (!res.ok) return this.catalogIndexCache || [];
        const json = await res.json().catch(() => ({ data: [] }));
        const items: AnimePayload[] = Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json)
            ? json
            : [];
        if (items.length > 0) {
          const cachedAt = Date.now();
          this.catalogIndexCache = items;
          this.catalogIndexCachedAt = cachedAt;
          this.writeCatalogIndexToSessionStorage(items, cachedAt);
        }
        return items;
      } catch (err) {
        console.warn('[fetchCatalogIndex Notice]:', err);
        return this.catalogIndexCache || [];
      } finally {
        this.catalogIndexPromise = null;
      }
    })();

    this.catalogIndexPromise = reqPromise;
    return reqPromise;
  }

  /**
   * READ SCHEDULE: Fetches currently airing simulcast anime from `/api/schedule`
   * without triggering the full `/api/anime/index` payload.
   * Deduplicated & cached in memory for 5 minutes.
   */
  public async fetchSchedule(forceRefresh: boolean = false): Promise<AnimePayload[]> {
    return queryCache.fetchDeduped(
      'schedule:airing',
      async () => {
        const endpoint = forceRefresh
          ? `${CLOUDFLARE_ENDPOINTS.SCHEDULE}?fresh=1&_t=${Date.now()}`
          : CLOUDFLARE_ENDPOINTS.SCHEDULE;
        const res = await this.smartFetch(endpoint, {
          method: 'GET',
          headers: this.getHeaders(false),
        });
        if (!res.ok) {
          throw new Error(`Failed to fetch schedule (HTTP ${res.status})`);
        }
        const json = await res.json().catch(() => ({ data: [] }));
        return Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
      },
      { ttlMs: CACHE_TTLS.SCHEDULE_MS, forceRefresh }
    );
  }

  public clearCatalogIndexCache(): void {
    this.catalogIndexCache = null;
    this.catalogIndexCachedAt = 0;
    this.catalogIndexPromise = null;
    this.removeCatalogIndexFromSessionStorage();
    queryCache.invalidatePrefix(['catalog:', 'schedule:', 'anime:', 'pulse:']);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('anidub:catalog-ratings-updated'));
      } catch {
        // Ignore in non-DOM test environments
      }
    }
  }

  /**
   * READ: Fetches single anime details by ID or slug from Cloudflare Worker / D1
   */
  public async getAnimeById(
    id: number | string,
    _userId?: string,
    options?: { locale?: string; fresh?: boolean }
  ): Promise<AnimePayload | null> {
    const safeSegment = encodeURIComponent(String(id).trim());
    const localeQuery =
      options?.locale && options.locale !== 'en'
        ? `?locale=${encodeURIComponent(options.locale)}`
        : '';
    const endpoint = `${CLOUDFLARE_ENDPOINTS.ANIME_BY_ID(safeSegment)}${localeQuery}`;

    return queryCache.fetchDeduped(
      `anime:${endpoint}`,
      async () => {
        const reqEndpoint = options?.fresh
          ? `${endpoint}${localeQuery ? '&' : '?'}fresh=1&_t=${Date.now()}`
          : endpoint;
        const res = await this.smartFetch(reqEndpoint, {
          method: 'GET',
          headers: this.getHeaders(false),
        });

        if (!res.ok) {
          if (res.status === 404) return null;
          throw new Error(`Failed to fetch anime ID ${id} from Cloudflare API`);
        }

        return await res.json();
      },
      { ttlMs: CACHE_TTLS.ANIME_DETAIL_MS, forceRefresh: Boolean(options?.fresh) }
    );
  }

  /**
   * READ: Fetches published translation for an anime and locale (gracefully returns null if none/unmigrated)
   */
  public async fetchPublicAnimeTranslation(
    animeId: number | string,
    locale: string
  ): Promise<AnimeTranslationItem | null> {
    if (!animeId || !locale || locale === 'en') return null;
    try {
      const safeId = encodeURIComponent(String(animeId).trim());
      const endpoint = `/api/anime/${safeId}/translations?locale=${encodeURIComponent(locale)}`;
      const res = await this.smartFetch(endpoint, {
        method: 'GET',
        headers: this.getHeaders(false),
      });
      if (!res.ok) return null;
      const json = await res.json().catch(() => null);
      if (!json || !json.translation) return null;
      return json.translation as AnimeTranslationItem;
    } catch {
      return null;
    }
  }

  /**
   * READ: Dynamically fetches or translates an anime's localized synopsis for the user's selected UI language (`lang`),
   * backed by permanent D1 `anime_synopsis_translations` caching and graceful fallback to English.
   */
  public async fetchAnimeSynopsis(
    animeId: number | string,
    lang: string,
    fallbackEnglishSynopsis: string = ''
  ): Promise<{
    anime_id: string;
    lang: string;
    synopsis: string;
    original_synopsis: string;
    localized_title: string | null;
    source: 'manual' | 'auto' | 'original' | 'fallback_en';
    is_translated: boolean;
  }> {
    const cleanId = String(animeId || '').trim();
    const cleanLang = String(lang || 'en').trim().toLowerCase();
    const cleanEnglish = String(fallbackEnglishSynopsis || '').trim();

    if (!cleanId || !cleanLang || cleanLang === 'en') {
      return {
        anime_id: cleanId,
        lang: 'en',
        synopsis: cleanEnglish,
        original_synopsis: cleanEnglish,
        localized_title: null,
        source: 'original',
        is_translated: false,
      };
    }

    const localCacheKey = `anidub_synopsis_v2:${cleanId}:${cleanLang}`;
    const expectedScriptMap: Record<string, RegExp> = {
      ta: /[\u0B80-\u0BFF]/,
      hi: /[\u0900-\u097F]/,
      te: /[\u0C00-\u0C7F]/,
      ml: /[\u0D00-\u0D7F]/,
      kn: /[\u0C80-\u0CFF]/,
      bn: /[\u0980-\u09FF]/,
    };
    const isValidAutoTranslation = (candidateText: string): boolean => {
      const trimmed = String(candidateText || '').trim();
      if (!trimmed) return false;
      if (cleanEnglish) {
        if (trimmed.toLowerCase() === cleanEnglish.toLowerCase()) return false;
        const ratio = trimmed.length / cleanEnglish.length;
        if (ratio < 0.35 || ratio > 3.0) return false;
      }
      const scriptRegex = expectedScriptMap[cleanLang];
      if (scriptRegex && !scriptRegex.test(trimmed)) return false;
      return true;
    };

    try {
      const safeId = encodeURIComponent(cleanId);
      const endpoint = `/api/anime/${safeId}/synopsis?lang=${encodeURIComponent(cleanLang)}`;
      const res = await this.smartFetch(endpoint, {
        method: 'GET',
        headers: this.getHeaders(false),
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json && typeof json.synopsis === 'string' && json.synopsis.trim()) {
          const isManual = json.source === 'manual';
          const isTranslated =
            (Boolean(json.is_translated) ||
              (json.synopsis.trim().toLowerCase() !== cleanEnglish.toLowerCase() &&
                json.source !== 'fallback_en')) &&
            (isManual || isValidAutoTranslation(json.synopsis));
          if (isTranslated) {
            try {
              if (typeof window !== 'undefined' && window.localStorage) {
                window.localStorage.setItem(
                  localCacheKey,
                  JSON.stringify({
                    synopsis: json.synopsis.trim(),
                    localized_title: json.localized_title || null,
                    source: isManual ? 'manual' : 'auto',
                  })
                );
              }
            } catch {}
            return {
              anime_id: String(json.anime_id || cleanId),
              lang: cleanLang,
              synopsis: json.synopsis.trim(),
              original_synopsis: String(json.original_synopsis || cleanEnglish),
              localized_title: json.localized_title ? String(json.localized_title) : null,
              source: isManual ? 'manual' : 'auto',
              is_translated: true,
            };
          }
        }
      }
    } catch {
      // Proceed to published translation / client fallback
    }

    // Check published manual translation via /api/anime/:id/translations?locale=lang
    const pubTr = await this.fetchPublicAnimeTranslation(cleanId, cleanLang);
    if (pubTr && pubTr.synopsis && pubTr.synopsis.trim()) {
      return {
        anime_id: cleanId,
        lang: cleanLang,
        synopsis: pubTr.synopsis.trim(),
        original_synopsis: cleanEnglish,
        localized_title: pubTr.localized_title || null,
        source: 'manual',
        is_translated: true,
      };
    }

    // Check browser localStorage cache before calling fallback translation
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const cachedRaw = window.localStorage.getItem(localCacheKey);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw);
          if (
            parsed &&
            typeof parsed.synopsis === 'string' &&
            parsed.synopsis.trim() &&
            (parsed.source === 'manual' || isValidAutoTranslation(parsed.synopsis))
          ) {
            return {
              anime_id: cleanId,
              lang: cleanLang,
              synopsis: parsed.synopsis.trim(),
              original_synopsis: cleanEnglish,
              localized_title: parsed.localized_title || null,
              source: parsed.source === 'manual' ? 'manual' : 'auto',
              is_translated: true,
            };
          }
        }
      }
    } catch {}

    // If worker route was not yet deployed on remote worker, translate cleanEnglish via GTX and validate strictly before caching
    if (cleanEnglish) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
            cleanLang
          )}&dt=t&q=${encodeURIComponent(cleanEnglish.slice(0, 2500))}`;
          const gtxRes = await fetch(gtxUrl, { signal: controller.signal });
          if (gtxRes.ok) {
            const gtxData = await gtxRes.json();
            if (Array.isArray(gtxData) && Array.isArray(gtxData[0])) {
              const joined = gtxData[0]
                .map((seg: unknown) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
                .join('')
                .trim();
              if (isValidAutoTranslation(joined)) {
                try {
                  if (typeof window !== 'undefined' && window.localStorage) {
                    window.localStorage.setItem(
                      localCacheKey,
                      JSON.stringify({ synopsis: joined, localized_title: null, source: 'auto' })
                    );
                  }
                } catch {}
                return {
                  anime_id: cleanId,
                  lang: cleanLang,
                  synopsis: joined,
                  original_synopsis: cleanEnglish,
                  localized_title: null,
                  source: 'auto',
                  is_translated: true,
                };
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Fall through to graceful English fallback
      }
    }

    return {
      anime_id: cleanId,
      lang: cleanLang,
      synopsis: cleanEnglish,
      original_synopsis: cleanEnglish,
      localized_title: null,
      source: 'fallback_en',
      is_translated: false,
    };
  }

  /**
   * 1-TAP AI REGIONAL SYNOPSIS TRANSLATION:
   * Calls POST /api/anime/:id/translate-synopsis (`lang: 'ta' | 'hi' | 'te' | 'ml' | 'kn' | 'bn'`)
   * with D1 cache-first lookup and Gemini 2.5 Flash server-side fallback.
   */
  public async translateAnimeSynopsis(
    animeId: number | string,
    lang: 'ta' | 'hi' | 'te' | 'ml' | 'kn' | 'bn' | string
  ): Promise<{
    ok: boolean;
    status: number;
    translatedText: string;
    lang: string;
    cached: boolean;
    error?: string;
  }> {
    const cleanId = String(animeId || '').trim();
    const cleanLang = String(lang || '').trim().toLowerCase();

    if (!cleanId || !['ta', 'hi', 'te', 'ml', 'kn', 'bn'].includes(cleanLang)) {
      return {
        ok: false,
        status: 400,
        translatedText: '',
        lang: cleanLang,
        cached: false,
        error: 'Unsupported regional language selected.',
      };
    }

    try {
      const safeId = encodeURIComponent(cleanId);
      const res = await this.smartFetch(`/api/anime/${safeId}/translate-synopsis`, {
        method: 'POST',
        headers: this.getHeaders(true),
        body: JSON.stringify({ lang: cleanLang }),
      });

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        translatedText?: string;
        synopsis?: string;
        lang?: string;
        cached?: boolean;
        error?: string;
        message?: string;
      } | null;

      const translatedText = String(json?.translatedText || json?.synopsis || '').trim();
      if (res.ok && translatedText) {
        return {
          ok: true,
          status: res.status,
          translatedText,
          lang: String(json?.lang || cleanLang),
          cached: Boolean(json?.cached),
        };
      }

      return {
        ok: false,
        status: res.status,
        translatedText: '',
        lang: cleanLang,
        cached: false,
        error:
          json?.error ||
          json?.message ||
          (res.status === 429
            ? 'Daily translation limit reached. Please try again tomorrow.'
            : 'Unable to translate synopsis right now. Please tap Retry.'),
      };
    } catch {
      return {
        ok: false,
        status: 0,
        translatedText: '',
        lang: cleanLang,
        cached: false,
        error: 'Network error while translating synopsis. Please tap Retry.',
      };
    }
  }

  /**
   * ADMIN: Fetches all localized synopses (manual & auto) for a given anime
   */
  public async fetchAdminAnimeSynopses(
    animeId: number | string
  ): Promise<
    Array<{
      lang: string;
      synopsis: string;
      source: 'manual' | 'auto';
      localized_title?: string | null;
      updated_at?: string;
    }>
  > {
    const safeId = encodeURIComponent(String(animeId).trim());
    try {
      const res = await this.smartFetch(`/api/admin/anime/${safeId}/synopsis`, {
        method: 'GET',
        headers: this.getHeaders(true),
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json && Array.isArray(json.translations)) {
          return json.translations;
        }
      }
    } catch {}

    // Fallback to existing /api/admin/translations?animeId=...
    try {
      const fallback = await this.fetchAdminTranslations({ animeId });
      return fallback.translations
        .filter((t) => Boolean(t.synopsis && t.synopsis.trim()))
        .map((t) => ({
          lang: t.locale,
          synopsis: String(t.synopsis || '').trim(),
          source: 'manual' as const,
          localized_title: t.localized_title || null,
          updated_at: t.updated_at,
        }));
    } catch {
      return [];
    }
  }

  /**
   * ADMIN: Saves a manually edited localized synopsis (`source = 'manual'`) so it takes priority over auto-translations
   */
  public async saveAdminAnimeSynopsis(
    animeId: number | string,
    payload: {
      lang: string;
      synopsis: string;
      localized_title?: string | null;
    }
  ): Promise<{ success: boolean; lang: string; synopsis: string; source: 'manual' }> {
    const safeId = encodeURIComponent(String(animeId).trim());
    const cleanLang = String(payload.lang || '').trim().toLowerCase();
    const cleanSynopsis = String(payload.synopsis || '').trim();

    try {
      const res = await this.smartFetch(`/api/admin/anime/${safeId}/synopsis`, {
        method: 'PUT',
        headers: this.getHeaders(true),
        body: JSON.stringify({
          lang: cleanLang,
          synopsis: cleanSynopsis,
          localized_title: payload.localized_title || null,
        }),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.setItem(
              `anidub_synopsis_v1:${String(animeId).trim()}:${cleanLang}`,
              JSON.stringify({
                synopsis: cleanSynopsis,
                localized_title: payload.localized_title || null,
                source: 'manual',
              })
            );
          }
        } catch {}
        queryCache.invalidatePrefix(['anime:', 'catalog:']);
        return {
          success: true,
          lang: cleanLang,
          synopsis: json?.synopsis || cleanSynopsis,
          source: 'manual',
        };
      }
    } catch {}

    // Fallback to upsertAdminTranslation (`PUT /api/admin/translations/:animeId/:locale`)
    await this.upsertAdminTranslation({
      anime_id: animeId,
      locale: cleanLang,
      localized_title: payload.localized_title || null,
      synopsis: cleanSynopsis,
      translation_status: 'published',
    });
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(
          `anidub_synopsis_v1:${String(animeId).trim()}:${cleanLang}`,
          JSON.stringify({
            synopsis: cleanSynopsis,
            localized_title: payload.localized_title || null,
            source: 'manual',
          })
        );
      }
    } catch {}
    queryCache.invalidatePrefix(['anime:', 'catalog:']);
    return {
      success: true,
      lang: cleanLang,
      synopsis: cleanSynopsis,
      source: 'manual',
    };
  }

  /**
   * DETAILS 2.0 (Phase 2): Fetches regional 5-slider dub quality reviews & aggregates (safe fallback if unmigrated)
   */
  public async fetchDubReviews(
    animeId: number | string,
    lang?: string,
    clerkToken?: string | null
  ): Promise<{
    tableReady: boolean;
    reviews: import('../utils/animeDetailsV2').DubReviewRecord[];
    summary: import('../utils/animeDetailsV2').DubReviewAggregate;
    byLanguage: Record<string, import('../utils/animeDetailsV2').DubReviewAggregate>;
  }> {
    const emptyAgg = {
      count: 0,
      overall: null,
      voice_acting: null,
      voice_casting: null,
      translation_quality: null,
      lip_sync: null,
      emotional_delivery: null,
    };
    try {
      const safeId = encodeURIComponent(String(animeId).trim());
      const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
      const headers: Record<string, string> = {
        ...this.getHeaders(false),
        ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
      };
      const res = await this.smartFetch(`/api/anime/${safeId}/dub-reviews${qs}`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) {
        return { tableReady: false, reviews: [], summary: emptyAgg, byLanguage: {} };
      }
      const json = await res.json().catch(() => null);
      return {
        tableReady: json?.tableReady !== false,
        reviews: Array.isArray(json?.reviews) ? json.reviews : [],
        summary: json?.summary || emptyAgg,
        byLanguage: json?.byLanguage && typeof json.byLanguage === 'object' ? json.byLanguage : {},
      };
    } catch {
      return { tableReady: false, reviews: [], summary: emptyAgg, byLanguage: {} };
    }
  }

  /**
   * DETAILS 2.0 (Phase 2): Submits or updates an authenticated user's 5-slider regional dub quality review
   */
  public async submitDubReview(
    animeId: number | string,
    payload: {
      dub_language: string;
      voice_acting: number;
      voice_casting: number;
      translation_quality: number;
      lip_sync: number;
      emotional_delivery: number;
      review_text?: string;
      has_spoilers?: boolean;
      user_name?: string;
    },
    clerkToken?: string | null
  ): Promise<{ success: boolean; review?: import('../utils/animeDetailsV2').DubReviewRecord }> {
    const safeId = encodeURIComponent(String(animeId).trim());
    const headers: Record<string, string> = {
      ...this.getHeaders(false),
      ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
    };
    const res = await this.smartFetch(`/api/anime/${safeId}/dub-reviews`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to publish dub review (HTTP ${res.status})`);
    }
    queryCache.invalidatePrefix(['anime:', 'catalog:']);
    return { success: true, review: json?.review };
  }

  /**
   * DETAILS 2.0 (Phase 2): Deletes an authenticated user's own regional dub review
   */
  public async deleteDubReview(
    animeId: number | string,
    reviewId: number,
    clerkToken?: string | null
  ): Promise<{ success: boolean }> {
    const safeId = encodeURIComponent(String(animeId).trim());
    const headers: Record<string, string> = {
      ...this.getHeaders(false),
      ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
    };
    const res = await this.smartFetch(`/api/anime/${safeId}/dub-reviews/${reviewId}`, {
      method: 'DELETE',
      headers,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete dub review (HTTP ${res.status})`);
    }
    queryCache.invalidatePrefix(['anime:', 'catalog:']);
    return { success: true };
  }

  /**
   * Fetches Website User Anime Ratings (1–10), calculated average, distribution, and reviews.
   */
  public async fetchAnimeUserRatings(
    animeId: number | string,
    clerkToken?: string | null
  ): Promise<import('../utils/animeDetailsV2').AnimeUserRatingsData> {
    const fallback: import('../utils/animeDetailsV2').AnimeUserRatingsData = {
      tableReady: false,
      anime_id: String(animeId),
      averageRating: null,
      totalRatings: 0,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0, 9: 0, 10: 0 },
      currentUserRating: null,
      reviews: [],
    };
    try {
      const safeId = encodeURIComponent(String(animeId).trim());
      const headers: Record<string, string> = {
        ...this.getHeaders(false),
        ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
      };
      const res = await this.smartFetch(`/api/anime/${safeId}/user-ratings`, {
        method: 'GET',
        headers,
      });
      if (!res.ok) return fallback;
      const json = await res.json().catch(() => null);
      if (!json) return fallback;
      return {
        tableReady: json.tableReady !== false,
        anime_id: String(json.anime_id || animeId),
        averageRating:
          typeof json.averageRating === 'number' && Number.isFinite(json.averageRating)
            ? json.averageRating
            : null,
        totalRatings: Number(json.totalRatings || 0),
        distribution:
          json.distribution && typeof json.distribution === 'object'
            ? json.distribution
            : fallback.distribution,
        currentUserRating: json.currentUserRating || null,
        reviews: Array.isArray(json.reviews) ? json.reviews : [],
      };
    } catch {
      return fallback;
    }
  }

  /**
   * Submits or updates the logged-in user's 1–10 anime rating + optional review.
   */
  public async submitAnimeUserRating(
    animeId: number | string,
    payload: {
      rating: number;
      review_text?: string;
      has_spoilers?: boolean;
      user_name?: string;
    },
    clerkToken?: string | null
  ): Promise<import('../utils/animeDetailsV2').AnimeUserRatingsData> {
    const safeId = encodeURIComponent(String(animeId).trim());
    const headers: Record<string, string> = {
      ...this.getHeaders(false),
      ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
    };
    const res = await this.smartFetch(`/api/anime/${safeId}/user-ratings`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save your anime rating (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      tableReady: json.tableReady !== false,
      anime_id: String(json.anime_id || animeId),
      averageRating:
        typeof json.averageRating === 'number' && Number.isFinite(json.averageRating)
          ? json.averageRating
          : null,
      totalRatings: Number(json.totalRatings || 0),
      distribution: json.distribution || {
        1: 0,
        2: 0,
        3: 0,
        4: 0,
        5: 0,
        6: 0,
        7: 0,
        8: 0,
        9: 0,
        10: 0,
      },
      currentUserRating: json.currentUserRating || null,
      reviews: Array.isArray(json.reviews) ? json.reviews : [],
    };
  }

  /**
   * Deletes the logged-in user's own rating (or specific record if admin/owner deletes by ID).
   */
  public async deleteAnimeUserRating(
    animeId: number | string,
    clerkToken?: string | null,
    ratingId?: number
  ): Promise<import('../utils/animeDetailsV2').AnimeUserRatingsData> {
    const safeId = encodeURIComponent(String(animeId).trim());
    const headers: Record<string, string> = {
      ...this.getHeaders(false),
      ...(clerkToken ? { Authorization: `Bearer ${clerkToken}` } : {}),
    };
    const endpoint =
      typeof ratingId === 'number' && ratingId > 0
        ? `/api/anime/${safeId}/user-ratings/${ratingId}`
        : `/api/anime/${safeId}/user-ratings`;
    const res = await this.smartFetch(endpoint, {
      method: 'DELETE',
      headers,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete rating (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      tableReady: json.tableReady !== false,
      anime_id: String(json.anime_id || animeId),
      averageRating:
        typeof json.averageRating === 'number' && Number.isFinite(json.averageRating)
          ? json.averageRating
          : null,
      totalRatings: Number(json.totalRatings || 0),
      distribution: json.distribution || {
        1: 0,
        2: 0,
        3: 0,
        4: 0,
        5: 0,
        6: 0,
        7: 0,
        8: 0,
        9: 0,
        10: 0,
      },
      currentUserRating: json.currentUserRating ?? null,
      reviews: Array.isArray(json.reviews) ? json.reviews : [],
    };
  }

  /**
   * DETAILS 2.0 (Phase 2): Fetches verified Anime Universe / Smart Watch Order links from D1
   */
  public async fetchAnimeFranchise(animeId: number | string): Promise<{
    tableReady: boolean;
    franchiseKey: string | null;
    entries: import('../utils/animeDetailsV2').FranchiseLinkItem[];
  }> {
    try {
      const safeId = encodeURIComponent(String(animeId).trim());
      const res = await this.smartFetch(`/api/anime/${safeId}/franchise`, {
        method: 'GET',
        headers: this.getHeaders(false),
      });
      if (!res.ok) return { tableReady: false, franchiseKey: null, entries: [] };
      const json = await res.json().catch(() => null);
      return {
        tableReady: json?.tableReady !== false,
        franchiseKey: json?.franchiseKey || null,
        entries: Array.isArray(json?.entries) ? json.entries : [],
      };
    } catch {
      return { tableReady: false, franchiseKey: null, entries: [] };
    }
  }

  /**
   * DETAILS 2.0 (Phase 2): Fetches verified Characters & Indian Voice Actors from D1
   */
  public async fetchAnimeCast(
    animeId: number | string,
    lang?: string
  ): Promise<{
    tableReady: boolean;
    entries: import('../utils/animeDetailsV2').VerifiedCastEntry[];
    languages: string[];
    byLanguage: Record<string, import('../utils/animeDetailsV2').VerifiedCastEntry[]>;
  }> {
    try {
      const safeId = encodeURIComponent(String(animeId).trim());
      const qs = lang ? `?lang=${encodeURIComponent(lang)}` : '';
      const res = await this.smartFetch(`/api/anime/${safeId}/cast${qs}`, {
        method: 'GET',
        headers: this.getHeaders(false),
      });
      if (!res.ok) return { tableReady: false, entries: [], languages: [], byLanguage: {} };
      const json = await res.json().catch(() => null);
      return {
        tableReady: json?.tableReady !== false,
        entries: Array.isArray(json?.entries) ? json.entries : [],
        languages: Array.isArray(json?.languages) ? json.languages : [],
        byLanguage: json?.byLanguage && typeof json.byLanguage === 'object' ? json.byLanguage : {},
      };
    } catch {
      return { tableReady: false, entries: [], languages: [], byLanguage: {} };
    }
  }

  /**
   * ADMIN: Fetches all anime translations & per-locale coverage stats
   */
  public async fetchAdminTranslations(filters?: {
    locale?: string;
    status?: string;
    animeId?: string | number;
  }): Promise<AdminTranslationsResponse> {
    const qs = new URLSearchParams();
    if (filters?.locale) qs.set('locale', filters.locale);
    if (filters?.status) qs.set('status', filters.status);
    if (filters?.animeId !== undefined) qs.set('animeId', String(filters.animeId));
    const endpoint = `/api/admin/translations${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await this.smartFetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load translations (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json.success),
      tableReady: json.tableReady !== false,
      notice: json.notice,
      totalAnime: Number(json.totalAnime) || 0,
      translations: Array.isArray(json.translations) ? json.translations : [],
      coverage: Array.isArray(json.coverage) ? json.coverage : [],
      animeSourceHashes: (json.animeSourceHashes && typeof json.animeSourceHashes === 'object')
        ? json.animeSourceHashes
        : {},
    };
  }

  /**
   * ADMIN: Upserts an anime translation record (never modifies English catalog tables)
   */
  public async upsertAdminTranslation(payload: {
    anime_id: string | number;
    locale: string;
    localized_title?: string | null;
    synopsis?: string | null;
    description?: string | null;
    translation_status?: 'draft' | 'reviewed' | 'published';
  }): Promise<{ success: boolean; translation: AnimeTranslationItem }> {
    const safeId = encodeURIComponent(String(payload.anime_id).trim());
    const safeLocale = encodeURIComponent(String(payload.locale).trim().toLowerCase());
    const res = await this.smartFetch(`/api/admin/translations/${safeId}/${safeLocale}`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save translation (HTTP ${res.status})`);
    }
    return json;
  }

  /**
   * SUBMIT COMMUNITY ANIME: Allows authenticated normal users to submit anime into the pending moderation queue (/api/anime/submit)
   */
  public async submitCommunityAnime(payload: AnimePayload): Promise<{ success: boolean; id?: number; animeId?: number; submissionStatus?: string; message?: string }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.SUBMIT_ANIME;
    const res = await this.smartFetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(false),
      body: JSON.stringify({
        ...payload,
        status: 'pending',
        submissionStatus: 'pending',
      })
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errorMsg = `Failed to submit anime (Status ${res.status})`;
      try {
        const json = JSON.parse(errText);
        if (json.error) errorMsg = json.error;
      } catch {
        if (errText) errorMsg = errText;
      }
      throw new Error(errorMsg);
    }

    return await res.json();
  }

  /**
   * CREATE: Adds a new anime to Cloudflare D1
   */
  /**
   * UPLOAD / IMPORT CSV: Sends CSV text or array to backend import route
   */
  public async uploadCSV(
    payload:
      | {
          csvText?: string;
          animeList?: Record<string, unknown>[];
          totalRows?: number;
          invalidRows?: number;
          errors?: string[];
        }
      | string
  ): Promise<{
    success: boolean;
    totalRows?: number;
    addedToPending?: number;
    skippedDuplicates?: number;
    duplicateTitles?: string[];
    invalidRows?: number;
    errors?: string[];
    count?: number;
    skipped?: number;
    insertedCount?: number;
    skippedCount?: number;
    skippedTitles?: string[];
    addedTitles?: string[];
    message?: string;
    error?: string;
  }> {
    const endpoint = '/api/admin/import-csv';
    const bodyData = typeof payload === 'string' ? { csvText: payload } : payload;

    const res = await this.smartFetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(bodyData),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errorMsg = `CSV Import failed (Status ${res.status})`;
      try {
        const json = JSON.parse(errText);
        if (json.error) errorMsg = json.error;
      } catch {
        if (errText) errorMsg = errText;
      }
      throw new Error(errorMsg);
    }

    const uploaded = await res.json();
    this.clearCatalogIndexCache();
    return uploaded;
  }

  /**
   * FETCH PENDING: Gets pending moderation queue items
   */
  public async fetchPendingItems(): Promise<AnimePayload[]> {
    const endpoint = '/api/admin/pending';
    try {
      const res = await this.smartFetch(endpoint, {
        method: 'GET',
        headers: this.getHeaders(true)
      });
      if (!res.ok) return [];
      const json = await res.json();
      return json.data || json.pending || [];
    } catch {
      return [];
    }
  }

  /**
   * CLEAR PENDING QUEUE: Clears all items in pending moderation queue
   */
  public async clearPendingQueue(): Promise<{ success: boolean; message?: string }> {
    const endpoint = '/api/admin/clear-pending';
    try {
      const res = await this.smartFetch(endpoint, {
        method: 'POST',
        headers: this.getHeaders(true)
      });
      if (!res.ok) {
        throw new Error(`Failed to clear pending queue (Status ${res.status})`);
      }
      return await res.json();
    } catch (err: any) {
      console.error('[clearPendingQueue Error]:', err);
      throw err;
    }
  }

  public async createAnime(payload: AnimePayload): Promise<{ success: boolean; animeId?: number; data?: any }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.CATALOG;
    const res = await this.smartFetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errorMsg = `Failed to create anime (Status ${res.status})`;
      try {
        const json = JSON.parse(errText);
        if (json.error) errorMsg = json.error;
      } catch {
        if (errText) errorMsg = errText;
      }
      throw new Error(errorMsg);
    }

    const created = await res.json();
    this.clearCatalogIndexCache();
    return created;
  }

  /**
   * UPDATE: Updates an existing anime in Cloudflare D1 / Worker
   */
  public async updateAnime(id: number | string, payload: Partial<AnimePayload>): Promise<{ success: boolean; id: string | number; data?: any }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.ANIME_BY_ID(id);
    const cleanPayload = {
      ...payload,
      id: id,
      rating: payload.rating !== undefined ? Number(parseFloat(String(payload.rating)).toFixed(1)) : undefined
    };

    let res: Response;
    try {
      res = await this.smartFetch(endpoint, {
        method: 'PUT',
        headers: this.getHeaders(true),
        body: JSON.stringify(cleanPayload)
      });
    } catch (networkErr: any) {
      throw new Error(`[ERROR] Network/CORS Failed: ${networkErr.message} while reaching ${endpoint}`);
    }

    // Fallback to PATCH if method PUT is not accepted or returned 405
    if (res.status === 405) {
      try {
        res = await this.smartFetch(endpoint, {
          method: 'PATCH',
          headers: this.getHeaders(true),
          body: JSON.stringify(cleanPayload)
        });
      } catch (patchErr: any) {
        throw new Error(`[ERROR] Network/CORS Failed on PATCH: ${patchErr.message} while reaching ${endpoint}`);
      }
    }

    if (!res.ok) {
      let errBody = '';
      let parsedJson: any = null;
      try {
        parsedJson = await res.json();
        errBody = parsedJson.error || parsedJson.message || JSON.stringify(parsedJson);
      } catch {
        errBody = await res.text().catch(() => res.statusText);
      }
      const err: any = new Error(
        res.status === 409
          ? errBody || 'Conflict: This anime was modified in another session.'
          : `[ERROR] Backend returned ${res.status} (${res.statusText}): ${errBody || 'Update rejected'}`
      );
      err.status = res.status;
      if (parsedJson?.conflict) {
        err.conflict = true;
        err.currentRecord = parsedJson.currentRecord;
        err.currentUpdatedAt = parsedJson.currentUpdatedAt;
      }
      throw err;
    }

    const updated = await res.json();
    this.clearCatalogIndexCache();
    return updated;
  }

  /**
   * DELETE: Deletes an anime from Cloudflare D1 (archives into admin_recycle_bin first)
   */
  public async deleteAnime(id: number | string): Promise<{ success: boolean; recycleBinId?: number | null }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.ANIME_BY_ID(id);
    let res: Response;
    try {
      res = await this.smartFetch(endpoint, {
        method: 'DELETE',
        headers: this.getHeaders(true)
      });
    } catch (networkErr: any) {
      console.warn(`[Network Notice] Could not reach ${endpoint} for delete:`, networkErr.message);
      return { success: true };
    }

    if (res.status === 404 || res.status === 204) {
      return { success: true };
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      let errorMsg = `Failed to delete anime ID ${id} (Status ${res.status})`;
      try {
        const json = JSON.parse(errText);
        if (json.error) errorMsg = json.error;
      } catch {
        if (errText) errorMsg = errText;
      }
      if (/not found/i.test(errorMsg)) {
        return { success: true };
      }
      throw new Error(errorMsg);
    }

    const deleted = await res.json().catch(() => ({ success: true }));
    this.clearCatalogIndexCache();
    return deleted;
  }

  /**
   * REJECT: Rejects a pending submission from Cloudflare D1 with optional preset reason and moderator note
   */
  public async rejectAnime(
    id: number | string,
    options?: { reasonPreset?: string | null; moderatorNote?: string | null }
  ): Promise<{ success: boolean; recycleBinId?: number | null }> {
    try {
      const res = await this.smartFetch(`/api/admin/reject/${encodeURIComponent(String(id))}`, {
        method: 'POST',
        headers: this.getHeaders(true),
        body: JSON.stringify(options || {}),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({ success: true }));
        this.clearCatalogIndexCache();
        return data;
      }
      return await this.deleteAnime(id);
    } catch (err: any) {
      if (/not found/i.test(err?.message || '')) {
        return { success: true };
      }
      throw err;
    }
  }

  /**
   * APPROVE: Approves a pending submission in Cloudflare D1
   */
  public async approveAnime(id: number | string, status?: string): Promise<any> {
    const endpoint = CLOUDFLARE_ENDPOINTS.APPROVE(id);
    const payload: Record<string, any> = { submissionStatus: 'approved' };
    if (status) {
      payload.status = status;
      payload.airing_status = status;
    }
    const res = await this.smartFetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.error || `Failed to approve anime ID ${id} on Cloudflare D1`);
    }

    const approved = await res.json();
    this.clearCatalogIndexCache();
    return approved;
  }

  /**
   * LIKE: Registers like increment or decrement in Cloudflare Worker / D1 (Verified via Clerk Bearer JWT)
   */
  public async likeAnime(id: number | string, options?: { action?: 'like' | 'unlike'; delta?: number; userId?: string }): Promise<{ success: boolean; likes?: number; likesCount?: number }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.LIKE(id);
    const { userId: _ignoredUserId, ...safeOptions } = options || {};
    let res: Response;
    try {
      res = await this.smartFetch(endpoint, {
        method: 'POST',
        headers: this.getHeaders(false),
        credentials: 'include',
        body: JSON.stringify(safeOptions)
      });
    } catch (networkErr: any) {
      throw new Error(`[Network/Fetch Error] Unable to connect to ${endpoint}: ${networkErr.message}`);
    }

    if (!res.ok) {
      let errDetail = '';
      let isAlreadyVoted = false;
      try {
        const errJson = await res.json();
        errDetail = errJson.message || errJson.error || JSON.stringify(errJson);
        if (errJson.alreadyVoted || errJson.error === 'Already voted' || /already voted/i.test(errDetail)) {
          isAlreadyVoted = true;
        }
      } catch {
        errDetail = await res.text().catch(() => res.statusText);
        if (/already voted/i.test(errDetail)) isAlreadyVoted = true;
      }
      const httpError: HttpStatusError = new Error(isAlreadyVoted ? 'Already voted' : `HTTP ${res.status} (${res.statusText}): ${errDetail || 'Failed to update like'} at ${endpoint}`);
      httpError.status = res.status;
      httpError.statusText = res.statusText;
      httpError.alreadyVoted = isAlreadyVoted;
      httpError.rawMessage = errDetail;
      httpError.url = endpoint;
      throw httpError;
    }

    const likeResult = await res.json();
    queryCache.invalidatePrefix(['catalog:', 'anime:']);
    return likeResult;
  }

  /**
   * VOTE: Registers community upvote in Cloudflare D1 (Verified via Clerk Bearer JWT)
   */
  public async upvoteAnime(id: number | string, options?: { action?: 'up' | 'down'; delta?: number; userId?: string }): Promise<{ success: boolean; upvotes?: number; popularity?: number }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.VOTE(id);
    const { userId: _ignoredUserId, ...safeOptions } = options || {};
    let res: Response;
    try {
      res = await this.smartFetch(endpoint, {
        method: 'POST',
        headers: this.getHeaders(false),
        body: JSON.stringify(safeOptions)
      });
    } catch (networkErr: any) {
      throw new Error(`[Network/Fetch Error] Unable to connect to ${endpoint}: ${networkErr.message}`);
    }

    if (!res.ok) {
      let errDetail = '';
      let isAlreadyVoted = false;
      try {
        const errJson = await res.json();
        errDetail = errJson.message || errJson.error || JSON.stringify(errJson);
        if (errJson.alreadyVoted || errJson.error === 'Already voted' || /already voted/i.test(errDetail)) {
          isAlreadyVoted = true;
        }
      } catch {
        errDetail = await res.text().catch(() => res.statusText);
        if (/already voted/i.test(errDetail)) isAlreadyVoted = true;
      }
      const httpError: HttpStatusError = new Error(isAlreadyVoted ? 'Already voted' : `HTTP ${res.status} (${res.statusText}): ${errDetail || 'Failed to update upvote'} at ${endpoint}`);
      httpError.status = res.status;
      httpError.statusText = res.statusText;
      httpError.alreadyVoted = isAlreadyVoted;
      httpError.rawMessage = errDetail;
      httpError.url = endpoint;
      throw httpError;
    }

    const voteResult = await res.json();
    queryCache.invalidatePrefix(['catalog:', 'anime:']);
    return voteResult;
  }

  /**
   * VOTE STATUS: Checks if current authenticated user has already voted for this anime
   */
  public async checkVoteStatus(id: number | string, _userId?: string): Promise<{ hasLiked: boolean; hasUpvoted: boolean }> {
    try {
      const endpoint = `/api/anime/${id}/vote-status`;
      const res = await this.smartFetch(endpoint, {
        headers: this.getHeaders(false)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (_) {}
    return { hasLiked: false, hasUpvoted: false };
  }

  /**
   * UPLOAD: Proxies image upload to ImgBB via Cloudflare Worker backend
   */
  public async uploadImage(base64Image: string, filename?: string, mimeType?: string): Promise<{ success: boolean; url: string; display_url?: string }> {
    const endpoint = CLOUDFLARE_ENDPOINTS.UPLOAD;
    const res = await this.smartFetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders(false),
      body: JSON.stringify({
        image: base64Image,
        filename: filename || 'poster.png',
        ...(mimeType ? { mimeType } : {}),
        type: 'POSTER'
      })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to upload image through Cloudflare backend');
    }

    return await res.json();
  }

  /**
   * USER STATS: Fetches real review and vote counts for the user from D1
   */
  public async fetchUserStats(): Promise<{ reviewCount: number; voteCount: number }> {
    try {
      const endpoint = CLOUDFLARE_ENDPOINTS.USER_STATS;
      const res = await this.smartFetch(endpoint, {
        headers: this.getHeaders(false)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (err) {
      console.warn('Failed to fetch user stats from server:', err);
    }
    return { reviewCount: 0, voteCount: 0 };
  }

  /**
   * ADMIN: Verifies current Clerk JWT session with backend (/api/admin/verify) and returns detailed status/error
   */
  public async verifyAdminDetailed(explicitToken?: string | null): Promise<{ ok: boolean; error?: string }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.VERIFY_ADMIN, {
        method: 'GET',
        headers: {
          ...this.getHeaders(true),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 200) {
        return { ok: true };
      }
      const backendError = data.error || data.message || `HTTP ${res.status}`;
      return { ok: false, error: `Backend Error: ${backendError}` };
    } catch (err: any) {
      return { ok: false, error: `Backend Error: ${err?.message || 'Unable to reach /api/admin/verify'}` };
    }
  }

  /**
   * ADMIN: Verifies current Clerk JWT session with backend
   */
  public async verifyAdmin(explicitToken?: string | null): Promise<boolean> {
    const res = await this.verifyAdminDetailed(explicitToken);
    return res.ok;
  }

  /**
   * ADMIN: Verifies Clerk Admin JWT session on the backend without sending client-side email or userId
   */
  public async loginAdmin(explicitToken?: string | null): Promise<{ success: boolean; error?: string }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      const authHeaders = {
        ...this.getHeaders(true),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };

      const verifyRes = await this.smartFetch(CLOUDFLARE_ENDPOINTS.VERIFY_ADMIN, {
        method: 'GET',
        headers: authHeaders,
      });
      const verifyData = await verifyRes.json().catch(() => ({}));
      if (verifyRes.status === 200) {
        return { success: true };
      }

      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.LOGIN_ADMIN, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 200) {
        return { success: true };
      }
      const backendError =
        verifyData.error ||
        verifyData.message ||
        data.error ||
        data.message ||
        `HTTP ${verifyRes.status}`;
      return {
        success: false,
        error: `Backend Error: ${backendError}`
      };
    } catch (err: any) {
      console.error('Admin login error:', err);
      return { success: false, error: `Backend Error: ${err.message}` };
    }
  }

  /**
   * WATCHLIST: Fetches the user's watchlist from Cloudflare D1 with hydration status
   */
  public async fetchWatchlistDetailed(explicitToken?: string | null): Promise<{
    ok: boolean;
    items: AnimePayload[];
    ids: number[];
    unauthenticated?: boolean;
  }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) {
        return { ok: false, items: [], ids: [], unauthenticated: true };
      }

      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.WATCHLIST, {
        method: 'GET',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
      });
      if (res.status === 401) {
        return { ok: false, items: [], ids: [], unauthenticated: true };
      }
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const items = Array.isArray(data.data)
          ? data.data
          : Array.isArray(data.watchlist)
          ? data.watchlist
          : [];
        const ids = normalizeWatchlistIds(
          Array.isArray(data.watchlist) && data.watchlist.every((x: any) => typeof x === 'number' || typeof x === 'string')
            ? data.watchlist
            : items
        );
        return { ok: true, items, ids };
      }
    } catch (err) {
      console.warn('Failed to fetch watchlist:', err);
    }
    return { ok: false, items: [], ids: [] };
  }

  /**
   * WATCHLIST: Fetches the user's watchlist from Cloudflare D1
   */
  public async fetchWatchlist(explicitToken?: string | null): Promise<AnimePayload[]> {
    const res = await this.fetchWatchlistDetailed(explicitToken);
    return res.items;
  }

  /**
   * WATCHLIST: Adds an anime to the authenticated user's D1 watchlist via POST /api/watchlist
   */
  public async addToWatchlist(
    animeId: number | string,
    explicitToken?: string | null
  ): Promise<{ success: boolean; watchlisted: boolean; error?: string }> {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return { success: false, watchlisted: false, error: 'Valid anime_id is required' };
    }
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) {
        return { success: false, watchlisted: false, error: 'Not authenticated' };
      }
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.WATCHLIST, {
        method: 'POST',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ anime_id: idNum }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return { success: true, watchlisted: data.watchlisted !== false };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, watchlisted: false, error: errData.error };
    } catch (err: any) {
      return { success: false, watchlisted: false, error: err?.message };
    }
  }

  /**
   * WATCHLIST: Removes an anime from the authenticated user's D1 watchlist via DELETE /api/watchlist
   */
  public async removeFromWatchlist(
    animeId: number | string,
    explicitToken?: string | null
  ): Promise<{ success: boolean; watchlisted: boolean; error?: string }> {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return { success: false, watchlisted: false, error: 'Valid anime_id is required' };
    }
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) {
        return { success: false, watchlisted: false, error: 'Not authenticated' };
      }
      const res = await this.smartFetch(`${CLOUDFLARE_ENDPOINTS.WATCHLIST}?anime_id=${idNum}`, {
        method: 'DELETE',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ anime_id: idNum }),
      });
      if (res.ok) {
        return { success: true, watchlisted: false };
      }
      const errData = await res.json().catch(() => ({}));
      return { success: false, watchlisted: true, error: errData.error };
    } catch (err: any) {
      return { success: false, watchlisted: true, error: err?.message };
    }
  }

  /**
   * WATCHLIST: Toggles an anime in the watchlist.
   * - Sends DELETE /api/watchlist when removing an already saved anime.
   * - Sends POST /api/watchlist when adding a new anime.
   * - Falls back cleanly to localStorage for guest (unauthenticated) users.
   */
  public async toggleWatchlist(
    animeId: number | string,
    currentlyWatchlisted?: boolean,
    explicitToken?: string | null
  ): Promise<{ success: boolean; watchlisted: boolean; localOnly?: boolean }> {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return { success: false, watchlisted: false };
    }

    const token = explicitToken || (await getClerkSessionToken());
    if (!token) {
      const currentGuestIds = readWatchlistFromStorage();
      const { ids, watchlisted } = toggleWatchlistIdLocally(currentGuestIds, idNum);
      writeWatchlistToStorage(ids, 'guest');
      return { success: true, watchlisted, localOnly: true };
    }

    let isSaved = currentlyWatchlisted;
    if (isSaved === undefined) {
      const serverRes = await this.fetchWatchlistDetailed(token);
      if (serverRes.ok) {
        isSaved = serverRes.ids.includes(idNum);
      } else {
        isSaved = readWatchlistFromStorage().includes(idNum);
      }
    }

    if (isSaved) {
      return this.removeFromWatchlist(idNum, token);
    }
    return this.addToWatchlist(idNum, token);
  }

  /**
   * FEEDBACK: Submits user feedback or bug report (honest 2xx verification, detailed error reporting)
   */
  public async submitFeedback(
    payload: FeedbackSubmitPayload
  ): Promise<{ success: boolean; error?: string; status?: number }> {
    try {
      const normalizedPayload = {
        ...payload,
        feedback: payload.feedback || payload.message || '',
      };
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.FEEDBACK, {
        method: 'POST',
        headers: this.getHeaders(false),
        body: JSON.stringify(normalizedPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        return { success: true, status: res.status };
      }
      return {
        success: false,
        status: res.status,
        error: data?.error || data?.message || `Server returned HTTP ${res.status}. Please try again.`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while submitting feedback. Your message has been preserved.',
      };
    }
  }

  /**
   * CHAT: Fetches paginated community chat messages (latest 50 first, cursor pagination via beforeId)
   */
  public async fetchChatHistoryPage(options?: {
    limit?: number;
    beforeId?: number | null;
  }): Promise<{
    ok: boolean;
    messages: ChatMessageRecord[];
    hasMore: boolean;
    nextBeforeId: number | null;
    error?: string;
  }> {
    try {
      const qs = new URLSearchParams();
      if (options?.limit && options.limit > 0) qs.set('limit', String(Math.min(options.limit, 100)));
      if (options?.beforeId && options.beforeId > 0) qs.set('beforeId', String(options.beforeId));
      const query = qs.toString();
      const endpoint = `${CLOUDFLARE_ENDPOINTS.CHAT}${query ? `?${query}` : ''}`;
      const res = await this.smartFetch(endpoint, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const messages: ChatMessageRecord[] = Array.isArray(data)
          ? data
          : data.messages || data.data || [];
        return {
          ok: true,
          messages,
          hasMore: Boolean(data?.hasMore),
          nextBeforeId:
            data?.nextBeforeId !== undefined && data?.nextBeforeId !== null
              ? Number(data.nextBeforeId)
              : null,
        };
      }
      return {
        ok: false,
        messages: [],
        hasMore: false,
        nextBeforeId: null,
        error: `Chat server returned HTTP ${res.status}`,
      };
    } catch (err: any) {
      console.warn('Failed to fetch chat history:', err);
      return {
        ok: false,
        messages: [],
        hasMore: false,
        nextBeforeId: null,
        error: err?.message || 'Failed to load chat history',
      };
    }
  }

  /**
   * CHAT: Fetches recent community chat messages (backwards-compatible wrapper)
   */
  public async fetchChatHistory(options?: { limit?: number; beforeId?: number | null }): Promise<ChatMessageRecord[]> {
    const page = await this.fetchChatHistoryPage(options);
    return page.messages;
  }

  /**
   * CHAT: Sends a new message or review to the community chat (User identity verified on backend from Clerk JWT)
   */
  public async sendChatMessage(payload: ChatMessagePayload, explicitToken?: string | null): Promise<{ success: boolean; message?: ChatMessageRecord; error?: string }> {
    try {
      const { clerk_user_id: _ignoredClerkId, user_id: _ignoredUserId, userId: _ignoredUid, ...safePayload } = payload || {};
      const headers = this.getHeaders(false);
      const token = explicitToken || safePayload.token || await getClerkSessionToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const bodyWithToken: ChatMessagePayload = {
        ...safePayload,
        ...(token ? { token } : {}),
      };
      let res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.CHAT, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyWithToken)
      });
      let data = await res.json().catch(() => ({}));

      // If Pages /api/chat lacks CLERK_SECRET_KEY or fails in production, retry directly against the dedicated anime-chat worker
      if (
        (!res.ok || data.success === false) &&
        typeof window !== 'undefined' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1' &&
        !window.location.hostname.includes('.run.app') &&
        (res.status === 401 || res.status === 404 || res.status >= 500 || String(data?.error || '').includes('CLERK_SECRET_KEY'))
      ) {
        try {
          const workerRes = await fetch(`${CHAT_WORKER_HTTP_URL}${CLOUDFLARE_ENDPOINTS.CHAT}`, {
            method: 'POST',
            headers,
            cache: 'no-store',
            body: JSON.stringify(bodyWithToken),
          });
          const workerData = await workerRes.json().catch(() => ({}));
          if (workerRes.ok && workerData.success !== false) {
            return { success: true, message: workerData.message || workerData };
          }
          res = workerRes;
          data = workerData;
        } catch {
          // Preserve original error response below
        }
      }

      if (res.ok && data.success !== false) {
        return { success: true, message: data.message || data };
      }
      return { success: false, error: data.error || 'Failed to send message' };
    } catch (err: any) {
      console.warn('Failed to send chat message:', err);
      return { success: false, error: err.message };
    }
  }

  /**
   * RATE: Submits a 10-point community rating for an anime via /api/rate (UPSERT; userId extracted from Clerk JWT on backend)
   */
  public async submitCommunityRating(
    id: number | string,
    rating: number,
    _userId?: string,
    username?: string
  ): Promise<{ success: boolean; communityRating: number; totalVotes: number; userRating: number }> {
    try {
      const res = await this.smartFetch('/api/rate', {
        method: 'POST',
        headers: this.getHeaders(false),
        body: JSON.stringify({
          anime_id: Number(id),
          rating,
          username
        })
      });
      if (res.ok) {
        const ratingData = await res.json();
        this.clearCatalogIndexCache();
        return ratingData;
      }
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Failed to submit community rating');
    } catch (err: any) {
      console.error('Community rating error:', err);
      throw err;
    }
  }

  /**
   * GET COMMUNITY RATING: Fetches average community rating and vote count
   */
  public async getCommunityRating(
    id: number | string,
    _userId?: string
  ): Promise<{ communityRating: number; totalVotes: number; userRating: number | null }> {
    try {
      const qs = new URLSearchParams({ anime_id: String(id) });
      const res = await this.smartFetch(`/api/rate?${qs.toString()}`, {
        method: 'GET',
        headers: this.getHeaders(false)
      });
      if (res.ok) {
        return await res.json();
      }
      return { communityRating: 0, totalVotes: 0, userRating: null };
    } catch (err) {
      return { communityRating: 0, totalVotes: 0, userRating: null };
    }
  }

  /**
   * RATE: Submits a star rating for an anime (backwards compatible; userId extracted from Clerk JWT on backend)
   */
  public async rateAnime(id: number | string, rating: number, _userId?: string, username?: string): Promise<{ success: boolean; rating: number; communityRating?: number; totalVotes?: number }> {
    try {
      const res = await this.smartFetch('/api/rate', {
        method: 'POST',
        headers: this.getHeaders(false),
        body: JSON.stringify({ anime_id: Number(id), rating, username })
      });
      if (res.ok) {
        const data = await res.json();
        this.clearCatalogIndexCache();
        return {
          success: true,
          rating: data.communityRating || data.rating || rating,
          communityRating: data.communityRating,
          totalVotes: data.totalVotes
        };
      }
      throw new Error('Failed to submit rating');
    } catch (err: any) {
      console.error('Rate anime error:', err);
      throw err;
    }
  }

  /**
   * REVIEWS: Submits a new review for an anime (persists spoiler flag and returns server confirmation)
   */
  public async submitReview(
    id: number | string,
    payload: AnimeReviewPayload
  ): Promise<{ success: boolean; message?: string; review?: AnimeReviewResponse }> {
    const isSpoiler = Boolean(payload.spoiler ?? payload.spoilers ?? payload.is_spoiler);
    const requestPayload = {
      ...payload,
      spoiler: isSpoiler,
      spoilers: isSpoiler,
      is_spoiler: isSpoiler,
    };
    try {
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.ANIME_REVIEWS(id), {
        method: 'POST',
        headers: this.getHeaders(false),
        body: JSON.stringify(requestPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success !== false) {
        queryCache.invalidatePrefix(['anime:', 'catalog:']);
        return {
          success: true,
          message: data?.message || 'Review published',
          review: data?.review,
        };
      }
      throw new Error(data?.error || data?.message || `Failed to submit review (HTTP ${res.status})`);
    } catch (err: any) {
      console.error('Submit review error:', err);
      throw err;
    }
  }

  /**
   * REVIEWS: Fetches reviews for a specific anime
   */
  public async fetchReviews(id: number | string): Promise<AnimeReviewResponse[]> {
    try {
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.ANIME_REVIEWS(id), {
        headers: this.getHeaders(false)
      });
      if (res.ok) {
        const data = await res.json();
        return data.reviews || data.data || (Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.warn(`Failed to fetch reviews for anime ${id}:`, err);
    }
    return [];
  }

  /**
   * NOTIFICATIONS: Fetches recent activity notifications
   */
  public async fetchRecentNotifications(): Promise<any[]> {
    try {
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.NOTIFICATIONS, {
        headers: { 'Accept': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        return data.notifications || data.data || [];
      }
    } catch (err) {
      console.warn('Failed to fetch notifications:', err);
    }
    return [];
  }

  /**
   * REPORT: Submits an issue report for an anime to POST /api/reports
   */
  public async reportIssue(payload: {
    animeId?: number | string;
    anime_id?: number | string;
    animeTitle?: string;
    anime_title?: string;
    field?: string;
    season?: string;
    affected_season?: string;
    language?: string;
    affected_language?: string;
    sourceUrl?: string;
    official_source_url?: string;
    issueType?: string;
    issue_type?: string;
    issue_types?: string[];
    reason?: string;
    details?: string;
    description?: string;
    notes?: string;
  }): Promise<{
    success: boolean;
    id?: number | null;
    reportId?: number | null;
    deliveredToTelegram?: boolean;
    error?: string;
  }> {
    const resolvedField = payload.field ? String(payload.field).trim() : '';
    const resolvedSeason = String(payload.affected_season ?? payload.season ?? '').trim();
    const resolvedLanguage = String(payload.affected_language ?? payload.language ?? '').trim();
    const resolvedSourceUrl = String(payload.official_source_url ?? payload.sourceUrl ?? '').trim();
    const resolvedIssueTypes = Array.isArray(payload.issue_types)
      ? payload.issue_types.map((item) => String(item || '').trim()).filter(Boolean)
      : [];
    const resolvedIssueType =
      payload.issueType ||
      payload.issue_type ||
      payload.reason ||
      resolvedField ||
      resolvedIssueTypes.join('; ') ||
      '';
    const resolvedDetails = payload.details ?? payload.description ?? payload.notes ?? '';
    const resolvedDescription = payload.description ?? payload.details ?? payload.notes ?? '';
    const resolvedAnimeId = payload.animeId ?? payload.anime_id;
    const resolvedAnimeTitle = payload.animeTitle || payload.anime_title || 'Anime';
    const res = await this.smartFetch('/api/reports', {
      method: 'POST',
      cache: 'no-store',
      headers: this.getHeaders(false),
      body: JSON.stringify({
        animeId: resolvedAnimeId,
        anime_id: resolvedAnimeId,
        animeTitle: resolvedAnimeTitle,
        anime_title: resolvedAnimeTitle,
        field: resolvedField || undefined,
        issue_types: resolvedIssueTypes.length > 0 ? resolvedIssueTypes : undefined,
        affected_season: resolvedSeason || undefined,
        affected_language: resolvedLanguage || undefined,
        official_source_url: resolvedSourceUrl || undefined,
        season: resolvedSeason || undefined,
        language: resolvedLanguage || undefined,
        sourceUrl: resolvedSourceUrl || undefined,
        issueType: resolvedIssueType,
        issue_type: resolvedIssueType,
        reason: resolvedIssueType,
        details: resolvedDetails,
        description: resolvedDescription,
        notes: resolvedDescription,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.success === false) {
      throw new Error(data?.error || `Failed to submit report (HTTP ${res.status})`);
    }
    const confirmedId = data.reportId ?? data.id;
    if (confirmedId === undefined || confirmedId === null || Number(confirmedId) <= 0) {
      throw new Error(
        data?.error || 'Report could not be confirmed in Cloudflare D1. Please try again.'
      );
    }
    return data;
  }

  /**
   * ADMIN REPORTS: Fetches anime correction reports submitted via Report Incorrect Info modal.
   * Throws on auth/server/D1 failures so the Admin Reports tab displays a real error banner
   * instead of silently showing Reports (0).
   */
  public async fetchAdminReports(explicitToken?: string | null): Promise<AdminCorrectionReport[]> {
    const headers: Record<string, string> = {
      ...this.getHeaders(true),
      ...(explicitToken ? { Authorization: `Bearer ${explicitToken}` } : {}),
    };
    const res = await this.smartFetch('/api/admin/reports', {
      method: 'GET',
      cache: 'no-store',
      headers,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.success === false) {
      const serverErr =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : res.status === 401
            ? 'Unauthorized (401): Admin session expired or missing. Please sign in again.'
            : res.status === 403
              ? 'Forbidden (403): Your account does not have Admin permission to view reports.'
              : `Failed to load reports from Cloudflare D1 (HTTP ${res.status}).`;
      const err: HttpStatusError = new Error(serverErr);
      err.status = res.status;
      throw err;
    }
    const rows = Array.isArray(data.reports)
      ? data.reports
      : Array.isArray(data.data)
        ? data.data
        : null;
    if (!rows) {
      throw new Error('Unexpected response format from /api/admin/reports.');
    }
    return rows as AdminCorrectionReport[];
  }

  /**
   * ADMIN REPORTS: Updates status of an anime correction report (open | in_progress | resolved | dismissed)
   */
  public async updateAdminReportStatus(
    id: number | string,
    status: 'open' | 'in_progress' | 'resolved' | 'dismissed'
  ): Promise<{ success: boolean; status?: string; resolved_at?: string | null; error?: string }> {
    const res = await this.smartFetch(`/api/admin/reports/${encodeURIComponent(String(id))}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify({ status }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      return { success: false, error: data.error || `Failed to update report #${id}` };
    }
    return {
      success: true,
      status: data.status || status,
      resolved_at: data.resolved_at ?? null,
    };
  }

  /**
   * ADMIN REPORTS: Permanently deletes an anime correction report (supports native reports and legacy fb-<id> rows)
   */
  public async deleteAdminReport(
    id: number | string
  ): Promise<{ success: boolean; error?: string }> {
    const res = await this.smartFetch(`/api/admin/reports/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      return { success: false, error: data.error || `Failed to delete report #${id}` };
    }
    return { success: true };
  }

  /**
   * TELEGRAM: Fetches bot configuration status (Admin Auth Required)
   */
  public async fetchTelegramStatus(): Promise<TelegramStatusResponse> {
    try {
      const res = await this.smartFetch('/api/telegram/status', {
        headers: this.getHeaders(true),
      });
      if (res.ok) return await res.json();
    } catch (err) {
      console.warn('Failed to fetch Telegram status:', err);
    }
    return { configured: false };
  }

  /**
   * TELEGRAM: Updates bot credentials (Admin Auth Required)
   */
  public async updateTelegramSettings(payload: { token?: string; chatId?: string }): Promise<{
    success?: boolean;
    configured?: boolean;
    botTokenSet?: boolean;
    chatIdSet?: boolean;
    hasToken?: boolean;
    hasChatId?: boolean;
    maskedToken?: string;
    chatIdMasked?: string;
    source?: 'env' | 'd1' | 'none';
    error?: string;
    message?: string;
  }> {
    const res = await this.smartFetch('/api/telegram/settings', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload)
    });
    return await res.json();
  }

  /**
   * TELEGRAM: Sends a test notification (Admin Auth Required)
   */
  public async testTelegram(payload: Record<string, unknown> = {}): Promise<{ success?: boolean; error?: string; message?: string }> {
    const res = await this.smartFetch('/api/telegram/test', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload)
    });
    return await res.json();
  }

  /**
   * STARTER COLLECTIONS: Fetches Admin-controlled Starter Collections config (Admin Auth Required)
   */
  public async fetchAdminStarterCollections(): Promise<{
    success?: boolean;
    config?: StarterCollectionsConfig;
    starterCollections?: StarterCollectionsSummaryPayload | null;
    error?: string;
  }> {
    const res = await this.smartFetch('/api/admin/starter-collections', {
      method: 'GET',
      headers: this.getHeaders(true),
      cache: 'no-store',
    });
    return await res.json();
  }

  /**
   * STARTER COLLECTIONS: Saves Admin-controlled config and refreshes cached summaries (Admin Auth Required)
   */
  public async saveAdminStarterCollections(config: StarterCollectionsConfig): Promise<{
    success?: boolean;
    config?: StarterCollectionsConfig;
    cacheInvalidated?: boolean;
    starterCollections?: StarterCollectionsSummaryPayload | null;
    message?: string;
    error?: string;
  }> {
    const res = await this.smartFetch('/api/admin/starter-collections', {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify({ config }),
    });
    const json = await res.json();
    if (res.ok && json?.success) {
      this.clearCatalogIndexCache();
      queryCache.invalidateAll();
    }
    return json;
  }

  /**
   * FEEDBACK: Fetches all user feedback
   */
  public async fetchFeedback(): Promise<FeedbackRecord[]> {
    try {
      const res = await this.smartFetch('/api/feedback', {
        headers: this.getHeaders(true),
      });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.feedback) ? data.feedback : Array.isArray(data) ? data : [];
        return list.map((f: any) => {
          const nameOrInsta =
            typeof f?.name_or_insta === 'string' && f.name_or_insta.trim()
              ? f.name_or_insta.trim()
              : typeof f?.name === 'string' && f.name.trim() && f.name.trim() !== 'Anonymous User'
                ? f.name.trim()
                : '';
          const feedbackText =
            typeof f?.feedback_text === 'string' && f.feedback_text.length > 0
              ? f.feedback_text
              : typeof f?.message === 'string' && f.message.length > 0
                ? f.message
                : typeof f?.feedback === 'string' && f.feedback.length > 0
                  ? f.feedback
                  : typeof f?.content === 'string' && f.content.length > 0
                    ? f.content
                    : '';
          const email = typeof f?.email === 'string' ? f.email.trim() : '';
          const createdAt = typeof f?.created_at === 'string' ? f.created_at : '';
          const rawStatus =
            typeof f?.status === 'string'
              ? f.status.trim().toLowerCase().replace(/[\s-]+/g, '_')
              : 'open';
          const status = ['open', 'in_progress', 'resolved'].includes(rawStatus)
            ? rawStatus
            : 'open';
          return {
            ...f,
            id: f?.id,
            name_or_insta: nameOrInsta,
            email,
            feedback_text: feedbackText,
            created_at: createdAt,
            status,
            name: nameOrInsta || 'Anonymous User',
            message: feedbackText,
            feedback: feedbackText,
          };
        });
      }
    } catch (err) {
      console.warn('Failed to fetch feedback:', err);
    }
    return [];
  }

  /**
   * FEEDBACK: Updates feedback ticket workflow status (open -> in_progress -> resolved)
   */
  public async updateFeedbackStatus(
    id: number | string,
    status: 'open' | 'in_progress' | 'resolved'
  ): Promise<{ success: boolean; status?: 'open' | 'in_progress' | 'resolved'; error?: string }> {
    try {
      const res = await this.smartFetch(`/api/feedback/${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        headers: this.getHeaders(true),
        body: JSON.stringify({ status }),
      });
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.success !== false) {
        return {
          success: true,
          status: (json?.status as 'open' | 'in_progress' | 'resolved') || status,
        };
      }
      return {
        success: false,
        error: json?.error || `Failed to update feedback status (HTTP ${res.status})`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Network error while updating feedback status',
      };
    }
  }

  /**
   * FEEDBACK: Deletes feedback item
   */
  public async deleteFeedback(id: number | string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await this.smartFetch(`/api/feedback/${id}`, {
        method: 'DELETE',
        headers: this.getHeaders(true),
      });
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.success !== false) {
        return { success: true };
      }
      return { success: false, error: json?.error || `HTTP ${res.status}` };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Network error' };
    }
  }

  /**
   * ANALYTICS: Fetches edge performance telemetry
   */
  /**
   * GOD-MODE ANALYTICS: Track edge session, pageview, or event
   */
  public async trackAnalytics(payload: Record<string, unknown>): Promise<boolean> {
    try {
      const res = await this.smartFetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return res.ok;
    } catch (err) {
      console.warn('[cloudflareApi] trackAnalytics error:', err);
      return false;
    }
  }

  /**
   * GOD-MODE ANALYTICS: Fetch live dashboard metrics from D1 Edge Analytics with explicit error diagnostics
   */
  public async fetchAnalyticsDashboardDetailed(
    range: string = 'all',
    excludeBots: boolean = true,
    options?: { force?: boolean; signal?: AbortSignal }
  ): Promise<{ ok: boolean; data: any | null; error?: string; status?: number; aborted?: boolean }> {
    try {
      const excludeParam = excludeBots ? '1' : '0';
      const forceParam = options?.force ? '&force=1' : '';
      const res = await this.smartFetch(
        `/api/analytics/dashboard?range=${encodeURIComponent(range)}&excludeBots=${excludeParam}${forceParam}`,
        {
          headers: this.getHeaders(true),
          signal: options?.signal,
        }
      );
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.success !== false) {
        return {
          ok: true,
          data: json?.data || json,
          status: res.status,
        };
      }
      return {
        ok: false,
        data: null,
        status: res.status,
        error: json?.error || `Analytics server returned HTTP ${res.status}`,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.signal?.aborted) {
        return {
          ok: false,
          data: null,
          aborted: true,
        };
      }
      return {
        ok: false,
        data: null,
        error: err?.message || 'Unable to connect to D1 Edge Analytics API',
      };
    }
  }

  /**
   * GOD-MODE ANALYTICS: Fetch live dashboard metrics from D1 Edge Analytics
   */
  public async fetchAnalyticsDashboard(
    range: string = 'all',
    excludeBots: boolean = true,
    options?: { force?: boolean; signal?: AbortSignal }
  ): Promise<any> {
    const detailed = await this.fetchAnalyticsDashboardDetailed(range, excludeBots, options);
    return detailed.ok ? detailed.data : null;
  }

  public async fetchAnalytics(): Promise<any> {
    try {
      const res = await this.smartFetch('/api/analytics', {
        headers: this.getHeaders(true)
      });
      if (res.ok) return await res.json();
    } catch (err) {
      console.warn('Failed to fetch analytics:', err);
    }
    return { totalRequests: 0, cacheHitRatio: '0%', avgLatencyMs: '0ms' };
  }

  /**
   * CLOUDFLARE: Fetches D1 and ImgBB ecosystem status
   */
  public async fetchCloudflareStatus(): Promise<any> {
    try {
      const res = await this.smartFetch('/api/cloudflare/status', {
        headers: this.getHeaders(true)
      });
      if (res.ok) return await res.json();
    } catch (err) {
      console.warn('Failed to fetch CF status:', err);
    }
    return null;
  }

  /**
   * D1: Executes a parameterized query on the edge database using structured parameters (never raw SQL)
   */
  public async executeD1Query(params: {
    table?: 'anime' | 'users' | 'logs';
    animeId?: number | string;
    title?: string;
    limit?: number;
  }): Promise<any> {
    const res = await this.smartFetch('/api/cloudflare/d1/query', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({
        table: params.table || 'anime',
        animeId: params.animeId,
        title: params.title,
        limit: params.limit || 10
      })
    });
    return await res.json();
  }

  /**
   * ADMIN: Logs out and clears session
   */
  public async logoutAdmin(): Promise<boolean> {
    try {
      await this.smartFetch('/api/admin/logout', {
        method: 'POST',
        headers: this.getHeaders(true)
      }).catch(() => {});
      return true;
    } catch {
      return true;
    }
  }

  /**
   * ADMIN: Resets the D1 database to initial state (requires explicit "DELETE ALL" confirmation)
   */
  public async resetDatabase(confirmPhrase?: string): Promise<{ success: boolean; error?: string }> {
    if (confirmPhrase !== 'DELETE ALL') {
      return { success: false, error: 'Confirmation phrase "DELETE ALL" is required.' };
    }
    try {
      const res = await this.smartFetch('/api/admin/reset-db', {
        method: 'POST',
        headers: this.getHeaders(true),
        body: JSON.stringify({ confirm: confirmPhrase })
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: data?.error || `HTTP ${res.status}` };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to reset database' };
    }
  }

  /**
   * WATCH PROGRESS: Fetch saved watch progress from D1 for authenticated user
   */
  public async getWatchProgress(
    animeId?: number | string,
    explicitToken?: string | null
  ): Promise<{
    animeId: number;
    season: number;
    episode: number;
    totalEpisodes: number | null;
    completed: boolean;
    status?: string;
    watchedEpisodes?: Record<string, number[]>;
    seasonProgress?: Record<string, number>;
    updatedAt: string;
  } | null> {
    if (!animeId) return null;
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return null;
      const endpoint = `${CLOUDFLARE_ENDPOINTS.PROGRESS}?anime_id=${encodeURIComponent(String(animeId))}`;
      const res = await this.smartFetch(endpoint, {
        method: 'GET',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      const row = json?.progress;
      if (!row) return null;
      return {
        animeId: Number(row.anime_id ?? row.animeId ?? animeId),
        season: Number(row.season) || 1,
        episode: Number(row.episode) || 0,
        totalEpisodes: row.total_episodes ?? row.totalEpisodes ?? null,
        completed: Boolean(row.completed),
        ...(typeof row.status === 'string' && row.status ? { status: row.status } : {}),
        ...(row.watchedEpisodes && typeof row.watchedEpisodes === 'object' ? { watchedEpisodes: row.watchedEpisodes } : {}),
        ...(row.seasonProgress && typeof row.seasonProgress === 'object' ? { seasonProgress: row.seasonProgress } : {}),
        updatedAt: String(row.updated_at ?? row.updatedAt ?? new Date().toISOString()),
      };
    } catch {
      return null;
    }
  }

  /**
   * WATCH PROGRESS: Fetch ALL saved watch progress rows from D1 with full HTTP status & error detail
   */
  public async getAllWatchProgressDetailed(explicitToken?: string | null): Promise<{
    ok: boolean;
    status: number | null;
    error: string | null;
    rows: Array<{
      animeId: number;
      season: number;
      episode: number;
      totalEpisodes: number | null;
      completed: boolean;
      status?: string;
      watchedEpisodes?: Record<string, number[]>;
      seasonProgress?: Record<string, number>;
      updatedAt: string;
    }>;
  }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) {
        return { ok: false, status: 401, error: 'Not signed in', rows: [] };
      }
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.PROGRESS, {
        method: 'GET',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg = String(json?.error || `HTTP ${res.status}`);
        return { ok: false, status: res.status, error: errMsg, rows: [] };
      }
      const list = Array.isArray(json?.progress) ? json.progress : [];
      const rows = list
        .map((row: any) => ({
          animeId: Number(row.animeId ?? row.anime_id),
          season: Number(row.season) || 1,
          episode: Number(row.episode) || 0,
          totalEpisodes: row.totalEpisodes ?? row.total_episodes ?? null,
          completed: Boolean(row.completed),
          ...(typeof row.status === 'string' && row.status ? { status: row.status } : {}),
          ...(row.watchedEpisodes && typeof row.watchedEpisodes === 'object' ? { watchedEpisodes: row.watchedEpisodes } : {}),
          ...(row.seasonProgress && typeof row.seasonProgress === 'object' ? { seasonProgress: row.seasonProgress } : {}),
          updatedAt: String(row.updatedAt ?? row.updated_at ?? new Date().toISOString()),
        }))
        .filter((row: any) => Number.isInteger(row.animeId) && row.animeId > 0);
      return { ok: true, status: res.status, error: null, rows };
    } catch (err: any) {
      return {
        ok: false,
        status: null,
        error: String(err?.message || 'Network error'),
        rows: [],
      };
    }
  }

  /**
   * WATCH PROGRESS: Fetch ALL saved watch progress rows from D1 for authenticated user
   */
  public async getAllWatchProgress(explicitToken?: string | null): Promise<
    Array<{
      animeId: number;
      season: number;
      episode: number;
      totalEpisodes: number | null;
      completed: boolean;
      status?: string;
      watchedEpisodes?: Record<string, number[]>;
      seasonProgress?: Record<string, number>;
      updatedAt: string;
    }>
  > {
    const detailed = await this.getAllWatchProgressDetailed(explicitToken);
    return detailed.rows;
  }

  /**
   * WATCH PROGRESS: Persist episode & season progress to D1 with full HTTP status & error detail
   */
  public async saveWatchProgressDetailed(
    payload: {
      animeId: number;
      season: number;
      episode: number;
      totalEpisodes?: number | null;
      completed?: boolean;
      status?: string;
      watchedEpisodes?: Record<string, number[]> | Record<number, number[]>;
      seasonProgress?: Record<string, number> | Record<number, number>;
    },
    explicitToken?: string | null
  ): Promise<{
    ok: boolean;
    status: number | null;
    error: string | null;
    progress?: any;
  }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) {
        return { ok: false, status: 401, error: 'Not signed in' };
      }
      const res = await this.smartFetch(CLOUDFLARE_ENDPOINTS.PROGRESS, {
        method: 'PUT',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...payload,
          anime_id: String(payload.animeId),
        }),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg = String(json?.error || `HTTP ${res.status}`);
        return { ok: false, status: res.status, error: errMsg };
      }
      return {
        ok: true,
        status: res.status,
        error: null,
        progress: json?.progress ?? null,
      };
    } catch (err: any) {
      return {
        ok: false,
        status: null,
        error: String(err?.message || 'Network error'),
      };
    }
  }

  /**
   * WATCH PROGRESS: Persist episode & season progress to D1 for authenticated user
   */
  public async saveWatchProgress(
    payload: {
      animeId: number;
      season: number;
      episode: number;
      totalEpisodes?: number | null;
      completed?: boolean;
      status?: string;
      watchedEpisodes?: Record<string, number[]> | Record<number, number[]>;
      seasonProgress?: Record<string, number> | Record<number, number>;
    },
    explicitToken?: string | null
  ): Promise<boolean> {
    const detailed = await this.saveWatchProgressDetailed(payload, explicitToken);
    return detailed.ok;
  }

  /**
   * P2 #2: Fetch recent verified dub updates logged by Admin updates
   */
  public async fetchDubUpdates(limit = 12): Promise<DubUpdateRecord[]> {
    const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 50);
    return queryCache.fetchDeduped(
      `pulse:dub-updates:${safeLimit}`,
      async () => {
        try {
          const res = await this.smartFetch(`/api/dub-updates?limit=${safeLimit}`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          });
          if (!res.ok) return [];
          const data = await res.json().catch(() => ({}));
          return Array.isArray(data?.updates) ? data.updates : Array.isArray(data?.data) ? data.data : [];
        } catch {
          return [];
        }
      },
      { ttlMs: CACHE_TTLS.PULSE_MS }
    );
  }

  /**
   * P2 #5: Authenticated Anime Follows
   */
  public async fetchFollows(explicitToken?: string | null): Promise<{ ok: boolean; follows: number[]; data: any[] }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return { ok: false, follows: [], data: [] };
      const res = await this.smartFetch('/api/follows', {
        method: 'GET',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return { ok: false, follows: [], data: [] };
      const json = await res.json().catch(() => ({}));
      return {
        ok: true,
        follows: Array.isArray(json?.follows) ? json.follows.map(Number).filter(Number.isFinite) : [],
        data: Array.isArray(json?.data) ? json.data : [],
      };
    } catch {
      return { ok: false, follows: [], data: [] };
    }
  }

  public async followAnime(
    animeId: number | string,
    explicitToken?: string | null
  ): Promise<{ success: boolean; following: boolean; error?: string }> {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return { success: false, following: false, error: 'Invalid anime ID' };
    }
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return { success: false, following: false, error: 'Sign in required' };
      const res = await this.smartFetch('/api/follows', {
        method: 'POST',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ anime_id: idNum }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success !== false) {
        return { success: true, following: true };
      }
      return { success: false, following: false, error: json?.error || 'Failed to follow anime' };
    } catch (err: any) {
      return { success: false, following: false, error: err?.message || 'Network error' };
    }
  }

  public async unfollowAnime(
    animeId: number | string,
    explicitToken?: string | null
  ): Promise<{ success: boolean; following: boolean; error?: string }> {
    const idNum = Number(animeId);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return { success: false, following: false, error: 'Invalid anime ID' };
    }
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return { success: false, following: true, error: 'Sign in required' };
      const res = await this.smartFetch(`/api/follows?anime_id=${idNum}`, {
        method: 'DELETE',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ anime_id: idNum }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success !== false) {
        return { success: true, following: false };
      }
      return { success: false, following: true, error: json?.error || 'Failed to unfollow anime' };
    } catch (err: any) {
      return { success: false, following: true, error: err?.message || 'Network error' };
    }
  }

  /**
   * P2 #5: Real D1 In-App Alerts Inbox
   */
  public async fetchAlerts(
    explicitToken?: string | null
  ): Promise<{ ok: boolean; alerts: InAppAlertRecord[]; unreadCount: number }> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return { ok: false, alerts: [], unreadCount: 0 };
      const res = await this.smartFetch('/api/alerts', {
        method: 'GET',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return { ok: false, alerts: [], unreadCount: 0 };
      const json = await res.json().catch(() => ({}));
      const alerts: InAppAlertRecord[] = Array.isArray(json?.alerts) ? json.alerts : [];
      const unreadCount =
        typeof json?.unreadCount === 'number'
          ? json.unreadCount
          : alerts.filter((a) => !a.is_read).length;
      return { ok: true, alerts, unreadCount };
    } catch {
      return { ok: false, alerts: [], unreadCount: 0 };
    }
  }

  public async markAlertsRead(alertId?: number, explicitToken?: string | null): Promise<boolean> {
    try {
      const token = explicitToken || (await getClerkSessionToken());
      if (!token) return false;
      const res = await this.smartFetch('/api/alerts/read', {
        method: 'POST',
        headers: {
          ...this.getHeaders(false),
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(alertId ? { alertId } : { all: true }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * P2 #4: Admin Official Link Health Checker
   */
  public async checkAdminLinks(options?: { limit?: number; animeIds?: number[] }): Promise<AdminLinkCheckResponse> {
    try {
      const token = await getClerkSessionToken();
      const res = await this.smartFetch('/api/admin/check-links', {
        method: 'POST',
        headers: {
          ...this.getHeaders(true),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          limit: options?.limit ?? 20,
          ...(Array.isArray(options?.animeIds) && options.animeIds.length > 0
            ? { animeIds: options.animeIds }
            : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success) {
        return {
          success: true,
          checkedAt: json.checkedAt,
          note: json.note,
          summary: json.summary,
          results: Array.isArray(json.results) ? json.results : [],
        };
      }
      return {
        success: false,
        error: json?.error || `Link check failed (HTTP ${res.status})`,
        results: [],
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to run link health check',
        results: [],
      };
    }
  }

  public async getReviews(id: number | string): Promise<any[]> {
    const list = await this.fetchReviews(id);
    return list.map((r) => ({
      id: String(r.id),
      userName: r.user_name || r.author || 'AnimeFan_IN',
      rating: Number(r.rating) || 8,
      comment: r.comment || '',
      date: r.date || r.created_at || 'Recently',
      likes: Number(r.likes) || 0,
      isSpoiler: Boolean(r.is_spoiler ?? r.spoilers),
    }));
  }

  public async addReview(
    id: number | string,
    review: {
      userName?: string;
      rating?: number;
      comment?: string;
      isSpoiler?: boolean;
      language?: string;
    }
  ): Promise<{ success: boolean }> {
    return this.submitReview(id, {
      user_name: review.userName || 'AnimeFan_IN',
      rating: review.rating ?? 8,
      comment: review.comment || '',
      is_spoiler: Boolean(review.isSpoiler),
      spoiler: Boolean(review.isSpoiler),
      language: review.language,
    });
  }

  public async syncWatchlistItem(
    payload: {
      anime_id: string | number;
      status?: string;
      progress?: number;
      season?: number;
      totalEpisodes?: number | null;
      completed?: boolean;
    },
    explicitToken?: string | null
  ): Promise<boolean> {
    const animeId = Number(payload.anime_id) || 0;
    if (!Number.isInteger(animeId) || animeId <= 0) return false;
    const season = Math.max(1, Math.floor(Number(payload.season) || 1));
    const episode = Math.max(0, Math.floor(Number(payload.progress) || 0));
    const completed =
      typeof payload.completed === 'boolean' ? payload.completed : payload.status === 'Completed';
    return this.saveWatchProgress(
      {
        animeId,
        season,
        episode,
        totalEpisodes: payload.totalEpisodes ?? null,
        completed,
      },
      explicitToken
    );
  }

  public async getChatMessages(_room?: string): Promise<any[]> {
    const history = await this.fetchChatHistory({ limit: 50 });
    return history;
  }

  /**
   * ADMIN OPS PRO (Phase 2): 1-Click Metadata Auto-Fill (AniList / Jikan Server-Side Adapter)
   */
  public async searchExternalMetadata(
    query: string,
    provider: 'anilist' | 'jikan' = 'anilist'
  ): Promise<{
    success: boolean;
    provider: 'anilist' | 'jikan';
    candidates: import('../utils/adminOpsPro').ExternalMetadataCandidate[];
    error?: string;
  }> {
    const qs = new URLSearchParams({
      q: query.trim(),
      provider,
    });
    const res = await this.smartFetch(`/api/admin/metadata-search?${qs.toString()}`, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Metadata search failed (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      provider: json?.provider === 'jikan' ? 'jikan' : 'anilist',
      candidates: Array.isArray(json?.candidates) ? json.candidates : [],
    };
  }

  /**
   * ADMIN OPS PRO (Phase 2): Bulk Dub Intelligence & Episode Matrix Editor
   */
  public async fetchAdminDubMatrix(options?: {
    animeId?: string | number;
    language?: string;
  }): Promise<{
    success: boolean;
    tableReady: boolean;
    rows: import('../utils/adminOpsPro').DubMatrixRowInput[];
  }> {
    const qs = new URLSearchParams();
    if (options?.animeId !== undefined && String(options.animeId).trim()) {
      qs.set('animeId', String(options.animeId).trim());
    }
    if (options?.language && options.language !== 'all') {
      qs.set('language', options.language);
    }
    const endpoint = `/api/admin/dub-matrix${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await this.smartFetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load dub matrix (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      rows: Array.isArray(json?.rows) ? json.rows : [],
    };
  }

  public async saveAdminDubMatrixBulk(
    entries: import('../utils/adminOpsPro').DubMatrixRowInput[]
  ): Promise<{
    success: boolean;
    tableReady?: boolean;
    savedCount: number;
    affectedAnimeIds: string[];
    notice?: string;
  }> {
    const res = await this.smartFetch('/api/admin/dub-matrix/bulk', {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify({ entries }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Bulk dub matrix update failed (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady,
      savedCount: Number(json?.savedCount) || 0,
      affectedAnimeIds: Array.isArray(json?.affectedAnimeIds) ? json.affectedAnimeIds : [],
      notice: json?.notice,
    };
  }

  /**
   * ADMIN OPS PRO: Fetch per-language dub matrix rows for a single anime
   * Lazy-loaded only when the admin expands "Dub Episodes Matrix (Per Language)".
   */
  public async fetchAdminAnimeDubMatrix(animeId: string | number): Promise<{
    success: boolean;
    tableReady: boolean;
    animeId: string;
    rows: Array<import('../utils/adminOpsPro').DubMatrixRowInput & { id?: number }>;
  }> {
    const cleanId = encodeURIComponent(String(animeId).trim());
    const res = await this.smartFetch(`/api/admin/anime/${cleanId}/dub-matrix`, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load anime dub matrix (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      animeId: String(json?.animeId ?? animeId),
      rows: Array.isArray(json?.rows) ? json.rows : [],
    };
  }

  /**
   * ADMIN OPS PRO: Save per-language dub matrix rows (and optional deletions) for a single anime.
   */
  public async saveAdminAnimeDubMatrix(
    animeId: string | number,
    payload: {
      entries: import('../utils/adminOpsPro').DubMatrixRowInput[];
      deletedIds?: number[];
    }
  ): Promise<{
    success: boolean;
    animeId: string;
    savedCount: number;
    deletedCount: number;
    verifiedAt?: string;
    rows: Array<import('../utils/adminOpsPro').DubMatrixRowInput & { id?: number }>;
  }> {
    const cleanId = encodeURIComponent(String(animeId).trim());
    const res = await this.smartFetch(`/api/admin/anime/${cleanId}/dub-matrix`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify({
        entries: payload.entries,
        deletedIds: payload.deletedIds || [],
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save anime dub matrix (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      success: Boolean(json?.success),
      animeId: String(json?.animeId ?? animeId),
      savedCount: Number(json?.savedCount) || 0,
      deletedCount: Number(json?.deletedCount) || 0,
      verifiedAt: json?.verifiedAt,
      rows: Array.isArray(json?.rows) ? json.rows : [],
    };
  }

  /**
   * ADMIN OPS PRO (Phase 2): Catalog Data Health & QA Scanner
   */
  public async fetchAdminDataHealth(): Promise<{
    success: boolean;
    scannedAt?: string;
    report: import('../utils/adminOpsPro').DataHealthScanReport;
  }> {
    const res = await this.smartFetch('/api/admin/data-health', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to scan catalog data health (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      scannedAt: json?.scannedAt,
      report: json?.report,
    };
  }

  /**
   * ADMIN OPS PRO: Personal Tracker Insights (Top Tracked Anime)
   * Lazy-loaded only when the admin opens the "Top Personal Anime" tab.
   */
  public async fetchAdminPersonalTrackerTop(params?: {
    limit?: import('../utils/personalTrackerInsights').PersonalTrackerLimitOption;
    offset?: number;
    language?: import('../utils/personalTrackerInsights').PersonalTrackerLanguageFilter;
    range?: import('../utils/personalTrackerInsights').PersonalTrackerRangeFilter;
    search?: string;
  }): Promise<import('../utils/personalTrackerInsights').PersonalTrackerInsightsResponse> {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (typeof params?.offset === 'number' && params.offset > 0) {
      qs.set('offset', String(Math.floor(params.offset)));
    }
    if (params?.language && params.language !== 'all') {
      qs.set('language', params.language);
    }
    if (params?.range && params.range !== 'all') {
      qs.set('range', params.range);
    }
    if (params?.search && params.search.trim()) {
      qs.set('search', params.search.trim());
    }
    const queryStr = qs.toString();
    const res = await this.smartFetch(
      `/api/admin/personal-tracker-top${queryStr ? `?${queryStr}` : ''}`,
      {
        method: 'GET',
        headers: this.getHeaders(true),
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        json?.error || `Failed to load Personal Tracker insights (HTTP ${res.status})`
      );
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      summary: {
        total_entries: Number(json?.summary?.total_entries) || 0,
        unique_titles: Number(json?.summary?.unique_titles) || 0,
        active_tracker_users: Number(json?.summary?.active_tracker_users) || 0,
      },
      items: Array.isArray(json?.items) ? json.items : [],
      pagination: {
        limitKey: json?.pagination?.limitKey || params?.limit || '10',
        limit: Number(json?.pagination?.limit) || 10,
        offset: Number(json?.pagination?.offset) || 0,
        returned: Number(json?.pagination?.returned) || 0,
        has_more: Boolean(json?.pagination?.has_more),
        next_offset:
          typeof json?.pagination?.next_offset === 'number'
            ? json.pagination.next_offset
            : null,
      },
      filters: {
        language: json?.filters?.language || params?.language || 'all',
        range: json?.filters?.range || params?.range || 'all',
        search: typeof json?.filters?.search === 'string' ? json.filters.search : '',
      },
    };
  }

  /**
   * ADMIN OPS PRO (Phase 2): Unified Moderation Inbox (Pending Submissions, 5-Slider Dub Reviews, General Reviews, Feedback)
   */
  public async fetchAdminModerationInbox(): Promise<{
    success: boolean;
    pendingSubmissions: any[];
    dubReviews: any[];
    generalReviews: any[];
    feedbackItems: any[];
    counts: {
      pendingSubmissions: number;
      dubReviews: number;
      flaggedDubReviews: number;
      generalReviews: number;
      openFeedback: number;
    };
  }> {
    const res = await this.smartFetch('/api/admin/moderation-inbox', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load moderation inbox (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      pendingSubmissions: Array.isArray(json?.pendingSubmissions) ? json.pendingSubmissions : [],
      dubReviews: Array.isArray(json?.dubReviews) ? json.dubReviews : [],
      generalReviews: Array.isArray(json?.generalReviews) ? json.generalReviews : [],
      feedbackItems: Array.isArray(json?.feedbackItems) ? json.feedbackItems : [],
      counts: json?.counts || {
        pendingSubmissions: 0,
        dubReviews: 0,
        flaggedDubReviews: 0,
        generalReviews: 0,
        openFeedback: 0,
      },
    };
  }

  public async moderateAdminDubReview(
    reviewId: number,
    payload: { status?: 'published' | 'hidden' | 'flagged'; has_spoilers?: boolean }
  ): Promise<{ success: boolean; review?: any }> {
    const res = await this.smartFetch(`/api/admin/dub-reviews/${reviewId}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to moderate dub review (HTTP ${res.status})`);
    }
    return json;
  }

  public async moderateAdminGeneralReview(
    reviewId: number,
    payload: { status?: string; is_spoiler?: boolean }
  ): Promise<{ success: boolean }> {
    const res = await this.smartFetch(`/api/admin/reviews/${reviewId}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to moderate review (HTTP ${res.status})`);
    }
    return { success: true };
  }

  public async deleteAdminGeneralReview(reviewId: number): Promise<{ success: boolean; recycleBinId?: number | null }> {
    const res = await this.smartFetch(`/api/admin/reviews/${reviewId}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete review (HTTP ${res.status})`);
    }
    return { success: true, recycleBinId: json?.recycleBinId ?? null };
  }

  public async deleteAdminDubReview(reviewId: number): Promise<{ success: boolean; recycleBinId?: number | null }> {
    const res = await this.smartFetch(`/api/admin/dub-reviews/${reviewId}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete dub review (HTTP ${res.status})`);
    }
    return { success: true, recycleBinId: json?.recycleBinId ?? null };
  }

  /**
   * ADMIN OPS PRO (Phase 2): Safe CSV Import Dry-Run Preview
   */
  public async dryRunImportCsv(
    animeList: Record<string, unknown>[]
  ): Promise<{
    success: boolean;
    dryRun: boolean;
    report: import('../utils/adminOpsPro').CsvDryRunSummary;
  }> {
    const res = await this.smartFetch('/api/admin/import-csv/dry-run', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({ animeList }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `CSV dry-run failed (HTTP ${res.status})`);
    }
    return json;
  }

  /**
   * ADMIN OPS PRO (Phase 2): Admin Activity Log
   */
  public async fetchAdminActivityLogs(filters?: {
    action?: string;
    entityType?: string;
    search?: string;
    limit?: number;
  }): Promise<{
    success: boolean;
    tableReady: boolean;
    logs: import('../utils/adminOpsPro').AdminActivityLogItem[];
  }> {
    const qs = new URLSearchParams();
    if (filters?.action && filters.action !== 'all') qs.set('action', filters.action);
    if (filters?.entityType && filters.entityType !== 'all') qs.set('entityType', filters.entityType);
    if (filters?.search && filters.search.trim()) qs.set('search', filters.search.trim());
    if (filters?.limit) qs.set('limit', String(filters.limit));
    const endpoint = `/api/admin/activity-logs${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await this.smartFetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to fetch activity logs (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      logs: Array.isArray(json?.logs) ? json.logs : [],
    };
  }

  // ===========================================================================
  // ADMIN DASHBOARD 2.0 (Phase 3: Intelligence, Universe/Cast Ops & Backup Scale)
  // ===========================================================================

  /**
   * Silent, non-blocking, privacy-safe public telemetry event (POST /api/analytics/event).
   * Uses keepalive: true and swallows errors so public UX is never slowed down.
   */
  public trackDemandEvent(payload: {
    event_type:
      | 'search_query'
      | 'ott_impression'
      | 'ott_click'
      | 'dub_language_filter'
      | 'anime_detail_view'
      | 'watchlist_add'
      | 'translation_request';
    anime_id?: string | number | null;
    query_text?: string | null;
    language_code?: string | null;
    platform_name?: string | null;
    result_count?: number | null;
  }): void {
    try {
      if (
        isAnalyticsAdminSessionActive() ||
        (typeof window !== 'undefined' &&
          window.location &&
          isAdminAnalyticsPath(window.location.pathname))
      ) {
        return;
      }
      const normalizedPayload = {
        ...payload,
        ...(payload.platform_name
          ? { platform_name: normalizeCanonicalOttPlatform(payload.platform_name) }
          : {}),
      };
      const url = getCloudflareUrl('/api/analytics/event');
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedPayload),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Never block or throw on public telemetry
    }
  }

  /**
   * Franchise / Smart Watch Order Visual Builder APIs
   */
  public async fetchAdminFranchises(franchiseKey?: string): Promise<{
    success: boolean;
    tableReady: boolean;
    franchises: Array<{
      franchise_key: string;
      display_title?: string;
      entry_count: number;
      updated_at: string;
    }>;
    selectedFranchiseKey: string | null;
    entries: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const qs = franchiseKey ? `?franchiseKey=${encodeURIComponent(franchiseKey)}` : '';
    const res = await this.smartFetch(`/api/admin/franchises${qs}`, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load franchise timelines (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      franchises: Array.isArray(json?.franchises) ? json.franchises : [],
      selectedFranchiseKey: json?.selectedFranchiseKey || null,
      entries: Array.isArray(json?.entries) ? json.entries : [],
    };
  }

  public async fetchAdminFranchiseByKey(franchiseKey: string): Promise<{
    success: boolean;
    tableReady: boolean;
    franchiseKey: string;
    displayTitle: string;
    entries: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}`, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      franchiseKey: String(json?.franchiseKey || franchiseKey),
      displayTitle: String(json?.displayTitle || franchiseKey),
      entries: Array.isArray(json?.entries) ? json.entries : [],
    };
  }

  public async addAdminFranchiseEntry(
    franchiseKey: string,
    payload: {
      anime_id: string | number;
      relation_label: string;
      note?: string | null;
    }
  ): Promise<{
    success: boolean;
    entry?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry;
    entries?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}/entries`, {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to add anime to watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      entry: json?.entry,
      entries: Array.isArray(json?.entries) ? json.entries : undefined,
    };
  }

  public async reorderAdminFranchiseEntries(
    franchiseKey: string,
    payload: {
      entryIds?: Array<number | string>;
      animeIds?: Array<number | string>;
    }
  ): Promise<{
    success: boolean;
    updatedCount: number;
    entries?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}/reorder`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to reorder watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      updatedCount: Number(json?.updatedCount) || 0,
      entries: Array.isArray(json?.entries) ? json.entries : undefined,
    };
  }

  public async deleteAdminFranchiseEntryById(
    franchiseKey: string,
    entryId: string | number
  ): Promise<{
    success: boolean;
    recycleBinId?: number | null;
    entries?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const safeId = encodeURIComponent(String(entryId).trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}/entries/${safeId}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to remove entry from watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      recycleBinId: json?.recycleBinId ?? null,
      entries: Array.isArray(json?.entries) ? json.entries : undefined,
    };
  }

  public async searchAdminFranchiseCatalog(
    query: string,
    limit: number = 25
  ): Promise<{
    success: boolean;
    query: string;
    results: Array<{
      id: string;
      title: string;
      slug?: string;
      poster?: string;
      cover_image?: string;
      type?: string;
      year?: number | null;
      status?: string;
      approval_status?: string;
    }>;
  }> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { success: true, query: '', results: [] };
    }
    const qs = new URLSearchParams({ q: trimmed, limit: String(limit) }).toString();
    const res = await this.smartFetch(`/api/admin/franchises/catalog-search?${qs}`, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to search catalog (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      query: String(json?.query || trimmed),
      results: Array.isArray(json?.results) ? json.results : [],
    };
  }

  public async updateAdminFranchiseEntry(
    franchiseKey: string,
    entryId: string | number,
    payload: {
      relation_label?: string;
      note?: string | null;
    }
  ): Promise<{
    success: boolean;
    entry?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry;
    entries?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const safeId = encodeURIComponent(String(entryId).trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}/entries/${safeId}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to update watch order entry (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      entry: json?.entry,
      entries: Array.isArray(json?.entries) ? json.entries : undefined,
    };
  }

  public async renameAdminFranchiseKey(
    franchiseKey: string,
    newName: string
  ): Promise<{
    success: boolean;
    oldFranchiseKey: string;
    franchiseKey: string;
    displayTitle: string;
    entries?: import('../utils/adminPhase3Intelligence').AdminFranchiseEntry[];
  }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify({ newName }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to rename watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      oldFranchiseKey: String(json?.oldFranchiseKey || franchiseKey),
      franchiseKey: String(json?.franchiseKey || franchiseKey),
      displayTitle: String(json?.displayTitle || newName),
      entries: Array.isArray(json?.entries) ? json.entries : undefined,
    };
  }

  public async saveAdminFranchiseEntry(
    franchiseKey: string,
    payload: {
      anime_id: string | number;
      relation_label: string;
      watch_order?: number;
      note?: string | null;
      allowOverwrite?: boolean;
    }
  ): Promise<{ success: boolean; entry?: any }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save franchise entry (HTTP ${res.status})`);
    }
    return json;
  }

  public async saveAdminFranchiseOrder(
    franchiseKey: string,
    entries: Array<{
      anime_id: string | number;
      relation_label: string;
      watch_order: number;
      note?: string | null;
    }>
  ): Promise<{ success: boolean; updatedCount: number }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify({ entries }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save franchise watch order (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      updatedCount: Number(json?.updatedCount) || entries.length,
    };
  }

  public async deleteAdminFranchiseEntry(
    franchiseKey: string,
    animeId: string | number
  ): Promise<{ success: boolean; recycleBinId?: number | null }> {
    const safeKey = encodeURIComponent(franchiseKey.trim());
    const safeAnimeId = encodeURIComponent(String(animeId).trim());
    const res = await this.smartFetch(`/api/admin/franchises/${safeKey}/${safeAnimeId}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete franchise entry (HTTP ${res.status})`);
    }
    return { success: true, recycleBinId: json?.recycleBinId ?? null };
  }

  /**
   * Actionable Admin Analytics 2.0 (Real Content Demand Intelligence)
   */
  public async fetchAdminDemandAnalytics(
    timeframe: 'today' | '7d' | '30d' | '90d' = '30d',
    excludeBots: boolean = true,
    options?: { force?: boolean; signal?: AbortSignal }
  ): Promise<{
    success: boolean;
    tableReady: boolean;
    timeframe: string;
    missingSearches: Array<{
      queryText: string;
      searchCount: number;
      lastSearchedAt: string;
    }>;
    languageDemand: Array<{
      code: string;
      language: string;
      nativeName: string;
      eventCount: number;
      sharePercent: number;
    }>;
    totalLanguageDemandEvents: number;
    ottPerformance: Array<{
      platform: string;
      impressions: number;
      clicks: number;
      ctrPercent: number | null;
      ctrDisplay: string;
    }>;
    completenessGaps: {
      totalScanned: number;
      flaggedCount: number;
      healthyCount: number;
      countsByCategory: Record<string, number>;
    };
  }> {
    const excludeParam = excludeBots ? '1' : '0';
    const forceParam = options?.force ? '&force=1' : '';
    const res = await this.smartFetch(
      `/api/admin/analytics/demand?timeframe=${encodeURIComponent(timeframe)}&excludeBots=${excludeParam}${forceParam}`,
      {
        method: 'GET',
        headers: this.getHeaders(true),
        signal: options?.signal,
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load content demand analytics (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      tableReady: json?.tableReady !== false,
      timeframe: json?.timeframe || timeframe,
      missingSearches: Array.isArray(json?.missingSearches) ? json.missingSearches : [],
      languageDemand: Array.isArray(json?.languageDemand) ? json.languageDemand : [],
      totalLanguageDemandEvents: Number(json?.totalLanguageDemandEvents) || 0,
      ottPerformance: Array.isArray(json?.ottPerformance) ? json.ottPerformance : [],
      completenessGaps: json?.completenessGaps || {
        totalScanned: 0,
        flaggedCount: 0,
        healthyCount: 0,
        countsByCategory: {},
      },
    };
  }

  public async dismissAdminMissingSearch(
    queryText: string
  ): Promise<{ success: boolean; dismissedQuery?: string }> {
    const res = await this.smartFetch('/api/admin/analytics/missing-searches/dismiss', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({ queryText }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to dismiss missing search (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success),
      dismissedQuery: json?.dismissedQuery,
    };
  }

  /**
   * Full Backup & Recovery Center APIs
   */
  public async fetchAdminBackupStats(): Promise<{
    success: boolean;
    schemaVersion: string;
    counts: Record<import('../utils/adminPhase3Intelligence').CoreContentBackupTable, number>;
    tableReady: Record<import('../utils/adminPhase3Intelligence').CoreContentBackupTable, boolean>;
  }> {
    const res = await this.smartFetch('/api/admin/backup/stats', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load D1 backup stats (HTTP ${res.status})`);
    }
    return json;
  }

  public async exportFullCatalogCsvFromServer(): Promise<{
    success: boolean;
    rowCount: number;
    exportedAt: string;
    csv: string;
  }> {
    const res = await this.smartFetch('/api/admin/backup/export-csv', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Server catalog CSV export failed (HTTP ${res.status})`);
    }
    return json;
  }

  public async exportFullContentJsonBackup(): Promise<{
    success: boolean;
    bundle: {
      schemaVersion: string;
      exportedAt: string;
      app: string;
      excludesPrivateCredentials: boolean;
      tableCounts: Record<string, number>;
      tables: Record<string, any[]>;
    };
  }> {
    const res = await this.smartFetch('/api/admin/backup/export-json', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Full JSON content backup failed (HTTP ${res.status})`);
    }
    return json;
  }

  public async validateContentBackupJson(
    bundle: unknown
  ): Promise<{
    success: boolean;
    dryRun: boolean;
    report: import('../utils/adminPhase3Intelligence').ContentBackupValidationReport;
  }> {
    const res = await this.smartFetch('/api/admin/backup/validate', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({ bundle }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Backup dry-run validation failed (HTTP ${res.status})`);
    }
    return json;
  }

  // ===========================================================================
  // ADMIN DASHBOARD 2.0 (Phase 3.5: Final Polish, Recycle Bin & Power Ops)
  // ===========================================================================

  public async fetchAdminRecycleBin(options?: {
    entity_type?: string;
    include_restored?: boolean;
  }): Promise<{
    success: boolean;
    items: Array<{
      id: number;
      entity_type: string;
      entity_id: string;
      title: string | null;
      payload: Record<string, any>;
      deleted_by: string | null;
      deleted_at: string;
      restored_at: string | null;
    }>;
  }> {
    const qs = new URLSearchParams();
    if (options?.entity_type && options.entity_type !== 'all') {
      qs.set('entity_type', options.entity_type);
    }
    if (options?.include_restored) {
      qs.set('include_restored', '1');
    }
    const endpoint = `/api/admin/recycle-bin${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await this.smartFetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load Recycle Bin (HTTP ${res.status})`);
    }
    return {
      success: true,
      items: Array.isArray(json?.items) ? json.items : [],
    };
  }

  public async restoreAdminRecycleBinItem(binId: number): Promise<{
    success: boolean;
    restoredId: number;
    entity_type: string;
    entity_id: string;
    message?: string;
  }> {
    const res = await this.smartFetch(`/api/admin/recycle-bin/${binId}/restore`, {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to restore item (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return json;
  }

  public async purgeAdminRecycleBinItem(
    binId: number,
    confirm: string
  ): Promise<{ success: boolean; purgedId: number }> {
    const res = await this.smartFetch(`/api/admin/recycle-bin/${binId}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
      body: JSON.stringify({ confirm }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to purge item (HTTP ${res.status})`);
    }
    return json;
  }

  public async fetchAdminAnimeRevisions(animeId: string | number): Promise<{
    success: boolean;
    revisions: Array<{
      id: number;
      anime_id: number;
      revision_summary: string | null;
      snapshot: Record<string, any>;
      edited_by: string | null;
      created_at: string;
    }>;
  }> {
    const res = await this.smartFetch(
      `/api/admin/anime/${encodeURIComponent(String(animeId))}/revisions`,
      {
        method: 'GET',
        headers: this.getHeaders(true),
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load anime revision history (HTTP ${res.status})`);
    }
    return {
      success: true,
      revisions: Array.isArray(json?.revisions) ? json.revisions : [],
    };
  }

  public async restoreAdminAnimeRevision(
    animeId: string | number,
    revisionId: number
  ): Promise<{
    success: boolean;
    restoredRevisionId: number;
    anime?: Record<string, any>;
  }> {
    const res = await this.smartFetch(
      `/api/admin/anime/${encodeURIComponent(String(animeId))}/revisions/${revisionId}/restore`,
      {
        method: 'POST',
        headers: this.getHeaders(true),
        body: JSON.stringify({}),
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to restore anime revision (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return json;
  }

  /**
   * RESTORED LEGACY TOOL: IMDb / External Ratings Checker (Strict Clerk Admin Auth)
   */
  public async checkAdminImdbRatings(params: {
    animeIds?: number[];
    filter?: 'missing' | 'default' | 'all';
    limit?: number;
    offset?: number;
    search?: string;
  } = {}): Promise<{
    success: boolean;
    checkedAt: string;
    omdbConfigured?: boolean;
    results: Array<{
      animeId: number;
      title: string;
      slug?: string | null;
      coverImage?: string | null;
      year?: number | string | null;
      currentRating: number | null;
      fetchedRating: number | null;
      delta: number | null;
      source: string;
      externalId?: string | null;
      externalUrl?: string | null;
      status: 'missing_current' | 'outdated' | 'matched' | 'not_found';
      note?: string;
    }>;
  }> {
    const res = await this.smartFetch('/api/admin/imdb-ratings/check', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(params),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `IMDb ratings check failed (HTTP ${res.status})`);
    }
    return {
      success: true,
      checkedAt: json?.checkedAt || new Date().toISOString(),
      omdbConfigured: Boolean(json?.omdbConfigured),
      results: Array.isArray(json?.results) ? json.results : [],
    };
  }

  /**
   * RESTORED LEGACY TOOL: Apply verified IMDb / External Ratings in single or batch mode
   */
  public async applyAdminImdbRatings(
    updates: Array<{ animeId: number; rating: number; externalId?: string }>
  ): Promise<{ success: boolean; updatedCount: number; updatedIds: number[] }> {
    const res = await this.smartFetch('/api/admin/imdb-ratings/apply', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({ updates }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to apply rating updates (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      success: true,
      updatedCount: Number(json?.updatedCount || 0),
      updatedIds: Array.isArray(json?.updatedIds) ? json.updatedIds : [],
    };
  }

  /**
   * IMDb Telemetry & Scoring Health Engine:
   * Real D1 schema coverage, corrupt record detection, latency, and source config flags.
   */
  public async fetchAdminDiagnosticsHealth(
    signal?: AbortSignal
  ): Promise<
    import('../utils/imdbDiagnostics').DiagnosticsHealthReport & { success: boolean }
  > {
    const res = await this.smartFetch('/api/admin/diagnostics/health', {
      method: 'GET',
      headers: this.getHeaders(true),
      cache: 'no-store',
      signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Diagnostics health check failed (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success ?? true),
      d1LatencyMs: Number(json?.d1LatencyMs || 0),
      totalLiveTitles: Number(json?.totalLiveTitles || 0),
      validSchemaCount: Number(json?.validSchemaCount || 0),
      titleSchemaCoveragePct: Number(json?.titleSchemaCoveragePct ?? 100),
      corruptRecordsCount: Number(json?.corruptRecordsCount || 0),
      corruptRecords: Array.isArray(json?.corruptRecords) ? json.corruptRecords : [],
      scopeCounts: {
        missing: Number(json?.scopeCounts?.missing || 0),
        outdated: Number(json?.scopeCounts?.outdated || 0),
        all: Number(json?.scopeCounts?.all || 0),
      },
      sources: {
        hasOmdbKey: Boolean(json?.sources?.hasOmdbKey),
      },
      checkedAt: json?.checkedAt || new Date().toISOString(),
    };
  }

  /**
   * IMDb Telemetry & Scoring Health Engine:
   * Sequential throttled live rating probe using IMDb via OMDb API ONLY.
   */
  public async probeAdminDiagnosticsRatings(
    params: {
      scope: import('../utils/imdbDiagnostics').DiagnosticsScope;
      search?: string;
      batchSize: number;
      offset?: number;
    },
    signal?: AbortSignal
  ): Promise<{
    success: boolean;
    checkedAt: string;
    d1LatencyMs: number;
    scope: import('../utils/imdbDiagnostics').DiagnosticsScope;
    offset: number;
    batchSize: number;
    totalMatching: number;
    hasMore: boolean;
    sources: import('../utils/imdbDiagnostics').DiagnosticsSourcesStatus;
    results: import('../utils/imdbDiagnostics').DiagnosticsProbeItem[];
  }> {
    const res = await this.smartFetch('/api/admin/diagnostics/probe', {
      method: 'POST',
      headers: this.getHeaders(true),
      cache: 'no-store',
      body: JSON.stringify(params),
      signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Live rating probe failed (HTTP ${res.status})`);
    }
    return {
      success: Boolean(json?.success ?? true),
      checkedAt: json?.checkedAt || new Date().toISOString(),
      d1LatencyMs: Number(json?.d1LatencyMs || 0),
      scope: json?.scope || params.scope,
      offset: Number(json?.offset || 0),
      batchSize: Number(json?.batchSize || params.batchSize),
      totalMatching: Number(json?.totalMatching || 0),
      hasMore: Boolean(json?.hasMore),
      sources: {
        hasOmdbKey: Boolean(json?.sources?.hasOmdbKey),
      },
      results: Array.isArray(json?.results) ? json.results : [],
    };
  }

  /**
   * IMDb Telemetry & Scoring Health Engine:
   * Parameterized 1-click or bulk D1 rating sync (1.0..10.0).
   */
  public async syncAdminDiagnosticsRatings(
    updates: Array<{ id: number; rating: number; imdbId?: string | null }>
  ): Promise<{ success: boolean; updatedCount: number; updatedIds: number[] }> {
    const res = await this.smartFetch('/api/admin/diagnostics/sync-ratings', {
      method: 'POST',
      headers: this.getHeaders(true),
      cache: 'no-store',
      body: JSON.stringify({ updates }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Rating sync failed (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      success: Boolean(json?.success ?? true),
      updatedCount: Number(json?.updatedCount || 0),
      updatedIds: Array.isArray(json?.updatedIds) ? json.updatedIds : [],
    };
  }

  /**
   * RESTORED LEGACY TOOL: Normalize legacy OTT platform tags in D1
   */
  public async normalizeAdminPlatforms(): Promise<{
    success: boolean;
    totalScanned: number;
    updatedCount: number;
    unchangedCount: number;
    updatedSamples: Array<{ id: number | string; before: string; after: string }>;
  }> {
    const res = await this.smartFetch('/api/admin/normalize-platforms', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify({}),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Platform normalization failed (HTTP ${res.status})`);
    }
    this.clearCatalogIndexCache();
    return {
      success: true,
      totalScanned: Number(json?.totalScanned || 0),
      updatedCount: Number(json?.updatedCount || 0),
      unchangedCount: Number(json?.unchangedCount || 0),
      updatedSamples: Array.isArray(json?.updatedSamples) ? json.updatedSamples : [],
    };
  }

  /**
   * ============================================================================
   * STRICTLY PRIVATE PERSONAL ANIME TRACKER (/api/personal-anime)
   * ============================================================================
   */
  public async getPersonalAnimeList(): Promise<PersonalAnimeItem[]> {
    const res = await this.smartFetch('/api/personal-anime', {
      method: 'GET',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load personal anime tracker (HTTP ${res.status})`);
    }
    const rawList = Array.isArray(json?.data) ? json.data : [];
    return rawList
      .map((item: unknown) => normalizePersonalAnimeRow(item))
      .filter((item: PersonalAnimeItem | null): item is PersonalAnimeItem => item !== null);
  }

  public async createPersonalAnime(payload: PersonalAnimeInput): Promise<PersonalAnimeItem> {
    const res = await this.smartFetch('/api/personal-anime', {
      method: 'POST',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to save personal anime entry (HTTP ${res.status})`);
    }
    const normalized = normalizePersonalAnimeRow(json?.item);
    if (!normalized) {
      throw new Error('Server returned an invalid personal anime entry');
    }
    return normalized;
  }

  public async updatePersonalAnime(
    id: number | string,
    payload: Partial<PersonalAnimeInput>
  ): Promise<PersonalAnimeItem> {
    const res = await this.smartFetch(`/api/personal-anime/${encodeURIComponent(String(id))}`, {
      method: 'PUT',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to update personal anime entry (HTTP ${res.status})`);
    }
    const normalized = normalizePersonalAnimeRow(json?.item);
    if (!normalized) {
      throw new Error('Server returned an invalid personal anime entry');
    }
    return normalized;
  }

  public async deletePersonalAnime(id: number | string): Promise<{ success: boolean; deletedId: number | string }> {
    const res = await this.smartFetch(`/api/personal-anime/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete personal anime entry (HTTP ${res.status})`);
    }
    return {
      success: true,
      deletedId: json?.deletedId ?? id,
    };
  }

  /**
   * ============================================================================
   * D1-ONLY TRACKER SUGGESTIONS & COMMUNITY CATALOG MODERATION
   * ============================================================================
   */
  public async getTrackerSuggestions(
    query: string,
    signal?: AbortSignal
  ): Promise<TrackerSuggestionItem[]> {
    const trimmed = String(query || '').trim();
    if (trimmed.length < 2) return [];
    const qs = new URLSearchParams({ q: trimmed });
    const res = await this.smartFetch(`/api/tracker/suggestions?${qs.toString()}`, {
      method: 'GET',
      signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load catalog suggestions (HTTP ${res.status})`);
    }
    return Array.isArray(json?.suggestions) ? (json.suggestions as TrackerSuggestionItem[]) : [];
  }

  public async getAdminCommunityAnime(params?: {
    q?: string;
    filter?: 'all' | 'locked' | 'hidden' | 'visible';
    limit?: number;
  }): Promise<{
    items: CommunityAnimeRecord[];
    total: number;
    counts: { total: number; locked: number; hidden: number; visible: number };
  }> {
    const qs = new URLSearchParams();
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.limit) qs.set('limit', String(params.limit));
    const queryStr = qs.toString();
    const res = await this.smartFetch(
      `/api/admin/community-anime${queryStr ? `?${queryStr}` : ''}`,
      {
        method: 'GET',
        headers: this.getHeaders(true),
      }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to load community catalog (HTTP ${res.status})`);
    }
    const rawItems = Array.isArray(json?.items) ? json.items : [];
    const items = rawItems
      .map((row: unknown) => normalizeCommunityAnimeRow(row))
      .filter((row: CommunityAnimeRecord | null): row is CommunityAnimeRecord => row !== null);
    return {
      items,
      total: Number(json?.total ?? items.length),
      counts: {
        total: Number(json?.counts?.total ?? items.length),
        locked: Number(json?.counts?.locked ?? 0),
        hidden: Number(json?.counts?.hidden ?? 0),
        visible: Number(json?.counts?.visible ?? items.length),
      },
    };
  }

  public async updateAdminCommunityAnime(
    id: number | string,
    payload: {
      title?: string;
      poster_url?: string | null;
      total_episodes?: number | null;
      type?: string | null;
      is_locked?: boolean;
      is_hidden?: boolean;
    }
  ): Promise<CommunityAnimeRecord> {
    const res = await this.smartFetch(`/api/admin/community-anime/${encodeURIComponent(String(id))}`, {
      method: 'PATCH',
      headers: this.getHeaders(true),
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to update community anime (HTTP ${res.status})`);
    }
    const normalized = normalizeCommunityAnimeRow(json?.item);
    if (!normalized) {
      throw new Error('Server returned an invalid community anime entry');
    }
    return normalized;
  }

  public async deleteAdminCommunityAnime(
    id: number | string
  ): Promise<{ success: boolean; deletedId: number | string }> {
    const res = await this.smartFetch(`/api/admin/community-anime/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
      headers: this.getHeaders(true),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Failed to delete community anime (HTTP ${res.status})`);
    }
    return {
      success: true,
      deletedId: json?.deletedId ?? id,
    };
  }

}

export interface AdminAiUsageSnapshot {
  usageDate: string;
  usedToday: number;
  dailyCap: number;
  remaining: number;
  allowed: boolean;
}

export interface AdminAiUsageResponse {
  success: boolean;
  usage: AdminAiUsageSnapshot;
  history?: Array<{
    usage_date: string;
    translation_calls: number;
    daily_cap: number;
    updated_at: string;
  }>;
}

export interface TranslationVersionRecord {
  id: number;
  anime_id: number;
  language_code: string;
  synopsis_text: string;
  source_type: string;
  saved_by: string | null;
  created_at: string;
}

export interface AnimeRevisionRecord {
  id: number;
  anime_id: number;
  revision_summary: string | null;
  snapshot: Record<string, any>;
  edited_by: string | null;
  created_at: string;
}

export const cloudflareApi = new CloudflareApiService();


