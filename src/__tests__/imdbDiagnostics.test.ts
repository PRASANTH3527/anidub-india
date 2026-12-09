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

describe('IMDb Telemetry & Scoring Health Engine (IMDb/OMDb ONLY)', () => {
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

  it('2. Resolves IMDb via OMDb directly using OMDB_API_KEY', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('www.omdbapi.com') && url.includes('Solo+Leveling')) {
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
      { OMDB_API_KEY: 'test-omdb' },
      { fetchImpl: mockFetch, timeoutMs: 2000 }
    );

    assert.equal(result.source, 'IMDb');
    assert.equal(result.liveRating, 8.6);
    assert.equal(result.diff, 0.6);
    assert.equal(result.status, 'mismatch');
    assert.equal(result.imdbId, 'tt21209876');
    assert.equal(result.externalUrl, 'https://www.imdb.com/title/tt21209876/');
    assert.equal(
      requestedUrls.some((u) => /jikan|myanimelist|anilist|themoviedb|tvmaze/i.test(u)),
      false
    );
  });

  it('3. Retries OMDb without &type when typed query misses', async () => {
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
  });

  it('4. Isolates upstream timeouts/errors cleanly and redacts API keys from errorMessage', async () => {
    const failingFetch: typeof fetch = async (input) => {
      throw new Error(`Network timeout calling ${String(input)}`);
    };

    const items = await runSequentialRatingProbe(
      [{ id: 21, title: 'Bleach', type: 'TV Series', rating: 7.8 }],
      { OMDB_API_KEY: 'SUPER_SECRET_OMDB' },
      { fetchImpl: failingFetch, throttleMs: 0, timeoutMs: 500 }
    );

    assert.equal(items.length, 1);
    assert.equal(items[0].status, 'error');
    assert.equal(items[0].liveRating, null);
    assert.ok(items[0].errorMessage);
    assert.equal(items[0].errorMessage?.includes('SUPER_SECRET_OMDB'), false);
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

  it('7. Contains zero Jikan / MyAnimeList / AniList / TMDB / TVMaze API calls or UI copy in IMDb & Diagnostics files', () => {
    const filesToCheck = [
      path.resolve('src/components/admin/AdminImdbCheckerTab.tsx'),
      path.resolve('src/server/routes/adminDiagnosticsRoutes.ts'),
      path.resolve('src/utils/imdbDiagnostics.ts'),
    ];
    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        /api\.jikan\.moe|myanimelist\.net|graphql\.anilist\.co|themoviedb\.org|tvmaze\.com/i.test(content),
        false,
        `Found forbidden external API endpoint in ${filePath}`
      );
      if (filePath.endsWith('AdminImdbCheckerTab.tsx')) {
        assert.equal(
          /\b(jikan|myanimelist|anilist|tmdb|tvmaze)\b/i.test(content),
          false,
          `Found forbidden reference in ${filePath}`
        );
      }
    }
  });
});
