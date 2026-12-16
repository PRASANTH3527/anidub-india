import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  computeEpisodesPerSeasonString,
  computeTotalReleasedEpisodesFromMixedEntries,
  normalizeEditableSeasonStatus,
  parseEditableMixedEntries,
  serializeEditableMixedEntries,
} from '../utils/mixedEntriesEditor';
import { buildAutoSyncDubMatrixRows } from '../utils/adminOpsPro';
import { isPurelyUpcomingAnime } from '../utils/animeStatus';
import {
  formatSeasonDubEpisodeBadge,
  normalizeDubSeasonBreakdowns,
} from '../utils/dubProgress';
import { handleAnimeRoutes } from '../server/routes/animeRoutes';
import type { D1DatabaseLike, RouteContext } from '../server/routes/shared';

function createTestAdminJwt() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'ins_test_season_status', cat: 'cl_B7d4PD222AAA' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_admin_season_1',
      sid: 'sess_admin_season_1',
      iss: 'https://clerk.anidub.in',
      azp: 'https://anidub.in',
      email: 'admin@anidub.test',
      email_verified: true,
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .end()
    .sign(privateKey)
    .toString('base64url');
  return {
    token: `${signingInput}.${signature}`,
    publicKeyPem: publicKey,
  };
}

test('normalizeEditableSeasonStatus and parseEditableMixedEntries preserve explicit status and fallback cleanly', () => {
  assert.equal(normalizeEditableSeasonStatus('Upcoming', { episodes: 0 }), 'Upcoming');
  assert.equal(normalizeEditableSeasonStatus('Airing', { episodes: 6 }), 'Airing');
  assert.equal(normalizeEditableSeasonStatus('Completed', { episodes: 12 }), 'Completed');
  assert.equal(
    normalizeEditableSeasonStatus('', { name: 'Season 3 (Upcoming)', episodes: 0 }),
    'Upcoming'
  );
  // Default for existing seasons with episodes > 0 and no saved status -> Completed
  assert.equal(normalizeEditableSeasonStatus('', { episodes: 13 }), 'Completed');

  const parsed = parseEditableMixedEntries(
    {
      status: 'Completed',
      mixed_entries: [
        { type: 'TV Season', seasonNumber: '1', episodes: 13, releaseYear: 2023, languages: ['Hindi', 'Tamil'] },
        { type: 'TV Season', seasonNumber: '2', episodes: 12, year: 2024, status: 'Airing', languages: ['Hindi'] },
        { type: 'TV Season', name: 'Season 3', seasonNumber: '3', episodes: 0, year: 2027, status: 'Upcoming', languages: ['Hindi', 'Tamil', 'Telugu'] },
        { type: 'TV Season', name: 'Season 4 (Upcoming)', seasonNumber: '4', languages: ['Hindi'] },
      ],
    },
    'Completed'
  );

  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].status, 'Completed');
  assert.equal(parsed[0].releaseYear, '2023');
  assert.equal(parsed[0].episodes, '13');

  assert.equal(parsed[1].status, 'Airing');
  assert.equal(parsed[1].releaseYear, '2024');

  assert.equal(parsed[2].status, 'Upcoming');
  assert.equal(parsed[2].releaseYear, '2027');
  assert.equal(parsed[2].episodes, '0');
  assert.deepEqual(parsed[2].languages, ['Hindi', 'Tamil', 'Telugu']);

  // Missing episode count on Upcoming entry stays blank instead of forcing 12
  assert.equal(parsed[3].status, 'Upcoming');
  assert.equal(parsed[3].episodes, '');
});

test('serializeEditableMixedEntries and episode total calculators allow Upcoming 0/empty eps and preserve all required fields', () => {
  const draft = parseEditableMixedEntries({
    status: 'Completed',
    mixed_entries: [
      { id: 1, entryType: 'TV Season', seasonNumber: '1', episodes: 13, releaseYear: 2023, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { id: 2, entryType: 'TV Season', seasonNumber: '2', episodes: 12, releaseYear: 2024, status: 'Completed', languages: ['Hindi', 'Tamil'] },
    ],
  });

  // Add Season 3 as Upcoming with 0 episodes, year 2027, and announced Indian dub languages
  draft.push({
    id: 'entry-3',
    entryType: 'TV Season',
    seasonNumber: '3',
    displayTitle: '',
    releaseYear: '2027',
    episodes: '',
    status: 'Upcoming',
    languages: ['Hindi', 'Tamil', 'Telugu'],
    parts: [],
  });

  const serialized = serializeEditableMixedEntries(draft, ['Hindi']);
  assert.equal(serialized.length, 3);
  assert.equal(serialized[0].status, 'Completed');
  assert.equal(serialized[1].status, 'Completed');
  assert.equal(serialized[2].status, 'Upcoming');
  assert.equal(serialized[2].year, 2027);
  assert.equal(serialized[2].releaseYear, 2027);
  assert.equal(serialized[2].episodes, 0);
  assert.equal(serialized[2].episodeCount, 0);
  assert.deepEqual(serialized[2].languages, ['Hindi', 'Tamil', 'Telugu']);

  // Parent total episodes only sums released/non-upcoming counts (13 + 12 = 25), and episodes_per_season stays clean
  assert.equal(computeTotalReleasedEpisodesFromMixedEntries(serialized), 25);
  assert.equal(computeEpisodesPerSeasonString(draft), '13|12|0');
});

test('buildAutoSyncDubMatrixRows skips Upcoming seasons on a Completed parent anime and syncs Completed seasons cleanly', () => {
  const rows = buildAutoSyncDubMatrixRows({
    id: 88,
    status: 'Completed',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
    mixed_entries: [
      { type: 'TV Season', seasonNumber: '1', episodes: 13, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', seasonNumber: '2', episodes: 12, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', seasonNumber: '3', episodes: 0, year: 2027, status: 'Upcoming', languages: ['Hindi', 'Tamil', 'Telugu'] },
    ],
  });

  const s1Rows = rows.filter((r) => r.season_number === 1);
  const s2Rows = rows.filter((r) => r.season_number === 2);
  const s3Rows = rows.filter((r) => r.season_number === 3);

  assert.equal(s1Rows.length, 2);
  assert.equal(s1Rows[0].availability_status, 'complete');
  assert.equal(s1Rows[0].dubbed_episodes, 13);

  assert.equal(s2Rows.length, 2);
  assert.equal(s2Rows[0].availability_status, 'complete');
  assert.equal(s2Rows[0].dubbed_episodes, 12);

  // Upcoming Season 3 must NEVER get fake 1/1 complete dub matrix rows
  assert.equal(s3Rows.length, 0);
});

test('Detail page breakdown and Catalog count treat Completed parent + Upcoming S3 accurately', () => {
  const animeRecord = {
    id: 88,
    slug: 'mashle-magic-and-muscles',
    title: 'Mashle: Magic and Muscles',
    type: 'TV Series',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 25,
    episodes_per_season: '13|12|0',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
    mixed_entries: [
      { type: 'TV Season', name: 'Season 1', seasonNumber: '1', episodes: 13, year: 2023, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', name: 'Season 2', seasonNumber: '2', episodes: 12, year: 2024, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', name: 'Season 3', seasonNumber: '3', episodes: 0, episodeCount: 0, year: 2027, releaseYear: 2027, status: 'Upcoming', languages: ['Hindi', 'Tamil', 'Telugu'] },
    ],
    dub_matrix: [
      { season_number: 1, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 13, total_episodes: 13, availability_status: 'complete' },
      { season_number: 2, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
    ],
  };

  // Catalog count: must NOT be purely Upcoming
  assert.equal(isPurelyUpcomingAnime(animeRecord, animeRecord.dub_matrix), false);
  // Even if parent status were temporarily Upcoming, having a Completed season keeps it in catalogCount
  assert.equal(
    isPurelyUpcomingAnime({ ...animeRecord, status: 'Upcoming', airing_status: 'Upcoming' }, []),
    false
  );

  // Detail page Seasons & Dubs breakdown
  const seasons = normalizeDubSeasonBreakdowns(animeRecord);
  assert.equal(seasons.length, 3);
  assert.equal(seasons[0].isUpcoming, false);
  assert.equal(seasons[0].totalEpisodes, 13);
  assert.equal(seasons[1].isUpcoming, false);
  assert.equal(seasons[1].totalEpisodes, 12);

  assert.equal(seasons[2].isUpcoming, true);
  assert.equal(seasons[2].releaseYear, 2027);
  assert.equal(seasons[2].totalEpisodes, null);
  assert.deepEqual(
    seasons[2].languages.map((l) => l.language),
    ['Hindi', 'Tamil', 'Telugu']
  );

  const s3Badge = formatSeasonDubEpisodeBadge({
    dubbedEpisodes: seasons[2].languages[0].dubbedEpisodes,
    totalEpisodes: seasons[2].totalEpisodes,
    isComplete: seasons[2].languages[0].isComplete,
    availabilityStatus: seasons[2].languages[0].availabilityStatus,
    seasonIsUpcoming: seasons[2].isUpcoming,
  });
  assert.equal(s3Badge.tone, 'upcoming');
  assert.equal(s3Badge.text, 'Upcoming • Dub TBA');
});

test('PUT /api/anime/:id persists per-season Upcoming status in both mixedEntries and mixed_entries, keeps parent Completed, and invalidates ANIDUB_CACHE', async () => {
  const { token, publicKeyPem } = createTestAdminJwt();
  const storedRow: Record<string, unknown> = {
    id: 88,
    slug: 'mashle-magic-and-muscles',
    title: 'Mashle: Magic and Muscles',
    synopsis: 'Magic comedy anime.',
    cover_image: 'https://cdn.example.com/mashle.jpg',
    banner_image: 'https://cdn.example.com/mashle.jpg',
    rating: 8.2,
    episodes_count: 25,
    status: 'Completed',
    airing_status: 'Completed',
    submissionStatus: 'approved',
    approval_status: 'approved',
    is_deleted: 0,
    is_published: 1,
    season: '',
    year: 2023,
    genres: 'Action,Comedy,Fantasy',
    languages: 'Hindi, Tamil',
    platform: 'Crunchyroll',
    type: 'TV Series',
    studio: 'A-1 Pictures',
    platforms_data: JSON.stringify([{ name: 'Crunchyroll', url: 'https://www.crunchyroll.com/mashle', languages: ['Hindi', 'Tamil'] }]),
    streaming_partners: JSON.stringify([{ name: 'Crunchyroll', url: 'https://www.crunchyroll.com/mashle', languages: ['Hindi', 'Tamil'] }]),
    watch_url: 'https://www.crunchyroll.com/mashle',
    official_source_url: 'https://www.crunchyroll.com/mashle',
    mixedEntries: JSON.stringify([
      { type: 'TV Season', seasonNumber: '1', episodes: 13, year: 2023, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', seasonNumber: '2', episodes: 12, year: 2024, status: 'Completed', languages: ['Hindi', 'Tamil'] },
    ]),
    mixed_entries: JSON.stringify([
      { type: 'TV Season', seasonNumber: '1', episodes: 13, year: 2023, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { type: 'TV Season', seasonNumber: '2', episodes: 12, year: 2024, status: 'Completed', languages: ['Hindi', 'Tamil'] },
    ]),
    episodes_per_season: '13|12',
    broadcast_day: null,
    broadcast_time: null,
    season_episode_count: '2 Seasons • 25 Episodes',
    last_verified_at: '2026-01-01',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const dubMatrixStore: Array<Record<string, unknown>> = [];
  const mockDb: D1DatabaseLike = {
    prepare(query: string) {
      const lower = query.toLowerCase().replace(/\s+/g, ' ').trim();
      let bound: unknown[] = [];
      const stmt = {
        bind(...vals: unknown[]) {
          bound = vals;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (lower.includes('from anime where')) {
            return { ...storedRow } as unknown as T;
          }
          if (lower.includes('from user_ratings')) {
            return { average_score: 8.2, total_votes: 10 } as unknown as T;
          }
          return null as T | null;
        },
        async all<T = Record<string, unknown>>() {
          if (lower.includes('pragma table_info(anime)')) {
            return { results: Object.keys(storedRow).map((name) => ({ name })) as unknown as T[] };
          }
          if (lower.includes('from anime_dub_matrix')) {
            return { results: dubMatrixStore as unknown as T[] };
          }
          if (lower.includes('from anime')) {
            return { results: [{ ...storedRow }] as unknown as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (lower.startsWith('update anime set')) {
            storedRow.episodes_count = bound[5] ?? storedRow.episodes_count;
            storedRow.status = bound[6] ?? storedRow.status;
            storedRow.airing_status = bound[35] ?? storedRow.airing_status;
            if (bound[20] !== null) storedRow.mixedEntries = bound[21];
            if (bound[22] !== null) storedRow.mixed_entries = bound[23];
            if (bound[24] !== null) storedRow.episodes_per_season = bound[25];
            return { meta: { changes: 1 } };
          }
          if (lower.startsWith('insert into "anime_dub_matrix"')) {
            dubMatrixStore.push({
              anime_id: bound[0],
              season_number: bound[1],
              language_code: bound[2],
              platform_name: bound[3],
              dubbed_episodes: bound[4],
              total_episodes: bound[5],
              availability_status: bound[6],
            });
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };

  const kvStore = new Map<string, string>([
    ['cache:catalog', '{"items":[]}'],
    ['cache:catalog:index', '[]'],
    ['cache:catalog:summary', '{"catalogCount":1}'],
    ['cache:anime:88', '{"id":88}'],
    ['cache:anime:mashle-magic-and-muscles', '{"id":88}'],
  ]);
  const deletedKvKeys: string[] = [];

  const mockKv = {
    async get<T>(key: string): Promise<T | null> {
      const val = kvStore.get(key);
      return val ? (JSON.parse(val) as T) : null;
    },
    async put(key: string, val: string) {
      kvStore.set(key, val);
    },
    async delete(key: string) {
      deletedKvKeys.push(key);
      kvStore.delete(key);
    },
  };

  const editedEntries = serializeEditableMixedEntries(
    [
      {
        id: 1,
        entryType: 'TV Season',
        seasonNumber: '1',
        displayTitle: '',
        releaseYear: '2023',
        episodes: '13',
        status: 'Completed',
        languages: ['Hindi', 'Tamil'],
        parts: [],
      },
      {
        id: 2,
        entryType: 'TV Season',
        seasonNumber: '2',
        displayTitle: '',
        releaseYear: '2024',
        episodes: '12',
        status: 'Completed',
        languages: ['Hindi', 'Tamil'],
        parts: [],
      },
      {
        id: 3,
        entryType: 'TV Season',
        seasonNumber: '3',
        displayTitle: '',
        releaseYear: '2027',
        episodes: '0',
        status: 'Upcoming',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        parts: [],
      },
    ],
    ['Hindi']
  );

  const reqUrl = 'http://localhost:3000/api/anime/88';
  const request = new Request(reqUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'Mashle: Magic and Muscles',
      status: 'Completed',
      airing_status: 'Completed',
      episodes_count: computeTotalReleasedEpisodesFromMixedEntries(editedEntries),
      episodes_per_season: '13|12|0',
      mixedEntries: editedEntries,
      mixed_entries: editedEntries,
    }),
  });

  const url = new URL(reqUrl);
  const ctx: RouteContext = {
    request,
    env: {
      DB: mockDb,
      ANIDUB_CACHE: mockKv as any,
      CLERK_JWT_KEY: publicKeyPem,
      ADMIN_USER_ID: 'user_admin_season_1',
    },
    url,
    path: url.pathname,
    method: 'PUT',
    jsonResponse: (body, status = 200, _req, extraHeaders) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...(extraHeaders || {}),
        },
      }),
  };

  const response = await handleAnimeRoutes(ctx);
  assert.ok(response);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Cache-Invalidated'), 'true');

  // Verify KV invalidation cleared id, slug, and catalog keys
  assert.ok(deletedKvKeys.includes('cache:anime:88'));
  assert.ok(deletedKvKeys.includes('cache:anime:mashle-magic-and-muscles'));
  assert.ok(deletedKvKeys.includes('cache:catalog'));
  assert.ok(deletedKvKeys.includes('cache:catalog:summary'));

  // Verify parent remained Completed with 25 released episodes
  assert.equal(storedRow.status, 'Completed');
  assert.equal(storedRow.airing_status, 'Completed');
  assert.equal(storedRow.episodes_count, 25);
  assert.equal(storedRow.episodes_per_season, '13|12|0');

  // Verify both mixedEntries and mixed_entries preserved Season 3 Upcoming metadata
  const savedMixedA = JSON.parse(String(storedRow.mixedEntries));
  const savedMixedB = JSON.parse(String(storedRow.mixed_entries));
  assert.equal(savedMixedA.length, 3);
  assert.equal(savedMixedB.length, 3);
  assert.equal(savedMixedB[2].status, 'Upcoming');
  assert.equal(savedMixedB[2].year, 2027);
  assert.equal(savedMixedB[2].episodes, 0);
  assert.equal(savedMixedB[2].episodeCount, 0);
  assert.deepEqual(savedMixedB[2].languages, ['Hindi', 'Tamil', 'Telugu']);

  // Verify autoSyncAnimeDubMatrix created rows ONLY for S1 and S2, NOT S3
  assert.ok(dubMatrixStore.some((r) => r.season_number === 1 && r.availability_status === 'complete'));
  assert.ok(dubMatrixStore.some((r) => r.season_number === 2 && r.availability_status === 'complete'));
  assert.equal(dubMatrixStore.some((r) => r.season_number === 3), false);
});
