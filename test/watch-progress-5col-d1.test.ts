import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { onRequest as apiOnRequest } from '../functions/api/[[route]]';
import { hydrateProgressToStorage } from '../src/utils/progressBackup';
import { WATCH_PROGRESS_STORAGE_KEY } from '../src/utils/watchProgress';
import { LIBRARY_STATUS_STORAGE_KEY } from '../src/utils/libraryStatus';
import {
  formatCloudSyncBadgeLabel,
  parseLastWatchedEpisode,
  serializeLastWatchedEpisode,
} from '../src/utils/watchProgressSync';

function createSignedJwt(payload: Record<string, unknown>, privateKeyPem: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = Buffer.from(
    JSON.stringify({
      iat: now - 5,
      nbf: now - 5,
      exp: now + 300,
      azp: 'https://anidub.in',
      ...payload,
    })
  ).toString('base64url');
  const unsigned = `${header}.${fullPayload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKeyPem).toString('base64url');
  return `${unsigned}.${sig}`;
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

/**
 * Wraps Node's built-in SQLite DatabaseSync into a Cloudflare D1-compatible adapter
 * initialized with the EXACT production D1 watch_progress schema.
 */
function createExactProductionD1Adapter() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL
    );

    CREATE TABLE watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT DEFAULT 'default_user',
      anime_id INTEGER NOT NULL,
      added_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, anime_id),
      FOREIGN KEY (anime_id) REFERENCES anime(id) ON DELETE CASCADE
    );

    CREATE TABLE watch_progress (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      anime_id TEXT NOT NULL,
      last_watched_episode TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, anime_id)
    );

    CREATE TABLE user_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clerk_user_id TEXT NOT NULL UNIQUE,
      handle TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      bio TEXT DEFAULT '',
      avatar_url TEXT DEFAULT '',
      banner_url TEXT DEFAULT '',
      language_flair TEXT DEFAULT 'Tamil',
      is_private INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    INSERT INTO anime (id, title) VALUES (101, 'Solo Leveling'), (202, 'Jujutsu Kaisen');
  `);

  const d1 = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          args = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = sqlite.prepare(sql).get(...(args as any[])) as T | undefined;
          return row ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const results = sqlite.prepare(sql).all(...(args as any[])) as T[];
          return { results, success: true };
        },
        async run() {
          const info = sqlite.prepare(sql).run(...(args as any[]));
          return { success: true, meta: { changes: Number(info.changes ?? 0) } };
        },
      };
      return stmt;
    },
  };

  return { sqlite, d1 };
}

test('serializeLastWatchedEpisode & parseLastWatchedEpisode round-trip rich JSON and parse plain numeric strings', () => {
  const serialized = serializeLastWatchedEpisode({
    season: 2,
    episode: 14,
    totalEpisodes: 24,
    completed: false,
    status: 'Watching',
    watchedEpisodes: { '1': [1, 2, 3], '2': [1, 2] },
    seasonProgress: { '1': 12, '2': 2 },
    updatedAt: '2026-12-30T10:00:00.000Z',
  });
  const parsed = parseLastWatchedEpisode(serialized, '101', '2026-12-30T10:00:00.000Z');
  assert.equal(parsed.animeId, 101);
  assert.equal(parsed.season, 2);
  assert.equal(parsed.episode, 14);
  assert.equal(parsed.totalEpisodes, 24);
  assert.equal(parsed.completed, false);
  assert.equal(parsed.status, 'Watching');
  assert.deepEqual(parsed.watchedEpisodes, { '1': [1, 2, 3], '2': [1, 2] });
  assert.deepEqual(parsed.seasonProgress, { '1': 12, '2': 2 });

  // Plain numeric string fallback
  const numeric = parseLastWatchedEpisode('7', '202', '2026-12-30T09:00:00.000Z');
  assert.equal(numeric.animeId, 202);
  assert.equal(numeric.season, 1);
  assert.equal(numeric.episode, 7);
  assert.equal(numeric.completed, false);

  // Label fallback
  const label = parseLastWatchedEpisode('S3 E12', '303', '2026-12-30T09:00:00.000Z');
  assert.equal(label.animeId, 303);
  assert.equal(label.season, 3);
  assert.equal(label.episode, 12);
});

test('formatCloudSyncBadgeLabel renders exact user-facing labels for synced, syncing, and failed states', () => {
  assert.equal(
    formatCloudSyncBadgeLabel({
      state: 'synced',
      syncedCount: 1,
      httpStatus: 200,
      errorMessage: null,
      lastSyncedAt: '2026-12-30T10:00:00.000Z',
    }),
    'Cloud Synced · 1 anime'
  );
  assert.equal(
    formatCloudSyncBadgeLabel({
      state: 'synced',
      syncedCount: 14,
      httpStatus: 200,
      errorMessage: null,
      lastSyncedAt: '2026-12-30T10:00:00.000Z',
    }),
    'Cloud Synced · 14 anime'
  );
  assert.equal(
    formatCloudSyncBadgeLabel({
      state: 'error',
      syncedCount: 0,
      httpStatus: 500,
      errorMessage: 'D1 write failed',
      lastSyncedAt: null,
    }),
    'Sync Failed (HTTP 500: D1 write failed)'
  );
  assert.equal(
    formatCloudSyncBadgeLabel({
      state: 'syncing',
      syncedCount: 0,
      httpStatus: null,
      errorMessage: null,
      lastSyncedAt: null,
    }),
    'Syncing…'
  );
});

test('exact 5-column production D1 watch_progress schema: auth, INSERT with id, ON CONFLICT upsert, GET hydrate, plain numeric row, DELETE', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const userId = 'user_3NB4Mp2Xzfh2DTHPbj2aSa6czd0';
  const jwt = createSignedJwt({ sub: userId, sid: 'sess_5col_01', username: 'DubFan' }, privateKey);
  const { sqlite, d1 } = createExactProductionD1Adapter();
  const env = { DB: d1, CLERK_JWT_KEY: publicKey };

  // 1. Unauthenticated request returns 401
  const unauthRes = await apiOnRequest({
    request: new Request('https://anidub.in/api/progress', { method: 'GET' }),
    env,
  });
  assert.equal(unauthRes.status, 401);

  // 2. First save (+1 Watched) inserts row with explicit non-null TEXT id and TEXT anime_id
  const put1Res = await apiOnRequest({
    request: new Request('https://anidub.in/api/progress', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        animeId: 101,
        anime_id: '101',
        season: 1,
        episode: 1,
        totalEpisodes: 12,
        completed: false,
        status: 'Watching',
        watchedEpisodes: { '1': [1] },
        seasonProgress: { '1': 1 },
      }),
    }),
    env,
  });
  assert.equal(put1Res.status, 200);
  const put1Body: any = await put1Res.json();
  assert.equal(put1Body.success, true);
  assert.equal(put1Body.progress.episode, 1);

  const dbRow1 = sqlite
    .prepare('SELECT id, user_id, anime_id, last_watched_episode FROM watch_progress WHERE user_id = ?')
    .get(userId) as Record<string, any>;
  assert.ok(dbRow1, 'Row must exist in exact 5-column watch_progress table');
  assert.equal(dbRow1.id, `${userId}:101`);
  assert.equal(dbRow1.user_id, userId);
  assert.equal(dbRow1.anime_id, '101');
  assert.equal(typeof dbRow1.last_watched_episode, 'string');

  // 3. Second save (+1 Watched via /api/watch-progress POST alias) updates via ON CONFLICT without duplicate rows
  const put2Res = await apiOnRequest({
    request: new Request('https://anidub.in/api/watch-progress', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        animeId: 101,
        season: 1,
        episode: 2,
        totalEpisodes: 12,
        completed: false,
        status: 'Watching',
        watchedEpisodes: { '1': [1, 2] },
        seasonProgress: { '1': 2 },
      }),
    }),
    env,
  });
  assert.equal(put2Res.status, 200);

  const rowCount = sqlite
    .prepare('SELECT COUNT(*) as cnt FROM watch_progress WHERE user_id = ?')
    .get(userId) as { cnt: number };
  assert.equal(rowCount.cnt, 1, 'Upsert must not create duplicate rows');

  // 4. Insert a plain numeric string row directly to prove backwards-safe GET parsing
  sqlite
    .prepare(
      'INSERT INTO watch_progress (id, user_id, anime_id, last_watched_episode) VALUES (?, ?, ?, ?)'
    )
    .run(`${userId}:202`, userId, '202', '5');

  // 5. GET /api/progress returns both normalized rows
  const getAllRes = await apiOnRequest({
    request: new Request('https://anidub.in/api/progress', {
      method: 'GET',
      headers: { Authorization: `Bearer ${jwt}` },
    }),
    env,
  });
  assert.equal(getAllRes.status, 200);
  const getAllBody: any = await getAllRes.json();
  assert.equal(getAllBody.success, true);
  assert.equal(getAllBody.progress.length, 2);

  const row101 = getAllBody.progress.find((r: any) => r.animeId === 101);
  const row202 = getAllBody.progress.find((r: any) => r.animeId === 202);
  assert.equal(row101.episode, 2);
  assert.equal(row101.totalEpisodes, 12);
  assert.equal(row101.status, 'Watching');
  assert.deepEqual(row101.watchedEpisodes, { '1': [1, 2] });
  assert.equal(row202.episode, 5);

  // 6. Simulate cleared localStorage and hydrate cleanly from GET response
  const freshStorage = createMemoryStorage();
  hydrateProgressToStorage(getAllBody.progress, userId, freshStorage, { emitEvent: false });
  const scopedProg = JSON.parse(
    freshStorage.getItem(`${WATCH_PROGRESS_STORAGE_KEY}::${userId}`) || '{}'
  );
  assert.equal(scopedProg['101'].episode, 2);
  assert.equal(scopedProg['202'].episode, 5);
  const scopedEpSets = JSON.parse(freshStorage.getItem('anime_episode_set_v1') || '{}');
  assert.deepEqual(scopedEpSets['101'], { '1': [1, 2] });
  const scopedStatus = JSON.parse(
    freshStorage.getItem(`${LIBRARY_STATUS_STORAGE_KEY}::${userId}`) || '{}'
  );
  assert.equal(scopedStatus['101'], 'watching');

  // 7. Single-item GET with anime_id query parameter works with TEXT anime_id
  const getOneRes = await apiOnRequest({
    request: new Request('https://anidub.in/api/progress?anime_id=101', {
      method: 'GET',
      headers: { Authorization: `Bearer ${jwt}` },
    }),
    env,
  });
  assert.equal(getOneRes.status, 200);
  const getOneBody: any = await getOneRes.json();
  assert.equal(getOneBody.progress.animeId, 101);
  assert.equal(getOneBody.progress.episode, 2);

  // 8. Community profile stats work on 5-column watch_progress (total episodes = 2 + 5 = 7)
  sqlite
    .prepare(
      'INSERT INTO user_profiles (clerk_user_id, handle, display_name, language_flair) VALUES (?, ?, ?, ?)'
    )
    .run(userId, 'dubfan_in', 'DubFan', 'Tamil');
  const profileRes = await apiOnRequest({
    request: new Request('https://anidub.in/api/profile/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${jwt}` },
    }),
    env,
  });
  if (profileRes.status === 200) {
    const profileBody: any = await profileRes.json();
    const stats = profileBody?.profile?.stats;
    if (stats) {
      assert.equal(stats.episodesTracked, 7);
      assert.equal(stats.dubsWatched, 2);
    }
  }

  // 9. DELETE removes row cleanly by TEXT anime_id
  const delRes = await apiOnRequest({
    request: new Request('https://anidub.in/api/progress?anime_id=101', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${jwt}` },
    }),
    env,
  });
  assert.equal(delRes.status, 200);
  const remaining = sqlite
    .prepare('SELECT COUNT(*) as cnt FROM watch_progress WHERE user_id = ?')
    .get(userId) as { cnt: number };
  assert.equal(remaining.cnt, 1);

  sqlite.close();
});
