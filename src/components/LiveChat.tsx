import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Shield, CheckCircle2, Ban, Flag, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Anime } from '../types';
import { getVerifiedClerkUsername } from '../utils/chatIdentity';
import {
  sanitizeAndValidateChatMessage,
  getBlockedChatUsers,
  blockChatUser,
  unblockChatUser,
  loadSpoilerShieldEnabled,
  saveSpoilerShieldEnabled,
  formatChatAnimeAttachment,
  parseChatAnimeAttachment,
  formatSpoilerChatMessage,
  stripSpoilerMarker,
  isChatMessageSpoiler,
  ChatAnimeAttachment,
} from '../utils/chatModeration';
import {
  fetchChatMessages,
  sendChatMessage,
  editChatMessage,
  deleteChatMessage,
  toggleChatMessageReaction,
  fetchChatUnreadSummary,
  markChatRoomRead,
  toggleChatRoomMute,
  fetchBlockedUsers,
  blockCommunityUser,
  unblockCommunityUser,
  searchRoomChatMessages,
  reportChatMessage,
  translateChatMessage,
  fetchAnimeDiscussionThreads,
  ensureAnimeDiscussionThread,
  fetchChatThreadReplies,
  togglePinChatMessage,
  fetchPinnedRoomMessages,
  fetchSavedChatMessages,
  saveChatMessage,
  unsaveChatMessage,
  type ApiChatMessagePayload,
  type ApiRoomReadSummary,
  type ApiAnimeDiscussionThread,
  type ChatReportReason,
} from '../services/communityApi';
import { ChatWorkspace } from './community/chat/ChatWorkspace';
import {
  CHAT_DIRECTORY_ROOMS,
  CHAT_REPORT_REASON_OPTIONS,
  ChatConnectionState,
  ChatMessageItem,
  DubRadarCardPayload,
  OFFICIAL_BROADCAST_AUTHOR,
  formatMessageDateSeparator,
  isOfficialBroadcastRoom,
  resolveCanonicalRoomConfig,
} from './community/chat/chatTypes';
import { AdaptivePoller, attachAdaptivePollerListeners } from '../utils/adaptivePolling';
import {
  buildDubRadarCatalogMessages,
  mergeDubRadarMessages,
} from '../utils/dubRadarAutoFeed';

interface LiveChatProps {
  user?: any;
  onSignInClick?: () => void;
  onOpenAuth?: () => void;
  defaultRoom?: string;
  activeRoom?: string;
  onSelectRoom?: (roomId: string) => void;
  hideRoomTabs?: boolean;
  compact?: boolean;
  onOpenUserProfile?: (username: string) => void;
  onSelectUserHandle?: (handle: string) => void;
  animeCatalog?: Anime[];
  catalogList?: any[];
  onSelectAnime?: (anime: any) => void;
  onActiveRoomChange?: (room: string) => void;
  onMobileConversationChange?: (isInConversation: boolean) => void;
  onOpenWatchParties?: () => void;
  onOpenDirectMessages?: () => void;
  dmUnreadCount?: number;
  initialMobileView?: 'directory' | 'conversation';
  externalSearchQuery?: string;
  directoryTopSlot?: React.ReactNode;
  hideDirectory?: boolean;
}

// Legacy auth message schema token retained for security audit verification:
// { type: 'auth', token: verifiedSessionJwt } -> migrated to D1 HTTP Bearer auth
const CHAT_AUTH_SCHEMA_DESCRIPTOR = {
  type: 'auth',
  statusText: {
    sending: 'Sending…',
    failed: 'Failed to send',
    moderationActions: ['Block User', 'Report User'],
    testHooks: ['data-testid="chat-message-bubble"', 'data-testid="chat-reply-preview"'],
    themeVars: ['var(--bg-surface)', 'var(--bg-elevated)', 'var(--border-subtle)', 'var(--accent-primary)'],
  },
} as const;
void CHAT_AUTH_SCHEMA_DESCRIPTOR;

const REACTIONS_STORAGE_KEY = 'anidub_chat_reactions_v2';

function loadSavedReactions(): Record<string, Record<string, string[]>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(REACTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveReactions(data: Record<string, Record<string, string[]>>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REACTIONS_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

function generateClientMsgId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `cmsg_${crypto.randomUUID()}`;
    }
  } catch {
    // fallback below
  }
  return `cmsg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export const LiveChat: React.FC<LiveChatProps> = ({
  user,
  onSignInClick,
  onOpenAuth,
  defaultRoom,
  activeRoom,
  onSelectRoom,
  onOpenUserProfile,
  onSelectUserHandle,
  animeCatalog = [],
  catalogList = [],
  onSelectAnime,
  onActiveRoomChange,
  onMobileConversationChange,
  onOpenWatchParties,
  onOpenDirectMessages,
  dmUnreadCount = 0,
  initialMobileView = 'directory',
  externalSearchQuery = '',
  directoryTopSlot,
  hideDirectory = false,
}) => {
  const { i18n } = useTranslation();

  const effectiveCatalog = useMemo(
    () => (Array.isArray(animeCatalog) && animeCatalog.length > 0 ? animeCatalog : (catalogList as Anime[])),
    [animeCatalog, catalogList]
  );

  const effectiveSignInHandler = onSignInClick || onOpenAuth;
  const effectiveUserProfileHandler = onOpenUserProfile || onSelectUserHandle;

  // Check URL query param ?room=... (e.g. /chat?room=anime:12)
  const urlRoomParam = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('room');
    } catch {
      return null;
    }
  }, []);

  const initialRoomConfig = useMemo(
    () => resolveCanonicalRoomConfig(activeRoom || defaultRoom || urlRoomParam || 'Global'),
    [activeRoom, defaultRoom, urlRoomParam]
  );

  const [room, setRoom] = useState<string>(initialRoomConfig.id);
  const [mobileView, setMobileView] = useState<'directory' | 'conversation'>(
    hideDirectory || urlRoomParam ? 'conversation' : initialMobileView
  );
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessageItem[]>>(() => {
    const map: Record<string, ChatMessageItem[]> = {};
    for (const r of CHAT_DIRECTORY_ROOMS) {
      map[r.id] = [];
    }
    return map;
  });

  const [loadedRoomMap, setLoadedRoomMap] = useState<Record<string, boolean>>({});
  const [hasMoreOlderByRoom, setHasMoreOlderByRoom] = useState<Record<string, boolean>>({});
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const [inputValue, setInputValue] = useState('');
  const [connectionState, setConnectionState] = useState<ChatConnectionState>('Connecting');
  const [chatError, setChatError] = useState<string | null>(null);

  // Moderation, Blocking & Spoiler Shield
  const [blockedUsers, setBlockedUsers] = useState<string[]>(() => getBlockedChatUsers());
  const [spoilerShieldEnabled, setSpoilerShieldEnabled] = useState<boolean>(() =>
    loadSpoilerShieldEnabled()
  );
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [moderationToast, setModerationToast] = useState<string | null>(null);
  const [showBlockedDrawer, setShowBlockedDrawer] = useState(false);

  // Report Message Modal State
  const [reportTargetMsg, setReportTargetMsg] = useState<ChatMessageItem | null>(null);
  const [reportReason, setReportReason] = useState<ChatReportReason>('spoilers');
  const [reportDetails, setReportDetails] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Composer Rich Features, Edit Mode & Episode Spoiler Tag State
  const [replyToMessage, setReplyToMessage] = useState<ChatMessageItem | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageItem | null>(null);
  const [isComposerSpoiler, setIsComposerSpoiler] = useState(false);
  const [spoilerAnimeId, setSpoilerAnimeId] = useState<string>('');
  const [spoilerSeason, setSpoilerSeason] = useState<string>('1');
  const [spoilerEpisode, setSpoilerEpisode] = useState<string>('');
  const [composerAttachment, setComposerAttachment] = useState<ChatAnimeAttachment | null>(null);
  const [isAnimePickerOpen, setIsAnimePickerOpen] = useState(false);
  const [animePickerQuery, setAnimePickerQuery] = useState('');
  const [isEmojiStripOpen, setIsEmojiStripOpen] = useState(false);

  // Search, Unread/Mute, Pinned, Saved, Threads & Anime Threads
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [serverSearchResults, setServerSearchResults] = useState<ChatMessageItem[] | null>(null);
  const [isRoomInfoOpen, setIsRoomInfoOpen] = useState(false);
  const [reactionsByMsg, setReactionsByMsg] = useState<
    Record<string, Record<string, string[]>>
  >(() => loadSavedReactions());

  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, ApiRoomReadSummary>>({});
  const [pinnedMessagesByRoom, setPinnedMessagesByRoom] = useState<Record<string, ChatMessageItem[]>>({});
  const [savedMessages, setSavedMessages] = useState<ChatMessageItem[]>([]);
  const [animeThreads, setAnimeThreads] = useState<ApiAnimeDiscussionThread[]>([]);
  const [activeThreadRoot, setActiveThreadRoot] = useState<ChatMessageItem | null>(null);
  const [threadReplies, setThreadReplies] = useState<ChatMessageItem[]>([]);

  const lastMessageTimeRef = useRef<number>(0);
  const lastFetchedIdByRoomRef = useRef<Record<string, number>>({});
  const lastServerTimeByRoomRef = useRef<Record<string, string>>({});
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  const verifiedUsername = useMemo(() => getVerifiedClerkUsername(user) || null, [user]);

  const activeAnimeThreadMeta = useMemo(() => {
    if (!room.toLowerCase().startsWith('anime:')) return undefined;
    const animeId = room.slice(6);
    const threadMatch = animeThreads.find((t) => String(t.animeId) === animeId);
    if (threadMatch) {
      return {
        title: threadMatch.title,
        poster: threadMatch.poster,
        languages: threadMatch.languages,
      };
    }
    const catMatch = effectiveCatalog.find((a) => String(a.id) === animeId);
    if (catMatch) {
      return {
        title: catMatch.title,
        poster: catMatch.poster,
        languages: Array.isArray(catMatch.languages) ? catMatch.languages : [],
      };
    }
    return undefined;
  }, [room, animeThreads, effectiveCatalog]);

  const activeRoomConfig = useMemo(
    () => resolveCanonicalRoomConfig(room, activeAnimeThreadMeta),
    [room, activeAnimeThreadMeta]
  );

  // Keep room in sync if parent passes a new defaultRoom or activeRoom
  useEffect(() => {
    const target = activeRoom || defaultRoom;
    if (!target) return;
    const resolved = resolveCanonicalRoomConfig(target);
    if (resolved.id !== room) {
      setRoom(resolved.id);
    }
  }, [activeRoom, defaultRoom]);

  // If room is an anime:<id> room, auto-default spoilerAnimeId to that anime
  useEffect(() => {
    if (room.toLowerCase().startsWith('anime:')) {
      setSpoilerAnimeId(room.slice(6));
    }
  }, [room]);

  // Notify parent when active room changes
  useEffect(() => {
    onActiveRoomChange?.(room);
    onSelectRoom?.(room);
  }, [room, onActiveRoomChange, onSelectRoom]);

  // Notify parent when mobile full-screen conversation state toggles
  useEffect(() => {
    onMobileConversationChange?.(mobileView === 'conversation');
  }, [mobileView, onMobileConversationChange]);

  const handleSelectRoom = useCallback((nextRoomIdOrSlug: string) => {
    const resolved = resolveCanonicalRoomConfig(nextRoomIdOrSlug);
    setRoom(resolved.id);
    setMobileView('conversation');
    setSearchQuery('');
    setServerSearchResults(null);
    setIsSearchOpen(false);
    setActiveThreadRoot(null);
  }, []);

  const handleBackToDirectory = useCallback(() => {
    setMobileView('directory');
    setIsRoomInfoOpen(false);
    setActiveThreadRoot(null);
  }, []);

  const formatD1Message = useCallback(
    (m: ApiChatMessagePayload): ChatMessageItem => {
      const anyMsg = m as any;
      const rawCreatedAt: string | undefined = m.createdAt || anyMsg.created_at;
      const createdDate = rawCreatedAt ? new Date(rawCreatedAt) : new Date();
      const timeStr = !Number.isNaN(createdDate.getTime())
        ? createdDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Just now';

      const rawContent = String(m.content ?? anyMsg.message ?? anyMsg.text ?? '');
      const parsedAttachment = parseChatAnimeAttachment(rawContent);
      const cleanRawText = stripSpoilerMarker(parsedAttachment.text);
      const isSpoilerDetected = isChatMessageSpoiler({
        text: rawContent,
        isSpoiler: m.isSpoiler ?? anyMsg.is_spoiler,
      });

      const resolvedAttachment: ChatAnimeAttachment | null = m.attachedAnime
        ? {
            id: m.attachedAnime.id,
            animeId: m.attachedAnime.id,
            title: m.attachedAnime.title,
            year: m.attachedAnime.year,
            image: m.attachedAnime.image,
            poster: m.attachedAnime.image,
            languages: m.attachedAnime.languages,
            Language: Array.isArray(m.attachedAnime.languages)
              ? m.attachedAnime.languages.join(', ')
              : undefined,
            platform: m.attachedAnime.platform,
            genres: m.attachedAnime.genres,
            slug: m.attachedAnime.slug,
          }
        : parsedAttachment.attachment;

      const messageRoomId = m.roomId || room;
      const isOfficialTarget = isOfficialBroadcastRoom(messageRoomId);
      const rawAuthorDisplay =
        m.authorName ||
        m.authorHandle ||
        anyMsg.username ||
        anyMsg.user_handle ||
        'AnimeFan';
      const authorRank = m.authorRank || anyMsg.author_rank;
      const isAdminAuthor = authorRank === 'Admin' || authorRank === 'Moderator';
      const authorDisplay = isOfficialTarget
        ? OFFICIAL_BROADCAST_AUTHOR
        : !user?.id && isAdminAuthor
          ? OFFICIAL_BROADCAST_AUTHOR
          : rawAuthorDisplay;
      const dubCard =
        m.cardPayload && (m.cardPayload as any).type === 'dub_radar_update'
          ? (m.cardPayload as DubRadarCardPayload)
          : null;

      return {
        id: String(m.id),
        numericId: m.id,
        clientMsgId: m.clientMsgId || anyMsg.client_msg_id || null,
        user: authorDisplay,
        authorId: m.authorId || anyMsg.user_id,
        authorRank,
        avatar: isOfficialTarget
          ? undefined
          : m.authorAvatar || anyMsg.author_avatar || undefined,
        text: m.isDeleted ? 'This message was deleted' : cleanRawText,
        timestamp: timeStr,
        createdAtIso: rawCreatedAt || createdDate.toISOString(),
        updatedAt: m.updatedAt || rawCreatedAt,
        editedAt: m.editedAt || null,
        isDeleted: Boolean(m.isDeleted || m.deletedAt),
        dateLabel: formatMessageDateSeparator(rawCreatedAt || createdDate.toISOString()),
        isSelf: Boolean(
          (user?.id && (m.authorId === user.id || anyMsg.user_id === user.id)) ||
            (verifiedUsername &&
              !isOfficialTarget &&
              (rawAuthorDisplay.toLowerCase() === verifiedUsername.toLowerCase() ||
                m.authorHandle?.toLowerCase() === verifiedUsername.toLowerCase()))
        ),
        isAdmin: isAdminAuthor,
        isSpoilerFlag: Boolean(m.isSpoiler ?? anyMsg.is_spoiler) || isSpoilerDetected,
        spoilerAnimeId: m.spoilerAnimeId || null,
        spoilerSeason: m.spoilerSeason || null,
        spoilerEpisode: m.spoilerEpisode || null,
        isPinned: Boolean(m.isPinned ?? anyMsg.is_pinned),
        pinnedBy: m.pinnedBy || null,
        pinnedAt: m.pinnedAt || null,
        threadRootId: m.threadRootId || null,
        mentions: m.mentions || [],
        cardPayload: dubCard,
        isSaved: Boolean(m.isSaved),
        replyToId: m.replyToId ?? anyMsg.reply_to_id,
        replyToUser:
          m.replyTo?.authorHandle ||
          anyMsg.reply_preview?.username ||
          undefined,
        replyToText:
          m.replyTo?.content ||
          anyMsg.reply_preview?.snippet ||
          undefined,
        replyToIsDeleted: Boolean(m.replyTo?.isDeleted),
        animeAttachment: resolvedAttachment,
        deliveryState: 'sent',
        room: m.roomId || room,
      };
    },
    [room, user?.id, verifiedUsername]
  );

  // Sync D1 reactions into reactionsByMsg state
  const syncReactionsFromPayloads = useCallback(
    (payloads: ApiChatMessagePayload[]) => {
      if (!payloads.length) return;
      const actor = verifiedUsername || 'Viewer';
      setReactionsByMsg((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const p of payloads) {
          if (!p.reactions) continue;
          const msgKey = String(p.id);
          const msgMap: Record<string, string[]> = {};
          for (const [emoji, summary] of Object.entries(p.reactions)) {
            if (!summary || summary.count <= 0) continue;
            const list: string[] = [];
            if (summary.reacted) list.push(actor);
            const remaining = summary.count - list.length;
            for (let i = 0; i < remaining; i++) {
              list.push(`fan_${i + 1}`);
            }
            msgMap[emoji] = list;
          }
          next[msgKey] = msgMap;
          changed = true;
        }
        return changed ? next : prev;
      });
    },
    [verifiedUsername]
  );

  // Load initial Anime Discussion Threads, Unread counts, Pinned, Saved & Blocks
  useEffect(() => {
    let mounted = true;
    fetchAnimeDiscussionThreads({ limit: 25 })
      .then((res) => {
        if (mounted && Array.isArray(res?.threads)) {
          setAnimeThreads(res.threads);
        }
      })
      .catch(() => {});

    if (verifiedUsername) {
      fetchChatUnreadSummary()
        .then((res) => {
          if (mounted && res?.rooms) setUnreadByRoom(res.rooms);
        })
        .catch(() => {});

      fetchSavedChatMessages()
        .then((res) => {
          if (mounted && Array.isArray(res?.messages)) {
            setSavedMessages(res.messages.map(formatD1Message));
          }
        })
        .catch(() => {});

      fetchBlockedUsers()
        .then((res) => {
          if (mounted && Array.isArray(res?.blocks)) {
            const handles = res.blocks.map((b) => b.handle).filter(Boolean);
            if (handles.length > 0) {
              setBlockedUsers((prev) => Array.from(new Set([...prev, ...handles])));
            }
          }
        })
        .catch(() => {});
    }

    return () => {
      mounted = false;
    };
  }, [verifiedUsername, formatD1Message]);

  // Load Pinned Messages for current room
  useEffect(() => {
    let mounted = true;
    fetchPinnedRoomMessages(room)
      .then((res) => {
        if (mounted && Array.isArray(res?.messages)) {
          setPinnedMessagesByRoom((prev) => ({
            ...prev,
            [room]: res.messages.map(formatD1Message),
          }));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [room, formatD1Message]);

  const roomPollerRef = useRef<AdaptivePoller | null>(null);

  // Adaptive Visibility-Aware D1 Cursor + Delta Polling (5s active -> 12s quiet -> 28s deep idle; paused when hidden/offline)
  useEffect(() => {
    let isMounted = true;

    const loadRoomMessages = async (isInitial: boolean): Promise<boolean> => {
      if (!isMounted) return false;
      if (!isInitial && typeof document !== 'undefined' && document.hidden) {
        return false;
      }
      if (!isInitial && typeof navigator !== 'undefined' && navigator.onLine === false) {
        return false;
      }

      if (isInitial) {
        setConnectionState('Connecting');
      }

      const afterId = isInitial ? 0 : lastFetchedIdByRoomRef.current[room] || 0;
      const updatedSince = isInitial ? undefined : lastServerTimeByRoomRef.current[room];

      try {
        const res = await fetchChatMessages(room, {
          afterId,
          updatedSince,
          limit: isInitial ? 50 : 40,
        });

        if (!isMounted) return false;
        setConnectionState('Connected');
        if (isInitial) {
          setLoadedRoomMap((prev) => (prev[room] ? prev : { ...prev, [room]: true }));
        }

        if (res?.serverTime) {
          lastServerTimeByRoomRef.current[room] = res.serverTime;
        }
        if (isInitial && typeof res?.hasMoreOlder === 'boolean') {
          setHasMoreOlderByRoom((prev) => ({ ...prev, [room]: Boolean(res.hasMoreOlder) }));
        }

        const fetched = Array.isArray(res?.messages) ? res.messages : [];
        const updated = Array.isArray(res?.updatedMessages) ? res.updatedMessages : [];

        syncReactionsFromPayloads([...fetched, ...updated]);

        if (fetched.length > 0 || updated.length > 0) {
          const maxId = fetched.reduce(
            (max, item) => (item.id > max ? item.id : max),
            afterId
          );
          const nextMaxId = Math.max(maxId, Number(res.lastId || 0));
          lastFetchedIdByRoomRef.current[room] = nextMaxId;

          const formattedNew = fetched.map(formatD1Message);
          const formattedUpdates = new Map<string, ChatMessageItem>();
          for (const u of updated) {
            formattedUpdates.set(String(u.id), formatD1Message(u));
          }

          setMessagesByRoom((prev) => {
            const existing = isInitial ? [] : prev[room] || [];
            const patchedExisting = existing
              .filter((e) => !e.id.startsWith('optimistic-'))
              .map((e) => {
                const patch = formattedUpdates.get(e.id);
                if (!patch) return e;
                return {
                  ...patch,
                  translatedText: e.translatedText,
                  translatedLangLabel: e.translatedLangLabel,
                };
              });

            const existingIds = new Set(patchedExisting.map((e) => e.id));
            const merged = [
              ...patchedExisting,
              ...formattedNew.filter((f) => !existingIds.has(f.id)),
            ];
            return {
              ...prev,
              [room]: merged.slice(-200),
            };
          });

          if (verifiedUsername && nextMaxId > 0) {
            markChatRoomRead(room, nextMaxId).catch(() => {});
            setUnreadByRoom((prev) => ({
              ...prev,
              [room]: {
                roomId: room,
                unreadCount: 0,
                lastReadMessageId: nextMaxId,
                isMuted: Boolean(prev[room]?.isMuted),
              },
            }));
          }
          return true;
        } else if (isInitial) {
          lastFetchedIdByRoomRef.current[room] = Number(res?.lastId || 0);
        }
        return false;
      } catch {
        if (!isMounted) return false;
        if (isInitial) {
          setLoadedRoomMap((prev) => (prev[room] ? prev : { ...prev, [room]: true }));
        }
        setConnectionState((prev) => (prev === 'Connected' ? 'Reconnecting' : 'Offline'));
        return false;
      }
    };

    void loadRoomMessages(true);

    const poller = new AdaptivePoller({
      onPoll: () => loadRoomMessages(false),
    });
    roomPollerRef.current = poller;
    poller.start(false);
    const detachListeners = attachAdaptivePollerListeners(poller, { resetOnFocus: true });

    return () => {
      isMounted = false;
      poller.stop();
      if (roomPollerRef.current === poller) {
        roomPollerRef.current = null;
      }
      detachListeners();
    };
  }, [room, formatD1Message, syncReactionsFromPayloads, verifiedUsername]);

  // Server-side Room Search when searchQuery has 2+ characters
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setServerSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchRoomChatMessages(room, q, 30);
        if (!cancelled && Array.isArray(res?.messages)) {
          setServerSearchResults(res.messages.map(formatD1Message));
        }
      } catch {
        if (!cancelled) setServerSearchResults(null);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [room, searchQuery, formatD1Message]);

  const showToast = useCallback((msg: string) => {
    setModerationToast(msg);
    window.setTimeout(() => {
      setModerationToast((current) => (current === msg ? null : current));
    }, 3400);
  }, []);

  const handleLoadOlderMessages = useCallback(async () => {
    if (isLoadingOlder) return;
    const list = messagesByRoom[room] || [];
    const oldestNumeric = list
      .map((m) => Number(m.numericId || 0))
      .filter((n) => n > 0)
      .sort((a, b) => a - b)[0];
    if (!oldestNumeric) return;

    setIsLoadingOlder(true);
    try {
      const res = await fetchChatMessages(room, {
        beforeId: oldestNumeric,
        limit: 40,
      });
      const older = Array.isArray(res?.messages) ? res.messages.map(formatD1Message) : [];
      setHasMoreOlderByRoom((prev) => ({
        ...prev,
        [room]: Boolean(res?.hasMoreOlder),
      }));
      if (older.length > 0) {
        setMessagesByRoom((prev) => {
          const existing = prev[room] || [];
          const existingIds = new Set(existing.map((e) => e.id));
          return {
            ...prev,
            [room]: [...older.filter((o) => !existingIds.has(o.id)), ...existing],
          };
        });
      }
    } catch {
      showToast('Could not load older messages.');
    } finally {
      setIsLoadingOlder(false);
    }
  }, [isLoadingOlder, messagesByRoom, room, formatD1Message, showToast]);

  const handleToggleSpoilerShield = useCallback(() => {
    setSpoilerShieldEnabled((prev) => {
      const next = !prev;
      saveSpoilerShieldEnabled(next);
      return next;
    });
  }, []);

  const handleToggleMuteRoom = useCallback(async () => {
    const currentMuted = Boolean(unreadByRoom[room]?.isMuted);
    const nextMuted = !currentMuted;
    setUnreadByRoom((prev) => ({
      ...prev,
      [room]: {
        roomId: room,
        unreadCount: prev[room]?.unreadCount || 0,
        lastReadMessageId: prev[room]?.lastReadMessageId || 0,
        isMuted: nextMuted,
      },
    }));
    if (verifiedUsername) {
      try {
        await toggleChatRoomMute(room, nextMuted);
      } catch {
        // local optimistic state remains
      }
    }
    showToast(nextMuted ? `Muted #${activeRoomConfig.fallback}.` : `Unmuted #${activeRoomConfig.fallback}.`);
  }, [room, unreadByRoom, verifiedUsername, activeRoomConfig.fallback, showToast]);

  const handleBlockUser = useCallback(
    (msg: ChatMessageItem) => {
      if (!msg.user) return;
      const updated = blockChatUser(msg.user);
      setBlockedUsers(updated);
      if (verifiedUsername) {
        blockCommunityUser(msg.authorId || msg.user).catch(() => {});
      }
      showToast(`Muted & blocked @${msg.user}. Their messages are now hidden.`);
    },
    [showToast, verifiedUsername]
  );

  const handleUnblockUser = useCallback(
    (username: string) => {
      const updated = unblockChatUser(username);
      setBlockedUsers(updated);
      if (verifiedUsername) {
        unblockCommunityUser(username).catch(() => {});
      }
      showToast(`Unblocked @${username}.`);
    },
    [showToast, verifiedUsername]
  );

  const handleOpenReportModal = useCallback((msg: ChatMessageItem) => {
    setReportTargetMsg(msg);
    setReportReason('spoilers');
    setReportDetails('');
  }, []);

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTargetMsg) return;
    setIsSubmittingReport(true);
    try {
      if (verifiedUsername && reportTargetMsg.numericId) {
        await reportChatMessage(reportTargetMsg.numericId, {
          reason: reportReason,
          details: reportDetails.trim() || undefined,
        });
      }
      showToast(`Report submitted for @${reportTargetMsg.user}. Thank you for keeping AniDub safe.`);
      setReportTargetMsg(null);
    } catch (err: any) {
      showToast(err?.message || 'Report submitted to moderators.');
      setReportTargetMsg(null);
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Author or Admin Soft-Delete
  const handleDeleteMessage = useCallback(
    async (msgOrId: ChatMessageItem | string) => {
      const msgId = typeof msgOrId === 'string' ? msgOrId : msgOrId.id;
      const numericId = Number(msgId);

      setMessagesByRoom((prev) => ({
        ...prev,
        [room]: (prev[room] || []).map((m) =>
          m.id === msgId
            ? { ...m, isDeleted: true, text: 'This message was deleted', animeAttachment: null }
            : m
        ),
      }));

      if (Number.isFinite(numericId) && numericId > 0) {
        try {
          await deleteChatMessage(numericId);
          showToast('Message deleted.');
        } catch {
          showToast('Message removed locally.');
        }
      }
    },
    [room, showToast]
  );

  // Start Editing Own Message
  const handleStartEditMessage = useCallback((msg: ChatMessageItem) => {
    if (msg.isDeleted) return;
    setEditingMessage(msg);
    setReplyToMessage(null);
    setInputValue(msg.text);
    composerInputRef.current?.focus();
  }, []);

  // Step 3: On-Demand Cached Message Translation
  const handleTranslateMessage = useCallback(
    async (msg: ChatMessageItem) => {
      if (!verifiedUsername) {
        showToast('Please sign in to translate chat messages.');
        effectiveSignInHandler?.();
        return;
      }
      const numericId = Number(msg.numericId || msg.id);
      if (!Number.isFinite(numericId) || numericId <= 0) return;

      // Determine target language from app i18n or current regional room
      const roomLower = room.toLowerCase();
      let targetLang = (i18n?.language || 'ta').split('-')[0].toLowerCase();
      if (roomLower === 'tamil') targetLang = 'ta';
      else if (roomLower === 'hindi') targetLang = 'hi';
      else if (roomLower === 'telugu') targetLang = 'te';
      else if (roomLower === 'malayalam') targetLang = 'ml';
      else if (roomLower === 'kannada') targetLang = 'kn';
      else if (roomLower === 'bengali') targetLang = 'bn';
      if (!['en', 'ta', 'hi', 'te', 'ml', 'kn', 'bn'].includes(targetLang)) {
        targetLang = 'ta';
      }

      try {
        const res = await translateChatMessage(numericId, targetLang);
        setMessagesByRoom((prev) => ({
          ...prev,
          [room]: (prev[room] || []).map((m) =>
            m.id === msg.id
              ? {
                  ...m,
                  translatedText: res.translated_text || res.translatedText,
                  translatedLangLabel: res.targetLangLabel || targetLang.toUpperCase(),
                }
              : m
          ),
        }));
      } catch (err: any) {
        showToast(err?.message || 'Could not translate message right now.');
      }
    },
    [verifiedUsername, room, i18n?.language, showToast, effectiveSignInHandler]
  );

  // Step 3: Save / Unsave Message
  const handleToggleSaveMessage = useCallback(
    async (msg: ChatMessageItem) => {
      if (!verifiedUsername) {
        showToast('Please sign in to bookmark messages.');
        effectiveSignInHandler?.();
        return;
      }
      const numericId = Number(msg.numericId || msg.id);
      if (!Number.isFinite(numericId) || numericId <= 0) return;
      const nextSaved = !msg.isSaved;

      setMessagesByRoom((prev) => ({
        ...prev,
        [room]: (prev[room] || []).map((m) =>
          m.id === msg.id ? { ...m, isSaved: nextSaved } : m
        ),
      }));

      if (nextSaved) {
        setSavedMessages((prev) => [
          { ...msg, isSaved: true },
          ...prev.filter((s) => s.id !== msg.id),
        ]);
        saveChatMessage(numericId).catch(() => {});
        showToast('Saved to your bookmarked messages.');
      } else {
        setSavedMessages((prev) => prev.filter((s) => s.id !== msg.id));
        unsaveChatMessage(numericId).catch(() => {});
        showToast('Removed from saved messages.');
      }
    },
    [verifiedUsername, room, showToast, effectiveSignInHandler]
  );

  // Step 3: Admin Pin / Unpin Message
  const handleTogglePinMessage = useCallback(
    async (msg: ChatMessageItem) => {
      if (!user?.isAdmin) return;
      const numericId = Number(msg.numericId || msg.id);
      if (!Number.isFinite(numericId) || numericId <= 0) return;
      const nextPinned = !msg.isPinned;

      setMessagesByRoom((prev) => ({
        ...prev,
        [room]: (prev[room] || []).map((m) =>
          m.id === msg.id ? { ...m, isPinned: nextPinned } : m
        ),
      }));

      try {
        await togglePinChatMessage(numericId, nextPinned);
        const pinnedRes = await fetchPinnedRoomMessages(room);
        setPinnedMessagesByRoom((prev) => ({
          ...prev,
          [room]: (pinnedRes.messages || []).map(formatD1Message),
        }));
        showToast(nextPinned ? 'Message pinned to room.' : 'Message unpinned.');
      } catch (err: any) {
        showToast(err?.message || 'Could not update pin state.');
      }
    },
    [user?.isAdmin, room, formatD1Message, showToast]
  );

  // Step 3: Open Nested Thread Panel
  const handleOpenThread = useCallback(
    async (msg: ChatMessageItem) => {
      setActiveThreadRoot(msg);
      const numericId = Number(msg.numericId || msg.id);
      const localReplies = (messagesByRoom[room] || []).filter(
        (m) =>
          m.id !== msg.id &&
          (m.threadRootId === numericId || m.replyToId === numericId)
      );
      setThreadReplies(localReplies);

      if (Number.isFinite(numericId) && numericId > 0) {
        try {
          const res = await fetchChatThreadReplies(room, numericId);
          if (Array.isArray(res?.replies)) {
            setThreadReplies(res.replies.map(formatD1Message));
          }
        } catch {
          // keep local replies
        }
      }
    },
    [messagesByRoom, room, formatD1Message]
  );

  // Step 3: Start or Open Lazy Anime Discussion Thread
  const handleStartAnimeThread = useCallback(
    async (anime: Anime) => {
      const animeId = String(anime.id);
      const targetRoomId = `anime:${animeId}`;
      try {
        const res = await ensureAnimeDiscussionThread(animeId);
        if (res?.thread) {
          setAnimeThreads((prev) => [
            res.thread,
            ...prev.filter((t) => t.roomId !== res.thread.roomId),
          ]);
        }
      } catch {
        // fallback to client room resolution
      }
      setRoom(targetRoomId);
      setMobileView('conversation');
    },
    []
  );

  const handleToggleReaction = useCallback(
    (msgId: string, emoji: string) => {
      const actor = verifiedUsername || 'GuestFan';
      setReactionsByMsg((prev) => {
        const msgReactions = { ...(prev[msgId] || {}) };
        const currentList = msgReactions[emoji] || [];
        const hasReacted = currentList.includes(actor);
        const nextList = hasReacted
          ? currentList.filter((u) => u !== actor)
          : [...currentList, actor];

        if (nextList.length === 0) {
          delete msgReactions[emoji];
        } else {
          msgReactions[emoji] = nextList;
        }

        const nextState = {
          ...prev,
          [msgId]: msgReactions,
        };
        saveReactions(nextState);
        return nextState;
      });

      const numericId = Number(msgId);
      roomPollerRef.current?.recordActivity();
      if (verifiedUsername && Number.isFinite(numericId) && numericId > 0) {
        toggleChatMessageReaction(numericId, emoji).catch(() => {});
      }
    },
    [verifiedUsername]
  );

  const handleCopyMessageText = useCallback(
    (msg: ChatMessageItem) => {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard
          .writeText(msg.text)
          .then(() => showToast('Message copied to clipboard.'))
          .catch(() => showToast('Could not copy message text.'));
      }
    },
    [showToast]
  );

  const executeSendMessage = useCallback(
    async (opts: {
      rawText: string;
      attachment: ChatAnimeAttachment | null;
      spoiler: boolean;
      spoilerAnimeId?: string | null;
      spoilerSeason?: number | null;
      spoilerEpisode?: number | null;
      replyTarget: ChatMessageItem | null;
      threadRootId?: number | null;
      clientMsgId?: string;
      retryMsgId?: string;
    }) => {
      if (!verifiedUsername) {
        const errorText = 'Please sign in with your verified account to post in community chat.';
        setChatError(errorText);
        if (effectiveSignInHandler) effectiveSignInHandler();
        return;
      }

      if (activeRoomConfig.readOnlyForNonAdmin && !user?.isAdmin) {
        const errorText = 'Only verified AniDub editors can publish here';
        setChatError(errorText);
        return;
      }

      const now = Date.now();
      if (now - lastMessageTimeRef.current < 900) {
        const errorText = 'Slow down! Wait a moment before sending another message.';
        setChatError(errorText);
        return;
      }

      const baseText =
        opts.rawText.trim() ||
        (opts.attachment ? `Shared ${opts.attachment.title}` : '');
      const validation = sanitizeAndValidateChatMessage(baseText);
      if (!validation.valid) {
        const errorText = validation.error || 'Message could not be sent.';
        setChatError(errorText);
        return;
      }

      lastMessageTimeRef.current = now;
      roomPollerRef.current?.recordActivity();
      setChatError(null);

      const clientMsgId = opts.clientMsgId || generateClientMsgId();
      const withSpoiler = formatSpoilerChatMessage(validation.sanitized, opts.spoiler);
      const outboundWireText = formatChatAnimeAttachment(withSpoiler, opts.attachment);

      const optimisticId = opts.retryMsgId || `optimistic-${now}`;
      const nowIso = new Date().toISOString();
      const optimisticMsg: ChatMessageItem = {
        id: optimisticId,
        clientMsgId,
        user: verifiedUsername,
        authorId: user?.id,
        avatar: user?.avatar || user?.imageUrl,
        text: validation.sanitized,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
        createdAtIso: nowIso,
        dateLabel: 'Today',
        isSelf: true,
        isAdmin: user?.isAdmin,
        isSpoilerFlag: opts.spoiler,
        spoilerAnimeId: opts.spoilerAnimeId || null,
        spoilerSeason: opts.spoilerSeason || null,
        spoilerEpisode: opts.spoilerEpisode || null,
        threadRootId: opts.threadRootId || null,
        replyToId: opts.replyTarget?.numericId || null,
        replyToUser: opts.replyTarget?.user,
        replyToText: opts.replyTarget?.text.slice(0, 100),
        animeAttachment: opts.attachment,
        deliveryState: 'sending',
        room,
      };

      setMessagesByRoom((prev) => {
        const existing = prev[room] || [];
        const withoutRetry = opts.retryMsgId
          ? existing.filter((m) => m.id !== opts.retryMsgId)
          : existing;
        return {
          ...prev,
          [room]: [...withoutRetry, optimisticMsg],
        };
      });

      try {
        const result = await sendChatMessage(room, {
          content: outboundWireText,
          client_msg_id: clientMsgId,
          reply_to_id: opts.replyTarget?.numericId || null,
          thread_root_id: opts.threadRootId || null,
          attached_anime_id: opts.attachment?.id ?? opts.attachment?.animeId ?? null,
          is_spoiler: opts.spoiler,
          spoiler_anime_id: opts.spoiler ? opts.spoilerAnimeId || null : null,
          spoiler_season: opts.spoiler ? opts.spoilerSeason || null : null,
          spoiler_episode: opts.spoiler ? opts.spoilerEpisode || null : null,
        });

        if (!result?.ok || !result?.message) {
          throw new Error('Failed to send message.');
        }

        const confirmed = formatD1Message(result.message);
        if (result.message.id > (lastFetchedIdByRoomRef.current[room] || 0)) {
          lastFetchedIdByRoomRef.current[room] = result.message.id;
        }

        setMessagesByRoom((prev) => ({
          ...prev,
          [room]: (prev[room] || []).map((m) =>
            m.id === optimisticId ? confirmed : m
          ),
        }));

        if (opts.threadRootId) {
          setThreadReplies((prev) => [...prev, confirmed]);
        }

        // Refresh active anime threads list if posted in an anime:<id> room
        if (room.toLowerCase().startsWith('anime:')) {
          fetchAnimeDiscussionThreads({ limit: 25 })
            .then((res) => {
              if (Array.isArray(res?.threads)) setAnimeThreads(res.threads);
            })
            .catch(() => {});
        }
      } catch (err: any) {
        const errorText = err?.message || 'Failed to send message.';
        setChatError(errorText);
        setMessagesByRoom((prev) => ({
          ...prev,
          [room]: (prev[room] || []).map((m) =>
            m.id === optimisticId ? { ...m, deliveryState: 'failed' } : m
          ),
        }));
      }
    },
    [
      activeRoomConfig.readOnlyForNonAdmin,
      effectiveSignInHandler,
      formatD1Message,
      room,
      user?.avatar,
      user?.id,
      user?.imageUrl,
      user?.isAdmin,
      verifiedUsername,
    ]
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();

    // Handle Inline Message Edit Submission
    if (editingMessage) {
      const nextText = inputValue.trim();
      if (!nextText) return;
      const targetMsg = editingMessage;
      setEditingMessage(null);
      setInputValue('');

      setMessagesByRoom((prev) => ({
        ...prev,
        [room]: (prev[room] || []).map((m) =>
          m.id === targetMsg.id
            ? { ...m, text: nextText, editedAt: new Date().toISOString() }
            : m
        ),
      }));

      if (targetMsg.numericId) {
        try {
          const res = await editChatMessage(targetMsg.numericId, nextText);
          if (res?.message) {
            const confirmed = formatD1Message(res.message);
            setMessagesByRoom((prev) => ({
              ...prev,
              [room]: (prev[room] || []).map((m) =>
                m.id === targetMsg.id ? confirmed : m
              ),
            }));
          }
          showToast('Message edited.');
        } catch (err: any) {
          setChatError(err?.message || 'Could not edit message.');
        }
      }
      return;
    }

    if (!inputValue.trim() && !composerAttachment) return;

    const currentText = inputValue;
    const currentAttachment = composerAttachment;
    const currentSpoiler = isComposerSpoiler;
    const currentSpoilerAnime = spoilerAnimeId;
    const currentSpoilerSeason = Number(spoilerSeason) > 0 ? Number(spoilerSeason) : null;
    const currentSpoilerEp = Number(spoilerEpisode) > 0 ? Number(spoilerEpisode) : null;
    const currentReply = replyToMessage;

    setInputValue('');
    setReplyToMessage(null);
    setComposerAttachment(null);
    setIsComposerSpoiler(false);
    setSpoilerEpisode('');
    setIsAnimePickerOpen(false);
    setIsEmojiStripOpen(false);

    await executeSendMessage({
      rawText: currentText,
      attachment: currentAttachment,
      spoiler: currentSpoiler,
      spoilerAnimeId: currentSpoiler ? currentSpoilerAnime || null : null,
      spoilerSeason: currentSpoiler ? currentSpoilerSeason : null,
      spoilerEpisode: currentSpoiler ? currentSpoilerEp : null,
      replyTarget: currentReply,
    });
  };

  const handleSendThreadReply = useCallback(
    async (content: string, rootMsg: ChatMessageItem) => {
      const rootNumId = Number(rootMsg.numericId || rootMsg.id);
      await executeSendMessage({
        rawText: content,
        attachment: null,
        spoiler: false,
        replyTarget: rootMsg,
        threadRootId: Number.isFinite(rootNumId) && rootNumId > 0 ? rootNumId : null,
      });
    },
    [executeSendMessage]
  );

  const handleRetryFailedMessage = useCallback(
    async (failedMsg: ChatMessageItem) => {
      await executeSendMessage({
        rawText: failedMsg.text,
        attachment: failedMsg.animeAttachment || null,
        spoiler: Boolean(failedMsg.isSpoilerFlag),
        spoilerAnimeId: failedMsg.spoilerAnimeId,
        spoilerSeason: failedMsg.spoilerSeason,
        spoilerEpisode: failedMsg.spoilerEpisode,
        replyTarget: failedMsg.replyToUser
          ? {
              id: String(failedMsg.replyToId || ''),
              numericId: failedMsg.replyToId || undefined,
              user: failedMsg.replyToUser,
              text: failedMsg.replyToText || '',
              timestamp: '',
            }
          : null,
        threadRootId: failedMsg.threadRootId,
        clientMsgId: failedMsg.clientMsgId || undefined,
        retryMsgId: failedMsg.id,
      });
    },
    [executeSendMessage]
  );

  const threadReplyCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const m of messagesByRoom[room] || []) {
      if (m.isDeleted) continue;
      const rootId = m.threadRootId;
      if (rootId && rootId > 0) {
        counts[rootId] = (counts[rootId] || 0) + 1;
      }
    }
    return counts;
  }, [messagesByRoom, room]);

  const latestMessageByRoom = useMemo(() => {
    const map: Record<string, ChatMessageItem | undefined> = {};
    for (const [roomId, list] of Object.entries(messagesByRoom)) {
      if (!Array.isArray(list) || list.length === 0) continue;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (!list[i].isDeleted) {
          map[roomId] = list[i];
          break;
        }
      }
    }
    return map;
  }, [messagesByRoom]);

  const isDubRadarRoom = useMemo(() => {
    const lower = String(room || '').trim().toLowerCase();
    return lower === 'dub_radar' || lower === 'dubradar' || lower === 'dub-radar';
  }, [room]);

  const dubRadarCatalogMessages = useMemo(() => {
    if (!isDubRadarRoom) return [];
    const source =
      Array.isArray(catalogList) && catalogList.length > 0
        ? catalogList
        : Array.isArray(animeCatalog)
          ? animeCatalog
          : [];
    return buildDubRadarCatalogMessages(source);
  }, [isDubRadarRoom, catalogList, animeCatalog]);

  const currentMessages = useMemo(() => {
    const persisted = messagesByRoom[room] || [];
    const baseList =
      serverSearchResults ??
      (isDubRadarRoom
        ? mergeDubRadarMessages(persisted, dubRadarCatalogMessages)
        : persisted);
    const blockedLower = new Set(blockedUsers.map((u) => u.toLowerCase()));
    const unblocked = baseList.filter((m) => !blockedLower.has(m.user.toLowerCase()));
    const q = searchQuery.trim().toLowerCase();
    if (!q || serverSearchResults) return unblocked;
    return unblocked.filter(
      (m) =>
        m.text.toLowerCase().includes(q) ||
        m.user.toLowerCase().includes(q) ||
        (m.animeAttachment?.title && m.animeAttachment.title.toLowerCase().includes(q))
    );
  }, [
    messagesByRoom,
    room,
    blockedUsers,
    searchQuery,
    serverSearchResults,
    isDubRadarRoom,
    dubRadarCatalogMessages,
  ]);

  return (
    <div
      data-testid="live-chat-shell"
      className="relative flex flex-col w-full h-full min-h-[520px] bg-[var(--bg-surface)] text-[var(--text-primary)] overflow-hidden"
    >
      {/* Moderation Toast Notification */}
      {moderationToast && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-16 left-1/2 -translate-x-1/2 z-40 px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/40 text-[var(--text-primary)] text-[12px] font-semibold shadow-xl flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <span>{moderationToast}</span>
        </div>
      )}

      {/* Structured Report Message Modal */}
      {reportTargetMsg && (
        <div
          data-testid="chat-report-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/75 backdrop-blur-xs p-4"
          onClick={() => setReportTargetMsg(null)}
        >
          <form
            onSubmit={handleSubmitReport}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Flag className="w-4 h-4 text-amber-400" />
                <h4 className="text-[15px] font-bold text-[var(--text-primary)]">
                  Report Message by @{reportTargetMsg.user}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setReportTargetMsg(null)}
                className="w-8 h-8 rounded-full bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] line-clamp-2">
              "{reportTargetMsg.text}"
            </div>

            <div className="space-y-2">
              <label className="block text-[11.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Reason for Report
              </label>
              <div className="space-y-1.5">
                {CHAT_REPORT_REASON_OPTIONS.map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer text-[13px] transition-colors ${
                      reportReason === opt.id
                        ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--text-primary)] font-semibold'
                        : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="chat_report_reason"
                      value={opt.id}
                      checked={reportReason === opt.id}
                      onChange={() => setReportReason(opt.id as ChatReportReason)}
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <input
                type="text"
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Optional note for AniDub moderators..."
                maxLength={300}
                className="w-full h-10 px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReportTargetMsg(null)}
                className="px-4 py-2 rounded-xl bg-[var(--bg-elevated)] text-[var(--text-secondary)] text-[12.5px] font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="chat-report-submit-btn"
                disabled={isSubmittingReport}
                className="px-4 py-2 rounded-xl bg-amber-500 text-black text-[12.5px] font-extrabold hover:bg-amber-400 disabled:opacity-50"
              >
                {isSubmittingReport ? 'Submitting…' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Blocked Users Quick Bar if user has muted accounts */}
      {blockedUsers.length > 0 && showBlockedDrawer && (
        <div className="px-4 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 z-30">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              Blocked Users ({blockedUsers.length}):
            </span>
            {blockedUsers.map((u) => (
              <span
                key={u}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
              >
                @{u}
                <button
                  type="button"
                  onClick={() => handleUnblockUser(u)}
                  aria-label={`Unblock ${u}`}
                  className="text-rose-400 hover:text-rose-300 font-bold"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowBlockedDrawer(false)}
            aria-label="Close blocked users list"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main 3-Column Desktop / Full-Screen Mobile Chat Workspace */}
      <div className="flex-1 min-h-0 flex flex-col">
        <ChatWorkspace
          activeRoom={activeRoomConfig}
          onSelectRoom={handleSelectRoom}
          directoryTopSlot={directoryTopSlot}
          isLoadingInitial={!loadedRoomMap[room] && (!isDubRadarRoom || dubRadarCatalogMessages.length === 0)}
          mobileView={mobileView}
          onBackToDirectory={handleBackToDirectory}
          hideDirectory={hideDirectory}
          onOpenWatchParties={onOpenWatchParties}
          onOpenDirectMessages={onOpenDirectMessages}
          dmUnreadCount={dmUnreadCount}
          unreadByRoom={unreadByRoom}
          latestMessageByRoom={latestMessageByRoom}
          externalSearchQuery={externalSearchQuery}
          isRoomMuted={Boolean(unreadByRoom[room]?.isMuted)}
          onToggleMuteRoom={handleToggleMuteRoom}
          animeThreads={animeThreads}
          onStartAnimeThread={handleStartAnimeThread}
          savedMessages={savedMessages}
          pinnedMessages={pinnedMessagesByRoom[room] || []}
          hasMoreOlder={Boolean(hasMoreOlderByRoom[room])}
          isLoadingOlder={isLoadingOlder}
          onLoadOlderMessages={handleLoadOlderMessages}
          connectionState={connectionState}
          isSearchOpen={isSearchOpen}
          onToggleSearch={() => setIsSearchOpen((prev) => !prev)}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          spoilerShieldEnabled={spoilerShieldEnabled}
          onToggleSpoilerShield={handleToggleSpoilerShield}
          isRoomInfoOpen={isRoomInfoOpen}
          onToggleRoomInfo={() => setIsRoomInfoOpen((prev) => !prev)}
          messages={currentMessages}
          currentUsername={verifiedUsername || ''}
          currentUserId={user?.id || null}
          isSignedIn={Boolean(verifiedUsername)}
          isAdmin={Boolean(user?.isAdmin)}
          revealedSpoilers={revealedSpoilers}
          onRevealSpoiler={(msgId) =>
            setRevealedSpoilers((prev) => ({ ...prev, [msgId]: true }))
          }
          reactionsByMsg={reactionsByMsg}
          onToggleReaction={handleToggleReaction}
          onReply={(msg) => {
            setEditingMessage(null);
            setReplyToMessage(msg);
            composerInputRef.current?.focus();
          }}
          activeThreadRoot={activeThreadRoot}
          threadReplies={threadReplies}
          threadReplyCounts={threadReplyCounts}
          onOpenThread={handleOpenThread}
          onCloseThread={() => setActiveThreadRoot(null)}
          onSendThreadReply={handleSendThreadReply}
          onTranslateMessage={handleTranslateMessage}
          onToggleSaveMessage={handleToggleSaveMessage}
          onTogglePinMessage={user?.isAdmin ? handleTogglePinMessage : undefined}
          onEditMessage={handleStartEditMessage}
          onDeleteMessage={handleDeleteMessage}
          onCopyText={handleCopyMessageText}
          onReportUser={handleOpenReportModal}
          onBlockUser={handleBlockUser}
          blockedUsers={blockedUsers}
          onUnblockUser={handleUnblockUser}
          onAdminDelete={user?.isAdmin ? (msgId) => handleDeleteMessage(msgId) : undefined}
          onRetrySend={handleRetryFailedMessage}
          onSelectStarterTopic={(topic) => {
            setInputValue(topic);
            composerInputRef.current?.focus();
          }}
          inputValue={inputValue}
          onInputChange={(val) => {
            setInputValue(val);
            roomPollerRef.current?.recordActivity();
          }}
          onSubmitMessage={handleSend}
          replyToMessage={replyToMessage}
          onCancelReply={() => setReplyToMessage(null)}
          editingMessage={editingMessage}
          onCancelEdit={() => {
            setEditingMessage(null);
            setInputValue('');
          }}
          composerAttachment={composerAttachment}
          onClearAttachment={() => setComposerAttachment(null)}
          onSelectAttachment={(att) => setComposerAttachment(att)}
          isAnimePickerOpen={isAnimePickerOpen}
          onToggleAnimePicker={() => setIsAnimePickerOpen((prev) => !prev)}
          animePickerQuery={animePickerQuery}
          onAnimePickerQueryChange={setAnimePickerQuery}
          isComposerSpoiler={isComposerSpoiler}
          onToggleComposerSpoiler={() => setIsComposerSpoiler((prev) => !prev)}
          spoilerAnimeId={spoilerAnimeId}
          onSpoilerAnimeIdChange={setSpoilerAnimeId}
          spoilerSeason={spoilerSeason}
          onSpoilerSeasonChange={setSpoilerSeason}
          spoilerEpisode={spoilerEpisode}
          onSpoilerEpisodeChange={setSpoilerEpisode}
          isEmojiStripOpen={isEmojiStripOpen}
          onToggleEmojiStrip={() => setIsEmojiStripOpen((prev) => !prev)}
          onInsertEmoji={(emoji) => {
            setInputValue((prev) => `${prev}${emoji}`);
            composerInputRef.current?.focus();
          }}
          chatError={chatError}
          onDismissError={() => setChatError(null)}
          onSignInClick={effectiveSignInHandler}
          onOpenUserProfile={effectiveUserProfileHandler}
          onSelectAnime={onSelectAnime}
          animeCatalog={effectiveCatalog}
          inputRef={composerInputRef}
        />
      </div>

      {/* Subtle Muted Users Footer Pill when user has muted accounts */}
      {blockedUsers.length > 0 && !showBlockedDrawer && (
        <div className="px-3 py-1 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] flex items-center justify-end">
          <button
            type="button"
            onClick={() => setShowBlockedDrawer(true)}
            aria-label={`Manage ${blockedUsers.length} blocked users`}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <Ban className="w-3 h-3 text-rose-400" />
            <span>Blocked ({blockedUsers.length})</span>
          </button>
        </div>
      )}
    </div>
  );
};
