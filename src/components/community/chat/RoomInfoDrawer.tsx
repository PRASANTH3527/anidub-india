import React, { useMemo } from 'react';
import {
  Film,
  Hash,
  Pin,
  Bookmark,
  Bell,
  BellOff,
  Ban,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { findMatchingCatalogAnime } from '../../../utils/communityPosterMatch';
import { AnimePosterThumb } from '../AnimePosterThumb';
import { ChatMessageItem, ChatRoomConfig } from './chatTypes';

interface RoomInfoDrawerProps {
  room: ChatRoomConfig;
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessageItem[];
  pinnedMessages?: ChatMessageItem[];
  savedMessages?: ChatMessageItem[];
  onTogglePinMessage?: (msg: ChatMessageItem) => void;
  onToggleSaveMessage?: (msg: ChatMessageItem) => void;
  isRoomMuted?: boolean;
  onToggleMuteRoom?: () => void;
  blockedUsers?: string[];
  onUnblockUser?: (handle: string) => void;
  isAdmin?: boolean;
  animeCatalog: Anime[];
  onSelectAnime?: (anime: Anime) => void;
}

export const RoomInfoDrawer: React.FC<RoomInfoDrawerProps> = ({
  room,
  isOpen,
  onClose,
  messages,
  pinnedMessages = [],
  savedMessages = [],
  onTogglePinMessage,
  onToggleSaveMessage,
  isRoomMuted = false,
  onToggleMuteRoom,
  blockedUsers = [],
  onUnblockUser,
  isAdmin = false,
  animeCatalog,
  onSelectAnime,
}) => {
  const sharedAnimeList = useMemo(() => {
    const seen = new Set<string>();
    const list: ChatAnimeAttachment[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const att = messages[i]?.animeAttachment;
      if (!att || !att.title) continue;
      const key = `${att.animeId || ''}-${att.title.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(att);
      if (list.length >= 8) break;
    }
    return list;
  }, [messages]);

  if (!isOpen) return null;

  const content = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)]">
      {/* Drawer Header */}
      <div className="h-[60px] px-4 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Hash className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <h4 className="text-[14px] font-bold truncate">Room Info</h4>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Room Info"
          className="w-9 h-9 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Drawer Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5 custom-scrollbar">
        {/* Room Identity Card */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[15px] font-bold text-[var(--accent-primary)] shrink-0">
              {room.badgeText}
            </div>
            <div className="min-w-0">
              <h5 className="text-[15px] font-bold text-[var(--text-primary)] truncate">
                #{room.fallback}
              </h5>
              <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                {room.shortTag}
              </span>
            </div>
          </div>

          {onToggleMuteRoom && (
            <button
              type="button"
              data-testid="room-info-mute-toggle"
              onClick={onToggleMuteRoom}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1 shrink-0 transition-colors ${
                isRoomMuted
                  ? 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isRoomMuted ? (
                <>
                  <BellOff className="w-3.5 h-3.5" />
                  <span>Muted</span>
                </>
              ) : (
                <>
                  <Bell className="w-3.5 h-3.5" />
                  <span>Mute</span>
                </>
              )}
            </button>
          )}
        </div>

        <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          {room.description}
        </p>

        {/* Pinned Notice */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            <Pin className="w-3.5 h-3.5" />
            <span>Pinned Notice</span>
          </div>
          <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
            {room.pinnedNotice}
          </p>
        </div>

        {/* Pinned Messages List */}
        <div className="space-y-2" data-testid="room-info-pinned-section">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Pin className="w-3.5 h-3.5 text-amber-400" />
              Pinned Messages
            </span>
            {pinnedMessages.length > 0 && (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                {pinnedMessages.length}
              </span>
            )}
          </div>

          {pinnedMessages.length === 0 ? (
            <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
              No pinned messages in #{room.fallback} yet.
            </div>
          ) : (
            <div className="space-y-1.5">
              {pinnedMessages.map((pm) => (
                <div
                  key={pm.id}
                  data-testid="room-info-pinned-item"
                  className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/75 border border-[var(--border-subtle)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-bold text-[var(--accent-primary)] truncate">
                      @{pm.user}
                    </span>
                    {isAdmin && onTogglePinMessage && (
                      <button
                        type="button"
                        onClick={() => onTogglePinMessage(pm)}
                        className="text-[10.5px] font-semibold text-amber-400 hover:underline"
                      >
                        Unpin
                      </button>
                    )}
                  </div>
                  <p className="text-[12px] text-[var(--text-primary)] line-clamp-2 break-words">
                    {pm.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Saved Messages List */}
        <div className="space-y-2" data-testid="room-info-saved-section">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              Saved Messages
            </span>
            {savedMessages.length > 0 && (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                {savedMessages.length}
              </span>
            )}
          </div>

          {savedMessages.length === 0 ? (
            <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
              Bookmark important messages using the Save icon on any chat bubble.
            </div>
          ) : (
            <div className="space-y-1.5">
              {savedMessages.map((sm) => (
                <div
                  key={sm.id}
                  data-testid="room-info-saved-item"
                  className="p-2.5 rounded-xl bg-[var(--bg-elevated)]/75 border border-[var(--border-subtle)] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-bold text-[var(--accent-primary)] truncate">
                      @{sm.user}
                    </span>
                    {onToggleSaveMessage && (
                      <button
                        type="button"
                        onClick={() => onToggleSaveMessage(sm)}
                        className="text-[10.5px] font-semibold text-[var(--text-muted)] hover:text-rose-400"
                      >
                        Unsave
                      </button>
                    )}
                  </div>
                  <p className="text-[12px] text-[var(--text-primary)] line-clamp-2 break-words">
                    {sm.text}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shared Anime in This Room */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              Shared Anime
            </span>
            {sharedAnimeList.length > 0 && (
              <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                {sharedAnimeList.length}
              </span>
            )}
          </div>

          {sharedAnimeList.length === 0 ? (
            <div className="p-3 rounded-xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)] text-[12px] text-[var(--text-muted)]">
              Anime cards shared in #{room.fallback} appear here. Tap the film icon in the composer to share an anime.
            </div>
          ) : (
            <div className="space-y-1.5">
              {sharedAnimeList.map((att, index) => (
                <button
                  key={`${att.animeId || att.title}-${index}`}
                  type="button"
                  onClick={() => {
                    if (!onSelectAnime) return;
                    const matched = findMatchingCatalogAnime(animeCatalog, {
                      animeId: att.animeId,
                      title: att.title,
                    });
                    if (matched) onSelectAnime(matched);
                  }}
                  className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-[var(--bg-elevated)]/65 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-left transition-colors"
                >
                  <AnimePosterThumb
                    catalog={animeCatalog}
                    animeId={att.animeId}
                    title={att.title}
                    posterUrl={att.poster}
                    className="w-8 h-11 rounded-md shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-bold text-[var(--text-primary)] truncate">
                      {att.title}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {[att.Language, att.platform].filter(Boolean).join(' • ') ||
                        'Official Catalog'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Blocked Users Management */}
        {blockedUsers.length > 0 && (
          <div className="space-y-2" data-testid="room-info-blocked-section">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Ban className="w-3.5 h-3.5 text-rose-400" />
              Blocked Users ({blockedUsers.length})
            </span>
            <div className="space-y-1.5">
              {blockedUsers.map((handle) => (
                <div
                  key={handle}
                  className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12px]"
                >
                  <span className="font-semibold text-[var(--text-primary)] truncate">
                    @{handle}
                  </span>
                  {onUnblockUser && (
                    <button
                      type="button"
                      onClick={() => onUnblockUser(handle)}
                      className="text-[11px] font-bold text-[var(--accent-primary)] hover:underline"
                    >
                      Unblock
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Community Guidelines */}
        <div className="p-3 rounded-xl bg-[var(--bg-elevated)]/50 border border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Room Guidelines</span>
          </div>
          <ul className="space-y-1.5 text-[12px] text-[var(--text-muted)] list-disc pl-4">
            <li>Keep regional language discussions welcoming and respectful.</li>
            <li>Use the Spoiler Eye icon before discussing major plot twists.</li>
            <li>Only discuss official licensed OTT platforms (no piracy links).</li>
          </ul>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop 280px Right Column */}
      <aside
        data-testid="chat-room-info-drawer"
        aria-label="Room Information"
        className="hidden lg:flex lg:w-[280px] shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col"
      >
        {content}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      <div
        className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs lg:hidden"
        onClick={onClose}
      >
        <div
          data-testid="chat-room-info-mobile-drawer"
          onClick={(e) => e.stopPropagation()}
          className="w-[86vw] max-w-[320px] h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl"
        >
          {content}
        </div>
      </div>
    </>
  );
};
