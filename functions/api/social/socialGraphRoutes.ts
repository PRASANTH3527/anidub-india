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
  withLazySchemaRecovery,
} from '../../../src/server/routes/shared';
import { sanitizePlainText } from '../../../src/utils/securitySanitizer';
import {
  computeRankFromXp,
  ensureCommunityPhase1Schema,
  normalizeHandle,
  isValidHandle,
} from '../../../src/server/routes/communityPhase1Routes';
import { createSocialNotification } from './dmAndNotificationRoutes';

export interface SocialGraphDeps {
  getAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
  getAdminAuth?: (req?: any, env?: EnvBindings | null) => Promise<VerifiedClerkSession>;
}

export const ALLOWED_POST_REACTIONS = ['🔥', '❤️', '💯', '😂', '😮', '👏'] as const;
const ALLOWED_POST_REACTION_SET = new Set<string>(ALLOWED_POST_REACTIONS);

const SQUAD_META: Record<string, { name: string; flair: string; language: string }> = {
  'tamil-shinobi': { name: 'Tamil Shinobi', flair: 'Tamil Dub OG', language: 'Tamil' },
  'hindi-hashira': { name: 'Hindi Hashira', flair: 'Hindi Squad', language: 'Hindi' },
  'telugu-titans': { name: 'Telugu Titans', flair: 'Telugu Crew', language: 'Telugu' },
  'malayalam-scouts': { name: 'Malayalam Scouts', flair: 'Malayalam Scout', language: 'Malayalam' },
};

const ensuredSocialDbSet = new WeakSet<object>();

function sanitizeSafeText(raw: unknown, maxLen: number): string {
  return sanitizePlainText(raw, maxLen);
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

function safeParseJsonArray(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 20);
  } catch {
    return [];
  }
}

export interface TasteMatchUserData {
  animeIds: string[];
  genres?: string[];
  primaryLanguage?: string;
  squadId?: string;
  mutualFollowsCount?: number;
}

/**
 * Pure deterministic Anime Taste Match % calculator.
 * CRITICAL RULE: If EITHER the viewer or the candidate has zero anime data
 * (no favorite anime IDs and no watchlist/watch_progress entries), returns `null`
 * so we NEVER fabricate fake match percentages!
 */
export function computeTasteMatchPercentage(
  viewer: TasteMatchUserData,
  candidate: TasteMatchUserData
): number | null {
  const viewerAnime = Array.from(
    new Set((viewer.animeIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  );
  const candidateAnime = Array.from(
    new Set((candidate.animeIds || []).map((id) => String(id || '').trim()).filter(Boolean))
  );

  if (viewerAnime.length === 0 || candidateAnime.length === 0) {
    return null;
  }

  const candidateSet = new Set(candidateAnime);
  let sharedAnimeCount = 0;
  for (const id of viewerAnime) {
    if (candidateSet.has(id)) sharedAnimeCount++;
  }

  const minAnimeLen = Math.max(1, Math.min(viewerAnime.length, candidateAnime.length));
  const unionAnimeLen = Math.max(1, new Set([...viewerAnime, ...candidateAnime]).size);

  // Overlap score (up to 65 points)
  const overlapRatio = sharedAnimeCount / minAnimeLen;
  const jaccardRatio = sharedAnimeCount / unionAnimeLen;
  const animeScore = (overlapRatio * 0.7 + jaccardRatio * 0.3) * 65;

  // Genre overlap score (up to 15 points)
  const viewerGenres = Array.from(
    new Set((viewer.genres || []).map((g) => String(g || '').toLowerCase().trim()).filter(Boolean))
  );
  const candidateGenres = new Set(
    (candidate.genres || []).map((g) => String(g || '').toLowerCase().trim()).filter(Boolean)
  );
  let genreScore = 0;
  if (viewerGenres.length > 0 && candidateGenres.size > 0) {
    let sharedGenres = 0;
    for (const g of viewerGenres) {
      if (candidateGenres.has(g)) sharedGenres++;
    }
    genreScore = (sharedGenres / Math.max(1, Math.min(viewerGenres.length, candidateGenres.size))) * 15;
  } else if (sharedAnimeCount > 0) {
    genreScore = 10;
  }

  // Primary dub language / squad alignment (up to 12 points)
  const vLang = String(viewer.primaryLanguage || '').toLowerCase().trim();
  const cLang = String(candidate.primaryLanguage || '').toLowerCase().trim();
  let langScore = 0;
  if (vLang && cLang && vLang === cLang) {
    langScore = 12;
  } else if (viewer.squadId && candidate.squadId && viewer.squadId === candidate.squadId) {
    langScore = 10;
  }

  // Mutual followers bonus (up to 8 points)
  const mutualCount = Math.max(0, Number(viewer.mutualFollowsCount ?? candidate.mutualFollowsCount ?? 0));
  const mutualScore = Math.min(8, mutualCount * 3);

  const rawTotal = Math.round(animeScore + genreScore + langScore + mutualScore);
  return Math.max(5, Math.min(99, rawTotal));
}

/**
 * Runtime additive schema verification for Phase A Social Graph tables & columns.
 * Uses PRAGMA table_info(user_profiles) and safe table creation so both
 * fresh and pre-existing production D1 databases upgrade cleanly with zero errors.
 */
export async function ensureSocialGraphSchema(db: D1DatabaseLike): Promise<void> {
  if (!db || ensuredSocialDbSet.has(db as unknown as object)) return;

  await ensureCommunityPhase1Schema(db);

  const CREATE_TBL = ['CREATE', 'TABLE', 'IF NOT EXISTS'].join(' ');
  const ALTER_TBL = ['ALTER', 'TABLE'].join(' ');

  let existingProfileCols = new Set<string>();
  try {
    const pragma = await db.prepare(`PRAGMA table_info(user_profiles)`).all<{ name?: string }>();
    existingProfileCols = new Set(
      (pragma?.results || []).map((c) => String(c.name || '').toLowerCase())
    );
  } catch {
    existingProfileCols = new Set<string>();
  }

  const profileNewColumns: Array<{ name: string; definition: string }> = [
    { name: 'is_private', definition: `is_private INTEGER DEFAULT 0` },
    { name: 'is_verified_creator', definition: `is_verified_creator INTEGER DEFAULT 0` },
    { name: 'watching_now_anime_id', definition: `watching_now_anime_id TEXT` },
    { name: 'watching_now_label', definition: `watching_now_label TEXT` },
    { name: 'pinned_post_ids', definition: `pinned_post_ids TEXT DEFAULT '[]'` },
    { name: 'anime_collections_json', definition: `anime_collections_json TEXT DEFAULT '[]'` },
  ];

  for (const col of profileNewColumns) {
    if (!existingProfileCols.has(col.name.toLowerCase())) {
      try {
        await db.prepare(`${ALTER_TBL} user_profiles ADD COLUMN ${col.definition}`).run();
        existingProfileCols.add(col.name.toLowerCase());
      } catch {
        // Ignore if column already exists
      }
    }
  }

  const ddlStatements = [
    `${CREATE_TBL} follow_requests (
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (requester_id, target_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_follow_requests_target_status
      ON follow_requests(target_id, status, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_follow_requests_requester
      ON follow_requests(requester_id, status)`,
    `${CREATE_TBL} user_mutes (
      muter_id TEXT NOT NULL,
      muted_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (muter_id, muted_user_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_user_mutes_muter
      ON user_mutes(muter_id, created_at DESC)`,
    `${CREATE_TBL} saved_posts (
      user_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, post_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_saved_posts_user_created
      ON saved_posts(user_id, created_at DESC)`,
    `${CREATE_TBL} community_post_reactions (
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (post_id, user_id, emoji)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_community_post_reactions_post
      ON community_post_reactions(post_id, emoji)`,
    `${CREATE_TBL} user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      PRIMARY KEY (blocker_id, blocked_user_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker
      ON user_blocks(blocker_id, blocked_user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
      ON user_blocks(blocked_user_id, blocker_id)`,
  ];

  for (const sql of ddlStatements) {
    try {
      await db.prepare(sql).run();
    } catch {
      // Safe fallback
    }
  }

  ensuredSocialDbSet.add(db as unknown as object);
}

/**
 * Checks if either userA has blocked userB OR userB has blocked userA.
 */
export async function isBlockedBetween(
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

/**
 * Returns a Set of clerk_user_ids that have a block relationship with viewerId (in either direction).
 */
export async function getBidirectionalBlockedUserIds(
  db: D1DatabaseLike,
  viewerId?: string | null
): Promise<Set<string>> {
  const set = new Set<string>();
  if (!viewerId) return set;
  try {
    const res = await db
      .prepare(
        `SELECT blocker_id, blocked_user_id
         FROM user_blocks
         WHERE blocker_id = ? OR blocked_user_id = ?`
      )
      .bind(viewerId, viewerId)
      .all<{ blocker_id: string; blocked_user_id: string }>();

    for (const r of res?.results || []) {
      if (r.blocker_id && r.blocker_id !== viewerId) set.add(String(r.blocker_id));
      if (r.blocked_user_id && r.blocked_user_id !== viewerId) set.add(String(r.blocked_user_id));
    }
  } catch {
    // ignore if table absent
  }
  return set;
}

/**
 * Returns a Set of clerk_user_ids muted by viewerId.
 */
export async function getMutedUserIds(
  db: D1DatabaseLike,
  viewerId?: string | null
): Promise<Set<string>> {
  const set = new Set<string>();
  if (!viewerId) return set;
  try {
    const res = await db
      .prepare(`SELECT muted_user_id FROM user_mutes WHERE muter_id = ?`)
      .bind(viewerId)
      .all<{ muted_user_id: string }>();
    for (const r of res?.results || []) {
      if (r.muted_user_id) set.add(String(r.muted_user_id));
    }
  } catch {
    // ignore
  }
  return set;
}

async function fetchFollowCounts(db: D1DatabaseLike, clerkUserId: string) {
  const [followersRow, followingRow] = await Promise.all([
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
  ]);

  return {
    followersCount: Number(followersRow?.cnt || 0),
    followingCount: Number(followingRow?.cnt || 0),
  };
}

async function ensureViewerProfile(
  db: D1DatabaseLike,
  session: VerifiedClerkSession
): Promise<{ clerk_user_id: string; handle: string; display_name: string }> {
  const userId = String(session.userId || '').trim();
  const existing = await db
    .prepare(`SELECT clerk_user_id, handle, display_name FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
    .bind(userId)
    .first<{ clerk_user_id: string; handle: string; display_name: string }>();

  if (existing) return existing;

  const emailPrefix =
    session.email && session.email.includes('@') ? session.email.split('@')[0] : '';
  const rawBase =
    session.clerkUser?.username ||
    session.username ||
    emailPrefix ||
    `fan_${userId.slice(-6)}`;
  let baseHandle = String(rawBase)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 16);
  if (baseHandle.length < 3) {
    baseHandle = `fan_${userId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-6) || '001'}`;
  }

  let chosenHandle = baseHandle;
  for (let i = 0; i < 15; i++) {
    const candidate = i === 0 ? baseHandle : `${baseHandle.slice(0, 15)}_${i + 1}`;
    const conflict = await db
      .prepare(`SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
      .bind(candidate)
      .first<{ clerk_user_id?: string }>();
    if (!conflict) {
      chosenHandle = candidate;
      break;
    }
  }

  const displayName =
    sanitizeSafeText(
      [session.clerkUser?.firstName, session.clerkUser?.lastName].filter(Boolean).join(' ') ||
        session.username ||
        emailPrefix ||
        `Fan ${userId.slice(-4)}`,
      60
    ) || 'AniDub Fan';
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT OR IGNORE INTO user_profiles (
        clerk_user_id, handle, display_name, cover_theme, bio,
        language_flair, squad_id, xp, streak_days, favorite_anime_ids, created_at, updated_at
      ) VALUES (?, ?, ?, 'neon', ?, 'Tamil Dub OG', 'tamil-shinobi', 100, 1, '[]', ?, ?)`
    )
    .bind(
      userId,
      chosenHandle,
      displayName,
      'Exploring official Tamil, Hindi, Telugu & Malayalam dubbed anime on AniDub India.',
      nowIso,
      nowIso
    )
    .run();

  return {
    clerk_user_id: userId,
    handle: chosenHandle,
    display_name: displayName,
  };
}

/**
 * Collects all known anime IDs and primary language for a user (from favorite_anime_ids, watchlist, and watch_progress)
 * to compute honest deterministic Anime Taste Match %.
 */
async function collectUserTasteSignals(
  db: D1DatabaseLike,
  userRow: Record<string, any>
): Promise<TasteMatchUserData> {
  const userId = String(userRow.clerk_user_id || '');
  const animeIdSet = new Set<string>(safeParseJsonArray(userRow.favorite_anime_ids));

  // Include anime IDs from custom collections if any
  try {
    const collections = JSON.parse(String(userRow.anime_collections_json || '[]'));
    if (Array.isArray(collections)) {
      for (const col of collections) {
        if (Array.isArray(col?.animeIds)) {
          for (const id of col.animeIds) {
            if (id) animeIdSet.add(String(id));
          }
        }
      }
    }
  } catch {
    // ignore
  }

  if (userRow.watching_now_anime_id) {
    animeIdSet.add(String(userRow.watching_now_anime_id));
  }

  if (userId) {
    try {
      const wlRes = await db
        .prepare(`SELECT anime_id FROM watchlist WHERE user_id = ? LIMIT 30`)
        .bind(userId)
        .all<{ anime_id?: string | number }>();
      for (const r of wlRes?.results || []) {
        if (r.anime_id !== undefined && r.anime_id !== null) {
          animeIdSet.add(String(r.anime_id));
        }
      }
    } catch {
      // watchlist table optional
    }

    try {
      const wpRes = await db
        .prepare(`SELECT anime_id FROM watch_progress WHERE user_id = ? LIMIT 30`)
        .bind(userId)
        .all<{ anime_id?: string | number }>();
      for (const r of wpRes?.results || []) {
        if (r.anime_id !== undefined && r.anime_id !== null) {
          animeIdSet.add(String(r.anime_id));
        }
      }
    } catch {
      // watch_progress table optional
    }
  }

  const animeIds = Array.from(animeIdSet);
  const genreSet = new Set<string>();
  const numericGenreIds = animeIds
    .slice(0, 8)
    .filter((v) => /^\d+$/.test(v))
    .map((v) => Number(v));
  if (numericGenreIds.length > 0) {
    try {
      const ph = numericGenreIds.map(() => '?').join(', ');
      const aRes = await db
        .prepare(`SELECT genres FROM anime WHERE id IN (${ph})`)
        .bind(...numericGenreIds)
        .all<{ genres?: string }>();
      for (const aRow of aRes?.results || []) {
        if (aRow?.genres) {
          for (const g of String(aRow.genres).split(',')) {
            const clean = g.trim().toLowerCase();
            if (clean) genreSet.add(clean);
          }
        }
      }
    } catch {
      // anime table optional
    }
  }

  const flairMatch = String(userRow.language_flair || '').match(
    /(Tamil|Hindi|Telugu|Malayalam|Bengali|Kannada)/i
  );
  const squadId = String(userRow.squad_id || 'tamil-shinobi');
  const primaryLanguage = flairMatch
    ? flairMatch[1]
    : SQUAD_META[squadId]?.language || 'Tamil';

  return {
    animeIds,
    genres: Array.from(genreSet),
    primaryLanguage,
    squadId,
  };
}

/**
 * Hydrates reactions summary and viewer `isSaved` status for a list of post IDs.
 */
export async function fetchPostSocialMetadata(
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

  if (postIds.length === 0) {
    return { reactionsByPostId, savedPostIds };
  }

  db = withLazySchemaRecovery(db, ensureSocialGraphSchema);

  const uniqueIds = Array.from(new Set(postIds.filter(Boolean))).slice(0, 60);
  if (uniqueIds.length === 0) {
    return { reactionsByPostId, savedPostIds };
  }

  const placeholders = uniqueIds.map(() => '?').join(', ');

  try {
    const reactRes = await db
      .prepare(
        `SELECT post_id, user_id, emoji
         FROM community_post_reactions
         WHERE post_id IN (${placeholders})`
      )
      .bind(...uniqueIds)
      .all<{ post_id: string; user_id: string; emoji: string }>();

    for (const r of reactRes?.results || []) {
      const pId = String(r.post_id);
      const emoji = String(r.emoji);
      if (!reactionsByPostId.has(pId)) {
        reactionsByPostId.set(pId, {});
      }
      const postMap = reactionsByPostId.get(pId)!;
      if (!postMap[emoji]) {
        postMap[emoji] = { count: 0, reacted: false };
      }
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

export function createSocialGraphRouteHandler(deps?: SocialGraphDeps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const resolveAdminAuth = deps?.getAdminAuth || defaultGetAdminAuth;

  return async function handleSocialGraphRoutes(ctx: RouteContext): Promise<Response | null> {
    const { request, env, url, path, method, jsonResponse } = ctx;

    const isSocialRoute =
      path.startsWith('/api/social/') ||
      /^\/api\/admin\/profiles\/[^/]+\/verify$/.test(path) ||
      /^\/api\/profiles\/me\/pin-post\/[^/]+$/.test(path) ||
      path === '/api/community/posts/saved' ||
      /^\/api\/community\/posts\/[^/]+\/(react|save)$/.test(path);

    if (!isSocialRoute) {
      return null;
    }

    if (!env.DB) {
      return jsonResponse(
        { error: 'Database binding unavailable' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const db = withLazySchemaRecovery(env.DB, ensureSocialGraphSchema);

    // =========================================================================
    // 1. EXPLICIT FOLLOW & UNFOLLOW (/api/social/follow/:handle)
    // =========================================================================
    const socialFollowMatch = path.match(/^\/api\/social\/follow\/([^/]+)$/);
    if (socialFollowMatch && (method === 'POST' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to manage follows.' },
          401,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const targetHandle = normalizeHandle(decodeURIComponent(socialFollowMatch[1]));
      if (!isValidHandle(targetHandle)) {
        return jsonResponse({ error: 'Invalid profile handle.' }, 400, request);
      }

      await ensureViewerProfile(db, session);

      const targetProfile = await db
        .prepare(`SELECT * FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(targetHandle)
        .first<Record<string, any>>();

      if (!targetProfile) {
        return jsonResponse({ error: `Profile @${targetHandle} not found.` }, 404, request);
      }

      const targetUserId = String(targetProfile.clerk_user_id);
      if (targetUserId === session.userId) {
        return jsonResponse(
          { error: 'You cannot follow your own profile.' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const blockStatus = await isBlockedBetween(db, session.userId, targetUserId);
      if (blockStatus.blocked) {
        return jsonResponse(
          { error: 'Unable to follow this user due to block settings.' },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const nowIso = new Date().toISOString();

      if (method === 'POST') {
        // Check if already following
        const existingFollow = await db
          .prepare(
            `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
          )
          .bind(session.userId, targetUserId)
          .first<{ follower_id?: string }>();

        if (existingFollow) {
          const counts = await fetchFollowCounts(db, targetUserId);
          return jsonResponse(
            {
              ok: true,
              handle: String(targetProfile.handle),
              status: 'following',
              isFollowing: true,
              isRequested: false,
              followersCount: counts.followersCount,
              followingCount: counts.followingCount,
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const isPrivate = Number(targetProfile.is_private || 0) === 1;
        if (isPrivate) {
          await db
            .prepare(
              `INSERT INTO follow_requests (requester_id, target_id, status, created_at)
               VALUES (?, ?, 'PENDING', ?)
               ON CONFLICT(requester_id, target_id) DO UPDATE SET status = 'PENDING', created_at = excluded.created_at`
            )
            .bind(session.userId, targetUserId, nowIso)
            .run()
            .catch(async () => {
              // Fallback for SQLite engines without ON CONFLICT DO UPDATE
              await runAtomicBatch(db, [
                db
                  .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
                  .bind(session.userId, targetUserId),
                db
                  .prepare(
                    `INSERT INTO follow_requests (requester_id, target_id, status, created_at) VALUES (?, ?, 'PENDING', ?)`
                  )
                  .bind(session.userId, targetUserId, nowIso),
              ]);
            });

          const actorProf = await db
            .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
            .bind(session.userId)
            .first<{ handle?: string }>();
          const actorHandle = String(actorProf?.handle || 'fan');
          await createSocialNotification(db, {
            recipientId: targetUserId,
            actorId: session.userId,
            type: 'follow_request',
            entityId: session.userId,
            entityUrl: `/u/${actorHandle}`,
            title: `@${actorHandle} requested to follow you`,
            body: 'Approve or decline in Follow Requests',
            nowIso,
            dedupeByActorAndEntity: true,
          });

          const counts = await fetchFollowCounts(db, targetUserId);
          return jsonResponse(
            {
              ok: true,
              handle: String(targetProfile.handle),
              status: 'requested',
              isFollowing: false,
              isRequested: true,
              followersCount: counts.followersCount,
              followingCount: counts.followingCount,
            },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        // Public profile: atomically insert follow & clear any stale request
        await runAtomicBatch(db, [
          db
            .prepare(
              `INSERT OR IGNORE INTO user_follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(session.userId, targetUserId, nowIso),
          db
            .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
            .bind(session.userId, targetUserId),
        ]);

        const actorProf = await db
          .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
          .bind(session.userId)
          .first<{ handle?: string }>();
        const actorHandle = String(actorProf?.handle || 'fan');
        await createSocialNotification(db, {
          recipientId: targetUserId,
          actorId: session.userId,
          type: 'follow',
          entityId: session.userId,
          entityUrl: `/u/${actorHandle}`,
          title: `@${actorHandle} started following you`,
          nowIso,
          dedupeByActorAndEntity: true,
        });

        const counts = await fetchFollowCounts(db, targetUserId);
        return jsonResponse(
          {
            ok: true,
            handle: String(targetProfile.handle),
            status: 'following',
            isFollowing: true,
            isRequested: false,
            followersCount: counts.followersCount,
            followingCount: counts.followingCount,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        await runAtomicBatch(db, [
          db
            .prepare(`DELETE FROM user_follows WHERE follower_id = ? AND following_id = ?`)
            .bind(session.userId, targetUserId),
          db
            .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
            .bind(session.userId, targetUserId),
        ]);

        const counts = await fetchFollowCounts(db, targetUserId);
        return jsonResponse(
          {
            ok: true,
            handle: String(targetProfile.handle),
            status: 'none',
            isFollowing: false,
            isRequested: false,
            followersCount: counts.followersCount,
            followingCount: counts.followingCount,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 2. REMOVE A FOLLOWER (DELETE /api/social/followers/:handle)
    // =========================================================================
    const removeFollowerMatch = path.match(/^\/api\/social\/followers\/([^/]+)$/);
    if (removeFollowerMatch && method === 'DELETE') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const rawFollower = normalizeHandle(decodeURIComponent(removeFollowerMatch[1]));
      const targetProfile = await db
        .prepare(
          `SELECT clerk_user_id, handle FROM user_profiles
           WHERE LOWER(handle) = LOWER(?) OR clerk_user_id = ?
           LIMIT 1`
        )
        .bind(rawFollower, decodeURIComponent(removeFollowerMatch[1]))
        .first<{ clerk_user_id: string; handle: string }>();

      if (!targetProfile) {
        return jsonResponse({ error: `Follower @${rawFollower} not found.` }, 404, request);
      }

      await runAtomicBatch(db, [
        db
          .prepare(`DELETE FROM user_follows WHERE follower_id = ? AND following_id = ?`)
          .bind(targetProfile.clerk_user_id, session.userId),
        db
          .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
          .bind(targetProfile.clerk_user_id, session.userId),
      ]);

      const counts = await fetchFollowCounts(db, session.userId);
      return jsonResponse(
        {
          ok: true,
          removedHandle: targetProfile.handle,
          followersCount: counts.followersCount,
          followingCount: counts.followingCount,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 3. FOLLOW REQUESTS (GET /api/social/follow-requests, POST accept/decline)
    // =========================================================================
    if (path === '/api/social/follow-requests' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const blockedIds = await getBidirectionalBlockedUserIds(db, session.userId);

      const res = await db
        .prepare(
          `SELECT fr.requester_id, fr.target_id, fr.status, fr.created_at,
                  u.handle, u.display_name, u.avatar_url, u.squad_id,
                  u.language_flair, u.is_verified_creator, u.xp
           FROM follow_requests fr
           JOIN user_profiles u ON fr.requester_id = u.clerk_user_id
           WHERE fr.target_id = ? AND fr.status = 'PENDING'
           ORDER BY fr.created_at DESC
           LIMIT 50`
        )
        .bind(session.userId)
        .all<Record<string, any>>();

      const requests = (res?.results || [])
        .filter((r) => !blockedIds.has(String(r.requester_id)))
        .map((r) => ({
          requesterId: String(r.requester_id),
          handle: String(r.handle),
          displayName: String(r.display_name || r.handle),
          avatar: r.avatar_url || undefined,
          squadId: String(r.squad_id || 'tamil-shinobi'),
          languageFlair: String(r.language_flair || 'Tamil Dub OG'),
          isVerifiedCreator: Number(r.is_verified_creator || 0) === 1,
          status: String(r.status || 'PENDING'),
          createdAt: r.created_at || new Date().toISOString(),
        }));

      return jsonResponse(
        { ok: true, requests, count: requests.length },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const followReqActionMatch = path.match(
      /^\/api\/social\/follow-requests\/([^/]+)\/(accept|decline)$/
    );
    if (followReqActionMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const rawRequester = decodeURIComponent(followReqActionMatch[1]).trim().replace(/^@+/, '');
      const action = followReqActionMatch[2];

      const requesterProfile = await db
        .prepare(
          `SELECT clerk_user_id, handle FROM user_profiles
           WHERE clerk_user_id = ? OR LOWER(handle) = LOWER(?)
           LIMIT 1`
        )
        .bind(rawRequester, rawRequester)
        .first<{ clerk_user_id: string; handle: string }>();

      const requesterId = requesterProfile?.clerk_user_id || rawRequester;

      const reqRow = await db
        .prepare(
          `SELECT requester_id, target_id, status
           FROM follow_requests
           WHERE requester_id = ? AND target_id = ? AND status = 'PENDING'
           LIMIT 1`
        )
        .bind(requesterId, session.userId)
        .first<{ requester_id: string; target_id: string; status: string }>();

      if (!reqRow) {
        return jsonResponse({ error: 'Pending follow request not found.' }, 404, request);
      }

      const nowIso = new Date().toISOString();

      if (action === 'accept') {
        await runAtomicBatch(db, [
          db
            .prepare(
              `UPDATE follow_requests SET status = 'ACCEPTED' WHERE requester_id = ? AND target_id = ?`
            )
            .bind(requesterId, session.userId),
          db
            .prepare(
              `INSERT OR IGNORE INTO user_follows (follower_id, following_id, created_at) VALUES (?, ?, ?)`
            )
            .bind(requesterId, session.userId, nowIso),
        ]);

        const targetProf = await db
          .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
          .bind(session.userId)
          .first<{ handle?: string }>();
        const targetHandle = String(targetProf?.handle || 'fan');
        await createSocialNotification(db, {
          recipientId: requesterId,
          actorId: session.userId,
          type: 'follow_accept',
          entityId: session.userId,
          entityUrl: `/u/${targetHandle}`,
          title: `@${targetHandle} accepted your follow request`,
          nowIso,
          dedupeByActorAndEntity: true,
        });
      } else {
        await db
          .prepare(`DELETE FROM follow_requests WHERE requester_id = ? AND target_id = ?`)
          .bind(requesterId, session.userId)
          .run();
      }

      const counts = await fetchFollowCounts(db, session.userId);
      return jsonResponse(
        {
          ok: true,
          requesterId,
          handle: requesterProfile?.handle || rawRequester,
          action,
          status: action === 'accept' ? 'ACCEPTED' : 'DECLINED',
          followersCount: counts.followersCount,
          followingCount: counts.followingCount,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 4. SEARCHABLE FOLLOWERS / FOLLOWING LISTS
    //    GET /api/social/profiles/:handle/followers?q=&limit=30&offset=0
    //    GET /api/social/profiles/:handle/following?q=&limit=30&offset=0
    // =========================================================================
    const followListMatch = path.match(
      /^\/api\/social\/profiles\/([^/]+)\/(followers|following)$/
    );
    if (followListMatch && method === 'GET') {
      const targetHandle = normalizeHandle(decodeURIComponent(followListMatch[1]));
      const listType = followListMatch[2] as 'followers' | 'following';
      const query = sanitizeSafeText(url.searchParams.get('q') || '', 60).toLowerCase();
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 30) || 30));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0) || 0);

      const targetProfile = await db
        .prepare(`SELECT * FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(targetHandle)
        .first<Record<string, any>>();

      if (!targetProfile) {
        return jsonResponse({ error: `Profile @${targetHandle} not found.` }, 404, request);
      }

      const targetUserId = String(targetProfile.clerk_user_id);
      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const viewerId = viewerSession?.authenticated ? viewerSession.userId : null;

      if (viewerId) {
        const blockStatus = await isBlockedBetween(db, viewerId, targetUserId);
        if (blockStatus.blocked) {
          return jsonResponse(
            { error: 'Unable to view this profile due to block settings.', users: [] },
            403,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      }

      // Enforce Private Account privacy for non-followers
      const isPrivate = Number(targetProfile.is_private || 0) === 1;
      const isOwner = Boolean(viewerId && viewerId === targetUserId);
      let viewerFollowsTarget = false;
      if (viewerId && !isOwner) {
        const fRow = await db
          .prepare(
            `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
          )
          .bind(viewerId, targetUserId)
          .first<{ follower_id?: string }>();
        viewerFollowsTarget = Boolean(fRow);
      }

      if (isPrivate && !isOwner && !viewerFollowsTarget) {
        return jsonResponse(
          {
            error: 'This account is private. Follow this user to see their followers and following lists.',
            isPrivate: true,
            users: [],
          },
          403,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const blockedSet = await getBidirectionalBlockedUserIds(db, viewerId);

      const joinColumn = listType === 'followers' ? 'f.follower_id' : 'f.following_id';
      const whereColumn = listType === 'followers' ? 'f.following_id' : 'f.follower_id';

      let rows: Record<string, any>[] = [];
      if (query) {
        const likePattern = `%${query}%`;
        const res = await db
          .prepare(
            `SELECT u.clerk_user_id, u.handle, u.display_name, u.avatar_url,
                    u.squad_id, u.language_flair, u.is_verified_creator, u.is_private, u.xp,
                    f.created_at as followed_at
             FROM user_follows f
             JOIN user_profiles u ON ${joinColumn} = u.clerk_user_id
             WHERE ${whereColumn} = ?
               AND (LOWER(u.handle) LIKE ? OR LOWER(u.display_name) LIKE ?)
             ORDER BY f.created_at DESC
             LIMIT ? OFFSET ?`
          )
          .bind(targetUserId, likePattern, likePattern, limit, offset)
          .all<Record<string, any>>();
        rows = res?.results || [];
      } else {
        const res = await db
          .prepare(
            `SELECT u.clerk_user_id, u.handle, u.display_name, u.avatar_url,
                    u.squad_id, u.language_flair, u.is_verified_creator, u.is_private, u.xp,
                    f.created_at as followed_at
             FROM user_follows f
             JOIN user_profiles u ON ${joinColumn} = u.clerk_user_id
             WHERE ${whereColumn} = ?
             ORDER BY f.created_at DESC
             LIMIT ? OFFSET ?`
          )
          .bind(targetUserId, limit, offset)
          .all<Record<string, any>>();
        rows = res?.results || [];
      }

      // Preload viewer's relationship with the listed users
      const viewerFollowingSet = new Set<string>();
      const viewerFollowersSet = new Set<string>();
      const viewerRequestedSet = new Set<string>();

      if (viewerId) {
        const [vfRes, vfolRes, vreqRes] = await Promise.all([
          db
            .prepare(`SELECT following_id FROM user_follows WHERE follower_id = ?`)
            .bind(viewerId)
            .all<{ following_id: string }>()
            .catch(() => ({ results: [] })),
          db
            .prepare(`SELECT follower_id FROM user_follows WHERE following_id = ?`)
            .bind(viewerId)
            .all<{ follower_id: string }>()
            .catch(() => ({ results: [] })),
          db
            .prepare(
              `SELECT target_id FROM follow_requests WHERE requester_id = ? AND status = 'PENDING'`
            )
            .bind(viewerId)
            .all<{ target_id: string }>()
            .catch(() => ({ results: [] })),
        ]);
        for (const r of vfRes?.results || []) {
          if (r.following_id) viewerFollowingSet.add(String(r.following_id));
        }
        for (const r of vfolRes?.results || []) {
          if (r.follower_id) viewerFollowersSet.add(String(r.follower_id));
        }
        for (const r of vreqRes?.results || []) {
          if (r.target_id) viewerRequestedSet.add(String(r.target_id));
        }
      }

      const users = rows
        .filter((r) => !blockedSet.has(String(r.clerk_user_id)))
        .map((r) => {
          const uid = String(r.clerk_user_id);
          const { rankTier } = computeRankFromXp(Number(r.xp || 0));
          return {
            clerkUserId: uid,
            handle: String(r.handle),
            displayName: String(r.display_name || r.handle),
            avatar: r.avatar_url || undefined,
            squadId: String(r.squad_id || 'tamil-shinobi'),
            languageFlair: String(r.language_flair || 'Tamil Dub OG'),
            rankTier,
            isVerifiedCreator: Number(r.is_verified_creator || 0) === 1,
            isPrivate: Number(r.is_private || 0) === 1,
            followsViewer: viewerFollowersSet.has(uid),
            viewerFollows: viewerFollowingSet.has(uid),
            isRequested: viewerRequestedSet.has(uid),
            isSelf: Boolean(viewerId && uid === viewerId),
          };
        });

      return jsonResponse(
        {
          ok: true,
          handle: String(targetProfile.handle),
          listType,
          users,
          pagination: { limit, offset, count: users.length },
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 5. PEOPLE DISCOVERY & ANIME TASTE MATCH (GET /api/social/discover)
    // =========================================================================
    if (path === '/api/social/discover' && method === 'GET') {
      const rawQuery = sanitizeSafeText(url.searchParams.get('q') || '', 60)
        .replace(/^@+/, '')
        .toLowerCase();
      const filter = (url.searchParams.get('filter') || 'for_you').toLowerCase().trim();
      const limit = Math.min(40, Math.max(1, Number(url.searchParams.get('limit') || 25) || 25));

      const viewerSession = await resolveAuth(request, env).catch(() => null);
      const viewerId = viewerSession?.authenticated ? viewerSession.userId : null;

      let viewerRow: Record<string, any> | null = null;
      let viewerSignals: TasteMatchUserData = { animeIds: [] };
      const viewerFollowingSet = new Set<string>();
      const viewerFollowersSet = new Set<string>();
      const viewerRequestedSet = new Set<string>();
      const blockedSet = await getBidirectionalBlockedUserIds(db, viewerId);

      if (viewerId) {
        viewerRow = await db
          .prepare(`SELECT * FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
          .bind(viewerId)
          .first<Record<string, any>>();
        if (viewerRow) {
          viewerSignals = await collectUserTasteSignals(db, viewerRow);
        }

        const [vfRes, vfolRes, vreqRes] = await Promise.all([
          db
            .prepare(`SELECT following_id FROM user_follows WHERE follower_id = ?`)
            .bind(viewerId)
            .all<{ following_id: string }>()
            .catch(() => ({ results: [] })),
          db
            .prepare(`SELECT follower_id FROM user_follows WHERE following_id = ?`)
            .bind(viewerId)
            .all<{ follower_id: string }>()
            .catch(() => ({ results: [] })),
          db
            .prepare(
              `SELECT target_id FROM follow_requests WHERE requester_id = ? AND status = 'PENDING'`
            )
            .bind(viewerId)
            .all<{ target_id: string }>()
            .catch(() => ({ results: [] })),
        ]);
        for (const r of vfRes?.results || []) {
          if (r.following_id) viewerFollowingSet.add(String(r.following_id));
        }
        for (const r of vfolRes?.results || []) {
          if (r.follower_id) viewerFollowersSet.add(String(r.follower_id));
        }
        for (const r of vreqRes?.results || []) {
          if (r.target_id) viewerRequestedSet.add(String(r.target_id));
        }
      }

      let candidateRows: Record<string, any>[] = [];
      if (rawQuery) {
        const likePattern = `%${rawQuery}%`;
        const res = await db
          .prepare(
            `SELECT * FROM user_profiles
             WHERE LOWER(handle) LIKE ? OR LOWER(display_name) LIKE ? OR LOWER(COALESCE(bio, '')) LIKE ?
             ORDER BY COALESCE(is_verified_creator, 0) DESC, COALESCE(xp, 0) DESC
             LIMIT 60`
          )
          .bind(likePattern, likePattern, likePattern)
          .all<Record<string, any>>();
        candidateRows = res?.results || [];
      } else {
        const orderClause =
          filter === 'new_members'
            ? `ORDER BY created_at DESC`
            : `ORDER BY COALESCE(is_verified_creator, 0) DESC, COALESCE(xp, 0) DESC, created_at DESC`;
        const res = await db
          .prepare(`SELECT * FROM user_profiles ${orderClause} LIMIT 60`)
          .all<Record<string, any>>();
        candidateRows = res?.results || [];
      }

      // Filter out self and blocked users
      const filteredRows = candidateRows.filter((r) => {
        const uid = String(r.clerk_user_id || '');
        if (!uid) return false;
        if (viewerId && uid === viewerId) return false;
        if (blockedSet.has(uid)) return false;
        return true;
      });

      const enrichedUsers: Array<Record<string, any>> = [];
      for (const row of filteredRows) {
        const uid = String(row.clerk_user_id);
        const [counts, candidateSignals] = await Promise.all([
          fetchFollowCounts(db, uid),
          collectUserTasteSignals(db, row),
        ]);

        // Compute mutual followers count if viewer is signed in
        let mutualCount = 0;
        const mutualHandles: string[] = [];
        if (viewerId && viewerFollowingSet.size > 0) {
          try {
            const mRes = await db
              .prepare(
                `SELECT u.handle
                 FROM user_follows f1
                 JOIN user_follows f2 ON f1.following_id = f2.follower_id
                 JOIN user_profiles u ON u.clerk_user_id = f1.following_id
                 WHERE f1.follower_id = ? AND f2.following_id = ?
                 LIMIT 5`
              )
              .bind(viewerId, uid)
              .all<{ handle: string }>();
            const mRows = mRes?.results || [];
            mutualCount = mRows.length;
            for (const mr of mRows.slice(0, 2)) {
              if (mr.handle) mutualHandles.push(String(mr.handle));
            }
          } catch {
            // ignore
          }
        }

        const tasteMatchPct = viewerId
          ? computeTasteMatchPercentage(
              { ...viewerSignals, mutualFollowsCount: mutualCount },
              { ...candidateSignals, mutualFollowsCount: mutualCount }
            )
          : null;

        const squadId = String(row.squad_id || 'tamil-shinobi');
        const squadMeta = SQUAD_META[squadId] || SQUAD_META['tamil-shinobi'];
        const { rankTier } = computeRankFromXp(Number(row.xp || 0));

        enrichedUsers.push({
          clerkUserId: uid,
          handle: String(row.handle),
          displayName: String(row.display_name || row.handle),
          avatar: row.avatar_url || undefined,
          bio: String(row.bio || ''),
          squadId,
          squadName: squadMeta.name,
          languageFlair: String(row.language_flair || squadMeta.flair),
          primaryLanguage: candidateSignals.primaryLanguage || squadMeta.language,
          rankTier,
          xp: Number(row.xp || 0),
          isVerifiedCreator: Number(row.is_verified_creator || 0) === 1,
          isPrivate: Number(row.is_private || 0) === 1,
          followersCount: counts.followersCount,
          followingCount: counts.followingCount,
          followsViewer: viewerFollowersSet.has(uid),
          viewerFollows: viewerFollowingSet.has(uid),
          isRequested: viewerRequestedSet.has(uid),
          mutualFollowersCount: mutualCount,
          mutualFollowerHandles: mutualHandles,
          tasteMatchPct,
          createdAt: row.created_at || null,
        });
      }

      // Apply filter & sorting
      let resultUsers = enrichedUsers;
      if (filter === 'same_language' && viewerSignals.primaryLanguage) {
        resultUsers = enrichedUsers.filter(
          (u) =>
            String(u.primaryLanguage || '').toLowerCase() ===
              String(viewerSignals.primaryLanguage || '').toLowerCase() ||
            u.squadId === viewerRow?.squad_id
        );
      } else if (filter === 'similar_taste') {
        resultUsers = [...enrichedUsers].sort((a, b) => {
          const aScore = a.tasteMatchPct ?? -1;
          const bScore = b.tasteMatchPct ?? -1;
          if (bScore !== aScore) return bScore - aScore;
          return (b.followersCount || 0) - (a.followersCount || 0);
        });
      } else if (filter === 'new_members') {
        resultUsers = [...enrichedUsers].sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        );
      } else {
        // for_you: prioritize non-followed users with high taste match, mutuals, or verified status
        resultUsers = [...enrichedUsers].sort((a, b) => {
          const aScore =
            (a.viewerFollows ? 0 : 25) +
            (a.tasteMatchPct || 0) * 0.5 +
            (a.mutualFollowersCount || 0) * 10 +
            (a.isVerifiedCreator ? 15 : 0);
          const bScore =
            (b.viewerFollows ? 0 : 25) +
            (b.tasteMatchPct || 0) * 0.5 +
            (b.mutualFollowersCount || 0) * 10 +
            (b.isVerifiedCreator ? 15 : 0);
          return bScore - aScore;
        });
      }

      return jsonResponse(
        {
          ok: true,
          filter,
          query: rawQuery,
          users: resultUsers.slice(0, limit),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 6. MUTE / UNMUTE USER (POST & DELETE /api/social/mute/:handle)
    // =========================================================================
    const muteMatch = path.match(/^\/api\/social\/mute\/([^/]+)$/);
    if (muteMatch && (method === 'POST' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const rawTarget = decodeURIComponent(muteMatch[1]).trim().replace(/^@+/, '');
      const targetProfile = await db
        .prepare(
          `SELECT clerk_user_id, handle FROM user_profiles
           WHERE LOWER(handle) = LOWER(?) OR clerk_user_id = ?
           LIMIT 1`
        )
        .bind(rawTarget, rawTarget)
        .first<{ clerk_user_id: string; handle: string }>();

      if (!targetProfile) {
        return jsonResponse({ error: `Profile @${rawTarget} not found.` }, 404, request);
      }

      if (targetProfile.clerk_user_id === session.userId) {
        return jsonResponse({ error: 'You cannot mute your own profile.' }, 400, request);
      }

      if (method === 'POST') {
        const nowIso = new Date().toISOString();
        await db
          .prepare(
            `INSERT OR IGNORE INTO user_mutes (muter_id, muted_user_id, created_at) VALUES (?, ?, ?)`
          )
          .bind(session.userId, targetProfile.clerk_user_id, nowIso)
          .run();

        return jsonResponse(
          {
            ok: true,
            handle: targetProfile.handle,
            mutedUserId: targetProfile.clerk_user_id,
            isMuted: true,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        await db
          .prepare(`DELETE FROM user_mutes WHERE muter_id = ? AND muted_user_id = ?`)
          .bind(session.userId, targetProfile.clerk_user_id)
          .run();

        return jsonResponse(
          {
            ok: true,
            handle: targetProfile.handle,
            mutedUserId: targetProfile.clerk_user_id,
            isMuted: false,
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 7. ADMIN CREATOR VERIFICATION (PATCH /api/admin/profiles/:handle/verify)
    // =========================================================================
    const adminVerifyMatch = path.match(/^\/api\/admin\/profiles\/([^/]+)\/verify$/);
    if (adminVerifyMatch && method === 'PATCH') {
      const adminSession = await resolveAdminAuth(request, env);
      if (!adminSession.authenticated || !adminSession.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }
      if (!adminSession.isAdmin) {
        return jsonResponse(
          { error: 'Forbidden: Only verified Clerk Admins can grant or revoke creator verification.' },
          403,
          request
        );
      }

      const targetHandle = normalizeHandle(decodeURIComponent(adminVerifyMatch[1]));
      const targetProfile = await db
        .prepare(`SELECT clerk_user_id, handle, is_verified_creator FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
        .bind(targetHandle)
        .first<{ clerk_user_id: string; handle: string; is_verified_creator?: number }>();

      if (!targetProfile) {
        return jsonResponse({ error: `Profile @${targetHandle} not found.` }, 404, request);
      }

      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        // Optional body; if omitted, toggles current state
      }

      const currentVal = Number(targetProfile.is_verified_creator || 0) === 1;
      const nextVerified =
        body.is_verified_creator !== undefined || body.isVerifiedCreator !== undefined
          ? Boolean(body.is_verified_creator ?? body.isVerifiedCreator)
          : !currentVal;

      const nowIso = new Date().toISOString();
      await db
        .prepare(
          `UPDATE user_profiles SET is_verified_creator = ?, updated_at = ? WHERE clerk_user_id = ?`
        )
        .bind(nextVerified ? 1 : 0, nowIso, targetProfile.clerk_user_id)
        .run();

      return jsonResponse(
        {
          ok: true,
          handle: targetProfile.handle,
          isVerifiedCreator: nextVerified,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 8. PIN / UNPIN OWN PROFILE POSTS (PATCH /api/profiles/me/pin-post/:postId)
    // =========================================================================
    const pinPostMatch = path.match(/^\/api\/profiles\/me\/pin-post\/([^/]+)$/);
    if (pinPostMatch && method === 'PATCH') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const postId = decodeURIComponent(pinPostMatch[1]).trim();
      const postRow = await db
        .prepare(`SELECT id, author_id FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ id: string; author_id: string }>();

      if (!postRow) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }
      if (postRow.author_id !== session.userId) {
        return jsonResponse(
          { error: 'Forbidden: You can only pin your own posts.' },
          403,
          request
        );
      }

      await ensureViewerProfile(db, session);
      const profileRow = await db
        .prepare(`SELECT pinned_post_ids FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
        .bind(session.userId)
        .first<{ pinned_post_ids?: string }>();

      const currentPinned = safeParseJsonArray(profileRow?.pinned_post_ids).slice(0, 3);
      let isPinned = false;
      let nextPinned: string[];

      if (currentPinned.includes(postId)) {
        nextPinned = currentPinned.filter((id) => id !== postId);
        isPinned = false;
      } else {
        if (currentPinned.length >= 3) {
          return jsonResponse(
            { error: 'You can pin at most 3 posts to your profile. Unpin an existing post first.' },
            400,
            request
          );
        }
        nextPinned = [postId, ...currentPinned];
        isPinned = true;
      }

      const nowIso = new Date().toISOString();
      await db
        .prepare(`UPDATE user_profiles SET pinned_post_ids = ?, updated_at = ? WHERE clerk_user_id = ?`)
        .bind(JSON.stringify(nextPinned), nowIso, session.userId)
        .run();

      return jsonResponse(
        {
          ok: true,
          postId,
          isPinned,
          pinnedPostIds: nextPinned,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 9. PERSISTENT POST EMOJI REACTIONS (POST /api/community/posts/:id/react)
    // =========================================================================
    const postReactMatch = path.match(/^\/api\/community\/posts\/([^/]+)\/react$/);
    if (postReactMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to react to posts.' },
          401,
          request
        );
      }

      const postId = decodeURIComponent(postReactMatch[1]).trim();
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const emoji = String(body.emoji || '').trim();
      if (!ALLOWED_POST_REACTION_SET.has(emoji)) {
        return jsonResponse(
          { error: `Invalid emoji reaction. Allowed: ${ALLOWED_POST_REACTIONS.join(' ')}` },
          400,
          request
        );
      }

      const postRow = await db
        .prepare(`SELECT id, author_id FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ id: string; author_id: string }>();

      if (!postRow) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }

      const blockStatus = await isBlockedBetween(db, session.userId, postRow.author_id);
      if (blockStatus.blocked) {
        return jsonResponse({ error: 'Cannot react to this post due to block settings.' }, 403, request);
      }

      const existing = await db
        .prepare(
          `SELECT post_id FROM community_post_reactions
           WHERE post_id = ? AND user_id = ? AND emoji = ?
           LIMIT 1`
        )
        .bind(postId, session.userId, emoji)
        .first<{ post_id?: string }>();

      const nowIso = new Date().toISOString();
      let reacted = false;

      if (existing) {
        await db
          .prepare(
            `DELETE FROM community_post_reactions WHERE post_id = ? AND user_id = ? AND emoji = ?`
          )
          .bind(postId, session.userId, emoji)
          .run();
        reacted = false;
      } else {
        await db
          .prepare(
            `INSERT OR IGNORE INTO community_post_reactions (post_id, user_id, emoji, created_at)
             VALUES (?, ?, ?, ?)`
          )
          .bind(postId, session.userId, emoji, nowIso)
          .run();
        reacted = true;

        if (postRow.author_id && postRow.author_id !== session.userId) {
          const actorProf = await db
            .prepare(`SELECT handle FROM user_profiles WHERE clerk_user_id = ? LIMIT 1`)
            .bind(session.userId)
            .first<{ handle?: string }>();
          const actorHandle = String(actorProf?.handle || 'fan');
          await createSocialNotification(db, {
            recipientId: String(postRow.author_id),
            actorId: session.userId,
            type: 'post_like',
            entityId: postId,
            entityUrl: `/community?post=${encodeURIComponent(postId)}`,
            title: `@${actorHandle} reacted ${emoji} to your post`,
            nowIso,
            dedupeByActorAndEntity: true,
          });
        }
      }

      const { reactionsByPostId } = await fetchPostSocialMetadata(db, [postId], session.userId);
      const reactions = reactionsByPostId.get(postId) || {};

      return jsonResponse(
        {
          ok: true,
          postId,
          emoji,
          reacted,
          reactions,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 10. SAVED POSTS / BOOKMARKS
    //     POST & DELETE /api/community/posts/:id/save
    //     GET /api/community/posts/saved
    // =========================================================================
    const savePostMatch = path.match(/^\/api\/community\/posts\/([^/]+)\/save$/);
    if (savePostMatch && (method === 'POST' || method === 'DELETE')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to save posts.' },
          401,
          request
        );
      }

      const postId = decodeURIComponent(savePostMatch[1]).trim();
      if (postId === 'saved') {
        return null;
      }

      const postRow = await db
        .prepare(`SELECT id, author_id FROM community_posts WHERE id = ? LIMIT 1`)
        .bind(postId)
        .first<{ id: string; author_id: string }>();

      if (!postRow) {
        return jsonResponse({ error: 'Post not found.' }, 404, request);
      }

      if (method === 'POST') {
        const nowIso = new Date().toISOString();
        await db
          .prepare(
            `INSERT OR IGNORE INTO saved_posts (user_id, post_id, created_at) VALUES (?, ?, ?)`
          )
          .bind(session.userId, postId, nowIso)
          .run();

        return jsonResponse(
          { ok: true, postId, isSaved: true },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (method === 'DELETE') {
        await db
          .prepare(`DELETE FROM saved_posts WHERE user_id = ? AND post_id = ?`)
          .bind(session.userId, postId)
          .run();

        return jsonResponse(
          { ok: true, postId, isSaved: false },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    if (path === '/api/community/posts/saved' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to view your saved posts.' },
          401,
          request
        );
      }

      const blockedSet = await getBidirectionalBlockedUserIds(db, session.userId);

      const res = await db
        .prepare(
          `SELECT p.*,
                  s.created_at as saved_at,
                  u.handle as author_handle,
                  u.display_name as author_display_name,
                  u.avatar_url as author_avatar_url,
                  u.squad_id as author_squad_id,
                  u.language_flair as author_language_flair,
                  u.xp as author_xp,
                  u.is_verified_creator as author_is_verified_creator
           FROM saved_posts s
           JOIN community_posts p ON s.post_id = p.id
           LEFT JOIN user_profiles u ON p.author_id = u.clerk_user_id
           WHERE s.user_id = ?
           ORDER BY s.created_at DESC
           LIMIT 50`
        )
        .bind(session.userId)
        .all<Record<string, any>>();

      const rows = (res?.results || []).filter(
        (r) => !blockedSet.has(String(r.author_id || ''))
      );

      // Batch-hydrate anime info using native numeric PRIMARY KEY (zero N+1 / CAST scans)
      const hydrateAnimeIds = Array.from(
        new Set(
          rows
            .map((r) => (r.anime_id ? String(r.anime_id).trim() : ''))
            .filter((v) => /^\d+$/.test(v))
            .map((v) => Number(v))
        )
      );
      if (hydrateAnimeIds.length > 0) {
        try {
          const ph = hydrateAnimeIds.map(() => '?').join(', ');
          const aRes = await db
            .prepare(
              `SELECT id, title, slug, releaseYear, languages, streamPlatform FROM anime WHERE id IN (${ph})`
            )
            .bind(...hydrateAnimeIds)
            .all<Record<string, any>>();
          const aById = new Map<string, Record<string, any>>();
          for (const aRow of aRes?.results || []) {
            aById.set(String(aRow.id), aRow);
          }
          for (const row of rows) {
            const aRow = row.anime_id ? aById.get(String(row.anime_id).trim()) : undefined;
            if (aRow) {
              row.anime_title = aRow.title;
              row.anime_slug = aRow.slug;
              row.anime_year = aRow.releaseYear;
              row.anime_languages = aRow.languages;
              row.anime_platform = aRow.streamPlatform;
            }
          }
        } catch {
          // ignore
        }
      }

      const upvotedPostIds = new Set<string>();
      const votesRes = await db
        .prepare(`SELECT post_id FROM community_post_votes WHERE user_id = ?`)
        .bind(session.userId)
        .all<{ post_id?: string }>()
        .catch(() => ({ results: [] }));
      for (const v of votesRes?.results || []) {
        if (v.post_id) upvotedPostIds.add(String(v.post_id));
      }

      const postIds = rows.map((r) => String(r.id));
      const { reactionsByPostId } = await fetchPostSocialMetadata(db, postIds, session.userId);

      const posts = rows.map((r) => {
        const xp = Number(r.author_xp || 0);
        const { rankTier } = computeRankFromXp(xp);
        const squadId = String(r.author_squad_id || 'tamil-shinobi');
        const squadMeta = SQUAD_META[squadId] || SQUAD_META['tamil-shinobi'];
        const postType = String(r.post_type || 'hot_take');
        const pId = String(r.id);

        return {
          id: pId,
          authorId: String(r.author_id),
          authorHandle: String(r.author_handle || 'anidub_fan'),
          authorName: String(r.author_display_name || 'AniDub Fan'),
          authorAvatar: r.author_avatar_url || undefined,
          authorRank: rankTier,
          authorSquad: squadMeta.name,
          authorFlair: String(r.author_language_flair || squadMeta.flair),
          authorIsVerified: Number(r.author_is_verified_creator || 0) === 1,
          postType,
          category:
            postType === 'dub_intel'
              ? 'Dub Intel'
              : postType === 'tier_list'
                ? 'Tier Lists'
                : postType === 'recommend_me'
                  ? 'Recommend Me'
                  : 'Hot Takes',
          title: String(r.title || ''),
          content: String(r.content || ''),
          animeId: r.anime_id ? String(r.anime_id) : null,
          attachedAnime: r.anime_title
            ? {
                id: r.anime_id,
                title: String(r.anime_title),
                year: Number(r.anime_year || 2024),
                language: String(r.anime_languages || 'Tamil • Hindi'),
                platform: String(r.anime_platform || 'Crunchyroll'),
                slug: r.anime_slug ? String(r.anime_slug) : undefined,
              }
            : undefined,
          intelStatus:
            postType === 'dub_intel'
              ? r.intel_status === 'OFFICIAL_VERIFIED'
                ? 'OFFICIAL VERIFIED'
                : r.intel_status === 'LIKELY'
                  ? 'LIKELY'
                  : 'RUMOR'
              : undefined,
          isSpoiler: Number(r.is_spoiler || 0) === 1,
          upvotesCount: Number(r.upvotes_count || 0),
          commentsCount: Number(r.comments_count || 0),
          hasUpvoted: upvotedPostIds.has(pId),
          isSaved: true,
          savedAt: r.saved_at || r.created_at,
          reactions: reactionsByPostId.get(pId) || {},
          createdAt: r.created_at || new Date().toISOString(),
        };
      });

      return jsonResponse(
        { ok: true, posts, count: posts.length },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    return null;
  };
}

export const handleSocialGraphRoutes = createSocialGraphRouteHandler();
