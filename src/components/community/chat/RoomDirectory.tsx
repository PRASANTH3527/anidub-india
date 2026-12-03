import React, { useMemo, useState } from 'react';
import {
  Search,
  Tv,
  ChevronRight,
  Radio,
  Lock,
  BellOff,
  Bookmark,
  Plus,
  Film,
  X,
  MessageCircle,
  Hash,
} from 'lucide-react';
import { Anime } from '../../../types';
import {
  type ApiRoomReadSummary,
  type ApiAnimeDiscussionThread,
} from '../../../services/communityApi';
import { AnimePosterThumb } from '../AnimePosterThumb';
import {
  CHAT_DIRECTORY_ROOMS,
  ChatRoomConfig,
} from './chatTypes';

interface RoomDirectoryProps {
  activeRoomId: string;
  onSelectRoom: (roomId: string) => void;
  onOpenWatchParties?: () => void;
  onOpenDirectMessages?: () => void;
  dmUnreadCount?: number;
  unreadByRoom?: Record<string, ApiRoomReadSummary>;
  animeThreads?: ApiAnimeDiscussionThread[];
  animeCatalog?: Anime[];
  onStartAnimeThread?: (anime: Anime) => void;
  savedMessagesCount?: number;
  onOpenSavedMessages?: () => void;
  className?: string;
}

export const RoomDirectory: React.FC<RoomDirectoryProps> = ({
  activeRoomId,
  onSelectRoom,
  onOpenWatchParties,
  onOpenDirectMessages,
  dmUnreadCount = 0,
  unreadByRoom = {},
  animeThreads = [],
  animeCatalog = [],
  onStartAnimeThread,
  savedMessagesCount = 0,
  onOpenSavedMessages,
  className = '',
}) => {
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [isStartThreadOpen, setIsStartThreadOpen] = useState(false);
  const [threadAnimeQuery, setThreadAnimeQuery] = useState('');

  const filteredRooms = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    if (!q) return CHAT_DIRECTORY_ROOMS;
    return CHAT_DIRECTORY_ROOMS.filter(
      (r) =>
        r.fallback.toLowerCase().includes(q) ||
        r.shortTag.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q)
    );
  }, [directoryQuery]);

  const filteredAnimeThreads = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    if (!q) return animeThreads;
    return animeThreads.filter(
      (th) =>
        th.title.toLowerCase().includes(q) ||
        th.roomId.toLowerCase().includes(q)
    );
  }, [animeThreads, directoryQuery]);

  const pickableCatalogAnime = useMemo(() => {
    const q = threadAnimeQuery.trim().toLowerCase();
    const list = Array.isArray(animeCatalog) ? animeCatalog : [];
    if (!q) return list.slice(0, 12);
    return list
      .filter((a) => String(a.title || '').toLowerCase().includes(q))
      .slice(0, 15);
  }, [animeCatalog, threadAnimeQuery]);

  const officialRooms = useMemo(
    () => filteredRooms.filter((r) => r.section === 'official'),
    [filteredRooms]
  );

  const regionalRooms = useMemo(
    () => filteredRooms.filter((r) => r.section === 'regional'),
    [filteredRooms]
  );

  const renderRoomItem = (room: ChatRoomConfig) => {
    const isActive = activeRoomId.toLowerCase() === room.id.toLowerCase();
    const summary = unreadByRoom[room.id];
    const isMuted = Boolean(summary?.isMuted);
    const unread = isActive ? 0 : summary?.unreadCount || 0;

    const isRadarRoom = room.id === 'DubRadar';
    const subtitleText = room.description;

    return (
      <button
        key={room.id}
        type="button"
        onClick={() => onSelectRoom(room.id)}
        data-testid={`chat-room-tab-${room.id}`}
        aria-current={isActive ? 'page' : undefined}
        className={`group w-full min-h-[64px] max-h-[72px] px-3 py-2 flex items-center gap-3 text-left transition-colors cursor-pointer ${
          isActive
            ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
            : 'bg-transparent hover:bg-[var(--bg-elevated)]/65 text-[var(--text-secondary)]'
        }`}
      >
        {/* 44-48px Rounded-XL Avatar / Channel Icon */}
        <div
          className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl flex items-center justify-center text-[12px] font-bold shrink-0 border transition-colors ${
            isActive
              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
              : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] group-hover:border-[var(--accent-primary)]/40'
          }`}
        >
          {isRadarRoom ? <Radio className="w-4 h-4" /> : room.badgeText}
        </div>

        {/* Title + Strict Single-Line Subtitle */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[15px] sm:text-[15.5px] truncate leading-tight ${
                  isActive || unread > 0
                    ? 'font-semibold text-[var(--text-primary)]'
                    : 'font-medium text-[var(--text-primary)]'
                }`}
              >
                {room.fallback}
              </span>
              {room.readOnlyForNonAdmin && (
                <Lock
                  className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                  aria-label="Official Read-Only Feed"
                />
              )}
              {isMuted && (
                <BellOff
                  className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0"
                  aria-label="Muted room"
                />
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {unread > 0 ? (
                <span
                  data-testid={`chat-room-unread-${room.id}`}
                  aria-label={`${unread} unread messages`}
                  className={`min-w-[20px] h-[20px] px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center ${
                    isMuted
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
                      : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
                  }`}
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : (
                <span className="text-[11px] font-medium text-[var(--text-muted)]">
                  {room.shortTag}
                </span>
              )}
            </div>
          </div>

          <p
            className={`text-[13px] truncate mt-0.5 leading-snug ${
              unread > 0 && !isMuted
                ? 'text-[var(--text-primary)] font-medium'
                : 'text-[var(--text-muted)]'
            }`}
          >
            {subtitleText}
          </p>
        </div>
      </button>
    );
  };

  return (
    <aside
      aria-label="Community Chat Rooms"
      className={`flex flex-col bg-[var(--bg-surface)] ${className}`}
    >
      {/* Top Search & Compact Single Horizontal Utility Row */}
      <div className="p-3 border-b border-[var(--border-subtle)] space-y-2 shrink-0">
        {/* Clean 44px Height Search Bar */}
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none" />
          <input
            type="search"
            value={directoryQuery}
            onChange={(e) => setDirectoryQuery(e.target.value)}
            placeholder="Search rooms..."
            aria-label="Search rooms"
            data-testid="room-directory-search"
            className="w-full h-11 min-h-[44px] pl-10 pr-8 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
          />
          {directoryQuery && (
            <button
              type="button"
              onClick={() => setDirectoryQuery('')}
              aria-label="Clear room search"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] absolute right-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Compact Single Horizontal Utility Row (Messages + Saved) - 44px height */}
        {(onOpenDirectMessages || onOpenSavedMessages) && (
          <div className="grid grid-cols-2 gap-2">
            {onOpenDirectMessages ? (
              <button
                type="button"
                onClick={onOpenDirectMessages}
                data-testid="room-directory-direct-messages-btn"
                className="h-11 min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/80 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <MessageCircle className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                    Messages
                  </span>
                </span>
                {dmUnreadCount > 0 ? (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                    {dmUnreadCount > 99 ? '99+' : dmUnreadCount}
                  </span>
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                )}
              </button>
            ) : (
              <div />
            )}

            {onOpenSavedMessages ? (
              <button
                type="button"
                onClick={onOpenSavedMessages}
                data-testid="room-directory-saved-messages-btn"
                className="h-11 min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)]/80 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Bookmark className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                    Saved
                  </span>
                </span>
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-subtle)] text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                  {savedMessagesCount}
                </span>
              </button>
            ) : (
              <div />
            )}
          </div>
        )}
      </div>

      {/* Scrollable Telegram-Style Room List */}
      <div className="flex-1 overflow-y-auto py-2 custom-scrollbar">
        {/* Section 1: Official Channels */}
        {officialRooms.length > 0 && (
          <div className="mb-2">
            <div className="px-3.5 py-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Official Channels
              </span>
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                {officialRooms.length}
              </span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/55 border-y border-[var(--border-subtle)]/55">
              {officialRooms.map(renderRoomItem)}
            </div>
          </div>
        )}

        {/* Section 2: Regional Communities */}
        {regionalRooms.length > 0 && (
          <div className="mb-2">
            <div className="px-3.5 py-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Regional Communities
              </span>
              <span className="text-[11px] font-medium text-[var(--text-muted)]">
                {regionalRooms.length}
              </span>
            </div>
            <div className="divide-y divide-[var(--border-subtle)]/55 border-y border-[var(--border-subtle)]/55">
              {regionalRooms.map(renderRoomItem)}
            </div>
          </div>
        )}

        {/* Section 3: Anime Discussions */}
        <div className="mb-2">
          <div className="px-3.5 py-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <Film className="w-3 h-3 text-[var(--accent-primary)]" />
              Anime Discussions
            </span>
            {onStartAnimeThread && (
              <button
                type="button"
                data-testid="room-directory-start-anime-thread-btn"
                onClick={() => setIsStartThreadOpen((prev) => !prev)}
                className="min-h-[28px] px-2 py-0.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>New</span>
              </button>
            )}
          </div>

          {isStartThreadOpen && onStartAnimeThread && (
            <div
              data-testid="room-directory-anime-thread-picker"
              className="mx-3 mb-2 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <input
                  type="search"
                  data-testid="room-directory-anime-thread-search"
                  value={threadAnimeQuery}
                  onChange={(e) => setThreadAnimeQuery(e.target.value)}
                  placeholder="Pick an anime for discussion..."
                  className="flex-1 h-9 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <button
                  type="button"
                  onClick={() => setIsStartThreadOpen(false)}
                  aria-label="Close anime discussion picker"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-[var(--border-subtle)]/50 custom-scrollbar">
                {pickableCatalogAnime.map((anime) => (
                  <button
                    key={anime.id}
                    type="button"
                    data-testid={`start-anime-thread-option-${anime.id}`}
                    onClick={() => {
                      onStartAnimeThread(anime);
                      setIsStartThreadOpen(false);
                      setThreadAnimeQuery('');
                    }}
                    className="w-full px-2 py-2 hover:bg-[var(--bg-surface)] flex items-center gap-2.5 text-left transition-colors"
                  >
                    <AnimePosterThumb
                      catalog={animeCatalog}
                      animeId={anime.id}
                      title={anime.title}
                      posterUrl={anime.poster}
                      className="w-6 h-8 rounded shrink-0"
                    />
                    <span className="text-[12.5px] font-medium text-[var(--text-primary)] truncate">
                      {anime.title}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredAnimeThreads.length === 0 ? (
            <div className="mx-3 px-3 py-2.5 rounded-xl bg-[var(--bg-elevated)]/40 border border-[var(--border-subtle)]/70 text-[12px] text-[var(--text-muted)] flex items-center justify-between gap-2">
              <span className="truncate">No active anime threads yet.</span>
              {onStartAnimeThread && (
                <button
                  type="button"
                  onClick={() => setIsStartThreadOpen(true)}
                  className="text-[12px] font-semibold text-[var(--accent-primary)] hover:underline shrink-0"
                >
                  Start one
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]/55 border-y border-[var(--border-subtle)]/55">
              {filteredAnimeThreads.map((th) => {
                const isActive =
                  activeRoomId.toLowerCase() === th.roomId.toLowerCase();
                const summary = unreadByRoom[th.roomId];
                const unread = isActive ? 0 : summary?.unreadCount || 0;
                return (
                  <button
                    key={th.roomId}
                    type="button"
                    data-testid={`chat-room-tab-${th.roomId}`}
                    onClick={() => onSelectRoom(th.roomId)}
                    className={`w-full min-h-[64px] max-h-[72px] px-3 py-2 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'bg-transparent hover:bg-[var(--bg-elevated)]/65 text-[var(--text-secondary)]'
                    }`}
                  >
                    <AnimePosterThumb
                      catalog={animeCatalog}
                      animeId={th.animeId}
                      title={th.title}
                      posterUrl={th.poster}
                      className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl object-cover shrink-0 border border-[var(--border-subtle)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[15px] font-medium text-[var(--text-primary)] truncate">
                          {th.title}
                        </span>
                        {unread > 0 ? (
                          <span className="min-w-[20px] h-[20px] px-1.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[11px] font-bold flex items-center justify-center shrink-0">
                            {unread > 99 ? '99+' : unread}
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-[var(--text-muted)] shrink-0">
                            {th.messageCount} msgs
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] text-[var(--text-muted)] truncate mt-0.5">
                        {Array.isArray(th.languages) && th.languages.length > 0
                          ? `${th.languages.slice(0, 2).join(', ')} Dub Discussion`
                          : 'Official Anime Discussion'}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Section 4: Watch Parties */}
        {onOpenWatchParties && (
          <div className="mb-2">
            <div className="px-3.5 py-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Watch Parties
              </span>
            </div>
            <div className="border-y border-[var(--border-subtle)]/55">
              <button
                type="button"
                onClick={onOpenWatchParties}
                data-testid="room-directory-watch-parties"
                className="w-full min-h-[64px] max-h-[72px] px-3 py-2 bg-transparent hover:bg-[var(--bg-elevated)]/65 flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent-primary)] flex items-center justify-center shrink-0">
                  <Tv className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-medium text-[var(--text-primary)] truncate">
                      Live Watch Parties
                    </span>
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  </div>
                  <p className="text-[13px] text-[var(--text-muted)] truncate mt-0.5">
                    Co-watch regional anime dubs with synchronized chat
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {filteredRooms.length === 0 && filteredAnimeThreads.length === 0 && (
          <div className="px-4 py-8 text-center">
            <Hash className="w-6 h-6 text-[var(--text-muted)] mx-auto mb-1.5 opacity-60" />
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">
              No rooms match "{directoryQuery}"
            </p>
          </div>
        )}
      </div>
    </aside>
  );
};
