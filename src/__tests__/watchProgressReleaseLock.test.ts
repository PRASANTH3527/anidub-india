import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSeasonReleasedEpisodes } from '../utils/schedule';
import { computeEpisodeProgressStats, toggleEpisodeNumber } from '../utils/animeDetailIntelligence';

/**
 * Helper to create an exact Date from IST calendar date & 24h time (UTC+05:30).
 */
function istDate(isoDate: string, hour24: number, minute: number): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour24, minute) - 330 * 60 * 1000;
  return new Date(utcMs);
}

test('Completed anime unlocks all total episodes with no restriction', () => {
  const info = resolveSeasonReleasedEpisodes({
    anime: {
      id: 1,
      title: 'Fullmetal Alchemist',
      status: 'Completed',
      episodes_count: 12,
      platforms_data: JSON.stringify([
        { name: 'Crunchyroll', status: 'Completed', languages: ['Hindi', 'Tamil'] },
      ]),
    },
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-12', 16, 58),
  });

  assert.equal(info.isAiringSeason, false);
  assert.equal(info.isRestricted, false);
  assert.equal(info.releasedEpisodes, 12);
  assert.equal(info.nextUnlockEpisode, null);
  assert.equal(info.helperText, null);
  assert.equal(info.source, 'completed');
});

test('Airing weekly season locks Episode 3 at 04:58 PM IST and unlocks it automatically at 07:00 PM IST', () => {
  // EP 1 aired Sat 2026-11-28, EP 2 aired Sat 2026-12-05, EP 3 airs Sat 2026-12-12 at 07:00 PM IST
  const anime = {
    id: 2,
    title: 'Solo Leveling S2',
    status: 'Airing',
    episodes_count: 12,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-11-28',
        startEpisode: 1,
        episodeOffset: 0,
        languages: ['Hindi', 'Tamil', 'Telugu'],
      },
    ]),
  };

  // Before broadcast time: Sat 2026-12-12 04:58 PM IST -> Ep 2 is highest released
  const beforeDrop = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-12', 16, 58),
  });
  assert.equal(beforeDrop.isAiringSeason, true);
  assert.equal(beforeDrop.isRestricted, true);
  assert.equal(beforeDrop.releasedEpisodes, 2);
  assert.equal(beforeDrop.nextUnlockEpisode, 3);
  assert.equal(beforeDrop.nextUnlockLabel, 'Today 07:00 PM IST');
  assert.equal(beforeDrop.helperText, '2 of 12 episodes released • Ep 3 unlocks Today 07:00 PM IST');
  assert.equal(beforeDrop.source, 'airingStartDate');

  // Exact broadcast time: Sat 2026-12-12 07:00 PM IST -> Ep 3 automatically unlocks
  const atDrop = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-12', 19, 0),
  });
  assert.equal(atDrop.isRestricted, true);
  assert.equal(atDrop.releasedEpisodes, 3);
  assert.equal(atDrop.nextUnlockEpisode, 4);
  assert.equal(atDrop.nextUnlockLabel, 'Saturday 07:00 PM IST');
  assert.equal(atDrop.helperText, '3 of 12 episodes released • Ep 4 unlocks Saturday 07:00 PM IST');

  // Friday before next Saturday drop -> unlocks Tomorrow
  const fridayBeforeEp4 = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-18', 20, 0),
  });
  assert.equal(fridayBeforeEp4.releasedEpisodes, 3);
  assert.equal(fridayBeforeEp4.nextUnlockEpisode, 4);
  assert.equal(fridayBeforeEp4.nextUnlockLabel, 'Tomorrow 07:00 PM IST');
});

test('Airing daily season honors startEpisode, episodeOffset, and IST broadcast time', () => {
  // startEpisode 391 on 2026-12-10, offset 1 -> on 2026-12-12 (diff=2), scheduled ep = 391 + 2 - 1 = 392
  const anime = {
    id: 3,
    title: 'Naruto Shippuden',
    status: 'Airing',
    episodes_count: 500,
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-10',
        startEpisode: 391,
        episodeOffset: 1,
        languages: ['Hindi', 'Tamil', 'Telugu'],
      },
    ]),
  };

  const before8Pm = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: istDate('2026-12-12', 19, 30),
  });
  assert.equal(before8Pm.releasedEpisodes, 391);
  assert.equal(before8Pm.nextUnlockEpisode, 392);
  assert.equal(before8Pm.helperText, '391 of 500 episodes released • Ep 392 unlocks Today 08:00 PM IST');

  const after8Pm = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: istDate('2026-12-12', 20, 5),
  });
  assert.equal(after8Pm.releasedEpisodes, 392);
  assert.equal(after8Pm.nextUnlockEpisode, 393);
  assert.equal(after8Pm.helperText, '392 of 500 episodes released • Ep 393 unlocks Tomorrow 08:00 PM IST');
});

test('Main airing_status="Completed" NEVER locks episodes even when a secondary platform is Airing (e.g. My Hero Academia on Ani-One India)', () => {
  const mha = {
    id: 40,
    title: 'My Hero Academia',
    airing_status: 'Completed',
    status: 'Completed',
    platforms_data: JSON.stringify([
      { name: 'Crunchyroll', status: 'Completed', languages: ['Hindi', 'Tamil', 'Telugu'] },
      { name: 'JioHotstar', status: 'Completed', languages: ['Hindi', 'Tamil'] },
      {
        name: 'Ani-One India',
        status: 'Airing',
        seasonLabel: 'S3',
        broadcastDay: 'Daily',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-12-10',
        languages: ['Hindi'],
      },
    ]),
  };

  for (const [seasonNumber, totalEpisodes] of [
    [1, 13],
    [2, 25],
    [3, 25],
  ] as const) {
    const info = resolveSeasonReleasedEpisodes({
      anime: mha,
      seasonNumber,
      totalEpisodes,
      totalSeasons: 3,
      now: istDate('2026-12-12', 16, 58),
    });
    assert.equal(info.isAiringSeason, false);
    assert.equal(info.isRestricted, false);
    assert.equal(info.releasedEpisodes, totalEpisodes);
    assert.equal(info.nextUnlockEpisode, null);
    assert.equal(info.helperText, null);
    assert.equal(info.source, 'completed');
  }
});

test('Multi-season anime with main airing_status="Airing" unlocks Completed Seasons 1 & 2 while locking unreleased episodes in Airing Season 3', () => {
  const anime = {
    id: 4,
    title: 'Demon Slayer',
    airing_status: 'Airing',
    status: 'Airing',
    platforms_data: JSON.stringify([
      { name: 'Crunchyroll', status: 'Completed', languages: ['Hindi', 'Tamil'] },
      {
        name: 'YouTube (Ani-One)',
        status: 'Airing',
        seasonLabel: 'S3',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        airingStartDate: '2026-11-28',
        languages: ['Hindi'],
      },
    ]),
  };

  const s1 = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 1,
    totalEpisodes: 26,
    totalSeasons: 3,
    now: istDate('2026-12-12', 16, 58),
  });
  assert.equal(s1.isRestricted, false);
  assert.equal(s1.releasedEpisodes, 26);

  const s2 = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 2,
    totalEpisodes: 18,
    totalSeasons: 3,
    now: istDate('2026-12-12', 16, 58),
  });
  assert.equal(s2.isRestricted, false);
  assert.equal(s2.releasedEpisodes, 18);

  const s3 = resolveSeasonReleasedEpisodes({
    anime,
    seasonNumber: 3,
    totalEpisodes: 11,
    totalSeasons: 3,
    now: istDate('2026-12-12', 16, 58),
  });
  assert.equal(s3.isRestricted, true);
  assert.equal(s3.releasedEpisodes, 2);
  assert.equal(s3.nextUnlockEpisode, 3);
});

test('Falls back to highest anime_dub_matrix dubbed_episodes or platform currentEpisode when airingStartDate is absent', () => {
  const withMatrix = resolveSeasonReleasedEpisodes({
    anime: {
      id: 5,
      title: 'Jujutsu Kaisen',
      status: 'Airing',
      episodes_count: 24,
      dub_matrix: [
        { season_number: 1, language_code: 'hi', total_episodes: 24, dubbed_episodes: 7, availability_status: 'ongoing' },
        { season_number: 1, language_code: 'ta', total_episodes: 24, dubbed_episodes: 5, availability_status: 'ongoing' },
      ],
    },
    seasonNumber: 1,
    totalEpisodes: 24,
    now: istDate('2026-12-12', 15, 0),
  });
  assert.equal(withMatrix.isRestricted, true);
  assert.equal(withMatrix.releasedEpisodes, 7);
  assert.equal(withMatrix.source, 'dubMatrix');

  const withPlatformCurrentEp = resolveSeasonReleasedEpisodes({
    anime: {
      id: 6,
      title: 'Dandadan',
      status: 'Airing',
      episodes_count: 12,
      platforms_data: JSON.stringify([
        {
          name: 'Crunchyroll',
          status: 'Airing',
          currentEpisode: 4,
          broadcastDay: 'Thursday',
          broadcastTime: '09:30 PM IST',
          languages: ['Hindi'],
        },
      ]),
    },
    seasonNumber: 1,
    totalEpisodes: 12,
    now: istDate('2026-12-12', 15, 0),
  });
  assert.equal(withPlatformCurrentEp.isRestricted, true);
  assert.equal(withPlatformCurrentEp.releasedEpisodes, 4);
  assert.equal(withPlatformCurrentEp.source, 'currentEpisode');
  assert.equal(withPlatformCurrentEp.nextUnlockLabel, 'Thursday 09:30 PM IST');
});

test('computeEpisodeProgressStats clamps stale unreleased episodes and never marks incomplete airing seasons Completed', () => {
  // User previously marked eps 1, 2, 5, 6 before lock was introduced; only 2 of 12 are released
  const stats = computeEpisodeProgressStats([1, 2, 5, 6], 12, 2);
  assert.equal(stats.watchedCount, 2);
  assert.equal(stats.totalEpisodes, 12);
  assert.equal(stats.percent, 17);
  assert.equal(stats.nextEpisode, null);
  assert.equal(stats.isCompleted, false);

  // Toggling episode 5 with cap=2 ignores episode 5 and clamps stale entries
  const clampedToggle = toggleEpisodeNumber([1, 2, 5, 6], 5, 2);
  assert.deepEqual(clampedToggle, [1, 2]);

  // Watching 1 of 2 released shows nextEpisode = 2
  const partialStats = computeEpisodeProgressStats([1], 12, 2);
  assert.equal(partialStats.watchedCount, 1);
  assert.equal(partialStats.nextEpisode, 2);
  assert.equal(partialStats.isCompleted, false);

  // Zero released episodes yields watchedCount=0, nextEpisode=null, isCompleted=false
  const zeroReleased = computeEpisodeProgressStats([1, 2], 12, 0);
  assert.equal(zeroReleased.watchedCount, 0);
  assert.equal(zeroReleased.nextEpisode, null);
  assert.equal(zeroReleased.isCompleted, false);
});
