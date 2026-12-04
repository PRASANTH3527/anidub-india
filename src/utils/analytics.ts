/**
 * Enterprise Custom Web Analytics Utility (God Mode)
 * Privacy-first telemetry built strictly with Cloudflare Edge headers, D1 database, and Clerk Auth.
 * NO Google Analytics or external telemetry trackers.
 *
 * Phase 3 Free-Tier D1 Protection:
 * - 10s client-side pageview deduplication (prevents StrictMode & rapid re-render duplicate writes)
 * - 3-minute session heartbeat throttling via sessionStorage timestamp gate
 * - 15s in-memory batching of non-critical UI interaction events with visibilitychange/pagehide beacon flush
 */

const SESSION_STORAGE_KEY = 'anidub_analytics_session_id';
const SESSION_HEARTBEAT_STORAGE_KEY = 'anidub_analytics_last_heartbeat_at';

export const PAGEVIEW_DEDUPE_WINDOW_MS = 10_000;
export const SESSION_HEARTBEAT_INTERVAL_MS = 180_000; // 3 minutes
export const EVENT_BATCH_FLUSH_INTERVAL_MS = 15_000; // 15 seconds
export const MAX_QUEUED_ANALYTICS_EVENTS = 25;

export interface QueuedAnalyticsEvent {
  eventType: string;
  targetId?: string;
}

export interface TrackPayload {
  sessionId: string;
  type: 'pageview' | 'pageview_update' | 'event' | 'ping';
  path?: string;
  clerkUserId?: string | null;
  timeSpentSeconds?: number;
  maxScrollDepth?: number;
  eventType?: string;
  targetId?: string;
  events?: QueuedAnalyticsEvent[];
  referrer?: string;
  metadata?: Record<string, any>;
}

const recentPageviews = new Map<string, number>();
let lastHeartbeatFallbackMs = 0;
let eventQueue: QueuedAnalyticsEvent[] = [];
let eventQueueClerkUserId: string | null = null;
let eventFlushTimer: ReturnType<typeof setTimeout> | null = null;
let customTransportForTests: ((payload: TrackPayload, useBeacon: boolean) => boolean) | null = null;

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
 * Sends an analytics telemetry beacon or keepalive fetch to the Cloudflare Edge API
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
    events: payload.events,
    referrer:
      payload.referrer !== undefined
        ? payload.referrer
        : typeof document !== 'undefined'
        ? document.referrer || 'direct'
        : 'direct',
    metadata: payload.metadata,
  };

  if (customTransportForTests) {
    return customTransportForTests(fullPayload, Boolean(options?.preferBeacon));
  }

  const jsonStr = JSON.stringify(fullPayload);

  // 1. Try navigator.sendBeacon (ideal for unload, visibilitychange, and background dispatch)
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      // Send as text/plain blob for guaranteed cross-browser CORS delivery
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

  // If more remained beyond max batch size, schedule next flush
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
  clerkUserId?: string | null
): void {
  const cleanType = String(eventType || '').trim();
  if (!cleanType) return;

  if (clerkUserId) {
    eventQueueClerkUserId = clerkUserId;
  }

  eventQueue.push({
    eventType: cleanType,
    targetId: targetId || '',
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
  if (eventFlushTimer !== null) {
    clearTimeout(eventFlushTimer);
    eventFlushTimer = null;
  }
  customTransportForTests = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SESSION_HEARTBEAT_STORAGE_KEY);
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
