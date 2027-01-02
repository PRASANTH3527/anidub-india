import React from 'react';
import {
  ArrowLeft,
  Search,
  EyeOff,
  Eye,
  Info,
  X,
  Lock,
  Pin,
  Volume2,
  VolumeX,
  Bookmark,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ChatConnectionState, ChatRoomConfig } from './chatTypes';

interface ChatHeaderProps {
  room?: ChatRoomConfig;
  activeRoom?: ChatRoomConfig;
  connectionState: ChatConnectionState;
  onBackToDirectory?: () => void;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  spoilerShieldEnabled: boolean;
  onToggleSpoilerShield: () => void;
  isRoomInfoOpen: boolean;
  onToggleRoomInfo: () => void;
  isRoomMuted?: boolean;
  onToggleMuteRoom?: () => void;
  pinnedCount?: number;
  isPinnedBannerExpanded?: boolean;
  onTogglePinnedBanner?: () => void;
  onOpenSavedMessages?: () => void;
  savedCount?: number;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  room: roomProp,
  activeRoom: activeRoomProp,
  connectionState,
  onBackToDirectory,
  isSearchOpen,
  onToggleSearch,
  searchQuery,
  onSearchQueryChange,
  spoilerShieldEnabled,
  onToggleSpoilerShield,
  isRoomInfoOpen,
  onToggleRoomInfo,
  isRoomMuted = false,
  onToggleMuteRoom,
  pinnedCount = 0,
  onTogglePinnedBanner,
  onOpenSavedMessages,
  savedCount = 0,
}) => {
  const { t } = useTranslation();
  const activeRoom = (activeRoomProp || roomProp)!;
  const roomTitle = t(activeRoom.key, activeRoom.fallback);

  const statusDotColor =
    connectionState === 'Connected' || connectionState === 'Connecting'
      ? 'bg-emerald-400'
      : connectionState === 'Reconnecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-400';

  const roomSubtitle = activeRoom.readOnlyForNonAdmin
    ? 'Official Channel'
    : activeRoom.section === 'anime'
      ? 'Anime Discussion Thread'
      : `Live • ${activeRoom.shortTag || 'Regional Lounge'}`;

  return (
    <header className="shrink-0 bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border-subtle)]/80 z-20">
      {/* Sticky Chat Header Row (56px height) */}
      <div className="min-h-[56px] px-1.5 sm:px-4 flex items-center justify-between gap-1 sm:gap-2">
        {/* Left: Back Arrow (Mobile) + Colorful Room Icon + Room Name & Active Subtitle */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          {onBackToDirectory && (
            <button
              type="button"
              data-testid="chat-mobile-back-btn"
              onClick={onBackToDirectory}
              aria-label="Back to rooms directory"
              className="lg:hidden w-11 h-11 min-w-[44px] min-h-[44px] -ml-0.5 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}

          {/* Colorful Room Icon Badge */}
          <div
            data-testid="chat-header-room-badge"
            className={`relative w-9 h-9 rounded-xl border flex items-center justify-center text-[12.5px] font-extrabold shrink-0 overflow-hidden ${activeRoom.iconTintClass}`}
          >
            {activeRoom.posterUrl ? (
              <img
                src={activeRoom.posterUrl}
                alt={roomTitle}
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{activeRoom.badgeText}</span>
            )}
          </div>

          {/* Room Title + Online/Active Status Subtitle */}
          <div className="min-w-0 flex flex-col justify-center">
            <div className="flex items-center gap-1.5 min-w-0">
              <h3 className="text-[15px] font-bold text-[var(--text-primary)] truncate leading-tight">
                {roomTitle}
              </h3>
              {activeRoom.readOnlyForNonAdmin && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[9.5px] font-bold uppercase tracking-wider text-amber-500 shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  Official
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)] leading-tight mt-0.5 truncate">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotColor}`} />
              <span className="truncate">{roomSubtitle}</span>
              {isRoomMuted && (
                <span className="text-amber-500 font-semibold shrink-0">• Muted</span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Uniform 44px Touch-Friendly Icon Action Bar (Pinned, Saved, Search, Mute, Spoiler Shield, Info) */}
        <div className="flex items-center gap-0 sm:gap-1 shrink-0">
          {pinnedCount > 0 && onTogglePinnedBanner && (
            <button
              type="button"
              data-testid="chat-header-pinned-count"
              onClick={onTogglePinnedBanner}
              aria-label={`${pinnedCount} pinned messages`}
              title="Toggle pinned messages"
              className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-amber-500/12 text-amber-500 text-[11.5px] font-bold inline-flex items-center justify-center gap-1 hover:bg-amber-500/20 transition-colors cursor-pointer"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{pinnedCount}</span>
            </button>
          )}

          {onOpenSavedMessages && (
            <button
              type="button"
              data-testid="chat-header-saved-btn"
              onClick={onOpenSavedMessages}
              aria-label="Saved messages"
              title="Saved messages"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer relative"
            >
              <Bookmark className="w-4 h-4" />
              {savedCount > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--accent-primary)]" />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="chat-search-toggle"
            onClick={onToggleSearch}
            aria-label="Search messages in room"
            aria-pressed={isSearchOpen}
            title="Search in room"
            className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isSearchOpen
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>

          {onToggleMuteRoom && (
            <button
              type="button"
              data-testid="chat-mute-room-toggle"
              onClick={onToggleMuteRoom}
              aria-label={isRoomMuted ? 'Unmute room notifications' : 'Mute room notifications'}
              aria-pressed={isRoomMuted}
              title={isRoomMuted ? 'Room muted — click to unmute' : 'Mute room'}
              className={`hidden sm:flex w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl items-center justify-center transition-colors cursor-pointer ${
                isRoomMuted
                  ? 'bg-amber-500/15 text-amber-400'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              {isRoomMuted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          )}

          <button
            type="button"
            data-testid="chat-spoiler-shield-toggle"
            onClick={onToggleSpoilerShield}
            aria-label={
              spoilerShieldEnabled
                ? 'Spoiler Shield active (click to disable)'
                : 'Spoiler Shield off (click to enable)'
            }
            aria-pressed={spoilerShieldEnabled}
            title={
              spoilerShieldEnabled
                ? 'Spoiler Shield ON (tap to disable)'
                : 'Spoiler Shield OFF (tap to enable)'
            }
            className={`min-w-[44px] min-h-[44px] w-11 md:w-auto md:px-2.5 h-11 rounded-xl flex items-center justify-center gap-1.5 text-[12px] font-semibold transition-colors cursor-pointer ${
              spoilerShieldEnabled
                ? 'text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/15 md:bg-[var(--accent-primary)]/12'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {spoilerShieldEnabled ? (
              <EyeOff className="w-4 h-4 shrink-0" />
            ) : (
              <Eye className="w-4 h-4 shrink-0" />
            )}
            <span className="hidden md:inline">Spoiler Shield</span>
          </button>

          <button
            type="button"
            data-testid="chat-room-info-toggle"
            onClick={onToggleRoomInfo}
            aria-label="Room info, pinned & saved messages"
            aria-pressed={isRoomInfoOpen}
            title="Room Info & Pinned"
            className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              isRoomInfoOpen
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expandable In-Room Search Bar */}
      {isSearchOpen && (
        <div className="px-3 pb-2.5 pt-1 border-t border-[var(--border-subtle)]/60 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="chat-room-search-input"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder={`Search messages in ${roomTitle}...`}
              autoFocus
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                aria-label="Clear search query"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] absolute right-0 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onSearchQueryChange('');
              onToggleSearch();
            }}
            className="text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1"
          >
            Close
          </button>
        </div>
      )}
    </header>
  );
};
