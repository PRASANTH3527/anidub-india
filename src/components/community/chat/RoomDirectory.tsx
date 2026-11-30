import React, { useMemo, useState } from 'react';
import { Search, Hash, Lock, Tv, ChevronRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { CHAT_DIRECTORY_ROOMS, ChatRoomConfig } from './chatTypes';

interface RoomDirectoryProps {
  activeRoomId: string;
  onSelectRoom: (roomId: string) => void;
  onOpenWatchParties?: () => void;
  className?: string;
}

export const RoomDirectory: React.FC<RoomDirectoryProps> = ({
  activeRoomId,
  onSelectRoom,
  onOpenWatchParties,
  className = '',
}) => {
  const { t } = useTranslation(['community', 'common']);
  const [query, setQuery] = useState('');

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

  const showWatchPartyRow = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return 'watch parties live sync event'.includes(q);
  }, [query]);

  const renderRoomItem = (room: ChatRoomConfig) => {
    const isActive = activeRoomId === room.id;
    const label = t(room.key, room.fallback);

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
              ? 'bg-[var(--accent-primary)] text-[var(--bg-base)] border-[var(--accent-primary)] shadow-sm'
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
          </div>
          <p className="text-[11.5px] text-[var(--text-muted)] truncate mt-0.5">
            {room.description}
          </p>
        </div>

        <ChevronRight
          className={`w-4 h-4 shrink-0 transition-transform ${
            isActive
              ? 'text-[var(--accent-primary)] translate-x-0.5'
              : 'text-[var(--text-muted)]/60 group-hover:text-[var(--text-secondary)]'
          }`}
        />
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
      <div className="p-3 border-b border-[var(--border-subtle)] shrink-0">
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

        {officialRooms.length === 0 && regionalRooms.length === 0 && !showWatchPartyRow && (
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
