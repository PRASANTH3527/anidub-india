import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import { resolvePublicCachePolicy } from '../functions/api/_utils/edgeCache.ts';
import {
  computePersonalAnimeProgress,
  computePersonalTrackerDashboardStats,
  deleteGuestPersonalAnime,
  filterPersonalAnimeList,
  incrementPersonalAnimeEpisode,
  mapJikanAnimeToPersonalDraft,
  markPersonalSeasonWatched,
  normalizePersonalAnimeRow,
  readGuestPersonalAnime,
  resetPersonalSeasonProgress,
  togglePersonalEpisodeWatched,
  upsertGuestPersonalAnime,
  validatePersonalAnimeInput,
  type StorageLike,
} from '../src/utils/personalAnimeTracker.ts';

function createKeyPairAndSigner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  function signJwtForUser(sub: string, extraClaims: Record<string, unknown> = {}) {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
    ).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({
        sub,
        sid: `sess_${sub}`,
        azp: 'https://anidub.in',
        exp: nowSec + 300,
        iat: nowSec - 10,
        nbf: nowSec - 10,
        ...extraClaims,
      })
    ).toString('base64url');
    const unsigned = `${header}.${payload}`;
    const signature = crypto
      .sign('RSA-SHA256', Buffer.from(unsigned), privateKey)
      .toString('base64url');
    return `${unsigned}.${signature}`;
  }

  return { publicPem: publicKey, signJwtForUser };
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bound = args;
          return this;
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          return (stmt.get(...(bound as Array<string | number | null>)) as Record<string, unknown>) || null;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          return {
            results:
              (stmt.all(...(bound as Array<string | number | null>)) as Array<Record<string, unknown>>) || [],
          };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...(bound as Array<string | number | null>));
          return {
            meta: {
              changes: Number(info.changes ?? 0),
              last_row_id: Number(info.lastInsertRowid ?? 0),
            },
          };
        },
      };
    },
  };
}

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('validatePersonalAnimeInput sanitizes fields and validates required title', () => {
  const missingTitle = validatePersonalAnimeInput({ title: '   ' });
  assert.equal(missingTitle.ok, false);

  const valid = validatePersonalAnimeInput({
    title: '<b>Steins;Gate</b>',
    external_mal_id: '9253',
    poster_url: 'https://cdn.myanimelist.net/images/anime/1935/127974l.jpg',
    media_type: 'TV Series',
    watch_language: 'Japanese Sub',
    status: 'Watching',
    total_episodes: 24,
    watched_episodes: [3, 1, 2, 2],
    personal_rating: 9.8,
    personal_notes: '<script>alert(1)</script>El Psy Kongroo',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.sanitized.title, 'Steins;Gate');
    assert.equal(valid.sanitized.external_mal_id, 9253);
    assert.equal(valid.sanitized.watch_language, 'Japanese Sub');
    assert.equal(valid.sanitized.status, 'Watching');
    assert.equal(valid.sanitized.total_episodes, 24);
    assert.deepEqual(valid.sanitized.watched_episodes, [1, 2, 3]);
    assert.equal(valid.sanitized.personal_rating, 9.8);
    assert.equal(valid.sanitized.personal_notes, 'alert(1)El Psy Kongroo');
  }
});

test('Episode grid progress helpers: +1 Ep, toggle episode, Mark Season Watched auto-syncs to Completed, and Reset', () => {
  const item = normalizePersonalAnimeRow({
    id: 1,
    title: 'Bocchi the Rock!',
    media_type: 'TV Series',
    watch_language: 'Japanese Sub',
    status: 'Plan to Watch',
    total_episodes: 12,
    watched_episodes_json: '[]',
  });
  assert.ok(item);

  // Incrementing from Plan to Watch marks Ep 1 and switches status to Watching
  const afterOne = incrementPersonalAnimeEpisode(item!);
  assert.deepEqual(afterOne.watched_episodes, [1]);
  assert.equal(afterOne.status, 'Watching');

  const progress1 = computePersonalAnimeProgress(afterOne);
  assert.equal(progress1.totalWatchedCount, 1);
  assert.equal(progress1.totalEpisodesCount, 12);
  assert.equal(progress1.percentComplete, 8);
  assert.equal(progress1.nextUnwatchedEpisode, 2);

  // Toggling episode 5 on
  const afterEp5 = togglePersonalEpisodeWatched(afterOne, 5);
  assert.deepEqual(afterEp5.watched_episodes, [1, 5]);

  // Mark Season Watched marks all 12 episodes and auto-syncs status to Completed
  const completedItem = markPersonalSeasonWatched(afterEp5);
  assert.equal(completedItem.watched_episodes.length, 12);
  assert.equal(completedItem.status, 'Completed');
  const completedProgress = computePersonalAnimeProgress(completedItem);
  assert.equal(completedProgress.percentComplete, 100);
  assert.equal(completedProgress.isFullyWatched, true);

  // Reset clears watched episodes and reverts status from Completed
  const resetItem = resetPersonalSeasonProgress(completedItem);
  assert.deepEqual(resetItem.watched_episodes, []);
  assert.equal(resetItem.status, 'Plan to Watch');
});

test('Dashboard stats, filtering, Jikan mapper, and guest localStorage helpers work offline', () => {
  const storage = createMemoryStorage();
  const s1 = upsertGuestPersonalAnime(
    {
      title: 'Monster',
      watch_language: 'Japanese Sub',
      status: 'Watching',
      total_episodes: 74,
      watched_episodes: [1, 2, 3, 4, 5],
      personal_rating: 9.5,
    },
    storage
  );
  assert.equal(s1.ok, true);

  const s2 = upsertGuestPersonalAnime(
    {
      title: 'Cowboy Bebop',
      watch_language: 'English Dub',
      status: 'Completed',
      total_episodes: 26,
      watched_episodes: Array.from({ length: 26 }, (_, i) => i + 1),
      personal_rating: 10,
    },
    storage
  );
  assert.equal(s2.ok, true);

  const allItems = readGuestPersonalAnime(storage);
  assert.equal(allItems.length, 2);

  const stats = computePersonalTrackerDashboardStats(allItems);
  assert.equal(stats.totalAnime, 2);
  assert.equal(stats.completedAnime, 1);
  assert.equal(stats.watchingAnime, 1);
  assert.equal(stats.totalEpisodesWatched, 31);

  const engOnly = filterPersonalAnimeList(allItems, { language: 'English Dub' });
  assert.equal(engOnly.length, 1);
  assert.equal(engOnly[0].title, 'Cowboy Bebop');

  const searchMonster = filterPersonalAnimeList(allItems, { search: 'monst' });
  assert.equal(searchMonster.length, 1);
  assert.equal(searchMonster[0].title, 'Monster');

  if (s1.ok) {
    const remaining = deleteGuestPersonalAnime(s1.item.id, storage);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].title, 'Cowboy Bebop');
  }

  const mappedJikan = mapJikanAnimeToPersonalDraft({
    mal_id: 52991,
    title: 'Sousou no Frieren',
    title_english: "Frieren: Beyond Journey's End",
    type: 'TV',
    episodes: 28,
    year: 2023,
    score: 9.32,
    images: {
      webp: { large_image_url: 'https://cdn.myanimelist.net/images/anime/1015/138006l.webp' },
    },
  });
  assert.ok(mappedJikan);
  assert.equal(mappedJikan?.external_mal_id, 52991);
  assert.equal(mappedJikan?.title, "Frieren: Beyond Journey's End");
  assert.equal(mappedJikan?.media_type, 'TV Series');
  assert.equal(mappedJikan?.total_episodes, 28);
});

test('Edge cache policy strictly bypasses /api/personal-anime', () => {
  const policy = resolvePublicCachePolicy(
    new Request('https://anidub.in/api/personal-anime', { method: 'GET' })
  );
  assert.equal(policy.cacheable, false);
  assert.equal(policy.cacheControl, 'no-store');
});

test('Backend /api/personal-anime enforces Clerk auth, CRUD persistence in D1, and strict user_id isolation', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  // Seed 1 public anime to verify personal tracker never leaks into public /api/anime
  sqlite
    .prepare(
      `INSERT INTO anime (id, title, slug, synopsis, cover_image, banner_image, rating, status, season, year, genres, languages, platform, watch_url)
       VALUES (101, 'Public Tamil Dub Anime', 'public-tamil-dub-anime', 'Public synopsis', 'https://example.com/poster.jpg', 'https://example.com/banner.jpg', 8.5, 'Airing', 'Fall', 2025, 'Action', 'Tamil', 'Crunchyroll', 'https://crunchyroll.com')`
    )
    .run();

  const { publicPem, signJwtForUser } = createKeyPairAndSigner();
  const userAlphaToken = signJwtForUser('user_alpha_111');
  const userBetaToken = signJwtForUser('user_beta_222');

  const env = {
    DB: createSqliteD1Adapter(sqlite),
    CLERK_JWT_KEY: publicPem,
  };

  // 1. Unauthenticated requests must be rejected with 401
  const unauthGet = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', { method: 'GET' }),
    env,
  });
  assert.equal(unauthGet.status, 401);

  const unauthPost = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Ghost in the Shell' }),
    }),
    env,
  });
  assert.equal(unauthPost.status, 401);

  // 2. User Alpha creates a personal anime entry
  const alphaCreateRes = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAlphaToken}`,
      },
      body: JSON.stringify({
        user_id: 'spoofed_other_user', // Must be ignored in favor of authenticated JWT sub
        external_mal_id: 47917,
        title: 'Bocchi the Rock!',
        poster_url: 'https://cdn.myanimelist.net/images/anime/1448/127956l.jpg',
        media_type: 'TV Series',
        watch_language: 'Japanese Sub',
        status: 'Watching',
        total_episodes: 12,
        watched_episodes: [1, 2, 3],
        personal_rating: 9.2,
        personal_notes: 'Watching in Japanese Sub with English subtitles',
      }),
    }),
    env,
  });
  assert.equal(alphaCreateRes.status, 201);
  assert.equal(alphaCreateRes.headers.get('Cache-Control'), 'no-store');
  const alphaCreatedBody = (await alphaCreateRes.json()) as Record<string, any>;
  assert.equal(alphaCreatedBody.success, true);
  assert.equal(alphaCreatedBody.user_id, 'user_alpha_111');
  const alphaEntryId = Number(alphaCreatedBody.item.id);
  assert.ok(alphaEntryId > 0);
  assert.equal(alphaCreatedBody.item.title, 'Bocchi the Rock!');
  assert.deepEqual(alphaCreatedBody.item.watched_episodes, [1, 2, 3]);

  // 3. User Beta creates their own personal anime entry
  const betaCreateRes = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userBetaToken}`,
      },
      body: JSON.stringify({
        title: 'Pluto',
        media_type: 'TV Series',
        watch_language: 'English Dub',
        status: 'Plan to Watch',
        total_episodes: 8,
      }),
    }),
    env,
  });
  assert.equal(betaCreateRes.status, 201);

  // 4. User Alpha listing /api/personal-anime ONLY sees User Alpha's entry
  const alphaListRes = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'GET',
      headers: { Authorization: `Bearer ${userAlphaToken}` },
    }),
    env,
  });
  assert.equal(alphaListRes.status, 200);
  const alphaListJson = (await alphaListRes.json()) as Record<string, any>;
  assert.equal(alphaListJson.data.length, 1);
  assert.equal(alphaListJson.data[0].title, 'Bocchi the Rock!');

  // 5. User Beta listing /api/personal-anime ONLY sees User Beta's entry
  const betaListRes = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'GET',
      headers: { Authorization: `Bearer ${userBetaToken}` },
    }),
    env,
  });
  assert.equal(betaListRes.status, 200);
  const betaListJson = (await betaListRes.json()) as Record<string, any>;
  assert.equal(betaListJson.data.length, 1);
  assert.equal(betaListJson.data[0].title, 'Pluto');

  // 6. User Beta attempting to PUT or DELETE User Alpha's entry gets 404 and cannot modify it
  const betaAttackPut = await onRequest({
    request: new Request(`https://anidub.in/api/personal-anime/${alphaEntryId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userBetaToken}`,
      },
      body: JSON.stringify({ title: 'Hacked Title', status: 'Dropped' }),
    }),
    env,
  });
  assert.equal(betaAttackPut.status, 404);

  const betaAttackDelete = await onRequest({
    request: new Request(`https://anidub.in/api/personal-anime/${alphaEntryId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userBetaToken}` },
    }),
    env,
  });
  assert.equal(betaAttackDelete.status, 404);

  // 7. User Alpha updates their own entry to 12/12 watched episodes -> auto-syncs to Completed
  const alphaUpdateRes = await onRequest({
    request: new Request(`https://anidub.in/api/personal-anime/${alphaEntryId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAlphaToken}`,
      },
      body: JSON.stringify({
        watched_episodes: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      }),
    }),
    env,
  });
  assert.equal(alphaUpdateRes.status, 200);
  const alphaUpdateJson = (await alphaUpdateRes.json()) as Record<string, any>;
  assert.equal(alphaUpdateJson.item.status, 'Completed');
  assert.equal(alphaUpdateJson.item.watched_episodes.length, 12);

  // 8. Public catalog /api/anime NEVER includes personal tracker items
  const publicCatalogRes = await onRequest({
    request: new Request('https://anidub.in/api/anime', { method: 'GET' }),
    env,
  });
  assert.equal(publicCatalogRes.status, 200);
  const publicCatalogText = await publicCatalogRes.text();
  assert.equal(publicCatalogText.includes('Bocchi the Rock!'), false);
  assert.equal(publicCatalogText.includes('Pluto'), false);

  // 9. User Alpha deletes their own entry
  const alphaDeleteRes = await onRequest({
    request: new Request(`https://anidub.in/api/personal-anime/${alphaEntryId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${userAlphaToken}` },
    }),
    env,
  });
  assert.equal(alphaDeleteRes.status, 200);

  const alphaAfterDeleteRes = await onRequest({
    request: new Request('https://anidub.in/api/personal-anime', {
      method: 'GET',
      headers: { Authorization: `Bearer ${userAlphaToken}` },
    }),
    env,
  });
  const alphaAfterDeleteJson = (await alphaAfterDeleteRes.json()) as Record<string, any>;
  assert.equal(alphaAfterDeleteJson.data.length, 0);

  sqlite.close();
});
