import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createCommunityPhase1RouteHandler,
  handleCommunityPhase1Routes,
} from '../src/server/routes/communityPhase1Routes';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  createJsonResponder,
} from '../src/server/routes/shared';
import type { VerifiedClerkSession } from '../src/utils/auth';

interface InstrumentedD1 extends D1DatabaseLike {
  sqlite: DatabaseSync;
  batchCallCount: number;
  lastBatchLength: number;
}

function createSqliteD1(): InstrumentedD1 {
  const sqlite = new DatabaseSync(':memory:');

  // Seed existing anime / watchlist / watch_progress / dub_reviews tables for Library & Profile hydration tests
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY,
      title TEXT,
      slug TEXT,
      releaseYear INTEGER,
      languages TEXT,
      streamPlatform TEXT,
      poster TEXT,
      cover_image TEXT
    );
    CREATE TABLE watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      anime_id INTEGER NOT NULL
    );
    CREATE TABLE watch_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      anime_id INTEGER NOT NULL,
      season INTEGER DEFAULT 1,
      episode INTEGER DEFAULT 0,
      total_episodes INTEGER DEFAULT 12,
      completed INTEGER DEFAULT 0,
      updated_at TEXT
    );
    CREATE TABLE dub_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      language TEXT,
      rating REAL,
      comment TEXT,
      status TEXT DEFAULT 'published',
      created_at TEXT
    );
    INSERT INTO anime (id, title, slug, releaseYear, languages, streamPlatform, poster, cover_image)
    VALUES
      (1, 'Solo Leveling', 'solo-leveling', 2024, 'Tamil, Hindi, Telugu', 'Crunchyroll', '', ''),
      (2, 'Demon Slayer', 'demon-slayer', 2019, 'Tamil, Hindi, Telugu', 'Crunchyroll', '', '');
  `);

  const d1: InstrumentedD1 = {
    sqlite,
    batchCallCount: 0,
    lastBatchLength: 0,
    prepare(sql: string): D1PreparedStatementLike {
      let boundValues: unknown[] = [];
      const stmtWrapper: D1PreparedStatementLike & { __sql?: string; __vals?: unknown[] } = {
        __sql: sql,
        __vals: boundValues,
        bind(...values: unknown[]) {
          boundValues = values.map((v) => (v === undefined ? null : v));
          stmtWrapper.__vals = boundValues;
          return stmtWrapper;
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...(boundValues as any[]));
          return (row as T) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const stmt = sqlite.prepare(sql);
          const rows = stmt.all(...(boundValues as any[]));
          return { results: rows as T[], success: true };
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...(boundValues as any[]));
          return {
            success: true,
            meta: {
              changes: Number(info.changes || 0),
              last_row_id: Number(info.lastInsertRowid || 0),
            },
          };
        },
      };
      return stmtWrapper;
    },
    async batch(statements: D1PreparedStatementLike[]) {
      d1.batchCallCount += 1;
      d1.lastBatchLength = statements.length;
      sqlite.exec('BEGIN IMMEDIATE');
      const results: unknown[] = [];
      try {
        for (const s of statements) {
          results.push(await s.run());
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
      return results;
    },
  };

  return d1;
}

function makeSession(overrides: Partial<VerifiedClerkSession> = {}): VerifiedClerkSession {
  return {
    userId: 'user_alpha_001',
    sessionId: 'sess_001',
    email: 'alpha@anidub.in',
    username: 'alpha_fan',
    isAdmin: false,
    authenticated: true,
    isAuthenticated: true,
    claims: { sub: 'user_alpha_001' },
    clerkUser: {
      id: 'user_alpha_001',
      username: 'alpha_fan',
      firstName: 'Alpha',
      lastName: 'Otaku',
      imageUrl: 'https://anidub.in/avatar.png',
    },
    ...overrides,
  };
}

function makeGuestSession(): VerifiedClerkSession {
  return {
    userId: null,
    sessionId: null,
    email: null,
    isAdmin: false,
    authenticated: false,
    isAuthenticated: false,
    claims: null,
    error: 'Missing Clerk session token',
  };
}

async function dispatch(
  handler: ReturnType<typeof createCommunityPhase1RouteHandler>,
  db: D1DatabaseLike,
  method: string,
  routePath: string,
  body?: unknown
) {
  const fullUrl = `https://anidub.in${routePath}`;
  const request = new Request(fullUrl, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const env: CloudflareEnv = { DB: db };
  const url = new URL(fullUrl);
  const res = await handler({
    request,
    env,
    url,
    path: url.pathname,
    method,
    jsonResponse: createJsonResponder(request, env),
  });
  assert.ok(res, `Expected route handler to handle ${method} ${routePath}`);
  const data = await res.json();
  return { status: res.status, data };
}

test('Migration 0012 SQL is strictly additive (no DROP TABLE) and executes cleanly in SQLite', () => {
  const migrationPath = path.resolve(process.cwd(), 'migrations/0012_community_hub_phase1.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.ok(!/DROP\s+TABLE/i.test(sql), 'Migration must never contain DROP TABLE');
  assert.ok(/CREATE TABLE IF NOT EXISTS user_profiles/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS user_follows/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS community_posts/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS community_post_votes/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS community_comments/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS dub_requests/i.test(sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS dub_request_votes/i.test(sql));
  assert.ok(/idx_user_profiles_handle_lower/i.test(sql));

  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(sql);
  const tables = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .all() as Array<{ name: string }>;
  const names = new Set(tables.map((t) => t.name));
  for (const expected of [
    'user_profiles',
    'user_follows',
    'community_posts',
    'community_post_votes',
    'community_comments',
    'dub_requests',
    'dub_request_votes',
  ]) {
    assert.ok(names.has(expected), `Missing table ${expected}`);
  }
});

test('Clerk Auth enforcement: all protected write endpoints return 401 when unauthenticated', async () => {
  const db = createSqliteD1();
  const protectedCalls: Array<[string, string, unknown?]> = [
    ['GET', '/api/profiles/me'],
    ['PUT', '/api/profiles/me', { handle: 'test_user' }],
    ['POST', '/api/profiles/alpha_fan/follow'],
    ['POST', '/api/community/posts', { post_type: 'hot_take', content: 'Great Tamil dub!' }],
    ['POST', '/api/community/posts/post_1/vote'],
    ['POST', '/api/community/posts/post_1/comments', { content: 'Nice!' }],
    ['PATCH', '/api/community/comments/cmt_1/best-pick'],
    ['PATCH', '/api/admin/community/posts/post_1/intel-status', { intel_status: 'OFFICIAL_VERIFIED' }],
    ['POST', '/api/community/dub-requests', { anime_title: 'One Piece', target_language: 'Tamil' }],
    ['POST', '/api/community/dub-requests/req_1/upvote'],
  ];

  for (const [method, routePath, body] of protectedCalls) {
    const res = await dispatch(handleCommunityPhase1Routes, db, method, routePath, body);
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${routePath}`);
  }
});

test('Profiles API: auto-provisions /me with Library stats, rejects duplicate @handle with 409, and enforces follow rules', async () => {
  const db = createSqliteD1();
  // Seed watchlist + watch_progress for user_alpha_001
  db.sqlite.exec(`
    INSERT INTO watchlist (user_id, anime_id) VALUES ('user_alpha_001', 1), ('user_alpha_001', 2);
    INSERT INTO watch_progress (user_id, anime_id, season, episode, total_episodes, completed)
    VALUES ('user_alpha_001', 1, 1, 12, 12, 1), ('user_alpha_001', 2, 1, 14, 26, 0);
    INSERT INTO dub_reviews (anime_id, user_id, language, rating, comment, status, created_at)
    VALUES (1, 'user_alpha_001', 'Tamil', 9.5, 'Awesome Tamil voice cast!', 'published', '2026-01-01T00:00:00Z');
  `);

  let activeSession: VerifiedClerkSession = makeSession();
  const handler = createCommunityPhase1RouteHandler({
    getAuth: async () => activeSession,
    getAdminAuth: async () => activeSession,
  });

  // 1. Auto-provision user_alpha_001 via GET /api/profiles/me
  const me1 = await dispatch(handler, db, 'GET', '/api/profiles/me');
  assert.equal(me1.status, 200);
  assert.equal(me1.data.profile.handle, 'alpha_fan');
  assert.equal(me1.data.libraryStats.dubsWatched, 2);
  assert.equal(me1.data.libraryStats.episodesTracked, 26);
  assert.equal(me1.data.profile.favoriteDubs.length, 2);

  // 2. Check handle availability & validation
  const badHandle = await dispatch(handler, db, 'GET', '/api/profiles/check-handle?handle=a!');
  assert.equal(badHandle.status, 200);
  assert.equal(badHandle.data.valid, false);
  assert.equal(badHandle.data.available, false);

  const freeHandle = await dispatch(handler, db, 'GET', '/api/profiles/check-handle?handle=prasanth_99');
  assert.equal(freeHandle.status, 200);
  assert.equal(freeHandle.data.valid, true);
  assert.equal(freeHandle.data.available, true);

  // 3. Provision second user (user_beta_002) and attempt to claim user_alpha_001's handle (case-insensitive 409)
  activeSession = makeSession({
    userId: 'user_beta_002',
    email: 'beta@anidub.in',
    username: 'beta_fan',
    clerkUser: { id: 'user_beta_002', username: 'beta_fan', firstName: 'Beta' },
  });
  const me2 = await dispatch(handler, db, 'GET', '/api/profiles/me');
  assert.equal(me2.status, 200);
  assert.equal(me2.data.profile.handle, 'beta_fan');

  const checkTaken = await dispatch(handler, db, 'GET', '/api/profiles/check-handle?handle=ALPHA_FAN');
  assert.equal(checkTaken.data.available, false);

  const dupUpdate = await dispatch(handler, db, 'PUT', '/api/profiles/me', {
    handle: 'ALPHA_FAN',
    bio: 'Trying to steal handle',
  });
  assert.equal(dupUpdate.status, 409);

  // Valid update for beta
  const validUpdate = await dispatch(handler, db, 'PUT', '/api/profiles/me', {
    handle: 'beta_otaku',
    display_name: 'Beta Otaku',
    bio: 'Telugu & Tamil dub fan',
    squad_id: 'telugu-titans',
    language_flair: 'Telugu Crew',
    cover_theme: 'gold',
    favorite_anime_ids: ['1', '2'],
  });
  assert.equal(validUpdate.status, 200);
  assert.equal(validUpdate.data.profile.handle, 'beta_otaku');
  assert.equal(validUpdate.data.profile.squadId, 'telugu-titans');

  // 4. Prevent self-follow (400)
  const selfFollow = await dispatch(handler, db, 'POST', '/api/profiles/beta_otaku/follow');
  assert.equal(selfFollow.status, 400);

  // 5. Follow alpha_fan atomically via db.batch()
  const batchesBefore = db.batchCallCount;
  const followRes = await dispatch(handler, db, 'POST', '/api/profiles/alpha_fan/follow');
  assert.equal(followRes.status, 200);
  assert.equal(followRes.data.isFollowing, true);
  assert.equal(followRes.data.followersCount, 1);
  assert.equal(db.batchCallCount, batchesBefore + 1);

  // Verify GET /api/profiles/alpha_fan returns isFollowing=true, counts, and reviews
  const pubAlpha = await dispatch(handler, db, 'GET', '/api/profiles/alpha_fan');
  assert.equal(pubAlpha.status, 200);
  assert.equal(pubAlpha.data.profile.isFollowing, true);
  assert.equal(pubAlpha.data.profile.followersCount, 1);
  assert.equal(pubAlpha.data.reviews.length, 1);

  // Toggle unfollow
  const unfollowRes = await dispatch(handler, db, 'POST', '/api/profiles/alpha_fan/follow');
  assert.equal(unfollowRes.status, 200);
  assert.equal(unfollowRes.data.isFollowing, false);
  assert.equal(unfollowRes.data.followersCount, 0);
});

test('Community Feed, Atomic Vote Toggling, Comments, Best Pick Ownership (403) & Admin Intel Status', async () => {
  const db = createSqliteD1();
  const alphaSession = makeSession({ userId: 'user_alpha_001', username: 'alpha_fan' });
  const betaSession = makeSession({
    userId: 'user_beta_002',
    email: 'beta@anidub.in',
    username: 'beta_fan',
    clerkUser: { id: 'user_beta_002', username: 'beta_fan', firstName: 'Beta' },
  });
  const adminSession = makeSession({
    userId: 'user_admin_999',
    email: 'admin@anidub.in',
    username: 'anidub_admin',
    isAdmin: true,
    clerkUser: { id: 'user_admin_999', username: 'anidub_admin', firstName: 'Admin' },
  });

  let activeSession: VerifiedClerkSession = alphaSession;
  const handler = createCommunityPhase1RouteHandler({
    getAuth: async () => activeSession,
    getAdminAuth: async () => activeSession,
  });

  // 1. Alpha creates a recommend_me post (+10 XP)
  const createdPost = await dispatch(handler, db, 'POST', '/api/community/posts', {
    post_type: 'recommend_me',
    title: 'Need a fast Tamil action dub!',
    content: 'Finished Solo Leveling Tamil dub, what should I watch next?',
    anime_id: '1',
    is_spoiler: false,
  });
  assert.equal(createdPost.status, 201);
  assert.equal(createdPost.data.xpAwarded, 10);
  const postId = createdPost.data.post.id;

  // Verify author XP increased from initial 100 to 110
  const alphaMe = await dispatch(handler, db, 'GET', '/api/profiles/me');
  assert.equal(alphaMe.data.profile.xp, 110);

  // 2. Beta votes on post atomically via db.batch()
  activeSession = betaSession;
  const beforeVoteBatches = db.batchCallCount;
  const upvote1 = await dispatch(handler, db, 'POST', `/api/community/posts/${postId}/vote`);
  assert.equal(upvote1.status, 200);
  assert.equal(upvote1.data.hasUpvoted, true);
  assert.equal(upvote1.data.upvotesCount, 2);
  assert.equal(db.batchCallCount, beforeVoteBatches + 1);
  assert.equal(db.lastBatchLength, 2);

  // Toggle vote off atomically
  const upvote2 = await dispatch(handler, db, 'POST', `/api/community/posts/${postId}/vote`);
  assert.equal(upvote2.status, 200);
  assert.equal(upvote2.data.hasUpvoted, false);
  assert.equal(upvote2.data.upvotesCount, 1);

  // 3. Beta posts a recommendation comment (+5 XP)
  const commentRes = await dispatch(handler, db, 'POST', `/api/community/posts/${postId}/comments`, {
    content: 'Watch Demon Slayer in Tamil on Crunchyroll!',
    recommended_anime_id: '2',
  });
  assert.equal(commentRes.status, 201);
  assert.equal(commentRes.data.xpAwarded, 5);
  const commentId = commentRes.data.comment.id;

  // 4. Beta tries to award Best Pick on Alpha's post -> MUST fail with 403 Forbidden!
  const forbiddenBestPick = await dispatch(
    handler,
    db,
    'PATCH',
    `/api/community/comments/${commentId}/best-pick`
  );
  assert.equal(forbiddenBestPick.status, 403);

  // 5. Alpha (post author) awards Best Pick -> succeeds and awards +25 XP to Beta!
  activeSession = alphaSession;
  const okBestPick = await dispatch(
    handler,
    db,
    'PATCH',
    `/api/community/comments/${commentId}/best-pick`
  );
  assert.equal(okBestPick.status, 200);
  assert.equal(okBestPick.data.isBestPick, true);
  assert.equal(okBestPick.data.xpAwarded, 25);

  // Verify Beta's XP: 100 (initial) + 5 (comment) + 25 (best pick) = 130
  activeSession = betaSession;
  const betaMe = await dispatch(handler, db, 'GET', '/api/profiles/me');
  assert.equal(betaMe.data.profile.xp, 130);

  // 6. Admin-only Dub Intel status update
  activeSession = alphaSession;
  const intelPost = await dispatch(handler, db, 'POST', '/api/community/posts', {
    post_type: 'dub_intel',
    title: 'Bleach TYBW Tamil Dub Rumor',
    content: 'Hearing studio casting rumors in Chennai.',
    intel_status: 'OFFICIAL_VERIFIED', // non-admin cannot self-verify!
  });
  assert.equal(intelPost.status, 201);
  assert.equal(intelPost.data.post.intelStatusRaw, 'RUMOR');
  const intelId = intelPost.data.post.id;

  // Non-admin attempt to PATCH intel-status -> 403
  const nonAdminPatch = await dispatch(
    handler,
    db,
    'PATCH',
    `/api/admin/community/posts/${intelId}/intel-status`,
    { intel_status: 'OFFICIAL_VERIFIED' }
  );
  assert.equal(nonAdminPatch.status, 403);

  // Verified Admin PATCH intel-status -> 200
  activeSession = adminSession;
  const adminPatch = await dispatch(
    handler,
    db,
    'PATCH',
    `/api/admin/community/posts/${intelId}/intel-status`,
    { intel_status: 'OFFICIAL_VERIFIED' }
  );
  assert.equal(adminPatch.status, 200);
  assert.equal(adminPatch.data.intelStatusRaw, 'OFFICIAL_VERIFIED');
  assert.equal(adminPatch.data.intelStatus, 'OFFICIAL VERIFIED');

  // Verify GET /api/community/posts?type=dub_intel returns it with attached metadata
  activeSession = makeGuestSession();
  const listIntel = await dispatch(handler, db, 'GET', '/api/community/posts?type=dub_intel');
  assert.equal(listIntel.status, 200);
  assert.equal(listIntel.data.posts.length, 1);
  assert.equal(listIntel.data.posts[0].intelStatus, 'OFFICIAL VERIFIED');
});

test('Dub Request Board: prevents duplicate (anime_title, target_language), toggles upvote atomically, ranks by votes', async () => {
  const db = createSqliteD1();
  const alphaSession = makeSession({ userId: 'user_alpha_001', username: 'alpha_fan' });
  const betaSession = makeSession({
    userId: 'user_beta_002',
    email: 'beta@anidub.in',
    username: 'beta_fan',
    clerkUser: { id: 'user_beta_002', username: 'beta_fan', firstName: 'Beta' },
  });

  let activeSession: VerifiedClerkSession = alphaSession;
  const handler = createCommunityPhase1RouteHandler({
    getAuth: async () => activeSession,
    getAdminAuth: async () => activeSession,
  });

  // Create request #1
  const req1 = await dispatch(handler, db, 'POST', '/api/community/dub-requests', {
    anime_title: 'One Piece',
    target_language: 'Tamil',
    preferred_ott: 'Crunchyroll',
    reason: 'Huge Tamil fanbase!',
  });
  assert.equal(req1.status, 201);
  assert.equal(req1.data.request.upvotesCount, 1);
  const req1Id = req1.data.request.id;

  // Duplicate case-insensitive (anime_title, target_language) -> 409
  const dupReq = await dispatch(handler, db, 'POST', '/api/community/dub-requests', {
    anime_title: '  one piece ',
    target_language: 'tamil',
    preferred_ott: 'Netflix',
  });
  assert.equal(dupReq.status, 409);
  assert.equal(dupReq.data.duplicate, true);

  // Different language for same title is allowed
  const req2 = await dispatch(handler, db, 'POST', '/api/community/dub-requests', {
    anime_title: 'One Piece',
    target_language: 'Telugu',
    preferred_ott: 'Crunchyroll',
  });
  assert.equal(req2.status, 201);

  // Beta upvotes req1 atomically via db.batch() so req1 has 2 votes
  activeSession = betaSession;
  const batchesBefore = db.batchCallCount;
  const up1 = await dispatch(handler, db, 'POST', `/api/community/dub-requests/${req1Id}/upvote`);
  assert.equal(up1.status, 200);
  assert.equal(up1.data.hasUpvoted, true);
  assert.equal(up1.data.upvotesCount, 2);
  assert.equal(db.batchCallCount, batchesBefore + 1);

  // Leaderboard returns sorted by upvotes_count DESC
  const board = await dispatch(handler, db, 'GET', '/api/community/dub-requests?language=all');
  assert.equal(board.status, 200);
  assert.equal(board.data.requests.length, 2);
  assert.equal(board.data.requests[0].id, req1Id);
  assert.equal(board.data.requests[0].upvotesCount, 2);
  assert.equal(board.data.requests[0].hasUpvoted, true);

  // Language filter works
  const tamilOnly = await dispatch(handler, db, 'GET', '/api/community/dub-requests?language=Tamil');
  assert.equal(tamilOnly.status, 200);
  assert.equal(tamilOnly.data.requests.length, 1);
  assert.equal(tamilOnly.data.requests[0].targetLanguage, 'Tamil');
});

test('Service Worker strictly bypasses /api/*, /api/profiles/*, and /api/community/*', () => {
  const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
  assert.ok(swSource.includes("url.pathname.startsWith('/api/')"));
  assert.ok(swSource.includes("url.pathname.startsWith('/api/profiles/')"));
  assert.ok(swSource.includes("url.pathname.startsWith('/api/community/')"));
});
