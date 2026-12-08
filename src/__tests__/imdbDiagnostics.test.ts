import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeD1HealthRows,
  resolveLiveRatingForAnime,
  runSequentialRatingProbe,
  sanitizeSyncRating,
  selectProbeCandidates,
} from '../utils/imdbDiagnostics';
import { handleAdminDiagnosticsRoutes } from '../server/routes/adminDiagnosticsRoutes';
import { createJsonResponder, type CloudflareEnv } from '../server/routes/shared';
import { TEMP_BYPASS_ADMIN_AUTH } from '../utils/auth';

describe('IMDb Telemetry & Scoring Health Engine (IMDb/OMDb, TMDB, TVMaze ONLY)', () => {
  it('1. Computes real D1 Title Schema Coverage, Corrupt Records, and Missing/Outdated/All scope counts', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    const recent = '2026-12-01T12:00:00Z';
    const stale = '2026-09-01T12:00:00Z';

    const rows = [
      // Healthy & recently verified
      {
        id: 1,
        title: 'Solo Leveling',
        rating: 8.6,
        type: 'TV Series',
        status: 'Ongoing',
        languages: 'Hindi, Tamil, Telugu',
        streaming_partners: '[{"name":"Crunchyroll"}]',
        last_verified_at: recent,
      },
      // Placeholder 7.8 rating -> valid schema, but Outdated
      {
        id: 2,
        title: 'Dragon Ball Z',
        rating: 7.8,
        type: 'TV Series',
        status: 'Completed',
        platform: 'Crunchyroll',
        last_verified_at: recent,
      },
      // Missing rating + stale verification -> fails schema coverage, Missing + Outdated
      {
        id: 3,
        title: 'Naruto Shippuden',
        rating: 0,
        type: 'TV Series',
        status: 'Completed',
        languages: 'Hindi',
        last_verified_at: stale,
      },
      // Corrupt: malformed JSON + invalid rating > 10
      {
        id: 4,
        title: 'Broken Entry',
        rating: 12.5,
        type: 'TV Series',
        status: 'Completed',
        languages: 'Tamil',
        streaming_partners: '{bad-json',
        last_verified_at: recent,
      },
      // Corrupt: missing title + NaN rating
      {
        id: 5,
        title: '   ',
        rating: 'not-a-number',
        type: 'Movie',
        status: 'Completed',
        languages: 'Hindi',
        last_verified_at: recent,
      },
    ];

    const report = analyzeD1HealthRows(rows, now);
    assert.equal(report.totalLiveTitles, 5);
    assert.equal(report.validSchemaCount, 2); // rows 1 & 2
    assert.equal(report.titleSchemaCoveragePct, 40);
    assert.equal(report.corruptRecordsCount, 2); // rows 4 & 5
    assert.deepEqual(
      report.corruptRecords.map((c) => c.id),
      [4, 5]
    );
    assert.ok(report.corruptRecords[0].reasons.some((r) => /Invalid rating/i.test(r)));
    assert.ok(report.corruptRecords[0].reasons.some((r) => /Malformed JSON/i.test(r)));
    assert.ok(report.corruptRecords[1].reasons.some((r) => /Missing title/i.test(r)));

    assert.equal(report.scopeCounts.all, 5);
    assert.equal(report.scopeCounts.missing, 2); // row 3 (0) + row 5 (NaN)
    assert.equal(report.scopeCounts.outdated, 3); // row 2 (7.8) + row 3 (missing/stale) + row 5 (NaN)

    // Verify selectProbeCandidates respects batch cap (<= 10) and scope
    const outdatedSelection = selectProbeCandidates(rows, {
      scope: 'outdated',
      batchSize: 50,
      offset: 0,
      nowMs: now,
    });
    assert.equal(outdatedSelection.totalMatching, 2); // row 5 excluded because empty title
    assert.deepEqual(
      outdatedSelection.candidates.map((r) => r.id),
      [2, 3]
    );
  });

  it('2. Resolves IMDb via OMDb using TMDB external_ids when both keys are configured', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('api.themoviedb.org/3/search/tv')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 127532, name: 'Solo Leveling', vote_average: 8.5, vote_count: 900, genre_ids: [16] },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.themoviedb.org/3/tv/127532/external_ids')) {
        return new Response(JSON.stringify({ imdb_id: 'tt21209876' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('www.omdbapi.com') && url.includes('i=tt21209876')) {
        return new Response(
          JSON.stringify({
            Response: 'True',
            Title: 'Solo Leveling',
            imdbID: 'tt21209876',
            imdbRating: '8.6',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const result = await resolveLiveRatingForAnime(
      { id: 10, title: 'Solo Leveling', type: 'TV Series', rating: 8.0 },
      { OMDB_API_KEY: 'test-omdb', TMDB_API_KEY: 'test-tmdb' },
      { fetchImpl: mockFetch, timeoutMs: 2000 }
    );

    assert.equal(result.source, 'IMDb');
    assert.equal(result.liveRating, 8.6);
    assert.equal(result.diff, 0.6);
    assert.equal(result.status, 'mismatch');
    assert.equal(result.imdbId, 'tt21209876');
    assert.equal(result.externalUrl, 'https://www.imdb.com/title/tt21209876/');
    assert.equal(
      requestedUrls.some((u) => /jikan|myanimelist|anilist/i.test(u)),
      false
    );
  });

  it('3. Retries OMDb without &type when typed query misses, then falls back to TMDB or TVMaze (TV series only)', async () => {
    // 3A. OMDb retry without &type
    const omdbCalls: string[] = [];
    const omdbRetryFetch: typeof fetch = async (input) => {
      const url = String(input);
      omdbCalls.push(url);
      if (url.includes('type=series')) {
        return new Response(JSON.stringify({ Response: 'False', Error: 'Series not found!' }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          Response: 'True',
          Title: 'Dragon Ball Z',
          imdbID: 'tt0214341',
          imdbRating: '8.8',
        }),
        { status: 200 }
      );
    };

    const dbz = await resolveLiveRatingForAnime(
      { id: 11, title: 'Dragon Ball Z', type: 'TV Series', rating: 8.0 },
      { OMDB_API_KEY: 'test-omdb' },
      { fetchImpl: omdbRetryFetch }
    );
    assert.equal(omdbCalls.length, 2);
    assert.equal(dbz.source, 'IMDb');
    assert.equal(dbz.liveRating, 8.8);
    assert.equal(dbz.diff, 0.8);

    // 3B. TMDB fallback when OMDb has no key
    const tmdbFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('api.themoviedb.org/3/search/movie')) {
        return new Response(
          JSON.stringify({
            results: [
              { id: 372058, title: 'Your Name.', vote_average: 8.48, vote_count: 11000, genre_ids: [16] },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };
    const movie = await resolveLiveRatingForAnime(
      { id: 12, title: 'Your Name', type: 'Movie', rating: null },
      { TMDB_API_KEY: 'test-tmdb' },
      { fetchImpl: tmdbFetch }
    );
    assert.equal(movie.source, 'TMDB');
    assert.equal(movie.liveRating, 8.5);
    assert.equal(movie.status, 'missing_local');
    assert.equal(movie.externalUrl, 'https://www.themoviedb.org/movie/372058');

    // 3C. TVMaze zero-key backup for TV series ONLY (movies must NOT call TVMaze)
    const tvMazeUrls: string[] = [];
    const tvMazeFetch: typeof fetch = async (input) => {
      const url = String(input);
      tvMazeUrls.push(url);
      return new Response(
        JSON.stringify({
          name: 'Death Note',
          url: 'https://www.tvmaze.com/shows/1820/death-note',
          rating: { average: 8.7 },
          externals: { imdb: 'tt0877057' },
        }),
        { status: 200 }
      );
    };

    const tvSeriesRes = await resolveLiveRatingForAnime(
      { id: 13, title: 'Death Note', type: 'TV Series', rating: 8.7 },
      {},
      { fetchImpl: tvMazeFetch }
    );
    assert.equal(tvSeriesRes.source, 'TVMaze');
    assert.equal(tvSeriesRes.liveRating, 8.7);
    assert.equal(tvSeriesRes.status, 'match');
    assert.equal(tvSeriesRes.imdbId, 'tt0877057');

    const movieNoKeys = await resolveLiveRatingForAnime(
      { id: 14, title: 'Suzume', type: 'Movie', rating: 7.8 },
      {},
      { fetchImpl: tvMazeFetch }
    );
    assert.equal(movieNoKeys.status, 'not_found');
    assert.equal(tvMazeUrls.length, 1); // TVMaze was NOT called for the Movie
  });

  it('4. Isolates upstream timeouts/errors cleanly and redacts API keys from errorMessage', async () => {
    const failingFetch: typeof fetch = async (input) => {
      throw new Error(`Network timeout calling ${String(input)}`);
    };

    const items = await runSequentialRatingProbe(
      [{ id: 21, title: 'Bleach', type: 'TV Series', rating: 7.8 }],
      { OMDB_API_KEY: 'SUPER_SECRET_OMDB', TMDB_API_KEY: 'SUPER_SECRET_TMDB' },
      { fetchImpl: failingFetch, throttleMs: 0, timeoutMs: 500 }
    );

    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'error');
    assert.equal(items[0].liveRating, null);
    assert.ok(items[0].errorMessage);
    assert.equal(items[0].errorMessage?.includes('SUPER_SECRET_OMDB'), false);
    assert.equal(items[0].errorMessage?.includes('SUPER_SECRET_TMDB'), false);
  });

  it('5. Strictly validates sync ratings within [1.0, 10.0] rounded to 1 decimal place', () => {
    assert.equal(sanitizeSyncRating(0), null);
    assert.equal(sanitizeSyncRating(0.9), null);
    assert.equal(sanitizeSyncRating(10.1), null);
    assert.equal(sanitizeSyncRating('NaN'), null);
    assert.equal(sanitizeSyncRating(''), null);
    assert.equal(sanitizeSyncRating(1.0), 1.0);
    assert.equal(sanitizeSyncRating(8.76), 8.8);
    assert.equal(sanitizeSyncRating('10'), 10.0);
  });

  it('6. Enforces strict 401 Clerk Admin auth & Cache-Control: no-store on all /api/admin/diagnostics/* routes', async () => {
    assert.equal(TEMP_BYPASS_ADMIN_AUTH, false);
    const mockEnv: CloudflareEnv = { DB: null };

    const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [
      { method: 'GET', path: '/api/admin/diagnostics/health' },
      { method: 'POST', path: '/api/admin/diagnostics/probe' },
      { method: 'POST', path: '/api/admin/diagnostics/sync-ratings' },
    ];

    for (const r of routes) {
      const request = new Request(`https://anidub.in${r.path}`, {
        method: r.method,
        headers: { 'Content-Type': 'application/json' },
        ...(r.method === 'POST' ? { body: JSON.stringify({}) } : {}),
      });
      const res = await handleAdminDiagnosticsRoutes({
        request,
        env: mockEnv,
        url: new URL(request.url),
        path: r.path,
        method: r.method,
        jsonResponse: createJsonResponder(request, mockEnv),
      });
      assert.ok(res, `Expected response for ${r.method} ${r.path}`);
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${r.method} ${r.path}`);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
  });

  it('7. Contains zero Jikan / MyAnimeList / AniList API calls or UI copy in IMDb & Diagnostics files', () => {
    const filesToCheck = [
      path.resolve('src/components/admin/AdminImdbCheckerTab.tsx'),
      path.resolve('src/server/routes/adminDiagnosticsRoutes.ts'),
      path.resolve('src/utils/imdbDiagnostics.ts'),
    ];
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        /api\.jikan\.moe|myanimelist\.net|graphql\.anilist\.co/i.test(content),
        false,
        `Found forbidden anime API endpoint in ${filePath}`
      );
      // In AdminImdbCheckerTab UI, ensure zero visible Jikan/MyAnimeList/AniList copy
      if (filePath.endsWith('AdminImdbCheckerTab.tsx')) {
        assert.equal(
          /\b(jikan|myanimelist|anilist)\b/i.test(content),
          false,
          `Found forbidden Jikan/MyAnimeList/AniList reference in ${filePath}`
        );
      }
    }
  });
});
