import {
  getAuth,
  getAdminAuth,
  verifyChatTokenDirect,
  extractExplicitChatToken,
  hasUrlQueryToken,
  validateAndRateLimitFeedback,
  extractClientIp,
} from '../../utils/auth';
import { buildVerifiedChatIdentity, validateChatSender } from '../../utils/chatIdentity';
import { buildRateLimitHeaders, checkChatRateLimit } from '../../utils/rateLimiter';
import { buildStructuredReportDescription } from '../../utils/adminOpsPro';
import {
  isLegacyReportFeedbackText,
  parseLegacyFeedbackReportRow,
} from '../../utils/feedbackTicketUtils';
import {
  ensureAnimeReportsTable,
  getErrorMessage,
  resolveTelegramCredentials,
  safeInternalErrorResponse,
  sendTelegramAlert,
  type RouteContext,
} from './shared';
import { sanitizePlainText, sanitizeSafeHttpUrl } from '../../utils/securitySanitizer';

function parseIssueTypesField(rawIssueTypes: unknown, fallbackIssueType: unknown): string[] {
  if (Array.isArray(rawIssueTypes)) {
    const list = rawIssueTypes.map((v) => String(v || '').trim()).filter(Boolean);
    if (list.length > 0) return list;
  }
  if (typeof rawIssueTypes === 'string' && rawIssueTypes.trim()) {
    const trimmed = rawIssueTypes.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const list = parsed.map((v) => String(v || '').trim()).filter(Boolean);
          if (list.length > 0) return list;
        }
      } catch {
        // fall through to delimiter split
      }
    }
    const split = trimmed.split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean);
    if (split.length > 0) return split;
  }
  const fallback = String(fallbackIssueType || '').trim();
  if (!fallback) return [];
  return fallback.split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean);
}

function escapeTelegramHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function handleCommunityRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse, waitUntil } = ctx;

  // 1. WebSocket Chat Handshake (/ws & /ws/api/chat/stream)
  // Authentication is performed via initial post-connect WS `{ type: 'auth', token }` frame (never URL ?token=).
  if (path === '/ws' || path === '/ws/api/chat/stream') {
    if (hasUrlQueryToken(request)) {
      return jsonResponse(
        {
          ok: false,
          code: 'URL_TOKEN_FORBIDDEN',
          error: 'Unauthorized: WebSocket authentication tokens must not be passed in URL query strings.',
        },
        401,
        request
      );
    }

    const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
    const isWsUpgrade = request.headers.get('Upgrade')?.toLowerCase() === 'websocket';

    if (authHeader || !isWsUpgrade) {
      const explicitWsToken = extractExplicitChatToken(request);
      const session = await verifyChatTokenDirect(explicitWsToken, env);
      if (!session.userId) {
        return jsonResponse({ error: session.error || 'Unauthorized: Active Clerk user session required for chat stream' }, 401, request);
      }

      const identity = buildVerifiedChatIdentity({
        userId: session.userId,
        username: session.username,
        email: session.email,
        isAdmin: session.isAdmin,
        claims: session.claims,
        clerkUser: session.clerkUser,
      });
      const requestedUsername = url.searchParams.get('username') || url.searchParams.get('user');
      if (requestedUsername) {
        const handshakeCheck = validateChatSender({
          claimedUsername: requestedUsername,
          identity,
          env,
        });
        if (!handshakeCheck.ok) {
          return jsonResponse(
            { ok: false, code: handshakeCheck.code, error: handshakeCheck.error },
            handshakeCheck.status,
            request
          );
        }
      }

      if (!isWsUpgrade) {
        return jsonResponse({ ok: true, userId: session.userId, username: identity?.username || null }, 200, request);
      }
    }

    if (env.CHAT_ROOM && typeof env.CHAT_ROOM.idFromName === 'function' && isWsUpgrade) {
      const roomId = env.CHAT_ROOM.idFromName('global-chat');
      const roomStub = env.CHAT_ROOM.get(roomId);
      return roomStub.fetch(request);
    }

    return jsonResponse(
      { ok: false, error: 'WebSocket Durable Object binding (CHAT_ROOM) unavailable.' },
      503,
      request
    );
  }

  // 2. Notifications Polling & SSE Stream
  if (path === '/api/notifications' && method === 'GET') {
    return jsonResponse({ success: true, notifications: [] }, 200, request, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/notifications/stream' && method === 'GET') {
    return jsonResponse(
      {
        ok: false,
        gone: true,
        error: 'Notifications SSE stream has been replaced by visibility-aware polling.',
      },
      410,
      request,
      {
        'Cache-Control': 'public, max-age=3600',
      }
    );
  }

  // 2b. GET /api/dub-updates & /api/dub-radar (Recent Verified Dub Updates Feed)
  if ((path === '/api/dub-updates' || path === '/api/dub-radar') && method === 'GET') {
    const rawLimit = parseInt(url.searchParams.get('limit') || '15', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 50) : 15;
    if (!env.DB) {
      return jsonResponse({ success: true, updates: [], data: [] }, 200, request);
    }
    try {
      const res = await env.DB.prepare(
        'SELECT id, anime_id, anime_title, update_type, summary, created_at FROM dub_updates ORDER BY id DESC LIMIT ?'
      )
        .bind(limit)
        .all();
      const updates = res.results || [];
      return jsonResponse({ success: true, count: updates.length, updates, data: updates }, 200, request, {
        'Cache-Control': 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
      });
    } catch (err) {
      const msg = getErrorMessage(err).toLowerCase();
      if (msg.includes('no such table')) {
        return jsonResponse({ success: true, count: 0, updates: [], data: [] }, 200, request);
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'dub-updates-get', {
        updates: [],
        data: [],
      });
    }
  }

  // 3. GET / POST /api/chat & /api/chat/messages
  if (path === '/api/chat' || path === '/api/chat/messages') {
    if (method === 'GET') {
      try {
        if (env.DB) {
          const rawLimit = parseInt(url.searchParams.get('limit') || '50', 10);
          const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
          const rawBeforeId = url.searchParams.get('beforeId') ?? url.searchParams.get('before_id');
          const parsedBeforeId = rawBeforeId ? parseInt(rawBeforeId, 10) : NaN;
          const beforeId = Number.isInteger(parsedBeforeId) && parsedBeforeId > 0 ? parsedBeforeId : null;
          const fetchLimit = limit + 1;

          let list: Record<string, unknown>[] = [];
          try {
            const stmt = beforeId
              ? env.DB.prepare(
                  'SELECT id, user, text, timestamp, rating, language, isReview, clerk_user_id, avatar, created_at FROM chat_messages WHERE id < ? ORDER BY id DESC LIMIT ?'
                ).bind(beforeId, fetchLimit)
              : env.DB.prepare(
                  'SELECT id, user, text, timestamp, rating, language, isReview, clerk_user_id, avatar, created_at FROM chat_messages ORDER BY id DESC LIMIT ?'
                ).bind(fetchLimit);
            const res = await stmt.all();
            list = (res.results || []).map((m) => ({
              ...m,
              isReview: Boolean(m.isReview),
            }));
          } catch (projErr) {
            const errMsg = getErrorMessage(projErr).toLowerCase();
            if (!errMsg.includes('no such column')) {
              throw projErr;
            }
            const fallbackStmt = beforeId
              ? env.DB.prepare('SELECT * FROM chat_messages WHERE id < ? ORDER BY id DESC LIMIT ?').bind(
                  beforeId,
                  fetchLimit
                )
              : env.DB.prepare('SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?').bind(fetchLimit);
            const fallbackRes = await fallbackStmt.all();
            list = (fallbackRes.results || []).map((m) => ({
              id: m.id,
              user: m.user || m.username || 'Anonymous Fan',
              text: m.text || m.message || '',
              timestamp: m.timestamp || new Date().toISOString(),
              rating: m.rating !== undefined ? m.rating : null,
              language: m.language || m.dub_language || null,
              isReview: Boolean(m.isReview || m.is_review),
              clerk_user_id: m.clerk_user_id || null,
              created_at: m.created_at || null,
            }));
          }

          const hasMore = list.length > limit;
          const pageDescending = hasMore ? list.slice(0, limit) : list;
          const chronological = [...pageDescending].reverse();
          const oldestId = chronological.length > 0 ? Number(chronological[0].id) : null;
          const nextBeforeId = hasMore && oldestId && Number.isFinite(oldestId) ? oldestId : null;

          return jsonResponse(
            {
              success: true,
              count: chronological.length,
              hasMore,
              nextBeforeId,
              messages: chronological,
              data: chronological,
            },
            200,
            request
          );
        }
        return jsonResponse(
          { success: true, count: 0, hasMore: false, nextBeforeId: null, messages: [], data: [] },
          200,
          request
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'chat-get', {
          hasMore: false,
          nextBeforeId: null,
          messages: [],
          data: [],
        });
      }
    }

    if (method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const explicitToken = extractExplicitChatToken(request, body);
        const session = await verifyChatTokenDirect(explicitToken, env);
        if (!session.userId) {
          return jsonResponse(
            { error: session.error || 'Unauthorized: Active Clerk user session required to post chat messages' },
            401,
            request
          );
        }

        const identity = buildVerifiedChatIdentity({
          userId: session.userId,
          username: session.username,
          email: session.email,
          isAdmin: session.isAdmin,
          claims: session.claims,
          clerkUser: session.clerkUser,
        });
        const {
          user,
          username,
          user_name,
          text,
          message,
          comment,
          timestamp,
          rating,
          language,
          dub_language,
          dubLanguage,
          isReview,
          is_review,
          avatar,
          user_avatar,
          avatar_url,
        } = body;

        const rawText = text || message || comment;
        if (!rawText || !String(rawText).trim()) {
          return jsonResponse({ error: 'Missing message text' }, 400, request);
        }

        const claimedUsername = String(user ?? username ?? user_name ?? '');
        const senderCheck = validateChatSender({
          claimedUsername,
          identity,
          env,
        });
        if (!senderCheck.ok || !senderCheck.verifiedUsername) {
          return jsonResponse(
            {
              success: false,
              code: senderCheck.code,
              error: senderCheck.error || 'Username verification failed.',
            },
            senderCheck.status,
            request
          );
        }

        const chatRateLimit = await checkChatRateLimit({
          request,
          userId: session.userId,
          messageText: String(rawText),
          kv: env.RATE_LIMIT_KV ?? env.ANIDUB_CACHE ?? null,
        });
        const rlHeaders = buildRateLimitHeaders(chatRateLimit);
        if (!chatRateLimit.allowed) {
          return jsonResponse(
            {
              success: false,
              code: chatRateLimit.reason === 'duplicate_spam' ? 'DUPLICATE_MESSAGE' : 'RATE_LIMITED',
              error: chatRateLimit.error || 'Too many chat messages. Please slow down.',
            },
            429,
            request,
            rlHeaders
          );
        }

        const cleanUser = sanitizePlainText(senderCheck.verifiedUsername, 50) || 'AnimeFan';
        const cleanClerkId = session.userId;
        const cleanText = sanitizePlainText(rawText, 1000);
        if (!cleanText) {
          return jsonResponse({ error: 'Missing message text' }, 400, request, rlHeaders);
        }
        const cleanTimestamp = sanitizePlainText(
          timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          64
        );
        const cleanRating = rating !== undefined && rating !== null && !isNaN(Number(rating)) ? Number(rating) : null;
        const cleanLanguage =
          language || dub_language || dubLanguage
            ? sanitizePlainText(language || dub_language || dubLanguage, 30) || null
            : null;
        const cleanIsReview = Boolean(isReview || is_review || cleanRating) ? 1 : 0;
        const cleanAvatar = sanitizeSafeHttpUrl(avatar || user_avatar || avatar_url, 500);

        if (env.DB) {
          try {
            const checkRes = await env.DB.prepare(
              "SELECT DISTINCT clerk_user_id FROM chat_messages WHERE LOWER(TRIM(user)) = LOWER(?) AND clerk_user_id IS NOT NULL AND clerk_user_id != ''"
            )
              .bind(cleanUser)
              .all();

            const existingOwners = checkRes.results || [];
            const claimedByOther = existingOwners.some(
              (row) => row.clerk_user_id && String(row.clerk_user_id).trim() !== cleanClerkId
            );

            if (claimedByOther) {
              return jsonResponse(
                {
                  success: false,
                  error: 'This username is already claimed by another user.',
                },
                400,
                request,
                rlHeaders
              );
            }
          } catch {
            // Ignore if clerk_user_id check cannot run
          }

          let insertedId: number = Date.now();
          try {
            const insertRes = await env.DB.prepare(
              'INSERT INTO chat_messages (user, text, timestamp, rating, language, isReview, clerk_user_id, avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            )
              .bind(cleanUser, cleanText, cleanTimestamp, cleanRating, cleanLanguage, cleanIsReview, cleanClerkId, cleanAvatar)
              .run();
            insertedId = insertRes.meta?.last_row_id || Date.now();
          } catch (insertErr) {
            const errMsg = getErrorMessage(insertErr).toLowerCase();
            if (!errMsg.includes('no such column')) {
              return safeInternalErrorResponse(jsonResponse, request, insertErr, 'chat-post-insert');
            }
            try {
              const fallbackInsert = await env.DB.prepare(
                'INSERT INTO chat_messages (user, text, timestamp) VALUES (?, ?, ?)'
              )
                .bind(cleanUser, cleanText, cleanTimestamp)
                .run();
              insertedId = fallbackInsert.meta?.last_row_id || Date.now();
            } catch (fbErr) {
              return safeInternalErrorResponse(jsonResponse, request, fbErr, 'chat-post-fallback');
            }
          }

          return jsonResponse(
            {
              success: true,
              message: {
                id: insertedId,
                user: cleanUser,
                text: cleanText,
                timestamp: cleanTimestamp,
                rating: cleanRating,
                language: cleanLanguage,
                isReview: Boolean(cleanIsReview),
                clerk_user_id: cleanClerkId,
                avatar: cleanAvatar,
              },
            },
            201,
            request,
            rlHeaders
          );
        }

        return jsonResponse(
          {
            success: true,
            message: {
              id: Date.now(),
              user: cleanUser,
              text: cleanText,
              timestamp: cleanTimestamp,
              rating: cleanRating,
              language: cleanLanguage,
              isReview: Boolean(cleanIsReview),
              clerk_user_id: cleanClerkId,
            },
          },
          200,
          request,
          rlHeaders
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'chat-post');
      }
    }
  }

  // 4. POST /api/feedback & /api/submit-feedback
  if ((path === '/api/feedback' || path === '/api/submit-feedback') && method === 'POST') {
    try {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const clientIp = extractClientIp(request);
      const validation = validateAndRateLimitFeedback(body, clientIp);
      if (!validation.ok || !validation.sanitized) {
        return jsonResponse({ error: validation.error }, validation.status, request);
      }

      const { name: author, email, message } = validation.sanitized;

      if (env.DB) {
        await env.DB.prepare('INSERT INTO feedback (name_or_insta, email, feedback_text) VALUES (?, ?, ?)')
          .bind(author, email, message)
          .run();
      }

      const tgMsg =
        `💬 *NEW FEEDBACK / DUB SUBMISSION*\n\n` +
        `👤 *Name / Insta:* ${author}\n` +
        `📧 *Email:* ${email || 'N/A'}\n` +
        `📝 *Feedback:* ${message}\n\n` +
        `_Received via Anidub India Edge_`;
      await sendTelegramAlert(env, tgMsg);

      return jsonResponse({ success: true }, 201, request);
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'feedback-post');
    }
  }

  // 5. GET /api/feedback (Admin only)
  if (path === '/api/feedback' && method === 'GET') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        { error: session.error || (!session.userId ? 'Unauthorized: Valid Clerk Admin session required' : 'Forbidden: Admin access required') },
        !session.userId ? 401 : 403,
        request
      );
    }
    try {
      if (env.DB) {
        let res;
        try {
          res = await env.DB.prepare(
            "SELECT id, name_or_insta, email, feedback_text, created_at, status FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) NOT LIKE '[REPORT:%' ORDER BY id DESC"
          ).all();
        } catch {
          res = await env.DB.prepare(
            "SELECT id, name_or_insta, email, feedback_text, created_at FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) NOT LIKE '[REPORT:%' ORDER BY id DESC"
          ).all();
        }
        const rows = (res.results || [])
          .filter((row: Record<string, unknown>) => !isLegacyReportFeedbackText(row.feedback_text ?? row.message ?? row.feedback))
          .map((row: Record<string, unknown>) => {
            const nameOrInsta =
              typeof row.name_or_insta === 'string'
                ? row.name_or_insta.trim()
                : typeof row.name === 'string'
                  ? row.name.trim()
                  : '';
            const email = typeof row.email === 'string' ? row.email.trim() : '';
            const feedbackText =
              typeof row.feedback_text === 'string'
                ? row.feedback_text
                : typeof row.message === 'string'
                  ? row.message
                  : typeof row.feedback === 'string'
                    ? row.feedback
                    : '';
            const createdAt = typeof row.created_at === 'string' ? row.created_at : '';
            const rawStatus =
              typeof row.status === 'string'
                ? row.status.trim().toLowerCase().replace(/[\s-]+/g, '_')
                : 'open';
            const status = ['open', 'in_progress', 'resolved'].includes(rawStatus)
              ? rawStatus
              : 'open';
            return {
              id: Number(row.id ?? 0),
              name_or_insta: nameOrInsta,
              email,
              feedback_text: feedbackText,
              created_at: createdAt,
              status,
              // Safe aliases for backward compatibility while preserving original keys intact
              name: nameOrInsta || 'Anonymous User',
              message: feedbackText,
              feedback: feedbackText,
            };
          });
        return jsonResponse({ feedback: rows }, 200, request);
      }
      return jsonResponse({ feedback: [] }, 200, request);
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'feedback-get');
    }
  }

  // 5a. PATCH / PUT /api/feedback/:id (Admin only - safe status workflow: open -> in_progress -> resolved)
  const feedbackItemMatch = path.match(/^\/api\/feedback\/([0-9]+)\/?$/);
  if (feedbackItemMatch && (method === 'PATCH' || method === 'PUT')) {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        { error: session.error || (!session.userId ? 'Unauthorized: Valid Clerk Admin session required' : 'Forbidden: Admin access required') },
        !session.userId ? 401 : 403,
        request
      );
    }
    try {
      const feedbackId = Number(feedbackItemMatch[1]);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rawStatus = String(body?.status || 'resolved').trim().toLowerCase().replace(/\s+/g, '_');
      const allowedStatuses = ['open', 'in_progress', 'resolved'];
      const nextStatus = allowedStatuses.includes(rawStatus) ? rawStatus : 'resolved';

      if (env.DB) {
        let updateRes;
        try {
          updateRes = await env.DB.prepare('UPDATE feedback SET status = ? WHERE id = ?')
            .bind(nextStatus, feedbackId)
            .run();
        } catch (colErr) {
          const msg = getErrorMessage(colErr);
          if (/no such column:\s*status/i.test(msg)) {
            const existsRow = await env.DB.prepare('SELECT id FROM feedback WHERE id = ?')
              .bind(feedbackId)
              .first()
              .catch(() => null);
            updateRes = { meta: { changes: existsRow ? 1 : 0 } };
          } else {
            throw colErr;
          }
        }
        if (updateRes?.meta?.changes === 0) {
          return jsonResponse({ success: false, error: 'Feedback entry not found' }, 404, request);
        }
      }
      return jsonResponse({ success: true, id: feedbackId, status: nextStatus }, 200, request);
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'feedback-patch');
    }
  }

  // 5b. DELETE /api/feedback/:id (Admin only)
  if (feedbackItemMatch && method === 'DELETE') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        { error: session.error || (!session.userId ? 'Unauthorized: Valid Clerk Admin session required' : 'Forbidden: Admin access required') },
        !session.userId ? 401 : 403,
        request
      );
    }
    try {
      const feedbackId = Number(feedbackItemMatch[1]);
      if (env.DB) {
        const delRes = await env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(feedbackId).run();
        if (delRes?.meta?.changes === 0) {
          return jsonResponse({ success: false, error: 'Feedback entry not found' }, 404, request);
        }
      }
      return jsonResponse({ success: true, id: feedbackId }, 200, request);
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'feedback-delete');
    }
  }

  // 6. POST /api/reports, POST /api/report, POST /api/anime-reports
  // Stores anime issue reports in self-healing D1 `anime_reports` (+ legacy `reports` mirror) + non-blocking Telegram alert
  if (
    (path === '/api/reports' || path === '/api/report' || path === '/api/anime-reports') &&
    method === 'POST'
  ) {
    try {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        return jsonResponse(
          { success: false, error: 'Invalid JSON report payload' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const animeTitle = sanitizePlainText(body.animeTitle || body.anime_title, 200);
      const rawField = sanitizePlainText(body.field || body.targetField || body.reportField, 150);
      const rawSeason = sanitizePlainText(
        body.affected_season || body.affectedSeason || body.season,
        80
      );
      const rawLanguage = sanitizePlainText(
        body.affected_language || body.affectedLanguage || body.language,
        60
      );
      const rawSourceUrl =
        sanitizeSafeHttpUrl(
          body.official_source_url || body.officialSourceUrl || body.sourceUrl || body.source_url,
          400
        ) || '';
      const rawIssueType = sanitizePlainText(body.issueType || body.issue_type || body.reason, 150);
      const issueTypesArray = parseIssueTypesField(
        body.issue_types ?? body.issueTypes,
        rawIssueType || rawField
      )
        .map((item) => sanitizePlainText(item, 80))
        .filter(Boolean)
        .slice(0, 10);
      const issueType = (
        rawField
          ? rawIssueType && rawIssueType.toLowerCase() !== rawField.toLowerCase()
            ? `[${rawField}] ${rawIssueType}`
            : rawField
          : rawIssueType || issueTypesArray.join('; ')
      ).slice(0, 150);
      const rawDetails = sanitizePlainText(body.details ?? body.description ?? body.notes, 500);
      const rawDesc = sanitizePlainText(body.description ?? body.details ?? body.notes, 2000);
      const description = (
        /^\[META\s+/i.test(rawDesc)
          ? rawDesc
          : buildStructuredReportDescription({
              description: rawDetails || rawDesc,
              field: rawField || issueType,
              season: rawSeason || null,
              language: rawLanguage || null,
              sourceUrl: rawSourceUrl || null,
            })
      ).slice(0, 2000);
      const rawAnimeId = body.animeId ?? body.anime_id;
      const stringAnimeId =
        rawAnimeId !== undefined && rawAnimeId !== null && String(rawAnimeId).trim() !== ''
          ? String(rawAnimeId).trim().slice(0, 100)
          : '0';
      const numericAnimeId =
        rawAnimeId !== undefined &&
        rawAnimeId !== null &&
        Number.isInteger(Number(rawAnimeId)) &&
        Number(rawAnimeId) > 0
          ? Number(rawAnimeId)
          : null;

      if (!animeTitle) {
        return jsonResponse(
          { success: false, error: 'Anime title is required' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      if (!issueType) {
        return jsonResponse(
          { success: false, error: 'Please select at least one issue category' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (!env.DB) {
        return jsonResponse(
          { success: false, error: 'Database unavailable. Report could not be saved.' },
          503,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const session = await getAuth(request, env).catch(() => ({
        authenticated: false,
        userId: null,
        email: null,
        username: null,
        isAdmin: false,
      }));
      const reporterUserId = session.userId || null;

      await ensureAnimeReportsTable(env.DB);

      const issueTypesJson = JSON.stringify(
        issueTypesArray.length > 0 ? issueTypesArray : [issueType]
      );
      const createdAtIso = new Date().toISOString();

      const insertAr = await env.DB.prepare(
        `INSERT INTO anime_reports (
          anime_id,
          anime_title,
          issue_type,
          issue_types,
          affected_season,
          affected_language,
          description,
          details,
          official_source_url,
          reporter_user_id,
          status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`
      )
        .bind(
          stringAnimeId,
          animeTitle,
          issueType,
          issueTypesJson,
          rawSeason || null,
          rawLanguage || null,
          description,
          rawDetails || description,
          rawSourceUrl || null,
          reporterUserId
        )
        .run();

      const reportId = Number(insertAr.meta?.last_row_id || 0) || null;
      if (!reportId) {
        return jsonResponse(
          { success: false, error: 'Database did not return a saved report ID.' },
          500,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Best-effort mirror to legacy `reports` table if present without overwriting existing rows
      try {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO reports (
            id, anime_id, anime_title, issue_type, description, reporter_user_id, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'open')`
        )
          .bind(reportId, numericAnimeId, animeTitle, issueType, description, reporterUserId)
          .run();
      } catch {
        // Legacy `reports` table is optional when `anime_reports` is the primary store
      }

      // Best-effort log write for Admin Terminal diagnostics
      try {
        await env.DB.prepare(
          'INSERT INTO cloudflare_logs (service, event_type, status_code, latency_ms, details) VALUES (?, ?, ?, ?, ?)'
        )
          .bind('REPORT', 'POST /api/report', 201, 1, `${animeTitle} — ${issueType}`.slice(0, 240))
          .run();
      } catch {
        // Ignore optional log table write failure
      }

      // Non-blocking Telegram alert using D1 `app_settings` + env fallback credentials
      let deliveredToTelegram = false;
      try {
        const tgCreds = await resolveTelegramCredentials(env);
        if (tgCreds.token && tgCreds.chatId) {
          deliveredToTelegram = true;
          const tgMsg =
            `🚩 <b>ANIME ISSUE REPORT #${reportId}</b>\n\n` +
            `🎬 <b>Title:</b> ${escapeTelegramHtml(animeTitle)}${numericAnimeId ? ` (#${numericAnimeId})` : ''}\n` +
            `⚠️ <b>Issue:</b> ${escapeTelegramHtml(issueType)}\n` +
            (rawSeason ? `📺 <b>Season:</b> ${escapeTelegramHtml(rawSeason)}\n` : '') +
            (rawLanguage ? `🗣️ <b>Language:</b> ${escapeTelegramHtml(rawLanguage)}\n` : '') +
            `📝 <b>Note:</b> ${escapeTelegramHtml(rawDetails || rawDesc || 'No additional notes provided.')}\n` +
            (rawSourceUrl ? `🔗 <b>Source:</b> ${escapeTelegramHtml(rawSourceUrl)}\n` : '') +
            `👤 <b>Reporter:</b> ${escapeTelegramHtml(session.email || reporterUserId || 'Guest')}`;

          const alertPromise = Promise.resolve()
            .then(() => sendTelegramAlert(env, tgMsg))
            .catch(() => {
              // Telegram delivery failures must never break report submission
            });

          if (typeof waitUntil === 'function') {
            waitUntil(alertPromise);
          } else {
            void alertPromise;
          }
        }
      } catch {
        // Never allow Telegram lookup errors to fail report submission
      }

      return jsonResponse(
        {
          success: true,
          reportId,
          id: reportId,
          animeId: numericAnimeId ?? stringAnimeId,
          anime_id: stringAnimeId,
          animeTitle,
          anime_title: animeTitle,
          field: rawField || null,
          issue_types: issueTypesArray.length > 0 ? issueTypesArray : [issueType],
          affected_season: rawSeason || null,
          affected_language: rawLanguage || null,
          official_source_url: rawSourceUrl || null,
          season: rawSeason || null,
          language: rawLanguage || null,
          source_url: rawSourceUrl || null,
          issueType,
          issue_type: issueType,
          details: rawDetails,
          description,
          status: 'open',
          created_at: createdAtIso,
          deliveredToTelegram,
          message: 'Report submitted — thanks for helping keep AniDub accurate!',
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'reports-post');
    }
  }

  // 7. GET /api/admin/reports & GET /api/admin/anime-reports
  // Admin only — reads self-healing `anime_reports` + merges any legacy `reports` and `[REPORT:]` rows in `feedback`
  if ((path === '/api/admin/reports' || path === '/api/admin/anime-reports') && method === 'GET') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        {
          success: false,
          error:
            session.error ||
            (!session.userId
              ? 'Unauthorized: Valid Clerk Admin session required'
              : 'Forbidden: Admin access required'),
        },
        !session.userId ? 401 : 403,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    try {
      const statusFilter = (url.searchParams.get('status') || '').trim().toLowerCase();
      if (!env.DB) {
        return jsonResponse(
          { success: false, error: 'Database unavailable', reports: [], data: [] },
          503,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      await ensureAnimeReportsTable(env.DB);

      const hydrateReporters = async (rows: Array<Record<string, any>>) => {
        const ids = Array.from(
          new Set(
            rows
              .map((r) => String(r.reporter_user_id ?? '').trim())
              .filter(Boolean)
          )
        );
        if (ids.length === 0) return rows;
        const numericIds = ids.filter((v) => /^\d+$/.test(v)).map((v) => Number(v));
        const userById = new Map<string, { username?: string; email?: string }>();
        if (numericIds.length > 0) {
          try {
            const ph = numericIds.map(() => '?').join(', ');
            const uRes = await env.DB!.prepare(
              `SELECT id, username, email FROM users WHERE id IN (${ph})`
            )
              .bind(...numericIds)
              .all<{ id: number | string; username?: string; email?: string }>();
            for (const u of uRes.results || []) {
              userById.set(String(u.id), u);
            }
          } catch {
            // users table optional
          }
        }
        return rows.map((r) => {
          const u = userById.get(String(r.reporter_user_id ?? '').trim());
          return u
            ? {
                ...r,
                reporter_username: u.username ?? r.reporter_username ?? null,
                reporter_email: u.email ?? r.reporter_email ?? null,
              }
            : r;
        });
      };

      let animeReportRows: Array<Record<string, any>> = [];
      try {
        const arRes = await env.DB.prepare(
          'SELECT * FROM anime_reports ORDER BY id DESC LIMIT 200'
        ).all();
        animeReportRows = await hydrateReporters((arRes.results || []) as Array<Record<string, any>>);
      } catch {
        animeReportRows = [];
      }

      let legacyReportsRows: Array<Record<string, any>> = [];
      try {
        const res = await env.DB.prepare('SELECT * FROM reports ORDER BY id DESC LIMIT 200').all();
        legacyReportsRows = await hydrateReporters((res.results || []) as Array<Record<string, any>>);
      } catch (repErr) {
        const msg = getErrorMessage(repErr).toLowerCase();
        if (!msg.includes('no such table')) {
          throw repErr;
        }
      }

      const legacyById = new Map<string, Record<string, any>>();
      for (const r of legacyReportsRows) {
        legacyById.set(String(r.id), r);
      }

      const matchedLegacyIds = new Set<string>();
      const normalizedNativeReports: Array<Record<string, any>> = [];

      for (const ar of animeReportRows) {
        const key = String(ar.id);
        const matchingLegacy = legacyById.get(key);
        const isSameRecord =
          matchingLegacy &&
          String(matchingLegacy.anime_title || '').trim().toLowerCase() ===
            String(ar.anime_title || '').trim().toLowerCase();
        if (isSameRecord) {
          matchedLegacyIds.add(key);
        }

        const issueTypes = parseIssueTypesField(
          ar.issue_types,
          ar.issue_type || matchingLegacy?.issue_type
        );
        const mergedDescription =
          ar.description ||
          (isSameRecord ? matchingLegacy?.description : null) ||
          ar.details ||
          '';

        normalizedNativeReports.push({
          id: Number(ar.id ?? 0),
          display_id: Number(ar.id ?? 0),
          source_table: 'anime_reports',
          legacy_feedback_id: null,
          anime_id: ar.anime_id ?? (isSameRecord ? matchingLegacy?.anime_id : null) ?? null,
          anime_title: ar.anime_title || (isSameRecord ? matchingLegacy?.anime_title : null) || 'Anime',
          issue_type: ar.issue_type || issueTypes.join('; ') || 'Other',
          issue_types: issueTypes,
          affected_season: ar.affected_season || null,
          affected_language: ar.affected_language || null,
          official_source_url: ar.official_source_url || null,
          source_url: ar.official_source_url || null,
          details: ar.details ?? mergedDescription,
          description: mergedDescription,
          reporter_user_id: ar.reporter_user_id ?? (isSameRecord ? matchingLegacy?.reporter_user_id : null) ?? null,
          reporter_name:
            ar.reporter_username ||
            (isSameRecord ? matchingLegacy?.reporter_username || matchingLegacy?.reporter_name : null) ||
            null,
          reporter_email:
            ar.reporter_email || (isSameRecord ? matchingLegacy?.reporter_email : null) || null,
          status: String(ar.status || (isSameRecord ? matchingLegacy?.status : null) || 'open')
            .trim()
            .toLowerCase(),
          created_at:
            ar.created_at ||
            (isSameRecord ? matchingLegacy?.created_at : null) ||
            new Date().toISOString(),
          resolved_at: ar.resolved_at ?? null,
        });
      }

      // Include any legacy `reports`-only rows that were created before `anime_reports` existed
      for (const r of legacyReportsRows) {
        const key = String(r.id);
        if (matchedLegacyIds.has(key)) continue;
        const collidesWithAnimeReports = animeReportRows.some((ar) => String(ar.id) === key);
        const issueTypes = parseIssueTypesField(null, r.issue_type);
        normalizedNativeReports.push({
          id: collidesWithAnimeReports ? `rep-${key}` : Number(r.id ?? 0),
          display_id: Number(r.id ?? 0),
          source_table: 'reports',
          legacy_feedback_id: null,
          anime_id: r.anime_id ?? null,
          anime_title: r.anime_title || 'Anime',
          issue_type: r.issue_type || 'Other',
          issue_types: issueTypes,
          affected_season: null,
          affected_language: null,
          official_source_url: null,
          source_url: null,
          details: r.description ?? '',
          description: r.description ?? '',
          reporter_user_id: r.reporter_user_id ?? null,
          reporter_name: r.reporter_username || r.reporter_name || null,
          reporter_email: r.reporter_email || null,
          status: String(r.status || 'open').trim().toLowerCase(),
          created_at: r.created_at || new Date().toISOString(),
          resolved_at: null,
        });
      }

      // Also include legacy `[REPORT: ...]` rows previously saved in `feedback` so existing tickets aren't lost
      let legacyFeedbackReports: Array<Record<string, any>> = [];
      try {
        let legacyRes;
        try {
          legacyRes = await env.DB.prepare(
            "SELECT id, name_or_insta, email, feedback_text, created_at, status FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) LIKE '[REPORT:%' ORDER BY id DESC LIMIT 100"
          ).all();
        } catch {
          legacyRes = await env.DB.prepare(
            "SELECT id, name_or_insta, email, feedback_text, created_at FROM feedback WHERE UPPER(TRIM(COALESCE(feedback_text, ''))) LIKE '[REPORT:%' ORDER BY id DESC LIMIT 100"
          ).all();
        }
        legacyFeedbackReports = (legacyRes.results || [])
          .filter((row: Record<string, unknown>) =>
            isLegacyReportFeedbackText(row.feedback_text ?? row.message ?? row.feedback)
          )
          .map((row: Record<string, unknown>) => parseLegacyFeedbackReportRow(row));
      } catch {
        // Ignore if feedback table is absent in minimal test schemas
      }

      let allReports = [...normalizedNativeReports, ...legacyFeedbackReports].sort((a, b) => {
        const timeA =
          Date.parse(
            String(a.created_at || '').replace(' ', 'T') +
              (String(a.created_at || '').includes('T') ? '' : 'Z')
          ) || 0;
        const timeB =
          Date.parse(
            String(b.created_at || '').replace(' ', 'T') +
              (String(b.created_at || '').includes('T') ? '' : 'Z')
          ) || 0;
        if (timeB !== timeA) return timeB - timeA;
        return Number(b.display_id ?? b.id ?? 0) - Number(a.display_id ?? a.id ?? 0);
      });

      if (statusFilter && statusFilter !== 'all') {
        allReports = allReports.filter(
          (r) => String(r.status || 'open').toLowerCase() === statusFilter
        );
      }

      return jsonResponse(
        { success: true, reports: allReports, data: allReports },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-reports-get', {
        reports: [],
        data: [],
      });
    }
  }

  // 8. PATCH /api/admin/reports/:id (Admin only — update native or legacy report status)
  const adminReportItemMatch = path.match(/^\/api\/admin\/(?:anime-)?reports\/(fb-\d+|rep-\d+|\d+)\/?$/i);
  if (adminReportItemMatch && (method === 'PATCH' || method === 'PUT')) {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        {
          success: false,
          error:
            session.error ||
            (!session.userId
              ? 'Unauthorized: Valid Clerk Admin session required'
              : 'Forbidden: Admin access required'),
        },
        !session.userId ? 401 : 403,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    try {
      const rawParam = adminReportItemMatch[1];
      const isLegacyFeedback = /^fb-\d+$/i.test(rawParam);
      const isLegacyReportsOnly = /^rep-\d+$/i.test(rawParam);
      const numericId = isLegacyFeedback
        ? Number(rawParam.slice(3))
        : isLegacyReportsOnly
          ? Number(rawParam.slice(4))
          : Number(rawParam);
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const rawStatus = String(body?.status || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
      const allowedStatuses = new Set(['open', 'in_progress', 'resolved', 'dismissed']);
      if (!allowedStatuses.has(rawStatus)) {
        return jsonResponse(
          { success: false, error: 'Invalid report status' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      const resolvedAt =
        rawStatus === 'resolved' || rawStatus === 'dismissed' ? new Date().toISOString() : null;
      if (env.DB) {
        await ensureAnimeReportsTable(env.DB);
        if (isLegacyFeedback) {
          let changes = 0;
          try {
            const upd = await env.DB.prepare('UPDATE feedback SET status = ? WHERE id = ?')
              .bind(rawStatus, numericId)
              .run();
            changes = Number(upd?.meta?.changes || 0);
          } catch (colErr) {
            const msg = getErrorMessage(colErr);
            if (/no such column:\s*status/i.test(msg)) {
              const existsRow = await env.DB.prepare('SELECT id FROM feedback WHERE id = ?')
                .bind(numericId)
                .first()
                .catch(() => null);
              changes = existsRow ? 1 : 0;
            } else {
              throw colErr;
            }
          }
          if (changes === 0) {
            return jsonResponse(
              { success: false, error: 'Report not found' },
              404,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
        } else if (isLegacyReportsOnly) {
          const upd = await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?')
            .bind(rawStatus, numericId)
            .run();
          if (Number(upd?.meta?.changes || 0) === 0) {
            return jsonResponse(
              { success: false, error: 'Report not found' },
              404,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
        } else {
          let changes = 0;
          try {
            const updAr = await env.DB.prepare(
              'UPDATE anime_reports SET status = ?, resolved_at = ? WHERE id = ?'
            )
              .bind(rawStatus, resolvedAt, numericId)
              .run();
            changes += Number(updAr?.meta?.changes || 0);
          } catch {
            // ignore if anime_reports missing
          }
          try {
            const upd = await env.DB.prepare('UPDATE reports SET status = ? WHERE id = ?')
              .bind(rawStatus, numericId)
              .run();
            changes += Number(upd?.meta?.changes || 0);
          } catch {
            // ignore if reports table missing
          }
          if (changes === 0) {
            return jsonResponse(
              { success: false, error: 'Report not found' },
              404,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
        }
      }
      return jsonResponse(
        {
          success: true,
          id: isLegacyFeedback || isLegacyReportsOnly ? rawParam.toLowerCase() : numericId,
          status: rawStatus,
          resolved_at: resolvedAt,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-reports-patch');
    }
  }

  // 8b. DELETE /api/admin/reports/:id (Admin only — delete native or legacy report)
  if (adminReportItemMatch && method === 'DELETE') {
    const session = await getAdminAuth(request, env);
    if (!session.userId || !session.isAdmin) {
      return jsonResponse(
        {
          success: false,
          error:
            session.error ||
            (!session.userId
              ? 'Unauthorized: Valid Clerk Admin session required'
              : 'Forbidden: Admin access required'),
        },
        !session.userId ? 401 : 403,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    try {
      const rawParam = adminReportItemMatch[1];
      const isLegacyFeedback = /^fb-\d+$/i.test(rawParam);
      const isLegacyReportsOnly = /^rep-\d+$/i.test(rawParam);
      const numericId = isLegacyFeedback
        ? Number(rawParam.slice(3))
        : isLegacyReportsOnly
          ? Number(rawParam.slice(4))
          : Number(rawParam);

      if (env.DB) {
        await ensureAnimeReportsTable(env.DB);
        let changes = 0;
        if (isLegacyFeedback) {
          const delRes = await env.DB.prepare('DELETE FROM feedback WHERE id = ?')
            .bind(numericId)
            .run();
          changes = Number(delRes?.meta?.changes || 0);
        } else if (isLegacyReportsOnly) {
          const delRep = await env.DB.prepare('DELETE FROM reports WHERE id = ?')
            .bind(numericId)
            .run();
          changes = Number(delRep?.meta?.changes || 0);
        } else {
          try {
            const delAr = await env.DB.prepare('DELETE FROM anime_reports WHERE id = ?')
              .bind(numericId)
              .run();
            changes += Number(delAr?.meta?.changes || 0);
          } catch {
            // ignore if anime_reports missing
          }
          try {
            const delRep = await env.DB.prepare('DELETE FROM reports WHERE id = ?')
              .bind(numericId)
              .run();
            changes += Number(delRep?.meta?.changes || 0);
          } catch {
            // ignore if reports table missing
          }
        }
        if (changes === 0) {
          return jsonResponse(
            { success: false, error: 'Report not found' },
            404,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      }
      return jsonResponse(
        {
          success: true,
          id: isLegacyFeedback || isLegacyReportsOnly ? rawParam.toLowerCase() : numericId,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'admin-reports-delete');
    }
  }

  return null;
}
