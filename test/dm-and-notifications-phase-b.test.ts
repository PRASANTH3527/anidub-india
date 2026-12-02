import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createDmAndNotificationRouteHandler,
  fanOutDubUpdateNotifications,
} from '../functions/api/social/dmAndNotificationRoutes';
import { createSocialGraphRouteHandler } from '../functions/api/social/socialGraphRoutes';
import { createCommunityPhase1RouteHandler } from '../src/server/routes/communityPhase1Routes';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  createJsonResponder,
} from '../src/server/routes/shared';
import type { VerifiedClerkSession } from '../src/utils/auth';

function createPhaseBTestD1(): D1DatabaseLike & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');

  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY,
      title TEXT,
      slug TEXT,
      releaseYear INTEGER,
      languages TEXT,
      streamPlatform TEXT,
      platform TEXT,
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
    CREATE TABLE chat_message_reports (
      id TEXT PRIMARY KEY,
      message_id INTEGER NOT NULL,
      room_id TEXT NOT NULL DEFAULT 'Global',
      reporter_id TEXT NOT NULL,
      reported_user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    INSERT INTO anime (id, title, slug, releaseYear, languages, streamPlatform, platform, poster, cover_image)
    VALUES
      (1, 'Solo Leveling', 'solo-leveling', 2024, 'Tamil, Hindi, Telugu', 'Crunchyroll', 'Crunchyroll', 'https://example.com/sl.jpg', 'https://example.com/sl.jpg'),
      (2, 'Demon Slayer', 'demon-slayer', 2019, 'Tamil, Hindi, Telugu', 'Crunchyroll', 'Crunchyroll', 'https://example.com/ds.jpg', 'https://example.com/ds.jpg');
  `);

  const migration0016 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0016_social_graph_upgrade.sql'),
    'utf-8'
  );
  const migration0017 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0017_dm_and_notifications.sql'),
    'utf-8'
  );
  sqlite.exec(migration0016);
  sqlite.exec(migration0017);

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

function makeSession(
  userId: string | null,
  email = 'fan@example.com',
  isAdmin = false
): VerifiedClerkSession {
  if (!userId) {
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
  return {
    userId,
    sessionId: `sess_${userId}`,
    email,
    username: userId,
    isAdmin,
    authenticated: true,
    isAuthenticated: true,
    claims: { sub: userId },
    clerkUser: {
      id: userId,
      username: userId,
      fullName: userId,
      primaryEmailAddress: { emailAddress: email },
      publicMetadata: isAdmin ? { role: 'admin' } : {},
    },
  };
}

async function dispatchPhaseB(
  db: D1DatabaseLike,
  activeUser: { userId: string | null; email?: string; isAdmin?: boolean },
  method: string,
  urlStr: string,
  body?: unknown,
  nowFn?: () => number
): Promise<{ status: number; data: any }> {
  const getAuth = async () =>
    makeSession(activeUser.userId, activeUser.email || 'user@example.com', Boolean(activeUser.isAdmin));
  const getAdminAuth = async () =>
    makeSession(activeUser.userId, activeUser.email || 'admin@example.com', Boolean(activeUser.isAdmin));

  const dmHandler = createDmAndNotificationRouteHandler({ getAuth, now: nowFn });
  const socialHandler = createSocialGraphRouteHandler({ getAuth, getAdminAuth });
  const phase1Handler = createCommunityPhase1RouteHandler({ getAuth, getAdminAuth });

  const fullUrl = new URL(urlStr, 'https://anidub.test');
  const reqInit: RequestInit = { method };
  if (body !== undefined) {
    reqInit.headers = { 'Content-Type': 'application/json' };
    reqInit.body = JSON.stringify(body);
  }
  const request = new Request(fullUrl.toString(), reqInit);
  const env: CloudflareEnv = { DB: db };
  const jsonResponse = createJsonResponder(request);

  const ctx: RouteContext = {
    request,
    env,
    url: fullUrl,
    path: fullUrl.pathname,
    method: method.toUpperCase(),
    jsonResponse,
  };

  let res = await dmHandler(ctx);
  if (!res) res = await socialHandler(ctx);
  if (!res) res = await phase1Handler(ctx);
  assert.ok(res, `Expected route handler to match ${method} ${fullUrl.pathname}`);

  const data = await res.json();
  return { status: res.status, data };
}

test('Phase B: 0017_dm_and_notifications.sql creates all 5 additive tables cleanly', () => {
  const db = createPhaseBTestD1();
  const tables = db.sqlite
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN (
        'user_privacy_settings',
        'dm_conversations',
        'dm_participant_state',
        'dm_messages',
        'social_notifications'
      ) ORDER BY name`
    )
    .all() as { name: string }[];

  assert.deepEqual(
    tables.map((t) => t.name),
    [
      'dm_conversations',
      'dm_messages',
      'dm_participant_state',
      'social_notifications',
      'user_privacy_settings',
    ]
  );
});

test('Phase B: DM privacy settings, Message Requests lifecycle, starter message cap, and strict participant/block authorization', async () => {
  const db = createPhaseBTestD1();
  let clockMs = 1_750_000_000_000;
  const nowFn = () => {
    clockMs += 3000;
    return clockMs;
  };

  // Seed 3 real profiles: user_alice (@alice_tn), user_bob (@bob_hi), user_eve (@eve_spy)
  await dispatchPhaseB(
    db,
    { userId: 'user_alice', email: 'alice@example.com' },
    'PUT',
    '/api/profiles/me',
    { handle: 'alice_tn', display_name: 'Alice Tamil' },
    nowFn
  );
  await dispatchPhaseB(
    db,
    { userId: 'user_bob', email: 'bob@example.com' },
    'PUT',
    '/api/profiles/me',
    { handle: 'bob_hi', display_name: 'Bob Hindi' },
    nowFn
  );
  await dispatchPhaseB(
    db,
    { userId: 'user_eve', email: 'eve@example.com' },
    'PUT',
    '/api/profiles/me',
    { handle: 'eve_spy', display_name: 'Eve Outsider' },
    nowFn
  );

  // 1. Cannot DM yourself (403)
  const selfDm = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    '/api/social/dm/start/alice_tn',
    undefined,
    nowFn
  );
  assert.equal(selfDm.status, 403);

  // 2. If Bob sets dm_permission = 'nobody', Alice cannot start a DM (403)
  const setNobody = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'PUT',
    '/api/social/privacy',
    { dm_permission: 'nobody' },
    nowFn
  );
  assert.equal(setNobody.status, 200);
  assert.equal(setNobody.data.dmPermission, 'nobody');

  const blockedByNobody = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    '/api/social/dm/start/bob_hi',
    undefined,
    nowFn
  );
  assert.equal(blockedByNobody.status, 403);

  // 3. If Bob sets dm_permission = 'followers_only' and does NOT follow Alice, Alice gets 403
  await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'PUT',
    '/api/social/privacy',
    { dm_permission: 'followers_only' },
    nowFn
  );
  const blockedByFollowersOnly = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    '/api/social/dm/start/bob_hi',
    undefined,
    nowFn
  );
  assert.equal(blockedByFollowersOnly.status, 403);

  // 4. Bob switches back to 'everyone'. Since Bob does not follow Alice yet, starting a DM creates a PENDING Message Request + dm_request notification!
  await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'PUT',
    '/api/social/privacy',
    { dm_permission: 'everyone' },
    nowFn
  );

  const startRes = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    '/api/social/dm/start/bob_hi',
    undefined,
    nowFn
  );
  assert.equal(startRes.status, 201);
  assert.equal(startRes.data.conversation.requestStatus, 'PENDING');
  const convId = startRes.data.conversation.id as string;

  // Verify Bob received a dm_request notification in social_notifications
  const bobNotifs = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'GET',
    '/api/social/notifications?tab=all',
    undefined,
    nowFn
  );
  assert.equal(bobNotifs.status, 200);
  assert.ok(
    bobNotifs.data.notifications.some(
      (n: any) => n.type === 'dm_request' && n.actorId === 'user_alice'
    ),
    'Bob should receive a dm_request notification when Alice initiates a pending DM request'
  );

  // 5. Bob sees the thread in bucket=requests (and NOT in bucket=inbox before accepting)
  const bobInboxBefore = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'GET',
    '/api/social/dm/conversations?bucket=inbox',
    undefined,
    nowFn
  );
  assert.equal(bobInboxBefore.data.conversations.length, 0);
  assert.equal(bobInboxBefore.data.pendingRequestsCount, 1);

  const bobRequestsBefore = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'GET',
    '/api/social/dm/conversations?bucket=requests',
    undefined,
    nowFn
  );
  assert.equal(bobRequestsBefore.data.conversations.length, 1);
  assert.equal(bobRequestsBefore.data.conversations[0].id, convId);

  // 6. Strict Private DM Authorization: Eve (non-participant) gets 403 on reading, sending, reacting, or marking read
  const eveRead = await dispatchPhaseB(
    db,
    { userId: 'user_eve' },
    'GET',
    `/api/social/dm/conversations/${convId}/messages`,
    undefined,
    nowFn
  );
  assert.equal(eveRead.status, 403);

  const eveSend = await dispatchPhaseB(
    db,
    { userId: 'user_eve' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    { content: 'Trying to snoop' },
    nowFn
  );
  assert.equal(eveSend.status, 403);

  // 7. Alice can send up to 3 starter messages while PENDING (including verified anime attachment & idempotent client_msg_id)
  const msg1 = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    {
      content: 'Vanakkam Bob! Have you watched Solo Leveling Tamil dub?',
      attached_anime_id: '1',
      client_msg_id: 'alice_msg_1',
    },
    nowFn
  );
  assert.equal(msg1.status, 201);
  assert.equal(msg1.data.message.attachedAnime?.title, 'Solo Leveling');

  // Idempotent retry with same client_msg_id returns 200 without duplicating
  const msg1Retry = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    {
      content: 'Vanakkam Bob! Have you watched Solo Leveling Tamil dub?',
      attached_anime_id: '1',
      client_msg_id: 'alice_msg_1',
    },
    nowFn
  );
  assert.equal(msg1Retry.status, 200);
  assert.equal(msg1Retry.data.deduplicated, true);
  assert.equal(msg1Retry.data.message.id, msg1.data.message.id);

  const msg2 = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    { content: 'Starter message 2' },
    nowFn
  );
  assert.equal(msg2.status, 201);

  const msg3 = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    { content: 'Starter message 3' },
    nowFn
  );
  assert.equal(msg3.status, 201);

  // 4th starter message before Bob accepts is rejected with 429
  const msg4 = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    { content: 'Starter message 4 should be capped' },
    nowFn
  );
  assert.equal(msg4.status, 429);

  // 8. Bob accepts the Message Request -> moves from Requests to Primary Inbox
  const acceptRes = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'POST',
    `/api/social/dm/conversations/${convId}/accept`,
    undefined,
    nowFn
  );
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.requestStatus, 'ACCEPTED');

  const bobInboxAfter = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'GET',
    '/api/social/dm/conversations?bucket=inbox',
    undefined,
    nowFn
  );
  assert.equal(bobInboxAfter.data.conversations.length, 1);
  assert.equal(bobInboxAfter.data.conversations[0].unreadCount, 3);

  // 9. Bob marks conversation read -> unreadCount becomes 0 and Alice sees recipientLastReadMessageId updated
  const markReadRes = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'POST',
    `/api/social/dm/conversations/${convId}/read`,
    { last_read_message_id: msg3.data.message.id },
    nowFn
  );
  assert.equal(markReadRes.status, 200);
  assert.equal(markReadRes.data.lastReadMessageId, msg3.data.message.id);

  const alicePoll = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'GET',
    `/api/social/dm/conversations/${convId}/messages`,
    undefined,
    nowFn
  );
  assert.equal(alicePoll.status, 200);
  assert.equal(alicePoll.data.recipientLastReadMessageId, msg3.data.message.id);

  // 10. Reactions & Soft-Delete (Unsend)
  const reactRes = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'POST',
    `/api/social/dm/messages/${msg1.data.message.id}/react`,
    { emoji: '🔥' },
    nowFn
  );
  assert.equal(reactRes.status, 200);
  assert.equal(reactRes.data.reactions['🔥'].count, 1);

  // Eve cannot react to a private DM message (403)
  const eveReact = await dispatchPhaseB(
    db,
    { userId: 'user_eve' },
    'POST',
    `/api/social/dm/messages/${msg1.data.message.id}/react`,
    { emoji: '🔥' },
    nowFn
  );
  assert.equal(eveReact.status, 403);

  // Bob cannot delete Alice's message (403), but Alice can unsend her own message
  const bobDeleteAliceMsg = await dispatchPhaseB(
    db,
    { userId: 'user_bob' },
    'DELETE',
    `/api/social/dm/messages/${msg2.data.message.id}`,
    undefined,
    nowFn
  );
  assert.equal(bobDeleteAliceMsg.status, 403);

  const aliceDeleteOwnMsg = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'DELETE',
    `/api/social/dm/messages/${msg2.data.message.id}`,
    undefined,
    nowFn
  );
  assert.equal(aliceDeleteOwnMsg.status, 200);

  // 11. Blocking immediately revokes DM access (403) and hides thread from inbox
  await db
    .prepare(
      `INSERT INTO user_blocks (blocker_id, blocked_user_id, created_at) VALUES (?, ?, datetime('now'))`
    )
    .bind('user_bob', 'user_alice')
    .run();

  const aliceSendAfterBlock = await dispatchPhaseB(
    db,
    { userId: 'user_alice' },
    'POST',
    `/api/social/dm/conversations/${convId}/messages`,
    { content: 'Should be blocked' },
    nowFn
  );
  assert.equal(aliceSendAfterBlock.status, 403);
});

test('Phase B: Social Notification Center triggers for follows, likes, replies, @mentions, and Dub Radar updates', async () => {
  const db = createPhaseBTestD1();

  await dispatchPhaseB(
    db,
    { userId: 'user_arjun', email: 'arjun@example.com' },
    'PUT',
    '/api/profiles/me',
    { handle: 'arjun_tn', display_name: 'Arjun Tamil' }
  );
  await dispatchPhaseB(
    db,
    { userId: 'user_priya', email: 'priya@example.com' },
    'PUT',
    '/api/profiles/me',
    { handle: 'priya_hi', display_name: 'Priya Hindi' }
  );

  // 1. Priya follows Arjun -> Arjun gets a 'follow' notification
  const followRes = await dispatchPhaseB(
    db,
    { userId: 'user_priya' },
    'POST',
    '/api/social/follow/arjun_tn'
  );
  assert.equal(followRes.status, 200);

  // 2. Arjun creates a post mentioning @priya_hi -> Priya gets a 'mention' notification
  const postRes = await dispatchPhaseB(
    db,
    { userId: 'user_arjun' },
    'POST',
    '/api/community/posts',
    {
      post_type: 'hot_take',
      title: 'Demon Slayer Hindi & Tamil Dub Comparison',
      content: 'Hey @priya_hi what did you think of the new episode?',
      anime_id: '2',
    }
  );
  assert.equal(postRes.status, 201);
  const postId = postRes.data.post.id as string;

  const priyaMentions = await dispatchPhaseB(
    db,
    { userId: 'user_priya' },
    'GET',
    '/api/social/notifications?tab=mentions'
  );
  assert.equal(priyaMentions.status, 200);
  assert.equal(priyaMentions.data.notifications.length, 1);
  assert.equal(priyaMentions.data.notifications[0].type, 'mention');

  // 3. Priya likes (reacts) and comments on Arjun's post -> Arjun gets 'post_like' and 'comment_reply' notifications
  await dispatchPhaseB(
    db,
    { userId: 'user_priya' },
    'POST',
    `/api/community/posts/${postId}/react`,
    { emoji: '🔥' }
  );
  await dispatchPhaseB(
    db,
    { userId: 'user_priya' },
    'POST',
    `/api/community/posts/${postId}/comments`,
    { content: 'The Hindi voice cast nailed the final scene!' }
  );

  // 4. Arjun bookmarks Anime #1 (Solo Leveling) in watchlist and an admin publishes a Dub Radar update -> Arjun gets 'dub_update'
  await db
    .prepare(`INSERT INTO watchlist (user_id, anime_id) VALUES (?, ?)`)
    .bind('user_arjun', 1)
    .run();

  await fanOutDubUpdateNotifications(db, {
    actorId: 'admin_editor',
    animeId: '1',
    animeTitle: 'Solo Leveling',
    language: 'Tamil',
    seasonNumber: 2,
    episodeNumber: 6,
    platform: 'Crunchyroll',
    nowIso: new Date().toISOString(),
  });

  // Verify Arjun's notifications across tabs
  const arjunAll = await dispatchPhaseB(
    db,
    { userId: 'user_arjun' },
    'GET',
    '/api/social/notifications?tab=all'
  );
  assert.equal(arjunAll.status, 200);
  const types = arjunAll.data.notifications.map((n: any) => n.type);
  assert.ok(types.includes('follow'), 'Expected follow notification');
  assert.ok(types.includes('post_like'), 'Expected post_like notification');
  assert.ok(types.includes('comment_reply'), 'Expected comment_reply notification');
  assert.ok(types.includes('dub_update'), 'Expected dub_update notification');
  assert.ok(arjunAll.data.unreadCount >= 4);

  // 5. Mark all notifications as read -> unreadCount drops to 0
  const readAll = await dispatchPhaseB(
    db,
    { userId: 'user_arjun' },
    'POST',
    '/api/social/notifications/read',
    {}
  );
  assert.equal(readAll.status, 200);
  assert.equal(readAll.data.unreadCount, 0);
});
