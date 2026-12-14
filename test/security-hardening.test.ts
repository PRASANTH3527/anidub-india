import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { onRequest as handleApiRequest } from '../functions/api/[[route]]';
import { onRequest as handlePagesMiddleware } from '../functions/_middleware';
import workerEntry from '../src/edge-entry';
import {
  getAuthorizedAdminEmail,
  getAuthorizedAdminEmails,
  validateAndRateLimitFeedback,
} from '../src/utils/auth';
import {
  sanitizePlainText,
  sanitizeSafeHttpUrl,
  safeJsonLdStringify,
  redactErrorForServerLog,
} from '../src/utils/securitySanitizer';
import {
  checkBotAbuseRequest,
  clearPublicWriteRateStore,
  enforcePublicWriteRateLimit,
  type RateLimitKvLike,
} from '../src/utils/rateLimiter';
import { validateDubReviewPayload, validateAnimeUserRatingPayload } from '../src/utils/animeDetailsV2';
import { buildStandardSecurityHeaders } from '../src/server/routes/shared';

function createMemoryKv(): RateLimitKvLike & {
  store: Map<string, string>;
  delete: (key: string) => Promise<void>;
} {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

function createFailingDb(rawSqlErrorMessage: string) {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async all() {
          throw new Error(rawSqlErrorMessage);
        },
        async first() {
          throw new Error(rawSqlErrorMessage);
        },
        async run() {
          throw new Error(rawSqlErrorMessage);
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Zero Client-Side Secret Exposure & Strict Admin Auth
// ---------------------------------------------------------------------------
test('Security 1: Zero VITE_ admin/secret exposure in vite.config.ts, .env.example, and server auth', async () => {
  const viteConfig = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf-8');
  const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf-8');
  const authSource = fs.readFileSync(path.join(process.cwd(), 'src/utils/auth.ts'), 'utf-8');

  // vite.config.ts must not inject admin emails or secrets into client bundle
  assert.equal(/VITE_ADMIN_EMAIL|NEXT_PUBLIC_ADMIN_EMAIL|ADMIN_EMAIL|CLERK_SECRET_KEY/.test(viteConfig), false);

  // .env.example must not define client-exposed admin or API secrets
  assert.equal(/^VITE_ADMIN_EMAIL=/m.test(envExample), false);
  assert.equal(/^NEXT_PUBLIC_ADMIN_EMAIL=/m.test(envExample), false);
  assert.equal(/^VITE_OMDB_API_KEY=/m.test(envExample), false);
  assert.match(envExample, /ADMIN_EMAILS=/);
  assert.match(envExample, /ADMIN_USER_IDS=/);

  // Server auth must never read VITE_ secret/admin keys
  assert.equal(authSource.includes('VITE_CLERK_SECRET_KEY'), false);
  assert.equal(authSource.includes('VITE_CLERK_JWT_KEY'), false);
  assert.equal(authSource.includes('VITE_ADMIN_EMAIL'), false);
  assert.equal(authSource.includes('VITE_ADMIN_USER_ID'), false);

  // Server allowlist supports ADMIN_EMAIL and comma-separated ADMIN_EMAILS while ignoring VITE_ADMIN_EMAIL
  assert.deepEqual(
    getAuthorizedAdminEmails({
      ADMIN_EMAIL: 'owner@anidub.in',
      ADMIN_EMAILS: 'mod1@anidub.in, "MOD2@anidub.in"',
      VITE_ADMIN_EMAIL: 'spoofed@evil.com',
    }),
    ['owner@anidub.in', 'mod1@anidub.in', 'mod2@anidub.in']
  );
  assert.equal(getAuthorizedAdminEmail({ VITE_ADMIN_EMAIL: 'spoofed@evil.com' }), '');

  // Centralized /api/admin/* gateway blocks unauthenticated callers on every admin path (even unknown ones)
  const adminPaths = [
    '/api/admin/pending',
    '/api/admin/export-csv',
    '/api/admin/activity-logs',
    '/api/admin/diagnostics/health',
    '/api/admin/unknown-secret-action',
  ];

  for (const adminPath of adminPaths) {
    const res = await handleApiRequest({
      request: new Request(`https://anidub.in${adminPath}`, {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 Chrome/125.0' },
      }),
      env: {
        DB: null,
        CLERK_SECRET_KEY: 'sk_test_dummy_for_unit_test',
        ADMIN_EMAILS: 'owner@anidub.in',
      },
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${adminPath}`);
    const body = (await res.json()) as { error?: string };
    assert.equal(String(body.error || '').includes('CLERK_SECRET_KEY'), false);
  }
});

// ---------------------------------------------------------------------------
// 2. SQL Injection Hardening (D1)
// ---------------------------------------------------------------------------
test('Security 2: Dynamic SQL identifiers are strictly allowlisted/validated across admin routes', () => {
  const phase35Source = fs.readFileSync(
    path.join(process.cwd(), 'src/server/routes/adminPhase35Routes.ts'),
    'utf-8'
  );
  const phase3Source = fs.readFileSync(
    path.join(process.cwd(), 'src/server/routes/adminPhase3Routes.ts'),
    'utf-8'
  );

  // adminPhase35Routes validates PRAGMA column names with SAFE_SQL_IDENTIFIER_RE
  assert.match(phase35Source, /SAFE_SQL_IDENTIFIER_RE/);
  // adminPhase3Routes validates backup table names against ALLOWED_BACKUP_TABLE_SET
  assert.match(phase3Source, /ALLOWED_BACKUP_TABLE_SET/);

  // Ensure no direct unparameterized interpolation of request body/query vars inside DB.prepare(...)
  const routeFiles = fs
    .readdirSync(path.join(process.cwd(), 'src/server/routes'))
    .filter((f) => f.endsWith('.ts'));

  for (const file of routeFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/server/routes', file), 'utf-8');
    assert.equal(
      /\.prepare\([^)]*\$\{(?:body|query|search|rawSearch|comment|message|username|bio|email)\b/.test(
        src
      ),
      false,
      `Found unsafe user interpolation inside DB.prepare in ${file}`
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Input Validation & XSS Sanitization
// ---------------------------------------------------------------------------
test('Security 3: XSS payloads, dangerous URIs, and JSON-LD breakouts are neutralized', () => {
  const xssPayload =
    '<script>alert(1)</script><img src=x onerror="fetch(\'https://evil.com\')">Hello <b>AniDub</b> javascript:alert(2)';
  const cleaned = sanitizePlainText(xssPayload, 200);
  assert.equal(cleaned.includes('<script'), false);
  assert.equal(cleaned.includes('<img'), false);
  assert.equal(cleaned.includes('onerror='), false);
  assert.equal(cleaned.includes('javascript:'), false);
  assert.equal(cleaned.includes('<'), false);
  assert.equal(cleaned.includes('>'), false);
  assert.ok(cleaned.includes('Hello AniDub'));

  // Length capping
  assert.equal(sanitizePlainText('A'.repeat(5000), 280).length, 280);

  // Safe URL validation
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeSafeHttpUrl('//evil.com/phish.png'), null);
  assert.equal(sanitizeSafeHttpUrl('https://user:pass@evil.com/a.png'), null);
  assert.equal(sanitizeSafeHttpUrl('https://cdn.anidub.in/avatar.png'), 'https://cdn.anidub.in/avatar.png');
  assert.equal(sanitizeSafeHttpUrl('/images/logo.png'), '/images/logo.png');

  // JSON-LD breakout escaping
  const serializedLd = safeJsonLdStringify({
    name: 'Test </script><script>alert("xss")</script>',
    description: 'Safe & Sound',
  });
  assert.equal(serializedLd.includes('</script>'), false);
  assert.ok(serializedLd.includes('\\u003c/script\\u003e'));
  assert.ok(serializedLd.includes('\\u0026'));

  // Dub review & rating validators sanitize XSS
  const dubReview = validateDubReviewPayload({
    dub_language: 'Tamil',
    voice_acting: 9,
    voice_casting: 8,
    translation_quality: 9,
    lip_sync: 8.5,
    emotional_delivery: 9.5,
    review_text: 'Great Tamil dub! <svg onload=alert(1)>evil</svg>',
  });
  assert.equal(dubReview.ok, true);
  assert.equal(String(dubReview.data?.review_text || '').includes('<svg'), false);
  assert.equal(String(dubReview.data?.review_text || '').includes('onload='), false);
  assert.ok(String(dubReview.data?.review_text || '').includes('Great Tamil dub!'));

  const ratingRes = validateAnimeUserRatingPayload({
    rating: 8.5,
    review_text: '<iframe src="javascript:alert(1)"></iframe>Loved it!',
  });
  assert.equal(ratingRes.ok, true);
  assert.equal(ratingRes.data?.review_text?.includes('<iframe'), false);
  assert.ok(ratingRes.data?.review_text?.includes('Loved it!'));

  // Feedback validator rejects script/event-handler payloads
  const feedbackRes = validateAndRateLimitFeedback(
    {
      name: 'Tester',
      email: 'tester@example.com',
      message: '<svg onload=alert(1)>Nice site</svg>',
    },
    '198.51.100.12',
    { store: new Map() }
  );
  assert.equal(feedbackRes.ok, false);
  assert.equal(feedbackRes.status, 400);
});

// ---------------------------------------------------------------------------
// 4. Strict CORS & Security Headers
// ---------------------------------------------------------------------------
test('Security 4: Strict CORS rejects evil origins on admin/mutating routes & security headers are attached', async () => {
  // Evil Origin on mutating POST route -> 403 Forbidden
  const evilPostRes = await handleApiRequest({
    request: new Request('https://anidub.in/api/feedback', {
      method: 'POST',
      headers: {
        Origin: 'https://evil-attacker.example',
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 Chrome/125.0',
      },
      body: JSON.stringify({ name: 'Test', message: 'Hello world from evil origin' }),
    }),
    env: { DB: null },
  });
  assert.equal(evilPostRes.status, 403);
  assert.notEqual(evilPostRes.headers.get('Access-Control-Allow-Origin'), '*');
  assert.notEqual(evilPostRes.headers.get('Access-Control-Allow-Origin'), 'https://evil-attacker.example');

  // Evil Origin on admin route -> 403 Forbidden
  const evilAdminRes = await handleApiRequest({
    request: new Request('https://anidub.in/api/admin/pending', {
      method: 'GET',
      headers: {
        Origin: 'https://evil-attacker.example',
        'User-Agent': 'Mozilla/5.0 Chrome/125.0',
      },
    }),
    env: { DB: null },
  });
  assert.equal(evilAdminRes.status, 403);

  // Verify all 4 security headers on API responses
  const apiRes = await handleApiRequest({
    request: new Request('https://anidub.in/api/config', {
      method: 'GET',
      headers: { Origin: 'https://anidub.in' },
    }),
    env: { DB: null },
  });
  assert.equal(apiRes.status, 200);
  assert.equal(apiRes.headers.get('Access-Control-Allow-Origin'), 'https://anidub.in');
  assert.equal(apiRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(apiRes.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(apiRes.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.ok(apiRes.headers.get('Content-Security-Policy'));

  // Verify all 4 security headers on HTML page middleware responses
  const pageRes = await handlePagesMiddleware({
    request: new Request('https://anidub.in/'),
    env: { DB: null },
    next: async () =>
      new Response('<!doctype html><html><head></head><body>OK</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  });
  assert.equal(pageRes.status, 200);
  assert.equal(pageRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(pageRes.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(pageRes.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  const pageCsp = pageRes.headers.get('Content-Security-Policy') || '';
  assert.ok(pageCsp.includes("default-src 'self'"));
  assert.ok(pageCsp.includes('clerk.accounts.dev'));
  assert.ok(pageCsp.includes('frame-ancestors'));

  // Verify Worker entry attaches standard security headers on JSON responses
  const workerRes = await workerEntry.fetch(new Request('https://anidub.in/api/config'), {
    DB: null,
  });
  assert.equal(workerRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(workerRes.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(workerRes.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.ok(buildStandardSecurityHeaders('page')['Content-Security-Policy']);
});

// ---------------------------------------------------------------------------
// 5. KV Rate Limiting & Bot / Scraper Protection
// ---------------------------------------------------------------------------
test('Security 5: Public write endpoints enforce KV rate limiting (429) and block malicious scrapers (403)', async () => {
  clearPublicWriteRateStore();
  const kv = createMemoryKv();
  const baseReq = () =>
    new Request('https://anidub.in/api/community/posts', {
      method: 'POST',
      headers: {
        'CF-Connecting-IP': '203.0.113.77',
        'User-Agent': 'Mozilla/5.0 Chrome/125.0',
      },
    });

  // Enforce low override threshold to test 429 behavior via KV bucket
  const r1 = await enforcePublicWriteRateLimit({
    request: baseReq(),
    path: '/api/community/posts',
    method: 'POST',
    kv,
    nowMs: 1_700_000_000_000,
    overridePolicy: { maxPerIp: 2, maxPerUser: 2, windowMs: 60_000 },
  });
  const r2 = await enforcePublicWriteRateLimit({
    request: baseReq(),
    path: '/api/community/posts',
    method: 'POST',
    kv,
    nowMs: 1_700_000_001_000,
    overridePolicy: { maxPerIp: 2, maxPerUser: 2, windowMs: 60_000 },
  });
  const r3 = await enforcePublicWriteRateLimit({
    request: baseReq(),
    path: '/api/community/posts',
    method: 'POST',
    kv,
    nowMs: 1_700_000_002_000,
    overridePolicy: { maxPerIp: 2, maxPerUser: 2, windowMs: 60_000 },
  });

  assert.equal(r1?.allowed, true);
  assert.equal(r2?.allowed, true);
  assert.equal(r3?.allowed, false);
  assert.ok((r3?.retryAfterSeconds ?? 0) >= 1);
  assert.ok(kv.store.size >= 1, 'Expected rate-limit counter to be persisted in KV');

  // End-to-end 429 test through [[route]].ts using ANIDUB_CACHE KV binding
  const endToEndKv = createMemoryKv();
  // Feedback submissions policy allows 10 requests/min per IP -> 11th request must return 429
  let lastStatus = 0;
  let retryAfter: string | null = null;
  for (let i = 0; i < 11; i++) {
    const res = await handleApiRequest({
      request: new Request('https://anidub.in/api/feedback', {
        method: 'POST',
        headers: {
          'CF-Connecting-IP': '198.51.100.200',
          'User-Agent': 'Mozilla/5.0 Chrome/125.0',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Test', message: 'Hi' }), // fails validation after passing rate limit
      }),
      env: { DB: null, ANIDUB_CACHE: endToEndKv as any },
    });
    lastStatus = res.status;
    retryAfter = res.headers.get('Retry-After');
  }
  assert.equal(lastStatus, 429);
  assert.ok(retryAfter && Number(retryAfter) >= 1);

  // Bot & malicious scraper User-Agent checks
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', { headers: { 'User-Agent': 'sqlmap/1.8' } }),
      '/api/anime'
    ).blocked,
    true
  );
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', { headers: { 'User-Agent': 'Scrapy/2.11.0' } }),
      '/api/anime'
    ).blocked,
    true
  );
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', { headers: { 'User-Agent': '' } }),
      '/api/anime'
    ).blocked,
    true
  );
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', { headers: { 'CF-Ray': '8abc123456-MAA' } }),
      '/api/anime'
    ).blocked,
    true
  );
  // Legitimate browsers and Googlebot are allowed
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0' },
      }),
      '/api/anime'
    ).blocked,
    false
  );
  assert.equal(
    checkBotAbuseRequest(
      new Request('https://anidub.in/api/anime', {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      }),
      '/api/anime'
    ).blocked,
    false
  );

  // End-to-end 403 for malicious scraper via API router
  const scraperRes = await handleApiRequest({
    request: new Request('https://anidub.in/api/anime', {
      headers: { 'User-Agent': 'sqlmap/1.8' },
    }),
    env: { DB: null },
  });
  assert.equal(scraperRes.status, 403);
});

// ---------------------------------------------------------------------------
// 6. Hide Internal Error Details
// ---------------------------------------------------------------------------
test('Security 6: Internal D1 SQL errors and stack traces are never leaked to API clients', async () => {
  const secretSqlLeak =
    'D1_ERROR: SQLITE_ERROR: no such table: internal_secret_tokens near SELECT * FROM users; Bearer sk_live_supersecret12345';

  const failingDb = createFailingDb(secretSqlLeak);
  const res = await handleApiRequest({
    request: new Request('https://anidub.in/api/anime?page=1&limit=10', {
      headers: { 'User-Agent': 'Mozilla/5.0 Chrome/125.0' },
    }),
    env: { DB: failingDb },
  });

  assert.equal(res.status, 500);
  const bodyText = await res.text();
  const parsed = JSON.parse(bodyText) as { error?: string };
  assert.equal(parsed.error, 'Internal server error');
  assert.equal(bodyText.includes('SQLITE_ERROR'), false);
  assert.equal(bodyText.includes('internal_secret_tokens'), false);
  assert.equal(bodyText.includes('sk_live_'), false);

  // Verify server log redaction scrubs tokens/keys
  const redacted = redactErrorForServerLog(
    new Error('Telegram failed bot123456:ABCDEF1234567890 with sk_live_abcdefgh12345 and Bearer eyJhbGciOiJIUzI1NiJ9.abc.def')
  );
  assert.equal(redacted.includes('ABCDEF1234567890'), false);
  assert.equal(redacted.includes('sk_live_abcdefgh12345'), false);
  assert.equal(redacted.includes('eyJhbGciOiJIUzI1NiJ9'), false);
});
