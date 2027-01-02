import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
  ChevronDown,
} from 'lucide-react';
import { ConfirmDialog } from '../ui/EclipseState';
import { cloudflareApi } from '../../services/cloudflareApi';
import {
  STARTER_COLLECTION_ACCENTS,
  STARTER_COLLECTION_EMOJI_PRESETS,
  computeStarterCollectionCounts,
  createDefaultStarterCollectionsConfig,
  describeStarterCollectionRule,
  normalizeCollectionAnimeSlug,
  sanitizeStarterCollectionsConfig,
  type StarterCollectionAccent,
  type StarterCollectionFreeFilter,
  type StarterCollectionMeta,
  type StarterCollectionsConfig,
  type StarterCollectionsSummaryPayload,
} from '../../utils/starterCollections';
import { OFFICIAL_INDIAN_LANGUAGES } from './types';

export interface AdminStarterCollectionsTabProps {
  catalogList: readonly Record<string, any>[];
  onSuccess?: (msg: string) => void;
  onError?: (msg: string) => void;
  onSaved?: (config: StarterCollectionsConfig, summary?: StarterCollectionsSummaryPayload | null) => void;
}

const ACCENT_SWATCH_CLASS: Record<StarterCollectionAccent, string> = {
  emerald: 'bg-emerald-500 border-emerald-400',
  violet: 'bg-violet-500 border-violet-400',
  amber: 'bg-amber-500 border-amber-400',
  sky: 'bg-sky-500 border-sky-400',
  rose: 'bg-rose-500 border-rose-400',
  indigo: 'bg-indigo-500 border-indigo-400',
};

const ICON_KEY_LABEL_MAP: Record<string, string> = {
  'free-youtube': '▶️',
  'weekend-binge': '⏱️',
  'completed-shonen': '🔥',
  'family-safe': '🛡️',
};

function createBlankCollection(index: number): StarterCollectionMeta {
  const uniqueSuffix = `${Date.now().toString(36)}-${index + 1}`;
  return {
    id: `custom-${uniqueSuffix}`,
    label: `New Collection ${index + 1}`,
    shortLabel: `Collection ${index + 1}`,
    description: '',
    accentClass: 'violet',
    icon: '✨',
    enabled: true,
    mode: 'rule',
    rule: {
      free: 'any',
      completed: false,
      excludeMature: false,
      excludeMovies: false,
    },
    slugs: [],
  };
}

export const AdminStarterCollectionsTab: React.FC<AdminStarterCollectionsTabProps> = ({
  catalogList,
  onSuccess,
  onError,
  onSaved,
}) => {
  const [draft, setDraft] = useState<StarterCollectionsConfig>(() =>
    createDefaultStarterCollectionsConfig()
  );
  const [savedSnapshot, setSavedSnapshot] = useState<string>('');
  const [serverCounts, setServerCounts] = useState<Record<string, number> | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState<boolean>(false);
  const [slugQueries, setSlugQueries] = useState<Record<string, string>>({});

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await cloudflareApi.fetchAdminStarterCollections();
      if (!res?.success && res?.error) {
        setLoadError(res.error);
        const fallback = createDefaultStarterCollectionsConfig();
        setDraft(fallback);
        setSavedSnapshot(JSON.stringify(fallback));
        return;
      }
      const next = sanitizeStarterCollectionsConfig(res?.config);
      setDraft(next);
      setSavedSnapshot(JSON.stringify(next));
      setServerCounts(res?.starterCollections?.counts ?? null);
    } catch (err: any) {
      setLoadError(err?.message || 'Unable to load Starter Collections config.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const isDirty = useMemo(
    () => savedSnapshot !== '' && JSON.stringify(draft) !== savedSnapshot,
    [draft, savedSnapshot]
  );

  // Live preview counts against full cached catalog
  const liveCounts = useMemo(() => {
    if (Array.isArray(catalogList) && catalogList.length > 0) {
      return computeStarterCollectionCounts(catalogList, 'All', draft.collections);
    }
    return serverCounts || {};
  }, [catalogList, draft.collections, serverCounts]);

  const enabledCount = useMemo(
    () => draft.collections.filter((c) => c.enabled).length,
    [draft.collections]
  );

  const animeBySlug = useMemo(() => {
    const map = new Map<string, Record<string, any>>();
    for (const item of catalogList || []) {
      if (!item) continue;
      const slug = normalizeCollectionAnimeSlug(item.slug);
      if (slug) map.set(slug, item);
      if (item.id !== undefined && item.id !== null) {
        map.set(String(item.id).toLowerCase(), item);
      }
    }
    return map;
  }, [catalogList]);

  const updateCollection = useCallback(
    (id: string, updater: (col: StarterCollectionMeta) => StarterCollectionMeta) => {
      setDraft((prev) => ({
        ...prev,
        collections: prev.collections.map((col) => (col.id === id ? updater(col) : col)),
      }));
    },
    []
  );

  const handleMoveCollection = useCallback((index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.collections.length) return prev;
      const nextList = [...prev.collections];
      const [moved] = nextList.splice(index, 1);
      nextList.splice(target, 0, moved);
      return { ...prev, collections: nextList };
    });
  }, []);

  const handleDeleteCollection = useCallback((id: string) => {
    setDraft((prev) => ({
      ...prev,
      collections: prev.collections.filter((col) => col.id !== id),
    }));
    setExpandedId((prev) => (prev === id ? null : prev));
  }, []);

  const handleAddCollection = useCallback(() => {
    setDraft((prev) => {
      if (prev.collections.length >= 24) return prev;
      const fresh = createBlankCollection(prev.collections.length);
      setExpandedId(fresh.id);
      return {
        ...prev,
        collections: [...prev.collections, fresh],
      };
    });
  }, []);

  const handleAddSlug = useCallback(
    (colId: string, rawSlug: string) => {
      const clean = normalizeCollectionAnimeSlug(rawSlug);
      if (!clean) return;
      updateCollection(colId, (col) => {
        const current = Array.isArray(col.slugs) ? col.slugs : [];
        if (current.includes(clean)) return col;
        return { ...col, slugs: [...current, clean] };
      });
      setSlugQueries((prev) => ({ ...prev, [colId]: '' }));
    },
    [updateCollection]
  );

  const handleRemoveSlug = useCallback(
    (colId: string, targetSlug: string) => {
      updateCollection(colId, (col) => ({
        ...col,
        slugs: (col.slugs || []).filter((s) => s !== targetSlug),
      }));
    },
    [updateCollection]
  );

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const payload = sanitizeStarterCollectionsConfig(draft);
      const res = await cloudflareApi.saveAdminStarterCollections(payload);
      if (!res?.success) {
        onError?.(res?.error || 'Failed to save Starter Collections.');
        return;
      }
      const saved = sanitizeStarterCollectionsConfig(res.config || payload);
      setDraft(saved);
      setSavedSnapshot(JSON.stringify(saved));
      if (res.starterCollections?.counts) {
        setServerCounts(res.starterCollections.counts);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('anidub:starter-collections-updated', {
            detail: res.starterCollections || { config: saved },
          })
        );
      }
      onSaved?.(saved, res.starterCollections);
      onSuccess?.(res.message || 'Starter Collections saved & cache refreshed!');
    } catch (err: any) {
      onError?.(err?.message || 'Network error saving Starter Collections.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    const defaults = createDefaultStarterCollectionsConfig();
    setDraft(defaults);
    setConfirmResetOpen(false);
    setExpandedId(defaults.collections[0]?.id ?? null);
    onSuccess?.('Loaded default Starter Collections into editor. Click Save Changes to publish.');
  };

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto p-10 flex items-center justify-center gap-3 text-[var(--text-secondary)]">
        <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-primary)]" />
        <span className="text-sm font-bold">Loading Starter Collections config...</span>
      </div>
    );
  }

  return (
    <div
      data-testid="admin-starter-collections-tab"
      className="max-w-5xl mx-auto space-y-5 pb-10 text-[var(--text-primary)]"
    >
      {/* HEADER & MASTER TOGGLE */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-[var(--accent-primary)]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold text-[var(--text-primary)]">
                Starter Collections
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                Control the Explore pill strip from one cached JSON config — zero extra D1 reads on public traffic.
              </p>
              <p className="mt-1 text-[11px] font-semibold text-[var(--text-muted)]">
                {enabledCount} active · {draft.collections.length - enabledCount} disabled · Zero-match pills auto-hide on Explore
              </p>
            </div>
          </div>

          {/* MASTER ON/OFF SWITCH */}
          <label
            className="inline-flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer shrink-0 select-none min-h-[44px]"
          >
            <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] whitespace-nowrap">
              Show Starter Collections on Explore
            </span>
            <input
              type="checkbox"
              data-testid="starter-collections-master-toggle"
              aria-label="Show Starter Collections on Explore"
              checked={draft.enabled}
              onChange={(e) => setDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
              className="w-4 h-4 accent-[var(--accent-primary)] cursor-pointer"
            />
          </label>
        </div>

        {loadError && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs font-semibold text-amber-600 dark:text-amber-300">
            Using safe default collections ({loadError}). Saving will persist your changes.
          </div>
        )}

        {/* ACTION BAR */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="starter-collections-add-btn"
              onClick={handleAddCollection}
              disabled={draft.collections.length >= 24}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs sm:text-sm font-bold text-[var(--text-primary)] inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[var(--accent-primary)]" />
              <span>Add Collection</span>
            </button>

            <button
              type="button"
              data-testid="starter-collections-reset-btn"
              onClick={() => setConfirmResetOpen(true)}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-transparent hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Defaults</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="starter-collections-save-btn"
            onClick={() => void handleSave()}
            disabled={isSaving || !isDirty}
            className={`min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-black inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 ${
              isDirty
                ? 'bg-[var(--accent-primary)] hover:opacity-95 text-white shadow-md'
                : 'bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isDirty ? (
              <Save className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            )}
            <span>{isSaving ? 'Saving & Refreshing Cache...' : isDirty ? 'Save Changes' : 'All Changes Saved'}</span>
          </button>
        </div>
      </div>

      <ConfirmDialog
        isOpen={confirmResetOpen}
        onClose={() => setConfirmResetOpen(false)}
        onConfirm={handleResetDefaults}
        title="Reset Starter Collections to Defaults?"
        description="This replaces your current draft with the 4 default Starter Collections. Custom collections and manual slug picks will be discarded until you save."
        confirmLabel="Reset Defaults"
        destructive
      />

      {/* COLLECTIONS LIST */}
      <div className="space-y-3">
        {draft.collections.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[var(--bg-surface)] border border-dashed border-[var(--border-subtle)] text-center space-y-2">
            <p className="text-sm font-bold text-[var(--text-primary)]">No Starter Collections configured</p>
            <p className="text-xs text-[var(--text-secondary)]">
              Add a collection above or restore the 4 defaults.
            </p>
          </div>
        ) : (
          draft.collections.map((col, idx) => {
            const isExpanded = expandedId === col.id;
            const displayIcon = ICON_KEY_LABEL_MAP[col.icon] || col.icon || '✨';
            const matchCount = liveCounts[col.id] ?? 0;
            const slugQuery = (slugQueries[col.id] || '').trim().toLowerCase();
            const slugSuggestions =
              col.mode === 'slugs' && slugQuery.length >= 1
                ? (catalogList || [])
                    .filter((a) => {
                      if (!a) return false;
                      const slug = normalizeCollectionAnimeSlug(a.slug);
                      if (!slug || (col.slugs || []).includes(slug)) return false;
                      return (
                        String(a.title || '').toLowerCase().includes(slugQuery) ||
                        slug.includes(slugQuery)
                      );
                    })
                    .slice(0, 6)
                : [];

            return (
              <div
                key={col.id}
                data-testid={`starter-collection-editor-${col.id}`}
                className={`rounded-2xl bg-[var(--bg-surface)] border transition-colors ${
                  col.enabled
                    ? 'border-[var(--border-subtle)]'
                    : 'border-[var(--border-subtle)] opacity-70'
                }`}
              >
                {/* SUMMARY ROW */}
                <div className="p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : col.id)}
                    aria-expanded={isExpanded}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <span className="w-10 h-10 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-lg shrink-0">
                      {displayIcon}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-[var(--text-primary)] truncate">
                          {col.label}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tabular-nums ${
                            matchCount > 0
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {matchCount} match{matchCount === 1 ? '' : 'es'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--bg-elevated)] text-[var(--text-secondary)] uppercase tracking-wide">
                          {col.mode === 'slugs' ? 'Manual Slugs' : 'Rule'}
                        </span>
                      </div>
                      <p className="text-[11px] sm:text-xs text-[var(--text-secondary)] truncate mt-0.5">
                        {describeStarterCollectionRule(col)}
                      </p>
                    </div>
                  </button>

                  {/* ROW CONTROLS */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label={`Move '${col.label}' up`}
                      onClick={() => handleMoveCollection(idx, -1)}
                      disabled={idx === 0}
                      className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move '${col.label}' down`}
                      onClick={() => handleMoveCollection(idx, 1)}
                      disabled={idx === draft.collections.length - 1}
                      className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={col.enabled ? `Disable '${col.label}'` : `Enable '${col.label}'`}
                      aria-pressed={col.enabled}
                      onClick={() =>
                        updateCollection(col.id, (c) => ({ ...c, enabled: !c.enabled }))
                      }
                      className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center cursor-pointer ${
                        col.enabled
                          ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-600 dark:text-emerald-300'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      {col.enabled ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete '${col.label}'`}
                      onClick={() => handleDeleteCollection(col.id)}
                      className="min-w-[44px] min-h-[44px] rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-600 dark:text-red-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* EXPANDED EDITOR */}
                {isExpanded && (
                  <div className="px-4 pb-5 pt-3 border-t border-[var(--border-subtle)] space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      <label className="space-y-1">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                          Title
                        </span>
                        <input
                          type="text"
                          value={col.label}
                          maxLength={60}
                          onChange={(e) =>
                            updateCollection(col.id, (c) => ({
                              ...c,
                              label: e.target.value,
                              shortLabel: e.target.value.slice(0, 28),
                            }))
                          }
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                        />
                      </label>

                      <label className="space-y-1">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                          Icon / Emoji
                        </span>
                        <input
                          type="text"
                          value={col.icon}
                          maxLength={16}
                          onChange={(e) =>
                            updateCollection(col.id, (c) => ({ ...c, icon: e.target.value }))
                          }
                          placeholder="✨"
                          className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                        />
                      </label>

                      <div className="space-y-1">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)] block">
                          Accent Color
                        </span>
                        <div className="flex items-center gap-2 min-h-[44px]">
                          {STARTER_COLLECTION_ACCENTS.map((accent) => (
                            <button
                              key={accent}
                              type="button"
                              aria-label={`Set color ${accent}`}
                              aria-pressed={col.accentClass === accent}
                              onClick={() =>
                                updateCollection(col.id, (c) => ({ ...c, accentClass: accent }))
                              }
                              className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                                ACCENT_SWATCH_CLASS[accent]
                              } ${col.accentClass === accent ? 'scale-110 ring-2 ring-[var(--text-primary)]' : 'opacity-70 hover:opacity-100'}`}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* EMOJI PRESET BAR */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold text-[var(--text-muted)] mr-1">
                        Quick icons:
                      </span>
                      {STARTER_COLLECTION_EMOJI_PRESETS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => updateCollection(col.id, (c) => ({ ...c, icon: emoji }))}
                          className={`min-w-[36px] min-h-[36px] rounded-lg border text-sm cursor-pointer ${
                            col.icon === emoji
                              ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                          }`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                        Tooltip Description (Optional)
                      </span>
                      <input
                        type="text"
                        value={col.description}
                        maxLength={160}
                        onChange={(e) =>
                          updateCollection(col.id, (c) => ({ ...c, description: e.target.value }))
                        }
                        placeholder="Short description shown on hover"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                      />
                    </label>

                    {/* MODE SWITCH: FILTER RULE VS MANUAL SLUGS */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        aria-pressed={col.mode === 'rule'}
                        onClick={() => updateCollection(col.id, (c) => ({ ...c, mode: 'rule' }))}
                        className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          col.mode === 'rule'
                            ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Filter Rule
                      </button>
                      <button
                        type="button"
                        aria-pressed={col.mode === 'slugs'}
                        onClick={() => updateCollection(col.id, (c) => ({ ...c, mode: 'slugs' }))}
                        className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-extrabold cursor-pointer ${
                          col.mode === 'slugs'
                            ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        Manual Anime Slugs ({(col.slugs || []).length})
                      </button>
                    </div>

                    {col.mode === 'rule' ? (
                      <div className="p-4 rounded-xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] space-y-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <label className="space-y-1">
                            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                              Free Streaming
                            </span>
                            <div className="relative">
                              <select
                                aria-label={`Free streaming filter for ${col.label}`}
                                value={col.rule?.free || 'any'}
                                onChange={(e) =>
                                  updateCollection(col.id, (c) => ({
                                    ...c,
                                    rule: {
                                      ...(c.rule || {}),
                                      free: e.target.value as StarterCollectionFreeFilter,
                                    },
                                  }))
                                }
                                className="w-full min-h-[44px] appearance-none pl-3 pr-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)] cursor-pointer"
                              >
                                <option value="any">Any OTT / Free</option>
                                <option value="youtube">Free YouTube / Muse / Ani-One</option>
                                <option value="free-all">All Free Official OTTs</option>
                              </select>
                              <ChevronDown className="w-4 h-4 text-[var(--text-secondary)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            </div>
                          </label>

                          <label className="space-y-1">
                            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                              Language
                            </span>
                            <div className="relative">
                              <select
                                aria-label={`Language filter for ${col.label}`}
                                value={col.rule?.language || 'All'}
                                onChange={(e) =>
                                  updateCollection(col.id, (c) => ({
                                    ...c,
                                    rule: {
                                      ...(c.rule || {}),
                                      language: e.target.value === 'All' ? undefined : e.target.value,
                                    },
                                  }))
                                }
                                className="w-full min-h-[44px] appearance-none pl-3 pr-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)] cursor-pointer"
                              >
                                <option value="All">All Languages</option>
                                {OFFICIAL_INDIAN_LANGUAGES.map((lang) => (
                                  <option key={lang} value={lang}>
                                    {lang}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="w-4 h-4 text-[var(--text-secondary)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            </div>
                          </label>

                          <label className="space-y-1">
                            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                              Min Episodes
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              value={col.rule?.minEpisodes ?? ''}
                              placeholder="Any"
                              onChange={(e) =>
                                updateCollection(col.id, (c) => ({
                                  ...c,
                                  rule: {
                                    ...(c.rule || {}),
                                    minEpisodes: e.target.value ? Number(e.target.value) : null,
                                  },
                                }))
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)]"
                            />
                          </label>

                          <label className="space-y-1">
                            <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                              Max Episodes
                            </span>
                            <input
                              type="number"
                              min={1}
                              max={5000}
                              value={col.rule?.maxEpisodes ?? ''}
                              placeholder="Any"
                              onChange={(e) =>
                                updateCollection(col.id, (c) => ({
                                  ...c,
                                  rule: {
                                    ...(c.rule || {}),
                                    maxEpisodes: e.target.value ? Number(e.target.value) : null,
                                  },
                                }))
                              }
                              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)]"
                            />
                          </label>
                        </div>

                        <label className="block space-y-1">
                          <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                            Genre Keywords (comma-separated)
                          </span>
                          <input
                            type="text"
                            value={col.rule?.genre || ''}
                            onChange={(e) =>
                              updateCollection(col.id, (c) => ({
                                ...c,
                                rule: { ...(c.rule || {}), genre: e.target.value },
                              }))
                            }
                            placeholder="e.g. action, adventure, shonen"
                            className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)]"
                          />
                        </label>

                        <div className="flex flex-wrap items-center gap-4 pt-1">
                          <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer min-h-[44px]">
                            <input
                              type="checkbox"
                              aria-label={`Completed only for ${col.label}`}
                              checked={col.rule?.completed === true}
                              onChange={(e) =>
                                updateCollection(col.id, (c) => ({
                                  ...c,
                                  rule: { ...(c.rule || {}), completed: e.target.checked },
                                }))
                              }
                              className="w-4 h-4 accent-[var(--accent-primary)]"
                            />
                            Completed Only
                          </label>

                          <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer min-h-[44px]">
                            <input
                              type="checkbox"
                              aria-label={`Exclude movies for ${col.label}`}
                              checked={col.rule?.excludeMovies === true}
                              onChange={(e) =>
                                updateCollection(col.id, (c) => ({
                                  ...c,
                                  rule: { ...(c.rule || {}), excludeMovies: e.target.checked },
                                }))
                              }
                              className="w-4 h-4 accent-[var(--accent-primary)]"
                            />
                            Exclude Movies
                          </label>

                          <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer min-h-[44px]">
                            <input
                              type="checkbox"
                              aria-label={`Family-safe exclude mature for ${col.label}`}
                              checked={col.rule?.excludeMature === true}
                              onChange={(e) =>
                                updateCollection(col.id, (c) => ({
                                  ...c,
                                  rule: { ...(c.rule || {}), excludeMature: e.target.checked },
                                }))
                              }
                              className="w-4 h-4 accent-[var(--accent-primary)]"
                            />
                            Family-Safe (Exclude Mature)
                          </label>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] space-y-3">
                        <div className="flex gap-2">
                          <div className="relative flex-1">
                            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={slugQueries[col.id] || ''}
                              onChange={(e) =>
                                setSlugQueries((prev) => ({ ...prev, [col.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const raw = slugQueries[col.id] || '';
                                  if (slugSuggestions[0]?.slug) {
                                    handleAddSlug(col.id, String(slugSuggestions[0].slug));
                                  } else if (raw.trim()) {
                                    handleAddSlug(col.id, raw);
                                  }
                                }
                              }}
                              placeholder="Search anime title or type slug (press Enter to add)"
                              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-primary)]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAddSlug(col.id, slugQueries[col.id] || '')}
                            className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] text-white text-xs font-extrabold shrink-0 cursor-pointer"
                          >
                            Add Slug
                          </button>
                        </div>

                        {slugSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {slugSuggestions.map((item) => {
                              const s = normalizeCollectionAnimeSlug(item.slug);
                              return (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() => handleAddSlug(col.id, s)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--accent-primary)]/15 border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40 text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                                >
                                  + {item.title} <span className="text-[var(--text-muted)] font-mono">({s})</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {(col.slugs || []).length > 0 ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {(col.slugs || []).map((slug) => {
                              const matched = animeBySlug.get(slug);
                              return (
                                <span
                                  key={slug}
                                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)]"
                                >
                                  <span>{matched?.title || slug}</span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${matched?.title || slug}`}
                                    onClick={() => handleRemoveSlug(col.id, slug)}
                                    className="w-6 h-6 rounded-md hover:bg-red-500/15 text-[var(--text-muted)] hover:text-red-500 flex items-center justify-center cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-[var(--text-muted)]">
                            No anime slugs added yet. Search above to pick titles in your desired display order.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
