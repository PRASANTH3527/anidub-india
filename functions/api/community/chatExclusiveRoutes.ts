import {
  getAuth as defaultGetAuth,
  getAdminAuth as defaultGetAdminAuth,
  type VerifiedClerkSession,
  type EnvBindings,
} from '../../../src/utils/auth';
import {
  type D1DatabaseLike,
  type RouteContext,
  getErrorMessage,
  unwrapRawD1,
  withLazySchemaRecovery,
} from '../../../src/server/routes/shared';
import { sanitizePlainText } from '../../../src/utils/securitySanitizer';
import {
  type ChatReliabilityDeps,
  ensureChatReliabilitySchema,
  ensureMinimalProfile,
  getViewerBlockedSet,
  hydrateChatMessages,
  isRowBlockedByViewer,
  legacyChatSchemaCache,
  sanitizeRoomId,
} from './chatReliabilityRoutes';
import { fanOutDubUpdateNotifications } from '../social/dmAndNotificationRoutes';

export const SUPPORTED_TRANSLATION_LANGS: Record<string, { code: string; label: string }> = {
  en: { code: 'en', label: 'English' },
  english: { code: 'en', label: 'English' },
  ta: { code: 'ta', label: 'Tamil' },
  tamil: { code: 'ta', label: 'Tamil' },
  hi: { code: 'hi', label: 'Hindi' },
  hindi: { code: 'hi', label: 'Hindi' },
  te: { code: 'te', label: 'Telugu' },
  telugu: { code: 'te', label: 'Telugu' },
  ml: { code: 'ml', label: 'Malayalam' },
  malayalam: { code: 'ml', label: 'Malayalam' },
  kn: { code: 'kn', label: 'Kannada' },
  kannada: { code: 'kn', label: 'Kannada' },
  bn: { code: 'bn', label: 'Bengali' },
  bengali: { code: 'bn', label: 'Bengali' },
};

function sanitizeText(raw: unknown, maxLen: number): string {
  return sanitizePlainText(raw, maxLen);
}

export function normalizeTranslationLang(raw: unknown): { code: string; label: string } | null {
  const key = String(raw || '')
    .trim()
    .toLowerCase();
  return SUPPORTED_TRANSLATION_LANGS[key] || null;
}

export function createChatExclusiveRouteHandler(deps?: ChatReliabilityDeps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const resolveAdminAuth = deps?.getAdminAuth || defaultGetAdminAuth;
  const getNowMs = deps?.now || (() => Date.now());

  return async function handleChatExclusiveRoutes(
    ctx: RouteContext
  ): Promise<Response | null> {
    const { request, env, url, path, method, jsonResponse } = ctx;

    const isExclusiveRoute =
      path === '/api/admin/community/dub-radar' ||
      /^\/api\/admin\/community\/chat\/messages\/[^/]+\/pin$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+\/translate$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+\/save$/.test(path) ||
      path === '/api/community/chat/saved' ||
      /^\/api\/community\/chat\/[^/]+\/pinned$/.test(path) ||
      /^\/api\/community\/chat\/[^/]+\/threads\/[^/]+$/.test(path) ||
      path === '/api/community/anime-threads' ||
      /^\/api\/community\/anime-threads\/[^/]+\/ensure$/.test(path) ||
      path === '/api/community/mentions/search';

    if (!isExclusiveRoute) {
      return null;
    }

    if (!env.DB) {
      if (method === 'GET') {
        if (path === '/api/community/anime-threads') {
          return jsonResponse({ ok: true, threads: [], catalogMatches: [] }, 200, request, {
            'Cache-Control': 'no-store',
          });
        }
        const pinnedMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/pinned$/);
        if (pinnedMatch) {
          const roomId = decodeURIComponent(pinnedMatch[1]);
          return jsonResponse({ ok: true, roomId, messages: [], pinnedMessages: [] }, 200, request, {
            'Cache-Control': 'no-store',
          });
        }
        const threadMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/threads\/([^/]+)$/);
        if (threadMatch) {
          return jsonResponse(
            { ok: true, roomId: decodeURIComponent(threadMatch[1]), parentId: Number(threadMatch[2]) || 0, replies: [] },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      }
      return jsonResponse(
        { error: 'Database binding unavailable' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const db = withLazySchemaRecovery(env.DB, ensureChatReliabilitySchema);

    // =========================================================================
    // 1. OFFICIAL DUB RADAR ANNOUNCEMENT (POST /api/admin/community/dub-radar)
    // =========================================================================
    if (path === '/api/admin/community/dub-radar' && method === 'POST') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Only verified AniDub editors can publish to Official Dub Radar.' },
          403,
          request
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const animeId = sanitizeText(body.anime_id ?? body.animeId, 80);
      if (!animeId) {
        return jsonResponse({ error: 'anime_id is required for Dub Radar updates.' }, 400, request);
      }

      // Look up verified catalog data from D1 anime table using native integer PK
      const catalogRow = /^\d+$/.test(animeId)
        ? await db
            .prepare(
              `SELECT id, title, slug, releaseYear, year, languages, platform, poster, cover_image
               FROM anime
               WHERE id = ?
               LIMIT 1`
            )
            .bind(Number(animeId))
            .first<Record<string, any>>()
            .catch(() => null)
        : null;

      const animeTitle = sanitizeText(
        body.anime_title ?? body.animeTitle ?? catalogRow?.title ?? '',
        160
      );
      if (!animeTitle) {
        return jsonResponse({ error: 'anime_title is required.' }, 400, request);
      }

      const language = sanitizeText(body.language ?? 'Hindi', 40);
      if (!language) {
        return jsonResponse({ error: 'language is required.' }, 400, request);
      }

      const seasonLabel = sanitizeText(
        body.season_label ?? body.seasonLabel ?? 'Season 1',
        60
      );
      const previousEps = Math.max(
        0,
        Number(body.previous_eps ?? body.previousEps ?? 0) || 0
      );
      const currentEps = Math.max(
        0,
        Number(body.current_eps ?? body.currentEps ?? previousEps) || 0
      );
      const totalEpsRaw = Number(body.total_eps ?? body.totalEps ?? 0) || 0;
      const totalEps = totalEpsRaw > 0 ? Math.max(currentEps, totalEpsRaw) : null;
      const platform = sanitizeText(
        body.platform ?? catalogRow?.platform ?? 'Crunchyroll',
        80
      );
      const customNote = sanitizeText(body.note ?? body.content ?? '', 300);

      const cardPayload = {
        type: 'dub_radar_update' as const,
        animeId,
        animeTitle,
        seasonLabel,
        language,
        previousEps,
        currentEps,
        totalEps,
        platform,
        poster: catalogRow?.cover_image || catalogRow?.poster || undefined,
        slug: catalogRow?.slug ? String(catalogRow.slug) : undefined,
      };

      const progressLabel = totalEps
        ? `${currentEps} / ${totalEps}`
        : `${currentEps} eps`;
      const prevLabel = totalEps
        ? `${previousEps} / ${totalEps}`
        : `${previousEps} eps`;
      const content =
        customNote ||
        `[Dub Radar] ${animeTitle} (${seasonLabel}) — ${language} Dub updated from ${prevLabel} to ${progressLabel} on ${platform}.`;

      const profile = await ensureMinimalProfile(db, adminSession);
      const nowIso = new Date(getNowMs()).toISOString();
      const rawDb = unwrapRawD1(db);
      const runLegacyInsert = () =>
        db
          .prepare(
            `INSERT INTO chat_messages (
              room_id, author_id, user, text, content, attached_anime_id,
              card_payload_json, reactions_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`
          )
          .bind(
            'DubRadar',
            adminSession.userId,
            profile.handle,
            content,
            content,
            animeId,
            JSON.stringify(cardPayload),
            nowIso,
            nowIso
          )
          .run();

      let insertRes: { meta?: { last_row_id?: number } };
      if (legacyChatSchemaCache.get(rawDb as unknown as object) === true) {
        insertRes = await runLegacyInsert();
      } else {
        try {
          insertRes = await db
            .prepare(
              `INSERT INTO chat_messages (
                room_id, author_id, content, attached_anime_id,
                card_payload_json, reactions_json, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, '{}', ?, ?)`
            )
            .bind(
              'DubRadar',
              adminSession.userId,
              content,
              animeId,
              JSON.stringify(cardPayload),
              nowIso,
              nowIso
            )
            .run();
        } catch (insertErr) {
          if (getErrorMessage(insertErr).toLowerCase().includes('not null constraint failed')) {
            await ensureChatReliabilitySchema(rawDb);
            insertRes = await runLegacyInsert();
          } else {
            throw insertErr;
          }
        }
      }

      let newId = Number(insertRes?.meta?.last_row_id || 0);
      if (!newId) {
        const lastRow = await db
          .prepare(
            `SELECT id FROM chat_messages WHERE room_id = 'DubRadar' AND author_id = ? ORDER BY id DESC LIMIT 1`
          )
          .bind(adminSession.userId)
          .first<{ id: number }>();
        newId = Number(lastRow?.id || 1);
      }

      await fanOutDubUpdateNotifications(db, {
        actorId: adminSession.userId,
        animeId,
        animeTitle,
        language,
        platform,
        episodeNumber: currentEps,
        nowIso,
      });

      const [hydrated] = await hydrateChatMessages(
        db,
        [
          {
            id: newId,
            room_id: 'DubRadar',
            author_id: adminSession.userId,
            author_handle: profile.handle,
            author_display_name: profile.display_name,
            author_avatar_url: profile.avatar_url,
            author_squad_id: profile.squad_id || 'tamil-shinobi',
            author_xp: Number(profile.xp || 100),
            content,
            attached_anime_id: animeId,
            card_payload_json: JSON.stringify(cardPayload),
            reactions_json: '{}',
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        'DubRadar',
        adminSession.userId
      );

      return jsonResponse(
        {
          ok: true,
          message: hydrated,
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 2. ON-DEMAND CACHED WORKERS AI TRANSLATION (POST /api/community/chat/messages/:id/translate)
    // =========================================================================
    const translateMatch = path.match(/^\/api\/community\/chat\/messages\/([^/]+)\/translate$/);
    if (translateMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required to translate chat messages.' },
          401,
          request
        );
      }

      const msgId = Number(decodeURIComponent(translateMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }

      const normalizedLang = normalizeTranslationLang(
        body.target_lang ?? body.targetLang ?? 'en'
      );
      if (!normalizedLang) {
        return jsonResponse(
          {
            error:
              'Unsupported target_lang. Allowed: en, ta, hi, te, ml, kn, bn.',
          },
          400,
          request
        );
      }

      const msgRow = await db
        .prepare(`SELECT * FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<Record<string, any>>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }
      if (msgRow.deleted_at) {
        return jsonResponse(
          { error: 'Cannot translate a deleted message.' },
          400,
          request
        );
      }

      const originalText = String(msgRow.content || msgRow.text || '').trim();
      if (!originalText) {
        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            targetLang: normalizedLang.code,
            targetLangLabel: normalizedLang.label,
            translated_text: '',
            translatedText: '',
            cached: false,
            fallback: true,
          },
          200,
          request
        );
      }

      // 1. Cache-First D1 lookup
      const cachedRow = await db
        .prepare(
          `SELECT translated_text, created_at
           FROM chat_message_translations
           WHERE message_id = ? AND target_lang = ?
           LIMIT 1`
        )
        .bind(msgId, normalizedLang.code)
        .first<{ translated_text?: string; created_at?: string }>()
        .catch(() => null);

      if (cachedRow && cachedRow.translated_text) {
        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            targetLang: normalizedLang.code,
            targetLangLabel: normalizedLang.label,
            translated_text: cachedRow.translated_text,
            translatedText: cachedRow.translated_text,
            cached: true,
            fallback: false,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // 2. On-Demand Workers AI translation
      const aiBinding = (env as any)?.AI;
      if (!aiBinding || typeof aiBinding.run !== 'function') {
        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            targetLang: normalizedLang.code,
            targetLangLabel: normalizedLang.label,
            translated_text: originalText,
            translatedText: originalText,
            cached: false,
            fallback: true,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      try {
        const aiResult = await aiBinding.run('@cf/meta/m2m100-1.2b', {
          text: originalText.slice(0, 800),
          source_lang: 'en',
          target_lang: normalizedLang.code,
        });

        const translatedText = sanitizeText(
          aiResult?.translated_text ||
            aiResult?.response ||
            (typeof aiResult === 'string' ? aiResult : ''),
          1200
        );

        if (!translatedText) {
          return jsonResponse(
            {
              ok: true,
              messageId: msgId,
              targetLang: normalizedLang.code,
              targetLangLabel: normalizedLang.label,
              translated_text: originalText,
              translatedText: originalText,
              cached: false,
              fallback: true,
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const nowIso = new Date(getNowMs()).toISOString();
        await db
          .prepare(
            `INSERT OR REPLACE INTO chat_message_translations (
              message_id, target_lang, translated_text, created_at
            ) VALUES (?, ?, ?, ?)`
          )
          .bind(msgId, normalizedLang.code, translatedText, nowIso)
          .run();

        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            targetLang: normalizedLang.code,
            targetLangLabel: normalizedLang.label,
            translated_text: translatedText,
            translatedText,
            cached: false,
            fallback: false,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch {
        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            targetLang: normalizedLang.code,
            targetLangLabel: normalizedLang.label,
            translated_text: originalText,
            translatedText: originalText,
            cached: false,
            fallback: true,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 3. LAZY ANIME DISCUSSION THREADS (GET /api/community/anime-threads, POST /api/community/anime-threads/:animeId/ensure)
    // =========================================================================
    if (path === '/api/community/anime-threads' && method === 'GET') {
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 25) || 25));
      const searchQ = sanitizeText(url.searchParams.get('q') || '', 80);

      // Fetch paginated threads FIRST, then batch-hydrate anime rows by native INTEGER id
      const res = await db
        .prepare(
          `SELECT anime_id, room_id, last_message_at, message_count, created_at
           FROM anime_discussion_threads
           ORDER BY COALESCE(last_message_at, created_at) DESC
           LIMIT ?`
        )
        .bind(limit)
        .all<Record<string, any>>()
        .catch(() => ({ results: [] }));

      const threadRows = res?.results || [];
      const threadAnimeIds = Array.from(
        new Set(
          threadRows
            .map((r) => String(r.anime_id || '').trim())
            .filter((v) => /^\d+$/.test(v))
            .map((v) => Number(v))
        )
      );
      const animeByThreadId = new Map<string, Record<string, any>>();
      if (threadAnimeIds.length > 0) {
        const ph = threadAnimeIds.map(() => '?').join(', ');
        const aRes = await db
          .prepare(
            `SELECT id, title, slug, releaseYear, year, languages, platform, poster, cover_image
             FROM anime
             WHERE id IN (${ph})`
          )
          .bind(...threadAnimeIds)
          .all<Record<string, any>>()
          .catch(() => ({ results: [] }));
        for (const a of aRes?.results || []) {
          animeByThreadId.set(String(a.id), a);
        }
      }

      const threads = threadRows.map((r) => {
        const a = animeByThreadId.get(String(r.anime_id || '').trim());
        return {
          animeId: String(r.anime_id || ''),
          roomId: String(r.room_id || `anime:${r.anime_id}`),
          title: String(a?.title || `Anime #${r.anime_id}`),
          slug: a?.slug ? String(a.slug) : undefined,
          year: Number(a?.releaseYear || a?.year || 2024),
          languages: String(a?.languages || '')
            .split(/[,|]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 6),
          platform: a?.platform ? String(a.platform) : undefined,
          poster: a?.cover_image || a?.poster || undefined,
          messageCount: Math.max(0, Number(r.message_count || 0)),
          lastMessageAt: r.last_message_at ? String(r.last_message_at) : null,
          createdAt: String(r.created_at || new Date().toISOString()),
        };
      });

      let catalogMatches: Array<Record<string, any>> = [];
      if (searchQ.length >= 2) {
        const likePattern = `%${searchQ.toLowerCase()}%`;
        const catRes = await db
          .prepare(
            `SELECT id, title, slug, releaseYear, year, languages, platform, poster, cover_image
             FROM anime
             WHERE LOWER(COALESCE(title, '')) LIKE ?
             ORDER BY id DESC
             LIMIT 10`
          )
          .bind(likePattern)
          .all<Record<string, any>>()
          .catch(() => ({ results: [] }));

        catalogMatches = (catRes?.results || []).map((a) => ({
          animeId: String(a.id),
          roomId: `anime:${a.id}`,
          title: String(a.title || `Anime #${a.id}`),
          slug: a.slug ? String(a.slug) : undefined,
          year: Number(a.releaseYear || a.year || 2024),
          languages: String(a.languages || '')
            .split(/[,|]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 6),
          platform: a.platform ? String(a.platform) : undefined,
          poster: a.cover_image || a.poster || undefined,
        }));
      }

      return jsonResponse(
        {
          ok: true,
          threads,
          catalogMatches,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const ensureThreadMatch = path.match(/^\/api\/community\/anime-threads\/([^/]+)\/ensure$/);
    if (ensureThreadMatch && method === 'POST') {
      const animeId = sanitizeText(decodeURIComponent(ensureThreadMatch[1]), 80);
      if (!animeId) {
        return jsonResponse({ error: 'Invalid animeId.' }, 400, request);
      }

      const roomId = `anime:${animeId}`;
      const nowIso = new Date(getNowMs()).toISOString();

      await db
        .prepare(
          `INSERT INTO anime_discussion_threads (
            anime_id, room_id, last_message_at, message_count, created_at
          ) VALUES (?, ?, ?, 0, ?)
          ON CONFLICT(anime_id) DO NOTHING`
        )
        .bind(animeId, roomId, nowIso, nowIso)
        .run()
        .catch(() => {});

      const row = await db
        .prepare(
          `SELECT anime_id, room_id, last_message_at, message_count, created_at
           FROM anime_discussion_threads
           WHERE anime_id = ?
           LIMIT 1`
        )
        .bind(animeId)
        .first<Record<string, any>>()
        .catch(() => null);

      const catalogFallback = /^\d+$/.test(animeId)
        ? await db
            .prepare(
              `SELECT id, title, slug, releaseYear, year, languages, platform, poster, cover_image
               FROM anime WHERE id = ? LIMIT 1`
            )
            .bind(Number(animeId))
            .first<Record<string, any>>()
            .catch(() => null)
        : null;

      const source = { ...row, ...catalogFallback };

      return jsonResponse(
        {
          ok: true,
          thread: {
            animeId,
            roomId,
            title: String(source?.title || `Anime #${animeId}`),
            slug: source?.slug ? String(source.slug) : undefined,
            year: Number(source?.releaseYear || source?.year || 2024),
            languages: String(source?.languages || '')
              .split(/[,|]/)
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 6),
            platform: source?.platform ? String(source.platform) : undefined,
            poster: source?.cover_image || source?.poster || undefined,
            messageCount: Math.max(0, Number(row?.message_count || 0)),
            lastMessageAt: row?.last_message_at ? String(row.last_message_at) : nowIso,
            createdAt: String(row?.created_at || nowIso),
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 4. NESTED THREAD REPLIES (GET /api/community/chat/:roomId/threads/:rootId)
    // =========================================================================
    const threadRepliesMatch = path.match(
      /^\/api\/community\/chat\/([^/]+)\/threads\/([^/]+)$/
    );
    if (threadRepliesMatch && method === 'GET') {
      const roomId = sanitizeRoomId(decodeURIComponent(threadRepliesMatch[1]));
      const rootId = Number(decodeURIComponent(threadRepliesMatch[2]));
      if (!Number.isInteger(rootId) || rootId <= 0) {
        return jsonResponse({ error: 'Invalid thread root message ID.' }, 400, request);
      }

      const viewer = await resolveAuth(request, env).catch(() => null);
      const viewerUserId = viewer?.authenticated ? viewer.userId : null;
      const blockedSet = await getViewerBlockedSet(db, viewerUserId);

      const res = await db
        .prepare(
          `SELECT m.*,
                  u.handle as author_handle,
                  u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url,
                  u.squad_id as author_squad_id,
                  u.xp as author_xp
           FROM chat_messages m
           LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
           WHERE m.room_id = ?
             AND (m.id = ? OR m.thread_root_id = ? OR m.reply_to_id = ?)
           ORDER BY m.id ASC
           LIMIT 100`
        )
        .bind(roomId, rootId, rootId, rootId)
        .all<Record<string, any>>();

      const filteredRows = (res?.results || []).filter(
        (r) => !isRowBlockedByViewer(r, blockedSet)
      );
      const messages = await hydrateChatMessages(db, filteredRows, roomId, viewerUserId);
      const rootMessage = messages.find((m) => m.id === rootId) || null;
      const replies = messages.filter((m) => m.id !== rootId);

      return jsonResponse(
        {
          ok: true,
          roomId,
          rootId,
          rootMessage,
          replies,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 5. PINNED MESSAGES (PATCH /api/admin/community/chat/messages/:id/pin, GET /api/community/chat/:roomId/pinned)
    // =========================================================================
    const adminPinMatch = path.match(
      /^\/api\/admin\/community\/chat\/messages\/([^/]+)\/pin$/
    );
    if (adminPinMatch && method === 'PATCH') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Admin access required to pin or unpin messages.' },
          403,
          request
        );
      }

      const msgId = Number(decodeURIComponent(adminPinMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      const msgRow = await db
        .prepare(
          `SELECT m.*,
                  u.handle as author_handle,
                  u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url,
                  u.squad_id as author_squad_id,
                  u.xp as author_xp
           FROM chat_messages m
           LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
           WHERE m.id = ? LIMIT 1`
        )
        .bind(msgId)
        .first<Record<string, any>>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }
      if (msgRow.deleted_at) {
        return jsonResponse({ error: 'Cannot pin a deleted message.' }, 400, request);
      }

      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }

      const currentPinned = Number(msgRow.is_pinned || 0) === 1;
      const nextPinned =
        body.is_pinned !== undefined
          ? Boolean(body.is_pinned)
          : body.isPinned !== undefined
            ? Boolean(body.isPinned)
            : !currentPinned;

      const nowIso = new Date(getNowMs()).toISOString();
      const pinnedInt = nextPinned ? 1 : 0;
      const pinnedBy = nextPinned ? adminSession.userId : null;
      const pinnedAt = nextPinned ? nowIso : null;

      await db
        .prepare(
          `UPDATE chat_messages
           SET is_pinned = ?, pinned_by = ?, pinned_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .bind(pinnedInt, pinnedBy, pinnedAt, nowIso, msgId)
        .run();

      const [hydrated] = await hydrateChatMessages(
        db,
        [
          {
            ...msgRow,
            is_pinned: pinnedInt,
            pinned_by: pinnedBy,
            pinned_at: pinnedAt,
            updated_at: nowIso,
          },
        ],
        String(msgRow.room_id || 'Global'),
        adminSession.userId
      );

      return jsonResponse(
        {
          ok: true,
          messageId: msgId,
          isPinned: nextPinned,
          message: hydrated,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const roomPinnedMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/pinned$/);
    if (roomPinnedMatch && method === 'GET') {
      const roomId = sanitizeRoomId(decodeURIComponent(roomPinnedMatch[1]));
      const viewer = await resolveAuth(request, env).catch(() => null);
      const viewerUserId = viewer?.authenticated ? viewer.userId : null;
      const blockedSet = await getViewerBlockedSet(db, viewerUserId);

      const res = await db
        .prepare(
          `SELECT m.*,
                  u.handle as author_handle,
                  u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url,
                  u.squad_id as author_squad_id,
                  u.xp as author_xp
           FROM chat_messages m
           LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
           WHERE m.room_id = ?
             AND m.is_pinned = 1
             AND m.deleted_at IS NULL
           ORDER BY COALESCE(m.pinned_at, m.created_at) DESC, m.id DESC
           LIMIT 20`
        )
        .bind(roomId)
        .all<Record<string, any>>();

      const filteredRows = (res?.results || []).filter(
        (r) => !isRowBlockedByViewer(r, blockedSet)
      );
      const messages = await hydrateChatMessages(db, filteredRows, roomId, viewerUserId);

      return jsonResponse(
        {
          ok: true,
          roomId,
          messages,
          pinnedMessages: messages,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 6. SAVED MESSAGES (GET /api/community/chat/saved, POST & DELETE /api/community/chat/messages/:id/save)
    // =========================================================================
    if (path === '/api/community/chat/saved' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required to view saved messages.' },
          401,
          request
        );
      }

      const res = await db
        .prepare(
          `SELECT m.*,
                  s.created_at as saved_at,
                  u.handle as author_handle,
                  u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url,
                  u.squad_id as author_squad_id,
                  u.xp as author_xp
           FROM chat_saved_messages s
           INNER JOIN chat_messages m ON m.id = s.message_id
           LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
           WHERE s.user_id = ?
             AND m.deleted_at IS NULL
           ORDER BY s.created_at DESC, m.id DESC
           LIMIT 50`
        )
        .bind(session.userId)
        .all<Record<string, any>>();

      const rows = res?.results || [];
      const hydrated = await hydrateChatMessages(db, rows, 'Global', session.userId);
      const messages = hydrated.map((m, idx) => ({
        ...m,
        isSaved: true,
        savedAt: rows[idx]?.saved_at || m.createdAt,
      }));

      return jsonResponse(
        {
          ok: true,
          messages,
          savedMessages: messages,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const saveMsgMatch = path.match(/^\/api\/community\/chat\/messages\/([^/]+)\/save$/);
    if (saveMsgMatch && (method === 'POST' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required to save messages.' },
          401,
          request
        );
      }

      const msgId = Number(decodeURIComponent(saveMsgMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      const msgRow = await db
        .prepare(`SELECT id, deleted_at FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<{ id: number; deleted_at?: string | null }>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }
      if (msgRow.deleted_at && method === 'POST') {
        return jsonResponse({ error: 'Cannot save a deleted message.' }, 400, request);
      }

      if (method === 'POST') {
        const nowIso = new Date(getNowMs()).toISOString();
        await db
          .prepare(
            `INSERT OR REPLACE INTO chat_saved_messages (user_id, message_id, created_at)
             VALUES (?, ?, ?)`
          )
          .bind(session.userId, msgId, nowIso)
          .run();

        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            isSaved: true,
            saved: true,
            savedAt: nowIso,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        await db
          .prepare(
            `DELETE FROM chat_saved_messages WHERE user_id = ? AND message_id = ?`
          )
          .bind(session.userId, msgId)
          .run();

        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            isSaved: false,
            saved: false,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 7. MENTIONS AUTOCOMPLETE (GET /api/community/mentions/search?q=...)
    // =========================================================================
    if (path === '/api/community/mentions/search' && method === 'GET') {
      const rawQ = sanitizeText(url.searchParams.get('q') || '', 40)
        .replace(/^@+/, '')
        .toLowerCase();

      let res: { results?: Array<Record<string, any>> };
      if (!rawQ) {
        res = await db
          .prepare(
            `SELECT clerk_user_id, handle, display_name, avatar_url, squad_id, xp
             FROM user_profiles
             ORDER BY xp DESC
             LIMIT 8`
          )
          .all<Record<string, any>>()
          .catch(() => ({ results: [] }));
      } else {
        const likePattern = `%${rawQ}%`;
        res = await db
          .prepare(
            `SELECT clerk_user_id, handle, display_name, avatar_url, squad_id, xp
             FROM user_profiles
             WHERE LOWER(handle) LIKE ? OR LOWER(display_name) LIKE ?
             ORDER BY
               CASE WHEN LOWER(handle) LIKE ? THEN 0 ELSE 1 END,
               xp DESC
             LIMIT 8`
          )
          .bind(likePattern, likePattern, `${rawQ}%`)
          .all<Record<string, any>>()
          .catch(() => ({ results: [] }));
      }

      const users = (res?.results || []).map((u) => ({
        userId: String(u.clerk_user_id || ''),
        handle: String(u.handle || ''),
        displayName: String(u.display_name || u.handle || 'AniDub Fan'),
        avatarUrl: u.avatar_url || undefined,
        squadId: String(u.squad_id || 'tamil-shinobi'),
        xp: Number(u.xp || 0),
      }));

      return jsonResponse(
        {
          ok: true,
          users,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    return null;
  };
}

export const handleChatExclusiveRoutes = createChatExclusiveRouteHandler();
