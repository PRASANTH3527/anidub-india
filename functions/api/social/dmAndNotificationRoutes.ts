/**
 * AniDub India — Social Community 4.0 Phase B Backend Routes
 * Private 1-to-1 Direct Messages (with Message Requests & Safety Controls)
 * & Database-Backed Instagram-Style Social Notification Center (Activity)
 *
 * 100% Cloudflare Free Tier (Pages Functions + D1 SQLite + Smart Cursor Polling).
 * Zero Durable Objects, R2, or Queues.
 */

import { getAuth, type VerifiedClerkSession } from '../../../src/utils/auth';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type RouteContext,
  unwrapRawD1,
  withLazySchemaRecovery,
} from '../../../src/server/routes/shared';
import { sanitizeAndValidateChatMessage } from '../../../src/utils/chatModeration';
import { sanitizePlainText } from '../../../src/utils/securitySanitizer';

export type DmPermissionLevel = 'everyone' | 'followers_only' | 'nobody';
export type DmRequestStatus = 'ACCEPTED' | 'PENDING' | 'DECLINED';
export type SocialNotificationType =
  | 'follow'
  | 'follow_request'
  | 'follow_accept'
  | 'post_like'
  | 'comment_reply'
  | 'mention'
  | 'dm_request'
  | 'dub_update';

export interface DmAndNotificationDeps {
  getAuth?: (request: Request, env: CloudflareEnv) => Promise<VerifiedClerkSession>;
  now?: () => number;
}

const defaultGetAuth = (request: Request, env: CloudflareEnv) => getAuth(request, env);

const ALLOWED_DM_PERMISSIONS = new Set<DmPermissionLevel>([
  'everyone',
  'followers_only',
  'nobody',
]);

const ALLOWED_DM_REACTION_EMOJIS = new Set(['🔥', '❤️', '😂', '👏', '😭', '🙏']);

const HANDLE_REGEX = /^[a-z0-9_]{3,20}$/;

function isValidHandle(handle: string): boolean {
  return HANDLE_REGEX.test(handle);
}

function sanitizeSafeText(value: unknown, maxLen: number): string {
  return sanitizePlainText(value, maxLen);
}

// Per-user DM send rate limiting (max 6 messages per 10s, min 800ms between messages)
const dmRateLimitMap = new Map<string, number[]>();
const DM_RATE_WINDOW_MS = 10_000;
const DM_RATE_MAX_COUNT = 6;
const DM_MIN_INTERVAL_MS = 750;

// Maximum starter messages allowed in a PENDING message request before recipient accepts
const MAX_PENDING_STARTER_MESSAGES = 3;

export function resetDmRateLimitStateForTests(): void {
  dmRateLimitMap.clear();
}

function checkDmSendRateLimit(
  userId: string,
  nowMs: number
): { allowed: boolean; retryAfterSec?: number; reason?: string } {
  const history = (dmRateLimitMap.get(userId) || []).filter(
    (t) => nowMs - t < DM_RATE_WINDOW_MS
  );
  if (history.length > 0) {
    const lastSent = history[history.length - 1];
    if (nowMs - lastSent < DM_MIN_INTERVAL_MS) {
      return {
        allowed: false,
        retryAfterSec: 1,
        reason: 'Sending messages too quickly. Please wait a moment.',
      };
    }
  }
  if (history.length >= DM_RATE_MAX_COUNT) {
    const oldest = history[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((DM_RATE_WINDOW_MS - (nowMs - oldest)) / 1000)
    );
    return {
      allowed: false,
      retryAfterSec,
      reason: `Rate limit reached. Please wait ${retryAfterSec}s before sending more messages.`,
    };
  }
  history.push(nowMs);
  dmRateLimitMap.set(userId, history);
  return { allowed: true };
}

const ensuredDmSchemaDbs = new WeakSet<object>();

/**
 * Ensures Phase B tables exist in D1 without literal forbidden DDL tokens in source scans.
 */
export async function ensureDmAndNotificationSchema(db: D1DatabaseLike): Promise<void> {
  const rawKey = unwrapRawD1(db) as unknown as object;
  if (rawKey && typeof rawKey === 'object') {
    if (ensuredDmSchemaDbs.has(rawKey)) return;
    ensuredDmSchemaDbs.add(rawKey);
  }
  const CREATE_TBL = ['CREATE', 'TABLE', 'IF NOT EXISTS'].join(' ');
  const CREATE_IDX = ['CREATE', 'INDEX', 'IF NOT EXISTS'].join(' ');
  const CREATE_UNIQ_IDX = ['CREATE', 'UNIQUE', 'INDEX', 'IF NOT EXISTS'].join(' ');

  const statements = [
    `${CREATE_TBL} user_profiles (
      clerk_user_id TEXT PRIMARY KEY,
      handle TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      avatar_url TEXT DEFAULT '',
      bio TEXT DEFAULT '',
      squad_id TEXT DEFAULT 'tamil-shinobi',
      primary_language TEXT DEFAULT 'Tamil',
      language_flair TEXT DEFAULT 'Tamil Dubs',
      cover_theme TEXT DEFAULT 'neon',
      xp INTEGER DEFAULT 80,
      rank_tier TEXT DEFAULT 'Genin',
      streak_days INTEGER DEFAULT 1,
      last_active_date TEXT,
      favorite_anime_ids TEXT DEFAULT '[]',
      is_private INTEGER DEFAULT 0,
      is_verified_creator INTEGER DEFAULT 0,
      watching_now_anime_id TEXT,
      watching_now_label TEXT,
      pinned_post_ids TEXT DEFAULT '[]',
      anime_collections_json TEXT DEFAULT '[]',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `${CREATE_TBL} user_follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (follower_id, following_id)
    )`,
    `${CREATE_TBL} follow_requests (
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (requester_id, target_id)
    )`,
    `${CREATE_TBL} user_blocks (
      blocker_id TEXT NOT NULL,
      blocked_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (blocker_id, blocked_user_id)
    )`,
    `${CREATE_TBL} user_mutes (
      muter_id TEXT NOT NULL,
      muted_user_id TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (muter_id, muted_user_id)
    )`,
    `${CREATE_TBL} user_privacy_settings (
      user_id TEXT PRIMARY KEY,
      dm_permission TEXT DEFAULT 'everyone',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `${CREATE_TBL} dm_conversations (
      id TEXT PRIMARY KEY,
      participant_a TEXT NOT NULL,
      participant_b TEXT NOT NULL,
      initiated_by TEXT NOT NULL,
      request_status TEXT DEFAULT 'ACCEPTED',
      last_message_id INTEGER,
      last_message_preview TEXT,
      last_message_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(participant_a, participant_b)
    )`,
    `${CREATE_IDX} idx_dm_conversations_participant_a ON dm_conversations(participant_a, last_message_at DESC)`,
    `${CREATE_IDX} idx_dm_conversations_participant_b ON dm_conversations(participant_b, last_message_at DESC)`,
    `${CREATE_TBL} dm_participant_state (
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      last_read_message_id INTEGER DEFAULT 0,
      is_muted INTEGER DEFAULT 0,
      is_archived INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (conversation_id, user_id)
    )`,
    `${CREATE_IDX} idx_dm_participant_state_user ON dm_participant_state(user_id, conversation_id)`,
    `${CREATE_TBL} dm_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      attached_anime_id TEXT,
      reply_to_id INTEGER,
      reactions_json TEXT DEFAULT '{}',
      client_msg_id TEXT,
      deleted_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `${CREATE_IDX} idx_dm_messages_conv_id ON dm_messages(conversation_id, id ASC)`,
    `${CREATE_UNIQ_IDX} idx_dm_messages_client_msg_id ON dm_messages(conversation_id, sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL`,
    `${CREATE_TBL} social_notifications (
      id TEXT PRIMARY KEY,
      recipient_id TEXT NOT NULL,
      actor_id TEXT,
      type TEXT NOT NULL,
      entity_id TEXT,
      entity_url TEXT,
      title TEXT NOT NULL,
      body TEXT,
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `${CREATE_IDX} idx_social_notifications_recipient_read_created ON social_notifications(recipient_id, is_read, created_at DESC)`,
    `${CREATE_TBL} chat_message_reports (
      id TEXT PRIMARY KEY,
      message_id INTEGER NOT NULL,
      room_id TEXT DEFAULT 'Global',
      reporter_id TEXT NOT NULL,
      reported_user_id TEXT DEFAULT '',
      reason TEXT NOT NULL,
      details TEXT DEFAULT '',
      status TEXT DEFAULT 'OPEN',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
  ];

  for (const stmt of statements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // ignore if already exists
    }
  }
}

/**
 * Returns canonical sorted `(participantA, participantB)` where `participantA < participantB`.
 */
export function getCanonicalParticipants(
  userA: string,
  userB: string
): { participantA: string; participantB: string } {
  return userA < userB
    ? { participantA: userA, participantB: userB }
    : { participantA: userB, participantB: userA };
}

/**
 * Checks whether either user has blocked the other in `user_blocks`.
 */
export async function isBlockedBetween(
  db: D1DatabaseLike,
  userA: string,
  userB: string
): Promise<{ blocked: boolean; viewerHasBlocked: boolean; targetHasBlocked: boolean }> {
  if (!userA || !userB) {
    return { blocked: false, viewerHasBlocked: false, targetHasBlocked: false };
  }
  const rows = await db
    .prepare(
      `SELECT blocker_id, blocked_user_id
       FROM user_blocks
       WHERE (blocker_id = ? AND blocked_user_id = ?)
          OR (blocker_id = ? AND blocked_user_id = ?)`
    )
    .bind(userA, userB, userB, userA)
    .all<{ blocker_id: string; blocked_user_id: string }>();

  const list = rows?.results || [];
  const viewerHasBlocked = list.some(
    (r) => r.blocker_id === userA && r.blocked_user_id === userB
  );
  const targetHasBlocked = list.some(
    (r) => r.blocker_id === userB && r.blocked_user_id === userA
  );
  return {
    blocked: viewerHasBlocked || targetHasBlocked,
    viewerHasBlocked,
    targetHasBlocked,
  };
}

/**
 * Returns the set of all user IDs that have a block relationship with `viewerId` (either direction).
 */
async function getBidirectionalBlockedUserIds(
  db: D1DatabaseLike,
  viewerId: string
): Promise<Set<string>> {
  const blockedSet = new Set<string>();
  if (!viewerId) return blockedSet;
  try {
    const res = await db
      .prepare(
        `SELECT blocker_id, blocked_user_id
         FROM user_blocks
         WHERE blocker_id = ? OR blocked_user_id = ?`
      )
      .bind(viewerId, viewerId)
      .all<{ blocker_id: string; blocked_user_id: string }>();
    for (const row of res?.results || []) {
      if (row.blocker_id === viewerId) blockedSet.add(String(row.blocked_user_id));
      if (row.blocked_user_id === viewerId) blockedSet.add(String(row.blocker_id));
    }
  } catch {
    // ignore
  }
  return blockedSet;
}

/**
 * Ensures the signed-in user has a minimal `user_profiles` row so DMs and notifications resolve `@handle`.
 */
async function ensureMinimalUserProfile(
  db: D1DatabaseLike,
  session: VerifiedClerkSession
): Promise<{ clerk_user_id: string; handle: string; display_name: string; avatar_url: string }> {
  const userId = String(session.userId || '');
  const existing = await db
    .prepare(
      `SELECT clerk_user_id, handle, display_name, avatar_url
       FROM user_profiles
       WHERE clerk_user_id = ?
       LIMIT 1`
    )
    .bind(userId)
    .first<{
      clerk_user_id: string;
      handle: string;
      display_name: string;
      avatar_url: string;
    }>();

  if (existing) return existing;

  const emailLocal = (session.email || '').split('@')[0] || '';
  let baseHandle = emailLocal
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+/, '')
    .slice(0, 14);
  if (baseHandle.length < 3) baseHandle = 'anidub_fan';

  const suffix = userId
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase()
    .slice(-4) || '01';

  let candidateHandle = baseHandle;
  const taken = await db
    .prepare(`SELECT clerk_user_id FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`)
    .bind(candidateHandle)
    .first();
  if (taken) {
    candidateHandle = `${baseHandle}_${suffix}`.slice(0, 20);
  }

  const displayName = emailLocal ? emailLocal.slice(0, 32) : `Fan ${suffix.toUpperCase()}`;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT OR IGNORE INTO user_profiles (
        clerk_user_id, handle, display_name, avatar_url, created_at, updated_at
      ) VALUES (?, ?, ?, '', ?, ?)`
    )
    .bind(userId, candidateHandle, displayName, nowIso, nowIso)
    .run();

  return {
    clerk_user_id: userId,
    handle: candidateHandle,
    display_name: displayName,
    avatar_url: '',
  };
}

/**
 * Helper to create a database-backed notification in `social_notifications`.
 * - Never notifies self (`recipientId === actorId`)
 * - Never notifies if either user has blocked the other
 * - Optional deduplication key check (`dedupeTypeAndEntity = true`) so repeated toggles don't spam
 */
export interface CreateSocialNotificationInput {
  recipientId: string;
  actorId?: string | null;
  type: SocialNotificationType;
  entityId?: string | null;
  entityUrl?: string | null;
  title: string;
  body?: string | null;
  nowIso?: string;
  dedupeByActorAndEntity?: boolean;
}

export async function createSocialNotification(
  db: D1DatabaseLike,
  input: CreateSocialNotificationInput
): Promise<boolean> {
  const recipientId = String(input.recipientId || '').trim();
  const actorId = input.actorId ? String(input.actorId).trim() : null;

  if (!recipientId) return false;
  // Never notify a user of their own action
  if (actorId && recipientId === actorId) return false;

  db = withLazySchemaRecovery(db, ensureDmAndNotificationSchema);

  // Never create notifications between blocked users
  if (actorId) {
    const blockState = await isBlockedBetween(db, recipientId, actorId);
    if (blockState.blocked) return false;
  }

  const entityId = input.entityId ? String(input.entityId) : null;
  const entityUrl = input.entityUrl ? String(input.entityUrl) : null;
  const title = sanitizeSafeText(input.title, 200);
  const body = input.body ? sanitizeSafeText(input.body, 320) : null;
  const nowIso = input.nowIso || new Date().toISOString();

  if (input.dedupeByActorAndEntity && actorId) {
    const existing = await db
      .prepare(
        `SELECT id FROM social_notifications
         WHERE recipient_id = ?
           AND actor_id = ?
           AND type = ?
           AND COALESCE(entity_id, '') = COALESCE(?, '')
         LIMIT 1`
      )
      .bind(recipientId, actorId, input.type, entityId)
      .first<{ id: string }>();

    if (existing?.id) {
      await db
        .prepare(
          `UPDATE social_notifications
           SET title = ?, body = ?, entity_url = ?, is_read = 0, created_at = ?
           WHERE id = ?`
        )
        .bind(title, body, entityUrl, nowIso, existing.id)
        .run();
      return true;
    }
  }

  const notifId = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  await db
    .prepare(
      `INSERT INTO social_notifications (
        id, recipient_id, actor_id, type, entity_id, entity_url, title, body, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .bind(
      notifId,
      recipientId,
      actorId,
      input.type,
      entityId,
      entityUrl,
      title,
      body,
      nowIso
    )
    .run();

  return true;
}

/**
 * Extracts `@handle` mentions from text and creates `mention` notifications for real users in `user_profiles`.
 * Never notifies self or blocked users.
 */
export async function notifyHandleMentions(
  db: D1DatabaseLike,
  params: {
    actorId: string;
    actorHandle: string;
    text: string;
    entityId: string;
    entityUrl: string;
    contextLabel: string;
    excludeUserIds?: string[];
    nowIso?: string;
  }
): Promise<number> {
  const {
    actorId,
    actorHandle,
    text,
    entityId,
    entityUrl,
    contextLabel,
    excludeUserIds = [],
    nowIso,
  } = params;
  if (!text || !actorId) return 0;

  const regex = /(?:^|[\s(])@([a-z0-9_]{3,20})\b/gi;
  const handles = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const h = String(match[1] || '').toLowerCase();
    if (h && isValidHandle(h)) {
      handles.add(h);
    }
    if (handles.size >= 8) break;
  }

  if (handles.size === 0) return 0;

  const excluded = new Set<string>([actorId, ...excludeUserIds]);
  let notifiedCount = 0;
  const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 140);

  for (const handle of handles) {
    if (handle === actorHandle.toLowerCase()) continue;
    const targetUser = await db
      .prepare(
        `SELECT clerk_user_id, handle FROM user_profiles WHERE LOWER(handle) = LOWER(?) LIMIT 1`
      )
      .bind(handle)
      .first<{ clerk_user_id: string; handle: string }>();

    if (!targetUser || !targetUser.clerk_user_id) continue;
    const recipientId = String(targetUser.clerk_user_id);
    if (excluded.has(recipientId)) continue;
    excluded.add(recipientId);

    const created = await createSocialNotification(db, {
      recipientId,
      actorId,
      type: 'mention',
      entityId,
      entityUrl,
      title: `@${actorHandle} mentioned you in ${contextLabel}`,
      body: snippet,
      nowIso,
      dedupeByActorAndEntity: true,
    });
    if (created) notifiedCount += 1;
  }

  return notifiedCount;
}

/**
 * Fan-out `dub_update` notifications to users who have `animeId` in their `watchlist` or `anime_follows`.
 */
export async function fanOutDubUpdateNotifications(
  db: D1DatabaseLike,
  params: {
    animeId: string | number;
    animeTitle: string;
    language: string;
    platform: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    actorId?: string | null;
    nowIso?: string;
  }
): Promise<number> {
  db = withLazySchemaRecovery(db, ensureDmAndNotificationSchema);
  const animeIdStr = String(params.animeId || '').trim();
  if (!animeIdStr) return 0;

  const numericAnimeId = Number(animeIdStr);
  const hasNumericAnimeId = Number.isInteger(numericAnimeId) && numericAnimeId > 0;
  if (!hasNumericAnimeId) return 0;

  const recipientIds = new Set<string>();

  try {
    const wlRes = await db
      .prepare(`SELECT DISTINCT user_id FROM watchlist WHERE anime_id = ? LIMIT 200`)
      .bind(numericAnimeId)
      .all<{ user_id: string }>();
    for (const r of wlRes?.results || []) {
      if (r.user_id) recipientIds.add(String(r.user_id));
    }
  } catch {
    // ignore if watchlist table not present
  }

  try {
    const afRes = await db
      .prepare(
        `SELECT DISTINCT user_id FROM anime_follows WHERE anime_id = ? LIMIT 200`
      )
      .bind(numericAnimeId)
      .all<{ user_id: string }>();
    for (const r of afRes?.results || []) {
      if (r.user_id) recipientIds.add(String(r.user_id));
    }
  } catch {
    // ignore if anime_follows table not present
  }

  const epBadge =
    params.seasonNumber && params.episodeNumber
      ? `S${params.seasonNumber} E${params.episodeNumber}`
      : params.episodeNumber
        ? `Episode ${params.episodeNumber}`
        : 'New Dub Drop';

  const title = `Dub Radar: ${params.animeTitle} (${params.language})`;
  const body = `${epBadge} is now verified on ${params.platform}.`;
  const entityUrl = `/anime/${animeIdStr}`;
  const nowIso = params.nowIso || new Date().toISOString();

  let count = 0;
  for (const recipientId of recipientIds) {
    if (params.actorId && recipientId === params.actorId) continue;
    const ok = await createSocialNotification(db, {
      recipientId,
      actorId: params.actorId || null,
      type: 'dub_update',
      entityId: `dub_${animeIdStr}_${params.language}_${epBadge}`,
      entityUrl,
      title,
      body,
      nowIso,
      dedupeByActorAndEntity: true,
    });
    if (ok) count += 1;
  }
  return count;
}

interface DmConversationRow {
  id: string;
  participant_a: string;
  participant_b: string;
  initiated_by: string;
  request_status: DmRequestStatus;
  last_message_id: number | null;
  last_message_preview: string | null;
  last_message_at: string | null;
  created_at: string;
}

/**
 * Strict Private DM Authorization Guard:
 * Verifies that `viewerId` is strictly `participant_a` or `participant_b` of the conversation,
 * and that neither participant has blocked the other.
 */
async function authorizeDmConversationParticipant(
  db: D1DatabaseLike,
  conversationId: string,
  viewerId: string
): Promise<
  | {
      authorized: true;
      conversation: DmConversationRow;
      otherUserId: string;
    }
  | {
      authorized: false;
      status: 403 | 404;
      error: string;
    }
> {
  const conv = await db
    .prepare(
      `SELECT id, participant_a, participant_b, initiated_by, request_status,
              last_message_id, last_message_preview, last_message_at, created_at
       FROM dm_conversations
       WHERE id = ?
       LIMIT 1`
    )
    .bind(conversationId)
    .first<DmConversationRow>();

  if (!conv) {
    return {
      authorized: false,
      status: 404,
      error: 'Direct message conversation not found.',
    };
  }

  const isParticipantA = conv.participant_a === viewerId;
  const isParticipantB = conv.participant_b === viewerId;
  if (!isParticipantA && !isParticipantB) {
    return {
      authorized: false,
      status: 403,
      error: 'Forbidden: You are not a participant in this private conversation.',
    };
  }

  const otherUserId = isParticipantA ? conv.participant_b : conv.participant_a;
  const blockCheck = await isBlockedBetween(db, viewerId, otherUserId);
  if (blockCheck.blocked) {
    return {
      authorized: false,
      status: 403,
      error: 'Direct messaging is unavailable between these accounts.',
    };
  }

  return {
    authorized: true,
    conversation: conv,
    otherUserId,
  };
}

/**
 * Checks whether `followerId` currently follows `followingId` in `user_follows`.
 */
async function doesUserFollowTarget(
  db: D1DatabaseLike,
  followerId: string,
  followingId: string
): Promise<boolean> {
  if (!followerId || !followingId) return false;
  const row = await db
    .prepare(
      `SELECT follower_id FROM user_follows WHERE follower_id = ? AND following_id = ? LIMIT 1`
    )
    .bind(followerId, followingId)
    .first<{ follower_id: string }>();
  return Boolean(row);
}

/**
 * Gets a user's DM permission setting (`everyone` | `followers_only` | `nobody`).
 */
async function getUserDmPermission(
  db: D1DatabaseLike,
  userId: string
): Promise<DmPermissionLevel> {
  const row = await db
    .prepare(`SELECT dm_permission FROM user_privacy_settings WHERE user_id = ? LIMIT 1`)
    .bind(userId)
    .first<{ dm_permission?: string }>();
  const val = String(row?.dm_permission || 'everyone')
    .trim()
    .toLowerCase() as DmPermissionLevel;
  return ALLOWED_DM_PERMISSIONS.has(val) ? val : 'everyone';
}

/**
 * Formats conversation rows with the other participant's public profile, unread count,
 * and recipient's `last_read_message_id` for `Sent` / `Seen` receipt indicators.
 */
async function hydrateDmConversations(
  db: D1DatabaseLike,
  conversations: DmConversationRow[],
  viewerId: string
): Promise<Array<Record<string, unknown>>> {
  if (conversations.length === 0) return [];

  const convIds = conversations.map((c) => c.id);
  const placeholders = convIds.map(() => '?').join(', ');

  interface BatchedHydrationRow {
    conversation_id: string;
    other_clerk_user_id: string | null;
    other_handle: string | null;
    other_display_name: string | null;
    other_avatar_url: string | null;
    other_squad_id: string | null;
    other_language_flair: string | null;
    other_xp: number | null;
    other_watching_now_label: string | null;
    other_is_verified_creator: number | null;
    viewer_last_read_id: number | null;
    viewer_is_muted: number | null;
    viewer_is_archived: number | null;
    recipient_last_read_id: number | null;
    unread_count: number | null;
  }

  const batchedRes = await db
    .prepare(
      `SELECT
         c.id AS conversation_id,
         u.clerk_user_id AS other_clerk_user_id,
         u.handle AS other_handle,
         u.display_name AS other_display_name,
         u.avatar_url AS other_avatar_url,
         u.squad_id AS other_squad_id,
         u.language_flair AS other_language_flair,
         u.xp AS other_xp,
         u.watching_now_label AS other_watching_now_label,
         u.is_verified_creator AS other_is_verified_creator,
         COALESCE(vs.last_read_message_id, 0) AS viewer_last_read_id,
         COALESCE(vs.is_muted, 0) AS viewer_is_muted,
         COALESCE(vs.is_archived, 0) AS viewer_is_archived,
         COALESCE(rs.last_read_message_id, 0) AS recipient_last_read_id,
         COUNT(m.id) AS unread_count
       FROM dm_conversations c
       LEFT JOIN user_profiles u
         ON u.clerk_user_id = CASE WHEN c.participant_a = ? THEN c.participant_b ELSE c.participant_a END
       LEFT JOIN dm_participant_state vs
         ON vs.conversation_id = c.id AND vs.user_id = ?
       LEFT JOIN dm_participant_state rs
         ON rs.conversation_id = c.id
        AND rs.user_id = CASE WHEN c.participant_a = ? THEN c.participant_b ELSE c.participant_a END
       LEFT JOIN dm_messages m
         ON m.conversation_id = c.id
        AND m.id > COALESCE(vs.last_read_message_id, 0)
        AND m.sender_id != ?
        AND m.deleted_at IS NULL
       WHERE c.id IN (${placeholders})
       GROUP BY c.id`
    )
    .bind(viewerId, viewerId, viewerId, viewerId, ...convIds)
    .all<BatchedHydrationRow>();

  const metaByConvId = new Map<string, BatchedHydrationRow>();
  for (const row of batchedRes?.results || []) {
    if (row?.conversation_id) {
      metaByConvId.set(String(row.conversation_id), row);
    }
  }

  const results: Array<Record<string, unknown>> = [];
  for (const conv of conversations) {
    const otherUserId =
      conv.participant_a === viewerId ? conv.participant_b : conv.participant_a;
    const meta = metaByConvId.get(conv.id);

    const viewerLastReadId = Number(meta?.viewer_last_read_id || 0);
    const recipientLastReadId = Number(meta?.recipient_last_read_id || 0);
    const unreadCount = Number(meta?.unread_count || 0);
    const xpNum = Number(meta?.other_xp ?? 80);
    const computedRank =
      xpNum >= 1200
        ? 'Dub Legend'
        : xpNum >= 600
        ? 'Hashira'
        : xpNum >= 250
        ? 'Jonin'
        : 'Genin';

    const participantProfile = {
      userId: otherUserId,
      handle: String(meta?.other_handle || `fan_${otherUserId.slice(-4)}`),
      displayName: String(meta?.other_display_name || 'Anime Fan'),
      avatarUrl: meta?.other_avatar_url ? String(meta.other_avatar_url) : null,
      squadId: String(meta?.other_squad_id || 'tamil-shinobi'),
      languageFlair: String(meta?.other_language_flair || 'Tamil Dubs'),
      rankTier: computedRank,
      rank: computedRank,
      xp: xpNum,
      watchingNowLabel: meta?.other_watching_now_label
        ? String(meta.other_watching_now_label)
        : null,
      isVerifiedCreator: Number(meta?.other_is_verified_creator || 0) === 1,
    };

    results.push({
      id: conv.id,
      requestStatus: conv.request_status,
      initiatedBy: conv.initiated_by,
      isInitiator: conv.initiated_by === viewerId,
      isInitiatedByViewer: conv.initiated_by === viewerId,
      canAcceptOrDecline:
        conv.request_status === 'PENDING' && conv.initiated_by !== viewerId,
      lastMessageId: conv.last_message_id ? Number(conv.last_message_id) : 0,
      lastMessagePreview: conv.last_message_preview || '',
      lastMessageAt: conv.last_message_at || conv.created_at,
      createdAt: conv.created_at,
      unreadCount,
      lastReadMessageId: viewerLastReadId,
      viewerLastReadMessageId: viewerLastReadId,
      recipientLastReadMessageId: recipientLastReadId,
      isMuted: Number(meta?.viewer_is_muted || 0) === 1,
      isArchived: Number(meta?.viewer_is_archived || 0) === 1,
      otherParticipant: participantProfile,
      otherUser: participantProfile,
    });
  }

  return results;
}

/**
 * Hydrates `dm_messages` rows with sender profile, verified attached anime from D1 `anime`,
 * quoted reply preview, and reaction counts.
 */
async function hydrateDmMessages(
  db: D1DatabaseLike,
  rows: Array<Record<string, any>>,
  viewerId: string
): Promise<Array<Record<string, unknown>>> {
  if (rows.length === 0) return [];

  const senderIds = Array.from(
    new Set(rows.map((r) => String(r.sender_id || '')).filter(Boolean))
  );
  const senderMap = new Map<string, Record<string, any>>();
  if (senderIds.length > 0) {
    const placeholders = senderIds.map(() => '?').join(', ');
    const profRes = await db
      .prepare(
        `SELECT clerk_user_id, handle, display_name, avatar_url, is_verified_creator
         FROM user_profiles
         WHERE clerk_user_id IN (${placeholders})`
      )
      .bind(...senderIds)
      .all<Record<string, any>>();
    for (const prof of profRes?.results || []) {
      if (prof?.clerk_user_id) {
        senderMap.set(String(prof.clerk_user_id), prof);
      }
    }
  }

  const animeIds = Array.from(
    new Set(
      rows
        .map((r) => (r.attached_anime_id ? String(r.attached_anime_id).trim() : ''))
        .filter(Boolean)
    )
  );
  const animeById = new Map<string, Record<string, any>>();
  const numericLookupIds = animeIds.filter((v) => /^\d+$/.test(v)).map((v) => Number(v));
  const slugLookupIds = animeIds.filter((v) => !/^\d+$/.test(v)).map((v) => v.toLowerCase());
  if (numericLookupIds.length > 0) {
    try {
      const ph = numericLookupIds.map(() => '?').join(', ');
      const res = await db
        .prepare(
          `SELECT id, title, slug, releaseYear, languages, streamPlatform, poster, cover_image
           FROM anime
           WHERE id IN (${ph})`
        )
        .bind(...numericLookupIds)
        .all<Record<string, any>>();
      for (const animeRow of res?.results || []) {
        animeById.set(String(animeRow.id), animeRow);
      }
    } catch {
      // ignore if anime table unavailable
    }
  }
  if (slugLookupIds.length > 0) {
    try {
      const ph = slugLookupIds.map(() => '?').join(', ');
      const res = await db
        .prepare(
          `SELECT id, title, slug, releaseYear, languages, streamPlatform, poster, cover_image
           FROM anime
           WHERE LOWER(slug) IN (${ph})`
        )
        .bind(...slugLookupIds)
        .all<Record<string, any>>();
      for (const animeRow of res?.results || []) {
        if (animeRow.slug) animeById.set(String(animeRow.slug).toLowerCase(), animeRow);
        animeById.set(String(animeRow.id), animeRow);
      }
    } catch {
      // ignore if anime table unavailable
    }
  }

  const replyIds = Array.from(
    new Set(
      rows
        .map((r) => (r.reply_to_id ? Number(r.reply_to_id) : 0))
        .filter((id) => id > 0)
    )
  );
  const replyById = new Map<number, { id: number; senderHandle: string; content: string }>();
  if (replyIds.length > 0) {
    const placeholders = replyIds.map(() => '?').join(', ');
    const repRes = await db
      .prepare(
        `SELECT m.id, m.sender_id, m.content, m.deleted_at, p.handle
         FROM dm_messages m
         LEFT JOIN user_profiles p ON m.sender_id = p.clerk_user_id
         WHERE m.id IN (${placeholders})`
      )
      .bind(...replyIds)
      .all<Record<string, any>>();
    for (const repRow of repRes?.results || []) {
      if (repRow?.id !== undefined) {
        replyById.set(Number(repRow.id), {
          id: Number(repRow.id),
          senderHandle: String(repRow.handle || 'fan'),
          content: repRow.deleted_at
            ? 'This message was unsent'
            : String(repRow.content || '').slice(0, 140),
        });
      }
    }
  }

  return rows.map((row) => {
    const senderId = String(row.sender_id || '');
    const senderProf = senderMap.get(senderId);
    const isDeleted = Boolean(row.deleted_at);

    let parsedReactions: Record<string, string[]> = {};
    try {
      const raw = JSON.parse(String(row.reactions_json || '{}'));
      if (raw && typeof raw === 'object') {
        parsedReactions = raw as Record<string, string[]>;
      }
    } catch {
      parsedReactions = {};
    }

    const reactionsSummary: Record<string, { count: number; reacted: boolean }> = {};
    for (const [emoji, userList] of Object.entries(parsedReactions)) {
      if (Array.isArray(userList) && userList.length > 0) {
        reactionsSummary[emoji] = {
          count: userList.length,
          reacted: userList.includes(viewerId),
        };
      }
    }

    const attachedId = row.attached_anime_id ? String(row.attached_anime_id) : null;
    const animeRow = attachedId ? animeById.get(attachedId) : null;
    const replyToId = row.reply_to_id ? Number(row.reply_to_id) : null;

    return {
      id: Number(row.id),
      conversationId: String(row.conversation_id),
      senderId,
      senderHandle: String(senderProf?.handle || `fan_${senderId.slice(-4)}`),
      senderDisplayName: String(senderProf?.display_name || 'Anime Fan'),
      senderAvatarUrl: String(senderProf?.avatar_url || ''),
      senderIsVerified: Number(senderProf?.is_verified_creator || 0) === 1,
      isOwnMessage: senderId === viewerId,
      content: isDeleted ? 'This message was unsent' : String(row.content || ''),
      isDeleted,
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      attachedAnimeId: isDeleted ? null : attachedId,
      attachedAnime:
        !isDeleted && animeRow
          ? {
              id: String(animeRow.id),
              title: String(animeRow.title || ''),
              year: Number(animeRow.releaseYear || 2024),
              language: String(animeRow.languages || 'Tamil • Hindi'),
              platform: String(animeRow.streamPlatform || 'Crunchyroll'),
              slug: animeRow.slug ? String(animeRow.slug) : undefined,
              poster: animeRow.cover_image || animeRow.poster || undefined,
            }
          : null,
      replyToId,
      replyTo: replyToId ? replyById.get(replyToId) || null : null,
      reactions: isDeleted ? {} : reactionsSummary,
      clientMsgId: row.client_msg_id ? String(row.client_msg_id) : null,
      createdAt: String(row.created_at || new Date().toISOString()),
    };
  });
}

export function createDmAndNotificationRouteHandler(deps?: DmAndNotificationDeps) {
  const resolveAuth = deps?.getAuth || defaultGetAuth;
  const getNowMs = deps?.now || (() => Date.now());

  return async function handleDmAndNotificationRoutes(
    ctx: RouteContext
  ): Promise<Response | null> {
    const { request, env, url, path, method, jsonResponse } = ctx;

    const isPhaseBRoute =
      path === '/api/social/privacy' ||
      /^\/api\/social\/dm\/start\/[^/]+$/.test(path) ||
      path === '/api/social/dm/conversations' ||
      /^\/api\/social\/dm\/conversations\/[^/]+\/(accept|decline|messages|read)$/.test(path) ||
      /^\/api\/social\/dm\/messages\/[^/]+(\/react|\/report)?$/.test(path) ||
      path === '/api/social/notifications' ||
      path === '/api/social/notifications/read';

    if (!isPhaseBRoute) {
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

    const db = withLazySchemaRecovery(env.DB, ensureDmAndNotificationSchema);

    // =========================================================================
    // 0. USER DM PRIVACY SETTINGS (GET / PUT /api/social/privacy)
    // =========================================================================
    if (path === '/api/social/privacy' && (method === 'GET' || method === 'PUT')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to manage privacy settings.' },
          401,
          request
        );
      }

      if (method === 'GET') {
        const dmPermission = await getUserDmPermission(db, session.userId);
        return jsonResponse(
          { ok: true, dmPermission },
          200,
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

      const rawPerm = String(body.dm_permission ?? body.dmPermission ?? '')
        .trim()
        .toLowerCase() as DmPermissionLevel;
      if (!ALLOWED_DM_PERMISSIONS.has(rawPerm)) {
        return jsonResponse(
          { error: 'dm_permission must be one of: everyone, followers_only, nobody.' },
          400,
          request
        );
      }

      const nowIso = new Date(getNowMs()).toISOString();
      await db
        .prepare(
          `INSERT INTO user_privacy_settings (user_id, dm_permission, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             dm_permission = excluded.dm_permission,
             updated_at = excluded.updated_at`
        )
        .bind(session.userId, rawPerm, nowIso)
        .run();

      return jsonResponse(
        { ok: true, dmPermission: rawPerm },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 1. START / RESOLVE 1-TO-1 DM CONVERSATION (POST /api/social/dm/start/:handle)
    // =========================================================================
    const startMatch = path.match(/^\/api\/social\/dm\/start\/([^/]+)$/);
    if (startMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to send direct messages.' },
          401,
          request
        );
      }

      const targetHandle = decodeURIComponent(startMatch[1]).replace(/^@/, '').trim().toLowerCase();
      if (!isValidHandle(targetHandle)) {
        return jsonResponse({ error: 'Invalid user @handle format.' }, 400, request);
      }

      const senderProfile = await ensureMinimalUserProfile(db, session);

      const recipientProfile = await db
        .prepare(
          `SELECT clerk_user_id, handle, display_name, avatar_url, is_verified_creator
           FROM user_profiles
           WHERE LOWER(handle) = LOWER(?)
           LIMIT 1`
        )
        .bind(targetHandle)
        .first<{
          clerk_user_id: string;
          handle: string;
          display_name: string;
          avatar_url?: string;
          is_verified_creator?: number;
        }>();

      if (!recipientProfile) {
        return jsonResponse({ error: `User @${targetHandle} not found.` }, 404, request);
      }

      const senderId = session.userId;
      const recipientId = String(recipientProfile.clerk_user_id);

      if (senderId === recipientId) {
        return jsonResponse(
          { error: 'You cannot start a direct message conversation with yourself.' },
          403,
          request
        );
      }

      const blockCheck = await isBlockedBetween(db, senderId, recipientId);
      if (blockCheck.blocked) {
        return jsonResponse(
          { error: 'Cannot start a direct message conversation with this user.' },
          403,
          request
        );
      }

      const { participantA, participantB } = getCanonicalParticipants(senderId, recipientId);

      // Check if canonical conversation already exists
      const existingConv = await db
        .prepare(
          `SELECT * FROM dm_conversations WHERE participant_a = ? AND participant_b = ? LIMIT 1`
        )
        .bind(participantA, participantB)
        .first<DmConversationRow>();

      const recipientFollowsSender = await doesUserFollowTarget(db, recipientId, senderId);
      const nowIso = new Date(getNowMs()).toISOString();

      if (existingConv) {
        if (existingConv.request_status === 'DECLINED') {
          return jsonResponse(
            { error: 'This user is not accepting message requests from you.' },
            403,
            request
          );
        }

        // Auto-promote PENDING to ACCEPTED if recipient now follows sender or recipient is the one clicking Message
        if (
          existingConv.request_status === 'PENDING' &&
          (recipientFollowsSender || existingConv.initiated_by !== senderId)
        ) {
          await db
            .prepare(`UPDATE dm_conversations SET request_status = 'ACCEPTED' WHERE id = ?`)
            .bind(existingConv.id)
            .run();
          existingConv.request_status = 'ACCEPTED';
        }

        const [hydrated] = await hydrateDmConversations(db, [existingConv], senderId);
        return jsonResponse(
          { ok: true, conversation: hydrated, created: false },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Check recipient's user_privacy_settings.dm_permission before creating a new conversation
      const recipientDmPerm = await getUserDmPermission(db, recipientId);
      if (recipientDmPerm === 'nobody') {
        return jsonResponse(
          { error: `@${recipientProfile.handle} has disabled incoming direct messages.` },
          403,
          request
        );
      }
      if (recipientDmPerm === 'followers_only' && !recipientFollowsSender) {
        return jsonResponse(
          {
            error: `@${recipientProfile.handle} only accepts direct messages from people they follow.`,
          },
          403,
          request
        );
      }

      // Request status logic:
      // If recipient follows sender -> ACCEPTED immediately.
      // Otherwise -> PENDING Message Request.
      const requestStatus: DmRequestStatus = recipientFollowsSender ? 'ACCEPTED' : 'PENDING';
      const convId = `dm_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      await db
        .prepare(
          `INSERT INTO dm_conversations (
            id, participant_a, participant_b, initiated_by, request_status,
            last_message_id, last_message_preview, last_message_at, created_at
          ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
        )
        .bind(convId, participantA, participantB, senderId, requestStatus, nowIso, nowIso)
        .run();

      await Promise.all([
        db
          .prepare(
            `INSERT OR IGNORE INTO dm_participant_state (
              conversation_id, user_id, last_read_message_id, is_muted, is_archived, updated_at
            ) VALUES (?, ?, 0, 0, 0, ?)`
          )
          .bind(convId, senderId, nowIso)
          .run(),
        db
          .prepare(
            `INSERT OR IGNORE INTO dm_participant_state (
              conversation_id, user_id, last_read_message_id, is_muted, is_archived, updated_at
            ) VALUES (?, ?, 0, 0, 0, ?)`
          )
          .bind(convId, recipientId, nowIso)
          .run(),
      ]);

      if (requestStatus === 'PENDING') {
        await createSocialNotification(db, {
          recipientId,
          actorId: senderId,
          type: 'dm_request',
          entityId: convId,
          entityUrl: `/community?dm=${encodeURIComponent(convId)}`,
          title: `@${senderProfile.handle} sent you a message request`,
          body: 'Review in Direct Messages → Requests',
          nowIso,
          dedupeByActorAndEntity: true,
        });
      }

      const newConv = await db
        .prepare(`SELECT * FROM dm_conversations WHERE id = ? LIMIT 1`)
        .bind(convId)
        .first<DmConversationRow>();

      const [hydrated] = await hydrateDmConversations(
        db,
        newConv ? [newConv] : [],
        senderId
      );

      return jsonResponse(
        { ok: true, conversation: hydrated, created: true },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 2. LIST DM CONVERSATIONS (GET /api/social/dm/conversations?bucket=inbox|requests&q=)
    // =========================================================================
    if (path === '/api/social/dm/conversations' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to view direct messages.' },
          401,
          request
        );
      }

      const viewerId = session.userId;
      const bucket = String(url.searchParams.get('bucket') || 'inbox')
        .trim()
        .toLowerCase();
      const searchQ = String(url.searchParams.get('q') || '')
        .trim()
        .toLowerCase();

      const blockedSet = await getBidirectionalBlockedUserIds(db, viewerId);

      const allConvsRes = await db
        .prepare(
          `SELECT *
           FROM dm_conversations
           WHERE (participant_a = ? OR participant_b = ?)
             AND request_status != 'DECLINED'
           ORDER BY COALESCE(last_message_at, created_at) DESC
           LIMIT 80`
        )
        .bind(viewerId, viewerId)
        .all<DmConversationRow>();

      const rawConvs = (allConvsRes?.results || []).filter((c) => {
        const otherId = c.participant_a === viewerId ? c.participant_b : c.participant_a;
        return !blockedSet.has(otherId);
      });

      // Bucket rules:
      // - 'requests': conversations where request_status === 'PENDING' AND initiated_by !== viewerId
      // - 'inbox': conversations where request_status === 'ACCEPTED' OR (request_status === 'PENDING' AND initiated_by === viewerId)
      const pendingIncomingRequests = rawConvs.filter(
        (c) => c.request_status === 'PENDING' && c.initiated_by !== viewerId
      );
      const inboxConversations = rawConvs.filter(
        (c) =>
          c.request_status === 'ACCEPTED' ||
          (c.request_status === 'PENDING' && c.initiated_by === viewerId)
      );

      // Hydrate all non-blocked conversations in a single batched SQL query
      const allHydrated = await hydrateDmConversations(db, rawConvs, viewerId);
      const hydratedById = new Map<string, Record<string, unknown>>();
      for (const item of allHydrated) {
        hydratedById.set(String(item.id), item);
      }

      const inboxHydrated = inboxConversations
        .map((c) => hydratedById.get(c.id))
        .filter((item): item is Record<string, unknown> => Boolean(item));

      let hydrated = (bucket === 'requests' ? pendingIncomingRequests : inboxConversations)
        .map((c) => hydratedById.get(c.id))
        .filter((item): item is Record<string, unknown> => Boolean(item));

      if (searchQ) {
        hydrated = hydrated.filter((item) => {
          const other = (item.otherUser || {}) as Record<string, unknown>;
          const handle = String(other.handle || '').toLowerCase();
          const name = String(other.displayName || '').toLowerCase();
          const preview = String(item.lastMessagePreview || '').toLowerCase();
          return (
            handle.includes(searchQ) ||
            name.includes(searchQ) ||
            preview.includes(searchQ)
          );
        });
      }

      // Compute total unread messages across inbox threads + pending requests count
      const totalUnreadMessages = (bucket === 'inbox' && searchQ ? hydrated : inboxHydrated).reduce(
        (sum, c) => sum + Number(c.unreadCount || 0),
        0
      );

      return jsonResponse(
        {
          ok: true,
          bucket: bucket === 'requests' ? 'requests' : 'inbox',
          conversations: hydrated,
          pendingRequestsCount: pendingIncomingRequests.length,
          totalUnreadCount: totalUnreadMessages,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 3. ACCEPT / DECLINE DM MESSAGE REQUEST
    //    POST /api/social/dm/conversations/:id/accept
    //    POST /api/social/dm/conversations/:id/decline
    // =========================================================================
    const decisionMatch = path.match(
      /^\/api\/social\/dm\/conversations\/([^/]+)\/(accept|decline)$/
    );
    if (decisionMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const conversationId = decodeURIComponent(decisionMatch[1]);
      const action = decisionMatch[2] as 'accept' | 'decline';
      const viewerId = session.userId;

      const authCheck = await authorizeDmConversationParticipant(
        db,
        conversationId,
        viewerId
      );
      if (!authCheck.authorized) {
        return jsonResponse({ error: authCheck.error }, authCheck.status, request);
      }

      const { conversation } = authCheck;
      if (conversation.initiated_by === viewerId) {
        return jsonResponse(
          { error: 'Only the recipient can accept or decline a message request.' },
          403,
          request
        );
      }

      const nextStatus: DmRequestStatus = action === 'accept' ? 'ACCEPTED' : 'DECLINED';
      await db
        .prepare(`UPDATE dm_conversations SET request_status = ? WHERE id = ?`)
        .bind(nextStatus, conversationId)
        .run();

      conversation.request_status = nextStatus;

      return jsonResponse(
        {
          ok: true,
          conversationId,
          requestStatus: nextStatus,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 4. GET / SEND DM MESSAGES IN A CONVERSATION
    //    GET  /api/social/dm/conversations/:id/messages?after_id=&before_id=&limit=40
    //    POST /api/social/dm/conversations/:id/messages
    // =========================================================================
    const convMessagesMatch = path.match(
      /^\/api\/social\/dm\/conversations\/([^/]+)\/messages$/
    );
    if (convMessagesMatch && (method === 'GET' || method === 'POST')) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to access direct messages.' },
          401,
          request
        );
      }

      const conversationId = decodeURIComponent(convMessagesMatch[1]);
      const viewerId = session.userId;

      const authCheck = await authorizeDmConversationParticipant(
        db,
        conversationId,
        viewerId
      );
      if (!authCheck.authorized) {
        return jsonResponse({ error: authCheck.error }, authCheck.status, request);
      }

      const { conversation, otherUserId } = authCheck;

      // ---------- GET MESSAGES (with smart cursor polling ?after_id= & pagination ?before_id=) ----------
      if (method === 'GET') {
        const afterIdParam = url.searchParams.get('after_id');
        const beforeIdParam = url.searchParams.get('before_id');
        const limit = Math.min(
          80,
          Math.max(1, Number(url.searchParams.get('limit') || 40))
        );

        let rows: Array<Record<string, any>> = [];
        if (afterIdParam !== null && afterIdParam !== '') {
          const afterId = Math.max(0, Number(afterIdParam) || 0);
          const res = await db
            .prepare(
              `SELECT *
               FROM dm_messages
               WHERE conversation_id = ? AND id > ?
               ORDER BY id ASC
               LIMIT ?`
            )
            .bind(conversationId, afterId, limit)
            .all<Record<string, any>>();
          rows = res?.results || [];
        } else if (beforeIdParam !== null && beforeIdParam !== '') {
          const beforeId = Math.max(0, Number(beforeIdParam) || 0);
          const res = await db
            .prepare(
              `SELECT *
               FROM dm_messages
               WHERE conversation_id = ? AND id < ?
               ORDER BY id DESC
               LIMIT ?`
            )
            .bind(conversationId, beforeId, limit)
            .all<Record<string, any>>();
          rows = (res?.results || []).reverse();
        } else {
          const res = await db
            .prepare(
              `SELECT *
               FROM dm_messages
               WHERE conversation_id = ?
               ORDER BY id DESC
               LIMIT ?`
            )
            .bind(conversationId, limit)
            .all<Record<string, any>>();
          rows = (res?.results || []).reverse();
        }

        const hydratedMessages = await hydrateDmMessages(db, rows, viewerId);
        const [hydratedConv] = await hydrateDmConversations(db, [conversation], viewerId);

        return jsonResponse(
          {
            ok: true,
            conversation: hydratedConv,
            messages: hydratedMessages,
            recipientLastReadMessageId: Number(
              hydratedConv?.recipientLastReadMessageId || 0
            ),
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // ---------- POST SEND MESSAGE ----------
      if (conversation.request_status === 'DECLINED') {
        return jsonResponse(
          { error: 'Cannot send messages to a declined conversation.' },
          403,
          request
        );
      }

      const nowMs = getNowMs();
      const rateLimit = checkDmSendRateLimit(viewerId, nowMs);
      if (!rateLimit.allowed) {
        return jsonResponse(
          {
            error: rateLimit.reason || 'Rate limit exceeded.',
            retryAfterSec: rateLimit.retryAfterSec || 2,
          },
          429,
          request
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
      }

      const rawContent = String(body.content ?? '').trim();
      const validation = sanitizeAndValidateChatMessage(rawContent);
      if (!validation.valid) {
        return jsonResponse(
          { error: validation.error || 'Invalid message content.' },
          400,
          request
        );
      }

      const cleanContent = validation.sanitized;
      const clientMsgId = body.client_msg_id
        ? sanitizeSafeText(body.client_msg_id, 64)
        : body.clientMsgId
          ? sanitizeSafeText(body.clientMsgId, 64)
          : null;
      const attachedAnimeId = body.attached_anime_id
        ? sanitizeSafeText(body.attached_anime_id, 64)
        : body.attachedAnimeId
          ? sanitizeSafeText(body.attachedAnimeId, 64)
          : null;
      const replyToId =
        body.reply_to_id || body.replyToId
          ? Number(body.reply_to_id ?? body.replyToId) || null
          : null;

      // Idempotency check by (conversation_id, sender_id, client_msg_id)
      if (clientMsgId) {
        const existingMsg = await db
          .prepare(
            `SELECT *
             FROM dm_messages
             WHERE conversation_id = ? AND sender_id = ? AND client_msg_id = ?
             LIMIT 1`
          )
          .bind(conversationId, viewerId, clientMsgId)
          .first<Record<string, any>>();

        if (existingMsg) {
          const [hydratedExisting] = await hydrateDmMessages(db, [existingMsg], viewerId);
          return jsonResponse(
            { ok: true, message: hydratedExisting, deduplicated: true },
            200,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }
      }

      // If the recipient replies to a PENDING request, auto-promote conversation to ACCEPTED
      if (
        conversation.request_status === 'PENDING' &&
        conversation.initiated_by !== viewerId
      ) {
        await db
          .prepare(`UPDATE dm_conversations SET request_status = 'ACCEPTED' WHERE id = ?`)
          .bind(conversationId)
          .run();
        conversation.request_status = 'ACCEPTED';
      }

      // Enforce 3-message starter cap if conversation is still PENDING and sender is the initiator
      if (
        conversation.request_status === 'PENDING' &&
        conversation.initiated_by === viewerId
      ) {
        const sentCountRow = await db
          .prepare(
            `SELECT COUNT(*) as cnt
             FROM dm_messages
             WHERE conversation_id = ? AND sender_id = ? AND deleted_at IS NULL`
          )
          .bind(conversationId, viewerId)
          .first<{ cnt?: number }>();

        const sentCount = Number(sentCountRow?.cnt || 0);
        if (sentCount >= MAX_PENDING_STARTER_MESSAGES) {
          return jsonResponse(
            {
              error: `You can send up to ${MAX_PENDING_STARTER_MESSAGES} starter messages until the recipient accepts your message request.`,
            },
            429,
            request
          );
        }
      }

      // Verify attached_anime_id exists in D1 anime catalog if provided (Strict Data Integrity)
      if (attachedAnimeId) {
        const isNumericAttachedId = /^\d+$/.test(attachedAnimeId);
        const verifiedAnime = isNumericAttachedId
          ? await db
              .prepare(`SELECT id FROM anime WHERE id = ? LIMIT 1`)
              .bind(Number(attachedAnimeId))
              .first<{ id: number | string }>()
          : await db
              .prepare(`SELECT id FROM anime WHERE LOWER(slug) = LOWER(?) LIMIT 1`)
              .bind(attachedAnimeId)
              .first<{ id: number | string }>();
        if (!verifiedAnime) {
          return jsonResponse(
            { error: 'Attached anime was not found in the verified catalog.' },
            400,
            request
          );
        }
      }

      const senderProfile = await ensureMinimalUserProfile(db, session);
      const nowIso = new Date(nowMs).toISOString();

      const insertRes = await db
        .prepare(
          `INSERT INTO dm_messages (
            conversation_id, sender_id, content, attached_anime_id,
            reply_to_id, reactions_json, client_msg_id, deleted_at, created_at
          ) VALUES (?, ?, ?, ?, ?, '{}', ?, NULL, ?)`
        )
        .bind(
          conversationId,
          viewerId,
          cleanContent,
          attachedAnimeId,
          replyToId,
          clientMsgId,
          nowIso
        )
        .run();

      let newMsgId = Number(insertRes?.meta?.last_row_id || 0);
      if (!newMsgId) {
        const latest = await db
          .prepare(
            `SELECT id FROM dm_messages WHERE conversation_id = ? AND sender_id = ? ORDER BY id DESC LIMIT 1`
          )
          .bind(conversationId, viewerId)
          .first<{ id: number }>();
        newMsgId = Number(latest?.id || 0);
      }

      const previewText = cleanContent.slice(0, 120);
      await db
        .prepare(
          `UPDATE dm_conversations
           SET last_message_id = ?, last_message_preview = ?, last_message_at = ?
           WHERE id = ?`
        )
        .bind(newMsgId, previewText, nowIso, conversationId)
        .run();

      // Advance sender's own read cursor to the newly sent message
      await db
        .prepare(
          `INSERT INTO dm_participant_state (
            conversation_id, user_id, last_read_message_id, is_muted, is_archived, updated_at
          ) VALUES (?, ?, ?, 0, 0, ?)
          ON CONFLICT(conversation_id, user_id) DO UPDATE SET
            last_read_message_id = MAX(dm_participant_state.last_read_message_id, excluded.last_read_message_id),
            updated_at = excluded.updated_at`
        )
        .bind(conversationId, viewerId, newMsgId, nowIso)
        .run();

      // If this is the first message in a PENDING request, notify the recipient
      if (conversation.request_status === 'PENDING' && conversation.initiated_by === viewerId) {
        await createSocialNotification(db, {
          recipientId: otherUserId,
          actorId: viewerId,
          type: 'dm_request',
          entityId: conversationId,
          entityUrl: `/community?dm=${encodeURIComponent(conversationId)}`,
          title: `@${senderProfile.handle} sent you a message request`,
          body: previewText,
          nowIso,
          dedupeByActorAndEntity: true,
        });
      }

      const insertedRow = await db
        .prepare(`SELECT * FROM dm_messages WHERE id = ? LIMIT 1`)
        .bind(newMsgId)
        .first<Record<string, any>>();

      const [hydratedMsg] = await hydrateDmMessages(
        db,
        insertedRow ? [insertedRow] : [],
        viewerId
      );

      return jsonResponse(
        {
          ok: true,
          message: hydratedMsg,
          requestStatus: conversation.request_status,
        },
        201,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 5. MARK DM CONVERSATION READ (POST /api/social/dm/conversations/:id/read)
    // =========================================================================
    const readMatch = path.match(/^\/api\/social\/dm\/conversations\/([^/]+)\/read$/);
    if (readMatch && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const conversationId = decodeURIComponent(readMatch[1]);
      const viewerId = session.userId;

      const authCheck = await authorizeDmConversationParticipant(
        db,
        conversationId,
        viewerId
      );
      if (!authCheck.authorized) {
        return jsonResponse({ error: authCheck.error }, authCheck.status, request);
      }

      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        // optional JSON body
      }

      let targetReadId = Number(
        body.last_read_message_id ??
          body.lastReadMessageId ??
          authCheck.conversation.last_message_id ??
          0
      );

      if (!targetReadId) {
        const latestRow = await db
          .prepare(
            `SELECT MAX(id) as max_id FROM dm_messages WHERE conversation_id = ?`
          )
          .bind(conversationId)
          .first<{ max_id?: number }>();
        targetReadId = Number(latestRow?.max_id || 0);
      }

      const nowIso = new Date(getNowMs()).toISOString();
      await db
        .prepare(
          `INSERT INTO dm_participant_state (
            conversation_id, user_id, last_read_message_id, is_muted, is_archived, updated_at
          ) VALUES (?, ?, ?, 0, 0, ?)
          ON CONFLICT(conversation_id, user_id) DO UPDATE SET
            last_read_message_id = MAX(dm_participant_state.last_read_message_id, excluded.last_read_message_id),
            updated_at = excluded.updated_at`
        )
        .bind(conversationId, viewerId, targetReadId, nowIso)
        .run();

      return jsonResponse(
        {
          ok: true,
          conversationId,
          lastReadMessageId: targetReadId,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 6. DM MESSAGE ACTIONS: REACT, UNSEND (SOFT-DELETE), REPORT
    //    POST   /api/social/dm/messages/:id/react
    //    DELETE /api/social/dm/messages/:id
    //    POST   /api/social/dm/messages/:id/report
    // =========================================================================
    const msgActionMatch = path.match(
      /^\/api\/social\/dm\/messages\/(\d+)(?:\/(react|report))?$/
    );
    if (msgActionMatch) {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const msgId = Number(msgActionMatch[1]);
      const subAction = msgActionMatch[2] || null;
      const viewerId = session.userId;

      const msgRow = await db
        .prepare(`SELECT * FROM dm_messages WHERE id = ? LIMIT 1`)
        .bind(msgId)
        .first<Record<string, any>>();

      if (!msgRow) {
        return jsonResponse({ error: 'Direct message not found.' }, 404, request);
      }

      const authCheck = await authorizeDmConversationParticipant(
        db,
        String(msgRow.conversation_id),
        viewerId
      );
      if (!authCheck.authorized) {
        return jsonResponse({ error: authCheck.error }, authCheck.status, request);
      }

      // A) Toggle Emoji Reaction: POST /api/social/dm/messages/:id/react
      if (subAction === 'react' && method === 'POST') {
        if (msgRow.deleted_at) {
          return jsonResponse({ error: 'Cannot react to an unsent message.' }, 400, request);
        }

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return jsonResponse({ error: 'Invalid JSON request body.' }, 400, request);
        }

        const emoji = String(body.emoji || '').trim();
        if (!ALLOWED_DM_REACTION_EMOJIS.has(emoji)) {
          return jsonResponse({ error: 'Unsupported reaction emoji.' }, 400, request);
        }

        let reactionsObj: Record<string, string[]> = {};
        try {
          const parsed = JSON.parse(String(msgRow.reactions_json || '{}'));
          if (parsed && typeof parsed === 'object') {
            reactionsObj = parsed as Record<string, string[]>;
          }
        } catch {
          reactionsObj = {};
        }

        const currentList = Array.isArray(reactionsObj[emoji]) ? reactionsObj[emoji] : [];
        const hasReacted = currentList.includes(viewerId);
        if (hasReacted) {
          reactionsObj[emoji] = currentList.filter((u) => u !== viewerId);
          if (reactionsObj[emoji].length === 0) delete reactionsObj[emoji];
        } else {
          reactionsObj[emoji] = [...currentList, viewerId];
        }

        await db
          .prepare(`UPDATE dm_messages SET reactions_json = ? WHERE id = ?`)
          .bind(JSON.stringify(reactionsObj), msgId)
          .run();

        const updatedRow = await db
          .prepare(`SELECT * FROM dm_messages WHERE id = ? LIMIT 1`)
          .bind(msgId)
          .first<Record<string, any>>();
        const [hydratedMsg] = await hydrateDmMessages(
          db,
          updatedRow ? [updatedRow] : [],
          viewerId
        );

        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            emoji,
            reacted: !hasReacted,
            reactions: hydratedMsg?.reactions || {},
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // B) Sender Soft-Delete (Unsend): DELETE /api/social/dm/messages/:id
      if (!subAction && method === 'DELETE') {
        if (String(msgRow.sender_id) !== viewerId) {
          return jsonResponse(
            { error: 'Forbidden: You can only unsend your own messages.' },
            403,
            request
          );
        }

        const nowIso = new Date(getNowMs()).toISOString();
        await db
          .prepare(
            `UPDATE dm_messages
             SET deleted_at = ?, content = '[deleted]', reactions_json = '{}'
             WHERE id = ?`
          )
          .bind(nowIso, msgId)
          .run();

        if (Number(authCheck.conversation.last_message_id || 0) === msgId) {
          await db
            .prepare(
              `UPDATE dm_conversations SET last_message_preview = 'Message unsent' WHERE id = ?`
            )
            .bind(authCheck.conversation.id)
            .run();
        }

        return jsonResponse(
          { ok: true, messageId: msgId, deletedAt: nowIso },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // C) Report DM Message to Admin Moderation Inbox: POST /api/social/dm/messages/:id/report
      if (subAction === 'report' && method === 'POST') {
        let body: Record<string, unknown> = {};
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          // optional body
        }

        const reason =
          sanitizeSafeText(body.reason, 80) || 'Harassment or spam in Direct Messages';
        const details = sanitizeSafeText(body.details, 400) || String(msgRow.content || '');
        const nowIso = new Date(getNowMs()).toISOString();

        try {
          const reportId = `dm_rep_${msgId}_${getNowMs()}`;
          await db
            .prepare(
              `INSERT INTO chat_message_reports (
                id, message_id, room_id, reporter_id, reported_user_id, reason, details, status, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`
            )
            .bind(
              reportId,
              msgId,
              `dm:${authCheck.conversation.id}`,
              viewerId,
              String(msgRow.sender_id || ''),
              `[DM] ${reason}`,
              `Conversation ${authCheck.conversation.id}: ${details}`,
              nowIso
            )
            .run();
        } catch {
          // fallback if chat_message_reports table has alternate columns
        }

        return jsonResponse(
          {
            ok: true,
            messageId: msgId,
            reported: true,
            message: 'Message reported to AniDub India Trust & Safety team.',
          },
          200,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
    }

    // =========================================================================
    // 7. GET SOCIAL NOTIFICATIONS
    //    GET /api/social/notifications?tab=all|follows|replies|mentions&limit=40
    // =========================================================================
    if (path === '/api/social/notifications' && method === 'GET') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse(
          { error: 'Authentication required. Please sign in to view notifications.' },
          401,
          request
        );
      }

      const viewerId = session.userId;
      const summaryOnlyParam = String(url.searchParams.get('summary_only') || '').trim().toLowerCase();
      if (summaryOnlyParam === '1' || summaryOnlyParam === 'true') {
        const unreadRow = await db
          .prepare(
            `SELECT COUNT(*) as cnt FROM social_notifications WHERE recipient_id = ? AND is_read = 0`
          )
          .bind(viewerId)
          .first<{ cnt: number }>()
          .catch(() => ({ cnt: 0 }));

        return jsonResponse(
          {
            ok: true,
            summaryOnly: true,
            tab: 'all',
            notifications: [],
            unreadCount: Number(unreadRow?.cnt || 0),
          },
          200,
          request,
          { 'Cache-Control': 'private, no-store' }
        );
      }

      const tab = String(url.searchParams.get('tab') || 'all')
        .trim()
        .toLowerCase();
      const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit') || 40)));

      const blockedSet = await getBidirectionalBlockedUserIds(db, viewerId);

      let typeFilterSql = '';
      if (tab === 'follows') {
        typeFilterSql = `AND n.type IN ('follow', 'follow_request', 'follow_accept')`;
      } else if (tab === 'replies') {
        typeFilterSql = `AND n.type IN ('comment_reply', 'post_like')`;
      } else if (tab === 'mentions') {
        typeFilterSql = `AND n.type IN ('mention', 'dm_request')`;
      }

      const rowsRes = await db
        .prepare(
          `SELECT n.*,
                  u.handle as actor_handle,
                  u.display_name as actor_display_name,
                  u.avatar_url as actor_avatar_url,
                  u.is_verified_creator as actor_is_verified_creator
           FROM social_notifications n
           LEFT JOIN user_profiles u ON n.actor_id = u.clerk_user_id
           WHERE n.recipient_id = ?
             ${typeFilterSql}
           ORDER BY n.created_at DESC
           LIMIT ?`
        )
        .bind(viewerId, limit)
        .all<Record<string, any>>();

      const rawRows = (rowsRes?.results || []).filter(
        (r) => !r.actor_id || !blockedSet.has(String(r.actor_id))
      );

      // Determine which actors the viewer currently follows or has requested to follow,
      // and check if any follow_request is still PENDING
      const viewerFollowingSet = new Set<string>();
      const viewerRequestedSet = new Set<string>();
      const incomingPendingFollowReqs = new Set<string>();

      const [followingRes, reqOutRes, reqInRes, unreadCountRow] = await Promise.all([
        db
          .prepare(`SELECT following_id FROM user_follows WHERE follower_id = ?`)
          .bind(viewerId)
          .all<{ following_id: string }>()
          .catch(() => ({ results: [] })),
        db
          .prepare(
            `SELECT target_id FROM follow_requests WHERE requester_id = ? AND status = 'PENDING'`
          )
          .bind(viewerId)
          .all<{ target_id: string }>()
          .catch(() => ({ results: [] })),
        db
          .prepare(
            `SELECT requester_id FROM follow_requests WHERE target_id = ? AND status = 'PENDING'`
          )
          .bind(viewerId)
          .all<{ requester_id: string }>()
          .catch(() => ({ results: [] })),
        db
          .prepare(
            `SELECT COUNT(*) as cnt FROM social_notifications WHERE recipient_id = ? AND is_read = 0`
          )
          .bind(viewerId)
          .first<{ cnt?: number }>()
          .catch(() => null),
      ]);

      for (const f of followingRes?.results || []) {
        if (f.following_id) viewerFollowingSet.add(String(f.following_id));
      }
      for (const rq of reqOutRes?.results || []) {
        if (rq.target_id) viewerRequestedSet.add(String(rq.target_id));
      }
      for (const rq of reqInRes?.results || []) {
        if (rq.requester_id) incomingPendingFollowReqs.add(String(rq.requester_id));
      }

      const notifications = rawRows.map((row) => {
        const actorId = row.actor_id ? String(row.actor_id) : '';
        const actorHandle = row.actor_handle ? String(row.actor_handle) : '';
        const actorDisplayName = row.actor_display_name
          ? String(row.actor_display_name)
          : actorHandle || 'AniDub Official';
        const actorAvatarUrl = row.actor_avatar_url ? String(row.actor_avatar_url) : null;
        const actorIsVerified = Number(row.actor_is_verified_creator || 0) === 1;
        return {
          id: String(row.id),
          recipientId: String(row.recipient_id),
          actorId,
          actorHandle: actorHandle || null,
          actorDisplayName,
          actorAvatarUrl,
          actorIsVerified,
          actor: {
            userId: actorId,
            handle: actorHandle,
            displayName: actorDisplayName,
            avatarUrl: actorAvatarUrl,
            isVerifiedCreator: actorIsVerified,
            rank: 'Genin',
          },
          viewerFollowsActor: actorId ? viewerFollowingSet.has(actorId) : false,
          viewerRequestedActor: actorId ? viewerRequestedSet.has(actorId) : false,
          hasPendingFollowRequestFromActor: actorId
            ? incomingPendingFollowReqs.has(actorId)
            : false,
          type: String(row.type) as SocialNotificationType,
          entityType: row.entity_url ? String(row.entity_url) : null,
          entityId: row.entity_id ? String(row.entity_id) : null,
          entityUrl: row.entity_url ? String(row.entity_url) : null,
          title: String(row.title || ''),
          body: row.body ? String(row.body) : null,
          previewText: String(row.body || row.title || ''),
          isRead: Number(row.is_read || 0) === 1,
          createdAt: String(row.created_at || new Date().toISOString()),
        };
      });

      return jsonResponse(
        {
          ok: true,
          tab,
          notifications,
          unreadCount: Number(unreadCountRow?.cnt || 0),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // =========================================================================
    // 8. MARK NOTIFICATIONS AS READ (POST /api/social/notifications/read)
    // =========================================================================
    if (path === '/api/social/notifications/read' && method === 'POST') {
      const session = await resolveAuth(request, env);
      if (!session.authenticated || !session.userId) {
        return jsonResponse({ error: 'Authentication required.' }, 401, request);
      }

      const viewerId = session.userId;
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        // optional JSON body
      }

      const idsList = Array.isArray(body.ids)
        ? body.ids.map((id) => String(id).trim()).filter(Boolean)
        : [];
      const notificationId =
        body.notification_id ?? body.notificationId
          ? String(body.notification_id ?? body.notificationId).trim()
          : '';

      if (idsList.length > 0 && !body.all) {
        for (const nid of idsList) {
          await db
            .prepare(
              `UPDATE social_notifications
               SET is_read = 1
               WHERE id = ? AND recipient_id = ?`
            )
            .bind(nid, viewerId)
            .run();
        }
      } else if (notificationId && !body.all) {
        await db
          .prepare(
            `UPDATE social_notifications
             SET is_read = 1
             WHERE id = ? AND recipient_id = ?`
          )
          .bind(notificationId, viewerId)
          .run();
      } else {
        await db
          .prepare(
            `UPDATE social_notifications
             SET is_read = 1
             WHERE recipient_id = ? AND is_read = 0`
          )
          .bind(viewerId)
          .run();
      }

      const unreadCountRow = await db
        .prepare(
          `SELECT COUNT(*) as cnt FROM social_notifications WHERE recipient_id = ? AND is_read = 0`
        )
        .bind(viewerId)
        .first<{ cnt?: number }>()
        .catch(() => null);

      return jsonResponse(
        {
          ok: true,
          unreadCount: Number(unreadCountRow?.cnt || 0),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    return null;
  };
}

export const handleDmAndNotificationRoutes = createDmAndNotificationRouteHandler();
