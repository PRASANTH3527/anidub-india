import React, { useMemo } from 'react';
import { Film, Search, X } from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { AnimePosterThumb } from '../AnimePosterThumb';

interface AnimeAttachmentSheetProps {
  isOpen: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (q: string) => void;
  animeCatalog: Anime[];
  onSelectAttachment: (attachment: ChatAnimeAttachment) => void;
}

export const AnimeAttachmentSheet: React.FC<AnimeAttachmentSheetProps> = ({
  isOpen,
  onClose,
  query,
  onQueryChange,
  animeCatalog,
  onSelectAttachment,
}) => {
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = Array.isArray(animeCatalog) ? animeCatalog : [];
    if (!q) return list.slice(0, 6);
    return list
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          (a.Language && a.Language.toLowerCase().includes(q)) ||
          (a.platform && a.platform.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [animeCatalog, query]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="chat-anime-picker"
      className="mx-3 mb-2 p-3 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xl space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-bold text-[var(--text-primary)]">
          <Film className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>Attach Anime Card</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close anime picker"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search anime title, language or OTT..."
          aria-label="Search anime catalog to attach"
          data-testid="chat-anime-picker-input"
          autoFocus
          className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
        />
      </div>

      <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 custom-scrollbar">
        {results.map((anime) => (
          <button
            key={anime.id}
            type="button"
            data-testid="chat-anime-picker-option"
            onClick={() => {
              onSelectAttachment({
                animeId: anime.id,
                title: anime.title,
                poster: anime.poster,
                Language: anime.Language,
                platform: anime.platform,
                status: anime.status,
              });
              onClose();
            }}
            className="flex items-center gap-2.5 p-2 rounded-xl bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--accent-primary)]/40 text-left transition-colors"
          >
            <AnimePosterThumb
              catalog={animeCatalog}
              animeId={anime.id}
              title={anime.title}
              posterUrl={anime.poster}
              className="w-9 h-12 rounded-lg shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-bold text-[var(--text-primary)] truncate">
                {anime.title}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {[anime.Language, anime.platform].filter(Boolean).join(' • ')}
              </p>
            </div>
          </button>
        ))}

        {results.length === 0 && (
          <p className="col-span-2 py-4 text-center text-[12px] text-[var(--text-muted)]">
            No matching anime found in catalog.
          </p>
        )}
      </div>
    </div>
  );
};
