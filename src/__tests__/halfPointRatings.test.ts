import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildQuickDubScores,
  buildRatingDistributionFromRows,
  computeOverallDubScore,
  decomposeHalfPointScore,
  formatRatingScore,
  getAnimeScoreVerdictLabel,
  getDubScoreVerdictLabel,
  isValidHalfPointScore,
  normalizeHalfPointScore,
  parseHalfPointScore,
  toggleHalfPointOnScore,
  upsertLocalDubReviewForAnime,
  validateAnimeUserRatingPayload,
  validateDubReviewPayload,
} from '../utils/animeDetailsV2';
import { syncAnimeUserRatingAggregates } from '../utils/moderationStatus';

test('half-point score validation accepts exact 0.5 steps between 1 and 10 and rejects invalid values', () => {
  for (let s = 1; s <= 10; s += 0.5) {
    assert.equal(isValidHalfPointScore(s), true, `Expected ${s} to be valid`);
    assert.equal(parseHalfPointScore(s), s);
    assert.equal(parseHalfPointScore(String(s)), s);
  }

  const invalidInputs: unknown[] = [
    0,
    0.5,
    10.5,
    11,
    -1,
    8.2,
    8.25,
    8.75,
    9.9,
    '',
    '  ',
    null,
    undefined,
    true,
    false,
    NaN,
    Infinity,
    'abc',
  ];
  for (const val of invalidInputs) {
    assert.equal(isValidHalfPointScore(val), false, `Expected ${String(val)} to be invalid`);
    assert.equal(parseHalfPointScore(val), null);
  }
});

test('decomposeHalfPointScore and toggleHalfPointOnScore sync base button, +0.5 pill, and max-10 guard', () => {
  assert.deepEqual(decomposeHalfPointScore(8), {
    snapped: 8,
    base: 8,
    hasHalf: false,
    canToggleHalf: true,
  });
  assert.deepEqual(decomposeHalfPointScore(8.5), {
    snapped: 8.5,
    base: 8,
    hasHalf: true,
    canToggleHalf: true,
  });
  assert.deepEqual(decomposeHalfPointScore(10), {
    snapped: 10,
    base: 10,
    hasHalf: false,
    canToggleHalf: false,
  });

  assert.equal(toggleHalfPointOnScore(8), 8.5);
  assert.equal(toggleHalfPointOnScore(8.5), 8);
  assert.equal(toggleHalfPointOnScore(9), 9.5);
  assert.equal(toggleHalfPointOnScore(9.5), 9);
  assert.equal(toggleHalfPointOnScore(10), 10);
  assert.equal(normalizeHalfPointScore(10.5), 10);
  assert.equal(normalizeHalfPointScore(0.2), 1);
});

test('formatRatingScore displays whole numbers cleanly and preserves .5 / 1-decimal values', () => {
  assert.equal(formatRatingScore(9), '9');
  assert.equal(formatRatingScore(9.0), '9');
  assert.equal(formatRatingScore(10), '10');
  assert.equal(formatRatingScore(8.5), '8.5');
  assert.equal(formatRatingScore(1.5), '1.5');
  assert.equal(formatRatingScore(8.7), '8.7');
});

test('verdict tier labels map half-point scores accurately via numeric ranges', () => {
  assert.equal(getAnimeScoreVerdictLabel(10), 'Masterpiece');
  assert.equal(getAnimeScoreVerdictLabel(9.5), 'Masterpiece');
  assert.equal(getAnimeScoreVerdictLabel(9), 'Masterpiece');
  assert.equal(getAnimeScoreVerdictLabel(8.5), 'Great');
  assert.equal(getAnimeScoreVerdictLabel(8), 'Great');
  assert.equal(getAnimeScoreVerdictLabel(7.5), 'Good');
  assert.equal(getAnimeScoreVerdictLabel(7), 'Good');
  assert.equal(getAnimeScoreVerdictLabel(6.5), 'Decent');
  assert.equal(getAnimeScoreVerdictLabel(5), 'Decent');
  assert.equal(getAnimeScoreVerdictLabel(4.5), 'Fair');
  assert.equal(getAnimeScoreVerdictLabel(3), 'Fair');
  assert.equal(getAnimeScoreVerdictLabel(2.5), 'Poor');
  assert.equal(getAnimeScoreVerdictLabel(1.5), 'Poor');

  assert.equal(getDubScoreVerdictLabel(9.5), 'Masterpiece');
  assert.equal(getDubScoreVerdictLabel(8.5), 'Great Dub');
  assert.equal(getDubScoreVerdictLabel(7.5), 'Good Dub');
  assert.equal(getDubScoreVerdictLabel(6.5), 'Decent');
  assert.equal(getDubScoreVerdictLabel(3.5), 'Fair');
  assert.equal(getDubScoreVerdictLabel(1.5), 'Poor');
});

test('validateAnimeUserRatingPayload and validateDubReviewPayload allow .5 ratings and reject non-.5 decimals', () => {
  const animeValid = validateAnimeUserRatingPayload({
    rating: 8.5,
    review_text: 'Superb pacing and animation!',
    has_spoilers: false,
  });
  assert.equal(animeValid.ok, true);
  if (animeValid.ok) {
    assert.equal(animeValid.data.rating, 8.5);
  }

  const animeInvalid = validateAnimeUserRatingPayload({ rating: 8.3 });
  assert.equal(animeInvalid.ok, false);

  const dubValid = validateDubReviewPayload({
    dub_language: 'Tamil',
    voice_acting: 8.5,
    voice_casting: 9,
    translation_quality: 8.5,
    lip_sync: 8,
    emotional_delivery: 9.5,
    review_text: 'Great voice acting!',
  });
  assert.equal(dubValid.ok, true);
  if (dubValid.ok) {
    assert.equal(dubValid.data.voice_acting, 8.5);
    assert.equal(dubValid.data.emotional_delivery, 9.5);
    assert.equal(dubValid.data.overall_score, 8.7);
  }

  const dubInvalid = validateDubReviewPayload({
    dub_language: 'Hindi',
    voice_acting: 8.2,
    voice_casting: 8,
    translation_quality: 8,
    lip_sync: 8,
    emotional_delivery: 8,
  });
  assert.equal(dubInvalid.ok, false);
});

test('buildQuickDubScores and local dub review persistence preserve 0.5 scores', () => {
  const quick = buildQuickDubScores(8.5);
  assert.deepEqual(quick, {
    voice_acting: 8.5,
    voice_casting: 8.5,
    translation_quality: 8.5,
    lip_sync: 8.5,
    emotional_delivery: 8.5,
  });
  assert.equal(computeOverallDubScore(quick), 8.5);

  const memStore = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memStore.set(k, v);
    },
  };
  const saved = upsertLocalDubReviewForAnime(
    101,
    {
      dub_language: 'Hindi',
      ...quick,
      review_text: 'Crisp localization',
    },
    'Tester',
    mockStorage
  );
  assert.equal(saved.length, 1);
  assert.equal(saved[0].overall_score, 8.5);
  assert.equal(saved[0].voice_acting, 8.5);
});

test('buildRatingDistributionFromRows accumulates whole and .5 scores into floor buckets', () => {
  const dist = buildRatingDistributionFromRows([
    { rating: 8, cnt: 3 },
    { rating: 8.5, cnt: 4 },
    { rating: 9.5, cnt: 2 },
    { rating: 10, cnt: 5 },
  ]);
  assert.equal(dist[8], 7);
  assert.equal(dist[9], 2);
  assert.equal(dist[10], 5);
  assert.equal(dist[7], 0);
});

test('syncAnimeUserRatingAggregates calculates accurate 1-decimal user_rating_avg from .5 ratings', async () => {
  const animeTable = new Map<number, { id: number; user_rating_avg: number; user_rating_count: number }>([
    [99, { id: 99, user_rating_avg: 0, user_rating_count: 0 }],
  ]);
  const ratingRows = [
    { anime_id: '99', rating: 8.5 },
    { anime_id: '99', rating: 9 },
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
                  avg_rating: Number((sum / matches.length).toFixed(1)),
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

  const synced = await syncAnimeUserRatingAggregates(mockDb, 99);
  assert.deepEqual(synced, { user_rating_avg: 8.8, user_rating_count: 2 });
  assert.deepEqual(animeTable.get(99), { id: 99, user_rating_avg: 8.8, user_rating_count: 2 });
});
