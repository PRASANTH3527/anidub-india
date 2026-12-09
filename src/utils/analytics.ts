/**
 * Enterprise Custom Web Analytics Utility (God Mode)
 * Privacy-first telemetry built strictly with Cloudflare Edge headers, D1 database, and Clerk Auth.
 * NO Google Analytics or external telemetry trackers.
 *
 * Phase 3 Free-Tier D1 Protection & Edge Analytics v2:
 * - Excludes `/admin` and `/admin/*` paths and authenticated admin sessions
 * - Comprehensive bot/crawler/headless browser User-Agent detection
 * - 10s client-side pageview deduplication
 * - 3-minute session heartbeat throttling via sessionStorage timestamp gate
 * - 15s in-memory batching of UI interaction events with visibilitychange/pagehide beacon flush
 * - Canonical OTT platform normalization, outbound URL canonicalization, geo region sanitization, and referrer categorization
 */

const SESSION_STORAGE_KEY = 'anidub_analytics_session_id';
const SESSION_HEARTBEAT_STORAGE_KEY = 'anidub_analytics_last_heartbeat_at';
const SESSION_UTM_STORAGE_KEY = 'anidub_analytics_utm_source';

export const PAGEVIEW_DEDUPE_WINDOW_MS = 10_000;
export const SESSION_HEARTBEAT_INTERVAL_MS = 180_000; // 3 minutes
export const EVENT_BATCH_FLUSH_INTERVAL_MS = 15_000; // 15 seconds
export const MAX_QUEUED_ANALYTICS_EVENTS = 25;

export interface QueuedAnalyticsEvent {
  eventType: string;
  targetId?: string;
  animeId?: string | null;
  animeTitle?: string | null;
}

export interface TrackPayload {
  sessionId: string;
  type: 'pageview' | 'pageview_update' | 'event' | 'ping';
  path?: string;
  clerkUserId?: string | null;
  isAdmin?: boolean;
  timeSpentSeconds?: number;
  maxScrollDepth?: number;
  eventType?: string;
  targetId?: string;
  animeId?: string | null;
  animeTitle?: string | null;
  events?: QueuedAnalyticsEvent[];
  referrer?: string;
  utmSource?: string | null;
  metadata?: Record<string, any>;
}

const recentPageviews = new Map<string, number>();
let lastHeartbeatFallbackMs = 0;
let eventQueue: QueuedAnalyticsEvent[] = [];
let eventQueueClerkUserId: string | null = null;
let eventFlushTimer: ReturnType<typeof setTimeout> | null = null;
let customTransportForTests: ((payload: TrackPayload, useBeacon: boolean) => boolean) | null = null;
let adminSessionActiveFlag = false;

/**
 * Marks whether an authenticated admin session is active in the current client tab.
 * When true, public visitor telemetry is skipped so admin activity never pollutes metrics.
 */
export function setAnalyticsAdminSessionActive(isAdmin: boolean): void {
  adminSessionActiveFlag = Boolean(isAdmin);
  if (adminSessionActiveFlag && eventQueue.length > 0) {
    eventQueue = [];
    if (eventFlushTimer !== null) {
      clearTimeout(eventFlushTimer);
      eventFlushTimer = null;
    }
  }
}

export function isAnalyticsAdminSessionActive(): boolean {
  return adminSessionActiveFlag;
}

/**
 * Returns true if the given path or URL belongs to the Admin Command Console (`/admin` or `/admin/*`).
 */
export function isAdminAnalyticsPath(rawPath: unknown): boolean {
  const raw = String(rawPath || '').trim();
  if (!raw) return false;
  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname;
    } catch {
      pathname = raw;
    }
  }
  const clean = pathname.split('?')[0].split('#')[0].trim().toLowerCase();
  return clean === '/admin' || clean.startsWith('/admin/');
}

/**
 * Comprehensive bot, crawler, spider, headless browser, and cloud-scanner User-Agent detector.
 */
const BOT_UA_PATTERN =
  /(bot\b|crawler|spider|headless|lighthouse|playwright|puppeteer|curl|wget|python-requests|ahrefs|semrush|bingpreview|facebookexternalhit|googlebot|bingbot|duckduckbot|baiduspider|yandexbot|slurp|twitterbot|discordbot|whatsapp|petalbot|mj12bot|dotbot|applebot|bytespider|gptbot|claudebot|phantomjs|go-http-client|axios\/|node-fetch|uptimerobot|pingdom|statuscake|datadog|zgrab|censys|masscan|nmap|httpx)/i;

export function isAnalyticsBotUserAgent(userAgent: unknown): boolean {
  const ua = String(userAgent || '').trim();
  if (!ua) return false;
  return BOT_UA_PATTERN.test(ua);
}

/**
 * Indian states, union territories, and major Indian cities that must NEVER be paired
 * with a non-IN country code (e.g., fixes legacy "Tamil Nadu — HK" mismatch).
 */
const INDIAN_REGIONS_AND_CITIES = new Set([
  'tamil nadu',
  'maharashtra',
  'karnataka',
  'delhi',
  'national capital territory of delhi',
  'nct of delhi',
  'new delhi',
  'kerala',
  'telangana',
  'andhra pradesh',
  'west bengal',
  'gujarat',
  'uttar pradesh',
  'rajasthan',
  'madhya pradesh',
  'bihar',
  'punjab',
  'haryana',
  'odisha',
  'assam',
  'jharkhand',
  'chhattisgarh',
  'uttarakhand',
  'himachal pradesh',
  'goa',
  'puducherry',
  'pondicherry',
  'chandigarh',
  'jammu and kashmir',
  'tripura',
  'meghalaya',
  'manipur',
  'nagaland',
  'arunachal pradesh',
  'mizoram',
  'sikkim',
  'ladakh',
  'andaman and nicobar islands',
  'dadra and nagar haveli and daman and diu',
  'lakshadweep',
  // Major Indian cities
  'chennai',
  'mumbai',
  'bengaluru',
  'bangalore',
  'hyderabad',
  'kolkata',
  'pune',
  'ahmedabad',
  'kochi',
  'coimbatore',
  'madurai',
  'tiruchirappalli',
  'salem',
  'jaipur',
  'lucknow',
  'kanpur',
  'nagpur',
  'indore',
  'thane',
  'bhopal',
  'visakhapatnam',
  'patna',
  'vadodara',
  'ghaziabad',
  'ludhiana',
  'agra',
  'nashik',
  'faridabad',
  'meerut',
  'rajkot',
  'varanasi',
  'srinagar',
  'aurangabad',
  'dhanbad',
  'amritsar',
  'navi mumbai',
  'allahabad',
  'prayagraj',
  'ranchi',
  'howrah',
  'jabalpur',
  'gwalior',
  'vijayawada',
  'jodhpur',
  'raipur',
  'kota',
  'guwahati',
  'thiruvananthapuram',
  'trivandrum',
  'mysuru',
  'mysore',
  'gurugram',
  'gurgaon',
  'noida',
]);

export function isIndianRegionOrCityName(name: unknown): boolean {
  const clean = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!clean || clean === 'unknown') return false;
  return INDIAN_REGIONS_AND_CITIES.has(clean);
}

/**
 * Sanitizes a (region, country) pair so an Indian state/city is never paired with a non-IN country code.
 * If country is non-IN (e.g., 'HK', 'US', 'SG') and region is an Indian state/city, returns 'Unknown'.
 */
export function sanitizeGeoRegion(
  rawRegion: unknown,
  rawCountry: unknown,
  rawCityFallback?: unknown
): { region: string; country: string; city: string } {
  const countryRaw = String(rawCountry || '').trim();
  const countryUpper = countryRaw.toUpperCase();
  const country =
    !countryRaw || countryUpper === 'UNKNOWN' || countryUpper === 'XX'
      ? 'Unknown'
      : countryUpper === 'INDIA'
        ? 'IN'
        : countryUpper;

  const isIndia = country === 'IN';

  let region = String(rawRegion || '').trim();
  if (!region || region.toLowerCase() === 'unknown') {
    region = 'Unknown';
  } else if (!isIndia && country !== 'Unknown' && isIndianRegionOrCityName(region)) {
    region = 'Unknown';
  }

  let city = String(rawCityFallback || '').trim();
  if (!city || city.toLowerCase() === 'unknown') {
    city = 'Unknown';
  } else if (!isIndia && country !== 'Unknown' && isIndianRegionOrCityName(city)) {
    city = 'Unknown';
  }

  // Only fall back from Unknown region to city if city belongs to the same country
  if (region === 'Unknown' && city !== 'Unknown') {
    region = city;
  }

  return { region, country, city };
}

/**
 * Normalizes fragmented OTT platform names (e.g. "YouTube (Muse India) (Tamil)", "Muse India",
 * "Ani-One India", "Crunchyroll (Season 1)") into canonical platform names so impressions and
 * clicks always align on the exact same row.
 */
export function normalizeCanonicalOttPlatform(
  rawPlatform: unknown,
  rawUrl?: unknown
): string {
  const raw = String(rawPlatform || '').trim();
  const urlStr = String(rawUrl || '').trim().toLowerCase();

  // Strip trailing language, season, or delivery parenthetical suffixes e.g. "(Tamil)", "(Hindi)", "(Season 1)"
  const stripped = raw
    .replace(
      /\s*\((?:tamil|hindi|telugu|malayalam|kannada|bengali|marathi|gujarati|japanese|english|sub|dub|sub\s*&\s*dub|multi-audio|season\s*\d+|s\d+|part\s*\d+|cour\s*\d+|movie|tv\s*broadcast|free|official\s*dub)\)\s*/gi,
      ' '
    )
    .replace(/\s*•\s*(?:tamil|hindi|telugu|malayalam|kannada|bengali|japanese|english|season\s*\d+|s\d+).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const lower = stripped.toLowerCase();

  if (lower.includes('muse india') || lower.includes('muse asia') || lower === 'muse') {
    return 'YouTube (Muse India)';
  }
  if (lower.includes('ani-one') || lower.includes('anione')) {
    return 'YouTube (Ani-One India)';
  }
  if (lower.includes('pokémon') || lower.includes('pokemon')) {
    return 'YouTube (Pokémon Official)';
  }
  if (lower.includes('crunchyroll') || lower === 'clicked_crunchyroll') {
    return 'Crunchyroll';
  }
  if (lower.includes('netflix') || lower === 'clicked_netflix') {
    return 'Netflix';
  }
  if (lower.includes('anime times')) {
    return 'Anime Times';
  }
  if (
    lower.includes('prime video') ||
    lower.includes('amazon prime') ||
    lower === 'prime' ||
    lower === 'clicked_prime_video' ||
    lower === 'clicked_prime'
  ) {
    return 'Prime Video';
  }
  if (
    lower.includes('jiohotstar') ||
    lower.includes('jiocinema') ||
    lower.includes('hotstar') ||
    lower === 'clicked_jiocinema' ||
    lower === 'clicked_jiohotstar'
  ) {
    return 'JioHotstar';
  }
  if (lower.includes('sony liv') || lower.includes('sonyliv')) {
    return 'Sony LIV';
  }
  if (lower.includes('sony yay')) {
    return 'Sony YAY!';
  }
  if (lower.includes('cartoon network')) {
    return 'Cartoon Network';
  }
  if (lower.includes('disney channel')) {
    return 'Disney Channel';
  }
  if (lower.includes('hungama')) {
    return 'Hungama';
  }
  if (lower.includes('zee5')) {
    return 'ZEE5';
  }
  if (lower.includes('bilibili') || lower === 'clicked_bilibili') {
    return 'Bilibili';
  }
  if (lower.includes('youtube') || lower === 'clicked_youtube') {
    return 'YouTube';
  }

  // Fallback to URL domain inspection if rawPlatform was generic like 'outbound_click' or 'ott_click'
  if (urlStr) {
    if (urlStr.includes('crunchyroll.com')) return 'Crunchyroll';
    if (urlStr.includes('netflix.com')) return 'Netflix';
    if (urlStr.includes('primevideo.com') || urlStr.includes('amazon.in') || urlStr.includes('amazon.com')) {
      return 'Prime Video';
    }
    if (urlStr.includes('hotstar.com') || urlStr.includes('jiocinema.com') || urlStr.includes('jiohotstar.com')) {
      return 'JioHotstar';
    }
    if (urlStr.includes('sonyliv.com')) return 'Sony LIV';
    if (urlStr.includes('zee5.com')) return 'ZEE5';
    if (urlStr.includes('bilibili.tv') || urlStr.includes('bilibili.com')) return 'Bilibili';
    if (urlStr.includes('youtube.com') || urlStr.includes('youtu.be')) return 'YouTube';
  }

  return stripped || 'External Link';
}

/**
 * Canonicalizes an outbound OTT URL so duplicate links with trailing slashes, `#...` fragments,
 * or tracking params (`utm_*`, `si`, `feature`, `fbclid`) merge into a single row while preserving
 * essential params (`v`, `list`, `q`, `search_query`, `k`, `id`).
 */
const ESSENTIAL_QUERY_PARAMS = new Set([
  'v',
  'list',
  'q',
  'search_query',
  'k',
  'id',
  'title',
  'jbv',
]);

export function canonicalizeOutboundUrl(rawUrl: unknown): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    let host = parsed.hostname.toLowerCase();
    // Normalize bare youtube.com / crunchyroll.com / netflix.com to www. for consistent merging
    if (host === 'youtube.com' || host === 'crunchyroll.com' || host === 'netflix.com' || host === 'primevideo.com') {
      host = `www.${host}`;
    }

    let pathname = parsed.pathname.replace(/\/+$/, '');
    if (!pathname) pathname = '';

    const keptParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((val, key) => {
      const lowerKey = key.toLowerCase();
      if (
        ESSENTIAL_QUERY_PARAMS.has(lowerKey) &&
        val.trim() !== ''
      ) {
        // Normalize whitespace inside search query params (`?q=` / `?k=`)
        const normVal =
          lowerKey === 'q' || lowerKey === 'k' || lowerKey === 'search_query'
            ? val.trim().replace(/\s+/g, ' ')
            : val.trim();
        keptParams.push([lowerKey, normVal]);
      }
    });

    keptParams.sort((a, b) => a[0].localeCompare(b[0]));
    const searchParams = new URLSearchParams();
    for (const [k, v] of keptParams) {
      searchParams.set(k, v);
    }
    const queryString = searchParams.toString();
    return `${protocol}//${host}${pathname}${queryString ? `?${queryString}` : ''}`;
  } catch {
    return trimmed.replace(/#.*$/, '').replace(/\/+$/, '');
  }
}

/**
 * Extracts a human-readable anime title hint from an OTT search/watch URL when no explicit
 * anime_title was stored on a legacy click event (e.g. `?q=Solo+Leveling` or `/series/G.../jujutsu-kaisen`).
 */
export function inferAnimeTitleFromOutboundUrl(rawUrl: unknown): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    for (const key of ['q', 'k', 'search_query', 'title']) {
      const val = parsed.searchParams.get(key);
      if (val && val.trim().length >= 2) {
        return val
          .trim()
          .replace(/\b(?:hindi|tamil|telugu|dub|anime|muse india|ani-one)\b/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
      }
    }
    // Check Crunchyroll /series/<id>/<slug>
    const crMatch = parsed.pathname.match(/\/series\/[^/]+\/([a-z0-9-]+)/i);
    if (crMatch && crMatch[1]) {
      return crMatch[1]
        .split('-')
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
  } catch {
    // ignore
  }
  return null;
}

export type TrafficSourceChannel =
  | 'Direct'
  | 'Google Search'
  | 'Telegram'
  | 'YouTube'
  | 'Instagram'
  | 'Other';

/**
 * Categorizes a session's referrer URL and optional utm_source into one of the 6 clean channels:
 * 'Direct' | 'Google Search' | 'Telegram' | 'YouTube' | 'Instagram' | 'Other'.
 */
export function categorizeTrafficSource(
  rawReferrer: unknown,
  rawUtmSource?: unknown,
  selfHostname?: string
): TrafficSourceChannel {
  const utm = String(rawUtmSource || '').trim().toLowerCase();
  const ref = String(rawReferrer || '').trim();
  const refLower = ref.toLowerCase();

  // 1. Check explicit UTM source first
  if (utm) {
    if (utm.includes('google')) return 'Google Search';
    if (utm.includes('telegram') || utm === 'tg') return 'Telegram';
    if (utm.includes('youtube') || utm === 'yt') return 'YouTube';
    if (utm.includes('instagram') || utm === 'ig' || utm === 'insta') return 'Instagram';
    if (utm === 'direct' || utm === 'none') return 'Direct';
    return 'Other';
  }

  // 2. Empty or 'direct' referrer
  if (!ref || refLower === 'direct' || refLower === 'null' || refLower === 'undefined') {
    return 'Direct';
  }

  // 3. Parse referrer URL hostname if possible
  let host = refLower;
  try {
    if (/^https?:\/\//i.test(ref)) {
      host = new URL(ref).hostname.toLowerCase();
    }
  } catch {
    host = refLower;
  }

  // Same-site navigation counts as Direct
  if (
    (selfHostname && host === selfHostname.toLowerCase()) ||
    host.includes('anidub') ||
    host === 'localhost' ||
    host.startsWith('127.0.0.1')
  ) {
    return 'Direct';
  }

  if (host.includes('google.') || refLower.includes('google.com') || refLower.includes('google.co.in')) {
    return 'Google Search';
  }
  if (
    host.includes('t.me') ||
    host.includes('telegram.org') ||
    host.includes('telegram.me') ||
    refLower.includes('telegram')
  ) {
    return 'Telegram';
  }
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    return 'YouTube';
  }
  if (host.includes('instagram.com') || host.includes('l.instagram.com')) {
    return 'Instagram';
  }

  return 'Other';
}

/**
 * Formats raw event codes (`clicked_crunchyroll`, `search_query`, `dub_language_filter`, etc.)
 * into clean human-readable labels and badge styles for the Live Action Feed.
 */
export function formatAnalyticsEventBadge(
  rawEventType: unknown,
  rawTargetOrPlatform?: unknown
): { label: string; category: 'ott' | 'search' | 'filter' | 'engagement' } {
  const type = String(rawEventType || '').trim().toLowerCase();
  const target = String(rawTargetOrPlatform || '').trim();

  if (type === 'clicked_crunchyroll') {
    return { label: 'Crunchyroll Click', category: 'ott' };
  }
  if (type === 'clicked_netflix') {
    return { label: 'Netflix Click', category: 'ott' };
  }
  if (type === 'clicked_prime_video' || type === 'clicked_prime') {
    return { label: 'Prime Video Click', category: 'ott' };
  }
  if (type === 'clicked_jiocinema' || type === 'clicked_jiohotstar') {
    return { label: 'JioHotstar Click', category: 'ott' };
  }
  if (type === 'clicked_youtube') {
    return { label: 'YouTube Click', category: 'ott' };
  }
  if (type === 'clicked_bilibili') {
    return { label: 'Bilibili Click', category: 'ott' };
  }
  if (type === ' clicked_sonyliv' || type === 'clicked_sonyliv') {
    return { label: 'Sony LIV Click', category: 'ott' };
  }
  if (type === 'ott_click' || type === 'outbound_click' || type.startsWith('clicked_')) {
    const canonical = normalizeCanonicalOttPlatform(target || type.replace(/^clicked_/, ''), target);
    if (canonical && canonical !== 'External Link') {
      return { label: `${canonical} Click`, category: 'ott' };
    }
    return { label: 'OTT Outbound Click', category: 'ott' };
  }
  if (type === 'search_query' || type === 'search') {
    return { label: 'Search', category: 'search' };
  }
  if (type === 'dub_language_filter' || type === 'language_filter' || type.includes('filter')) {
    return { label: 'Language Filter', category: 'filter' };
  }
  if (type === 'watchlist_add') {
    return { label: 'Library Save', category: 'engagement' };
  }
  if (type === 'anime_detail_view') {
    return { label: 'Anime View', category: 'engagement' };
  }
  if (type === 'translation_request') {
    return { label: 'Synopsis Translation', category: 'engagement' };
  }

  const humanized = type
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
  return { label: humanized || 'Interaction', category: 'engagement' };
}

/**
 * Formats an ISO or SQLite UTC datetime string (`YYYY-MM-DD HH:MM:SS` or ISO-8601)
 * into a concise relative timestamp (`just now`, `2m ago`, `1h ago`, `3d ago`).
 */
export function formatRelativeTimeAgo(rawTimestamp: unknown, nowMs: number = Date.now()): string {
  const raw = String(rawTimestamp || '').trim();
  if (!raw) return 'just now';

  // Normalize SQLite UTC `YYYY-MM-DD HH:MM:SS` to ISO UTC `YYYY-MM-DDTHH:MM:SSZ`
  const isoCandidate =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
      ? `${raw.replace(' ', 'T')}Z`
      : raw;

  const parsedMs = Date.parse(isoCandidate);
  if (Number.isNaN(parsedMs)) return 'just now';

  const diffSeconds = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
  if (diffSeconds < 45) return 'just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
}

/**
 * Normalizes a search query for zero-result missing anime tracking:
 * trims, collapses internal whitespace, and lowercases.
 * Enforces the minimum 4-character threshold to prevent 1-3 char typing fragments.
 */
export function normalizeMissingSearchQuery(rawQuery: unknown): string | null {
  if (rawQuery === null || rawQuery === undefined) return null;
  const normalized = String(rawQuery)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (normalized.length < 4) return null;
  return normalized.slice(0, 120);
}

/**
 * Retrieves or captures the current tab's initial `utm_source` parameter if present.
 */
export function getSessionUtmSource(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search || '');
    const fromUrl = params.get('utm_source')?.trim();
    if (fromUrl) {
      sessionStorage.setItem(SESSION_UTM_STORAGE_KEY, fromUrl);
      return fromUrl;
    }
    return sessionStorage.getItem(SESSION_UTM_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Retrieves or lazily creates a persistent session ID for the current browser tab session
 */
export function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') {
    return `sess_server_${Date.now().toString(36)}`;
  }
  try {
    let sessionId = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!sessionId) {
      const entropy = Math.random().toString(36).substring(2, 10);
      sessionId = `sess_${Date.now().toString(36)}_${entropy}`;
      sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
    }
    return sessionId;
  } catch {
    return `sess_${Date.now().toString(36)}_fallback`;
  }
}

/**
 * Returns false if the exact same path was already reported as a pageview within 10 seconds.
 */
export function shouldSendPageview(path: string, nowMs: number = Date.now()): boolean {
  const normalizedPath = String(path || '/').trim() || '/';
  const prevMs = recentPageviews.get(normalizedPath);
  if (prevMs !== undefined && nowMs - prevMs < PAGEVIEW_DEDUPE_WINDOW_MS) {
    return false;
  }
  return true;
}

export function recordPageviewSent(path: string, nowMs: number = Date.now()): void {
  const normalizedPath = String(path || '/').trim() || '/';
  if (recentPageviews.size > 100) {
    for (const [k, ts] of recentPageviews.entries()) {
      if (nowMs - ts >= PAGEVIEW_DEDUPE_WINDOW_MS) {
        recentPageviews.delete(k);
      }
    }
  }
  recentPageviews.set(normalizedPath, nowMs);
}

/**
 * Returns true if at least SESSION_HEARTBEAT_INTERVAL_MS (3 minutes) have elapsed
 * since the last session heartbeat ping in this browser tab.
 */
export function shouldSendSessionHeartbeat(nowMs: number = Date.now()): boolean {
  let lastMs = lastHeartbeatFallbackMs;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(SESSION_HEARTBEAT_STORAGE_KEY);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > lastMs) {
          lastMs = parsed;
        }
      }
    }
  } catch {
    // Ignore storage restriction
  }
  return nowMs - lastMs >= SESSION_HEARTBEAT_INTERVAL_MS;
}

export function markSessionHeartbeatSent(nowMs: number = Date.now()): void {
  lastHeartbeatFallbackMs = nowMs;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_HEARTBEAT_STORAGE_KEY, String(nowMs));
    }
  } catch {
    // Ignore storage restriction
  }
}

/**
 * Sends an analytics telemetry beacon or keepalive fetch to the Cloudflare Edge API.
 * Automatically skips `/admin` and `/admin/*` paths and active admin sessions.
 */
export function sendAnalyticsPayload(
  payload: Partial<TrackPayload>,
  options?: { preferBeacon?: boolean; nowMs?: number }
): boolean {
  const nowMs = options?.nowMs ?? Date.now();
  const payloadType = payload.type || 'pageview';
  const resolvedPath =
    payload.path ??
    (typeof window !== 'undefined' && window.location ? window.location.pathname : '/');

  // Never record public visitor analytics on /admin* paths or when an admin session is active
  if (
    adminSessionActiveFlag ||
    payload.isAdmin ||
    isAdminAnalyticsPath(resolvedPath) ||
    (typeof window !== 'undefined' &&
      window.location &&
      isAdminAnalyticsPath(window.location.pathname))
  ) {
    return false;
  }

  // Client-side 10s pageview deduplication guard
  if (payloadType === 'pageview') {
    if (!shouldSendPageview(resolvedPath, nowMs)) {
      return false;
    }
    recordPageviewSent(resolvedPath, nowMs);
  }

  // Client-side 3-minute heartbeat throttle
  if (payloadType === 'ping') {
    if (!shouldSendSessionHeartbeat(nowMs)) {
      return false;
    }
    markSessionHeartbeatSent(nowMs);
  }

  if (!customTransportForTests && typeof window === 'undefined') return false;

  const sessionId = payload.sessionId || getOrCreateSessionId();
  const utmSource = payload.utmSource !== undefined ? payload.utmSource : getSessionUtmSource();
  const fullPayload: TrackPayload = {
    sessionId,
    type: payloadType,
    ...(payloadType === 'pageview' || payloadType === 'pageview_update'
      ? { path: resolvedPath }
      : {}),
    clerkUserId: payload.clerkUserId || null,
    timeSpentSeconds: payload.timeSpentSeconds || 0,
    maxScrollDepth: payload.maxScrollDepth || 0,
    eventType: payload.eventType,
    targetId: payload.targetId,
    animeId: payload.animeId || null,
    animeTitle: payload.animeTitle || null,
    events: payload.events,
    referrer:
      payload.referrer !== undefined
        ? payload.referrer
        : typeof document !== 'undefined'
        ? document.referrer || 'direct'
        : 'direct',
    ...(utmSource ? { utmSource } : {}),
    metadata: payload.metadata,
  };

  if (customTransportForTests) {
    return customTransportForTests(fullPayload, Boolean(options?.preferBeacon));
  }

  const jsonStr = JSON.stringify(fullPayload);

  // 1. Try navigator.sendBeacon (ideal for unload, visibilitychange, and background dispatch)
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      const blob = new Blob([jsonStr], { type: 'text/plain;charset=UTF-8' });
      const queued = navigator.sendBeacon('/api/track', blob);
      if (queued) return true;
    }
  } catch {
    // Fall back to keepalive fetch
  }

  // 2. Fetch with keepalive fallback
  try {
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: jsonStr,
      keepalive: true,
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/**
 * Flushes all queued non-critical UI interaction events in a single batched POST /api/track call.
 */
export function flushAnalyticsEventQueue(preferBeacon: boolean = false): number {
  if (eventFlushTimer !== null) {
    clearTimeout(eventFlushTimer);
    eventFlushTimer = null;
  }
  if (eventQueue.length === 0) return 0;

  if (
    adminSessionActiveFlag ||
    (typeof window !== 'undefined' &&
      window.location &&
      isAdminAnalyticsPath(window.location.pathname))
  ) {
    eventQueue = [];
    return 0;
  }

  const batch = eventQueue.slice(0, MAX_QUEUED_ANALYTICS_EVENTS);
  const clerkUserId = eventQueueClerkUserId;
  eventQueue = eventQueue.slice(batch.length);

  sendAnalyticsPayload(
    {
      type: 'event',
      clerkUserId,
      events: batch,
    },
    { preferBeacon }
  );

  if (eventQueue.length > 0 && eventFlushTimer === null) {
    eventFlushTimer = setTimeout(() => {
      flushAnalyticsEventQueue(false);
    }, EVENT_BATCH_FLUSH_INTERVAL_MS);
  }

  return batch.length;
}

/**
 * Public helper to log non-critical custom UI events (e.g., clicked_crunchyroll, filter_click, search).
 * Queues events in memory and flushes at most once every 15 seconds (or immediately on
 * visibilitychange/pagehide via beacon) to protect D1 free-tier write quotas.
 */
export function trackAnalyticsEvent(
  eventType: string,
  targetId?: string,
  clerkUserId?: string | null,
  animeMeta?: { animeId?: string | number | null; animeTitle?: string | null }
): void {
  const cleanType = String(eventType || '').trim();
  if (!cleanType) return;

  // Never log events inside /admin* routes or when an admin session is active
  if (
    adminSessionActiveFlag ||
    (typeof window !== 'undefined' &&
      window.location &&
      isAdminAnalyticsPath(window.location.pathname))
  ) {
    return;
  }

  if (clerkUserId) {
    eventQueueClerkUserId = clerkUserId;
  }

  const normalizedTarget =
    cleanType.startsWith('clicked_') || cleanType === 'outbound_click'
      ? canonicalizeOutboundUrl(targetId || '')
      : targetId || '';

  eventQueue.push({
    eventType: cleanType,
    targetId: normalizedTarget,
    ...(animeMeta?.animeId ? { animeId: String(animeMeta.animeId) } : {}),
    ...(animeMeta?.animeTitle ? { animeTitle: String(animeMeta.animeTitle) } : {}),
  });

  if (eventQueue.length >= MAX_QUEUED_ANALYTICS_EVENTS) {
    flushAnalyticsEventQueue(false);
    return;
  }

  if (eventFlushTimer === null) {
    eventFlushTimer = setTimeout(() => {
      flushAnalyticsEventQueue(false);
    }, EVENT_BATCH_FLUSH_INTERVAL_MS);
  }
}

export function getPendingAnalyticsEventCount(): number {
  return eventQueue.length;
}

/**
 * Test helper for deterministic verification of client-side deduplication and batching.
 */
export function setAnalyticsTransportForTests(
  transport: ((payload: TrackPayload, useBeacon: boolean) => boolean) | null
): void {
  customTransportForTests = transport;
}

export function resetAnalyticsClientStateForTests(): void {
  recentPageviews.clear();
  lastHeartbeatFallbackMs = 0;
  eventQueue = [];
  eventQueueClerkUserId = null;
  adminSessionActiveFlag = false;
  if (eventFlushTimer !== null) {
    clearTimeout(eventFlushTimer);
    eventFlushTimer = null;
  }
  customTransportForTests = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SESSION_HEARTBEAT_STORAGE_KEY);
      sessionStorage.removeItem(SESSION_UTM_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

/**
 * Compute current page scroll percentage safely (0 - 100)
 */
export function calculateScrollDepth(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 0;
  try {
    const doc = document.documentElement;
    const body = document.body;
    const scrollTop = window.scrollY || doc.scrollTop || body.scrollTop || 0;
    const scrollHeight = Math.max(doc.scrollHeight, body.scrollHeight) - window.innerHeight;
    if (scrollHeight <= 0) return 100;
    const pct = Math.round((scrollTop / scrollHeight) * 100);
    return Math.max(0, Math.min(100, pct));
  } catch {
    return 0;
  }
}

/**
 * Computes percentage of unique devices/visitors bounded safely between 0 and 100
 */
export function calculateDevicePercentage(count: number, totalUniqueVisitors: number): number {
  if (!totalUniqueVisitors || totalUniqueVisitors <= 0 || !count || count <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((count / totalUniqueVisitors) * 100)));
}
