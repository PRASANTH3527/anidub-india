import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractEffectiveAiringStartDate,
  filterCatalogByStatus,
  formatShortMonthDay,
  formatUpcomingStartBadge,
  getEffectivePlatformStatus,
  getEffectiveStatus,
  getTodayIstIso,
  isEffectivelyAiring,
} from '../utils/animeStatus';
import {
  isSlotVisibleOnScheduleDate,
  resolveScheduleEpisodeRelease,
  resolveSeasonReleasedEpisodes,
} from '../utils/schedule';
import {
  getAiringPlatformEntries,
  getUpcomingPlatformEntries,
} from '../utils/ottHub';
import {
  normalizePlatformAiringStatus,
  normalizeStreamingPartners,
} from '../utils/dataNormalization';

function istDate(isoDate: string, hour24: number, minute: number): Date {
  // IST is UTC+05:30 (fixed, no DST)
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour24, minute, 0) - 330 * 60 * 1000;
  return new Date(utcMs);
}

test('getEffectiveStatus flips Upcoming -> Airing on/after airingStartDate in IST (including UTC boundary)', () => {
  const anime = {
    id: 701,
    title: 'Winter Premiere Anime',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/winter-premiere',
        languages: ['Hindi', 'Tamil'],
        status: 'Upcoming',
        broadcastDay: 'Sunday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-12-20',
      },
    ],
  };

  assert.equal(extractEffectiveAiringStartDate(anime), '2026-12-20');
  assert.equal(formatShortMonthDay('2026-12-20'), 'Dec 20');
  assert.equal(formatUpcomingStartBadge('2026-12-20'), 'Upcoming • Starts Dec 20');

  // 2026-12-19 23:55 IST (18:25 UTC) -> still Upcoming
  const justBeforeMidnightIst = istDate('2026-12-19', 23, 55);
  assert.equal(getTodayIstIso(justBeforeMidnightIst), '2026-12-19');
  assert.equal(getEffectiveStatus(anime, justBeforeMidnightIst), 'Upcoming');
  assert.equal(isEffectivelyAiring(anime, justBeforeMidnightIst), false);
  assert.equal(getUpcomingPlatformEntries(anime, justBeforeMidnightIst).length, 1);
  assert.equal(getAiringPlatformEntries(anime, justBeforeMidnightIst).length, 0);

  // 2026-12-20 00:05 IST (still 2026-12-19 18:35 UTC!) -> auto-flips to Airing in IST
  const justAfterMidnightIst = istDate('2026-12-20', 0, 5);
  assert.equal(getTodayIstIso(justAfterMidnightIst), '2026-12-20');
  assert.equal(getEffectiveStatus(anime, justAfterMidnightIst), 'Airing');
  assert.equal(isEffectivelyAiring(anime, justAfterMidnightIst), true);
  assert.equal(getAiringPlatformEntries(anime, justAfterMidnightIst).length, 1);
  assert.equal(getUpcomingPlatformEntries(anime, justAfterMidnightIst).length, 0);

  // Also supports passing YYYY-MM-DD directly
  assert.equal(getEffectiveStatus(anime, '2026-12-19'), 'Upcoming');
  assert.equal(getEffectiveStatus(anime, '2026-12-20'), 'Airing');
  assert.equal(getEffectiveStatus(anime, '2026-12-27'), 'Airing');
});

test('getEffectiveStatus handles Airing record with future airingStartDate as Upcoming until premiere', () => {
  const preScheduledAiring = {
    id: 702,
    title: 'Pre-Scheduled Simulcast',
    status: 'Airing',
    airing_status: 'Airing',
    platforms_data: [
      {
        name: 'JioHotstar',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-26',
      },
    ],
  };

  assert.equal(getEffectiveStatus(preScheduledAiring, '2026-12-20'), 'Upcoming');
  assert.equal(isEffectivelyAiring(preScheduledAiring, '2026-12-20'), false);
  assert.equal(getEffectiveStatus(preScheduledAiring, '2026-12-26'), 'Airing');
  assert.equal(isEffectivelyAiring(preScheduledAiring, '2026-12-26'), true);
});

test('getEffectivePlatformStatus evaluates individual platforms_data entries independently', () => {
  const platformEntry = {
    name: 'Ani-One India',
    status: 'Upcoming',
    airingStartDate: '2026-12-20',
  };

  assert.equal(getEffectivePlatformStatus(platformEntry, 'Completed', '2026-12-19'), 'Upcoming');
  assert.equal(getEffectivePlatformStatus(platformEntry, 'Completed', '2026-12-20'), 'Airing');
  assert.equal(
    getEffectivePlatformStatus({ status: 'Completed' }, 'Airing', '2026-12-20'),
    'Completed'
  );
  assert.equal(
    getEffectivePlatformStatus({ status: 'Partial' }, 'Upcoming', '2026-12-20'),
    'Partial'
  );
});

test('filterCatalogByStatus automatically moves scheduled Upcoming anime into Airing on airingStartDate', () => {
  const catalog = [
    {
      id: 1,
      title: 'Scheduled Premiere',
      status: 'Upcoming',
      airing_status: 'Upcoming',
      platforms_data: [{ name: 'Crunchyroll', status: 'Upcoming', airingStartDate: '2026-12-20' }],
    },
    {
      id: 2,
      title: 'TBA Upcoming',
      status: 'Upcoming',
      airing_status: 'Upcoming',
      platforms_data: [{ name: 'Netflix', status: 'Upcoming' }],
    },
    {
      id: 3,
      title: 'Finished Classic',
      status: 'Completed',
      airing_status: 'Completed',
      platforms_data: [{ name: 'Crunchyroll', status: 'Completed' }],
    },
  ];

  // Before Dec 20: Scheduled Premiere is in Upcoming, NOT Airing
  assert.deepEqual(
    filterCatalogByStatus(catalog, 'Upcoming', '2026-12-19').map((a) => a.id),
    [1, 2]
  );
  assert.deepEqual(
    filterCatalogByStatus(catalog, 'Airing', '2026-12-19').map((a) => a.id),
    []
  );

  // On Dec 20: Scheduled Premiere auto-flips to Airing and leaves Upcoming
  assert.deepEqual(
    filterCatalogByStatus(catalog, 'Upcoming', '2026-12-20').map((a) => a.id),
    [2]
  );
  assert.deepEqual(
    filterCatalogByStatus(catalog, 'Airing', '2026-12-20').map((a) => a.id),
    [1]
  );
});

test('isSlotVisibleOnScheduleDate hides pre-premiere titles in Day View before airingStartDate', () => {
  const slot = { airingStartDate: '2026-12-20' };
  assert.equal(isSlotVisibleOnScheduleDate(slot, '2026-12-19'), false);
  assert.equal(isSlotVisibleOnScheduleDate(slot, '2026-12-20'), true);
  assert.equal(isSlotVisibleOnScheduleDate(slot, '2026-12-27'), true);
  assert.equal(isSlotVisibleOnScheduleDate({ airingStartDate: null }, '2026-12-19'), true);
});

test('resolveSeasonReleasedEpisodes locks all episodes before premiere and unlocks Ep 1 after IST broadcastTime', () => {
  const upcomingAnime = {
    id: 705,
    title: 'Scheduled Premiere Show',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 12,
    platforms_data: [
      {
        name: 'Crunchyroll',
        status: 'Upcoming',
        broadcastDay: 'Sunday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-12-20',
      },
    ],
  };

  // 1. Before premiere date (Dec 19): all episodes locked with Premieres helper note
  const beforeDate = resolveSeasonReleasedEpisodes({
    anime: upcomingAnime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-19', 16, 0),
  });
  assert.equal(beforeDate.releasedEpisodes, 0);
  assert.equal(beforeDate.isRestricted, true);
  assert.equal(beforeDate.helperText, 'Premieres Dec 20 at 07:00 PM IST');

  // 2. On premiere date (Dec 20) BEFORE 07:00 PM IST (at 04:58 PM IST): status flipped to Airing, Ep 1 still locked
  const premiereBeforeTime = resolveSeasonReleasedEpisodes({
    anime: upcomingAnime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-20', 16, 58),
  });
  assert.equal(premiereBeforeTime.isAiringSeason, true);
  assert.equal(premiereBeforeTime.releasedEpisodes, 0);
  assert.equal(premiereBeforeTime.isRestricted, true);
  assert.equal(premiereBeforeTime.nextUnlockEpisode, 1);

  // 3. On premiere date (Dec 20) AFTER 07:00 PM IST (at 07:05 PM IST): Ep 1 automatically unlocked!
  const premiereAfterTime = resolveSeasonReleasedEpisodes({
    anime: upcomingAnime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-20', 19, 5),
  });
  assert.equal(premiereAfterTime.isAiringSeason, true);
  assert.equal(premiereAfterTime.releasedEpisodes, 1);
  assert.equal(premiereAfterTime.isRestricted, true);
  assert.equal(premiereAfterTime.nextUnlockEpisode, 2);

  // 4. Schedule episode calculation on premiere date starts at EP 1 / 12 (or startEpisode)
  const scheduleEp = resolveScheduleEpisodeRelease({
    anime: upcomingAnime,
    primaryAiringPlatform: getAiringPlatformEntries(upcomingAnime, istDate('2026-12-20', 19, 5))[0],
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Sunday',
    now: istDate('2026-12-20', 19, 5),
  });
  assert.equal(scheduleEp.episodeNumber, 1);
  assert.equal(scheduleEp.episodeBadgeText, 'EP 1 / 12');
  assert.equal(scheduleEp.isLiveNow, true);
});

test('resolveSeasonReleasedEpisodes supports startEpisode > 1 on premiere date and preserves Completed override', () => {
  const cour2Anime = {
    id: 706,
    title: 'Season 1 Cour 2',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 24,
    platforms_data: [
      {
        name: 'Crunchyroll',
        broadcastDay: 'Sunday',
        broadcastTime: '06:00 PM IST',
        airingStartDate: '2026-12-20',
        startEpisode: 13,
      },
    ],
  };

  // On premiere date after 06:00 PM IST -> unlocks up to EP 13
  const afterCour2Premiere = resolveSeasonReleasedEpisodes({
    anime: cour2Anime,
    seasonNumber: 1,
    totalEpisodes: 24,
    now: istDate('2026-12-20', 18, 15),
  });
  assert.equal(afterCour2Premiere.releasedEpisodes, 13);

  // Completed main anime with an Upcoming secondary platform remains completely unlocked
  const completedWithUpcomingPlatform = {
    id: 707,
    title: 'My Hero Academia',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 25,
    platforms_data: [
      { name: 'Crunchyroll', status: 'Completed' },
      { name: 'Ani-One India', status: 'Upcoming', airingStartDate: '2026-12-20' },
    ],
  };
  const mhaResult = resolveSeasonReleasedEpisodes({
    anime: completedWithUpcomingPlatform,
    seasonNumber: 1,
    totalEpisodes: 25,
    now: istDate('2026-12-19', 12, 0),
  });
  assert.equal(mhaResult.isRestricted, false);
  assert.equal(mhaResult.releasedEpisodes, 25);
});

test('dataNormalization preserves Upcoming platform status and airingStartDate in platforms_data', () => {
  assert.equal(normalizePlatformAiringStatus('Upcoming'), 'Upcoming');
  assert.equal(normalizePlatformAiringStatus('upcoming'), 'Upcoming');

  const normalized = normalizeStreamingPartners([
    {
      name: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/test',
      languages: ['Hindi', 'Tamil'],
      status: 'Upcoming',
      broadcastDay: 'Sunday',
      broadcastTime: '07:00 PM IST',
      airingStartDate: '2026-12-20',
      startEpisode: 1,
    },
  ]);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].status, 'Upcoming');
  assert.equal(normalized[0].airingStartDate, '2026-12-20');
  assert.equal(normalized[0].startEpisode, 1);
});
