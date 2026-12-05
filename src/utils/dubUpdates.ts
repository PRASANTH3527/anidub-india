import type { DubUpdateRecord } from '../services/cloudflareApi';

/**
 * Deduplicates recent dub update rows by anime identity (preserving the newest
 * update per anime) so repeated consecutive or recent edits for the same title
 * never clutter the Recent Dub Updates feed.
 */
export function deduplicateDubUpdates<
  T extends Pick<DubUpdateRecord, 'anime_id' | 'anime_title'>,
>(rows: T[], limit?: number): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const seen = new Set<string>();
  const unique: T[] = [];

  for (const row of rows) {
    if (!row) continue;
    const rawId =
      row.anime_id !== null && row.anime_id !== undefined
        ? String(row.anime_id).trim()
        : '';
    const rawTitle =
      typeof row.anime_title === 'string'
        ? row.anime_title.trim().toLowerCase().replace(/\s+/g, ' ')
        : '';

    const key = rawId ? `id:${rawId}` : rawTitle ? `title:${rawTitle}` : '';
    if (key) {
      if (seen.has(key)) continue;
      seen.add(key);
    }

    unique.push(row);
    if (typeof limit === 'number' && limit > 0 && unique.length >= limit) {
      break;
    }
  }

  return unique;
}
