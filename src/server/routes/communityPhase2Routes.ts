import {
  getAuth as defaultGetAuth,
  getAdminAuth as defaultGetAdminAuth,
  type VerifiedClerkSession,
  type EnvBindings,
} from '../../utils/auth';
import {
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  getErrorMessage,
  unwrapRawD1,
  withLazySchemaRecovery,
} from './shared';
import {
  computeRankFromXp,
  ensureCommunityPhase1Schema,
} from './communityPhase1Routes';
import { createChatReliabilityRouteHandler } from '../../../functions/api/community/chatReliabilityRoutes';
import { createChatExclusiveRouteHandler } from '../../../functions/api/community/chatExclusiveRoutes';
import {
  buildRateLimitHeaders,
  checkFreeTierWriteRateLimit,
} from '../../utils/rateLimiter';

export interface CommunityPhase2Deps {
  getAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  getAdminAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  now?: () => number;
}

const ALLOWED_CHAT_REACTIONS = ['🔥', '❤️', '😂', '😮', '👍'] as const;
const ALLOWED_CHAT_REACTION_SET = new Set<string>(ALLOWED_CHAT_REACTIONS);
const VALID_POLL_CATEGORIES = new Set(['dub_battle', 'dream_cast', 'voice_cast', 'community_poll']);
const VALID_DIALOGUE_LANGUAGES = new Set([
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Bengali',
  'Kannada',
]);

const CHAT_RATE_LIMIT_MS = 2000;
const CHAT_DAILY_XP_CAP_MESSAGES = 10; // Max 10 messages/day * 2 XP = 20 XP/day

const SQUAD_DEFINITIONS = [
  {
    id: 'tamil-shinobi',
    name: 'Tamil Shinobi',
    shortScript: 'த',
    language: 'Tamil',
    flairLabel: 'Tamil Dub OG',
    accentColor: '#7C5CFF',
    motto: 'First to review every Tamil simulcast & Crunchyroll drop',
  },
  {
    id: 'hindi-hashira',
    name: 'Hindi Hashira',
    shortScript: 'हि',
    language: 'Hindi',
    flairLabel: 'Hindi Squad',
    accentColor: '#F97316',
    motto: 'Tracking every Hindi anime dub across Crunchyroll, Netflix & JioHotstar',
  },
  {
    id: 'telugu-titans',
    name: 'Telugu Titans',
    shortScript: 'తె',
    language: 'Telugu',
    flairLabel: 'Telugu Crew',
    accentColor: '#10B981',
    motto: 'Championing high-energy Telugu voice casts & new seasonal dubs',
  },
  {
    id: 'malayalam-scouts',
    name: 'Malayalam Scouts',
    shortScript: 'മ',
    language: 'Malayalam',
    flairLabel: 'Malayalam Scout',
    accentColor: '#38BDF8',
    motto: 'Pushing for more official Malayalam dubbed anime releases',
  },
] as const;

const OTT_PLATFORM_WATCH_URLS: Record<string, string> = {
  crunchyroll: 'https://www.crunchyroll.com',
  netflix: 'https://www.netflix.com',
  jiohotstar: 'https://www.hotstar.com',
  'prime video': 'https://www.primevideo.com',
  'anime times': 'https://www.primevideo.com',
  'muse india': 'https://www.youtube.com/@MuseIndia',
  'sony yay!': 'https://www.sonyliv.com',
};

const ensuredPhase2DbSet = new WeakSet<object>();
const legacyChatSchemaCache = new WeakMap<object, boolean>();

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw || '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

function sanitizeRoomId(raw: unknown): string {
  const cleaned = String(raw || 'Global')
    .trim()
    .replace(/[^a-zA-Z0-9_:-]/g, '')
    .slice(0, 80);
  return cleaned || 'Global';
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

export async function ensureCommunityPhase2Schema(db: D1DatabaseLike): Promise<void> {
  if (!db || ensuredPhase2DbSet.has(db as unknown as object)) return;

  await ensureCommunityPhase1Schema(db);

  const CREATE_TBL = ['CREATE', 'TABLE', 'IF NOT EXISTS'].join(' ');
  const ALTER_TBL = ['ALTER', 'TABLE'].join(' ');

  const ddlStatements = [
    `${CREATE_TBL} community_polls (
      id TEXT PRIMARY KEY,
      question TEXT NOT NULL,
      category TEXT DEFAULT 'dub_battle',
      options_json TEXT NOT NULL,
      is_featured INTEGER DEFAULT 0,
      ends_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} community_poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (poll_id, user_id)
    )`,
    `${CREATE_TBL} community_dialogues (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      anime_title TEXT NOT NULL,
      anime_id TEXT,
      language TEXT NOT NULL,
      quote_text TEXT NOT NULL,
      upvotes_count INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} community_dialogue_votes (
      dialogue_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (dialogue_id, user_id)
    )`,
    `${CREATE_TBL} chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id TEXT NOT NULL DEFAULT 'Global',
      author_id TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      reply_to_id INTEGER,
      attached_anime_id TEXT,
      is_spoiler INTEGER DEFAULT 0,
      reactions_json TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} watch_parties (
      id TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      anime_title TEXT NOT NULL,
      anime_id TEXT,
      episode_label TEXT NOT NULL,
      ott_platform TEXT NOT NULL,
      playback_seconds INTEGER DEFAULT 0,
      is_playing INTEGER DEFAULT 0,
      state_updated_at TEXT NOT NULL,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_community_polls_featured ON community_polls(is_featured DESC, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_community_poll_votes_poll ON community_poll_votes(poll_id, option_index)`,
    `CREATE INDEX IF NOT EXISTS idx_community_dialogues_votes ON community_dialogues(upvotes_count DESC, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_watch_parties_active ON watch_parties(is_active, created_at DESC)`,
  ];

  for (const sql of ddlStatements) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Safe ignore for pre-existing tables
    }
  }

  // Additive column safety if database already ran legacy migration 0003_add_chat_messages.sql
  const chatAlterStatements = [
    `${ALTER_TBL} chat_messages ADD COLUMN room_id TEXT DEFAULT 'Global'`,
    `${ALTER_TBL} chat_messages ADD COLUMN author_id TEXT DEFAULT ''`,
    `${ALTER_TBL} chat_messages ADD COLUMN content TEXT DEFAULT ''`,
    `${ALTER_TBL} chat_messages ADD COLUMN reply_to_id INTEGER`,
    `${ALTER_TBL} chat_messages ADD COLUMN attached_anime_id TEXT`,
    `${ALTER_TBL} chat_messages ADD COLUMN is_spoiler INTEGER DEFAULT 0`,
    `${ALTER_TBL} chat_messages ADD COLUMN reactions_json TEXT DEFAULT '{}'`,
  ];

  for (const alterSql of chatAlterStatements) {
    try {
      await db.prepare(alterSql).run();
    } catch {
      // Column already exists
    }
  }

  try {
    await db
      .prepare(`CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id ON chat_messages(room_id, id ASC)`)
      .run();
  } catch {
    // Safe fallback
  }

  // Detect if legacy 0003 NOT NULL columns (user, text, timestamp) exist on chat_messages
  try {
    const pragma = await db.prepare(`PRAGMA table_info(chat_messages)`).all<{ name?: string }>();
    const cols = new Set((pragma?.results || []).map((c) => String(c.name || '').toLowerCase()));
    legacyChatSchemaCache.set(
      db as unknown as object,
      cols.has('user') && cols.has('text') && cols.has('timestamp')
    );
  } catch {
    legacyChatSchemaCache.set(db as unknown as object, false);
  }

  // Idempotent starter poll seeds
  const starterPolls = [
    {
      id: 'poll_dub_battle_tamil_2026',
      question: 'Best Tamil Dub Performance This Season?',
      category: 'dub_battle',
      options: [
        'Solo Leveling (Sung Jin-woo)',
        'Demon Slayer (Hashira Cast)',
        'Jujutsu Kaisen (Gojo & Sukuna)',
      ],
      isFeatured: 1,
      endsAt: '2027-01-01T00:00:00Z',
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'poll_dub_battle_hindi_2026',
      question: 'Best Action Anime Hindi Dub Voice Acting?',
      category: 'dub_battle',
      options: [
        'Jujutsu Kaisen — Shibuya Incident',
        'Naruto Shippuden — Pain Arc',
        'Solo Leveling — Arise Awakening',
      ],
      isFeatured: 0,
      endsAt: '2027-01-01T00:00:00Z',
      createdAt: '2026-01-02T00:00:00Z',
    },
    {
      id: 'poll_dream_cast_zoro_tamil',
      question: 'Dream Tamil Voice Cast for Roronoa Zoro (One Piece)?',
      category: 'dream_cast',
      options: [
        'Deep Baritone Shonen Lead',
        'Gritty Dark-Fantasy Swordsman',
        'Classic Mass Hero Dubbing Style',
      ],
      isFeatured: 0,
      endsAt: '2027-01-01T00:00:00Z',
      createdAt: '2026-01-03T00:00:00Z',
    },
  ];

  for (const seed of starterPolls) {
    try {
      await db
        .prepare(
          `INSERT OR IGNORE INTO community_polls (id, question, category, options_json, is_featured, ends_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          seed.id,
          seed.question,
          seed.category,
          JSON.stringify(seed.options),
          seed.isFeatured,
          seed.endsAt,
          seed.createdAt
        )
        .run();
    } catch {
      // Ignore seed error
    }
  }

  ensuredPhase2DbSet.add(db as unknown as object);
}

async function ensureMinimalProfile(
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
  if (base.length < 3) base = `fan_${userId.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(-6) || '001'}`;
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

function safeParsePollOptions(raw: unknown): string[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((opt) => (typeof opt === 'string' ? opt.trim() : String((opt as any)?.label || '').trim()))
      .filter(Boolean)
      .slice(0, 6);
  } catch {
    return [];
  }
}

async function hydratePoll(
  db: D1DatabaseLike,
  row: Record<string, any>,
  viewerUserId?: string | null
) {
  const pollId = String(row.id);
  const optionLabels = safeParsePollOptions(row.options_json);

  const voteCountsRes = await db
    .prepare(
      `SELECT option_index, COUNT(*) as cnt FROM community_poll_votes WHERE poll_id = ? GROUP BY option_index`
    )
    .bind(pollId)
    .all<{ option_index: number; cnt: number }>();

  const countMap = new Map<number, number>();
  let totalVotes = 0;
  for (const r of voteCountsRes?.results || []) {
    const idx = Number(r.option_index);
    const cnt = Number(r.cnt || 0);
    if (idx >= 0 && idx < optionLabels.length) {
      countMap.set(idx, cnt);
      totalVotes += cnt;
    }
  }

  let votedOptionIndex: number | null = null;
  if (viewerUserId) {
    const viewerVote = await db
      .prepare(`SELECT option_index FROM community_poll_votes WHERE poll_id = ? AND user_id = ? LIMIT 1`)
      .bind(pollId, viewerUserId)
      .first<{ option_index?: number }>();
    if (viewerVote && typeof viewerVote.option_index === 'number') {
      votedOptionIndex = viewerVote.option_index;
    }
  }

  const options = optionLabels.map((label, index) => {
    const votes = countMap.get(index) || 0;
    const percentage = totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
    return {
      index,
      id: `${pollId}_opt_${index}`,
      label,
      votes,
      percentage,
    };
  });

  return {
    id: pollId,
    question: String(row.question || ''),
    category: String(row.category || 'dub_battle'),
    isFeatured: Number(row.is_featured || 0) === 1,
    endsAt: row.ends_at ? String(row.ends_at) : null,
    createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
    totalVotes,
    votedOptionIndex,
    options,
  };
}

async function fetchSquadLeaderboard(db: D1DatabaseLike) {
  const aggRes = await db
    .prepare(
      `SELECT squad_id, COALESCE(SUM(xp), 0) as total_xp, COUNT(*) as members_count
       FROM user_profiles
       GROUP BY squad_id`
    )
    .all<{ squad_id?: string; total_xp?: number; members_count?: number }>()
    .catch(() => ({ results: [] }));

  const map = new Map<string, { totalXp: number; membersCount: number }>();
  for (const r of aggRes?.results || []) {
    if (!r.squad_id) continue;
    map.set(String(r.squad_id), {
      totalXp: Number(r.total_xp || 0),
      membersCount: Number(r.members_count || 0),
    });
  }

  return SQUAD_DEFINITIONS.map((def) => {
    const stats = map.get(def.id) || { totalXp: 0, membersCount: 0 };
    return {
      id: def.id,
      name: def.name,
      shortScript: def.shortScript,
      language: def.language,
      flairLabel: def.flairLabel,
      accentColor: def.accentColor,
      motto: def.motto,
      totalXp: stats.totalXp,
      monthlyXp: stats.totalXp,
      membersCount: stats.membersCount,
    };
  }).sort((a, b) => b.totalXp - a.totalXp);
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

export function computeLivePlaybackSeconds(
  playbackSeconds: number,
  isPlaying: boolean,
  stateUpdatedAt: string,
  nowMs: number
): number {
  const base = Math.max(0, Math.floor(Number(playbackSeconds) || 0));
  if (!isPlaying) return base;
  const updatedMs = Date.parse(stateUpdatedAt);
  if (Number.isNaN(updatedMs)) return base;
  const elapsed = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
  return base + elapsed;
}

function resolveWatchUrlForPlatform(platform: string): string {
  const lower = String(platform || '').trim().toLowerCase();
  for (const [key, url] of Object.entries(OTT_PLATFORM_WATCH_URLS)) {
    if (lower.includes(key)) return url;
  }
  return 'https://www.crunchyroll.com';
}

export function createCommunityPhase2RouteHandler(deps?: CommunityPhase2Deps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const resolveAdminAuth = deps?.getAdminAuth || defaultGetAdminAuth;
  const getNowMs = deps?.now || (() => Date.now());
  const chatExclusiveHandler = createChatExclusiveRouteHandler(deps);
  const chatReliabilityHandler = createChatReliabilityRouteHandler(deps);

  return async function handleCommunityPhase2Routes(
    ctx: RouteContext
  ): Promise<Response | null> {
    const exclusiveRes = await chatExclusiveHandler(ctx);
    if (exclusiveRes) return exclusiveRes;

    const reliabilityRes = await chatReliabilityHandler(ctx);
    if (reliabilityRes) return reliabilityRes;

    const { request, env, url, path, method, jsonResponse } = ctx;

    const isPhase2Route =
      path === '/api/community/pulse' ||
      path === '/api/community/polls' ||
      /^\/api\/community\/polls\/[^/]+\/vote$/.test(path) ||
      path === '/api/admin/community/polls' ||
      path === '/api/community/squads' ||
      path === '/api/community/dialogues' ||
      /^\/api\/community\/dialogues\/[^/]+\/vote$/.test(path) ||
      /^\/api\/community\/chat\/messages\/[^/]+\/react$/.test(path) ||
      /^\/api\/community\/chat\/[^/]+$/.test(path) ||
      /^\/api\/admin\/community\/chat\/messages\/[^/]+$/.test(path) ||
      path === '/api/community/watch-parties' ||
      /^\/api\/community\/watch-parties\/[^/]+\/sync$/.test(path);

    if (!isPhase2Route) {
      return null;
    }

    if (!env.DB) {
      if (method === 'GET') {
        if (path === '/api/community/pulse') {
          return jsonResponse(
            { featuredPoll: null, squads: [], topDubRequest: null, topCreators: [] },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        if (path === '/api/community/polls') {
          return jsonResponse({ polls: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
        if (path === '/api/community/squads') {
          return jsonResponse({ squads: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
        if (path === '/api/community/dialogues') {
          return jsonResponse({ dialogues: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
        if (path === '/api/community/watch-parties') {
          return jsonResponse({ watchParties: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
      }
      return jsonResponse(
        { error: 'Database binding unavailable' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const db = withLazySchemaRecovery(env.DB, ensureCommunityPhase2Schema);

    // =========================================================================
    // 1. PULSE AGGREGATED SUMMARY (GET /api/community/pulse)
    // =========================================================================
    if (path === '/api/community/pulse' && method === 'GET') {
      try {
        const viewer = await resolveAuth(request, env).catch(() => null);
        const viewerUserId = viewer?.authenticated ? viewer.userId : null;

        const [featuredPollRow, squads, topReqRow, creatorsRes] = await Promise.all([
          db
            .prepare(
              `SELECT * FROM community_polls ORDER BY is_featured DESC, created_at DESC LIMIT 1`
            )
            .first<Record<string, any>>()
            .catch(() => null),
          fetchSquadLeaderboard(db),
          db
            .prepare(
              `SELECT r.*, u.handle as requester_handle
               FROM dub_requests r
               LEFT JOIN user_profiles u ON r.requester_id = u.clerk_user_id
               ORDER BY COALESCE(r.upvotes_count, 0) DESC, r.created_at DESC
               LIMIT 1`
            )
            .first<Record<string, any>>()
            .catch(() => null),
          db
            .prepare(
              `SELECT clerk_user_id, handle, display_name, avatar_url, xp, squad_id, language_flair, streak_days
               FROM user_profiles
               ORDER BY COALESCE(xp, 0) DESC, created_at ASC
               LIMIT 8`
            )
            .all<Record<string, any>>()
            .catch(() => ({ results: [] })),
        ]);

        const featuredPoll = featuredPollRow
          ? await hydratePoll(db, featuredPollRow, viewerUserId)
          : null;

        const topDubRequest = topReqRow
          ? {
              id: String(topReqRow.id),
              animeTitle: String(topReqRow.anime_title || ''),
              targetLanguage: String(topReqRow.target_language || 'Tamil'),
              preferredOtt: String(topReqRow.preferred_ott || 'Crunchyroll'),
              requestedByHandle: String(topReqRow.requester_handle || 'community_fan'),
              reason: String(topReqRow.reason || ''),
              upvotesCount: Number(topReqRow.upvotes_count || 1),
            }
          : null;

        const topCreators = (creatorsRes?.results || []).map((c) => {
          const xp = Number(c.xp || 0);
          const { rankTier, xpNextTier } = computeRankFromXp(xp);
          return {
            handle: String(c.handle || ''),
            displayName: String(c.display_name || 'AniDub Fan'),
            avatarUrl: c.avatar_url || undefined,
            xp,
            rankTier,
            xpNextTier,
            squadId: String(c.squad_id || 'tamil-shinobi'),
            languageFlair: String(c.language_flair || 'Tamil Dub OG'),
            streakDays: Number(c.streak_days || 1),
          };
        });

        return jsonResponse(
          {
            featuredPoll,
            squads,
            topDubRequest,
            topCreators,
          },
          200,
          request,
          {
            'Cache-Control': viewerUserId
              ? 'private, no-store'
              : 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
          }
        );
      } catch (err) {
        return jsonResponse(
          { error: `Failed to load community pulse: ${getErrorMessage(err)}` },
          500,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 2. ARENA POLLS (GET / POST vote / POST admin create)
    // =========================================================================
    if (path === '/api/community/polls' && method === 'GET') {
      const viewer = await resolveAuth(request, env).catch(() => null);
      const viewerUserId = viewer?.authenticated ? viewer.userId : null;

      const rowsRes = await db
        .prepare(`SELECT * FROM community_polls ORDER BY is_featured DESC, created_at DESC LIMIT 30`)
        .all<Record<string, any>>();

      const polls = [];
      for (const row of rowsRes?.results || []) {
        polls.push(await hydratePoll(db, row, viewerUserId));
      }

      return jsonResponse({ polls }, 200, request, {
        'Cache-Control': viewerUserId
          ? 'private, no-store'
          : 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
      });
    }

    const pollVoteMatch = path.match(/^\/api\/community\/polls\/([^/]+)\/vote$/);
    if (pollVoteMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to vote in Arena polls.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const pollVoteLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'arena_poll_votes',
        actorKey: session.userId,
        maxRequests: 30,
        windowMs: 60_000,
      });
      if (!pollVoteLimit.allowed) {
        return jsonResponse(
          { error: `Too many poll votes too quickly. Retry in ${pollVoteLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(pollVoteLimit) }
        );
      }

      const pollId = decodeURIComponent(pollVoteMatch[1]);
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const optionIndex = Number(body.option_index ?? body.optionIndex);
      const pollRow = await db
        .prepare(`SELECT * FROM community_polls WHERE id = ? LIMIT 1`)
        .bind(pollId)
        .first<Record<string, any>>();

      if (!pollRow) {
        return jsonResponse({ error: 'Poll not found.' }, 404, request);
      }

      const options = safeParsePollOptions(pollRow.options_json);
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= options.length) {
        return jsonResponse(
          { error: `Invalid option_index. Must be between 0 and ${Math.max(0, options.length - 1)}.` },
          400,
          request
        );
      }

      await ensureMinimalProfile(db, session);

      const existingVote = await db
        .prepare(`SELECT option_index FROM community_poll_votes WHERE poll_id = ? AND user_id = ? LIMIT 1`)
        .bind(pollId, session.userId)
        .first<{ option_index?: number }>();

      const nowIso = new Date(getNowMs()).toISOString();
      const isFirstVote = !existingVote;

      if (isFirstVote) {
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT INTO community_poll_votes (poll_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)`
            )
            .bind(pollId, session.userId, optionIndex, nowIso),
          db
            .prepare(
              `UPDATE user_profiles SET xp = COALESCE(xp, 0) + 5, updated_at = ? WHERE clerk_user_id = ?`
            )
            .bind(nowIso, session.userId),
        ]);
      } else {
        await db
          .prepare(
            `UPDATE community_poll_votes SET option_index = ?, created_at = ? WHERE poll_id = ? AND user_id = ?`
          )
          .bind(optionIndex, nowIso, pollId, session.userId)
          .run();
      }

      const hydrated = await hydratePoll(db, pollRow, session.userId);
      return jsonResponse(
        {
          ok: true,
          xpAwarded: isFirstVote ? 5 : 0,
          poll: hydrated,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (path === '/api/admin/community/polls' && method === 'POST') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated || !adminSession.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse({ error: 'Forbidden: Admin access required.' }, 403, request);
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const question = sanitizeText(body.question, 180);
      const rawCategory = String(body.category || 'dub_battle').trim().toLowerCase();
      const category = VALID_POLL_CATEGORIES.has(rawCategory) ? rawCategory : 'dub_battle';
      const rawOptions = Array.isArray(body.options) ? body.options : [];
      const options = rawOptions
        .map((o) => sanitizeText(o, 100))
        .filter(Boolean)
        .slice(0, 6);

      if (!question || question.length < 5) {
        return jsonResponse({ error: 'Poll question must be at least 5 characters.' }, 400, request);
      }
      if (options.length < 2) {
        return jsonResponse({ error: 'Poll must contain at least 2 options.' }, 400, request);
      }

      const isFeatured = body.is_featured || body.isFeatured ? 1 : 0;
      const endsAt = body.ends_at ? sanitizeText(body.ends_at, 40) : null;
      const pollId = generateId('poll');
      const nowIso = new Date(getNowMs()).toISOString();

      const statements: D1PreparedStatementLike[] = [];
      if (isFeatured === 1) {
        statements.push(db.prepare(`UPDATE community_polls SET is_featured = 0 WHERE is_featured = 1`));
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO community_polls (id, question, category, options_json, is_featured, ends_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(pollId, question, category, JSON.stringify(options), isFeatured, endsAt, nowIso)
      );

      await runAtomicBatch(db, statements);

      const createdRow = await db
        .prepare(`SELECT * FROM community_polls WHERE id = ? LIMIT 1`)
        .bind(pollId)
        .first<Record<string, any>>();

      const poll = createdRow ? await hydratePoll(db, createdRow, adminSession.userId) : null;
      return jsonResponse({ ok: true, poll }, 201, request, { 'Cache-Control': 'no-store' });
    }

    // =========================================================================
    // 3. REGIONAL SQUAD LEADERBOARD (GET /api/community/squads)
    // =========================================================================
    if (path === '/api/community/squads' && method === 'GET') {
      const squads = await fetchSquadLeaderboard(db);
      return jsonResponse({ squads }, 200, request, {
        'Cache-Control': 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
      });
    }

    // =========================================================================
    // 4. ICONIC DUB DIALOGUES WALL (GET / POST / POST vote)
    // =========================================================================
    if (path === '/api/community/dialogues' && method === 'GET') {
      const viewer = await resolveAuth(request, env).catch(() => null);
      const viewerUserId = viewer?.authenticated ? viewer.userId : null;

      const res = await db
        .prepare(
          `SELECT d.*, u.handle as author_handle, u.display_name as author_name
           FROM community_dialogues d
           LEFT JOIN user_profiles u ON d.author_id = u.clerk_user_id
           ORDER BY COALESCE(d.upvotes_count, 0) DESC, d.created_at DESC
           LIMIT 50`
        )
        .all<Record<string, any>>();

      const upvotedIds = new Set<string>();
      if (viewerUserId) {
        const votes = await db
          .prepare(`SELECT dialogue_id FROM community_dialogue_votes WHERE user_id = ?`)
          .bind(viewerUserId)
          .all<{ dialogue_id?: string }>()
          .catch(() => ({ results: [] }));
        for (const v of votes?.results || []) {
          if (v.dialogue_id) upvotedIds.add(String(v.dialogue_id));
        }
      }

      const dialogues = (res?.results || []).map((d) => ({
        id: String(d.id),
        authorId: String(d.author_id),
        authorHandle: String(d.author_handle || 'community_fan'),
        authorName: String(d.author_name || 'AniDub Fan'),
        animeTitle: String(d.anime_title || ''),
        animeId: d.anime_id ? String(d.anime_id) : null,
        language: String(d.language || 'Tamil'),
        quoteText: String(d.quote_text || ''),
        upvotesCount: Number(d.upvotes_count || 0),
        hasUpvoted: upvotedIds.has(String(d.id)),
        createdAt: d.created_at || new Date().toISOString(),
      }));

      return jsonResponse({ dialogues }, 200, request, {
        'Cache-Control': viewerUserId
          ? 'private, no-store'
          : 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
      });
    }

    if (path === '/api/community/dialogues' && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to share a dub dialogue.' },
          401,
          request
        );
      }

      const dialogueLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'arena_dialogues',
        actorKey: session.userId,
        maxRequests: 15,
        windowMs: 60_000,
      });
      if (!dialogueLimit.allowed) {
        return jsonResponse(
          { error: `Too many dialogues submitted too quickly. Retry in ${dialogueLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(dialogueLimit) }
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const animeTitle = sanitizeText(body.anime_title ?? body.animeTitle, 140);
      const quoteText = sanitizeText(body.quote_text ?? body.quoteText, 500);
      const rawLang = sanitizeText(body.language, 30);
      const animeId =
        body.anime_id ?? body.animeId ? sanitizeText(body.anime_id ?? body.animeId, 60) : null;

      if (!animeTitle || animeTitle.length < 2) {
        return jsonResponse({ error: 'Anime title is required.' }, 400, request);
      }
      if (!quoteText || quoteText.length < 4) {
        return jsonResponse({ error: 'Dialogue quote must be at least 4 characters.' }, 400, request);
      }

      const matchedLang = Array.from(VALID_DIALOGUE_LANGUAGES).find(
        (l) => l.toLowerCase() === rawLang.toLowerCase()
      );
      if (!matchedLang) {
        return jsonResponse(
          { error: 'Invalid language. Allowed: Tamil, Hindi, Telugu, Malayalam, Bengali, Kannada.' },
          400,
          request
        );
      }

      const profile = await ensureMinimalProfile(db, session);
      const dialogueId = generateId('dlg');
      const nowIso = new Date(getNowMs()).toISOString();

      await runAtomicBatch(db, [
        db
          .prepare(
            `INSERT INTO community_dialogues (
              id, author_id, anime_title, anime_id, language, quote_text, upvotes_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .bind(dialogueId, session.userId, animeTitle, animeId, matchedLang, quoteText, nowIso),
        db
          .prepare(
            `INSERT OR IGNORE INTO community_dialogue_votes (dialogue_id, user_id, created_at) VALUES (?, ?, ?)`
          )
          .bind(dialogueId, session.userId, nowIso),
        db
          .prepare(
            `UPDATE user_profiles SET xp = COALESCE(xp, 0) + 10, updated_at = ? WHERE clerk_user_id = ?`
          )
          .bind(nowIso, session.userId),
      ]);

      return jsonResponse(
        {
          ok: true,
          xpAwarded: 10,
          dialogue: {
            id: dialogueId,
            authorId: session.userId,
            authorHandle: profile.handle,
            authorName: profile.display_name,
            animeTitle,
            animeId,
            language: matchedLang,
            quoteText,
            upvotesCount: 1,
            hasUpvoted: true,
            createdAt: nowIso,
          },
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const dialogueVoteMatch = path.match(/^\/api\/community\/dialogues\/([^/]+)\/vote$/);
    if (dialogueVoteMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to upvote dialogues.' },
          401,
          request
        );
      }

      const dialogueId = decodeURIComponent(dialogueVoteMatch[1]);
      const existing = await db
        .prepare(`SELECT id FROM community_dialogues WHERE id = ? LIMIT 1`)
        .bind(dialogueId)
        .first<{ id: string }>();

      if (!existing) {
        return jsonResponse({ error: 'Dialogue not found.' }, 404, request);
      }

      const existingVote = await db
        .prepare(
          `SELECT dialogue_id FROM community_dialogue_votes WHERE dialogue_id = ? AND user_id = ? LIMIT 1`
        )
        .bind(dialogueId, session.userId)
        .first<{ dialogue_id?: string }>();

      const nowIso = new Date(getNowMs()).toISOString();
      let hasUpvoted = false;

      if (existingVote) {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM community_dialogue_votes WHERE dialogue_id = ? AND user_id = ?`)
            .bind(dialogueId, session.userId),
          db
            .prepare(
              `UPDATE community_dialogues SET upvotes_count = MAX(0, COALESCE(upvotes_count, 0) - 1) WHERE id = ?`
            )
            .bind(dialogueId),
        ]);
        hasUpvoted = false;
      } else {
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT OR IGNORE INTO community_dialogue_votes (dialogue_id, user_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(dialogueId, session.userId, nowIso),
          db
            .prepare(
              `UPDATE community_dialogues SET upvotes_count = COALESCE(upvotes_count, 0) + 1 WHERE id = ?`
            )
            .bind(dialogueId),
        ]);
        hasUpvoted = true;
      }

      const updated = await db
        .prepare(`SELECT upvotes_count FROM community_dialogues WHERE id = ? LIMIT 1`)
        .bind(dialogueId)
        .first<{ upvotes_count?: number }>();

      return jsonResponse(
        {
          ok: true,
          dialogueId,
          hasUpvoted,
          upvotesCount: Number(updated?.upvotes_count || 0),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 5. FREE-TIER D1 LIVE CHAT ROOMS (Cursor Polling + Reactions + Admin Delete)
    // =========================================================================

    // POST /api/community/chat/messages/:id/react (Clerk Auth required)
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

      const reactLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'chat_reactions',
        actorKey: session.userId,
        maxRequests: 45,
        windowMs: 60_000,
      });
      if (!reactLimit.allowed) {
        return jsonResponse(
          { error: `Slow down: too many reactions in a short window. Retry in ${reactLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(reactLimit) }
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
        .prepare(`SELECT id, reactions_json FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<{ id: number; reactions_json?: string | null }>();

      if (!msgRow) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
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

      await db
        .prepare(`UPDATE chat_messages SET reactions_json = ? WHERE id = ?`)
        .bind(JSON.stringify(reactionsMap), msgId)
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

    // DELETE /api/admin/community/chat/messages/:id (Clerk Admin Auth ONLY)
    const adminDeleteChatMatch = path.match(/^\/api\/admin\/community\/chat\/messages\/([^/]+)$/);
    if (adminDeleteChatMatch && method === 'DELETE') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated || !adminSession.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Admin access required to delete chat messages.' },
          403,
          request
        );
      }

      const msgId = Number(decodeURIComponent(adminDeleteChatMatch[1]));
      if (!Number.isInteger(msgId) || msgId <= 0) {
        return jsonResponse({ error: 'Invalid message ID.' }, 400, request);
      }

      const existing = await db
        .prepare(`SELECT id FROM chat_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<{ id: number }>();

      if (!existing) {
        return jsonResponse({ error: 'Chat message not found.' }, 404, request);
      }

      await db.prepare(`DELETE FROM chat_messages WHERE id = ?`).bind(msgId).run();

      return jsonResponse({ ok: true, deletedId: msgId }, 200, request, {
        'Cache-Control': 'no-store',
      });
    }

    // GET & POST /api/community/chat/:roomId
    const chatRoomMatch = path.match(/^\/api\/community\/chat\/([^/]+)$/);
    if (chatRoomMatch) {
      const roomId = sanitizeRoomId(decodeURIComponent(chatRoomMatch[1]));

      if (method === 'GET') {
        const afterId = Math.max(0, Number(url.searchParams.get('after_id') || 0) || 0);
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50));
        const viewer = await resolveAuth(request, env).catch(() => null);
        const viewerUserId = viewer?.authenticated ? viewer.userId : null;

        let rows: Record<string, any>[] = [];
        if (afterId > 0) {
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
            .bind(roomId, limit)
            .all<Record<string, any>>();
          rows = (res?.results || []).reverse();
        }

        // Hydrate optional reply snippets & attached anime summaries
        const replyCache = new Map<number, { id: number; authorHandle: string; content: string }>();
        const animeCache = new Map<string, Record<string, any>>();

        for (const r of rows) {
          const replyId = Number(r.reply_to_id || 0);
          if (replyId > 0 && !replyCache.has(replyId)) {
            const parent = await db
              .prepare(
                `SELECT m.id, m.content, u.handle as author_handle
                 FROM chat_messages m
                 LEFT JOIN user_profiles u ON m.author_id = u.clerk_user_id
                 WHERE m.id = ? LIMIT 1`
              )
              .bind(replyId)
              .first<{ id: number; content?: string; author_handle?: string }>()
              .catch(() => null);
            if (parent) {
              replyCache.set(replyId, {
                id: parent.id,
                authorHandle: String(parent.author_handle || 'anidub_fan'),
                content: String(parent.content || '').slice(0, 120),
              });
            }
          }

          const aId = r.attached_anime_id ? String(r.attached_anime_id) : '';
          if (aId && !animeCache.has(aId)) {
            const aRow = await db
              .prepare(
                `SELECT id, title, slug, releaseYear, languages, poster, cover_image FROM anime WHERE CAST(id AS TEXT) = ? LIMIT 1`
              )
              .bind(aId)
              .first<Record<string, any>>()
              .catch(() => null);
            if (aRow) animeCache.set(aId, aRow);
          }
        }

        const messages = rows.map((r) => {
          const replyId = Number(r.reply_to_id || 0);
          const aId = r.attached_anime_id ? String(r.attached_anime_id) : '';
          const aRow = aId ? animeCache.get(aId) : null;
          const xp = Number(r.author_xp || 0);
          const { rankTier } = computeRankFromXp(xp);
          const contentText = String(r.content || r.text || '');

          return {
            id: Number(r.id),
            roomId: String(r.room_id || roomId),
            authorId: String(r.author_id || r.clerk_user_id || ''),
            authorHandle: String(r.author_handle || r.user || 'anidub_fan'),
            authorName: String(r.author_display_name || r.user || 'AniDub Fan'),
            authorAvatar: r.author_avatar_url || r.avatar || undefined,
            authorSquadId: String(r.author_squad_id || 'tamil-shinobi'),
            authorXp: xp,
            authorRank: rankTier,
            content: contentText,
            replyToId: replyId > 0 ? replyId : null,
            replyTo: replyId > 0 ? replyCache.get(replyId) || null : null,
            attachedAnimeId: aId || null,
            attachedAnime: aRow
              ? {
                  id: aRow.id,
                  title: String(aRow.title || 'Featured Dub'),
                  year: Number(aRow.releaseYear || 2024),
                  languages: String(aRow.languages || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .slice(0, 4),
                  image: aRow.cover_image || aRow.poster || undefined,
                  slug: aRow.slug ? String(aRow.slug) : undefined,
                }
              : null,
            isSpoiler: Number(r.is_spoiler || 0) === 1,
            reactions: summarizeReactionsForViewer(r.reactions_json, viewerUserId),
            createdAt: r.created_at || new Date().toISOString(),
          };
        });

        const lastId = messages.length > 0 ? messages[messages.length - 1].id : afterId;
        return jsonResponse(
          {
            roomId,
            messages,
            lastId,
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
        const isSpoiler = body.is_spoiler || body.isSpoiler ? 1 : 0;

        if (!content && !attachedAnimeId) {
          return jsonResponse({ error: 'Message content cannot be empty.' }, 400, request);
        }

        const nowMs = getNowMs();
        const nowIso = new Date(nowMs).toISOString();

        // Rate limit: max 1 message per 2 seconds per user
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

        const profile = await ensureMinimalProfile(db, session);

        // Daily XP cap check (max 10 rewarded messages = +20 XP/day)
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
                room_id, author_id, content, reply_to_id, attached_anime_id, is_spoiler, reactions_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?)`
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
                  room_id, author_id, content, reply_to_id, attached_anime_id, is_spoiler, reactions_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, '{}', ?)`
              )
              .bind(
                roomId,
                session.userId,
                content,
                replyToId,
                attachedAnimeId,
                isSpoiler,
                nowIso
              )
              .run();
            insertedId = Number(insertRes?.meta?.last_row_id || 0);
          } catch (insertErr) {
            if (getErrorMessage(insertErr).toLowerCase().includes('not null constraint failed')) {
              await ensureCommunityPhase2Schema(rawDb);
              insertedId = await runLegacyInsert();
            } else {
              throw insertErr;
            }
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

        const xp = Number(profile.xp || 0) + (shouldAwardXp ? 2 : 0);
        const { rankTier } = computeRankFromXp(xp);

        return jsonResponse(
          {
            ok: true,
            xpAwarded: shouldAwardXp ? 2 : 0,
            message: {
              id: insertedId,
              roomId,
              authorId: session.userId,
              authorHandle: profile.handle,
              authorName: profile.display_name,
              authorAvatar: profile.avatar_url || undefined,
              authorSquadId: String(profile.squad_id || 'tamil-shinobi'),
              authorXp: xp,
              authorRank: rankTier,
              content,
              replyToId,
              replyTo: null,
              attachedAnimeId,
              attachedAnime: null,
              isSpoiler: isSpoiler === 1,
              reactions: {},
              createdAt: nowIso,
            },
          },
          201,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 6. LEGAL WATCH PARTY COMPANION ROOMS (GET / POST / PATCH host-only sync)
    // =========================================================================
    if (path === '/api/community/watch-parties' && method === 'GET') {
      const nowMs = getNowMs();
      const res = await db
        .prepare(
          `SELECT wp.*, u.handle as host_handle, u.display_name as host_name
           FROM watch_parties wp
           LEFT JOIN user_profiles u ON wp.host_id = u.clerk_user_id
           WHERE wp.is_active = 1
           ORDER BY wp.created_at DESC
           LIMIT 30`
        )
        .all<Record<string, any>>();

      const watchParties = (res?.results || []).map((wp) => {
        const isPlaying = Number(wp.is_playing || 0) === 1;
        const playbackSeconds = Number(wp.playback_seconds || 0);
        const stateUpdatedAt = String(wp.state_updated_at || wp.created_at || new Date(nowMs).toISOString());
        const currentSeconds = computeLivePlaybackSeconds(
          playbackSeconds,
          isPlaying,
          stateUpdatedAt,
          nowMs
        );
        const ottPlatform = String(wp.ott_platform || 'Crunchyroll');

        return {
          id: String(wp.id),
          hostId: String(wp.host_id),
          hostHandle: String(wp.host_handle || 'community_host'),
          hostName: String(wp.host_name || 'AniDub Host'),
          animeTitle: String(wp.anime_title || ''),
          animeId: wp.anime_id ? String(wp.anime_id) : null,
          episodeLabel: String(wp.episode_label || 'Season 1 • Episode 1'),
          ottPlatform,
          watchUrl: resolveWatchUrlForPlatform(ottPlatform),
          playbackSeconds,
          currentSeconds,
          isPlaying,
          stateUpdatedAt,
          isActive: Number(wp.is_active || 0) === 1,
          chatRoomId: `party:${String(wp.id)}`,
          createdAt: wp.created_at || stateUpdatedAt,
        };
      });

      return jsonResponse({ watchParties }, 200, request, {
        'Cache-Control': 'public, max-age=20, s-maxage=60, stale-while-revalidate=120',
      });
    }

    if (path === '/api/community/watch-parties' && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to host a Watch Party room.' },
          401,
          request
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const animeTitle = sanitizeText(body.anime_title ?? body.animeTitle, 140);
      const episodeLabel = sanitizeText(
        body.episode_label ?? body.episodeLabel ?? 'Season 1 • Episode 1',
        80
      );
      const ottPlatform = sanitizeText(
        body.ott_platform ?? body.ottPlatform ?? 'Crunchyroll',
        60
      );
      const animeId =
        body.anime_id ?? body.animeId ? sanitizeText(body.anime_id ?? body.animeId, 60) : null;

      if (!animeTitle || animeTitle.length < 2) {
        return jsonResponse({ error: 'Anime title is required to host a Watch Party.' }, 400, request);
      }

      const profile = await ensureMinimalProfile(db, session);
      const partyId = generateId('wp');
      const nowIso = new Date(getNowMs()).toISOString();

      await db
        .prepare(
          `INSERT INTO watch_parties (
            id, host_id, anime_title, anime_id, episode_label, ott_platform,
            playback_seconds, is_playing, state_updated_at, is_active, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, 1, ?)`
        )
        .bind(partyId, session.userId, animeTitle, animeId, episodeLabel, ottPlatform, nowIso, nowIso)
        .run();

      return jsonResponse(
        {
          ok: true,
          watchParty: {
            id: partyId,
            hostId: session.userId,
            hostHandle: profile.handle,
            hostName: profile.display_name,
            animeTitle,
            animeId,
            episodeLabel,
            ottPlatform,
            watchUrl: resolveWatchUrlForPlatform(ottPlatform),
            playbackSeconds: 0,
            currentSeconds: 0,
            isPlaying: true,
            stateUpdatedAt: nowIso,
            isActive: true,
            chatRoomId: `party:${partyId}`,
            createdAt: nowIso,
          },
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const partySyncMatch = path.match(/^\/api\/community\/watch-parties\/([^/]+)\/sync$/);
    if (partySyncMatch && method === 'PATCH') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to sync this Watch Party.' },
          401,
          request
        );
      }

      const partyId = decodeURIComponent(partySyncMatch[1]);
      const party = await db
        .prepare(`SELECT * FROM watch_parties WHERE id = ? LIMIT 1`)
        .bind(partyId)
        .first<Record<string, any>>();

      if (!party) {
        return jsonResponse({ error: 'Watch Party room not found.' }, 404, request);
      }

      // Strictly enforce Host-Only Sync Control
      if (String(party.host_id) !== session.userId) {
        return jsonResponse(
          { error: 'Forbidden: Only the Watch Party host can control playback sync or end this room.' },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const nowMs = getNowMs();
      const nowIso = new Date(nowMs).toISOString();

      const currentComputed = computeLivePlaybackSeconds(
        Number(party.playback_seconds || 0),
        Number(party.is_playing || 0) === 1,
        String(party.state_updated_at || nowIso),
        nowMs
      );

      const nextPlaybackSeconds =
        body.playback_seconds !== undefined || body.playbackSeconds !== undefined
          ? Math.max(
              0,
              Math.min(86400, Math.floor(Number(body.playback_seconds ?? body.playbackSeconds) || 0))
            )
          : currentComputed;

      const nextIsPlaying =
        body.is_playing !== undefined || body.isPlaying !== undefined
          ? body.is_playing || body.isPlaying
            ? 1
            : 0
          : Number(party.is_playing || 0);

      const nextIsActive =
        body.is_active !== undefined || body.isActive !== undefined
          ? body.is_active || body.isActive
            ? 1
            : 0
          : Number(party.is_active || 1);

      await db
        .prepare(
          `UPDATE watch_parties
           SET playback_seconds = ?, is_playing = ?, state_updated_at = ?, is_active = ?
           WHERE id = ?`
        )
        .bind(nextPlaybackSeconds, nextIsPlaying, nowIso, nextIsActive, partyId)
        .run();

      return jsonResponse(
        {
          ok: true,
          watchParty: {
            id: partyId,
            hostId: String(party.host_id),
            playbackSeconds: nextPlaybackSeconds,
            currentSeconds: nextPlaybackSeconds,
            isPlaying: nextIsPlaying === 1,
            stateUpdatedAt: nowIso,
            isActive: nextIsActive === 1,
          },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    return null;
  };
}

export const handleCommunityPhase2Routes = createCommunityPhase2RouteHandler();
