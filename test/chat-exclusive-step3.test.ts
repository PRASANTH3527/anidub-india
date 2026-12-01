import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createCommunityPhase2RouteHandler } from '../src/server/routes/communityPhase2Routes.ts';
import { createJsonResponder } from '../src/server/routes/shared.ts';
import type { VerifiedClerkSession } from '../src/utils/auth.ts';
import { evaluateEpisodeSpoilerShield } from '../src/components/community/chat/SpoilerGuard.tsx';

function createStep3D1Binding() {
  const sqlite = new DatabaseSync(':memory:');

  const m12 = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '0012_community_hub_phase1.sql'),
    'utf-8'
  );
  const m13 = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '0013_community_hub_phase2.sql'),
    'utf-8'
  );
  const m14 = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '0014_chat_reliability.sql'),
    'utf-8'
  );
  const m15 = fs.readFileSync(
    path.join(process.cwd(), 'migrations', '0015_chat_exclusive_features.sql'),
    'utf-8'
  );

  sqlite.exec(m12);
  sqlite.exec(m13);
  sqlite.exec(m14);
  sqlite.exec(m15);

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS anime (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      poster TEXT,
      platform TEXT,
      languages TEXT,
      status TEXT DEFAULT 'approved'
    );
    INSERT INTO anime (id, title, poster, platform, languages, status)
    VALUES ('solo-leveling', 'Solo Leveling', 'https://example.com/sl.jpg', 'Crunchyroll', 'Hindi, Tamil, Telugu', 'approved');
  `);

  function createStatement(sql: string, boundValues: any[] = []) {
    return {
      bind(...values: any[]) {
        return createStatement(sql, values);
      },
      async first<T = any>(): Promise<T | null> {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...boundValues);
        return (row as T) ?? null;
      },
      async all<T = any>(): Promise<{ results: T[] }> {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...boundValues);
        return { results: rows as T[] };
      },
      async run(): Promise<{ success: boolean; meta: { last_row_id: number; changes: number } }> {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...boundValues);
        return {
          success: true,
          meta: {
            last_row_id: Number(info.lastInsertRowid),
            changes: Number(info.changes),
          },
        };
      },
    };
  }

  return {
    prepare(sql: string) {
      return createStatement(sql);
    },
    async batch(statements: any[]) {
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
    _sqlite: sqlite,
  };
}

function makeSession(opts: {
  authenticated: boolean;
  userId: string | null;
  username: string | null;
  isAdmin: boolean;
}): VerifiedClerkSession {
  return {
    authenticated: opts.authenticated,
    isAuthenticated: opts.authenticated,
    userId: opts.userId,
    sessionId: opts.authenticated ? `sess_${opts.userId || 'anon'}` : null,
    email: opts.username ? `${opts.username}@anidub.test` : null,
    username: opts.username,
    isAdmin: opts.isAdmin,
    claims: null,
  };
}

function createTestCaller(db: any) {
  let activeAuth: VerifiedClerkSession = makeSession({
    authenticated: false,
    userId: null,
    username: null,
    isAdmin: false,
  });

  const handler = createCommunityPhase2RouteHandler({
    getAuth: async () => activeAuth,
    getAdminAuth: async () => activeAuth,
  });

  async function callApi(
    method: string,
    urlPath: string,
    options: {
      body?: unknown;
      session?: VerifiedClerkSession;
      aiBinding?: any;
    } = {}
  ) {
    if (options.session) {
      activeAuth = options.session;
    }

    const fullUrl = new URL(`https://anidub.test${urlPath}`);
    const request = new Request(fullUrl.toString(), {
      method,
      headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const envObj = {
      DB: db,
      AI: options.aiBinding,
    } as any;
    const res = await handler({
      request,
      env: envObj,
      url: fullUrl,
      path: fullUrl.pathname,
      method,
      jsonResponse: createJsonResponder(request, envObj),
    });

    assert.ok(res, `Expected handler to match ${method} ${urlPath}`);
    const json = await res!.json();
    return { status: res!.status, json };
  }

  return { callApi };
}

test('Step 3.1: Episode-Based Smart Spoiler Shield threshold logic', () => {
  // User watched up to Episode 5 -> Episode 8 spoiler should be masked
  const masked8 = evaluateEpisodeSpoilerShield({
    isSpoiler: true,
    spoilerAnimeId: 'solo-leveling',
    spoilerSeason: 1,
    spoilerEpisode: 8,
    spoilerShieldEnabled: true,
    isManuallyRevealed: false,
    userWatchedEpisode: 5,
  });
  assert.equal(masked8.shouldMask, true);
  assert.equal(masked8.isEpisodeSafe, false);
  assert.ok(masked8.maskHeadline.includes("You haven't reached Episode 8"));

  // User watched up to Episode 10 -> Episode 8 spoiler should auto-reveal safely
  const safe8 = evaluateEpisodeSpoilerShield({
    isSpoiler: true,
    spoilerAnimeId: 'solo-leveling',
    spoilerSeason: 1,
    spoilerEpisode: 8,
    spoilerShieldEnabled: true,
    isManuallyRevealed: false,
    userWatchedEpisode: 10,
  });
  assert.equal(safe8.shouldMask, false);
  assert.equal(safe8.isEpisodeSafe, true);
  assert.equal(safe8.safeBadgeLabel, 'Ep 8 safe');

  // Untracked anime progress (0 episodes watched) -> masks by default
  const untracked = evaluateEpisodeSpoilerShield({
    isSpoiler: true,
    spoilerAnimeId: 'solo-leveling',
    spoilerSeason: 1,
    spoilerEpisode: 3,
    spoilerShieldEnabled: true,
    isManuallyRevealed: false,
    userWatchedEpisode: 0,
  });
  assert.equal(untracked.shouldMask, true);
  assert.equal(untracked.maskSubtext, 'Not tracked in your library yet');
});

test('Step 3.2: Read-only #Dub Radar & #Announcements enforce 403 for non-admins and allow Admin Dub Radar cards', async () => {
  const db = createStep3D1Binding();
  const { callApi } = createTestCaller(db);

  const regularUser = makeSession({
    authenticated: true,
    userId: 'user_regular',
    username: 'fan_in',
    isAdmin: false,
  });
  const adminUser = makeSession({
    authenticated: true,
    userId: 'admin_1',
    username: 'anidub_editor',
    isAdmin: true,
  });

  // Non-admin cannot post directly to DubRadar or Announcements
  const forbiddenRadar = await callApi('POST', '/api/community/chat/DubRadar', {
    session: regularUser,
    body: { content: 'Fake dub drop!' },
  });
  assert.equal(forbiddenRadar.status, 403);

  const forbiddenAnnounce = await callApi('POST', '/api/community/chat/Announcements', {
    session: regularUser,
    body: { content: 'Fake announcement!' },
  });
  assert.equal(forbiddenAnnounce.status, 403);

  // Non-admin cannot call /api/admin/community/dub-radar
  const forbiddenAdminRadar = await callApi('POST', '/api/admin/community/dub-radar', {
    session: regularUser,
    body: {
      anime_id: 'solo-leveling',
      anime_title: 'Solo Leveling',
      season_label: 'Season 1',
      language: 'Hindi',
      previous_eps: 5,
      current_eps: 6,
      total_eps: 12,
      platform: 'Crunchyroll',
    },
  });
  assert.equal(forbiddenAdminRadar.status, 403);

  // Admin can publish structured Dub Radar card
  const published = await callApi('POST', '/api/admin/community/dub-radar', {
    session: adminUser,
    body: {
      anime_id: 'solo-leveling',
      anime_title: 'Solo Leveling',
      season_label: 'Season 1',
      language: 'Hindi',
      previous_eps: 5,
      current_eps: 6,
      total_eps: 12,
      platform: 'Crunchyroll',
    },
  });
  assert.equal(published.status, 201);
  assert.equal(published.json.message.roomId, 'DubRadar');
  assert.equal(published.json.message.cardPayload.type, 'dub_radar_update');
  assert.equal(published.json.message.cardPayload.animeId, 'solo-leveling');
  assert.equal(published.json.message.cardPayload.language, 'Hindi');
  assert.equal(published.json.message.cardPayload.currentEps, 6);
});

test('Step 3.3: On-Demand Regional Message Translation uses D1 cache first and falls back gracefully', async () => {
  const db = createStep3D1Binding();
  const { callApi } = createTestCaller(db);

  const userSession = makeSession({
    authenticated: true,
    userId: 'user_trans',
    username: 'translator_fan',
    isAdmin: false,
  });

  const msgRes = await callApi('POST', '/api/community/chat/general', {
    session: userSession,
    body: {
      content: 'Solo Leveling Hindi dub episode 8 was amazing!',
      spoiler_anime_id: 'solo-leveling',
      spoiler_season: 1,
      spoiler_episode: 8,
    },
  });
  assert.equal(msgRes.status, 201);
  const msgId = msgRes.json.message.id;
  assert.equal(msgRes.json.message.spoilerAnimeId, 'solo-leveling');
  assert.equal(msgRes.json.message.spoilerEpisode, 8);

  let aiCallCount = 0;
  const mockAi = {
    async run(_model: string, input: any) {
      aiCallCount += 1;
      return {
        translated_text: `[TA] ${input.text}`,
      };
    },
  };

  // First translation call hits Workers AI and caches in D1
  const firstTrans = await callApi(
    'POST',
    `/api/community/chat/messages/${msgId}/translate`,
    {
      session: userSession,
      aiBinding: mockAi,
      body: { target_lang: 'ta' },
    }
  );
  assert.equal(firstTrans.status, 200);
  assert.equal(firstTrans.json.cached, false);
  assert.equal(
    firstTrans.json.translatedText,
    '[TA] Solo Leveling Hindi dub episode 8 was amazing!'
  );
  assert.equal(aiCallCount, 1);

  // Second translation call for same message + target_lang hits D1 cache (0 extra AI calls)
  const secondTrans = await callApi(
    'POST',
    `/api/community/chat/messages/${msgId}/translate`,
    {
      session: userSession,
      aiBinding: mockAi,
      body: { target_lang: 'ta' },
    }
  );
  assert.equal(secondTrans.status, 200);
  assert.equal(secondTrans.json.cached, true);
  assert.equal(
    secondTrans.json.translatedText,
    '[TA] Solo Leveling Hindi dub episode 8 was amazing!'
  );
  assert.equal(aiCallCount, 1);

  // If Workers AI is unavailable for a new language ('hi'), graceful fallback returns original content without 500
  const fallbackTrans = await callApi(
    'POST',
    `/api/community/chat/messages/${msgId}/translate`,
    {
      session: userSession,
      aiBinding: undefined,
      body: { target_lang: 'hi' },
    }
  );
  assert.equal(fallbackTrans.status, 200);
  assert.equal(fallbackTrans.json.fallback, true);
  assert.equal(
    fallbackTrans.json.translatedText,
    'Solo Leveling Hindi dub episode 8 was amazing!'
  );
});

test('Step 3.4: Lazy Anime Threads, Nested Thread Replies, Pinned Messages, Saved Bookmarks & @Mentions', async () => {
  const db = createStep3D1Binding();
  const { callApi } = createTestCaller(db);

  const userSession = makeSession({
    authenticated: true,
    userId: 'user_1',
    username: 'arjun',
    isAdmin: false,
  });
  const adminSession = makeSession({
    authenticated: true,
    userId: 'admin_1',
    username: 'admin_mod',
    isAdmin: true,
  });

  // 1. Ensure lazy anime discussion thread
  const ensureThread = await callApi(
    'POST',
    '/api/community/anime-threads/solo-leveling/ensure',
    {
      session: userSession,
      body: { anime_title: 'Solo Leveling' },
    }
  );
  assert.equal(ensureThread.status, 200);
  assert.equal(ensureThread.json.thread.roomId, 'anime:solo-leveling');

  // 2. Post root message in anime:solo-leveling with @mention
  const rootMsgRes = await callApi('POST', '/api/community/chat/anime:solo-leveling', {
    session: userSession,
    body: {
      content: 'Hey @arjun what did you think of the Tamil dub?',
    },
  });
  assert.equal(rootMsgRes.status, 201);
  const rootMsgId = rootMsgRes.json.message.id;
  assert.deepEqual(rootMsgRes.json.message.mentions, ['arjun']);

  // 3. Post nested thread reply
  const replyRes = await callApi('POST', '/api/community/chat/anime:solo-leveling', {
    session: adminSession,
    body: {
      content: 'The Tamil voice acting for Sung Jinwoo is top tier!',
      thread_root_id: rootMsgId,
    },
  });
  assert.equal(replyRes.status, 201);
  assert.equal(replyRes.json.message.threadRootId, rootMsgId);

  // 4. Fetch thread replies
  const threadView = await callApi(
    'GET',
    `/api/community/chat/anime:solo-leveling/threads/${rootMsgId}`,
    { session: userSession }
  );
  assert.equal(threadView.status, 200);
  assert.equal(threadView.json.rootMessage.id, rootMsgId);
  assert.equal(threadView.json.replies.length, 1);
  assert.equal(
    threadView.json.replies[0].content,
    'The Tamil voice acting for Sung Jinwoo is top tier!'
  );

  // 5. Admin pins root message
  const pinRes = await callApi(
    'PATCH',
    `/api/admin/community/chat/messages/${rootMsgId}/pin`,
    {
      session: adminSession,
      body: { is_pinned: true },
    }
  );
  assert.equal(pinRes.status, 200);
  assert.equal(pinRes.json.isPinned, true);

  const pinnedList = await callApi(
    'GET',
    '/api/community/chat/anime:solo-leveling/pinned',
    { session: userSession }
  );
  assert.equal(pinnedList.status, 200);
  assert.equal(pinnedList.json.pinnedMessages.length, 1);
  assert.equal(pinnedList.json.pinnedMessages[0].id, rootMsgId);

  // 6. User bookmarks message and fetches saved messages
  const saveRes = await callApi(
    'POST',
    `/api/community/chat/messages/${rootMsgId}/save`,
    { session: userSession }
  );
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.json.saved, true);

  const savedList = await callApi('GET', '/api/community/chat/saved', {
    session: userSession,
  });
  assert.equal(savedList.status, 200);
  assert.equal(savedList.json.savedMessages.length, 1);
  assert.equal(savedList.json.savedMessages[0].id, rootMsgId);

  // 7. User removes bookmark
  const unsaveRes = await callApi(
    'DELETE',
    `/api/community/chat/messages/${rootMsgId}/save`,
    { session: userSession }
  );
  assert.equal(unsaveRes.status, 200);
  assert.equal(unsaveRes.json.saved, false);
});
