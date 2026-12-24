import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computeLivePlaybackSeconds,
  createCommunityPhase2RouteHandler,
} from '../src/server/routes/communityPhase2Routes';
import { createCommunityPhase1RouteHandler } from '../src/server/routes/communityPhase1Routes';
import {
  createJsonResponder,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from '../src/server/routes/shared';
import type { VerifiedClerkSession } from '../src/utils/auth';
import { buildDynamicSitemapXml } from '../src/utils/seoMeta';
import { resolveDubHubSeoResponse } from '../src/utils/dubHubs';

function createSqliteD1Adapter(sqlite: DatabaseSync): D1DatabaseLike {
  const makeStmt = (sql: string, boundParams: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(sql).get(...(boundParams as any[])) as T | undefined;
      return row ?? null;
    },
    async all<T = Record<string, unknown>>() {
      const results = sqlite.prepare(sql).all(...(boundParams as any[])) as T[];
      return { results };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...(boundParams as any[]));
      return {
        success: true,
        meta: {
          changes: Number(info.changes || 0),
          last_row_id: Number(info.lastInsertRowid || 0),
        },
      };
    },
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(statements: D1PreparedStatementLike[]) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const stmt of statements) {
          results.push(await stmt.run());
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function makeSession(
  userId: string | null,
  opts?: { username?: string; email?: string; isAdmin?: boolean }
): VerifiedClerkSession {
  if (!userId) {
    return {
      authenticated: false,
      isAuthenticated: false,
      userId: null,
      sessionId: null,
      email: null,
      username: null,
      isAdmin: false,
      claims: null,
    };
  }
  return {
    authenticated: true,
    isAuthenticated: true,
    userId,
    sessionId: `sess_${userId}`,
    email: opts?.email || `${opts?.username || userId}@example.com`,
    username: opts?.username || userId,
    isAdmin: Boolean(opts?.isAdmin),
    claims: { sub: userId },
    clerkUser: {
      id: userId,
      username: opts?.username || userId,
      firstName: opts?.username || userId,
      imageUrl: 'https://img.clerk.com/avatar.png',
    },
  };
}

async function callPhase2(
  db: D1DatabaseLike,
  req: Request,
  session: VerifiedClerkSession,
  nowMs?: () => number
): Promise<Response> {
  const handler = createCommunityPhase2RouteHandler({
    getAuth: async () => session,
    getAdminAuth: async () => session,
    now: nowMs,
  });
  const url = new URL(req.url);
  const env = { DB: db };
  const jsonResponse = createJsonResponder(req, env);
  const res = await handler({
    request: req,
    env,
    url,
    path: url.pathname,
    method: req.method,
    jsonResponse,
  });
  assert.ok(res, `Expected route handler to match ${req.method} ${url.pathname}`);
  return res;
}

async function callPhase1(
  db: D1DatabaseLike,
  req: Request,
  session: VerifiedClerkSession
): Promise<Response> {
  const handler = createCommunityPhase1RouteHandler({
    getAuth: async () => session,
    getAdminAuth: async () => session,
  });
  const url = new URL(req.url);
  const env = { DB: db };
  const jsonResponse = createJsonResponder(req, env);
  const res = await handler({
    request: req,
    env,
    url,
    path: url.pathname,
    method: req.method,
    jsonResponse,
  });
  assert.ok(res, `Expected Phase 1 handler to match ${req.method} ${url.pathname}`);
  return res;
}

function createFreshTestDb(): { sqlite: DatabaseSync; db: D1DatabaseLike } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS anime (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT,
      releaseYear INTEGER,
      languages TEXT,
      platform TEXT,
      streaming_links TEXT,
      type TEXT,
      rating REAL,
      popularity INTEGER,
      poster TEXT,
      cover_image TEXT,
      is_published INTEGER DEFAULT 1,
      status TEXT DEFAULT 'published',
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  const sql12 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0012_community_hub_phase1.sql'),
    'utf-8'
  );
  const sql13 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0013_community_hub_phase2.sql'),
    'utf-8'
  );
  sqlite.exec(sql12);
  sqlite.exec(sql13);
  return { sqlite, db: createSqliteD1Adapter(sqlite) };
}

test('Migration 0013 is strictly additive (zero DROP TABLE) and seeds starter polls', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0013_community_hub_phase2.sql'),
    'utf-8'
  );
  assert.equal(/DROP\s+TABLE/i.test(sql), false, 'Must NEVER drop tables');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS community_polls/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS community_poll_votes/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS community_dialogues/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS chat_messages/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS watch_parties/i);
});

test('Arena Poll voting accuracy: guest rejected (401), accurate counts/percentages, vote switching without double XP, and admin-only poll creation', async () => {
  const { db } = createFreshTestDb();
  const guest = makeSession(null);
  const userA = makeSession('user_a', { username: 'tamil_fan_a' });
  const userB = makeSession('user_b', { username: 'hindi_fan_b' });
  const admin = makeSession('user_admin', { username: 'anidub_admin', isAdmin: true });

  // 1. Starter polls seeded
  const listRes = await callPhase2(db, new Request('https://anidub.in/api/community/polls'), guest);
  assert.equal(listRes.status, 200);
  const listData = (await listRes.json()) as any;
  assert.ok(listData.polls.length >= 3, 'Should include seeded starter polls');
  const pollId = 'poll_dub_battle_tamil_2026';

  // 2. Guest vote rejected with 401
  const guestVote = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/polls/${pollId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_index: 0 }),
    }),
    guest
  );
  assert.equal(guestVote.status, 401);

  // 3. Invalid option_index rejected with 400
  const invalidVote = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/polls/${pollId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_index: 99 }),
    }),
    userA
  );
  assert.equal(invalidVote.status, 400);

  // 4. User A votes option 0 -> count=1, 100%, +5 XP
  const voteA = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/polls/${pollId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_index: 0 }),
    }),
    userA
  );
  assert.equal(voteA.status, 200);
  const voteAData = (await voteA.json()) as any;
  assert.equal(voteAData.xpAwarded, 5);
  assert.equal(voteAData.poll.totalVotes, 1);
  assert.equal(voteAData.poll.votedOptionIndex, 0);
  assert.equal(voteAData.poll.options[0].votes, 1);
  assert.equal(voteAData.poll.options[0].percentage, 100);

  // 5. User B votes option 1 -> 50% / 50%, totalVotes=2
  const voteB = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/polls/${pollId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_index: 1 }),
    }),
    userB
  );
  const voteBData = (await voteB.json()) as any;
  assert.equal(voteBData.xpAwarded, 5);
  assert.equal(voteBData.poll.totalVotes, 2);
  assert.equal(voteBData.poll.options[0].percentage, 50);
  assert.equal(voteBData.poll.options[1].percentage, 50);

  // 6. User A changes vote from 0 to 1 -> option 0 = 0%, option 1 = 100% (2 votes), NO double XP!
  const switchA = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/polls/${pollId}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_index: 1 }),
    }),
    userA
  );
  const switchAData = (await switchA.json()) as any;
  assert.equal(switchAData.xpAwarded, 0, 'Changing vote must NOT double-award XP');
  assert.equal(switchAData.poll.totalVotes, 2);
  assert.equal(switchAData.poll.options[0].votes, 0);
  assert.equal(switchAData.poll.options[0].percentage, 0);
  assert.equal(switchAData.poll.options[1].votes, 2);
  assert.equal(switchAData.poll.options[1].percentage, 100);

  // 7. Non-admin poll creation blocked with 403
  const nonAdminCreate = await callPhase2(
    db,
    new Request('https://anidub.in/api/admin/community/polls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Best Telugu Dub 2026?',
        options: ['Solo Leveling', 'Naruto'],
        is_featured: true,
      }),
    }),
    userA
  );
  assert.equal(nonAdminCreate.status, 403);

  // 8. Admin poll creation succeeds (201) and becomes featured in /api/community/pulse
  const adminCreate = await callPhase2(
    db,
    new Request('https://anidub.in/api/admin/community/polls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Best Telugu Dub 2026?',
        category: 'dub_battle',
        options: ['Solo Leveling', 'Naruto Shippuden'],
        is_featured: true,
      }),
    }),
    admin
  );
  assert.equal(adminCreate.status, 201);

  const pulseRes = await callPhase2(db, new Request('https://anidub.in/api/community/pulse'), guest);
  assert.equal(pulseRes.status, 200);
  const pulseData = (await pulseRes.json()) as any;
  assert.equal(pulseData.featuredPoll.question, 'Best Telugu Dub 2026?');
  assert.ok(Array.isArray(pulseData.squads) && pulseData.squads.length === 4);
  assert.ok(Array.isArray(pulseData.topCreators) && pulseData.topCreators.length >= 2);
});

test('Free-Tier D1 Live Chat: cursor polling (?after_id=), 2s rate limit (429), +2 XP cap, emoji reaction toggling, and Admin-only delete', async () => {
  const { db } = createFreshTestDb();
  const guest = makeSession(null);
  const userA = makeSession('chat_u1', { username: 'gojo_tamil' });
  const userB = makeSession('chat_u2', { username: 'tanjiro_hindi' });
  const admin = makeSession('chat_admin', { username: 'mod_anidub', isAdmin: true });

  let fakeNow = Date.parse('2026-06-15T10:00:00.000Z');
  const getNow = () => fakeNow;

  // 1. Send message #1 -> 201 + 2 XP
  const m1Res = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/chat/Tamil', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Solo Leveling Tamil dub is fire!' }),
    }),
    userA,
    getNow
  );
  assert.equal(m1Res.status, 201);
  const m1Data = (await m1Res.json()) as any;
  assert.equal(m1Data.xpAwarded, 2);
  const msg1Id = m1Data.message.id;
  assert.ok(msg1Id > 0);

  // 2. Immediate second message within 2s -> 429 rate limited
  fakeNow += 500;
  const spamRes = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/chat/Tamil', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Too fast message!' }),
    }),
    userA,
    getNow
  );
  assert.equal(spamRes.status, 429);

  // 3. After 2.5s -> message #2 succeeds
  fakeNow += 2500;
  const m2Res = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/chat/Tamil', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Agreed! Episode 7 voice acting was peak.', reply_to_id: msg1Id }),
    }),
    userB,
    getNow
  );
  assert.equal(m2Res.status, 201);
  const m2Data = (await m2Res.json()) as any;
  const msg2Id = m2Data.message.id;
  assert.ok(msg2Id > msg1Id);

  // 4. Cursor polling (?after_id=msg1Id) returns ONLY msg2
  const pollRes = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/chat/Tamil?after_id=${msg1Id}`),
    userA,
    getNow
  );
  assert.equal(pollRes.status, 200);
  const pollData = (await pollRes.json()) as any;
  assert.equal(pollData.messages.length, 1);
  assert.equal(pollData.messages[0].id, msg2Id);
  assert.equal(pollData.messages[0].replyTo?.id, msg1Id);

  // 5. Emoji reaction toggling
  const badEmoji = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/chat/messages/${msg1Id}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji: '🤡' }),
    }),
    userA,
    getNow
  );
  assert.equal(badEmoji.status, 400);

  const reactA1 = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/chat/messages/${msg1Id}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji: '🔥' }),
    }),
    userA,
    getNow
  );
  assert.equal(reactA1.status, 200);
  const rA1 = (await reactA1.json()) as any;
  assert.equal(rA1.reacted, true);
  assert.equal(rA1.reactions['🔥'].count, 1);
  assert.equal(rA1.reactions['🔥'].reacted, true);

  const reactB1 = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/chat/messages/${msg1Id}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji: '🔥' }),
    }),
    userB,
    getNow
  );
  const rB1 = (await reactB1.json()) as any;
  assert.equal(rB1.reactions['🔥'].count, 2);

  // User A clicks 🔥 again -> toggles OFF (count drops to 1, reacted=false)
  const reactA2 = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/chat/messages/${msg1Id}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji: '🔥' }),
    }),
    userA,
    getNow
  );
  const rA2 = (await reactA2.json()) as any;
  assert.equal(rA2.reacted, false);
  assert.equal(rA2.reactions['🔥'].count, 1);
  assert.equal(rA2.reactions['🔥'].reacted, false);

  // 6. Admin delete enforcement: non-admin -> 403, admin -> 200
  const nonAdminDel = await callPhase2(
    db,
    new Request(`https://anidub.in/api/admin/community/chat/messages/${msg2Id}`, {
      method: 'DELETE',
    }),
    userA,
    getNow
  );
  assert.equal(nonAdminDel.status, 403);

  const adminDel = await callPhase2(
    db,
    new Request(`https://anidub.in/api/admin/community/chat/messages/${msg2Id}`, {
      method: 'DELETE',
    }),
    admin,
    getNow
  );
  assert.equal(adminDel.status, 200);

  const afterDelRes = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/chat/Tamil'),
    guest,
    getNow
  );
  const afterDelData = (await afterDelRes.json()) as any;
  assert.equal(afterDelData.messages.some((m: any) => m.id === msg2Id), false);
});

test('Legacy 0003_add_chat_messages.sql compatibility: additive ALTER TABLE preserves legacy table and inserts cleanly', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const sql03 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0003_add_chat_messages.sql'),
    'utf-8'
  );
  const sql12 = fs.readFileSync(
    path.resolve(process.cwd(), 'migrations/0012_community_hub_phase1.sql'),
    'utf-8'
  );
  sqlite.exec(sql03);
  sqlite.exec(sql12);
  const db = createSqliteD1Adapter(sqlite);
  const userA = makeSession('legacy_u1', { username: 'legacy_fan' });

  const postRes = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/chat/Global', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Hello from legacy schema!' }),
    }),
    userA
  );
  assert.equal(postRes.status, 201);
  const postData = (await postRes.json()) as any;
  assert.equal(postData.message.content, 'Hello from legacy schema!');
});

test('Legal Watch Party: Host-Only Sync Enforcement (403 for non-host), drift-free timer calculation, and room ending', async () => {
  const { db } = createFreshTestDb();
  const host = makeSession('wp_host', { username: 'host_senpai' });
  const viewer = makeSession('wp_viewer', { username: 'guest_viewer' });

  let fakeNow = Date.parse('2026-06-15T12:00:00.000Z');
  const getNow = () => fakeNow;

  // 1. Host creates Watch Party
  const createRes = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/watch-parties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anime_title: 'Solo Leveling',
        episode_label: 'Season 2 • Episode 6',
        ott_platform: 'Crunchyroll',
      }),
    }),
    host,
    getNow
  );
  assert.equal(createRes.status, 201);
  const createData = (await createRes.json()) as any;
  const partyId = createData.watchParty.id;
  assert.equal(createData.watchParty.hostId, 'wp_host');
  assert.equal(createData.watchParty.chatRoomId, `party:${partyId}`);

  // 2. Non-host attempts to pause/seek -> 403 Forbidden!
  const hijackAttempt = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/watch-parties/${partyId}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playback_seconds: 500, is_playing: false }),
    }),
    viewer,
    getNow
  );
  assert.equal(hijackAttempt.status, 403);

  // 3. Host seeks to 120s and pauses -> 200 OK
  const hostPause = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/watch-parties/${partyId}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playback_seconds: 120, is_playing: false }),
    }),
    host,
    getNow
  );
  assert.equal(hostPause.status, 200);
  const pauseData = (await hostPause.json()) as any;
  assert.equal(pauseData.watchParty.playbackSeconds, 120);
  assert.equal(pauseData.watchParty.isPlaying, false);

  // 4. Advance time by 30s while paused -> currentSeconds stays 120s
  fakeNow += 30_000;
  const listPaused = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/watch-parties'),
    viewer,
    getNow
  );
  const pausedListData = (await listPaused.json()) as any;
  assert.equal(pausedListData.watchParties[0].currentSeconds, 120);

  // 5. Host resumes playing at 120s; 45s later -> currentSeconds === 165s
  await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/watch-parties/${partyId}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playback_seconds: 120, is_playing: true }),
    }),
    host,
    getNow
  );
  fakeNow += 45_000;
  const listPlaying = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/watch-parties'),
    viewer,
    getNow
  );
  const playingListData = (await listPlaying.json()) as any;
  assert.equal(playingListData.watchParties[0].currentSeconds, 165);
  assert.equal(
    computeLivePlaybackSeconds(120, true, '2026-06-15T12:00:30.000Z', fakeNow),
    165
  );

  // 6. Host ends party -> no longer listed as active
  const endRes = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/watch-parties/${partyId}/sync`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: false }),
    }),
    host,
    getNow
  );
  assert.equal(endRes.status, 200);

  const afterEnd = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/watch-parties'),
    viewer,
    getNow
  );
  const afterEndData = (await afterEnd.json()) as any;
  assert.equal(afterEndData.watchParties.length, 0);
});

test('Iconic Dub Dialogues & Squad Leaderboard live D1 persistence', async () => {
  const { db } = createFreshTestDb();
  const userA = makeSession('dlg_u1', { username: 'madras_otaku' });

  // Update squad via Phase 1 profile route
  await callPhase1(db, new Request('https://anidub.in/api/profiles/me'), userA);
  await callPhase1(
    db,
    new Request('https://anidub.in/api/profiles/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ squad_id: 'hindi-hashira' }),
    }),
    userA
  );

  // Submit dialogue (+10 XP)
  const createRes = await callPhase2(
    db,
    new Request('https://anidub.in/api/community/dialogues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anime_title: 'Solo Leveling',
        language: 'Tamil',
        quote_text: 'Ezhunthiru! — Arise in Tamil hit differently!',
      }),
    }),
    userA
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as any;
  assert.equal(created.xpAwarded, 10);
  const dlgId = created.dialogue.id;

  // Toggle upvote OFF then ON
  const voteOff = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/dialogues/${dlgId}/vote`, { method: 'POST' }),
    userA
  );
  const voteOffData = (await voteOff.json()) as any;
  assert.equal(voteOffData.hasUpvoted, false);
  assert.equal(voteOffData.upvotesCount, 0);

  const voteOn = await callPhase2(
    db,
    new Request(`https://anidub.in/api/community/dialogues/${dlgId}/vote`, { method: 'POST' }),
    userA
  );
  const voteOnData = (await voteOn.json()) as any;
  assert.equal(voteOnData.hasUpvoted, true);
  assert.equal(voteOnData.upvotesCount, 1);

  // Squad leaderboard reflects hindi-hashira real D1 member & XP
  const sqRes = await callPhase2(db, new Request('https://anidub.in/api/community/squads'), userA);
  assert.equal(sqRes.status, 200);
  const sqData = (await sqRes.json()) as any;
  const hindiSquad = sqData.squads.find((s: any) => s.id === 'hindi-hashira');
  assert.ok(hindiSquad);
  assert.equal(hindiSquad.membersCount, 1);
  assert.ok(hindiSquad.totalXp >= 110);
});

test('Dynamic SEO Hub Sitemap & Edge HTMLRewriter meta injection for /dubs/:lang, /ott/:platform/:lang, and /free-dubbed-anime', async () => {
  const { sqlite, db } = createFreshTestDb();
  sqlite
    .prepare(
      `INSERT INTO anime (title, slug, releaseYear, languages, platform, type, rating, popularity, is_published, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'published')`
    )
    .run('Solo Leveling', 'solo-leveling', 2024, 'Tamil, Hindi, Telugu', 'Crunchyroll', 'TV', 8.9, 98);
  sqlite
    .prepare(
      `INSERT INTO anime (title, slug, releaseYear, languages, platform, type, rating, popularity, is_published, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'published')`
    )
    .run('Spy x Family', 'spy-x-family', 2022, 'Hindi, Tamil', 'Muse India', 'TV', 8.5, 90);

  // 1. Sitemap includes canonical SEO hub routes + published anime without duplicate aliases
  const xml = buildDynamicSitemapXml(
    [{ id: 1, slug: 'solo-leveling', created_at: '2026-06-01T00:00:00Z' }],
    'https://anidub.in'
  );
  assert.match(xml, /https:\/\/anidub\.in\/free-dubbed-anime/);
  assert.match(xml, /https:\/\/anidub\.in\/tamil-dubbed-anime/);
  assert.equal(xml.includes('https://anidub.in/dubs/tamil'), false);
  assert.equal(xml.includes('https://anidub.in/dubbed-anime/tamil'), false);
  assert.match(xml, /https:\/\/anidub\.in\/ott\/crunchyroll\/tamil/);
  assert.match(xml, /https:\/\/anidub\.in\/ott\/jiohotstar\/hindi/);
  assert.match(xml, /https:\/\/anidub\.in\/anime\/solo-leveling/);

  // 2. Edge SEO meta resolver enriches /ott/crunchyroll/tamil with live D1 count
  const baseHtml = new Response(
    '<!doctype html><html><head><title>Default</title><meta name="description" content="Default" /><link rel="canonical" href="https://anidub.in/" /><script type="application/ld+json">{}</script></head><body><div id="root"></div></body></html>',
    { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
  );

  class MockRewriter {
    private rules: Array<{ selector: string; handler: any }> = [];
    on(selector: string, handler: any) {
      this.rules.push({ selector, handler });
      return this;
    }
    transform(response: Response) {
      const p = response.text().then((html) => {
        let out = html;
        for (const { selector, handler } of this.rules) {
          if (!handler?.element) continue;
          if (selector === 'title') {
            out = out.replace(/<title>[\s\S]*?<\/title>/i, () => {
              let inner = '';
              handler.element({ setInnerContent: (v: string) => { inner = v; }, setAttribute() {} });
              return `<title>${inner}</title>`;
            });
          } else if (selector === 'meta[name="description"]') {
            out = out.replace(/<meta name="description"[^>]*>/i, (tag) => {
              let updated = tag;
              handler.element({
                setInnerContent() {},
                setAttribute: (n: string, v: string) => {
                  updated = updated.replace(new RegExp(`${n}="[^"]*"`), `${n}="${v}"`);
                },
              });
              return updated;
            });
          } else if (selector === 'link[rel="canonical"]') {
            out = out.replace(/<link rel="canonical"[^>]*>/i, (tag) => {
              let updated = tag;
              handler.element({
                setInnerContent() {},
                setAttribute: (n: string, v: string) => {
                  updated = updated.replace(new RegExp(`${n}="[^"]*"`), `${n}="${v}"`);
                },
              });
              return updated;
            });
          } else if (selector === 'script[type="application/ld+json"]') {
            out = out.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i, () => {
              let inner = '';
              handler.element({ setInnerContent: (v: string) => { inner = v; }, setAttribute() {} });
              return `<script type="application/ld+json">${inner}</script>`;
            });
          }
        }
        return out;
      });
      return new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(new TextEncoder().encode(await p));
            controller.close();
          },
        }),
        { status: response.status, headers: response.headers }
      );
    }
  }

  const seoRes = await resolveDubHubSeoResponse({
    request: new Request('https://anidub.in/ott/crunchyroll/tamil'),
    db,
    baseHtmlResponse: baseHtml,
    RewriterCtor: MockRewriter as any,
  });
  const html = await seoRes.text();
  assert.match(html, /Crunchyroll Tamil Dubbed Anime List/i);
  assert.match(html, /1\+ verified titles/i);
  assert.match(html, /"numberOfItems":1/);
  assert.match(html, /https:\/\/anidub\.in\/ott\/crunchyroll\/tamil/);
});
