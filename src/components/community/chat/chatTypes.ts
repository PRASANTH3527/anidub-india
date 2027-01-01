import { ChatAnimeAttachment } from '../../../utils/chatModeration';

export interface DubRadarCardPayload {
  type: 'dub_radar_update';
  animeId: string;
  animeTitle: string;
  seasonLabel: string;
  language: string;
  previousEps: number;
  currentEps: number;
  totalEps: number | null;
  platform: string;
  poster?: string;
  slug?: string;
}

export interface ChatMessageItem {
  id: string;
  numericId?: number;
  clientMsgId?: string | null;
  user: string;
  authorId?: string;
  authorRank?: string;
  avatar?: string;
  text: string;
  timestamp: string;
  createdAtIso?: string;
  updatedAt?: string;
  editedAt?: string | null;
  isDeleted?: boolean;
  dateLabel?: string;
  isSelf?: boolean;
  isAdmin?: boolean;
  isSpoilerFlag?: boolean;
  spoilerAnimeId?: string | null;
  spoilerSeason?: number | null;
  spoilerEpisode?: number | null;
  isPinned?: boolean;
  pinnedBy?: string | null;
  pinnedAt?: string | null;
  threadRootId?: number | null;
  mentions?: string[];
  cardPayload?: DubRadarCardPayload | null;
  isSaved?: boolean;
  translatedText?: string | null;
  translatedLangLabel?: string | null;
  showOriginalTranslation?: boolean;
  replyToId?: number | null;
  replyToUser?: string;
  replyToText?: string;
  replyToIsDeleted?: boolean;
  animeAttachment?: ChatAnimeAttachment | null;
  deliveryState?: 'sending' | 'sent' | 'failed';
  room?: string;
}

export type ChatConnectionState = 'Connecting' | 'Connected' | 'Reconnecting' | 'Offline';

export type RoomSectionId = 'official' | 'regional' | 'anime' | 'events';

export interface ChatRoomConfig {
  /**
   * Canonical backend D1 room ID passed to `/api/community/chat/:room`
   * Preserves existing saved D1 messages ('Global', 'Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Requests', etc.)
   */
  id: string;
  /**
   * Lowercase alias accepted from external callers ('general', 'tamil', 'hindi', 'telugu', 'malayalam', etc.)
   */
  slug: string;
  section: RoomSectionId;
  key: string;
  fallback: string;
  shortTag: string;
  badgeText: string;
  /**
   * Distinct color-tinted rounded icon badge classes for instant visual scanning
   */
  iconTintClass: string;
  /**
   * Concise 1-line room subtitle fallback when no live latest message is cached yet
   */
  subtitle: string;
  description: string;
  pinnedNotice: string;
  readOnlyForNonAdmin?: boolean;
  isWatchPartyLink?: boolean;
  animeId?: string;
  posterUrl?: string;
}

export const CHAT_DIRECTORY_ROOMS: ChatRoomConfig[] = [
  // OFFICIAL CHANNELS (Read-only for non-admins)
  {
    id: 'Announcements',
    slug: 'announcements',
    section: 'official',
    key: 'community:rooms.announcements',
    fallback: 'Announcements',
    shortTag: 'OFFICIAL',
    badgeText: '📢',
    iconTintClass:
      'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30',
    subtitle: 'Official news & updates',
    description:
      'Official AniDub India platform announcements, feature releases & community milestones.',
    pinnedNotice:
      'Read-only official broadcast channel • Only verified AniDub editors can publish here.',
    readOnlyForNonAdmin: true,
  },
  {
    id: 'DubRadar',
    slug: 'dub-radar',
    section: 'official',
    key: 'community:rooms.dubRadar',
    fallback: 'Dub Radar',
    shortTag: 'LIVE RADAR',
    badgeText: '📡',
    iconTintClass:
      'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/30',
    subtitle: 'Live OTT dub drop alerts',
    description:
      'Official verified regional dub release alerts, simuldub episode drops & OTT streaming updates across India.',
    pinnedNotice:
      'Official Dub Radar feed • Only verified AniDub editors can publish here.',
    readOnlyForNonAdmin: true,
  },

  // REGIONAL COMMUNITIES (Preserve exact D1 room IDs so saved messages remain visible)
  {
    id: 'Global',
    slug: 'general',
    section: 'regional',
    key: 'community:rooms.general',
    fallback: 'General',
    shortTag: 'India Hub',
    badgeText: 'IN',
    iconTintClass:
      'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
    subtitle: 'All Indian anime dubs, daily episode chatter & watchlists',
    description: 'All Indian anime dubs, daily episode discussions & community chatter.',
    pinnedNotice:
      'Respectful regional discussion • Tag spoilers with the spoiler shield • Official OTT links only.',
  },
  {
    id: 'Tamil',
    slug: 'tamil',
    section: 'regional',
    key: 'community:rooms.tamil',
    fallback: 'Tamil Lounge',
    shortTag: 'தமிழ் · TA',
    badgeText: 'TA',
    iconTintClass:
      'bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30',
    subtitle: 'Tamil dub drops, voice cast reviews & Crunchyroll / JioHotstar',
    description:
      'Tamil dub releases, voice cast appreciation & Crunchyroll / JioHotstar drops.',
    pinnedNotice:
      'Discuss Tamil dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Hindi',
    slug: 'hindi',
    section: 'regional',
    key: 'community:rooms.hindi',
    fallback: 'Hindi Lounge',
    shortTag: 'हिन्दी · HI',
    badgeText: 'HI',
    iconTintClass:
      'bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30',
    subtitle: 'Hindi simulcasts, voice actors & weekly OTT episode threads',
    description: 'Hindi dub releases, voice actors & weekly simulcast discussions.',
    pinnedNotice:
      'Discuss Hindi dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Telugu',
    slug: 'telugu',
    section: 'regional',
    key: 'community:rooms.telugu',
    fallback: 'Telugu Lounge',
    shortTag: 'తెలుగు · TE',
    badgeText: 'TE',
    iconTintClass:
      'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    subtitle: 'Telugu dub releases, voice cast appreciation & OTT updates',
    description: 'Telugu dub releases, voice actors & regional streaming updates.',
    pinnedNotice:
      'Discuss Telugu dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Malayalam',
    slug: 'malayalam',
    section: 'regional',
    key: 'community:rooms.malayalam',
    fallback: 'Malayalam Lounge',
    shortTag: 'മലയാളം · ML',
    badgeText: 'ML',
    iconTintClass:
      'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30',
    subtitle: 'Malayalam anime dub releases, news & community picks',
    description: 'Malayalam anime dub releases, news & community recommendations.',
    pinnedNotice: 'Discuss Malayalam dubbed anime • Tag spoilers • Official OTT links only.',
  },
  {
    id: 'Kannada',
    slug: 'kannada',
    section: 'regional',
    key: 'community:rooms.kannada',
    fallback: 'Kannada Lounge',
    shortTag: 'ಕನ್ನಡ · KN',
    badgeText: 'KN',
    iconTintClass:
      'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30',
    subtitle: 'Kannada anime dub fans, regional voice cast wishes & OTT picks',
    description: 'Kannada anime dub fans, regional voice cast wishes & OTT discussions.',
    pinnedNotice:
      'Discuss Kannada dubbed anime & regional dub requests • Official OTT links only.',
  },
  {
    id: 'Bengali',
    slug: 'bengali',
    section: 'regional',
    key: 'community:rooms.bengali',
    fallback: 'Bengali Lounge',
    shortTag: 'বাংলা · BN',
    badgeText: 'BN',
    iconTintClass:
      'bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30',
    subtitle: 'Bengali anime dub fans, regional streaming updates & top picks',
    description: 'Bengali anime dub fans, regional streaming updates & community picks.',
    pinnedNotice:
      'Discuss Bengali dubbed anime & regional dub requests • Official OTT links only.',
  },
];

export const ROOM_STARTER_TOPICS: Record<string, string[]> = {
  Announcements: [
    'Welcome to AniDub India Community!',
    'Latest regional dub catalog update',
  ],
  DubRadar: [
    'New simulcast episode dropped today!',
    'Verified OTT dub audio update',
    'Upcoming regional dub schedule',
  ],
  Global: [
    'Best Tamil dub this season?',
    'What are you watching?',
    'Any new Crunchyroll dubs?',
  ],
  Tamil: [
    'Best Tamil dub this season?',
    'What are you watching?',
    'Any new Crunchyroll dubs?',
  ],
  Hindi: [
    'Best Hindi dub this season?',
    'What are you watching?',
    'Any new Crunchyroll dubs?',
  ],
  Telugu: [
    'Best Telugu dub this season?',
    'What are you watching?',
    'Any new Crunchyroll dubs?',
  ],
  Malayalam: [
    'Best Malayalam dub this season?',
    'What are you watching?',
    'Which anime needs a Malayalam dub?',
  ],
  Kannada: [
    'Which anime deserves a Kannada dub next?',
    'What are you watching this week?',
  ],
  Bengali: [
    'Which anime deserves a Bengali dub next?',
    'What are you watching this week?',
  ],
};

export const QUICK_REACTION_EMOJIS = ['🔥', '❤️', '😂', '😮', '👍'] as const;
export const COMPOSER_EMOJIS = ['🔥', '❤️', '😂', '😮', '👍', '✨', '🙌', '💯', '🎬', '⚡'] as const;

export const CHAT_REPORT_REASON_OPTIONS = [
  { id: 'spam', label: 'Spam or promotional flooding' },
  { id: 'spoilers', label: 'Untagged anime spoiler' },
  { id: 'piracy', label: 'Piracy or unofficial streaming link' },
  { id: 'harassment', label: 'Harassment or toxic behavior' },
  { id: 'off_topic', label: 'Off-topic or disruptive content' },
] as const;

/**
 * Normalizes any caller room identifier (e.g. 'general', 'Global', 'tamil', 'Tamil', 'dub-radar', 'anime:12')
 * to the canonical D1 room ID used by the backend so saved messages remain visible.
 */
export function resolveCanonicalRoomConfig(
  roomIdOrSlug?: string | null,
  animeMetadata?: { title?: string; poster?: string; languages?: string[] }
): ChatRoomConfig {
  const raw = String(roomIdOrSlug || '').trim();
  if (!raw) return CHAT_DIRECTORY_ROOMS[2]; // Global (#General)
  const lower = raw.toLowerCase();

  if (lower.startsWith('anime:')) {
    const animeId = raw.slice(6).trim();
    const title = animeMetadata?.title || `Anime #${animeId}`;
    return {
      id: `anime:${animeId}`,
      slug: `anime:${animeId}`,
      section: 'anime',
      key: `community:rooms.anime.${animeId}`,
      fallback: title,
      shortTag: 'Anime Thread',
      badgeText: '🎬',
      iconTintClass:
        'bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30',
      subtitle: `Episode & regional dub discussion thread for ${title}`,
      description: `Dedicated episode & regional dub discussion thread for ${title}.`,
      pinnedNotice:
        'Tag episode spoilers with the Episode Spoiler Shield so fellow fans can watch spoiler-free.',
      animeId,
      posterUrl: animeMetadata?.poster,
    };
  }

  const matched = CHAT_DIRECTORY_ROOMS.find(
    (r) =>
      r.id.toLowerCase() === lower ||
      r.slug.toLowerCase() === lower ||
      r.fallback.toLowerCase() === lower
  );
  if (matched) return matched;
  if (lower === 'general' || lower === 'global') return CHAT_DIRECTORY_ROOMS[2];
  return CHAT_DIRECTORY_ROOMS[2];
}

export function extractReplyPrefix(rawText: string): {
  replyUser?: string;
  cleanBody: string;
} {
  const match = String(rawText || '').match(/^@([A-Za-z0-9_.-]+):\s*([\s\S]*)$/);
  if (!match) return { cleanBody: rawText };
  return {
    replyUser: match[1],
    cleanBody: match[2] || '',
  };
}

export function formatMessageDateSeparator(isoOrDate?: string | null): string {
  if (!isoOrDate) return 'Today';
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return 'Today';

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = `${yesterday.getFullYear()}-${yesterday.getMonth()}-${yesterday.getDate()}`;
  const targetKey = `${parsed.getFullYear()}-${parsed.getMonth()}-${parsed.getDate()}`;

  if (targetKey === todayKey) return 'Today';
  if (targetKey === yesterdayKey) return 'Yesterday';

  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Formats an ISO timestamp into a compact Telegram/Discord-style relative time label
 * (e.g., 'Now', '2m', '1h', '3d', 'Apr 12'). Returns '' when no valid date is provided.
 */
export function formatRelativeRoomTimestamp(
  isoOrDate?: string | null,
  nowMs = Date.now()
): string {
  if (!isoOrDate) return '';
  const trimmed = String(isoOrDate).trim();
  if (!trimmed) return '';
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return '';

  const diffSeconds = Math.max(0, Math.floor((nowMs - parsed.getTime()) / 1000));
  if (diffSeconds < 60) return 'Now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d`;

  return parsed.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
}

export const OFFICIAL_BROADCAST_AUTHOR = 'AniDub India';

/**
 * Returns true for official read-only platform broadcast channels (Announcements, Dub Radar).
 * Personal moderator/owner handles must never be exposed on these channels.
 */
export function isOfficialBroadcastRoom(
  roomOrId?: Pick<ChatRoomConfig, 'section' | 'readOnlyForNonAdmin'> | string | null
): boolean {
  if (!roomOrId) return false;
  if (typeof roomOrId === 'string') {
    const normalized = roomOrId.toLowerCase().trim();
    return (
      normalized === 'announcements' ||
      normalized === 'dubradar' ||
      normalized === 'dub-radar'
    );
  }
  return Boolean(roomOrId.section === 'official' || roomOrId.readOnlyForNonAdmin);
}

/**
 * Resolves the 1-line preview text and right-side timestamp for a room row in the directory.
 * Never returns meaningless filler labels like "Hindi Dub Fan".
 * Official broadcast channels never expose personal @handles in previews.
 */
export function resolveRoomPreviewAndTime(
  room: ChatRoomConfig,
  latestMessage?: ChatMessageItem | null,
  nowMs = Date.now()
): { preview: string; timeLabel: string; hasLiveMessage: boolean } {
  if (latestMessage && !latestMessage.isDeleted && latestMessage.text.trim()) {
    const cleanText = latestMessage.text.replace(/\s+/g, ' ').trim();
    const isOfficial = isOfficialBroadcastRoom(room);
    const authorPrefix =
      !isOfficial && latestMessage.user ? `@${latestMessage.user}: ` : '';
    const timeLabel =
      formatRelativeRoomTimestamp(
        latestMessage.createdAtIso || latestMessage.updatedAt,
        nowMs
      ) ||
      latestMessage.timestamp ||
      '';
    return {
      preview: `${authorPrefix}${cleanText}`,
      timeLabel,
      hasLiveMessage: true,
    };
  }
  return {
    preview: room.subtitle || room.description,
    timeLabel: '',
    hasLiveMessage: false,
  };
}

const SENDER_NAME_COLOR_CLASSES = [
  'text-purple-600 dark:text-purple-400',
  'text-emerald-600 dark:text-emerald-400',
  'text-amber-600 dark:text-amber-400',
  'text-sky-600 dark:text-sky-400',
  'text-rose-600 dark:text-rose-400',
  'text-indigo-600 dark:text-indigo-400',
  'text-teal-600 dark:text-teal-400',
] as const;

export function getSenderNameColorClass(username: string): string {
  const clean = String(username || '').replace(/^@+/, '').toLowerCase().trim();
  if (!clean) return SENDER_NAME_COLOR_CLASSES[0];
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return SENDER_NAME_COLOR_CLASSES[hash % SENDER_NAME_COLOR_CLASSES.length];
}

export function getInitials(name: string): string {
  const clean = String(name || 'AF').replace(/^@+/, '').trim();
  return (clean.slice(0, 2) || 'AF').toUpperCase();
}

export interface ParsedLeadingReviewTag {
  hasReviewTag: boolean;
  rawBadgeLabel: string | null;
  scoreLabel: string | null;
  languageLabel: string | null;
  cleanText: string;
}

/**
 * Detects leading bracketed review tags in chat messages such as:
 * "[⭐ 9/10 • Hindi Dub] Great dub casting!" or "[★ 8.5/10 • Tamil] Awesome!"
 * so the UI can render a styled gold/purple pill badge instead of raw square brackets.
 */
export function parseLeadingReviewTag(text: string): ParsedLeadingReviewTag {
  const raw = String(text || '');
  const match = raw.match(
    /^\s*\[\s*(?:⭐|★|🌟)?\s*(\d+(?:\.\d+)?\s*\/\s*10)(?:\s*[•·|-]\s*([^\]\n]+))?\s*\]\s*([\s\S]*)$/i
  );
  if (!match) {
    return {
      hasReviewTag: false,
      rawBadgeLabel: null,
      scoreLabel: null,
      languageLabel: null,
      cleanText: raw,
    };
  }

  const scoreLabel = match[1].replace(/\s+/g, '');
  const languageLabel = match[2] ? match[2].trim() : null;
  const cleanText = match[3] ? match[3].trim() : '';
  const rawBadgeLabel = languageLabel
    ? `★ ${scoreLabel} • ${languageLabel}`
    : `★ ${scoreLabel}`;

  return {
    hasReviewTag: true,
    rawBadgeLabel,
    scoreLabel,
    languageLabel,
    cleanText,
  };
}
