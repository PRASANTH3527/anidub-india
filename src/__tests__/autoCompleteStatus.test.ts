import test from 'node:test';
import assert from 'node:assert/strict';

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

import {
  filterCatalogByStatus,
  getEffectivePlatformStatus,
  getEffectiveStatus,
  getFinaleAirStatus,
  hasAnyPlatformAiring,
  isEffectivelyAiring,
  isFinaleDayOnSchedule,
  isOpenEndedOngoingSeries,
  normalizeAnimeStatusFields,
  resolveActiveSeasonTotalEpisodes,
} from '../utils/animeStatus';
import { getAiringPlatformEntries } from '../utils/ottHub';
import {
  buildVerifiedScheduleData,
  countAiringSimulcasts,
  isAiringEntryFinished,
  isSlotVisibleOnScheduleDate,
  resolveEffectiveAnimeStatus,
  resolveScheduleEpisodeRelease,
  resolveSeasonReleasedEpisodes,
} from '../utils/schedule';
import { syncAutoCompletedAnimeRowsToDb } from '../server/routes/animeRoutes';
import type { D1DatabaseLike } from '../server/routes/shared';

test('Weekly airing anime auto-completes on Finale Day right after IST broadcastTime and is immediately removed from Schedule', () => {
  // 12-episode weekly anime starting Saturday 2026-09-26 -> Ep 12 (Finale) is Saturday 2026-12-12 at 07:00 PM IST
  const anime = {
    id: 101,
    title: 'Dandadan Season 2',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 12,
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/dandadan',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-09-26',
        seasonLabel: 'S2',
        episodeCount: 12,
      },
    ]),
  };

  // 1. Before broadcast time on Finale Day: Sat 2026-12-12 18:30 IST (13:00 UTC)
  const beforeFinaleBroadcast = new Date('2026-12-12T13:00:00Z');
  assert.equal(getEffectiveStatus(anime, beforeFinaleBroadcast), 'Airing');
  assert.equal(resolveEffectiveAnimeStatus(anime, beforeFinaleBroadcast), 'Airing');
  assert.equal(isAiringEntryFinished(anime, beforeFinaleBroadcast), false);
  assert.equal(isEffectivelyAiring(anime, beforeFinaleBroadcast), true);
  assert.equal(isFinaleDayOnSchedule(anime, beforeFinaleBroadcast), true);
  assert.equal(getFinaleAirStatus(anime, beforeFinaleBroadcast).finaleDateIso, '2026-12-12');
  assert.equal(buildVerifiedScheduleData([anime], beforeFinaleBroadcast).scheduledItems.length, 1);

  // Watch Progress BEFORE 7 PM IST on Finale Day: Ep 12 still locked (11 of 12 released)
  const wpBefore = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 2,
    totalEpisodes: 12,
    totalSeasons: 2,
    now: beforeFinaleBroadcast,
  });
  assert.equal(wpBefore.releasedEpisodes, 11);
  assert.equal(wpBefore.isRestricted, true);
  assert.equal(wpBefore.nextUnlockEpisode, 12);

  // Schedule release pill BEFORE 7 PM IST on Finale Day: upcoming time + Finale flag
  const relBefore = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: getAiringPlatformEntries(anime, beforeFinaleBroadcast)[0],
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now: beforeFinaleBroadcast,
  });
  assert.equal(relBefore.episodeNumber, 12);
  assert.equal(relBefore.isFinale, true);
  assert.equal(relBefore.releaseState, 'upcoming');
  assert.equal(relBefore.statusPillText, '07:00 PM IST');

  // 2. After broadcast time on Finale Day: Sat 2026-12-12 19:05 IST (13:35 UTC)
  // Immediately flips to Completed and disappears from Schedule right after broadcastTime!
  const afterFinaleBroadcast = new Date('2026-12-12T13:35:00Z');
  assert.equal(getEffectiveStatus(anime, afterFinaleBroadcast), 'Completed');
  assert.equal(resolveEffectiveAnimeStatus(anime, afterFinaleBroadcast), 'Completed');
  assert.equal(isAiringEntryFinished(anime, afterFinaleBroadcast), true);
  assert.equal(isEffectivelyAiring(anime, afterFinaleBroadcast), false);
  assert.equal(isFinaleDayOnSchedule(anime, afterFinaleBroadcast), false);
  assert.equal(countAiringSimulcasts([anime], undefined, afterFinaleBroadcast), 0);

  // normalizeAnimeStatusFields flips status to Completed and marks not on schedule
  const normalizedOnFinale = normalizeAnimeStatusFields(anime, afterFinaleBroadcast);
  assert.equal(normalizedOnFinale.status, 'Completed');
  assert.equal(isFinaleDayOnSchedule(normalizedOnFinale, afterFinaleBroadcast), false);

  // Watch Progress AFTER 7 PM IST on Finale Day: immediately unlocked (12 of 12, isRestricted = false)
  const wpAfter = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 2,
    totalEpisodes: 12,
    totalSeasons: 2,
    now: afterFinaleBroadcast,
  });
  assert.equal(wpAfter.releasedEpisodes, 12);
  assert.equal(wpAfter.isRestricted, false);

  // buildVerifiedScheduleData excludes it immediately after Finale broadcastTime
  const scheduleOnFinale = buildVerifiedScheduleData([anime], afterFinaleBroadcast);
  assert.equal(scheduleOnFinale.scheduledItems.length, 0);
  assert.equal(filterCatalogByStatus([anime], 'Airing', afterFinaleBroadcast).length, 0);
  assert.equal(filterCatalogByStatus([anime], 'Completed', afterFinaleBroadcast).length, 1);

  // 3. Starting the NEXT IST day: Sun 2026-12-13 00:05 IST (2026-12-12T18:35:00Z)
  const nextDayIst = new Date('2026-12-12T18:35:00Z');
  assert.equal(getEffectiveStatus(anime, nextDayIst), 'Completed');
  assert.equal(isEffectivelyAiring(anime, nextDayIst), false);
  assert.equal(isFinaleDayOnSchedule(anime, nextDayIst), false);
  assert.equal(isFinaleDayOnSchedule(normalizedOnFinale, nextDayIst), false);
  assert.equal(countAiringSimulcasts([anime], undefined, nextDayIst), 0);

  const scheduleNextDay = buildVerifiedScheduleData([anime], nextDayIst);
  assert.equal(scheduleNextDay.scheduledItems.length, 0);
  assert.equal(filterCatalogByStatus([anime], 'Airing', nextDayIst).length, 0);
  assert.equal(filterCatalogByStatus([anime], 'Completed', nextDayIst).length, 1);
});

test('TBA broadcastTime stays Airing throughout Finale Day and auto-completes strictly the next IST day', () => {
  // 5-episode Daily run starting 2026-12-08 -> Ep 5 Finale is 2026-12-12 with TBA time
  const dailyTba = {
    id: 102,
    title: 'Mini Daily OVA',
    status: 'Airing',
    episodes_count: 5,
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Muse India)',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: 'TBA',
        airingStartDate: '2026-12-08',
      },
    ]),
  };

  // Late night on Finale Day (2026-12-12 23:45 IST -> 2026-12-12T18:15:00Z)
  const lateFinaleDay = new Date('2026-12-12T18:15:00Z');
  assert.equal(getEffectiveStatus(dailyTba, lateFinaleDay), 'Airing');
  assert.equal(isFinaleDayOnSchedule(dailyTba, lateFinaleDay), true);

  // Strictly after Finale Day (2026-12-13 00:05 IST -> 2026-12-12T18:35:00Z)
  const dayAfterFinale = new Date('2026-12-12T18:35:00Z');
  assert.equal(getEffectiveStatus(dailyTba, dayAfterFinale), 'Completed');
  assert.equal(isFinaleDayOnSchedule(dailyTba, dayAfterFinale), false);
  assert.equal(isSlotVisibleOnScheduleDate({ airingStartDate: '2026-12-08', finaleDateIso: '2026-12-12' }, '2026-12-12'), true);
  assert.equal(isSlotVisibleOnScheduleDate({ airingStartDate: '2026-12-08', finaleDateIso: '2026-12-12' }, '2026-12-13'), false);
});

test('Daily cadence with startEpisode > 1 and episodeOffset computes exact finale date', () => {
  // Episodes 13..16 (total 16), Daily, startEpisode 13, airingStartDate 2026-12-08, episodeOffset 1 ->
  // stepsToFinale = (16 - 13) + 1 = 4 days -> finaleDate = 2026-12-12
  const cour2 = {
    id: 103,
    title: 'Cour 2 Daily',
    status: 'Airing',
    episodes_count: 16,
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Ani-One)',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: '06:00 PM IST',
        airingStartDate: '2026-12-08',
        startEpisode: 13,
        episodeOffset: 1,
      },
    ]),
  };

  assert.equal(getFinaleAirStatus(cour2, new Date('2026-12-12T12:00:00Z')).finaleDateIso, '2026-12-12');
  // 17:30 IST (before 18:00 IST) -> still Airing
  assert.equal(getEffectiveStatus(cour2, new Date('2026-12-12T12:00:00Z')), 'Airing');
  // 18:05 IST (after 18:00 IST) -> auto-completed!
  assert.equal(getEffectiveStatus(cour2, new Date('2026-12-12T12:35:00Z')), 'Completed');
});

test('Safety guard: One Piece and unknown/zero totalEpisodes NEVER auto-complete', () => {
  const onePiece = {
    id: 201,
    title: 'One Piece',
    slug: 'one-piece',
    status: 'Airing',
    episodes_count: 1122,
    live_episode: 1122,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi', 'Tamil'],
        status: 'Airing',
        broadcastDay: 'Sunday',
        broadcastTime: '07:00 AM IST',
        airingStartDate: '2020-01-05',
        currentEpisode: 1122,
      },
    ]),
  };

  const unknownTotal = {
    id: 202,
    title: 'Mystery Ongoing Anime',
    status: 'Airing',
    episodes_count: 0,
    live_episode: 50,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2024-01-06',
      },
    ]),
  };

  const now = new Date('2026-12-12T14:00:00Z');
  assert.equal(isOpenEndedOngoingSeries(onePiece), true);
  assert.equal(resolveActiveSeasonTotalEpisodes(onePiece), null);
  assert.equal(getEffectiveStatus(onePiece, now), 'Airing');
  assert.equal(isEffectivelyAiring(onePiece, now), true);
  assert.equal(getAiringPlatformEntries(onePiece, now).length, 1);

  assert.equal(resolveActiveSeasonTotalEpisodes(unknownTotal), null);
  assert.equal(getEffectiveStatus(unknownTotal, now), 'Airing');
  assert.equal(isEffectivelyAiring(unknownTotal, now), true);
});

test('Multi-season anime uses active season total from mixed_entries and supports persisted liveEpisode auto-complete', () => {
  const multiSeason = {
    id: 301,
    title: 'Solo Leveling',
    status: 'Airing',
    current_season: 2,
    episodes_count: 25, // combined across S1 (12) + S2 (13)
    mixed_entries: JSON.stringify([
      { type: 'season', number: 1, name: 'Season 1', episodes: 12 },
      { type: 'season', number: 2, name: 'Season 2', episodes: 13, isCurrentSeason: true, liveEpisode: 13 },
    ]),
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Airing',
        seasonLabel: 'S2',
        liveEpisode: 13,
        currentEpisode: 13,
      },
    ]),
  };

  const now = new Date('2026-12-12T14:00:00Z');
  assert.equal(resolveActiveSeasonTotalEpisodes(multiSeason, 2), 13);
  assert.equal(getEffectiveStatus(multiSeason, now), 'Completed');
  assert.equal(isEffectivelyAiring(multiSeason, now), false);

  // If liveEpisode is still 12 out of 13 -> stays Airing!
  const stillAt12 = {
    ...multiSeason,
    mixed_entries: JSON.stringify([
      { type: 'season', number: 1, name: 'Season 1', episodes: 12 },
      { type: 'season', number: 2, name: 'Season 2', episodes: 13, isCurrentSeason: true, liveEpisode: 12 },
    ]),
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Airing',
        seasonLabel: 'S2',
        liveEpisode: 12,
        currentEpisode: 12,
      },
    ]),
  };
  assert.equal(getEffectiveStatus(stillAt12, now), 'Airing');
  assert.equal(isEffectivelyAiring(stillAt12, now), true);
});

test('Individual platforms_data entries auto-complete independently while sibling airing platforms stay Airing', () => {
  const dualPlatformAnime = {
    id: 401,
    title: 'Dual Platform Simulcast',
    status: 'Airing',
    episodes_count: 12,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-08-01', // Finale was Oct 17 -> already completed by Dec 12
        episodeCount: 12,
      },
      {
        name: 'JioHotstar',
        languages: ['Tamil'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-11-28', // Ep 3 on Dec 12 -> still actively airing
        episodeCount: 12,
      },
    ]),
  };

  const now = new Date('2026-12-12T12:00:00Z');
  const parsed = JSON.parse(dualPlatformAnime.platforms_data);

  // Crunchyroll individually auto-completed, JioHotstar stays Airing
  assert.equal(getEffectivePlatformStatus(parsed[0], undefined, now, dualPlatformAnime), 'Completed');
  assert.equal(getEffectivePlatformStatus(parsed[1], undefined, now, dualPlatformAnime), 'Airing');

  // Anime remains Airing because JioHotstar is still airing
  assert.equal(getEffectiveStatus(dualPlatformAnime, now), 'Airing');
  assert.equal(hasAnyPlatformAiring(dualPlatformAnime, now), true);

  // Only JioHotstar is returned by getAiringPlatformEntries
  const activePlatforms = getAiringPlatformEntries(dualPlatformAnime, now);
  assert.equal(activePlatforms.length, 1);
  assert.equal(activePlatforms[0].name, 'JioHotstar');

  // Once JioHotstar also finishes (e.g. March 2027), the entire anime auto-completes!
  const march2027 = new Date('2027-03-01T12:00:00Z');
  assert.equal(getEffectivePlatformStatus(parsed[1], undefined, march2027, dualPlatformAnime), 'Completed');
  assert.equal(isAiringEntryFinished(parsed[1], dualPlatformAnime, march2027), true);
  assert.equal(getEffectiveStatus(dualPlatformAnime, march2027), 'Completed');
  assert.equal(hasAnyPlatformAiring(dualPlatformAnime, march2027), false);
  assert.equal(isEffectivelyAiring(dualPlatformAnime, march2027), false);
  assert.equal(buildVerifiedScheduleData([dualPlatformAnime], march2027).scheduledItems.length, 0);
});

test('isAiringEntryFinished and Case B manual episode progress respect same-day future broadcastTime IST and uncapped episode bounds', () => {
  // Case B: No airingStartDate, manual liveEpisode === totalEpisodes (12/12), airing Saturday at 07:00 PM IST
  const manualFinaleDayAnime = {
    id: 501,
    title: 'Manual Episode Simulcast',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 12,
    live_episode: 12,
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        currentEpisode: 12,
        episodeCount: 12,
      },
    ]),
  };

  // Saturday 2026-12-12 18:30 IST (before 07:00 PM IST) -> stays Airing & on Schedule until 07:00 PM IST
  const satBefore = new Date('2026-12-12T13:00:00Z');
  assert.equal(resolveEffectiveAnimeStatus(manualFinaleDayAnime, satBefore), 'Airing');
  assert.equal(isAiringEntryFinished(manualFinaleDayAnime, satBefore), false);
  assert.equal(buildVerifiedScheduleData([manualFinaleDayAnime], satBefore).scheduledItems.length, 1);

  // Saturday 2026-12-12 19:05 IST (after 07:00 PM IST) -> immediately Completed & removed from Schedule
  const satAfter = new Date('2026-12-12T13:35:00Z');
  assert.equal(resolveEffectiveAnimeStatus(manualFinaleDayAnime, satAfter), 'Completed');
  assert.equal(isAiringEntryFinished(manualFinaleDayAnime, satAfter), true);
  assert.equal(buildVerifiedScheduleData([manualFinaleDayAnime], satAfter).scheduledItems.length, 0);

  // Friday 2026-12-11 (not broadcastDay) with liveEpisode === 12 -> immediately Completed
  const friTime = new Date('2026-12-11T10:00:00Z');
  assert.equal(resolveEffectiveAnimeStatus(manualFinaleDayAnime, friTime), 'Completed');
  assert.equal(isAiringEntryFinished(manualFinaleDayAnime, friTime), true);

  // If liveEpisode > totalEpisodes (13 > 12), immediately Completed even before broadcastTime
  const exceededEp = { ...manualFinaleDayAnime, live_episode: 13, platforms_data: '[]' };
  assert.equal(resolveEffectiveAnimeStatus(exceededEp, satBefore), 'Completed');
  assert.equal(isAiringEntryFinished(exceededEp, satBefore), true);

  // Platform entry directly passed to isAiringEntryFinished with unknown total returns false
  assert.equal(
    isAiringEntryFinished(
      { name: 'Crunchyroll', status: 'Airing', currentEpisode: 24 },
      { id: 999, title: 'Unknown Total', status: 'Airing', episodes_count: 0 },
      satAfter
    ),
    false
  );
});

test('syncAutoCompletedAnimeRowsToDb persists full & partial completions to D1, updates anime_dub_matrix, and enforces 15-min throttle', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.join(process.cwd(), 'migrations');
  const migrationFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    try {
      sqlite.exec(sql);
    } catch {
      // Ignore already-applied statements across incremental migrations
    }
  }

  let updateStatementCount = 0;
  const db: D1DatabaseLike = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...params: unknown[]) {
          bound = params;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          const row = sqlite.prepare(sql).get(...(bound as any[]));
          return (row as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = sqlite.prepare(sql).all(...(bound as any[]));
          return { results: rows as T[] };
        },
        async run() {
          if (/^\s*UPDATE\b/i.test(sql)) {
            updateStatementCount++;
          }
          const res = sqlite.prepare(sql).run(...(bound as any[]));
          return {
            meta: {
              changes: Number(res.changes || 0),
              last_row_id: Number(res.lastInsertRowid || 0),
            },
          };
        },
      };
      return stmt;
    },
  };

  // Seed 1: Finished single-platform anime (12-ep weekly starting 2026-09-26 -> finished Dec 12 19:00 IST)
  sqlite.prepare(
    `INSERT INTO anime (
      id, title, slug, cover_image, banner_image, status, airing_status, season, broadcast_day, broadcast_time,
      episodes_count, platforms_data, streaming_partners, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    701,
    'Finished Simulcast',
    'finished-simulcast',
    'https://cdn.anidub.in/701.jpg',
    'https://cdn.anidub.in/701-b.jpg',
    'Airing',
    'Airing',
    'Season 2',
    'Saturday',
    '07:00 PM IST',
    12,
    JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-09-26',
        seasonLabel: 'S2',
        episodeCount: 12,
      },
    ]),
    JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-09-26',
        seasonLabel: 'S2',
        episodeCount: 12,
      },
    ])
  );
  sqlite.prepare(
    `INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, total_episodes, dubbed_episodes, availability_status, platform_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('701', 2, 'hi', 12, 11, 'ongoing', 'Crunchyroll');
  sqlite.prepare(
    `INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, total_episodes, dubbed_episodes, availability_status, platform_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('701', 1, 'hi', 12, 12, 'complete', 'Crunchyroll');

  // Seed 2: Partial multi-platform anime (Crunchyroll finished, JioHotstar still airing)
  sqlite.prepare(
    `INSERT INTO anime (
      id, title, slug, cover_image, banner_image, status, airing_status, season, broadcast_day, broadcast_time,
      episodes_count, platforms_data, streaming_partners, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    702,
    'Multi Platform Simulcast',
    'multi-platform-simulcast',
    'https://cdn.anidub.in/702.jpg',
    'https://cdn.anidub.in/702-b.jpg',
    'Airing',
    'Airing',
    'Season 1',
    'Saturday',
    '08:00 PM IST',
    12,
    JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-08-01',
        episodeCount: 12,
      },
      {
        name: 'JioHotstar',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-11-28',
        episodeCount: 12,
      },
    ]),
    null
  );
  sqlite.prepare(
    `INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, total_episodes, dubbed_episodes, availability_status, platform_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('702', 1, 'hi', 12, 11, 'ongoing', 'Crunchyroll');
  sqlite.prepare(
    `INSERT INTO anime_dub_matrix (
      anime_id, season_number, language_code, total_episodes, dubbed_episodes, availability_status, platform_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run('702', 1, 'ta', 12, 3, 'ongoing', 'JioHotstar');

  // Seed 3: Still actively airing anime -> should produce ZERO DB changes
  sqlite.prepare(
    `INSERT INTO anime (
      id, title, slug, cover_image, banner_image, status, airing_status, season, broadcast_day, broadcast_time,
      episodes_count, platforms_data, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    703,
    'Active Simulcast',
    'active-simulcast',
    'https://cdn.anidub.in/703.jpg',
    'https://cdn.anidub.in/703-b.jpg',
    'Airing',
    'Airing',
    'Season 1',
    'Saturday',
    '09:00 PM IST',
    12,
    JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '09:00 PM IST',
        airingStartDate: '2026-11-28',
        episodeCount: 12,
      },
    ])
  );

  const afterFinale = new Date('2026-12-12T13:35:00Z'); // 19:05 IST

  // First check ONLY active anime 703: 0 writes AND must NOT consume throttle!
  const row703Only = sqlite.prepare('SELECT * FROM anime WHERE id = 703').all() as Record<string, unknown>[];
  const noOpRes = await syncAutoCompletedAnimeRowsToDb(db, row703Only, afterFinale);
  assert.equal(noOpRes.updatedAnimeIds.length, 0);
  assert.equal(noOpRes.skippedByThrottle, false);
  assert.equal(updateStatementCount, 0);

  // Now sync all rows (701, 702, 703): throttle was untouched by no-op so it executes now!
  const allRows = sqlite.prepare('SELECT * FROM anime ORDER BY id ASC').all() as Record<string, unknown>[];
  const syncRes = await syncAutoCompletedAnimeRowsToDb(db, allRows, afterFinale);
  assert.deepEqual(syncRes.updatedAnimeIds, [701, 702]);
  assert.equal(syncRes.skippedByThrottle, false);
  assert.ok(updateStatementCount >= 2);

  // Verify anime 701 was cleanly transitioned in D1
  const updated701 = sqlite.prepare('SELECT * FROM anime WHERE id = 701').get() as Record<string, unknown>;
  assert.equal(updated701.status, 'Completed');
  assert.equal(updated701.airing_status, 'Completed');
  assert.equal(updated701.season, null);
  assert.equal(updated701.broadcast_day, null);
  assert.equal(updated701.broadcast_time, null);
  assert.equal(JSON.parse(String(updated701.platforms_data))[0].status, 'Completed');

  const matrix701S2 = sqlite
    .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? AND season_number = 2')
    .get('701') as Record<string, unknown>;
  assert.equal(matrix701S2.dubbed_episodes, 12);
  assert.equal(matrix701S2.availability_status, 'complete');

  // Verify anime 702 kept main Airing status while flipping ONLY Crunchyroll to Completed
  const updated702 = sqlite.prepare('SELECT * FROM anime WHERE id = 702').get() as Record<string, unknown>;
  assert.equal(updated702.status, 'Airing');
  const plats702 = JSON.parse(String(updated702.platforms_data));
  assert.equal(plats702[0].name, 'Crunchyroll');
  assert.equal(plats702[0].status, 'Completed');
  assert.equal(plats702[1].name, 'JioHotstar');
  assert.equal(plats702[1].status, 'Airing');

  const matrix702Cr = sqlite
    .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? AND platform_name = ?')
    .get('702', 'Crunchyroll') as Record<string, unknown>;
  assert.equal(matrix702Cr.dubbed_episodes, 12);
  assert.equal(matrix702Cr.availability_status, 'complete');

  const matrix702Jio = sqlite
    .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? AND platform_name = ?')
    .get('702', 'JioHotstar') as Record<string, unknown>;
  assert.equal(matrix702Jio.dubbed_episodes, 3);
  assert.equal(matrix702Jio.availability_status, 'ongoing');

  // Verify idempotency: re-running with the updated DB rows causes ZERO additional writes
  const countBeforeIdempotent = updateStatementCount;
  const freshRowsAfter = sqlite.prepare('SELECT * FROM anime ORDER BY id ASC').all() as Record<string, unknown>[];
  const idempotentRes = await syncAutoCompletedAnimeRowsToDb(db, freshRowsAfter, afterFinale);
  assert.equal(idempotentRes.updatedAnimeIds.length, 0);
  assert.equal(updateStatementCount, countBeforeIdempotent);

  // Verify 15-minute throttle: seeding a new finished row 5 minutes later skips DB write
  sqlite.prepare(
    `INSERT INTO anime (
      id, title, slug, cover_image, banner_image, status, airing_status, episodes_count, platforms_data, is_published
    ) VALUES (704, 'Throttled Finished', 'throttled-finished', 'https://cdn.anidub.in/704.jpg', 'https://cdn.anidub.in/704-b.jpg', 'Airing', 'Airing', 12, ?, 1)`
  ).run(
    JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-08-01',
        episodeCount: 12,
      },
    ])
  );
  const fiveMinsLater = new Date(afterFinale.getTime() + 5 * 60 * 1000);
  const row704 = sqlite.prepare('SELECT * FROM anime WHERE id = 704').all() as Record<string, unknown>[];
  const throttledRes = await syncAutoCompletedAnimeRowsToDb(db, row704, fiveMinsLater);
  assert.equal(throttledRes.skippedByThrottle, true);
  assert.equal(throttledRes.updatedAnimeIds.length, 0);
  assert.equal(updateStatementCount, countBeforeIdempotent);

  // Verify after 16 minutes (> 15 min throttle window), DB write succeeds!
  const sixteenMinsLater = new Date(afterFinale.getTime() + 16 * 60 * 1000);
  const unthrottledRes = await syncAutoCompletedAnimeRowsToDb(db, row704, sixteenMinsLater);
  assert.equal(unthrottledRes.skippedByThrottle, false);
  assert.deepEqual(unthrottledRes.updatedAnimeIds, [704]);
  const updated704 = sqlite.prepare('SELECT status FROM anime WHERE id = 704').get() as Record<string, unknown>;
  assert.equal(updated704.status, 'Completed');
});

test('Mon-Fri multi-episode and Sat-Sun series auto-complete accurately on their final valid slot', () => {
  // Mon-Fri, 2 eps/day, 10 eps starting Monday 2026-12-14 -> 5 slots -> finishes Friday 2026-12-18 at 20:00 IST
  const weekdayMulti = {
    id: 801,
    title: 'Weekday Finale',
    status: 'Airing',
    episodes_count: 10,
    broadcast_day: 'Mon-Fri',
    broadcast_time: '08:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Mon-Fri',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-14',
        episodesPerAir: 2,
        episodeCount: 10,
      },
    ]),
  };

  const friBefore = new Date('2026-12-18T14:25:00Z'); // 19:55 IST
  assert.equal(getEffectiveStatus(weekdayMulti, friBefore), 'Airing');
  assert.equal(isFinaleDayOnSchedule(weekdayMulti, friBefore), true);

  const friAfter = new Date('2026-12-18T14:35:00Z'); // 20:05 IST
  assert.equal(getEffectiveStatus(weekdayMulti, friAfter), 'Completed');

  // Sat-Sun, 1 ep/air, 4 eps starting Sat 2026-12-19 -> Sat 19 (1), Sun 20 (2), Sat 26 (3), Sun 27 (4)
  const weekendShow = {
    id: 802,
    title: 'Weekend Finale',
    status: 'Airing',
    episodes_count: 4,
    broadcast_day: 'Sat-Sun',
    broadcast_time: '10:00 AM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Sat-Sun',
        broadcastTime: '10:00 AM IST',
        airingStartDate: '2026-12-19',
        episodeCount: 4,
      },
    ]),
  };

  assert.equal(getEffectiveStatus(weekendShow, new Date('2026-12-26T05:00:00Z')), 'Airing'); // Sat Dec 26 10:30 IST (Ep 3)
  assert.equal(getEffectiveStatus(weekendShow, new Date('2026-12-27T04:15:00Z')), 'Airing'); // Sun Dec 27 09:45 IST (before finale)
  assert.equal(getEffectiveStatus(weekendShow, new Date('2026-12-27T04:45:00Z')), 'Completed'); // Sun Dec 27 10:15 IST (after finale)
});

test('syncAutoCompletedAnimeRowsToDb activates Upcoming -> Airing in D1 on airingStartDate (IST) without clearing schedule fields', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE anime (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      slug TEXT,
      cover_image TEXT,
      banner_image TEXT,
      status TEXT,
      airing_status TEXT,
      season TEXT,
      broadcast_day TEXT,
      broadcast_time TEXT,
      episodes_count INTEGER,
      platforms_data TEXT,
      streaming_partners TEXT,
      mixed_entries TEXT,
      is_published INTEGER DEFAULT 1,
      updated_at TEXT
    );
    CREATE TABLE anime_dub_matrix (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      anime_id TEXT NOT NULL,
      season_number INTEGER NOT NULL,
      language_code TEXT NOT NULL,
      total_episodes INTEGER DEFAULT 0,
      dubbed_episodes INTEGER DEFAULT 0,
      availability_status TEXT DEFAULT 'unknown',
      platform_name TEXT DEFAULT '',
      updated_at TEXT
    );
  `);

  let updateStatementCount = 0;
  const db: D1DatabaseLike = {
    prepare(query: string) {
      const normalizedQuery = query.trim().toUpperCase();
      let boundValues: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          boundValues = args;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          return (sqlite.prepare(query).get(...(boundValues as any[])) as T | undefined) ?? null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = sqlite.prepare(query).all(...(boundValues as any[])) as T[];
          return { success: true, results: rows };
        },
        async run() {
          if (normalizedQuery.startsWith('UPDATE ') || normalizedQuery.startsWith('INSERT ')) {
            updateStatementCount += 1;
          }
          const res = sqlite.prepare(query).run(...(boundValues as any[]));
          return {
            success: true,
            meta: {
              changes: Number(res.changes || 0),
              last_row_id: Number(res.lastInsertRowid || 0),
            },
          };
        },
      };
      return stmt;
    },
  };

  sqlite.prepare(
    `INSERT INTO anime (
      id, title, slug, cover_image, banner_image, status, airing_status, season, broadcast_day, broadcast_time,
      episodes_count, platforms_data, streaming_partners, is_published
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    901,
    'Naruto Shippuden',
    'naruto-shippuden',
    'https://cdn.anidub.in/901.jpg',
    'https://cdn.anidub.in/901-b.jpg',
    'Upcoming',
    'Upcoming',
    'Season 1',
    'Daily',
    '08:00 PM IST',
    500,
    JSON.stringify([
      {
        name: 'Sony YAY!',
        status: 'Upcoming',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-19',
        startEpisode: 391,
        episodesPerAir: 2,
      },
    ]),
    JSON.stringify([
      {
        name: 'Sony YAY!',
        status: 'Upcoming',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-19',
        startEpisode: 391,
        episodesPerAir: 2,
      },
    ])
  );

  // Before Dec 19 IST: stays Upcoming, 0 writes
  const dec18 = new Date('2026-12-18T14:00:00Z');
  const rowBefore = sqlite.prepare('SELECT * FROM anime WHERE id = 901').all() as Record<string, unknown>[];
  const preRes = await syncAutoCompletedAnimeRowsToDb(db, rowBefore, dec18);
  assert.equal(preRes.updatedAnimeIds.length, 0);
  assert.equal(updateStatementCount, 0);

  // On Dec 19 IST (09:00 IST = 03:30 UTC): activates Upcoming -> Airing in D1 AND preserves schedule fields
  const dec19Morning = new Date('2026-12-19T03:30:00Z');
  const syncRes = await syncAutoCompletedAnimeRowsToDb(db, rowBefore, dec19Morning);
  assert.deepEqual(syncRes.updatedAnimeIds, [901]);
  assert.ok(updateStatementCount >= 1);

  const updated901 = sqlite.prepare('SELECT * FROM anime WHERE id = 901').get() as Record<string, unknown>;
  assert.equal(updated901.status, 'Airing');
  assert.equal(updated901.airing_status, 'Airing');
  assert.equal(updated901.season, 'Season 1');
  assert.equal(updated901.broadcast_day, 'Daily');
  assert.equal(updated901.broadcast_time, '08:00 PM IST');
  const plats = JSON.parse(String(updated901.platforms_data));
  assert.equal(plats[0].status, 'Airing');
  assert.equal(plats[0].episodesPerAir, 2);

  // Repeat call is idempotent (0 writes)
  const countAfterFirst = updateStatementCount;
  const rowAfter = sqlite.prepare('SELECT * FROM anime WHERE id = 901').all() as Record<string, unknown>[];
  const repeatRes = await syncAutoCompletedAnimeRowsToDb(db, rowAfter, dec19Morning);
  assert.equal(repeatRes.updatedAnimeIds.length, 0);
  assert.equal(updateStatementCount, countAfterFirst);
});

