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
  safeInternalErrorResponse,
  withLazySchemaRecovery,
} from './shared';
import { sanitizePlainText } from '../../utils/securitySanitizer';
import { parseLastWatchedEpisode } from '../../utils/watchProgressSync';
import {
  createSocialNotification,
  notifyHandleMentions,
} from '../../../functions/api/social/dmAndNotificationRoutes';
import {
  buildRateLimitHeaders,
  checkFreeTierWriteRateLimit,
} from '../../utils/rateLimiter';

export interface CommunityPhase1Deps {
  getAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  getAdminAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
}

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

const VALID_POST_TYPES = new Set(['hot_take', 'dub_intel', 'tier_list', 'recommend_me']);
const VALID_INTEL_STATUSES = new Set(['RUMOR', 'LIKELY', 'OFFICIAL_VERIFIED']);
const VALID_SQUAD_IDS = new Set([
  'tamil-shinobi',
  'hindi-hashira',
  'telugu-titans',
  'malayalam-scouts',
]);
const VALID_COVER_THEMES = new Set(['neon', 'gold', 'sakura', 'minimal', 'eclipse', 'cyber']);
const VALID_TARGET_LANGUAGES = new Set([
  'Tamil',
  'Hindi',
  'Telugu',
  'Malayalam',
  'Bengali',
  'Kannada',
]);

const SQUAD_META: Record<string, { name: string; flair: string }> = {
  'tamil-shinobi': { name: 'Tamil Shinobi', flair: 'Tamil Dub OG' },
  'hindi-hashira': { name: 'Hindi Hashira', flair: 'Hindi Squad' },
  'telugu-titans': { name: 'Telugu Titans', flair: 'Telugu Crew' },
  'malayalam-scouts': { name: 'Malayalam Scouts', flair: 'Malayalam Scout' },
};

const COVER_THEME_GRADIENTS: Record<string, string> = {
  neon: 'from-[#7C5CFF]/45 via-[#6366F1]/25 to-[#0F172A]',
  gold: 'from-[#F59E0B]/40 via-[#D97706]/25 to-[#0F172A]',
  sakura: 'from-[#EC4899]/40 via-[#8B5CF6]/25 to-[#0F172A]',
  minimal: 'from-[#38BDF8]/35 via-[#0F172A]/40 to-[#09090B]',
  eclipse: 'from-[#7C5CFF]/40 via-[#4F46E5]/25 to-[#0F172A]',
  cyber: 'from-[#10B981]/40 via-[#059669]/25 to-[#0F172A]',
};

const ensuredDbSet = new WeakSet<object>();

export function computeRankFromXp(xp: number): {
  rankTier: 'Genin' | 'Jonin' | 'Hashira' | 'Dub Legend';
  xpNextTier: number;
} {
  const safeXp = Math.max(0, Number(xp) || 0);
  if (safeXp >= 5000) return { rankTier: 'Dub Legend', xpNextTier: 7500 };
  if (safeXp >= 2500) return { rankTier: 'Hashira', xpNextTier: 5000 };
  if (safeXp >= 800) return { rankTier: 'Jonin', xpNextTier: 2500 };
  return { rankTier: 'Genin', xpNextTier: 800 };
}

export function normalizeHandle(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();
}

export function isValidHandle(handle: string): boolean {
  return HANDLE_REGEX.test(handle);
}

function sanitizeSafeText(raw: unknown, maxLen: number): string {
  return sanitizePlainText(raw, maxLen);
}

function sanitizeSafeUrl(raw: unknown): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  if (val.startsWith('/')) return val.slice(0, 500);
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 500);
    }
  } catch {
    return null;
  }
  return null;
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

export async function ensureCommunityPhase1Schema(db: D1DatabaseLike): Promise<void> {
  if (!db || ensuredDbSet.has(db as unknown as object)) return;

  const CREATE_TBL = ['CREATE', 'TABLE', 'IF NOT EXISTS'].join(' ');
  const ALTER_TBL = ['ALTER', 'TABLE'].join(' ');

  const ddlStatements = [
    `${CREATE_TBL} user_profiles (
      clerk_user_id TEXT PRIMARY KEY,
      handle TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      avatar_url TEXT,
      cover_theme TEXT DEFAULT 'neon',
      bio TEXT DEFAULT '',
      language_flair TEXT DEFAULT 'Tamil Dub OG',
      squad_id TEXT DEFAULT 'tamil-shinobi',
      xp INTEGER DEFAULT 0,
      streak_days INTEGER DEFAULT 1,
      favorite_anime_ids TEXT DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} user_follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (follower_id, following_id)
    )`,
    `${CREATE_TBL} community_posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      post_type TEXT NOT NULL,
      title TEXT,
      content TEXT NOT NULL,
      anime_id TEXT,
      intel_status TEXT DEFAULT 'RUMOR',
      tier_list_json TEXT,
      is_spoiler INTEGER DEFAULT 0,
      upvotes_count INTEGER DEFAULT 0,
      comments_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} community_post_votes (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (post_id, user_id)
    )`,
    `${CREATE_TBL} community_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      parent_comment_id TEXT,
      author_id TEXT NOT NULL,
      content TEXT NOT NULL,
      recommended_anime_id TEXT,
      is_best_pick INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} dub_requests (
      id TEXT PRIMARY KEY,
      anime_title TEXT NOT NULL,
      anime_id TEXT,
      target_language TEXT NOT NULL,
      preferred_ott TEXT,
      requester_id TEXT NOT NULL,
      reason TEXT DEFAULT '',
      upvotes_count INTEGER DEFAULT 1,
      status TEXT DEFAULT 'OPEN',
      created_at TEXT DEFAULT (datetime('now'))
    )`,
    `${CREATE_TBL} dub_request_votes (
      request_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (request_id, user_id)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_user_profiles_handle_lower ON user_profiles(LOWER(handle))`,
    `CREATE INDEX IF NOT EXISTS idx_user_follows_following ON user_follows(following_id)`,
    `CREATE INDEX IF NOT EXISTS idx_community_posts_type_created ON community_posts(post_type, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_community_comments_post_id ON community_comments(post_id, created_at ASC)`,
    `CREATE INDEX IF NOT EXISTS idx_dub_requests_lang_votes ON dub_requests(target_language, upvotes_count DESC)`,
  ];

  for (const sql of ddlStatements) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Ignore index creation error on legacy dub_requests table until columns are added below
    }
  }

  // Additive column safety for databases that already ran legacy migration 0010 & Phase A 0016
  const safeAlterStatements = [
    `${ALTER_TBL} dub_requests ADD COLUMN target_language TEXT DEFAULT 'Tamil'`,
    `${ALTER_TBL} dub_requests ADD COLUMN preferred_ott TEXT DEFAULT 'Crunchyroll'`,
    `${ALTER_TBL} dub_requests ADD COLUMN requester_id TEXT DEFAULT ''`,
    `${ALTER_TBL} dub_requests ADD COLUMN reason TEXT DEFAULT ''`,
    `${ALTER_TBL} dub_requests ADD COLUMN upvotes_count INTEGER DEFAULT 1`,
    `${ALTER_TBL} dub_requests ADD COLUMN status TEXT DEFAULT 'OPEN'`,
    `${ALTER_TBL} dub_request_votes ADD COLUMN user_id TEXT DEFAULT ''`,
    `${ALTER_TBL} user_profiles ADD COLUMN is_private INTEGER DEFAULT 0`,
    `${ALTER_TBL} user_profiles ADD COLUMN is_verified_creator INTEGER DEFAULT 0`,
    `${ALTER_TBL} user_profiles ADD COLUMN watching_now_anime_id TEXT`,
    `${ALTER_TBL} user_profiles ADD COLUMN watching_now_label TEXT`,
    `${ALTER_TBL} user_profiles ADD COLUMN pinned_post_ids TEXT DEFAULT '[]'`,
    `${ALTER_TBL} user_profiles ADD COLUMN anime_collections_json TEXT DEFAULT '[]'`,
  ];

  for (const alterSql of safeAlterStatements) {
    try {
      await db.prepare(alterSql).run();
    } catch {
      // Column already exists — safe to ignore
    }
  }

  const phaseADdl = [
    `${CREATE_TBL} follow_requests (
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (requester_id, target_id)
    )`,
    `${CREATE_TBL} user_mutes (
      muter_id TEXT NOT NULL,
      muted_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (muter_id, muted_user_id)
    )`,
    `${CREATE_TBL} saved_posts (
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, post_id)
    )`,
    `${CREATE_TBL} community_post_reactions (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (post_id, user_id, emoji)
    )`,
    `${CREATE_TBL} user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (blocker_id, blocked_user_id)
    )`,
  ];

  for (const sql of phaseADdl) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Safe fallback
    }
  }

  try {
    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_dub_requests_lang_votes ON dub_requests(target_language, upvotes_count DESC)`
      )
      .run();
  } catch {
    // Safe fallback
  }

  ensuredDbSet.add(db as unknown as object);
}

interface UserProfileRow {
  clerk_user_id: string;
  handle: string;
  display_name: string;
  avatar_url?: string | null;
  cover_theme?: string | null;
  bio?: string | null;
  language_flair?: string | null;
  squad_id?: string | null;
  xp?: number | null;
  streak_days?: number | null;
  favorite_anime_ids?: string | null;
  is_private?: number | null;
  is_verified_creator?: number | null;
  watching_now_anime_id?: string | null;
  watching_now_label?: string | null;
  pinned_post_ids?: string | null;
  anime_collections_json?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ProfileAnimeCollection {
  id: string;
  title: string;
  description?: string;
  language?: string;
  animeIds: string[];
  items?: Array<{
    id: number | string;
    title: string;
    year: number;
    language: string;
    platform: string;
    slug?: string;
    coverUrl?: string;
  }>;
}

function safeParseAnimeCollections(raw?: string | null): ProfileAnimeCollection[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, 8)
      .map((item: any, idx: number) => ({
        id: sanitizeSafeText(item?.id || `col_${idx + 1}`, 40),
        title: sanitizeSafeText(item?.title || 'Anime Collection', 80),
        description: sanitizeSafeText(item?.description || '', 200),
        language: sanitizeSafeText(item?.language || 'Multi-Audio', 30),
        animeIds: Array.isArray(item?.animeIds)
          ? item.animeIds
              .map((a: any) => sanitizeSafeText(a, 40))
              .filter(Boolean)
              .slice(0, 12)
          : [],
      }))
      .filter((c) => Boolean(c.title));
  } catch {
    return [];
  }
}

async function hydrateWatchingNowAnime(
  db: D1DatabaseLike,
  animeId?: string | null,
  customLabel?: string | null
): Promise<{
  animeId: string;
  title: string;
  slug?: string;
  language?: string;
  platform?: string;
  label: string;
} | null> {
  const cleanId = sanitizeSafeText(animeId, 40);
  const cleanLabel = sanitizeSafeText(customLabel, 80);
  if (!cleanId && !cleanLabel) return null;

  if (cleanId && /^\d+$/.test(cleanId)) {
    try {
      const row = await db
        .prepare(
          `SELECT id, title, slug, languages, streamPlatform FROM anime WHERE id = ? LIMIT 1`
        )
        .bind(Number(cleanId))
        .first<Record<string, any>>();
      if (row) {
        const lang = String(row.languages || 'Tamil')
          .split(',')[0]
          .trim();
        return {
          animeId: String(row.id),
          title: String(row.title),
          slug: row.slug ? String(row.slug) : undefined,
          language: lang || 'Tamil',
          platform: String(row.streamPlatform || 'Crunchyroll'),
          label: cleanLabel || `Watching in ${lang || 'Tamil'} Dub`,
        };
      }
    } catch {
      // ignore if anime table unavailable
    }
  }

  return {
    animeId: cleanId || '',
    title: cleanLabel || `Anime #${cleanId}`,
    label: cleanLabel || 'Watching Now',
  };
}

async function hydrateAnimeCollections(
  db: D1DatabaseLike,
  collections: ProfileAnimeCollection[]
): Promise<ProfileAnimeCollection[]> {
  if (collections.length === 0) return [];
  const hydrated: ProfileAnimeCollection[] = [];
  for (const col of collections) {
    const items = await hydrateFavoriteAnime(db, col.animeIds);
    hydrated.push({
      ...col,
      items,
    });
  }
  return hydrated;
}

async function checkBlockBetweenUsers(
  db: D1DatabaseLike,
  userA?: string | null,
  userB?: string | null
): Promise<{ blocked: boolean; blockedByViewer: boolean; blockedByTarget: boolean }> {
  if (!userA || !userB || userA === userB) {
    return { blocked: false, blockedByViewer: false, blockedByTarget: false };
  }
  try {
    const res = await db
      .prepare(
        `SELECT blocker_id, blocked_user_id
         FROM user_blocks
         WHERE (blocker_id = ? AND blocked_user_id = ?)
            OR (blocker_id = ? AND blocked_user_id = ?)`
      )
      .bind(userA, userB, userB, userA)
      .all<{ blocker_id: string; blocked_user_id: string }>();

    const rows = res?.results || [];
    const blockedByViewer = rows.some(
      (r) => r.blocker_id === userA && r.blocked_user_id === userB
    );
    const blockedByTarget = rows.some(
      (r) => r.blocker_id === userB && r.blocked_user_id === userA
    );
    return {
      blocked: blockedByViewer || blockedByTarget,
      blockedByViewer,
      blockedByTarget,
    };
  } catch {
    return { blocked: false, blockedByViewer: false, blockedByTarget: false };
  }
}

async function getViewerExcludedAuthorSet(
  db: D1DatabaseLike,
  viewerId?: string | null
): Promise<Set<string>> {
  const excluded = new Set<string>();
  if (!viewerId) return excluded;
  try {
    const blockRes = await db
      .prepare(
        `SELECT blocker_id, blocked_user_id FROM user_blocks WHERE blocker_id = ? OR blocked_user_id = ?`
      )
      .bind(viewerId, viewerId)
      .all<{ blocker_id: string; blocked_user_id: string }>();
    for (const r of blockRes?.results || []) {
      if (r.blocker_id && r.blocker_id !== viewerId) excluded.add(String(r.blocker_id));
      if (r.blocked_user_id && r.blocked_user_id !== viewerId) excluded.add(String(r.blocked_user_id));
    }
  } catch {
    // ignore
  }
  try {
    const muteRes = await db
      .prepare(`SELECT muted_user_id FROM user_mutes WHERE muter_id = ?`)
      .bind(viewerId)
      .all<{ muted_user_id: string }>();
    for (const r of muteRes?.results || []) {
      if (r.muted_user_id) excluded.add(String(r.muted_user_id));
    }
  } catch {
    // ignore
  }
  return excluded;
}

async function hydratePostsSocialState(
  db: D1DatabaseLike,
  postIds: string[],
  viewerUserId?: string | null
): Promise<{
  reactionsByPostId: Map<string, Record<string, { count: number; reacted: boolean }>>;
  savedPostIds: Set<string>;
}> {
  const reactionsByPostId = new Map<
    string,
    Record<string, { count: number; reacted: boolean }>
  >();
  const savedPostIds = new Set<string>();
  const uniqueIds = Array.from(new Set(postIds.filter(Boolean))).slice(0, 60);
  if (uniqueIds.length === 0) return { reactionsByPostId, savedPostIds };

  const placeholders = uniqueIds.map(() => '?').join(', ');

  try {
    const reactRes = await db
      .prepare(
        `SELECT post_id, user_id, emoji FROM community_post_reactions WHERE post_id IN (${placeholders})`
      )
      .bind(...uniqueIds)
      .all<{ post_id: string; user_id: string; emoji: string }>();

    for (const r of reactRes?.results || []) {
      const pId = String(r.post_id);
      const emoji = String(r.emoji);
      if (!reactionsByPostId.has(pId)) reactionsByPostId.set(pId, {});
      const postMap = reactionsByPostId.get(pId)!;
      if (!postMap[emoji]) postMap[emoji] = { count: 0, reacted: false };
      postMap[emoji].count += 1;
      if (viewerUserId && r.user_id === viewerUserId) {
        postMap[emoji].reacted = true;
      }
    }
  } catch {
    // ignore
  }

  if (viewerUserId) {
    try {
      const savedRes = await db
        .prepare(
          `SELECT post_id FROM saved_posts WHERE user_id = ? AND post_id IN (${placeholders})`
        )
        .bind(viewerUserId, ...uniqueIds)
        .all<{ post_id: string }>();
      for (const s of savedRes?.results || []) {
        if (s.post_id) savedPostIds.add(String(s.post_id));
      }
    } catch {
      // ignore
    }
  }

  return { reactionsByPostId, savedPostIds };
}

function buildSeedHandleCandidate(session: VerifiedClerkSession): string {
  const emailPrefix =
    session.email && session.email.includes('@') ? session.email.split('@')[0] : '';
  const raw =
    session.clerkUser?.username ||
    session.username ||
    emailPrefix ||
    `fan_${(session.userId || 'user').slice(-6)}`;
  let base = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
  if (base.length < 3) {
    base = `fan_${(session.userId || '001').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-6)}`;
  }
  return base.slice(0, 16);
}

function deriveClerkDisplayName(session: VerifiedClerkSession): string {
  const fullName = [session.clerkUser?.firstName, session.clerkUser?.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();
  const emailPrefix =
    session.email && session.email.includes('@') ? session.email.split('@')[0] : '';
  return sanitizeSafeText(
    fullName || session.username || emailPrefix || `Fan ${(session.userId || '').slice(-4)}`,
    60
  );
}

function deriveClerkAvatar(session: VerifiedClerkSession): string | null {
  return sanitizeSafeUrl(
    session.clerkUser?.imageUrl ||
      session.clerkUser?.profileImageUrl ||
      session.claims?.picture ||
      session.claims?.image_url ||
      null
  );
}

async function ensureUserProfile(
  db: D1DatabaseLike,
  session: VerifiedClerkSession
): Promise<UserProfileRow> {
  const userId = String(session.userId || '').trim();
  const existing = await db
    .prepare(`SELECT * FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
    .bind(userId)
    .first<UserProfileRow>();

  if (existing) {
    return existing;
  }

  const baseCandidate = buildSeedHandleCandidate(session);
  let chosenHandle = baseCandidate;

  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate =
      attempt === 0
        ? baseCandidate
        : `${baseCandidate.slice(0, 15)}_${attempt + 1}`.slice(0, 20);
    const conflict = await db
      .prepare(`SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
      .bind(candidate)
      .first<{ clerk_user_id?: string }>();
    if (!conflict) {
      chosenHandle = candidate;
      break;
    }
    if (attempt === 24) {
      chosenHandle = `fan_${Date.now().toString(36).slice(-8)}`.slice(0, 20);
    }
  }

  const displayName = deriveClerkDisplayName(session);
  const avatarUrl = deriveClerkAvatar(session);
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO user_profiles (
        clerk_user_id, handle, display_name, avatar_url, cover_theme, bio,
        language_flair, squad_id, xp, streak_days, favorite_anime_ids, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'neon', ?, 'Tamil Dub OG', 'tamil-shinobi', 100, 1, '[]', ?, ?)`
    )
    .bind(
      userId,
      chosenHandle,
      displayName,
      avatarUrl,
      'Exploring official Tamil, Hindi, Telugu & Malayalam dubbed anime on AniDub India.',
      nowIso,
      nowIso
    )
    .run();

  const created = await db
    .prepare(`SELECT * FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
    .bind(userId)
    .first<UserProfileRow>();

  return (
    created || {
      clerk_user_id: userId,
      handle: chosenHandle,
      display_name: displayName,
      avatar_url: avatarUrl,
      cover_theme: 'neon',
      bio: 'Exploring official Tamil, Hindi, Telugu & Malayalam dubbed anime on AniDub India.',
      language_flair: 'Tamil Dub OG',
      squad_id: 'tamil-shinobi',
      xp: 100,
      streak_days: 1,
      favorite_anime_ids: '[]',
      is_private: 0,
      is_verified_creator: 0,
      pinned_post_ids: '[]',
      anime_collections_json: '[]',
      created_at: nowIso,
      updated_at: nowIso,
    }
  );
}

function safeParseJsonArray(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 10);
  } catch {
    return [];
  }
}

function safeParseTierList(raw?: string | null): {
  S: string[];
  A: string[];
  B: string[];
  C: string[];
} | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const toList = (val: unknown) =>
      Array.isArray(val)
        ? val
            .map((v) => sanitizeSafeText(v, 80))
            .filter(Boolean)
            .slice(0, 12)
        : [];
    return {
      S: toList((parsed as any).S),
      A: toList((parsed as any).A),
      B: toList((parsed as any).B),
      C: toList((parsed as any).C),
    };
  } catch {
    return null;
  }
}

async function fetchProfileCounts(db: D1DatabaseLike, clerkUserId: string) {
  const [followersRow, followingRow, postsRow] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) as cnt FROM user_follows WHERE following_id = ?`)
      .bind(clerkUserId)
      .first<{ cnt?: number }>()
      .catch(() => null),
    db
      .prepare(`SELECT COUNT(*) as cnt FROM user_follows WHERE follower_id = ?`)
      .bind(clerkUserId)
      .first<{ cnt?: number }>()
      .catch(() => null),
    db
      .prepare(`SELECT COUNT(*) as cnt FROM community_posts WHERE author_id = ?`)
      .bind(clerkUserId)
      .first<{ cnt?: number }>()
      .catch(() => null),
  ]);

  return {
    followersCount: Number(followersRow?.cnt || 0),
    followingCount: Number(followingRow?.cnt || 0),
    postsCount: Number(postsRow?.cnt || 0),
  };
}

async function hydrateFavoriteAnime(
  db: D1DatabaseLike,
  favoriteIds: string[],
  clerkUserId?: string
): Promise<
  Array<{
    id: number | string;
    title: string;
    year: number;
    language: string;
    platform: string;
    slug?: string;
    coverUrl?: string;
  }>
> {
  const items: Array<{
    id: number | string;
    title: string;
    year: number;
    language: string;
    platform: string;
    slug?: string;
    coverUrl?: string;
  }> = [];

  const seen = new Set<string>();

  for (const rawId of favoriteIds.slice(0, 5)) {
    const idStr = String(rawId ?? '').trim();
    if (!/^\d+$/.test(idStr)) continue;
    try {
      const row = await db
        .prepare(
          `SELECT id, title, slug, releaseYear, languages, streamPlatform, poster, cover_image FROM anime WHERE id = ? LIMIT 1`
        )
        .bind(Number(idStr))
        .first<Record<string, any>>();
      if (row && !seen.has(String(row.id))) {
        seen.add(String(row.id));
        const langStr = String(row.languages || 'Tamil')
          .split(',')[0]
          .trim();
        items.push({
          id: row.id,
          title: String(row.title || 'Featured Dub'),
          year: Number(row.releaseYear || 2024),
          language: langStr || 'Tamil',
          platform: String(row.streamPlatform || 'Crunchyroll'),
          slug: row.slug ? String(row.slug) : undefined,
          coverUrl: row.cover_image || row.poster || undefined,
        });
      }
    } catch {
      // Optional anime table lookup failure handled gracefully
    }
  }

  // Supplement from user's watchlist if fewer than 5 explicit favorites
  if (items.length < 5 && clerkUserId) {
    try {
      const wl = await db
        .prepare(
          `SELECT a.id, a.title, a.slug, a.releaseYear, a.languages, a.streamPlatform, a.poster, a.cover_image
           FROM watchlist w
           JOIN anime a ON w.anime_id = a.id
           WHERE w.user_id = ?
           ORDER BY w.id DESC
           LIMIT 5`
        )
        .bind(clerkUserId)
        .all<Record<string, any>>();

      for (const row of wl?.results || []) {
        if (items.length >= 5) break;
        if (seen.has(String(row.id))) continue;
        seen.add(String(row.id));
        const langStr = String(row.languages || 'Tamil')
          .split(',')[0]
          .trim();
        items.push({
          id: row.id,
          title: String(row.title || 'Featured Dub'),
          year: Number(row.releaseYear || 2024),
          language: langStr || 'Tamil',
          platform: String(row.streamPlatform || 'Crunchyroll'),
          slug: row.slug ? String(row.slug) : undefined,
          coverUrl: row.cover_image || row.poster || undefined,
        });
      }
    } catch {
      // Watchlist table may not be populated
    }
  }

  return items;
}

async function fetchLibraryStats(
  db: D1DatabaseLike,
  clerkUserId: string,
  languageFlair: string
): Promise<{
  dubsWatched: number;
  episodesTracked: number;
  primaryLanguage: string;
}> {
  let dubsWatched = 0;
  let episodesTracked = 0;

  try {
    const wlCount = await db
      .prepare(`SELECT COUNT(*) as cnt FROM watchlist WHERE user_id = ?`)
      .bind(clerkUserId)
      .first<{ cnt?: number }>();
    dubsWatched = Number(wlCount?.cnt || 0);
  } catch {
    // ignore if watchlist table absent in minimal test DB
  }

  try {
    const info = await db
      .prepare(`PRAGMA table_info(watch_progress)`)
      .all<{ name?: string }>();
    const cols = new Set((info?.results || []).map((c) => String(c?.name || '').toLowerCase()));
    if (cols.has('last_watched_episode') && !cols.has('episode')) {
      const progressRows = await db
        .prepare(`SELECT anime_id, last_watched_episode, updated_at FROM watch_progress WHERE user_id = ? LIMIT 500`)
        .bind(clerkUserId)
        .all<{ anime_id?: string | number; last_watched_episode?: string | null; updated_at?: string | null }>();
      const rows = progressRows?.results || [];
      let totalEps = 0;
      for (const row of rows) {
        const parsed = parseLastWatchedEpisode(row.last_watched_episode, String(row.anime_id ?? ''), row.updated_at);
        totalEps += parsed.episode;
      }
      episodesTracked = totalEps;
      if (rows.length > dubsWatched) {
        dubsWatched = rows.length;
      }
    } else {
      const epSum = await db
        .prepare(`SELECT COALESCE(SUM(episode), 0) as total_eps, COUNT(*) as tracked_titles FROM watch_progress WHERE user_id = ?`)
        .bind(clerkUserId)
        .first<{ total_eps?: number; tracked_titles?: number }>();
      episodesTracked = Number(epSum?.total_eps || 0);
      if (Number(epSum?.tracked_titles || 0) > dubsWatched) {
        dubsWatched = Number(epSum?.tracked_titles || 0);
      }
    }
  } catch {
    // ignore if watch_progress table absent
  }

  const flairMatch = String(languageFlair || '').match(
    /(Tamil|Hindi|Telugu|Malayalam|Bengali|Kannada)/i
  );
  const primaryLanguage = flairMatch ? flairMatch[1] : 'Tamil';

  return {
    dubsWatched,
    episodesTracked,
    primaryLanguage,
  };
}

function serializeProfile(
  row: UserProfileRow,
  counts: { followersCount: number; followingCount: number; postsCount: number },
  extras?: {
    isFollowing?: boolean;
    isRequested?: boolean;
    followStatus?: 'none' | 'following' | 'requested';
    followsViewer?: boolean;
    isBlocked?: boolean;
    isBlockedByViewer?: boolean;
    isMuted?: boolean;
    canViewContent?: boolean;
    mutualFollowers?: { count: number; handles: string[] };
    watchingNow?: {
      animeId: string;
      title: string;
      slug?: string;
      language?: string;
      platform?: string;
      label: string;
    } | null;
    animeCollections?: ProfileAnimeCollection[];
    favoriteDubs?: Array<{
      id: number | string;
      title: string;
      year: number;
      language: string;
      platform: string;
      slug?: string;
      coverUrl?: string;
    }>;
    libraryStats?: {
      dubsWatched: number;
      episodesTracked: number;
      primaryLanguage: string;
    };
  }
) {
  const squadId = VALID_SQUAD_IDS.has(String(row.squad_id || ''))
    ? String(row.squad_id)
    : 'tamil-shinobi';
  const squadMeta = SQUAD_META[squadId] || SQUAD_META['tamil-shinobi'];
  const coverTheme = VALID_COVER_THEMES.has(String(row.cover_theme || ''))
    ? String(row.cover_theme)
    : 'neon';
  const xp = Math.max(0, Number(row.xp || 0));
  const { rankTier, xpNextTier } = computeRankFromXp(xp);
  const isPrivate = Number(row.is_private || 0) === 1;
  const isVerifiedCreator = Number(row.is_verified_creator || 0) === 1;
  const isFollowing = Boolean(extras?.isFollowing);
  const isRequested = Boolean(extras?.isRequested);
  const followStatus =
    extras?.followStatus || (isFollowing ? 'following' : isRequested ? 'requested' : 'none');

  return {
    clerkUserId: row.clerk_user_id,
    handle: row.handle,
    displayName: row.display_name,
    avatar: row.avatar_url || undefined,
    coverTheme,
    coverGradient: COVER_THEME_GRADIENTS[coverTheme] || COVER_THEME_GRADIENTS.neon,
    bio: row.bio || '',
    languageFlair: row.language_flair || squadMeta.flair,
    squadId,
    squadName: squadMeta.name,
    xp,
    rankTier,
    xpNextTier,
    streakDays: Math.max(1, Number(row.streak_days || 1)),
    favoriteAnimeIds: safeParseJsonArray(row.favorite_anime_ids),
    isPrivate,
    isVerifiedCreator,
    watchingNowAnimeId: row.watching_now_anime_id ? String(row.watching_now_anime_id) : null,
    watchingNowLabel: row.watching_now_label ? String(row.watching_now_label) : null,
    watchingNow: extras?.watchingNow ?? null,
    pinnedPostIds: safeParseJsonArray(row.pinned_post_ids).slice(0, 3),
    animeCollections:
      extras?.animeCollections ?? safeParseAnimeCollections(row.anime_collections_json),
    followersCount: counts.followersCount,
    followingCount: counts.followingCount,
    postsCount: counts.postsCount,
    isFollowing,
    isRequested,
    followStatus,
    followsViewer: Boolean(extras?.followsViewer),
    isBlocked: Boolean(extras?.isBlocked),
    isBlockedByViewer: Boolean(extras?.isBlockedByViewer),
    isMuted: Boolean(extras?.isMuted),
    canViewContent: extras?.canViewContent ?? true,
    mutualFollowers: extras?.mutualFollowers ?? { count: 0, handles: [] },
    favoriteDubs: extras?.favoriteDubs ?? [],
    libraryStats: extras?.libraryStats,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapPostTypeToCategory(postType: string): 'Hot Takes' | 'Dub Intel' | 'Tier Lists' | 'Recommend Me' {
  switch (postType) {
    case 'dub_intel':
      return 'Dub Intel';
    case 'tier_list':
      return 'Tier Lists';
    case 'recommend_me':
      return 'Recommend Me';
    default:
      return 'Hot Takes';
  }
}

function mapIntelStatusForClient(raw?: string | null): 'RUMOR' | 'LIKELY' | 'OFFICIAL VERIFIED' {
  if (raw === 'OFFICIAL_VERIFIED' || raw === 'OFFICIAL VERIFIED') return 'OFFICIAL VERIFIED';
  if (raw === 'LIKELY') return 'LIKELY';
  return 'RUMOR';
}

function serializePostRow(
  row: Record<string, any>,
  upvotedPostIds: Set<string>,
  extras?: {
    reactions?: Record<string, { count: number; reacted: boolean }>;
    isSaved?: boolean;
    isPinned?: boolean;
  }
) {
  const xp = Number(row.author_xp || 0);
  const { rankTier } = computeRankFromXp(xp);
  const squadId = String(row.author_squad_id || 'tamil-shinobi');
  const squadMeta = SQUAD_META[squadId] || SQUAD_META['tamil-shinobi'];
  const postType = String(row.post_type || 'hot_take');

  return {
    id: String(row.id),
    authorId: String(row.author_id),
    authorHandle: String(row.author_handle || 'anidub_fan'),
    authorName: String(row.author_display_name || 'AniDub Fan'),
    authorAvatar: row.author_avatar_url || undefined,
    authorRank: rankTier,
    authorSquad: squadMeta.name,
    authorFlair: String(row.author_language_flair || squadMeta.flair),
    authorIsVerified: Number(row.author_is_verified_creator || 0) === 1,
    postType,
    category: mapPostTypeToCategory(postType),
    title: String(row.title || ''),
    content: String(row.content || ''),
    animeId: row.anime_id ? String(row.anime_id) : null,
    attachedAnime: row.anime_title
      ? {
          id: row.anime_id,
          title: String(row.anime_title),
          year: Number(row.anime_year || 2024),
          language: String(row.anime_languages || 'Tamil • Hindi'),
          platform: String(row.anime_platform || 'Crunchyroll'),
          slug: row.anime_slug ? String(row.anime_slug) : undefined,
        }
      : undefined,
    intelStatus: postType === 'dub_intel' ? mapIntelStatusForClient(row.intel_status) : undefined,
    intelStatusRaw: postType === 'dub_intel' ? String(row.intel_status || 'RUMOR') : undefined,
    tierList: safeParseTierList(row.tier_list_json),
    isSpoiler: Number(row.is_spoiler || 0) === 1,
    upvotesCount: Number(row.upvotes_count || 0),
    commentsCount: Number(row.comments_count || 0),
    hasUpvoted: upvotedPostIds.has(String(row.id)),
    isSaved: Boolean(extras?.isSaved),
    isPinned: Boolean(extras?.isPinned),
    reactions: extras?.reactions || {},
    createdAt: row.created_at || new Date().toISOString(),
  };
}

export function createCommunityPhase1RouteHandler(deps?: CommunityPhase1Deps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const resolveAdminAuth = deps?.getAdminAuth || defaultGetAdminAuth;

  return async function handleCommunityPhase1Routes(
    ctx: RouteContext
  ): Promise<Response | null> {
    const { request, env, url, path, method, jsonResponse } = ctx;

    const isProfileRoute =
      path === '/api/profiles/me' ||
      path === '/api/profiles/check-handle' ||
      (path.startsWith('/api/profiles/') && !path.startsWith('/api/profiles/me/pin-post/'));
    const isCommunityRoute =
      path === '/api/community/posts' ||
      (path.startsWith('/api/community/posts/') &&
        path !== '/api/community/posts/saved' &&
        !/^\/api\/community\/posts\/[^/]+\/(react|save)$/.test(path)) ||
      path.startsWith('/api/community/comments/') ||
      path === '/api/community/dub-requests' ||
      path.startsWith('/api/community/dub-requests/');
    const isAdminCommunityRoute =
      /^\/api\/admin\/community\/posts\/[^/]+\/intel-status$/.test(path);

    if (!isProfileRoute && !isCommunityRoute && !isAdminCommunityRoute) {
      return null;
    }

    if (!env.DB) {
      if (method === 'GET') {
        if (path === '/api/community/posts') {
          const rawFeed = String(url.searchParams.get('feed') || 'for_you').toLowerCase();
          const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 20) || 20));
          const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);
          return jsonResponse(
            {
              posts: [],
              feed: rawFeed,
              followingCount: 0,
              pagination: { limit, offset, count: 0 },
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        if (path === '/api/community/dub-requests') {
          return jsonResponse({ requests: [] }, 200, request, { 'Cache-Control': 'no-store' });
        }
      }
      return jsonResponse(
        { error: 'Database binding unavailable' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const db = withLazySchemaRecovery(env.DB, ensureCommunityPhase1Schema);

    // =========================================================================
    // 1. PROFILE ENDPOINTS (/api/profiles/*)
    // =========================================================================

    // GET /api/profiles/check-handle?handle=username
    if (path === '/api/profiles/check-handle' && method === 'GET') {
      const rawHandle = url.searchParams.get('handle') || '';
      const normalized = normalizeHandle(rawHandle);
      if (!isValidHandle(normalized)) {
        return jsonResponse(
          {
            available: false,
            valid: false,
            normalized,
            message: 'Use 3–20 lowercase letters (a-z), numbers (0-9), or underscores (_)',
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const existing = await db
        .prepare(`SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(normalized)
        .first<{ clerk_user_id?: string }>();

      const ownedByCaller =
        Boolean(existing?.clerk_user_id) &&
        Boolean(viewerSession?.authenticated && viewerSession.userId) &&
        existing?.clerk_user_id === viewerSession?.userId;

      const available = !existing || ownedByCaller;
      return jsonResponse(
        {
          available,
          valid: true,
          normalized,
          message: available ? `@${normalized} available ✓` : `@${normalized} is already taken`,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // GET /api/profiles/me (Clerk Auth required)
    if (path === '/api/profiles/me' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to access your profile.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      try {
        const profileRow = await ensureUserProfile(db, session);
        const counts = await fetchProfileCounts(db, profileRow.clerk_user_id);
        const favoriteIds = safeParseJsonArray(profileRow.favorite_anime_ids);
        const parsedCollections = safeParseAnimeCollections(profileRow.anime_collections_json);
        const [favoriteDubs, libraryStats, watchingNow, animeCollections] = await Promise.all([
          hydrateFavoriteAnime(db, favoriteIds, profileRow.clerk_user_id),
          fetchLibraryStats(db, profileRow.clerk_user_id, String(profileRow.language_flair || '')),
          hydrateWatchingNowAnime(db, profileRow.watching_now_anime_id, profileRow.watching_now_label),
          hydrateAnimeCollections(db, parsedCollections),
        ]);

        return jsonResponse(
          {
            profile: serializeProfile(profileRow, counts, {
              isFollowing: false,
              favoriteDubs,
              libraryStats,
              watchingNow,
              animeCollections,
            }),
            libraryStats,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'profiles-get');
      }
    }

    // PUT /api/profiles/me (Clerk Auth required)
    if (path === '/api/profiles/me' && method === 'PUT') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to update your profile.' },
          401,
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

      const currentRow = await ensureUserProfile(db, session);

      // Validate handle if provided
      let nextHandle = currentRow.handle;
      if (body.handle !== undefined) {
        const normalized = normalizeHandle(body.handle);
        if (!isValidHandle(normalized)) {
          return jsonResponse(
            {
              error:
                'Invalid @handle. Use 3–20 lowercase letters (a-z), numbers (0-9), or underscores (_).',
            },
            400,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const conflict = await db
          .prepare(
            `SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) AND clerk_user_id != ? LIMIT 1`
          )
          .bind(normalized, session.userId)
          .first<{ clerk_user_id?: string }>();

        if (conflict) {
          return jsonResponse(
            { error: `@${normalized} is already taken. Please pick another handle.` },
            409,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        nextHandle = normalized;
      }

      const nextDisplayName =
        body.display_name !== undefined || body.displayName !== undefined
          ? sanitizeSafeText(body.display_name ?? body.displayName, 60) || currentRow.display_name
          : currentRow.display_name;

      const nextBio =
        body.bio !== undefined
          ? sanitizeSafeText(body.bio, 280)
          : String(currentRow.bio || '');

      const rawSquadId = String(body.squad_id ?? body.squadId ?? currentRow.squad_id ?? 'tamil-shinobi');
      const nextSquadId = VALID_SQUAD_IDS.has(rawSquadId) ? rawSquadId : 'tamil-shinobi';

      const defaultFlair = SQUAD_META[nextSquadId]?.flair || 'Tamil Dub OG';
      const nextLanguageFlair =
        body.language_flair !== undefined || body.languageFlair !== undefined
          ? sanitizeSafeText(body.language_flair ?? body.languageFlair, 40) || defaultFlair
          : String(currentRow.language_flair || defaultFlair);

      const rawCoverTheme = String(
        body.cover_theme ?? body.coverTheme ?? currentRow.cover_theme ?? 'neon'
      ).toLowerCase();
      const nextCoverTheme = VALID_COVER_THEMES.has(rawCoverTheme) ? rawCoverTheme : 'neon';

      let nextFavoriteIdsJson = String(currentRow.favorite_anime_ids || '[]');
      const incomingFavs = body.favorite_anime_ids ?? body.favoriteAnimeIds;
      if (Array.isArray(incomingFavs)) {
        const cleaned = incomingFavs
          .map((item) => sanitizeSafeText(item, 40))
          .filter(Boolean)
          .slice(0, 5);
        nextFavoriteIdsJson = JSON.stringify(cleaned);
      }

      const nextAvatarUrl =
        body.avatar_url !== undefined || body.avatarUrl !== undefined
          ? sanitizeSafeUrl(body.avatar_url ?? body.avatarUrl)
          : currentRow.avatar_url || null;

      const nextIsPrivate =
        body.is_private !== undefined || body.isPrivate !== undefined
          ? Boolean(body.is_private ?? body.isPrivate)
            ? 1
            : 0
          : Number(currentRow.is_private || 0);

      const nextWatchingNowAnimeId =
        body.watching_now_anime_id !== undefined || body.watchingNowAnimeId !== undefined
          ? sanitizeSafeText(body.watching_now_anime_id ?? body.watchingNowAnimeId, 40) || null
          : currentRow.watching_now_anime_id || null;

      const nextWatchingNowLabel =
        body.watching_now_label !== undefined || body.watchingNowLabel !== undefined
          ? sanitizeSafeText(body.watching_now_label ?? body.watchingNowLabel, 80) || null
          : currentRow.watching_now_label || null;

      let nextPinnedPostIdsJson = String(currentRow.pinned_post_ids || '[]');
      const incomingPinned = body.pinned_post_ids ?? body.pinnedPostIds;
      if (Array.isArray(incomingPinned)) {
        const cleanedPinned = incomingPinned
          .map((item) => sanitizeSafeText(item, 60))
          .filter(Boolean)
          .slice(0, 3);
        nextPinnedPostIdsJson = JSON.stringify(cleanedPinned);
      }

      let nextCollectionsJson = String(currentRow.anime_collections_json || '[]');
      const incomingCollections = body.anime_collections ?? body.animeCollections ?? body.anime_collections_json;
      if (incomingCollections !== undefined) {
        if (typeof incomingCollections === 'string') {
          nextCollectionsJson = JSON.stringify(safeParseAnimeCollections(incomingCollections));
        } else if (Array.isArray(incomingCollections)) {
          nextCollectionsJson = JSON.stringify(
            safeParseAnimeCollections(JSON.stringify(incomingCollections))
          );
        }
      }

      const nowIso = new Date().toISOString();

      try {
        await db
          .prepare(
            `UPDATE user_profiles
             SET handle = ?, display_name = ?, avatar_url = ?, cover_theme = ?,
                 bio = ?, language_flair = ?, squad_id = ?, favorite_anime_ids = ?,
                 is_private = ?, watching_now_anime_id = ?, watching_now_label = ?,
                 pinned_post_ids = ?, anime_collections_json = ?, updated_at = ?
             WHERE clerk_user_id = ?`
          )
          .bind(
            nextHandle,
            nextDisplayName,
            nextAvatarUrl,
            nextCoverTheme,
            nextBio,
            nextLanguageFlair,
            nextSquadId,
            nextFavoriteIdsJson,
            nextIsPrivate,
            nextWatchingNowAnimeId,
            nextWatchingNowLabel,
            nextPinnedPostIdsJson,
            nextCollectionsJson,
            nowIso,
            session.userId
          )
          .run();

        // If switching from private (1) to public (0), automatically approve pending follow requests
        if (Number(currentRow.is_private || 0) === 1 && nextIsPrivate === 0) {
          try {
            const pendingReqs = await db
              .prepare(
                `SELECT requester_id FROM follow_requests WHERE target_id = ? AND status = 'PENDING'`
              )
              .bind(session.userId)
              .all<{ requester_id: string }>();
            for (const req of pendingReqs?.results || []) {
              if (req.requester_id) {
                await runAtomicBatch(db, [
                  db
                    .prepare(
                      `INSERT OR IGNORE INTO user_follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`
                    )
                    .bind(req.requester_id, session.userId, nowIso),
                  db
                    .prepare(
                      `UPDATE follow_requests SET status = 'ACCEPTED' WHERE requester_id = ? AND target_id = ?`
                    )
                    .bind(req.requester_id, session.userId),
                ]);
              }
            }
          } catch {
            // ignore
          }
        }

        const updatedRow = await db
          .prepare(`SELECT * FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
          .bind(session.userId)
          .first<UserProfileRow>();

        const counts = await fetchProfileCounts(db, session.userId);
        const parsedCollections = safeParseAnimeCollections(
          updatedRow?.anime_collections_json ?? nextCollectionsJson
        );
        const [favoriteDubs, libraryStats, watchingNow, animeCollections] = await Promise.all([
          hydrateFavoriteAnime(
            db,
            safeParseJsonArray(updatedRow?.favorite_anime_ids),
            session.userId
          ),
          fetchLibraryStats(db, session.userId, nextLanguageFlair),
          hydrateWatchingNowAnime(db, nextWatchingNowAnimeId, nextWatchingNowLabel),
          hydrateAnimeCollections(db, parsedCollections),
        ]);

        return jsonResponse(
          {
            ok: true,
            profile: serializeProfile(updatedRow || currentRow, counts, {
              isFollowing: false,
              favoriteDubs,
              libraryStats,
              watchingNow,
              animeCollections,
            }),
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } catch (err) {
        const msg = getErrorMessage(err).toLowerCase();
        if (msg.includes('unique')) {
          return jsonResponse(
            { error: `@${nextHandle} is already taken. Please pick another handle.` },
            409,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
        return safeInternalErrorResponse(jsonResponse, request, err, 'profiles-me-put');
      }
    }

    // POST /api/profiles/:handle/follow (Clerk Auth required — enforces blocks & private account requests)
    const followMatch = path.match(/^\/api\/profiles\/([^/]+)\/follow$/);
    if (followMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to follow community members.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const targetHandle = normalizeHandle(decodeURIComponent(followMatch[1]));
      if (!isValidHandle(targetHandle)) {
        return jsonResponse({ error: 'Invalid profile handle.' }, 400, request);
      }

      await ensureUserProfile(db, session);

      const targetProfile = await db
        .prepare(`SELECT * FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(targetHandle)
        .first<UserProfileRow>();

      if (!targetProfile) {
        return jsonResponse({ error: `Profile @${targetHandle} not found.` }, 404, request);
      }

      if (targetProfile.clerk_user_id === session.userId) {
        return jsonResponse(
          { error: 'You cannot follow your own profile.' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const blockStatus = await checkBlockBetweenUsers(
        db,
        session.userId,
        targetProfile.clerk_user_id
      );
      if (blockStatus.blocked) {
        return jsonResponse(
          { error: 'Unable to follow this user due to block settings.' },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const existingFollow = await db
        .prepare(
          `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
        )
        .bind(session.userId, targetProfile.clerk_user_id)
        .first<{ follower_id?: string }>();

      const existingRequest = await db
        .prepare(
          `SELECT status FROM follow_requests WHERE requester_id = ? AND target_id = ? AND status = 'PENDING' LIMIT 1`
        )
        .bind(session.userId, targetProfile.clerk_user_id)
        .first<{ status?: string }>()
        .catch(() => null);

      const nowIso = new Date().toISOString();
      let isFollowing = false;
      let isRequested = false;
      let status: 'none' | 'following' | 'requested' = 'none';

      if (existingFollow || existingRequest) {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM user_follows WHERE follower_id = ? AND following_id = ?`)
            .bind(session.userId, targetProfile.clerk_user_id),
          db
            .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
            .bind(session.userId, targetProfile.clerk_user_id),
        ]);
        isFollowing = false;
        isRequested = false;
        status = 'none';
      } else if (Number(targetProfile.is_private || 0) === 1) {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
            .bind(session.userId, targetProfile.clerk_user_id),
          db
            .prepare(
              `INSERT INTO follow_requests (requester_id, target_id, status, created_at) VALUES (?, ?, 'PENDING', ?)`
            )
            .bind(session.userId, targetProfile.clerk_user_id, nowIso),
        ]);
        isFollowing = false;
        isRequested = true;
        status = 'requested';
      } else {
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT OR IGNORE INTO user_follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(session.userId, targetProfile.clerk_user_id, nowIso),
        ]);
        isFollowing = true;
        isRequested = false;
        status = 'following';
      }

      const actorProf = await db
        .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
        .bind(session.userId)
        .first<{ handle?: string }>();
      const actorHandle = String(actorProf?.handle || 'fan');
      if (isFollowing) {
        await createSocialNotification(db, {
          recipientId: targetProfile.clerk_user_id,
          actorId: session.userId,
          type: 'follow',
          entityId: session.userId,
          entityUrl: `/u/${actorHandle}`,
          title: `@${actorHandle} started following you`,
          nowIso,
          dedupeByActorAndEntity: true,
        });
      } else if (isRequested) {
        await createSocialNotification(db, {
          recipientId: targetProfile.clerk_user_id,
          actorId: session.userId,
          type: 'follow_request',
          entityId: session.userId,
          entityUrl: `/u/${actorHandle}`,
          title: `@${actorHandle} requested to follow you`,
          body: 'Approve or decline in Follow Requests',
          nowIso,
          dedupeByActorAndEntity: true,
        });
      }

      const counts = await fetchProfileCounts(db, targetProfile.clerk_user_id);

      return jsonResponse(
        {
          ok: true,
          handle: targetProfile.handle,
          status,
          isFollowing,
          isRequested,
          followersCount: counts.followersCount,
          followingCount: counts.followingCount,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // GET /api/profiles/:handle (Public, optional auth for isFollowing/mutualFollowers/blocks)
    const publicProfileMatch = path.match(/^\/api\/profiles\/([^/]+)$/);
    if (publicProfileMatch && method === 'GET') {
      const targetHandle = normalizeHandle(decodeURIComponent(publicProfileMatch[1]));
      if (!isValidHandle(targetHandle)) {
        return jsonResponse({ error: 'Invalid profile handle.' }, 400, request);
      }

      const targetProfile = await db
        .prepare(`SELECT * FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(targetHandle)
        .first<UserProfileRow>();

      if (!targetProfile) {
        return jsonResponse(
          { error: `Profile @${targetHandle} not found.`, notFound: true },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const viewerId =
        viewerSession?.authenticated && viewerSession.userId ? viewerSession.userId : null;
      const targetUserId = targetProfile.clerk_user_id;
      const isOwner = Boolean(viewerId && viewerId === targetUserId);

      let isFollowing = false;
      let isRequested = false;
      let followsViewer = false;
      let isBlocked = false;
      let isBlockedByViewer = false;
      let isMuted = false;
      const mutualFollowers: { count: number; handles: string[] } = { count: 0, handles: [] };

      if (viewerId && !isOwner) {
        const [followRow, reqRow, reverseFollowRow, blockStatus, muteRow] = await Promise.all([
          db
            .prepare(
              `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
            )
            .bind(viewerId, targetUserId)
            .first<{ follower_id?: string }>(),
          db
            .prepare(
              `SELECT status FROM follow_requests WHERE requester_id = ? AND target_id = ? AND status = 'PENDING' LIMIT 1`
            )
            .bind(viewerId, targetUserId)
            .first<{ status?: string }>()
            .catch(() => null),
          db
            .prepare(
              `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
            )
            .bind(targetUserId, viewerId)
            .first<{ follower_id?: string }>(),
          checkBlockBetweenUsers(db, viewerId, targetUserId),
          db
            .prepare(
              `SELECT muted_user_id FROM user_mutes WHERE muter_id = ? AND muted_user_id = ? LIMIT 1`
            )
            .bind(viewerId, targetUserId)
            .first<{ muted_user_id?: string }>()
            .catch(() => null),
        ]);

        isFollowing = Boolean(followRow);
        isRequested = Boolean(reqRow);
        followsViewer = Boolean(reverseFollowRow);
        isBlocked = blockStatus.blocked;
        isBlockedByViewer = blockStatus.blockedByViewer;
        isMuted = Boolean(muteRow);

        // Compute mutual followers (people viewer follows who also follow target)
        try {
          const mutualRes = await db
            .prepare(
              `SELECT u.handle
               FROM user_follows f1
               JOIN user_follows f2 ON f1.following_id = f2.follower_id
               JOIN user_profiles u ON u.clerk_user_id = f1.following_id
               WHERE f1.follower_id = ? AND f2.following_id = ?
               ORDER BY f2.created_at DESC
               LIMIT 20`
            )
            .bind(viewerId, targetUserId)
            .all<{ handle: string }>();
          const mRows = mutualRes?.results || [];
          mutualFollowers.count = mRows.length;
          mutualFollowers.handles = mRows
            .slice(0, 3)
            .map((r) => String(r.handle || ''))
            .filter(Boolean);
        } catch {
          // ignore
        }
      }

      const isPrivate = Number(targetProfile.is_private || 0) === 1;
      const canViewContent = !isBlocked && (!isPrivate || isOwner || isFollowing);

      const counts = await fetchProfileCounts(db, targetUserId);

      if (!canViewContent) {
        const restrictedProfile = serializeProfile(targetProfile, counts, {
          isFollowing,
          isRequested,
          followStatus: isFollowing ? 'following' : isRequested ? 'requested' : 'none',
          followsViewer,
          isBlocked,
          isBlockedByViewer,
          isMuted,
          canViewContent: false,
          mutualFollowers,
          favoriteDubs: [],
          animeCollections: [],
          watchingNow: null,
        });
        return jsonResponse(
          {
            profile: {
              ...restrictedProfile,
              tierLists: [],
              reviews: [],
            },
            posts: [],
            tierLists: [],
            reviews: [],
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const parsedCollections = safeParseAnimeCollections(targetProfile.anime_collections_json);
      const [favoriteDubs, watchingNow, animeCollections] = await Promise.all([
        hydrateFavoriteAnime(
          db,
          safeParseJsonArray(targetProfile.favorite_anime_ids),
          targetUserId
        ),
        hydrateWatchingNowAnime(
          db,
          targetProfile.watching_now_anime_id,
          targetProfile.watching_now_label
        ),
        hydrateAnimeCollections(db, parsedCollections),
      ]);

      // Fetch user's posts
      const postsRes = await db
        .prepare(
          `SELECT p.*, u.handle as author_handle, u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url, u.squad_id as author_squad_id,
                  u.language_flair as author_language_flair, u.xp as author_xp,
                  u.is_verified_creator as author_is_verified_creator
           FROM community_posts p
           JOIN user_profiles u ON p.author_id = u.clerk_user_id
           WHERE p.author_id = ?
           ORDER BY p.created_at DESC
           LIMIT 30`
        )
        .bind(targetUserId)
        .all<Record<string, any>>();

      const rawPostRows = postsRes?.results || [];
      for (const row of rawPostRows) {
        const aId = row.anime_id ? String(row.anime_id) : '';
        if (!aId) continue;
        try {
          const aRow = await db
            .prepare(
              `SELECT id, title, slug, releaseYear, languages, streamPlatform FROM anime WHERE CAST(id AS TEXT) = ? LIMIT 1`
            )
            .bind(aId)
            .first<Record<string, any>>();
          if (aRow) {
            row.anime_title = aRow.title;
            row.anime_slug = aRow.slug;
            row.anime_year = aRow.releaseYear;
            row.anime_languages = aRow.languages;
            row.anime_platform = aRow.streamPlatform;
          }
        } catch {
          // ignore
        }
      }

      const upvotedIds = new Set<string>();
      if (viewerId) {
        const votesRes = await db
          .prepare(`SELECT post_id FROM community_post_votes WHERE user_id = ?`)
          .bind(viewerId)
          .all<{ post_id?: string }>()
          .catch(() => ({ results: [] }));
        for (const v of votesRes?.results || []) {
          if (v.post_id) upvotedIds.add(String(v.post_id));
        }
      }

      const pinnedSet = new Set(safeParseJsonArray(targetProfile.pinned_post_ids).slice(0, 3));
      const postIds = rawPostRows.map((r) => String(r.id));
      const { reactionsByPostId, savedPostIds } = await hydratePostsSocialState(
        db,
        postIds,
        viewerId
      );

      const allPosts = rawPostRows
        .map((r) => {
          const pId = String(r.id);
          return serializePostRow(r, upvotedIds, {
            reactions: reactionsByPostId.get(pId) || {},
            isSaved: savedPostIds.has(pId),
            isPinned: pinnedSet.has(pId),
          });
        })
        .sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return 0;
        });

      const tierLists = allPosts
        .filter((p) => p.postType === 'tier_list' && p.tierList)
        .map((p) => ({
          id: p.id,
          title: p.title || 'Regional Dub Tier List',
          language: targetProfile.language_flair || 'Multi-Audio',
          updatedAt: p.createdAt,
          tiers: p.tierList!,
        }));

      // Fetch user's dub reviews aligned with real 003_anime_details_v2.sql schema
      // (`dub_language`, `overall_score`, `review_text`), with automatic catch fallback
      // if an older test fixture uses (`language`, `rating`, `comment`) — zero PRAGMA overhead.
      let reviews: Array<Record<string, unknown>> = [];
      try {
        let revRes: { results?: Array<Record<string, any>> };
        try {
          revRes = await db
            .prepare(
              `SELECT dr.id,
                      dr.anime_id,
                      dr.dub_language as resolved_language,
                      dr.overall_score as resolved_score,
                      dr.review_text as resolved_text,
                      dr.created_at,
                      a.title as anime_title,
                      a.streamPlatform as platform
               FROM dub_reviews dr
               LEFT JOIN anime a ON dr.anime_id = a.id
               WHERE dr.user_id = ? AND (dr.status IS NULL OR dr.status = 'published')
               ORDER BY dr.created_at DESC
               LIMIT 20`
            )
            .bind(targetUserId)
            .all<Record<string, any>>();
        } catch {
          revRes = await db
            .prepare(
              `SELECT dr.id,
                      dr.anime_id,
                      dr.language as resolved_language,
                      dr.rating as resolved_score,
                      dr.comment as resolved_text,
                      dr.created_at,
                      a.title as anime_title,
                      a.streamPlatform as platform
               FROM dub_reviews dr
               LEFT JOIN anime a ON dr.anime_id = a.id
               WHERE dr.user_id = ? AND (dr.status IS NULL OR dr.status = 'published')
               ORDER BY dr.created_at DESC
               LIMIT 20`
            )
            .bind(targetUserId)
            .all<Record<string, any>>();
        }

        reviews = (revRes?.results || []).map((r) => ({
          id: String(r.id),
          animeId: r.anime_id ? String(r.anime_id) : undefined,
          animeTitle: String(r.anime_title || `Anime #${r.anime_id}`),
          language: String(r.resolved_language || 'Tamil'),
          platform: String(r.platform || 'Crunchyroll'),
          rating: Number(r.resolved_score || 5),
          comment: String(r.resolved_text || ''),
          timestamp: r.created_at || 'Recently',
        }));
      } catch {
        // dub_reviews table optional
      }

      return jsonResponse(
        {
          profile: {
            ...serializeProfile(targetProfile, counts, {
              isFollowing,
              isRequested,
              followStatus: isFollowing ? 'following' : isRequested ? 'requested' : 'none',
              followsViewer,
              isBlocked,
              isBlockedByViewer,
              isMuted,
              canViewContent: true,
              mutualFollowers,
              watchingNow,
              animeCollections,
              favoriteDubs,
            }),
            tierLists,
            reviews,
          },
          posts: allPosts,
          tierLists,
          reviews,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 2. COMMUNITY FEED & COMMENTS ENDPOINTS (/api/community/*)
    // =========================================================================

    // GET /api/community/posts?feed=for_you|following|trending|dub_updates|my_language&type=all&limit=30&offset=0
    if (path === '/api/community/posts' && method === 'GET') {
      const rawFeed = (url.searchParams.get('feed') || 'for_you').toLowerCase().trim();
      const rawType = (url.searchParams.get('type') || 'all').toLowerCase().trim();
      const rawLanguage = (url.searchParams.get('language') || '').trim().toLowerCase();
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 30) || 30));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);

      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const viewerId =
        viewerSession?.authenticated && viewerSession.userId ? viewerSession.userId : null;

      // If feed=following and user is not signed in, return empty following feed cleanly
      if (rawFeed === 'following' && !viewerId) {
        return jsonResponse(
          {
            posts: [],
            feed: 'following',
            followingCount: 0,
            pagination: { limit, offset, count: 0 },
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const [excludedAuthorIds, followingRes, viewerProfile] = await Promise.all([
        getViewerExcludedAuthorSet(db, viewerId),
        viewerId
          ? db
              .prepare(`SELECT following_id FROM user_follows WHERE follower_id = ?`)
              .bind(viewerId)
              .all<{ following_id: string }>()
              .catch(() => ({ results: [] }))
          : Promise.resolve({ results: [] as { following_id: string }[] }),
        viewerId
          ? db
              .prepare(`SELECT squad_id, language_flair, favorite_anime_ids FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
              .bind(viewerId)
              .first<Record<string, any>>()
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      const viewerFollowingIds = new Set<string>(
        (followingRes?.results || []).map((r) => String(r.following_id || '')).filter(Boolean)
      );

      if (rawFeed === 'following' && viewerFollowingIds.size === 0) {
        return jsonResponse(
          {
            posts: [],
            feed: 'following',
            followingCount: 0,
            pagination: { limit, offset, count: 0 },
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const baseQuery = `
        SELECT p.*,
               u.handle as author_handle,
               u.display_name as author_display_name,
               u.avatar_url as author_avatar_url,
               u.squad_id as author_squad_id,
               u.language_flair as author_language_flair,
               u.xp as author_xp,
               u.is_private as author_is_private,
               u.is_verified_creator as author_is_verified_creator
        FROM community_posts p
        LEFT JOIN user_profiles u ON p.author_id = u.clerk_user_id
      `;

      let effectiveType = rawType;
      if (rawFeed === 'dub_updates') {
        effectiveType = 'dub_intel';
      }

      const orderClause =
        rawFeed === 'trending'
          ? `ORDER BY (COALESCE(p.upvotes_count, 0) * 2 + COALESCE(p.comments_count, 0) * 3) DESC, p.created_at DESC`
          : `ORDER BY p.created_at DESC`;

      let rows: Record<string, any>[] = [];
      try {
        if (effectiveType !== 'all' && VALID_POST_TYPES.has(effectiveType)) {
          const res = await db
            .prepare(`${baseQuery} WHERE p.post_type = ? ${orderClause} LIMIT 120`)
            .bind(effectiveType)
            .all<Record<string, any>>();
          rows = res?.results || [];
        } else {
          const res = await db
            .prepare(`${baseQuery} ${orderClause} LIMIT 120`)
            .all<Record<string, any>>();
          rows = res?.results || [];
        }
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'community-posts-get');
      }

      // Filter out blocked/muted authors, private authors whom viewer doesn't follow, and apply feed filter
      const filteredRows = rows.filter((row) => {
        const authorId = String(row.author_id || '');
        if (excludedAuthorIds.has(authorId)) return false;

        // Enforce private profile post visibility
        const isAuthorPrivate = Number(row.author_is_private || 0) === 1;
        if (isAuthorPrivate && authorId !== viewerId && !viewerFollowingIds.has(authorId)) {
          return false;
        }

        if (rawFeed === 'following') {
          return viewerFollowingIds.has(authorId);
        }

        if (rawFeed === 'my_language') {
          const targetLang =
            rawLanguage ||
            String(viewerProfile?.language_flair || '')
              .toLowerCase()
              .match(/(tamil|hindi|telugu|malayalam|bengali|kannada)/)?.[1] ||
            'tamil';
          const authorFlair = String(row.author_language_flair || '').toLowerCase();
          const authorSquad = String(row.author_squad_id || '').toLowerCase();
          return authorFlair.includes(targetLang) || authorSquad.includes(targetLang);
        }

        return true;
      });

      const paginatedRows = filteredRows.slice(offset, offset + limit);

      // Enrich attached anime summaries when anime_id is present
      const animeCache = new Map<string, Record<string, any>>();
      for (const row of paginatedRows) {
        const aId = row.anime_id ? String(row.anime_id) : '';
        if (!aId) continue;
        if (!animeCache.has(aId)) {
          try {
            const aRow = await db
              .prepare(
                `SELECT id, title, slug, releaseYear, languages, streamPlatform FROM anime WHERE CAST(id AS TEXT) = ? LIMIT 1`
              )
              .bind(aId)
              .first<Record<string, any>>();
            if (aRow) animeCache.set(aId, aRow);
          } catch {
            // Optional anime table lookup
          }
        }
        const aData = animeCache.get(aId);
        if (aData) {
          row.anime_title = aData.title;
          row.anime_slug = aData.slug;
          row.anime_year = aData.releaseYear;
          row.anime_languages = aData.languages;
          row.anime_platform = aData.streamPlatform;
        }
      }

      const upvotedPostIds = new Set<string>();
      if (viewerId) {
        const votesRes = await db
          .prepare(`SELECT post_id FROM community_post_votes WHERE user_id = ?`)
          .bind(viewerId)
          .all<{ post_id?: string }>()
          .catch(() => ({ results: [] }));
        for (const v of votesRes?.results || []) {
          if (v.post_id) upvotedPostIds.add(String(v.post_id));
        }
      }

      const postIds = paginatedRows.map((r) => String(r.id));
      const { reactionsByPostId, savedPostIds } = await hydratePostsSocialState(
        db,
        postIds,
        viewerId
      );

      const posts = paginatedRows.map((r) => {
        const pId = String(r.id);
        return serializePostRow(r, upvotedPostIds, {
          reactions: reactionsByPostId.get(pId) || {},
          isSaved: savedPostIds.has(pId),
        });
      });

      const postsCacheControl =
        !viewerId && rawFeed !== 'following'
          ? 'public, max-age=20, s-maxage=60, stale-while-revalidate=120'
          : 'private, no-store';

      return jsonResponse(
        {
          posts,
          feed: rawFeed,
          followingCount: viewerFollowingIds.size,
          pagination: { limit, offset, count: posts.length },
        },
        200,
        request,
        { 'Cache-Control': postsCacheControl }
      );
    }

    // POST /api/community/posts (Clerk Auth required)
    if (path === '/api/community/posts' && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to publish a post.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const writeLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'community_posts',
        actorKey: session.userId,
        maxRequests: 15,
        windowMs: 60_000,
      });
      if (!writeLimit.allowed) {
        return jsonResponse(
          { error: `Too many posts created too quickly. Retry in ${writeLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(writeLimit) }
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const postType = String(body.post_type ?? body.postType ?? 'hot_take')
        .toLowerCase()
        .trim();
      if (!VALID_POST_TYPES.has(postType)) {
        return jsonResponse(
          { error: 'Invalid post_type. Must be hot_take, dub_intel, tier_list, or recommend_me.' },
          400,
          request
        );
      }

      const title = sanitizeSafeText(body.title, 160);
      const content = sanitizeSafeText(body.content ?? body.body, 2500);
      if (!content || content.length < 3) {
        return jsonResponse(
          { error: 'Post content is required (at least 3 characters).' },
          400,
          request
        );
      }

      const animeId = body.anime_id ?? body.animeId ? sanitizeSafeText(body.anime_id ?? body.animeId, 60) : null;
      const isSpoiler = body.is_spoiler || body.isSpoiler ? 1 : 0;

      // Non-admin dub_intel posts default to RUMOR or LIKELY; OFFICIAL_VERIFIED is reserved for verified admins
      let intelStatus = 'RUMOR';
      if (postType === 'dub_intel') {
        const rawStatus = String(body.intel_status ?? body.intelStatus ?? 'RUMOR')
          .toUpperCase()
          .replace(/\s+/g, '_');
        if (rawStatus === 'OFFICIAL_VERIFIED' && session.isAdmin) {
          intelStatus = 'OFFICIAL_VERIFIED';
        } else if (rawStatus === 'LIKELY') {
          intelStatus = 'LIKELY';
        } else {
          intelStatus = 'RUMOR';
        }
      }

      let tierListJson: string | null = null;
      if (postType === 'tier_list') {
        const rawTier = body.tier_list_json ?? body.tierList;
        if (typeof rawTier === 'string') {
          const parsed = safeParseTierList(rawTier);
          tierListJson = parsed ? JSON.stringify(parsed) : null;
        } else if (rawTier && typeof rawTier === 'object') {
          const parsed = safeParseTierList(JSON.stringify(rawTier));
          tierListJson = parsed ? JSON.stringify(parsed) : null;
        }
      }

      const profileRow = await ensureUserProfile(db, session);
      const postId = generateId('post');
      const nowIso = new Date().toISOString();

      await runAtomicBatch(db, [
        db
          .prepare(
            `INSERT INTO community_posts (
              id, author_id, post_type, title, content, anime_id,
              intel_status, tier_list_json, is_spoiler, upvotes_count, comments_count, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
          )
          .bind(
            postId,
            session.userId,
            postType,
            title,
            content,
            animeId,
            intelStatus,
            tierListJson,
            isSpoiler,
            nowIso
          ),
        db
          .prepare(
            `INSERT OR IGNORE INTO community_post_votes (post_id, user_id, created_at) VALUES (?, ?, ?)`
          )
          .bind(postId, session.userId, nowIso),
        db
          .prepare(`UPDATE user_profiles SET xp = COALESCE(xp, 0) + 10, updated_at = ? WHERE clerk_user_id = ?`)
          .bind(nowIso, session.userId),
      ]);

      await notifyHandleMentions(db, {
        actorId: session.userId,
        actorHandle: profileRow.handle,
        text: `${title} ${content}`,
        entityId: postId,
        entityUrl: `/community?post=${encodeURIComponent(postId)}`,
        contextLabel: 'a community post',
        nowIso,
      });

      const serialized = serializePostRow(
        {
          id: postId,
          author_id: session.userId,
          author_handle: profileRow.handle,
          author_display_name: profileRow.display_name,
          author_avatar_url: profileRow.avatar_url,
          author_squad_id: profileRow.squad_id,
          author_language_flair: profileRow.language_flair,
          author_xp: Number(profileRow.xp || 0) + 10,
          author_is_verified_creator: Number(profileRow.is_verified_creator || 0),
          post_type: postType,
          title,
          content,
          anime_id: animeId,
          intel_status: intelStatus,
          tier_list_json: tierListJson,
          is_spoiler: isSpoiler,
          upvotes_count: 1,
          comments_count: 0,
          created_at: nowIso,
        },
        new Set([postId])
      );

      return jsonResponse(
        {
          ok: true,
          xpAwarded: 10,
          post: serialized,
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // POST /api/community/posts/:id/vote (Clerk Auth required — atomic db.batch toggle)
    const postVoteMatch = path.match(/^\/api\/community\/posts\/([^/]+)\/vote$/);
    if (postVoteMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to vote.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const voteLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'community_post_votes',
        actorKey: session.userId,
        maxRequests: 40,
        windowMs: 60_000,
      });
      if (!voteLimit.allowed) {
        return jsonResponse(
          { error: `Slow down: too many votes in a short window. Retry in ${voteLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(voteLimit) }
        );
      }

      const postId = decodeURIComponent(postVoteMatch[1]);
      const post = await db
        .prepare(`SELECT id, author_id, upvotes_count FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ id: string; author_id?: string; upvotes_count?: number }>();

      if (!post) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }

      if (post.author_id) {
        const blockStatus = await checkBlockBetweenUsers(db, session.userId, post.author_id);
        if (blockStatus.blocked) {
          return jsonResponse(
            { error: 'Cannot interact with this post due to block settings.' },
            403,
            request
          );
        }
      }

      const existingVote = await db
        .prepare(
          `SELECT post_id FROM community_post_votes WHERE post_id = ? AND user_id = ? LIMIT 1`
        )
        .bind(postId, session.userId)
        .first<{ post_id?: string }>();

      const nowIso = new Date().toISOString();
      let hasUpvoted = false;

      if (existingVote) {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM community_post_votes WHERE post_id = ? AND user_id = ?`)
            .bind(postId, session.userId),
          db
            .prepare(
              `UPDATE community_posts SET upvotes_count = MAX(0, COALESCE(upvotes_count, 0) - 1) WHERE id = ?`
            )
            .bind(postId),
        ]);
        hasUpvoted = false;
      } else {
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT OR IGNORE INTO community_post_votes (post_id, user_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(postId, session.userId, nowIso),
          db
            .prepare(
              `UPDATE community_posts SET upvotes_count = COALESCE(upvotes_count, 0) + 1 WHERE id = ?`
            )
            .bind(postId),
        ]);
        hasUpvoted = true;

        if (post.author_id && post.author_id !== session.userId) {
          const actorProf = await db
            .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
            .bind(session.userId)
            .first<{ handle?: string }>();
          const actorHandle = String(actorProf?.handle || 'fan');
          await createSocialNotification(db, {
            recipientId: String(post.author_id),
            actorId: session.userId,
            type: 'post_like',
            entityId: postId,
            entityUrl: `/community?post=${encodeURIComponent(postId)}`,
            title: `@${actorHandle} upvoted your post`,
            nowIso,
            dedupeByActorAndEntity: true,
          });
        }
      }

      const updatedPost = await db
        .prepare(`SELECT upvotes_count FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ upvotes_count?: number }>();

      return jsonResponse(
        {
          ok: true,
          postId,
          hasUpvoted,
          upvotesCount: Number(updatedPost?.upvotes_count ?? 0),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // GET /api/community/posts/:id/comments
    const postCommentsMatch = path.match(/^\/api\/community\/posts\/([^/]+)\/comments$/);
    if (postCommentsMatch && method === 'GET') {
      const postId = decodeURIComponent(postCommentsMatch[1]);
      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const viewerId =
        viewerSession?.authenticated && viewerSession.userId ? viewerSession.userId : null;
      const excludedAuthors = await getViewerExcludedAuthorSet(db, viewerId);

      const res = await db
        .prepare(
          `SELECT c.*, u.handle as author_handle, u.display_name as author_display_name,
                  u.language_flair as author_language_flair, u.avatar_url as author_avatar_url,
                  u.is_verified_creator as author_is_verified_creator
           FROM community_comments c
           LEFT JOIN user_profiles u ON c.author_id = u.clerk_user_id
           WHERE c.post_id = ?
           ORDER BY c.is_best_pick DESC, c.created_at ASC`
        )
        .bind(postId)
        .all<Record<string, any>>();

      const comments = (res?.results || [])
        .filter((c) => !excludedAuthors.has(String(c.author_id || '')))
        .map((c) => ({
          id: String(c.id),
          postId: String(c.post_id),
          parentCommentId: c.parent_comment_id ? String(c.parent_comment_id) : null,
          authorId: String(c.author_id),
          authorHandle: String(c.author_handle || 'anidub_fan'),
          authorName: String(c.author_display_name || 'AniDub Fan'),
          authorFlair: String(c.author_language_flair || 'Tamil Dub OG'),
          authorAvatar: c.author_avatar_url || undefined,
          authorIsVerified: Number(c.author_is_verified_creator || 0) === 1,
          content: String(c.content || ''),
          recommendedAnimeId: c.recommended_anime_id ? String(c.recommended_anime_id) : null,
          isBestPick: Number(c.is_best_pick || 0) === 1,
          createdAt: c.created_at || new Date().toISOString(),
        }));

      return jsonResponse({ comments }, 200, request, { 'Cache-Control': 'no-store' });
    }

    // POST /api/community/posts/:id/comments (Clerk Auth required — awards +5 XP & enforces user_blocks)
    if (postCommentsMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to reply.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const commentLimit = checkFreeTierWriteRateLimit({
        request,
        bucket: 'community_comments',
        actorKey: session.userId,
        maxRequests: 25,
        windowMs: 60_000,
      });
      if (!commentLimit.allowed) {
        return jsonResponse(
          { error: `Slow down: too many replies in a short window. Retry in ${commentLimit.retryAfterSeconds}s.` },
          429,
          request,
          { 'Cache-Control': 'no-store', ...buildRateLimitHeaders(commentLimit) }
        );
      }

      const postId = decodeURIComponent(postCommentsMatch[1]);
      const post = await db
        .prepare(
          `SELECT p.id, p.author_id, u.is_private as author_is_private
           FROM community_posts p
           LEFT JOIN user_profiles u ON p.author_id = u.clerk_user_id
           WHERE p.id = ? LIMIT 1`
        )
        .bind(postId)
        .first<{ id: string; author_id?: string; author_is_private?: number }>();

      if (!post) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }

      if (post.author_id) {
        const blockStatus = await checkBlockBetweenUsers(db, session.userId, post.author_id);
        if (blockStatus.blocked) {
          return jsonResponse(
            { error: 'Unable to comment on this post due to block settings.' },
            403,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        if (
          Number(post.author_is_private || 0) === 1 &&
          post.author_id !== session.userId
        ) {
          const fRow = await db
            .prepare(
              `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
            )
            .bind(session.userId, post.author_id)
            .first<{ follower_id?: string }>();
          if (!fRow) {
            return jsonResponse(
              { error: 'Only approved followers can comment on a private account post.' },
              403,
              request,
              { 'Cache-Control': 'no-store' }
            );
          }
        }
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const content = sanitizeSafeText(body.content ?? body.text, 1200);
      if (!content) {
        return jsonResponse({ error: 'Comment content is required.' }, 400, request);
      }

      const parentCommentId =
        body.parent_comment_id ?? body.parentCommentId
          ? sanitizeSafeText(body.parent_comment_id ?? body.parentCommentId, 60)
          : null;
      const recommendedAnimeId =
        body.recommended_anime_id ?? body.recommendedAnimeId
          ? sanitizeSafeText(body.recommended_anime_id ?? body.recommendedAnimeId, 60)
          : null;

      const profileRow = await ensureUserProfile(db, session);
      const commentId = generateId('cmt');
      const nowIso = new Date().toISOString();

      await runAtomicBatch(db, [
        db
          .prepare(
            `INSERT INTO community_comments (
              id, post_id, parent_comment_id, author_id, content, recommended_anime_id, is_best_pick, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .bind(
            commentId,
            postId,
            parentCommentId,
            session.userId,
            content,
            recommendedAnimeId,
            nowIso
          ),
        db
          .prepare(
            `UPDATE community_posts SET comments_count = COALESCE(comments_count, 0) + 1 WHERE id = ?`
          )
          .bind(postId),
        db
          .prepare(
            `UPDATE user_profiles SET xp = COALESCE(xp, 0) + 5, updated_at = ? WHERE clerk_user_id = ?`
          )
          .bind(nowIso, session.userId),
      ]);

      const notifiedRecipients: string[] = [];
      if (post.author_id && post.author_id !== session.userId) {
        notifiedRecipients.push(String(post.author_id));
        await createSocialNotification(db, {
          recipientId: String(post.author_id),
          actorId: session.userId,
          type: 'comment_reply',
          entityId: postId,
          entityUrl: `/community?post=${encodeURIComponent(postId)}`,
          title: `@${profileRow.handle} replied to your post`,
          body: content.slice(0, 140),
          nowIso,
        });
      }

      if (parentCommentId) {
        const parentRow = await db
          .prepare(`SELECT author_id FROM community_comments WHERE id = ? LIMIT 1`)
          .bind(parentCommentId)
          .first<{ author_id?: string }>();
        if (
          parentRow?.author_id &&
          parentRow.author_id !== session.userId &&
          !notifiedRecipients.includes(String(parentRow.author_id))
        ) {
          notifiedRecipients.push(String(parentRow.author_id));
          await createSocialNotification(db, {
            recipientId: String(parentRow.author_id),
            actorId: session.userId,
            type: 'comment_reply',
            entityId: postId,
            entityUrl: `/community?post=${encodeURIComponent(postId)}`,
            title: `@${profileRow.handle} replied to your comment`,
            body: content.slice(0, 140),
            nowIso,
          });
        }
      }

      await notifyHandleMentions(db, {
        actorId: session.userId,
        actorHandle: profileRow.handle,
        text: content,
        entityId: postId,
        entityUrl: `/community?post=${encodeURIComponent(postId)}`,
        contextLabel: 'a comment',
        excludeUserIds: notifiedRecipients,
        nowIso,
      });

      return jsonResponse(
        {
          ok: true,
          xpAwarded: 5,
          comment: {
            id: commentId,
            postId,
            parentCommentId,
            authorId: session.userId,
            authorHandle: profileRow.handle,
            authorName: profileRow.display_name,
            authorFlair: profileRow.language_flair || 'Tamil Dub OG',
            authorAvatar: profileRow.avatar_url || undefined,
            authorIsVerified: Number(profileRow.is_verified_creator || 0) === 1,
            content,
            recommendedAnimeId,
            isBestPick: false,
            createdAt: nowIso,
          },
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // PATCH /api/community/comments/:id/best-pick (Clerk Auth — Post Author ONLY)
    const bestPickMatch = path.match(/^\/api\/community\/comments\/([^/]+)\/best-pick$/);
    if (bestPickMatch && method === 'PATCH') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to award Best Pick.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const commentId = decodeURIComponent(bestPickMatch[1]);
      const comment = await db
        .prepare(
          `SELECT id, post_id, author_id, is_best_pick FROM community_comments WHERE id = ? LIMIT 1`
        )
        .bind(commentId)
        .first<{ id: string; post_id: string; author_id: string; is_best_pick?: number }>();

      if (!comment) {
        return jsonResponse({ error: 'Comment not found.' }, 404, request);
      }

      const post = await db
        .prepare(`SELECT id, author_id FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(comment.post_id)
        .first<{ id: string; author_id: string }>();

      if (!post) {
        return jsonResponse({ error: 'Parent post not found.' }, 404, request);
      }

      // Strictly enforce post author ownership
      if (post.author_id !== session.userId) {
        return jsonResponse(
          { error: 'Forbidden: Only the original post author can award Best Pick.' },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const alreadyBest = Number(comment.is_best_pick || 0) === 1;
      const nowIso = new Date().toISOString();

      if (!alreadyBest) {
        await runAtomicBatch(db, [
          db
            .prepare(`UPDATE community_comments SET is_best_pick = 1 WHERE id = ?`)
            .bind(commentId),
          db
            .prepare(
              `UPDATE user_profiles SET xp = COALESCE(xp, 0) + 25, updated_at = ? WHERE clerk_user_id = ?`
            )
            .bind(nowIso, comment.author_id),
        ]);
      }

      return jsonResponse(
        {
          ok: true,
          commentId,
          postId: post.id,
          isBestPick: true,
          xpAwarded: alreadyBest ? 0 : 25,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // PATCH /api/admin/community/posts/:id/intel-status (Clerk Admin Auth ONLY)
    const adminIntelMatch = path.match(/^\/api\/admin\/community\/posts\/([^/]+)\/intel-status$/);
    if (adminIntelMatch && method === 'PATCH') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated || !adminSession.userId) {
        return jsonResponse(
          { error: 'Authentication required.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Admin access required to update Dub Intel verification status.' },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const postId = decodeURIComponent(adminIntelMatch[1]);
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const nextStatus = String(body.intel_status ?? body.intelStatus ?? '')
        .toUpperCase()
        .replace(/\s+/g, '_')
        .trim();

      if (!VALID_INTEL_STATUSES.has(nextStatus)) {
        return jsonResponse(
          { error: 'Invalid intel_status. Allowed values: RUMOR, LIKELY, OFFICIAL_VERIFIED.' },
          400,
          request
        );
      }

      const existing = await db
        .prepare(`SELECT id FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ id: string }>();

      if (!existing) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }

      await db
        .prepare(`UPDATE community_posts SET intel_status = ? WHERE id = ?`)
        .bind(nextStatus, postId)
        .run();

      return jsonResponse(
        {
          ok: true,
          postId,
          intelStatus: mapIntelStatusForClient(nextStatus),
          intelStatusRaw: nextStatus,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 3. DUB REQUEST BOARD ENDPOINTS (/api/community/dub-requests/*)
    // =========================================================================

    // GET /api/community/dub-requests?language=all
    if (path === '/api/community/dub-requests' && method === 'GET') {
      const rawLang = (url.searchParams.get('language') || 'all').trim();
      const viewerSession = await resolveAuth(request, env).catch(() => null);

      const baseQuery = `
        SELECT r.*, u.handle as requester_handle, u.display_name as requester_name
        FROM dub_requests r
        LEFT JOIN user_profiles u ON r.requester_id = u.clerk_user_id
      `;

      let rows: Record<string, any>[] = [];
      try {
        if (rawLang && rawLang.toLowerCase() !== 'all') {
          const res = await db
            .prepare(
              `${baseQuery} WHERE LOWER(COALESCE(r.target_language, '')) = LOWER(?) ORDER BY COALESCE(r.upvotes_count, 0) DESC, r.created_at DESC LIMIT 100`
            )
            .bind(rawLang)
            .all<Record<string, any>>();
          rows = res?.results || [];
        } else {
          const res = await db
            .prepare(
              `${baseQuery} ORDER BY COALESCE(r.upvotes_count, 0) DESC, r.created_at DESC LIMIT 100`
            )
            .all<Record<string, any>>();
          rows = res?.results || [];
        }
      } catch (err) {
        return safeInternalErrorResponse(jsonResponse, request, err, 'dub-requests-get');
      }

      const upvotedIds = new Set<string>();
      if (viewerSession?.authenticated && viewerSession.userId) {
        const votesRes = await db
          .prepare(`SELECT request_id FROM dub_request_votes WHERE user_id = ?`)
          .bind(viewerSession.userId)
          .all<{ request_id?: string }>()
          .catch(() => ({ results: [] }));
        for (const v of votesRes?.results || []) {
          if (v.request_id) upvotedIds.add(String(v.request_id));
        }
      }

      const requests = rows.map((r) => ({
        id: String(r.id),
        animeTitle: String(r.anime_title || ''),
        animeId: r.anime_id ? String(r.anime_id) : null,
        targetLanguage: String(r.target_language || r.language || 'Tamil'),
        preferredOtt: String(r.preferred_ott || 'Crunchyroll'),
        requesterId: String(r.requester_id || ''),
        requestedByHandle: String(r.requester_handle || 'community_fan'),
        reason: String(r.reason || ''),
        upvotesCount: Number(r.upvotes_count ?? r.vote_count ?? 1),
        status: String(r.status || 'OPEN'),
        hasUpvoted: upvotedIds.has(String(r.id)),
        createdAt: r.created_at || new Date().toISOString(),
      }));

      const dubReqCacheControl =
        viewerSession?.authenticated && viewerSession.userId
          ? 'private, no-store'
          : 'public, max-age=20, s-maxage=60, stale-while-revalidate=120';

      return jsonResponse({ requests }, 200, request, { 'Cache-Control': dubReqCacheControl });
    }

    // POST /api/community/dub-requests (Clerk Auth required — prevents duplicate anime_title + target_language)
    if (path === '/api/community/dub-requests' && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to submit a dub request.' },
          401,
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

      const animeTitle = sanitizeSafeText(body.anime_title ?? body.animeTitle, 140);
      const targetLanguage = sanitizeSafeText(body.target_language ?? body.targetLanguage, 30);
      const preferredOtt = sanitizeSafeText(
        body.preferred_ott ?? body.preferredOtt ?? body.preferredPlatform ?? 'Crunchyroll',
        60
      );
      const animeId =
        body.anime_id ?? body.animeId ? sanitizeSafeText(body.anime_id ?? body.animeId, 60) : null;
      const reason = sanitizeSafeText(
        body.reason || 'High community demand for an official regional Indian dub release!',
        400
      );

      if (!animeTitle || animeTitle.length < 2) {
        return jsonResponse({ error: 'Anime title is required.' }, 400, request);
      }

      const matchedLang = Array.from(VALID_TARGET_LANGUAGES).find(
        (l) => l.toLowerCase() === targetLanguage.toLowerCase()
      );
      if (!matchedLang) {
        return jsonResponse(
          {
            error:
              'Invalid target_language. Allowed: Tamil, Hindi, Telugu, Malayalam, Bengali, Kannada.',
          },
          400,
          request
        );
      }

      const profileRow = await ensureUserProfile(db, session);

      // Duplicate check on (LOWER(anime_title), LOWER(target_language))
      const existing = await db
        .prepare(
          `SELECT id, anime_title, target_language, preferred_ott, upvotes_count, status
           FROM dub_requests
           WHERE LOWER(TRIM(anime_title)) = LOWER(TRIM(?))
             AND LOWER(TRIM(target_language)) = LOWER(TRIM(?))
           LIMIT 1`
        )
        .bind(animeTitle, matchedLang)
        .first<Record<string, any>>();

      if (existing) {
        return jsonResponse(
          {
            error: `A ${matchedLang} dub request for "${existing.anime_title}" already exists. Upvote it on the leaderboard instead!`,
            duplicate: true,
            existing: {
              id: String(existing.id),
              animeTitle: String(existing.anime_title),
              targetLanguage: String(existing.target_language),
              upvotesCount: Number(existing.upvotes_count || 1),
            },
          },
          409,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const requestId = generateId('dreq');
      const nowIso = new Date().toISOString();

      await runAtomicBatch(db, [
        db
          .prepare(
            `INSERT INTO dub_requests (
              id, anime_title, anime_id, target_language, preferred_ott,
              requester_id, reason, upvotes_count, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'OPEN', ?)`
          )
          .bind(
            requestId,
            animeTitle,
            animeId,
            matchedLang,
            preferredOtt,
            session.userId,
            reason,
            nowIso
          ),
        db
          .prepare(
            `INSERT OR IGNORE INTO dub_request_votes (request_id, user_id, created_at) VALUES (?, ?, ?)`
          )
          .bind(requestId, session.userId, nowIso),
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
          request: {
            id: requestId,
            animeTitle,
            animeId,
            targetLanguage: matchedLang,
            preferredOtt,
            requesterId: session.userId,
            requestedByHandle: profileRow.handle,
            reason,
            upvotesCount: 1,
            status: 'OPEN',
            hasUpvoted: true,
            createdAt: nowIso,
          },
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // POST /api/community/dub-requests/:id/upvote (Clerk Auth required — atomic db.batch toggle)
    const dubReqUpvoteMatch = path.match(/^\/api\/community\/dub-requests\/([^/]+)\/upvote$/);
    if (dubReqUpvoteMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to upvote dub requests.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const requestId = decodeURIComponent(dubReqUpvoteMatch[1]);
      const dubReq = await db
        .prepare(`SELECT id, upvotes_count FROM dub_requests WHERE id = ? LIMIT 1`)
        .bind(requestId)
        .first<{ id: string; upvotes_count?: number }>();

      if (!dubReq) {
        return jsonResponse({ error: 'Dub request not found.' }, 404, request);
      }

      const existingVote = await db
        .prepare(
          `SELECT request_id FROM dub_request_votes WHERE request_id = ? AND user_id = ? LIMIT 1`
        )
        .bind(requestId, session.userId)
        .first<{ request_id?: string }>();

      const nowIso = new Date().toISOString();
      let hasUpvoted = false;

      if (existingVote) {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM dub_request_votes WHERE request_id = ? AND user_id = ?`)
            .bind(requestId, session.userId),
          db
            .prepare(
              `UPDATE dub_requests SET upvotes_count = MAX(0, COALESCE(upvotes_count, 0) - 1) WHERE id = ?`
            )
            .bind(requestId),
        ]);
        hasUpvoted = false;
      } else {
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT OR IGNORE INTO dub_request_votes (request_id, user_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(requestId, session.userId, nowIso),
          db
            .prepare(
              `UPDATE dub_requests SET upvotes_count = COALESCE(upvotes_count, 0) + 1 WHERE id = ?`
            )
            .bind(requestId),
        ]);
        hasUpvoted = true;
      }

      const updated = await db
        .prepare(`SELECT upvotes_count FROM dub_requests WHERE id = ? LIMIT 1`)
        .bind(requestId)
        .first<{ upvotes_count?: number }>();

      return jsonResponse(
        {
          ok: true,
          requestId,
          hasUpvoted,
          upvotesCount: Number(updated?.upvotes_count ?? 0),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    return null;
  };
}

export const handleCommunityPhase1Routes = createCommunityPhase1RouteHandler();
