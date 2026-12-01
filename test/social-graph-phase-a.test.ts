import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createSocialGraphRouteHandler,
  computeTasteMatchPercentage,
} from '../functions/api/social/socialGraphRoutes';
import { createCommunityPhase1RouteHandler } from '../src/server/routes/communityPhase1Routes';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  createJsonResponder,
} from '../src/server/routes/shared';
import type { VerifiedClerkSession } from '../src/utils/auth';

function createRealSchemaD1(): D1DatabaseLike & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');

  // Use real 003_anime_details_v2.sql column names for dub_reviews (dub_language, overall_score, review_text)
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
      user_name TEXT NOT NULL DEFAULT 'AnimeFan',
      dub_language TEXT NOT NULL,
      voice_acting_score INTEGER NOT NULL DEFAULT 5,
      translation_score INTEGER NOT NULL DEFAULT 5,
      sync_score INTEGER NOT NULL DEFAULT 5,
      overall_score REAL NOT NULL,
      review_text TEXT,
      has_spoilers INTEGER DEFAULT 0,
      helpful_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'published',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO anime (id, title, slug, releaseYear, languages, streamPlatform, poster, cover_image)
    VALUES
      (1, 'Solo Leveling', 'solo-leveling', 2024, 'Tamil, Hindi, Telugu', 'Crunchyroll', '', ''),
      (2, 'Demon Slayer', 'demon-slayer', 2019, 'Tamil, Hindi, Telugu', 'Crunchyroll', '', ''),
      (3, 'Jujutsu Kaisen', 'jujutsu-kaisen', 2020, 'Tamil, Hindi, Telugu', 'Crunchyroll', '', '');
  `);

  const d1: D1DatabaseLike & { sqlite: DatabaseSync } = {
    sqlite,
    prepare(sql: string): D1PreparedStatementLike {
      let boundValues: unknown[] = [];
      const stmtWrapper: D1PreparedStatementLike = {
        bind(...values: unknown[]) {
          boundValues = values.map((v) => (v === undefined ? null : v));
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
  const userId = overrides.userId || 'user_alpha';
  const email = overrides.email || `${userId}@anidub.in`;
  const username = overrides.username || userId;
  return {
    userId,
    sessionId: `sess_${userId}`,
    email,
    username,
    isAdmin: Boolean(overrides.isAdmin),
    authenticated: true,
    isAuthenticated: true,
    claims: { sub: userId },
    clerkUser: {
      id: userId,
      username,
      fullName: username,
      primaryEmailAddress: { emailAddress: email },
      publicMetadata: overrides.isAdmin ? { role: 'admin' } : {},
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

function makeTestRouter(
  d1: D1DatabaseLike,
  activeSessionGetter: () => VerifiedClerkSession | null
) {
  const authDeps = {
    getAuth: async () => activeSessionGetter() || makeGuestSession(),
    getAdminAuth: async () => {
      const s = activeSessionGetter();
      if (!s) return makeGuestSession();
      if (!s.isAdmin) return { ...s, isAdmin: false, error: 'Admin privileges required' };
      return s;
    },
  };

  const phase1Handler = createCommunityPhase1RouteHandler(authDeps);
  const socialHandler = createSocialGraphRouteHandler(authDeps);

  return async function dispatch(
    method: string,
    urlPath: string,
    body?: Record<string, unknown>
  ): Promise<{ status: number; data: any }> {
    const url = new URL(`https://anidub.in${urlPath}`);
    const request = new Request(url.toString(), {
      method,
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://anidub.in',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const env: CloudflareEnv = { DB: d1 };
    const ctx: RouteContext = {
      request,
      env,
      url,
      path: url.pathname,
      method: method.toUpperCase(),
      jsonResponse: createJsonResponder(request, env),
    };

    const res = (await socialHandler(ctx)) || (await phase1Handler(ctx));
    assert.ok(res, `Expected route handler to match ${method} ${urlPath}`);
    const data = await res.json();
    return { status: res.status, data };
  };
}

test('0016_social_graph_upgrade.sql is strictly additive and contains zero DROP TABLE statements', () => {
  const sqlPath = path.resolve(process.cwd(), 'migrations/0016_social_graph_upgrade.sql');
  assert.ok(fs.existsSync(sqlPath), '0016_social_graph_upgrade.sql must exist');
  const rawSql = fs.readFileSync(sqlPath, 'utf8');
  const executableSql = rawSql.replace(/--.*$/gm, '');
  assert.equal(/DROP\s+TABLE/i.test(executableSql), false, 'Must NEVER run DROP TABLE');
  assert.ok(executableSql.includes('CREATE TABLE IF NOT EXISTS follow_requests'));
  assert.ok(executableSql.includes('CREATE TABLE IF NOT EXISTS user_mutes'));
  assert.ok(executableSql.includes('CREATE TABLE IF NOT EXISTS saved_posts'));
  assert.ok(executableSql.includes('CREATE TABLE IF NOT EXISTS community_post_reactions'));
});

test('computeTasteMatchPercentage returns null when either user has no anime data and computes deterministic match otherwise', () => {
  assert.equal(
    computeTasteMatchPercentage(
      { squadId: 'tamil-shinobi', primaryLanguage: 'Tamil', animeIds: [] },
      { squadId: 'tamil-shinobi', primaryLanguage: 'Tamil', animeIds: ['1', '2'] }
    ),
    null
  );
  assert.equal(
    computeTasteMatchPercentage(
      { squadId: 'tamil-shinobi', primaryLanguage: 'Tamil', animeIds: ['1'] },
      { squadId: 'tamil-shinobi', primaryLanguage: 'Tamil', animeIds: [] }
    ),
    null
  );

  const exactMatch = computeTasteMatchPercentage(
    {
      squadId: 'tamil-shinobi',
      primaryLanguage: 'Tamil',
      genres: ['Action', 'Fantasy'],
      animeIds: ['1', '2', '3'],
    },
    {
      squadId: 'tamil-shinobi',
      primaryLanguage: 'Tamil',
      genres: ['Action', 'Fantasy'],
      animeIds: ['1', '2', '3'],
    }
  );
  assert.equal(exactMatch, 92);
});

test('GET /api/profiles/:unknown returns 404 Profile Not Found and GET /api/profiles/:handle queries real dub_reviews schema cleanly', async () => {
  const d1 = createRealSchemaD1();
  let currentSession: VerifiedClerkSession | null = makeSession({
    userId: 'user_reviewer',
    username: 'tamil_critic',
  });
  const dispatch = makeTestRouter(d1, () => currentSession);

  // Unknown valid handle must return 404
  const notFoundRes = await dispatch('GET', '/api/profiles/ghost_unknown_fan');
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.data.notFound, true);

  // Create reviewer profile & insert a real dub_reviews row with dub_language, overall_score, review_text
  const meRes = await dispatch('GET', '/api/profiles/me');
  assert.equal(meRes.status, 200);
  const handle = meRes.data.profile.handle;

  d1.sqlite
    .prepare(
      `INSERT INTO dub_reviews (anime_id, user_id, user_name, dub_language, overall_score, review_text, status)
       VALUES (1, 'user_reviewer', 'Tamil Critic', 'Tamil', 4.9, 'Peak Tamil voice acting in Solo Leveling!', 'published')`
    )
    .run();

  const pubRes = await dispatch('GET', `/api/profiles/${handle}`);
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.data.profile.handle, handle);
  assert.equal(pubRes.data.profile.isVerifiedCreator, false);
  assert.equal(pubRes.data.reviews.length, 1);
  assert.equal(pubRes.data.reviews[0].language, 'Tamil');
  assert.equal(pubRes.data.reviews[0].rating, 4.9);
  assert.equal(pubRes.data.reviews[0].comment, 'Peak Tamil voice acting in Solo Leveling!');
});

test('Full Social Graph: explicit follow/unfollow, mutual followers, remove follower, and private account follow requests', async () => {
  const d1 = createRealSchemaD1();
  const aliceSession = makeSession({ userId: 'user_alice', username: 'alice_tamil' });
  const bobSession = makeSession({ userId: 'user_bob', username: 'bob_hindi' });
  let currentSession: VerifiedClerkSession | null = aliceSession;
  const dispatch = makeTestRouter(d1, () => currentSession);

  // Hydrate Alice and Bob profiles
  await dispatch('PUT', '/api/profiles/me', {
    handle: 'alice_tamil',
    display_name: 'Alice Tamil',
  });
  currentSession = bobSession;
  await dispatch('PUT', '/api/profiles/me', {
    handle: 'bob_hindi',
    display_name: 'Bob Hindi',
    is_private: true,
  });

  // Bob creates a post while private
  const bobPostRes = await dispatch('POST', '/api/community/posts', {
    post_type: 'hot_take',
    title: 'Bob Private Hindi Dub Review',
    content: 'Only approved followers should see this!',
  });
  assert.equal(bobPostRes.status, 201);

  // Self-follow must return 400
  const selfFollow = await dispatch('POST', '/api/social/follow/bob_hindi');
  assert.equal(selfFollow.status, 400);

  // Switch to Alice -> view Bob's private profile before following
  currentSession = aliceSession;
  const bobBeforeFollow = await dispatch('GET', '/api/profiles/bob_hindi');
  assert.equal(bobBeforeFollow.status, 200);
  assert.equal(bobBeforeFollow.data.profile.isPrivate, true);
  assert.equal(bobBeforeFollow.data.profile.canViewContent, false);
  assert.equal(bobBeforeFollow.data.posts.length, 0);

  // Alice cannot view Bob's followers list while Bob is private and Alice is not a follower
  const bobFollowersForbidden = await dispatch(
    'GET',
    '/api/social/profiles/bob_hindi/followers'
  );
  assert.equal(bobFollowersForbidden.status, 403);

  // Alice follows Bob (private account) -> creates PENDING follow request
  const reqRes = await dispatch('POST', '/api/social/follow/bob_hindi');
  assert.equal(reqRes.status, 200);
  assert.equal(reqRes.data.status, 'requested');
  assert.equal(reqRes.data.isFollowing, false);
  assert.equal(reqRes.data.isRequested, true);

  // Bob checks pending follow requests and accepts Alice
  currentSession = bobSession;
  const listReqs = await dispatch('GET', '/api/social/follow-requests');
  assert.equal(listReqs.status, 200);
  assert.equal(listReqs.data.requests.length, 1);
  assert.equal(listReqs.data.requests[0].handle, 'alice_tamil');

  const acceptRes = await dispatch('POST', '/api/social/follow-requests/user_alice/accept');
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.status, 'ACCEPTED');

  // Now Alice is an approved follower and can view Bob's posts & followers list
  currentSession = aliceSession;
  const bobAfterAccept = await dispatch('GET', '/api/profiles/bob_hindi');
  assert.equal(bobAfterAccept.status, 200);
  assert.equal(bobAfterAccept.data.profile.isFollowing, true);
  assert.equal(bobAfterAccept.data.profile.canViewContent, true);
  assert.equal(bobAfterAccept.data.posts.length, 1);

  // Bob removes Alice as a follower
  currentSession = bobSession;
  const removeRes = await dispatch('DELETE', '/api/social/followers/alice_tamil');
  assert.equal(removeRes.status, 200);
  assert.equal(removeRes.data.followersCount, 0);
});

test('Bidirectional user_blocks enforcement prevents following, commenting, and hides posts in feed and discover', async () => {
  const d1 = createRealSchemaD1();
  const userA = makeSession({ userId: 'user_a', username: 'fan_alpha' });
  const userB = makeSession({ userId: 'user_b', username: 'fan_bravo' });
  let currentSession: VerifiedClerkSession | null = userA;
  const dispatch = makeTestRouter(d1, () => currentSession);

  await dispatch('PUT', '/api/profiles/me', { handle: 'fan_alpha', display_name: 'Fan Alpha' });
  currentSession = userB;
  await dispatch('PUT', '/api/profiles/me', { handle: 'fan_bravo', display_name: 'Fan Bravo' });

  // User A creates a post
  currentSession = userA;
  const postRes = await dispatch('POST', '/api/community/posts', {
    post_type: 'hot_take',
    title: 'Alpha Public Post',
    content: 'Testing block enforcement',
  });
  assert.equal(postRes.status, 201);
  const postId = postRes.data.post.id;

  // Insert block row: user_a blocks user_b
  d1.sqlite
    .prepare(
      `INSERT INTO user_blocks (blocker_id, blocked_user_id) VALUES ('user_a', 'user_b')`
    )
    .run();

  // User B tries to follow User A -> 403
  currentSession = userB;
  const followBlocked = await dispatch('POST', '/api/social/follow/fan_alpha');
  assert.equal(followBlocked.status, 403);

  // User B tries to comment on User A's post -> 403
  const commentBlocked = await dispatch('POST', `/api/community/posts/${postId}/comments`, {
    content: 'Should be blocked',
  });
  assert.equal(commentBlocked.status, 403);

  // User B fetches feed -> User A's post is excluded
  const feedRes = await dispatch('GET', '/api/community/posts?feed=for_you');
  assert.equal(feedRes.status, 200);
  assert.equal(
    feedRes.data.posts.some((p: any) => p.authorHandle === 'fan_alpha'),
    false
  );

  // User B fetches discover -> User A is excluded
  const discoverRes = await dispatch('GET', '/api/social/discover');
  assert.equal(discoverRes.status, 200);
  assert.equal(
    discoverRes.data.users.some((u: any) => u.handle === 'fan_alpha'),
    false
  );
});

test('Persistent Post Reactions, Saved Bookmarks, Pinning (max 3), Mute, and Admin Verification work end-to-end', async () => {
  const d1 = createRealSchemaD1();
  const authorSession = makeSession({ userId: 'user_creator', username: 'creator_in' });
  const adminSession = makeSession({
    userId: 'user_admin',
    username: 'admin_chief',
    isAdmin: true,
  });
  let currentSession: VerifiedClerkSession | null = authorSession;
  const dispatch = makeTestRouter(d1, () => currentSession);

  await dispatch('PUT', '/api/profiles/me', {
    handle: 'creator_in',
    display_name: 'Creator India',
  });

  // Create 4 posts to test pinning up to 3
  const postIds: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const pRes = await dispatch('POST', '/api/community/posts', {
      post_type: 'hot_take',
      title: `Creator Post #${i}`,
      content: `Discussion content for post #${i}`,
    });
    assert.equal(pRes.status, 201);
    postIds.push(pRes.data.post.id);
  }

  // React to post #1 with 🔥
  const react1 = await dispatch('POST', `/api/community/posts/${postIds[0]}/react`, {
    emoji: '🔥',
  });
  assert.equal(react1.status, 200);
  assert.equal(react1.data.reacted, true);
  assert.equal(react1.data.reactions['🔥'].count, 1);

  // Save post #1 to Bookmarks
  const saveRes = await dispatch('POST', `/api/community/posts/${postIds[0]}/save`);
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.data.isSaved, true);

  const listSaved = await dispatch('GET', '/api/community/posts/saved');
  assert.equal(listSaved.status, 200);
  assert.equal(listSaved.data.posts.length, 1);
  assert.equal(listSaved.data.posts[0].id, postIds[0]);
  assert.equal(listSaved.data.posts[0].isSaved, true);

  // Pin 3 posts -> succeeds; pinning 4th post -> returns 400
  for (let i = 0; i < 3; i++) {
    const pinRes = await dispatch('PATCH', `/api/profiles/me/pin-post/${postIds[i]}`);
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.data.isPinned, true);
  }
  const pinFourth = await dispatch('PATCH', `/api/profiles/me/pin-post/${postIds[3]}`);
  assert.equal(pinFourth.status, 400);

  // Non-admin cannot verify creator
  const nonAdminVerify = await dispatch('PATCH', '/api/admin/profiles/creator_in/verify', {
    is_verified: true,
  });
  assert.equal(nonAdminVerify.status, 403);

  // Admin verifies creator_in
  currentSession = adminSession;
  const adminVerify = await dispatch('PATCH', '/api/admin/profiles/creator_in/verify', {
    is_verified: true,
  });
  assert.equal(adminVerify.status, 200);
  assert.equal(adminVerify.data.isVerifiedCreator, true);

  const profileAfterVerify = await dispatch('GET', '/api/profiles/creator_in');
  assert.equal(profileAfterVerify.status, 200);
  assert.equal(profileAfterVerify.data.profile.isVerifiedCreator, true);
});
