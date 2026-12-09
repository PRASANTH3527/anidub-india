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
import { getErrorMessage, type RouteContext } from './shared';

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

export const SERVER_PAGEVIEW_DEDUPE_MS = 10_000;
export const SERVER_SESSION_UPSERT_THROTTLE_MS = 180_000; // 3 minutes
const MAX_DEDUPE_MAP_ENTRIES = 5_000;

const serverRecentPageviews = new Map<string, number>();
const serverSessionLastUpsert = new Map<string, { ts: number; hasClerkUser: boolean }>();
const migratedDbInstances = new WeakSet<object>();

export function clearAnalyticsDedupeStateForTests(): void {
  serverRecentPageviews.clear();
  serverSessionLastUpsert.clear();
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
 * Idempotently ensures additive Edge Analytics v2 columns exist on D1 tables when supported.
 * Never calls `.bind()` so lightweight test mock DBs that inspect bound parameters are unaffected.
 */
async function ensureAnalyticsV2Schema(db: any): Promise<void> {
  if (!db || typeof db !== 'object') return;
  if (migratedDbInstances.has(db)) return;
  migratedDbInstances.add(db);

  const statements = [
    "ALTER TABLE analytics_sessions ADD COLUMN is_bot INTEGER DEFAULT 0",
    "ALTER TABLE analytics_sessions ADD COLUMN is_admin INTEGER DEFAULT 0",
    "ALTER TABLE analytics_sessions ADD COLUMN referrer_source TEXT DEFAULT 'Direct'",
    "ALTER TABLE analytics_events ADD COLUMN anime_id TEXT DEFAULT NULL",
    "ALTER TABLE analytics_events ADD COLUMN anime_title TEXT DEFAULT NULL",
    `CREATE TABLE IF NOT EXISTS analytics_dismissed_searches (
      normalized_query TEXT PRIMARY KEY,
      dismissed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      dismissed_by TEXT DEFAULT 'admin'
    )`,
  ];

  for (const sql of statements) {
    try {
      const prepared = db.prepare(sql) as unknown as { run?: () => Promise<unknown> };
      if (typeof prepared?.run === 'function') {
        await prepared.run();
      }
    } catch {
      // Column or table already exists or mock DB does not support direct .run()
    }
  }
}

function buildTrendBuckets(
  range: string,
  sessionRows: Array<{ bucket: string; uniqueVisitors: number }>,
  pvRows: Array<{ bucket: string; pageviews: number }>
): Array<{
  bucket: string;
  label: string;
  uniqueVisitors: number;
  pageviews: number;
}> {
  const visitorMap = new Map<string, number>();
  for (const r of sessionRows) {
    if (r.bucket) visitorMap.set(String(r.bucket), Number(r.uniqueVisitors) || 0);
  }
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
        await ensureAnalyticsV2Schema(db);

        // 1. Throttled Session UPSERT (never merges an old region when country differs)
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

        // 3. Batched or Single Event Inserts (canonicalizing outbound URLs and attaching anime_id / anime_title)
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

          if (animeIdVal || animeTitleVal) {
            try {
              await db
                .prepare(
                  `INSERT INTO analytics_events (session_id, event_type, target_id, anime_id, anime_title, created_at)
                   VALUES (?, ?, ?, ?, ?, datetime('now'))`
                )
                .bind(sessionId, rawEvtType, normTarget || null, animeIdVal, animeTitleVal)
                .run();
              return;
            } catch {
              // Fall back to baseline 3-column insert if anime_id/anime_title columns not yet migrated
            }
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
  // 2. GET /api/analytics/dashboard (Admin only)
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
            trendSeries: buildTrendBuckets(range, [], []),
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

      await ensureAnalyticsV2Schema(env.DB);

      // SQL filter clauses when "Exclude Bots & Admin" is ON (default)
      const botAndAdminSessionFilter = excludeBots
        ? `AND LOWER(COALESCE(s.browser, '')) NOT LIKE '%bot%'
           AND LOWER(COALESCE(s.browser, '')) NOT LIKE '%headless%'
           AND LOWER(COALESCE(s.os, '')) NOT LIKE '%bot%'
           AND NOT EXISTS (
             SELECT 1 FROM analytics_pageviews ap_adm
             WHERE ap_adm.session_id = s.session_id
               AND (
                 LOWER(TRIM(ap_adm.path)) = '/admin'
                 OR LOWER(TRIM(ap_adm.path)) LIKE '/admin/%'
                 OR LOWER(TRIM(ap_adm.path)) LIKE '/admin?%'
               )
           )`
        : '';

      const adminPathFilter = excludeBots
        ? `AND LOWER(TRIM(ap.path)) != '/admin'
           AND LOWER(TRIM(ap.path)) NOT LIKE '/admin/%'
           AND LOWER(TRIM(ap.path)) NOT LIKE '/admin?%'`
        : '';

      const pvSessionJoinFilter = excludeBots
        ? `AND EXISTS (
             SELECT 1 FROM analytics_sessions s
             WHERE s.session_id = ap.session_id
               ${botAndAdminSessionFilter}
           )`
        : '';

      const eventSessionJoinFilter = excludeBots
        ? `AND (
             s.session_id IS NULL
             OR (
               LOWER(COALESCE(s.browser, '')) NOT LIKE '%bot%'
               AND LOWER(COALESCE(s.browser, '')) NOT LIKE '%headless%'
               AND LOWER(COALESCE(s.os, '')) NOT LIKE '%bot%'
               AND NOT EXISTS (
                 SELECT 1 FROM analytics_pageviews ap_adm
                 WHERE ap_adm.session_id = s.session_id
                   AND (
                     LOWER(TRIM(ap_adm.path)) = '/admin'
                     OR LOWER(TRIM(ap_adm.path)) LIKE '/admin/%'
                     OR LOWER(TRIM(ap_adm.path)) LIKE '/admin?%'
                   )
               )
             )
           )`
        : '';

      const trendBucketExprSession =
        range === 'today' || range === '24h'
          ? "strftime('%Y-%m-%d %H:00', s.started_at)"
          : "strftime('%Y-%m-%d', s.started_at)";
      const trendBucketExprPv =
        range === 'today' || range === '24h'
          ? "strftime('%Y-%m-%d %H:00', ap.created_at)"
          : "strftime('%Y-%m-%d', ap.created_at)";

      const [
        liveRes,
        sessionsRawRes,
        pvRes,
        bounceRes,
        topPagesRes,
        animePvRes,
        trendVisitorsRes,
        trendPvRes,
        outRes,
        eventsRes,
        catalogAnimeRes,
        demandTrendingRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id)) as count
           FROM analytics_sessions s
           WHERE s.last_active_at >= datetime('now', '-3 minutes')
             ${botAndAdminSessionFilter}`
        ).first(),
        env.DB.prepare(
          `SELECT
             s.session_id,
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
             ${botAndAdminSessionFilter}
           ORDER BY s.last_active_at DESC`
        ).all<Record<string, any>>(),
        env.DB.prepare(
          `SELECT COUNT(*) as count,
                  ROUND(AVG(ap.time_spent_seconds)) as avgDuration,
                  ROUND(AVG(ap.max_scroll_depth)) as avgScroll
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             ${adminPathFilter}
             ${pvSessionJoinFilter}`
        ).first(),
        env.DB.prepare(
          `SELECT COUNT(*) as count
           FROM (
             SELECT ap.session_id
             FROM analytics_pageviews ap
             WHERE ${pvTimeFilter}
               ${adminPathFilter}
               ${pvSessionJoinFilter}
             GROUP BY ap.session_id
             HAVING COUNT(*) = 1
           )`
        ).first(),
        env.DB.prepare(
          `SELECT ap.path,
                  COUNT(*) as views,
                  ROUND(AVG(ap.time_spent_seconds)) as avgTime,
                  ROUND(AVG(ap.max_scroll_depth)) as avgScroll
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             ${adminPathFilter}
             ${pvSessionJoinFilter}
           GROUP BY ap.path
           ORDER BY views DESC
           LIMIT 12`
        ).all<Record<string, any>>(),
        env.DB.prepare(
          `SELECT ap.path, COUNT(*) as views
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             AND LOWER(TRIM(ap.path)) LIKE '/anime/%'
             ${pvSessionJoinFilter}
           GROUP BY ap.path
           ORDER BY views DESC
           LIMIT 40`
        )
          .all<{ path: string; views: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT ${trendBucketExprSession} as bucket,
                  COUNT(DISTINCT COALESCE(NULLIF(TRIM(s.clerk_user_id), ''), NULLIF(TRIM(s.ip_hash), ''), s.session_id)) as uniqueVisitors
           FROM analytics_sessions s
           WHERE ${sessionTimeFilter}
             ${botAndAdminSessionFilter}
           GROUP BY bucket
           ORDER BY bucket ASC`
        )
          .all<{ bucket: string; uniqueVisitors: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT ${trendBucketExprPv} as bucket,
                  COUNT(*) as pageviews
           FROM analytics_pageviews ap
           WHERE ${pvTimeFilter}
             ${adminPathFilter}
             ${pvSessionJoinFilter}
           GROUP BY bucket
           ORDER BY bucket ASC`
        )
          .all<{ bucket: string; pageviews: number }>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT e.target_id as url,
                  e.event_type as provider,
                  COUNT(*) as clicks
           FROM analytics_events e
           LEFT JOIN analytics_sessions s ON e.session_id = s.session_id
           WHERE ${eventTimeFilter}
             AND (e.event_type LIKE 'clicked_%' OR e.event_type = 'outbound_click')
             ${eventSessionJoinFilter}
           GROUP BY e.target_id, e.event_type
           ORDER BY clicks DESC
           LIMIT 40`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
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
             ${eventSessionJoinFilter}
           ORDER BY e.id DESC
           LIMIT 25`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
        env.DB.prepare(
          `SELECT id, title, slug, cover_image, watch_url, platforms_data
           FROM anime
           WHERE COALESCE(LOWER(TRIM(status)), '') != 'pending'
             AND COALESCE(LOWER(TRIM(status)), '') != 'rejected'`
        )
          .all<Record<string, any>>()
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
           GROUP BY anime_id`
        )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] })),
      ]);

      const sessionRows = sessionsRawRes?.results || [];
      const totalSessions = sessionRows.length;

      // Compute Unique Visitors, Device Split, Browsers, OS, Referrers, and Geography
      // from the EXACT same filtered visitor set so totals always match 100%.
      const uniqueVisitorsMap = new Map<
        string,
        {
          device: string;
          browser: string;
          os: string;
          trafficSource: TrafficSourceChannel;
        }
      >();

      const regionCountMap = new Map<string, { region: string; country: string; count: number }>();
      const cityCountMap = new Map<string, { city: string; country: string; count: number }>();
      const countryCountMap = new Map<string, { country: string; count: number }>();
      const trafficSourceSessionMap = new Map<TrafficSourceChannel, number>();

      for (const s of sessionRows) {
        const visitorKey = String(s.visitor_key || s.session_id || '');
        const rawRef = String(s.referrer || 'direct');
        const utmFromRef = rawRef.startsWith('utm:') ? rawRef.slice(4) : null;
        const channel = categorizeTrafficSource(rawRef, utmFromRef);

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
        .slice(0, 10);

      const cities = Array.from(cityCountMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);

      const countries = Array.from(countryCountMap.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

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

      // Build catalog lookup indices for Anime Title resolution & Top 10 Trending Anime
      const catalogRows = catalogAnimeRes?.results || [];
      const animeById = new Map<string, Record<string, any>>();
      const animeBySlug = new Map<string, Record<string, any>>();
      const animeByLowerTitle = new Map<string, Record<string, any>>();
      const urlToAnimeTitle = new Map<string, { animeId: string; title: string }>();

      for (const a of catalogRows) {
        const idStr = String(a.id || '').trim();
        const titleStr = String(a.title || '').trim();
        const slugStr = String(a.slug || '')
          .trim()
          .toLowerCase();
        if (idStr) animeById.set(idStr, a);
        if (slugStr) animeBySlug.set(slugStr, a);
        if (titleStr) {
          animeByLowerTitle.set(titleStr.toLowerCase(), a);
        }
        const watchUrl = canonicalizeOutboundUrl(a.watch_url);
        if (watchUrl && titleStr) {
          urlToAnimeTitle.set(watchUrl, { animeId: idStr, title: titleStr });
        }
        if (a.platforms_data && titleStr) {
          try {
            const parsed =
              typeof a.platforms_data === 'string'
                ? JSON.parse(a.platforms_data)
                : a.platforms_data;
            if (Array.isArray(parsed)) {
              for (const p of parsed) {
                const pUrl = canonicalizeOutboundUrl(p?.url || p?.watch_url);
                if (pUrl) {
                  urlToAnimeTitle.set(pUrl, { animeId: idStr, title: titleStr });
                }
              }
            }
          } catch {}
        }
      }

      const resolveAnimeForUrl = (canonicalUrl: string): { animeId: string | null; animeTitle: string | null } => {
        if (!canonicalUrl) return { animeId: null, animeTitle: null };
        const directMatch = urlToAnimeTitle.get(canonicalUrl);
        if (directMatch) {
          return { animeId: directMatch.animeId, animeTitle: directMatch.title };
        }
        const inferred = inferAnimeTitleFromOutboundUrl(canonicalUrl);
        if (inferred) {
          const exact = animeByLowerTitle.get(inferred.toLowerCase());
          if (exact) {
            return { animeId: String(exact.id), title: String(exact.title) } as any;
          }
          // Substring match against catalog titles
          const lowerInf = inferred.toLowerCase();
          for (const [lowerTitle, row] of animeByLowerTitle.entries()) {
            if (lowerTitle.includes(lowerInf) || lowerInf.includes(lowerTitle)) {
              return { animeId: String(row.id), animeTitle: String(row.title) };
            }
          }
          return { animeId: null, animeTitle: inferred };
        }
        return { animeId: null, animeTitle: null };
      };

      // Merge and canonicalize Outbound OTT URLs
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
        .slice(0, 12);

      // Compute Top 10 Trending Anime (combining /anime/:slug pageviews + demand events)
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

      const getOrInitTrendingEntry = (animeRow: Record<string, any>) => {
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

      // Enrich Recent Events for Live Action Feed
      const recentEvents = (eventsRes?.results || []).map((evt) => {
        const sanitizedGeo = sanitizeGeoRegion(evt.region, evt.country, evt.city);
        const badge = formatAnalyticsEventBadge(evt.event_type, evt.target_id);
        const canonicalTarget =
          String(evt.event_type || '').startsWith('clicked_') || evt.event_type === 'outbound_click'
            ? canonicalizeOutboundUrl(evt.target_id)
            : String(evt.target_id || '');
        const resolved = resolveAnimeForUrl(canonicalTarget);
        const animeTitle =
          (evt.anime_title ? String(evt.anime_title).trim() : null) ||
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

      const liveUsersCount = Number(liveRes?.count) || 0;
      const totalPageviews = Number(pvRes?.count) || 0;
      const avgDurationSeconds = Number(pvRes?.avgDuration) || 0;
      const avgScrollDepth = Number(pvRes?.avgScroll) || 0;
      const singlePv = Number(bounceRes?.count) || 0;
      const bounceRatePercent =
        totalSessions > 0 ? Math.min(100, Math.round((singlePv / totalSessions) * 100)) : 0;

      const trendSeries = buildTrendBuckets(
        range,
        trendVisitorsRes?.results || [],
        trendPvRes?.results || []
      );

      return jsonResponse({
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
          topPages: topPagesRes?.results || [],
          regions,
          cities,
          countries,
          devices,
          browsers,
          os,
          outboundClicks,
          recentEvents,
        },
      });
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500);
    }
  }

  return null;
}
