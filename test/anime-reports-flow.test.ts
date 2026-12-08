import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import type { D1DatabaseLike } from '../src/server/routes/shared.ts';

function createSqliteD1Adapter(sqlite: DatabaseSync): D1DatabaseLike {
  const bindStatement = (query: string, params: unknown[]) => ({
    bind(...nextParams: unknown[]) {
      return bindStatement(query, [...params, ...nextParams]);
    },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(query).get(...(params as any[]));
      return (row ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      const results = sqlite.prepare(query).all(...(params as any[]));
      return { results: results as T[] };
    },
    async run() {
      const info = sqlite.prepare(query).run(...(params as any[]));
      return {
        success: true,
        meta: {
          changes: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
        },
      };
    },
  });

  return {
    prepare(query: string) {
      return bindStatement(query, []);
    },
  };
}

function createSignedClerkJwt(sub: string, extraClaims: Record<string, unknown> = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      sid: `sess_${sub}`,
      azp: 'https://anidub.in',
      iat: now - 10,
      nbf: now - 10,
      exp: now + 3600,
      ...extraClaims,
    })
  ).toString('base64url');
  const data = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { token: `${data}.${sig}`, publicPem };
}

test('End-to-end report flow self-heals empty D1, preserves all fields, and appears in Admin Reports with no-store', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const { token: adminToken, publicPem } = createSignedClerkJwt('user_admin_reports', {
    email: 'admin@anidub.in',
    email_verified: true,
  });

  const env = {
    DB: createSqliteD1Adapter(sqlite),
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
  };

  // 1. Submit report on completely empty D1 (no anime_reports table yet)
  const submitRes = await onRequest({
    request: new Request('https://anidub.in/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anime_id: '42',
        anime_title: 'Demon Slayer',
        issue_types: [
          'Wrong or missing dub language (Tamil / Hindi / Telugu, etc.)',
          'Wrong OTT platform or broken watch link',
        ],
        affected_season: 'Season 3',
        affected_language: 'Tamil',
        description: 'Tamil dub is now available on Crunchyroll India.',
        official_source_url: 'https://www.crunchyroll.com/series/GY5P48XEY',
      }),
    }),
    env,
  });

  assert.equal(submitRes.status, 201);
  assert.equal(submitRes.headers.get('cache-control'), 'no-store');
  const submitJson: any = await submitRes.json();
  assert.equal(submitJson.success, true);
  assert.ok(Number(submitJson.id) >= 1);
  assert.equal(submitJson.id, submitJson.reportId);
  assert.equal(submitJson.status, 'open');
  assert.deepEqual(submitJson.issue_types, [
    'Wrong or missing dub language (Tamil / Hindi / Telugu, etc.)',
    'Wrong OTT platform or broken watch link',
  ]);
  assert.equal(submitJson.affected_season, 'Season 3');
  assert.equal(submitJson.affected_language, 'Tamil');
  assert.equal(submitJson.official_source_url, 'https://www.crunchyroll.com/series/GY5P48XEY');

  // 2. Admin GET /api/admin/reports returns the saved report with all fields and Cache-Control: no-store
  const adminRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports', {
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });

  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.headers.get('cache-control'), 'no-store');
  const adminJson: any = await adminRes.json();
  assert.equal(adminJson.success, true);
  assert.equal(adminJson.reports.length, 1);
  assert.equal(adminJson.data.length, 1);
  const row = adminJson.reports[0];
  assert.equal(row.id, submitJson.id);
  assert.equal(row.anime_id, '42');
  assert.equal(row.anime_title, 'Demon Slayer');
  assert.equal(row.status, 'open');
  assert.equal(row.affected_season, 'Season 3');
  assert.equal(row.affected_language, 'Tamil');
  assert.equal(row.official_source_url, 'https://www.crunchyroll.com/series/GY5P48XEY');
  assert.deepEqual(row.issue_types, [
    'Wrong or missing dub language (Tamil / Hindi / Telugu, etc.)',
    'Wrong OTT platform or broken watch link',
  ]);

  // 3. Admin PATCH updates status to in_progress -> resolved, and DELETE removes it cleanly
  const patchRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/reports/${row.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'in_progress' }),
    }),
    env,
  });
  assert.equal(patchRes.status, 200);
  const patchJson: any = await patchRes.json();
  assert.equal(patchJson.status, 'in_progress');

  const deleteRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/reports/${row.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  assert.equal(deleteRes.status, 200);

  const afterDelRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports', {
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  const afterDelJson: any = await afterDelRes.json();
  assert.equal(afterDelJson.reports.length, 0);

  sqlite.close();
});

test('ensureAnimeReportsTable upgrades legacy 0005 anime_reports table with new structured columns', async () => {
  const sqlite = new DatabaseSync(':memory:');
  // Simulate legacy 0005 schema without issue_types / affected_season / official_source_url
  sqlite.exec(`
    CREATE TABLE anime_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id TEXT NOT NULL,
      anime_title TEXT NOT NULL,
      issue_type TEXT NOT NULL,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );
  `);

  const env = {
    DB: createSqliteD1Adapter(sqlite),
    ADMIN_EMAIL: 'admin@anidub.in',
  };

  const res = await onRequest({
    request: new Request('https://anidub.in/api/anime-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anime_id: '77',
        anime_title: 'One Piece',
        issue_types: ['Wrong episode count or airing status'],
        affected_season: 'Egghead Arc',
        affected_language: 'Hindi',
        description: 'Episode count updated on Crunchyroll.',
        official_source_url: 'https://www.crunchyroll.com/one-piece',
      }),
    }),
    env,
  });

  assert.equal(res.status, 201);
  const json: any = await res.json();
  assert.equal(json.success, true);
  const stored = sqlite
    .prepare('SELECT * FROM anime_reports WHERE id = ?')
    .get(json.id) as any;
  assert.equal(stored.affected_season, 'Egghead Arc');
  assert.equal(stored.affected_language, 'Hindi');
  assert.equal(stored.official_source_url, 'https://www.crunchyroll.com/one-piece');

  sqlite.close();
});

test('POST /api/reports triggers non-blocking Telegram alert from app_settings and survives Telegram failures', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    INSERT INTO app_settings (setting_key, setting_value) VALUES ('telegram_bot_token', '123456:TESTTOKENVALUE123456');
    INSERT INTO app_settings (setting_key, setting_value) VALUES ('telegram_chat_id', '-100999888777');
  `);

  const originalFetch = globalThis.fetch;
  let telegramCallCount = 0;
  const waitUntilPromises: Promise<unknown>[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('api.telegram.org')) {
      telegramCallCount += 1;
      throw new Error('Simulated Telegram network timeout');
    }
    return originalFetch(input);
  }) as typeof fetch;

  try {
    const env = { DB: createSqliteD1Adapter(sqlite) };
    const res = await onRequest({
      request: new Request('https://anidub.in/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          anime_id: '99',
          anime_title: 'Solo Leveling',
          issue_types: ['Wrong poster, title, or synopsis'],
          description: 'Season 2 poster is outdated.',
        }),
      }),
      env,
      waitUntil: (p) => waitUntilPromises.push(p),
    });

    assert.equal(res.status, 201);
    const json: any = await res.json();
    assert.equal(json.success, true);
    assert.equal(json.deliveredToTelegram, true);
    assert.equal(waitUntilPromises.length, 1);
    await Promise.all(waitUntilPromises);
    assert.ok(telegramCallCount >= 1);
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('ReportModal has no fake localStorage fallback and cloudflareApi.fetchAdminReports propagates errors', () => {
  const modalSource = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ReportModal.tsx'),
    'utf8'
  );
  assert.equal(
    modalSource.includes("localStorage.setItem('anime_reports'"),
    false,
    'ReportModal must not silently fall back to localStorage'
  );
  assert.match(modalSource, /confirmedId/);
  assert.match(modalSource, /setErrorMsg\(message\)/);

  const apiSource = fs.readFileSync(
    path.join(process.cwd(), 'src/services/cloudflareApi.ts'),
    'utf8'
  );
  const fetchReportsIdx = apiSource.indexOf('public async fetchAdminReports');
  const fetchReportsSnippet = apiSource.slice(fetchReportsIdx, fetchReportsIdx + 1400);
  assert.match(fetchReportsSnippet, /cache:\s*'no-store'/);
  assert.match(fetchReportsSnippet, /throw err;/);
});
