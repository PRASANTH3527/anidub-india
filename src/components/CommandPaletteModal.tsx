import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Compass,
  Globe,
  Search,
  Sparkles,
  Tv,
  X,
} from 'lucide-react';
import {
  buildCommandPaletteResults,
  type CommandItemCategory,
  type CommandPaletteItem,
} from '../utils/commandPalette';

export interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  catalogList: Record<string, any>[];
  onRequestCatalogIndex?: () => void;
  onSelectAnime: (anime: Record<string, any>) => void;
  onNavigateRoute: (path: string, navTab?: string) => void;
  onApplyOttFilter: (filter: { platform?: string; freeLegal?: boolean }) => void;
}

const CATEGORY_META: Record<
  CommandItemCategory,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  anime: { label: 'Anime Titles', icon: Sparkles },
  'language-hub': { label: 'Indian Language Hubs', icon: Globe },
  'ott-filter': { label: 'OTT Filters', icon: Tv },
  navigate: { label: 'Navigate', icon: Compass },
};

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  catalogList,
  onRequestCatalogIndex,
  onSelectAnime,
  onNavigateRoute,
  onApplyOttFilter,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveIndex(0);
    onRequestCatalogIndex?.();
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onRequestCatalogIndex]);

  const items = useMemo(
    () => buildCommandPaletteResults(query, catalogList),
    [query, catalogList]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, isOpen]);

  const executeItem = (item: CommandPaletteItem) => {
    onClose();
    if (item.category === 'anime' && item.anime) {
      onSelectAnime(item.anime);
      return;
    }
    if (item.category === 'ott-filter' && item.ottFilter) {
      onApplyOttFilter(item.ottFilter);
      return;
    }
    if (item.routePath) {
      onNavigateRoute(item.routePath, item.navTab);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) executeItem(target);
    }
  };

  if (!isOpen) return null;

  // Group items preserving overall flat index order
  const sections: Array<{
    category: CommandItemCategory;
    entries: Array<{ item: CommandPaletteItem; flatIndex: number }>;
  }> = [];

  items.forEach((item, flatIndex) => {
    const existing = sections.find((s) => s.category === item.category);
    if (existing) {
      existing.entries.push({ item, flatIndex });
    } else {
      sections.push({ category: item.category, entries: [{ item, flatIndex }] });
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
      data-testid="command-palette-modal"
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[10vh] px-4"
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 bg-black/65 backdrop-blur-sm animate-backdrop-fade"
      />

      {/* Command Panel */}
      <div className="relative z-10 w-full max-w-[620px] rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden flex flex-col max-h-[72vh]">
        {/* Search Header */}
        <div className="shrink-0 flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
          <Search className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search anime, language hubs, OTTs, or jump to a page..."
            aria-label="Command palette search"
            data-testid="command-palette-input"
            className="flex-1 min-w-0 bg-transparent text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="w-7 h-7 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[10px] font-bold text-[var(--text-secondary)]">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div
          ref={listRef}
          role="listbox"
          aria-label="Command results"
          className="flex-1 overflow-y-auto px-2 py-2 space-y-3"
        >
          {sections.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                No matches for &ldquo;{query}&rdquo;
              </p>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Try an anime title, language (Hindi, Tamil, Telugu), OTT, or route (schedule, watchlist).
              </p>
            </div>
          ) : (
            sections.map((section) => {
              const meta = CATEGORY_META[section.category];
              const Icon = meta.icon;
              return (
                <div key={section.category} className="space-y-1">
                  <div className="px-2.5 py-1 flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                    <Icon className="w-3 h-3 text-[var(--accent-primary)]" />
                    <span>{meta.label}</span>
                  </div>
                  {section.entries.map(({ item, flatIndex }) => {
                    const isActive = flatIndex === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        data-command-index={flatIndex}
                        data-testid={`command-item-${item.id}`}
                        onMouseEnter={() => setActiveIndex(flatIndex)}
                        onClick={() => executeItem(item)}
                        className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[var(--accent-soft)] border border-[var(--accent-primary)]/45 text-[var(--text-primary)]'
                            : 'border border-transparent hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[13px] font-semibold truncate">
                              {item.title}
                            </span>
                            {item.badge && (
                              <span
                                className={`shrink-0 px-1.5 py-0.5 rounded text-[9.5px] font-extrabold uppercase tracking-wider leading-none ${
                                  item.badge === 'FREE'
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                                    : item.badge.startsWith('★')
                                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 tabular-nums'
                                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                            {item.subtitle}
                          </p>
                        </div>
                        <ArrowRight
                          className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                            isActive
                              ? 'text-[var(--accent-primary)] translate-x-0.5'
                              : 'text-[var(--text-muted)] opacity-60'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Keyboard Shortcut Footer */}
        <div className="shrink-0 px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 flex items-center justify-between text-[10.5px] text-[var(--text-secondary)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-bold">↑↓</kbd>
              Navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-bold">↵</kbd>
              Select
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-bold">Esc</kbd>
              Close
            </span>
          </div>
          <span className="hidden sm:inline text-[var(--text-muted)]">
            {catalogList.length > 0 ? `${catalogList.length} cached titles` : 'Instant command center'}
          </span>
        </div>
      </div>
    </div>
  );
};
