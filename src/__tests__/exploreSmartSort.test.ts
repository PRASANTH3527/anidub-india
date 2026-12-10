import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMMUNITY_SORT_MIN_VOTES,
  compareAnimeByExploreSort,
  filterAndSortCatalog,
} from '../utils/pagination';
import {
  buildExploreDefaultOrderBySql,
  syncAnimeUserRatingAggregates,
} from '../utils/moderationStatus';
import {
  buildShareableFilterQuery,
  parseFiltersFromSearchParams,
} from '../utils/searchFilterState';

test('COMMUNITY_SORT_MIN_VOTES is 10000 and buildExploreDefaultOrderBySql uses guarded 10k-vote CASE clauses', () => {
  assert.equal(COMMUNITY_SORT_MIN_VOTES, 10000);
  const sql = buildExploreDefaultOrderBySql({
    hasUserRatingAvg: true,
    hasUserRatingCount: true,
  });
  assert.equal(
    sql,
    'ORDER BY CASE WHEN COALESCE(user_rating_count, 0) >= 10000 THEN 0 ELSE 1 END ASC, CASE WHEN COALESCE(user_rating_count, 0) >= 10000 THEN COALESCE(user_rating_avg, 0) ELSE 0 END DESC, CASE WHEN COALESCE(user_rating_count, 0) >= 10000 THEN COALESCE(user_rating_count, 0) ELSE 0 END DESC, LOWER(title) ASC'
  );
  assert.ok(!sql.includes('rating DESC'), 'Must NOT use external IMDb rating column in default sort');
});

test('Smart Default Sort: anime with < 10,000 votes remain strictly A to Z, unaffected by partial votes or IMDb rating', () => {
  const belowThresholdCatalog = [
    {
      id: 10,
      title: 'Vinland Saga',
      genres: 'Action',
      status: 'Completed',
      rating: 8.8,
      popularity: 950,
      year: 2019,
      user_rating_avg: 9.9,
      user_rating_count: 9999, // Just below 10,000 votes -> MUST stay in A-Z order
    },
    {
      id: 25,
      title: 'Attack on Titan',
      genres: 'Action',
      status: 'Completed',
      rating: 9.1,
      popularity: 500,
      year: 2013,
      user_rating_avg: 0,
      user_rating_count: 0,
    },
    {
      id: 5,
      title: 'Demon Slayer',
      genres: 'Action',
      status: 'Airing',
      rating: 8.6,
      popularity: 1200,
      year: 2019,
      user_rating_avg: 9.5,
      user_rating_count: 4500, // Partial votes < 10,000 -> MUST stay in A-Z order
    },
    {
      id: 40,
      title: 'Bleach',
      genres: 'Action',
      status: 'Airing',
      rating: 8.2,
      popularity: 100,
      year: 2004,
      user_rating_avg: 7.1,
      user_rating_count: 15,
    },
  ];

  const sorted = filterAndSortCatalog(belowThresholdCatalog, {});
  assert.deepEqual(
    sorted.map((a) => a.title),
    ['Attack on Titan', 'Bleach', 'Demon Slayer', 'Vinland Saga']
  );
});

test('Smart Default Sort: anime with >= 10,000 website user votes promote to top by avg DESC, count DESC, then A-Z', () => {
  const catalog = [
    {
      id: 1,
      title: 'Zom 100',
      genres: 'Comedy',
      status: 'Completed',
      rating: 7.4,
      popularity: 10,
      year: 2023,
      user_rating_avg: 9.2,
      user_rating_count: 10500, // Qualified (>= 10,000)
    },
    {
      id: 2,
      title: 'Attack on Titan',
      genres: 'Action',
      status: 'Completed',
      rating: 9.9,
      popularity: 9999,
      year: 2013,
      user_rating_avg: 9.8,
      user_rating_count: 9999, // < 10,000 votes -> stays in A-Z tier
    },
    {
      id: 3,
      title: 'Naruto Shippuden',
      genres: 'Action',
      status: 'Completed',
      rating: 8.7,
      popularity: 500,
      year: 2007,
      user_rating_avg: 9.2,
      user_rating_count: 25000, // Qualified (>= 10,000), same 9.2 avg as Zom 100 but more votes -> ranks above Zom 100
    },
    {
      id: 4,
      title: 'Frieren',
      genres: 'Fantasy',
      status: 'Completed',
      rating: 9.3,
      popularity: 400,
      year: 2023,
      user_rating_avg: 9.6,
      user_rating_count: 10000, // Exactly 10,000 votes, highest avg -> #1 overall
    },
    {
      id: 5,
      title: 'Chainsaw Man',
      genres: 'Action',
      status: 'Completed',
      rating: 8.5,
      popularity: 800,
      year: 2022,
      user_rating_avg: 0,
      user_rating_count: 0, // < 10,000 votes -> A-Z after Attack on Titan
    },
  ];

  const sorted = filterAndSortCatalog(catalog, { sort: 'default' });
  assert.deepEqual(
    sorted.map((a) => a.title),
    [
      'Frieren', // 9.6 avg (10,000 votes)
      'Naruto Shippuden', // 9.2 avg (25,000 votes)
      'Zom 100', // 9.2 avg (10,500 votes)
      'Attack on Titan', // < 10,000 votes -> strictly A-Z
      'Chainsaw Man', // < 10,000 votes -> strictly A-Z
    ]
  );
});

test('Manual Explore sort options (A to Z, Z to A, Top Rated IMDb, Community Rated, Recently Added, Release Year Newest)', () => {
  const sample = [
    {
      id: 101,
      title: 'Bleach',
      genres: 'Action',
      status: 'Completed',
      rating: 8.2,
      popularity: 200,
      year: 2004,
      user_rating_avg: 9.5,
      user_rating_count: 4,
    },
    {
      id: 305,
      title: 'Attack on Titan',
      genres: 'Action',
      status: 'Completed',
      rating: 9.1,
      popularity: 900,
      year: 2013,
      user_rating_avg: 0,
      user_rating_count: 0,
    },
    {
      id: 202,
      title: 'Solo Leveling',
      genres: 'Action',
      status: 'Airing',
      rating: 8.6,
      popularity: 700,
      year: 2024,
      user_rating_avg: 8.9,
      user_rating_count: 10,
    },
  ];

  // A to Z
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'title')).map((a) => a.title),
    ['Attack on Titan', 'Bleach', 'Solo Leveling']
  );

  // Z to A
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'title_desc')).map((a) => a.title),
    ['Solo Leveling', 'Bleach', 'Attack on Titan']
  );

  // Top Rated (IMDb)
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'rating')).map((a) => a.title),
    ['Attack on Titan', 'Solo Leveling', 'Bleach']
  );

  // Community Rated (manual sort promotes any title with >= 1 vote)
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'community')).map((a) => a.title),
    ['Bleach', 'Solo Leveling', 'Attack on Titan']
  );

  // Recently Added (id DESC)
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'recently_added')).map((a) => a.title),
    ['Attack on Titan', 'Solo Leveling', 'Bleach']
  );

  // Release Year (Newest)
  assert.deepEqual(
    [...sample].sort((a, b) => compareAnimeByExploreSort(a, b, 'newest')).map((a) => a.title),
    ['Solo Leveling', 'Attack on Titan', 'Bleach']
  );
});

test('syncAnimeUserRatingAggregates recalculates and persists user_rating_avg and user_rating_count on anime row', async () => {
  const animeTable = new Map<number, { id: number; user_rating_avg: number; user_rating_count: number }>([
    [42, { id: 42, user_rating_avg: 0, user_rating_count: 0 }],
  ]);
  const ratingRows = [
    { anime_id: '42', rating: 10 },
    { anime_id: '42', rating: 9 },
    { anime_id: '42', rating: 8 },
  ];

  const mockDb = {
    prepare(sql: string) {
      return {
        all: async () => {
          if (sql.includes('PRAGMA table_info(anime)')) {
            return {
              results: [
                { name: 'id' },
                { name: 'title' },
                { name: 'user_rating_avg' },
                { name: 'user_rating_count' },
              ],
            };
          }
          return { results: [] };
        },
        bind(...args: unknown[]) {
          return {
            first: async () => {
              if (sql.includes('FROM anime_user_ratings')) {
                const targetId = String(args[0]);
                const matches = ratingRows.filter((r) => r.anime_id === targetId);
                if (matches.length === 0) return { avg_rating: null, total_ratings: 0 };
                const sum = matches.reduce((acc, r) => acc + r.rating, 0);
                return {
                  avg_rating: Number((sum / matches.length).toFixed(2)),
                  total_ratings: matches.length,
                };
              }
              return null;
            },
            run: async () => {
              if (sql.startsWith('UPDATE anime SET user_rating_avg')) {
                const avg = Number(args[0]) || 0;
                const cnt = Number(args[1]) || 0;
                const id = Number(args[2]);
                const row = animeTable.get(id);
                if (row) {
                  row.user_rating_avg = avg;
                  row.user_rating_count = cnt;
                }
              }
              return { success: true };
            },
          };
        },
      };
    },
  };

  const synced = await syncAnimeUserRatingAggregates(mockDb, 42);
  assert.deepEqual(synced, { user_rating_avg: 9, user_rating_count: 3 });
  assert.deepEqual(animeTable.get(42), { id: 42, user_rating_avg: 9, user_rating_count: 3 });
});

test('URL search filter state omits sort=default and parses manual sort options cleanly', () => {
  assert.equal(buildShareableFilterQuery({ sort: 'default', language: 'Hindi' }), 'lang=Hindi');
  assert.equal(
    buildShareableFilterQuery({ sort: 'title_desc', language: 'Tamil' }),
    'lang=Tamil&sort=title_desc'
  );
  assert.deepEqual(parseFiltersFromSearchParams('?lang=Telugu&sort=community'), {
    language: 'Telugu',
    sort: 'community',
  });
});
