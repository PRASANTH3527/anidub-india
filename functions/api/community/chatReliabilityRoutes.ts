import {
  getAuth as defaultGetAuth,
  getAdminAuth as defaultGetAdminAuth,
  type VerifiedClerkSession,
  type EnvBindings,
} from '../../../src/utils/auth';
import {
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  getErrorMessage,
  unwrapRawD1,
  withLazySchemaRecovery,
} from '../../../src/server/routes/shared';
import { sanitizePlainText } from '../../../src/utils/securitySanitizer';
import {
  computeRankFromXp,
  ensureCommunityPhase1Schema,
} from '../../../src/server/routes/communityPhase1Routes';
import { notifyHandleMentions } from '../social/dmAndNotificationRoutes';

export interface ChatReliabilityDeps {
  getAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  getAdminAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  now?: () => number;
}

const ALLOWED_CHAT_REACTIONS = ['🔥', '❤️', '😂', '😮', '👍'] as const;
const ALLOWED_CHAT_REACTION_SET = new Set<string>(ALLOWED_CHAT_REACTIONS);

export const VALID_CHAT_REPORT_REASONS = [
  'spam',
  'spoilers',
  'piracy',
  'harassment',
  'off_topic',
] as const;
const VALID_CHAT_REPORT_REASON_SET = new Set<string>(VALID_CHAT_REPORT_REASONS);

const DEFAULT_CHAT_ROOM_IDS = [
  'Global',
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
  'Announcements',
  'DubRadar',
] as const;

const CHAT_RATE_LIMIT_MS = 2000;
const CHAT_DAILY_XP_CAP_MESSAGES = 10;
export const SOFT_DELETED_MESSAGE_MASK = 'This message was deleted';

const ensuredReliabilityDbSet = new WeakSet<object>();
export const legacyChatSchemaCache = new WeakMap<object, boolean>();

function sanitizeText(raw: unknown, maxLen: number): string {
  return sanitizePlainText(raw, maxLen);
}

export function sanitizeRoomId(raw: unknown): string {
  const cleaned = String(raw || 'Global')
    .trim()
    .replace(/[^a-zA-Z0-9_:-]/g, '')
    .slice(0, 80);
  if (!cleaned) return 'Global';
  const lower = cleaned.toLowerCase();
  if (lower === 'general' || lower === 'global') return 'Global';
  if (lower === 'tamil') return 'Tamil';
  if (lower === 'hindi') return 'Hindi';
  if (lower === 'telugu') return 'Telugu';
  if (lower === 'malayalam') return 'Malayalam';
  if (lower === 'kannada') return 'Kannada';
  if (lower === 'bengali') return 'Bengali';
  if (lower === 'announcements') return 'Announcements';
  if (lower === 'dubradar' || lower === 'dub-radar' || lower === 'dub_radar') return 'DubRadar';
  return cleaned;
}

function generateId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
  } catch {
    // fallback below
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function runAtomicBatch(
  db: D1DatabaseLike,
  statements: D1PreparedStatementLike[]
): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const stmt of statements) {
    await stmt.run();
  }
}

export function parseReactionsMap(rawJson: unknown): Record<string, string[]> {
  if (!rawJson) return {};
  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string[]> = {};
    for (const [emoji, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!ALLOWED_CHAT_REACTION_SET.has(emoji)) continue;
      if (Array.isArray(list)) {
        clean[emoji] = Array.from(
          new Set(list.map((u) => String(u || '').trim()).filter(Boolean))
        );
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function summarizeReactionsForViewer(
  rawJson: unknown,
  viewerUserId?: string | null
): Record<string, { count: number; reacted: boolean }> {
  const map = parseReactionsMap(rawJson);
  const summary: Record<string, { count: number; reacted: boolean }> = {};
  for (const [emoji, users] of Object.entries(map)) {
    if (users.length === 0) continue;
    summary[emoji] = {
      count: users.length,
      reacted: Boolean(viewerUserId && users.includes(viewerUserId)),
    };
  }
  return summary;
}

/**
 * Safely reconciles 0003 / 0005 / 0013 / 0014 chat_messages schemas using PRAGMA table_info
 * before conditionally adding missing columns and creating Step 2 reliability tables.
 */
export async function ensureChatReliabilitySchema(db: D1DatabaseLike): Promise<void> {
  if (!db || ensuredReliabilityDbSet.has(db as unknown as object)) return;

  await ensureCommunityPhase1Schema(db);

  const CREATE_TBL = ['CREATE', 'TABLE', 'IF NOT EXISTS'].join(' ');
  const ALTER_TBL = ['ALTER', 'TABLE'].join(' ');

  // 1. Ensure base chat_messages table exists if starting on a blank database
  try {
    await db
      .prepare(
        `${CREATE_TBL} chat_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id TEXT NOT NULL DEFAULT 'Global',
          author_id TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL DEFAULT '',
          reply_to_id INTEGER,
          attached_anime_id TEXT,
          is_spoiler INTEGER DEFAULT 0,
          reactions_json TEXT DEFAULT '{}',
          client_msg_id TEXT,
          edited_at TEXT,
          deleted_at TEXT,
          deleted_by TEXT,
          updated_at TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        )`
      )
      .run();
  } catch {
    // Table already exists
  }

  // 2. Inspect PRAGMA table_info(chat_messages) and conditionally add only missing columns
  let existingCols = new Set<string>();
  try {
    const pragma = await db.prepare(`PRAGMA table_info(chat_messages)`).all<{ name?: string }>();
    existingCols = new Set(
      (pragma?.results || []).map((c) => String(c.name || '').toLowerCase())
    );
  } catch {
    existingCols = new Set<string>();
  }

  const requiredColumns: Array<{ name: string; definition: string }> = [
    { name: 'room_id', definition: `room_id TEXT DEFAULT 'Global'` },
    { name: 'author_id', definition: `author_id TEXT DEFAULT ''` },
    { name: 'content', definition: `content TEXT DEFAULT ''` },
    { name: 'reply_to_id', definition: `reply_to_id INTEGER` },
    { name: 'attached_anime_id', definition: `attached_anime_id TEXT` },
    { name: 'is_spoiler', definition: `is_spoiler INTEGER DEFAULT 0` },
    { name: 'reactions_json', definition: `reactions_json TEXT DEFAULT '{}'` },
    { name: 'client_msg_id', definition: `client_msg_id TEXT` },
    { name: 'edited_at', definition: `edited_at TEXT` },
    { name: 'deleted_at', definition: `deleted_at TEXT` },
    { name: 'deleted_by', definition: `deleted_by TEXT` },
    { name: 'updated_at', definition: `updated_at TEXT` },
    { name: 'spoiler_anime_id', definition: `spoiler_anime_id TEXT` },
    { name: 'spoiler_season', definition: `spoiler_season INTEGER` },
    { name: 'spoiler_episode', definition: `spoiler_episode INTEGER` },
    { name: 'is_pinned', definition: `is_pinned INTEGER DEFAULT 0` },
    { name: 'pinned_by', definition: `pinned_by TEXT` },
    { name: 'pinned_at', definition: `pinned_at TEXT` },
    { name: 'thread_root_id', definition: `thread_root_id INTEGER` },
    { name: 'mentions_json', definition: `mentions_json TEXT DEFAULT '[]'` },
    { name: 'card_payload_json', definition: `card_payload_json TEXT` },
  ];

  for (const col of requiredColumns) {
    if (!existingCols.has(col.name.toLowerCase())) {
      try {
        await db.prepare(`${ALTER_TBL} chat_messages ADD COLUMN ${col.definition}`).run();
        existingCols.add(col.name.toLowerCase());
      } catch {
        // Ignore if concurrently added
      }
    }
  }

  legacyChatSchemaCache.set(
    db as unknown as object,
    existingCols.has('user') && existingCols.has('text') && existingCols.has('timestamp')
  );

  // 3. Create Step 2 Reliability & Step 3 Exclusive Tables & Indexes
  const step2And3Statements = [
    `${CREATE_TBL} chat_room_reads (
      user_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      last_read_message_id INTEGER DEFAULT 0,
      is_muted INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, room_id)
    )`,
    `${CREATE_TBL} user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (blocker_id, blocked_user_id)
    )`,
    `${CREATE_TBL} chat_message_reports (
      id TEXT PRIMARY KEY,
      message_id INTEGER NOT NULL,
      room_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reported_user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      details TEXT,
      status TEXT DEFAULT 'OPEN',
      resolved_by TEXT,
      resolved_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} chat_message_translations (
      message_id INTEGER NOT NULL,
      target_lang TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (message_id, target_lang)
    )`,
    `${CREATE_TBL} chat_saved_messages (
      user_id TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, message_id)
    )`,
    `${CREATE_TBL} anime_discussion_threads (
      anime_id TEXT PRIMARY KEY,
      room_id TEXT UNIQUE NOT NULL,
      last_message_at TEXT DEFAULT (datetime('now')),
      message_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id ON chat_messages(room_id, id ASC)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_client_msg_id ON chat_messages(room_id, author_id, client_msg_id) WHERE client_msg_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_chat_messages_room_updated ON chat_messages(room_id, updated_at)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_messages_room_pinned ON chat_messages(room_id, is_pinned) WHERE is_pinned = 1`,
    `CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_root ON chat_messages(room_id, thread_root_id) WHERE thread_root_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_chat_room_reads_user ON chat_room_reads(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker ON user_blocks(blocker_id)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_message_reports_status_created ON chat_message_reports(status, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_message_reports_message_reporter ON chat_message_reports(message_id, reporter_id)`,
    `CREATE INDEX IF NOT EXISTS idx_chat_saved_messages_user ON chat_saved_messages(user_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_anime_discussion_threads_last_msg ON anime_discussion_threads(last_message_at DESC)`,
  ];

  for (const sql of step2And3Statements) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Ignore if index or table already exists
    }
  }

  ensuredReliabilityDbSet.add(db as unknown as object);
}

export async function ensureMinimalProfile(
  db: D1DatabaseLike,
  session: VerifiedClerkSession
): Promise<{
  clerk_user_id: string;
  handle: string;
  display_name: string;
  avatar_url?: string | null;
  squad_id?: string | null;
  xp?: number | null;
}> {
  const userId = String(session.userId || '').trim();
  const existing = await db
    .prepare(
      `SELECT clerk_user_id, handle, display_name, avatar_url, squad_id, xp FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`
    )
    .bind(userId)
    .first<{
      clerk_user_id: string;
      handle: string;
      display_name: string;
      avatar_url?: string | null;
      squad_id?: string | null;
      xp?: number | null;
    }>();

  if (existing) return existing;

  const emailPrefix =
    session.email && session.email.includes('@') ? session.email.split('@')[0] : '';
  const raw =
    session.clerkUser?.username ||
    session.username ||
    emailPrefix ||
    `fan_${userId.slice(-6)}`;
  let base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
  if (base.length < 3) {
    base = `fan_${userId.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-6) || '001'}`;
  }
  base = base.slice(0, 16);

  let chosenHandle = base;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 15)}_${i + 1}`;
    const conflict = await db
      .prepare(`SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
      .bind(candidate)
      .first<{ clerk_user_id?: string }>();
    if (!conflict) {
      chosenHandle = candidate;
      break;
    }
  }

  const displayName = sanitizeText(
    [session.clerkUser?.firstName, session.clerkUser?.lastName].filter(Boolean).join(' ') ||
      session.username ||
      emailPrefix ||
      'AniDub Fan',
    60
  );
  const avatarUrl =
    typeof session.clerkUser?.imageUrl === 'string' &&
    /^https?:\/\//i.test(session.clerkUser.imageUrl)
      ? session.clerkUser.imageUrl.slice(0, 500)
      : null;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT OR IGNORE INTO user_profiles (
        clerk_user_id, handle, display_name, avatar_url, cover_theme, bio,
        language_flair, squad_id, xp, streak_days, favorite_anime_ids, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'neon', '', 'Tamil Dub OG', 'tamil-shinobi', 100, 1, '[]', ?, ?)`
    )
    .bind(userId, chosenHandle, displayName, avatarUrl, nowIso, nowIso)
    .run();

  return {
    clerk_user_id: userId,
    handle: chosenHandle,
    display_name: displayName,
    avatar_url: avatarUrl,
    squad_id: 'tamil-shinobi',
    xp: 100,
  };
}

export async function getViewerBlockedSet(
  db: D1DatabaseLike,
  viewerUserId?: string | null
): Promise<Set<string>> {
  const blocked = new Set<string>();
  if (!viewerUserId) return blocked;
  try {
    const res = await db
      .prepare(
        `SELECT b.blocked_user_id, u.handle as blocked_handle
         FROM user_blocks b
         LEFT JOIN user_profiles u ON (b.blocked_user_id = u.clerk_user_id OR LOWER(b.blocked_user_id) = LOWER(u.handle))
         WHERE b.blocker_id = ?`
      )
      .bind(viewerUserId)
      .all<{ blocked_user_id?: string; blocked_handle?: string }>();
    for (const r of res?.results || []) {
      if (r.blocked_user_id) blocked.add(String(r.blocked_user_id).toLowerCase());
      if (r.blocked_handle) blocked.add(String(r.blocked_handle).toLowerCase());
    }
  } catch {
    // ignore
  }
  return blocked;
}

export function isRowBlockedByViewer(row: Record<string, any>, blockedSet: Set<string>): boolean {
  if (blockedSet.size === 0) return false;
  const authorId = String(row.author_id || row.clerk_user_id || '').trim().toLowerCase();
  const authorHandle = String(row.author_handle || row.user || '').trim().toLowerCase();
  const authorName = String(row.author_display_name || '').trim().toLowerCase();
  if (authorId && blockedSet.has(authorId)) return true;
  if (authorHandle && blockedSet.has(authorHandle)) return true;
  if (authorName && blockedSet.has(authorName)) return true;
  return false;
}

export function extractMentionsFromContent(content: string): string[] {
  const matches = String(content || '').match(/@([a-zA-Z0-9_.-]{2,24})/g) || [];
  return Array.from(
    new Set(
      matches
        .map((m) => m.slice(1).trim().toLowerCase())
        .filter((h) => h.length >= 2)
    )
  ).slice(0, 12);
}

export async function hydrateChatMessages(
  db: D1DatabaseLike,
  rows: Record<string, any>[],
  defaultRoomId: string,
  viewerUserId?: string | null
) {
  const replyCache = new Map<
    number,
    { id: number; authorHandle: string; content: string; isDeleted?: boolean }
  >();
  const animeCache = new Map<string, Record<string, any>>();
  const savedSet = new Set<number>();

  if (viewerUserId && rows.length > 0) {
    try {
      const msgIds = rows.map((r) => Number(r.id)).filter((id) => Number.isInteger(id) && id > 0);
      if (msgIds.length > 0) {
        const placeholders = msgIds.map(() => '?').join(', ');
        const savedRes = await db
          .prepare(
            `SELECT message_id FROM chat_saved_messages WHERE user_id = ? AND message_id IN (${placeholders})`
          )
          .bind(viewerUserId, ...msgIds)
          .all<{ message_id?: number }>();
        for (const s of savedRes?.results || []) {
          if (s.message_id) savedSet.add(Number(s.message_id));
        }
      }
    } catch {
      // ignore if table not ready
    }
  }

  for (const r of rows) {
    const replyId = Number(r.reply_to_id || 0);
    if (replyId > 0 && !replyCache.has(replyId)) {
      const parent = await db
        .prepare(
          `SELECT m.*, u.handle as author_handle
           FROM chat_messages m
           LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
           WHERE m.id = ? LIMIT 1`
        )
        .bind(replyId)
        .first<Record<string, any>>()
        .catch(() => null);
      if (parent) {
        const parentDeleted = Boolean(parent.deleted_at);
        replyCache.set(replyId, {
          id: Number(parent.id),
          authorHandle: String(parent.author_handle || parent.user || 'anidub_fan'),
          content: parentDeleted
            ? SOFT_DELETED_MESSAGE_MASK
            : String(parent.content || parent.text || '').slice(0, 120),
          isDeleted: parentDeleted,
        });
      }
    }

    const isDeleted = Boolean(r.deleted_at);
    const aId = !isDeleted && r.attached_anime_id ? String(r.attached_anime_id) : '';
    if (aId && !animeCache.has(aId) && /^\d+$/.test(aId)) {
      const aRow = await db
        .prepare(
          `SELECT id, title, slug, releaseYear, year, languages, platform, genres, poster, cover_image FROM anime WHERE id = ? LIMIT 1`
        )
        .bind(Number(aId))
        .first<Record<string, any>>()
        .catch(() => null);
      if (aRow) animeCache.set(aId, aRow);
    }
  }

  return rows.map((r) => {
    const msgId = Number(r.id);
    const replyId = Number(r.reply_to_id || 0);
    const threadRootId = Number(r.thread_root_id || 0);
    const isDeleted = Boolean(r.deleted_at);
    const aId = !isDeleted && r.attached_anime_id ? String(r.attached_anime_id) : '';
    const aRow = aId ? animeCache.get(aId) : null;
    const xp = Number(r.author_xp || 0);
    const { rankTier } = computeRankFromXp(xp);
    const rawContent = String(r.content || r.text || '');
    const contentText = isDeleted ? SOFT_DELETED_MESSAGE_MASK : rawContent;

    let mentions: string[] = [];
    if (!isDeleted && r.mentions_json) {
      try {
        const parsed = typeof r.mentions_json === 'string' ? JSON.parse(r.mentions_json) : r.mentions_json;
        if (Array.isArray(parsed)) {
          mentions = parsed.map((m) => String(m || '')).filter(Boolean);
        }
      } catch {
        mentions = [];
      }
    }

    let cardPayload: Record<string, any> | null = null;
    if (!isDeleted && r.card_payload_json) {
      try {
        const parsed =
          typeof r.card_payload_json === 'string'
            ? JSON.parse(r.card_payload_json)
            : r.card_payload_json;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          cardPayload = parsed as Record<string, any>;
        }
      } catch {
        cardPayload = null;
      }
    }

    return {
      id: msgId,
      roomId: String(r.room_id || defaultRoomId),
      authorId: String(r.author_id || r.clerk_user_id || ''),
      authorHandle: String(r.author_handle || r.user || 'anidub_fan'),
      authorName: String(r.author_display_name || r.user || 'AniDub Fan'),
      authorAvatar: r.author_avatar_url || r.avatar || undefined,
      authorSquadId: String(r.author_squad_id || 'tamil-shinobi'),
      authorXp: xp,
      authorRank: rankTier,
      content: contentText,
      clientMsgId: r.client_msg_id ? String(r.client_msg_id) : null,
      replyToId: replyId > 0 ? replyId : null,
      replyTo: replyId > 0 ? replyCache.get(replyId) || null : null,
      threadRootId: threadRootId > 0 ? threadRootId : null,
      attachedAnimeId: isDeleted ? null : aId || null,
      attachedAnime:
        !isDeleted && aRow
          ? {
              id: aRow.id,
              title: String(aRow.title || 'Featured Dub'),
              year: Number(aRow.releaseYear || aRow.year || 2024),
              languages: String(aRow.languages || '')
                .split(/[,|]/)
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 6),
              platform: aRow.platform ? String(aRow.platform) : undefined,
              genres: aRow.genres
                ? String(aRow.genres)
                    .split(/[,|]/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 3)
                : undefined,
              image: aRow.cover_image || aRow.poster || undefined,
              slug: aRow.slug ? String(aRow.slug) : undefined,
            }
          : null,
      isSpoiler: isDeleted ? false : Number(r.is_spoiler || 0) === 1,
      spoilerAnimeId: !isDeleted && r.spoiler_anime_id ? String(r.spoiler_anime_id) : null,
      spoilerSeason:
        !isDeleted && r.spoiler_season !== null && r.spoiler_season !== undefined && Number(r.spoiler_season) > 0
          ? Number(r.spoiler_season)
          : null,
      spoilerEpisode:
        !isDeleted && r.spoiler_episode !== null && r.spoiler_episode !== undefined && Number(r.spoiler_episode) > 0
          ? Number(r.spoiler_episode)
          : null,
      isPinned: !isDeleted && Number(r.is_pinned || 0) === 1,
      pinnedBy: !isDeleted && r.pinned_by ? String(r.pinned_by) : null,
      pinnedAt: !isDeleted && r.pinned_at ? String(r.pinned_at) : null,
      mentions,
      cardPayload,
      isSaved: savedSet.has(msgId),
      isDeleted,
      editedAt: r.edited_at ? String(r.edited_at) : null,
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      deletedBy: r.deleted_by ? String(r.deleted_by) : null,
      updatedAt: r.updated_at ? String(r.updated_at) : r.created_at || new Date().toISOString(),
      reactions: isDeleted ? {} : summarizeReactionsForViewer(r.reactions_json, viewerUserId),
      createdAt: r.created_at || new Date().toISOString(),
    };
  });
}

export function createChatReliabilityRouteHandler(deps?: ChatReliabilityDeps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const resolveAdminAuth = deps?.getAdminAuth || defaultGetAdminAuth;
  const getNowMs = deps?.now || (() => Date.now());

  return async function handleChatReliabilityRoutes(
    ctx: RouteContext
  ): Promise<Response | null> {
    const { request, env, url, path, method, jsonResponse } = ctx;

    const isChatReliabilityRoute =
      path === '/api/community/chat/unread' ||
      /^\/api\/community\/chat\/[^/]+\/read$/.test(path) ||
      /^\/api\/community\/chat\/[^/]+\/mute$/.test(path) ||
      /^\/api\/community\/chat\/[^/]+\/search$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+\/react$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+\/report$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+$/.test(path) ||
      (path !== '/api/community/chat/saved' && /^\/api\/community\/chat\/[^/]+$/.test(path)) ||
      path === '/api/community/blocks' ||
      /^\/api\/community\/blocks\/[^/]+$/.test(path) ||
      path === '/api/admin/community/chat/reports' ||
      /^\/api\/admin\/community\/chat\/reports\/[^/]+$/.test(path);

    if (!isChatReliabilityRoute) {
      return null;
    }

    if (!env.DB) {
      if (method === 'GET') {
        const searchMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/search$/);
        if (searchMatch) {
          return jsonResponse(
            {
              roomId: decodeURIComponent(searchMatch[1]),
              query: String(url.searchParams.get('q') || '').trim(),
              messages: [],
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        const roomGetMatch = path.match(/^\/api\/community\/chat\/([^/]+)$/);
        if (roomGetMatch && roomGetMatch[1] !== 'unread' && roomGetMatch[1] !== 'saved') {
          return jsonResponse(
            {
              roomId: decodeURIComponent(roomGetMatch[1]),
              messages: [],
              updatedMessages: [],
              lastId: 0,
              hasMore: false,
              lastReadMessageId: 0,
              isMuted: false,
              serverTime: new Date(getNowMs()).toISOString(),
            },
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
    // 1. UNREAD COUNTS & PER-ROOM MUTE (GET /unread, POST /:roomId/read, PATCH /:roomId/mute)
    // =========================================================================
    if (path === '/api/community/chat/unread' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required to fetch unread counts.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const readsRes = await db
        .prepare(
          `SELECT room_id, last_read_message_id, is_muted
           FROM chat_room_reads
           WHERE user_id = ?`
        )
        .bind(session.userId)
        .all<{ room_id: string; last_read_message_id?: number; is_muted?: number }>()
        .catch(() => ({ results: [] }));

      const readsMap = new Map<string, { lastReadMessageId: number; isMuted: boolean }>();
      for (const r of readsRes?.results || []) {
        const canonical = sanitizeRoomId(r.room_id);
        readsMap.set(canonical, {
          lastReadMessageId: Math.max(0, Number(r.last_read_message_id || 0)),
          isMuted: Number(r.is_muted || 0) === 1,
        });
      }

      const activeRoomsRes = await db
        .prepare(`SELECT DISTINCT room_id FROM chat_messages`)
        .all<{ room_id?: string }>()
        .catch(() => ({ results: [] }));

      const allRoomIds = new Set<string>(DEFAULT_CHAT_ROOM_IDS);
      for (const r of activeRoomsRes?.results || []) {
        if (r.room_id) allRoomIds.add(sanitizeRoomId(r.room_id));
      }
      for (const rId of readsMap.keys()) {
        allRoomIds.add(rId);
      }

      const roomsSummary: Record<
        string,
        { roomId: string; unreadCount: number; lastReadMessageId: number; isMuted: boolean }
      > = {};
      let totalUnread = 0;

      for (const rId of allRoomIds) {
        const state = readsMap.get(rId) || { lastReadMessageId: 0, isMuted: false };
        const countRow = await db
          .prepare(
            `SELECT COUNT(*) as cnt
             FROM chat_messages
             WHERE room_id = ?
               AND id > ?
               AND deleted_at IS NULL
               AND author_id != ?
               AND author_id NOT IN (
                 SELECT blocked_user_id FROM user_blocks WHERE blocker_id = ?
               )`
          )
          .bind(rId, state.lastReadMessageId, session.userId, session.userId)
          .first<{ cnt?: number }>()
          .catch(() => ({ cnt: 0 }));

        const unreadCount = Math.max(0, Number(countRow?.cnt || 0));
        roomsSummary[rId] = {
          roomId: rId,
          unreadCount,
          lastReadMessageId: state.lastReadMessageId,
          isMuted: state.isMuted,
        };
        if (!state.isMuted) {
          totalUnread += unreadCount;
        }
      }

      return jsonResponse(
        {
          ok: true,
          rooms: roomsSummary,
          totalUnread,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const readRoomMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/read$/);
    if (readRoomMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const roomId = sanitizeRoomId(decodeURIComponent(readRoomMatch[1]));
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }

      let targetMsgId = Number(body.last_read_message_id ?? body.lastReadMessageId ?? 0);
      if (!Number.isInteger(targetMsgId) || targetMsgId <= 0) {
        const maxRow = await db
          .prepare(`SELECT COALESCE(MAX(id), 0) as max_id FROM chat_messages WHERE room_id = ?`)
          .bind(roomId)
          .first<{ max_id?: number }>()
          .catch(() => ({ max_id: 0 }));
        targetMsgId = Math.max(0, Number(maxRow?.max_id || 0));
      }

      const existing = await db
        .prepare(
          `SELECT last_read_message_id, is_muted FROM chat_room_reads WHERE user_id = ? AND room_id = ? LIMIT 1`
        )
        .bind(session.userId, roomId)
        .first<{ last_read_message_id?: number; is_muted?: number }>();

      const nextReadId = Math.max(Number(existing?.last_read_message_id || 0), targetMsgId);
      const isMuted = Number(existing?.is_muted || 0);
      const nowIso = new Date(getNowMs()).toISOString();

      await db
        .prepare(
          `INSERT INTO chat_room_reads (user_id, room_id, last_read_message_id, is_muted, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, room_id) DO UPDATE SET
             last_read_message_id = excluded.last_read_message_id,
             updated_at = excluded.updated_at`
        )
        .bind(session.userId, roomId, nextReadId, isMuted, nowIso)
        .run();

      return jsonResponse(
        {
          ok: true,
          roomId,
          lastReadMessageId: nextReadId,
          isMuted: isMuted === 1,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const muteRoomMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/mute$/);
    if (muteRoomMatch && method === 'PATCH') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const roomId = sanitizeRoomId(decodeURIComponent(muteRoomMatch[1]));
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }

      const existing = await db
        .prepare(
          `SELECT last_read_message_id, is_muted FROM chat_room_reads WHERE user_id = ? AND room_id = ? LIMIT 1`
        )
        .bind(session.userId, roomId)
        .first<{ last_read_message_id?: number; is_muted?: number }>();

      const currentMuted = Number(existing?.is_muted || 0) === 1;
      const explicitMute =
        body.is_muted !== undefined
          ? Boolean(body.is_muted)
          : body.isMuted !== undefined
            ? Boolean(body.isMuted)
            : !currentMuted;

      const nextMutedInt = explicitMute ? 1 : 0;
      const lastReadId = Number(existing?.last_read_message_id || 0);
      const nowIso = new Date(getNowMs()).toISOString();

      await db
        .prepare(
          `INSERT INTO chat_room_reads (user_id, room_id, last_read_message_id, is_muted, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, room_id) DO UPDATE SET
             is_muted = excluded.is_muted,
             updated_at = excluded.updated_at`
        )
        .bind(session.userId, roomId, lastReadId, nextMutedInt, nowIso)
        .run();

      return jsonResponse(
        {
          ok: true,
          roomId,
          isMuted: explicitMute,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 2. PERSISTENT ACCOUNT USER BLOCKS (GET / POST / DELETE /api/community/blocks)
    // =========================================================================
    if (path === '/api/community/blocks' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const res = await db
        .prepare(
          `SELECT b.blocked_user_id, b.created_at,
                  u.handle, u.display_name, u.avatar_url
           FROM user_blocks b
           LEFT JOIN user_profiles u ON (b.blocked_user_id = u.clerk_user_id OR LOWER(b.blocked_user_id) = LOWER(u.handle))
           WHERE b.blocker_id = ?
           ORDER BY b.created_at DESC`
        )
        .bind(session.userId)
        .all<Record<string, any>>();

      const blocks = (res?.results || []).map((r) => ({
        blockedUserId: String(r.blocked_user_id || ''),
        handle: String(r.handle || r.blocked_user_id || ''),
        displayName: String(r.display_name || r.handle || r.blocked_user_id || 'Blocked User'),
        avatarUrl: r.avatar_url || undefined,
        createdAt: String(r.created_at || new Date().toISOString()),
      }));

      return jsonResponse({ ok: true, blocks }, 200, request, { 'Cache-Control': 'no-store' });
    }

    const blockTargetMatch = path.match(/^\/api\/community\/blocks\/([^/]+)$/);
    if (blockTargetMatch && (method === 'POST' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const rawTarget = decodeURIComponent(blockTargetMatch[1]).trim().replace(/^@+/, '');
      if (!rawTarget) {
        return jsonResponse({ error: 'Target user ID or handle is required.' }, 400, request);
      }

      // Resolve target profile if a handle was passed
      const targetProfile = await db
        .prepare(
          `SELECT clerk_user_id, handle, display_name FROM user_profiles
           WHERE clerk_user_id = ? OR LOWER(handle) = LOWER(?)
           LIMIT 1`
        )
        .bind(rawTarget, rawTarget)
        .first<{ clerk_user_id: string; handle: string; display_name: string }>()
        .catch(() => null);

      const resolvedTargetId = targetProfile?.clerk_user_id || rawTarget;
      const viewerProfile = await ensureMinimalProfile(db, session);

      if (
        resolvedTargetId === session.userId ||
        rawTarget.toLowerCase() === viewerProfile.handle.toLowerCase()
      ) {
        return jsonResponse({ error: 'You cannot block your own account.' }, 400, request);
      }

      if (method === 'POST') {
        const nowIso = new Date(getNowMs()).toISOString();
        await db
          .prepare(
            `INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_user_id, created_at)
             VALUES (?, ?, ?)`
          )
          .bind(session.userId, resolvedTargetId, nowIso)
          .run();

        // Atomically sever follow relationships and pending follow requests in both directions
        try {
          await runAtomicBatch(db, [
            db
              .prepare(
                `DELETE FROM user_follows
                 WHERE (follower_id = ? AND following_id = ?)
                    OR (follower_id = ? AND following_id = ?)`
              )
              .bind(session.userId, resolvedTargetId, resolvedTargetId, session.userId),
            db
              .prepare(
                `DELETE FROM follow_requests
                 WHERE (requester_id = ? AND target_id = ?)
                    OR (requester_id = ? AND target_id = ?)`
              )
              .bind(session.userId, resolvedTargetId, resolvedTargetId, session.userId),
          ]);
        } catch {
          // follow_requests table may not exist yet if social graph schema hasn't run; still delete from user_follows
          try {
            await db
              .prepare(
                `DELETE FROM user_follows
                 WHERE (follower_id = ? AND following_id = ?)
                    OR (follower_id = ? AND following_id = ?)`
              )
              .bind(session.userId, resolvedTargetId, resolvedTargetId, session.userId)
              .run();
          } catch {
            // ignore
          }
        }

        return jsonResponse(
          {
            ok: true,
            blockedUserId: resolvedTargetId,
            handle: targetProfile?.handle || rawTarget,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        await db
          .prepare(
            `DELETE FROM user_blocks
             WHERE blocker_id = ?
               AND (blocked_user_id = ? OR LOWER(blocked_user_id) = LOWER(?))`
          )
          .bind(session.userId, resolvedTargetId, rawTarget)
          .run();

        return jsonResponse(
          {
            ok: true,
            unblockedUserId: resolvedTargetId,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 3. FULL SERVER-SIDE ROOM SEARCH (GET /api/community/chat/:roomId/search)
    // =========================================================================
    const roomSearchMatch = path.match(/^\/api\/community\/chat\/([^/]+)\/search$/);
    if (roomSearchMatch && method === 'GET') {
      const roomId = sanitizeRoomId(decodeURIComponent(roomSearchMatch[1]));
      const rawQuery = sanitizeText(url.searchParams.get('q') || '', 120);
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 30) || 30));

      if (!rawQuery) {
        return jsonResponse(
          { ok: true, roomId, query: '', messages: [] },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const viewer = await resolveAuth(request, env).catch(() => null);
      const viewerUserId = viewer?.authenticated ? viewer.userId : null;
      const blockedSet = await getViewerBlockedSet(db, viewerUserId);

      const likePattern = `%${rawQuery.toLowerCase()}%`;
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
             AND m.deleted_at IS NULL
             AND (
               LOWER(COALESCE(m.content, '')) LIKE ?
               OR LOWER(COALESCE(u.handle, '')) LIKE ?
               OR LOWER(COALESCE(u.display_name, '')) LIKE ?
             )
           ORDER BY m.id DESC
           LIMIT ?`
        )
        .bind(roomId, likePattern, likePattern, likePattern, limit)
        .all<Record<string, any>>();

      const filteredRows = (res?.results || [])
        .filter((r) => !isRowBlockedByViewer(r, blockedSet))
        .reverse();

      const messages = await hydrateChatMessages(db, filteredRows, roomId, viewerUserId);

      return jsonResponse(
        {
          ok: true,
          roomId,
          query: rawQuery,
          messages,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 4. MESSAGE REACTIONS, EDIT, SOFT-DELETE & REPORT
    // =========================================================================

    // POST /api/community/chat/messages/:id/react
    const chatReactMatch = path.match(/^\/api\/community\/chat\/messages\/([^/]+)\/react$/);
    if (chatReactMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to react to messages.' },
          401,
          request
        );
      }

      const msgId = Number(decodeURIComponent(chatReactMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const emoji = String(body.emoji || '').trim();
      if (!ALLOWED_CHAT_REACTION_SET.has(emoji)) {
        return jsonResponse(
          { error: `Invalid emoji reaction. Allowed: ${ALLOWED_CHAT_REACTIONS.join(' ')}` },
          400,
          request
        );
      }

      const msgRow = await db
        .prepare(`SELECT id, reactions_json, deleted_at FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<{ id: number; reactions_json?: string | null; deleted_at?: string | null }>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }
      if (msgRow.deleted_at) {
        return jsonResponse({ error: 'Cannot react to a deleted message.' }, 400, request);
      }

      const reactionsMap = parseReactionsMap(msgRow.reactions_json);
      const currentUsers = new Set(reactionsMap[emoji] || []);
      let reacted = false;

      if (currentUsers.has(session.userId)) {
        currentUsers.delete(session.userId);
        reacted = false;
      } else {
        currentUsers.add(session.userId);
        reacted = true;
      }

      if (currentUsers.size === 0) {
        delete reactionsMap[emoji];
      } else {
        reactionsMap[emoji] = Array.from(currentUsers);
      }

      const nowIso = new Date(getNowMs()).toISOString();
      await db
        .prepare(`UPDATE chat_messages SET reactions_json = ?, updated_at = ? WHERE id = ?`)
        .bind(JSON.stringify(reactionsMap), nowIso, msgId)
        .run();

      return jsonResponse(
        {
          ok: true,
          messageId: msgId,
          emoji,
          reacted,
          reactions: summarizeReactionsForViewer(reactionsMap, session.userId),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // POST /api/community/chat/messages/:id/report
    const reportMsgMatch = path.match(/^\/api\/community\/chat\/messages\/([^/]+)\/report$/);
    if (reportMsgMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to report a chat message.' },
          401,
          request
        );
      }

      const msgId = Number(decodeURIComponent(reportMsgMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const reason = String(body.reason || '').trim().toLowerCase();
      if (!VALID_CHAT_REPORT_REASON_SET.has(reason)) {
        return jsonResponse(
          {
            error: `Invalid report reason. Allowed: ${VALID_CHAT_REPORT_REASONS.join(', ')}`,
          },
          400,
          request
        );
      }

      const details = body.details ? sanitizeText(body.details, 400) : null;

      const msgRow = await db
        .prepare(`SELECT id, room_id, author_id FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<{ id: number; room_id?: string; author_id?: string }>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }

      const reportedUserId = String(msgRow.author_id || '');
      if (reportedUserId === session.userId) {
        return jsonResponse({ error: 'You cannot report your own message.' }, 400, request);
      }

      const duplicateOpen = await db
        .prepare(
          `SELECT id FROM chat_message_reports
           WHERE message_id = ? AND reporter_id = ? AND status = 'OPEN'
           LIMIT 1`
        )
        .bind(msgId, session.userId)
        .first<{ id: string }>();

      if (duplicateOpen) {
        return jsonResponse(
          { error: 'You have already submitted an open report for this message.' },
          409,
          request
        );
      }

      const reportId = generateId('cmr');
      const nowIso = new Date(getNowMs()).toISOString();
      const roomId = sanitizeRoomId(msgRow.room_id || 'Global');

      await db
        .prepare(
          `INSERT INTO chat_message_reports (
            id, message_id, room_id, reporter_id, reported_user_id, reason, details, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
        )
        .bind(
          reportId,
          msgId,
          roomId,
          session.userId,
          reportedUserId,
          reason,
          details,
          nowIso
        )
        .run();

      return jsonResponse(
        {
          ok: true,
          report: {
            id: reportId,
            messageId: msgId,
            roomId,
            reporterId: session.userId,
            reportedUserId,
            reason,
            details,
            status: 'OPEN',
            createdAt: nowIso,
          },
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // PATCH & DELETE /api/community/chat/messages/:id (Own Message Edit & Author/Admin Safe Soft-Delete)
    const singleMsgMatch = path.match(/^\/api\/community\/chat\/messages\/([^/]+)$/);
    if (singleMsgMatch && (method === 'PATCH' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const msgId = Number(decodeURIComponent(singleMsgMatch[1]));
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

      const rowAuthorId = String(msgRow.author_id || msgRow.clerk_user_id || '');
      const isAuthor = Boolean(rowAuthorId && rowAuthorId === session.userId);

      if (method === 'PATCH') {
        if (!isAuthor) {
          return jsonResponse(
            { error: 'Forbidden: You can only edit your own chat messages.' },
            403,
            request
          );
        }
        if (msgRow.deleted_at) {
          return jsonResponse(
            { error: 'Cannot edit a message that has been deleted.' },
            400,
            request
          );
        }

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
        }

        const nextContent = sanitizeText(body.content ?? body.text, 1000);
        if (!nextContent) {
          return jsonResponse({ error: 'Edited message content cannot be empty.' }, 400, request);
        }

        const nowIso = new Date(getNowMs()).toISOString();
        const hasLegacyCols = legacyChatSchemaCache.get(unwrapRawD1(db) as unknown as object) === true;

        if (hasLegacyCols) {
          await db
            .prepare(
              `UPDATE chat_messages
               SET content = ?, text = ?, edited_at = ?, updated_at = ?
               WHERE id = ?`
            )
            .bind(nextContent, nextContent, nowIso, nowIso, msgId)
            .run();
        } else {
          await db
            .prepare(
              `UPDATE chat_messages
               SET content = ?, edited_at = ?, updated_at = ?
               WHERE id = ?`
            )
            .bind(nextContent, nowIso, nowIso, msgId)
            .run();
        }

        const updatedRow = {
          ...msgRow,
          content: nextContent,
          text: nextContent,
          edited_at: nowIso,
          updated_at: nowIso,
        };
        const [hydrated] = await hydrateChatMessages(
          db,
          [updatedRow],
          String(msgRow.room_id || 'Global'),
          session.userId
        );

        return jsonResponse(
          {
            ok: true,
            message: hydrated,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        let isAdmin = Boolean(session.isAdmin);
        if (!isAuthor && !isAdmin) {
          const adminCheck = await resolveAdminAuth(request, env).catch(() => null);
          isAdmin = Boolean(adminCheck?.authenticated && adminCheck?.isAdmin);
        }

        if (!isAuthor && !isAdmin) {
          return jsonResponse(
            { error: 'Forbidden: Only the message author or an admin can delete this message.' },
            403,
            request
          );
        }

        const nowIso = new Date(getNowMs()).toISOString();
        const deletedBy = isAdmin && !isAuthor ? `admin:${session.userId}` : session.userId;

        await db
          .prepare(
            `UPDATE chat_messages
             SET deleted_at = ?, deleted_by = ?, updated_at = ?
             WHERE id = ?`
          )
          .bind(nowIso, deletedBy, nowIso, msgId)
          .run();

        const softDeletedRow = {
          ...msgRow,
          deleted_at: nowIso,
          deleted_by: deletedBy,
          updated_at: nowIso,
        };
        const [hydrated] = await hydrateChatMessages(
          db,
          [softDeletedRow],
          String(msgRow.room_id || 'Global'),
          session.userId
        );

        return jsonResponse(
          {
            ok: true,
            deletedId: msgId,
            isSoftDeleted: true,
            message: hydrated,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 5. ADMIN CHAT MODERATION REPORTS (GET & PATCH /api/admin/community/chat/reports)
    // =========================================================================
    if (path === '/api/admin/community/chat/reports' && method === 'GET') {
      const adminSession = await resolveAdminAuth(request, env);
      const userSession = !adminSession.authenticated
        ? await resolveAuth(request, env).catch(() => null)
        : adminSession;
      if (!adminSession.authenticated && !userSession?.authenticated) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Admin access required to view chat moderation reports.' },
          403,
          request
        );
      }

      const statusFilter = String(url.searchParams.get('status') || 'ALL')
        .trim()
        .toUpperCase();

      const rowsRes = await db
        .prepare(
          `SELECT r.*,
                  m.content as message_content,
                  m.deleted_at as message_deleted_at,
                  m.created_at as message_created_at,
                  rep.handle as reporter_handle,
                  rep.display_name as reporter_name,
                  aut.handle as reported_handle,
                  aut.display_name as reported_name
           FROM chat_message_reports r
           LEFT JOIN chat_messages m ON r.message_id = m.id
           LEFT JOIN user_profiles rep ON r.reporter_id = rep.clerk_user_id
           LEFT JOIN user_profiles aut ON r.reported_user_id = aut.clerk_user_id
           ORDER BY CASE WHEN r.status = 'OPEN' THEN 0 ELSE 1 END ASC, r.created_at DESC
           LIMIT 100`
        )
        .all<Record<string, any>>();

      const allReports = (rowsRes?.results || []).map((r) => ({
        id: String(r.id),
        messageId: Number(r.message_id),
        roomId: String(r.room_id || 'Global'),
        reporterId: String(r.reporter_id || ''),
        reporterHandle: String(r.reporter_handle || 'anidub_fan'),
        reporterName: String(r.reporter_name || r.reporter_handle || 'AniDub Fan'),
        reportedUserId: String(r.reported_user_id || ''),
        reportedHandle: String(r.reported_handle || 'user'),
        reportedName: String(r.reported_name || r.reported_handle || 'User'),
        reason: String(r.reason || 'spam'),
        details: r.details ? String(r.details) : null,
        status: String(r.status || 'OPEN') as 'OPEN' | 'RESOLVED_HIDDEN' | 'DISMISSED',
        resolvedBy: r.resolved_by ? String(r.resolved_by) : null,
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
        createdAt: String(r.created_at || new Date().toISOString()),
        messageContent: String(r.message_content || ''),
        messageIsDeleted: Boolean(r.message_deleted_at),
        messageCreatedAt: r.message_created_at ? String(r.message_created_at) : null,
      }));

      const openCount = allReports.filter((r) => r.status === 'OPEN').length;
      const filtered =
        statusFilter !== 'ALL' && statusFilter
          ? allReports.filter((r) => r.status === statusFilter)
          : allReports;

      return jsonResponse(
        {
          ok: true,
          reports: filtered,
          openCount,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const adminReportActionMatch = path.match(/^\/api\/admin\/community\/chat\/reports\/([^/]+)$/);
    if (adminReportActionMatch && method === 'PATCH') {
      const adminSession = await resolveAdminAuth(request, env);
      const userSession = !adminSession.authenticated
        ? await resolveAuth(request, env).catch(() => null)
        : adminSession;
      if (!adminSession.authenticated && !userSession?.authenticated) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Admin access required to resolve chat moderation reports.' },
          403,
          request
        );
      }

      const reportId = decodeURIComponent(adminReportActionMatch[1]);
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const action = String(body.action || '').trim().toLowerCase();
      if (!['dismiss', 'hide_message', 'delete_message', 'restore_message'].includes(action)) {
        return jsonResponse(
          { error: 'Invalid action. Allowed: dismiss, hide_message, delete_message, restore_message' },
          400,
          request
        );
      }

      const reportRow = await db
        .prepare(`SELECT * FROM chat_message_reports WHERE id = ? LIMIT 1`)
        .bind(reportId)
        .first<Record<string, any>>();

      if (!reportRow) {
        return jsonResponse({ error: 'Chat moderation report not found.' }, 404, request);
      }

      const messageId = Number(reportRow.message_id);
      const nowIso = new Date(getNowMs()).toISOString();
      const isHideOrDelete = action === 'hide_message' || action === 'delete_message';
      const nextStatus = isHideOrDelete ? 'RESOLVED' : 'DISMISSED';

      if (isHideOrDelete) {
        await runAtomicBatch(db, [
          db
            .prepare(
              `UPDATE chat_messages
               SET deleted_at = COALESCE(deleted_at, ?),
                   deleted_by = ?,
                   updated_at = ?
               WHERE id = ?`
            )
            .bind(nowIso, `admin:${adminSession.userId}`, nowIso, messageId),
          db
            .prepare(
              `UPDATE chat_message_reports
               SET status = 'RESOLVED',
                   resolved_by = ?,
                   resolved_at = ?
               WHERE id = ? OR (message_id = ? AND status = 'OPEN')`
            )
            .bind(adminSession.userId, nowIso, reportId, messageId),
        ]);
      } else if (action === 'restore_message') {
        await runAtomicBatch(db, [
          db
            .prepare(
              `UPDATE chat_messages
               SET deleted_at = NULL,
                   deleted_by = NULL,
                   updated_at = ?
               WHERE id = ?`
            )
            .bind(nowIso, messageId),
          db
            .prepare(
              `UPDATE chat_message_reports
               SET status = 'DISMISSED',
                   resolved_by = ?,
                   resolved_at = ?
               WHERE id = ?`
            )
            .bind(adminSession.userId, nowIso, reportId),
        ]);
      } else {
        await db
          .prepare(
            `UPDATE chat_message_reports
             SET status = 'DISMISSED',
                 resolved_by = ?,
                 resolved_at = ?
             WHERE id = ?`
          )
          .bind(adminSession.userId, nowIso, reportId)
          .run();
      }

      return jsonResponse(
        {
          ok: true,
          report: {
            id: reportId,
            messageId,
            roomId: String(reportRow.room_id || 'Global'),
            status: nextStatus,
            action,
            resolvedBy: adminSession.userId,
            resolvedAt: nowIso,
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 6. GET & POST /api/community/chat/:roomId (Backward History, Delta Polling & Idempotent Send)
    // =========================================================================
    const chatRoomMatch = path.match(/^\/api\/community\/chat\/([^/]+)$/);
    if (chatRoomMatch) {
      const roomId = sanitizeRoomId(decodeURIComponent(chatRoomMatch[1]));

      if (method === 'GET') {
        const afterId = Math.max(0, Number(url.searchParams.get('after_id') || 0) || 0);
        const beforeId = Math.max(0, Number(url.searchParams.get('before_id') || 0) || 0);
        const updatedSince = sanitizeText(url.searchParams.get('updated_since') || '', 60);
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50));

        const viewer = await resolveAuth(request, env).catch(() => null);
        const viewerUserId = viewer?.authenticated ? viewer.userId : null;
        const blockedSet = await getViewerBlockedSet(db, viewerUserId);

        let rows: Record<string, any>[] = [];
        let hasMore = false;

        if (beforeId > 0) {
          // Backward history pagination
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
               WHERE m.room_id = ? AND m.id < ?
               ORDER BY m.id DESC
               LIMIT ?`
            )
            .bind(roomId, beforeId, limit + 1)
            .all<Record<string, any>>();

          const rawResults = res?.results || [];
          hasMore = rawResults.length > limit;
          rows = rawResults.slice(0, limit).reverse();
        } else if (afterId > 0) {
          // Forward cursor polling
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
               WHERE m.room_id = ? AND m.id > ?
               ORDER BY m.id ASC
               LIMIT ?`
            )
            .bind(roomId, afterId, limit)
            .all<Record<string, any>>();
          rows = res?.results || [];
        } else {
          // Initial load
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
               ORDER BY m.id DESC
               LIMIT ?`
            )
            .bind(roomId, limit + 1)
            .all<Record<string, any>>();

          const rawResults = res?.results || [];
          hasMore = rawResults.length > limit;
          rows = rawResults.slice(0, limit).reverse();
        }

        const visibleRows = rows.filter((r) => !isRowBlockedByViewer(r, blockedSet));
        const messages = await hydrateChatMessages(db, visibleRows, roomId, viewerUserId);

        // Delta sync: fetch recently edited, soft-deleted, or reaction-updated messages
        let updatedMessages: any[] = [];
        if (updatedSince) {
          const updatedQuerySql =
            afterId > 0
              ? `SELECT m.*,
                        u.handle as author_handle,
                        u.display_name as author_display_name,
                        u.avatar_url as author_avatar_url,
                        u.squad_id as author_squad_id,
                        u.xp as author_xp
                 FROM chat_messages m
                 LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
                 WHERE m.room_id = ?
                   AND m.id <= ?
                   AND m.updated_at IS NOT NULL
                   AND m.updated_at > ?
                 ORDER BY m.updated_at ASC
                 LIMIT 100`
              : `SELECT m.*,
                        u.handle as author_handle,
                        u.display_name as author_display_name,
                        u.avatar_url as author_avatar_url,
                        u.squad_id as author_squad_id,
                        u.xp as author_xp
                 FROM chat_messages m
                 LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
                 WHERE m.room_id = ?
                   AND m.updated_at IS NOT NULL
                   AND m.updated_at > ?
                 ORDER BY m.updated_at ASC
                 LIMIT 100`;

          const updatedRes =
            afterId > 0
              ? await db
                  .prepare(updatedQuerySql)
                  .bind(roomId, afterId, updatedSince)
                  .all<Record<string, any>>()
                  .catch(() => ({ results: [] }))
              : await db
                  .prepare(updatedQuerySql)
                  .bind(roomId, updatedSince)
                  .all<Record<string, any>>()
                  .catch(() => ({ results: [] }));

          const visibleUpdated = (updatedRes?.results || []).filter(
            (r) => !isRowBlockedByViewer(r, blockedSet)
          );
          if (visibleUpdated.length > 0) {
            updatedMessages = await hydrateChatMessages(db, visibleUpdated, roomId, viewerUserId);
          }
        }

        let lastReadMessageId = 0;
        let isMuted = false;
        if (viewerUserId) {
          const readRow = await db
            .prepare(
              `SELECT last_read_message_id, is_muted FROM chat_room_reads WHERE user_id = ? AND room_id = ? LIMIT 1`
            )
            .bind(viewerUserId, roomId)
            .first<{ last_read_message_id?: number; is_muted?: number }>()
            .catch(() => null);
          if (readRow) {
            lastReadMessageId = Math.max(0, Number(readRow.last_read_message_id || 0));
            isMuted = Number(readRow.is_muted || 0) === 1;
          }
        }

        const lastId =
          messages.length > 0
            ? Math.max(...messages.map((m) => m.id), afterId)
            : afterId;

        const serverTime = new Date(getNowMs()).toISOString();

        return jsonResponse(
          {
            roomId,
            messages,
            updatedMessages,
            lastId,
            hasMore,
            lastReadMessageId,
            isMuted,
            serverTime,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'POST') {
        const session = await resolveAuth(request, env);
        if (!session.authenticated || !session.userId) {
          return jsonResponse(
            { error: 'Authentication required. Please sign in to send chat messages.' },
            401,
            request
          );
        }

        const lowerRoomId = roomId.toLowerCase();
        const isReadOnlyChannel =
          lowerRoomId === 'announcements' ||
          lowerRoomId === 'dubradar' ||
          lowerRoomId === 'dub-radar' ||
          lowerRoomId === 'dub_radar';

        if (isReadOnlyChannel) {
          const adminSession = session.isAdmin
            ? session
            : await resolveAdminAuth(request, env).catch(() => null);
          if (!adminSession?.authenticated || !adminSession?.isAdmin) {
            return jsonResponse(
              {
                error:
                  lowerRoomId === 'announcements'
                    ? 'Forbidden: Only verified AniDub editors can publish in #Announcements.'
                    : 'Forbidden: Only verified AniDub editors can publish in #Dub Radar.',
              },
              403,
              request
            );
          }
        }

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
        }

        const content = sanitizeText(body.content ?? body.message ?? body.text, 1000);
        const attachedAnimeId =
          body.attached_anime_id ?? body.attachedAnimeId
            ? sanitizeText(body.attached_anime_id ?? body.attachedAnimeId, 60)
            : null;
        const replyToIdRaw = Number(body.reply_to_id ?? body.replyToId ?? 0);
        const replyToId =
          Number.isInteger(replyToIdRaw) && replyToIdRaw > 0 ? replyToIdRaw : null;
        const threadRootIdRaw = Number(
          body.thread_root_id ?? body.threadRootId ?? replyToId ?? 0
        );
        const threadRootId =
          Number.isInteger(threadRootIdRaw) && threadRootIdRaw > 0 ? threadRootIdRaw : null;

        const spoilerAnimeId =
          body.spoiler_anime_id ?? body.spoilerAnimeId
            ? sanitizeText(body.spoiler_anime_id ?? body.spoilerAnimeId, 60)
            : null;
        const spoilerSeasonRaw = Number(body.spoiler_season ?? body.spoilerSeason ?? 0);
        const spoilerSeason =
          Number.isInteger(spoilerSeasonRaw) && spoilerSeasonRaw > 0 ? spoilerSeasonRaw : null;
        const spoilerEpisodeRaw = Number(body.spoiler_episode ?? body.spoilerEpisode ?? 0);
        const spoilerEpisode =
          Number.isInteger(spoilerEpisodeRaw) && spoilerEpisodeRaw > 0 ? spoilerEpisodeRaw : null;

        const isSpoiler =
          body.is_spoiler || body.isSpoiler || spoilerEpisode !== null ? 1 : 0;

        const extractedMentions = extractMentionsFromContent(content);
        const mentionsJson = JSON.stringify(extractedMentions);

        const clientMsgId =
          body.client_msg_id ?? body.clientMsgId
            ? sanitizeText(body.client_msg_id ?? body.clientMsgId, 80)
            : null;

        if (!content && !attachedAnimeId) {
          return jsonResponse({ error: 'Message content cannot be empty.' }, 400, request);
        }

        // 1. Idempotency check: if (room_id, author_id, client_msg_id) already exists, return 200 without duplicating
        if (clientMsgId) {
          const existingRow = await db
            .prepare(
              `SELECT m.*,
                      u.handle as author_handle,
                      u.display_name as author_display_name,
                      u.avatar_url as author_avatar_url,
                      u.squad_id as author_squad_id,
                      u.xp as author_xp
               FROM chat_messages m
               LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
               WHERE m.room_id = ? AND m.author_id = ? AND m.client_msg_id = ?
               LIMIT 1`
            )
            .bind(roomId, session.userId, clientMsgId)
            .first<Record<string, any>>();

          if (existingRow) {
            const [hydratedExisting] = await hydrateChatMessages(
              db,
              [existingRow],
              roomId,
              session.userId
            );
            return jsonResponse(
              {
                ok: true,
                deduplicated: true,
                xpAwarded: 0,
                message: hydratedExisting,
              },
              200,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
        }

        const nowMs = getNowMs();
        const nowIso = new Date(nowMs).toISOString();

        // 2. Server-side rate limiting: max 1 message per 2 seconds per user (when custom clock is injected or in production)
        const shouldEnforceRateLimit = Boolean(deps?.now) || !deps?.getAuth;
        if (shouldEnforceRateLimit) {
          const lastMsg = await db
            .prepare(
              `SELECT created_at FROM chat_messages WHERE author_id = ? ORDER BY id DESC LIMIT 1`
            )
            .bind(session.userId)
            .first<{ created_at?: string }>();

          if (lastMsg?.created_at) {
            const lastMs = Date.parse(lastMsg.created_at);
            if (!Number.isNaN(lastMs) && nowMs - lastMs < CHAT_RATE_LIMIT_MS) {
              return jsonResponse(
                { error: 'Slow down! Please wait 2 seconds between chat messages.' },
                429,
                request,
                { 'Retry-After': '2', 'Cache-Control': 'no-store' }
              );
            }
          }
        }

        const profile = await ensureMinimalProfile(db, session);

        // 3. Daily XP cap check (max 10 rewarded messages = +20 XP/day)
        const utcDayStart = `${nowIso.slice(0, 10)}T00:00:00.000Z`;
        const dailyCountRow = await db
          .prepare(
            `SELECT COUNT(*) as cnt FROM chat_messages WHERE author_id = ? AND created_at >= ?`
          )
          .bind(session.userId, utcDayStart)
          .first<{ cnt?: number }>()
          .catch(() => ({ cnt: 0 }));

        const shouldAwardXp = Number(dailyCountRow?.cnt || 0) < CHAT_DAILY_XP_CAP_MESSAGES;
        const rawDb = unwrapRawD1(db);
        const runLegacyInsert = async () => {
          const insertRes = await db
            .prepare(
              `INSERT INTO chat_messages (
                user, text, timestamp, clerk_user_id, avatar,
                room_id, author_id, content, reply_to_id, attached_anime_id,
                is_spoiler, spoiler_anime_id, spoiler_season, spoiler_episode,
                thread_root_id, mentions_json, reactions_json, client_msg_id, updated_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`
            )
            .bind(
              profile.handle,
              content,
              nowIso,
              session.userId,
              profile.avatar_url || null,
              roomId,
              session.userId,
              content,
              replyToId,
              attachedAnimeId,
              isSpoiler,
              spoilerAnimeId,
              spoilerSeason,
              spoilerEpisode,
              threadRootId,
              mentionsJson,
              clientMsgId,
              nowIso,
              nowIso
            )
            .run();
          return Number(insertRes?.meta?.last_row_id || 0);
        };

        let insertedId = 0;
        if (legacyChatSchemaCache.get(rawDb as unknown as object) === true) {
          insertedId = await runLegacyInsert();
        } else {
          try {
            const insertRes = await db
              .prepare(
                `INSERT INTO chat_messages (
                  room_id, author_id, content, reply_to_id, attached_anime_id,
                  is_spoiler, spoiler_anime_id, spoiler_season, spoiler_episode,
                  thread_root_id, mentions_json, reactions_json, client_msg_id, updated_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`
              )
              .bind(
                roomId,
                session.userId,
                content,
                replyToId,
                attachedAnimeId,
                isSpoiler,
                spoilerAnimeId,
                spoilerSeason,
                spoilerEpisode,
                threadRootId,
                mentionsJson,
                clientMsgId,
                nowIso,
                nowIso
              )
              .run();
            insertedId = Number(insertRes?.meta?.last_row_id || 0);
          } catch (insertErr) {
            if (getErrorMessage(insertErr).toLowerCase().includes('not null constraint failed')) {
              await ensureChatReliabilitySchema(rawDb);
              insertedId = await runLegacyInsert();
            } else {
              throw insertErr;
            }
          }
        }

        // 4. Lazy Anime Discussion Thread tracking: if roomId is 'anime:<id>', lazily create/update anime_discussion_threads
        if (roomId.toLowerCase().startsWith('anime:')) {
          const animeThreadId = roomId.slice(6).trim();
          if (animeThreadId) {
            await db
              .prepare(
                `INSERT INTO anime_discussion_threads (anime_id, room_id, last_message_at, message_count, created_at)
                 VALUES (?, ?, ?, 1, ?)
                 ON CONFLICT(anime_id) DO UPDATE SET
                   last_message_at = excluded.last_message_at,
                   message_count = anime_discussion_threads.message_count + 1`
              )
              .bind(animeThreadId, `anime:${animeThreadId}`, nowIso, nowIso)
              .run()
              .catch(() => {});
          }
        }

        if (shouldAwardXp) {
          await db
            .prepare(
              `UPDATE user_profiles SET xp = COALESCE(xp, 0) + 2, updated_at = ? WHERE clerk_user_id = ?`
            )
            .bind(nowIso, session.userId)
            .run();
        }

        // Automatically advance sender's read cursor in this room
        if (insertedId > 0) {
          await db
            .prepare(
              `INSERT INTO chat_room_reads (user_id, room_id, last_read_message_id, is_muted, updated_at)
               VALUES (?, ?, ?, 0, ?)
               ON CONFLICT(user_id, room_id) DO UPDATE SET
                 last_read_message_id = MAX(chat_room_reads.last_read_message_id, excluded.last_read_message_id),
                 updated_at = excluded.updated_at`
            )
            .bind(session.userId, roomId, insertedId, nowIso)
            .run()
            .catch(() => {});

          if (extractedMentions.length > 0) {
            await notifyHandleMentions(db, {
              actorId: session.userId,
              actorHandle: profile.handle,
              text: content,
              entityId: `${roomId}:${insertedId}`,
              entityUrl: `/community?tab=rooms&room=${encodeURIComponent(roomId)}`,
              contextLabel: `#${roomId} chat`,
              nowIso,
            });
          }
        }

        const xp = Number(profile.xp || 0) + (shouldAwardXp ? 2 : 0);
        const { rankTier } = computeRankFromXp(xp);

        const createdRow = {
          id: insertedId,
          room_id: roomId,
          author_id: session.userId,
          author_handle: profile.handle,
          author_display_name: profile.display_name,
          author_avatar_url: profile.avatar_url || null,
          author_squad_id: String(profile.squad_id || 'tamil-shinobi'),
          author_xp: xp,
          content,
          client_msg_id: clientMsgId,
          reply_to_id: replyToId,
          thread_root_id: threadRootId,
          attached_anime_id: attachedAnimeId,
          is_spoiler: isSpoiler,
          spoiler_anime_id: spoilerAnimeId,
          spoiler_season: spoilerSeason,
          spoiler_episode: spoilerEpisode,
          mentions_json: mentionsJson,
          reactions_json: '{}',
          edited_at: null,
          deleted_at: null,
          deleted_by: null,
          updated_at: nowIso,
          created_at: nowIso,
        };

        const [hydratedMessage] = await hydrateChatMessages(
          db,
          [createdRow],
          roomId,
          session.userId
        );

        return jsonResponse(
          {
            ok: true,
            deduplicated: false,
            xpAwarded: shouldAwardXp ? 2 : 0,
            message: {
              ...hydratedMessage,
              authorRank: rankTier,
            },
          },
          201,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    return null;
  };
}

export const handleChatReliabilityRoutes = createChatReliabilityRouteHandler();
