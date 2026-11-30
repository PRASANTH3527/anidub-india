import React, { useState } from 'react';
import { Eye, EyeOff, Film, RefreshCw, AlertCircle, MoreHorizontal } from 'lucide-react';
import { Anime } from '../../../types';
import { AnimePosterThumb } from '../AnimePosterThumb';
import { findMatchingCatalogAnime } from '../../../utils/communityPosterMatch';
import {
  ChatMessageItem,
  extractReplyPrefix,
  getInitials,
} from './chatTypes';
import { MessageActions } from './MessageActions';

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
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: ChatMessageItem) => void;
  onCopyText: (msg: ChatMessageItem) => void;
  onReportUser: (msg: ChatMessageItem) => void;
  onBlockUser: (msg: ChatMessageItem) => void;
  onAdminDelete?: (msgId: string) => void;
  onRetrySend?: (msg: ChatMessageItem) => void;
  onOpenUserProfile?: (username: string) => void;
  onSelectAnime?: (anime: Anime) => void;
  animeCatalog: Anime[];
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
  onToggleReaction,
  onReply,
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

  const { replyUser: prefixReplyUser, cleanBody } = extractReplyPrefix(message.text);
  const effectiveReplyUser = message.replyToUser || prefixReplyUser;
  const effectiveReplyText = message.replyToText;
  const displayBody = message.replyToUser ? message.text : cleanBody;

  const isBlurredSpoiler =
    Boolean(message.isSpoilerFlag) && spoilerShieldEnabled && !isSpoilerRevealed;

  const reactionEntries = Object.entries(reactions || {}).filter(
    ([, users]) => Array.isArray(users) && users.length > 0
  );

  const handleOpenAnimeAttachment = () => {
    if (!message.animeAttachment || !onSelectAnime) return;
    const matched = findMatchingCatalogAnime(animeCatalog, {
      animeId: message.animeAttachment.animeId,
      title: message.animeAttachment.title,
    });
    if (matched) {
      onSelectAnime(matched);
    }
  };

  return (
    <div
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
        {/* Left Avatar Column for Incoming Messages (32-36px, shown only on 1st message of group) */}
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

        {/* Message Bubble (w-fit max-w-[82%] on mobile, 16px rounded corners) */}
        <div
          onContextMenu={(e) => {
            if (window.innerWidth < 1024) {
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
            </div>
          )}

          {/* Quoted Reply Context Bar */}
          {effectiveReplyUser && (
            <div className="mb-1.5 pl-2.5 pr-2 py-1 rounded-lg bg-[var(--bg-surface)]/75 border-l-2 border-[var(--accent-primary)] text-[11.5px]">
              <span className="font-bold text-[var(--accent-primary)] block truncate">
                @{effectiveReplyUser}
              </span>
              {effectiveReplyText && (
                <span className="text-[var(--text-muted)] line-clamp-1">
                  {effectiveReplyText}
                </span>
              )}
            </div>
          )}

          {/* Attached Anime Card with Real Poster */}
          {message.animeAttachment && (
            <div
              data-testid="chat-message-anime-card"
              onClick={handleOpenAnimeAttachment}
              role={onSelectAnime ? 'button' : undefined}
              tabIndex={onSelectAnime ? 0 : undefined}
              className={`mb-2 p-2 rounded-xl bg-[var(--bg-surface)]/90 border border-[var(--border-subtle)] flex items-center gap-2.5 max-w-[280px] ${
                onSelectAnime ? 'cursor-pointer hover:border-[var(--accent-primary)]/50' : ''
              }`}
            >
              <AnimePosterThumb
                catalog={animeCatalog}
                animeId={message.animeAttachment.animeId}
                title={message.animeAttachment.title}
                posterUrl={message.animeAttachment.poster}
                className="w-10 h-14 rounded-lg shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
                  <Film className="w-3 h-3 shrink-0" />
                  <span>Anime Card</span>
                </div>
                <p className="text-[12.5px] font-bold text-[var(--text-primary)] truncate mt-0.5">
                  {message.animeAttachment.title}
                </p>
                {(message.animeAttachment.Language || message.animeAttachment.platform) && (
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    {[message.animeAttachment.Language, message.animeAttachment.platform]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Message Content or Spoiler Blur Card */}
          {isBlurredSpoiler ? (
            <button
              type="button"
              data-testid="chat-spoiler-blur-card"
              onClick={() => onRevealSpoiler(message.id)}
              className="my-0.5 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-2 text-left hover:border-[var(--accent-primary)]/40 transition-colors"
            >
              <EyeOff className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <span className="text-[12px] font-bold text-[var(--text-primary)] block">
                  Spoiler Hidden
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Tap to reveal spoiler message
                </span>
              </div>
            </button>
          ) : (
            <div className="text-[15px] leading-[1.42] text-[var(--text-primary)] break-words whitespace-pre-wrap">
              {message.isSpoilerFlag && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mr-1.5 rounded text-[10px] font-bold uppercase bg-amber-500/15 text-amber-400 align-middle">
                  <Eye className="w-2.5 h-2.5" />
                  Spoiler
                </span>
              )}
              <span>{displayBody}</span>
              {/* Inline Timestamp & Mobile Action Trigger tucked at bottom-right */}
              <span className="inline-flex items-center gap-1 float-right ml-2.5 mt-1.5 select-none">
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
          onCopyText={onCopyText}
          onReportUser={onReportUser}
          onBlockUser={onBlockUser}
          onAdminDelete={onAdminDelete}
        />
      </div>

      {/* Active Reaction Pills below Bubble */}
      {reactionEntries.length > 0 && (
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
