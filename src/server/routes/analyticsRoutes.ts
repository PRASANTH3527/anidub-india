import { getAuth, getAdminAuth } from '../../utils/auth';
import { checkAnalyticsRateLimit } from '../../utils/rateLimiter';
import { getErrorMessage, type RouteContext } from './shared';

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
}

interface TrackAnalyticsPayload {
  sessionId?: string;
  session_id?: string;
  type?: 'pageview' | 'pageview_update' | 'event' | 'ping';
  region?: string;
  referrer?: string;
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
}

const BOT_UA_PATTERN =
  /(googlebot|bingbot|headlesschrome|lighthouse|curl\/|wget\/|duckduckbot|baiduspider|yandexbot|slurp|facebookexternalhit|twitterbot|discordbot|whatsapp|petalbot|semrushbot|ahrefsbot|mj12bot|dotbot|applebot|bytespider|gptbot|claudebot|playwright|puppeteer|phantomjs|python-requests|go-http-client|crawler|spider)/i;

export const SERVER_PAGEVIEW_DEDUPE_MS = 10_000;
export const SERVER_SESSION_UPSERT_THROTTLE_MS = 180_000; // 3 minutes
const MAX_DEDUPE_MAP_ENTRIES = 5_000;

const serverRecentPageviews = new Map<string, number>();
const serverSessionLastUpsert = new Map<string, { ts: number; hasClerkUser: boolean }>();

export function isAnalyticsBotUserAgent(userAgent: string): boolean {
  const ua = String(userAgent || '').trim();
  if (!ua) return false;
  return BOT_UA_PATTERN.test(ua);
}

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

export async function handleAnalyticsRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, path, method, jsonResponse } = ctx;

  // 1. POST /api/track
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

      const cfReq = request as CloudflareRequestWithCf;
      const rawCountry = cfReq.cf?.country || request.headers.get('cf-ipcountry') || '';
      const country = rawCountry && String(rawCountry).trim() ? String(rawCountry).trim() : 'Unknown';
      const rawRegion =
        cfReq.cf?.region || request.headers.get('cf-region') || request.headers.get('cf-region-code') || payload?.region || '';
      const region = rawRegion && String(rawRegion).trim() ? decodeURIComponent(String(rawRegion).trim()) : 'Unknown';
      const rawCity = cfReq.cf?.city || request.headers.get('cf-ipcity') || request.headers.get('cf-city') || '';
      const city = rawCity && String(rawCity).trim() ? decodeURIComponent(String(rawCity).trim()) : 'Unknown';
      const rawIp = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '127.0.0.1';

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
      else if (/safari/i.test(ua) && !/chrome/i.test(ua)) browser = deviceType === 'mobile' ? 'Safari Mobile' : 'Safari';

      const session = await getAuth(request, env);
      const clerkUserId = session.userId || null;
      const referrer = payload.referrer || 'direct';
      const nowMs = Date.now();
      let deduplicatedPageview = false;
      let sessionWriteSkipped = false;

      if (env.DB) {
        const db = env.DB;
        // 1. Throttled Session UPSERT (at most once every 3 minutes per session in-isolate,
        //    plus SQLite conditional WHERE so cross-isolate repeats skip redundant writes within 2 min)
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
          await db.prepare(`
            INSERT INTO analytics_sessions (session_id, clerk_user_id, ip_hash, country, region, city, os, browser, device_type, referrer, started_at, last_active_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
            ON CONFLICT(session_id) DO UPDATE SET 
              last_active_at = datetime('now'),
              clerk_user_id = COALESCE(excluded.clerk_user_id, analytics_sessions.clerk_user_id),
              region = COALESCE(excluded.region, analytics_sessions.region)
            WHERE analytics_sessions.last_active_at <= datetime('now', '-2 minutes')
               OR (excluded.clerk_user_id IS NOT NULL AND analytics_sessions.clerk_user_id IS NULL)
          `)
            .bind(sessionId, clerkUserId, ipHash, country, region, city, os, browser, deviceType, referrer)
            .run();
          serverSessionLastUpsert.set(sessionId, { ts: nowMs, hasClerkUser: Boolean(clerkUserId) });
        } else {
          sessionWriteSkipped = true;
        }

        // 2. Pageview Insert (only for actual pageview/pageview_update payloads, never for ping/event;
        //    deduplicates identical session+path pageviews arriving within 10s)
        const payloadType = payload.type;
        const isPageviewPayload =
          payloadType === 'pageview' ||
          payloadType === 'pageview_update' ||
          (!payloadType && Boolean(payload.path || payload.pageview));

        if (isPageviewPayload && (payload.path || payload.pageview)) {
          const p = String(payload.path || payload.pageview?.path || '/').slice(0, 500);
          const t = Math.max(0, Math.round(Number(payload.timeSpentSeconds ?? payload.pageview?.timeSpentSeconds ?? 0)));
          const s = Math.min(100, Math.max(0, Math.round(Number(payload.maxScrollDepth ?? payload.pageview?.maxScrollDepth ?? 0))));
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
                pruneTimestampMap(serverRecentPageviews, (ts) => nowMs - ts >= SERVER_PAGEVIEW_DEDUPE_MS);
              }
              serverRecentPageviews.set(pvKey, nowMs);
            }
            await db.prepare(`
              INSERT INTO analytics_pageviews (session_id, path, time_spent_seconds, max_scroll_depth, created_at)
              VALUES (?, ?, ?, ?, datetime('now'))
            `)
              .bind(sessionId, p, t, s)
              .run();
          }
        }

        // 3. Batched or Single Event Inserts (capped at 25 per batch)
        if (Array.isArray(payload.events) && payload.events.length > 0) {
          const validEvents = payload.events
            .slice(0, 25)
            .filter((evt) => Boolean(evt && (evt.eventType || evt.type)));
          if (validEvents.length > 1 && typeof (db as any).batch === 'function') {
            const statements = validEvents.map((evt) =>
              db.prepare(`
                INSERT INTO analytics_events (session_id, event_type, target_id, created_at)
                VALUES (?, ?, ?, datetime('now'))
              `).bind(
                sessionId,
                String(evt.eventType || evt.type).slice(0, 120),
                evt.targetId || evt.target ? String(evt.targetId || evt.target).slice(0, 500) : null
              )
            );
            await (db as any).batch(statements);
          } else {
            for (const evt of validEvents) {
              await db.prepare(`
                INSERT INTO analytics_events (session_id, event_type, target_id, created_at)
                VALUES (?, ?, ?, datetime('now'))
              `)
                .bind(
                  sessionId,
                  String(evt.eventType || evt.type).slice(0, 120),
                  evt.targetId || evt.target ? String(evt.targetId || evt.target).slice(0, 500) : null
                )
                .run();
            }
          }
        } else if (payload.eventType || payload.event_type) {
          await db.prepare(`
            INSERT INTO analytics_events (session_id, event_type, target_id, created_at)
            VALUES (?, ?, ?, datetime('now'))
          `)
            .bind(
              sessionId,
              String(payload.eventType || payload.event_type).slice(0, 120),
              payload.targetId || payload.target_id ? String(payload.targetId || payload.target_id).slice(0, 500) : null
            )
            .run();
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

  // 2. GET /api/analytics/dashboard (Admin only)
  if (path === '/api/analytics/dashboard' && method === 'GET') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        { error: session.error || (!session.userId ? 'Unauthorized: Valid Clerk Admin session required' : 'Forbidden: Admin access required') },
        !session.userId ? 401 : 403,
        request
      );
    }
    try {
      const reqUrl = new URL(request.url);
      const range = reqUrl.searchParams.get('range') || 'all';

      let timeFilter = '1=1';
      let sessionFilter = '1=1';
      if (range === 'today') {
        timeFilter = "created_at >= datetime('now', 'start of day')";
        sessionFilter = "started_at >= datetime('now', 'start of day')";
      } else if (range === '24h') {
        timeFilter = "created_at >= datetime('now', '-24 hours')";
        sessionFilter = "started_at >= datetime('now', '-24 hours')";
      } else if (range === '7d') {
        timeFilter = "created_at >= datetime('now', '-7 days')";
        sessionFilter = "started_at >= datetime('now', '-7 days')";
      }

      if (!env.DB) {
        return jsonResponse({
          success: true,
          data: {
            liveUsersCount: 0,
            totalSessions: 0,
            uniqueVisitors: 0,
            totalPageviews: 0,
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

      const [liveRes, sessRes, pvRes, bounceRes, topPagesRes, regionsRes, citiesRes, countriesRes, devRes, browserRes, osRes, outRes, eventsRes] =
        await Promise.all([
          env.DB.prepare("SELECT COUNT(*) as count FROM analytics_sessions WHERE last_active_at >= datetime('now', '-3 minutes')").first(),
          env.DB.prepare(`SELECT COUNT(*) as count, COUNT(DISTINCT ip_hash) as uniqueVisitors FROM analytics_sessions WHERE ${sessionFilter}`).first(),
          env.DB.prepare(`SELECT COUNT(*) as count, ROUND(AVG(time_spent_seconds)) as avgDuration, ROUND(AVG(max_scroll_depth)) as avgScroll FROM analytics_pageviews WHERE ${timeFilter}`).first(),
          env.DB.prepare(`SELECT COUNT(*) as count FROM (SELECT session_id FROM analytics_pageviews WHERE ${timeFilter} GROUP BY session_id HAVING COUNT(*) = 1)`).first(),
          env.DB.prepare(`SELECT path, COUNT(*) as views, ROUND(AVG(time_spent_seconds)) as avgTime, ROUND(AVG(max_scroll_depth)) as avgScroll FROM analytics_pageviews WHERE ${timeFilter} GROUP BY path ORDER BY views DESC LIMIT 10`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(region), ''), NULLIF(TRIM(city), ''), 'Unknown') as region, COALESCE(NULLIF(TRIM(country), ''), 'Unknown') as country, COUNT(*) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(region), ''), NULLIF(TRIM(city), ''), 'Unknown'), COALESCE(NULLIF(TRIM(country), ''), 'Unknown') ORDER BY count DESC LIMIT 10`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(city), ''), 'Unknown') as city, COALESCE(NULLIF(TRIM(country), ''), 'Unknown') as country, COUNT(*) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(city), ''), 'Unknown'), COALESCE(NULLIF(TRIM(country), ''), 'Unknown') ORDER BY count DESC LIMIT 10`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(country), ''), 'Unknown') as country, COUNT(*) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(country), ''), 'Unknown') ORDER BY count DESC LIMIT 8`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(device_type), ''), 'Unknown') as device, COUNT(DISTINCT COALESCE(clerk_user_id, ip_hash)) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(device_type), ''), 'Unknown') ORDER BY count DESC`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(browser), ''), 'Unknown') as browser, COUNT(DISTINCT COALESCE(clerk_user_id, ip_hash)) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(browser), ''), 'Unknown') ORDER BY count DESC LIMIT 6`).all(),
          env.DB.prepare(`SELECT COALESCE(NULLIF(TRIM(os), ''), 'Unknown') as os, COUNT(DISTINCT COALESCE(clerk_user_id, ip_hash)) as count FROM analytics_sessions WHERE ${sessionFilter} GROUP BY COALESCE(NULLIF(TRIM(os), ''), 'Unknown') ORDER BY count DESC LIMIT 6`).all(),
          env.DB.prepare(`SELECT target_id as url, COUNT(*) as clicks, event_type as provider FROM analytics_events WHERE ${timeFilter} AND event_type LIKE 'clicked_%' GROUP BY target_id, event_type ORDER BY clicks DESC LIMIT 10`).all(),
          env.DB.prepare(`SELECT e.id, e.session_id, e.event_type, e.target_id, e.created_at, COALESCE(NULLIF(TRIM(s.region), ''), NULLIF(TRIM(s.city), ''), 'Unknown') as region, COALESCE(NULLIF(TRIM(s.city), ''), 'Unknown') as city, COALESCE(NULLIF(TRIM(s.country), ''), 'Unknown') as country FROM analytics_events e LEFT JOIN analytics_sessions s ON e.session_id = s.session_id ORDER BY e.id DESC LIMIT 20`).all(),
        ]);

      const liveUsersCount = Number(liveRes?.count) || 0;
      const totalSessions = Number(sessRes?.count) || 0;
      const uniqueVisitors = Number(sessRes?.uniqueVisitors) || 0;
      const totalPageviews = Number(pvRes?.count) || 0;
      const avgDurationSeconds = Number(pvRes?.avgDuration) || 0;
      const avgScrollDepth = Number(pvRes?.avgScroll) || 0;
      const singlePv = Number(bounceRes?.count) || 0;
      const bounceRatePercent = totalSessions > 0 ? Math.min(100, Math.round((singlePv / totalSessions) * 100)) : 0;

      return jsonResponse({
        success: true,
        data: {
          liveUsersCount,
          totalSessions,
          uniqueVisitors,
          totalPageviews,
          avgDurationSeconds,
          avgScrollDepth,
          bounceRatePercent,
          topPages: topPagesRes?.results || [],
          regions: regionsRes?.results || [],
          cities: citiesRes?.results || [],
          countries: countriesRes?.results || [],
          devices: devRes?.results || [],
          browsers: browserRes?.results || [],
          os: osRes?.results || [],
          outboundClicks: outRes?.results || [],
          recentEvents: eventsRes?.results || [],
        },
      });
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500);
    }
  }

  return null;
}
