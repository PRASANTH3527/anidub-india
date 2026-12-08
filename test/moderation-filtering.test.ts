import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { onRequest } from '../functions/api/[[route]]';
import { onRequest as onSitemapRequest } from '../functions/sitemap.xml';
import { resolveAnimeSeoResponse } from '../src/utils/seoMeta';
import {
  isApprovedCatalogRecord,
  isLiveCatalogEntry,
  isPendingModerationRecord,
  isPendingSubmission,
  isPublicLiveRecord,
  isRejectedModerationRecord,
  isValidPosterUrl,
  resolveSafeApprovalStatus,
} from '../src/utils/moderationStatus';
import { computeAdminOverviewStats } from '../src/utils/adminExportHelpers';

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createSignedClerkJwt(
  privateKeyPem: string,
  payload: Record<string, unknown>
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' }));
  const body = base64UrlEncode(
    JSON.stringify({
      sid: `sess_${String(payload.sub || 'test')}`,
      iss: 'https://clerk.anidub.in',
      azp: 'https://anidub.in',
      nbf: nowSec - 10,
      exp: nowSec + 3600,
      iat: nowSec - 10,
      ...payload,
    })
  );
  const signingInput = `${header}.${body}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), privateKeyPem);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      let boundParams: unknown[] = [];
      const stmtApi = {
        bind(...params: unknown[]) {
          boundParams = params;
          return stmtApi;
        },
        async first<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...(boundParams as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(sql);
          const rows = stmt.all(...(boundParams as any[]));
          return { results: rows as T[] };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...(boundParams as any[]));
          return {
            success: true,
            meta: {
              changes: Number(info.changes ?? 0),
              last_row_id: Number(info.lastInsertRowid ?? 0),
            },
          };
        },
      };
      return stmtApi;
    },
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
}

function setupModerationDb() {
  const sqlite = new DatabaseSync(':memory:');
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0001_initial_schema.sql'),
    'utf8'
  );
  sqlite.exec(migrationSql);

  // Add commonly-used optional columns present in live D1
  const optionalCols = [
    "ALTER TABLE anime ADD COLUMN airing_status TEXT DEFAULT 'Completed'",
    "ALTER TABLE anime ADD COLUMN broadcast_day TEXT",
    "ALTER TABLE anime ADD COLUMN broadcast_time TEXT",
    "ALTER TABLE anime ADD COLUMN updated_at TEXT",
    "ALTER TABLE anime ADD COLUMN franchise_id TEXT",
    "ALTER TABLE anime ADD COLUMN relation_type TEXT",
    "ALTER TABLE anime ADD COLUMN sequence_number INTEGER",
    "ALTER TABLE anime ADD COLUMN mixed_entries TEXT",
    "ALTER TABLE anime ADD COLUMN platforms_data TEXT",
    "ALTER TABLE anime ADD COLUMN watch_url TEXT",
    "ALTER TABLE anime ADD COLUMN likes INTEGER DEFAULT 0",
    "ALTER TABLE anime ADD COLUMN likesCount INTEGER DEFAULT 0",
  ];
  for (const alter of optionalCols) {
    try {
      sqlite.exec(alter);
    } catch {
      // Column already exists in migration
    }
  }

  return { sqlite, db: createSqliteD1Adapter(sqlite) };
}

test('pure moderation helpers classify pending, rejected, hidden, and legacy live records accurately', () => {
  assert.equal(isPendingModerationRecord({ status: 'pending', is_published: 0 }), true);
  assert.equal(isPendingModerationRecord({ status: 'Completed', submissionStatus: 'pending', is_published: 1 }), true);
  assert.equal(isPendingModerationRecord({ status: 'Completed', approval_status: 'PENDING', is_published: 1 }), true);
  assert.equal(isApprovedCatalogRecord({ status: 'pending', is_published: 0 }), false);
  assert.equal(isPublicLiveRecord({ status: 'pending', is_published: 1 }), false);

  assert.equal(isRejectedModerationRecord({ status: 'rejected' }), true);
  assert.equal(isRejectedModerationRecord({ approval_status: 'rejected' }), true);
  assert.equal(isPendingModerationRecord({ status: 'pending', approval_status: 'rejected' }), false);
  assert.equal(isApprovedCatalogRecord({ approval_status: 'rejected' }), false);
  assert.equal(isPublicLiveRecord({ approval_status: 'rejected', is_published: 1 }), false);

  // Legacy live rows ('approved', 'live', 'published', NULL)
  for (const sub of ['approved', 'live', 'published', null, undefined, '']) {
    const row = { status: 'Completed', submissionStatus: sub, approval_status: sub, is_published: 1 };
    assert.equal(isPendingModerationRecord(row), false);
    assert.equal(isApprovedCatalogRecord(row), true);
    assert.equal(isPublicLiveRecord(row), true);
  }

  // Approved but admin-hidden row stays in Admin Catalog, NOT live/public
  const hiddenApproved = { status: 'Completed', submissionStatus: 'approved', approval_status: 'approved', is_published: 0 };
  assert.equal(isPendingModerationRecord(hiddenApproved), false);
  assert.equal(isApprovedCatalogRecord(hiddenApproved), true);
  assert.equal(isPublicLiveRecord(hiddenApproved), false);

  // Safe approval status guard never returns 'pending' or 'rejected'
  assert.equal(resolveSafeApprovalStatus('pending'), 'Completed');
  assert.equal(resolveSafeApprovalStatus('rejected'), 'Completed');
  assert.equal(resolveSafeApprovalStatus('Airing'), 'Airing');
  assert.equal(resolveSafeApprovalStatus('Completed'), 'Completed');
});

test('end-to-end moderation isolation: zero pending/rejected leakage across public APIs, sitemap, SEO, and Admin Catalog + clean Approve/Reject transitions', async () => {
  const { sqlite, db } = setupModerationDb();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const adminToken = createSignedClerkJwt(privatePem, {
    sub: 'user_admin_mod',
    email: 'admin@anidub.in',
    email_verified: true,
  });
  const env = {
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
    DB: db,
  };

  // Seed 4 legacy live rows with varying approval values ('approved', 'live', 'published', NULL)
  // + 1 rejected row + 1 sneaky row with is_published=1 & approval_status='pending'
  const insert = sqlite.prepare(
    `INSERT INTO anime (title, slug, synopsis, cover_image, banner_image, rating, episodes_count, status, airing_status, year, genres, popularity, languages, platform, type, studio, submissionStatus, approval_status, is_published)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insert.run('Naruto Shippuden', 'naruto-shippuden', 'Ninja saga.', '/logo.png', '/logo.png', 8.7, 500, 'Completed', 'Completed', 2007, 'Action', 990, 'Hindi, Tamil', 'Crunchyroll', 'TV Series', 'Pierrot', 'approved', 'approved', 1);
  insert.run('Solo Leveling', 'solo-leveling', 'Hunter rises.', '/logo.png', '/logo.png', 8.9, 12, 'Airing', 'Airing', 2025, 'Action', 980, 'Hindi, Tamil, Telugu', 'Crunchyroll', 'TV Series', 'A-1 Pictures', 'live', 'live', 1);
  insert.run('Jujutsu Kaisen', 'jujutsu-kaisen', 'Cursed energy.', '/logo.png', '/logo.png', 8.6, 47, 'Completed', 'Completed', 2020, 'Action', 970, 'Hindi, Tamil', 'Crunchyroll', 'TV Series', 'MAPPA', 'published', 'published', 1);
  insert.run('Dragon Ball Z', 'dragon-ball-z', 'Classic legacy null row.', '/logo.png', '/logo.png', 8.8, 291, 'Completed', 'Completed', 1989, 'Action', 960, 'Hindi, Tamil, Telugu', 'Crunchyroll', 'TV Series', 'Toei', null, null, 1);
  const rejectedInfo = insert.run('Rejected Entry', 'rejected-entry', 'Should never show.', '/logo.png', '/logo.png', 5.0, 1, 'rejected', 'rejected', 2026, 'Action', 1, 'Hindi', 'Crunchyroll', 'TV Series', 'Unknown', 'rejected', 'rejected', 0);
  const sneakyPendingInfo = insert.run('Sneaky Pending', 'sneaky-pending', 'Has is_published=1 but approval_status=pending.', '/logo.png', '/logo.png', 7.0, 12, 'Airing', 'Airing', 2026, 'Action', 500, 'Tamil', 'Crunchyroll', 'TV Series', 'Unknown', 'approved', 'pending', 1);

  const rejectedId = Number(rejectedInfo.lastInsertRowid);
  const sneakyPendingId = Number(sneakyPendingInfo.lastInsertRowid);

  const memberToken = createSignedClerkJwt(privatePem, {
    sub: 'user_community_1',
    email: 'fan@example.com',
    email_verified: true,
    user_created_at: Date.now() - 30 * 24 * 60 * 60 * 1000,
  });

  // 1. Community user submits a new title-only entry ("Bb") via POST /api/anime/submit
  const submitRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({ title: 'Bb' }),
    }),
    env,
  });
  assert.equal(submitRes.status, 201);
  const submitJson = (await submitRes.json()) as { id: number; submissionStatus: string };
  const bbId = Number(submitJson.id);
  assert.equal(submitJson.submissionStatus, 'pending');
  assert.ok(bbId > 0);

  // 2. Public GET /api/anime returns ONLY the 4 live legacy rows (zero pending/rejected leakage)
  const publicCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?fresh=1'),
    env,
  });
  assert.equal(publicCatalogRes.status, 200);
  const publicCatalogJson = (await publicCatalogRes.json()) as {
    data: Array<{ id: number; title: string }>;
    meta: { totalItems: number };
  };
  assert.equal(publicCatalogJson.meta.totalItems, 4);
  const publicTitles = publicCatalogJson.data.map((a) => a.title);
  assert.ok(publicTitles.includes('Naruto Shippuden'));
  assert.ok(publicTitles.includes('Solo Leveling'));
  assert.ok(publicTitles.includes('Jujutsu Kaisen'));
  assert.ok(publicTitles.includes('Dragon Ball Z'));
  assert.ok(!publicTitles.includes('Bb'));
  assert.ok(!publicTitles.includes('Sneaky Pending'));
  assert.ok(!publicTitles.includes('Rejected Entry'));

  // 3. Public search for "Bb" returns 0 results
  const publicSearchRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?search=Bb&fresh=1'),
    env,
  });
  const publicSearchJson = (await publicSearchRes.json()) as { data: unknown[]; meta: { totalItems: number } };
  assert.equal(publicSearchJson.meta.totalItems, 0);
  assert.equal(publicSearchJson.data.length, 0);

  // 4. Public /api/anime/index, /api/anime/summary, and /api/schedule exclude pending & rejected
  const indexRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/index?fresh=1'),
    env,
  });
  const indexJson = (await indexRes.json()) as { data: Array<{ title: string }> };
  assert.equal(indexJson.data.length, 4);
  assert.ok(!indexJson.data.some((a) => a.title === 'Bb' || a.title === 'Sneaky Pending' || a.title === 'Rejected Entry'));

  const summaryRes = await onRequest({
    request: new Request('https://anidub.in/api/anime/summary?fresh=1'),
    env,
  });
  const summaryJson = (await summaryRes.json()) as { summary: { totalAnime: number; airingCount: number } };
  assert.equal(summaryJson.summary.totalAnime, 4);
  assert.equal(summaryJson.summary.airingCount, 1); // Only Solo Leveling, NOT Sneaky Pending

  const scheduleRes = await onRequest({
    request: new Request('https://anidub.in/api/schedule?fresh=1'),
    env,
  });
  const scheduleJson = (await scheduleRes.json()) as { data: Array<{ title: string }> };
  assert.deepEqual(scheduleJson.data.map((a) => a.title), ['Solo Leveling']);

  // 5. Public GET /api/anime/:id returns 404 for pending & rejected entries, 200 for Admin preview
  for (const blockedId of [bbId, sneakyPendingId, rejectedId]) {
    const publicDetailRes = await onRequest({
      request: new Request(`https://anidub.in/api/anime/${blockedId}`),
      env,
    });
    assert.equal(publicDetailRes.status, 404, `Public detail for #${blockedId} must return 404`);
  }

  const adminPreviewRes = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${bbId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  assert.equal(adminPreviewRes.status, 200);

  // 6. Public POST /api/anime/:id/translate-synopsis returns 404 for pending anime
  const translatePendingRes = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${bbId}/translate-synopsis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang: 'ta' }),
    }),
    env,
  });
  assert.equal(translatePendingRes.status, 404);

  // 7. Sitemap & SEO OG metadata strictly exclude pending & rejected entries
  const sitemapRes = await onSitemapRequest({
    request: new Request('https://anidub.in/sitemap.xml'),
    env,
  });
  const sitemapXml = await sitemapRes.text();
  assert.ok(sitemapXml.includes('naruto-shippuden'));
  assert.ok(sitemapXml.includes('dragon-ball-z'));
  assert.ok(!sitemapXml.includes('/anime/bb'));
  assert.ok(!sitemapXml.includes('sneaky-pending'));
  assert.ok(!sitemapXml.includes('rejected-entry'));

  const baseHtml = new Response(
    '<!doctype html><html><head><title>Default</title><meta property="og:title" content="Default"></head><body></body></html>',
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
  const seoRes = await resolveAnimeSeoResponse({
    request: new Request(`https://anidub.in/anime/${sneakyPendingId}`),
    idOrSlug: String(sneakyPendingId),
    db,
    baseHtmlResponse: baseHtml,
  });
  const seoHtml = await seoRes.text();
  assert.ok(!seoHtml.includes('Sneaky Pending'), 'Pending anime title must NOT leak into OG/SEO meta');

  // 8. Admin Anime Catalog (`adminCatalog=true`) requires admin auth and strictly excludes pending/rejected
  const unauthAdminCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?adminCatalog=true'),
    env,
  });
  assert.equal(unauthAdminCatalogRes.status, 401);

  const adminCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime?adminCatalog=true&fresh=1', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  assert.equal(adminCatalogRes.status, 200);
  const adminCatalogJson = (await adminCatalogRes.json()) as {
    data: Array<{ id: number; title: string }>;
    meta: { totalItems: number };
  };
  assert.equal(adminCatalogJson.meta.totalItems, 4);
  assert.ok(!adminCatalogJson.data.some((a) => a.title === 'Bb' || a.title === 'Sneaky Pending' || a.title === 'Rejected Entry'));

  // 9. Admin Pending Reviews (`GET /api/admin/pending`) returns ONLY pending entries (no live, no rejected)
  const pendingRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/pending', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  assert.equal(pendingRes.status, 200);
  const pendingJson = (await pendingRes.json()) as { data: Array<{ id: number; title: string }>; total: number };
  assert.equal(pendingJson.total, 2);
  const pendingTitles = pendingJson.data.map((a) => a.title);
  assert.ok(pendingTitles.includes('Bb'));
  assert.ok(pendingTitles.includes('Sneaky Pending'));
  assert.ok(!pendingTitles.includes('Rejected Entry'));
  assert.ok(!pendingTitles.includes('Naruto Shippuden'));

  // 10. Admin Status Summary counts are mutually exclusive
  const statusRes = await onRequest({
    request: new Request('https://anidub.in/api/cloudflare/status', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  });
  assert.equal(statusRes.status, 200);
  const statusJson = (await statusRes.json()) as {
    services: {
      d1: {
        recordsCount: number;
        catalogAnimeCount: number;
        activeAnimeCount: number;
        publishedAnimeCount: number;
        pendingAnimeCount: number;
        pendingModerationCount: number;
      };
    };
  };
  assert.equal(statusJson.services.d1.recordsCount, 4);
  assert.equal(statusJson.services.d1.catalogAnimeCount, 4);
  assert.equal(statusJson.services.d1.activeAnimeCount, 4);
  assert.equal(statusJson.services.d1.publishedAnimeCount, 4);
  assert.equal(statusJson.services.d1.pendingAnimeCount, 2);
  assert.equal(statusJson.services.d1.pendingModerationCount, 2);

  // 11. APPROVE "Bb" (even with a bad 'pending' status passed in body) -> moves cleanly into live catalog!
  const approveRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/approve/${bbId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'pending' }),
    }),
    env,
  });
  assert.equal(approveRes.status, 200);
  const approveJson = (await approveRes.json()) as { status: string; submissionStatus: string; approval_status: string; is_published: number };
  assert.equal(approveJson.status, 'Completed');
  assert.equal(approveJson.submissionStatus, 'approved');
  assert.equal(approveJson.approval_status, 'approved');
  assert.equal(approveJson.is_published, 1);

  // After approval: "Bb" disappears from Pending Reviews and appears in Admin Catalog + Public API + Detail
  const pendingAfterApprove = (await (
    await onRequest({
      request: new Request('https://anidub.in/api/admin/pending', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    })
  ).json()) as { data: Array<{ id: number; title: string }> };
  assert.ok(!pendingAfterApprove.data.some((a) => a.id === bbId));

  const adminCatalogAfterApprove = (await (
    await onRequest({
      request: new Request('https://anidub.in/api/anime?adminCatalog=true&fresh=1', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    })
  ).json()) as { data: Array<{ id: number; title: string }>; meta: { totalItems: number } };
  assert.equal(adminCatalogAfterApprove.meta.totalItems, 5);
  assert.ok(adminCatalogAfterApprove.data.some((a) => a.id === bbId && a.title === 'Bb'));

  const publicDetailAfterApprove = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${bbId}`),
    env,
  });
  assert.equal(publicDetailAfterApprove.status, 200);

  // 12. REJECT "Sneaky Pending" -> deleted from D1, disappears from Pending Reviews, never enters Catalog/Public
  const rejectRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/reject/${sneakyPendingId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reasonPreset: 'Duplicate / Invalid Entry' }),
    }),
    env,
  });
  assert.equal(rejectRes.status, 200);

  const pendingAfterReject = (await (
    await onRequest({
      request: new Request('https://anidub.in/api/admin/pending', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    })
  ).json()) as { data: Array<{ id: number }>; total: number };
  assert.equal(pendingAfterReject.total, 0);

  const publicDetailAfterReject = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${sneakyPendingId}`),
    env,
  });
  assert.equal(publicDetailAfterReject.status, 404);

  const adminCatalogAfterReject = (await (
    await onRequest({
      request: new Request('https://anidub.in/api/anime?adminCatalog=true&fresh=1', {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    })
  ).json()) as { meta: { totalItems: number } };
  assert.equal(adminCatalogAfterReject.meta.totalItems, 5);
});

test('Shared moderation helpers handle all status/moderation flags and poster URL validation', () => {
  // Pending variants across every supported column/field
  assert.equal(isPendingSubmission({ status: 'pending' }), true);
  assert.equal(isPendingSubmission({ status: 'PENDING' }), true);
  assert.equal(isPendingSubmission({ airing_status: 'pending' }), true);
  assert.equal(isPendingSubmission({ submissionStatus: 'pending' }), true);
  assert.equal(isPendingSubmission({ submission_status: 'pending' }), true);
  assert.equal(isPendingSubmission({ approval_status: 'pending' }), true);
  assert.equal(isPendingSubmission({ moderation_status: 'pending' }), true);
  assert.equal(isPendingSubmission({ review_status: 'pending' }), true);
  assert.equal(isPendingSubmission({ is_pending: 1 }), true);
  assert.equal(isPendingSubmission({ is_pending: true }), true);

  // None of those pending entries may pass isLiveCatalogEntry
  assert.equal(isLiveCatalogEntry({ status: 'pending' }), false);
  assert.equal(isLiveCatalogEntry({ approval_status: 'pending', status: 'Completed' }), false);
  assert.equal(isLiveCatalogEntry({ moderation_status: 'pending', status: 'Ongoing' }), false);
  assert.equal(isLiveCatalogEntry({ review_status: 'rejected', status: 'Completed' }), false);
  assert.equal(isLiveCatalogEntry({ is_pending: 1, status: 'Completed' }), false);
  assert.equal(isPublicLiveRecord({ is_hidden: 1, status: 'Completed' }), false);

  // Approved / legacy live entries pass isLiveCatalogEntry
  assert.equal(isLiveCatalogEntry({ status: 'Completed', is_published: 1 }), true);
  assert.equal(isLiveCatalogEntry({ status: null, approval_status: null }), true);
  assert.equal(isLiveCatalogEntry({ status: 'Ongoing', approval_status: 'approved', is_published: 0 }), true);

  // Poster URL validation rejects empty, logo placeholder, picsum, unsplash, and unsafe schemes
  assert.equal(isValidPosterUrl(''), false);
  assert.equal(isValidPosterUrl('   '), false);
  assert.equal(isValidPosterUrl('/logo.png'), false);
  assert.equal(isValidPosterUrl('https://picsum.photos/seed/anime/100/150'), false);
  assert.equal(isValidPosterUrl('https://images.unsplash.com/photo-12345'), false);
  assert.equal(isValidPosterUrl('javascript:alert(1)'), false);
  assert.equal(isValidPosterUrl('https://cdn.anidub.in/posters/naruto.webp'), true);
  assert.equal(isValidPosterUrl('/posters/naruto.webp'), true);

  // Overview stats exclude pending rows from totalAnimeCount even when legacy recordsCount included them
  const statsWithCatalogCount = computeAdminOverviewStats({
    cfStatus: {
      ok: true,
      services: {
        d1: {
          status: 'Connected',
          recordsCount: 340,
          catalogAnimeCount: 340,
          activeAnimeCount: 340,
          publishedAnimeCount: 340,
          pendingAnimeCount: 1,
          pendingModerationCount: 1,
        },
      },
    },
    catalogItems: [],
    catalogTotalItems: 340,
    pendingItems: [
      { id: 2378, title: 'Hn', status: 'pending', approval_status: 'pending', is_published: 0 },
    ],
    fullAdminIndex: [
      { id: 1, title: 'Naruto', status: 'Completed', is_published: 1 },
      { id: 2378, title: 'Hn', status: 'pending', approval_status: 'pending', is_published: 0 },
    ],
    feedbackList: [],
  });
  assert.equal(statsWithCatalogCount.totalAnimeCount, 340);
  assert.equal(statsWithCatalogCount.pendingModerationCount, 1);
  assert.equal(statsWithCatalogCount.publishedAnimeCount, 340);
});

test('Admin UI source contract: strict live filtering and zero stock photo fallbacks', () => {
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AdminDashboard.tsx'),
    'utf8'
  );
  assert.ok(
    dashboardSrc.includes('adminCatalog: true'),
    'AdminDashboard must load Anime Catalog with adminCatalog: true'
  );
  assert.ok(
    !dashboardSrc.includes('includePending: true'),
    'AdminDashboard must NOT pass includePending: true to Anime Catalog'
  );

  const catalogTabSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminCatalogTab.tsx'),
    'utf8'
  );
  assert.ok(
    catalogTabSrc.includes('items.filter(isLiveCatalogEntry)'),
    'AdminCatalogTab must defensively exclude pending/rejected entries'
  );
  assert.ok(
    catalogTabSrc.includes('isPublicLiveRecord(anime)'),
    'AdminCatalogTab must gate Live D1 badge on isPublicLiveRecord'
  );
  assert.ok(
    !catalogTabSrc.includes('<option value="Pending">'),
    'AdminCatalogTab must not offer a Pending status filter option'
  );
  assert.ok(
    !catalogTabSrc.includes('picsum.photos'),
    'AdminCatalogTab must not use picsum.photos stock fallback'
  );

  const pendingTabSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminPendingTab.tsx'),
    'utf8'
  );
  assert.ok(
    !pendingTabSrc.includes('picsum.photos'),
    'AdminPendingTab must not use picsum.photos stock fallback'
  );

  const paletteSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminCommandPalette.tsx'),
    'utf8'
  );
  assert.ok(
    paletteSrc.includes('.filter(isLiveCatalogEntry)'),
    'AdminCommandPalette must filter catalog matches with isLiveCatalogEntry'
  );
  assert.ok(
    !paletteSrc.includes('picsum.photos'),
    'AdminCommandPalette must not use picsum.photos stock fallback'
  );
});
