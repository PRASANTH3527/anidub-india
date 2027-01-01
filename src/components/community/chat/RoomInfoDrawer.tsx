import React, { useMemo, useState } from 'react';
import {
  Film,
  Hash,
  Pin,
  Bookmark,
  Bell,
  BellOff,
  Ban,
  ShieldCheck,
  ChevronRight,
  ChevronDown,
  X,
} from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { findMatchingCatalogAnime } from '../../../utils/communityPosterMatch';
import { AnimePosterThumb } from '../AnimePosterThumb';
import {
  ChatMessageItem,
  ChatRoomConfig,
  OFFICIAL_BROADCAST_AUTHOR,
  isOfficialBroadcastRoom,
} from './chatTypes';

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

type InfoSectionKey = 'pinned' | 'saved' | 'anime' | 'guidelines' | 'blocked';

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
  const [expandedSection, setExpandedSection] = useState<InfoSectionKey | null>(null);
  const isOfficialRoom = isOfficialBroadcastRoom(room);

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

  const toggleSection = (key: InfoSectionKey) => {
    setExpandedSection((prev) => (prev === key ? null : key));
  };

  const content = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] text-[var(--text-primary)]">
      {/* Drawer Header (60px toolbar with 44x44px Close button) */}
      <div className="h-[60px] px-4 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Hash className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <h4 className="text-[15px] font-semibold truncate">Room Info</h4>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Room Info"
          className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Telegram Contact-Info Style Body */}
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {/* Top Room Identity Header: Icon, Title, 1-Line Subtitle */}
        <div className="px-4 py-4 border-b border-[var(--border-subtle)] flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[15px] font-bold text-[var(--accent-primary)] shrink-0">
            {room.badgeText}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h5 className="text-[16px] font-semibold text-[var(--text-primary)] truncate">
                #{room.fallback}
              </h5>
              <span className="px-2 py-0.5 rounded-md text-[10.5px] font-medium bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] shrink-0">
                {room.shortTag}
              </span>
            </div>
            <p className="text-[13px] text-[var(--text-muted)] truncate mt-0.5">
              {room.description}
            </p>
          </div>
        </div>

        {/* Clean Tappable Rows (Drill-down / Expand only when tapped) */}
        <div className="divide-y divide-[var(--border-subtle)]/70 border-b border-[var(--border-subtle)]">
          {/* Row 1: Notifications / Mute */}
          {onToggleMuteRoom && (
            <button
              type="button"
              data-testid="room-info-mute-toggle"
              onClick={onToggleMuteRoom}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                {isRoomMuted ? (
                  <BellOff className="w-4 h-4 text-amber-400 shrink-0" />
                ) : (
                  <Bell className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                )}
                <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                  Notifications
                </span>
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold border ${
                  isRoomMuted
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {isRoomMuted ? 'Muted' : 'On'}
              </span>
            </button>
          )}

          {/* Row 2: Pinned Messages */}
          <div data-testid="room-info-pinned-section">
            <button
              type="button"
              onClick={() => toggleSection('pinned')}
              aria-expanded={expandedSection === 'pinned'}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Pin className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                  Pinned Messages
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                  {pinnedMessages.length}
                </span>
                {expandedSection === 'pinned' ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </span>
            </button>

            {expandedSection === 'pinned' && (
              <div className="px-4 pb-3 pt-1 space-y-2 bg-[var(--bg-elevated)]/30">
                <div className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)]">
                  {room.pinnedNotice}
                </div>
                {pinnedMessages.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)] py-1">
                    No pinned messages in #{room.fallback} yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {pinnedMessages.map((pm) => (
                      <div
                        key={pm.id}
                        data-testid="room-info-pinned-item"
                        className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-semibold text-[var(--accent-primary)] truncate">
                            {isOfficialRoom ? OFFICIAL_BROADCAST_AUTHOR : `@${pm.user}`}
                          </span>
                          {isAdmin && onTogglePinMessage && (
                            <button
                              type="button"
                              onClick={() => onTogglePinMessage(pm)}
                              className="text-[11px] font-semibold text-amber-400 hover:underline cursor-pointer"
                            >
                              Unpin
                            </button>
                          )}
                        </div>
                        <p className="text-[12.5px] text-[var(--text-primary)] line-clamp-2 break-words">
                          {pm.text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Row 3: Saved Messages */}
          <div data-testid="room-info-saved-section">
            <button
              type="button"
              onClick={() => toggleSection('saved')}
              aria-expanded={expandedSection === 'saved'}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Bookmark className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                  Saved Messages
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                  {savedMessages.length}
                </span>
                {expandedSection === 'saved' ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </span>
            </button>

            {expandedSection === 'saved' && (
              <div className="px-4 pb-3 pt-1 space-y-1.5 bg-[var(--bg-elevated)]/30">
                {savedMessages.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)] py-1">
                    Bookmark messages using the Save option on any chat bubble.
                  </p>
                ) : (
                  savedMessages.map((sm) => (
                    <div
                      key={sm.id}
                      data-testid="room-info-saved-item"
                      className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-[var(--accent-primary)] truncate">
                          {isOfficialRoom || isOfficialBroadcastRoom(sm.room)
                            ? OFFICIAL_BROADCAST_AUTHOR
                            : `@${sm.user}`}
                        </span>
                        {onToggleSaveMessage && (
                          <button
                            type="button"
                            onClick={() => onToggleSaveMessage(sm)}
                            className="text-[11px] font-semibold text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                          >
                            Unsave
                          </button>
                        )}
                      </div>
                      <p className="text-[12.5px] text-[var(--text-primary)] line-clamp-2 break-words">
                        {sm.text}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Row 4: Shared Anime */}
          <div>
            <button
              type="button"
              onClick={() => toggleSection('anime')}
              aria-expanded={expandedSection === 'anime'}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Film className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                  Shared Anime
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                  {sharedAnimeList.length}
                </span>
                {expandedSection === 'anime' ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </span>
            </button>

            {expandedSection === 'anime' && (
              <div className="px-4 pb-3 pt-1 space-y-1.5 bg-[var(--bg-elevated)]/30">
                {sharedAnimeList.length === 0 ? (
                  <p className="text-[12px] text-[var(--text-muted)] py-1">
                    No anime cards shared in #{room.fallback} yet.
                  </p>
                ) : (
                  sharedAnimeList.map((att, index) => (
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
                      className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-left transition-colors cursor-pointer"
                    >
                      <AnimePosterThumb
                        catalog={animeCatalog}
                        animeId={att.animeId}
                        title={att.title}
                        posterUrl={att.poster}
                        className="w-8 h-11 rounded-md shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                          {att.title}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] truncate">
                          {[att.Language, att.platform].filter(Boolean).join(' • ') ||
                            'Official Catalog'}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Row 5: Room Guidelines */}
          <div>
            <button
              type="button"
              onClick={() => toggleSection('guidelines')}
              aria-expanded={expandedSection === 'guidelines'}
              className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                  Room Guidelines
                </span>
              </span>
              {expandedSection === 'guidelines' ? (
                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              )}
            </button>

            {expandedSection === 'guidelines' && (
              <div className="px-4 pb-3 pt-1 bg-[var(--bg-elevated)]/30">
                <ul className="space-y-1.5 text-[12.5px] text-[var(--text-secondary)] list-disc pl-4">
                  <li>Keep regional language discussions welcoming and respectful.</li>
                  <li>Use the Spoiler Tag inside the + menu before discussing plot twists.</li>
                  <li>Only discuss official licensed OTT platforms (no piracy links).</li>
                </ul>
              </div>
            )}
          </div>

          {/* Optional Row 6: Blocked Users (only when user has blocked someone) */}
          {blockedUsers.length > 0 && (
            <div data-testid="room-info-blocked-section">
              <button
                type="button"
                onClick={() => toggleSection('blocked')}
                aria-expanded={expandedSection === 'blocked'}
                className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]/60 text-left transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Ban className="w-4 h-4 text-rose-400 shrink-0" />
                  <span className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                    Blocked Users
                  </span>
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="text-[12px] font-semibold text-[var(--text-muted)]">
                    {blockedUsers.length}
                  </span>
                  {expandedSection === 'blocked' ? (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                </span>
              </button>

              {expandedSection === 'blocked' && (
                <div className="px-4 pb-3 pt-1 space-y-1.5 bg-[var(--bg-elevated)]/30">
                  {blockedUsers.map((handle) => (
                    <div
                      key={handle}
                      className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12.5px]"
                    >
                      <span className="font-semibold text-[var(--text-primary)] truncate">
                        @{handle}
                      </span>
                      {onUnblockUser && (
                        <button
                          type="button"
                          onClick={() => onUnblockUser(handle)}
                          className="text-[11.5px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                        >
                          Unblock
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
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

      {/* Mobile / Tablet (<1024px) Slide-Over Drawer */}
      <div
        className="fixed inset-0 z-50 flex justify-end bg-[var(--bg-canvas)]/70 backdrop-blur-xs lg:hidden"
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
