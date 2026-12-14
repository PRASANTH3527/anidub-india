import { getAuth, getAdminAuth } from '../../utils/auth';
import { checkAnalyticsRateLimit } from '../../utils/rateLimiter';
import {
  isAnalyticsBotUserAgent,
  isAdminAnalyticsPath,
  sanitizeGeoRegion,
  normalizeCanonicalOttPlatform,
  canonicalizeOutboundUrl,
  inferAnimeTitleFromOutboundUrl,
  categorizeTrafficSource,
  formatAnalyticsEventBadge,
  formatRelativeTimeAgo,
  type TrafficSourceChannel,
} from '../../utils/analytics';
import {
  getErrorMessage,
  isMissingColumnError,
  safeInternalErrorResponse,
  type RouteContext,
} from './shared';

export { isAnalyticsBotUserAgent };

interface CloudflareRequestWithCf extends Request {
  cf?: {
    country?: string;
    region?: string;
    city?: string;
  };
}

interface AnalyticsEventPayload {
  eventType?: string;
  type?: string;
  targetId?: string;
  target?: string;
  animeId?: string | number | null;
  anime_id?: string | number | null;
  animeTitle?: string | null;
  anime_title?: string | null;
}

interface TrackAnalyticsPayload {
  sessionId?: string;
  session_id?: string;
  type?: 'pageview' | 'pageview_update' | 'event' | 'ping';
  isAdmin?: boolean;
  region?: string;
  referrer?: string;
  utmSource?: string | null;
  utm_source?: string | null;
  path?: string;
  timeSpentSeconds?: number;
  maxScrollDepth?: number;
  pageview?: {
    path?: string;
    timeSpentSeconds?: number;
    maxScrollDepth?: number;
  };
  events?: AnalyticsEventPayload[];
  eventType?: string;
  event_type?: string;
  targetId?: string;
  target_id?: string;
  animeId?: string | number | null;
  anime_id?: string | number | null;
  animeTitle?: string | null;
  anime_title?: string | null;
}

export interface LightweightCatalogAnime {
  id: number;
  slug: string;
  title: string;
  cover_image: string | null;
  languages: unknown;
  platform: string | null;
  watch_url: string | null;
  status?: string | null;
}

export interface LightweightCatalogLookup {
  rows: LightweightCatalogAnime[];
  byId: Map<string, LightweightCatalogAnime>;
  bySlug: Map<string, LightweightCatalogAnime>;
  byLowerTitle: Map<string, LightweightCatalogAnime>;
  byCanonicalWatchUrl: Map<string, { animeId: string; title: string }>;
}

export interface CappedDemandEventRow {
  id: number;
  event_type: string;
  anime_id: string | number | null;
  query_text: string | null;
  result_count: number | null;
  language_code: string | null;
  platform_name: string | null;
  created_at: string;
}

export const SERVER_PAGEVIEW_DEDUPE_MS = 10_000;
export const SERVER_SESSION_UPSERT_THROTTLE_MS = 180_000; // 3 minutes
export const ANALYTICS_EDGE_CACHE_TTL_MS = 300_000; // 5 minutes (300s)
const MAX_DEDUPE_MAP_ENTRIES = 5_000;

const serverRecentPageviews = new Map<string, number>();
const serverSessionLastUpsert = new Map<string, { ts: number; hasClerkUser: boolean }>();

// In-memory 5-minute (300s) TTL caches to prevent D1 row-read spikes
const dashboardMemoryCache = new Map<string, { expiresAt: number; payload: Record<string, any> }>();
const demandMemoryCache = new Map<string, { expiresAt: number; payload: Record<string, any> }>();
const cappedDemandEventsCache = new Map<
  string,
  { dbRef: any; expiresAt: number; tableReady: boolean; rows: CappedDemandEventRow[] }
>();
let cachedCatalogLookup: { dbRef: any; expiresAt: number; lookup: LightweightCatalogLookup } | null = null;

export function clearAnalyticsDedupeStateForTests(): void {
  serverRecentPageviews.clear();
  serverSessionLastUpsert.clear();
  dashboardMemoryCache.clear();
  demandMemoryCache.clear();
  cappedDemandEventsCache.clear();
  cachedCatalogLookup = null;
}

export function invalidateAnalyticsEdgeCache(): void {
  dashboardMemoryCache.clear();
  demandMemoryCache.clear();
  cappedDemandEventsCache.clear();
  cachedCatalogLookup = null;
}

export function getCachedDemandPayload(cacheKey: string): Record<string, any> | null {
  const hit = demandMemoryCache.get(cacheKey);
  if (hit && Date.now() < hit.expiresAt) {
    return hit.payload;
  }
  if (hit) demandMemoryCache.delete(cacheKey);
  return null;
}

export function setCachedDemandPayload(cacheKey: string, payload: Record<string, any>): void {
  demandMemoryCache.set(cacheKey, {
    expiresAt: Date.now() + ANALYTICS_EDGE_CACHE_TTL_MS,
    payload,
  });
}

export function formatSqliteUtcTimestamp(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

export function resolveAnalyticsCutoffTimestamp(range: string, nowMs = Date.now()): string {
  const norm = String(range || '7d').trim().toLowerCase();
  if (norm === 'today') {
    const now = new Date(nowMs);
    const startOfDayUtc = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      0,
      0,
      0
    );
    return formatSqliteUtcTimestamp(startOfDayUtc);
  }
  if (norm === '24h') {
    return formatSqliteUtcTimestamp(nowMs - 24 * 3600_000);
  }
  if (norm === '30d') {
    return formatSqliteUtcTimestamp(nowMs - 30 * 86400_000);
  }
  if (norm === '90d' || norm === 'all') {
    return formatSqliteUtcTimestamp(nowMs - 90 * 86400_000);
  }
  // Default to 7d
  return formatSqliteUtcTimestamp(nowMs - 7 * 86400_000);
}

function pruneTimestampMap<T>(
  map: Map<string, T>,
  isExpired: (value: T) => boolean
): void {
  for (const [k, v] of map.entries()) {
    if (isExpired(v)) {
      map.delete(k);
    }
  }
  while (map.size >= MAX_DEDUPE_MAP_ENTRIES) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

/**
 * Fetches the catalog ONCE with an ultra-lightweight query selecting ONLY minimal columns:
 * `SELECT id, slug, title, cover_image, languages, platform, watch_url FROM anime LIMIT 500`
 * (never selecting synopsis, mixed_entries, or large blobs) and builds in-memory Map lookups.
 * Cached in Worker memory for 5 minutes (300s) per DB instance.
 */
export async function getLightweightCatalogLookup(
  db: any,
  forceRefresh = false
): Promise<LightweightCatalogLookup> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedCatalogLookup &&
    cachedCatalogLookup.dbRef === db &&
    now < cachedCatalogLookup.expiresAt
  ) {
    return cachedCatalogLookup.lookup;
  }

  let rawRows: Array<Record<string, any>> = [];
  if (db) {
    try {
      const res = await db
        .prepare(
          `SELECT id, slug, title, cover_image, languages, platform, watch_url
           FROM anime
           WHERE COALESCE(LOWER(TRIM(status)), '') NOT IN ('pending', 'rejected')
           LIMIT 500`
        )
        .all();
      rawRows = res?.results || [];
    } catch {
      try {
        const fallback = await db
          .prepare(
            `SELECT id, slug, title, cover_image, languages, platform, watch_url
             FROM anime
             LIMIT 500`
          )
          .all();
        rawRows = fallback?.results || [];
      } catch {
        rawRows = [];
      }
    }
  }

  const rows: LightweightCatalogAnime[] = [];
  const byId = new Map<string, LightweightCatalogAnime>();
  const bySlug = new Map<string, LightweightCatalogAnime>();
  const byLowerTitle = new Map<string, LightweightCatalogAnime>();
  const byCanonicalWatchUrl = new Map<string, { animeId: string; title: string }>();

  for (const r of rawRows) {
    const statusLower = String(r.status || '').trim().toLowerCase();
    if (statusLower === 'pending' || statusLower === 'rejected') continue;

    const idNum = Number(r.id);
    const idStr = String(r.id ?? '').trim();
    const titleStr = String(r.title || '').trim();
    const slugStr = String(r.slug || '').trim().toLowerCase();

    const item: LightweightCatalogAnime = {
      id: Number.isFinite(idNum) ? idNum : 0,
      slug: String(r.slug || '').trim(),
      title: titleStr,
      cover_image: r.cover_image ? String(r.cover_image) : null,
      languages: r.languages ?? null,
      platform: r.platform ? String(r.platform) : null,
      watch_url: r.watch_url ? String(r.watch_url) : null,
      status: r.status ? String(r.status) : null,
    };

    rows.push(item);
    if (idStr) byId.set(idStr, item);
    if (slugStr) bySlug.set(slugStr, item);
    if (titleStr) byLowerTitle.set(titleStr.toLowerCase(), item);

    const canonicalWatch = canonicalizeOutboundUrl(r.watch_url);
    if (canonicalWatch && titleStr) {
      byCanonicalWatchUrl.set(canonicalWatch, { animeId: idStr, title: titleStr });
    }
  }

  const lookup: LightweightCatalogLookup = {
    rows,
    byId,
    bySlug,
    byLowerTitle,
    byCanonicalWatchUrl,
  };

  cachedCatalogLookup = {
    dbRef: db,
    expiresAt: now + ANALYTICS_EDGE_CACHE_TTL_MS,
    lookup,
  };

  return lookup;
}

/**
 * Fetches capped rows from `content_demand_events` ONCE per cutoff window:
 * `SELECT event_type, anime_id, query_text, result_count, language_code, platform_name, created_at
 *  FROM content_demand_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1000`
 * Shared across `GET /api/analytics/dashboard` and `GET /api/admin/analytics/demand` for 5 minutes.
 */
export async function getCappedDemandEvents(
  db: any,
  cutoffTimestamp: string,
  forceRefresh = false
): Promise<{ tableReady: boolean; rows: CappedDemandEventRow[] }> {
  const now = Date.now();
  const cacheKey = `demand_rows:${cutoffTimestamp}`;
  const existing = cappedDemandEventsCache.get(cacheKey);
  if (!forceRefresh && existing && existing.dbRef === db && now < existing.expiresAt) {
    return { tableReady: existing.tableReady, rows: existing.rows };
  }

  if (!db) {
    return { tableReady: false, rows: [] };
  }

  let tableReady = true;
  let rows: CappedDemandEventRow[] = [];
  try {
    const stmt = db.prepare(
      `SELECT id, event_type, anime_id, query_text, language_code, platform_name, result_count, created_at
       FROM content_demand_events
       WHERE created_at >= ?
       ORDER BY created_at DESC
       LIMIT 1000`
    );
    const bound = typeof stmt.bind === 'function' ? stmt.bind(cutoffTimestamp) : stmt;
    const res = await bound.all();
    rows = (res?.results || []).map((r: Record<string, any>) => ({
      id: Number(r.id) || 0,
      event_type: String(r.event_type || ''),
      anime_id: r.anime_id ?? null,
      query_text: r.query_text !== undefined && r.query_text !== null ? String(r.query_text) : null,
      result_count:
        r.result_count !== undefined && r.result_count !== null ? Number(r.result_count) : null,
      language_code:
        r.language_code !== undefined && r.language_code !== null ? String(r.language_code) : null,
      platform_name:
        r.platform_name !== undefined && r.platform_name !== null ? String(r.platform_name) : null,
      created_at: String(r.created_at || ''),
    }));
  } catch (err) {
    const msg = getErrorMessage(err).toLowerCase();
    if (msg.includes('no such table')) {
      tableReady = false;
    } else {
      throw err;
    }
  }

  cappedDemandEventsCache.set(cacheKey, {
    dbRef: db,
    expiresAt: now + ANALYTICS_EDGE_CACHE_TTL_MS,
    tableReady,
    rows,
  });

  return { tableReady, rows };
}

function derivePageTitleFromPath(
  rawPath: string,
  catalogLookup: LightweightCatalogLookup
): string {
  const cleanPath = String(rawPath || '/').split('?')[0].split('#')[0].trim() || '/';
  const lower = cleanPath.toLowerCase();
  if (lower === '/' || lower === '/explore') return 'Explore Catalog';
  if (lower === '/schedule') return 'Simulcast Schedule';
  if (lower === '/community' || lower.startsWith('/community/')) return 'Community Hub';
  if (lower === '/requests' || lower === '/dub-radar') return 'Dub Requests & Radar';
  if (lower === '/watchlist' || lower === '/library') return 'My Library';
  if (lower === '/profile' || lower.startsWith('/profile/')) return 'User Profile';
  if (lower.startsWith('/anime/')) {
    const slugPart = cleanPath
      .replace(/^\/anime\//i, '')
      .split('/')[0]
      .trim()
      .toLowerCase();
    if (slugPart) {
      const matched = catalogLookup.bySlug.get(slugPart) || catalogLookup.byId.get(slugPart);
      if (matched?.title) return matched.title;
      return slugPart
        .split('-')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  }
  return cleanPath;
}

function extractBucketFromTimestamp(rawTimestamp: unknown, isHourly: boolean): string {
  const str = String(rawTimestamp || '').trim();
  if (!str) return '';
  const normalized = str.replace('T', ' ');
  if (isHourly) {
    return normalized.length >= 13 ? `${normalized.slice(0, 13)}:00` : '';
  }
  return normalized.length >= 10 ? normalized.slice(0, 10) : '';
}

function buildTrendBuckets(
  range: string,
  visitorMap: Map<string, number>,
  pvMap: Map<string, number>
): Array<{
  bucket: string;
  label: string;
  uniqueVisitors: number;
  pageviews: number;
}> {
  const now = new Date();
  const series: Array<{
    bucket: string;
    label: string;
    uniqueVisitors: number;
    pageviews: number;
  }> = [];

  if (range === 'today' || range === '24h') {
    const startOfDayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)
    );
    const currentHourUtc = now.getUTCHours();
    const maxHour = range === 'today' ? Math.max(currentHourUtc, 23) : 23;

    for (let h = 0; h <= maxHour; h++) {
      const dt =
        range === '24h'
          ? new Date(now.getTime() - (23 - h) * 3600_000)
          : new Date(startOfDayUtc.getTime() + h * 3600_000);
      const yyyy = dt.getUTCFullYear();
      const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(dt.getUTCDate()).padStart(2, '0');
      const hh = String(dt.getUTCHours()).padStart(2, '0');
      const bucket = `${yyyy}-${mm}-${dd} ${hh}:00`;
      const label = `${hh}:00`;
      series.push({
        bucket,
        label,
        uniqueVisitors: visitorMap.get(bucket) || 0,
        pageviews: pvMap.get(bucket) || 0,
      });
    }
    return series;
  }

  const daysCount =
    range === '7d' ? 7 : range === '90d' ? 90 : range === '30d' ? 30 : 7;
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let i = daysCount - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const bucket = `${yyyy}-${mm}-${dd}`;
    const label = `${monthNames[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
    series.push({
      bucket,
      label,
      uniqueVisitors: visitorMap.get(bucket) || 0,
      pageviews: pvMap.get(bucket) || 0,
    });
  }

  return series;
}

export async function tryReadCloudflareEdgeCache(
  cacheUrlKey: string
): Promise<Record<string, any> | null> {
  try {
    const cacheStorage = (globalThis as any).caches?.default;
    if (!cacheStorage || typeof cacheStorage.match !== 'function') return null;
    const hit = await cacheStorage.match(new Request(cacheUrlKey, { method: 'GET' }));
    if (!hit) return null;
    const parsed = await hit.json().catch(() => null);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
}

export async function tryWriteCloudflareEdgeCache(
  cacheUrlKey: string,
  payload: Record<string, any>
): Promise<void> {
  try {
    const cacheStorage = (globalThis as any).caches?.default;
    if (!cacheStorage || typeof cacheStorage.put !== 'function') return;
    const responseToCache = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
      },
    });
    await cacheStorage.put(new Request(cacheUrlKey, { method: 'GET' }), responseToCache);
  } catch {
    // Ignore when caches.default is unavailable in local dev/unit tests
  }
}

export async function handleAnalyticsRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, path, method, jsonResponse } = ctx;

  // ===========================================================================
  // 1. POST /api/track (First-Party Edge Analytics Ingest — Zero Duplicate Rows)
  // ===========================================================================
  if (path === '/api/track' && method === 'POST') {
    try {
      const ua = request.headers.get('user-agent') || '';
      if (isAnalyticsBotUserAgent(ua)) {
        return jsonResponse(
          { success: true, ignored: 'bot' },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const rateLimit = await checkAnalyticsRateLimit(request, {
        kv: env.RATE_LIMIT_KV ?? env.ANIDUB_CACHE ?? null,
      });
      const rateLimitHeaders: Record<string, string> = {
        'X-RateLimit-Limit': String(rateLimit.limit),
        'X-RateLimit-Remaining': String(rateLimit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(rateLimit.resetAtMs / 1000)),
      };

      if (!rateLimit.allowed) {
        return jsonResponse(
          {
            success: false,
            error: 'Rate limit exceeded for analytics tracking. Please slow down.',
          },
          429,
          request,
          {
            ...rateLimitHeaders,
            'Retry-After': String(rateLimit.retryAfterSeconds),
          }
        );
      }

      let payload: TrackAnalyticsPayload;
      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        payload = (await request.json().catch(() => ({}))) as TrackAnalyticsPayload;
      } else {
        const text = await request.text().catch(() => '');
        try {
          payload = JSON.parse(text) as TrackAnalyticsPayload;
        } catch {
          payload = {};
        }
      }

      const sessionId = payload?.sessionId || payload?.session_id;
      if (!sessionId) {
        return jsonResponse({ success: false, error: 'Missing sessionId' }, 400, request, rateLimitHeaders);
      }

      // Skip recording on /admin and /admin/* paths or when flagged as admin
      const candidatePath = String(payload?.path || payload?.pageview?.path || '').trim();
      const refererHeader = request.headers.get('referer') || '';
      if (
        payload?.isAdmin === true ||
        isAdminAnalyticsPath(candidatePath) ||
        isAdminAnalyticsPath(refererHeader)
      ) {
        return jsonResponse(
          { success: true, ignored: 'admin_path' },
          200,
          request,
          { ...rateLimitHeaders, 'Cache-Control': 'no-store' }
        );
      }

      // Check auth & skip if an authenticated Clerk Admin session is active
      const hasAuthHeader = Boolean(request.headers.get('authorization'));
      let clerkUserId: string | null = null;
      if (hasAuthHeader) {
        const adminSession = await getAdminAuth(request, env);
        if (adminSession.isAdmin) {
          return jsonResponse(
            { success: true, ignored: 'admin_session' },
            200,
            request,
            { ...rateLimitHeaders, 'Cache-Control': 'no-store' }
          );
        }
        clerkUserId = adminSession.userId || null;
      } else {
        const session = await getAuth(request, env);
        clerkUserId = session.userId || null;
      }

      // Strictly read country, region, and city from the exact same Cloudflare request
      const cfReq = request as CloudflareRequestWithCf;
      const rawCountry = cfReq.cf?.country || request.headers.get('cf-ipcountry') || '';
      const rawRegion =
        cfReq.cf?.region ||
        request.headers.get('cf-region') ||
        request.headers.get('cf-region-code') ||
        '';
      const rawCity =
        cfReq.cf?.city ||
        request.headers.get('cf-ipcity') ||
        request.headers.get('cf-city') ||
        '';

      let decodedRegion = rawRegion ? String(rawRegion).trim() : '';
      let decodedCity = rawCity ? String(rawCity).trim() : '';
      try {
        if (decodedRegion) decodedRegion = decodeURIComponent(decodedRegion);
      } catch {}
      try {
        if (decodedCity) decodedCity = decodeURIComponent(decodedCity);
      } catch {}

      const { country, region, city } = sanitizeGeoRegion(decodedRegion, rawCountry, decodedCity);
      const rawIp =
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for') ||
        '127.0.0.1';

      let ipHash = 'anon_visitor';
      try {
        const msgUint8 = new TextEncoder().encode(rawIp + '_anidub_edge_salt');
        const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        ipHash = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('').substring(0, 16);
      } catch {
        // Fallback hash
      }

      let deviceType = 'desktop';
      if (/tablet|ipad/i.test(ua)) deviceType = 'tablet';
      else if (/mobile|android|iphone/i.test(ua)) deviceType = 'mobile';

      let os = 'Unknown OS';
      if (/windows/i.test(ua)) os = 'Windows';
      else if (/macintosh|mac os/i.test(ua)) os = 'macOS';
      else if (/android/i.test(ua)) os = 'Android';
      else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
      else if (/linux/i.test(ua)) os = 'Linux';

      let browser = 'Unknown';
      if (/edg/i.test(ua)) browser = 'Edge';
      else if (/chrome|crios/i.test(ua)) browser = deviceType === 'mobile' ? 'Chrome Mobile' : 'Chrome';
      else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
      else if (/safari/i.test(ua) && !/chrome/i.test(ua)) {
        browser = deviceType === 'mobile' ? 'Safari Mobile' : 'Safari';
      }

      const rawUtmSource = String(payload.utmSource || payload.utm_source || '').trim();
      const rawReferrer = String(payload.referrer || 'direct').trim() || 'direct';
      const referrerToStore =
        rawUtmSource && (rawReferrer === 'direct' || !rawReferrer)
          ? `utm:${rawUtmSource}`
          : rawReferrer.slice(0, 400);

      const nowMs = Date.now();
      let deduplicatedPageview = false;
      let sessionWriteSkipped = false;

      if (env.DB) {
        const db = env.DB;

        // 1. Throttled Session UPSERT storing integer is_bot = 0, is_admin = 0 at ingest time
        const prevSession = serverSessionLastUpsert.get(sessionId);
        const newlyAuthenticated = Boolean(clerkUserId && prevSession && !prevSession.hasClerkUser);
        const shouldUpsertSession =
          !prevSession ||
          newlyAuthenticated ||
          nowMs - prevSession.ts >= SERVER_SESSION_UPSERT_THROTTLE_MS;

        if (shouldUpsertSession) {
          if (serverSessionLastUpsert.size >= MAX_DEDUPE_MAP_ENTRIES) {
            pruneTimestampMap(
              serverSessionLastUpsert,
              (v) => nowMs - v.ts >= SERVER_SESSION_UPSERT_THROTTLE_MS
            );
          }
          try {
            await db
              .prepare(
                `INSERT INTO analytics_sessions (session_id, clerk_user_id, ip_hash, country, region, city, os, browser, device_type, referrer, is_bot, is_admin, utm_source, started_at, last_active_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, datetime('now'), datetime('now'))
                 ON CONFLICT(session_id) DO UPDATE SET
                   last_active_at = datetime('now'),
                   is_bot = 0,
                   is_admin = 0,
                   utm_source = COALESCE(excluded.utm_source, analytics_sessions.utm_source),
                   clerk_user_id = COALESCE(excluded.clerk_user_id, analytics_sessions.clerk_user_id),
                   country = CASE WHEN excluded.country != 'Unknown' THEN excluded.country ELSE analytics_sessions.country END,
                   region = CASE
                     WHEN excluded.country != 'Unknown' AND excluded.region != 'Unknown' THEN excluded.region
                     WHEN excluded.country != 'Unknown' AND excluded.country != analytics_sessions.country THEN 'Unknown'
                     ELSE analytics_sessions.region
                   END,
                   city = CASE
                     WHEN excluded.country != 'Unknown' AND excluded.city != 'Unknown' THEN excluded.city
                     WHEN excluded.country != 'Unknown' AND excluded.country != analytics_sessions.country THEN 'Unknown'
                     ELSE analytics_sessions.city
                   END
                 WHERE analytics_sessions.last_active_at <= datetime('now', '-2 minutes')
                    OR (excluded.clerk_user_id IS NOT NULL AND analytics_sessions.clerk_user_id IS NULL)`
              )
              .bind(
                sessionId,
                clerkUserId,
                ipHash,
                country,
                region,
                city,
                os,
                browser,
                deviceType,
                referrerToStore,
                rawUtmSource || null
              )
              .run();
          } catch {
            // Fallback if is_bot / is_admin columns have not been migrated yet
            await db
              .prepare(
                `INSERT INTO analytics_sessions (session_id, clerk_user_id, ip_hash, country, region, city, os, browser, device_type, referrer, started_at, last_active_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
                 ON CONFLICT(session_id) DO UPDATE SET
                   last_active_at = datetime('now'),
                   clerk_user_id = COALESCE(excluded.clerk_user_id, analytics_sessions.clerk_user_id),
                   country = CASE WHEN excluded.country != 'Unknown' THEN excluded.country ELSE analytics_sessions.country END,
                   region = CASE
                     WHEN excluded.country != 'Unknown' AND excluded.region != 'Unknown' THEN excluded.region
                     WHEN excluded.country != 'Unknown' AND excluded.country != analytics_sessions.country THEN 'Unknown'
                     ELSE analytics_sessions.region
                   END,
                   city = CASE
                     WHEN excluded.country != 'Unknown' AND excluded.city != 'Unknown' THEN excluded.city
                     WHEN excluded.country != 'Unknown' AND excluded.country != analytics_sessions.country THEN 'Unknown'
                     ELSE analytics_sessions.city
                   END
                 WHERE analytics_sessions.last_active_at <= datetime('now', '-2 minutes')
                    OR (excluded.clerk_user_id IS NOT NULL AND analytics_sessions.clerk_user_id IS NULL)`
              )
              .bind(
                sessionId,
                clerkUserId,
                ipHash,
                country,
                region,
                city,
                os,
                browser,
                deviceType,
                referrerToStore
              )
              .run();
          }
          serverSessionLastUpsert.set(sessionId, { ts: nowMs, hasClerkUser: Boolean(clerkUserId) });
        } else {
          sessionWriteSkipped = true;
        }

        // 2. Pageview Insert: ONLY insert once on initial 'pageview' (never insert duplicate rows on 'pageview_update' or 'ping')
        const payloadType = payload.type;
        const isInitialPageviewPayload =
          payloadType === 'pageview' ||
          (!payloadType && Boolean(payload.path || payload.pageview));

        if (isInitialPageviewPayload && (payload.path || payload.pageview)) {
          const p = String(payload.path || payload.pageview?.path || '/').slice(0, 500);
          if (!isAdminAnalyticsPath(p)) {
            const t = Math.max(
              0,
              Math.round(Number(payload.timeSpentSeconds ?? payload.pageview?.timeSpentSeconds ?? 0))
            );
            const s = Math.min(
              100,
              Math.max(
                0,
                Math.round(Number(payload.maxScrollDepth ?? payload.pageview?.maxScrollDepth ?? 0))
              )
            );
            const pvKey = `${sessionId}:${p}`;
            const prevPvTs = serverRecentPageviews.get(pvKey);
            const isDuplicatePageview =
              prevPvTs !== undefined && nowMs - prevPvTs < SERVER_PAGEVIEW_DEDUPE_MS;

            if (isDuplicatePageview) {
              deduplicatedPageview = true;
            } else {
              if (serverRecentPageviews.size >= MAX_DEDUPE_MAP_ENTRIES) {
                pruneTimestampMap(
                  serverRecentPageviews,
                  (ts) => nowMs - ts >= SERVER_PAGEVIEW_DEDUPE_MS
                );
              }
              serverRecentPageviews.set(pvKey, nowMs);
              await db
                .prepare(
                  `INSERT INTO analytics_pageviews (session_id, path, time_spent_seconds, max_scroll_depth, created_at)
                   VALUES (?, ?, ?, ?, datetime('now'))`
                )
                .bind(sessionId, p, t, s)
                .run();
            }
          }
        }

        // 3. Batched or Single Event Inserts (storing integer is_bot = 0, is_admin = 0, anime_id, anime_title)
        const normalizeEventFields = (evt: AnalyticsEventPayload) => {
          const rawEvtType = String(evt.eventType || evt.type || '').slice(0, 120);
          const rawTarget = evt.targetId || evt.target ? String(evt.targetId || evt.target) : '';
          const normTarget =
            rawEvtType.startsWith('clicked_') || rawEvtType === 'outbound_click'
              ? canonicalizeOutboundUrl(rawTarget).slice(0, 500)
              : rawTarget.slice(0, 500);
          const animeIdVal =
            evt.animeId ?? evt.anime_id ? String(evt.animeId ?? evt.anime_id).slice(0, 80) : null;
          const animeTitleVal =
            evt.animeTitle ?? evt.anime_title
              ? String(evt.animeTitle ?? evt.anime_title).slice(0, 200)
              : null;
          return {
            rawEvtType,
            normTarget: normTarget || null,
            animeIdVal,
            animeTitleVal,
          };
        };

        const insertSingleEvent = async (evt: AnalyticsEventPayload) => {
          const { rawEvtType, normTarget, animeIdVal, animeTitleVal } = normalizeEventFields(evt);
          try {
            await db
              .prepare(
                `INSERT INTO analytics_events (session_id, event_type, target_id, anime_id, anime_title, is_bot, is_admin, utm_source, created_at)
                 VALUES (?, ?, ?, ?, ?, 0, 0, ?, datetime('now'))`
              )
              .bind(
                sessionId,
                rawEvtType,
                normTarget,
                animeIdVal,
                animeTitleVal,
                rawUtmSource || null
              )
              .run();
            return;
          } catch {
            // Fall back to baseline 4-column insert if additive columns not yet migrated
          }

          await db
            .prepare(
              `INSERT INTO analytics_events (session_id, event_type, target_id, created_at)
               VALUES (?, ?, ?, datetime('now'))`
            )
            .bind(sessionId, rawEvtType, normTarget)
            .run();
        };

        if (Array.isArray(payload.events) && payload.events.length > 0) {
          const validEvents = payload.events
            .slice(0, 25)
            .filter((evt) => Boolean(evt && (evt.eventType || evt.type)));
          if (validEvents.length > 0 && typeof db.batch === 'function') {
            try {
              const stmts = validEvents.map((evt) => {
                const { rawEvtType, normTarget, animeIdVal, animeTitleVal } =
                  normalizeEventFields(evt);
                return db
                  .prepare(
                    `INSERT INTO analytics_events (session_id, event_type, target_id, anime_id, anime_title, is_bot, is_admin, utm_source, created_at)
                     VALUES (?, ?, ?, ?, ?, 0, 0, ?, datetime('now'))`
                  )
                  .bind(
                    sessionId,
                    rawEvtType,
                    normTarget,
                    animeIdVal,
                    animeTitleVal,
                    rawUtmSource || null
                  );
              });
              await db.batch(stmts);
            } catch {
              for (const evt of validEvents) {
                await insertSingleEvent(evt);
              }
            }
          } else {
            for (const evt of validEvents) {
              await insertSingleEvent(evt);
            }
          }
        } else if (payload.eventType || payload.event_type) {
          await insertSingleEvent({
            eventType: payload.eventType || payload.event_type,
            targetId: payload.targetId || payload.target_id,
            animeId: payload.animeId || payload.anime_id,
            animeTitle: payload.animeTitle || payload.anime_title,
          });
        }
      }

      return jsonResponse(
        {
          success: true,
          sessionId,
          ...(deduplicatedPageview ? { deduplicated: true } : {}),
          ...(sessionWriteSkipped ? { sessionWriteSkipped: true } : {}),
        },
        200,
        request,
        rateLimitHeaders
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'analytics-track');
    }
  }

  // ===========================================================================
  // 2. GET /api/analytics/dashboard
  //    (Admin only, 5-minute Cached, Zero SQL Joins / Subqueries, < 5,000 D1 rows)
  // ===========================================================================
  if (path === '/api/analytics/dashboard' && method === 'GET') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        {
          error:
            session.error ||
            (!session.userId
              ? 'Unauthorized: Valid Clerk Admin session required'
              : 'Forbidden: Admin access required'),
        },
        !session.userId ? 401 : 403,
        request
      );
    }

    try {
      const reqUrl = new URL(request.url);
      const rawRange = (reqUrl.searchParams.get('range') || '7d').trim().toLowerCase();
      const range = ['today', '24h', '7d', '30d', '90d'].includes(rawRange)
        ? rawRange
        : rawRange === 'all'
          ? '90d'
          : '7d';
      const rawExcludeBots =
        reqUrl.searchParams.get('excludeBots') ??
        reqUrl.searchParams.get('exclude_bots') ??
        '1';
      const excludeBots =
        rawExcludeBots !== '0' && rawExcludeBots.trim().toLowerCase() !== 'false';
      const forceRefresh =
        reqUrl.searchParams.get('force') === '1' ||
        reqUrl.searchParams.get('force') === 'true';

      const cacheKey = `dashboard:${range}:${excludeBots ? '1' : '0'}`;
      const cfCacheUrl = `https://edge-analytics-cache.anidub.internal/dashboard?range=${encodeURIComponent(range)}&excludeBots=${excludeBots ? '1' : '0'}`;

      if (!forceRefresh && env.DB) {
        const memHit = dashboardMemoryCache.get(cacheKey);
        if (memHit && Date.now() < memHit.expiresAt) {
          return jsonResponse(memHit.payload, 200, request, {
            'X-Analytics-Cache': 'HIT-MEM',
            'Cache-Control': 'private, max-age=300',
          });
        }
        const edgeHit = await tryReadCloudflareEdgeCache(cfCacheUrl);
        if (edgeHit) {
          dashboardMemoryCache.set(cacheKey, {
            expiresAt: Date.now() + ANALYTICS_EDGE_CACHE_TTL_MS,
            payload: edgeHit,
          });
          return jsonResponse(edgeHit, 200, request, {
            'X-Analytics-Cache': 'HIT-EDGE',
            'Cache-Control': 'private, max-age=300',
          });
        }
      }

      if (!env.DB) {
        return jsonResponse({
          success: true,
          data: {
            excludeBots,
            liveUsersCount: 0,
            totalSessions: 0,
            uniqueVisitors: 0,
            totalPageviews: 0,
            avgDurationSeconds: 0,
            avgScrollDepth: 0,
            bounceRatePercent: 0,
            trendSeries: buildTrendBuckets(range, new Map(), new Map()),
            trendingAnime: [],
            trafficSources: [],
            topPages: [],
            regions: [],
            cities: [],
            countries: [],
            devices: [],
            browsers: [],
            os: [],
            outboundClicks: [],
            recentEvents: [],
          },
        });
      }

      const cutoffTimestamp = resolveAnalyticsCutoffTimestamp(range);
      const isHourlyBucket = range === 'today' || range === '24h';

      // -----------------------------------------------------------------------
      // STRICT CAPPED SEPARATE TABLE QUERIES (Zero SQL JOINs, Zero Subqueries)
      // 1. analytics_sessions:  WHERE started_at >= ? ORDER BY started_at DESC LIMIT 1000
      // 2. analytics_pageviews: WHERE created_at >= ? ORDER BY created_at DESC LIMIT 2000
      // 3. analytics_events:    WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1000
      // 4. anime (5m cached):   SELECT minimal columns LIMIT 500
      // 5. content_demand_events (5m cached): WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1000
      // -----------------------------------------------------------------------
      const fetchCappedSessions = async () => {
        const sqlWithFlags = excludeBots
          ? `SELECT session_id, clerk_user_id, clerk_user_id AS user_id, ip_hash, country, city, os, browser, device_type, referrer, started_at, last_active_at, region, is_bot, is_admin, referrer_source, utm_source
             FROM analytics_sessions
             WHERE started_at >= ?
               AND COALESCE(is_bot, 0) = 0
               AND COALESCE(is_admin, 0) = 0
             ORDER BY started_at DESC
             LIMIT 1000`
          : `SELECT session_id, clerk_user_id, clerk_user_id AS user_id, ip_hash, country, city, os, browser, device_type, referrer, started_at, last_active_at, region, is_bot, is_admin, referrer_source, utm_source
             FROM analytics_sessions
             WHERE started_at >= ?
             ORDER BY started_at DESC
             LIMIT 1000`;
        try {
          return await env.DB!.prepare(sqlWithFlags)
            .bind(cutoffTimestamp)
            .all<Record<string, any>>();
        } catch (err) {
          if (!isMissingColumnError(err)) throw err;
          return await env.DB!.prepare(
            `SELECT session_id, clerk_user_id, clerk_user_id AS user_id, ip_hash, country, region, city, device_type, browser, os, referrer, started_at, last_active_at
             FROM analytics_sessions
             WHERE started_at >= ?
             ORDER BY started_at DESC
             LIMIT 1000`
          )
            .bind(cutoffTimestamp)
            .all<Record<string, any>>();
        }
      };

      const fetchCappedPageviews = async () => {
        return await env.DB!.prepare(
          `SELECT id, session_id, path, time_spent_seconds, max_scroll_depth, created_at
           FROM analytics_pageviews
           WHERE created_at >= ?
           ORDER BY created_at DESC
           LIMIT 2000`
        )
          .bind(cutoffTimestamp)
          .all<Record<string, any>>();
      };

      const fetchCappedEvents = async () => {
        const sqlWithFlags = excludeBots
          ? `SELECT id, session_id, event_type, target_id, created_at, anime_id, anime_title, is_bot, is_admin, utm_source
             FROM analytics_events
             WHERE created_at >= ?
               AND COALESCE(is_bot, 0) = 0
               AND COALESCE(is_admin, 0) = 0
             ORDER BY created_at DESC
             LIMIT 1000`
          : `SELECT id, session_id, event_type, target_id, created_at, anime_id, anime_title, is_bot, is_admin, utm_source
             FROM analytics_events
             WHERE created_at >= ?
             ORDER BY created_at DESC
             LIMIT 1000`;
        try {
          return await env.DB!.prepare(sqlWithFlags)
            .bind(cutoffTimestamp)
            .all<Record<string, any>>();
        } catch (err) {
          if (!isMissingColumnError(err)) throw err;
          return await env.DB!.prepare(
            `SELECT id, session_id, event_type, target_id, created_at
             FROM analytics_events
             WHERE created_at >= ?
             ORDER BY created_at DESC
             LIMIT 1000`
          )
            .bind(cutoffTimestamp)
            .all<Record<string, any>>();
        }
      };

      const [sessionsRawRes, pageviewsRawRes, eventsRawRes, catalogLookup, demandEventsRes] =
        await Promise.all([
          fetchCappedSessions().catch(() => ({ results: [] })),
          fetchCappedPageviews().catch(() => ({ results: [] })),
          fetchCappedEvents().catch(() => ({ results: [] })),
          getLightweightCatalogLookup(env.DB, forceRefresh),
          getCappedDemandEvents(env.DB, cutoffTimestamp, forceRefresh).catch(() => ({
            tableReady: false,
            rows: [] as CappedDemandEventRow[],
          })),
        ]);

      // -----------------------------------------------------------------------
      // WORKER IN-MEMORY AGGREGATION (Zero extra SQL queries)
      // -----------------------------------------------------------------------
      const rawSessionRows = sessionsRawRes?.results || [];
      const botOrAdminSessionIds = new Set<string>();
      const sessionById = new Map<string, Record<string, any>>();
      const sessionRows: Array<Record<string, any>> = [];

      for (const s of rawSessionRows) {
        const sid = String(s.session_id || '').trim();
        const isBotOrAdmin =
          Number(s.is_bot) === 1 ||
          Number(s.is_admin) === 1 ||
          isAnalyticsBotUserAgent(s.browser) ||
          isAnalyticsBotUserAgent(s.os);
        if (sid) {
          sessionById.set(sid, s);
          if (isBotOrAdmin) botOrAdminSessionIds.add(sid);
        }
        if (excludeBots && isBotOrAdmin) continue;
        sessionRows.push(s);
      }

      const totalSessions = sessionRows.length;
      const liveCutoffTimestamp = formatSqliteUtcTimestamp(Date.now() - 3 * 60_000);
      const liveVisitorKeys = new Set<string>();

      const uniqueVisitorsMap = new Map<
        string,
        {
          device: string;
          browser: string;
          os: string;
          trafficSource: TrafficSourceChannel;
        }
      >();

      const visitorBucketsMap = new Map<string, Set<string>>();
      const regionCountMap = new Map<string, { region: string; country: string; count: number }>();
      const cityCountMap = new Map<string, { city: string; country: string; count: number }>();
      const countryCountMap = new Map<string, { country: string; count: number }>();
      const trafficSourceSessionMap = new Map<TrafficSourceChannel, number>();

      for (const s of sessionRows) {
        const clerkId = String(s.clerk_user_id || '').trim();
        const ipHash = String(s.ip_hash || '').trim();
        const sid = String(s.session_id || '').trim();
        const visitorKey = clerkId || ipHash || sid;

        const lastActiveStr = String(s.last_active_at || s.started_at || '')
          .trim()
          .replace('T', ' ');
        if (visitorKey && lastActiveStr >= liveCutoffTimestamp) {
          liveVisitorKeys.add(visitorKey);
        }

        const rawRef = String(s.referrer || 'direct').trim() || 'direct';
        const utmFromRow = s.utm_source ? String(s.utm_source).trim() : null;
        const utmFromRef = utmFromRow || (rawRef.startsWith('utm:') ? rawRef.slice(4) : null);
        const channel = categorizeTrafficSource(rawRef, utmFromRef);

        const bucketKey = extractBucketFromTimestamp(s.started_at || s.last_active_at, isHourlyBucket);
        if (bucketKey && visitorKey) {
          let bSet = visitorBucketsMap.get(bucketKey);
          if (!bSet) {
            bSet = new Set<string>();
            visitorBucketsMap.set(bucketKey, bSet);
          }
          bSet.add(visitorKey);
        }

        if (visitorKey && !uniqueVisitorsMap.has(visitorKey)) {
          uniqueVisitorsMap.set(visitorKey, {
            device: String(s.device_type || 'desktop').trim().toLowerCase() || 'desktop',
            browser: String(s.browser || 'Unknown').trim() || 'Unknown',
            os: String(s.os || 'Unknown').trim() || 'Unknown',
            trafficSource: channel,
          });
          trafficSourceSessionMap.set(channel, (trafficSourceSessionMap.get(channel) || 0) + 1);
        }

        // Sanitize Geography so Indian states are never paired with non-IN country codes
        const sanitizedGeo = sanitizeGeoRegion(s.region, s.country, s.city);
        const regionKey = `${sanitizedGeo.country}::${sanitizedGeo.region}`;
        const existingReg = regionCountMap.get(regionKey) || {
          region: sanitizedGeo.region,
          country: sanitizedGeo.country,
          count: 0,
        };
        existingReg.count += 1;
        regionCountMap.set(regionKey, existingReg);

        const cityKey = `${sanitizedGeo.country}::${sanitizedGeo.city}`;
        const existingCity = cityCountMap.get(cityKey) || {
          city: sanitizedGeo.city,
          country: sanitizedGeo.country,
          count: 0,
        };
        existingCity.count += 1;
        cityCountMap.set(cityKey, existingCity);

        const existingCountry = countryCountMap.get(sanitizedGeo.country) || {
          country: sanitizedGeo.country,
          count: 0,
        };
        existingCountry.count += 1;
        countryCountMap.set(sanitizedGeo.country, existingCountry);
      }

      const uniqueVisitors = uniqueVisitorsMap.size;
      const liveUsersCount = liveVisitorKeys.size;

      // Aggregate Pageviews in JS memory: KPIs, Bounce Rate, Trend Pageviews, Top 10 Pages, Anime Views
      const rawPageviewRows = pageviewsRawRes?.results || [];
      const pageviewRows: Array<Record<string, any>> = [];
      const pvCountBySession = new Map<string, number>();
      const pvCountByBucket = new Map<string, number>();
      const topPagesStatsMap = new Map<
        string,
        { path: string; views: number; totalTime: number; totalScroll: number }
      >();
      const animeSlugViewsMap = new Map<string, number>();

      let totalDurationSum = 0;
      let totalScrollSum = 0;

      for (const pv of rawPageviewRows) {
        const pvPath = String(pv.path || '/').trim() || '/';
        const sid = String(pv.session_id || '').trim();
        if (excludeBots && (isAdminAnalyticsPath(pvPath) || (sid && botOrAdminSessionIds.has(sid)))) {
          continue;
        }
        pageviewRows.push(pv);

        const timeSpent = Math.max(0, Number(pv.time_spent_seconds) || 0);
        const scrollDepth = Math.min(100, Math.max(0, Number(pv.max_scroll_depth) || 0));
        totalDurationSum += timeSpent;
        totalScrollSum += scrollDepth;

        if (sid) {
          pvCountBySession.set(sid, (pvCountBySession.get(sid) || 0) + 1);
        }

        const bKey = extractBucketFromTimestamp(pv.created_at, isHourlyBucket);
        if (bKey) {
          pvCountByBucket.set(bKey, (pvCountByBucket.get(bKey) || 0) + 1);
        }

        let pageStat = topPagesStatsMap.get(pvPath);
        if (!pageStat) {
          pageStat = { path: pvPath, views: 0, totalTime: 0, totalScroll: 0 };
          topPagesStatsMap.set(pvPath, pageStat);
        }
        pageStat.views += 1;
        pageStat.totalTime += timeSpent;
        pageStat.totalScroll += scrollDepth;

        if (pvPath.toLowerCase().startsWith('/anime/')) {
          const slugPart = pvPath
            .replace(/^\/anime\//i, '')
            .split('?')[0]
            .split('#')[0]
            .split('/')[0]
            .trim()
            .toLowerCase();
          if (slugPart) {
            animeSlugViewsMap.set(slugPart, (animeSlugViewsMap.get(slugPart) || 0) + 1);
          }
        }
      }

      const totalPageviews = pageviewRows.length;
      const avgDurationSeconds =
        totalPageviews > 0 ? Math.round(totalDurationSum / totalPageviews) : 0;
      const avgScrollDepth =
        totalPageviews > 0 ? Math.round(totalScrollSum / totalPageviews) : 0;

      let singlePageSessions = 0;
      for (const count of pvCountBySession.values()) {
        if (count === 1) singlePageSessions += 1;
      }
      const bounceRatePercent =
        totalSessions > 0
          ? Math.min(100, Math.round((singlePageSessions / totalSessions) * 100))
          : 0;

      const topPages = Array.from(topPagesStatsMap.values())
        .sort((a, b) => b.views - a.views)
        .slice(0, 10)
        .map((p) => ({
          path: p.path,
          title: derivePageTitleFromPath(p.path, catalogLookup),
          views: p.views,
          avgTime: p.views > 0 ? Math.round(p.totalTime / p.views) : 0,
          avgScroll: p.views > 0 ? Math.round(p.totalScroll / p.views) : 0,
        }));

      const visitorCountByBucket = new Map<string, number>();
      for (const [bKey, bSet] of visitorBucketsMap.entries()) {
        visitorCountByBucket.set(bKey, bSet.size);
      }

      const deviceCounts = new Map<string, number>();
      const browserCounts = new Map<string, number>();
      const osCounts = new Map<string, number>();

      for (const v of uniqueVisitorsMap.values()) {
        deviceCounts.set(v.device, (deviceCounts.get(v.device) || 0) + 1);
        browserCounts.set(v.browser, (browserCounts.get(v.browser) || 0) + 1);
        osCounts.set(v.os, (osCounts.get(v.os) || 0) + 1);
      }

      const devices = Array.from(deviceCounts.entries())
        .map(([device, count]) => ({ device, count }))
        .sort((a, b) => b.count - a.count);

      const browsers = Array.from(browserCounts.entries())
        .map(([browser, count]) => ({ browser, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      const os = Array.from(osCounts.entries())
        .map(([osName, count]) => ({ os: osName, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);

      const regions = Array.from(regionCountMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);

      const cities = Array.from(cityCountMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);

      const countries = Array.from(countryCountMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 15);

      const allChannels: TrafficSourceChannel[] = [
        'Direct',
        'Google Search',
        'Telegram',
        'YouTube',
        'Instagram',
        'Other',
      ];
      const trafficSources = allChannels
        .map((source) => {
          const count = trafficSourceSessionMap.get(source) || 0;
          const sharePercent =
            uniqueVisitors > 0 ? Math.round((count / uniqueVisitors) * 1000) / 10 : 0;
          return { source, count, sharePercent };
        })
        .filter((item) => item.count > 0 || item.source === 'Direct' || item.source === 'Google Search')
        .sort((a, b) => b.count - a.count);

      // In-memory Map lookups from getLightweightCatalogLookup
      const {
        byId: animeById,
        bySlug: animeBySlug,
        byLowerTitle: animeByLowerTitle,
        byCanonicalWatchUrl: urlToAnimeTitle,
      } = catalogLookup;

      const resolveAnimeForUrl = (
        canonicalUrl: string
      ): { animeId: string | null; animeTitle: string | null } => {
        if (!canonicalUrl) return { animeId: null, animeTitle: null };
        const directMatch = urlToAnimeTitle.get(canonicalUrl);
        if (directMatch) {
          return { animeId: directMatch.animeId, animeTitle: directMatch.title };
        }
        const inferred = inferAnimeTitleFromOutboundUrl(canonicalUrl);
        if (inferred) {
          const lowerInf = inferred.toLowerCase();
          const exact = animeByLowerTitle.get(lowerInf);
          if (exact) {
            return { animeId: String(exact.id), animeTitle: String(exact.title) };
          }
          const slugMatch = animeBySlug.get(lowerInf.replace(/\s+/g, '-'));
          if (slugMatch) {
            return { animeId: String(slugMatch.id), animeTitle: String(slugMatch.title) };
          }
          return { animeId: null, animeTitle: inferred };
        }
        return { animeId: null, animeTitle: null };
      };

      // Filter events in JS memory and aggregate Outbound OTT URLs + Recent Events (zero SQL JOINs)
      const rawEventRows = eventsRawRes?.results || [];
      const filteredEvents: Array<Record<string, any>> = [];
      const mergedOutboundMap = new Map<
        string,
        { url: string; provider: string; clicks: number; animeTitle: string | null }
      >();

      for (const evt of rawEventRows) {
        const sid = String(evt.session_id || '').trim();
        const isBotOrAdminEvt =
          Number(evt.is_bot) === 1 ||
          Number(evt.is_admin) === 1 ||
          (sid && botOrAdminSessionIds.has(sid));
        if (excludeBots && isBotOrAdminEvt) continue;
        filteredEvents.push(evt);

        const evtType = String(evt.event_type || '').trim();
        if (evtType.startsWith('clicked_') || evtType === 'outbound_click') {
          const rawUrl = String(evt.target_id || '').trim();
          if (!rawUrl) continue;
          const canonicalUrl = canonicalizeOutboundUrl(rawUrl);
          if (!canonicalUrl) continue;
          const canonicalProvider = normalizeCanonicalOttPlatform(evtType, canonicalUrl);
          const resolved = resolveAnimeForUrl(canonicalUrl);
          const animeTitle =
            (evt.anime_title ? String(evt.anime_title).trim() : null) ||
            resolved.animeTitle ||
            null;

          const existing = mergedOutboundMap.get(canonicalUrl);
          if (existing) {
            existing.clicks += 1;
            if (!existing.animeTitle && animeTitle) {
              existing.animeTitle = animeTitle;
            }
          } else {
            mergedOutboundMap.set(canonicalUrl, {
              url: canonicalUrl,
              provider: canonicalProvider,
              clicks: 1,
              animeTitle,
            });
          }
        }
      }

      const outboundClicks = Array.from(mergedOutboundMap.values())
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 25);

      // Compute Top 10 Trending Anime in JS memory from pageview slugs + capped demand events
      const trendingStatsByAnimeId = new Map<
        string,
        {
          animeId: number;
          title: string;
          slug: string;
          posterUrl: string | null;
          views: number;
          ottClicks: number;
          watchlistAdds: number;
        }
      >();

      const getOrInitTrendingEntry = (animeRow: LightweightCatalogAnime) => {
        const idStr = String(animeRow.id);
        let entry = trendingStatsByAnimeId.get(idStr);
        if (!entry) {
          entry = {
            animeId: Number(animeRow.id),
            title: String(animeRow.title || ''),
            slug: String(animeRow.slug || ''),
            posterUrl: animeRow.cover_image ? String(animeRow.cover_image) : null,
            views: 0,
            ottClicks: 0,
            watchlistAdds: 0,
          };
          trendingStatsByAnimeId.set(idStr, entry);
        }
        return entry;
      };

      for (const [slugPart, viewCount] of animeSlugViewsMap.entries()) {
        const matchedAnime = animeBySlug.get(slugPart) || animeById.get(slugPart);
        if (matchedAnime) {
          const entry = getOrInitTrendingEntry(matchedAnime);
          entry.views += viewCount;
        }
      }

      const demandDetailViewsByAnime = new Map<string, number>();
      for (const d of demandEventsRes.rows) {
        const rawAnimeId = String(d.anime_id ?? '').trim();
        if (!rawAnimeId) continue;
        const matchedAnime = animeById.get(rawAnimeId) || animeBySlug.get(rawAnimeId.toLowerCase());
        if (!matchedAnime) continue;
        const entry = getOrInitTrendingEntry(matchedAnime);
        const keyStr = String(matchedAnime.id);
        if (d.event_type === 'anime_detail_view') {
          demandDetailViewsByAnime.set(keyStr, (demandDetailViewsByAnime.get(keyStr) || 0) + 1);
        } else if (d.event_type === 'ott_click') {
          entry.ottClicks += 1;
        } else if (d.event_type === 'watchlist_add') {
          entry.watchlistAdds += 1;
        }
      }

      for (const [idStr, detailViews] of demandDetailViewsByAnime.entries()) {
        const entry = trendingStatsByAnimeId.get(idStr);
        if (entry && detailViews > entry.views) {
          entry.views = detailViews;
        }
      }

      const trendingAnime = Array.from(trendingStatsByAnimeId.values())
        .filter((item) => item.views > 0 || item.ottClicks > 0 || item.watchlistAdds > 0)
        .sort(
          (a, b) =>
            b.views + b.ottClicks * 2 + b.watchlistAdds * 2 -
            (a.views + a.ottClicks * 2 + a.watchlistAdds * 2)
        )
        .slice(0, 10);

      // Enrich Recent Events for Live Action Feed in JS memory using sessionById Map (LIMIT 25)
      const recentEvents = filteredEvents.slice(0, 25).map((evt) => {
        const sid = String(evt.session_id || '').trim();
        const sess = sid ? sessionById.get(sid) : undefined;
        const sanitizedGeo = sanitizeGeoRegion(
          sess?.region ?? evt.region,
          sess?.country ?? evt.country,
          sess?.city ?? evt.city
        );
        const badge = formatAnalyticsEventBadge(evt.event_type, evt.target_id);
        const canonicalTarget =
          String(evt.event_type || '').startsWith('clicked_') || evt.event_type === 'outbound_click'
            ? canonicalizeOutboundUrl(evt.target_id)
            : String(evt.target_id || '');
        const resolved = resolveAnimeForUrl(canonicalTarget);
        const byAnimeId = evt.anime_id ? animeById.get(String(evt.anime_id).trim()) : undefined;
        const animeTitle =
          (evt.anime_title ? String(evt.anime_title).trim() : null) ||
          (byAnimeId ? byAnimeId.title : null) ||
          resolved.animeTitle ||
          null;

        return {
          ...evt,
          target_id: canonicalTarget || evt.target_id,
          region: sanitizedGeo.region,
          city: sanitizedGeo.city,
          country: sanitizedGeo.country,
          badgeLabel: badge.label,
          badgeCategory: badge.category,
          animeTitle,
          relativeTime: formatRelativeTimeAgo(evt.created_at),
        };
      });

      const trendSeries = buildTrendBuckets(
        range,
        visitorCountByBucket,
        pvCountByBucket
      );

      const responsePayload = {
        success: true,
        data: {
          excludeBots,
          liveUsersCount,
          totalSessions,
          uniqueVisitors,
          totalPageviews,
          avgDurationSeconds,
          avgScrollDepth,
          bounceRatePercent,
          trendSeries,
          trendingAnime,
          trafficSources,
          topPages,
          regions,
          cities,
          countries,
          devices,
          browsers,
          os,
          outboundClicks,
          recentEvents,
        },
      };

      dashboardMemoryCache.set(cacheKey, {
        expiresAt: Date.now() + ANALYTICS_EDGE_CACHE_TTL_MS,
        payload: responsePayload,
      });
      await tryWriteCloudflareEdgeCache(cfCacheUrl, responsePayload);

      return jsonResponse(responsePayload, 200, request, {
        'X-Analytics-Cache': forceRefresh ? 'BYPASS' : 'MISS',
        'Cache-Control': 'private, max-age=300',
      });
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'analytics-dashboard');
    }
  }

  return null;
}
