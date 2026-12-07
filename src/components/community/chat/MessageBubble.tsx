import React, { useState, useRef } from 'react';
import {
  RefreshCw,
  AlertCircle,
  MoreHorizontal,
  Radio,
  Pin,
  Bookmark,
  Languages,
  MessageSquare,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { Anime } from '../../../types';
import { findMatchingCatalogAnime } from '../../../utils/communityPosterMatch';
import {
  ChatMessageItem,
  DubRadarCardPayload,
  extractReplyPrefix,
  getInitials,
  getSenderNameColorClass,
} from './chatTypes';
import { MessageActions } from './MessageActions';
import { AnimeAttachment } from './AnimeAttachment';
import { SpoilerGuard } from './SpoilerGuard';

interface MessageBubbleProps {
  message: ChatMessageItem;
  isGroupedWithPrev: boolean;
  isSelf: boolean;
  isAdmin: boolean;
  spoilerShieldEnabled: boolean;
  isSpoilerRevealed: boolean;
  onRevealSpoiler: (msgId: string) => void;
  reactions: Record<string, string[]>;
  currentUsername: string;
  currentUserId?: string | null;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onOpenThread?: (msg: ChatMessageItem) => void;
  threadReplyCount?: number;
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
  onOpenUserProfile?: (username: string) => void;
  onSelectAnime?: (anime: Anime) => void;
  animeCatalog: Anime[];
}

function renderTextWithMentions(
  text: string,
  onOpenUserProfile?: (username: string) => void,
  isSelf?: boolean
): React.ReactNode {
  if (!text) return null;
  const parts = text.split(/(@[a-zA-Z0-9_.-]{2,24})/g);
  return parts.map((part, idx) => {
    if (/^@[a-zA-Z0-9_.-]{2,24}$/.test(part)) {
      const handle = part.slice(1);
      return (
        <button
          key={`${part}-${idx}`}
          type="button"
          data-testid="chat-mention-link"
          onClick={(e) => {
            e.stopPropagation();
            onOpenUserProfile?.(handle);
          }}
          className={`font-semibold hover:underline px-1 rounded cursor-pointer ${
            isSelf
              ? 'text-white bg-white/20'
              : 'text-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
          }`}
        >
          {part}
        </button>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  isGroupedWithPrev,
  isSelf,
  isAdmin,
  spoilerShieldEnabled,
  isSpoilerRevealed,
  onRevealSpoiler,
  reactions,
  currentUsername,
  currentUserId,
  onToggleReaction,
  onReply,
  onOpenThread,
  threadReplyCount = 0,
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
  onOpenUserProfile,
  onSelectAnime,
  animeCatalog,
}) => {
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const [isDesktopActionsActive, setIsDesktopActionsActive] = useState(false);
  const [showTranslated, setShowTranslated] = useState(true);
  const longPressTimerRef = useRef<number | null>(null);

  const { replyUser: prefixReplyUser, cleanBody } = extractReplyPrefix(message.text);
  const effectiveReplyUser = message.replyToUser || prefixReplyUser;
  const effectiveReplyText = message.replyToText;
  const displayBody = message.replyToUser ? message.text : cleanBody;

  const reactionEntries = Object.entries(reactions || {}).filter(
    ([, users]) => Array.isArray(users) && users.length > 0
  );

  const dubRadarCard: DubRadarCardPayload | null =
    message.cardPayload && message.cardPayload.type === 'dub_radar_update'
      ? (message.cardPayload as DubRadarCardPayload)
      : null;

  const spoilerAnimeTitle = message.spoilerAnimeId
    ? findMatchingCatalogAnime(animeCatalog, { animeId: message.spoilerAnimeId })?.title ||
      null
    : null;

  const handleOpenDubRadarAnime = () => {
    if (!dubRadarCard || !onSelectAnime) return;
    const matched = findMatchingCatalogAnime(animeCatalog, {
      animeId: dubRadarCard.animeId,
      title: dubRadarCard.animeTitle,
    });
    if (matched) {
      onSelectAnime(matched);
    } else {
      onSelectAnime({
        id: Number(dubRadarCard.animeId) || 0,
        title: dubRadarCard.animeTitle,
        poster: dubRadarCard.poster || '',
        languages: [dubRadarCard.language],
        platform: dubRadarCard.platform,
      } as unknown as Anime);
    }
  };

  const handleTouchStart = () => {
    if (message.isDeleted) return;
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setIsMobileSheetOpen(true);
    }, 480);
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const senderNameColor = getSenderNameColorClass(message.user);

  return (
    <div
      id={`chat-msg-${message.numericId || message.id}`}
      data-testid="chat-message-bubble"
      onMouseEnter={() => setIsDesktopActionsActive(true)}
      onMouseLeave={() => setIsDesktopActionsActive(false)}
      onFocusCapture={() => setIsDesktopActionsActive(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsDesktopActionsActive(false);
        }
      }}
      className={`group/msg flex flex-col ${
        isSelf ? 'items-end' : 'items-start'
      } ${isGroupedWithPrev ? 'mt-1' : 'mt-3.5'}`}
    >
      <div
        className={`flex items-end gap-2 w-full ${
          isSelf ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {/* Left 34px Circular Avatar Column for Incoming Messages (Only on first message of a group) */}
        {!isSelf && (
          <div className="w-8.5 shrink-0 flex flex-col items-center">
            {!isGroupedWithPrev ? (
              <button
                type="button"
                onClick={() => onOpenUserProfile?.(message.user)}
                aria-label={`View @${message.user} profile`}
                className="w-8.5 h-8.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[11px] font-bold text-[var(--accent-primary)] hover:border-[var(--accent-primary)] transition-colors overflow-hidden cursor-pointer shadow-2xs"
              >
                {message.avatar ? (
                  <img
                    src={message.avatar}
                    alt={message.user}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  getInitials(message.user)
                )}
              </button>
            ) : (
              <div className="w-8.5" />
            )}
          </div>
        )}

        {/* Message Bubble: Right-aligned AniDub Purple Accent Bubble for Self, Left-aligned Soft Elevated Surface Bubble for Others */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onContextMenu={(e) => {
            if (window.innerWidth < 1024 && !message.isDeleted) {
              e.preventDefault();
              setIsMobileSheetOpen(true);
            }
          }}
          className={`relative w-fit max-w-[82%] lg:max-w-[min(65%,540px)] px-3.5 py-2.5 rounded-2xl transition-colors ${
            isSelf
              ? `${
                  !isGroupedWithPrev ? 'rounded-br-xs' : ''
                } bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/50 shadow-xs`
              : `${
                  !isGroupedWithPrev ? 'rounded-bl-xs' : ''
                } bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]`
          }`}
        >
          {/* Sender Header (ONLY on first incoming message of a group): Colored Username + Subtle Role Pill */}
          {!isGroupedWithPrev && !isSelf && (
            <div className="flex items-center gap-1.5 mb-1 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenUserProfile?.(message.user)}
                className={`text-[13px] font-bold hover:underline truncate max-w-[200px] cursor-pointer ${senderNameColor}`}
              >
                @{message.user}
              </button>
              {message.isAdmin ? (
                <span className="px-1.5 py-0.2 rounded-md text-[9.5px] font-extrabold uppercase tracking-wider bg-[var(--accent-primary)]/18 text-[var(--accent-primary)] border border-[var(--accent-primary)]/25">
                  Admin
                </span>
              ) : message.authorRank ? (
                <span className="px-1.5 py-0.2 rounded-md text-[9.5px] font-semibold bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                  {message.authorRank}
                </span>
              ) : null}
              {message.isPinned && (
                <span
                  data-testid="chat-pinned-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-500"
                >
                  <Pin className="w-2.5 h-2.5" />
                  Pinned
                </span>
              )}
              {message.isSaved && (
                <span
                  data-testid="chat-saved-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                >
                  <Bookmark className="w-2.5 h-2.5" />
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Grouped or Self Pinned / Saved Indicator */}
          {(isSelf || isGroupedWithPrev) && (message.isPinned || message.isSaved) && (
            <div className={`flex items-center gap-1.5 mb-1 ${isSelf ? 'justify-end' : 'justify-start'}`}>
              {message.isPinned && (
                <span
                  data-testid="chat-pinned-badge"
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase ${
                    isSelf ? 'bg-white/20 text-white' : 'bg-amber-500/15 text-amber-500'
                  }`}
                >
                  <Pin className="w-2.5 h-2.5" />
                  Pinned
                </span>
              )}
              {message.isSaved && (
                <span
                  data-testid="chat-saved-badge"
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold uppercase ${
                    isSelf
                      ? 'bg-white/20 text-white'
                      : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  }`}
                >
                  <Bookmark className="w-2.5 h-2.5" />
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Quoted Reply Context Bar */}
          {effectiveReplyUser && !message.isDeleted && (
            <div
              className={`mb-1.5 pl-2.5 pr-2 py-1 rounded-lg border-l-2 text-[12px] ${
                isSelf
                  ? 'bg-black/20 border-white/80 text-white'
                  : 'bg-[var(--bg-surface)]/85 border-[var(--accent-primary)] text-[var(--text-primary)]'
              }`}
            >
              <span
                className={`font-semibold block truncate ${
                  isSelf ? 'text-white' : 'text-[var(--accent-primary)]'
                }`}
              >
                @{effectiveReplyUser}
              </span>
              {effectiveReplyText && (
                <span
                  className={`line-clamp-1 ${
                    isSelf ? 'text-white/80' : 'text-[var(--text-muted)]'
                  } ${message.replyToIsDeleted ? 'italic' : ''}`}
                >
                  {effectiveReplyText}
                </span>
              )}
            </div>
          )}

          {/* Official Structured Dub Radar Update Card */}
          {dubRadarCard && !message.isDeleted && (
            <div
              data-testid="chat-dub-radar-card"
              className="mb-2 p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent-primary)]/35 space-y-2 w-full max-w-[310px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] text-[10px] font-extrabold uppercase tracking-wider">
                  <Radio className="w-3 h-3" />
                  Official Dub Radar
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 text-[10px] font-bold">
                  {dubRadarCard.language} Dub
                </span>
              </div>

              <div>
                <p className="text-[13.5px] font-bold text-[var(--text-primary)] leading-snug">
                  {dubRadarCard.animeTitle}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  {dubRadarCard.seasonLabel} • Streaming on {dubRadarCard.platform}
                </p>
              </div>

              {/* Episode Progress Shift */}
              <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
                <div className="flex items-center justify-between text-[11.5px] font-bold">
                  <span className="text-[var(--text-muted)]">
                    {dubRadarCard.previousEps}
                    {dubRadarCard.totalEps ? ` / ${dubRadarCard.totalEps}` : ' eps'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span className="text-emerald-400">
                    {dubRadarCard.currentEps}
                    {dubRadarCard.totalEps ? ` / ${dubRadarCard.totalEps}` : ' eps'}
                  </span>
                </div>
                {dubRadarCard.totalEps && dubRadarCard.totalEps > 0 && (
                  <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((dubRadarCard.currentEps / dubRadarCard.totalEps) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>

              {onSelectAnime && (
                <button
                  type="button"
                  data-testid="chat-dub-radar-view-btn"
                  onClick={handleOpenDubRadarAnime}
                  className="w-full min-h-[34px] py-1.5 px-3 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 text-[var(--accent-primary)] text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>View Anime Details</span>
                </button>
              )}
            </div>
          )}

          {/* Rich Attached Anime Card (when not a Dub Radar card) */}
          {message.animeAttachment && !dubRadarCard && !message.isDeleted && (
            <AnimeAttachment
              attachment={message.animeAttachment}
              animeCatalog={animeCatalog}
              onSelectAnime={onSelectAnime}
            />
          )}

          {/* Soft-Deleted Message Mask OR Episode-Based Smart Spoiler Guard */}
          {message.isDeleted ? (
            <div
              data-testid="chat-deleted-message-mask"
              className={`text-[13.5px] italic flex items-center justify-between gap-3 ${
                isSelf ? 'text-white/80' : 'text-[var(--text-muted)]'
              }`}
            >
              <span>This message was deleted</span>
              <time
                className={`text-[12px] not-italic ${
                  isSelf ? 'text-white/75' : 'text-[var(--text-muted)]'
                }`}
              >
                {message.timestamp}
              </time>
            </div>
          ) : (
            <SpoilerGuard
              messageId={message.id}
              isSpoiler={message.isSpoilerFlag}
              spoilerAnimeId={message.spoilerAnimeId}
              spoilerAnimeTitle={spoilerAnimeTitle}
              spoilerSeason={message.spoilerSeason}
              spoilerEpisode={message.spoilerEpisode}
              spoilerShieldEnabled={spoilerShieldEnabled}
              isManuallyRevealed={isSpoilerRevealed}
              onReveal={onRevealSpoiler}
              userId={currentUserId}
            >
              <div
                className={`text-[15px] leading-[1.45] break-words whitespace-pre-wrap ${
                  isSelf ? 'text-[var(--accent-on-primary)]' : 'text-[var(--text-primary)]'
                }`}
              >
                <span>
                  {renderTextWithMentions(displayBody, onOpenUserProfile, isSelf)}
                </span>
                {/* Inline 12px Subtle Timestamp, (edited) badge & Mobile Action Trigger */}
                <span className="inline-flex items-center gap-1 float-right ml-2.5 mt-1.5 select-none">
                  {message.editedAt && (
                    <span
                      data-testid="chat-edited-badge"
                      className={`text-[11px] italic ${
                        isSelf ? 'text-white/75' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      (edited)
                    </span>
                  )}
                  <time
                    className={`text-[12px] leading-none ${
                      isSelf ? 'text-white/80' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {message.timestamp}
                  </time>
                  <button
                    type="button"
                    data-testid="chat-message-more-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsMobileSheetOpen(true);
                    }}
                    aria-label={`Message options for ${message.user}`}
                    className={`lg:hidden relative w-6 h-6 -mr-1 rounded-md flex items-center justify-center after:content-[''] after:absolute after:-inset-2 ${
                      isSelf
                        ? 'text-white/80 hover:text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </button>
                </span>
              </div>
            </SpoilerGuard>
          )}

          {/* On-Demand Cached Translation Output */}
          {message.translatedText && !message.isDeleted && (
            <div
              data-testid="chat-message-translation"
              className="mt-2 pt-1.5 border-t border-[var(--border-subtle)]/70 text-[13px]"
            >
              {showTranslated && (
                <p className="text-[var(--text-primary)] whitespace-pre-wrap break-words mb-1">
                  {message.translatedText}
                </p>
              )}
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)]">
                  <Languages className="w-3 h-3" />
                  Translated to {message.translatedLangLabel || 'Indian Language'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowTranslated((prev) => !prev)}
                  className="underline hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showTranslated ? 'Hide translation' : 'Show translation'}
                </button>
              </div>
            </div>
          )}

          {/* Thread Replies Link */}
          {onOpenThread && threadReplyCount > 0 && !message.isDeleted && (
            <button
              type="button"
              data-testid="chat-open-thread-count-btn"
              onClick={() => onOpenThread(message)}
              className="mt-1.5 inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
            >
              <MessageSquare className="w-3 h-3" />
              <span>
                {threadReplyCount} {threadReplyCount === 1 ? 'thread reply' : 'thread replies'}
              </span>
            </button>
          )}

          {/* Delivery Status Feedback ('Sending…' / 'Failed to send') */}
          {message.deliveryState === 'sending' && (
            <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-[var(--text-muted)]">
              <RefreshCw className="w-2.5 h-2.5 animate-spin" />
              <span>Sending…</span>
            </div>
          )}

          {message.deliveryState === 'failed' && (
            <div className="mt-1 flex items-center justify-end gap-2 text-[11.5px] text-rose-400 font-semibold">
              <span className="inline-flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                Failed to send
              </span>
              {onRetrySend && (
                <button
                  type="button"
                  onClick={() => onRetrySend(message)}
                  className="underline hover:text-rose-300 cursor-pointer"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Floating Hover Toolbar & Mobile Action Bottom Sheet (Mounted ONLY on active hover/focus or mobile sheet open -> Zero DOM Clutter) */}
        {(isDesktopActionsActive || isMobileSheetOpen) && !message.isDeleted && (
          <MessageActions
            message={message}
            isSelf={isSelf}
            isAdmin={isAdmin}
            isMobileSheetOpen={isMobileSheetOpen}
            onCloseMobileSheet={() => setIsMobileSheetOpen(false)}
            onToggleReaction={onToggleReaction}
            onReply={onReply}
            onOpenThread={onOpenThread}
            onTranslateMessage={onTranslateMessage}
            onToggleSaveMessage={onToggleSaveMessage}
            onTogglePinMessage={onTogglePinMessage}
            onEditMessage={onEditMessage}
            onDeleteMessage={onDeleteMessage}
            onCopyText={onCopyText}
            onReportUser={onReportUser}
            onBlockUser={onBlockUser}
            onAdminDelete={onAdminDelete}
          />
        )}
      </div>

      {/* Active Reaction Pills below Bubble (Only reactions that actually exist on the message, with 44px tap area comfort) */}
      {reactionEntries.length > 0 && !message.isDeleted && (
        <div
          className={`flex flex-wrap items-center gap-1.5 mt-1 ${
            isSelf ? 'pr-1 justify-end' : 'pl-10 justify-start'
          }`}
        >
          {reactionEntries.map(([emoji, users]) => {
            const hasReacted = users.includes(currentUsername);
            return (
              <button
                key={emoji}
                type="button"
                data-testid="chat-reaction-pill"
                onClick={() => onToggleReaction(message.id, emoji)}
                aria-label={`${emoji} reaction (${users.length})`}
                className={`relative min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer after:content-[''] after:absolute after:-inset-y-1.5 after:inset-x-0 ${
                  hasReacted
                    ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/45 text-[var(--text-primary)]'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]'
                }`}
              >
                <span>{emoji}</span>
                <span>{users.length}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
