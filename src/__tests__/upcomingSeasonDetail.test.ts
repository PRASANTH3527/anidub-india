import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDubProgressBreakdown,
  formatSeasonDubEpisodeBadge,
  formatUpcomingSeasonHelperText,
  isUpcomingSeasonEntry,
  normalizeDubSeasonBreakdowns,
  stripUpcomingSeasonMarker,
} from '../utils/dubProgress';
import { resolveWatchProgressSeasonState } from '../utils/animeDetailIntelligence';

test('stripUpcomingSeasonMarker strips redundant upcoming markers while preserving base season label', () => {
  assert.equal(stripUpcomingSeasonMarker('Season 3 (Upcoming)', 3), 'Season 3');
  assert.equal(stripUpcomingSeasonMarker('Season 2 (upcoming)', 2), 'Season 2');
  assert.equal(stripUpcomingSeasonMarker('Mashle Season 3 [Upcoming]', 3), 'Mashle Season 3');
  assert.equal(stripUpcomingSeasonMarker('Season 2 - Upcoming', 2), 'Season 2');
  assert.equal(stripUpcomingSeasonMarker('(Upcoming)', 2), 'Season 2');
});

test('isUpcomingSeasonEntry detects upcoming seasons via status, name, or parent Upcoming status without false positives on released seasons', () => {
  assert.equal(
    isUpcomingSeasonEntry({
      entry: { name: 'Season 3', status: 'Upcoming', episodes: 0 },
      parentAnime: { status: 'Completed' },
    }),
    true
  );

  assert.equal(
    isUpcomingSeasonEntry({
      entry: { name: 'Season 2 (Upcoming)', episodes: 0 },
      parentAnime: { status: 'Completed' },
    }),
    true
  );

  assert.equal(
    isUpcomingSeasonEntry({
      entry: { name: 'Season 1', status: 'Completed', episodes: 13 },
      parentAnime: { status: 'Upcoming' },
    }),
    false
  );

  assert.equal(
    isUpcomingSeasonEntry({
      entry: { name: 'Season 1', episodes: 12 },
      parentAnime: { status: 'Upcoming' },
      totalSeasonsCount: 2,
      hasReleasedSiblings: true,
      totalEpisodes: 12,
    }),
    false
  );

  assert.equal(
    isUpcomingSeasonEntry({
      entry: null,
      parentAnime: { status: 'Upcoming', airing_status: 'Upcoming', episodes_count: 0 },
      totalSeasonsCount: 1,
      hasReleasedSiblings: false,
      totalEpisodes: null,
    }),
    true
  );
});

test('Mashle-style multi-season anime strips (Upcoming) from S3 pill, keeps S1/S2 Complete, and marks S3 language cards amber Upcoming • Dub TBA', () => {
  const mashle = {
    id: 'mashle-test',
    title: 'Mashle: Magic and Muscles',
    type: 'TV Series',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 25,
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll',
    mixed_entries: [
      { type: 'TV Season', name: 'Season 1', episodes: 13, status: 'Completed', year: 2023 },
      { type: 'TV Season', name: 'Season 2', episodes: 12, status: 'Completed', year: 2024 },
      { type: 'TV Season', name: 'Season 3 (Upcoming)', episodes: 0, status: 'Upcoming', year: 2027 },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 13,
        total_episodes: 13,
        availability_status: 'complete',
      },
      {
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 13,
        total_episodes: 13,
        availability_status: 'complete',
      },
      {
        season_number: 2,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
      {
        season_number: 2,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
    ],
  };

  const seasons = normalizeDubSeasonBreakdowns(mashle);
  assert.equal(seasons.length, 3);

  // S1 and S2 remain normal completed seasons
  assert.equal(seasons[0].isUpcoming, false);
  assert.equal(seasons[0].totalEpisodes, 13);
  assert.equal(seasons[1].isUpcoming, false);
  assert.equal(seasons[1].totalEpisodes, 12);
  const s2Hindi = seasons[1].languages.find((l) => l.language === 'Hindi');
  assert.ok(s2Hindi);
  assert.deepEqual(formatSeasonDubEpisodeBadge(s2Hindi), {
    text: '12/12 eps · Complete',
    tone: 'complete',
  });

  // S3 is detected as Upcoming, stripped of redundant "(Upcoming)", retains 2027, and has null totalEpisodes (renders TBA, not "Count not verified")
  const s3 = seasons[2];
  assert.equal(s3.isUpcoming, true);
  assert.equal(s3.title, 'Season 3');
  assert.equal(s3.displayTitle, 'Season 3');
  assert.equal(s3.releaseYear, 2027);
  assert.equal(s3.totalEpisodes, null);

  // S3 language cards NEVER return green "Available"; they return amber "Upcoming • Dub TBA"
  for (const langName of ['Hindi', 'Tamil', 'Telugu']) {
    const row = s3.languages.find((l) => l.language === langName);
    assert.ok(row, `Expected ${langName} row in S3`);
    const badge = formatSeasonDubEpisodeBadge({
      dubbedEpisodes: row.dubbedEpisodes,
      totalEpisodes: row.totalEpisodes,
      isComplete: row.isComplete,
      availabilityStatus: row.availabilityStatus,
      liveScheduleStatus: row.liveScheduleStatus,
      seasonIsUpcoming: s3.isUpcoming,
    });
    assert.deepEqual(badge, {
      text: 'Upcoming • Dub TBA',
      tone: 'upcoming',
    });
  }

  assert.equal(formatUpcomingSeasonHelperText(s3), 'Announced • Expected 2027');
});

test('Marriagetoxin-style upcoming season with releaseDate or no metadata formats subtle helper text cleanly and avoids overall unverified fallback on upcoming-only titles', () => {
  const upcomingWithDate = {
    id: 'marriagetoxin-test',
    title: 'Marriagetoxin',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 0,
    languages: 'Hindi, Tamil',
    mixed_entries: [
      {
        type: 'TV Season',
        name: 'Season 1 (Upcoming)',
        episodes: 0,
        releaseDate: '2027-04-05',
      },
    ],
  };

  const breakdown = buildDubProgressBreakdown(upcomingWithDate);
  assert.equal(breakdown.overallBadgeText, 'Upcoming • Episodes TBA');

  const normalized = normalizeDubSeasonBreakdowns(upcomingWithDate);
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].isUpcoming, true);
  assert.equal(normalized[0].title, 'Season 1');
  assert.equal(
    formatUpcomingSeasonHelperText(normalized[0]),
    'Announced • Release date: Apr 5, 2027'
  );
  assert.equal(
    formatUpcomingSeasonHelperText({ releaseDate: null, releaseYear: null }),
    'Announced • Release date TBA'
  );
});

test('resolveWatchProgressSeasonState blocks parent episodesCount fallback and disables episode logging for 0-episode upcoming seasons', () => {
  const s1State = resolveWatchProgressSeasonState({
    currentSeasonObj: { totalEpisodes: 13, isUpcoming: false, releaseDate: null, releaseYear: 2023 },
    seasonCount: 3,
    animeEpisodesCount: 25,
  });
  assert.deepEqual(s1State, {
    maxEpisodes: 13,
    isUpcoming: false,
    isDisabledUpcoming: false,
    releaseHelperText: null,
  });

  // Mashle S3 has totalEpisodes: null (from episodes: 0) while parent anime.episodesCount is 25
  const s3State = resolveWatchProgressSeasonState({
    currentSeasonObj: { totalEpisodes: null, isUpcoming: true, releaseDate: null, releaseYear: 2027 },
    seasonCount: 3,
    animeEpisodesCount: 25,
  });
  assert.deepEqual(s3State, {
    maxEpisodes: null,
    isUpcoming: true,
    isDisabledUpcoming: true,
    releaseHelperText: 'Announced • Expected 2027',
  });

  // Single-entry Upcoming anime with 0 episodes
  const singleUpcomingState = resolveWatchProgressSeasonState({
    currentSeasonObj: { totalEpisodes: null, isUpcoming: true, releaseDate: null, releaseYear: null },
    seasonCount: 1,
    animeEpisodesCount: 0,
  });
  assert.deepEqual(singleUpcomingState, {
    maxEpisodes: null,
    isUpcoming: true,
    isDisabledUpcoming: true,
    releaseHelperText: 'Announced • Release date TBA',
  });
});
