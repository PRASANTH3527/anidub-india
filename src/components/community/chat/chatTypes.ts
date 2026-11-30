import { ChatAnimeAttachment } from '../../../utils/chatModeration';

export interface ChatMessageItem {
  id: string;
  numericId?: number;
  user: string;
  authorId?: string;
  authorRank?: string;
  avatar?: string;
  text: string;
  timestamp: string;
  createdAtIso?: string;
  dateLabel?: string;
  isSelf?: boolean;
  isAdmin?: boolean;
  isSpoilerFlag?: boolean;
  replyToId?: number | null;
  replyToUser?: string;
  replyToText?: string;
  animeAttachment?: ChatAnimeAttachment | null;
  deliveryState?: 'sending' | 'sent' | 'failed';
  room?: string;
}

export type ChatConnectionState = 'Connecting' | 'Connected' | 'Reconnecting' | 'Offline';

export type RoomSectionId = 'official' | 'regional' | 'events';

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
  description: string;
  pinnedNotice: string;
  readOnlyForNonAdmin?: boolean;
  isWatchPartyLink?: boolean;
}

export const CHAT_DIRECTORY_ROOMS: ChatRoomConfig[] = [
  // OFFICIAL CHANNELS
  {
    id: 'Announcements',
    slug: 'announcements',
    section: 'official',
    key: 'community:rooms.announcements',
    fallback: 'Announcements',
    shortTag: 'Official',
    badgeText: '📢',
    description: 'Official AniDub India platform announcements, feature releases & community milestones.',
    pinnedNotice: 'Read-only official broadcast channel • Verified admins post platform updates here.',
    readOnlyForNonAdmin: true,
  },
  {
    id: 'DubRadar',
    slug: 'dub-radar',
    section: 'official',
    key: 'community:rooms.dubRadar',
    fallback: 'Dub Radar',
    shortTag: 'Dub Scout',
    badgeText: '📡',
    description: 'Verified regional dub release alerts, simuldub drops & OTT streaming updates across India.',
    pinnedNotice: 'Share verified regional dub drops • Include official OTT platform & language tag.',
  },

  // REGIONAL COMMUNITIES (Preserve exact D1 room IDs so saved messages remain visible)
  {
    id: 'Global',
    slug: 'general',
    section: 'regional',
    key: 'community:rooms.general',
    fallback: 'General',
    shortTag: 'Anime Fan',
    badgeText: 'IN',
    description: 'All Indian anime dubs, daily episode discussions & community chatter.',
    pinnedNotice: 'Respectful regional discussion • Tag spoilers with the spoiler shield • Official OTT links only.',
  },
  {
    id: 'Tamil',
    slug: 'tamil',
    section: 'regional',
    key: 'community:rooms.tamil',
    fallback: 'Tamil Lounge',
    shortTag: 'Tamil Dub Fan',
    badgeText: 'த',
    description: 'Tamil dub releases, voice cast appreciation & Crunchyroll / JioHotstar drops.',
    pinnedNotice: 'Discuss Tamil dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Hindi',
    slug: 'hindi',
    section: 'regional',
    key: 'community:rooms.hindi',
    fallback: 'Hindi Lounge',
    shortTag: 'Hindi Dub Fan',
    badgeText: 'हि',
    description: 'Hindi dub releases, voice actors & weekly simulcast discussions.',
    pinnedNotice: 'Discuss Hindi dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Telugu',
    slug: 'telugu',
    section: 'regional',
    key: 'community:rooms.telugu',
    fallback: 'Telugu Lounge',
    shortTag: 'Telugu Dub Fan',
    badgeText: 'తె',
    description: 'Telugu dub releases, voice actors & regional streaming updates.',
    pinnedNotice: 'Discuss Telugu dubbed anime • Tag spoilers before posting • Attach anime cards with the film icon.',
  },
  {
    id: 'Malayalam',
    slug: 'malayalam',
    section: 'regional',
    key: 'community:rooms.malayalam',
    fallback: 'Malayalam Lounge',
    shortTag: 'Malayalam Dub Fan',
    badgeText: 'മ',
    description: 'Malayalam anime dub releases, news & community recommendations.',
    pinnedNotice: 'Discuss Malayalam dubbed anime • Tag spoilers • Official OTT links only.',
  },
  {
    id: 'Kannada',
    slug: 'kannada',
    section: 'regional',
    key: 'community:rooms.kannada',
    fallback: 'Kannada Lounge',
    shortTag: 'Kannada Dub Fan',
    badgeText: 'ಕ',
    description: 'Kannada anime dub fans, regional voice cast wishes & OTT discussions.',
    pinnedNotice: 'Discuss Kannada dubbed anime & regional dub requests • Official OTT links only.',
  },
  {
    id: 'Bengali',
    slug: 'bengali',
    section: 'regional',
    key: 'community:rooms.bengali',
    fallback: 'Bengali Lounge',
    shortTag: 'Bengali Dub Fan',
    badgeText: 'বা',
    description: 'Bengali anime dub fans, regional streaming updates & community picks.',
    pinnedNotice: 'Discuss Bengali dubbed anime & regional dub requests • Official OTT links only.',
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

/**
 * Normalizes any caller room identifier (e.g. 'general', 'Global', 'tamil', 'Tamil', 'dub-radar')
 * to the canonical D1 room ID used by the backend so saved messages remain visible.
 */
export function resolveCanonicalRoomConfig(roomIdOrSlug?: string | null): ChatRoomConfig {
  const raw = String(roomIdOrSlug || '').trim();
  if (!raw) return CHAT_DIRECTORY_ROOMS[2]; // Global (#General)
  const lower = raw.toLowerCase();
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

  return parsed.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
}

export function getInitials(name: string): string {
  const clean = String(name || 'AF').replace(/^@+/, '').trim();
  return (clean.slice(0, 2) || 'AF').toUpperCase();
}
