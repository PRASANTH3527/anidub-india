import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { onRequest } from '../functions/api/[[route]]';
import { invalidatePublicCatalogMemoryCaches } from '../src/server/routes/animeRoutes.ts';
import { filterCatalogByDiscoveryToggles } from '../src/utils/dubDiscoveryFilters.ts';
import { isPurelyUpcomingAnime } from '../src/utils/animeStatus.ts';
import { resolveScheduleEpisodeRelease } from '../src/utils/schedule.ts';
import {
  computeStarterCollectionCounts,
  filterCatalogByStarterCollection,
} from '../src/utils/starterCollections.ts';

function createD1WithVariableLimit(sqlite: DatabaseSync, maxVars = 99) {
  const wrap = (sql: string, bound: unknown[] = []) => ({
    bind(...args: unknown[]) {
      return wrap(sql, args);
    },
    async first<T = Record<string, unknown>>() {
      if (bound.length > maxVars) {
        throw new Error(`D1_ERROR: too many SQL variables (got ${bound.length}, max ${maxVars})`);
      }
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as any[]));
      return (row as T) ?? null;
    },
    async all<T = Record<string, unknown>>() {
      if (bound.length > maxVars) {
        throw new Error(`D1_ERROR: too many SQL variables (got ${bound.length}, max ${maxVars})`);
      }
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as any[]));
      return { results: rows as T[], success: true };
    },
    async run() {
      if (bound.length > maxVars) {
        throw new Error(`D1_ERROR: too many SQL variables (got ${bound.length}, max ${maxVars})`);
      }
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as any[]));
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });
  return {
    prepare(sql: string) {
      return wrap(sql);
    },
  };
}

test('Bug 1: Telugu + freeLegal + fullyDubbed returns 200 OK even with >120 dub-matrix rows (respects D1 100-variable limit)', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      slug TEXT,
      languages TEXT,
      platform TEXT,
      platforms_data TEXT,
      streaming_partners TEXT,
      genres TEXT,
      type TEXT,
      status TEXT,
      airing_status TEXT,
      episodes_count INTEGER,
      rating REAL,
      year INTEGER,
      popularity INTEGER,
      is_published INTEGER DEFAULT 1,
      cover_image TEXT,
      studio TEXT
    );
    CREATE TABLE anime_dub_matrix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id TEXT NOT NULL,
      language_code TEXT NOT NULL,
      season_number INTEGER DEFAULT 1,
      availability_status TEXT NOT NULL,
      dubbed_episodes INTEGER DEFAULT 0,
      total_episodes INTEGER DEFAULT 0,
      platform_name TEXT
    );
  `);

  const insertAnime = sqlite.prepare(
    `INSERT INTO anime (id, title, slug, languages, platform, platforms_data, streaming_partners, genres, type, status, airing_status, episodes_count, rating, year, popularity, is_published)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  const insertMatrix = sqlite.prepare(
    `INSERT INTO anime_dub_matrix (anime_id, language_code, season_number, availability_status, dubbed_episodes, total_episodes, platform_name)
     VALUES (?, 'te', 1, 'complete', 12, 12, ?)`
  );

  for (let i = 1; i <= 140; i++) {
    const plat = i % 2 === 0 ? 'Muse India' : 'Crunchyroll';
    insertAnime.run(
      i,
      `Telugu Anime ${i}`,
      `telugu-anime-${i}`,
      'Hindi, Telugu',
      plat,
      JSON.stringify([{ name: plat, status: 'Completed', languages: ['Telugu'] }]),
      JSON.stringify([]),
      'Action',
      'TV Series',
      'Completed',
      'Completed',
      12,
      8.1,
      2025,
      1000 - i
    );
    insertMatrix.run(String(i), plat);
  }

  const d1 = createD1WithVariableLimit(sqlite, 99);
  invalidatePublicCatalogMemoryCaches(d1 as any);

  const res = await onRequest({
    request: new Request(
      'https://anidub.in/api/anime?language=Telugu&freeLegal=true&fullyDubbed=true&page=1&limit=24'
    ),
    env: { DB: d1 },
  } as any);

  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.ok(Array.isArray(body.data));
  assert.equal(body.pagination.total, 70);
  assert.equal(body.data.length, 24);
  sqlite.close();
});

test('Bug 2: Watch Together (AND) computes true set intersection <= min(lang counts) and hides duplicate language row', () => {
  const catalog = [
    { id: 1, title: 'Both Released', languages: 'Tamil, Hindi', status: 'Completed' },
    { id: 2, title: 'Tamil Only', languages: 'Tamil', status: 'Completed' },
    { id: 3, title: 'Hindi Only', languages: 'Hindi', status: 'Completed' },
    { id: 4, title: 'Both Upcoming', languages: 'Tamil, Hindi', status: 'Upcoming', airing_status: 'Upcoming' },
  ];

  const releasedPool = catalog.filter((a) => !isPurelyUpcomingAnime(a));
  const tamilCount = releasedPool.filter((a) => a.languages.includes('Tamil')).length;
  const hindiCount = releasedPool.filter((a) => a.languages.includes('Hindi')).length;
  const intersection = filterCatalogByDiscoveryToggles(releasedPool, {
    watchTogetherLanguages: ['Tamil', 'Hindi'],
  });

  assert.equal(tamilCount, 2);
  assert.equal(hindiCount, 2);
  assert.equal(intersection.length, 1);
  assert.ok(intersection.length <= Math.min(tamilCount, hindiCount));
  assert.equal(intersection[0].id, 1);

  const catalogViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CatalogView.tsx'),
    'utf8'
  );
  assert.ok(
    catalogViewSrc.includes('{!watchTogetherEnabled ? ('),
    'CatalogView Filter modal must show a single unified language row when AND mode is enabled'
  );
});

test('Bug 3: AnimeDetailPage and WatchlistView unify progress and Completed status writes', () => {
  const detailSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
    'utf8'
  );
  const watchlistSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WatchlistView.tsx'),
    'utf8'
  );

  // +1 Watched in persistWatchedBySeason auto-adds to watchlist and updates status
  assert.match(
    detailSrc,
    /if\s*\(totalWatchedAcrossSeasons\s*>\s*0\)\s*\{\s*onUpdateStatus\?\.\(anime\.id,\s*effectiveStatus\);\s*if\s*\(!isInWatchlist\)\s*\{\s*onToggleWatchlist\(anime\.id\);/s
  );
  // Completed status fills anime_progress + anime_season_progress_v2
  assert.match(detailSrc, /storage\.setItem\('anime_progress'/);
  assert.match(detailSrc, /storage\.setItem\('anime_season_progress_v2'/);
  // WatchlistView merges cf_watch_progress_v1
  assert.match(watchlistSrc, /getAllWatchProgress\(localStorage,\s*userId\)/);
});

test('Bug 4: Schedule syncs Hunter x Hunter Tamil/Telugu to 50/148 instead of FINALE 148/148', () => {
  const hxh = {
    id: 500,
    title: 'Hunter x Hunter',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 148,
    airing_start_date: '2023-01-01',
    broadcast_day: 'Sunday',
    broadcast_time: '21:00',
    platforms_data: [
      {
        name: 'Crunchyroll',
        status: 'Airing',
        languages: ['Tamil', 'Telugu'],
        broadcastDay: 'Sunday',
        broadcastTime: '21:00',
        airingStartDate: '2023-01-01',
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'ta',
        availability_status: 'partial',
        dubbed_episodes: 50,
        total_episodes: 148,
        platform_name: 'Crunchyroll',
      },
      {
        season_number: 1,
        language_code: 'te',
        availability_status: 'partial',
        dubbed_episodes: 50,
        total_episodes: 148,
        platform_name: 'Crunchyroll',
      },
    ],
  };

  const info = resolveScheduleEpisodeRelease({
    anime: hxh,
    targetDayName: 'Sunday',
    now: new Date('2027-01-03T10:00:00.000Z'),
  });
  assert.equal(info.episodeNumber, 50);
  assert.equal(info.totalEpisodes, 148);
  assert.equal(info.isFinale, false);
  assert.match(info.episodeBadgeText || '', /50 \/ 148/);
});

test('Bug 5: 12-Episode Weekend Binges matches episodes_count (10-13) and LiveChat handles dub_radar room ID', () => {
  const mockCatalog = [
    { id: 1, title: '12-Ep Show', languages: 'Hindi', episodes_count: 12, type: 'TV Series', rating: 8.4 },
    { id: 2, title: '11-Ep Show', languages: 'Tamil', episodes_count: 11, type: 'TV Series', rating: 8.0 },
    { id: 3, title: '6-Ep OVA', languages: 'Hindi', episodes_count: 6, type: 'TV Series', rating: 7.5 },
    { id: 4, title: '24-Ep Show', languages: 'Hindi', episodes_count: 24, type: 'TV Series', rating: 8.9 },
    { id: 5, title: 'Movie', languages: 'Hindi', episodes_count: 12, type: 'Movie', rating: 8.6 },
  ];

  const counts = computeStarterCollectionCounts(mockCatalog, 'All');
  assert.equal(counts['weekend-binge'], 2);
  const hits = filterCatalogByStarterCollection(mockCatalog, 'weekend-binge', 'All');
  assert.deepEqual(
    hits.map((x) => x.id),
    [1, 2]
  );

  const liveChatSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LiveChat.tsx'),
    'utf8'
  );
  assert.ok(
    liveChatSrc.includes("lower === 'dub_radar'"),
    'LiveChat must recognize canonical dub_radar room id for auto-populated Dub Radar feed'
  );
});
