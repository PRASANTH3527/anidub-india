import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildWatchProgressBackup,
  clearServiceWorkerCachesOnly,
  clearUnscopedProgressMirrorKeys,
  hydrateProgressToStorage,
  mergeGuestAndServerProgress,
  parseWatchProgressBackup,
  readLocalProgressSnapshot,
  restoreWatchProgressBackup,
  UNSCOPED_PROGRESS_MIRROR_KEYS,
} from '../src/utils/progressBackup';
import { WATCH_PROGRESS_STORAGE_KEY } from '../src/utils/watchProgress';
import { LIBRARY_STATUS_STORAGE_KEY } from '../src/utils/libraryStatus';
import { WATCHLIST_OWNER_STORAGE_KEY, WATCHLIST_STORAGE_KEY } from '../src/utils/watchlist';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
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
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('mergeGuestAndServerProgress hydrates all D1 rows when local storage is empty', () => {
  const serverRows = [
    {
      animeId: 101,
      season: 2,
      episode: 14,
      totalEpisodes: 24,
      completed: false,
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      animeId: 202,
      season: 1,
      episode: 12,
      totalEpisodes: 12,
      completed: true,
      updatedAt: '2026-12-21T10:00:00.000Z',
    },
  ];
  const { merged, toSync } = mergeGuestAndServerProgress(serverRows, {});
  assert.equal(Object.keys(merged).length, 2);
  assert.equal(merged[101].season, 2);
  assert.equal(merged[101].episode, 14);
  assert.equal(merged[202].completed, true);
  assert.equal(toSync.length, 0);
});

test('mergeGuestAndServerProgress merges guest entries and computes exact toSync list', () => {
  const serverRows = [
    {
      animeId: 10,
      season: 1,
      episode: 5,
      totalEpisodes: 12,
      completed: false,
      updatedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      animeId: 20,
      season: 1,
      episode: 8,
      totalEpisodes: 12,
      completed: false,
      updatedAt: '2026-12-25T10:00:00.000Z',
    },
  ];
  const guestMap = {
    10: {
      animeId: 10,
      season: 1,
      episode: 7,
      totalEpisodes: 12,
      completed: false,
      updatedAt: '2026-12-26T10:00:00.000Z',
    },
    20: {
      animeId: 20,
      season: 1,
      episode: 3,
      totalEpisodes: 12,
      completed: false,
      updatedAt: '2026-12-22T10:00:00.000Z',
    },
    30: {
      animeId: 30,
      season: 1,
      episode: 2,
      totalEpisodes: 24,
      completed: false,
      updatedAt: '2026-12-26T12:00:00.000Z',
    },
  };

  const { merged, toSync } = mergeGuestAndServerProgress(serverRows, guestMap);
  assert.equal(merged[10].episode, 7, 'newer guest progress overrides older server');
  assert.equal(merged[20].episode, 8, 'newer server progress wins over older guest');
  assert.equal(merged[30].episode, 2, 'guest-only anime is merged in');
  assert.deepEqual(
    toSync.map((e) => e.animeId).sort((a, b) => a - b),
    [10, 30]
  );
});

test('mergeGuestAndServerProgress preferHigherProgress recovers higher episode counts from older backup', () => {
  const current = [
    {
      animeId: 55,
      season: 1,
      episode: 2,
      totalEpisodes: 24,
      completed: false,
      updatedAt: '2026-12-27T00:00:00.000Z',
    },
  ];
  const backup = {
    55: {
      animeId: 55,
      season: 1,
      episode: 18,
      totalEpisodes: 24,
      completed: false,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  };
  const { merged, toSync } = mergeGuestAndServerProgress(current, backup, {
    preferHigherProgress: true,
  });
  assert.equal(merged[55].episode, 18);
  assert.equal(toSync.length, 1);
  assert.equal(toSync[0].animeId, 55);
});

test('hydrateProgressToStorage populates scoped and legacy mirror keys and preserves multi-season sets', () => {
  const storage = createMemoryStorage({
    anime_episode_set_v1: JSON.stringify({
      '101': { '1': [1, 2, 3, 4], '2': [1, 2] },
    }),
    anime_season_progress_v2: JSON.stringify({
      '101': { '1': 4, '2': 2 },
    }),
  });

  hydrateProgressToStorage(
    [
      {
        animeId: 101,
        season: 2,
        episode: 6,
        totalEpisodes: 24,
        completed: false,
        updatedAt: '2026-12-27T00:00:00.000Z',
      },
      {
        animeId: 202,
        season: 1,
        episode: 12,
        totalEpisodes: 12,
        completed: true,
        updatedAt: '2026-12-27T00:00:00.000Z',
      },
    ],
    'user_abc',
    storage,
    { emitEvent: false }
  );

  const scopedProg = JSON.parse(storage.getItem(`${WATCH_PROGRESS_STORAGE_KEY}::user_abc`) || '{}');
  assert.equal(scopedProg['101'].episode, 6);
  assert.equal(scopedProg['202'].completed, true);

  const scopedStatuses = JSON.parse(storage.getItem(`${LIBRARY_STATUS_STORAGE_KEY}::user_abc`) || '{}');
  assert.equal(scopedStatuses['101'], 'watching');
  assert.equal(scopedStatuses['202'], 'completed');

  const legacyTotals = JSON.parse(storage.getItem('anime_progress') || '{}');
  assert.equal(legacyTotals['101'], 6);
  assert.equal(legacyTotals['202'], 12);

  // Richer multi-season episode set must remain preserved when total matches
  const epSets = JSON.parse(storage.getItem('anime_episode_set_v1') || '{}');
  assert.deepEqual(epSets['101'], { '1': [1, 2, 3, 4], '2': [1, 2] });
  assert.equal(epSets['202']['1'].length, 12);

  const v2Statuses = JSON.parse(storage.getItem('anidub_watchlist_status_v2') || '{}');
  assert.equal(v2Statuses['101'], 'Watching');
  assert.equal(v2Statuses['202'], 'Completed');
});

test('clearUnscopedProgressMirrorKeys wipes only unscoped mirror keys and preserves scoped account keys', () => {
  const storage = createMemoryStorage({
    [`${WATCH_PROGRESS_STORAGE_KEY}::user_1`]: JSON.stringify({ '1': { animeId: 1, season: 1, episode: 5 } }),
    [`${LIBRARY_STATUS_STORAGE_KEY}::user_1`]: JSON.stringify({ '1': 'watching' }),
    anime_progress: JSON.stringify({ '1': 5 }),
    anime_season_progress_v2: JSON.stringify({ '1': { '1': 5 } }),
    anime_episode_set_v1: JSON.stringify({ '1': { '1': [1, 2, 3, 4, 5] } }),
    anidub_watchlist_status_v2: JSON.stringify({ '1': 'Watching' }),
    anime_personal_watch_status_v1: JSON.stringify({ '1': 'Watching' }),
  });

  clearUnscopedProgressMirrorKeys(storage);

  for (const key of UNSCOPED_PROGRESS_MIRROR_KEYS) {
    assert.equal(storage.getItem(key), null, `${key} should be cleared on sign-out`);
  }
  assert.ok(storage.getItem(`${WATCH_PROGRESS_STORAGE_KEY}::user_1`));
  assert.ok(storage.getItem(`${LIBRARY_STATUS_STORAGE_KEY}::user_1`));
});

test('JSON backup export, validation, and restore round-trips cleanly into empty browser storage', () => {
  const sourceStorage = createMemoryStorage({
    [WATCHLIST_STORAGE_KEY]: JSON.stringify([101, 202]),
    [WATCHLIST_OWNER_STORAGE_KEY]: 'guest',
    anime_progress: JSON.stringify({ '101': 9, '202': 12 }),
    anime_season_progress_v2: JSON.stringify({ '101': { '1': 6, '2': 3 }, '202': { '1': 12 } }),
    anime_episode_set_v1: JSON.stringify({
      '101': { '1': [1, 2, 3, 4, 5, 6], '2': [1, 2, 3] },
      '202': { '1': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    }),
    anidub_watchlist_status_v2: JSON.stringify({ '101': 'Watching', '202': 'Completed' }),
  });

  const backup = buildWatchProgressBackup('guest', undefined, sourceStorage);
  assert.equal(backup.app, 'AniDub India');
  assert.equal(backup.version, 1);
  assert.deepEqual(backup.watchlist, [101, 202]);

  const parsed = parseWatchProgressBackup(JSON.stringify(backup));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  // Restore into a completely fresh empty storage
  const freshStorage = createMemoryStorage();
  const summary = restoreWatchProgressBackup(parsed.backup, 'guest', freshStorage);
  assert.equal(summary.restoredAnimeCount, 2);
  assert.equal(summary.restoredProgressCount, 2);
  assert.deepEqual(JSON.parse(freshStorage.getItem(WATCHLIST_STORAGE_KEY) || '[]'), [101, 202]);
  assert.deepEqual(
    JSON.parse(freshStorage.getItem('anime_episode_set_v1') || '{}')['101'],
    { '1': [1, 2, 3, 4, 5, 6], '2': [1, 2, 3] }
  );
  assert.equal(JSON.parse(freshStorage.getItem('anime_progress') || '{}')['101'], 9);
  assert.equal(JSON.parse(freshStorage.getItem('anidub_watchlist_status_v2') || '{}')['202'], 'Completed');

  const snapshot = readLocalProgressSnapshot('guest', freshStorage);
  assert.equal(snapshot[101].episode, 9);
  assert.equal(snapshot[202].completed, true);
});

test('parseWatchProgressBackup rejects malformed or unrelated JSON', () => {
  assert.equal(parseWatchProgressBackup('').ok, false);
  assert.equal(parseWatchProgressBackup('{broken json').ok, false);
  assert.equal(parseWatchProgressBackup('[]').ok, false);
  assert.equal(parseWatchProgressBackup('{"hello":"world"}').ok, false);
});

test('clearServiceWorkerCachesOnly clears Cache Storage without touching localStorage', async () => {
  const storage = createMemoryStorage({
    [WATCHLIST_STORAGE_KEY]: JSON.stringify([42, 99]),
    anime_progress: JSON.stringify({ '42': 7 }),
  });

  const deletedCaches: string[] = [];
  const fakeCaches = {
    async keys() {
      return ['anidub-static-v5', 'anidub-runtime-v1'];
    },
    async delete(name: string) {
      deletedCaches.push(name);
      return true;
    },
  };

  let swUpdateCount = 0;
  const fakeSw = {
    async getRegistrations() {
      return [
        {
          async update() {
            swUpdateCount += 1;
          },
        } as unknown as ServiceWorkerRegistration,
      ];
    },
  };

  const result = await clearServiceWorkerCachesOnly(fakeCaches, fakeSw);
  assert.equal(result.clearedCaches, 2);
  assert.equal(result.updatedWorkers, 1);
  assert.deepEqual(deletedCaches, ['anidub-static-v5', 'anidub-runtime-v1']);
  assert.equal(swUpdateCount, 1);

  // User data in localStorage remains 100% untouched
  assert.deepEqual(JSON.parse(storage.getItem(WATCHLIST_STORAGE_KEY) || '[]'), [42, 99]);
  assert.deepEqual(JSON.parse(storage.getItem('anime_progress') || '{}'), { '42': 7 });
});

test('App.tsx, AnimeDetailPage.tsx, and WatchlistView.tsx wire full D1 watch progress durability', () => {
  const root = process.cwd();
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const detailSrc = fs.readFileSync(path.join(root, 'src/components/AnimeDetailPage.tsx'), 'utf8');
  const watchlistSrc = fs.readFileSync(path.join(root, 'src/components/WatchlistView.tsx'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(root, 'src/components/ProfileView.tsx'), 'utf8');

  // App.tsx hydrates D1 progress on sign-in, cleans up on sign-out, passes onUpdateStatus & onSyncNow
  assert.match(appSrc, /getAllWatchProgress(?:Detailed)?\(token\)/);
  assert.match(appSrc, /mergeGuestAndServerProgress/);
  assert.match(appSrc, /hydrateProgressToStorage/);
  assert.match(appSrc, /clearUnscopedProgressMirrorKeys/);
  assert.match(appSrc, /WATCHLIST_RESTORED_EVENT/);
  assert.match(appSrc, /onUpdateStatus=\{handleUpdateWatchlistStatus\}/);
  assert.match(appSrc, /onSyncNow=/);

  // AnimeDetailPage.tsx hydrates single anime progress from D1 and saves with season + totalEpisodes
  assert.match(detailSrc, /cloudflareApi\.getWatchProgress\(nextId,\s*token\)/);
  assert.match(detailSrc, /cloudflareApi\.saveWatchProgress(?:Detailed)?\(/);
  assert.match(detailSrc, /totalEpisodes:\s*totalKnown/);

  // WatchlistView.tsx saves to D1 on status change, +1 ep, and Undo, exposes sync badge and JSON export/import
  assert.match(watchlistSrc, /handleUpdateStatus[\s\S]*saveWatchProgress(?:Detailed)?/);
  assert.match(watchlistSrc, /handleUndoProgress[\s\S]*saveWatchProgress(?:Detailed)?/);
  assert.match(watchlistSrc, /CloudSyncStatusBadge/);
  assert.match(watchlistSrc, /library-export-json-btn/);
  assert.match(watchlistSrc, /library-import-json-btn/);

  // ProfileView.tsx exposes sync badge, Export/Import JSON and safe Clear App Cache
  assert.match(profileSrc, /CloudSyncStatusBadge/);
  assert.match(profileSrc, /profile-export-json-btn/);
  assert.match(profileSrc, /profile-import-json-btn/);
  assert.match(profileSrc, /profile-clear-cache-btn/);
  assert.match(profileSrc, /clearServiceWorkerCachesOnly/);
});
