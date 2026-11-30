import React from 'react';
import {
  Eye,
  Film,
  Lock,
  Reply,
  Send,
  Smile,
  X,
} from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { AnimePosterThumb } from '../AnimePosterThumb';
import { AnimeAttachmentSheet } from './AnimeAttachmentSheet';
import {
  COMPOSER_EMOJIS,
  ChatMessageItem,
  ChatRoomConfig,
} from './chatTypes';

interface MessageComposerProps {
  room: ChatRoomConfig;
  isSignedIn: boolean;
  isAdmin: boolean;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  replyToMessage: ChatMessageItem | null;
  onCancelReply: () => void;
  composerAttachment: ChatAnimeAttachment | null;
  onClearAttachment: () => void;
  onSelectAttachment: (attachment: ChatAnimeAttachment) => void;
  isAnimePickerOpen: boolean;
  onToggleAnimePicker: () => void;
  animePickerQuery: string;
  onAnimePickerQueryChange: (q: string) => void;
  isComposerSpoiler: boolean;
  onToggleComposerSpoiler: () => void;
  isEmojiStripOpen: boolean;
  onToggleEmojiStrip: () => void;
  onInsertEmoji: (emoji: string) => void;
  chatError: string | null;
  onDismissError: () => void;
  onSignInClick?: () => void;
  animeCatalog: Anime[];
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const MessageComposer: React.FC<MessageComposerProps> = ({
  room,
  isSignedIn,
  isAdmin,
  inputValue,
  onInputChange,
  onSubmit,
  replyToMessage,
  onCancelReply,
  composerAttachment,
  onClearAttachment,
  onSelectAttachment,
  isAnimePickerOpen,
  onToggleAnimePicker,
  animePickerQuery,
  onAnimePickerQueryChange,
  isComposerSpoiler,
  onToggleComposerSpoiler,
  isEmojiStripOpen,
  onToggleEmojiStrip,
  onInsertEmoji,
  chatError,
  onDismissError,
  onSignInClick,
  animeCatalog,
  inputRef,
}) => {
  const isReadOnlyRoom = Boolean(room.readOnlyForNonAdmin && !isAdmin);

  return (
    <div
      data-testid="chat-pinned-composer"
      className="shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] z-20"
    >
      {/* Inline Error Banner */}
      {chatError && (
        <div
          role="alert"
          className="px-3.5 py-2 bg-rose-500/12 border-b border-rose-500/30 flex items-center justify-between gap-2 text-[12px] text-rose-300 font-medium"
        >
          <span className="truncate">{chatError}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss chat error"
            className="w-6 h-6 rounded flex items-center justify-center text-rose-300 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Anime Catalog Attachment Picker Sheet */}
      <AnimeAttachmentSheet
        isOpen={isAnimePickerOpen}
        onClose={onToggleAnimePicker}
        query={animePickerQuery}
        onQueryChange={onAnimePickerQueryChange}
        animeCatalog={animeCatalog}
        onSelectAttachment={onSelectAttachment}
      />

      {/* Active Context Preview Bar (Reply / Attached Anime / Spoiler Tag) */}
      {(replyToMessage || composerAttachment || isComposerSpoiler) && (
        <div className="px-3 pt-2 pb-1 flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)]/60 bg-[var(--bg-elevated)]/40">
          {replyToMessage && (
            <div
              data-testid="chat-reply-preview"
              className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] max-w-full"
            >
              <Reply className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <span className="font-bold text-[var(--accent-primary)] shrink-0">
                @{replyToMessage.user}
              </span>
              <span className="text-[var(--text-muted)] truncate max-w-[180px] sm:max-w-[260px]">
                {replyToMessage.text}
              </span>
              <button
                type="button"
                onClick={onCancelReply}
                aria-label="Cancel reply"
                className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {composerAttachment && (
            <div
              data-testid="chat-attachment-preview"
              className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--accent-primary)]/30 text-[12px]"
            >
              <AnimePosterThumb
                catalog={animeCatalog}
                animeId={composerAttachment.animeId}
                title={composerAttachment.title}
                posterUrl={composerAttachment.poster}
                className="w-5 h-7 rounded shrink-0"
              />
              <span className="font-bold text-[var(--text-primary)] truncate max-w-[170px]">
                {composerAttachment.title}
              </span>
              <button
                type="button"
                onClick={onClearAttachment}
                aria-label="Remove attached anime"
                className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isComposerSpoiler && (
            <div
              data-testid="chat-spoiler-mode-pill"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[11.5px] font-bold"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Spoiler Tag ON</span>
              <button
                type="button"
                onClick={onToggleComposerSpoiler}
                aria-label="Disable spoiler tag"
                className="ml-0.5 hover:text-amber-200"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Toggleable Quick Emoji Strip */}
      {isEmojiStripOpen && (
        <div
          data-testid="chat-emoji-picker-strip"
          className="px-3 py-1.5 flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)]/60 bg-[var(--bg-elevated)]/50 no-scrollbar"
        >
          {COMPOSER_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onInsertEmoji(emoji)}
              aria-label={`Insert ${emoji}`}
              className="w-9 h-9 rounded-xl hover:bg-[var(--bg-surface)] flex items-center justify-center text-base shrink-0 transition-transform active:scale-110"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Main Composer Row (min-h-[52px]) */}
      {isReadOnlyRoom ? (
        <div
          data-testid="chat-readonly-banner"
          className="min-h-[56px] px-4 py-2.5 flex items-center justify-center gap-2 text-[12.5px] font-semibold text-[var(--text-muted)] bg-[var(--bg-elevated)]/50"
        >
          <Lock className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span>
            #{room.fallback} is an official broadcast channel. Only verified moderators can post here.
          </span>
        </div>
      ) : (
        <form
          onSubmit={onSubmit}
          className="min-h-[56px] px-2 sm:px-3 py-1.5 flex items-center gap-1"
        >
          {/* Attach Anime Card Button (44x44px) */}
          <button
            type="button"
            onClick={onToggleAnimePicker}
            data-testid="chat-attach-anime-btn"
            aria-label="Attach Anime Card"
            title="Attach Anime Card"
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
              isAnimePickerOpen || composerAttachment
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Film className="w-4 h-4" />
          </button>

          {/* Toggle Spoiler Tag Button (44x44px) */}
          <button
            type="button"
            onClick={onToggleComposerSpoiler}
            data-testid="chat-spoiler-compose-btn"
            aria-label="Mark message as spoiler"
            aria-pressed={isComposerSpoiler}
            title="Mark message as Spoiler"
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
              isComposerSpoiler
                ? 'bg-amber-500/15 text-amber-400'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Eye className="w-4 h-4" />
          </button>

          {/* Toggle Quick Emoji Strip Button (44x44px) */}
          <button
            type="button"
            onClick={onToggleEmojiStrip}
            data-testid="chat-emoji-toggle-btn"
            aria-label="Toggle quick emojis"
            aria-pressed={isEmojiStripOpen}
            title="Quick Emojis"
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
              isEmojiStripOpen
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Smile className="w-4 h-4" />
          </button>

          {/* Text Input */}
          <div className="flex-1 min-w-0">
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={
                isSignedIn
                  ? `Message #${room.fallback}...`
                  : `Message #${room.fallback} (Sign in to post)...`
              }
              aria-label={`Message #${room.fallback}`}
              data-testid="chat-message-input"
              maxLength={480}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[14.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
            />
          </div>

          {/* Send / Sign In Button (44x44px) */}
          {!isSignedIn && onSignInClick && !inputValue.trim() ? (
            <button
              type="button"
              onClick={onSignInClick}
              className="h-11 px-3.5 rounded-xl bg-[var(--accent-primary)] text-[var(--bg-base)] text-[12.5px] font-bold shrink-0 hover:opacity-95 transition-opacity"
            >
              Sign In
            </button>
          ) : (
            <button
              type="submit"
              data-testid="chat-send-btn"
              aria-label="Send message"
              disabled={!inputValue.trim() && !composerAttachment}
              className="w-11 h-11 rounded-xl bg-[var(--accent-primary)] text-[var(--bg-base)] flex items-center justify-center shrink-0 disabled:opacity-40 hover:opacity-95 transition-opacity"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </form>
      )}
    </div>
  );
};
