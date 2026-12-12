import test from 'node:test';
import assert from 'node:assert/strict';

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
  isSlotVisibleOnScheduleDate,
  resolveScheduleEpisodeRelease,
  resolveSeasonReleasedEpisodes,
} from '../utils/schedule';

test('Weekly airing anime auto-completes on Finale Day right after IST broadcastTime, stays visible on Schedule for Finale Day, and hides next day', () => {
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
  assert.equal(isEffectivelyAiring(anime, beforeFinaleBroadcast), true);
  assert.equal(isFinaleDayOnSchedule(anime, beforeFinaleBroadcast), true);
  assert.equal(getFinaleAirStatus(anime, beforeFinaleBroadcast).finaleDateIso, '2026-12-12');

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
  const afterFinaleBroadcast = new Date('2026-12-12T13:35:00Z');
  assert.equal(getEffectiveStatus(anime, afterFinaleBroadcast), 'Completed');
  assert.equal(isEffectivelyAiring(anime, afterFinaleBroadcast), false);
  // Still stays visible on Release Schedule for the rest of Finale Day!
  assert.equal(isFinaleDayOnSchedule(anime, afterFinaleBroadcast), true);

  // Even after normalizeAnimeStatusFields runs on server, Finale Day visibility is preserved
  const normalizedOnFinale = normalizeAnimeStatusFields(anime, afterFinaleBroadcast);
  assert.equal(normalizedOnFinale.status, 'Completed');
  assert.equal(isFinaleDayOnSchedule(normalizedOnFinale, afterFinaleBroadcast), true);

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

  // Schedule release pill AFTER 7 PM IST on Finale Day: Live + Finale flag
  const relAfter = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: null,
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now: afterFinaleBroadcast,
  });
  assert.equal(relAfter.isLiveNow, true);
  assert.equal(relAfter.statusPillText, 'Live');

  // buildVerifiedScheduleData retains it on Finale Day
  const scheduleOnFinale = buildVerifiedScheduleData([anime], afterFinaleBroadcast);
  assert.equal(scheduleOnFinale.scheduledItems.length, 1);

  // 3. Starting the NEXT IST day: Sun 2026-12-13 00:05 IST (2026-12-12T18:35:00Z)
  const nextDayIst = new Date('2026-12-12T18:35:00Z');
  assert.equal(getEffectiveStatus(anime, nextDayIst), 'Completed');
  assert.equal(isEffectivelyAiring(anime, nextDayIst), false);
  assert.equal(isFinaleDayOnSchedule(anime, nextDayIst), false);
  assert.equal(isFinaleDayOnSchedule(normalizedOnFinale, nextDayIst), false);
  assert.equal(countAiringSimulcasts([anime], undefined, nextDayIst), 0);

  // Excluded from buildVerifiedScheduleData and Explore Airing filter, included in Completed filter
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
  assert.equal(getEffectiveStatus(dualPlatformAnime, march2027), 'Completed');
  assert.equal(hasAnyPlatformAiring(dualPlatformAnime, march2027), false);
  assert.equal(isEffectivelyAiring(dualPlatformAnime, march2027), false);
});
