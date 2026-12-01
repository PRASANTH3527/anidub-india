import React, { useState } from 'react';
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
  onOpenUserProfile?: (username: string) => void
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
          className="font-bold text-[var(--accent-primary)] hover:underline px-0.5 rounded bg-[var(--accent-primary)]/10"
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
  const [showTranslated, setShowTranslated] = useState(true);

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

  return (
    <div
      id={`chat-msg-${message.numericId || message.id}`}
      data-testid="chat-message-bubble"
      className={`group/msg flex flex-col ${
        isSelf ? 'items-end' : 'items-start'
      } ${isGroupedWithPrev ? 'mt-1' : 'mt-3.5'}`}
    >
      <div
        className={`flex items-end gap-2 max-w-full ${
          isSelf ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {/* Left Avatar Column for Incoming Messages */}
        {!isSelf && (
          <div className="w-8 sm:w-9 shrink-0 flex flex-col items-center">
            {!isGroupedWithPrev ? (
              <button
                type="button"
                onClick={() => onOpenUserProfile?.(message.user)}
                aria-label={`View @${message.user} profile`}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[11px] font-bold text-[var(--accent-primary)] hover:border-[var(--accent-primary)] transition-colors overflow-hidden"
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
              <div className="w-8 sm:w-9" />
            )}
          </div>
        )}

        {/* Message Bubble */}
        <div
          onContextMenu={(e) => {
            if (window.innerWidth < 1024 && !message.isDeleted) {
              e.preventDefault();
              setIsMobileSheetOpen(true);
            }
          }}
          className={`relative w-fit max-w-[82vw] sm:max-w-[72%] px-3.5 py-2 rounded-2xl transition-colors ${
            isSelf
              ? `${
                  !isGroupedWithPrev ? 'rounded-tr-md' : ''
                } bg-[var(--accent-primary)]/14 border border-[var(--accent-primary)]/30 text-[var(--text-primary)]`
              : `${
                  !isGroupedWithPrev ? 'rounded-tl-md' : ''
                } bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]`
          }`}
        >
          {/* Sender Header (only on first incoming message of a group) */}
          {!isGroupedWithPrev && !isSelf && (
            <div className="flex items-center gap-1.5 mb-0.5">
              <button
                type="button"
                onClick={() => onOpenUserProfile?.(message.user)}
                className="text-[12.5px] font-bold text-[var(--accent-primary)] hover:underline truncate max-w-[190px]"
              >
                @{message.user}
              </button>
              {message.isAdmin && (
                <span className="px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase tracking-wider bg-[var(--accent-primary)]/20 text-[var(--accent-primary)]">
                  Mod
                </span>
              )}
              {message.isPinned && (
                <span
                  data-testid="chat-pinned-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase bg-amber-500/15 text-amber-400"
                >
                  <Pin className="w-2.5 h-2.5" />
                  Pinned
                </span>
              )}
              {message.isSaved && (
                <span
                  data-testid="chat-saved-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                >
                  <Bookmark className="w-2.5 h-2.5" />
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Self Pinned / Saved Indicator */}
          {isSelf && (message.isPinned || message.isSaved) && (
            <div className="flex items-center justify-end gap-1.5 mb-1">
              {message.isPinned && (
                <span
                  data-testid="chat-pinned-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase bg-amber-500/15 text-amber-400"
                >
                  <Pin className="w-2.5 h-2.5" />
                  Pinned
                </span>
              )}
              {message.isSaved && (
                <span
                  data-testid="chat-saved-badge"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                >
                  <Bookmark className="w-2.5 h-2.5" />
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Quoted Reply Context Bar */}
          {effectiveReplyUser && !message.isDeleted && (
            <div className="mb-1.5 pl-2.5 pr-2 py-1 rounded-lg bg-[var(--bg-surface)]/75 border-l-2 border-[var(--accent-primary)] text-[11.5px]">
              <span className="font-bold text-[var(--accent-primary)] block truncate">
                @{effectiveReplyUser}
              </span>
              {effectiveReplyText && (
                <span
                  className={`text-[var(--text-muted)] line-clamp-1 ${
                    message.replyToIsDeleted ? 'italic' : ''
                  }`}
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
              className="mb-2 p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--accent-primary)]/35 space-y-2.5 w-full max-w-[320px]"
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
                  className="w-full py-1.5 px-3 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 text-[var(--accent-primary)] text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-colors"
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
              className="text-[13.5px] italic text-[var(--text-muted)] flex items-center justify-between gap-3"
            >
              <span>This message was deleted</span>
              <time className="text-[10.5px] not-italic text-[var(--text-muted)]">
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
              <div className="text-[15px] leading-[1.42] text-[var(--text-primary)] break-words whitespace-pre-wrap">
                <span>
                  {renderTextWithMentions(displayBody, onOpenUserProfile)}
                </span>
                {/* Inline Timestamp, (edited) badge & Mobile Action Trigger */}
                <span className="inline-flex items-center gap-1 float-right ml-2.5 mt-1.5 select-none">
                  {message.editedAt && (
                    <span
                      data-testid="chat-edited-badge"
                      className="text-[10px] italic text-[var(--text-muted)]"
                    >
                      (edited)
                    </span>
                  )}
                  <time className="text-[11px] text-[var(--text-muted)] leading-none">
                    {message.timestamp}
                  </time>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsMobileSheetOpen(true);
                    }}
                    aria-label={`Message options for ${message.user}`}
                    className="lg:hidden w-5 h-5 -mr-1 rounded flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)]">
                  <Languages className="w-3 h-3" />
                  Translated to {message.translatedLangLabel || 'Indian Language'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowTranslated((prev) => !prev)}
                  className="underline hover:text-[var(--text-primary)]"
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
              className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-bold text-[var(--accent-primary)] hover:underline"
            >
              <MessageSquare className="w-3 h-3" />
              <span>
                {threadReplyCount} {threadReplyCount === 1 ? 'thread reply' : 'thread replies'}
              </span>
            </button>
          )}

          {/* Delivery Status Feedback ('Sending…' / 'Failed to send') */}
          {message.deliveryState === 'sending' && (
            <div className="mt-1 flex items-center justify-end gap-1 text-[10.5px] text-[var(--text-muted)]">
              <RefreshCw className="w-2.5 h-2.5 animate-spin" />
              <span>Sending…</span>
            </div>
          )}

          {message.deliveryState === 'failed' && (
            <div className="mt-1 flex items-center justify-end gap-2 text-[11px] text-rose-400 font-semibold">
              <span className="inline-flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                Failed to send
              </span>
              {onRetrySend && (
                <button
                  type="button"
                  onClick={() => onRetrySend(message)}
                  className="underline hover:text-rose-300"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop Hover Actions & Mobile Action Bottom Sheet */}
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
      </div>

      {/* Active Reaction Pills below Bubble */}
      {reactionEntries.length > 0 && !message.isDeleted && (
        <div
          className={`flex flex-wrap items-center gap-1 mt-1 ${
            isSelf ? 'pr-1 justify-end' : 'pl-10 sm:pl-11 justify-start'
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
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11.5px] font-semibold border transition-colors ${
                  hasReacted
                    ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--text-primary)]'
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
