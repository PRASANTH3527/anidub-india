import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, MessageSquare, Sparkles, Pin, X, History } from 'lucide-react';
import { Anime } from '../../../types';
import { shouldGroupChatMessages } from '../../../utils/chatModeration';
import {
  ChatMessageItem,
  ChatRoomConfig,
  OFFICIAL_BROADCAST_AUTHOR,
  ROOM_STARTER_TOPICS,
  formatMessageDateSeparator,
  isOfficialBroadcastRoom,
} from './chatTypes';
import { MessageBubble } from './MessageBubble';

interface MessageListProps {
  room: ChatRoomConfig;
  messages: ChatMessageItem[];
  isLoadingInitial?: boolean;
  pinnedMessages?: ChatMessageItem[];
  onOpenPinnedDrawer?: () => void;
  hasMoreOlder?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlderMessages?: () => void;
  searchQuery: string;
  currentUsername: string;
  currentUserId?: string | null;
  isAdmin: boolean;
  spoilerShieldEnabled: boolean;
  revealedSpoilers: Record<string, boolean>;
  onRevealSpoiler: (msgId: string) => void;
  reactionsByMsg: Record<string, Record<string, string[]>>;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onOpenThread?: (msg: ChatMessageItem) => void;
  threadReplyCounts?: Record<number, number>;
  onTranslateMessage?: (msg: ChatMessageItem) => void;
  onToggleSaveMessage?: (msg: ChatMessageItem) => void;
  onTogglePinMessage?: (msg: ChatMessageItem) => void;
  onEditMessage?: (msg: ChatMessageItem) => void;
  onDeleteMessage?: (msg: ChatMessageItem) => void;
  onCopyText: (msg: ChatMessageItem) => void;
  onReportUser: (msg: ChatMessageItem) => void;
  onBlockUser: (msg: ChatMessageItem) => void;
  onAdminDelete?: (msgId: string) => void;
  onRetrySend?: (msg: ChatMessageItem) => void;
  onSelectStarterTopic: (topic: string) => void;
  onOpenUserProfile?: (username: string) => void;
  onSelectAnime?: (anime: Anime) => void;
  animeCatalog: Anime[];
}

export const MessageList: React.FC<MessageListProps> = ({
  room,
  messages,
  isLoadingInitial = false,
  pinnedMessages = [],
  onOpenPinnedDrawer,
  hasMoreOlder = false,
  isLoadingOlder = false,
  onLoadOlderMessages,
  searchQuery,
  currentUsername,
  currentUserId,
  isAdmin,
  spoilerShieldEnabled,
  revealedSpoilers,
  onRevealSpoiler,
  reactionsByMsg,
  onToggleReaction,
  onReply,
  onOpenThread,
  threadReplyCounts = {},
  onTranslateMessage,
  onToggleSaveMessage,
  onTogglePinMessage,
  onEditMessage,
  onDeleteMessage,
  onCopyText,
  onReportUser,
  onBlockUser,
  onAdminDelete,
  onRetrySend,
  onSelectStarterTopic,
  onOpenUserProfile,
  onSelectAnime,
  animeCatalog,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevRoomIdRef = useRef<string>(room.id);
  const prevMessageCountRef = useRef<number>(messages.length);

  const [showJumpPill, setShowJumpPill] = useState(false);
  const [unreadWhileScrolledCount, setUnreadWhileScrolledCount] = useState(0);
  const [dismissedPinBannerId, setDismissedPinBannerId] = useState<string | null>(null);

  const isOfficialRoom = isOfficialBroadcastRoom(room);

  const activePinnedBannerMsg =
    pinnedMessages.find((p) => !p.isDeleted) ||
    messages.filter((m) => m.isPinned && !m.isDeleted).slice(-1)[0] ||
    null;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior,
    });
    isNearBottomRef.current = true;
    setShowJumpPill(false);
    setUnreadWhileScrolledCount(0);
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 120;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowJumpPill(false);
      setUnreadWhileScrolledCount(0);
    } else {
      setShowJumpPill(true);
    }
  }, []);

  // Scroll behavior when room changes or new messages arrive
  useEffect(() => {
    const roomChanged = prevRoomIdRef.current !== room.id;
    const prevCount = prevMessageCountRef.current;
    const nextCount = messages.length;
    const lastMsg = messages[messages.length - 1];

    prevRoomIdRef.current = room.id;
    prevMessageCountRef.current = nextCount;

    if (roomChanged) {
      setDismissedPinBannerId(null);
      scrollToBottom('auto');
      return;
    }

    if (nextCount > prevCount) {
      const addedCount = nextCount - prevCount;
      if (isNearBottomRef.current || lastMsg?.isSelf) {
        scrollToBottom('smooth');
      } else {
        setShowJumpPill(true);
        setUnreadWhileScrolledCount((prev) => prev + addedCount);
      }
    }
  }, [room.id, messages, scrollToBottom]);

  const starterTopics =
    ROOM_STARTER_TOPICS[room.id] || ROOM_STARTER_TOPICS.Global;

  const handleJumpToPinnedMessage = (msg: ChatMessageItem) => {
    const domEl = document.getElementById(`chat-msg-${msg.numericId || msg.id}`);
    if (domEl) {
      domEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    onOpenPinnedDrawer?.();
  };

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col bg-[var(--bg-canvas)]/45 overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 18%, rgba(124, 58, 237, 0.065) 0%, transparent 65%), radial-gradient(rgba(148, 163, 184, 0.07) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 22px 22px',
      }}
    >
      {/* Compact Dismissible Pinned Message Indicator */}
      {activePinnedBannerMsg &&
        dismissedPinBannerId !== activePinnedBannerMsg.id && (
          <div
            data-testid="chat-pinned-message-banner"
            className="shrink-0 px-3.5 py-2 bg-[var(--bg-elevated)]/90 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12px] z-10"
          >
            <button
              type="button"
              onClick={() => handleJumpToPinnedMessage(activePinnedBannerMsg)}
              className="min-w-0 flex-1 flex items-center gap-2 text-left hover:opacity-90"
            >
              <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-400 mr-1.5">
                  Pinned
                </span>
                <span className="font-bold text-[var(--accent-primary)] mr-1">
                  {isOfficialRoom || (!currentUserId && activePinnedBannerMsg.isAdmin)
                    ? `${OFFICIAL_BROADCAST_AUTHOR}:`
                    : `@${activePinnedBannerMsg.user}:`}
                </span>
                <span className="text-[var(--text-secondary)] truncate">
                  {activePinnedBannerMsg.text}
                </span>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setDismissedPinBannerId(activePinnedBannerMsg.id)}
              aria-label="Dismiss pinned message banner"
              className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

      {/* Subtle Top Scroll Fade so scrolling messages never clip harshly under the header */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 inset-x-0 h-3.5 bg-gradient-to-b from-[var(--bg-surface)]/80 to-transparent z-10"
      />

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="chat-message-list"
        className="flex-1 overflow-y-auto px-3 sm:px-5 py-3 custom-scrollbar"
      >
        {/* Older History Pagination Button */}
        {hasMoreOlder && onLoadOlderMessages && !searchQuery && (
          <div className="mb-3 flex justify-center">
            <button
              type="button"
              data-testid="chat-load-older-btn"
              onClick={onLoadOlderMessages}
              disabled={isLoadingOlder}
              className="px-3.5 py-1.5 rounded-full text-[11.5px] font-bold bg-[var(--bg-elevated)] hover:bg-[var(--border-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <History className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>{isLoadingOlder ? 'Loading older messages…' : 'Load older messages'}</span>
            </button>
          </div>
        )}

        {isLoadingInitial && messages.length === 0 && !searchQuery ? (
          /* Smooth Shimmer Message-Bubble Skeletons while Room Messages Load (Zero Empty-State Flash) */
          <div
            data-testid="chat-loading-skeletons"
            aria-label="Loading chat messages"
            className="space-y-3.5 py-2 animate-pulse"
          >
            <div className="flex items-end gap-2">
              <div className="w-8 h-8 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0" />
              <div className="w-[62%] max-w-[260px] h-14 rounded-2xl rounded-bl-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/70 p-3 space-y-2">
                <div className="w-20 h-2.5 rounded bg-[var(--border-subtle)]" />
                <div className="w-full h-3 rounded bg-[var(--border-subtle)]/70" />
              </div>
            </div>

            <div className="flex items-end justify-end gap-2">
              <div className="w-[54%] max-w-[230px] h-11 rounded-2xl rounded-br-sm bg-[#7C3AED]/20 border border-[#7C3AED]/30 p-3 flex items-center">
                <div className="w-full h-3 rounded bg-[#7C3AED]/35" />
              </div>
            </div>

            <div className="flex items-end gap-2">
              <div className="w-8 shrink-0" />
              <div className="w-[70%] max-w-[300px] h-16 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/70 p-3 space-y-2">
                <div className="w-24 h-2.5 rounded bg-[var(--border-subtle)]" />
                <div className="w-full h-3 rounded bg-[var(--border-subtle)]/70" />
                <div className="w-2/3 h-3 rounded bg-[var(--border-subtle)]/50" />
              </div>
            </div>

            <div className="flex items-end gap-2">
              <div className="w-8 h-8 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0" />
              <div className="w-[48%] max-w-[210px] h-11 rounded-2xl rounded-bl-sm bg-[var(--bg-elevated)] border border-[var(--border-subtle)]/70 p-3 flex items-center">
                <div className="w-full h-3 rounded bg-[var(--border-subtle)]/70" />
              </div>
            </div>

            <div className="flex items-end justify-end gap-2">
              <div className="w-[42%] max-w-[190px] h-10 rounded-2xl rounded-br-sm bg-[#7C3AED]/20 border border-[#7C3AED]/30 p-3 flex items-center">
                <div className="w-4/5 h-3 rounded bg-[#7C3AED]/35" />
              </div>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <div
            data-testid="chat-empty-state"
            className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-4 py-8"
          >
            <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] mb-3">
              <MessageSquare className="w-5 h-5" />
            </div>
            <h4 className="text-[15px] font-bold text-[var(--text-primary)]">
              {searchQuery
                ? `No messages match "${searchQuery}"`
                : `Welcome to #${room.fallback}`}
            </h4>
            <p className="text-[12.5px] text-[var(--text-muted)] max-w-sm mt-1">
              {searchQuery
                ? 'Try a different keyword or clear the search filter.'
                : room.description}
            </p>

            {!searchQuery && (!room.readOnlyForNonAdmin || isAdmin) && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 max-w-md">
                {starterTopics.map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    data-testid="chat-starter-chip"
                    onClick={() => onSelectStarterTopic(topic)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-semibold bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)]/15 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)] transition-colors"
                  >
                    <Sparkles className="w-3 h-3 text-[var(--accent-primary)]" />
                    <span>{topic}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="pb-2">
            {messages.map((msg, idx) => {
              const prevMsg = idx > 0 ? messages[idx - 1] : null;
              const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
              const currentDateLabel =
                msg.dateLabel || formatMessageDateSeparator(msg.createdAtIso);
              const prevDateLabel = prevMsg
                ? prevMsg.dateLabel || formatMessageDateSeparator(prevMsg.createdAtIso)
                : null;
              const nextDateLabel = nextMsg
                ? nextMsg.dateLabel || formatMessageDateSeparator(nextMsg.createdAtIso)
                : null;
              const showDateDivider = idx === 0 || currentDateLabel !== prevDateLabel;

              const withinFiveMinutesPrev = (() => {
                if (!prevMsg?.createdAtIso || !msg.createdAtIso) return true;
                const prevMs = new Date(prevMsg.createdAtIso).getTime();
                const currMs = new Date(msg.createdAtIso).getTime();
                if (Number.isNaN(prevMs) || Number.isNaN(currMs)) return true;
                return Math.abs(currMs - prevMs) <= 5 * 60 * 1000;
              })();

              const isGroupedWithPrev =
                !showDateDivider &&
                withinFiveMinutesPrev &&
                Boolean(
                  prevMsg &&
                    shouldGroupChatMessages(
                      {
                        user: prevMsg.user,
                        createdAtIso: prevMsg.createdAtIso,
                      },
                      {
                        user: msg.user,
                        createdAtIso: msg.createdAtIso,
                      }
                    )
                );

              const withinFiveMinutesNext = (() => {
                if (!nextMsg?.createdAtIso || !msg.createdAtIso) return true;
                const nextMs = new Date(nextMsg.createdAtIso).getTime();
                const currMs = new Date(msg.createdAtIso).getTime();
                if (Number.isNaN(nextMs) || Number.isNaN(currMs)) return true;
                return Math.abs(nextMs - currMs) <= 5 * 60 * 1000;
              })();

              const isGroupedWithNext =
                Boolean(nextMsg) &&
                currentDateLabel === nextDateLabel &&
                withinFiveMinutesNext &&
                Boolean(
                  nextMsg &&
                    shouldGroupChatMessages(
                      {
                        user: msg.user,
                        createdAtIso: msg.createdAtIso,
                      },
                      {
                        user: nextMsg.user,
                        createdAtIso: nextMsg.createdAtIso,
                      }
                    )
                );

              const isSelf =
                Boolean(msg.isSelf) ||
                (Boolean(currentUsername) &&
                  msg.user.toLowerCase() === currentUsername.toLowerCase());

              const threadReplyCount = msg.numericId
                ? threadReplyCounts[msg.numericId] || 0
                : 0;

              return (
                <React.Fragment key={msg.id}>
                  {showDateDivider && (
                    <div className="my-3 flex items-center justify-center">
                      <span
                        data-testid="chat-date-separator"
                        className="px-3 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--bg-elevated)]/90 text-[var(--text-muted)] border border-[var(--border-subtle)] shadow-2xs"
                      >
                        {currentDateLabel}
                      </span>
                    </div>
                  )}

                  <MessageBubble
                    message={msg}
                    isGroupedWithPrev={isGroupedWithPrev}
                    isGroupedWithNext={isGroupedWithNext}
                    isSelf={isSelf}
                    isAdmin={isAdmin}
                    isOfficialBroadcast={
                      isOfficialRoom || (!currentUserId && Boolean(msg.isAdmin))
                    }
                    spoilerShieldEnabled={spoilerShieldEnabled}
                    isSpoilerRevealed={Boolean(revealedSpoilers[msg.id])}
                    onRevealSpoiler={onRevealSpoiler}
                    reactions={reactionsByMsg[msg.id] || {}}
                    currentUsername={currentUsername}
                    currentUserId={currentUserId}
                    onToggleReaction={onToggleReaction}
                    onReply={onReply}
                    onOpenThread={onOpenThread}
                    threadReplyCount={threadReplyCount}
                    onTranslateMessage={onTranslateMessage}
                    onToggleSaveMessage={onToggleSaveMessage}
                    onTogglePinMessage={onTogglePinMessage}
                    onEditMessage={onEditMessage}
                    onDeleteMessage={onDeleteMessage}
                    onCopyText={onCopyText}
                    onReportUser={onReportUser}
                    onBlockUser={onBlockUser}
                    onAdminDelete={onAdminDelete}
                    onRetrySend={onRetrySend}
                    onOpenUserProfile={onOpenUserProfile}
                    onSelectAnime={onSelectAnime}
                    animeCatalog={animeCatalog}
                  />
                </React.Fragment>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating "Jump to latest ↓" / "New messages ↓" Pill when user scrolls up */}
      {showJumpPill && messages.length > 0 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            data-testid="chat-jump-to-latest"
            onClick={() => scrollToBottom('smooth')}
            className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-[var(--bg-surface)]/95 backdrop-blur-md border border-[var(--accent-primary)]/40 text-[var(--text-primary)] shadow-lg flex items-center gap-1.5 text-[12px] font-bold hover:border-[var(--accent-primary)] transition-all"
          >
            <ArrowDown className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span>
              {unreadWhileScrolledCount > 0
                ? `${unreadWhileScrolledCount} new message${unreadWhileScrolledCount > 1 ? 's' : ''} ↓`
                : 'Jump to latest ↓'}
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
