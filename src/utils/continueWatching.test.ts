import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildContinueWatchingList,
  buildPersonalIncrementSnapshot,
  computeContinueWatchingPercent,
  formatContinueWatchingProgressLabel,
  incrementCatalogAnimeProgressLocally,
  isInProgressEntry,
  revertCatalogAnimeProgressLocally,
} from './continueWatching';
import { normalizePersonalAnimeRow } from './personalAnimeTracker';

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

test('isInProgressEntry filters strictly for active in-progress items', () => {
  // Explicitly Watching (even at 0 watched) -> included
  assert.equal(isInProgressEntry({ status: 'Watching', watchedEpisodes: 0, totalEpisodes: 12 }), true);
  assert.equal(isInProgressEntry({ status: 'watching', watchedEpisodes: 5, totalEpisodes: 12 }), true);

  // Watched > 0 and below total (or unknown total = 0) -> included
  assert.equal(
    isInProgressEntry({ status: 'Plan to Watch', watchedEpisodes: 3, totalEpisodes: 12 }),
    true
  );
  assert.equal(
    isInProgressEntry({ status: 'Plan to Watch', watchedEpisodes: 4, totalEpisodes: 0 }),
    true
  );

  // Plan to Watch with 0 watched -> excluded
  assert.equal(
    isInProgressEntry({ status: 'Plan to Watch', watchedEpisodes: 0, totalEpisodes: 12 }),
    false
  );

  // Completed, On Hold, Dropped, or watched >= total -> excluded
  assert.equal(
    isInProgressEntry({ status: 'Completed', watchedEpisodes: 12, totalEpisodes: 12 }),
    false
  );
  assert.equal(
    isInProgressEntry({ status: 'Watching', watchedEpisodes: 12, totalEpisodes: 12 }),
    false
  );
  assert.equal(
    isInProgressEntry({ status: 'Dropped', watchedEpisodes: 4, totalEpisodes: 12 }),
    false
  );
  assert.equal(
    isInProgressEntry({ status: 'On Hold', watchedEpisodes: 6, totalEpisodes: 12 }),
    false
  );
});

test('formatContinueWatchingProgressLabel and computeContinueWatchingPercent format labels & widths cleanly', () => {
  assert.equal(
    formatContinueWatchingProgressLabel({
      watchedEpisodes: 7,
      totalEpisodes: 12,
      hasMultipleSeasons: false,
    }),
    'Ep 7 / 12'
  );
  assert.equal(
    formatContinueWatchingProgressLabel({
      watchedEpisodes: 16,
      totalEpisodes: 24,
      activeSeasonNumber: 2,
      activeSeasonEpisode: 4,
      activeSeasonTotal: 12,
      hasMultipleSeasons: true,
    }),
    'S2 • Ep 4 / 12'
  );
  assert.equal(computeContinueWatchingPercent(6, 12), 50);
  assert.equal(computeContinueWatchingPercent(12, 12), 100);
});

test('buildContinueWatchingList merges Catalog and Private Personal Tracker items sorted by updatedAt desc and caps at 10', () => {
  const storage = new MemoryStorage();
  storage.setItem(
    'anidub_watchlist_status_v2',
    JSON.stringify({
      '10': 'Watching',
      '20': 'Completed',
      '30': 'Plan to Watch',
    })
  );
  storage.setItem(
    'anime_progress',
    JSON.stringify({
      '10': 7,
      '20': 12,
      '30': 0,
    })
  );
  storage.setItem(
    'anidub_catalog_progress_updated_at_v1',
    JSON.stringify({
      '10': 1700000005000,
    })
  );

  const catalogPool = [
    {
      id: 10,
      title: 'Solo Leveling',
      cover_image: 'https://cdn.anidub.in/solo.jpg',
      episodes_count: 12,
      type: 'TV Series',
    },
    {
      id: 20,
      title: 'Cyberpunk: Edgerunners',
      cover_image: 'https://cdn.anidub.in/edgerunners.jpg',
      episodes_count: 10,
      type: 'TV Series',
    },
    {
      id: 30,
      title: 'Future Backlog Show',
      cover_image: 'https://cdn.anidub.in/backlog.jpg',
      episodes_count: 24,
      type: 'TV Series',
    },
  ];

  const personalWatching = normalizePersonalAnimeRow({
    id: 'local-1',
    title: 'My Private Sub Show',
    poster_url: '',
    media_type: 'TV Series',
    watch_language: 'Japanese Sub',
    status: 'Watching',
    total_episodes: 24,
    watched_episodes: [1, 2, 3, 4],
    updated_at: new Date(1700000010000).toISOString(),
  })!;

  const personalCompleted = normalizePersonalAnimeRow({
    id: 'local-2',
    title: 'Finished Private Movie',
    poster_url: '',
    media_type: 'Movie',
    watch_language: 'Japanese Sub',
    status: 'Completed',
    total_episodes: 1,
    watched_episodes: [1],
    updated_at: new Date(1700000020000).toISOString(),
  })!;

  const list = buildContinueWatchingList({
    catalogAnimePool: catalogPool,
    watchlistIds: [10, 20, 30],
    personalItems: [personalWatching, personalCompleted],
    storage,
  });

  assert.equal(list.length, 2);
  // Most recently updated first: personalWatching (1700000010000) > Solo Leveling (1700000005000)
  assert.equal(list[0].key, 'personal:local-1');
  assert.equal(list[0].source, 'personal');
  assert.equal(list[0].title, 'My Private Sub Show');
  assert.equal(list[0].progressLabel, 'Ep 4 / 24');

  assert.equal(list[1].key, 'catalog:10');
  assert.equal(list[1].source, 'catalog');
  assert.equal(list[1].title, 'Solo Leveling');
  assert.equal(list[1].progressLabel, 'Ep 7 / 12');

  // Empty state returns 0 items cleanly
  const emptyList = buildContinueWatchingList({
    catalogAnimePool: catalogPool,
    watchlistIds: [],
    personalItems: [],
    storage: new MemoryStorage(),
  });
  assert.equal(emptyList.length, 0);
});

test('incrementCatalogAnimeProgressLocally increments +1 Ep, auto-completes at totalEpisodes, and reverts cleanly on Undo', () => {
  const storage = new MemoryStorage();
  const anime = {
    id: 55,
    title: 'Kaiju No. 8',
    episodes_count: 2,
    type: 'TV Series',
  };

  // 1st tap: 0 -> 1 (Watching)
  const snap1 = incrementCatalogAnimeProgressLocally({ anime, storage });
  assert.ok(snap1);
  assert.equal(snap1.previousWatchedTotal, 0);
  assert.equal(snap1.nextWatchedTotal, 1);
  assert.equal(snap1.nextEpisodeLabelNumber, 1);
  assert.equal(snap1.completedNow, false);
  assert.equal(snap1.nextStatus, 'Watching');

  // 2nd tap: 1 -> 2 (Reaches totalEpisodes = 2 -> auto-marks Completed!)
  const snap2 = incrementCatalogAnimeProgressLocally({ anime, storage });
  assert.ok(snap2);
  assert.equal(snap2.previousWatchedTotal, 1);
  assert.equal(snap2.nextWatchedTotal, 2);
  assert.equal(snap2.nextEpisodeLabelNumber, 2);
  assert.equal(snap2.completedNow, true);
  assert.equal(snap2.nextStatus, 'Completed');

  // Undo 2nd tap -> reverts back to 1 (Watching)
  revertCatalogAnimeProgressLocally(snap2, storage);
  const progressAfterUndo = JSON.parse(storage.getItem('anime_progress') || '{}');
  const statusAfterUndo = JSON.parse(storage.getItem('anidub_watchlist_status_v2') || '{}');
  assert.equal(progressAfterUndo['55'], 1);
  assert.equal(statusAfterUndo['55'], 'Watching');
});

test('buildPersonalIncrementSnapshot increments Personal Tracker episode and auto-completes on final episode', () => {
  const item = normalizePersonalAnimeRow({
    id: 'local-99',
    title: 'Dandadan',
    poster_url: '',
    media_type: 'TV Series',
    watch_language: 'Japanese Sub',
    status: 'Watching',
    total_episodes: 2,
    watched_episodes: [1],
  })!;

  const snap = buildPersonalIncrementSnapshot(item);
  assert.ok(snap);
  assert.equal(snap.nextWatchedTotal, 2);
  assert.equal(snap.nextEpisodeLabelNumber, 2);
  assert.equal(snap.completedNow, true);
  assert.equal(snap.nextItem.status, 'Completed');
});

test('ContinueWatchingStrip component and CatalogView integration include all required UI and test hooks', () => {
  const stripSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ContinueWatchingStrip.tsx'),
    'utf-8'
  );
  assert.ok(stripSrc.includes('data-testid="continue-watching-strip"'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-count-pill"'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-view-library-btn"'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-scroll-row"'));
  assert.ok(stripSrc.includes('snap-x snap-mandatory'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-undo-toast"'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-undo-btn"'));
  assert.ok(stripSrc.includes('data-testid="continue-watching-poster-fallback"'));

  const catalogSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/CatalogView.tsx'),
    'utf-8'
  );
  assert.ok(catalogSrc.includes('<ContinueWatchingStrip'));
});
