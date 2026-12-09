import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dismissAnimeFromContinueWatching,
  isAnimeDismissedFromContinueWatching,
  clearContinueWatchingDismissal,
  buildContinueWatchingList,
  incrementCatalogAnimeProgressLocally,
} from '../src/utils/continueWatching';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

test('Continue Watching individual card dismissal hides item without deleting progress and auto-reappears on progress update', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    'anidub_watchlist_status_v2',
    JSON.stringify({
      '10': 'Watching',
      '20': 'Watching',
    })
  );
  storage.setItem(
    'anime_progress',
    JSON.stringify({
      '10': 3,
      '20': 5,
    })
  );
  storage.setItem(
    'anidub_catalog_progress_updated_at_v1',
    JSON.stringify({
      '10': 1700000000000,
      '20': 1700000000000,
    })
  );

  const catalogPool = [
    {
      id: 10,
      title: 'Solo Leveling',
      cover_image: '',
      episodes_count: 12,
      type: 'TV Series',
    },
    {
      id: 20,
      title: 'Chainsaw Man',
      cover_image: '',
      episodes_count: 12,
      type: 'TV Series',
    },
  ];

  // Initially both appear
  const listBefore = buildContinueWatchingList({
    catalogAnimePool: catalogPool,
    watchlistIds: [10, 20],
    storage,
  });
  assert.equal(listBefore.length, 2);

  // Dismiss anime ID 10
  dismissAnimeFromContinueWatching('catalog', 10, storage);
  assert.equal(
    isAnimeDismissedFromContinueWatching('catalog', 10, 1700000000000, storage),
    true
  );

  // Build list again -> ID 10 is hidden, ID 20 remains
  const listAfterDismiss = buildContinueWatchingList({
    catalogAnimePool: catalogPool,
    watchlistIds: [10, 20],
    storage,
  });
  assert.equal(listAfterDismiss.length, 1);
  assert.equal(listAfterDismiss[0].id, 20);

  // Verify watch progress storage for ID 10 is completely untouched
  const legacyProgress = JSON.parse(storage.getItem('anime_progress') || '{}');
  assert.equal(legacyProgress['10'], 3);

  // Update progress for ID 10 using incrementCatalogAnimeProgressLocally (which clears dismissal automatically)
  incrementCatalogAnimeProgressLocally({
    anime: catalogPool[0],
    storage,
  });

  // ID 10 automatically reappears in Continue Watching!
  const listAfterProgressUpdate = buildContinueWatchingList({
    catalogAnimePool: catalogPool,
    watchlistIds: [10, 20],
    storage,
  });
  assert.equal(listAfterProgressUpdate.length, 2);
  const reappeared = listAfterProgressUpdate.find((i: any) => i.id === 10);
  assert.ok(reappeared);
  assert.equal(reappeared.watchedEpisodes, 4);
});
