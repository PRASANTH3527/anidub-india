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
  Plus,
  LogIn,
  Check,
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
  const [isAttachmentMenuOpen, setIsAttachmentMenuOpen] = useState(false);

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

  const hasActiveAttachmentOrSpoiler = Boolean(
    composerAttachment || isComposerSpoiler || isAnimePickerOpen
  );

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
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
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
          className="px-3.5 py-2 bg-rose-500/12 border-b border-rose-500/30 flex items-center justify-between gap-2 text-[12px] text-rose-400 font-medium"
        >
          <span className="truncate">{chatError}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss chat error"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-rose-400 hover:bg-rose-500/15 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Single-[+] Theme-Aware Attachment Sheet (Attach Anime Card + Spoiler Tag Episode Shield) */}
      {isAttachmentMenuOpen && (
        <div
          data-testid="chat-attachment-options-sheet"
          className="px-3 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/75 space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Add to Message
            </span>
            <button
              type="button"
              onClick={() => setIsAttachmentMenuOpen(false)}
              aria-label="Close attachment options"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="chat-attach-anime-btn"
              onClick={() => {
                setIsAttachmentMenuOpen(false);
                onToggleAnimePicker();
              }}
              className={`min-h-[44px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                isAnimePickerOpen || composerAttachment
                  ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--text-primary)]'
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                  <Film className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="text-[13px] font-semibold block truncate">
                    Attach Anime Card
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] block truncate">
                    Share verified dub & OTT card
                  </span>
                </span>
              </span>
              {composerAttachment && (
                <Check className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              )}
            </button>

            <button
              type="button"
              data-testid="chat-spoiler-compose-btn"
              aria-pressed={isComposerSpoiler}
              onClick={() => {
                onToggleComposerSpoiler();
                setIsAttachmentMenuOpen(false);
              }}
              className={`min-h-[44px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                isComposerSpoiler
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                  : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-amber-400 shrink-0">
                  <Eye className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="text-[13px] font-semibold block truncate">
                    Spoiler Tag (Episode Shield)
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] block truncate">
                    {isComposerSpoiler ? 'Active — Tap to remove' : 'Protect plot twists by episode'}
                  </span>
                </span>
              </span>
              {isComposerSpoiler && (
                <Check className="w-4 h-4 text-amber-400 shrink-0" />
              )}
            </button>
          </div>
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
                    className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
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
                  className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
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
                <span className="font-semibold text-[var(--text-primary)] truncate max-w-[170px]">
                  {composerAttachment.title}
                </span>
                <button
                  type="button"
                  onClick={onClearAttachment}
                  aria-label="Remove attached anime"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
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
                  className="ml-0.5 hover:text-amber-300 cursor-pointer"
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
                Episode Shield:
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
              className="w-9 h-9 rounded-xl hover:bg-[var(--bg-surface)] flex items-center justify-center text-base shrink-0 transition-transform active:scale-110 cursor-pointer"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Main Composer Row */}
      {isReadOnlyRoom ? (
        <div
          data-testid="chat-readonly-banner"
          className="min-h-[56px] px-4 py-2.5 flex items-center justify-center gap-2 text-[12.5px] font-semibold text-[var(--text-muted)] bg-[var(--bg-elevated)]/50"
        >
          <Lock className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <span>Only verified AniDub editors can publish here</span>
        </div>
      ) : !isSignedIn && onSignInClick ? (
        /* Guest (Signed-out) Layout: Clean, full-width, high-contrast guest bar */
        <div
          data-testid="chat-guest-signin-bar"
          className="min-h-[60px] px-3 sm:px-4 py-2 flex items-center justify-between gap-3 bg-[var(--bg-surface)]"
        >
          <span className="text-[13.5px] font-medium text-[var(--text-secondary)] truncate">
            Sign in to join the conversation
          </span>
          <button
            type="button"
            onClick={onSignInClick}
            data-testid="chat-signin-cta-btn"
            className="h-11 min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[14px] font-bold inline-flex items-center gap-2 shrink-0 transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign In</span>
          </button>
        </div>
      ) : (
        /* Sticky Modern Bottom Composer: Rounded Pill Input Bar + Inline Emoji Picker Button + Prominent Circular Purple Send Button */
        <form
          onSubmit={onSubmit}
          className="min-h-[60px] px-2.5 sm:px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] flex items-center gap-2"
        >
          {/* Single [ + ] Attachment & Spoiler Sheet Button (44x44px circular) */}
          <button
            type="button"
            onClick={() => setIsAttachmentMenuOpen((prev) => !prev)}
            data-testid="chat-attachment-plus-btn"
            aria-label="Open message attachments and spoiler shield"
            aria-expanded={isAttachmentMenuOpen}
            title="Attach Anime Card or Spoiler Shield"
            className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer border ${
              isAttachmentMenuOpen || hasActiveAttachmentOrSpoiler
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border-[var(--accent-primary)]/35'
                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
            }`}
          >
            <Plus
              className={`w-5 h-5 transition-transform duration-150 ${
                isAttachmentMenuOpen ? 'rotate-45' : ''
              }`}
            />
          </button>

          {/* Rounded Pill Input Bar with Inline Emoji Picker Button */}
          <div className="flex-1 min-w-0 h-11 min-h-[44px] pl-4 pr-1.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus-within:border-[var(--accent-primary)] flex items-center gap-1 transition-colors">
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              placeholder={
                editingMessage
                  ? 'Edit your message...'
                  : `Message #${room.fallback}...`
              }
              aria-label={`Message #${room.fallback}`}
              data-testid="chat-message-input"
              maxLength={480}
              className="flex-1 min-w-0 h-10 bg-transparent text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {/* Inline Emoji Toggle Button */}
            <button
              type="button"
              onClick={onToggleEmojiStrip}
              data-testid="chat-emoji-toggle-btn"
              aria-label="Toggle quick emojis"
              aria-pressed={isEmojiStripOpen}
              title="Quick Emojis"
              className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                isEmojiStripOpen
                  ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Smile className="w-4.5 h-4.5" />
            </button>
          </div>

          {/* Prominent Circular Purple Send Button (44x44px) with High-Contrast White Send Icon */}
          <button
            type="submit"
            data-testid="chat-send-btn"
            aria-label={editingMessage ? 'Save edited message' : 'Send message'}
            disabled={!inputValue.trim() && !composerAttachment}
            style={{
              background: 'linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)',
              color: '#FFFFFF',
            }}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full text-white border border-[#8B5CF6]/45 flex items-center justify-center shrink-0 disabled:opacity-40 shadow-md hover:brightness-110 active:scale-95 transition-all cursor-pointer"
          >
            <Send className="w-4 h-4 text-white translate-x-[0.5px]" />
          </button>
        </form>
      )}
    </div>
  );
};
