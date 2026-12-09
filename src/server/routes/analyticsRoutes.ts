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
import { getErrorMessage, isMissingColumnError, type RouteContext } from './shared';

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

export const SERVER_PAGEVIEW_DEDUPE_MS = 10_000;
export const SERVER_SESSION_UPSERT_THROTTLE_MS = 180_000; // 3 minutes
export const ANALYTICS_EDGE_CACHE_TTL_MS = 45_000; // 45 seconds
const MAX_DEDUPE_MAP_ENTRIES = 5_000;

const serverRecentPageviews = new Map<string, number>();
const serverSessionLastUpsert = new Map<string, { ts: number; hasClerkUser: boolean }>();

// In-memory 45-second TTL caches to prevent D1 overload
const dashboardMemoryCache = new Map<string, { expiresAt: number; payload: Record<string, any> }>();
const demandMemoryCache = new Map<string, { expiresAt: number; payload: Record<string, any> }>();
let cachedCatalogLookup: { dbRef: any; expiresAt: number; lookup: LightweightCatalogLookup } | null = null;

export function clearAnalyticsDedupeStateForTests(): void {
  serverRecentPageviews.clear();
  serverSessionLastUpsert.clear();
  dashboardMemoryCache.clear();
  demandMemoryCache.clear();
  cachedCatalogLookup = null;
}

export function invalidateAnalyticsEdgeCache(): void {
  dashboardMemoryCache.clear();
  demandMemoryCache.clear();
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
 * `SELECT id, slug, title, cover_image, languages, platform, watch_url FROM anime`
 * (never selecting synopsis, mixed_entries, or large blobs) and builds in-memory Map lookups.
 * Cached in Worker memory for 45 seconds per DB instance.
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
           WHERE COALESCE(LOWER(TRIM(status)), '') NOT IN ('pending', 'rejected')`
        )
        .all();
      rawRows = res?.results || [];
    } catch {
      try {
        const fallback = await db
          .prepare(`SELECT id, slug, title, cover_image, languages, platform, watch_url FROM anime`)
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

function buildTrendBuckets(
  range: string,
  visitorMap: Map<string, number>,
  pvRows: Array<{ bucket: string; pageviews: number }>
): Array<{
  bucket: string;
  label: string;
  uniqueVisitors: number;
  pageviews: number;
}> {
  const pvMap = new Map<string, number>();
  for (const r of pvRows) {
    if (r.bucket) pvMap.set(String(r.bucket), Number(r.pageviews) || 0);
  }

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
    range === '7d' ? 7 : range === '90d' ? 90 : range === '30d' ? 30 : 14;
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

async function tryReadCloudflareEdgeCache(cacheUrlKey: string): Promise<Record<string, any> | null> {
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

async function tryWriteCloudflareEdgeCache(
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
        'Cache-Control': 'public, max-age=45',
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
  // 1. POST /api/track (First-Party Edge Analytics Ingest)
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
        kv: env.RATE_LIMIT_KV ?? null,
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
                `INSERT INTO analytics_sessions (session_id, clerk_user_id, ip_hash, country, region, city, os, browser, device_type, referrer, is_bot, is_admin, started_at, last_active_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, datetime('now'), datetime('now'))
                 ON CONFLICT(session_id) DO UPDATE SET
                   last_active_at = datetime('now'),
                   is_bot = 0,
                   is_admin = 0,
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

        // 2. Pageview Insert (skipping /admin* paths)
        const payloadType = payload.type;
        const isPageviewPayload =
          payloadType === 'pageview' ||
          payloadType === 'pageview_update' ||
          (!payloadType && Boolean(payload.path || payload.pageview));

        if (isPageviewPayload && (payload.path || payload.pageview)) {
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
              payloadType !== 'pageview_update' &&
              prevPvTs !== undefined &&
              nowMs - prevPvTs < SERVER_PAGEVIEW_DEDUPE_MS;

            if (isDuplicatePageview) {
              deduplicatedPageview = true;
            } else {
              if (payloadType !== 'pageview_update') {
                if (serverRecentPageviews.size >= MAX_DEDUPE_MAP_ENTRIES) {
                  pruneTimestampMap(
                    serverRecentPageviews,
                    (ts) => nowMs - ts >= SERVER_PAGEVIEW_DEDUPE_MS
                  );
                }
                serverRecentPageviews.set(pvKey, nowMs);
              }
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
        const insertSingleEvent = async (evt: AnalyticsEventPayload) => {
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

          try {
            await db
              .prepare(
                `INSERT INTO analytics_events (session_id, event_type, target_id, anime_id, anime_title, is_bot, is_admin, created_at)
                 VALUES (?, ?, ?, ?, ?, 0, 0, datetime('now'))`
              )
              .bind(sessionId, rawEvtType, normTarget || null, animeIdVal, animeTitleVal)
              .run();
            return;
          } catch {
            // Fall back to baseline 3-column insert if additive columns not yet migrated
          }

          await db
            .prepare(
              `INSERT INTO analytics_events (session_id, event_type, target_id, created_at)
               VALUES (?, ?, ?, datetime('now'))`
            )
            .bind(sessionId, rawEvtType, normTarget || null)
            .run();
        };

        if (Array.isArray(payload.events) && payload.events.length > 0) {
          const validEvents = payload.events
            .slice(0, 25)
            .filter((evt) => Boolean(evt && (evt.eventType || evt.type)));
          for (const evt of validEvents) {
            await insertSingleEvent(evt);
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
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500);
    }
  }

  // ===========================================================================
  // 2. GET /api/analytics/dashboard (Admin only, 45s Cached & D1-Consolidated)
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
      const range = (reqUrl.searchParams.get('range') || 'all').trim().toLowerCase();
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
            'Cache-Control': 'private, max-age=45',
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
            'Cache-Control': 'private, max-age=45',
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
            trendSeries: buildTrendBuckets(range, new Map(), []),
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

      let pvTimeFilter = '1=1';
      let sessionTimeFilter = '1=1';
      let eventTimeFilter = '1=1';

      if (range === 'today') {
        pvTimeFilter = "ap.created_at >= datetime('now', 'start of day')";
        sessionTimeFilter = "s.started_at >= datetime('now', 'start of day')";
        eventTimeFilter = "e.created_at >= datetime('now', 'start of day')";
      } else if (range === '24h') {
        pvTimeFilter = "ap.created_at >= datetime('now', '-24 hours')";
        sessionTimeFilter = "s.started_at >= datetime('now', '-24 hours')";
        eventTimeFilter = "e.created_at >= datetime('now', '-24 hours')";
      } else if (range === '7d') {
        pvTimeFilter = "ap.created_at >= datetime('now', '-7 days')";
        sessionTimeFilter = "s.started_at >= datetime('now', '-7 days')";
        eventTimeFilter = "e.created_at >= datetime('now', '-7 days')";
      } else if (range === '30d') {
        pvTimeFilter = "ap.created_at >= datetime('now', '-30 days')";
        sessionTimeFilter = "s.started_at >= datetime('now', '-30 days')";
        eventTimeFilter = "e.created_at >= datetime('now', '-30 days')";
      } else if (range === '90d') {
        pvTimeFilter = "ap.created_at >= datetime('now', '-90 days')";
        sessionTimeFilter = "s.started_at >= datetime('now', '-90 days')";
        eventTimeFilter = "e.created_at >= datetime('now', '-90 days')";
      }

      // Fast indexed integer filters (no correlated EXISTS/NOT EXISTS or 15x LIKE chains)
      const botSessionFlagFilter = excludeBots
        ? 'AND COALESCE(s.is_bot, 0) = 0 AND COALESCE(s.is_admin, 0) = 0'
        : '';
      const adminPathFilter = excludeBots ? "AND ap.path NOT LIKE '/admin%'" : '';
      const botEventFlagFilter = excludeBots
        ? 'AND COALESCE(e.is_bot, 0) = 0 AND COALESCE(e.is_admin, 0) = 0'
        : '';

      const trendBucketExprSession =
        range === 'today' || range === '24h'
          ? "strftime('%Y-%m-%d %H:00', s.started_at)"
          : "strftime('%Y-%m-%d', s.started_at)";
      const trendBucketExprPv =
        range === 'today' || range === '24h'
          ? "strftime('%Y-%m-%d %H:00', ap.created_at)"
          : "strftime('%Y-%m-%d', ap.created_at)";

      // -----------------------------------------------------------------------
      // BATCH 1: Core KPIs + Sessions (with Trend Bucket) + Top Pages + PV Trend
      // (Max 4 fast indexed queries)
      // -----------------------------------------------------------------------
      const runCoreKpiQuery = async () => {
        const sqlWithFlags = `
          SELECT
            COUNT(*) AS totalPageviews,
            ROUND(AVG(ap.time_spent_seconds)) AS avgDuration,
            ROUND(AVG(ap.max_scroll_depth)) AS avgScroll,
            (SELECT COUNT(*) FROM (
               SELECT ap2.session_id FROM analytics_pageviews ap2
               WHERE ${pvTimeFilter.replace(/ap\./g, 'ap2.')} ${adminPathFilter.replace(/ap\./g, 'ap2.')}
               GROUP BY ap2.session_id HAVING COUNT(*) = 1
             )) AS singlePageSessions,
            (SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id))
             FROM analytics_sessions s
             WHERE s.last_active_at >= datetime('now', '-3 minutes') ${botSessionFlagFilter}) AS liveUsersCount
          FROM analytics_pageviews ap
          WHERE ${pvTimeFilter} ${adminPathFilter}`;
        try {
          return await env.DB!.prepare(sqlWithFlags).first<Record<string, any>>();
        } catch (err) {
          if (!isMissingColumnError(err)) throw err;
          const sqlFallback = `
            SELECT
              COUNT(*) AS totalPageviews,
              ROUND(AVG(ap.time_spent_seconds)) AS avgDuration,
              ROUND(AVG(ap.max_scroll_depth)) AS avgScroll,
              (SELECT COUNT(*) FROM (
                 SELECT ap2.session_id FROM analytics_pageviews ap2
                 WHERE ${pvTimeFilter.replace(/ap\./g, 'ap2.')} ${adminPathFilter.replace(/ap\./g, 'ap2.')}
                 GROUP BY ap2.session_id HAVING COUNT(*) = 1
               )) AS singlePageSessions,
              (SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id))
               FROM analytics_sessions s
               WHERE s.last_active_at >= datetime('now', '-3 minutes')) AS liveUsersCount
            FROM analytics_pageviews ap
            WHERE ${pvTimeFilter} ${adminPathFilter}`;
          return await env.DB!.prepare(sqlFallback).first<Record<string, any>>();
        }
      };

      const runSessionsQuery = async () => {
        const sqlWithFlags = `
          SELECT
            s.session_id,
            ${trendBucketExprSession} as bucket,
            COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id) as visitor_key,
            COALESCE(NULLIF(TRIM(s.country), ''), 'Unknown') as country,
            COALESCE(NULLIF(TRIM(s.region), ''), 'Unknown') as region,
            COALESCE(NULLIF(TRIM(s.city), ''), 'Unknown') as city,
            COALESCE(NULLIF(LOWER(TRIM(s.device_type)), ''), 'desktop') as device_type,
            COALESCE(NULLIF(TRIM(s.browser), ''), 'Unknown') as browser,
            COALESCE(NULLIF(TRIM(s.os), ''), 'Unknown') as os,
            COALESCE(NULLIF(TRIM(s.referrer), ''), 'direct') as referrer
          FROM analytics_sessions s
          WHERE ${sessionTimeFilter}
            ${botSessionFlagFilter}
          ORDER BY s.last_active_at DESC
          LIMIT 2500`;
        try {
          return await env.DB!.prepare(sqlWithFlags).all<Record<string, any>>();
        } catch (err) {
          if (!isMissingColumnError(err)) throw err;
          const sqlFallback = `
            SELECT
              s.session_id,
              ${trendBucketExprSession} as bucket,
              COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id) as visitor_key,
              COALESCE(NULLIF(TRIM(s.country), ''), 'Unknown') as country,
              COALESCE(NULLIF(TRIM(s.region), ''), 'Unknown') as region,
              COALESCE(NULLIF(TRIM(s.city), ''), 'Unknown') as city,
              COALESCE(NULLIF(LOWER(TRIM(s.device_type)), ''), 'desktop') as device_type,
              COALESCE(NULLIF(TRIM(s.browser), ''), 'Unknown') as browser,
              COALESCE(NULLIF(TRIM(s.os), ''), 'Unknown') as os,
              COALESCE(NULLIF(TRIM(s.referrer), ''), 'direct') as referrer
            FROM analytics_sessions s
            WHERE ${sessionTimeFilter}
            ORDER BY s.last_active_at DESC
            LIMIT 2500`;
          return await env.DB!.prepare(sqlFallback).all<Record<string, any>>();
        }
      };

      const [coreKpiRes, sessionsRawRes, topPagesRes, trendPvRes] = await Promise.all([
        runCoreKpiQuery().catch(() => null),
        runSessionsQuery().catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT ap.path,
                  COUNT(*) as views,
                  ROUND(AVG(ap.time_spent_seconds)) as avgTime,
                  ROUND(AVG(ap.max_scroll_depth)) as avgScroll
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             ${adminPathFilter}
           GROUP BY ap.path
           ORDER BY views DESC
           LIMIT 10`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT ${trendBucketExprPv} as bucket,
                  COUNT(*) as pageviews
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             ${adminPathFilter}
           GROUP BY bucket
           ORDER BY bucket ASC
           LIMIT 95`
        )
          .all<{ bucket: string; pageviews: number }>()
          .catch(() => ({ results: [] })),
      ]);

      // -----------------------------------------------------------------------
      // BATCH 2: Secondary Card Queries (strictly bounded LIMITs + graceful fallbacks)
      // + Single Ultra-Lightweight Cached Catalog Lookup
      // -----------------------------------------------------------------------
      const runOutboundQuery = async () => {
        try {
          return await env.DB!.prepare(
            `SELECT e.target_id as url,
                    e.event_type as provider,
                    MAX(e.anime_title) as anime_title,
                    COUNT(*) as clicks
             FROM analytics_events e
             WHERE ${eventTimeFilter}
               AND (e.event_type LIKE 'clicked_%' OR e.event_type = 'outbound_click')
               ${botEventFlagFilter}
             GROUP BY e.target_id, e.event_type
             ORDER BY clicks DESC
             LIMIT 25`
          ).all<Record<string, any>>();
        } catch {
          return await env.DB!.prepare(
            `SELECT e.target_id as url,
                    e.event_type as provider,
                    COUNT(*) as clicks
             FROM analytics_events e
             WHERE ${eventTimeFilter}
               AND (e.event_type LIKE 'clicked_%' OR e.event_type = 'outbound_click')
             GROUP BY e.target_id, e.event_type
             ORDER BY clicks DESC
             LIMIT 25`
          )
            .all<Record<string, any>>()
            .catch(() => ({ results: [] }));
        }
      };

      const runRecentEventsQuery = async () => {
        try {
          return await env.DB!.prepare(
            `SELECT e.id,
                    e.session_id,
                    e.event_type,
                    e.target_id,
                    e.anime_id,
                    e.anime_title,
                    e.created_at,
                    COALESCE(NULLIF(TRIM(s.region), ''), 'Unknown') as region,
                    COALESCE(NULLIF(TRIM(s.city), ''), 'Unknown') as city,
                    COALESCE(NULLIF(TRIM(s.country), ''), 'Unknown') as country
             FROM analytics_events e
             LEFT JOIN analytics_sessions s ON e.session_id = s.session_id
             WHERE ${eventTimeFilter}
               ${botEventFlagFilter}
             ORDER BY e.id DESC
             LIMIT 25`
          ).all<Record<string, any>>();
        } catch {
          return await env.DB!.prepare(
            `SELECT e.id,
                    e.session_id,
                    e.event_type,
                    e.target_id,
                    e.created_at,
                    COALESCE(NULLIF(TRIM(s.region), ''), 'Unknown') as region,
                    COALESCE(NULLIF(TRIM(s.city), ''), 'Unknown') as city,
                    COALESCE(NULLIF(TRIM(s.country), ''), 'Unknown') as country
             FROM analytics_events e
             LEFT JOIN analytics_sessions s ON e.session_id = s.session_id
             WHERE ${eventTimeFilter}
             ORDER BY e.id DESC
             LIMIT 25`
          )
            .all<Record<string, any>>()
            .catch(() => ({ results: [] }));
        }
      };

      const [animePvRes, demandTrendingRes, outRes, eventsRes, catalogLookup] = await Promise.all([
        env.DB.prepare(
          `SELECT ap.path, COUNT(*) as views
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             AND ap.path LIKE '/anime/%'
           GROUP BY ap.path
           ORDER BY views DESC
           LIMIT 10`
        )
          .all<{ path: string; views: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT anime_id,
                  SUM(CASE WHEN event_type = 'anime_detail_view' THEN 1 ELSE 0 END) as detail_views,
                  SUM(CASE WHEN event_type = 'watchlist_add' THEN 1 ELSE 0 END) as watchlist_adds,
                  SUM(CASE WHEN event_type = 'ott_click' THEN 1 ELSE 0 END) as ott_clicks
           FROM content_demand_events
           WHERE anime_id IS NOT NULL
             AND TRIM(CAST(anime_id AS TEXT)) != ''
             AND ${eventTimeFilter.replace(/e\.created_at/g, 'created_at')}
           GROUP BY anime_id
           LIMIT 25`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        runOutboundQuery(),
        runRecentEventsQuery(),
        getLightweightCatalogLookup(env.DB, forceRefresh),
      ]);

      // Filter any legacy bot sessions in Worker JS (zero SQL cost)
      const rawSessionRows = sessionsRawRes?.results || [];
      const sessionRows = excludeBots
        ? rawSessionRows.filter(
            (s) => !isAnalyticsBotUserAgent(s.browser) && !isAnalyticsBotUserAgent(s.os)
          )
        : rawSessionRows;
      const totalSessions = sessionRows.length;

      // Compute Unique Visitors, Device Split, Browsers, OS, Referrers, Geography,
      // and Trend Visitor Buckets in a single JS pass over the exact same visitor set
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
        const visitorKey = String(s.visitor_key || s.session_id || '');
        const rawRef = String(s.referrer || 'direct');
        const utmFromRef = rawRef.startsWith('utm:') ? rawRef.slice(4) : null;
        const channel = categorizeTrafficSource(rawRef, utmFromRef);

        if (s.bucket && visitorKey) {
          const bKey = String(s.bucket);
          let bSet = visitorBucketsMap.get(bKey);
          if (!bSet) {
            bSet = new Set<string>();
            visitorBucketsMap.set(bKey, bSet);
          }
          bSet.add(visitorKey);
        }

        if (!uniqueVisitorsMap.has(visitorKey)) {
          uniqueVisitorsMap.set(visitorKey, {
            device: String(s.device_type || 'desktop').toLowerCase(),
            browser: String(s.browser || 'Unknown'),
            os: String(s.os || 'Unknown'),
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
      const { byId: animeById, bySlug: animeBySlug, byLowerTitle: animeByLowerTitle, byCanonicalWatchUrl: urlToAnimeTitle } = catalogLookup;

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

      // Merge and canonicalize Outbound OTT URLs (LIMIT 25)
      const mergedOutboundMap = new Map<
        string,
        { url: string; provider: string; clicks: number; animeTitle: string | null }
      >();

      for (const item of outRes?.results || []) {
        const rawUrl = String(item.url || '').trim();
        if (!rawUrl) continue;
        const canonicalUrl = canonicalizeOutboundUrl(rawUrl);
        if (!canonicalUrl) continue;
        const canonicalProvider = normalizeCanonicalOttPlatform(item.provider, canonicalUrl);
        const resolved = resolveAnimeForUrl(canonicalUrl);
        const animeTitle =
          (item.anime_title ? String(item.anime_title).trim() : null) ||
          resolved.animeTitle ||
          null;

        const existing = mergedOutboundMap.get(canonicalUrl);
        if (existing) {
          existing.clicks += Number(item.clicks) || 0;
          if (!existing.animeTitle && animeTitle) {
            existing.animeTitle = animeTitle;
          }
        } else {
          mergedOutboundMap.set(canonicalUrl, {
            url: canonicalUrl,
            provider: canonicalProvider,
            clicks: Number(item.clicks) || 0,
            animeTitle,
          });
        }
      }

      const outboundClicks = Array.from(mergedOutboundMap.values())
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 25);

      // Compute Top 10 Trending Anime via in-memory Map lookup (never SQL LIKE joins)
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

      for (const pv of animePvRes?.results || []) {
        const rawPath = String(pv.path || '').trim();
        const slugPart = rawPath
          .replace(/^\/anime\//i, '')
          .split('?')[0]
          .split('#')[0]
          .split('/')[0]
          .trim()
          .toLowerCase();
        if (!slugPart) continue;
        const matchedAnime = animeBySlug.get(slugPart) || animeById.get(slugPart);
        if (matchedAnime) {
          const entry = getOrInitTrendingEntry(matchedAnime);
          entry.views += Number(pv.views) || 0;
        }
      }

      for (const d of demandTrendingRes?.results || []) {
        const idStr = String(d.anime_id || '').trim();
        const matchedAnime = animeById.get(idStr) || animeBySlug.get(idStr.toLowerCase());
        if (!matchedAnime) continue;
        const entry = getOrInitTrendingEntry(matchedAnime);
        const detailViews = Number(d.detail_views) || 0;
        if (detailViews > entry.views) {
          entry.views = detailViews;
        }
        entry.ottClicks += Number(d.ott_clicks) || 0;
        entry.watchlistAdds += Number(d.watchlist_adds) || 0;
      }

      const trendingAnime = Array.from(trendingStatsByAnimeId.values())
        .filter((item) => item.views > 0 || item.ottClicks > 0 || item.watchlistAdds > 0)
        .sort(
          (a, b) =>
            b.views + b.ottClicks * 2 + b.watchlistAdds * 2 -
            (a.views + a.ottClicks * 2 + a.watchlistAdds * 2)
        )
        .slice(0, 10);

      // Enrich Recent Events for Live Action Feed (LIMIT 25)
      const recentEvents = (eventsRes?.results || []).slice(0, 25).map((evt) => {
        const sanitizedGeo = sanitizeGeoRegion(evt.region, evt.country, evt.city);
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

      const liveUsersCount = Number(coreKpiRes?.liveUsersCount) || 0;
      const totalPageviews = Number(coreKpiRes?.totalPageviews) || 0;
      const avgDurationSeconds = Number(coreKpiRes?.avgDuration) || 0;
      const avgScrollDepth = Number(coreKpiRes?.avgScroll) || 0;
      const singlePv = Number(coreKpiRes?.singlePageSessions) || 0;
      const bounceRatePercent =
        totalSessions > 0 ? Math.min(100, Math.round((singlePv / totalSessions) * 100)) : 0;

      const trendSeries = buildTrendBuckets(
        range,
        visitorCountByBucket,
        trendPvRes?.results || []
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
          topPages: (topPagesRes?.results || []).slice(0, 10),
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
        'Cache-Control': 'private, max-age=45',
      });
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500);
    }
  }

  return null;
}
