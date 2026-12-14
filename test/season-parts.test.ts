import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  createEmptySeasonPartDraft,
  filterLanguageRowsBySeasonPart,
  formatSeasonPartBadgeText,
  formatSeasonPartCardNote,
  formatSeasonPartPillLabel,
  formatSeasonPartSummaryText,
  normalizeSeasonParts,
  resolvePartLanguageCardMetadata,
  serializeSeasonPartDrafts,
  toSeasonPartDrafts,
  type SeasonPartItem,
} from '../src/utils/seasonParts';
import {
  buildDubProgressBreakdown,
  normalizeDubSeasonBreakdowns,
} from '../src/utils/dubProgress';
import { onRequest } from '../functions/api/[[route]]';
import { clearFallbackEdgeCache } from '../functions/api/_utils/edgeCache';
import { invalidatePublicCatalogMemoryCaches } from '../src/server/routes/animeRoutes';
import type { KVNamespace, KVNamespacePutOptions } from '../src/server/routes/shared';

function createSignedAdminJwt() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'admin_parts_test_1',
      sid: 'sess_admin_parts_test_1',
      azp: 'https://anidub.in',
      email: 'admin@anidub.in',
      email_verified: true,
      exp: now + 3600,
      iat: now - 10,
      nbf: now - 10,
    })
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .sign('RSA-SHA256', Buffer.from(signingInput), privateKey)
    .toString('base64url');
  return { token: `${signingInput}.${sig}`, publicPem: publicKey };
}

function createMockKv() {
  const store = new Map<string, { value: string; options?: KVNamespacePutOptions }>();
  const deletedKeys: string[] = [];
  const kv: KVNamespace = {
    async get<T = unknown>(key: string, type?: 'json' | 'text'): Promise<any> {
      const entry = store.get(key);
      if (!entry) return null;
      return type === 'json' ? (JSON.parse(entry.value) as T) : entry.value;
    },
    async put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void> {
      store.set(key, { value, options });
    },
    async delete(key: string): Promise<void> {
      deletedKeys.push(key);
      store.delete(key);
    },
  };
  return { kv, store, deletedKeys };
}

function createSqliteD1(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = db.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const results = db.prepare(sql).all(...(bound as any[]));
          return { results: results as T[], success: true };
        },
        async run() {
          const info = db.prepare(sql).run(...(bound as any[]));
          return {
            success: true,
            meta: {
              changes: Number(info.changes ?? 0),
              last_row_id: Number(info.lastInsertRowid ?? 0),
            },
          };
        },
      };
      return stmt;
    },
  };
}

test('seasonParts utilities normalize, format pills/summaries, filter languages, and serialize drafts cleanly', () => {
  const parts = normalizeSeasonParts([
    {
      id: 'part-1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'East Blue',
      episodeRange: 'Ep 1-61',
      episodes: 61,
      platform: 'Netflix',
      languages: ['Hindi', 'Tamil'],
    },
    {
      id: 'part-2',
      partNumber: 2,
      name: 'Part 2',
      arcName: 'Wano',
      episodeRange: '892-963',
      episodes: '72',
      platform: 'Crunchyroll',
      languages: 'Hindi, Telugu',
    },
    {
      id: 'part-3',
      partNumber: 3,
      name: 'Part 3',
      arcName: 'Egghead',
      episodeRange: 'Ep 1089-1155',
      episodes: 67,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil', 'Telugu'],
    },
    // Empty row should be ignored
    { name: '', arcName: '', episodeRange: '', episodes: '', platform: '', languages: [] },
  ]);

  assert.equal(parts.length, 3);
  assert.equal(formatSeasonPartPillLabel(parts[0]), 'Part 1: East Blue (Ep 1-61)');
  assert.equal(formatSeasonPartPillLabel(parts[1]), 'Part 2: Wano (Ep 892-963)');
  assert.equal(formatSeasonPartPillLabel(parts[2]), 'Part 3: Egghead (Ep 1089-1155)');
  assert.equal(
    formatSeasonPartSummaryText(parts[2]),
    'Egghead • Ep 1089-1155 (67 eps) • Crunchyroll'
  );
  assert.equal(
    formatSeasonPartSummaryText(parts[0]),
    'East Blue • Ep 1-61 (61 eps) • Netflix'
  );

  const langRows = [
    { language: 'Hindi', platforms: ['Crunchyroll', 'Netflix'] },
    { language: 'Tamil', platforms: ['Crunchyroll', 'Netflix'] },
    { language: 'Telugu', platforms: ['Crunchyroll'] },
  ];

  // All Parts (null) keeps all languages
  assert.equal(filterLanguageRowsBySeasonPart(langRows, null).length, 3);
  // Part 1 only keeps Hindi & Tamil
  assert.deepEqual(
    filterLanguageRowsBySeasonPart(langRows, parts[0]).map((r) => r.language),
    ['Hindi', 'Tamil']
  );
  // Part 2 only keeps Hindi & Telugu
  assert.deepEqual(
    filterLanguageRowsBySeasonPart(langRows, parts[1]).map((r) => r.language),
    ['Hindi', 'Telugu']
  );

  // Draft round-trip
  const drafts = toSeasonPartDrafts(parts);
  assert.equal(drafts[0].episodes, '61');
  const nextDraft = createEmptySeasonPartDraft(4, ['Tamil']);
  assert.equal(nextDraft.name, 'Part 4');
  assert.deepEqual(nextDraft.languages, ['Tamil']);
  const serialized = serializeSeasonPartDrafts(drafts);
  assert.deepEqual(serialized, parts);

  // Per-part language card metadata overrides
  assert.equal(formatSeasonPartCardNote(parts[0]), 'Part 1: East Blue (Ep 1-61)');
  assert.equal(formatSeasonPartBadgeText(parts[0]), '61/61 eps • Part 1');
  assert.deepEqual(resolvePartLanguageCardMetadata(parts[0]), {
    platformText: 'Netflix',
    noteText: 'Part 1: East Blue (Ep 1-61)',
    badgeText: '61/61 eps • Part 1',
    badgeTone: 'complete',
  });
  assert.deepEqual(resolvePartLanguageCardMetadata(parts[2]), {
    platformText: 'Crunchyroll',
    noteText: 'Part 3: Egghead (Ep 1089-1155)',
    badgeText: '67/67 eps • Part 3',
    badgeTone: 'complete',
  });
  assert.deepEqual(
    resolvePartLanguageCardMetadata({
      id: 'part-fallback',
      partNumber: 4,
      name: 'Part 4',
      arcName: 'Elbaf',
      episodeRange: '',
      episodes: null,
      platform: '',
      languages: ['Hindi'],
    }),
    {
      platformText: null,
      noteText: 'Part 4: Elbaf',
      badgeText: 'Part 4',
      badgeTone: 'complete',
    }
  );
});

test('dubProgress preserves parts on single-season and multi-season mixed_entries while leaving seasons without parts untouched', () => {
  const onePieceParts: SeasonPartItem[] = [
    {
      id: 'op-p1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'East Blue',
      episodeRange: 'Ep 1-61',
      episodes: 61,
      platform: 'Netflix',
      languages: ['Hindi', 'Tamil'],
    },
    {
      id: 'op-p2',
      partNumber: 2,
      name: 'Part 2',
      arcName: 'Egghead',
      episodeRange: 'Ep 1089-1155',
      episodes: 67,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil', 'Telugu'],
    },
  ];

  // Single-season anime with parts (no dub_matrix)
  const singleSeasonAnime = {
    id: 501,
    title: 'One Piece',
    type: 'TV Series',
    languages: 'Hindi, Tamil, Telugu',
    episodes_count: 1155,
    mixed_entries: [
      {
        type: 'TV Season',
        name: 'Season 1',
        episodes: 1155,
        languages: ['Hindi', 'Tamil', 'Telugu'],
        parts: onePieceParts,
      },
    ],
  };

  const breakdown = buildDubProgressBreakdown(singleSeasonAnime);
  assert.equal(breakdown.seasons.length, 1);
  assert.equal(breakdown.seasons[0].parts?.length, 2);
  assert.equal(breakdown.seasons[0].parts?.[1].arcName, 'Egghead');

  const normalized = normalizeDubSeasonBreakdowns(singleSeasonAnime);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].parts?.length, 2);

  // Multi-season anime with dub_matrix where only Season 1 has parts and Season 2 has none
  const multiSeasonWithMatrix = {
    id: 502,
    title: 'Bleach',
    type: 'TV Series',
    languages: 'Hindi, Tamil, Telugu',
    mixed_entries: [
      {
        type: 'TV Season',
        name: 'Season 1',
        episodes: 63,
        parts: [
          {
            id: 'b-p1',
            partNumber: 1,
            name: 'Part 1',
            arcName: 'Soul Society',
            episodeRange: 'Ep 21-63',
            episodes: 43,
            platform: 'JioHotstar',
            languages: ['Hindi', 'Tamil'],
          },
        ],
      },
      {
        type: 'TV Season',
        name: 'Season 2',
        episodes: 26,
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'JioHotstar',
        dubbed_episodes: 63,
        total_episodes: 63,
        availability_status: 'complete',
      },
      {
        season_number: 1,
        language_code: 'ta',
        platform_name: 'JioHotstar',
        dubbed_episodes: 43,
        total_episodes: 63,
        availability_status: 'partial',
      },
      {
        season_number: 2,
        language_code: 'hi',
        platform_name: 'JioHotstar',
        dubbed_episodes: 26,
        total_episodes: 26,
        availability_status: 'complete',
      },
    ],
  };

  const matrixNormalized = normalizeDubSeasonBreakdowns(multiSeasonWithMatrix);
  assert.equal(matrixNormalized.length, 2);
  assert.equal(matrixNormalized[0].parts?.length, 1);
  assert.equal(matrixNormalized[0].parts?.[0].arcName, 'Soul Society');
  assert.equal(matrixNormalized[1].parts, undefined);
});

test('Public Detail Page and Admin Editors wire Season Parts / Story Arcs UI cleanly', () => {
  const detailSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
    'utf-8'
  );
  assert.ok(detailSrc.includes('Dubbed Parts / Story Arcs'));
  assert.ok(detailSrc.includes('data-testid="season-parts-breakdown"'));
  assert.ok(detailSrc.includes('data-testid="season-part-pill-all"'));
  assert.ok(detailSrc.includes('data-testid="season-part-summary-bar"'));
  assert.ok(detailSrc.includes('filterLanguageRowsBySeasonPart'));
  assert.ok(detailSrc.includes('resolvePartLanguageCardMetadata'));

  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/admin/AdminAnimeEditorView.tsx'),
    'utf-8'
  );
  assert.ok(editorSrc.includes('SeasonPartsEditorSection'));
  assert.ok(editorSrc.includes('mixedEntries: normalizedMixed'));
  assert.ok(editorSrc.includes('mixed_entries: normalizedMixed'));

  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/DubInfoModal.tsx'),
    'utf-8'
  );
  assert.ok(modalSrc.includes('SeasonPartsEditorSection'));
  assert.ok(modalSrc.includes('serializeSeasonPartDrafts'));

  const partsEditorSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/admin/SeasonPartsEditorSection.tsx'),
    'utf-8'
  );
  assert.ok(partsEditorSrc.includes('+ Add Part / Arc'));
  assert.equal(/type=["']checkbox["']/.test(partsEditorSrc), false);
});

test('POST and PUT /api/anime persist season parts inside mixed_entries/mixedEntries and invalidate ANIDUB_CACHE', async () => {
  clearFallbackEdgeCache();
  invalidatePublicCatalogMemoryCaches();

  const db = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  const d1 = createSqliteD1(db);
  const { kv, deletedKeys } = createMockKv();
  const { token, publicPem } = createSignedAdminJwt();
  const env = {
    DB: d1,
    ANIDUB_CACHE: kv,
    CLERK_JWT_KEY: publicPem,
    ADMIN_EMAIL: 'admin@anidub.in',
  };

  const initialParts = [
    {
      id: 'part-1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'East Blue',
      episodeRange: 'Ep 1-61',
      episodes: 61,
      platform: 'Netflix',
      languages: ['Hindi', 'Tamil'],
    },
  ];

  // 1. Create anime with parts
  const createReq = new Request('https://anidub.in/api/anime', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'One Piece',
      slug: 'one-piece',
      synopsis: 'Pirate adventure.',
      type: 'TV Series',
      status: 'Airing',
      year: 1999,
      languages: 'Hindi, Tamil, Telugu',
      platform: 'Crunchyroll',
      mixed_entries: [
        {
          type: 'TV Season',
          name: 'Season 1',
          episodes: 1155,
          languages: ['Hindi', 'Tamil', 'Telugu'],
          parts: initialParts,
        },
      ],
    }),
  });
  const createRes = await onRequest({ request: createReq, env });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.headers.get('X-Cache-Invalidated'), 'true');
  const createBody = (await createRes.json()) as any;
  const animeId = createBody.id ?? createBody.animeId;
  assert.ok(animeId);

  // 2. Fetch detail (MISS -> caches in KV), verify parts returned
  clearFallbackEdgeCache();
  const detailRes1 = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${animeId}`),
    env,
  });
  assert.equal(detailRes1.status, 200);
  assert.equal(detailRes1.headers.get('X-Cache'), 'MISS');
  const detailBody1 = (await detailRes1.json()) as any;
  assert.equal(detailBody1.mixed_entries?.[0]?.parts?.length, 1);
  assert.equal(detailBody1.mixed_entries?.[0]?.parts?.[0]?.arcName, 'East Blue');

  // 3. Second fetch hits KV cache
  clearFallbackEdgeCache();
  const detailRes2 = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${animeId}`),
    env,
  });
  assert.equal(detailRes2.headers.get('X-Cache'), 'HIT');

  // 4. Update anime via PUT adding Part 2: Egghead -> invalidates ANIDUB_CACHE
  deletedKeys.length = 0;
  const updatedParts = [
    ...initialParts,
    {
      id: 'part-2',
      partNumber: 2,
      name: 'Part 2',
      arcName: 'Egghead',
      episodeRange: 'Ep 1089-1155',
      episodes: 67,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil', 'Telugu'],
    },
  ];
  const updateReq = new Request(`https://anidub.in/api/anime/${animeId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      title: 'One Piece',
      mixed_entries: [
        {
          type: 'TV Season',
          name: 'Season 1',
          episodes: 1155,
          languages: ['Hindi', 'Tamil', 'Telugu'],
          parts: updatedParts,
        },
      ],
      mixedEntries: [
        {
          type: 'TV Season',
          name: 'Season 1',
          episodes: 1155,
          languages: ['Hindi', 'Tamil', 'Telugu'],
          parts: updatedParts,
        },
      ],
    }),
  });
  const updateRes = await onRequest({ request: updateReq, env });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.headers.get('X-Cache-Invalidated'), 'true');
  assert.ok(deletedKeys.includes(`cache:anime:${animeId}`));
  assert.ok(deletedKeys.includes('cache:anime:one-piece'));

  // 5. Next GET detail is a fresh MISS with both parts persisted
  clearFallbackEdgeCache();
  const detailRes3 = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${animeId}`),
    env,
  });
  assert.equal(detailRes3.status, 200);
  assert.equal(detailRes3.headers.get('X-Cache'), 'MISS');
  const detailBody3 = (await detailRes3.json()) as any;
  assert.equal(detailBody3.mixed_entries?.[0]?.parts?.length, 2);
  assert.equal(detailBody3.mixedEntries?.[0]?.parts?.[1]?.arcName, 'Egghead');
  assert.equal(detailBody3.mixedEntries?.[0]?.parts?.[1]?.episodes, 67);

  db.close();
});
