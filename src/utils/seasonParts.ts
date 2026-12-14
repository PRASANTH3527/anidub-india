import { isExcludedLanguage, normalizeLanguageName } from './languages';

export interface SeasonPartItem {
  id: string;
  partNumber: number;
  name: string;
  arcName: string;
  episodeRange: string;
  episodes: number | null;
  platform: string;
  languages: string[];
}

export interface SeasonPartDraft {
  id: string;
  partNumber: number;
  name: string;
  arcName: string;
  episodeRange: string;
  episodes: string;
  platform: string;
  languages: string[];
}

function parsePartNumber(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function parsePartEpisodes(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

export function normalizePartLanguages(raw: unknown): string[] {
  if (!raw) return [];
  const tokens: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        tokens.push(...item.split(/[,/|•+]+/));
      }
    }
  } else if (typeof raw === 'string') {
    tokens.push(...raw.split(/[,/|•+]+/));
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    const trimmed = token.trim();
    if (!trimmed) continue;
    const normalized = normalizeLanguageName(trimmed) || trimmed;
    if (!normalized || isExcludedLanguage(normalized)) continue;
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(normalized);
    }
  }
  return unique;
}

export function formatEpisodeRangeDisplay(rawRange: string | null | undefined): string {
  const clean = String(rawRange || '').trim();
  if (!clean) return '';
  if (/^eps?\.?\s+/i.test(clean)) {
    return clean.replace(/^eps?\.?\s+/i, 'Ep ');
  }
  if (/^\d+\s*[-–—]\s*\d+$/.test(clean) || /^\d+\+?$/.test(clean)) {
    return `Ep ${clean.replace(/\s*[-–—]\s*/g, '-')}`;
  }
  return clean;
}

export function normalizeSeasonParts(rawParts: unknown): SeasonPartItem[] {
  let list: unknown = rawParts;
  if (typeof rawParts === 'string' && rawParts.trim().startsWith('[')) {
    try {
      list = JSON.parse(rawParts);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list) || list.length === 0) {
    return [];
  }

  const out: SeasonPartItem[] = [];
  const usedIds = new Set<string>();

  list.forEach((raw, idx) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    const partNumber = parsePartNumber(obj.partNumber ?? obj.part_number, idx + 1);
    const name = String(obj.name ?? obj.partName ?? obj.part_name ?? '').trim();
    const arcName = String(obj.arcName ?? obj.arc_name ?? '').trim();
    const episodeRange = String(obj.episodeRange ?? obj.episode_range ?? '').trim();
    const episodes = parsePartEpisodes(obj.episodes ?? obj.episodeCount ?? obj.episode_count);
    const platform = String(obj.platform ?? obj.platformName ?? obj.platform_name ?? '').trim();
    const languages = normalizePartLanguages(obj.languages);

    const hasMeaningfulData = Boolean(
      name || arcName || episodeRange || episodes !== null || platform || languages.length > 0
    );
    if (!hasMeaningfulData) return;

    const rawId = String(obj.id ?? '').trim();
    let id = rawId || `part-${partNumber}`;
    if (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);

    out.push({
      id,
      partNumber,
      name: name || `Part ${partNumber}`,
      arcName,
      episodeRange,
      episodes,
      platform,
      languages,
    });
  });

  return out;
}

export function formatSeasonPartPillLabel(part: SeasonPartItem, index = 0): string {
  const baseName = part.name.trim() || `Part ${part.partNumber || index + 1}`;
  const cleanArc = part.arcName.trim();
  const formattedRange = formatEpisodeRangeDisplay(part.episodeRange);

  let titlePart = baseName;
  if (cleanArc) {
    if (baseName.toLowerCase().includes(cleanArc.toLowerCase())) {
      titlePart = baseName;
    } else {
      titlePart = `${baseName}: ${cleanArc}`;
    }
  }

  if (formattedRange) {
    return `${titlePart} (${formattedRange})`;
  }
  return titlePart;
}

export function formatSeasonPartSummarySegments(part: SeasonPartItem): string[] {
  const segments: string[] = [];
  const primaryTitle = part.arcName.trim() || part.name.trim();
  if (primaryTitle) {
    segments.push(primaryTitle);
  }

  const formattedRange = formatEpisodeRangeDisplay(part.episodeRange);
  const epsCount =
    typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0
      ? Math.floor(part.episodes)
      : null;

  if (formattedRange && epsCount !== null) {
    segments.push(`${formattedRange} (${epsCount} ${epsCount === 1 ? 'ep' : 'eps'})`);
  } else if (formattedRange) {
    segments.push(formattedRange);
  } else if (epsCount !== null) {
    segments.push(`${epsCount} ${epsCount === 1 ? 'ep' : 'eps'}`);
  }

  const cleanPlatform = part.platform.trim();
  if (cleanPlatform) {
    segments.push(cleanPlatform);
  }

  return segments;
}

export function formatSeasonPartSummaryText(part: SeasonPartItem): string {
  return formatSeasonPartSummarySegments(part).join(' • ');
}

export interface PartLanguageCardMetadata {
  platformText: string | null;
  noteText: string;
  badgeText: string;
  badgeTone: 'complete';
}

export function formatSeasonPartCardNote(part: SeasonPartItem): string {
  return formatSeasonPartPillLabel(part);
}

export function formatSeasonPartBadgeText(part: SeasonPartItem): string {
  const partLabel = part.name.trim() || `Part ${part.partNumber}`;
  const epsCount =
    typeof part.episodes === 'number' && Number.isFinite(part.episodes) && part.episodes > 0
      ? Math.floor(part.episodes)
      : null;
  if (epsCount !== null) {
    return `${epsCount}/${epsCount} eps • ${partLabel}`;
  }
  return partLabel;
}

export function resolvePartLanguageCardMetadata(
  part: SeasonPartItem
): PartLanguageCardMetadata {
  return {
    platformText: part.platform.trim() || null,
    noteText: formatSeasonPartCardNote(part),
    badgeText: formatSeasonPartBadgeText(part),
    badgeTone: 'complete',
  };
}

export function filterLanguageRowsBySeasonPart<T extends { language: string }>(
  rows: T[],
  selectedPart: SeasonPartItem | null
): T[] {
  if (!selectedPart) return rows;
  const partLangKeys = new Set(
    selectedPart.languages
      .map((l) => (normalizeLanguageName(l) || l).trim().toLowerCase())
      .filter(Boolean)
  );
  if (partLangKeys.size === 0) return rows;

  return rows.filter((row) => {
    const key = (normalizeLanguageName(row.language) || row.language).trim().toLowerCase();
    return partLangKeys.has(key);
  });
}

export function createEmptySeasonPartDraft(
  nextPartNumber: number,
  defaultLanguages: string[] = []
): SeasonPartDraft {
  return {
    id: `part-${nextPartNumber}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    partNumber: nextPartNumber,
    name: `Part ${nextPartNumber}`,
    arcName: '',
    episodeRange: '',
    episodes: '',
    platform: '',
    languages: normalizePartLanguages(defaultLanguages),
  };
}

export function toSeasonPartDrafts(rawParts: unknown): SeasonPartDraft[] {
  return normalizeSeasonParts(rawParts).map((part) => ({
    id: part.id,
    partNumber: part.partNumber,
    name: part.name,
    arcName: part.arcName,
    episodeRange: part.episodeRange,
    episodes: part.episodes !== null ? String(part.episodes) : '',
    platform: part.platform,
    languages: [...part.languages],
  }));
}

export function serializeSeasonPartDrafts(drafts: SeasonPartDraft[] | undefined): SeasonPartItem[] {
  if (!Array.isArray(drafts) || drafts.length === 0) return [];
  const serialized: SeasonPartItem[] = [];
  const usedIds = new Set<string>();

  drafts.forEach((draft, idx) => {
    const partNumber = parsePartNumber(draft.partNumber, idx + 1);
    const name = String(draft.name || '').trim();
    const arcName = String(draft.arcName || '').trim();
    const episodeRange = String(draft.episodeRange || '').trim();
    const episodes = parsePartEpisodes(draft.episodes);
    const platform = String(draft.platform || '').trim();
    const languages = normalizePartLanguages(draft.languages);

    const hasMeaningfulContent = Boolean(
      arcName || episodeRange || episodes !== null || platform || languages.length > 0 || name
    );
    if (!hasMeaningfulContent) return;

    let id = String(draft.id || '').trim() || `part-${partNumber}`;
    if (usedIds.has(id)) {
      id = `${id}-${idx + 1}`;
    }
    usedIds.add(id);

    serialized.push({
      id,
      partNumber: serialized.length + 1,
      name: name || `Part ${serialized.length + 1}`,
      arcName,
      episodeRange,
      episodes,
      platform,
      languages,
    });
  });

  return serialized;
}
