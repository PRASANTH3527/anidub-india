import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeReleasedEpisodesFromSeasonParts,
  formatSeasonPartPillLabel,
  formatSeasonPartSummaryText,
  isUpcomingSeasonPart,
  isWatchProgressPartDisabled,
  normalizeSeasonParts,
  resolvePartLanguageCardMetadata,
  serializeSeasonPartDrafts,
  toSeasonPartDrafts,
} from '../utils/seasonParts';
import {
  computeTotalReleasedEpisodesFromMixedEntries,
  parseEditableMixedEntries,
  serializeEditableMixedEntries,
} from '../utils/mixedEntriesEditor';
import { buildAutoSyncDubMatrixRows } from '../utils/adminOpsPro';
import {
  buildDubProgressBreakdown,
  formatSeasonDubEpisodeBadge,
  normalizeDubSeasonBreakdowns,
} from '../utils/dubProgress';
import { resolveWatchProgressSeasonState } from '../utils/animeDetailIntelligence';

test('normalizeSeasonParts, toSeasonPartDrafts, and serializeSeasonPartDrafts preserve per-part status, year, and 0-episode Upcoming TBA state', () => {
  const drafts = toSeasonPartDrafts([
    {
      id: 'p1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'Divine Visionary Exam',
      episodeRange: '1-13',
      episodes: 13,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil'],
      status: 'Completed',
      year: 2026,
    },
    {
      id: 'p2',
      partNumber: 2,
      name: 'Part 2 (Upcoming)',
      arcName: 'Eclipse Arc',
      episodeRange: '',
      episodes: 0,
      platform: '',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Upcoming',
      year: 2027,
    },
  ]);

  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].status, 'Completed');
  assert.equal(drafts[0].year, '2026');
  assert.equal(drafts[0].episodes, '13');

  assert.equal(drafts[1].status, 'Upcoming');
  assert.equal(drafts[1].year, '2027');
  assert.equal(drafts[1].episodes, '0');
  assert.deepEqual(drafts[1].languages, ['Hindi', 'Tamil', 'Telugu']);

  // Also allow empty episodes string on an Upcoming draft to serialize cleanly as 0
  drafts[1].episodes = '';
  const serialized = serializeSeasonPartDrafts(drafts);
  assert.equal(serialized.length, 2);
  assert.equal(serialized[0].status, 'Completed');
  assert.equal(serialized[0].year, 2026);
  assert.equal(serialized[0].episodes, 13);

  assert.equal(serialized[1].status, 'Upcoming');
  assert.equal(serialized[1].year, 2027);
  assert.equal(serialized[1].episodes, 0);
  assert.deepEqual(serialized[1].languages, ['Hindi', 'Tamil', 'Telugu']);

  const reNormalized = normalizeSeasonParts(serialized);
  assert.equal(isUpcomingSeasonPart(reNormalized[0]), false);
  assert.equal(isUpcomingSeasonPart(reNormalized[1]), true);
  assert.equal(computeReleasedEpisodesFromSeasonParts(reNormalized), 13);
});

test('Mixed entries with Upcoming nested part preserve parent Completed status and exclude Upcoming part episodes from auto-sync totals', () => {
  const mixedDrafts = parseEditableMixedEntries(
    {
      status: 'Completed',
      mixed_entries: [
        {
          id: 's1',
          type: 'TV Season',
          seasonNumber: '1',
          episodes: 13,
          status: 'Completed',
          languages: ['Hindi', 'Tamil'],
        },
        {
          id: 's2',
          type: 'TV Season',
          seasonNumber: '2',
          episodes: 12,
          status: 'Completed',
          languages: ['Hindi', 'Tamil'],
        },
        {
          id: 's3',
          type: 'TV Season',
          seasonNumber: '3',
          episodes: 13,
          status: 'Completed',
          languages: ['Hindi', 'Tamil'],
          parts: [
            {
              id: 's3-p1',
              partNumber: 1,
              name: 'Part 1',
              arcName: 'First Cour',
              episodeRange: '1-13',
              episodes: 13,
              platform: 'Crunchyroll',
              languages: ['Hindi', 'Tamil'],
              status: 'Completed',
              year: 2026,
            },
            {
              id: 's3-p2',
              partNumber: 2,
              name: 'Part 2',
              arcName: 'Second Cour',
              episodes: 0,
              platform: '',
              languages: ['Hindi', 'Tamil', 'Telugu'],
              status: 'Upcoming',
              year: 2027,
            },
          ],
        },
      ],
    },
    'Completed'
  );

  const serialized = serializeEditableMixedEntries(mixedDrafts, ['Hindi']);
  assert.equal(serialized[2].status, 'Completed');
  const s3Parts = normalizeSeasonParts(serialized[2].parts);
  assert.equal(s3Parts.length, 2);
  assert.equal(s3Parts[0].status, 'Completed');
  assert.equal(s3Parts[1].status, 'Upcoming');
  assert.equal(s3Parts[1].episodes, 0);
  assert.equal(s3Parts[1].year, 2027);

  // Total released episodes sums 13 (S1) + 12 (S2) + 13 (S3) = 38, never adding upcoming Part 2
  assert.equal(computeTotalReleasedEpisodesFromMixedEntries(serialized), 38);

  // Auto-sync dub matrix uses S3 released 13 eps (Part 1), NOT Upcoming Part 2
  const matrixRows = buildAutoSyncDubMatrixRows({
    id: 999888,
    status: 'Completed',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil',
    mixed_entries: serialized,
  });
  const s3MatrixRows = matrixRows.filter((r) => r.season_number === 3);
  assert.equal(s3MatrixRows.length, 2);
  assert.equal(s3MatrixRows[0].availability_status, 'complete');
  assert.equal(s3MatrixRows[0].total_episodes, 13);
});

test('resolvePartLanguageCardMetadata returns amber Upcoming • TBA / OTT TBA for Upcoming parts and Complete for released parts', () => {
  const [part1, part2] = normalizeSeasonParts([
    {
      id: 'p1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'Exam Arc',
      episodeRange: '1-13',
      episodes: 13,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil'],
      status: 'Completed',
      year: 2026,
    },
    {
      id: 'p2',
      partNumber: 2,
      name: 'Part 2 (Upcoming)',
      arcName: 'Final Arc',
      episodes: 0,
      platform: '',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Upcoming',
      year: 2027,
    },
  ]);

  assert.equal(formatSeasonPartPillLabel(part1), 'Part 1: Exam Arc (Ep 1-13)');
  assert.equal(formatSeasonPartPillLabel(part2), 'Part 2: Final Arc');
  assert.ok(formatSeasonPartSummaryText(part2).includes('2027'));
  assert.ok(formatSeasonPartSummaryText(part2).includes('Upcoming • Episodes TBA'));
  assert.ok(formatSeasonPartSummaryText(part2).includes('OTT TBA'));

  const p1Meta = resolvePartLanguageCardMetadata(part1);
  assert.equal(p1Meta.badgeTone, 'complete');
  assert.equal(p1Meta.badgeText, '13/13 eps • Part 1');
  assert.equal(p1Meta.platformText, 'Crunchyroll');

  const p2Meta = resolvePartLanguageCardMetadata(part2);
  assert.equal(p2Meta.badgeTone, 'upcoming');
  assert.equal(p2Meta.badgeText, 'Upcoming • TBA');
  assert.equal(p2Meta.platformText, 'OTT TBA');
  assert.ok(p2Meta.noteText.includes('Expected 2027'));
});

test('resolveWatchProgressSeasonState excludes 0-episode Upcoming parts when selected while preserving released Part 1 logging', () => {
  const parts = normalizeSeasonParts([
    {
      id: 'p1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'Cour 1',
      episodes: 13,
      platform: 'Crunchyroll',
      languages: ['Hindi'],
      status: 'Completed',
      year: 2026,
    },
    {
      id: 'p2',
      partNumber: 2,
      name: 'Part 2',
      arcName: 'Cour 2',
      episodes: 0,
      platform: '',
      languages: ['Hindi', 'Tamil'],
      status: 'Upcoming',
      year: 2027,
    },
  ]);

  assert.equal(isWatchProgressPartDisabled(parts[0]), false);
  assert.equal(isWatchProgressPartDisabled(parts[1]), true);

  const seasonObj = {
    totalEpisodes: 13,
    isUpcoming: false,
    releaseDate: null,
    releaseYear: 2026,
    parts,
  };

  // All Parts caps cleanly to released 13 eps (Part 2 excluded)
  const allState = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonObj,
    seasonCount: 3,
    animeEpisodesCount: 38,
    selectedPartId: 'all',
  });
  assert.equal(allState.maxEpisodes, 13);
  assert.equal(allState.isDisabledUpcoming, false);

  // Selecting Part 1 allows logging 13 eps
  const part1State = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonObj,
    seasonCount: 3,
    animeEpisodesCount: 38,
    selectedPartId: 'p1',
  });
  assert.equal(part1State.maxEpisodes, 13);
  assert.equal(part1State.isDisabledUpcoming, false);

  // Selecting 0-episode Upcoming Part 2 disables episode logging
  const part2State = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonObj,
    seasonCount: 3,
    animeEpisodesCount: 38,
    selectedPartId: 'p2',
  });
  assert.equal(part2State.maxEpisodes, null);
  assert.equal(part2State.isUpcoming, true);
  assert.equal(part2State.isDisabledUpcoming, true);
  assert.equal(part2State.releaseHelperText, 'Announced • Expected 2027');
});

test('Separate split-cour TV Season cards sharing seasonNumber keep distinct entryKeys, titles, and never attach Part 1 dub_matrix rows to Upcoming Part 2', () => {
  const splitCourAnime = {
    id: 999889,
    title: 'Split Cour Test Series',
    type: 'TV Series',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 38,
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
    mixed_entries: [
      {
        id: 'entry-s1',
        type: 'TV Season',
        seasonNumber: '1',
        episodes: 13,
        status: 'Completed',
        year: 2023,
        languages: ['Hindi', 'Tamil'],
      },
      {
        id: 'entry-s2',
        type: 'TV Season',
        seasonNumber: '2',
        episodes: 12,
        status: 'Completed',
        year: 2024,
        languages: ['Hindi', 'Tamil'],
      },
      {
        id: 'entry-s3-p1',
        type: 'TV Season',
        seasonNumber: '3',
        displayTitle: 'Season 3 Part 1',
        episodes: 13,
        status: 'Completed',
        year: 2026,
        languages: ['Hindi', 'Tamil'],
      },
      {
        id: 'entry-s3-p2',
        type: 'TV Season',
        seasonNumber: '3',
        displayTitle: 'Season 3 Part 2',
        episodes: 0,
        status: 'Upcoming',
        year: 2027,
        languages: ['Hindi', 'Tamil', 'Telugu'],
      },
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
        season_number: 2,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
      {
        season_number: 3,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 13,
        total_episodes: 13,
        availability_status: 'complete',
      },
      {
        season_number: 3,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 13,
        total_episodes: 13,
        availability_status: 'complete',
      },
    ],
  };

  const progress = buildDubProgressBreakdown(splitCourAnime);
  const seasons = normalizeDubSeasonBreakdowns(splitCourAnime);

  // Must produce exactly 4 season pills (no phantom duplicate from matrix season 3)
  assert.equal(progress.seasons.length, 4);
  assert.equal(seasons.length, 4);

  const s3Part1 = seasons[2];
  const s3Part2 = seasons[3];

  // Distinct entryKey even though both share seasonNumber === 3
  assert.notEqual(s3Part1.entryKey, s3Part2.entryKey);
  assert.equal(s3Part1.displayTitle, 'Season 3 Part 1');
  assert.equal(s3Part2.displayTitle, 'Season 3 Part 2');

  // Part 1 is Completed with 13 eps and verified matrix rows
  assert.equal(s3Part1.isUpcoming, false);
  assert.equal(s3Part1.totalEpisodes, 13);
  assert.equal(s3Part1.hasMatrixRows, true);
  const p1Hindi = s3Part1.languages.find((l) => l.language === 'Hindi');
  assert.ok(p1Hindi);
  assert.deepEqual(formatSeasonDubEpisodeBadge(p1Hindi), {
    text: '13/13 eps · Complete',
    tone: 'complete',
  });

  // Part 2 is Upcoming TBA and MUST NOT steal Part 1's 13/13 complete matrix rows
  assert.equal(s3Part2.isUpcoming, true);
  assert.equal(s3Part2.totalEpisodes, null);
  assert.equal(s3Part2.releaseYear, 2027);
  assert.equal(s3Part2.hasMatrixRows, false);
  for (const langRow of s3Part2.languages) {
    assert.equal(langRow.dubbedEpisodes, null);
    assert.deepEqual(
      formatSeasonDubEpisodeBadge({
        dubbedEpisodes: langRow.dubbedEpisodes,
        totalEpisodes: langRow.totalEpisodes,
        isComplete: langRow.isComplete,
        availabilityStatus: langRow.availabilityStatus,
        seasonIsUpcoming: s3Part2.isUpcoming,
      }),
      { text: 'Upcoming • Dub TBA', tone: 'upcoming' }
    );
  }
});
