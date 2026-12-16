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
  resolveSeasonPartEpisodeRange,
  resolveSeasonTotalWithParts,
  serializeSeasonPartDrafts,
  toSeasonPartDrafts,
} from '../utils/seasonParts';
import { deriveSeasonEpisodeCountSummary } from '../utils/dataNormalization';
import {
  computeEpisodesPerSeasonString,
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
  assert.equal(p2Meta.badgeText, 'Upcoming • Dub TBA');
  assert.equal(p2Meta.platformText, 'OTT TBA');
  assert.equal(p2Meta.noteText, 'Announced • Expected 2027');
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

test('Multi-platform part drafts serialize platforms[] and exclude anticipated Upcoming part counts while preserving One Piece totals', () => {
  const drafts = toSeasonPartDrafts([
    {
      id: 'p1',
      partNumber: 1,
      name: 'Part 1',
      arcName: 'Opening Cour',
      episodeRange: '1-13',
      episodes: 13,
      platform: 'Crunchyroll, Netflix',
      languages: ['Hindi', 'Tamil'],
      status: 'Completed',
      year: 2025,
    },
    {
      id: 'p2',
      partNumber: 2,
      name: 'Part 2',
      arcName: 'Second Cour',
      episodeRange: '',
      episodes: 12,
      platform: 'Prime Video',
      languages: ['Hindi', 'Tamil', 'Telugu'],
      status: 'Upcoming',
      year: 2027,
    },
    {
      id: 'p3',
      partNumber: 3,
      name: 'Part 3',
      arcName: 'Final Cour',
      episodeRange: '14-25',
      episodes: 12,
      platform: 'Crunchyroll',
      languages: ['Hindi', 'Tamil'],
      status: 'Completed',
      year: 2026,
    },
  ]);

  const serializedParts = serializeSeasonPartDrafts(drafts);
  assert.deepEqual(serializedParts[0].platforms, ['Crunchyroll', 'Netflix']);
  assert.equal(serializedParts[0].platform, 'Crunchyroll, Netflix');

  const mixedEntries = [
    {
      id: 's3',
      type: 'TV Season',
      seasonNumber: '3',
      status: 'Completed',
      // Even if raw entry.episodes reflects allPartsSum (13+12+12=37), Upcoming Part 2 (12) must be excluded -> 25
      episodes: 37,
      parts: serializedParts,
    },
  ];
  assert.equal(computeTotalReleasedEpisodesFromMixedEntries(mixedEntries), 25);
  assert.equal(computeEpisodesPerSeasonString(mixedEntries), '25');

  // One Piece case: no upcoming parts, entry.episodes (1180) > sum of partial parts (61+72=133) stays 1180
  const onePieceMixed = [
    {
      id: 'op-s1',
      type: 'TV Season',
      seasonNumber: '1',
      status: 'Airing',
      episodes: 1180,
      parts: [
        { name: 'Part 1', episodes: 61, status: 'Completed' },
        { name: 'Part 2', episodes: 72, status: 'Completed' },
      ],
    },
  ];
  assert.equal(computeTotalReleasedEpisodesFromMixedEntries(onePieceMixed), 1180);
});

test('Single Season 3 with nested Part 1 (1-13), Part 2 (Upcoming), and Part 3 (14-25) keeps one season tab, preserves Upcoming-only Telugu, and scopes Watch Progress Ep 14-25', () => {
  const nestedMultiPartAnime = {
    id: 999888,
    title: 'Multi Part Single Tab Series',
    type: 'TV Series',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 50,
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil',
    mixed_entries: [
      { id: 's1', type: 'TV Season', seasonNumber: '1', episodes: 13, status: 'Completed' },
      { id: 's2', type: 'TV Season', seasonNumber: '2', episodes: 12, status: 'Completed' },
      {
        id: 's3',
        type: 'TV Season',
        seasonNumber: '3',
        displayTitle: 'Season 3',
        episodes: 25,
        status: 'Completed',
        year: 2026,
        languages: ['Hindi', 'Tamil'],
        parts: [
          {
            id: 's3-p1',
            partNumber: 1,
            name: 'Part 1',
            arcName: 'Cour 1',
            episodeRange: '1-13',
            episodes: 13,
            platform: 'Crunchyroll',
            languages: ['Hindi', 'Tamil'],
            status: 'Completed',
            year: 2025,
          },
          {
            id: 's3-p2',
            partNumber: 2,
            name: 'Part 2',
            arcName: 'Upcoming Cour',
            episodes: 0,
            platform: '',
            languages: ['Hindi', 'Tamil', 'Telugu'],
            status: 'Upcoming',
            year: 2027,
          },
          {
            id: 's3-p3',
            partNumber: 3,
            name: 'Part 3',
            arcName: 'Cour 3',
            episodeRange: '14-25',
            episodes: 12,
            platform: 'Crunchyroll, Netflix',
            languages: ['Hindi', 'Tamil'],
            status: 'Completed',
            year: 2026,
          },
        ],
      },
    ],
    dub_matrix: [
      {
        season_number: 3,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 25,
        total_episodes: 25,
        availability_status: 'complete',
      },
      {
        season_number: 3,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 25,
        total_episodes: 25,
        availability_status: 'complete',
      },
    ],
  };

  const seasons = normalizeDubSeasonBreakdowns(nestedMultiPartAnime);
  // Exactly 3 season tabs (ONE Season 3 tab, never duplicate tabs)
  assert.equal(seasons.length, 3);
  const s3 = seasons[2];
  assert.equal(s3.isUpcoming, false);
  assert.equal(s3.totalEpisodes, 25);
  assert.equal(s3.parts?.length, 3);

  // Upcoming-only Telugu from Part 2 is preserved in s3.languages without marking Hindi/Tamil Upcoming
  const teluguRow = s3.languages.find((l) => l.language === 'Telugu');
  assert.ok(teluguRow);
  assert.equal(teluguRow.dubbedEpisodes, null);

  // Watch Progress state checks
  const allState = resolveWatchProgressSeasonState({
    currentSeasonObj: s3,
    seasonCount: 3,
    animeEpisodesCount: 50,
    selectedPartId: 'all',
  });
  assert.equal(allState.maxEpisodes, 25);
  assert.equal(allState.isDisabledUpcoming, false);

  const part2State = resolveWatchProgressSeasonState({
    currentSeasonObj: s3,
    seasonCount: 3,
    animeEpisodesCount: 50,
    selectedPartId: 's3-p2',
  });
  assert.equal(part2State.isUpcoming, true);
  assert.equal(part2State.isDisabledUpcoming, true);
  assert.equal(part2State.releaseHelperText, 'Announced • Expected 2027');

  const part3State = resolveWatchProgressSeasonState({
    currentSeasonObj: s3,
    seasonCount: 3,
    animeEpisodesCount: 50,
    selectedPartId: 's3-p3',
  });
  assert.equal(part3State.isDisabledUpcoming, false);
  assert.equal(part3State.maxEpisodes, 12);
  assert.equal(part3State.episodeRangeStart, 14);
  assert.equal(part3State.episodeRangeEnd, 25);
});

test('resolveSeasonPartEpisodeRange sequentially numbers released parts without explicit ranges, skips Upcoming parts, and preserves One Piece explicit ranges', () => {
  const twoCourParts = normalizeSeasonParts([
    { id: 'p1', partNumber: 1, name: 'Part 1', episodes: 12, status: 'Completed', languages: ['Hindi'] },
    { id: 'p2', partNumber: 2, name: 'Part 2', episodes: 12, status: 'Completed', languages: ['Hindi'] },
    { id: 'p3', partNumber: 3, name: 'Part 3', episodes: 0, status: 'Upcoming', year: 2027, languages: ['Hindi'] },
  ]);

  assert.deepEqual(resolveSeasonPartEpisodeRange(twoCourParts, 'p1'), {
    start: 1,
    end: 12,
    count: 12,
    isAutoAssigned: true,
  });
  assert.deepEqual(resolveSeasonPartEpisodeRange(twoCourParts, 'p2'), {
    start: 13,
    end: 24,
    count: 12,
    isAutoAssigned: true,
  });
  assert.equal(resolveSeasonPartEpisodeRange(twoCourParts, 'p3'), null);

  // Upcoming middle part must not shift Part 3 sequential numbering
  const skippedUpcomingMiddle = normalizeSeasonParts([
    { id: 'a1', partNumber: 1, name: 'Part 1', episodes: 12, status: 'Completed' },
    { id: 'a2', partNumber: 2, name: 'Part 2', episodes: 12, status: 'Upcoming' },
    { id: 'a3', partNumber: 3, name: 'Part 3', episodes: 12, status: 'Completed' },
  ]);
  assert.deepEqual(resolveSeasonPartEpisodeRange(skippedUpcomingMiddle, 'a3'), {
    start: 13,
    end: 24,
    count: 12,
    isAutoAssigned: true,
  });

  // Explicit One Piece ranges remain verbatim
  const onePieceParts = normalizeSeasonParts([
    { id: 'op1', partNumber: 1, name: 'East Blue', episodeRange: '1-61', episodes: 61, status: 'Completed' },
    { id: 'op2', partNumber: 2, name: 'Wano Kuni', episodeRange: '892-1085', episodes: 194, status: 'Completed' },
  ]);
  assert.deepEqual(resolveSeasonPartEpisodeRange(onePieceParts, 'op1'), {
    start: 1,
    end: 61,
    count: 61,
    isAutoAssigned: false,
  });
  assert.deepEqual(resolveSeasonPartEpisodeRange(onePieceParts, 'op2'), {
    start: 892,
    end: 1085,
    count: 194,
    isAutoAssigned: false,
  });
  // One Piece full season total (1180) must NOT be shrunk to 255
  assert.equal(resolveSeasonTotalWithParts(1180, onePieceParts), 1180);
});

test('Season 3 with stale legacy episodes=12 and two released 12-ep parts resolves 24 eps in Seasons & Dubs, All Released Parts, matrix sync, and Admin summaries', () => {
  const animeWithStaleParentSeason = {
    id: 999890,
    title: 'Split Cour Uncapped Test',
    type: 'TV Series',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 37, // stale 13 + 12 + 12 before Part 2 was added
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil',
    mixed_entries: [
      { id: 's1', type: 'TV Season', seasonNumber: '1', episodes: 13, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      { id: 's2', type: 'TV Season', seasonNumber: '2', episodes: 12, status: 'Completed', languages: ['Hindi', 'Tamil'] },
      {
        id: 's3',
        type: 'TV Season',
        seasonNumber: '3',
        displayTitle: 'Season 3',
        episodes: 12, // legacy stale cap from Part 1
        status: 'Completed',
        year: 2026,
        languages: ['Hindi', 'Tamil'],
        parts: [
          { id: 's3-p1', partNumber: 1, name: 'Part 1', episodes: 12, platform: 'Crunchyroll', languages: ['Hindi', 'Tamil'], status: 'Completed', year: 2025 },
          { id: 's3-p2', partNumber: 2, name: 'Part 2', episodes: 12, platform: 'Crunchyroll', languages: ['Hindi', 'Tamil'], status: 'Completed', year: 2026 },
          { id: 's3-p3', partNumber: 3, name: 'Part 3', episodes: 0, platform: '', languages: ['Hindi', 'Tamil', 'Telugu'], status: 'Upcoming', year: 2027 },
        ],
      },
    ],
    dub_matrix: [
      { season_number: 1, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 13, total_episodes: 13, availability_status: 'complete' },
      { season_number: 2, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
      // Stale matrix row for S3 before re-save
      { season_number: 3, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
    ],
  };

  // Both with dub_matrix and without dub_matrix must resolve Season 3 as 24 eps
  const seasonsWithMatrix = normalizeDubSeasonBreakdowns(animeWithStaleParentSeason);
  assert.equal(seasonsWithMatrix[2].totalEpisodes, 24);
  const breakdownWithMatrix = buildDubProgressBreakdown(animeWithStaleParentSeason);
  assert.equal(breakdownWithMatrix.overallBadgeText, '49 total episodes');

  const withoutMatrix = { ...animeWithStaleParentSeason, dub_matrix: undefined };
  const seasonsWithoutMatrix = normalizeDubSeasonBreakdowns(withoutMatrix);
  assert.equal(seasonsWithoutMatrix[2].totalEpisodes, 24);

  // Watch Progress All Released Parts = 24, Part 1 = 1..12, Part 2 = 13..24, Part 3 = disabled Upcoming
  const allPartsState = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonsWithMatrix[2],
    seasonCount: 3,
    animeEpisodesCount: 37,
    selectedPartId: 'all',
  });
  assert.equal(allPartsState.maxEpisodes, 24);
  assert.equal(allPartsState.isDisabledUpcoming, false);

  const part1State = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonsWithMatrix[2],
    seasonCount: 3,
    animeEpisodesCount: 37,
    selectedPartId: 's3-p1',
  });
  assert.equal(part1State.maxEpisodes, 12);
  assert.equal(part1State.episodeRangeStart, 1);
  assert.equal(part1State.episodeRangeEnd, 12);

  const part2State = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonsWithMatrix[2],
    seasonCount: 3,
    animeEpisodesCount: 37,
    selectedPartId: 's3-p2',
  });
  assert.equal(part2State.maxEpisodes, 12);
  assert.equal(part2State.episodeRangeStart, 13);
  assert.equal(part2State.episodeRangeEnd, 24);

  const part3State = resolveWatchProgressSeasonState({
    currentSeasonObj: seasonsWithMatrix[2],
    seasonCount: 3,
    animeEpisodesCount: 37,
    selectedPartId: 's3-p3',
  });
  assert.equal(part3State.isDisabledUpcoming, true);

  // Admin editors / helpers update Season 3 to 24 and total released to 49
  const editableDrafts = parseEditableMixedEntries(animeWithStaleParentSeason);
  const serializedEntries = serializeEditableMixedEntries(editableDrafts, ['Hindi']);
  assert.equal(serializedEntries[2].episodes, 24);
  assert.equal(serializedEntries[2].episodeCount, 24);
  assert.equal(computeTotalReleasedEpisodesFromMixedEntries(serializedEntries), 49);
  assert.equal(computeEpisodesPerSeasonString(serializedEntries), '13|12|24');
  assert.equal(deriveSeasonEpisodeCountSummary(editableDrafts), '3 Seasons • 49 Episodes');

  // Auto-sync dub matrix uses 24 for Season 3 even if input entry still had stale episodes=12
  const syncedRows = buildAutoSyncDubMatrixRows(animeWithStaleParentSeason);
  const s3SyncedHindi = syncedRows.find((r) => r.season_number === 3 && r.language_code === 'hi');
  assert.ok(s3SyncedHindi);
  assert.equal(s3SyncedHindi.total_episodes, 24);
  assert.equal(s3SyncedHindi.dubbed_episodes, 24);
});


