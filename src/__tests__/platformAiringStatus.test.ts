import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStreamingPartnersPayload,
  normalizePlatformAiringStatus,
  normalizeStreamingPartners,
  resolveAnimeStreamingPartners,
} from '../utils/dataNormalization';
import {
  formatPlatformScheduleMeta,
  getAiringPlatformEntries,
  resolveAllPlatformWatchEntries,
} from '../utils/ottHub';
import {
  filterCatalogByStatus,
  hasAnyPlatformAiring,
  isCanonicalAiring,
  isEffectivelyAiring,
  resolveCanonicalAnimeStatus,
} from '../utils/animeStatus';
import { buildVerifiedScheduleData, countAiringSimulcasts } from '../utils/schedule';
import { filterAndSortCatalog } from '../utils/pagination';
import { handleAnimeRoutes } from '../server/routes/animeRoutes';
import type { D1DatabaseLike, RouteContext } from '../server/routes/shared';

test('normalizePlatformAiringStatus & normalizeStreamingPartners preserve status, broadcastDay, broadcastTime, and note', () => {
  assert.equal(normalizePlatformAiringStatus('Airing'), 'Airing');
  assert.equal(normalizePlatformAiringStatus('completed'), 'Completed');
  assert.equal(normalizePlatformAiringStatus('Partial'), 'Partial');
  assert.equal(normalizePlatformAiringStatus(''), undefined);
  assert.equal(normalizePlatformAiringStatus('Default'), undefined);

  const parsed = normalizeStreamingPartners([
    {
      name: 'YouTube (Ani-One)',
      url: 'https://www.youtube.com/playlist?list=PL_MHA',
      languages: ['Hindi'],
      status: 'Airing',
      broadcastDay: 'Sat',
      broadcastTime: '05:30 PM IST',
      note: 'Hindi only; S3 actively airing',
    },
    {
      name: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/G6NQ5DWZ6/my-hero-academia',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Completed',
    },
  ]);

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].status, 'Airing');
  assert.equal(parsed[0].broadcastDay, 'Saturday');
  assert.equal(parsed[0].broadcastTime, '05:30 PM IST');
  assert.equal(parsed[0].note, 'Hindi only; S3 actively airing');
  assert.equal(parsed[1].status, 'Completed');
  assert.equal(parsed[1].broadcastDay, undefined);
});

test('buildStreamingPartnersPayload preserves platform airing metadata for both single and multiple partners', () => {
  const single = buildStreamingPartnersPayload(
    [
      {
        name: 'Ani-One India',
        url: 'https://www.youtube.com/@AniOneIndia',
        status: 'Airing',
        broadcastDay: 'daily',
        broadcastTime: '08:00 PM IST',
        note: 'New Hindi dub episodes daily',
      },
    ],
    ['Hindi']
  );
  assert.equal(single.serializedPartners.length, 1);
  assert.equal(single.serializedPartners[0].status, 'Airing');
  assert.equal(single.serializedPartners[0].broadcastDay, 'Daily');
  assert.equal(single.serializedPartners[0].broadcastTime, '08:00 PM IST');
  assert.equal(single.serializedPartners[0].note, 'New Hindi dub episodes daily');

  const multi = buildStreamingPartnersPayload(
    [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/mha',
        languages: ['Hindi', 'Tamil'],
        status: 'Completed',
      },
      {
        name: 'Ani-One India',
        url: 'https://www.youtube.com/playlist?list=PL_MHA',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        note: 'Hindi only; S3 actively airing',
      },
    ],
    ['Hindi', 'Tamil']
  );
  assert.equal(multi.serializedPartners.length, 2);
  assert.equal(multi.serializedPartners[0].status, 'Completed');
  assert.equal(multi.serializedPartners[1].status, 'Airing');
  assert.equal(multi.serializedPartners[1].broadcastDay, 'Saturday');
  assert.equal(multi.serializedPartners[1].broadcastTime, '05:30 PM IST');
  assert.equal(multi.serializedPartners[1].note, 'Hindi only; S3 actively airing');
});

test('resolveAllPlatformWatchEntries & getAiringPlatformEntries preserve Airing status when deduplicating alias entries', () => {
  const mha = {
    id: 101,
    title: 'My Hero Academia',
    status: 'Completed',
    airing_status: 'Completed',
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G6NQ5DWZ6/my-hero-academia',
        languages: ['Hindi', 'Tamil', 'Telugu', 'Japanese'],
        status: 'Completed',
      },
      {
        name: 'YouTube (Ani-One)',
        url: '',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        note: 'Hindi only; S3 actively airing',
      },
      {
        name: 'Ani-One India',
        url: 'https://www.youtube.com/playlist?list=PL_MHA',
        languages: ['Hindi'],
      },
    ],
  };

  const resolved = resolveAllPlatformWatchEntries(mha, ['Crunchyroll', 'Ani-One India']);
  assert.equal(resolved.length, 2, 'YouTube (Ani-One) and Ani-One India must deduplicate into one card');

  const aniOne = resolved.find((e) => e.name === 'Ani-One India');
  assert.ok(aniOne);
  assert.equal(aniOne.status, 'Airing');
  assert.equal(aniOne.broadcastDay, 'Saturday');
  assert.equal(aniOne.broadcastTime, '05:30 PM IST');
  assert.equal(aniOne.note, 'Hindi only; S3 actively airing');
  assert.equal(aniOne.directUrl, 'https://www.youtube.com/playlist?list=PL_MHA');

  const airingOnly = getAiringPlatformEntries(mha);
  assert.equal(airingOnly.length, 1);
  assert.equal(airingOnly[0].name, 'Ani-One India');
  assert.equal(formatPlatformScheduleMeta(airingOnly[0]), 'Saturday • 05:30 PM IST');
});

test('animeStatus & Explore Airing filter include Completed anime with an Airing platform while preserving Completed main status', () => {
  const mhaCompletedWithAiringPlatform = {
    id: 1,
    title: 'My Hero Academia',
    status: 'Completed',
    airing_status: 'Completed',
    platforms_data: JSON.stringify([
      { name: 'Crunchyroll', status: 'Completed', languages: ['Hindi', 'Tamil'] },
      {
        name: 'Ani-One India',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        languages: ['Hindi'],
      },
    ]),
  };

  const fullyCompletedAnime = {
    id: 2,
    title: 'Death Note',
    status: 'Completed',
    airing_status: 'Completed',
    platforms_data: JSON.stringify([{ name: 'Netflix', status: 'Completed', languages: ['Hindi'] }]),
  };

  const mainAiringAnime = {
    id: 3,
    title: 'Solo Leveling',
    status: 'Airing',
    airing_status: 'Airing',
    platforms_data: JSON.stringify([{ name: 'Crunchyroll', languages: ['Hindi', 'Tamil'] }]),
  };

  const lightweightIndexRow = {
    id: 4,
    title: 'Naruto',
    status: 'Completed',
    airing_status: 'Completed',
    airing_platforms: [
      { name: 'Sony YAY!', status: 'Airing', broadcastDay: 'Daily', broadcastTime: '08:00 PM IST', languages: ['Hindi'] },
    ],
  };

  // Main canonical status of MHA stays Completed!
  assert.equal(resolveCanonicalAnimeStatus(mhaCompletedWithAiringPlatform), 'Completed');
  assert.equal(isCanonicalAiring(mhaCompletedWithAiringPlatform), false);
  assert.equal(hasAnyPlatformAiring(mhaCompletedWithAiringPlatform), true);
  assert.equal(isEffectivelyAiring(mhaCompletedWithAiringPlatform), true);

  assert.equal(isEffectivelyAiring(fullyCompletedAnime), false);
  assert.equal(isEffectivelyAiring(mainAiringAnime), true);
  assert.equal(isEffectivelyAiring(lightweightIndexRow), true);

  const catalog = [mhaCompletedWithAiringPlatform, fullyCompletedAnime, mainAiringAnime, lightweightIndexRow];

  const airingFiltered = filterCatalogByStatus(catalog, 'Airing');
  assert.deepEqual(
    airingFiltered.map((a) => a.title),
    ['My Hero Academia', 'Solo Leveling', 'Naruto']
  );

  // Completed filter still finds Completed titles accurately
  const completedFiltered = filterCatalogByStatus(catalog, 'Completed');
  assert.deepEqual(
    completedFiltered.map((a) => a.title),
    ['My Hero Academia', 'Death Note', 'Naruto']
  );

  // End-to-end Explore pagination helper filterAndSortCatalog
  const exploreAiring = filterAndSortCatalog(catalog as any[], { status: 'Airing' });
  assert.deepEqual(
    exploreAiring.map((a) => a.title),
    ['My Hero Academia', 'Naruto', 'Solo Leveling']
  );
});

test('buildVerifiedScheduleData & countAiringSimulcasts include platform-airing titles and Daily schedules', () => {
  const items = [
    {
      id: 1,
      title: 'My Hero Academia',
      status: 'Completed',
      airing_status: 'Completed',
      platform: 'Crunchyroll, JioHotstar, Ani-One India',
      languages: 'Hindi, Tamil, Telugu',
      platforms_data: [
        { name: 'Crunchyroll', status: 'Completed', languages: ['Hindi', 'Tamil', 'Telugu'] },
        {
          name: 'Ani-One India',
          status: 'Airing',
          broadcastDay: 'Saturday',
          broadcastTime: '05:30 PM IST',
          note: 'Hindi only; S3 actively airing',
          languages: ['Hindi'],
        },
      ],
    },
    {
      id: 2,
      title: 'Shin-chan',
      status: 'Completed',
      airing_status: 'Completed',
      platform: 'Hungama TV',
      languages: 'Hindi, Tamil',
      platforms_data: [
        {
          name: 'Hungama TV',
          status: 'Airing',
          broadcastDay: 'Daily',
          broadcastTime: '07:00 PM IST',
          languages: ['Hindi'],
        },
      ],
    },
    {
      id: 3,
      title: 'Death Note',
      status: 'Completed',
      airing_status: 'Completed',
      platform: 'Netflix',
      languages: 'Hindi',
      platforms_data: [{ name: 'Netflix', status: 'Completed', languages: ['Hindi'] }],
    },
  ];

  assert.equal(countAiringSimulcasts(items), 2);

  const schedule = buildVerifiedScheduleData(items);
  assert.equal(schedule.allSimulcasts.length, 2);
  assert.equal(schedule.scheduledItems.length, 2);

  const mha = schedule.scheduledItems.find((s) => s.title === 'My Hero Academia');
  assert.ok(mha);
  assert.equal(mha.status, 'Completed');
  assert.equal(mha.broadcastDay, 'Saturday');
  assert.equal(mha.airTime, '05:30 PM IST');
  assert.equal(mha.platform, 'Ani-One India');

  const shin = schedule.scheduledItems.find((s) => s.title === 'Shin-chan');
  assert.ok(shin);
  assert.equal(shin.isDaily, true);
  assert.equal(shin.airTime, '07:00 PM IST');
});

test('Backend animeRoutes (/api/schedule & /api/anime/index) include Completed anime with Airing platform without schema changes', async () => {
  const mhaRow = {
    id: 77,
    slug: 'my-hero-academia',
    title: 'My Hero Academia',
    cover_image: '/mha.jpg',
    genres: 'Action, Superhero',
    languages: 'Hindi, Tamil, Telugu',
    status: 'Completed',
    airing_status: 'Completed',
    rating: 8.4,
    user_rating_avg: 8.9,
    user_rating_count: 120,
    type: 'TV Series',
    year: 2016,
    platform: 'Crunchyroll, Ani-One India',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/mha',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Completed',
      },
      {
        name: 'Ani-One India',
        url: 'https://www.youtube.com/playlist?list=PL_MHA',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        note: 'Hindi only; S3 actively airing',
      },
    ]),
    streaming_partners: null,
    popularity: 950,
    episodes_count: 170,
    studio: 'Bones',
    mixed_entries: '[]',
    approval_status: 'approved',
    is_deleted: 0,
  };

  const completedRow = {
    id: 88,
    slug: 'death-note',
    title: 'Death Note',
    cover_image: '/dn.jpg',
    genres: 'Mystery, Thriller',
    languages: 'Hindi',
    status: 'Completed',
    airing_status: 'Completed',
    rating: 9.0,
    user_rating_avg: 9.1,
    user_rating_count: 45,
    type: 'TV Series',
    year: 2006,
    platform: 'Netflix',
    platforms_data: JSON.stringify([
      { name: 'Netflix', url: 'https://www.netflix.com/title/70204970', languages: ['Hindi'], status: 'Completed' },
    ]),
    streaming_partners: null,
    popularity: 999,
    episodes_count: 37,
    studio: 'Madhouse',
    mixed_entries: '[]',
    approval_status: 'approved',
    is_deleted: 0,
  };

  const allRows = [mhaRow, completedRow];

  const mockDb: D1DatabaseLike = {
    prepare(sql: string) {
      const lower = sql.toLowerCase();
      return {
        bind() {
          return this;
        },
        async first<T = Record<string, unknown>>() {
          if (lower.includes('count(*)')) {
            const matched = lower.includes('status":"airing')
              ? allRows.filter(
                  (r) =>
                    r.status === 'Airing' ||
                    String(r.platforms_data || '').toLowerCase().includes('"status":"airing"')
                )
              : allRows;
            return { total: matched.length } as unknown as T;
          }
          return null as T | null;
        },
        async all<T = Record<string, unknown>>() {
          if (lower.includes('pragma table_info(anime)')) {
            return {
              results: [
                { name: 'id' },
                { name: 'slug' },
                { name: 'title' },
                { name: 'status' },
                { name: 'airing_status' },
                { name: 'approval_status' },
                { name: 'is_deleted' },
                { name: 'platforms_data' },
                { name: 'streaming_partners' },
                { name: 'user_rating_avg' },
                { name: 'user_rating_count' },
              ] as unknown as T[],
            };
          }
          if (lower.includes('from franchise_links')) {
            return { results: [] as T[] };
          }
          // /api/schedule query checks SQL_IS_EFFECTIVELY_AIRING (includes `"status":"airing"`)
          if (lower.includes('status":"airing')) {
            return {
              results: allRows.filter(
                (r) =>
                  r.status === 'Airing' ||
                  String(r.platforms_data || '').toLowerCase().includes('"status":"airing"')
              ) as unknown as T[],
            };
          }
          // /api/anime/index query
          return { results: allRows as unknown as T[] };
        },
        async run() {
          return { success: true };
        },
      };
    },
  };

  const makeCtx = (urlStr: string): RouteContext => {
    const req = new Request(urlStr, { method: 'GET' });
    return {
      request: req,
      url: new URL(urlStr),
      path: new URL(urlStr).pathname,
      method: 'GET',
      env: { DB: mockDb },
      jsonResponse: (body, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        }),
    };
  };

  // 1. /api/schedule MUST return My Hero Academia (platform-airing) and NOT Death Note
  const schedRes = await handleAnimeRoutes(makeCtx('https://anidub.in/api/schedule'));
  assert.ok(schedRes);
  const schedBody = (await schedRes.json()) as any;
  assert.equal(schedBody.count, 1);
  assert.equal(schedBody.data[0].title, 'My Hero Academia');
  assert.equal(schedBody.data[0].status, 'Completed');
  const resolvedPartners = resolveAnimeStreamingPartners(schedBody.data[0], {
    defaultWhenEmpty: false,
    includePlatformNamesFallback: false,
  });
  const aniOnePartner = resolvedPartners.find((p) => p.name === 'Ani-One India');
  assert.ok(aniOnePartner);
  assert.equal(aniOnePartner.status, 'Airing');
  assert.equal(aniOnePartner.broadcastDay, 'Saturday');

  // 2. /api/anime/index MUST attach compact `airing_platforms` ONLY on rows with airing platforms
  const indexRes = await handleAnimeRoutes(makeCtx('https://anidub.in/api/anime/index?fresh=1'));
  assert.ok(indexRes);
  const indexBody = (await indexRes.json()) as any;
  assert.equal(indexBody.total, 2);

  const mhaIdx = indexBody.data.find((x: any) => x.title === 'My Hero Academia');
  const dnIdx = indexBody.data.find((x: any) => x.title === 'Death Note');
  assert.ok(mhaIdx);
  assert.equal(mhaIdx.status, 'Completed');
  assert.ok(Array.isArray(mhaIdx.airing_platforms));
  assert.equal(mhaIdx.airing_platforms.length, 1);
  assert.equal(mhaIdx.airing_platforms[0].name, 'Ani-One India');
  assert.equal(mhaIdx.airing_platforms[0].broadcastDay, 'Saturday');
  assert.equal(mhaIdx.airing_platforms[0].broadcastTime, '05:30 PM IST');

  assert.ok(dnIdx);
  assert.equal(dnIdx.airing_platforms, undefined, 'Non-airing index rows stay minimal with no airing_platforms field');

  // 3. /api/anime?status=Airing MUST also include Completed anime with an Airing platform
  const listRes = await handleAnimeRoutes(makeCtx('https://anidub.in/api/anime?status=Airing'));
  assert.ok(listRes);
  const listBody = (await listRes.json()) as any;
  assert.equal(listBody.data.length, 1);
  assert.equal(listBody.data[0].title, 'My Hero Academia');
  assert.equal(listBody.data[0].status, 'Completed');
  const listAniOne = listBody.data[0].platforms_data.find((p: any) => p.name === 'Ani-One India');
  assert.ok(listAniOne);
  assert.equal(listAniOne.status, 'Airing');
  assert.equal(listAniOne.broadcastDay, 'Saturday');
  assert.equal(listAniOne.broadcastTime, '05:30 PM IST');
  assert.equal(listAniOne.note, 'Hindi only; S3 actively airing');
});

test('Partial platform status & note are preserved alongside Completed and Airing platforms', () => {
  const anime = {
    id: 202,
    title: 'My Hero Academia',
    status: 'Completed',
    platforms_data: [
      { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/mha', languages: ['Hindi', 'Tamil'], status: 'Completed' },
      { name: 'Netflix', url: 'https://www.netflix.com/mha', languages: ['Hindi'], status: 'Partial', note: 'Seasons 1–4 only' },
      {
        name: 'Ani-One India',
        url: 'https://www.youtube.com/playlist?list=PL_MHA',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        note: 'Hindi only; S3 actively airing',
      },
    ],
  };

  const resolved = resolveAllPlatformWatchEntries(anime, ['Crunchyroll', 'Netflix', 'Ani-One India']);
  assert.equal(resolved.length, 3);
  const netflix = resolved.find((e) => e.name === 'Netflix');
  assert.ok(netflix);
  assert.equal(netflix.status, 'Partial');
  assert.equal(netflix.note, 'Seasons 1–4 only');
});

