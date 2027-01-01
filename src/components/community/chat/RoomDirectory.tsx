import React, { useState, useMemo } from 'react';
import {
  Lock,
  Search,
  VolumeX,
  Film,
  Bookmark,
  Plus,
  X,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Anime } from '../../../types';
import {
  ApiAnimeDiscussionThread,
  ApiRoomReadSummary,
} from '../../../services/communityApi';
import {
  CHAT_DIRECTORY_ROOMS,
  ChatMessageItem,
  ChatRoomConfig,
  OFFICIAL_BROADCAST_AUTHOR,
  formatRelativeRoomTimestamp,
  isOfficialBroadcastRoom,
  resolveRoomPreviewAndTime,
} from './chatTypes';

interface RoomDirectoryProps {
  activeRoomId: string;
  onSelectRoom: (roomId: string) => void;
  topSlot?: React.ReactNode;
  onOpenWatchParties?: () => void;
  onOpenDirectMessages?: () => void;
  dmUnreadCount?: number;
  unreadByRoom?: Record<string, ApiRoomReadSummary>;
  latestMessageByRoom?: Record<string, ChatMessageItem | undefined>;
  externalSearchQuery?: string;
  animeThreads?: ApiAnimeDiscussionThread[];
  animeCatalog?: Anime[];
  onStartAnimeThread?: (anime: Anime) => void;
  savedMessagesCount?: number;
  onOpenSavedDrawer?: () => void;
  onOpenSavedMessages?: () => void;
  isShowingSavedDrawer?: boolean;
  savedMessages?: ChatMessageItem[];
  onJumpToSavedMessage?: (msg: ChatMessageItem) => void;
  onUnsaveMessage?: (msg: ChatMessageItem) => void;
  className?: string;
}

export const RoomDirectory: React.FC<RoomDirectoryProps> = ({
  activeRoomId,
  onSelectRoom,
  topSlot,
  unreadByRoom = {},
  latestMessageByRoom = {},
  externalSearchQuery = '',
  animeThreads = [],
  animeCatalog = [],
  onStartAnimeThread,
  savedMessagesCount = 0,
  onOpenSavedDrawer,
  onOpenSavedMessages,
  isShowingSavedDrawer = false,
  savedMessages = [],
  onJumpToSavedMessage,
  onUnsaveMessage,
  className = '',
}) => {
  const { t } = useTranslation();
  const [directoryFilter, setDirectoryFilter] = useState('');
  const [isStartThreadOpen, setIsStartThreadOpen] = useState(false);
  const [threadPickerQuery, setThreadPickerQuery] = useState('');
  const [localSavedOpen, setLocalSavedOpen] = useState(false);

  const effectiveSavedDrawerOpen = isShowingSavedDrawer || localSavedOpen;
  const handleToggleSaved = () => {
    if (onOpenSavedDrawer) {
      onOpenSavedDrawer();
    } else if (savedMessages.length > 0) {
      setLocalSavedOpen((prev) => !prev);
    } else if (onOpenSavedMessages) {
      onOpenSavedMessages();
    } else {
      setLocalSavedOpen((prev) => !prev);
    }
  };

  const effectiveFilter = (directoryFilter || externalSearchQuery).trim();

  const officialRooms = useMemo(
    () =>
      CHAT_DIRECTORY_ROOMS.filter(
        (r) =>
          r.section === 'official' &&
          (!effectiveFilter ||
            r.fallback.toLowerCase().includes(effectiveFilter.toLowerCase()) ||
            r.subtitle.toLowerCase().includes(effectiveFilter.toLowerCase()))
      ),
    [effectiveFilter]
  );

  const regionalRooms = useMemo(
    () =>
      CHAT_DIRECTORY_ROOMS.filter(
        (r) =>
          r.section === 'regional' &&
          (!effectiveFilter ||
            r.fallback.toLowerCase().includes(effectiveFilter.toLowerCase()) ||
            r.subtitle.toLowerCase().includes(effectiveFilter.toLowerCase()) ||
            r.shortTag.toLowerCase().includes(effectiveFilter.toLowerCase()))
      ),
    [effectiveFilter]
  );

  const resolvedAnimeThreads = useMemo(() => {
    const byId = new Map<string, Anime>();
    for (const a of Array.isArray(animeCatalog) ? animeCatalog : []) {
      if (a && a.id !== undefined && a.id !== null) {
        byId.set(String(a.id), a);
      }
    }
    return animeThreads.map((th) => {
      const idStr = String(th.animeId || th.roomId.replace(/^anime:/i, '') || '').trim();
      const matched = idStr ? byId.get(idStr) : undefined;
      if (!matched) return th;
      const isRawIdTitle = !th.title || /^Anime\s+#\d+$/i.test(th.title.trim());
      return {
        ...th,
        title: isRawIdTitle && matched.title ? matched.title : th.title,
        poster: th.poster || matched.poster || undefined,
        languages:
          Array.isArray(th.languages) && th.languages.length > 0
            ? th.languages
            : Array.isArray(matched.languages)
              ? matched.languages.slice(0, 6)
              : th.languages,
      };
    });
  }, [animeThreads, animeCatalog]);

  const filteredAnimeThreads = useMemo(() => {
    const q = effectiveFilter.toLowerCase();
    if (!q) return resolvedAnimeThreads;
    return resolvedAnimeThreads.filter((th) => th.title.toLowerCase().includes(q));
  }, [resolvedAnimeThreads, effectiveFilter]);

  const pickableCatalogAnime = useMemo(() => {
    const q = threadPickerQuery.trim().toLowerCase();
    const list = Array.isArray(animeCatalog) ? animeCatalog : [];
    const filtered = q
      ? list.filter((a) => a.title.toLowerCase().includes(q))
      : list;
    return filtered.slice(0, 8);
  }, [animeCatalog, threadPickerQuery]);

  const renderOfficialCard = (room: ChatRoomConfig) => {
    const isActive = activeRoomId.toLowerCase() === room.id.toLowerCase();
    const label = t(room.key, room.fallback);
    const summary = unreadByRoom[room.id];
    const unread = summary && !summary.isMuted ? summary.unreadCount : 0;
    const isMuted = Boolean(summary?.isMuted);
    const latestMsg = latestMessageByRoom[room.id];
    const { preview, timeLabel } = resolveRoomPreviewAndTime(room, latestMsg);
    const isRadar = room.id === 'DubRadar';

    return (
      <button
        key={room.id}
        type="button"
        data-testid={`chat-room-tab-${room.id}`}
        onClick={() => onSelectRoom(room.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`group relative w-full p-3 rounded-2xl border text-left transition-all active:scale-[0.98] cursor-pointer flex flex-col justify-between gap-2 min-h-[86px] overflow-hidden ${
          isActive
            ? 'bg-[var(--bg-elevated)]/85 border-[var(--border-subtle)] lg:bg-[var(--accent-primary)]/12 lg:border-[var(--accent-primary)]/50 shadow-xs'
            : 'bg-[var(--bg-elevated)]/75 hover:bg-[var(--bg-elevated)] border-[var(--border-subtle)]/85 hover:border-[var(--accent-primary)]/35 shadow-2xs'
        }`}
      >
        {/* Subtle Glass Accent Glow */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -top-6 -right-6 w-20 h-20 rounded-full blur-xl opacity-30 ${
            isRadar ? 'bg-cyan-500' : 'bg-amber-500'
          }`}
        />

        <div className="relative flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 w-full min-w-0">
          <div className="flex items-center gap-2 min-w-0 max-w-full">
            <div
              className={`w-8 h-8 rounded-xl border flex items-center justify-center text-[13px] font-bold shrink-0 ${room.iconTintClass}`}
            >
              {room.badgeText}
            </div>
            <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface)]/90 border border-[var(--border-subtle)] text-[9.5px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)] whitespace-nowrap shrink-0">
              {room.shortTag}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0 ml-auto">
            {isMuted && (
              <VolumeX
                className="w-3.5 h-3.5 text-[var(--text-muted)]"
                aria-label="Room muted"
              />
            )}
            {unread > 0 ? (
              <span
                data-testid={`room-unread-badge-${room.id}`}
                style={{
                  background: 'linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)',
                  color: '#FFFFFF',
                }}
                className="min-w-[20px] h-5 px-1.5 rounded-full text-white text-[10.5px] font-extrabold flex items-center justify-center"
              >
                {unread > 99 ? '99+' : unread}
              </span>
            ) : timeLabel ? (
              <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                {timeLabel}
              </span>
            ) : (
              <Lock
                className="w-3 h-3 text-[var(--text-muted)] shrink-0"
                aria-label="Official read-only broadcast channel"
              />
            )}
          </div>
        </div>

        <div className="relative min-w-0 w-full">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13.5px] font-bold text-[var(--text-primary)] whitespace-normal break-words leading-snug min-w-0">
              {label}
            </span>
          </div>
          <p className="w-full min-w-0 text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5 leading-snug">
            {preview}
          </p>
        </div>
      </button>
    );
  };

  const renderRegionalRoomRow = (room: ChatRoomConfig) => {
    const isActive = activeRoomId.toLowerCase() === room.id.toLowerCase();
    const label = t(room.key, room.fallback);
    const summary = unreadByRoom[room.id];
    const unread = summary && !summary.isMuted ? summary.unreadCount : 0;
    const isMuted = Boolean(summary?.isMuted);
    const latestMsg = latestMessageByRoom[room.id];
    const { preview, timeLabel, hasLiveMessage } = resolveRoomPreviewAndTime(
      room,
      latestMsg
    );
    const showActivityDot = Boolean(hasLiveMessage || unread > 0);

    return (
      <button
        key={room.id}
        type="button"
        data-testid={`chat-room-tab-${room.id}`}
        onClick={() => onSelectRoom(room.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`w-full min-h-[62px] px-3 py-2.5 lg:rounded-2xl flex items-center gap-3 text-left transition-all active:scale-[0.99] cursor-pointer border border-transparent ${
          isActive
            ? 'hover:bg-[var(--bg-elevated)]/60 lg:bg-[var(--accent-primary)]/12 lg:border-[var(--accent-primary)]/45 text-[var(--text-primary)]'
            : 'bg-transparent hover:bg-[var(--bg-elevated)]/60 lg:hover:border-[var(--border-subtle)]/70 text-[var(--text-primary)]'
        }`}
      >
        {/* Vibrant Color-Tinted Regional Icon Badge with Activity-Only Emerald Dot */}
        <div
          data-testid={`room-icon-badge-${room.id}`}
          className={`relative w-11 h-11 rounded-2xl border flex items-center justify-center text-[13.5px] font-extrabold shrink-0 transition-transform ${room.iconTintClass}`}
        >
          <span>{room.badgeText}</span>
          {showActivityDot && (
            <span
              data-testid={`room-activity-dot-${room.id}`}
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]"
            />
          )}
        </div>

        {/* Room Title + 1-Line Latest Message Preview / Subtitle */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`text-[14.5px] truncate ${
                  unread > 0
                    ? 'font-bold text-[var(--text-primary)]'
                    : 'font-semibold text-[var(--text-primary)] lg:data-[active=true]:font-bold'
                }`}
                data-active={isActive ? 'true' : undefined}
              >
                {label}
              </span>
            </div>

            {/* Real Chat Metadata: Relative Timestamp or Muted Icon */}
            <div className="flex items-center gap-1.5 shrink-0">
              {isMuted && (
                <VolumeX
                  className="w-3.5 h-3.5 text-[var(--text-muted)]"
                  aria-label="Room muted"
                />
              )}
              {timeLabel && (
                <span
                  data-testid={`room-timestamp-${room.id}`}
                  className={`text-[11.5px] tabular-nums ${
                    unread > 0
                      ? 'font-bold text-[var(--accent-primary)]'
                      : 'font-medium text-[var(--text-muted)]'
                  }`}
                >
                  {timeLabel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 mt-0.5">
            <p
              data-testid={`room-preview-${room.id}`}
              className={`text-[12.5px] truncate ${
                unread > 0
                  ? 'font-semibold text-[var(--text-primary)]'
                  : hasLiveMessage
                    ? 'text-[var(--text-secondary)]'
                    : 'text-[var(--text-muted)]'
              }`}
            >
              {preview}
            </p>

            {unread > 0 && (
              <span
                data-testid={`room-unread-badge-${room.id}`}
                style={{
                  background: 'linear-gradient(135deg, #7C3AED 0%, #6D28D9 100%)',
                  color: '#FFFFFF',
                }}
                className="min-w-[20px] h-5 px-1.5 rounded-full text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-2xs"
              >
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  };

  return (
    <aside
      aria-label="Community rooms directory"
      className={`w-full h-full flex flex-col bg-[var(--bg-surface)] lg:border-r lg:border-[var(--border-subtle)] select-none overflow-hidden ${className}`}
    >
      {/* Unified Scrollable Directory Container (topSlot + Search bar + Official strip + Regional rows scroll naturally) */}
      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {topSlot}

        {/* Top Row: Compact Search Input + Small Saved Pill Button Near Search (Scrolls naturally with room directory) */}
        <div className="px-3.5 pt-2.5 pb-2 border-b border-[var(--border-subtle)]/60 flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="room-directory-search"
              value={directoryFilter}
              onChange={(e) => setDirectoryFilter(e.target.value)}
              placeholder="Search rooms & anime..."
              aria-label="Search rooms and anime threads"
              className="w-full h-10 pl-9 pr-8 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors"
            />
            {directoryFilter && (
              <button
                type="button"
                onClick={() => setDirectoryFilter('')}
                aria-label="Clear room filter"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Compact Saved Pill / Icon Button Near Search */}
          <button
            type="button"
            data-testid="room-directory-saved-toggle"
            onClick={handleToggleSaved}
            aria-label="Saved Messages"
            title="View Saved Messages"
            className={`h-10 min-h-[40px] px-3 rounded-xl border text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
              effectiveSavedDrawerOpen
                ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/50 text-[var(--accent-primary)]'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/35'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
            <span>Saved</span>
            {savedMessagesCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-bold">
                {savedMessagesCount}
              </span>
            )}
          </button>
        </div>

        {/* Inline Saved Messages Drawer (when toggled) */}
        {effectiveSavedDrawerOpen ? (
          <div
            data-testid="saved-messages-drawer"
            className="p-3 space-y-2"
          >
            <div className="flex items-center justify-between px-1 mb-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Saved Messages ({savedMessages.length})
              </span>
              <button
                type="button"
                onClick={handleToggleSaved}
                className="text-[11.5px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                Back to Rooms
              </button>
            </div>
            {savedMessages.length === 0 ? (
              <div className="p-6 rounded-2xl bg-[var(--bg-elevated)]/60 border border-[var(--border-subtle)] text-center space-y-1.5">
                <Bookmark className="w-5 h-5 text-[var(--text-muted)] mx-auto" />
                <p className="text-[13px] font-semibold text-[var(--text-primary)]">
                  No saved messages yet
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Bookmark important dub updates or recommendations from any room to access them anytime.
                </p>
              </div>
            ) : (
              savedMessages.map((msg) => (
                <div
                  key={msg.id}
                  data-testid="saved-message-card"
                  className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-[var(--accent-primary)] truncate">
                      {isOfficialBroadcastRoom(msg.room) ? OFFICIAL_BROADCAST_AUTHOR : `@${msg.user}`} • #{msg.room || 'General'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {onJumpToSavedMessage && (
                        <button
                          type="button"
                          onClick={() => onJumpToSavedMessage(msg)}
                          className="font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline cursor-pointer"
                        >
                          Open
                        </button>
                      )}
                      {onUnsaveMessage && (
                        <button
                          type="button"
                          onClick={() => onUnsaveMessage(msg)}
                          aria-label="Remove saved message"
                          className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="text-[12.5px] text-[var(--text-primary)] line-clamp-3 break-words">
                    {msg.text}
                  </p>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="px-3 py-3 space-y-4">
            {/* 1. Pinned / Official 2-Column Top Strip */}
            {officialRooms.length > 0 && (
              <div data-testid="room-directory-official-strip" className="space-y-1.5">
                <div className="px-1 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3 text-[var(--accent-primary)]" />
                    <span>Pinned &amp; Official</span>
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {officialRooms.map(renderOfficialCard)}
                </div>
              </div>
            )}

            {/* 2. Vibrant Regional Lounges with Clean Hairline Dividers */}
            {regionalRooms.length > 0 && (
              <div data-testid="room-directory-regional-list" className="space-y-1">
                <div className="px-1 pb-0.5 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Regional Lounges
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span>Live</span>
                  </span>
                </div>
                <div className="divide-y divide-[var(--border-subtle)]/40 lg:divide-y-0 lg:space-y-0.5">
                  {regionalRooms.map(renderRegionalRoomRow)}
                </div>
              </div>
            )}

          {/* 3. Compact Anime Discussions + "+ New Thread" Pill */}
          <div data-testid="room-directory-anime-threads" className="space-y-2 pt-1">
            <div className="px-1 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Anime Discussions
              </span>
              {onStartAnimeThread && (
                <button
                  type="button"
                  data-testid="start-anime-thread-btn"
                  onClick={() => setIsStartThreadOpen((prev) => !prev)}
                  className="min-h-[44px] px-3 rounded-full bg-[var(--accent-primary)]/12 hover:bg-[var(--accent-primary)]/20 border border-[var(--accent-primary)]/30 text-[11px] font-bold text-[var(--accent-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>New Thread</span>
                </button>
              )}
            </div>

            {/* Start Anime Thread Inline Picker */}
            {isStartThreadOpen && onStartAnimeThread && (
              <div
                data-testid="start-anime-thread-picker"
                className="p-2.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                    Select an anime to open its discussion room
                  </span>
                  <button
                    type="button"
                    aria-label="Close thread picker"
                    onClick={() => setIsStartThreadOpen(false)}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-1.5 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <input
                  type="text"
                  data-testid="anime-thread-picker-input"
                  value={threadPickerQuery}
                  onChange={(e) => setThreadPickerQuery(e.target.value)}
                  placeholder="Search catalog anime..."
                  className="w-full h-9 px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {pickableCatalogAnime.map((anime) => (
                    <button
                      key={anime.id}
                      type="button"
                      data-testid={`start-thread-option-${anime.id}`}
                      onClick={() => {
                        onStartAnimeThread(anime);
                        setIsStartThreadOpen(false);
                        setThreadPickerQuery('');
                      }}
                      className="w-full px-2 py-1.5 rounded-xl hover:bg-[var(--bg-surface)] flex items-center gap-2 text-left transition-colors cursor-pointer"
                    >
                      {anime.poster ? (
                        <img
                          src={anime.poster}
                          alt={anime.title}
                          className="w-6 h-8 rounded object-cover shrink-0"
                        />
                      ) : (
                        <div className="w-6 h-8 rounded bg-[var(--bg-surface)] flex items-center justify-center shrink-0">
                          <Film className="w-3 h-3 text-[var(--text-muted)]" />
                        </div>
                      )}
                      <span className="text-[12.5px] font-semibold text-[var(--text-primary)] truncate">
                        {anime.title}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {filteredAnimeThreads.length === 0 ? (
              <div className="px-3 py-3 rounded-2xl bg-[var(--bg-elevated)]/45 border border-[var(--border-subtle)]/70 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Episode &amp; dub discussion threads
                  </p>
                  <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                    Tap + New Thread to open a dedicated chat for any anime.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1.5">
                {filteredAnimeThreads.slice(0, 12).map((thread) => {
                  const isActive =
                    activeRoomId.toLowerCase() === thread.roomId.toLowerCase();
                  const summary = unreadByRoom[thread.roomId];
                  const unread = summary && !summary.isMuted ? summary.unreadCount : 0;
                  const relTime = formatRelativeRoomTimestamp(thread.lastMessageAt);

                  return (
                    <button
                      key={thread.roomId}
                      type="button"
                      data-testid={`chat-room-tab-${thread.roomId}`}
                      onClick={() => onSelectRoom(thread.roomId)}
                      className={`w-full min-h-[54px] px-3 py-2 rounded-2xl border flex items-center justify-between gap-2.5 text-left transition-all cursor-pointer ${
                        isActive
                          ? 'bg-[var(--accent-primary)]/12 border-[var(--accent-primary)]/45 text-[var(--text-primary)]'
                          : 'bg-[var(--bg-elevated)]/45 border-[var(--border-subtle)]/60 hover:bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)]/30 text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {thread.poster ? (
                          <img
                            src={thread.poster}
                            alt={thread.title}
                            className="w-8 h-10 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
                            <Film className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <span className="text-[13.5px] font-bold text-[var(--text-primary)] truncate block">
                            {thread.title}
                          </span>
                          <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="w-3 h-3 text-[var(--accent-primary)]" />
                              {thread.messageCount}{' '}
                              {thread.messageCount === 1 ? 'msg' : 'msgs'}
                            </span>
                            {Array.isArray(thread.languages) &&
                              thread.languages.length > 0 && (
                                <span className="truncate">
                                  • {thread.languages.slice(0, 2).join(', ')}
                                </span>
                              )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {relTime && (
                          <span className="text-[11px] font-medium text-[var(--text-muted)] tabular-nums">
                            {relTime}
                          </span>
                        )}
                        {unread > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[var(--accent-primary)] text-[var(--accent-on-primary)] text-[10px] font-bold flex items-center justify-center">
                            {unread}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </aside>
  );
};
