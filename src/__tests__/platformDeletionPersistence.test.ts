import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  resolveAnimeStreamingPartners,
  hasExplicitPlatformsData,
} from '../utils/dataNormalization';
import { handleAnimeRoutes } from '../server/routes/animeRoutes';
import type { D1DatabaseLike, RouteContext } from '../server/routes/shared';

function createTestAdminJwt() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'ins_test_key_1', cat: 'cl_B7d4PD222AAA' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user_admin_test_1',
      sid: 'sess_admin_test_1',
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

interface MockAnimeRow {
  id: number;
  slug: string;
  title: string;
  synopsis: string;
  cover_image: string;
  banner_image: string;
  rating: number;
  episodes_count: number;
  status: string;
  airing_status: string;
  submissionStatus: string;
  approval_status: string;
  is_deleted: number;
  season: string | null;
  year: number;
  genres: string;
  languages: string;
  platform: string;
  type: string;
  studio: string;
  platforms_data: string;
  streaming_partners: string;
  watch_url: string;
  official_source_url: string;
  mixedEntries: string;
  mixed_entries: string;
  episodes_per_season: string;
  broadcast_day: string | null;
  broadcast_time: string | null;
  season_episode_count: string;
  last_verified_at: string;
  updated_at: string;
}

function createStatefulMockDb(
  initialRow: MockAnimeRow,
  dubMatrixRows: Record<string, unknown>[] = []
) {
  let row: MockAnimeRow = { ...initialRow };
  let lastUpdateBinds: unknown[] = [];

  const mockDb: D1DatabaseLike = {
    prepare(query: string) {
      const lower = query.toLowerCase().replace(/\s+/g, ' ').trim();
      let boundParams: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          boundParams = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (lower.includes('from anime where')) {
            return { ...row } as unknown as T;
          }
          if (lower.includes('from user_ratings')) {
            return { average_score: 8.5, total_votes: 12 } as unknown as T;
          }
          return null as T | null;
        },
        async all<T = Record<string, unknown>>() {
          if (lower.includes('pragma table_info(anime)')) {
            return {
              results: Object.keys(row).map((name) => ({ name })) as unknown as T[],
            };
          }
          if (lower.includes('from anime_dub_matrix')) {
            return { results: dubMatrixRows as unknown as T[] };
          }
          if (lower.includes('from episodes') || lower.includes('from reviews')) {
            return { results: [] as T[] };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (lower.startsWith('update anime set')) {
            lastUpdateBinds = [...boundParams];
            // Map bind positions of the primary UPDATE statement in animeRoutes.ts:
            // 0:title, 1:synopsis, 2:cover_image, 3:banner_image, 4:rating, 5:episodes_count,
            // 6:status, 7:submissionStatus, 8:season, 9:year, 10:genres, 11:languages,
            // 12..13:platform (CASE WHEN ? IS NOT NULL THEN ?),
            // 14:type, 15:studio,
            // 16..17:platforms_data,
            // 18..19:watch_url,
            // 20..21:mixedEntries, 22..23:mixed_entries, 24..25:episodes_per_season,
            // 26..27:broadcast_day, 28..29:broadcast_time, 30..31:season_episode_count,
            // 32..33:official_source_url, 34:last_verified_at, 35:airing_status,
            // 36..37:streaming_partners, 38..39:id
            const [
              title,
              synopsis,
              coverImage,
              bannerImage,
              rating,
              episodesCount,
              status,
              submissionStatus,
              season,
              year,
              genres,
              languages,
              platformCheck,
              platformVal,
              type,
              studio,
              partnersCheck,
              partnersVal,
              watchUrlCheck,
              watchUrlVal,
              mixedCheck,
              mixedVal,
              _mixedCheck2,
              _mixedVal2,
              epsPerSeasonCheck,
              epsPerSeasonVal,
              hasBroadcastDay,
              broadcastDayVal,
              hasBroadcastTime,
              broadcastTimeVal,
              hasSeasonEpCount,
              seasonEpCountVal,
              hasOfficialSource,
              officialSourceVal,
              lastVerifiedAt,
              airingStatus,
              spCheck,
              spVal,
            ] = boundParams;

            if (title != null) row.title = String(title);
            if (synopsis != null) row.synopsis = String(synopsis);
            if (coverImage != null) row.cover_image = String(coverImage);
            if (bannerImage != null) row.banner_image = String(bannerImage);
            if (rating != null) row.rating = Number(rating);
            if (episodesCount != null) row.episodes_count = Number(episodesCount);
            if (status != null) row.status = String(status);
            if (submissionStatus != null) row.submissionStatus = String(submissionStatus);
            if (season !== null && season !== undefined) {
              row.season = String(season) === '' ? null : String(season);
            }
            if (year != null) row.year = Number(year);
            if (genres != null) row.genres = String(genres);
            if (languages != null) row.languages = String(languages);
            if (platformCheck !== null && platformCheck !== undefined) {
              row.platform = String(platformVal);
            }
            if (type != null) row.type = String(type);
            if (studio != null) row.studio = String(studio);
            if (partnersCheck !== null && partnersCheck !== undefined) {
              row.platforms_data = String(partnersVal);
            }
            if (watchUrlCheck !== null && watchUrlCheck !== undefined) {
              row.watch_url = String(watchUrlVal);
            }
            if (mixedCheck !== null && mixedCheck !== undefined) {
              row.mixedEntries = String(mixedVal);
              row.mixed_entries = String(mixedVal);
            }
            if (epsPerSeasonCheck !== null && epsPerSeasonCheck !== undefined) {
              row.episodes_per_season = String(epsPerSeasonVal);
            }
            if (hasBroadcastDay === 1) {
              row.broadcast_day = broadcastDayVal == null ? null : String(broadcastDayVal);
            }
            if (hasBroadcastTime === 1) {
              row.broadcast_time = broadcastTimeVal == null ? null : String(broadcastTimeVal);
            }
            if (hasSeasonEpCount === 1) {
              row.season_episode_count = String(seasonEpCountVal ?? '');
            }
            if (hasOfficialSource === 1) {
              row.official_source_url = String(officialSourceVal ?? '');
            }
            if (lastVerifiedAt != null) row.last_verified_at = String(lastVerifiedAt);
            if (airingStatus != null) row.airing_status = String(airingStatus);
            if (spCheck !== null && spCheck !== undefined) {
              row.streaming_partners = String(spVal);
            }
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };

  return {
    mockDb,
    getRow: () => ({ ...row }),
    getLastUpdateBinds: () => lastUpdateBinds,
  };
}

function makeBaseRow(overrides: Partial<MockAnimeRow> = {}): MockAnimeRow {
  const initialPartners = [
    {
      name: 'Crunchyroll',
      platform: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Airing',
      broadcastDay: 'Saturday',
      broadcastTime: '07:00 PM IST',
    },
    {
      name: 'Netflix',
      platform: 'Netflix',
      url: 'https://www.netflix.com/title/81234567',
      languages: ['Hindi'],
      status: 'Completed',
    },
  ];
  return {
    id: 501,
    slug: 'test-anime',
    title: 'Test Anime',
    synopsis: 'A test synopsis',
    cover_image: 'https://cdn.example.com/poster.jpg',
    banner_image: 'https://cdn.example.com/poster.jpg',
    rating: 8.5,
    episodes_count: 12,
    status: 'Airing',
    airing_status: 'Airing',
    submissionStatus: 'approved',
    approval_status: 'approved',
    is_deleted: 0,
    season: 'Season 1',
    year: 2026,
    genres: 'Action',
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll, Netflix',
    type: 'TV Series',
    studio: 'MAPPA',
    platforms_data: JSON.stringify(initialPartners),
    streaming_partners: JSON.stringify(initialPartners),
    watch_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
    official_source_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
    mixedEntries: JSON.stringify([{ type: 'TV Season', seasonNumber: '1', episodes: 12 }]),
    mixed_entries: JSON.stringify([{ type: 'TV Season', seasonNumber: '1', episodes: 12 }]),
    episodes_per_season: '12',
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    season_episode_count: '1 Season (12 Episodes)',
    last_verified_at: '2026-04-01',
    updated_at: '2026-04-01T00:00:00Z',
    ...overrides,
  };
}

test('resolveAnimeStreamingPartners treats explicit platforms_data as single authoritative source (never resurrects deleted platforms from stale legacy fields)', () => {
  const recordWithStaleLegacyFields = {
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
        languages: ['Hindi', 'Tamil'],
      },
    ]),
    // Stale legacy fields that still contain the deleted Netflix entry
    streaming_partners: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
        languages: ['Hindi', 'Tamil'],
      },
      {
        name: 'Netflix',
        url: 'https://www.netflix.com/title/81234567',
        languages: ['Hindi'],
      },
    ]),
    platform: 'Crunchyroll, Netflix',
    platforms: ['Crunchyroll', 'Netflix'],
    watch_url: 'https://www.netflix.com/title/81234567',
  };

  assert.equal(hasExplicitPlatformsData(recordWithStaleLegacyFields), true);

  const resolved = resolveAnimeStreamingPartners(recordWithStaleLegacyFields, {
    defaultWhenEmpty: true,
    includePlatformNamesFallback: true,
    authoritativeOnly: true,
  });

  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].name, 'Crunchyroll');
  assert.equal(resolved[0].url, 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime');

  // Even without explicit authoritativeOnly flag, non-empty platforms_data takes strict precedence
  const resolvedDefault = resolveAnimeStreamingPartners(recordWithStaleLegacyFields, {
    defaultWhenEmpty: false,
    includePlatformNamesFallback: true,
  });
  assert.equal(resolvedDefault.length, 1);
  assert.equal(resolvedDefault[0].name, 'Crunchyroll');
});

test('PUT /api/anime/:id replaces platforms_data & streaming_partners fully when deleting a platform and GET /api/anime/:id does not resurrect it from dub_matrix', async () => {
  const { token, publicKeyPem } = createTestAdminJwt();
  const staleDubMatrixRows = [
    {
      anime_id: '501',
      season_number: 1,
      language_code: 'hi',
      platform_name: 'Crunchyroll',
      source_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
    },
    {
      anime_id: '501',
      season_number: 1,
      language_code: 'hi',
      platform_name: 'Netflix',
      source_url: 'https://www.netflix.com/title/81234567',
    },
  ];
  const { mockDb, getRow } = createStatefulMockDb(makeBaseRow(), staleDubMatrixRows);
  const env = {
    DB: mockDb,
    CLERK_JWT_KEY: publicKeyPem,
    ADMIN_EMAIL: 'admin@anidub.test',
  };

  const remainingPartners = [
    {
      name: 'Crunchyroll',
      platform: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Airing',
      broadcastDay: 'Saturday',
      broadcastTime: '07:00 PM IST',
    },
  ];

  // Admin deletes Netflix and saves
  const putReq = new Request('https://anidub.in/api/anime/501', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'Test Anime',
      status: 'Airing',
      platforms_data: remainingPartners,
      streaming_partners: remainingPartners,
      platform: 'Crunchyroll',
      watch_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
      official_source_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
    }),
  });
  const putCtx: RouteContext = {
    request: putReq,
    url: new URL(putReq.url),
    path: '/api/anime/501',
    method: 'PUT',
    env,
    jsonResponse: (body: unknown, status = 200, _req?: Request, extraHeaders?: Record<string, string>) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
      }),
  };

  const putRes = await handleAnimeRoutes(putCtx);
  assert.ok(putRes);
  assert.equal(putRes.status, 200);
  const putJson = (await putRes.json()) as any;
  assert.equal(putJson.success, true);
  assert.equal(putJson.platform, 'Crunchyroll');
  assert.equal(putJson.platforms_data.length, 1);
  assert.equal(putJson.platforms_data[0].name, 'Crunchyroll');

  // Verify D1 row was overwritten across ALL platform fields
  const savedRow = getRow();
  assert.equal(savedRow.platform, 'Crunchyroll');
  assert.equal(JSON.parse(savedRow.platforms_data).length, 1);
  assert.equal(JSON.parse(savedRow.streaming_partners).length, 1);
  assert.equal(JSON.parse(savedRow.platforms_data)[0].name, 'Crunchyroll');
  assert.equal(JSON.parse(savedRow.streaming_partners)[0].name, 'Crunchyroll');

  // Re-open Edit modal (GET /api/anime/501?fresh=1): MUST return ONLY Crunchyroll (Netflix NOT resurrected from dub_matrix)
  const getReq = new Request('https://anidub.in/api/anime/501?fresh=1', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  const getCtx: RouteContext = {
    request: getReq,
    url: new URL(getReq.url),
    path: '/api/anime/501',
    method: 'GET',
    env,
    jsonResponse: (body: unknown, status = 200, _req?: Request, extraHeaders?: Record<string, string>) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
      }),
  };

  const getRes = await handleAnimeRoutes(getCtx);
  assert.ok(getRes);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('Cache-Control'), 'no-store');
  const getJson = (await getRes.json()) as any;
  assert.equal(getJson.platforms_data.length, 1);
  assert.equal(getJson.platforms_data[0].name, 'Crunchyroll');
  assert.equal(getJson.streaming_partners.length, 1);
  assert.equal(getJson.platform, 'Crunchyroll');
});

test('Deleting the primary platform recomputes top-level platform and watch_url from the remaining platform', async () => {
  const { token, publicKeyPem } = createTestAdminJwt();
  const { mockDb, getRow } = createStatefulMockDb(makeBaseRow());
  const env = {
    DB: mockDb,
    CLERK_JWT_KEY: publicKeyPem,
    ADMIN_EMAIL: 'admin@anidub.test',
  };

  // Delete Crunchyroll (primary), leaving ONLY Netflix
  const remainingOnlyNetflix = [
    {
      name: 'Netflix',
      platform: 'Netflix',
      url: 'https://www.netflix.com/title/81234567',
      languages: ['Hindi'],
      status: 'Completed',
    },
  ];

  const putReq = new Request('https://anidub.in/api/anime/501', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'Test Anime',
      status: 'Completed',
      platforms_data: remainingOnlyNetflix,
      streaming_partners: remainingOnlyNetflix,
      // Even if a caller forgot to recompute platform or watch_url, backend recomputes both from remaining partners!
      platform: 'Crunchyroll, Netflix',
      watch_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/test-anime',
    }),
  });
  const putRes = await handleAnimeRoutes({
    request: putReq,
    url: new URL(putReq.url),
    path: '/api/anime/501',
    method: 'PUT',
    env,
    jsonResponse: (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  });

  assert.ok(putRes);
  assert.equal(putRes.status, 200);
  const putJson = (await putRes.json()) as any;
  assert.equal(putJson.platform, 'Netflix');
  assert.equal(putJson.watch_url, 'https://www.netflix.com/title/81234567');
  assert.equal(putJson.platforms_data.length, 1);
  assert.equal(putJson.platforms_data[0].name, 'Netflix');

  const savedRow = getRow();
  assert.equal(savedRow.platform, 'Netflix');
  assert.equal(savedRow.watch_url, 'https://www.netflix.com/title/81234567');
});

test('Deleting the primary platform when the remaining platform has no URL clears watch_url and never backfills the deleted URL', async () => {
  const { token, publicKeyPem } = createTestAdminJwt();
  const initialPartners = [
    {
      name: 'Crunchyroll',
      platform: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/G1XHJV0M7/s1',
      languages: ['Hindi'],
      label: 'Season 1',
    },
    {
      name: 'Crunchyroll',
      platform: 'Crunchyroll',
      url: '',
      languages: ['Tamil'],
      label: 'TV / No URL',
    },
  ];
  const { mockDb, getRow } = createStatefulMockDb(
    makeBaseRow({
      platforms_data: JSON.stringify(initialPartners),
      streaming_partners: JSON.stringify(initialPartners),
      platform: 'Crunchyroll',
      watch_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/s1',
      official_source_url: 'https://www.crunchyroll.com/series/G1XHJV0M7/s1',
    })
  );
  const env = {
    DB: mockDb,
    CLERK_JWT_KEY: publicKeyPem,
    ADMIN_EMAIL: 'admin@anidub.test',
  };

  // Delete the first Crunchyroll entry (which had the URL), leaving only the second (empty URL)
  const remaining = [initialPartners[1]];
  const putReq = new Request('https://anidub.in/api/anime/501', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'Test Anime',
      status: 'Completed',
      platforms_data: remaining,
      streaming_partners: remaining,
      watch_url: '',
      official_source_url: '',
    }),
  });
  const putRes = await handleAnimeRoutes({
    request: putReq,
    url: new URL(putReq.url),
    path: '/api/anime/501',
    method: 'PUT',
    env,
    jsonResponse: (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  });

  assert.ok(putRes);
  assert.equal(putRes.status, 200);
  const putJson = (await putRes.json()) as any;
  assert.equal(putJson.platforms_data.length, 1);
  assert.equal(putJson.platforms_data[0].url, '');
  assert.equal(putJson.watch_url, '');

  const savedRow = getRow();
  assert.equal(savedRow.watch_url, '');
  assert.equal(savedRow.official_source_url, '');
  assert.equal(JSON.parse(savedRow.platforms_data)[0].url, '');
});
