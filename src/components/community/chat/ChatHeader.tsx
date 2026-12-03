import React from 'react';
import { ArrowLeft, Hash, Info, Search, Eye, EyeOff, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ChatConnectionState, ChatRoomConfig } from './chatTypes';

interface ChatHeaderProps {
  room: ChatRoomConfig;
  connectionState: ChatConnectionState;
  isSearchOpen: boolean;
  onToggleSearch: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  spoilerShieldEnabled: boolean;
  onToggleSpoilerShield: () => void;
  isRoomInfoOpen: boolean;
  onToggleRoomInfo: () => void;
  onBackToDirectory?: () => void;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  room,
  connectionState,
  isSearchOpen,
  onToggleSearch,
  searchQuery,
  onSearchQueryChange,
  spoilerShieldEnabled,
  onToggleSpoilerShield,
  isRoomInfoOpen,
  onToggleRoomInfo,
  onBackToDirectory,
}) => {
  const { t } = useTranslation(['community', 'common']);
  const roomTitle = t(room.key, room.fallback);

  const statusColor =
    connectionState === 'Connected'
      ? 'bg-emerald-500'
      : connectionState === 'Connecting' || connectionState === 'Reconnecting'
        ? 'bg-amber-400 animate-pulse'
        : 'bg-rose-500';

  const statusLabel =
    connectionState === 'Connected'
      ? 'Live'
      : connectionState === 'Reconnecting'
        ? 'Syncing…'
        : connectionState === 'Connecting'
          ? 'Connecting…'
          : 'Offline';

  return (
    <header
      data-testid="chat-header"
      className="shrink-0 bg-[var(--bg-surface)]/95 backdrop-blur-md border-b border-[var(--border-subtle)] z-20"
    >
      <div className="h-14 lg:h-[60px] px-2 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2">
        {/* Left: Back button (mobile) + Room Avatar + Title/Description */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {onBackToDirectory && (
            <button
              type="button"
              onClick={onBackToDirectory}
              aria-label="Back to Room Directory"
              data-testid="chat-back-to-directory"
              className="lg:hidden w-11 h-11 min-w-[44px] min-h-[44px] -ml-1 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}

          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[12px] sm:text-[13px] font-bold text-[var(--accent-primary)] shrink-0">
            {room.badgeText}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Hash className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
              <h3
                data-testid="chat-active-room-heading"
                className="text-[14.5px] sm:text-[15px] font-bold text-[var(--text-primary)] truncate"
              >
                {roomTitle}
              </h3>
              <span
                data-testid="chat-connection-state"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] shrink-0"
                title={`Status: ${connectionState}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${statusColor}`} />
                <span className="hidden sm:inline">{statusLabel}</span>
              </span>
            </div>
            <p className="text-[11.5px] text-[var(--text-muted)] truncate">
              {room.description}
            </p>
          </div>
        </div>

        {/* Right: 44x44px Action Controls */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleSearch}
            data-testid="chat-search-toggle"
            aria-label="Search messages in room"
            aria-pressed={isSearchOpen}
            title="Search in room"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
              isSearchOpen || searchQuery
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleSpoilerShield}
            data-testid="chat-spoiler-shield-toggle"
            aria-label={spoilerShieldEnabled ? 'Disable Spoiler Shield' : 'Enable Spoiler Shield'}
            aria-pressed={spoilerShieldEnabled}
            title={
              spoilerShieldEnabled
                ? 'Spoiler Shield ON (spoilers blurred)'
                : 'Spoiler Shield OFF (all spoilers visible)'
            }
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
              spoilerShieldEnabled
                ? 'text-[var(--accent-primary)] bg-[var(--accent-primary)]/12'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            {spoilerShieldEnabled ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={onToggleRoomInfo}
            data-testid="chat-room-info-toggle"
            aria-label="Toggle Room Info"
            aria-pressed={isRoomInfoOpen}
            title="Room Info & Shared Anime"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
              isRoomInfoOpen
                ? 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Collapsible In-Room Search Bar */}
      {isSearchOpen && (
        <div
          data-testid="chat-search-bar"
          className="px-3 py-2 bg-[var(--bg-elevated)]/70 border-t border-[var(--border-subtle)] flex items-center gap-2"
        >
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder={`Search messages in #${roomTitle}...`}
            aria-label="Search messages"
            data-testid="chat-search-input"
            autoFocus
            className="flex-1 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-h-[36px]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              aria-label="Clear search query"
              className="px-2 py-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onSearchQueryChange('');
              onToggleSearch();
            }}
            aria-label="Close message search"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </header>
  );
};
