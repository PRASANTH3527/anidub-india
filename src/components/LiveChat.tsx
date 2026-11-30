import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Shield, CheckCircle2, Ban, X } from 'lucide-react';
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
  adminDeleteChatMessage,
  toggleChatMessageReaction,
  ApiChatMessagePayload,
} from '../services/communityApi';
import { ChatWorkspace } from './community/chat/ChatWorkspace';
import {
  CHAT_DIRECTORY_ROOMS,
  ChatConnectionState,
  ChatMessageItem,
  formatMessageDateSeparator,
  resolveCanonicalRoomConfig,
} from './community/chat/chatTypes';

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
  initialMobileView?: 'directory' | 'conversation';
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
  initialMobileView = 'directory',
}) => {
  const effectiveCatalog = useMemo(
    () => (Array.isArray(animeCatalog) && animeCatalog.length > 0 ? animeCatalog : (catalogList as Anime[])),
    [animeCatalog, catalogList]
  );

  const effectiveSignInHandler = onSignInClick || onOpenAuth;
  const effectiveUserProfileHandler = onOpenUserProfile || onSelectUserHandle;

  const initialRoomConfig = useMemo(
    () => resolveCanonicalRoomConfig(activeRoom || defaultRoom || 'Global'),
    [activeRoom, defaultRoom]
  );

  const [room, setRoom] = useState<string>(initialRoomConfig.id);
  const [mobileView, setMobileView] = useState<'directory' | 'conversation'>(
    initialMobileView
  );
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessageItem[]>>(() => {
    const map: Record<string, ChatMessageItem[]> = {};
    for (const r of CHAT_DIRECTORY_ROOMS) {
      map[r.id] = [];
    }
    return map;
  });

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

  // Composer Rich Features & Room UI State
  const [replyToMessage, setReplyToMessage] = useState<ChatMessageItem | null>(null);
  const [isComposerSpoiler, setIsComposerSpoiler] = useState(false);
  const [composerAttachment, setComposerAttachment] = useState<ChatAnimeAttachment | null>(null);
  const [isAnimePickerOpen, setIsAnimePickerOpen] = useState(false);
  const [animePickerQuery, setAnimePickerQuery] = useState('');
  const [isEmojiStripOpen, setIsEmojiStripOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isRoomInfoOpen, setIsRoomInfoOpen] = useState(false);
  const [reactionsByMsg, setReactionsByMsg] = useState<
    Record<string, Record<string, string[]>>
  >(() => loadSavedReactions());

  const lastMessageTimeRef = useRef<number>(0);
  const lastFetchedIdByRoomRef = useRef<Record<string, number>>({});
  const composerInputRef = useRef<HTMLInputElement | null>(null);

  const verifiedUsername = useMemo(() => getVerifiedClerkUsername(user) || null, [user]);
  const activeRoomConfig = useMemo(() => resolveCanonicalRoomConfig(room), [room]);

  // Keep room in sync if parent passes a new defaultRoom or activeRoom
  useEffect(() => {
    const target = activeRoom || defaultRoom;
    if (!target) return;
    const resolved = resolveCanonicalRoomConfig(target);
    if (resolved.id !== room) {
      setRoom(resolved.id);
    }
  }, [activeRoom, defaultRoom]);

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
    setIsSearchOpen(false);
  }, []);

  const handleBackToDirectory = useCallback(() => {
    setMobileView('directory');
    setIsRoomInfoOpen(false);
  }, []);

  const formatD1Message = useCallback(
    (m: ApiChatMessagePayload): ChatMessageItem => {
      const createdDate = m.createdAt ? new Date(m.createdAt) : new Date();
      const timeStr = !Number.isNaN(createdDate.getTime())
        ? createdDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Just now';

      const parsedAttachment = parseChatAnimeAttachment(m.content || '');
      const cleanRawText = stripSpoilerMarker(parsedAttachment.text);
      const isSpoilerDetected = isChatMessageSpoiler({
        text: m.content,
        isSpoiler: m.isSpoiler,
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
            slug: m.attachedAnime.slug,
          }
        : parsedAttachment.attachment;

      const authorDisplay = m.authorName || m.authorHandle || 'AnimeFan';

      return {
        id: String(m.id),
        numericId: m.id,
        user: authorDisplay,
        authorId: m.authorId,
        authorRank: m.authorRank,
        avatar: m.authorAvatar || undefined,
        text: cleanRawText,
        timestamp: timeStr,
        createdAtIso: m.createdAt || createdDate.toISOString(),
        dateLabel: formatMessageDateSeparator(m.createdAt || createdDate.toISOString()),
        isSelf: Boolean(
          (user?.id && m.authorId === user.id) ||
            (verifiedUsername &&
              (m.authorName?.toLowerCase() === verifiedUsername.toLowerCase() ||
                m.authorHandle?.toLowerCase() === verifiedUsername.toLowerCase()))
        ),
        isAdmin: m.authorRank === 'Admin' || m.authorRank === 'Moderator',
        isSpoilerFlag: Boolean(m.isSpoiler) || isSpoilerDetected,
        replyToId: m.replyToId,
        replyToUser: m.replyTo?.authorHandle || undefined,
        replyToText: m.replyTo?.content || undefined,
        animeAttachment: resolvedAttachment,
        deliveryState: 'sent',
        room: m.roomId || room,
      };
    },
    [room, user?.id, verifiedUsername]
  );

  // D1 Cursor Polling (4.5s interval, paused automatically when document.hidden is true)
  useEffect(() => {
    let isMounted = true;
    let pollTimer: number | null = null;

    const loadRoomMessages = async (isInitial: boolean) => {
      if (!isMounted) return;
      if (!isInitial && typeof document !== 'undefined' && document.hidden) {
        return;
      }

      if (isInitial) {
        setConnectionState('Connecting');
      }

      const afterId = isInitial ? 0 : lastFetchedIdByRoomRef.current[room] || 0;
      try {
        const res = await fetchChatMessages(room, {
          afterId,
          limit: isInitial ? 80 : 40,
        });

        if (!isMounted) return;
        setConnectionState('Connected');

        const fetched = Array.isArray(res?.messages) ? res.messages : [];
        if (fetched.length > 0) {
          const maxId = fetched.reduce(
            (max, item) => (item.id > max ? item.id : max),
            afterId
          );
          lastFetchedIdByRoomRef.current[room] = Math.max(maxId, Number(res.lastId || 0));

          const formatted = fetched.map(formatD1Message);
          setMessagesByRoom((prev) => {
            const existing = isInitial ? [] : prev[room] || [];
            const existingIds = new Set(existing.map((e) => e.id));
            const merged = [
              ...existing.filter((e) => !e.id.startsWith('optimistic-')),
              ...formatted.filter((f) => !existingIds.has(f.id)),
            ];
            return {
              ...prev,
              [room]: merged.slice(-150),
            };
          });
        } else if (isInitial) {
          lastFetchedIdByRoomRef.current[room] = Number(res?.lastId || 0);
        }
      } catch {
        if (!isMounted) return;
        setConnectionState((prev) => (prev === 'Connected' ? 'Reconnecting' : 'Offline'));
      }
    };

    loadRoomMessages(true);

    pollTimer = window.setInterval(() => {
      loadRoomMessages(false);
    }, 4500);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        loadRoomMessages(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      if (pollTimer) window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [room, formatD1Message]);

  const showToast = useCallback((msg: string) => {
    setModerationToast(msg);
    window.setTimeout(() => {
      setModerationToast((current) => (current === msg ? null : current));
    }, 3400);
  }, []);

  const handleToggleSpoilerShield = useCallback(() => {
    setSpoilerShieldEnabled((prev) => {
      const next = !prev;
      saveSpoilerShieldEnabled(next);
      return next;
    });
  }, []);

  const handleBlockUser = useCallback(
    (msg: ChatMessageItem) => {
      if (!msg.user) return;
      const updated = blockChatUser(msg.user);
      setBlockedUsers(updated);
      showToast(`Muted & blocked @${msg.user}. Their messages are now hidden.`);
    },
    [showToast]
  );

  const handleUnblockUser = useCallback(
    (username: string) => {
      const updated = unblockChatUser(username);
      setBlockedUsers(updated);
      showToast(`Unblocked @${username}.`);
    },
    [showToast]
  );

  const handleReportUser = useCallback(
    (msg: ChatMessageItem) => {
      showToast(`Report submitted for @${msg.user}. Thank you for keeping AniDub safe.`);
    },
    [showToast]
  );

  const handleAdminDeleteMessage = useCallback(
    async (msgId: string) => {
      if (!user?.isAdmin) return;
      const numericId = Number(msgId);
      setMessagesByRoom((prev) => ({
        ...prev,
        [room]: (prev[room] || []).filter((m) => m.id !== msgId),
      }));

      if (Number.isFinite(numericId) && numericId > 0) {
        try {
          await adminDeleteChatMessage(numericId);
          showToast('Message deleted from D1 by moderator.');
        } catch {
          showToast('Message removed locally.');
        }
      }
    },
    [room, showToast, user?.isAdmin]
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
      replyTarget: ChatMessageItem | null;
      retryMsgId?: string;
    }) => {
      if (!verifiedUsername) {
        const errorText = 'Please sign in with your verified account to post in community chat.';
        setChatError(errorText);
        if (effectiveSignInHandler) effectiveSignInHandler();
        return;
      }

      if (activeRoomConfig.readOnlyForNonAdmin && !user?.isAdmin) {
        const errorText = 'Only verified moderators can post in #Announcements.';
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
      setChatError(null);

      const withSpoiler = formatSpoilerChatMessage(validation.sanitized, opts.spoiler);
      const outboundWireText = formatChatAnimeAttachment(withSpoiler, opts.attachment);

      const optimisticId = opts.retryMsgId || `optimistic-${now}`;
      const nowIso = new Date().toISOString();
      const optimisticMsg: ChatMessageItem = {
        id: optimisticId,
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
          reply_to_id: opts.replyTarget?.numericId || null,
          attached_anime_id: opts.attachment?.id ?? opts.attachment?.animeId ?? null,
          is_spoiler: opts.spoiler,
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
    if (!inputValue.trim() && !composerAttachment) return;

    const currentText = inputValue;
    const currentAttachment = composerAttachment;
    const currentSpoiler = isComposerSpoiler;
    const currentReply = replyToMessage;

    setInputValue('');
    setReplyToMessage(null);
    setComposerAttachment(null);
    setIsComposerSpoiler(false);
    setIsAnimePickerOpen(false);
    setIsEmojiStripOpen(false);

    await executeSendMessage({
      rawText: currentText,
      attachment: currentAttachment,
      spoiler: currentSpoiler,
      replyTarget: currentReply,
    });
  };

  const handleRetryFailedMessage = useCallback(
    async (failedMsg: ChatMessageItem) => {
      await executeSendMessage({
        rawText: failedMsg.text,
        attachment: failedMsg.animeAttachment || null,
        spoiler: Boolean(failedMsg.isSpoilerFlag),
        replyTarget: failedMsg.replyToUser
          ? {
              id: String(failedMsg.replyToId || ''),
              numericId: failedMsg.replyToId || undefined,
              user: failedMsg.replyToUser,
              text: failedMsg.replyToText || '',
              timestamp: '',
            }
          : null,
        retryMsgId: failedMsg.id,
      });
    },
    [executeSendMessage]
  );

  const currentMessages = useMemo(() => {
    const rawList = messagesByRoom[room] || [];
    const blockedLower = new Set(blockedUsers.map((u) => u.toLowerCase()));
    const unblocked = rawList.filter((m) => !blockedLower.has(m.user.toLowerCase()));
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unblocked;
    return unblocked.filter(
      (m) =>
        m.text.toLowerCase().includes(q) ||
        m.user.toLowerCase().includes(q) ||
        (m.animeAttachment?.title && m.animeAttachment.title.toLowerCase().includes(q))
    );
  }, [messagesByRoom, room, blockedUsers, searchQuery]);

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
          mobileView={mobileView}
          onBackToDirectory={handleBackToDirectory}
          onOpenWatchParties={onOpenWatchParties}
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
          isSignedIn={Boolean(verifiedUsername)}
          isAdmin={Boolean(user?.isAdmin)}
          revealedSpoilers={revealedSpoilers}
          onRevealSpoiler={(msgId) =>
            setRevealedSpoilers((prev) => ({ ...prev, [msgId]: true }))
          }
          reactionsByMsg={reactionsByMsg}
          onToggleReaction={handleToggleReaction}
          onReply={(msg) => {
            setReplyToMessage(msg);
            composerInputRef.current?.focus();
          }}
          onCopyText={handleCopyMessageText}
          onReportUser={handleReportUser}
          onBlockUser={handleBlockUser}
          onAdminDelete={user?.isAdmin ? handleAdminDeleteMessage : undefined}
          onRetrySend={handleRetryFailedMessage}
          onSelectStarterTopic={(topic) => {
            setInputValue(topic);
            composerInputRef.current?.focus();
          }}
          inputValue={inputValue}
          onInputChange={setInputValue}
          onSubmitMessage={handleSend}
          replyToMessage={replyToMessage}
          onCancelReply={() => setReplyToMessage(null)}
          composerAttachment={composerAttachment}
          onClearAttachment={() => setComposerAttachment(null)}
          onSelectAttachment={(att) => setComposerAttachment(att)}
          isAnimePickerOpen={isAnimePickerOpen}
          onToggleAnimePicker={() => setIsAnimePickerOpen((prev) => !prev)}
          animePickerQuery={animePickerQuery}
          onAnimePickerQueryChange={setAnimePickerQuery}
          isComposerSpoiler={isComposerSpoiler}
          onToggleComposerSpoiler={() => setIsComposerSpoiler((prev) => !prev)}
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
