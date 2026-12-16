import React from 'react';
import { Layers, Trash2 } from 'lucide-react';
import {
  SEASON_PART_STATUS_OPTIONS,
  createEmptySeasonPartDraft,
  type SeasonPartDraft,
  type SeasonPartStatus,
} from '../../utils/seasonParts';

const PART_LANGUAGE_OPTIONS = [
  'Hindi',
  'Tamil',
  'Telugu',
  'Malayalam',
  'Kannada',
  'Bengali',
  'Marathi',
] as const;

const PART_PLATFORM_PRESETS = [
  'Crunchyroll',
  'Netflix',
  'JioHotstar',
  'Prime Video',
  'Muse India (YouTube)',
  'Ani-One India (YouTube)',
  'Cartoon Network India',
  'Sony YAY!',
  'Hungama TV',
  'Super Hungama',
] as const;

export interface SeasonPartsEditorSectionProps {
  seasonIndex: number;
  parts: SeasonPartDraft[];
  defaultLanguages?: string[];
  onChange: (nextParts: SeasonPartDraft[]) => void;
  compact?: boolean;
}

export const SeasonPartsEditorSection: React.FC<SeasonPartsEditorSectionProps> = ({
  seasonIndex,
  parts,
  defaultLanguages = [],
  onChange,
  compact = false,
}) => {
  const datalistId = `season-part-platform-presets-${seasonIndex}`;

  const handleAddPart = () => {
    const nextPartNumber = parts.length + 1;
    onChange([...parts, createEmptySeasonPartDraft(nextPartNumber, defaultLanguages)]);
  };

  const handleRemovePart = (partIdx: number) => {
    const remaining = parts
      .filter((_, i) => i !== partIdx)
      .map((part, idx) => ({ ...part, partNumber: idx + 1 }));
    onChange(remaining);
  };

  const handleUpdatePart = (
    partIdx: number,
    field: keyof SeasonPartDraft,
    value: string | string[]
  ) => {
    onChange(
      parts.map((part, idx) => {
        if (idx !== partIdx) return part;
        if (field === 'status') {
          return { ...part, status: value as SeasonPartStatus };
        }
        return { ...part, [field]: value };
      })
    );
  };

  const handleToggleLanguage = (partIdx: number, lang: string) => {
    const current = parts[partIdx]?.languages || [];
    const exists = current.some((l) => l.toLowerCase() === lang.toLowerCase());
    const next = exists
      ? current.filter((l) => l.toLowerCase() !== lang.toLowerCase())
      : [...current, lang];
    handleUpdatePart(partIdx, 'languages', next);
  };

  return (
    <div
      data-testid={`season-parts-editor-${seasonIndex}`}
      className="pt-2.5 mt-1 border-t border-[var(--border-subtle)]/80 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
          <span className="text-[11px] font-bold text-[var(--text-secondary)]">
            Dubbed Parts / Story Arcs
            {parts.length > 0 ? ` (${parts.length})` : ' (Optional)'}
          </span>
        </div>
        <button
          type="button"
          data-testid={`add-season-part-btn-${seasonIndex}`}
          onClick={handleAddPart}
          className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--accent-primary)]/35 text-[11px] font-bold text-[var(--accent-primary)] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
        >
          <span>+ Add Part / Arc</span>
        </button>
      </div>

      {parts.length > 0 && (
        <div className="space-y-2">
          <datalist id={datalistId}>
            {PART_PLATFORM_PRESETS.map((preset) => (
              <option key={preset} value={preset} />
            ))}
          </datalist>

          {parts.map((part, partIdx) => (
            <div
              key={part.id}
              data-testid={`season-${seasonIndex}-part-row-${partIdx}`}
              className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--accent-primary)]">
                  Part #{partIdx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemovePart(partIdx)}
                  aria-label={`Remove part ${partIdx + 1} from season ${seasonIndex + 1}`}
                  className="p-1 rounded-lg text-[var(--text-secondary)] hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-12'} gap-2`}>
                <input
                  type="text"
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} name`}
                  value={part.name}
                  onChange={(e) => handleUpdatePart(partIdx, 'name', e.target.value)}
                  placeholder="Part Name (e.g. Part 1)"
                  className={`${compact ? '' : 'sm:col-span-3'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <input
                  type="text"
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} arc name`}
                  value={part.arcName}
                  onChange={(e) => handleUpdatePart(partIdx, 'arcName', e.target.value)}
                  placeholder="Arc Name (e.g. East Blue)"
                  className={`${compact ? '' : 'sm:col-span-3'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <input
                  type="text"
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} episode range`}
                  value={part.episodeRange}
                  onChange={(e) => handleUpdatePart(partIdx, 'episodeRange', e.target.value)}
                  placeholder="Episode Range (e.g. Ep 1-61)"
                  className={`${compact ? '' : 'sm:col-span-2'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <input
                  type="number"
                  min={0}
                  data-testid={`season-${seasonIndex}-part-episodes-${partIdx}`}
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} episodes`}
                  value={part.episodes}
                  onChange={(e) => handleUpdatePart(partIdx, 'episodes', e.target.value)}
                  placeholder={part.status === 'Upcoming' ? 'TBA (0)' : 'Episodes'}
                  className={`${compact ? '' : 'sm:col-span-2'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <input
                  type="text"
                  list={datalistId}
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} platforms`}
                  value={part.platform}
                  onChange={(e) => handleUpdatePart(partIdx, 'platform', e.target.value)}
                  placeholder="Platforms (e.g. Crunchyroll, Netflix)"
                  className={`${compact ? '' : 'sm:col-span-2'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <input
                  type="number"
                  min={1950}
                  max={2100}
                  data-testid={`season-${seasonIndex}-part-year-${partIdx}`}
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} year`}
                  value={part.year ?? ''}
                  onChange={(e) => handleUpdatePart(partIdx, 'year', e.target.value)}
                  placeholder="Year (opt)"
                  className={`${compact ? '' : 'sm:col-span-3'} min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-primary)]`}
                />
                <select
                  data-testid={`season-${seasonIndex}-part-status-${partIdx}`}
                  aria-label={`Season ${seasonIndex + 1} Part ${partIdx + 1} status`}
                  value={part.status || 'Completed'}
                  onChange={(e) => handleUpdatePart(partIdx, 'status', e.target.value)}
                  className={`${compact ? 'sm:col-span-2' : 'sm:col-span-3'} min-h-[34px] px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold outline-none cursor-pointer focus:border-[var(--accent-primary)] ${
                    part.status === 'Upcoming'
                      ? 'bg-amber-500/10 border-amber-500/40 text-amber-700 dark:text-amber-300'
                      : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-primary)]'
                  }`}
                >
                  {SEASON_PART_STATUS_OPTIONS.map((statusOpt) => (
                    <option key={statusOpt} value={statusOpt}>
                      {statusOpt}
                    </option>
                  ))}
                </select>
              </div>

              {part.status === 'Upcoming' && (
                <div
                  data-testid={`season-${seasonIndex}-part-upcoming-hint-${partIdx}`}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-between gap-2"
                >
                  <span>Upcoming part · Episodes optional (TBA)</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-extrabold uppercase tracking-wide">
                    TBA
                  </span>
                </div>
              )}

              <div>
                <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block mb-1">
                  Part Dub Languages:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {PART_LANGUAGE_OPTIONS.map((lang) => {
                    const isSelected = part.languages.some(
                      (l) => l.toLowerCase() === lang.toLowerCase()
                    );
                    return (
                      <button
                        key={`${part.id}_lang_${lang}`}
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        onClick={() => handleToggleLanguage(partIdx, lang)}
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] font-bold border border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
