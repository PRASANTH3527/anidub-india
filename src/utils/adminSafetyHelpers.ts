import type { AdminActiveTab } from '../components/admin/types';

export const UNIFIED_ADMIN_TAB_LABELS: Readonly<Partial<Record<AdminActiveTab, string>>> = {
  overview: 'Overview',
  catalog: 'Anime Catalog',
  moderation: 'Pending Reviews',
  franchises: 'Franchise Builder',
  starter_collections: 'Starter Collections',
  data_health: 'Data Health',
  imdb_checker: 'IMDb & Diagnostics',
  analytics: 'Edge Analytics',
  personal_insights: 'Top Personal Anime',
  community_catalog: 'Community Catalog',
  backup: 'Bulk CSV & Backup',
  settings: 'Telegram & Settings',
};

export function getUnifiedAdminTabLabel(tabId: AdminActiveTab, fallback?: string): string {
  return UNIFIED_ADMIN_TAB_LABELS[tabId] || fallback || String(tabId);
}

/**
 * Detects untouched masked credential placeholders (e.g., "✓ CONFIGURED",
 * "••••••", "1234***789 (Saved)") so they are never sent back to overwrite
 * live Telegram secrets.
 */
export function isMaskedSecretPlaceholder(
  value: string | null | undefined,
  knownMasked?: string | null
): boolean {
  const clean = String(value ?? '').trim();
  if (!clean) return false;
  if (knownMasked && clean === knownMasked.trim()) return true;
  if (knownMasked && clean === `${knownMasked.trim()} (Saved)`) return true;
  if (/[•●*]{3,}/.test(clean)) return true;
  if (clean.includes('✓')) return true;
  if (/^\(?configured\)?$/i.test(clean)) return true;
  if (/^✓?\s*configured$/i.test(clean)) return true;
  if (/\(saved\)$/i.test(clean)) return true;
  return false;
}

export interface TelegramCredentialGuardInput {
  token: string;
  chatId: string;
  status: {
    botTokenSet?: boolean;
    chatIdSet?: boolean;
    maskedToken?: string;
    chatIdMasked?: string;
  };
}

export interface TelegramCredentialGuardResult {
  canSubmit: boolean;
  token?: string;
  chatId?: string;
  skippedMaskedFields: Array<'token' | 'chatId'>;
  reason?: string;
}

/**
 * Builds a safe Telegram update payload that only includes fields containing
 * real user-entered values. Untouched blank or masked placeholders never
 * overwrite existing live server secrets.
 */
export function buildSafeTelegramCredentialsPayload(
  input: TelegramCredentialGuardInput
): TelegramCredentialGuardResult {
  const rawToken = String(input.token ?? '').trim();
  const rawChatId = String(input.chatId ?? '').trim();
  const skippedMaskedFields: Array<'token' | 'chatId'> = [];

  let nextToken: string | undefined;
  if (rawToken) {
    if (isMaskedSecretPlaceholder(rawToken, input.status.maskedToken)) {
      skippedMaskedFields.push('token');
    } else {
      nextToken = rawToken;
    }
  }

  let nextChatId: string | undefined;
  if (rawChatId) {
    if (isMaskedSecretPlaceholder(rawChatId, input.status.chatIdMasked)) {
      skippedMaskedFields.push('chatId');
    } else {
      nextChatId = rawChatId;
    }
  }

  if (!nextToken && !nextChatId) {
    const hasExisting = Boolean(input.status.botTokenSet || input.status.chatIdSet);
    return {
      canSubmit: false,
      skippedMaskedFields,
      reason:
        skippedMaskedFields.length > 0
          ? 'Masked placeholder values are protected and were not saved. Enter a new Bot Token or Chat ID to update live secrets.'
          : hasExisting
            ? 'Existing credentials are preserved. Enter a new Bot Token or Chat ID to replace them.'
            : 'Enter your Telegram Bot Token and/or Chat ID before saving.',
    };
  }

  return {
    canSubmit: true,
    ...(nextToken !== undefined ? { token: nextToken } : {}),
    ...(nextChatId !== undefined ? { chatId: nextChatId } : {}),
    skippedMaskedFields,
  };
}

export interface RapidFixIssueSource {
  animeId: number | string;
  title?: string;
  slug?: string | null;
  category: string;
  label?: string;
  detail?: string;
  severity?: 'critical' | 'warning';
  cover_image?: string | null;
  rawRow?: Record<string, any> | null;
}

export interface RapidFixQueueItem {
  animeId: number;
  title: string;
  slug: string | null;
  cover_image: string;
  banner_image: string;
  platform: string;
  watch_url: string;
  categories: string[];
  labels: string[];
  details: string[];
  severity: 'critical' | 'warning';
  needsPlatformLink: boolean;
  needsCoverImage: boolean;
  needsBannerImage: boolean;
  rawRow: Record<string, any>;
}

const DEFAULT_RAPID_FIX_PRIORITY = new Set([
  'missing_platform_links',
  'non_imgbb_images',
  'missing_artwork',
]);

/**
 * Groups already-loaded Data Health issues by anime ID into an ordered
 * Rapid-Fix Queue without issuing any extra D1 reads.
 */
export function buildRapidFixQueueItems(
  issues: ReadonlyArray<RapidFixIssueSource>,
  catalogById: Map<string, Record<string, any>>,
  activeFilter: string = 'all'
): RapidFixQueueItem[] {
  const grouped = new Map<number, RapidFixQueueItem>();
  const filterToCategory = activeFilter && activeFilter !== 'all' ? activeFilter : null;

  for (const issue of issues) {
    const animeId = Number(issue.animeId);
    if (!Number.isInteger(animeId) || animeId <= 0) continue;

    if (filterToCategory) {
      if (issue.category !== filterToCategory) continue;
    } else if (!DEFAULT_RAPID_FIX_PRIORITY.has(issue.category)) {
      continue;
    }

    const baseRow = catalogById.get(String(animeId)) || {};
    const rawRow = { ...baseRow, ...(issue.rawRow || {}) };
    const existing = grouped.get(animeId);
    const label = String(issue.label || issue.category).trim();
    const detail = String(issue.detail || '').trim();
    const detailLower = detail.toLowerCase();

    const isPlatformIssue = issue.category === 'missing_platform_links';
    const isImageIssue =
      issue.category === 'non_imgbb_images' || issue.category === 'missing_artwork';
    const mentionsBanner = detailLower.includes('banner');
    const mentionsPosterOrCover =
      detailLower.includes('poster') || detailLower.includes('cover') || !mentionsBanner;

    if (existing) {
      if (!existing.categories.includes(issue.category)) {
        existing.categories.push(issue.category);
      }
      if (label && !existing.labels.includes(label)) {
        existing.labels.push(label);
      }
      if (detail && !existing.details.includes(detail)) {
        existing.details.push(detail);
      }
      if (issue.severity === 'critical') existing.severity = 'critical';
      if (isPlatformIssue) existing.needsPlatformLink = true;
      if (isImageIssue && mentionsPosterOrCover) existing.needsCoverImage = true;
      if (isImageIssue && mentionsBanner) existing.needsBannerImage = true;
      continue;
    }

    grouped.set(animeId, {
      animeId,
      title: String(issue.title || rawRow.title || `Anime #${animeId}`),
      slug: (issue.slug || rawRow.slug || null) as string | null,
      cover_image: String(issue.cover_image || rawRow.cover_image || rawRow.posterUrl || ''),
      banner_image: String(rawRow.banner_image || rawRow.banner || ''),
      platform: String(rawRow.platform || ''),
      watch_url: String(rawRow.watch_url || rawRow.streamUrl || rawRow.official_source_url || ''),
      categories: [issue.category],
      labels: label ? [label] : [],
      details: detail ? [detail] : [],
      severity: issue.severity === 'critical' ? 'critical' : 'warning',
      needsPlatformLink: isPlatformIssue,
      needsCoverImage: isImageIssue && mentionsPosterOrCover,
      needsBannerImage: isImageIssue && mentionsBanner,
      rawRow,
    });
  }

  return Array.from(grouped.values()).sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    if (a.needsPlatformLink !== b.needsPlatformLink) return a.needsPlatformLink ? -1 : 1;
    return a.animeId - b.animeId;
  });
}

export const RAPID_FIX_PLATFORM_PRESETS = [
  'Crunchyroll',
  'Netflix',
  'YouTube (Muse India)',
  'YouTube (Ani-One India)',
  'Amazon MX Player',
  'Disney+ Hotstar',
  'JioCinema',
] as const;

/**
 * Computes a concise CSV dry-run preview summary object suitable for a
 * confirmation dialog before committing rows.
 */
export function buildCsvImportPreviewSummary(report: {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  rows: ReadonlyArray<{ title?: string; status: string }>;
}): {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  sampleValidTitles: string[];
} {
  const sampleValidTitles = report.rows
    .filter((r) => r.status === 'valid' && r.title && r.title.trim())
    .slice(0, 5)
    .map((r) => String(r.title).trim());
  return {
    totalRows: Math.max(0, Number(report.totalRows) || 0),
    validCount: Math.max(0, Number(report.validCount) || 0),
    duplicateCount: Math.max(0, Number(report.duplicateCount) || 0),
    invalidCount: Math.max(0, Number(report.invalidCount) || 0),
    sampleValidTitles,
  };
}
