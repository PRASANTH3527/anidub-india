import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  MANUAL_DUB_MATRIX_DEFAULT_NOTE,
  autoSyncAnimeDubMatrix,
  isAutoSyncedEvidenceNote,
  isManuallyCuratedDubMatrixRow,
  planAutoSyncDubMatrixActions,
  validateDubMatrixEntry,
  type ExistingDubMatrixRowForSync,
} from '../utils/adminOpsPro';
import { handleAdminOpsProRoutes } from '../server/routes/adminOpsProRoutes';
import {
  buildDubProgressBreakdown,
  extractPublicDubEvidenceNote,
  formatSeasonDubEpisodeBadge,
  normalizeDubSeasonBreakdowns,
} from '../utils/dubProgress';

function signTestRs256Jwt(payload: Record<string, unknown>, privateKeyPem: string): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test_kid_dub_matrix', cat: 'cl_B7d4PD111AAA' })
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

function createVerifiedAdminAuth() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const nowSec = Math.floor(Date.now() / 1000);
  const token = signTestRs256Jwt(
    {
      sub: 'user_admin_dub_matrix_1',
      sid: 'sess_dub_matrix_1',
      azp: 'http://localhost:3000',
      iss: 'https://clerk.anidubindia.test',
      email: 'admin@anidubindia.test',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      nbf: nowSec - 10,
    },
    privateKey
  );
  return {
    token,
    envAuth: {
      CLERK_JWT_KEY: publicKey,
      ADMIN_USER_ID: 'user_admin_dub_matrix_1',
    },
  };
}

describe('Per-Language Dub Matrix Protection, API & Public Display', () => {
  it('1. Detects manually curated rows vs untouched auto-synced rows accurately', () => {
    assert.equal(isAutoSyncedEvidenceNote('Auto-synced from admin catalog entry'), true);
    assert.equal(isAutoSyncedEvidenceNote('auto-synced v2'), true);
    assert.equal(isAutoSyncedEvidenceNote(MANUAL_DUB_MATRIX_DEFAULT_NOTE), false);
    assert.equal(isAutoSyncedEvidenceNote('Only 50 episodes dubbed on CN India'), false);
    assert.equal(isAutoSyncedEvidenceNote(null), false);

    // Untouched auto-synced complete row -> NOT manually curated
    assert.equal(
      isManuallyCuratedDubMatrixRow({
        evidence_note: 'Auto-synced from admin catalog entry',
        dubbed_episodes: 24,
        total_episodes: 24,
        availability_status: 'complete',
      }),
      false
    );

    // Partial dubbed count even with auto-synced note -> manually curated
    assert.equal(
      isManuallyCuratedDubMatrixRow({
        evidence_note: 'Auto-synced from admin catalog entry',
        dubbed_episodes: 12,
        total_episodes: 24,
        availability_status: 'complete',
      }),
      true
    );

    // Non-complete status (partial / ongoing / discontinued) -> manually curated
    for (const status of ['partial', 'ongoing', 'discontinued', 'unverified']) {
      assert.equal(
        isManuallyCuratedDubMatrixRow({
          evidence_note: 'Auto-synced from admin catalog entry',
          dubbed_episodes: 24,
          total_episodes: 24,
          availability_status: status,
        }),
        true
      );
    }

    // Custom manual note with complete count -> manually curated
    assert.equal(
      isManuallyCuratedDubMatrixRow({
        evidence_note: 'Verified on Crunchyroll India',
        dubbed_episodes: 24,
        total_episodes: 24,
        availability_status: 'complete',
      }),
      true
    );
  });

  it('2. planAutoSyncDubMatrixActions preserves manual rows, caps total changes, updates untouched rows, and inserts missing ones', () => {
    const existing: ExistingDubMatrixRowForSync[] = [
      {
        id: 1,
        anime_id: '101',
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Cartoon Network India',
        dubbed_episodes: 50,
        total_episodes: 148,
        availability_status: 'partial',
        evidence_note: 'Only 50 episodes dubbed on CN India',
      },
      {
        id: 2,
        anime_id: '101',
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 120,
        total_episodes: 148,
        availability_status: 'ongoing',
        evidence_note: MANUAL_DUB_MATRIX_DEFAULT_NOTE,
      },
      {
        id: 3,
        anime_id: '101',
        season_number: 1,
        language_code: 'te',
        platform_name: 'Old Platform',
        dubbed_episodes: 100,
        total_episodes: 100,
        availability_status: 'complete',
        evidence_note: 'Auto-synced from admin catalog entry',
      },
    ];

    const desired = [
      {
        anime_id: '101',
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        region: 'IN' as const,
        dubbed_episodes: 148,
        total_episodes: 148,
        availability_status: 'complete' as const,
        source_url: 'https://crunchyroll.com/hxh',
        evidence_note: 'Auto-synced from admin catalog entry' as const,
        verified_at: '2026-06-15',
        verified_by: 'admin' as const,
      },
      {
        anime_id: '101',
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        region: 'IN' as const,
        dubbed_episodes: 100,
        total_episodes: 100, // shrunk from 148 -> should cap dubbed_episodes to 100!
        availability_status: 'complete' as const,
        source_url: 'https://crunchyroll.com/hxh',
        evidence_note: 'Auto-synced from admin catalog entry' as const,
        verified_at: '2026-06-15',
        verified_by: 'admin' as const,
      },
      {
        anime_id: '101',
        season_number: 1,
        language_code: 'te',
        platform_name: 'Crunchyroll',
        region: 'IN' as const,
        dubbed_episodes: 148,
        total_episodes: 148,
        availability_status: 'complete' as const,
        source_url: 'https://crunchyroll.com/hxh',
        evidence_note: 'Auto-synced from admin catalog entry' as const,
        verified_at: '2026-06-15',
        verified_by: 'admin' as const,
      },
      {
        anime_id: '101',
        season_number: 1,
        language_code: 'ml',
        platform_name: 'Crunchyroll',
        region: 'IN' as const,
        dubbed_episodes: 148,
        total_episodes: 148,
        availability_status: 'complete' as const,
        source_url: 'https://crunchyroll.com/hxh',
        evidence_note: 'Auto-synced from admin catalog entry' as const,
        verified_at: '2026-06-15',
        verified_by: 'admin' as const,
      },
    ];

    const actions = planAutoSyncDubMatrixActions(desired, existing);

    // Hindi unchanged total (148 === 148) -> NO action at all!
    assert.equal(
      actions.some((a) => 'id' in a && a.id === 1),
      false
    );

    // Tamil manual row whose total changed 148 -> 100 -> update_total_only with capped dubbed_episodes = 100
    const tamilAction = actions.find((a) => a.type === 'update_total_only' && a.id === 2);
    assert.ok(tamilAction && tamilAction.type === 'update_total_only');
    assert.equal(tamilAction.total_episodes, 100);
    assert.equal(tamilAction.dubbed_episodes, 100);

    // Telugu untouched auto-synced row -> update_auto_synced
    const teluguAction = actions.find((a) => a.type === 'update_auto_synced' && a.id === 3);
    assert.ok(teluguAction && teluguAction.type === 'update_auto_synced');
    assert.equal(teluguAction.row.platform_name, 'Crunchyroll');
    assert.equal(teluguAction.row.dubbed_episodes, 148);

    // Malayalam missing -> insert
    const malAction = actions.find((a) => a.type === 'insert' && a.row.language_code === 'ml');
    assert.ok(malAction);
  });

  it('3. autoSyncAnimeDubMatrix preserves manual edits end-to-end when catalog anime is re-saved', async () => {
    const store: Array<ExistingDubMatrixRowForSync> = [
      {
        id: 10,
        anime_id: '55',
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Cartoon Network India',
        dubbed_episodes: 50,
        total_episodes: 148,
        availability_status: 'partial',
        source_url: null,
        evidence_note: 'Only 50 episodes dubbed on CN India',
      },
      {
        id: 11,
        anime_id: '55',
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Old OTT',
        dubbed_episodes: 148,
        total_episodes: 148,
        availability_status: 'complete',
        source_url: null,
        evidence_note: 'Auto-synced from admin catalog entry',
      },
    ];
    let nextId = 12;

    const mockDb = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...vals: unknown[]) {
            bound = vals;
            return stmt;
          },
          async all<T = Record<string, unknown>>(): Promise<{ results?: T[] }> {
            if (sql.includes('SELECT id, anime_id')) {
              return { results: store.filter((r) => bound.includes(r.anime_id)) as unknown as T[] };
            }
            return { results: [] };
          },
          async run() {
            if (sql.startsWith('INSERT INTO "anime_dub_matrix"')) {
              store.push({
                id: nextId++,
                anime_id: String(bound[0]),
                season_number: Number(bound[1]),
                language_code: String(bound[2]),
                platform_name: String(bound[3]),
                dubbed_episodes: Number(bound[4]),
                total_episodes: Number(bound[5]),
                availability_status: String(bound[6]),
                source_url: bound[7] ? String(bound[7]) : null,
                evidence_note: 'Auto-synced from admin catalog entry',
              });
            } else if (sql.includes('SET platform_name = ?')) {
              const target = store.find((r) => r.id === Number(bound[6]));
              if (target) {
                target.platform_name = String(bound[0]);
                target.dubbed_episodes = Number(bound[1]);
                target.total_episodes = Number(bound[2]);
                target.availability_status = String(bound[3]);
                target.source_url = bound[4] ? String(bound[4]) : null;
              }
            } else if (sql.includes('SET total_episodes = ?')) {
              const target = store.find((r) => r.id === Number(bound[2]));
              if (target) {
                target.total_episodes = Number(bound[0]);
                target.dubbed_episodes = bound[1] !== null ? Number(bound[1]) : null;
              }
            }
            return { success: true };
          },
        };
        return stmt;
      },
    };

    await autoSyncAnimeDubMatrix(mockDb, {
      id: 55,
      status: 'Completed',
      languages: 'Hindi, Tamil, Telugu',
      platform: 'Crunchyroll',
      episodes_count: 148,
    });

    const hi = store.find((r) => r.language_code === 'hi')!;
    assert.equal(hi.dubbed_episodes, 50);
    assert.equal(hi.availability_status, 'partial');
    assert.equal(hi.platform_name, 'Cartoon Network India');
    assert.equal(hi.evidence_note, 'Only 50 episodes dubbed on CN India');

    const ta = store.find((r) => r.language_code === 'ta')!;
    assert.equal(ta.platform_name, 'Crunchyroll');
    assert.equal(ta.dubbed_episodes, 148);

    const te = store.find((r) => r.language_code === 'te')!;
    assert.ok(te);
    assert.equal(te.dubbed_episodes, 148);
    assert.equal(te.availability_status, 'complete');
  });

  it('4. Enforces 401 on unauthenticated GET and PUT /api/admin/anime/:id/dub-matrix', async () => {
    for (const method of ['GET', 'PUT'] as const) {
      const reqUrl = 'http://localhost:3000/api/admin/anime/42/dub-matrix';
      const request = new Request(reqUrl, {
        method,
        ...(method === 'PUT'
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ entries: [] }),
            }
          : {}),
      });
      const url = new URL(reqUrl);
      const res = await handleAdminOpsProRoutes({
        request,
        env: { DB: undefined } as any,
        url,
        path: url.pathname,
        method,
        jsonResponse: (data, status = 200, _req, extraHeaders) =>
          new Response(JSON.stringify(data), {
            status,
            headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
          }),
      });
      assert.ok(res);
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
  });

  it('5. PUT /api/admin/anime/:id/dub-matrix validates counts, auto-upgrades legacy CHECK constraint, clears auto-sync note, and scopes deletions', async () => {
    const { token, envAuth } = createVerifiedAdminAuth();
    let legacyConstraintActive = true;
    let upgradedConstraint = false;
    const deletedLog: Array<{ id: number; animeId: string }> = [];
    const savedRows: Array<Record<string, any>> = [];

    const mockDb = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        const stmt = {
          bind(...vals: unknown[]) {
            bound = vals;
            return stmt;
          },
          async first() {
            if (sql.includes('FROM anime WHERE id = ?')) {
              return { id: '42', languages: 'Hindi', platform: 'Crunchyroll', platforms_data: '[]' };
            }
            return null;
          },
          async all() {
            if (sql.includes('FROM anime_dub_matrix') && sql.includes('WHERE anime_id = ?')) {
              return { results: savedRows.filter((r) => r.anime_id === String(bound[0])) };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes('CREATE TABLE IF NOT EXISTS anime_dub_matrix_v2')) {
              upgradedConstraint = true;
              legacyConstraintActive = false;
              return { success: true };
            }
            if (sql.startsWith('DELETE FROM anime_dub_matrix WHERE id = ? AND anime_id = ?')) {
              deletedLog.push({ id: Number(bound[0]), animeId: String(bound[1]) });
              return { success: true, meta: { changes: 1 } };
            }
            if (sql.includes('INSERT INTO anime_dub_matrix')) {
              const status = String(bound[7]);
              if (legacyConstraintActive && (status === 'ongoing' || status === 'discontinued')) {
                throw new Error('D1_ERROR: CHECK constraint failed: availability_status');
              }
              savedRows.push({
                id: savedRows.length + 100,
                anime_id: String(bound[0]),
                season_number: Number(bound[1]),
                language_code: String(bound[2]),
                platform_name: String(bound[3]),
                region: String(bound[4]),
                dubbed_episodes: bound[5],
                total_episodes: bound[6],
                availability_status: status,
                source_url: bound[8],
                evidence_note: bound[9],
                verified_at: bound[10],
                verified_by: bound[11],
              });
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          },
        };
        return stmt;
      },
    };

    const jsonResponse = (
      data: unknown,
      status = 200,
      _req?: Request,
      extraHeaders?: Record<string, string>
    ) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
      });

    // Reject dubbed_episodes > total_episodes
    const badReqUrl = 'http://localhost:3000/api/admin/anime/42/dub-matrix';
    const badRes = await handleAdminOpsProRoutes({
      request: new Request(badReqUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entries: [
            {
              season_number: 1,
              language_code: 'hi',
              dubbed_episodes: 150,
              total_episodes: 148,
              availability_status: 'partial',
            },
          ],
        }),
      }),
      env: { ...envAuth, DB: mockDb } as any,
      url: new URL(badReqUrl),
      path: '/api/admin/anime/42/dub-matrix',
      method: 'PUT',
      jsonResponse,
    });
    assert.ok(badRes);
    assert.equal(badRes.status, 400);

    // Valid PUT with ongoing + discontinued + auto-synced note cleanup + deletedIds
    const goodRes = await handleAdminOpsProRoutes({
      request: new Request(badReqUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          entries: [
            {
              season_number: 1,
              language_code: 'hi',
              platform_name: 'Crunchyroll',
              dubbed_episodes: 50,
              total_episodes: 148,
              availability_status: 'ongoing',
              evidence_note: 'Auto-synced from admin catalog entry',
            },
            {
              season_number: 1,
              language_code: 'ta',
              platform_name: 'Cartoon Network India',
              dubbed_episodes: 26,
              total_episodes: 148,
              availability_status: 'discontinued',
              evidence_note: 'Only 26 episodes aired on TV',
            },
          ],
          deletedIds: [77],
        }),
      }),
      env: { ...envAuth, DB: mockDb } as any,
      url: new URL(badReqUrl),
      path: '/api/admin/anime/42/dub-matrix',
      method: 'PUT',
      jsonResponse,
    });
    assert.ok(goodRes);
    assert.equal(goodRes.status, 200);
    assert.equal(goodRes.headers.get('Cache-Control'), 'no-store');
    assert.equal(upgradedConstraint, true);
    assert.deepEqual(deletedLog, [{ id: 77, animeId: '42' }]);

    const payload = (await goodRes.json()) as any;
    assert.equal(payload.success, true);
    assert.equal(payload.savedCount, 2);
    assert.equal(payload.deletedCount, 1);
    assert.equal(payload.rows.length, 2);
    // Auto-synced marker was replaced with clean manual marker
    assert.equal(payload.rows[0].evidence_note, MANUAL_DUB_MATRIX_DEFAULT_NOTE);
    assert.equal(payload.rows[0].verified_by, 'admin');
    // Custom manual note preserved
    assert.equal(payload.rows[1].evidence_note, 'Only 26 episodes aired on TV');
  });

  it('6. Public dubProgress formats Complete, Partial, Ongoing, Discontinued badges and filters internal notes', () => {
    assert.equal(extractPublicDubEvidenceNote('Auto-synced from admin catalog entry'), null);
    assert.equal(extractPublicDubEvidenceNote(MANUAL_DUB_MATRIX_DEFAULT_NOTE), null);
    assert.equal(
      extractPublicDubEvidenceNote('Only 50 episodes dubbed on CN India'),
      'Only 50 episodes dubbed on CN India'
    );

    const anime = {
      id: 42,
      title: 'Hunter x Hunter',
      episodes_count: 148,
      dub_matrix: [
        {
          season_number: 1,
          language_code: 'hi',
          platform_name: 'Crunchyroll',
          dubbed_episodes: 148,
          total_episodes: 148,
          availability_status: 'complete',
          evidence_note: 'Auto-synced from admin catalog entry',
        },
        {
          season_number: 1,
          language_code: 'ta',
          platform_name: 'Cartoon Network India',
          dubbed_episodes: 50,
          total_episodes: 148,
          availability_status: 'partial',
          evidence_note: 'Only 50 episodes dubbed on CN India',
        },
        {
          season_number: 1,
          language_code: 'te',
          platform_name: 'Crunchyroll',
          dubbed_episodes: 72,
          total_episodes: 148,
          availability_status: 'ongoing',
          evidence_note: 'New episodes every Friday',
        },
        {
          season_number: 1,
          language_code: 'ml',
          platform_name: 'Sony YAY',
          dubbed_episodes: 24,
          total_episodes: 148,
          availability_status: 'discontinued',
          evidence_note: MANUAL_DUB_MATRIX_DEFAULT_NOTE,
        },
      ],
    };

    const breakdown = buildDubProgressBreakdown(anime);
    assert.equal(breakdown.seasons.length, 1);

    const seasons = normalizeDubSeasonBreakdowns(anime);
    const langs = seasons[0].languages;

    const hi = langs.find((l) => l.language === 'Hindi')!;
    const ta = langs.find((l) => l.language === 'Tamil')!;
    const te = langs.find((l) => l.language === 'Telugu')!;
    const ml = langs.find((l) => l.language === 'Malayalam')!;

    assert.deepEqual(formatSeasonDubEpisodeBadge(hi), {
      text: '148/148 eps · Complete',
      tone: 'complete',
    });
    assert.equal(hi.evidenceNote, null);

    assert.deepEqual(formatSeasonDubEpisodeBadge(ta), {
      text: '50/148 eps · Partial',
      tone: 'partial',
    });
    assert.equal(ta.evidenceNote, 'Only 50 episodes dubbed on CN India');

    assert.deepEqual(formatSeasonDubEpisodeBadge(te), {
      text: '72/148 eps · Ongoing',
      tone: 'ongoing',
    });
    assert.equal(te.evidenceNote, 'New episodes every Friday');

    assert.deepEqual(formatSeasonDubEpisodeBadge(ml), {
      text: '24/148 eps · Discontinued',
      tone: 'discontinued',
    });
    assert.equal(ml.evidenceNote, null);

    // Also verify validateDubMatrixEntry allows ongoing & discontinued
    assert.equal(
      validateDubMatrixEntry({
        anime_id: '42',
        season_number: 1,
        language_code: 'te',
        dubbed_episodes: 72,
        total_episodes: 148,
        availability_status: 'ongoing',
      }).ok,
      true
    );
    assert.equal(
      validateDubMatrixEntry({
        anime_id: '42',
        season_number: 1,
        language_code: 'ml',
        dubbed_episodes: 24,
        total_episodes: 148,
        availability_status: 'discontinued',
      }).ok,
      true
    );
  });
});
