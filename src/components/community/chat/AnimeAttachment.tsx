import React, { useState, useEffect } from 'react';
import { Film, Bookmark, Check, ExternalLink, Tv } from 'lucide-react';
import { Anime } from '../../../types';
import { ChatAnimeAttachment } from '../../../utils/chatModeration';
import { AnimePosterThumb } from '../AnimePosterThumb';
import { findMatchingCatalogAnime } from '../../../utils/communityPosterMatch';
import {
  readWatchlistFromStorage,
  writeWatchlistToStorage,
  toggleWatchlistIdLocally,
} from '../../../utils/watchlist';

interface AnimeAttachmentProps {
  attachment: ChatAnimeAttachment;
  animeCatalog: Anime[];
  onSelectAnime?: (anime: Anime) => void;
}

export const AnimeAttachment: React.FC<AnimeAttachmentProps> = ({
  attachment,
  animeCatalog,
  onSelectAnime,
}) => {
  const matchedAnime = findMatchingCatalogAnime(animeCatalog, {
    animeId: attachment.animeId,
    title: attachment.title,
  });

  const resolvedId = Number(matchedAnime?.id ?? attachment.animeId ?? 0);
  const [isSavedInLibrary, setIsSavedInLibrary] = useState<boolean>(() => {
    if (!Number.isInteger(resolvedId) || resolvedId <= 0) return false;
    return readWatchlistFromStorage().includes(resolvedId);
  });

  useEffect(() => {
    if (!Number.isInteger(resolvedId) || resolvedId <= 0) return;
    setIsSavedInLibrary(readWatchlistFromStorage().includes(resolvedId));
  }, [resolvedId]);

  const title = matchedAnime?.title || attachment.title || 'Featured Dub';
  const year =
    (matchedAnime as any)?.releaseYear ||
    matchedAnime?.year ||
    (attachment as any)?.year ||
    null;

  // Strictly use verified catalog languages & platforms from D1 catalog
  const verifiedLanguages: string[] = (() => {
    const rawLangs =
      matchedAnime?.languages ||
      (attachment as any)?.languages ||
      (attachment.Language ? [attachment.Language] : []);
    if (Array.isArray(rawLangs)) {
      return rawLangs.map((l) => String(l || '').trim()).filter(Boolean).slice(0, 5);
    }
    if (typeof rawLangs === 'string') {
      return rawLangs
        .split(/[,|]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5);
    }
    return [];
  })();

  const verifiedPlatforms: string[] = (() => {
    const rawPlat = matchedAnime?.platform || attachment.platform || '';
    if (Array.isArray(rawPlat)) {
      return rawPlat.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 3);
    }
    if (typeof rawPlat === 'string' && rawPlat.trim()) {
      return rawPlat
        .split(/[,|]/)
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 3);
    }
    return [];
  })();

  const verifiedGenres: string[] = (() => {
    const rawGenres = matchedAnime?.genres || (attachment as any)?.genres || [];
    if (Array.isArray(rawGenres)) {
      return rawGenres.map((g) => String(g || '').trim()).filter(Boolean).slice(0, 2);
    }
    if (typeof rawGenres === 'string' && rawGenres.trim()) {
      return rawGenres
        .split(/[,|]/)
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 2);
    }
    return [];
  })();

  const handleViewAnime = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onSelectAnime) return;
    if (matchedAnime) {
      onSelectAnime(matchedAnime);
    } else if (attachment.animeId) {
      onSelectAnime({
        id: Number(attachment.animeId) || 0,
        title,
        poster: attachment.poster || '',
        languages: verifiedLanguages,
        platform: verifiedPlatforms[0] || '',
      } as unknown as Anime);
    }
  };

  const handleToggleLibrarySave = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!Number.isInteger(resolvedId) || resolvedId <= 0) return;
    const current = readWatchlistFromStorage();
    const { ids, watchlisted } = toggleWatchlistIdLocally(current, resolvedId);
    writeWatchlistToStorage(ids);
    setIsSavedInLibrary(watchlisted);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('anidub:watchlist-updated', {
          detail: { animeId: resolvedId, watchlisted, ids },
        })
      );
    }
  };

  return (
    <div
      data-testid="chat-message-anime-card"
      onClick={handleViewAnime}
      role={onSelectAnime ? 'button' : undefined}
      tabIndex={onSelectAnime ? 0 : undefined}
      className={`mb-2 p-2.5 rounded-xl bg-[var(--bg-surface)]/95 border border-[var(--border-subtle)] flex flex-col gap-2 w-full max-w-[310px] transition-colors ${
        onSelectAnime ? 'cursor-pointer hover:border-[var(--accent-primary)]/50' : ''
      }`}
    >
      <div className="flex items-start gap-2.5">
        <AnimePosterThumb
          catalog={animeCatalog}
          animeId={matchedAnime?.id ?? attachment.animeId}
          title={title}
          posterUrl={matchedAnime?.poster || attachment.poster}
          className="w-12 h-16 rounded-lg shrink-0 shadow-xs"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-primary)]">
            <Film className="w-3 h-3 shrink-0" />
            <span>Verified Anime Card</span>
            {year && <span className="text-[var(--text-muted)]">• {year}</span>}
          </div>
          <p className="text-[13px] font-bold text-[var(--text-primary)] line-clamp-1 mt-0.5">
            {title}
          </p>

          {verifiedGenres.length > 0 && (
            <p className="text-[10.5px] text-[var(--text-muted)] truncate mt-0.5">
              {verifiedGenres.join(' • ')}
            </p>
          )}

          {/* Verified Dub Language Badges */}
          {verifiedLanguages.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 mt-1">
              {verifiedLanguages.map((lang) => (
                <span
                  key={lang}
                  className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border border-[var(--accent-primary)]/25 leading-none"
                >
                  {lang}
                </span>
              ))}
            </div>
          )}

          {/* Legal OTT Streaming Pills */}
          {verifiedPlatforms.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 mt-1">
              {verifiedPlatforms.map((plat) => (
                <span
                  key={plat}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9.5px] font-semibold bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] leading-none"
                >
                  <Tv className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                  {plat}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Action Footer: View Anime + Save to Library */}
      <div className="flex items-center gap-1.5 pt-1.5 border-t border-[var(--border-subtle)]/70">
        <button
          type="button"
          data-testid="chat-anime-card-view-btn"
          onClick={handleViewAnime}
          className="flex-1 min-h-[30px] px-2.5 py-1 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 text-[var(--accent-primary)] text-[11px] font-bold flex items-center justify-center gap-1 transition-colors"
        >
          <ExternalLink className="w-3 h-3" />
          <span>View Anime</span>
        </button>

        {Number.isInteger(resolvedId) && resolvedId > 0 && (
          <button
            type="button"
            data-testid="chat-anime-card-save-btn"
            onClick={handleToggleLibrarySave}
            className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 border transition-colors ${
              isSavedInLibrary
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isSavedInLibrary ? (
              <>
                <Check className="w-3 h-3" />
                <span>Saved</span>
              </>
            ) : (
              <>
                <Bookmark className="w-3 h-3" />
                <span>Save</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};
