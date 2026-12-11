import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computePersonalAnimeProgress,
  markPersonalSeasonWatched,
  resetPersonalSeasonProgress,
  togglePersonalEpisodeWatched,
  type PersonalAnimeItem,
} from '../utils/personalAnimeTracker';

function makeBaseItem(overrides: Partial<PersonalAnimeItem> = {}): PersonalAnimeItem {
  return {
    id: 'local-1',
    external_mal_id: null,
    title: 'Bocchi the Rock!',
    poster_url: '',
    media_type: 'TV Series',
    watch_language: 'Japanese Sub',
    status: 'Plan to Watch',
    total_episodes: 12,
    watched_episodes: [],
    watched_episodes_json: '[]',
    seasons: [],
    seasons_json: '[]',
    personal_rating: null,
    personal_notes: '',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('Personal Anime Tracker Per-Episode Toggling', () => {
  it('toggles ONLY the tapped episode (e.g., 4, 7, 12) without touching Episode 1', () => {
    let item = makeBaseItem();

    item = togglePersonalEpisodeWatched(item, 4, 1);
    assert.deepEqual(item.watched_episodes, [4]);
    assert.equal(item.status, 'Watching');

    let summary = computePersonalAnimeProgress(item, 1);
    assert.equal(summary.activeSeasonWatchedCount, 1);
    assert.equal(summary.nextUnwatchedEpisode, 1);

    item = togglePersonalEpisodeWatched(item, 7, 1);
    item = togglePersonalEpisodeWatched(item, 12, 1);
    assert.deepEqual(item.watched_episodes, [4, 7, 12]);

    // Unchecking Episode 7 preserves 4 and 12 and never touches 1
    item = togglePersonalEpisodeWatched(item, 7, 1);
    assert.deepEqual(item.watched_episodes, [4, 12]);

    // Checking Episode 1 advances nextUnwatchedEpisode to 2
    item = togglePersonalEpisodeWatched(item, 1, 1);
    summary = computePersonalAnimeProgress(item, 1);
    assert.deepEqual(item.watched_episodes, [1, 4, 12]);
    assert.equal(summary.nextUnwatchedEpisode, 2);
  });

  it('auto-transitions to Completed when all episodes are checked and back to Watching when one is unchecked', () => {
    let item = makeBaseItem({ total_episodes: 3, status: 'Watching' });
    item = togglePersonalEpisodeWatched(item, 1, 1);
    item = togglePersonalEpisodeWatched(item, 2, 1);
    assert.equal(item.status, 'Watching');

    item = togglePersonalEpisodeWatched(item, 3, 1);
    assert.deepEqual(item.watched_episodes, [1, 2, 3]);
    assert.equal(item.status, 'Completed');

    // Uncheck episode 2 -> returns to Watching
    item = togglePersonalEpisodeWatched(item, 2, 1);
    assert.deepEqual(item.watched_episodes, [1, 3]);
    assert.equal(item.status, 'Watching');
    assert.equal(computePersonalAnimeProgress(item, 1).nextUnwatchedEpisode, 2);
  });

  it('toggles, completes, and resets episodes independently per season in multi-season entries', () => {
    let item = makeBaseItem({
      total_episodes: 24,
      seasons: [
        { seasonNumber: 1, title: 'Season 1', totalEpisodes: 12, watchedEpisodes: [] },
        { seasonNumber: 2, title: 'Season 2', totalEpisodes: 12, watchedEpisodes: [] },
      ],
    });

    // Toggle Ep 5 in Season 2 -> Season 1 remains untouched
    item = togglePersonalEpisodeWatched(item, 5, 2);
    assert.deepEqual(item.seasons[0].watchedEpisodes, []);
    assert.deepEqual(item.seasons[1].watchedEpisodes, [5]);

    // Toggle Ep 11 in Season 1 -> Season 2 remains untouched
    item = togglePersonalEpisodeWatched(item, 11, 1);
    assert.deepEqual(item.seasons[0].watchedEpisodes, [11]);
    assert.deepEqual(item.seasons[1].watchedEpisodes, [5]);

    // Mark Season 1 fully watched -> Season 2 still has only [5]
    item = markPersonalSeasonWatched(item, 1);
    assert.equal(item.seasons[0].watchedEpisodes.length, 12);
    assert.deepEqual(item.seasons[1].watchedEpisodes, [5]);
    assert.equal(item.status, 'Watching');

    // Reset ONLY Season 2 -> Season 1 remains fully watched
    item = resetPersonalSeasonProgress(item, 2);
    assert.equal(item.seasons[0].watchedEpisodes.length, 12);
    assert.deepEqual(item.seasons[1].watchedEpisodes, []);
  });
});
