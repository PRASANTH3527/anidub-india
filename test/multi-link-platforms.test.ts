import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import {
  buildStreamingPartnersPayload,
  normalizeStreamingPartnerUrlKey,
  parseCsvPlatformsField,
  resolveAnimeStreamingPartners,
} from '../src/utils/dataNormalization.ts';
import { resolveAllPlatformWatchEntries } from '../src/utils/ottHub.ts';

function createSignedClerkJwt(sub: string, extraClaims: Record<string, unknown> = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      sid: `sess_${sub}`,
      azp: 'https://anidub.in',
      exp: nowSec + 300,
      iat: nowSec - 10,
      nbf: nowSec - 10,
      ...extraClaims,
    })
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(unsigned), privateKey)
    .toString('base64url');
  return { token: `${unsigned}.${signature}`, publicPem: publicKey };
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bound = args;
          return this;
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          return (stmt.get(...(bound as Array<string | number | null>)) as Record<string, unknown>) || null;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          return {
            results:
              (stmt.all(...(bound as Array<string | number | null>)) as Array<Record<string, unknown>>) || [],
          };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...(bound as Array<string | number | null>));
          return {
            meta: {
              changes: Number(info.changes ?? 0),
              last_row_id: Number(info.lastInsertRowid ?? 0),
            },
          };
        },
      };
    },
  };
}

test('normalizeStreamingPartnerUrlKey distinguishes YouTube playlists and normalizes host/trailing slash', () => {
  const plTamil = normalizeStreamingPartnerUrlKey(
    'https://www.youtube.com/playlist?list=PLwLSw1_eDZl0TAMIL'
  );
  const plTelugu = normalizeStreamingPartnerUrlKey(
    'https://www.youtube.com/playlist?list=PLwLSw1_eDZl0TELUGU'
  );
  assert.notEqual(plTamil, plTelugu);

  const upperHost = normalizeStreamingPartnerUrlKey(
    'HTTPS://WWW.YOUTUBE.COM/playlist/?list=PLwLSw1_eDZl0TAMIL'
  );
  assert.equal(upperHost, plTamil);

  assert.equal(normalizeStreamingPartnerUrlKey(''), '');
  assert.equal(normalizeStreamingPartnerUrlKey('   '), '');
});

test('resolveAnimeStreamingPartners preserves multiple YouTube (Muse India) entries with different URLs & labels and only dedupes exact (name + url) duplicates', () => {
  const rawPartners = [
    {
      name: 'YouTube (Muse India)',
      url: 'https://www.youtube.com/playlist?list=PL_TAMIL_S1',
      label: 'S1 Tamil Playlist',
      languages: ['Tamil'],
    },
    {
      name: 'YouTube (Muse India)',
      url: 'https://www.youtube.com/playlist?list=PL_TELUGU_S1',
      label: 'S1 Telugu Playlist',
      languages: ['Telugu'],
    },
    // Exact duplicate (same platform name + same normalized URL + same label + same languages) should collapse
    {
      name: 'YouTube (Muse India)',
      url: 'https://WWW.YOUTUBE.COM/playlist/?list=PL_TAMIL_S1',
      label: 'S1 Tamil Playlist',
      languages: ['Tamil'],
    },
    {
      name: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/G9VHN9PPW/dandadan',
      languages: ['Tamil', 'Hindi', 'Telugu'],
    },
  ];

  const resolved = resolveAnimeStreamingPartners({
    platforms_data: rawPartners,
    platform: 'YouTube (Muse India)|Crunchyroll',
    languages: 'Tamil, Telugu, Hindi',
  });

  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].name, 'YouTube (Muse India)');
  assert.equal(resolved[0].url, 'https://www.youtube.com/playlist?list=PL_TAMIL_S1');
  assert.equal(resolved[0].label, 'S1 Tamil Playlist');
  assert.deepEqual(resolved[0].languages, ['Tamil']);

  assert.equal(resolved[1].name, 'YouTube (Muse India)');
  assert.equal(resolved[1].url, 'https://www.youtube.com/playlist?list=PL_TELUGU_S1');
  assert.equal(resolved[1].label, 'S1 Telugu Playlist');
  assert.deepEqual(resolved[1].languages, ['Telugu']);

  assert.equal(resolved[2].name, 'Crunchyroll');
  assert.equal(resolved[2].url, 'https://www.crunchyroll.com/series/G9VHN9PPW/dandadan');
});

test('resolveAnimeStreamingPartners preserves same-platform entries with empty URLs when labels or languages differ', () => {
  const resolved = resolveAnimeStreamingPartners({
    streaming_partners: [
      { name: 'YouTube (Ani-One)', url: '', label: 'Season 1', languages: ['Tamil'] },
      { name: 'YouTube (Ani-One)', url: '', label: 'Season 2', languages: ['Hindi'] },
    ],
  });

  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].label, 'Season 1');
  assert.equal(resolved[1].label, 'Season 2');
});

test('buildStreamingPartnersPayload and parseCsvPlatformsField preserve multiple entries for the same platform name', () => {
  const { serializedPartners: payload } = buildStreamingPartnersPayload(
    [
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/playlist?list=PL_A',
        label: 'Tamil Dub',
        languages: ['Tamil'],
      },
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/playlist?list=PL_B',
        label: 'Hindi Dub',
        languages: ['Hindi'],
      },
      // Exact duplicate should collapse
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/playlist?list=PL_A',
        label: 'Tamil Dub',
        languages: ['Tamil'],
      },
    ],
    ['Tamil', 'Hindi']
  );

  assert.equal(payload.length, 2);
  assert.equal(payload[0].url, 'https://www.youtube.com/playlist?list=PL_A');
  assert.equal(payload[0].label, 'Tamil Dub');
  assert.deepEqual(payload[0].languages, ['Tamil']);
  assert.equal(payload[1].url, 'https://www.youtube.com/playlist?list=PL_B');
  assert.equal(payload[1].label, 'Hindi Dub');
  assert.deepEqual(payload[1].languages, ['Hindi']);

  const csvParsed = parseCsvPlatformsField(
    'YouTube (Muse India)::https://www.youtube.com/playlist?list=PL_1|YouTube (Muse India)::https://www.youtube.com/playlist?list=PL_2'
  );
  assert.equal(csvParsed.partners.length, 2);
  assert.equal(csvParsed.partners[0].url, 'https://www.youtube.com/playlist?list=PL_1');
  assert.equal(csvParsed.partners[1].url, 'https://www.youtube.com/playlist?list=PL_2');
});

test('resolveAllPlatformWatchEntries renders every saved link for multi-link platforms while keeping single-entry and TV broadcast records backward-compatible', () => {
  const multiLinkAnime = {
    title: 'Dan Da Dan',
    platform: 'YouTube (Muse India)|Crunchyroll',
    platforms_data: [
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/playlist?list=PL_TAMIL',
        label: 'Tamil Playlist',
        languages: ['Tamil'],
      },
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/playlist?list=PL_TELUGU',
        label: 'Telugu Playlist',
        languages: ['Telugu'],
      },
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G9VHN9PPW/dandadan',
        languages: ['Tamil', 'Hindi', 'Telugu'],
      },
    ],
  };

  const entries = resolveAllPlatformWatchEntries(multiLinkAnime, [
    'YouTube (Muse India)',
    'Crunchyroll',
  ]);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].name, 'Muse India');
  assert.equal(entries[0].directUrl, 'https://www.youtube.com/playlist?list=PL_TAMIL');
  assert.equal(entries[0].label, 'Tamil Playlist');
  assert.deepEqual(entries[0].languages, ['Tamil']);

  assert.equal(entries[1].name, 'Muse India');
  assert.equal(entries[1].directUrl, 'https://www.youtube.com/playlist?list=PL_TELUGU');
  assert.equal(entries[1].label, 'Telugu Playlist');
  assert.deepEqual(entries[1].languages, ['Telugu']);

  assert.notEqual(entries[0].key, entries[1].key);
  assert.equal(entries[2].name, 'Crunchyroll');
  assert.equal(entries[2].isTvBroadcast, false);

  // Legacy single-entry + TV broadcast backward compatibility
  const legacyEntries = resolveAllPlatformWatchEntries(
    {
      title: 'Shinchan',
      platform: 'Cartoon Network|Netflix',
      watch_url: 'https://www.netflix.com/title/80123456',
    },
    ['Cartoon Network', 'Netflix']
  );
  assert.equal(legacyEntries.length, 2);
  assert.equal(legacyEntries[0].isTvBroadcast, true);
  assert.equal(legacyEntries[1].name, 'Netflix');
  assert.equal(legacyEntries[1].directUrl, 'https://www.netflix.com/title/80123456');
});

test('POST, PUT, and GET /api/anime persist multiple links for the same platform name across platforms_data and streaming_partners in D1', async () => {
  const { token, publicPem } = createSignedClerkJwt('admin_multilink_1', {
    email: 'admin@anidub.in',
    email_verified: true,
  });

  const sqlite = new DatabaseSync(':memory:');
  const schemaSql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0001_initial_schema.sql'),
    'utf8'
  );
  sqlite.exec(schemaSql);

  const env = {
    ADMIN_EMAIL: 'admin@anidub.in',
    CLERK_JWT_KEY: publicPem,
    DB: createSqliteD1Adapter(sqlite),
  };

  // 1. POST /api/anime with two YouTube (Muse India) playlist links + Crunchyroll
  const createRes = await onRequest({
    request: new Request('https://anidub.in/api/anime', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Dan Da Dan Multi-Playlist Test',
        synopsis: 'Two students investigate occult and alien phenomena.',
        status: 'Ongoing',
        year: 2024,
        episodes_count: 12,
        streaming_partners: [
          {
            name: 'YouTube (Muse India)',
            url: 'https://www.youtube.com/playlist?list=PL_MUSE_TAMIL',
            label: 'S1 Tamil Playlist',
            languages: ['Tamil'],
          },
          {
            name: 'YouTube (Muse India)',
            url: 'https://www.youtube.com/playlist?list=PL_MUSE_TELUGU',
            label: 'S1 Telugu Playlist',
            languages: ['Telugu'],
          },
          {
            name: 'Crunchyroll',
            url: 'https://www.crunchyroll.com/series/G9VHN9PPW/dandadan',
            languages: ['Hindi', 'Tamil', 'Telugu'],
          },
        ],
      }),
    }),
    env,
  });

  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as Record<string, any>;
  assert.equal(created.platforms_data.length, 3);
  assert.equal(created.streaming_partners.length, 3);

  // Verify both D1 columns (platforms_data and streaming_partners) stay in sync
  const rawDbRow = sqlite
    .prepare('SELECT platforms_data, streaming_partners FROM anime WHERE id = ?')
    .get(created.id) as { platforms_data: string; streaming_partners: string };
  const dbPlatformsData = JSON.parse(rawDbRow.platforms_data);
  const dbStreamingPartners = JSON.parse(rawDbRow.streaming_partners);
  assert.equal(dbPlatformsData.length, 3);
  assert.equal(dbStreamingPartners.length, 3);
  assert.deepEqual(dbStreamingPartners, dbPlatformsData);

  // 2. GET /api/anime/:id returns all 3 entries intact on reload
  const getRes = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${created.id}`),
    env,
  });
  assert.equal(getRes.status, 200);
  const fetched = (await getRes.json()) as Record<string, any>;
  assert.equal(fetched.streaming_partners.length, 3);
  assert.equal(fetched.streaming_partners[0].name, 'YouTube (Muse India)');
  assert.equal(fetched.streaming_partners[0].label, 'S1 Tamil Playlist');
  assert.equal(
    fetched.streaming_partners[0].url,
    'https://www.youtube.com/playlist?list=PL_MUSE_TAMIL'
  );
  assert.equal(fetched.streaming_partners[1].name, 'YouTube (Muse India)');
  assert.equal(fetched.streaming_partners[1].label, 'S1 Telugu Playlist');
  assert.equal(
    fetched.streaming_partners[1].url,
    'https://www.youtube.com/playlist?list=PL_MUSE_TELUGU'
  );

  // 3. PUT /api/anime/:id adding a 3rd YouTube (Muse India) link preserves all 4 links and syncs both columns
  const putRes = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${created.id}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Dan Da Dan Multi-Playlist Test',
        streaming_partners: [
          {
            name: 'YouTube (Muse India)',
            url: 'https://www.youtube.com/playlist?list=PL_MUSE_TAMIL',
            label: 'S1 Tamil Playlist',
            languages: ['Tamil'],
          },
          {
            name: 'YouTube (Muse India)',
            url: 'https://www.youtube.com/playlist?list=PL_MUSE_TELUGU',
            label: 'S1 Telugu Playlist',
            languages: ['Telugu'],
          },
          {
            name: 'YouTube (Muse India)',
            url: 'https://www.youtube.com/playlist?list=PL_MUSE_HINDI',
            label: 'S1 Hindi Playlist',
            languages: ['Hindi'],
          },
          {
            name: 'Crunchyroll',
            url: 'https://www.crunchyroll.com/series/G9VHN9PPW/dandadan',
            languages: ['Hindi', 'Tamil', 'Telugu'],
          },
        ],
      }),
    }),
    env,
  });

  assert.equal(putRes.status, 200);
  const updated = (await putRes.json()) as Record<string, any>;
  assert.equal(updated.platforms_data.length, 4);
  assert.equal(updated.streaming_partners.length, 4);

  const afterPutRow = sqlite
    .prepare('SELECT platforms_data, streaming_partners FROM anime WHERE id = ?')
    .get(created.id) as { platforms_data: string; streaming_partners: string };
  assert.equal(JSON.parse(afterPutRow.platforms_data).length, 4);
  assert.equal(JSON.parse(afterPutRow.streaming_partners).length, 4);

  // 4. Reload via GET /api/anime/:id confirms all 4 links survive reload
  const reloadRes = await onRequest({
    request: new Request(`https://anidub.in/api/anime/${created.id}`),
    env,
  });
  assert.equal(reloadRes.status, 200);
  const reloaded = (await reloadRes.json()) as Record<string, any>;
  assert.equal(reloaded.streaming_partners.length, 4);
  assert.deepEqual(
    reloaded.streaming_partners.map((p: Record<string, unknown>) => p.label || p.name),
    ['S1 Tamil Playlist', 'S1 Telugu Playlist', 'S1 Hindi Playlist', 'Crunchyroll']
  );

  sqlite.close();
});
