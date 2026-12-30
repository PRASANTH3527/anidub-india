import { getAuth } from '../../utils/auth';
import { normalizeCommunityKey } from '../../utils/communityCatalog';
import {
  normalizePersonalAnimeRow,
  validatePersonalAnimeInput,
} from '../../utils/personalAnimeTracker';
import { validateServerImageUpload, validateExternalImageUrl } from '../../utils/submissionValidation';
import { removeCommunityCatalogVote, syncCommunityCatalogVote } from './communityCatalogRoutes';
import { getErrorMessage, safeInternalErrorResponse, type RouteContext } from './shared';
import { sanitizePlainText } from '../../utils/securitySanitizer';
import {
  parseLastWatchedEpisode,
  serializeLastWatchedEpisode,
} from '../../utils/watchProgressSync';
import type { D1DatabaseLike } from './shared';

type WatchProgressSchemaMode = 'production_5col' | 'legacy_rich';

const watchProgressSchemaCache = new WeakMap<object, WatchProgressSchemaMode>();

async function detectWatchProgressSchemaMode(
  db: D1DatabaseLike
): Promise<WatchProgressSchemaMode> {
  const cached = watchProgressSchemaCache.get(db as object);
  if (cached) return cached;

  try {
    const info = await db
      .prepare('PRAGMA table_info(watch_progress)')
      .all<{ name?: string }>();
    const results = Array.isArray(info?.results) ? info.results : [];
    // Never cache empty results (table may not exist yet or DB may be a minimal mock)
    if (results.length === 0) return 'legacy_rich';

    const colNames = new Set(results.map((col) => String(col?.name || '').toLowerCase()));
    const mode: WatchProgressSchemaMode =
      colNames.has('last_watched_episode') && !colNames.has('episode')
        ? 'production_5col'
        : 'legacy_rich';
    watchProgressSchemaCache.set(db as object, mode);
    return mode;
  } catch {
    return 'legacy_rich';
  }
}

const PERSONAL_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;

interface ImgbbUploadResponse {
  success?: boolean;
  status_txt?: string;
  error?: { message?: string };
  data?: {
    url?: string;
    display_url?: string;
    delete_url?: string;
    thumb?: { url?: string };
  };
}

export async function handleUserRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // 1. POST /api/upload (ImgBB Secure Backend Upload)
  if (path === '/api/upload' && method === 'POST') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse({ error: 'Unauthorized: Active Clerk user session required' }, 401, request);
    }
    try {
      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      let validationInput: {
        image?: unknown;
        bytes?: Uint8Array;
        filename?: unknown;
        mimeType?: unknown;
      };

      if (contentType.includes('multipart/form-data')) {
        const incomingForm = await request.formData();
        const uploadedFile = incomingForm.get('file') || incomingForm.get('image');
        if (!uploadedFile || typeof uploadedFile === 'string') {
          return jsonResponse({ success: false, error: 'Missing image file in multipart form payload' }, 400, request);
        }
        const fileObj = uploadedFile as File;
        const arrayBuf = await fileObj.arrayBuffer();
        validationInput = {
          bytes: new Uint8Array(arrayBuf),
          filename: fileObj.name,
          mimeType: fileObj.type,
        };
      } else {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          return jsonResponse({ success: false, error: 'Invalid upload request payload' }, 400, request);
        }
        validationInput = {
          image: body.image,
          filename: body.filename,
          mimeType: body.mimeType || body.contentType,
        };
      }

      const validation = validateServerImageUpload(validationInput, {
        maxSizeBytes: session.isAdmin ? undefined : PERSONAL_UPLOAD_MAX_BYTES,
      });
      if (!validation.ok) {
        return jsonResponse({ success: false, error: validation.error }, validation.status, request);
      }

      const apiKey = env.IMGBB_API_KEY;
      if (!apiKey) {
        return jsonResponse({ error: 'Image upload service is not configured.' }, 503, request);
      }

      const formData = new FormData();
      formData.append('key', apiKey);
      if (validation.cleanBase64) {
        formData.append('image', validation.cleanBase64);
      } else if (validationInput.bytes) {
        const blob = new Blob([validationInput.bytes.slice()], { type: validation.mimeType });
        formData.append('image', blob, validation.sanitizedFilename || 'poster.png');
      }
      if (validation.sanitizedFilename) {
        formData.append('name', validation.sanitizedFilename.replace(/\.[^/.]+$/, ''));
      }

      const imgbbRes = await fetch('https://api.imgbb.com/1/upload', {
        method: 'POST',
        body: formData,
      });
      const data = (await imgbbRes.json().catch(() => null)) as ImgbbUploadResponse | null;
      if (!imgbbRes.ok || !data?.success || !data?.data) {
        const providerError = data?.error?.message || data?.status_txt || `ImgBB upload failed (HTTP ${imgbbRes.status})`;
        return jsonResponse({ success: false, error: providerError }, 502, request);
      }

      const primaryUrlCheck = validateExternalImageUrl(data.data.url || data.data.display_url, {
        required: true,
        fieldName: 'Uploaded image URL',
      });
      const displayUrlCheck = validateExternalImageUrl(data.data.display_url || data.data.url, {
        required: true,
        fieldName: 'Uploaded display URL',
      });
      if (!primaryUrlCheck.ok || !displayUrlCheck.ok) {
        return jsonResponse(
          { success: false, error: primaryUrlCheck.error || displayUrlCheck.error || 'Image host returned an invalid URL' },
          502,
          request
        );
      }

      return jsonResponse(
        {
          success: true,
          url: primaryUrlCheck.url,
          display_url: displayUrlCheck.url,
          thumb: data.data.thumb?.url || primaryUrlCheck.url,
          delete_url: data.data.delete_url,
          mimeType: validation.mimeType,
          sizeBytes: validation.sizeBytes,
          storage: 'ImgBB Live Cloud',
        },
        200,
        request
      );
    } catch (err) {
      return safeInternalErrorResponse(jsonResponse, request, err, 'upload-post');
    }
  }

  // 2. GET /api/user/profile & PUT /api/user/profile
  if (path === '/api/user/profile') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse({ error: 'Unauthorized: Active Clerk user session required' }, 401, request);
    }
    const userId = session.userId;

    if (method === 'GET') {
      try {
        if (env.DB) {
          const res = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
          if (res) return jsonResponse(res, 200, request);
        }
      } catch (err) {
        const msg = getErrorMessage(err).toLowerCase();
        if (!msg.includes('no such table')) {
          return safeInternalErrorResponse(jsonResponse, request, err, 'user-profile-get');
        }
      }
      return jsonResponse(
        {
          id: userId,
          username: session.email ? session.email.split('@')[0] : 'AnimeFan',
          email: session.email || '',
          avatar_url: '/app-icon.png',
          role: session.isAdmin ? 'admin' : 'user',
          bio: '',
        },
        200,
        request
      );
    }

    if (method === 'PUT') {
      try {
        const body = (await request.json()) as Record<string, unknown>;
        const cleanUsername = sanitizePlainText(body.username, 50);
        if (!cleanUsername) return jsonResponse({ error: 'Username is required' }, 400, request);
        const cleanBio = sanitizePlainText(body.bio, 500);
        const avatarCheck = validateExternalImageUrl(body.avatar_url, { required: false, fieldName: 'Avatar URL' });
        if (!avatarCheck.ok) {
          return jsonResponse({ error: avatarCheck.error }, 400, request);
        }
        const safeAvatarUrl = avatarCheck.url || '/app-icon.png';
        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO users (id, username, email, avatar_url, role, bio)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               username = excluded.username,
               bio = excluded.bio,
               avatar_url = excluded.avatar_url`
          )
            .bind(
              userId,
              cleanUsername,
              session.email || `${userId}@clerk.user`,
              safeAvatarUrl.slice(0, 500),
              session.isAdmin ? 'admin' : 'user',
              cleanBio
            )
            .run();
        }
        return jsonResponse({ success: true, userId }, 200, request);
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'user-profile-put');
      }
    }
  }

  // 3. GET / POST / DELETE /api/watchlist
  if (path === '/api/watchlist') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (method === 'GET') {
      try {
        if (env.DB) {
          const list = await env.DB.prepare(`
            SELECT anime.* FROM watchlist
            JOIN anime ON watchlist.anime_id = anime.id
            WHERE watchlist.user_id = ?
            ORDER BY watchlist.id DESC
          `)
            .bind(session.userId)
            .all();
          const results = list.results || [];
          const watchlistIds = results
            .map((row) => Number(row.id))
            .filter((id) => Number.isInteger(id) && id > 0);
          return jsonResponse(
            { data: results, watchlist: watchlistIds, user_id: session.userId },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'watchlist-get', {
          data: [],
          watchlist: [],
        });
      }
      return jsonResponse({ data: [], watchlist: [], user_id: session.userId }, 200, request, { 'Cache-Control': 'no-store' });
    }

    if (method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const animeId = Number(
          body.anime_id ??
            body.animeId ??
            body.id ??
            url.searchParams.get('anime_id') ??
            url.searchParams.get('animeId') ??
            url.searchParams.get('id')
        );
        if (!Number.isInteger(animeId) || animeId <= 0) {
          return jsonResponse({ error: 'Valid anime_id is required' }, 400, request, { 'Cache-Control': 'no-store' });
        }
        if (env.DB) {
          await env.DB.prepare(`
            INSERT INTO watchlist (user_id, anime_id) VALUES (?, ?)
            ON CONFLICT(user_id, anime_id) DO NOTHING
          `)
            .bind(session.userId, animeId)
            .run();
        }
        return jsonResponse(
          { success: true, watchlisted: true, anime_id: animeId, user_id: session.userId },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'watchlist-post');
      }
    }

    if (method === 'DELETE') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const animeId = Number(
          url.searchParams.get('anime_id') ??
            url.searchParams.get('animeId') ??
            url.searchParams.get('id') ??
            body.anime_id ??
            body.animeId ??
            body.id
        );
        if (!Number.isInteger(animeId) || animeId <= 0) {
          return jsonResponse(
            { error: 'Valid anime_id query parameter or body is required for deletion' },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        if (env.DB) {
          await env.DB.prepare('DELETE FROM watchlist WHERE user_id = ? AND anime_id = ?')
            .bind(session.userId, animeId)
            .run();
        }
        return jsonResponse(
          { success: true, watchlisted: false, anime_id: animeId, user_id: session.userId },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'watchlist-delete');
      }
    }

    return jsonResponse({ error: 'Method not allowed for /api/watchlist' }, 405, request, { 'Cache-Control': 'no-store' });
  }

  // 4. GET / PUT / POST / DELETE /api/progress & /api/watch-progress (Authenticated Watch Progress Tracker)
  if (path === '/api/progress' || path === '/api/watch-progress') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (method === 'GET') {
      const animeIdParam = url.searchParams.get('anime_id') ?? url.searchParams.get('animeId');
      if (!env.DB) {
        return jsonResponse({ success: false, error: 'Database binding (DB) is not configured' }, 500, request, {
          'Cache-Control': 'no-store',
        });
      }
      try {
        const schemaMode = await detectWatchProgressSchemaMode(env.DB);

        if (animeIdParam) {
          const animeId = Number(animeIdParam);
          if (!Number.isInteger(animeId) || animeId <= 0) {
            return jsonResponse({ error: 'Valid anime_id query parameter required' }, 400, request, {
              'Cache-Control': 'no-store',
            });
          }

          if (schemaMode === 'production_5col') {
            const row = await env.DB.prepare(
              'SELECT id, user_id, anime_id, last_watched_episode, updated_at FROM watch_progress WHERE user_id = ? AND anime_id = ?'
            )
              .bind(session.userId, String(animeId))
              .first();
            const normalizedRow = row
              ? parseLastWatchedEpisode(row.last_watched_episode, String(row.anime_id ?? animeId), row.updated_at)
              : null;
            return jsonResponse({ success: true, progress: normalizedRow }, 200, request, {
              'Cache-Control': 'no-store',
            });
          }

          const row = await env.DB.prepare(
            'SELECT anime_id, season, episode, total_episodes, completed, updated_at FROM watch_progress WHERE user_id = ? AND anime_id = ?'
          )
            .bind(session.userId, animeId)
            .first();
          const normalizedRow = row
            ? {
                animeId: Number(row.anime_id),
                season: Number(row.season || 1),
                episode: Number(row.episode || 0),
                totalEpisodes:
                  row.total_episodes !== null && row.total_episodes !== undefined
                    ? Number(row.total_episodes)
                    : null,
                completed: Boolean(row.completed),
                updatedAt: String(row.updated_at || new Date().toISOString()),
              }
            : null;
          return jsonResponse({ success: true, progress: normalizedRow }, 200, request, {
            'Cache-Control': 'no-store',
          });
        }

        if (schemaMode === 'production_5col') {
          const rows = await env.DB.prepare(
            'SELECT id, user_id, anime_id, last_watched_episode, updated_at FROM watch_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200'
          )
            .bind(session.userId)
            .all();
          const normalizedList = (rows.results || [])
            .map((r) => parseLastWatchedEpisode(r.last_watched_episode, String(r.anime_id ?? ''), r.updated_at))
            .filter((r) => Number.isInteger(r.animeId) && r.animeId > 0);
          return jsonResponse({ success: true, progress: normalizedList }, 200, request, {
            'Cache-Control': 'no-store',
          });
        }

        const rows = await env.DB.prepare(
          'SELECT anime_id, season, episode, total_episodes, completed, updated_at FROM watch_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200'
        )
          .bind(session.userId)
          .all();
        const normalizedList = (rows.results || []).map((r) => ({
          animeId: Number(r.anime_id),
          season: Number(r.season || 1),
          episode: Number(r.episode || 0),
          totalEpisodes:
            r.total_episodes !== null && r.total_episodes !== undefined
              ? Number(r.total_episodes)
              : null,
          completed: Boolean(r.completed),
          updatedAt: String(r.updated_at || new Date().toISOString()),
        }));
        return jsonResponse({ success: true, progress: normalizedList }, 200, request, {
          'Cache-Control': 'no-store',
        });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'progress-get');
      }
    }

    if (method === 'PUT' || method === 'POST') {
      try {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          return jsonResponse({ error: 'Invalid JSON watch progress payload' }, 400, request, {
            'Cache-Control': 'no-store',
          });
        }
        const animeId = Number(body.anime_id ?? body.animeId);
        if (!Number.isInteger(animeId) || animeId <= 0) {
          return jsonResponse({ error: 'Valid positive animeId is required' }, 400, request, {
            'Cache-Control': 'no-store',
          });
        }
        const rawSeason = Number(body.season ?? 1);
        const season = Number.isFinite(rawSeason) && rawSeason >= 1 ? Math.min(Math.floor(rawSeason), 99) : 1;
        const rawEpisode = Number(body.episode ?? 0);
        const episode = Number.isFinite(rawEpisode) && rawEpisode >= 0 ? Math.min(Math.floor(rawEpisode), 9999) : 0;
        const rawTotal = body.totalEpisodes ?? body.total_episodes;
        const parsedTotal =
          rawTotal !== null && rawTotal !== undefined && String(rawTotal).trim() !== ''
            ? Math.floor(Number(rawTotal))
            : null;
        const totalEpisodes =
          parsedTotal !== null && Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : null;
        const completed = body.completed ? 1 : 0;
        const updatedAt = new Date().toISOString();
        const statusStr = typeof body.status === 'string' && body.status.trim() ? body.status.trim() : undefined;
        const watchedEpisodes =
          body.watchedEpisodes ?? body.watched_episodes ?? undefined;
        const seasonProgress =
          body.seasonProgress ?? body.season_progress ?? undefined;

        if (!env.DB) {
          return jsonResponse({ success: false, error: 'Database binding (DB) is not configured' }, 500, request, {
            'Cache-Control': 'no-store',
          });
        }

        const schemaMode = await detectWatchProgressSchemaMode(env.DB);
        const animeIdText = String(animeId);

        if (schemaMode === 'production_5col') {
          const rowId = `${session.userId}:${animeIdText}`;
          const serializedProgress = serializeLastWatchedEpisode({
            season,
            episode,
            totalEpisodes,
            completed: Boolean(completed),
            status: statusStr,
            watchedEpisodes: watchedEpisodes as Record<string, number[]> | undefined,
            seasonProgress: seasonProgress as Record<string, number> | undefined,
            updatedAt,
          });

          await env.DB.prepare(
            `INSERT INTO watch_progress (id, user_id, anime_id, last_watched_episode, updated_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(user_id, anime_id) DO UPDATE SET
               last_watched_episode = excluded.last_watched_episode,
               updated_at = CURRENT_TIMESTAMP`
          )
            .bind(rowId, session.userId, animeIdText, serializedProgress)
            .run();

          const parsedBack = parseLastWatchedEpisode(serializedProgress, animeIdText, updatedAt);
          return jsonResponse(
            {
              success: true,
              progress: parsedBack,
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        await env.DB.prepare(
          `INSERT INTO watch_progress (user_id, anime_id, season, episode, total_episodes, completed, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, anime_id) DO UPDATE SET
             season = excluded.season,
             episode = excluded.episode,
             total_episodes = excluded.total_episodes,
             completed = excluded.completed,
             updated_at = excluded.updated_at`
        )
          .bind(session.userId, animeId, season, episode, totalEpisodes, completed, updatedAt)
          .run();

        return jsonResponse(
          {
            success: true,
            progress: {
              animeId,
              season,
              episode,
              totalEpisodes,
              completed: Boolean(completed),
              ...(statusStr ? { status: statusStr } : {}),
              updatedAt,
            },
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'progress-put');
      }
    }

    if (method === 'DELETE') {
      const animeIdParam = url.searchParams.get('anime_id') ?? url.searchParams.get('animeId');
      const animeId = Number(animeIdParam);
      if (!Number.isInteger(animeId) || animeId <= 0) {
        return jsonResponse({ error: 'Valid anime_id query parameter is required' }, 400, request, {
          'Cache-Control': 'no-store',
        });
      }
      if (!env.DB) {
        return jsonResponse({ success: false, error: 'Database binding (DB) is not configured' }, 500, request, {
          'Cache-Control': 'no-store',
        });
      }
      try {
        const schemaMode = await detectWatchProgressSchemaMode(env.DB);
        await env.DB.prepare('DELETE FROM watch_progress WHERE user_id = ? AND anime_id = ?')
          .bind(session.userId, schemaMode === 'production_5col' ? String(animeId) : animeId)
          .run();
        return jsonResponse({ success: true, animeId }, 200, request, { 'Cache-Control': 'no-store' });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'progress-delete');
      }
    }

    return jsonResponse({ error: 'Method not allowed for /api/progress' }, 405, request, {
      'Cache-Control': 'no-store',
    });
  }

  // 5. GET / POST / DELETE /api/follows (P2 #5 Authenticated Anime Follow System)
  if (path === '/api/follows') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (method === 'GET') {
      if (!env.DB) {
        return jsonResponse({ success: true, follows: [], data: [] }, 200, request, { 'Cache-Control': 'no-store' });
      }
      try {
        const res = await env.DB.prepare(
          `SELECT f.anime_id, f.created_at, a.title, a.slug, a.cover_image, a.languages, a.platform
           FROM anime_follows f
           LEFT JOIN anime a ON a.id = f.anime_id
           WHERE f.user_id = ?
           ORDER BY f.id DESC`
        )
          .bind(session.userId)
          .all();
        const rows = res.results || [];
        const followIds = rows
          .map((r) => Number(r.anime_id))
          .filter((id) => Number.isInteger(id) && id > 0);
        return jsonResponse({ success: true, follows: followIds, data: rows }, 200, request, {
          'Cache-Control': 'no-store',
        });
      } catch (err) {
        if (getErrorMessage(err).toLowerCase().includes('no such table')) {
          return jsonResponse({ success: true, follows: [], data: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
        return safeInternalErrorResponse(jsonResponse, request, err, 'follows-get', {
          follows: [],
          data: [],
        });
      }
    }

    if (method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const animeId = Number(
          body.anime_id ?? body.animeId ?? url.searchParams.get('anime_id') ?? url.searchParams.get('animeId')
        );
        if (!Number.isInteger(animeId) || animeId <= 0) {
          return jsonResponse({ success: false, error: 'Valid positive anime_id is required' }, 400, request, {
            'Cache-Control': 'no-store',
          });
        }
        if (env.DB) {
          await env.DB.prepare(
            `INSERT INTO anime_follows (user_id, anime_id) VALUES (?, ?)
             ON CONFLICT(user_id, anime_id) DO NOTHING`
          )
            .bind(session.userId, animeId)
            .run();
        }
        return jsonResponse({ success: true, following: true, anime_id: animeId }, 200, request, {
          'Cache-Control': 'no-store',
        });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'follows-post');
      }
    }

    if (method === 'DELETE') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const animeId = Number(
          url.searchParams.get('anime_id') ??
            url.searchParams.get('animeId') ??
            body.anime_id ??
            body.animeId
        );
        if (!Number.isInteger(animeId) || animeId <= 0) {
          return jsonResponse({ success: false, error: 'Valid positive anime_id is required' }, 400, request, {
            'Cache-Control': 'no-store',
          });
        }
        if (env.DB) {
          await env.DB.prepare('DELETE FROM anime_follows WHERE user_id = ? AND anime_id = ?')
            .bind(session.userId, animeId)
            .run();
        }
        return jsonResponse({ success: true, following: false, anime_id: animeId }, 200, request, {
          'Cache-Control': 'no-store',
        });
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'follows-delete');
      }
    }

    return jsonResponse({ error: 'Method not allowed for /api/follows' }, 405, request, {
      'Cache-Control': 'no-store',
    });
  }

  // 6. GET /api/alerts & POST /api/alerts/read (P2 #5 Real D1 In-App Alerts Inbox)
  if (path === '/api/alerts' && method === 'GET') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!env.DB) {
      return jsonResponse({ success: true, alerts: [], unreadCount: 0 }, 200, request, {
        'Cache-Control': 'no-store',
      });
    }
    try {
      const res = await env.DB.prepare(
        `SELECT id, anime_id, anime_title, update_type, message, is_read, created_at
         FROM in_app_alerts
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 30`
      )
        .bind(session.userId)
        .all();
      const alerts = (res.results || []).map((row) => ({
        id: Number(row.id),
        anime_id: row.anime_id ? Number(row.anime_id) : null,
        anime_title: String(row.anime_title || ''),
        update_type: String(row.update_type || 'update'),
        message: String(row.message || ''),
        is_read: Boolean(row.is_read),
        created_at: String(row.created_at || ''),
      }));
      const unreadCount = alerts.filter((a) => !a.is_read).length;
      return jsonResponse({ success: true, alerts, unreadCount }, 200, request, {
        'Cache-Control': 'no-store',
      });
    } catch (err) {
      if (getErrorMessage(err).toLowerCase().includes('no such table')) {
        return jsonResponse({ success: true, alerts: [], unreadCount: 0 }, 200, request, {
          'Cache-Control': 'no-store',
        });
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'alerts-get', {
        alerts: [],
        unreadCount: 0,
      });
    }
  }

  if (path === '/api/alerts/read' && method === 'POST') {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!env.DB) {
      return jsonResponse({ success: true }, 200, request, { 'Cache-Control': 'no-store' });
    }
    try {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const alertId = Number(body.alertId ?? body.id);
      if (Number.isInteger(alertId) && alertId > 0) {
        await env.DB.prepare('UPDATE in_app_alerts SET is_read = 1 WHERE id = ? AND user_id = ?')
          .bind(alertId, session.userId)
          .run();
      } else {
        await env.DB.prepare('UPDATE in_app_alerts SET is_read = 1 WHERE user_id = ?')
          .bind(session.userId)
          .run();
      }
      return jsonResponse({ success: true }, 200, request, { 'Cache-Control': 'no-store' });
    } catch (err) {
      if (getErrorMessage(err).toLowerCase().includes('no such table')) {
        return jsonResponse({ success: true }, 200, request, { 'Cache-Control': 'no-store' });
      }
      return safeInternalErrorResponse(jsonResponse, request, err, 'alerts-read-post');
    }
  }

  // 7. Strictly Private Personal Anime Tracker:
  //    GET /api/personal-anime
  //    POST /api/personal-anime
  //    PUT /api/personal-anime/:id
  //    DELETE /api/personal-anime/:id
  const isPersonalAnimeBase = path === '/api/personal-anime';
  const personalAnimeItemMatch = path.match(/^\/api\/personal-anime\/([^/]+)$/);
  if (isPersonalAnimeBase || personalAnimeItemMatch) {
    const session = await getAuth(request, env);
    if (!session.userId) {
      return jsonResponse(
        { error: session.error || 'Unauthorized: Active Clerk user session required' },
        401,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
    const userId = String(session.userId);

    if (!env.DB) {
      return jsonResponse(
        { success: false, error: 'Database binding (DB) is not configured' },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // GET /api/personal-anime -> strictly filtered by logged-in user_id
    if (isPersonalAnimeBase && method === 'GET') {
      try {
        const res = await env.DB.prepare(
          `SELECT id, user_id, external_mal_id, title, poster_url, media_type,
                  watch_language, status, total_episodes, watched_episodes_json,
                  seasons_json, personal_rating, personal_notes, created_at, updated_at
           FROM user_personal_anime
           WHERE user_id = ?
           ORDER BY updated_at DESC, id DESC`
        )
          .bind(userId)
          .all();

        const items = (res.results || [])
          .map((row) => normalizePersonalAnimeRow(row))
          .filter((row): row is NonNullable<typeof row> => row !== null);

        return jsonResponse(
          { success: true, data: items, user_id: userId },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'personal-anime-get', {
          data: [],
        });
      }
    }

    // POST /api/personal-anime -> create new entry strictly owned by logged-in user_id
    if (isPersonalAnimeBase && method === 'POST') {
      try {
        const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
        const validation = validatePersonalAnimeInput(body);
        if (!validation.ok) {
          return jsonResponse(
            { success: false, error: validation.error },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const s = validation.sanitized;
        const nowIso = new Date().toISOString();

        const insertRes = await env.DB.prepare(
          `INSERT INTO user_personal_anime (
             user_id, external_mal_id, title, poster_url, media_type,
             watch_language, status, total_episodes, watched_episodes_json,
             seasons_json, personal_rating, personal_notes, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            userId,
            s.external_mal_id,
            s.title,
            s.poster_url,
            s.media_type,
            s.watch_language,
            s.status,
            s.total_episodes,
            s.watched_episodes_json,
            s.seasons_json,
            s.personal_rating,
            s.personal_notes,
            nowIso,
            nowIso
          )
          .run();

        const insertedId = Number(insertRes?.meta?.last_row_id || 0);
        let createdRow: Record<string, unknown> | null = null;
        if (insertedId > 0) {
          createdRow = await env.DB.prepare(
            `SELECT * FROM user_personal_anime WHERE id = ? AND user_id = ?`
          )
            .bind(insertedId, userId)
            .first();
        }
        if (!createdRow) {
          createdRow = await env.DB.prepare(
            `SELECT * FROM user_personal_anime WHERE user_id = ? ORDER BY id DESC LIMIT 1`
          )
            .bind(userId)
            .first();
        }

        await syncCommunityCatalogVote(env.DB, {
          userId,
          title: s.title,
          posterUrl: s.poster_url,
          totalEpisodes: s.total_episodes,
          type: s.media_type,
          updatedAt: nowIso,
        }).catch(() => {});

        const item = normalizePersonalAnimeRow(createdRow);
        return jsonResponse(
          { success: true, item, user_id: userId },
          201,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'personal-anime-post');
      }
    }

    // PUT /api/personal-anime/:id -> update entry ONLY if owned by logged-in user_id
    if ((personalAnimeItemMatch || isPersonalAnimeBase) && method === 'PUT') {
      try {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const rawId = personalAnimeItemMatch
          ? decodeURIComponent(personalAnimeItemMatch[1])
          : String(body.id ?? url.searchParams.get('id') ?? '');
        const entryId = Number(rawId);
        if (!Number.isInteger(entryId) || entryId <= 0) {
          return jsonResponse(
            { success: false, error: 'Valid positive entry id is required' },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const existingRow = await env.DB.prepare(
          `SELECT * FROM user_personal_anime WHERE id = ? AND user_id = ?`
        )
          .bind(entryId, userId)
          .first();

        if (!existingRow) {
          return jsonResponse(
            { success: false, error: 'Personal anime entry not found' },
            404,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const existingNormalized = normalizePersonalAnimeRow(existingRow);
        const mergedPayload = {
          external_mal_id:
            body.external_mal_id !== undefined
              ? body.external_mal_id
              : existingNormalized?.external_mal_id ?? null,
          title: body.title !== undefined ? body.title : existingNormalized?.title ?? '',
          poster_url:
            body.poster_url !== undefined ? body.poster_url : existingNormalized?.poster_url ?? '',
          media_type:
            body.media_type !== undefined ? body.media_type : existingNormalized?.media_type ?? 'TV Series',
          watch_language:
            body.watch_language !== undefined
              ? body.watch_language
              : existingNormalized?.watch_language ?? 'Japanese Sub',
          status:
            body.status !== undefined ? body.status : existingNormalized?.status ?? 'Plan to Watch',
          total_episodes:
            body.total_episodes !== undefined
              ? body.total_episodes
              : existingNormalized?.total_episodes ?? null,
          watched_episodes:
            body.watched_episodes !== undefined
              ? body.watched_episodes
              : body.watched_episodes_json !== undefined
                ? body.watched_episodes_json
                : existingNormalized?.watched_episodes ?? [],
          seasons:
            body.seasons !== undefined
              ? body.seasons
              : body.seasons_json !== undefined
                ? body.seasons_json
                : existingNormalized?.seasons ?? [],
          personal_rating:
            body.personal_rating !== undefined
              ? body.personal_rating
              : existingNormalized?.personal_rating ?? null,
          personal_notes:
            body.personal_notes !== undefined
              ? body.personal_notes
              : existingNormalized?.personal_notes ?? '',
        };

        const validation = validatePersonalAnimeInput(mergedPayload);
        if (!validation.ok) {
          return jsonResponse(
            { success: false, error: validation.error },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const s = validation.sanitized;
        const nowIso = new Date().toISOString();

        await env.DB.prepare(
          `UPDATE user_personal_anime
           SET external_mal_id = ?,
               title = ?,
               poster_url = ?,
               media_type = ?,
               watch_language = ?,
               status = ?,
               total_episodes = ?,
               watched_episodes_json = ?,
               seasons_json = ?,
               personal_rating = ?,
               personal_notes = ?,
               updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
          .bind(
            s.external_mal_id,
            s.title,
            s.poster_url,
            s.media_type,
            s.watch_language,
            s.status,
            s.total_episodes,
            s.watched_episodes_json,
            s.seasons_json,
            s.personal_rating,
            s.personal_notes,
            nowIso,
            entryId,
            userId
          )
          .run();

        const prevTitle = existingNormalized?.title ?? '';
        const prevPoster = existingNormalized?.poster_url ?? '';
        const prevEpisodes = existingNormalized?.total_episodes ?? null;
        const prevType = existingNormalized?.media_type ?? 'TV Series';
        const metadataChanged =
          prevTitle !== s.title ||
          prevPoster !== s.poster_url ||
          prevEpisodes !== s.total_episodes ||
          prevType !== s.media_type;

        if (metadataChanged) {
          const oldKey = normalizeCommunityKey(prevTitle);
          const newKey = normalizeCommunityKey(s.title);
          if (oldKey && oldKey !== newKey) {
            await removeCommunityCatalogVote(env.DB, {
              userId,
              normalizedKey: oldKey,
            }).catch(() => {});
          }
          await syncCommunityCatalogVote(env.DB, {
            userId,
            title: s.title,
            posterUrl: s.poster_url,
            totalEpisodes: s.total_episodes,
            type: s.media_type,
            updatedAt: nowIso,
          }).catch(() => {});
        }

        const updatedRow = await env.DB.prepare(
          `SELECT * FROM user_personal_anime WHERE id = ? AND user_id = ?`
        )
          .bind(entryId, userId)
          .first();

        return jsonResponse(
          { success: true, item: normalizePersonalAnimeRow(updatedRow), user_id: userId },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'personal-anime-put');
      }
    }

    // DELETE /api/personal-anime/:id -> delete entry ONLY if owned by logged-in user_id
    if ((personalAnimeItemMatch || isPersonalAnimeBase) && method === 'DELETE') {
      try {
        const rawId = personalAnimeItemMatch
          ? decodeURIComponent(personalAnimeItemMatch[1])
          : String(url.searchParams.get('id') ?? '');
        const entryId = Number(rawId);
        if (!Number.isInteger(entryId) || entryId <= 0) {
          return jsonResponse(
            { success: false, error: 'Valid positive entry id is required' },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const existingRow = await env.DB.prepare(
          `SELECT id, title FROM user_personal_anime WHERE id = ? AND user_id = ?`
        )
          .bind(entryId, userId)
          .first();

        if (!existingRow) {
          return jsonResponse(
            { success: false, error: 'Personal anime entry not found' },
            404,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        await env.DB.prepare(`DELETE FROM user_personal_anime WHERE id = ? AND user_id = ?`)
          .bind(entryId, userId)
          .run();

        await removeCommunityCatalogVote(env.DB, {
          userId,
          title: typeof existingRow.title === 'string' ? existingRow.title : '',
        }).catch(() => {});

        return jsonResponse(
          { success: true, deletedId: entryId, user_id: userId },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'personal-anime-delete');
      }
    }

    return jsonResponse(
      { error: 'Method not allowed for /api/personal-anime' },
      405,
      request,
      { 'Cache-Control': 'no-store' }
    );
  }

  return null;
}

