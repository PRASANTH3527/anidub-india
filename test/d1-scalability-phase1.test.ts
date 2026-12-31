import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  handleAnimeRoutes,
  syncAnimeFacets,
  removeAnimeFacets,
} from '../src/server/routes/animeRoutes';
import { createChatReliabilityRouteHandler } from '../functions/api/community/chatReliabilityRoutes';
import { createDmAndNotificationRouteHandler } from '../functions/api/social/dmAndNotificationRoutes';
import { createCommunityPhase1RouteHandler } from '../src/server/routes/communityPhase1Routes';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  createJsonResponder,
} from '../src/server/routes/shared';
import type { VerifiedClerkSession } from '../src/utils/auth';

function createInstrumentedSqliteD1(): {
  d1: D1DatabaseLike;
  sqlite: DatabaseSync;
  executedSql: string[];
  clearSqlLog: () => void;
} {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    try {
      sqlite.exec(sql);
    } catch {
      // If a migration contains statements that assume optional columns, execute statement by statement
      for (const stmt of sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)) {
        try {
          sqlite.exec(stmt);
        } catch {
          // ignore duplicate column/table in test bootstrap
        }
      }
    }
  }

  const executedSql: string[] = [];

  const d1: D1DatabaseLike = {
    prepare(sql: string): D1PreparedStatementLike {
      let boundValues: unknown[] = [];
      const stmt: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          boundValues = values.map((v) => (v === undefined ? null : v));
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          executedSql.push(sql.trim());
          const prepared = sqlite.prepare(sql);
          const row = prepared.get(...(boundValues as any[])) as T | undefined;
          return row ?? null;
        },
        async all<T = Record<string, unknown>>() {
          executedSql.push(sql.trim());
          const prepared = sqlite.prepare(sql);
          const rows = prepared.all(...(boundValues as any[])) as T[];
          return { results: rows };
        },
        async run() {
          executedSql.push(sql.trim());
          const prepared = sqlite.prepare(sql);
          const info = prepared.run(...(boundValues as any[]));
          return {
            success: true,
            meta: {
              last_row_id: Number(info.lastInsertRowid || 0),
              changes: Number(info.changes || 0),
            },
          };
        },
      };
      return stmt;
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const out = [];
      for (const s of statements) {
        out.push(await s.run());
      }
      return out;
    },
  };

  return {
    d1,
    sqlite,
    executedSql,
    clearSqlLog: () => {
      executedSql.length = 0;
    },
  };
}

function makeMockViewerSession(): VerifiedClerkSession {
  return {
    authenticated: true,
    isAuthenticated: true,
    userId: 'user_viewer',
    sessionId: 'sess_viewer_1',
    email: 'viewer@anidub.in',
    isAdmin: false,
    claims: {},
  };
}

function makeRouteContext(
  urlStr: string,
  method: string,
  db: D1DatabaseLike,
  body?: unknown,
  headers?: Record<string, string>
): RouteContext {
  const fullUrl = urlStr.startsWith('http') ? urlStr : `https://anidub.in${urlStr}`;
  const request = new Request(fullUrl, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const url = new URL(request.url);
  const env: CloudflareEnv = { DB: db };
  return {
    request,
    env,
    url,
    path: url.pathname,
    method: request.method,
    jsonResponse: createJsonResponder(request, env),
  };
}

test('1. Paginated catalog requests do NOT execute global summary/language scan queries unless include_summary=1 or /api/anime/summary', async () => {
  const { d1, sqlite, executedSql, clearSqlLog } = createInstrumentedSqliteD1();

  sqlite.exec(`
    INSERT INTO anime (id, title, slug, cover_image, banner_image, year, rating, popularity, languages, platform, is_published, status, airing_status)
    VALUES
      (101, 'Solo Leveling', 'solo-leveling', 'https://example.com/sl.jpg', 'https://example.com/sl-b.jpg', 2024, 9.2, 500, 'Tamil, Hindi, Telugu', 'Crunchyroll', 1, 'Ongoing', 'Ongoing'),
      (102, 'Demon Slayer', 'demon-slayer', 'https://example.com/ds.jpg', 'https://example.com/ds-b.jpg', 2023, 9.0, 480, 'Tamil, Hindi', 'Netflix', 1, 'Completed', 'Completed'),
      (103, 'Jujutsu Kaisen', 'jujutsu-kaisen', 'https://example.com/jjk.jpg', 'https://example.com/jjk-b.jpg', 2023, 8.9, 450, 'Hindi, Telugu', 'Crunchyroll', 1, 'Ongoing', 'Ongoing');
  `);

  clearSqlLog();

  // Normal paginated catalog request without include_summary
  const pageCtx = makeRouteContext('/api/anime?page=1&limit=2', 'GET', d1);
  const pageRes = await handleAnimeRoutes(pageCtx);
  assert.ok(pageRes);
  assert.equal(pageRes.status, 200);
  const pageBody = (await pageRes.json()) as Record<string, any>;

  assert.equal(Array.isArray(pageBody.data), true);
  assert.equal(pageBody.data.length, 2);
  assert.equal(pageBody.pagination.total, 3);
  assert.equal(pageBody.meta.totalItems, 3);
  assert.equal(pageBody.summary, undefined, 'Paginated catalog request should omit summary by default');

  // Verify zero global summary aggregate or full language table scan ran
  const ranGlobalSummaryAgg = executedSql.some((s) => s.includes('airingCount') || s.includes('totalVotes'));
  const ranFullLanguageScan = executedSql.some((s) => s.startsWith('SELECT languages FROM anime WHERE'));
  assert.equal(ranGlobalSummaryAgg, false, 'Must not run global aggregate query on standard paginated catalog load');
  assert.equal(ranFullLanguageScan, false, 'Must not scan all languages on standard paginated catalog load');
  const dataQueries = executedSql.filter((s) => !s.toUpperCase().startsWith('PRAGMA'));
  assert.equal(dataQueries.length <= 3, true, 'Paginated catalog load should execute at most 3 data queries (optional pre-fetched dub matrix IDs + COUNT + paged SELECT)');
  assert.equal(
    dataQueries.some((s) => /SELECT\s+COUNT\(\*\)/i.test(s) && /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+anime_dub_matrix/i.test(s)),
    false,
    'COUNT(*) query must not run correlated per-row EXISTS subquery against anime_dub_matrix'
  );

  // Now request with ?include_summary=1
  clearSqlLog();
  const withSummaryCtx = makeRouteContext('/api/anime?page=1&limit=2&include_summary=1', 'GET', d1);
  const withSummaryRes = await handleAnimeRoutes(withSummaryCtx);
  assert.ok(withSummaryRes);
  const withSummaryBody = (await withSummaryRes.json()) as Record<string, any>;
  assert.ok(withSummaryBody.summary, 'include_summary=1 should include catalog summary');
  assert.equal(withSummaryBody.summary.totalAnime, 3);
  assert.equal(withSummaryBody.summary.airingCount, 2);
  assert.equal(withSummaryBody.summary.totalLanguages >= 3, true);

  // Dedicated lightweight GET /api/anime/summary endpoint
  clearSqlLog();
  const summaryEndpointCtx = makeRouteContext('/api/anime/summary', 'GET', d1);
  const summaryEndpointRes = await handleAnimeRoutes(summaryEndpointCtx);
  assert.ok(summaryEndpointRes);
  assert.equal(summaryEndpointRes.status, 200);
  const summaryEndpointBody = (await summaryEndpointRes.json()) as Record<string, any>;
  assert.equal(summaryEndpointBody.success, true);
  assert.equal(summaryEndpointBody.summary.totalAnime, 3);
  assert.equal(summaryEndpointBody.summary.airingCount, 2);
});

test('2. DM Inbox list executes a single batched hydration query (no N+1 per-conversation SQL loop)', async () => {
  const { d1, sqlite, executedSql, clearSqlLog } = createInstrumentedSqliteD1();

  // Seed viewer + 6 distinct conversation partners and 6 conversations with unread messages
  sqlite.exec(`
    INSERT INTO user_profiles (clerk_user_id, handle, display_name, xp)
    VALUES ('user_viewer', 'viewer_shinobi', 'Viewer Shinobi', 400);
  `);

  for (let i = 1; i <= 6; i++) {
    const partnerId = `user_partner_${i}`;
    const convId = `dm_conv_${i}`;
    sqlite
      .prepare(
        `INSERT INTO user_profiles (clerk_user_id, handle, display_name, xp)
         VALUES (?, ?, ?, ?)`
      )
      .run(partnerId, `partner_${i}`, `Partner ${i}`, 100 * i);

    sqlite
      .prepare(
        `INSERT INTO dm_conversations (
           id, participant_a, participant_b, initiated_by, request_status,
           last_message_id, last_message_preview, last_message_at, created_at
         ) VALUES (?, ?, ?, ?, 'ACCEPTED', ?, ?, datetime('now'), datetime('now'))`
      )
      .run(convId, partnerId, 'user_viewer', partnerId, i * 10, `Hello from partner ${i}`);

    sqlite
      .prepare(
        `INSERT INTO dm_participant_state (conversation_id, user_id, last_read_message_id)
         VALUES (?, 'user_viewer', 0), (?, ?, 0)`
      )
      .run(convId, convId, partnerId);

    // Insert i unread messages from partnerId in each conversation
    for (let m = 1; m <= i; m++) {
      sqlite
        .prepare(
          `INSERT INTO dm_messages (conversation_id, sender_id, content, created_at)
           VALUES (?, ?, ?, datetime('now'))`
        )
        .run(convId, partnerId, `Message #${m} from partner ${i}`);
    }
  }

  const dmHandler = createDmAndNotificationRouteHandler({
    getAuth: async (): Promise<VerifiedClerkSession> => makeMockViewerSession(),
  });

  clearSqlLog();
  const ctx = makeRouteContext('/api/social/dm/conversations?bucket=inbox', 'GET', d1);
  const res = await dmHandler(ctx);
  assert.ok(res);
  assert.equal(res.status, 200);
  const data = (await res.json()) as Record<string, any>;

  assert.equal(data.ok, true);
  assert.equal(data.conversations.length, 6);
  // Total unread across 6 conversations: 1 + 2 + 3 + 4 + 5 + 6 = 21
  assert.equal(data.totalUnreadCount, 21);

  // Verify no N+1 query storm:
  // 1) user_blocks check
  // 2) dm_conversations list
  // 3) 1 single batched hydration query (GROUP BY c.id)
  assert.equal(
    executedSql.length,
    3,
    `Expected exactly 3 SQL queries for DM inbox with 6 conversations, but got ${executedSql.length}: ${JSON.stringify(executedSql)}`
  );
});

test('3. Runtime chat, DM, and community reads execute ZERO DDL or PRAGMA statements on migrated DBs', async () => {
  const { d1, executedSql, clearSqlLog } = createInstrumentedSqliteD1();

  const chatHandler = createChatReliabilityRouteHandler({
    getAuth: async (): Promise<VerifiedClerkSession> => makeMockViewerSession(),
  });
  const dmHandler = createDmAndNotificationRouteHandler({
    getAuth: async (): Promise<VerifiedClerkSession> => makeMockViewerSession(),
  });
  const phase1Handler = createCommunityPhase1RouteHandler({
    getAuth: async (): Promise<VerifiedClerkSession> => makeMockViewerSession(),
  });

  clearSqlLog();

  // 1. Read chat room messages
  const chatRes = await chatHandler(
    makeRouteContext('/api/community/chat/Global?limit=20', 'GET', d1)
  );
  assert.ok(chatRes);
  assert.equal(chatRes.status, 200);

  // 2. Read DM conversations
  const dmRes = await dmHandler(
    makeRouteContext('/api/social/dm/conversations?bucket=inbox', 'GET', d1)
  );
  assert.ok(dmRes);
  assert.equal(dmRes.status, 200);

  // 3. Read community posts feed
  const feedRes = await phase1Handler(
    makeRouteContext('/api/community/posts?tab=for-you&limit=10', 'GET', d1)
  );
  assert.ok(feedRes);
  assert.equal(feedRes.status, 200);

  const ddlOrPragmaQueries = executedSql.filter((sql) => {
    const upper = sql.toUpperCase();
    return (
      upper.includes('CREATE TABLE') ||
      upper.includes('CREATE INDEX') ||
      upper.includes('ALTER TABLE') ||
      upper.includes('PRAGMA ')
    );
  });

  assert.deepEqual(
    ddlOrPragmaQueries,
    [],
    `Expected zero runtime DDL or PRAGMA statements on migrated DB reads, found: ${JSON.stringify(ddlOrPragmaQueries)}`
  );
});

test('4. Normalized facet tables (anime_languages, anime_platforms) sync on create/update/delete and composite indexes eliminate temp B-tree sorting', async () => {
  const { d1, sqlite } = createInstrumentedSqliteD1();

  await syncAnimeFacets(d1, 501, 'Tamil, Hindi, Malayalam', 'Crunchyroll, Netflix');

  const langs = sqlite
    .prepare('SELECT language FROM anime_languages WHERE anime_id = ? ORDER BY language ASC')
    .all(501) as Array<{ language: string }>;
  assert.deepEqual(
    langs.map((r) => r.language),
    ['hindi', 'malayalam', 'tamil']
  );

  const platforms = sqlite
    .prepare('SELECT platform FROM anime_platforms WHERE anime_id = ? ORDER BY platform ASC')
    .all(501) as Array<{ platform: string }>;
  assert.deepEqual(
    platforms.map((r) => r.platform),
    ['crunchyroll', 'netflix']
  );

  // Verify composite index usage on published catalog query
  const planRows = sqlite
    .prepare(
      `EXPLAIN QUERY PLAN
       SELECT id, title, slug FROM anime
       WHERE is_published = 1 AND (status IS NULL OR status != 'pending')
       ORDER BY popularity DESC, id DESC
       LIMIT 12 OFFSET 0`
    )
    .all() as Array<{ detail?: string }>;

  const planDetails = planRows.map((r) => String(r.detail || '')).join(' | ');
  assert.equal(
    planDetails.includes('idx_anime_pub_popularity_id'),
    true,
    `Expected SQLite query planner to use idx_anime_pub_popularity_id, got: ${planDetails}`
  );
  assert.equal(
    planDetails.includes('USE TEMP B-TREE'),
    false,
    `Expected no temp B-tree sort when using idx_anime_pub_popularity_id, got: ${planDetails}`
  );

  await removeAnimeFacets(d1, 501);
  const remainingLangs = sqlite
    .prepare('SELECT COUNT(*) as cnt FROM anime_languages WHERE anime_id = ?')
    .get(501) as { cnt: number };
  assert.equal(remainingLangs.cnt, 0);
});
