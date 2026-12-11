import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  MAX_ALL_INSIGHTS_LIMIT,
  PERSONAL_TRACKER_SUMMARY_SQL,
  buildPersonalTrackerTopSql,
  computeRangeCutoffIso,
  escapeSqlLikePattern,
  normalizePersonalTrackerTopRow,
  parsePersonalTrackerInsightsParams,
  pickDominantMediaType,
  pickSafeHttpPosterUrl,
  unpackLatestTitle,
} from '../utils/personalTrackerInsights';
import { handleAdminOpsProRoutes } from '../server/routes/adminOpsProRoutes';
import {
  ADMIN_QUICK_PILL_TABS,
  ADMIN_TOOLS_TABS,
  resolveMobileAdminActiveGroup,
} from '../utils/adminShellLayout';

function signTestRs256Jwt(payload: Record<string, unknown>, privateKeyPem: string): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test_kid_1', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const data = `${headerB64}.${payloadB64}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(data)
    .sign(privateKeyPem)
    .toString('base64url');
  return `${data}.${signature}`;
}

describe('Personal Tracker Insights (Admin Top Tracked Anime)', () => {
  it('1. Parses & validates query parameters with strict allowlists and caps', () => {
    const defaults = parsePersonalTrackerInsightsParams(new URLSearchParams());
    assert.deepEqual(defaults, {
      limitKey: '10',
      limit: 10,
      offset: 0,
      language: 'all',
      range: 'all',
      search: '',
    });

    const top20 = parsePersonalTrackerInsightsParams(
      new URLSearchParams('limit=20&language=Japanese%20Sub&range=7d&search=Frieren&offset=40')
    );
    assert.equal(top20.limitKey, '20');
    assert.equal(top20.limit, 20);
    assert.equal(top20.offset, 40);
    assert.equal(top20.language, 'Japanese Sub');
    assert.equal(top20.range, '7d');
    assert.equal(top20.search, 'Frieren');

    const allCapped = parsePersonalTrackerInsightsParams(
      new URLSearchParams('limit=all&language=INVALID&range=999d&offset=-5')
    );
    assert.equal(allCapped.limitKey, 'all');
    assert.equal(allCapped.limit, MAX_ALL_INSIGHTS_LIMIT);
    assert.equal(allCapped.offset, 0);
    assert.equal(allCapped.language, 'all');
    assert.equal(allCapped.range, 'all');

    const numericOverCap = parsePersonalTrackerInsightsParams(
      new URLSearchParams('limit=999999&offset=999999')
    );
    assert.equal(numericOverCap.limit, MAX_ALL_INSIGHTS_LIMIT);
    assert.equal(numericOverCap.offset, 5000);
  });

  it('2. Builds parameterized SQL that escapes LIKE wildcards, fetches limit+1, and NEVER touches personal_notes', () => {
    const params = parsePersonalTrackerInsightsParams(
      new URLSearchParams('limit=20&offset=10&language=English%20Dub&range=30d&search=100%_test')
    );
    const fixedNow = Date.UTC(2026, 6, 15, 0, 0, 0);
    const { sql, binds } = buildPersonalTrackerTopSql(params, fixedNow);

    assert.equal(sql.toLowerCase().includes('personal_notes'), false);
    assert.equal(PERSONAL_TRACKER_SUMMARY_SQL.toLowerCase().includes('personal_notes'), false);
    assert.ok(sql.includes('GROUP BY LOWER(TRIM(title))'));
    assert.ok(sql.includes('ORDER BY unique_users DESC, latest_updated_at DESC'));
    assert.ok(sql.includes('LIMIT ? OFFSET ?'));
    assert.equal(escapeSqlLikePattern('100%_a\\b'), '100\\%\\_a\\\\b');

    assert.deepEqual(binds, [
      'english dub',
      computeRangeCutoffIso('30d', fixedNow),
      '%100\\%\\_test%',
      21,
      10,
    ]);
  });

  it('3. Normalizes grouped rows with safe HTTP-only poster URLs, dominant media type, ratings, and catalog flags', () => {
    assert.equal(pickSafeHttpPosterUrl('https://cdn.anilist.co/poster.jpg'), 'https://cdn.anilist.co/poster.jpg');
    assert.equal(pickSafeHttpPosterUrl('javascript:alert(1)'), '');
    assert.equal(pickSafeHttpPosterUrl('data:image/jpeg;base64,abc'), '');
    assert.equal(unpackLatestTitle('2026-06-01T10:00:00Z|||Solo Leveling', 'solo leveling'), 'Solo Leveling');
    assert.equal(pickDominantMediaType({ tv: 1, movie: 4, ova: 0, special: 0 }), 'Movie');

    const catalogSet = new Set(['jujutsu kaisen']);
    const normalized = normalizePersonalTrackerTopRow(
      {
        normalized_title: 'jujutsu kaisen',
        latest_title_packed: '2026-06-10T12:00:00Z|||Jujutsu Kaisen',
        poster_url: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/jjk.jpg',
        mt_tv_count: 5,
        mt_movie_count: 1,
        mt_ova_count: 0,
        mt_special_count: 0,
        unique_users: 6,
        total_saves: 6,
        japanese_sub_count: 4,
        english_dub_count: 2,
        other_lang_count: 0,
        watching_count: 3,
        completed_count: 2,
        plan_to_watch_count: 1,
        avg_personal_rating: 9.25,
        rated_count: 4,
        latest_updated_at: '2026-06-10T12:00:00Z',
        // Ensure extraneous fields if ever passed are stripped
        user_id: 'user_secret_123',
        personal_notes: 'SECRET PRIVATE NOTE',
      },
      1,
      catalogSet
    );

    assert.equal(normalized.rank, 1);
    assert.equal(normalized.title, 'Jujutsu Kaisen');
    assert.equal(normalized.media_type, 'TV Series');
    assert.equal(normalized.unique_users, 6);
    assert.equal(normalized.avg_personal_rating, 9.3);
    assert.equal(normalized.in_main_catalog, true);
    assert.equal('user_id' in normalized, false);
    assert.equal('personal_notes' in normalized, false);
  });

  it('4. Enforces 401 on unauthenticated GET /api/admin/personal-tracker-top', async () => {
    const reqUrl = 'http://localhost:3000/api/admin/personal-tracker-top?limit=10';
    const request = new Request(reqUrl, { method: 'GET' });
    const url = new URL(reqUrl);
    const res = await handleAdminOpsProRoutes({
      request,
      env: { DB: undefined } as any,
      url,
      path: url.pathname,
      method: 'GET',
      jsonResponse: (data, status = 200, _req, extraHeaders) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
        }),
    });

    assert.ok(res);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  it('5. Returns privacy-safe aggregated insights, pagination, and in_main_catalog for verified Clerk admin', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const token = signTestRs256Jwt(
      {
        sub: 'user_admin_verified_1',
        sid: 'sess_test_admin_1',
        azp: 'http://localhost:3000',
        iss: 'https://clerk.anidubindia.test',
        email: 'admin@anidubindia.test',
        iat: nowSec - 10,
        exp: nowSec + 3600,
        nbf: nowSec - 10,
      },
      privateKey
    );

    const queriesExecuted: string[] = [];
    const mockDb = {
      prepare(sql: string) {
        queriesExecuted.push(sql);
        const makeStmt = () => ({
          bind() {
            return makeStmt();
          },
          async first() {
            if (sql.includes('COUNT(DISTINCT LOWER(TRIM(title)))')) {
              return {
                total_entries: 42,
                unique_titles: 18,
                active_tracker_users: 12,
              };
            }
            return null;
          },
          async all() {
            if (sql.includes('FROM user_personal_anime')) {
              // Return limit + 1 (11 rows) to exercise has_more=true pagination!
              const rows = Array.from({ length: 11 }, (_, i) => ({
                normalized_title: i === 0 ? 'solo leveling' : `sample anime ${i + 1}`,
                latest_title_packed: `2026-06-10T12:00:00Z|||${i === 0 ? 'Solo Leveling' : `Sample Anime ${i + 1}`}`,
                poster_url:
                  i === 0
                    ? 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/solo.jpg'
                    : '',
                mt_tv_count: 5,
                mt_movie_count: 0,
                mt_ova_count: 0,
                mt_special_count: 0,
                unique_users: 15 - i,
                total_saves: 15 - i,
                japanese_sub_count: 10 - Math.min(i, 9),
                english_dub_count: 4,
                other_lang_count: 1,
                watching_count: 6,
                completed_count: 5,
                plan_to_watch_count: 4,
                avg_personal_rating: i === 0 ? 9.1 : null,
                rated_count: i === 0 ? 5 : 0,
                latest_updated_at: '2026-06-10T12:00:00Z',
              }));
              return { results: rows };
            }
            if (sql.includes('FROM anime WHERE LOWER(TRIM(title)) IN')) {
              return { results: [{ norm_title: 'solo leveling' }] };
            }
            return { results: [] };
          },
          async run() {
            return { success: true };
          },
        });
        return makeStmt();
      },
    };

    const reqUrl = 'http://localhost:3000/api/admin/personal-tracker-top?limit=10';
    const request = new Request(reqUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const url = new URL(reqUrl);

    const res = await handleAdminOpsProRoutes({
      request,
      env: {
        DB: mockDb,
        CLERK_JWT_KEY: publicKey,
        ADMIN_USER_ID: 'user_admin_verified_1',
      } as any,
      url,
      path: url.pathname,
      method: 'GET',
      jsonResponse: (data, status = 200, _req, extraHeaders) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
        }),
    });

    assert.ok(res);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');

    const rawText = await res.text();
    const body = JSON.parse(rawText);

    assert.equal(body.success, true);
    assert.equal(body.tableReady, true);
    assert.deepEqual(body.summary, {
      total_entries: 42,
      unique_titles: 18,
      active_tracker_users: 12,
    });
    assert.equal(body.items.length, 10);
    assert.equal(body.pagination.has_more, true);
    assert.equal(body.pagination.next_offset, 10);
    assert.equal(body.items[0].title, 'Solo Leveling');
    assert.equal(body.items[0].in_main_catalog, true);
    assert.equal(body.items[1].in_main_catalog, false);

    // Privacy invariant: response JSON & SQL MUST NEVER contain PII or personal_notes
    assert.equal(rawText.includes('personal_notes'), false);
    assert.equal(rawText.includes('user_id'), false);
    assert.equal(rawText.includes('admin@anidubindia.test'), false);
    assert.equal(rawText.includes('user_admin_verified_1'), false);
    assert.ok(queriesExecuted.every((q) => !q.toLowerCase().includes('personal_notes')));
  });

  it('6. Wires personal_insights into Admin navigation shell & Tools mobile group', () => {
    assert.ok(ADMIN_TOOLS_TABS.includes('personal_insights'));
    assert.ok(ADMIN_QUICK_PILL_TABS.some((t) => t.id === 'personal_insights'));
    assert.equal(resolveMobileAdminActiveGroup('personal_insights'), 'tools');
  });
});
