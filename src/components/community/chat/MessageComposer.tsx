import React, { useState, useEffect } from 'react';
import {
  Eye,
  Film,
  Lock,
  Reply,
  Edit3,
  Send,
  Smile,
  AtSign,
  X,
} from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import {
  searchCommunityMentions,
  type ApiMentionUserSuggestion,
} from '../../../services/communityApi';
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
  editingMessage?: ChatMessageItem | null;
  onCancelEdit?: () => void;
  composerAttachment: ChatAnimeAttachment | null;
  onClearAttachment: () => void;
  onSelectAttachment: (attachment: ChatAnimeAttachment) => void;
  isAnimePickerOpen: boolean;
  onToggleAnimePicker: () => void;
  animePickerQuery: string;
  onAnimePickerQueryChange: (q: string) => void;
  isComposerSpoiler: boolean;
  onToggleComposerSpoiler: () => void;
  spoilerAnimeId?: string;
  onSpoilerAnimeIdChange?: (animeId: string) => void;
  spoilerSeason?: string;
  onSpoilerSeasonChange?: (season: string) => void;
  spoilerEpisode?: string;
  onSpoilerEpisodeChange?: (episode: string) => void;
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
  editingMessage,
  onCancelEdit,
  composerAttachment,
  onClearAttachment,
  onSelectAttachment,
  isAnimePickerOpen,
  onToggleAnimePicker,
  animePickerQuery,
  onAnimePickerQueryChange,
  isComposerSpoiler,
  onToggleComposerSpoiler,
  spoilerAnimeId = '',
  onSpoilerAnimeIdChange,
  spoilerSeason = '1',
  onSpoilerSeasonChange,
  spoilerEpisode = '',
  onSpoilerEpisodeChange,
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

  // @handle mention autocomplete state
  const [mentionSuggestions, setMentionSuggestions] = useState<ApiMentionUserSuggestion[]>([]);
  const [activeMentionToken, setActiveMentionToken] = useState<string | null>(null);

  useEffect(() => {
    const match = String(inputValue || '').match(/(?:^|\s)@([a-zA-Z0-9_.-]{1,20})$/);
    if (!match) {
      setActiveMentionToken(null);
      setMentionSuggestions([]);
      return;
    }
    const query = match[1];
    setActiveMentionToken(query);
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchCommunityMentions(query);
        if (!cancelled) {
          setMentionSuggestions(res.users || []);
        }
      } catch {
        if (!cancelled) setMentionSuggestions([]);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inputValue]);

  const handleSelectMention = (handle: string) => {
    const nextValue = String(inputValue || '').replace(
      /(@[a-zA-Z0-9_.-]{1,20})$/,
      `@${handle} `
    );
    onInputChange(nextValue);
    setActiveMentionToken(null);
    setMentionSuggestions([]);
    inputRef?.current?.focus();
  };

  return (
    <div
      data-testid="chat-pinned-composer"
      className="relative shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] z-20"
    >
      {/* Floating @handle Autocomplete Popover */}
      {activeMentionToken !== null && mentionSuggestions.length > 0 && (
        <div
          data-testid="chat-mention-autocomplete-popover"
          className="absolute bottom-full left-3 mb-1.5 w-64 max-h-52 overflow-y-auto rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xl p-1.5 z-30"
        >
          <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
            <AtSign className="w-3 h-3 text-[var(--accent-primary)]" />
            <span>Mention Community Member</span>
          </div>
          {mentionSuggestions.map((u) => (
            <button
              key={u.handle}
              type="button"
              data-testid="chat-mention-suggestion-item"
              onClick={() => handleSelectMention(u.handle)}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-left transition-colors"
            >
              <div className="min-w-0">
                <span className="text-[12.5px] font-bold text-[var(--accent-primary)] block truncate">
                  @{u.handle}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] block truncate">
                  {u.displayName}
                </span>
              </div>
              <span className="text-[10px] font-bold text-[var(--text-muted)] shrink-0">
                {u.xp} XP
              </span>
            </button>
          ))}
        </div>
      )}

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

      {/* Active Context Preview Bar (Edit / Reply / Attached Anime / Episode Spoiler Tag) */}
      {(editingMessage || replyToMessage || composerAttachment || isComposerSpoiler) && (
        <div className="px-3 pt-2 pb-1.5 flex flex-col gap-1.5 border-b border-[var(--border-subtle)]/60 bg-[var(--bg-elevated)]/40">
          <div className="flex flex-wrap items-center gap-2">
            {editingMessage && (
              <div
                data-testid="chat-edit-preview"
                className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[12px] max-w-full"
              >
                <Edit3 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                <span className="font-bold text-[var(--accent-primary)] shrink-0">
                  Editing message
                </span>
                <span className="text-[var(--text-muted)] truncate max-w-[180px] sm:max-w-[260px]">
                  {editingMessage.text}
                </span>
                {onCancelEdit && (
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    aria-label="Cancel edit"
                    className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {replyToMessage && !editingMessage && (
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

          {/* Optional Episode-Based Smart Spoiler Metadata Selector */}
          {isComposerSpoiler && onSpoilerEpisodeChange && (
            <div
              data-testid="chat-episode-spoiler-controls"
              className="flex flex-wrap items-center gap-1.5 text-[11.5px]"
            >
              <span className="text-[var(--text-muted)] font-semibold">
                Smart Episode Shield (optional):
              </span>
              {onSpoilerAnimeIdChange && (
                <select
                  aria-label="Spoiler Anime"
                  data-testid="chat-spoiler-anime-select"
                  value={spoilerAnimeId}
                  onChange={(e) => onSpoilerAnimeIdChange(e.target.value)}
                  className="h-7 px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)] max-w-[160px]"
                >
                  <option value="">Any / General Anime</option>
                  {animeCatalog.slice(0, 80).map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.title}
                    </option>
                  ))}
                </select>
              )}
              {onSpoilerSeasonChange && (
                <input
                  type="number"
                  min={1}
                  max={50}
                  aria-label="Spoiler Season Number"
                  data-testid="chat-spoiler-season-input"
                  value={spoilerSeason}
                  onChange={(e) => onSpoilerSeasonChange(e.target.value)}
                  placeholder="S#"
                  className="w-14 h-7 px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)]"
                />
              )}
              <input
                type="number"
                min={1}
                max={2000}
                aria-label="Spoiler Episode Number"
                data-testid="chat-spoiler-episode-input"
                value={spoilerEpisode}
                onChange={(e) => onSpoilerEpisodeChange(e.target.value)}
                placeholder="Episode #"
                className="w-24 h-7 px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-primary)]"
              />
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
            Only verified AniDub editors can publish here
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
                editingMessage
                  ? 'Edit your message...'
                  : isSignedIn
                    ? `Message #${room.fallback} (Type @ to mention)...`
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
              data-testid="chat-signin-cta-btn"
              className="h-11 min-w-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[14px] font-bold shrink-0 transition-colors cursor-pointer"
            >
              Sign In
            </button>
          ) : (
            <button
              type="submit"
              data-testid="chat-send-btn"
              aria-label={editingMessage ? 'Save edited message' : 'Send message'}
              disabled={!inputValue.trim() && !composerAttachment}
              className="w-11 h-11 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </form>
      )}
    </div>
  );
};
