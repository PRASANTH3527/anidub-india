import { containsSpoilerContent } from './watchProgress';

export const BLOCKED_CHAT_USERS_STORAGE_KEY = 'anidub_blocked_chat_users_v1';
export const CHAT_SPOILER_PREFIX = '[SPOILER]';

export function normalizeChatUsername(username: unknown): string {
  return String(username ?? '')
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, ' ');
}

export function getBlockedChatUsers(storage?: Storage | null): string[] {
  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!targetStorage) return [];
  try {
    const raw = targetStorage.getItem(BLOCKED_CHAT_USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of parsed) {
      const clean = normalizeChatUsername(item);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(clean);
      }
    }
    return list;
  } catch {
    return [];
  }
}

export function blockChatUser(username: string, storage?: Storage | null): string[] {
  const clean = normalizeChatUsername(username);
  const existing = getBlockedChatUsers(storage);
  if (!clean) return existing;

  const lower = clean.toLowerCase();
  const next = existing.some((u) => u.toLowerCase() === lower) ? existing : [...existing, clean];

  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (targetStorage) {
    try {
      targetStorage.setItem(BLOCKED_CHAT_USERS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function unblockChatUser(username: string, storage?: Storage | null): string[] {
  const lower = normalizeChatUsername(username).toLowerCase();
  const existing = getBlockedChatUsers(storage);
  const next = existing.filter((u) => u.toLowerCase() !== lower);

  const targetStorage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (targetStorage) {
    try {
      targetStorage.setItem(BLOCKED_CHAT_USERS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function isChatUserBlocked(username: string, blockedUsers: string[]): boolean {
  if (!Array.isArray(blockedUsers) || blockedUsers.length === 0) return false;
  const lower = normalizeChatUsername(username).toLowerCase();
  if (!lower) return false;
  return blockedUsers.some((b) => normalizeChatUsername(b).toLowerCase() === lower);
}

export function filterVisibleChatMessages<T extends { user: string }>(
  messages: T[],
  blockedUsers: string[]
): T[] {
  if (!Array.isArray(messages)) return [];
  if (!Array.isArray(blockedUsers) || blockedUsers.length === 0) return messages;
  return messages.filter((msg) => !isChatUserBlocked(msg.user, blockedUsers));
}

export function formatSpoilerChatMessage(text: string, isSpoiler: boolean): string {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  if (!isSpoiler) return trimmed;
  if (/^\[spoiler\]/i.test(trimmed)) return trimmed;
  return `${CHAT_SPOILER_PREFIX} ${trimmed}`;
}

export function stripSpoilerMarker(text: string): string {
  return String(text || '').replace(/^\[spoiler\]\s*/i, '').trim();
}

export function isChatMessageSpoiler(msg: { text?: string; isSpoiler?: boolean }): boolean {
  return containsSpoilerContent(String(msg?.text || ''), Boolean(msg?.isSpoiler));
}

export interface ChatAnimeAttachment {
  id: number | string;
  title: string;
  year?: number | string;
  image?: string;
  languages?: string[];
  slug?: string;
}

const ANIME_ATTACHMENT_REGEX = /\s*\[ANIME_CARD:(\{[\s\S]*\})\]\s*$/;

export function formatChatAnimeAttachment(
  text: string,
  attachment?: ChatAnimeAttachment | null
): string {
  const cleanText = String(text || '').trim();
  if (!attachment || !attachment.title) return cleanText;
  const payload: ChatAnimeAttachment = {
    id: attachment.id,
    title: String(attachment.title).slice(0, 120),
    year: attachment.year,
    image: attachment.image ? String(attachment.image).slice(0, 300) : undefined,
    languages: Array.isArray(attachment.languages)
      ? attachment.languages.slice(0, 6)
      : undefined,
    slug: attachment.slug,
  };
  const tag = `[ANIME_CARD:${JSON.stringify(payload)}]`;
  return cleanText ? `${cleanText} ${tag}` : tag;
}

export function parseChatAnimeAttachment(rawText: string): {
  text: string;
  attachment: ChatAnimeAttachment | null;
} {
  const input = String(rawText || '');
  const match = input.match(ANIME_ATTACHMENT_REGEX);
  if (!match) {
    return { text: input, attachment: null };
  }
  try {
    const parsed = JSON.parse(match[1]);
    if (!parsed || !parsed.title) {
      return { text: input, attachment: null };
    }
    const stripped = input.replace(ANIME_ATTACHMENT_REGEX, '').trim();
    return {
      text: stripped,
      attachment: {
        id: parsed.id ?? '',
        title: String(parsed.title),
        year: parsed.year,
        image: parsed.image,
        languages: Array.isArray(parsed.languages) ? parsed.languages : [],
        slug: parsed.slug,
      },
    };
  } catch {
    return { text: input, attachment: null };
  }
}

