import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { computeAdminOverviewStats } from '../src/utils/adminExportHelpers.ts';
import { handleAdminRoutes } from '../src/server/routes/adminRoutes.ts';
import type { CloudflareEnv, RouteContext } from '../src/server/routes/shared.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeSignedAdminJwt(email: string) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_admin_overview_test',
      sid: 'sess_admin_overview_test',
      azp: 'https://anidub.in',
      email,
      email_verified: true,
      public_metadata: { role: 'admin' },
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .end()
    .sign(privateKey)
    .toString('base64url');
  return { token: `${signingInput}.${sig}`, publicKey };
}

function wrapSqliteAsD1(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bindings: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bindings = args;
          return this;
        },
        async first<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...(bindings as any[])) as T | undefined;
          return row ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(sql);
          const results = stmt.all(...(bindings as any[])) as T[];
          return { results, success: true, meta: {} };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...(bindings as any[]));
          return {
            success: true,
            meta: {
              changes: Number(info.changes || 0),
              last_row_id: Number(info.lastInsertRowid || 0),
            },
          };
        },
      };
    },
  };
}

test('computeAdminOverviewStats prefers full-catalog D1 summaries over Page-1 slice', () => {
  const page1Slice = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    title: `Show ${i + 1}`,
    status: 'Completed',
    approval_status: 'approved',
    is_published: 1,
    languages: 'Hindi, Tamil, Telugu',
    genres: 'Action',
    platform: 'Crunchyroll',
    watch_url: `https://crunchyroll.com/show-${i + 1}`,
  }));

  const stats = computeAdminOverviewStats({
    cfStatus: {
      ok: true,
      services: {
        d1: {
          status: 'Connected',
          catalogAnimeCount: 390,
          activeAnimeCount: 390,
          publishedAnimeCount: 390,
          pendingAnimeCount: 0,
          unverifiedDubsCount: 2,
          missingPlatformLinksCount: 46,
          verifiedOttLinksCount: 344,
          languageCounts: {
            Hindi: 382,
            Tamil: 196,
            Telugu: 164,
            Malayalam: 48,
            Kannada: 22,
            Bengali: 14,
            Unverified: 2,
          },
          genreCounts: {
            Action: 240,
            Adventure: 185,
            Fantasy: 162,
          },
        },
      },
    },
    fullAdminIndex: [],
    catalogItems: page1Slice,
    catalogTotalItems: 390,
    pendingItems: [],
    feedbackList: [],
  });

  assert.equal(stats.totalAnimeCount, 390);
  assert.equal(stats.languageCounts.Hindi, 382);
  assert.equal(stats.languageCounts.Tamil, 196);
  assert.equal(stats.languageCounts.Telugu, 164);
  assert.equal(stats.languageCounts.Malayalam, 48);
  assert.equal(stats.languageCounts.Kannada, 22);
  assert.equal(stats.languageCounts.Bengali, 14);
  assert.equal(stats.genreCounts?.Action, 240);
  assert.equal(stats.genreCounts?.Adventure, 185);
  assert.equal(stats.unverifiedDubsCount, 2);
  assert.equal(stats.missingPlatformLinksCount, 46);
  assert.equal(stats.verifiedOttLinksCount, 344);
});

test('computeAdminOverviewStats syncs exact Data Health parity counts when scanned', () => {
  const stats = computeAdminOverviewStats({
    cfStatus: {
      ok: true,
      services: {
        d1: {
          status: 'Connected',
          catalogAnimeCount: 390,
          activeAnimeCount: 390,
          publishedAnimeCount: 390,
          unverifiedDubsCount: 0,
          missingPlatformLinksCount: 10,
          verifiedOttLinksCount: 380,
          languageCounts: {
            Hindi: 380,
            Tamil: 190,
            Telugu: 150,
            Malayalam: 40,
            Kannada: 20,
            Bengali: 10,
            Unverified: 0,
          },
        },
      },
    },
    fullAdminIndex: [],
    catalogItems: [],
    catalogTotalItems: 390,
    pendingItems: [],
    feedbackList: [],
    dataHealthCounts: {
      flaggedCount: 60,
      missingPlatformLinksCount: 46,
      unverifiedDubsCount: 2,
    },
  });

  assert.equal(stats.flaggedHealthCount, 60);
  assert.equal(stats.missingPlatformLinksCount, 46);
  assert.equal(stats.unverifiedDubsCount, 2);
  assert.equal(stats.verifiedOttLinksCount, 344);
});

test('GET /api/cloudflare/status computes genreCounts, missingPlatformLinksCount, and verifiedOttLinksCount safely in SQLite', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT,
      status TEXT,
      approval_status TEXT,
      submissionStatus TEXT,
      is_published INTEGER DEFAULT 1,
      languages TEXT,
      genres TEXT,
      platform TEXT,
      watch_url TEXT,
      platforms_data TEXT,
      created_at TEXT
    );
    CREATE TABLE reviews (id INTEGER PRIMARY KEY);
    CREATE TABLE feedback (id INTEGER PRIMARY KEY, status TEXT);
    CREATE TABLE reports (id INTEGER PRIMARY KEY);
    CREATE TABLE watchlist (id INTEGER PRIMARY KEY);
    CREATE TABLE anime_translations (anime_id INTEGER, translation_status TEXT);
    CREATE TABLE cloudflare_logs (
      id INTEGER PRIMARY KEY,
      timestamp TEXT,
      service TEXT,
      event_type TEXT,
      status_code INTEGER,
      latency_ms INTEGER,
      details TEXT
    );
    CREATE TABLE anime_dub_matrix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id INTEGER,
      language_code TEXT,
      availability_status TEXT
    );
  `);

  sqlite.exec(`
    INSERT INTO anime (title, status, approval_status, submissionStatus, is_published, languages, genres, platform, watch_url, platforms_data) VALUES
      ('Show 1', 'Completed', 'approved', 'approved', 1, 'Hindi, Tamil', 'Action, Adventure', 'Crunchyroll', 'https://crunchyroll.com/1', '[{"name":"Crunchyroll","url":"https://crunchyroll.com/1"}]'),
      ('Show 2', 'Airing', 'approved', 'approved', 1, 'Hindi, Malayalam', 'Action, Fantasy', '', '', '[]'),
      ('Show 3', 'Completed', 'approved', 'approved', 1, '', 'Comedy', 'Muse India', '', ''),
      ('Pending Show', 'pending', 'pending', 'pending', 0, 'Hindi', 'Drama', '', '', '[]');
    INSERT INTO anime_dub_matrix (anime_id, language_code, availability_status) VALUES
      (1, 'kn', 'confirmed'),
      (2, 'kn', 'confirmed'),
      (3, 'kn', 'unavailable');
  `);

  const adminEmail = 'admin@anidub.in';
  const { token, publicKey } = makeSignedAdminJwt(adminEmail);
  const env: CloudflareEnv = {
    DB: wrapSqliteAsD1(sqlite) as any,
    CLERK_JWT_KEY: publicKey,
    ADMIN_EMAILS: adminEmail,
  };

  const url = new URL('https://anidub.in/api/cloudflare/status');
  const request = new Request(url.toString(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const ctx: RouteContext = {
    request,
    url,
    path: url.pathname,
    method: 'GET',
    env,
    jsonResponse: (data, status = 200, _req, extraHeaders) =>
      new Response(JSON.stringify(data), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...(extraHeaders || {}),
        },
      }),
  };

  const res = await handleAdminRoutes(ctx);
  assert.ok(res, 'Expected handleAdminRoutes to respond to /api/cloudflare/status');
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  const d1 = body.services.d1;

  assert.equal(d1.catalogAnimeCount, 3);
  assert.equal(d1.pendingModerationCount, 1);
  assert.equal(d1.unverifiedDubsCount, 1);
  assert.equal(d1.missingPlatformLinksCount, 1);
  assert.equal(d1.verifiedOttLinksCount, 2);
  assert.equal(d1.languageCounts.Hindi, 2);
  assert.equal(d1.languageCounts.Tamil, 1);
  assert.equal(d1.languageCounts.Malayalam, 1);
  assert.equal(d1.languageCounts.Kannada, 2);
  assert.equal(d1.genreCounts.Action, 2);
  assert.equal(d1.genreCounts.Adventure, 1);
  assert.equal(d1.genreCounts.Fantasy, 1);
  assert.equal(d1.genreCounts.Comedy, 1);

  sqlite.close();
});

test('Admin Overview & Add button source contracts', () => {
  const adminRoutesSrc = read('src/server/routes/adminRoutes.ts');
  assert.ok(
    adminRoutesSrc.includes("TRIM(genres) != ''"),
    'adminRoutes must use single quotes for SQLite empty-string genre filter'
  );
  assert.ok(
    !adminRoutesSrc.includes('TRIM(genres) != ""'),
    'adminRoutes must not use double quotes for empty-string literal'
  );
  assert.ok(
    !/CAST\s*\(/i.test(adminRoutesSrc.slice(adminRoutesSrc.indexOf("missingPlatformLinksCount = 0"), adminRoutesSrc.indexOf("missingPlatformLinksCount = 0") + 4500)),
    'status aggregate query must not add unindexed CAST() joins'
  );

  const dashboardSrc = read('src/components/AdminDashboard.tsx');
  assert.ok(
    dashboardSrc.includes("activeTab === 'overview' ||"),
    'AdminDashboard must load cached fullAdminIndex when activeTab is overview'
  );
  assert.ok(
    dashboardSrc.includes('onSummaryChange={setDataHealthSummary}'),
    'AdminDashboard must wire AdminDataHealthTab summary parity into Overview'
  );
  assert.ok(
    dashboardSrc.includes("mode={editingAnime?.id ? 'edit' : 'create'}"),
    'AdminDashboard must pass mode="create" (not "submit") when adding a new anime'
  );
  assert.ok(
    dashboardSrc.includes('isAdminVerified={isClerkAdminAuthorized}'),
    'AdminDashboard must pass server-verified admin status to DubInfoModal'
  );

  const modalSrc = read('src/components/DubInfoModal.tsx');
  assert.ok(
    modalSrc.includes("mode?: 'submit' | 'create' | 'edit'"),
    'DubInfoModalProps must support create mode'
  );
  assert.ok(
    modalSrc.includes('isAdminVerified || (isSignedIn && clerkUser && isAuthorizedClerkAdmin(clerkUser))'),
    'DubInfoModal must honor isAdminVerified when verifying direct-create admin mode'
  );
  assert.ok(
    modalSrc.includes("approval_status: 'approved'"),
    'DubInfoModal must stamp approval_status: approved in direct admin create mode'
  );

  const overviewSrc = read('src/components/admin/AdminOverviewTab.tsx');
  assert.ok(
    overviewSrc.includes('data-testid="overview-alert-data-health"'),
    'AdminOverviewTab must show actionable Data Health alert when flagged titles exist'
  );
  assert.ok(
    overviewSrc.includes('data-testid="overview-alert-missing-ott"'),
    'AdminOverviewTab must show actionable Missing Platform Links alert'
  );
});
