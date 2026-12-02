import React, { useMemo, useState } from 'react';
import {
  Search,
  Hash,
  Lock,
  Tv,
  ChevronRight,
  X,
  BellOff,
  Film,
  Plus,
  Bookmark,
  Mail,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Anime } from '../../../types';
import {
  type ApiAnimeDiscussionThread,
  type ApiRoomReadSummary,
} from '../../../services/communityApi';
import { AnimePosterThumb } from '../AnimePosterThumb';
import { CHAT_DIRECTORY_ROOMS, ChatRoomConfig } from './chatTypes';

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
  const { t } = useTranslation(['community', 'common']);
  const [query, setQuery] = useState('');
  const [isStartThreadPickerOpen, setIsStartThreadPickerOpen] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState('');

  const filteredRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CHAT_DIRECTORY_ROOMS;
    return CHAT_DIRECTORY_ROOMS.filter(
      (room) =>
        room.fallback.toLowerCase().includes(q) ||
        room.id.toLowerCase().includes(q) ||
        room.slug.toLowerCase().includes(q) ||
        room.description.toLowerCase().includes(q)
    );
  }, [query]);

  const officialRooms = useMemo(
    () => filteredRooms.filter((r) => r.section === 'official'),
    [filteredRooms]
  );

  const regionalRooms = useMemo(
    () => filteredRooms.filter((r) => r.section === 'regional'),
    [filteredRooms]
  );

  const filteredAnimeThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return animeThreads;
    return animeThreads.filter(
      (th) =>
        th.title.toLowerCase().includes(q) ||
        th.roomId.toLowerCase().includes(q)
    );
  }, [animeThreads, query]);

  const startThreadCatalogMatches = useMemo(() => {
    const q = threadSearchQuery.trim().toLowerCase();
    if (!q) return animeCatalog.slice(0, 6);
    return animeCatalog
      .filter((a) => String(a.title || '').toLowerCase().includes(q))
      .slice(0, 8);
  }, [animeCatalog, threadSearchQuery]);

  const showWatchPartyRow = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return 'watch parties live sync event'.includes(q);
  }, [query]);

  const renderRoomItem = (room: ChatRoomConfig) => {
    const isActive = activeRoomId === room.id;
    const label = t(room.key, room.fallback);
    const readInfo = unreadByRoom[room.id];
    const unreadCount = readInfo?.unreadCount || 0;
    const isMuted = Boolean(readInfo?.isMuted);

    return (
      <button
        key={room.id}
        type="button"
        role="tab"
        aria-selected={isActive}
        data-testid={`chat-room-tab-${room.id}`}
        onClick={() => onSelectRoom(room.id)}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors min-h-[56px] group ${
          isActive
            ? 'bg-[var(--accent-primary)]/12 text-[var(--text-primary)] border border-[var(--accent-primary)]/30'
            : 'hover:bg-[var(--bg-elevated)]/75 text-[var(--text-primary)] border border-transparent'
        }`}
      >
        <div
          className={`w-11 h-11 rounded-xl flex items-center justify-center text-[13px] font-bold shrink-0 border transition-colors ${
            isActive
              ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)] shadow-sm'
              : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)] group-hover:text-[var(--text-primary)]'
          }`}
        >
          {room.badgeText}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Hash
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
              }`}
            />
            <span className="text-[13.5px] font-bold truncate text-[var(--text-primary)]">
              {label}
            </span>
            {room.readOnlyForNonAdmin && (
              <span
                className="inline-flex items-center justify-center w-4 h-4 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)] shrink-0"
                title="Official broadcast channel"
              >
                <Lock className="w-2.5 h-2.5" />
              </span>
            )}
            {isMuted && (
              <BellOff
                data-testid={`room-muted-icon-${room.id}`}
                className="w-3 h-3 text-[var(--text-muted)] shrink-0"
              />
            )}
          </div>
          <p className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
            {room.description}
          </p>
        </div>

        {unreadCount > 0 && !isActive ? (
          <span
            data-testid={`room-unread-badge-${room.id}`}
            className={`px-1.5 py-0.5 min-w-[20px] rounded-full text-[10.5px] font-extrabold text-center shrink-0 ${
              isMuted
                ? 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
                : 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)]'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : (
          <ChevronRight
            className={`w-4 h-4 shrink-0 transition-transform ${
              isActive
                ? 'text-[var(--accent-primary)] translate-x-0.5'
                : 'text-[var(--text-muted)]/60 group-hover:text-[var(--text-secondary)]'
            }`}
          />
        )}
      </button>
    );
  };

  return (
    <aside
      aria-label="Community Chat Rooms"
      data-testid="chat-room-rail"
      className={`flex flex-col bg-[var(--bg-surface)] ${className}`}
    >
      {/* Directory Search Header */}
      <div className="p-3 border-b border-[var(--border-subtle)] shrink-0 space-y-2">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a room..."
            aria-label="Find a room"
            data-testid="room-directory-search"
            className="w-full min-h-[42px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-xl pl-9 pr-9 py-2 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear room search"
              className="w-8 h-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] absolute right-1.5 rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Direct Messages Quick Button */}
        {onOpenDirectMessages && (
          <button
            type="button"
            data-testid="room-directory-direct-messages-btn"
            onClick={onOpenDirectMessages}
            className="w-full px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Direct Messages (1-to-1)</span>
            </span>
            {dmUnreadCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10.5px] font-bold bg-[var(--accent-primary)] text-[var(--accent-on-primary)]">
                {dmUnreadCount > 99 ? '99+' : dmUnreadCount}
              </span>
            )}
          </button>
        )}

        {/* Saved Messages Quick Button */}
        {onOpenSavedMessages && (
          <button
            type="button"
            data-testid="room-directory-saved-messages-btn"
            onClick={onOpenSavedMessages}
            className="w-full px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Saved Messages</span>
            </span>
            {savedMessagesCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10.5px] font-bold bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]">
                {savedMessagesCount}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Grouped Room List */}
      <div
        role="tablist"
        aria-label="Community Chat Rooms"
        className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4 custom-scrollbar"
      >
        {officialRooms.length > 0 && (
          <div className="space-y-1">
            <div className="px-2.5 py-1 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Official Channels
              </span>
            </div>
            {officialRooms.map(renderRoomItem)}
          </div>
        )}

        {regionalRooms.length > 0 && (
          <div className="space-y-1">
            <div className="px-2.5 py-1 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Regional Communities
              </span>
            </div>
            {regionalRooms.map(renderRoomItem)}
          </div>
        )}

        {/* Lazy Anime Discussions Section */}
        <div className="space-y-1">
          <div className="px-2.5 py-1 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
              <Film className="w-3 h-3 text-[var(--accent-primary)]" />
              <span>Anime Discussions</span>
            </span>
            {onStartAnimeThread && animeCatalog.length > 0 && (
              <button
                type="button"
                data-testid="room-directory-start-anime-thread-btn"
                onClick={() => setIsStartThreadPickerOpen((prev) => !prev)}
                className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[var(--accent-primary)] hover:underline"
              >
                <Plus className="w-3 h-3" />
                <span>Start</span>
              </button>
            )}
          </div>

          {isStartThreadPickerOpen && onStartAnimeThread && (
            <div
              data-testid="room-directory-anime-thread-picker"
              className="mx-1 p-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5"
            >
              <input
                type="text"
                data-testid="room-directory-anime-thread-search"
                value={threadSearchQuery}
                onChange={(e) => setThreadSearchQuery(e.target.value)}
                placeholder="Search anime to discuss..."
                className="w-full h-8 px-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
              <div className="max-h-40 overflow-y-auto space-y-1">
                {startThreadCatalogMatches.map((anime) => (
                  <button
                    key={anime.id}
                    type="button"
                    data-testid={`start-anime-thread-item-${anime.id}`}
                    onClick={() => {
                      onStartAnimeThread(anime);
                      setIsStartThreadPickerOpen(false);
                      setThreadSearchQuery('');
                    }}
                    className="w-full px-2 py-1.5 rounded-lg hover:bg-[var(--bg-surface)] flex items-center gap-2 text-left transition-colors"
                  >
                    <AnimePosterThumb
                      catalog={animeCatalog}
                      animeId={anime.id}
                      title={anime.title}
                      posterUrl={anime.poster}
                      className="w-6 h-8 rounded shrink-0"
                    />
                    <span className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
                      {anime.title}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {filteredAnimeThreads.length === 0 ? (
            <div className="px-3 py-2 text-[11.5px] text-[var(--text-muted)]">
              Tap <strong>+ Start</strong> or open any Anime page to start a dedicated episode discussion thread.
            </div>
          ) : (
            filteredAnimeThreads.map((th) => {
              const isActive = activeRoomId === th.roomId;
              return (
                <button
                  key={th.roomId}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`chat-room-tab-${th.roomId}`}
                  onClick={() => onSelectRoom(th.roomId)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left transition-colors min-h-[48px] group ${
                    isActive
                      ? 'bg-[var(--accent-primary)]/12 text-[var(--text-primary)] border border-[var(--accent-primary)]/30'
                      : 'hover:bg-[var(--bg-elevated)]/75 text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  <AnimePosterThumb
                    catalog={animeCatalog}
                    animeId={th.animeId}
                    title={th.title}
                    posterUrl={th.poster}
                    className="w-8 h-11 rounded-lg shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <span className="text-[12.5px] font-bold text-[var(--text-primary)] block truncate">
                      {th.title}
                    </span>
                    <span className="text-[10.5px] text-[var(--text-muted)] block truncate">
                      {th.messageCount} {th.messageCount === 1 ? 'msg' : 'msgs'}
                      {th.languages.length > 0 ? ` • ${th.languages.slice(0, 2).join(', ')}` : ''}
                    </span>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]/60 shrink-0" />
                </button>
              );
            })
          )}
        </div>

        {onOpenWatchParties && showWatchPartyRow && (
          <div className="space-y-1">
            <div className="px-2.5 py-1 flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Events
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenWatchParties}
              data-testid="room-directory-watch-parties"
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-colors min-h-[56px] hover:bg-[var(--bg-elevated)]/75 text-[var(--text-primary)] border border-transparent group"
            >
              <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-[var(--bg-elevated)] text-[var(--accent-primary)] border border-[var(--border-subtle)] shrink-0">
                <Tv className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[14px] font-bold truncate text-[var(--text-primary)]">
                    Watch Parties
                  </span>
                </div>
                <p className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
                  Synchronized OTT watch timers & episode rooms
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]/60 group-hover:text-[var(--text-secondary)] shrink-0" />
            </button>
          </div>
        )}

        {officialRooms.length === 0 &&
          regionalRooms.length === 0 &&
          filteredAnimeThreads.length === 0 &&
          !showWatchPartyRow && (
            <div className="py-10 px-4 text-center">
              <p className="text-[13px] font-semibold text-[var(--text-secondary)]">
                No rooms match "{query}"
              </p>
              <button
                type="button"
                onClick={() => setQuery('')}
                className="mt-2 text-[12px] font-bold text-[var(--accent-primary)] hover:underline"
              >
                Reset filter
              </button>
            </div>
          )}
      </div>
    </aside>
  );
};
