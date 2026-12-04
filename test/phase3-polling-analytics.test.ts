import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handleCommunityRoutes } from '../src/server/routes/communityRoutes';
import {
  handleAnalyticsRoutes,
  isAnalyticsBotUserAgent,
  clearAnalyticsDedupeStateForTests,
} from '../src/server/routes/analyticsRoutes';
import { createDmAndNotificationRouteHandler } from '../functions/api/social/dmAndNotificationRoutes';
import {
  NOTIFICATION_POLL_INTERVAL_MS,
  NOTIFICATION_FOCUS_STALE_MS,
  shouldPollNotifications,
  shouldRefreshNotificationsOnFocus,
} from '../src/context/NotificationContext';
import {
  ADAPTIVE_POLL_ACTIVE_MS,
  ADAPTIVE_POLL_QUIET_MS,
  ADAPTIVE_POLL_DEEP_IDLE_MS,
  DM_INBOX_POLL_INTERVAL_MS,
  computeAdaptivePollIntervalMs,
  AdaptivePoller,
} from '../src/utils/adaptivePolling';
import {
  sendAnalyticsPayload,
  trackAnalyticsEvent,
  flushAnalyticsEventQueue,
  getPendingAnalyticsEventCount,
  setAnalyticsTransportForTests,
  resetAnalyticsClientStateForTests,
  SESSION_HEARTBEAT_INTERVAL_MS,
  type TrackPayload,
} from '../src/utils/analytics';
import {
  checkFreeTierWriteRateLimit,
  clearFreeTierWriteRateStore,
  clearAnalyticsRateLimitStore,
  buildRateLimitHeaders,
} from '../src/utils/rateLimiter';

function createJsonResponse(
  data: unknown,
  status = 200,
  _request?: Request,
  extraHeaders?: Record<string, string>
) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(extraHeaders || {}),
    },
  });
}

// ============================================================================
// 1. Notification SSE Kill & Signed-Out Guest Zero-Request Protection
// ============================================================================

test('Phase 3.1: legacy GET /api/notifications/stream returns 410 Gone JSON to break SSE reconnect loops', async () => {
  const req = new Request('https://anidub.in/api/notifications/stream', { method: 'GET' });
  const res = await handleCommunityRoutes({
    request: req,
    env: {} as any,
    url: new URL(req.url),
    path: '/api/notifications/stream',
    method: 'GET',
    jsonResponse: createJsonResponse as any,
  });

  assert.ok(res);
  assert.equal(res.status, 410);
  assert.equal(res.headers.get('Content-Type')?.includes('application/json'), true);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=3600');
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.ok, false);
  assert.equal(body.gone, true);
});

test('Phase 3.2: NotificationContext removes EventSource 4s loop and gates all polling strictly on signed-in + visible + online', () => {
  const ctxSource = fs.readFileSync(
    path.join(process.cwd(), 'src/context/NotificationContext.tsx'),
    'utf-8'
  );
  assert.equal(ctxSource.includes('new EventSource'), false);
  assert.equal(ctxSource.includes('connectSSE'), false);
  assert.ok(NOTIFICATION_POLL_INTERVAL_MS >= 60_000 && NOTIFICATION_POLL_INTERVAL_MS <= 90_000);
  assert.equal(NOTIFICATION_FOCUS_STALE_MS, 30_000);

  // Guests (signed out) must trigger 0 polling requests
  assert.equal(
    shouldPollNotifications({ isSignedIn: false, isVisible: true, isOnline: true }),
    false
  );
  // Hidden tab or offline must pause polling (0 requests)
  assert.equal(
    shouldPollNotifications({ isSignedIn: true, isVisible: false, isOnline: true }),
    false
  );
  assert.equal(
    shouldPollNotifications({ isSignedIn: true, isVisible: true, isOnline: false }),
    false
  );
  // Signed-in + visible + online -> allowed
  assert.equal(
    shouldPollNotifications({ isSignedIn: true, isVisible: true, isOnline: true }),
    true
  );

  // Focus refresh only when stale (> 30s) and signed in
  assert.equal(
    shouldRefreshNotificationsOnFocus({
      isSignedIn: true,
      isVisible: true,
      isOnline: true,
      lastFetchedAtMs: 100_000,
      nowMs: 115_000, // 15s elapsed -> fresh, skip
    }),
    false
  );
  assert.equal(
    shouldRefreshNotificationsOnFocus({
      isSignedIn: true,
      isVisible: true,
      isOnline: true,
      lastFetchedAtMs: 100_000,
      nowMs: 135_000, // 35s elapsed -> stale, refresh
    }),
    true
  );
  assert.equal(
    shouldRefreshNotificationsOnFocus({
      isSignedIn: false,
      isVisible: true,
      isOnline: true,
      lastFetchedAtMs: 0,
      nowMs: 500_000,
    }),
    false
  );
});

test('Phase 3.3: GET /api/social/notifications?summary_only=1 requires auth and runs only 1 lightweight COUNT query', async () => {
  const executedSql: string[] = [];
  const mockDb = {
    prepare(sql: string) {
      executedSql.push(sql.trim());
      return {
        bind() {
          return this;
        },
        async first() {
          return { cnt: 7 };
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { meta: { changes: 0 } };
        },
      };
    },
  };

  // Unauthenticated guest -> 401
  const guestHandler = createDmAndNotificationRouteHandler({
    getAuth: async () => ({ authenticated: false, userId: null, isAdmin: false }) as any,
  });
  const guestReq = new Request('https://anidub.in/api/social/notifications?summary_only=1');
  const guestRes = await guestHandler({
    request: guestReq,
    env: { DB: mockDb } as any,
    url: new URL(guestReq.url),
    path: '/api/social/notifications',
    method: 'GET',
    jsonResponse: createJsonResponse as any,
  });
  assert.ok(guestRes);
  assert.equal(guestRes.status, 401);
  assert.equal(executedSql.length, 0);

  // Signed-in user -> 200 with ONLY 1 COUNT query and private no-store header
  const authHandler = createDmAndNotificationRouteHandler({
    getAuth: async () => ({ authenticated: true, userId: 'user_phase3_1', isAdmin: false }) as any,
  });
  const authReq = new Request('https://anidub.in/api/social/notifications?summary_only=1');
  const authRes = await authHandler({
    request: authReq,
    env: { DB: mockDb } as any,
    url: new URL(authReq.url),
    path: '/api/social/notifications',
    method: 'GET',
    jsonResponse: createJsonResponse as any,
  });
  assert.ok(authRes);
  assert.equal(authRes.status, 200);
  assert.equal(authRes.headers.get('Cache-Control'), 'private, no-store');
  const data = (await authRes.json()) as Record<string, unknown>;
  assert.equal(data.ok, true);
  assert.equal(data.summaryOnly, true);
  assert.equal(data.unreadCount, 7);
  assert.equal(executedSql.length, 1);
  assert.ok(executedSql[0].includes('COUNT(*)'));
});

// ============================================================================
// 2. Adaptive Visibility-Aware Chat & DM Polling
// ============================================================================

test('Phase 3.4: AdaptivePoller backs off 5s -> 12s -> 28s, resets to 5s on activity, and pauses when hidden or offline', async () => {
  assert.equal(computeAdaptivePollIntervalMs(0), ADAPTIVE_POLL_ACTIVE_MS);
  assert.equal(computeAdaptivePollIntervalMs(59_999), 5_000);
  assert.equal(computeAdaptivePollIntervalMs(60_000), ADAPTIVE_POLL_QUIET_MS);
  assert.equal(computeAdaptivePollIntervalMs(179_999), 12_000);
  assert.equal(computeAdaptivePollIntervalMs(180_000), ADAPTIVE_POLL_DEEP_IDLE_MS);
  assert.ok(DM_INBOX_POLL_INTERVAL_MS >= 20_000 && DM_INBOX_POLL_INTERVAL_MS <= 30_000);

  let fakeNow = 1_000_000;
  let hidden = false;
  let online = true;
  let pollCalls = 0;
  let nextPollHasNewMessage = false;

  let nextTimerId = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();

  const poller = new AdaptivePoller({
    onPoll: async () => {
      pollCalls += 1;
      const hadNew = nextPollHasNewMessage;
      nextPollHasNewMessage = false;
      return hadNew;
    },
    now: () => fakeNow,
    isHidden: () => hidden,
    isOnline: () => online,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      scheduled.set(id, { fn, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeoutFn: (id) => {
      scheduled.delete(id as unknown as number);
    },
  });

  const fireNextTimer = async () => {
    const firstEntry = scheduled.entries().next().value;
    assert.ok(firstEntry, 'Expected a scheduled timer');
    const [id, entry] = firstEntry;
    scheduled.delete(id);
    entry.fn();
    // Flush microtasks for async onPoll
    await Promise.resolve();
    await Promise.resolve();
  };

  poller.start(false);
  assert.equal(poller.getScheduledDelayMs(), 5_000);

  // Advance 70s without new messages -> backs off to 12s
  fakeNow += 70_000;
  await fireNextTimer();
  assert.equal(pollCalls, 1);
  assert.equal(poller.getScheduledDelayMs(), 12_000);

  // Advance another 130s (total 200s idle) -> backs off to 28s
  fakeNow += 130_000;
  await fireNextTimer();
  assert.equal(pollCalls, 2);
  assert.equal(poller.getScheduledDelayMs(), 28_000);

  // User types / sends / reacts / focuses -> immediately resets scheduled delay to 5s
  poller.recordActivity();
  assert.equal(poller.getScheduledDelayMs(), 5_000);

  // Tab hidden -> cancels pending timer, 0 polls while hidden
  hidden = true;
  poller.handleVisibilityChange();
  assert.equal(poller.isPaused(), true);
  assert.equal(scheduled.size, 0);
  assert.equal(poller.getScheduledDelayMs(), null);

  // Tab returns to visible -> triggers 1 immediate sync and resumes 5s schedule
  hidden = false;
  poller.handleVisibilityChange();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pollCalls, 3);
  assert.equal(poller.getScheduledDelayMs(), 5_000);

  // Offline -> pauses completely (0 timers)
  online = false;
  poller.handleOffline();
  assert.equal(poller.isPaused(), true);
  assert.equal(scheduled.size, 0);

  // Back online -> syncs once immediately
  online = true;
  poller.handleOnline();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pollCalls, 4);

  // Incoming new message during quiet period resets cadence back to 5s
  fakeNow += 90_000;
  nextPollHasNewMessage = true;
  await fireNextTimer();
  assert.equal(pollCalls, 5);
  assert.equal(poller.getScheduledDelayMs(), 5_000);

  poller.stop();
  assert.equal(scheduled.size, 0);
});

// ============================================================================
// 3. Analytics Bot Filtering, Deduplication, Session Throttling & Batching
// ============================================================================

test('Phase 3.5: POST /api/track ignores bot User-Agents with 0 D1 writes', async () => {
  clearAnalyticsDedupeStateForTests();
  clearAnalyticsRateLimitStore();

  let dbWrites = 0;
  const mockDb = {
    prepare() {
      dbWrites += 1;
      return {
        bind() {
          return this;
        },
        async run() {
          return { success: true };
        },
      };
    },
  };

  const botAgents = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/124.0.0.0 Safari/537.36',
    'curl/8.4.0',
    'Mozilla/5.0 (Linux; Android 11; moto g power) AppleWebKit/537.36 Chrome-Lighthouse',
  ];

  for (const ua of botAgents) {
    assert.equal(isAnalyticsBotUserAgent(ua), true, `Expected bot UA match: ${ua}`);
    const req = new Request('https://anidub.in/api/track', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': ua,
      },
      body: JSON.stringify({ sessionId: 'sess_bot_1', type: 'pageview', path: '/' }),
    });
    const res = await handleAnalyticsRoutes({
      request: req,
      env: { DB: mockDb } as any,
      url: new URL(req.url),
      path: '/api/track',
      method: 'POST',
      jsonResponse: createJsonResponse as any,
    });
    assert.ok(res);
    assert.equal(res.status, 200);
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(json.success, true);
    assert.equal(json.ignored, 'bot');
  }

  assert.equal(dbWrites, 0, 'Bot requests must execute zero D1 writes');
  assert.equal(
    isAnalyticsBotUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36'
    ),
    false
  );
});

test('Phase 3.6: POST /api/track deduplicates rapid pageviews within 10s, throttles session UPSERTs, and batches events', async () => {
  clearAnalyticsDedupeStateForTests();
  clearAnalyticsRateLimitStore();

  const sessionWrites: string[] = [];
  const pageviewWrites: string[] = [];
  const eventWrites: Array<{ eventType: string; targetId: string | null }> = [];
  let batchCalls = 0;

  const mockDb = {
    prepare(sql: string) {
      return {
        bind(...args: any[]) {
          return {
            _sql: sql,
            _args: args,
            async run() {
              if (sql.includes('INSERT INTO analytics_sessions')) {
                sessionWrites.push(String(args[0]));
              } else if (sql.includes('INSERT INTO analytics_pageviews')) {
                pageviewWrites.push(`${args[0]}:${args[1]}`);
              } else if (sql.includes('INSERT INTO analytics_events')) {
                eventWrites.push({ eventType: String(args[1]), targetId: args[2] ?? null });
              }
              return { success: true };
            },
          };
        },
      };
    },
    async batch(statements: Array<{ run: () => Promise<any> }>) {
      batchCalls += 1;
      for (const stmt of statements) {
        await stmt.run();
      }
      return [];
    },
  };

  const makeReq = (body: Record<string, unknown>) =>
    new Request('https://anidub.in/api/track', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0.0.0 Safari/537.36',
        'CF-Connecting-IP': '198.51.100.88',
      },
      body: JSON.stringify(body),
    });

  // 1st pageview -> writes 1 session + 1 pageview
  const res1 = await handleAnalyticsRoutes({
    request: makeReq({ sessionId: 'sess_dedupe_1', type: 'pageview', path: '/explore' }),
    env: { DB: mockDb } as any,
    url: new URL('https://anidub.in/api/track'),
    path: '/api/track',
    method: 'POST',
    jsonResponse: createJsonResponse as any,
  });
  assert.equal(res1?.status, 200);
  assert.equal(sessionWrites.length, 1);
  assert.equal(pageviewWrites.length, 1);

  // Rapid duplicate pageview within 10s -> skips BOTH session UPSERT and pageview INSERT
  const res2 = await handleAnalyticsRoutes({
    request: makeReq({ sessionId: 'sess_dedupe_1', type: 'pageview', path: '/explore' }),
    env: { DB: mockDb } as any,
    url: new URL('https://anidub.in/api/track'),
    path: '/api/track',
    method: 'POST',
    jsonResponse: createJsonResponse as any,
  });
  assert.equal(res2?.status, 200);
  const body2 = (await res2!.json()) as Record<string, unknown>;
  assert.equal(body2.deduplicated, true);
  assert.equal(body2.sessionWriteSkipped, true);
  assert.equal(sessionWrites.length, 1);
  assert.equal(pageviewWrites.length, 1);

  // Heartbeat ping -> must NOT create a fake pageview row and skips redundant session touch
  const res3 = await handleAnalyticsRoutes({
    request: makeReq({ sessionId: 'sess_dedupe_1', type: 'ping', path: '/explore' }),
    env: { DB: mockDb } as any,
    url: new URL('https://anidub.in/api/track'),
    path: '/api/track',
    method: 'POST',
    jsonResponse: createJsonResponse as any,
  });
  assert.equal(res3?.status, 200);
  assert.equal(pageviewWrites.length, 1);
  assert.equal(sessionWrites.length, 1);

  // Batched events -> inserted via single env.DB.batch() call
  const res4 = await handleAnalyticsRoutes({
    request: makeReq({
      sessionId: 'sess_dedupe_1',
      type: 'event',
      events: [
        { eventType: 'filter_click', targetId: 'Hindi' },
        { eventType: 'filter_click', targetId: 'Tamil' },
        { eventType: 'clicked_crunchyroll', targetId: 'https://crunchyroll.com/watch/1' },
      ],
    }),
    env: { DB: mockDb } as any,
    url: new URL('https://anidub.in/api/track'),
    path: '/api/track',
    method: 'POST',
    jsonResponse: createJsonResponse as any,
  });
  assert.equal(res4?.status, 200);
  assert.equal(batchCalls, 1);
  assert.equal(eventWrites.length, 3);
  assert.equal(pageviewWrites.length, 1);
});

test('Phase 3.7: Client analytics deduplicates rapid pageviews within 10s, throttles pings to 3m, and batches UI events', () => {
  resetAnalyticsClientStateForTests();
  const sent: Array<{ payload: TrackPayload; useBeacon: boolean }> = [];
  setAnalyticsTransportForTests((payload, useBeacon) => {
    sent.push({ payload, useBeacon });
    return true;
  });

  try {
    // 1. Pageview deduplication within 10s
    assert.equal(
      sendAnalyticsPayload({ type: 'pageview', path: '/schedule', sessionId: 's1' }, { nowMs: 10_000 }),
      true
    );
    assert.equal(
      sendAnalyticsPayload({ type: 'pageview', path: '/schedule', sessionId: 's1' }, { nowMs: 15_000 }),
      false
    );
    assert.equal(
      sendAnalyticsPayload({ type: 'pageview', path: '/schedule', sessionId: 's1' }, { nowMs: 21_000 }),
      true
    );
    assert.equal(sent.length, 2);

    // 2. Heartbeat ping throttling (3 minutes)
    assert.equal(
      sendAnalyticsPayload({ type: 'ping', sessionId: 's1' }, { nowMs: 500_000 }),
      true
    );
    assert.equal(
      sendAnalyticsPayload({ type: 'ping', sessionId: 's1' }, { nowMs: 560_000 }),
      false
    );
    assert.equal(
      sendAnalyticsPayload(
        { type: 'ping', sessionId: 's1' },
        { nowMs: 500_000 + SESSION_HEARTBEAT_INTERVAL_MS }
      ),
      true
    );
    assert.equal(sent.length, 4);

    // 3. Non-critical UI events batch into a single payload on flush
    trackAnalyticsEvent('filter_click', 'Hindi');
    trackAnalyticsEvent('filter_click', 'Crunchyroll');
    trackAnalyticsEvent('search_query', 'Naruto');
    trackAnalyticsEvent('clicked_netflix', 'https://netflix.com/title/1');
    assert.equal(getPendingAnalyticsEventCount(), 4);
    assert.equal(sent.length, 4, 'Queued events must not send 4 separate HTTP requests immediately');

    const flushedCount = flushAnalyticsEventQueue(true);
    assert.equal(flushedCount, 4);
    assert.equal(getPendingAnalyticsEventCount(), 0);
    assert.equal(sent.length, 5);
    assert.equal(sent[4].useBeacon, true);
    assert.equal(sent[4].payload.events?.length, 4);
  } finally {
    resetAnalyticsClientStateForTests();
  }
});

// ============================================================================
// 4. Lightweight Free-Tier Write Rate Guard
// ============================================================================

test('Phase 3.8: Free-tier per-isolate sliding-window write rate guard allows normal bursts and blocks spam with 429 headers', () => {
  clearFreeTierWriteRateStore();
  const req = new Request('https://anidub.in/api/community/posts', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': '203.0.113.55' },
  });

  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < 5; i++) {
    const res = checkFreeTierWriteRateLimit({
      request: req,
      bucket: 'test_posts',
      actorKey: 'user_spammer_1',
      maxRequests: 5,
      windowMs: 60_000,
      nowMs: baseNow + i * 1000,
    });
    assert.equal(res.allowed, true);
    assert.equal(res.remaining, 4 - i);
  }

  // 6th write within 60s -> blocked with Retry-After header
  const blocked = checkFreeTierWriteRateLimit({
    request: req,
    bucket: 'test_posts',
    actorKey: 'user_spammer_1',
    maxRequests: 5,
    windowMs: 60_000,
    nowMs: baseNow + 10_000,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 45 && blocked.retryAfterSeconds <= 60);

  const headers = buildRateLimitHeaders(blocked);
  assert.equal(headers['X-RateLimit-Limit'], '5');
  assert.equal(headers['X-RateLimit-Remaining'], '0');
  assert.ok(Number(headers['Retry-After']) >= 1);

  // After sliding window expires -> allowed again
  const recovered = checkFreeTierWriteRateLimit({
    request: req,
    bucket: 'test_posts',
    actorKey: 'user_spammer_1',
    maxRequests: 5,
    windowMs: 60_000,
    nowMs: baseNow + 61_000,
  });
  assert.equal(recovered.allowed, true);
});
