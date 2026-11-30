import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MessageSquare,
  X,
  Send,
  Reply,
  Flag,
  RefreshCw,
  AlertCircle,
  Wifi,
  WifiOff,
  Hash,
  ShieldCheck,
  EyeOff,
  Eye,
  Sparkles,
  Search,
  Info,
  Pin,
  Smile,
  Film,
  MoreVertical,
  Copy,
  ExternalLink,
  Users,
  Trash2,
} from 'lucide-react';
import { getVerifiedClerkUsername } from '../utils/chatIdentity';
import {
  ChatAnimeAttachment,
  formatChatAnimeAttachment,
  formatSpoilerChatMessage,
  isChatMessageSpoiler,
  parseChatAnimeAttachment,
  stripSpoilerMarker,
} from '../utils/chatModeration';
import {
  CommunityApiError,
  adminDeleteChatMessage,
  fetchChatMessages,
  sendChatMessage,
  toggleChatMessageReaction,
  type ApiChatMessagePayload,
} from '../services/communityApi';
import { useTranslation } from 'react-i18next';

interface Message {
  id: string;
  numericId?: number;
  user: string;
  authorId?: string;
  authorRank?: string;
  avatar?: string;
  text: string;
  timestamp: string;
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

interface LiveChatProps {
  user: { id?: string; name: string; email: string; avatar?: string; isAdmin?: boolean } | null;
  catalogList?: any[];
  onSelectAnime?: (anime: any) => void;
  onOpenAuth: () => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
  onXpEarned?: (xpDelta: number) => void;
  embedded?: boolean;
  activeRoom?: string;
  onSelectRoom?: (roomId: string) => void;
  onSelectUserHandle?: (handle: string) => void;
}

type ConnectionState = 'Connecting' | 'Connected' | 'Reconnecting' | 'Offline';

const ROOM_TABS = [
  {
    id: 'Global',
    key: 'community:rooms.general',
    fallback: 'General',
    shortTag: 'Anime Fan',
    description: 'All Indian anime dubs, daily watch parties & community chatter.',
    pinnedNotice: 'Respectful regional discussion • Tag spoilers with 👁️ • No piracy links',
  },
  {
    id: 'Tamil',
    key: 'community:rooms.tamil',
    fallback: 'Tamil Dubs',
    shortTag: 'Tamil Dub Fan',
    description: 'Tamil dub releases, voice cast appreciation & Crunchyroll/OTT drops.',
    pinnedNotice: 'Discuss Tamil dubbed anime • Tag spoilers with 👁️ • Share titles with 🎬',
  },
  {
    id: 'Hindi',
    key: 'community:rooms.hindi',
    fallback: 'Hindi Dubs',
    shortTag: 'Hindi Dub Fan',
    description: 'Hindi dub releases, voice actors & weekly simulcast discussions.',
    pinnedNotice: 'Discuss Hindi dubbed anime • Tag spoilers with 👁️ • Share titles with 🎬',
  },
  {
    id: 'Telugu',
    key: 'community:rooms.telugu',
    fallback: 'Telugu Dubs',
    shortTag: 'Telugu Dub Fan',
    description: 'Telugu dub releases, voice actors & regional streaming updates.',
    pinnedNotice: 'Discuss Telugu dubbed anime • Tag spoilers with 👁️ • Share titles with 🎬',
  },
  {
    id: 'Malayalam',
    key: 'community:rooms.malayalam',
    fallback: 'Malayalam',
    shortTag: 'Malayalam Dub Fan',
    description: 'Malayalam anime dub releases, news & community recommendations.',
    pinnedNotice: 'Discuss Malayalam dubbed anime • Tag spoilers • Official OTT links only',
  },
  {
    id: 'Requests',
    key: 'community:rooms.requests',
    fallback: 'Dub Requests',
    shortTag: 'Dub Requester',
    description: 'Request & vote on the next anime series that deserves an Indian dub.',
    pinnedNotice: 'Attach an anime card with 🎬 to nominate it for a regional dub!',
  },
] as const;

const ROOM_STARTER_TOPICS: Record<string, string[]> = {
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
  Requests: [
    'Which anime deserves an Indian dub next?',
    'One Piece Tamil & Hindi dub wishlist!',
    'Bleach TYBW regional dub request',
  ],
};

const QUICK_REACTION_EMOJIS = ['🔥', '❤️', '😂', '😮', '👍'] as const;
const COMPOSER_EMOJIS = ['🔥', '❤️', '😂', '😮', '👍', '✨', '🙌', '💯', '🎬', '⚡'] as const;

const FALLBACK_SHAREABLE_ANIME: ChatAnimeAttachment[] = [
  {
    id: 1,
    title: 'Demon Slayer: Kimetsu no Yaiba',
    year: 2019,
    languages: ['Tamil', 'Hindi', 'Telugu'],
    slug: 'demon-slayer-kimetsu-no-yaiba',
  },
  {
    id: 2,
    title: 'Jujutsu Kaisen',
    year: 2020,
    languages: ['Tamil', 'Hindi', 'Telugu'],
    slug: 'jujutsu-kaisen',
  },
  {
    id: 3,
    title: 'Solo Leveling',
    year: 2024,
    languages: ['Tamil', 'Hindi', 'Telugu'],
    slug: 'solo-leveling',
  },
  {
    id: 4,
    title: 'Naruto Shippuden',
    year: 2007,
    languages: ['Tamil', 'Hindi', 'Telugu', 'Malayalam'],
    slug: 'naruto-shippuden',
  },
  {
    id: 5,
    title: 'Spy x Family',
    year: 2022,
    languages: ['Tamil', 'Hindi', 'Telugu'],
    slug: 'spy-x-family',
  },
];

function extractReplyPrefix(rawText: string): {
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

export const LiveChat: React.FC<LiveChatProps> = ({
  user,
  catalogList = [],
  onSelectAnime,
  onOpenAuth,
  onShowToast,
  onXpEarned,
  embedded = false,
  activeRoom = 'Global',
  onSelectRoom,
  onSelectUserHandle,
}) => {
  const { t } = useTranslation(['community', 'navigation']);
  const [isOpen, setIsOpen] = useState(embedded);
  const [internalRoom, setInternalRoom] = useState<string>(activeRoom);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSpoilerDraft, setIsSpoilerDraft] = useState(false);
  const [attachedAnime, setAttachedAnime] = useState<ChatAnimeAttachment | null>(null);
  const [isAnimePickerOpen, setIsAnimePickerOpen] = useState(false);
  const [animeSearchQuery, setAnimeSearchQuery] = useState('');
  const [isEmojiBarOpen, setIsEmojiBarOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isInfoDrawerOpen, setIsInfoDrawerOpen] = useState(false);
  const [activeMoreMenuId, setActiveMoreMenuId] = useState<string | null>(null);
  const [activeReactionPickerId, setActiveReactionPickerId] = useState<string | null>(null);
  const [messageReactions, setMessageReactions] = useState<
    Record<string, Record<string, { count: number; reacted: boolean }>>
  >({});
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [showRulesNotice, setShowRulesNotice] = useState<boolean>(true);
  const [connectionState, setConnectionState] = useState<ConnectionState>('Connecting');
  const [chatError, setChatError] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<{ id?: number; user: string; text: string } | null>(null);
  const [mutedUsers, setMutedUsers] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('anidub_muted_chat_users') || '[]');
    } catch {
      return [];
    }
  });
  const [spoilerShield, setSpoilerShield] = useState<boolean>(() => {
    try {
      return localStorage.getItem('anidub_chat_spoiler_shield') !== 'false';
    } catch {
      return true;
    }
  });
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastCursorIdRef = useRef<number>(0);
  const lastPollRoomRef = useRef<string>('');

  const currentRoom = onSelectRoom ? activeRoom : internalRoom;
  const handleRoomChange = (roomId: string) => {
    if (onSelectRoom) {
      onSelectRoom(roomId);
    } else {
      setInternalRoom(roomId);
    }
  };

  const activeRoomConfig =
    ROOM_TABS.find((r) => r.id === currentRoom) || ROOM_TABS[0];
  const activeRoomDisplay = t(activeRoomConfig.key, activeRoomConfig.fallback);
  const starterTopics =
    ROOM_STARTER_TOPICS[currentRoom] || ROOM_STARTER_TOPICS.Global;

  const verifiedUsername = getVerifiedClerkUsername(user) || user?.name || 'AnimeFan';

  const shareableCatalog = useMemo<ChatAnimeAttachment[]>(() => {
    if (!Array.isArray(catalogList) || catalogList.length === 0) {
      return FALLBACK_SHAREABLE_ANIME;
    }
    return catalogList.slice(0, 150).map((item: any) => {
      const rawLangs = item.languages || item.dubLanguages || item.dub_languages || '';
      const langArray = Array.isArray(rawLangs)
        ? rawLangs
        : String(rawLangs)
            .split(/[,|•/]/)
            .map((s) => s.trim())
            .filter(Boolean);
      return {
        id: item.id,
        title: item.title || item.name || 'Untitled Anime',
        year: item.releaseYear || item.release_year || item.year || undefined,
        image: item.image || item.poster_url || item.posterUrl || undefined,
        languages: langArray.slice(0, 4),
        slug: item.slug,
      };
    });
  }, [catalogList]);

  const filteredPickerAnime = useMemo(() => {
    const q = animeSearchQuery.trim().toLowerCase();
    if (!q) return shareableCatalog.slice(0, 8);
    return shareableCatalog
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          (a.languages || []).some((l) => l.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [shareableCatalog, animeSearchQuery]);

  const handleToggleSpoilerShield = () => {
    const next = !spoilerShield;
    setSpoilerShield(next);
    try {
      localStorage.setItem('anidub_chat_spoiler_shield', String(next));
    } catch {
      // ignore
    }
    if (onShowToast) {
      onShowToast(next ? 'Spoiler Shield enabled' : 'Spoiler Shield disabled', 'info');
    }
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    setActiveReactionPickerId(null);
    if (!user) {
      onShowToast?.('Please sign in to react to chat messages.', 'info');
      onOpenAuth();
      return;
    }

    const previousMsgMap = messageReactions[messageId] || {};
    // Optimistic toggle
    setMessageReactions((prev) => {
      const msgMap = { ...(prev[messageId] || {}) };
      const current = msgMap[emoji] || { count: 0, reacted: false };
      if (current.reacted) {
        const nextCount = Math.max(0, current.count - 1);
        if (nextCount === 0) {
          delete msgMap[emoji];
        } else {
          msgMap[emoji] = { count: nextCount, reacted: false };
        }
      } else {
        msgMap[emoji] = { count: current.count + 1, reacted: true };
      }
      return { ...prev, [messageId]: msgMap };
    });

    const numericId = Number(messageId);
    if (!Number.isInteger(numericId) || numericId <= 0) return;

    try {
      const res = await toggleChatMessageReaction(numericId, emoji);
      if (res?.reactions) {
        setMessageReactions((prev) => ({
          ...prev,
          [messageId]: res.reactions,
        }));
      }
    } catch (err) {
      if (err instanceof CommunityApiError && err.status === 401) {
        onOpenAuth();
      }
      // Revert optimistic state on backend failure
      setMessageReactions((prev) => ({
        ...prev,
        [messageId]: previousMsgMap,
      }));
    }
  };

  const handleAdminDeleteMessage = async (msg: Message) => {
    setActiveMoreMenuId(null);
    if (!user?.isAdmin) return;
    const numericId = msg.numericId || Number(msg.id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      return;
    }
    try {
      await adminDeleteChatMessage(numericId);
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      onShowToast?.('Message removed by moderator.', 'success');
    } catch (err) {
      onShowToast?.(
        err instanceof Error ? err.message : 'Failed to delete chat message.',
        'error'
      );
    }
  };

  const handleCopyMessage = async (text: string) => {
    setActiveMoreMenuId(null);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      }
      onShowToast?.('Message copied to clipboard', 'info');
    } catch {
      onShowToast?.('Message copied', 'info');
    }
  };

  const handleOpenAttachedAnime = (attachment: ChatAnimeAttachment) => {
    if (!onSelectAnime) return;
    const found = Array.isArray(catalogList)
      ? catalogList.find(
          (a: any) =>
            String(a.id) === String(attachment.id) ||
            (attachment.slug && a.slug === attachment.slug) ||
            String(a.title || '').toLowerCase() === attachment.title.toLowerCase()
        )
      : null;
    if (found) {
      onSelectAnime(found);
    } else {
      onSelectAnime({
        id: attachment.id,
        title: attachment.title,
        releaseYear: attachment.year,
        image: attachment.image,
        languages: (attachment.languages || []).join(', '),
        slug: attachment.slug,
      });
    }
  };

  useEffect(() => {
    if (embedded) setIsOpen(true);
  }, [embedded]);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const mapApiChatMessage = (m: ApiChatMessagePayload): Message => {
    const rawMsgText = String(m.content || '');
    const { text: withoutAttachment, attachment: parsedAttachment } =
      parseChatAnimeAttachment(rawMsgText);
    const resolvedAttachment: ChatAnimeAttachment | null = m.attachedAnime
      ? {
          id: m.attachedAnime.id,
          title: m.attachedAnime.title,
          year: m.attachedAnime.year,
          languages: m.attachedAnime.languages,
          image: m.attachedAnime.image,
          slug: m.attachedAnime.slug,
        }
      : parsedAttachment;
    const normalizedText =
      m.isSpoiler && !isChatMessageSpoiler({ text: withoutAttachment })
        ? formatSpoilerChatMessage(withoutAttachment, true)
        : withoutAttachment;

    return {
      id: String(m.id),
      numericId: Number(m.id),
      user: m.authorHandle || m.authorName || 'anidub_fan',
      authorId: m.authorId,
      authorRank: m.authorRank,
      avatar: m.authorAvatar || undefined,
      text: normalizedText,
      animeAttachment: resolvedAttachment,
      isSpoilerFlag: Boolean(m.isSpoiler),
      replyToId: m.replyToId,
      replyToUser: m.replyTo?.authorHandle,
      replyToText: m.replyTo?.content,
      timestamp: new Date(m.createdAt || Date.now()).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      isSelf: Boolean(
        user &&
          ((user.id && m.authorId && user.id === m.authorId) ||
            (m.authorHandle || '').toLowerCase() === verifiedUsername.toLowerCase())
      ),
      deliveryState: 'sent',
      room: m.roomId || currentRoom,
    };
  };

  // Free-Tier Cloudflare D1 Cursor Polling (every 4.5s ONLY while visible & !document.hidden)
  useEffect(() => {
    if (!isOpen && !embedded) return;

    let isMounted = true;
    let inFlight = false;

    // Reset cursor and messages cleanly when switching rooms
    if (lastPollRoomRef.current !== currentRoom) {
      lastPollRoomRef.current = currentRoom;
      lastCursorIdRef.current = 0;
      setMessages([]);
      setChatError(null);
    }

    const pollRoomMessages = async (isInitial = false) => {
      if (!isMounted || inFlight) return;
      if (!isInitial && typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (isMounted) setConnectionState('Offline');
        return;
      }

      inFlight = true;
      if (isInitial && isMounted) {
        setConnectionState('Connecting');
      }

      try {
        const afterId = isInitial ? 0 : lastCursorIdRef.current;
        const res = await fetchChatMessages(currentRoom, {
          afterId: afterId > 0 ? afterId : undefined,
          limit: 50,
        });
        if (!isMounted) return;
        setConnectionState('Connected');
        setChatError(null);

        const incomingList = Array.isArray(res?.messages) ? res.messages : [];
        if (typeof res?.lastId === 'number' && res.lastId > lastCursorIdRef.current) {
          lastCursorIdRef.current = res.lastId;
        }

        if (incomingList.length > 0) {
          const mapped = incomingList.map(mapApiChatMessage);
          const maxId = mapped.reduce(
            (acc, item) => Math.max(acc, item.numericId || 0),
            lastCursorIdRef.current
          );
          lastCursorIdRef.current = maxId;

          setMessageReactions((prev) => {
            const next = { ...prev };
            for (const raw of incomingList) {
              if (raw.reactions && Object.keys(raw.reactions).length > 0) {
                next[String(raw.id)] = raw.reactions;
              }
            }
            return next;
          });

          setMessages((prev) => {
            if (isInitial) {
              const seen = new Set(mapped.map((m) => m.id));
              const pending = prev.filter((p) => p.deliveryState !== 'sent' && !seen.has(p.id));
              return [...mapped, ...pending];
            }
            const existingMap = new Map(prev.map((m) => [m.id, m]));
            for (const item of mapped) {
              existingMap.set(item.id, item);
            }
            return Array.from(existingMap.values());
          });
        } else if (isInitial) {
          setMessages([]);
        }
      } catch {
        if (isMounted) {
          setConnectionState((prev) => (prev === 'Connected' ? 'Reconnecting' : 'Offline'));
        }
      } finally {
        inFlight = false;
      }
    };

    pollRoomMessages(true);

    // Lightweight 4.5s cursor poll (pauses automatically when document.hidden is true)
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void pollRoomMessages(false);
    }, 4500);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void pollRoomMessages(false);
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      isMounted = false;
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [isOpen, embedded, user?.id, verifiedUsername, currentRoom]);

  useEffect(() => {
    if ((isOpen || embedded) && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, isOpen, embedded]);

  const sendPayload = async (
    tempId: string,
    contentToSend: string,
    meta?: {
      replyToId?: number | null;
      attachedAnimeId?: string | number | null;
      isSpoiler?: boolean;
    }
  ) => {
    if (!user) return;
    setChatError(null);
    try {
      const res = await sendChatMessage(currentRoom, {
        content: contentToSend,
        reply_to_id: meta?.replyToId ?? null,
        attached_anime_id: meta?.attachedAnimeId ?? null,
        is_spoiler: Boolean(meta?.isSpoiler),
      });

      const authoritative = res?.message;
      if (authoritative) {
        const mapped = mapApiChatMessage(authoritative);
        if (mapped.numericId && mapped.numericId > lastCursorIdRef.current) {
          lastCursorIdRef.current = mapped.numericId;
        }
        setMessages((prev) => {
          const withoutDuplicate = prev.filter((m) => m.id !== mapped.id);
          return withoutDuplicate.map((m) =>
            m.id === tempId
              ? {
                  ...mapped,
                  animeAttachment: mapped.animeAttachment || m.animeAttachment,
                  replyToUser: mapped.replyToUser || m.replyToUser,
                  replyToText: mapped.replyToText || m.replyToText,
                  deliveryState: 'sent',
                }
              : m
          );
        });
      } else {
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, deliveryState: 'sent' } : m))
        );
      }

      setConnectionState('Connected');
      if (res?.xpAwarded && res.xpAwarded > 0) {
        onXpEarned?.(res.xpAwarded);
      }
    } catch (err: any) {
      if (err instanceof CommunityApiError && err.status === 401) {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        onOpenAuth();
        return;
      }
      const errorText = err?.message || 'Failed to send message. Tap Retry.';
      setChatError(errorText);
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, deliveryState: 'failed' } : m))
      );
      if (onShowToast) {
        onShowToast(errorText, 'error');
      }
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() && !attachedAnime) return;
    if (!user) {
      onOpenAuth();
      return;
    }

    const tempId = `tmp_${Date.now()}`;
    const textContent = inputText.trim() || (attachedAnime ? `Check out ${attachedAnime.title}!` : '');
    const currentReply = replyTarget;
    const currentAttachment = attachedAnime;
    const currentSpoiler = isSpoilerDraft;

    const baseText =
      currentReply && !currentReply.id ? `@${currentReply.user}: ${textContent}` : textContent;
    const spoilerFormatted = formatSpoilerChatMessage(baseText, currentSpoiler);
    const wireText = currentAttachment
      ? formatChatAnimeAttachment(spoilerFormatted, currentAttachment)
      : spoilerFormatted;

    const optimisticMsg: Message = {
      id: tempId,
      user: verifiedUsername,
      authorId: user.id,
      avatar: user.avatar,
      text: spoilerFormatted,
      animeAttachment: currentAttachment,
      isSpoilerFlag: currentSpoiler,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSelf: true,
      isAdmin: user.isAdmin,
      replyToId: currentReply?.id ?? null,
      replyToUser: currentReply?.user,
      replyToText: currentReply?.text,
      deliveryState: 'sending',
      room: currentRoom,
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setInputText('');
    setIsSpoilerDraft(false);
    setAttachedAnime(null);
    setIsAnimePickerOpen(false);
    setIsEmojiBarOpen(false);
    setReplyTarget(null);

    await sendPayload(tempId, wireText, {
      replyToId: currentReply?.id ?? null,
      attachedAnimeId: currentAttachment?.id ?? null,
      isSpoiler: currentSpoiler,
    });
  };

  const handleRetryMessage = async (msg: Message) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msg.id ? { ...m, deliveryState: 'sending' } : m))
    );
    const wireText = formatChatAnimeAttachment(msg.text, msg.animeAttachment);
    await sendPayload(msg.id, wireText, {
      replyToId: msg.replyToId ?? null,
      attachedAnimeId: msg.animeAttachment?.id ?? null,
      isSpoiler: Boolean(msg.isSpoilerFlag || isChatMessageSpoiler({ text: msg.text })),
    });
  };

  const handleReportOrMute = (targetUser: string) => {
    setActiveMoreMenuId(null);
    const updated = Array.from(new Set([...mutedUsers, targetUser]));
    setMutedUsers(updated);
    try {
      localStorage.setItem('anidub_muted_chat_users', JSON.stringify(updated));
    } catch {
      // ignore
    }
    if (onShowToast) {
      onShowToast(`Reported & muted messages from ${targetUser}`, 'info');
    }
  };

  const handleStarterTopicClick = (topic: string) => {
    setInputText(topic);
    inputRef.current?.focus();
  };

  const handleAppendEmoji = (emoji: string) => {
    setInputText((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${emoji}`);
    inputRef.current?.focus();
  };

  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (mutedUsers.includes(m.user)) return false;
      if (m.room && currentRoom !== 'Global' && m.room !== currentRoom) return false;
      if (q) {
        const matchesText = m.text.toLowerCase().includes(q);
        const matchesUser = m.user.toLowerCase().includes(q);
        const matchesAnime = m.animeAttachment?.title?.toLowerCase().includes(q);
        if (!matchesText && !matchesUser && !matchesAnime) return false;
      }
      return true;
    });
  }, [messages, mutedUsers, currentRoom, searchQuery]);

  const onlineParticipants = useMemo(() => {
    const map = new Map<string, { name: string; avatar?: string; role: string; isSelf?: boolean }>();
    if (user) {
      map.set(verifiedUsername.toLowerCase(), {
        name: verifiedUsername,
        avatar: user.avatar,
        role: user.isAdmin ? 'Admin' : activeRoomConfig.shortTag,
        isSelf: true,
      });
    }
    for (const m of messages) {
      const key = m.user.toLowerCase();
      if (!map.has(key) && !mutedUsers.includes(m.user)) {
        map.set(key, {
          name: m.user,
          avatar: m.avatar,
          role: activeRoomConfig.shortTag,
        });
      }
    }
    return Array.from(map.values()).slice(0, 12);
  }, [user, verifiedUsername, messages, mutedUsers, activeRoomConfig.shortTag]);

  const connectionBadge = () => {
    const styles: Record<ConnectionState, string> = {
      Connected: 'bg-emerald-500/12 text-[#34D399] border-emerald-500/30',
      Connecting: 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
      Reconnecting: 'bg-amber-500/12 text-[#F9C876] border-amber-500/30',
      Offline: 'bg-red-500/12 text-[#F87171] border-red-500/30',
    };
    const label = connectionState === 'Connected' ? 'Live' : connectionState;
    return (
      <span
        data-testid="chat-connection-state"
        className={`inline-flex items-center gap-1 px-2 h-[24px] rounded-full border text-[10px] font-bold whitespace-nowrap shrink-0 ${styles[connectionState]}`}
      >
        {connectionState === 'Offline' ? (
          <WifiOff className="w-2.5 h-2.5 shrink-0" />
        ) : connectionState === 'Connected' ? (
          <span className="w-1.5 h-1.5 rounded-full bg-[#34D399] shrink-0" />
        ) : (
          <Wifi className="w-2.5 h-2.5 shrink-0" />
        )}
        <span>{label}</span>
      </span>
    );
  };

  const getInitials = (name: string) => {
    const clean = String(name || 'AF').replace(/^@+/, '').trim();
    return clean.slice(0, 2).toUpperCase();
  };

  const roomInfoPanelContent = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)]">
      <div className="px-3.5 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Info className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span className="text-[13px] font-bold truncate">Room Info &amp; Members</span>
        </div>
        <button
          type="button"
          onClick={() => setIsInfoDrawerOpen(false)}
          aria-label="Close Room Info Drawer"
          data-testid="close-room-info-drawer"
          className="w-7 h-7 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-[12px]">
        {/* About Room */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
          <div className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--text-primary)]">
            <Hash className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>{activeRoomDisplay}</span>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
            {activeRoomConfig.description}
          </p>
        </div>

        {/* Pinned Notice */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            <Pin className="w-3.5 h-3.5" />
            <span>Pinned Notice</span>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)] leading-relaxed">
            {activeRoomConfig.pinnedNotice}
          </p>
        </div>

        {/* Community Guidelines */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#34D399]">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Community Rules</span>
          </div>
          <ul className="space-y-1.5 text-[11px] text-[var(--text-secondary)] leading-relaxed">
            <li>1. Respect all Indian regional dub fans &amp; voice artists.</li>
            <li>2. Always enable 👁️ Spoiler Mode before posting plot twists.</li>
            <li>3. Share only official streaming links (Crunchyroll, Netflix, JioHotstar, Muse, Ani-One).</li>
          </ul>
        </div>

        {/* Active / Online Members */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              <Users className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Active in #{activeRoomDisplay}</span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-[10px] font-bold text-[#34D399] tabular-nums">
              {Math.max(1, onlineParticipants.length)} online
            </span>
          </div>

          <div className="space-y-1.5">
            {onlineParticipants.length > 0 ? (
              onlineParticipants.map((member) => (
                <button
                  key={member.name}
                  type="button"
                  onClick={() => onSelectUserHandle?.(member.name)}
                  className="w-full px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/40 border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="relative shrink-0">
                      <div className="w-7 h-7 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[10px] font-bold text-[var(--accent-hover)]">
                        {getInitials(member.name)}
                      </div>
                      <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#34D399] ring-2 ring-[var(--bg-elevated)]" />
                    </div>
                    <span className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
                      {member.name}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-semibold text-[var(--text-secondary)] shrink-0">
                    {member.isSelf ? 'You' : member.role}
                  </span>
                </button>
              ))
            ) : (
              <div className="px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
                Connected to #{activeRoomDisplay} live room presence.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const chatWindow = (
    <div
      className={
        embedded
          ? 'relative w-full h-full flex-1 min-h-0 bg-[var(--bg-surface)] flex overflow-hidden'
          : 'fixed bottom-20 right-4 z-50 w-[360px] max-w-[calc(100vw-32px)] h-[500px] rounded-[16px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl flex overflow-hidden'
      }
    >
      {/* Main Chat Column */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {/* 1. Compact Single-Row Room Header */}
        <div className="px-3 py-2 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          {/* Left: # Room Name + Online Status Badge */}
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-primary)] shrink-0">
              <Hash className="w-4 h-4" />
            </span>
            <h1
              data-testid="chat-active-room-heading"
              className="text-[15px] font-bold text-[var(--text-primary)] leading-tight truncate"
            >
              {activeRoomDisplay}
            </h1>
            {connectionBadge()}
          </div>

          {/* Right: In-Chat Search (🔍) + Spoiler Shield Pill + Room Info Drawer (ⓘ) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsSearchOpen((prev) => {
                  if (prev) setSearchQuery('');
                  return !prev;
                });
              }}
              aria-label="Toggle in-chat search"
              aria-expanded={isSearchOpen}
              data-testid="chat-search-toggle"
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                isSearchOpen || searchQuery
                  ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/40'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleToggleSpoilerShield}
              aria-label="Toggle Spoiler Shield"
              className={`h-[30px] px-2.5 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                spoilerShield
                  ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/35'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
              }`}
            >
              {spoilerShield ? <EyeOff className="w-3 h-3 shrink-0" /> : <Eye className="w-3 h-3 shrink-0" />}
              <span>{spoilerShield ? 'Spoiler ON' : 'Spoiler OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsInfoDrawerOpen((prev) => !prev)}
              aria-label="Toggle Room Info Drawer"
              aria-expanded={isInfoDrawerOpen}
              data-testid="chat-room-info-toggle"
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                isInfoDrawerOpen
                  ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border-[var(--accent-primary)]/40'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Info className="w-3.5 h-3.5" />
            </button>

            {!embedded && (
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label="Close live chat"
                className="w-8 h-8 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Toggleable In-Chat Search Bar */}
        {isSearchOpen && (
          <div
            data-testid="chat-search-bar"
            className="px-3 py-1.5 bg-[var(--bg-elevated)]/90 border-b border-[var(--border-subtle)] flex items-center gap-2 shrink-0"
          >
            <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search messages in #${activeRoomDisplay}...`}
              aria-label="Filter messages in room"
              data-testid="chat-search-input"
              className="flex-1 bg-transparent text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            {searchQuery && (
              <span className="text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums shrink-0">
                {visibleMessages.length} matches
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setIsSearchOpen(false);
              }}
              aria-label="Close search filter"
              className="w-6 h-6 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 2. Mobile Horizontal Scrollable Room Pill Strip (< lg) */}
        <div
          role="tablist"
          aria-label="Select chat room"
          data-testid="chat-room-pill-strip"
          className="lg:hidden px-3 py-1.5 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0"
        >
          {ROOM_TABS.map((room) => {
            const active = currentRoom === room.id;
            const roomLabel = t(room.key, room.fallback);
            return (
              <button
                key={room.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleRoomChange(room.id)}
                className={`h-[30px] px-3 rounded-full text-[12px] font-semibold whitespace-nowrap border inline-flex items-center gap-1 transition-all duration-150 shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className={active ? 'opacity-90' : 'text-[var(--accent-primary)]'}>#</span>
                <span>{roomLabel}</span>
              </button>
            );
          })}
        </div>

        {/* 3. 1-Line Collapsible Pinned Strip */}
        {showRulesNotice && (
          <div
            data-testid="chat-rules-notice"
            className="px-3 py-1 bg-[var(--bg-elevated)]/65 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] shrink-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Pin className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
              <span className="truncate">
                <strong className="font-semibold text-[var(--text-primary)]">Pinned:</strong>{' '}
                Respectful regional discussion • Tag spoilers • No piracy links
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowRulesNotice(false)}
              aria-label="Dismiss community guidelines"
              data-testid="dismiss-chat-rules"
              className="w-6 h-6 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {chatError && (
          <div
            role="alert"
            className="px-3.5 py-1.5 bg-red-500/10 border-b border-red-500/30 flex items-center justify-between gap-2 text-[12px] text-[#F87171] shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{chatError}</span>
            </div>
            <button
              type="button"
              onClick={() => setChatError(null)}
              aria-label="Dismiss chat error"
              className="w-6 h-6 rounded-lg hover:bg-red-500/15 flex items-center justify-center shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 4. Rich Anime Message Feed / Empty State */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-2">
          {visibleMessages.length > 0 ? (
            visibleMessages.map((msg, idx) => {
              const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
              const isGroupedWithPrev =
                Boolean(prevMsg) &&
                prevMsg?.user === msg.user &&
                prevMsg?.timestamp === msg.timestamp;
              const isSpoiler = isChatMessageSpoiler(msg);
              const rawDisplayText = isSpoiler ? stripSpoilerMarker(msg.text) : msg.text;
              const { replyUser: parsedReplyUser, cleanBody } = extractReplyPrefix(rawDisplayText);
              const effectiveReplyUser = msg.replyToUser || parsedReplyUser;
              const cleanText = msg.replyToUser ? rawDisplayText : cleanBody;
              const isBlurred = isSpoiler && spoilerShield && !revealedSpoilers[msg.id];
              const roleBadge = msg.isAdmin
                ? 'Admin'
                : msg.isSelf
                  ? 'You'
                  : activeRoomConfig.shortTag;
              const msgReactionMap = messageReactions[msg.id] || {};
              const activeReactionEntries = Object.entries(msgReactionMap).filter(
                ([, val]) => val.count > 0
              );

              return (
                <div
                  key={msg.id}
                  data-testid="chat-message-bubble"
                  className={`group flex items-start gap-2.5 ${
                    msg.isSelf ? 'flex-row-reverse' : 'flex-row'
                  } ${isGroupedWithPrev ? 'mt-0.5' : 'mt-2'}`}
                >
                  {/* Crisp Avatar (Hidden for consecutive grouped messages to keep layout sleek) */}
                  {isGroupedWithPrev ? (
                    <div className="w-8 shrink-0" aria-hidden="true" />
                  ) : msg.avatar ? (
                    <button
                      type="button"
                      onClick={() => onSelectUserHandle?.(msg.user)}
                      aria-label={`Open @${msg.user} profile`}
                      className="shrink-0 mt-0.5 cursor-pointer"
                    >
                      <img
                        src={msg.avatar}
                        alt={msg.user}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-full object-cover border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] transition-colors"
                      />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectUserHandle?.(msg.user)}
                      aria-label={`Open @${msg.user} profile`}
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 border cursor-pointer transition-colors hover:border-[var(--accent-primary)] ${
                        msg.isSelf
                          ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-hover)] border-[var(--accent-primary)]/40'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)]'
                      }`}
                    >
                      {getInitials(msg.user)}
                    </button>
                  )}

                  {/* Message Column (Bubble + Reactions Strip) */}
                  <div
                    className={`max-w-[84%] sm:max-w-[76%] flex flex-col ${
                      msg.isSelf ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`w-full rounded-2xl px-3.5 py-2 border transition-colors ${
                        msg.isSelf
                          ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/35 rounded-tr-sm'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] rounded-tl-sm'
                      }`}
                    >
                      {/* Top Author Header */}
                      {!isGroupedWithPrev && (
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                            <button
                              type="button"
                              onClick={() => onSelectUserHandle?.(msg.user)}
                              className="text-[13px] font-bold text-[var(--text-primary)] hover:text-[var(--accent-hover)] truncate cursor-pointer transition-colors"
                            >
                              {msg.user.startsWith('@') ? msg.user : `@${msg.user}`}
                            </button>
                            <span
                              className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold leading-none ${
                                msg.isAdmin
                                  ? 'bg-amber-500/15 border-amber-500/35 text-[#F9C876]'
                                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {roleBadge}
                            </span>
                            {isSpoiler && (
                              <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold text-[#F9C876] leading-none">
                                SPOILER
                              </span>
                            )}
                            <span className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                              {msg.timestamp}
                            </span>
                          </div>

                          {/* Interactive Action Bar: Reply (↩), Quick React (😊), More Menu (⋮) */}
                          <div className="relative flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Reply to ${msg.user}`}
                              title={`Reply to ${msg.user}`}
                              onClick={() =>
                                setReplyTarget({
                                  id: msg.numericId,
                                  user: msg.user,
                                  text: cleanText,
                                })
                              }
                              className="w-6 h-6 rounded-md hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-hover)] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              aria-label={`React to ${msg.user}`}
                              title="Add emoji reaction"
                              onClick={() =>
                                setActiveReactionPickerId((prev) =>
                                  prev === msg.id ? null : msg.id
                                )
                              }
                              className="w-6 h-6 rounded-md hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-hover)] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Smile className="w-3.5 h-3.5" />
                            </button>

                            {!msg.isSelf && (
                              <button
                                type="button"
                                aria-label={`Report User or Block User ${msg.user}`}
                                title={`Report User / Block User ${msg.user}`}
                                onClick={() => handleReportOrMute(msg.user)}
                                className="w-6 h-6 rounded-md hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[#F87171] flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Flag className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              aria-label={`More actions for ${msg.user} message`}
                              onClick={() =>
                                setActiveMoreMenuId((prev) => (prev === msg.id ? null : msg.id))
                              }
                              className="w-6 h-6 rounded-md hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <MoreVertical className="w-3.5 h-3.5" />
                            </button>

                            {/* Quick Emoji Reaction Popover */}
                            {activeReactionPickerId === msg.id && (
                              <div className="absolute right-0 top-7 z-30 px-1.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-lg flex items-center gap-1">
                                {QUICK_REACTION_EMOJIS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => handleToggleReaction(msg.id, emoji)}
                                    className="w-6 h-6 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[13px] cursor-pointer"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* More Menu (Copy Text / Report Message) */}
                            {activeMoreMenuId === msg.id && (
                              <div className="absolute right-0 top-7 z-30 w-36 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-lg p-1 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(cleanText)}
                                  className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-left flex items-center gap-2 text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Copy className="w-3 h-3 text-[var(--text-secondary)]" />
                                  <span>Copy text</span>
                                </button>
                                {!msg.isSelf && (
                                  <button
                                    type="button"
                                    onClick={() => handleReportOrMute(msg.user)}
                                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-red-500/10 text-left flex items-center gap-2 text-[#F87171] cursor-pointer"
                                  >
                                    <Flag className="w-3 h-3" />
                                    <span>Report message</span>
                                  </button>
                                )}
                                {user?.isAdmin && (
                                  <button
                                    type="button"
                                    data-testid="admin-delete-chat-msg"
                                    onClick={() => handleAdminDeleteMessage(msg)}
                                    className="w-full px-2.5 py-1.5 rounded-lg hover:bg-red-500/15 text-left flex items-center gap-2 text-[#F87171] font-semibold cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Delete (Admin)</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Quoted Reply Strip Inside Bubble */}
                      {effectiveReplyUser && (
                        <div className="mb-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] truncate flex items-center gap-1">
                          <Reply className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                          <span className="font-bold text-[var(--accent-hover)]">
                            @{effectiveReplyUser}
                          </span>
                          {msg.replyToText ? (
                            <span className="truncate">: {msg.replyToText}</span>
                          ) : null}
                        </div>
                      )}

                      {/* Message Text with Spoiler Blur Card */}
                      {cleanText && (
                        isBlurred ? (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedSpoilers((prev) => ({ ...prev, [msg.id]: true }))
                            }
                            aria-label="Spoiler — Tap to reveal"
                            data-testid="chat-spoiler-blur-card"
                            className="group relative w-full text-left rounded-xl py-1.5 px-2.5 bg-[var(--bg-surface)]/80 border border-[var(--border-subtle)] cursor-pointer"
                          >
                            <p className="text-[13px] text-[var(--text-primary)] leading-relaxed break-words blur-[5px] select-none">
                              {cleanText}
                            </p>
                            <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 text-[11px] font-bold text-[var(--accent-hover)]">
                              <Eye className="w-3 h-3" />
                              <span>Spoiler — Tap to reveal</span>
                            </span>
                          </button>
                        ) : (
                          <p className="text-[13.5px] text-[var(--text-primary)] leading-relaxed break-words">
                            {cleanText}
                          </p>
                        )
                      )}

                      {/* Attached Mini Anime Share Card */}
                      {msg.animeAttachment && (
                        <div
                          data-testid="chat-message-anime-card"
                          onClick={() => handleOpenAttachedAnime(msg.animeAttachment!)}
                          className="mt-2 p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 flex items-center gap-2.5 transition-colors cursor-pointer"
                        >
                          {msg.animeAttachment.image ? (
                            <img
                              src={msg.animeAttachment.image}
                              alt={msg.animeAttachment.title}
                              referrerPolicy="no-referrer"
                              className="w-10 h-14 rounded-lg object-cover shrink-0 border border-[var(--border-subtle)]"
                            />
                          ) : (
                            <div className="w-10 h-14 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                              <Film className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-bold text-[var(--text-primary)] truncate">
                              {msg.animeAttachment.title}
                            </div>
                            <div className="text-[10px] text-[var(--text-secondary)] mt-0.5">
                              {msg.animeAttachment.year ? `${msg.animeAttachment.year} • ` : ''}
                              Official India Dub
                            </div>
                            {msg.animeAttachment.languages &&
                              msg.animeAttachment.languages.length > 0 && (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {msg.animeAttachment.languages.slice(0, 3).map((lang) => (
                                    <span
                                      key={lang}
                                      className="px-1.5 py-0.5 rounded bg-[var(--accent-primary)]/12 text-[9px] font-bold text-[var(--accent-hover)] leading-none"
                                    >
                                      {lang}
                                    </span>
                                  ))}
                                </div>
                              )}
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                        </div>
                      )}

                      {/* Per-Message Delivery State */}
                      {msg.deliveryState === 'sending' && (
                        <div className="mt-1 text-[10px] text-[var(--text-secondary)] flex items-center gap-1">
                          <RefreshCw className="w-2.5 h-2.5 animate-spin text-[var(--accent-primary)]" />
                          <span>{t('community:sending', 'Sending…')}</span>
                        </div>
                      )}

                      {msg.deliveryState === 'failed' && (
                        <div className="mt-2 pt-1.5 border-t border-red-500/20 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#F87171] flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>{t('community:failedToSend', 'Failed to send')}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRetryMessage(msg)}
                            className="px-2.5 py-0.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-[#F87171] border border-red-500/30 text-[11px] font-bold cursor-pointer"
                          >
                            {t('community:retry', 'Retry')}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Quick Emoji Reaction Pills Strip Under Bubble */}
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {activeReactionEntries.map(([emoji, data]) => (
                        <button
                          key={emoji}
                          type="button"
                          data-testid="chat-reaction-pill"
                          onClick={() => handleToggleReaction(msg.id, emoji)}
                          className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                            data.reacted
                              ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--accent-hover)]'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <span>{emoji}</span>
                          <span className="tabular-nums">{data.count}</span>
                        </button>
                      ))}
                      {QUICK_REACTION_EMOJIS.slice(0, 3).map((emoji) =>
                        !msgReactionMap[emoji] ? (
                          <button
                            key={`quick_${emoji}`}
                            type="button"
                            onClick={() => handleToggleReaction(msg.id, emoji)}
                            aria-label={`React with ${emoji}`}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 rounded-full bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] transition-opacity cursor-pointer"
                          >
                            {emoji}
                          </button>
                        ) : null
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div
              data-testid="chat-empty-state"
              className="h-full min-h-[190px] flex flex-col items-center justify-center text-center px-4 py-3 text-[var(--text-secondary)]"
            >
              <div className="w-12 h-12 rounded-2xl bg-[var(--accent-primary)]/12 border border-[var(--accent-primary)]/30 flex items-center justify-center mb-2.5 shadow-[0_0_28px_rgba(124,92,255,0.22)]">
                <MessageSquare className="w-6 h-6 text-[var(--accent-primary)]" />
              </div>
              <p className="text-[15px] font-bold text-[var(--text-primary)]">
                Welcome to #{activeRoomDisplay}
              </p>
              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 max-w-[290px]">
                {activeRoomConfig.description}
              </p>

              {/* 3 Tappable Quick-Prompt Chips */}
              <div
                data-testid="chat-starter-topics"
                className="mt-3 flex flex-wrap items-center justify-center gap-1.5 max-w-[350px]"
              >
                {starterTopics.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    data-testid="chat-starter-chip"
                    onClick={() => handleStarterTopicClick(topic)}
                    className="px-3 py-1.5 rounded-full bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)]/15 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                    <span>&ldquo;{topic}&rdquo;</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Anime Mention / Card Attach Popover Sheet */}
        {isAnimePickerOpen && (
          <div
            data-testid="chat-anime-picker"
            className="px-3 py-2.5 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] space-y-2 shrink-0 max-h-[210px] flex flex-col"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--accent-primary)]">
                <Film className="w-3.5 h-3.5" />
                <span>Attach Anime Share Card</span>
              </div>
              <button
                type="button"
                onClick={() => setIsAnimePickerOpen(false)}
                aria-label="Close anime picker"
                className="w-6 h-6 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 pointer-events-none" />
              <input
                type="text"
                value={animeSearchQuery}
                onChange={(e) => setAnimeSearchQuery(e.target.value)}
                placeholder="Search anime title or dub language..."
                aria-label="Search anime to attach"
                data-testid="chat-anime-picker-input"
                className="w-full h-[32px] pl-8 pr-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="overflow-y-auto space-y-1 pr-1">
              {filteredPickerAnime.map((item) => (
                <button
                  key={`${item.id}_${item.title}`}
                  type="button"
                  data-testid="chat-anime-picker-option"
                  onClick={() => {
                    setAttachedAnime(item);
                    setIsAnimePickerOpen(false);
                    setAnimeSearchQuery('');
                    inputRef.current?.focus();
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--accent-primary)]/12 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-bold text-[var(--text-primary)] truncate">
                      {item.title}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      {item.year ? `${item.year} • ` : ''}
                      {(item.languages || []).join(', ') || 'Indian Dub'}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--accent-primary)]/15 text-[10px] font-bold text-[var(--accent-hover)] shrink-0">
                    Attach
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Quick Emoji Bar Strip (Toggleable above composer) */}
        {isEmojiBarOpen && (
          <div
            data-testid="chat-emoji-picker-strip"
            className="px-3 py-1.5 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-between gap-1 overflow-x-auto no-scrollbar shrink-0"
          >
            <div className="flex items-center gap-1">
              {COMPOSER_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  data-testid="chat-emoji-option"
                  onClick={() => handleAppendEmoji(emoji)}
                  className="w-8 h-8 rounded-full hover:bg-[var(--bg-surface)] flex items-center justify-center text-[15px] transition-transform active:scale-95 cursor-pointer shrink-0"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setIsEmojiBarOpen(false)}
              aria-label="Close emoji bar"
              className="w-6 h-6 rounded-full hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Typing Indicator Slot (Ready for WebSocket typing events & active composition feedback) */}
        {inputText.trim().length > 0 && (
          <div
            data-testid="chat-typing-indicator"
            className="px-3.5 py-1 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex items-center gap-2 text-[11px] text-[var(--text-secondary)] shrink-0"
          >
            <span className="inline-flex items-center gap-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] animate-bounce" />
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] animate-bounce [animation-delay:120ms]" />
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] animate-bounce [animation-delay:240ms]" />
            </span>
            <span className="truncate">
              <strong className="font-semibold text-[var(--text-primary)]">{verifiedUsername}</strong> is typing in #{activeRoomDisplay}…
            </span>
          </div>
        )}

        {/* Active Reply / Anime Attachment / Spoiler Mode Preview Bar */}
        {(replyTarget || attachedAnime || isSpoilerDraft) && (
          <div className="px-3 py-1.5 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
              {isSpoilerDraft && (
                <span
                  data-testid="chat-spoiler-mode-pill"
                  className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)]/18 border border-[var(--accent-primary)]/40 text-[var(--accent-hover)] font-bold inline-flex items-center gap-1 shrink-0"
                >
                  <EyeOff className="w-3 h-3" />
                  <span>Spoiler mode ON</span>
                </span>
              )}

              {replyTarget && (
                <div
                  data-testid="chat-reply-preview"
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] max-w-full truncate"
                >
                  <Reply className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                  <span className="truncate">
                    {t('community:replyingTo', {
                      user: `@${replyTarget.user}`,
                      defaultValue: `Replying to @${replyTarget.user}`,
                    })}
                    : {replyTarget.text}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(null)}
                    aria-label="Cancel reply"
                    className="ml-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {attachedAnime && (
                <div
                  data-testid="chat-attachment-preview"
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[var(--text-primary)] max-w-full truncate"
                >
                  <Film className="w-3 h-3 text-[var(--accent-primary)] shrink-0" />
                  <span className="font-bold truncate">{attachedAnime.title}</span>
                  {attachedAnime.year && (
                    <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                      ({attachedAnime.year})
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setAttachedAnime(null)}
                    aria-label="Remove attached anime card"
                    data-testid="clear-attached-anime"
                    className="ml-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5. Advanced Pinned Composer Bar (🎬 Anime Share + 👁️ Spoiler + 😊 Emoji + Input + Send) */}
        <form
          onSubmit={handleSendMessage}
          data-testid="chat-pinned-composer"
          className="px-2.5 py-2 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center gap-1.5 shrink-0"
        >
          {/* 🎬 Anime Mention / Card Attach Button */}
          <button
            type="button"
            onClick={() => {
              setIsAnimePickerOpen((prev) => !prev);
              setIsEmojiBarOpen(false);
            }}
            aria-label="Attach Anime Share Card"
            aria-expanded={isAnimePickerOpen}
            title="Attach Anime Share Card"
            data-testid="chat-anime-attach-toggle"
            className={`w-9 h-9 min-w-[36px] min-h-[36px] rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isAnimePickerOpen || attachedAnime
                ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-hover)] border-[var(--accent-primary)]/45'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Film className="w-4 h-4" />
          </button>

          {/* 👁️ Spoiler Toggle Button */}
          <button
            type="button"
            onClick={() => setIsSpoilerDraft((prev) => !prev)}
            aria-label="Toggle spoiler tag for message"
            aria-pressed={isSpoilerDraft}
            title={isSpoilerDraft ? 'Spoiler mode ON' : 'Mark message as spoiler'}
            data-testid="chat-spoiler-tag-toggle"
            className={`w-9 h-9 min-w-[36px] min-h-[36px] rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isSpoilerDraft
                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <EyeOff className="w-4 h-4" />
          </button>

          {/* 😊 Quick Emoji Bar Toggle Button */}
          <button
            type="button"
            onClick={() => {
              setIsEmojiBarOpen((prev) => !prev);
              setIsAnimePickerOpen(false);
            }}
            aria-label="Toggle quick emoji bar"
            aria-expanded={isEmojiBarOpen}
            title="Quick anime emojis"
            data-testid="chat-emoji-bar-toggle"
            className={`w-9 h-9 min-w-[36px] min-h-[36px] rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isEmojiBarOpen
                ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-hover)] border-[var(--accent-primary)]/45'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Smile className="w-4 h-4" />
          </button>

          {/* Center Message Input Pill */}
          <div className="relative flex-1 min-w-0 flex items-center">
            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                isSpoilerDraft
                  ? '[Spoiler] Write a message...'
                  : t('community:composerPlaceholder', 'Write a message...')
              }
              aria-label="Chat message input"
              data-testid="chat-message-input"
              className="w-full h-[38px] pl-3.5 pr-3 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
            />
          </div>

          {/* Right Glowing Send Button */}
          <button
            type="submit"
            disabled={!inputText.trim() && !attachedAnime && Boolean(user)}
            onClick={() => {
              if (!user && !inputText.trim() && !attachedAnime) {
                onOpenAuth();
              }
            }}
            aria-label={t('community:send', 'Send')}
            data-testid="chat-send-button"
            className="w-9 h-9 min-w-[36px] min-h-[36px] rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-[var(--accent-on-primary)] flex items-center justify-center shrink-0 shadow-[0_0_16px_rgba(124,92,255,0.35)] transition-colors cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* 6. Desktop 3rd-Column Room Info Panel & Mobile Slide-Over Room Info Drawer */}
      {isInfoDrawerOpen && (
        <>
          {/* Desktop Right Column (1024px+) */}
          <aside
            aria-label="Room info and members panel"
            data-testid="chat-room-info-drawer"
            className="hidden lg:flex lg:w-[272px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            {roomInfoPanelContent}
          </aside>

          {/* Mobile Slide-Over Drawer (<1024px) */}
          <div className="lg:hidden absolute inset-0 z-40 flex justify-end">
            <div
              onClick={() => setIsInfoDrawerOpen(false)}
              className="fixed inset-0 bg-black/50 backdrop-blur-xs"
              aria-hidden="true"
            />
            <aside
              aria-label="Mobile room info drawer"
              data-testid="chat-room-info-drawer-mobile"
              className="relative z-10 w-[84%] max-w-[310px] h-full border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl flex flex-col"
            >
              {roomInfoPanelContent}
            </aside>
          </div>
        </>
      )}
    </div>
  );

  if (embedded) return chatWindow;

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Open Community Chat"
          className="fixed bottom-20 right-4 z-40 min-h-[44px] px-4 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-bold text-[13px] shadow-lg flex items-center gap-2"
        >
          <MessageSquare className="w-4 h-4" />
          <span>Chat</span>
        </button>
      )}
      {isOpen && chatWindow}
    </>
  );
};


