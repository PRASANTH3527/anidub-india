import React from 'react';
import { Mic, MicOff, Search, X } from 'lucide-react';
import { VoiceVisualizer } from './VoiceVisualizer';
import { MicPermissionBottomSheet } from './MicPermissionBottomSheet';
import { useVoiceSearch } from '../hooks/useVoiceSearch';

export interface VoiceSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  locale?: string;
  onShowToast?: (message: string) => void;
  className?: string;
}

export const VoiceSearchBar: React.FC<VoiceSearchBarProps> = ({
  value,
  onChange,
  placeholder = 'Search anime by typing or speaking...',
  locale = 'en',
  onShowToast,
  className = '',
}) => {
  const {
    isSupported,
    isListening,
    transcript,
    showPermissionSheet,
    isPermanentlyBlocked,
    speechLang,
    toggleListening,
    stopListening,
    closePermissionSheet,
    retryPermission,
  } = useVoiceSearch({
    locale,
    onTranscript: (cleaned) => {
      onChange(cleaned);
    },
    onError: (msg) => onShowToast?.(msg),
    onUnsupported: (msg) => onShowToast?.(msg),
  });

  return (
    <div className={`relative w-full ${className}`}>
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-[var(--accent-primary)] absolute left-3.5 pointer-events-none shrink-0" />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={isListening ? 'Listening for anime title…' : placeholder}
          className={`w-full h-[44px] min-h-[44px] bg-[var(--bg-surface)] border ${
            isListening
              ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/25'
              : 'border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 focus:border-[var(--accent-primary)]'
          } rounded-[12px] pl-10 ${
            value ? 'pr-[96px]' : 'pr-[52px]'
          } text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors`}
        />
        <div className="absolute right-0.5 flex items-center">
          {value && (
            <button
              type="button"
              onClick={() => onChange('')}
              aria-label="Clear search query"
              className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-[10px] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={toggleListening}
            aria-label={
              isListening
                ? 'Stop voice search'
                : isSupported
                  ? 'Search anime by voice'
                  : 'Voice search unavailable in this browser'
            }
            aria-pressed={isListening}
            title={
              isListening
                ? 'Stop listening'
                : isSupported
                  ? 'Search by voice'
                  : 'Voice search is not supported in this browser'
            }
            className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] transition-colors cursor-pointer ${
              isListening
                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] animate-pulse'
                : isSupported
                  ? 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-elevated)]'
                  : 'text-[var(--text-muted)] opacity-60 hover:opacity-90'
            }`}
          >
            {isSupported ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <VoiceVisualizer
        isListening={isListening}
        transcript={transcript}
        languageLabel={speechLang}
        onClose={stopListening}
      />
      <MicPermissionBottomSheet
        isOpen={showPermissionSheet}
        isPermanentlyBlocked={isPermanentlyBlocked}
        onClose={closePermissionSheet}
        onAllow={retryPermission}
      />
    </div>
  );
};
