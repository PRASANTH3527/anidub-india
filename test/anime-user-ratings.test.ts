import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import { resolvePublicCachePolicy } from '../functions/api/_utils/edgeCache.ts';
import {
  buildRatingDistributionFromRows,
  createEmptyRatingDistribution,
  getAnimeScoreVerdictLabel,
  validateAnimeUserRatingPayload,
} from '../src/utils/animeDetailsV2.ts';

function signClerkTestJwt(claims: Record<string, any>, privateKeyPem: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_clerk_test_1',
      sid: 'sess_test_1',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 300,
      azp: 'https://anidub.in',
      ...claims,
    })
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKeyPem).toString('base64url');
  return `${unsigned}.${sig}`;
}

function createSqliteD1Env(options: { applyMigration: boolean; publicKeyPem?: string }) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT UNIQUE,
      cover_image TEXT,
      year INTEGER,
      status TEXT,
      episodes_count INTEGER,
      languages TEXT,
      approval_status TEXT DEFAULT 'approved',
      is_published INTEGER DEFAULT 1
    );
  `);

  sqlite
    .prepare(
      `INSERT INTO anime (id, title, slug, cover_image, year, status, episodes_count, languages, approval_status, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(101, 'Jujutsu Kaisen', 'jujutsu-kaisen', 'https://cdn.example.com/jjk1.jpg', 2020, 'Completed', 24, '["Tamil","Hindi"]', 'approved', 1);

  if (options.applyMigration) {
    const sqlPath = path.join(process.cwd(), 'migrations', '0021_add_anime_user_ratings.sql');
    sqlite.exec(fs.readFileSync(sqlPath, 'utf8'));
  }

  const db = {
    prepare(sql: string) {
      let bindings: any[] = [];
      return {
        bind(...args: any[]) {
          bindings = args;
          return this;
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...bindings);
          return row === undefined ? null : row;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const results = stmt.all(...bindings);
          return { results };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...bindings);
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

  return {
    sqlite,
    env: {
      DB: db,
      ADMIN_EMAIL: 'admin@anidub.in',
      CLERK_JWT_KEY: options.publicKeyPem || '',
    },
  };
}

test('Pure anime user rating validation, distribution builder, and verdict labels', () => {
  assert.equal(validateAnimeUserRatingPayload({ rating: 0 }).ok, false);
  assert.equal(validateAnimeUserRatingPayload({ rating: 11 }).ok, false);
  assert.equal(validateAnimeUserRatingPayload({ rating: 8.5 }).ok, true);
  assert.equal(validateAnimeUserRatingPayload({ rating: 8.3 }).ok, false);
  assert.equal(validateAnimeUserRatingPayload({ rating: 'great' }).ok, false);

  const valid = validateAnimeUserRatingPayload({
    rating: 9,
    review_text: 'Unbelievable animation in the ending fight!',
    has_spoilers: false,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.rating, 9);
    assert.equal(valid.data.has_spoilers, 1); // Auto-detected keyword
  }

  const emptyDist = createEmptyRatingDistribution();
  assert.deepEqual(Object.keys(emptyDist).length, 10);
  assert.equal(emptyDist[10], 0);

  const dist = buildRatingDistributionFromRows([
    { rating: 10, cnt: 3 },
    { rating: 8, cnt: 2 },
  ]);
  assert.equal(dist[10], 3);
  assert.equal(dist[8], 2);
  assert.equal(dist[9], 0);

  assert.equal(getAnimeScoreVerdictLabel(2), 'Poor');
  assert.equal(getAnimeScoreVerdictLabel(4), 'Fair');
  assert.equal(getAnimeScoreVerdictLabel(6), 'Decent');
  assert.equal(getAnimeScoreVerdictLabel(8), 'Great');
  assert.equal(getAnimeScoreVerdictLabel(9), 'Masterpiece');
});

test('Edge cache bypasses /api/anime/:id/user-ratings for fresh live averages', () => {
  const policy = resolvePublicCachePolicy(
    new Request('https://anidub.in/api/anime/101/user-ratings', { method: 'GET' })
  );
  assert.equal(policy.cacheable, false);
});

test('Migration 0021 creates anime_user_ratings with constraints and idempotency', () => {
  const { sqlite } = createSqliteD1Env({ applyMigration: true });
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '0021_add_anime_user_ratings.sql'),
    'utf8'
  );
  assert.doesNotThrow(() => sqlite.exec(sql));

  assert.throws(() => {
    sqlite
      .prepare(
        `INSERT INTO anime_user_ratings (anime_id, user_id, user_name, rating)
         VALUES ('101', 'u1', 'Fan', 12)`
      )
      .run();
  });
});

test('API /api/anime/:id/user-ratings: pre-migration fallback, auth guard, upsert average, and deletion', async () => {
  const preEnv = createSqliteD1Env({ applyMigration: false }).env;
  const preGet = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings'),
    env: preEnv,
  });
  assert.equal(preGet.status, 200);
  const preJson: any = await preGet.json();
  assert.equal(preJson.tableReady, false);
  assert.equal(preJson.averageRating, null);
  assert.equal(preJson.totalRatings, 0);

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const { env } = createSqliteD1Env({ applyMigration: true, publicKeyPem: publicKey });

  const user1Token = signClerkTestJwt(
    { sub: 'user_rating_1', email: 'u1@example.com', email_verified: true, username: 'Karthik' },
    privateKey
  );
  const user2Token = signClerkTestJwt(
    { sub: 'user_rating_2', email: 'u2@example.com', email_verified: true, username: 'Priya' },
    privateKey
  );

  // Unauthenticated POST & DELETE must return 401
  const guestPost = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating: 9 }),
    }),
    env,
  });
  assert.equal(guestPost.status, 401);

  const guestDel = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'DELETE',
    }),
    env,
  });
  assert.equal(guestDel.status, 401);

  // Invalid score returns 400
  const invalidPost = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1Token}`,
      },
      body: JSON.stringify({ rating: 15 }),
    }),
    env,
  });
  assert.equal(invalidPost.status, 400);

  // User 1 rates 9
  const post1 = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1Token}`,
      },
      body: JSON.stringify({ rating: 9, review_text: 'Top tier shonen!', has_spoilers: false }),
    }),
    env,
  });
  assert.equal(post1.status, 200);
  const json1: any = await post1.json();
  assert.equal(json1.averageRating, 9);
  assert.equal(json1.totalRatings, 1);
  assert.equal(json1.distribution['9'], 1);
  assert.equal(json1.currentUserRating.rating, 9);
  assert.equal(json1.reviews[0].is_owner, true);
  assert.equal(json1.reviews[0].user_id, undefined);
  const rating1Id = json1.reviews[0].id;

  // User 2 rates 8 via slug
  const post2 = await onRequest({
    request: new Request('https://anidub.in/api/anime/jujutsu-kaisen/user-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user2Token}`,
      },
      body: JSON.stringify({ rating: 8, review_text: 'Really fun watch.' }),
    }),
    env,
  });
  assert.equal(post2.status, 200);
  const json2: any = await post2.json();
  assert.equal(json2.averageRating, 8.5);
  assert.equal(json2.totalRatings, 2);
  assert.equal(json2.distribution['8'], 1);
  assert.equal(json2.distribution['9'], 1);

  // User 1 updates rating from 9 -> 10 (must upsert without creating duplicate)
  const post1Update = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user1Token}`,
      },
      body: JSON.stringify({ rating: 10, review_text: 'Rewatched and loved it even more!' }),
    }),
    env,
  });
  assert.equal(post1Update.status, 200);
  const json1Upd: any = await post1Update.json();
  assert.equal(json1Upd.totalRatings, 2);
  assert.equal(json1Upd.averageRating, 9);
  assert.equal(json1Upd.distribution['9'], 0);
  assert.equal(json1Upd.distribution['10'], 1);
  assert.equal(json1Upd.currentUserRating.rating, 10);

  // User 2 cannot delete User 1's rating by ID
  const forbiddenDel = await onRequest({
    request: new Request(`https://anidub.in/api/anime/101/user-ratings/${rating1Id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user2Token}` },
    }),
    env,
  });
  assert.equal(forbiddenDel.status, 403);

  // User 1 deletes own rating
  const delOwn = await onRequest({
    request: new Request('https://anidub.in/api/anime/101/user-ratings', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${user1Token}` },
    }),
    env,
  });
  assert.equal(delOwn.status, 200);
  const delJson: any = await delOwn.json();
  assert.equal(delJson.totalRatings, 1);
  assert.equal(delJson.averageRating, 8);
  assert.equal(delJson.currentUserRating, null);
  assert.equal(delJson.reviews.length, 1);
});
