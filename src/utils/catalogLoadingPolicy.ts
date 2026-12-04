/**
 * Pure policy helpers determining when the lightweight full catalog index
 * (`/api/anime/index`) or initial Explore catalog batch should be fetched.
 *
 * Ensures visiting Explore, Schedule, Hub (chat), Library/Watchlist, or Profile
 * NEVER eagerly downloads `/api/anime/index` on mount.
 */

export interface CatalogIndexPolicyInput {
  activeTab: string;
  feedView?: string;
  isRouletteOpen?: boolean;
  isCollectionOpen?: boolean;
  isCompareOpen?: boolean;
  isOttHubOpen?: boolean;
}

const FULL_INDEX_TABS = new Set([
  'recommendations',
  'foryou',
  'tierlist',
  'dubhub',
  'language',
]);

/**
 * Returns true ONLY when the user has opened a view or modal that genuinely
 * needs the lightweight full catalog index (`/api/anime/index`).
 */
export function shouldLoadFullCatalogIndex(input: CatalogIndexPolicyInput): boolean {
  const tab = (input.activeTab || '').toLowerCase();
  const feed = (input.feedView || '').toLowerCase();

  if (FULL_INDEX_TABS.has(tab)) return true;
  if ((tab === 'explore' || tab === 'catalog') && feed === 'foryou') return true;
  if (input.isRouletteOpen || input.isCollectionOpen || input.isCompareOpen || input.isOttHubOpen) {
    return true;
  }
  return false;
}
