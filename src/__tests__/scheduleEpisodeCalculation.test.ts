import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildStreamingPartnersPayload,
  normalizePlatformString,
  normalizeStreamingPartners,
  resolveAnimeStreamingPartners,
} from '../utils/dataNormalization';
import {
  getAiringPlatformEntries,
  getUpcomingPlatformEntries,
  resolveAllPlatformWatchEntries,
} from '../utils/ottHub';
import {
  buildVerifiedScheduleData,
  daysBetweenIsoDates,
  extractSeasonNumber,
  getIstDateParts,
  getScheduleDateForWeekday,
  matchesScheduleLanguageFilter,
  parseBroadcastTimeMinutes,
  resolveScheduleEntryMeta,
  resolveScheduleEpisodeRelease,
  resolveSeasonReleasedEpisodes,
} from '../utils/schedule';
import { getEffectivePlatformStatus, getEffectiveStatus } from '../utils/animeStatus';
import { normalizeAnimeRecord } from '../types';
import { formatHeroSeasonYear } from '../components/HeroBanner';
import { normalizeBareSeasonNumber } from '../components/DubInfoModal';

test('normalizeStreamingPartners and buildStreamingPartnersPayload round-trip schedule episode fields', () => {
  const input = [
    {
      name: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/test',
      languages: ['Hindi', 'Tamil'],
      status: 'Airing' as const,
      broadcastDay: 'Saturday',
      broadcastTime: '07:00 PM IST',
      note: 'Season 3 simulcast',
      seasonLabel: 'S3',
      airingStartDate: '2026-01-10',
      currentEpisode: 11,
      episodeOffset: 1,
    },
    {
      name: 'Netflix',
      url: 'https://www.netflix.com/title/123',
      languages: ['Hindi'],
      status: 'Completed' as const,
      airingStartDate: 'invalid-date',
      currentEpisode: -4,
      episodeOffset: 0,
    },
  ];

  const normalized = normalizeStreamingPartners(input);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].seasonLabel, 'S3');
  assert.equal(normalized[0].airingStartDate, '2026-01-10');
  assert.equal(normalized[0].currentEpisode, 11);
  assert.equal(normalized[0].episodeOffset, 1);

  assert.equal(normalized[1].airingStartDate, undefined);
  assert.equal(normalized[1].currentEpisode, undefined);
  assert.equal(normalized[1].episodeOffset, undefined);

  const payload = buildStreamingPartnersPayload(input, ['Hindi', 'Tamil'], 'Crunchyroll', ['Hindi']);
  assert.equal(payload.serializedPartners[0].seasonLabel, 'S3');
  assert.equal(payload.serializedPartners[0].airingStartDate, '2026-01-10');
  assert.equal(payload.serializedPartners[0].currentEpisode, 11);
  assert.equal(payload.serializedPartners[0].episodeOffset, 1);

  const resolvedFromRecord = resolveAnimeStreamingPartners({
    platforms_data: JSON.stringify(payload.serializedPartners),
  });
  assert.equal(resolvedFromRecord[0].seasonLabel, 'S3');
  assert.equal(resolvedFromRecord[0].airingStartDate, '2026-01-10');
  assert.equal(resolvedFromRecord[0].currentEpisode, 11);
  assert.equal(resolvedFromRecord[0].episodeOffset, 1);

  const ottEntries = resolveAllPlatformWatchEntries({
    platforms_data: JSON.stringify(payload.serializedPartners),
  });
  assert.equal(ottEntries[0].seasonLabel, 'S3');
  assert.equal(ottEntries[0].airingStartDate, '2026-01-10');
  assert.equal(ottEntries[0].currentEpisode, 11);
  assert.equal(ottEntries[0].episodeOffset, 1);

  const airingEntries = getAiringPlatformEntries({
    platforms_data: JSON.stringify(payload.serializedPartners),
  });
  assert.equal(airingEntries.length, 1);
  assert.equal(airingEntries[0].seasonLabel, 'S3');
});

test('IST date helpers and broadcast time parser work deterministically', () => {
  // 2026-05-09 14:00:00 UTC === 2026-05-09 19:30:00 IST (Saturday, 1170 mins)
  const satEveningIst = new Date('2026-05-09T14:00:00Z');
  const ist = getIstDateParts(satEveningIst);
  assert.equal(ist.isoDate, '2026-05-09');
  assert.equal(ist.dayName, 'Saturday');
  assert.equal(ist.minutesSinceMidnight, 19 * 60 + 30);

  assert.equal(daysBetweenIsoDates('2026-05-01', '2026-05-09'), 8);
  assert.equal(getScheduleDateForWeekday('Saturday', satEveningIst).isToday, true);
  assert.equal(getScheduleDateForWeekday('Sunday', satEveningIst).isoDate, '2026-05-10');
  assert.equal(getScheduleDateForWeekday('Sunday', satEveningIst).isFuture, true);

  assert.equal(parseBroadcastTimeMinutes('07:00 PM IST'), 19 * 60);
  assert.equal(parseBroadcastTimeMinutes('5:30 pm'), 17 * 60 + 30);
  assert.equal(parseBroadcastTimeMinutes('12:00 AM IST'), 0);
  assert.equal(parseBroadcastTimeMinutes('19:45 IST'), 19 * 60 + 45);
  assert.equal(parseBroadcastTimeMinutes('Time TBA'), null);
  assert.equal(parseBroadcastTimeMinutes('Time not verified'), null);
});

test('resolveScheduleEpisodeRelease computes Daily cadence from airingStartDate with delay offset and Live status', () => {
  // Saturday 2026-05-09 at 18:00 IST (12:30 UTC) — after 05:30 PM IST broadcast
  const now = new Date('2026-05-09T12:30:00Z');
  const anime = {
    id: 1,
    title: 'Daily Hindi Dub',
    status: 'Airing',
    episodes_count: 24,
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Ani-One)',
        url: 'https://youtube.com/@anione',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: '05:30 PM IST',
        airingStartDate: '2026-05-05', // 4 days before May 9 -> 4 + 1 = 5, minus offset 1 = EP 4
        episodeOffset: 1,
      },
    ]),
  };

  const airingPlatform = getAiringPlatformEntries(anime, now)[0];
  const release = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Saturday',
    now,
  });

  assert.equal(release.episodeNumber, 4);
  assert.equal(release.totalEpisodes, 24);
  assert.equal(release.episodeBadgeText, 'EP 4 / 24');
  assert.equal(release.releaseState, 'live');
  assert.equal(release.isLiveNow, true);
  assert.equal(release.statusPillText, 'Live');

  // Next day (Sunday 2026-05-10) -> EP 5 upcoming
  const sundayRelease = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Sunday',
    now,
  });
  assert.equal(sundayRelease.episodeNumber, 5);
  assert.equal(sundayRelease.releaseState, 'future');
  assert.equal(sundayRelease.isLiveNow, false);
  assert.equal(sundayRelease.statusPillText, '05:30 PM IST');

  // Day before airingStartDate (Monday 2026-05-04 < 2026-05-05) -> should NOT clamp to EP 1
  const mondayBeforeStart = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Monday',
    now,
  });
  assert.equal(mondayBeforeStart.episodeNumber, null);
  assert.equal(mondayBeforeStart.fallbackCountText, '24 EPS');
});

test('resolveScheduleEpisodeRelease computes Weekly cadence with seasonLabel (S3 • EP 11 / 12) and clamps to total', () => {
  // Saturday 2026-05-09 at 15:00 IST (09:30 UTC) — before 07:00 PM IST broadcast
  const now = new Date('2026-05-09T09:30:00Z');
  const anime = {
    id: 2,
    title: 'Seasonal Dub S3',
    status: 'Airing',
    episodes_count: 36,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/s3',
        languages: ['Hindi', 'Tamil'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
        seasonLabel: 'S3',
        episodeCount: 12,
        airingStartDate: '2026-02-28', // 70 days earlier -> floor(70/7) + 1 = 11
      },
    ]),
  };

  const airingPlatform = getAiringPlatformEntries(anime, now)[0];
  const release = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now,
  });

  assert.equal(release.episodeNumber, 11);
  assert.equal(release.totalEpisodes, 12);
  assert.equal(release.seasonLabel, 'S3');
  assert.equal(release.episodeBadgeText, 'S3 • EP 11 / 12');
  assert.equal(release.releaseState, 'upcoming');
  assert.equal(release.isLiveNow, false);
  assert.equal(release.statusPillText, '07:00 PM IST');

  // Verify clamping: far future date should clamp to 12
  const farFuture = new Date('2026-08-01T09:30:00Z');
  const clamped = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now: farFuture,
  });
  assert.equal(clamped.episodeNumber, 12);
  assert.equal(clamped.episodeBadgeText, 'S3 • EP 12 / 12');
});

test('resolveScheduleEpisodeRelease uses anime_dub_matrix fallback (before vs after broadcast time and TBA safety)', () => {
  const anime = {
    id: 3,
    title: 'Matrix Backed Simulcast',
    status: 'Airing',
    episodes_count: 12,
    broadcast_day: 'Saturday',
    broadcast_time: '08:00 PM IST',
    dub_matrix: [
      {
        season_number: 2,
        language_code: 'Hindi',
        total_episodes: 12,
        dubbed_episodes: 6,
        availability_status: 'ongoing',
        platform_name: 'Crunchyroll',
      },
    ],
  };

  // Saturday 05:00 PM IST (before 08:00 PM IST) -> nextEp = 6 + 1 = 7
  const beforeBroadcast = new Date('2026-05-09T11:30:00Z');
  const upcoming = resolveScheduleEpisodeRelease({
    anime,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: beforeBroadcast,
  });
  assert.equal(upcoming.source, 'dubMatrix');
  assert.equal(upcoming.episodeNumber, 7);
  assert.equal(upcoming.episodeBadgeText, 'S2 • EP 7 / 12');
  assert.equal(upcoming.releaseState, 'upcoming');
  assert.equal(upcoming.isLiveNow, false);

  // Saturday 09:00 PM IST (after 08:00 PM IST) -> baseEp = 6, Live now
  const afterBroadcast = new Date('2026-05-09T15:30:00Z');
  const live = resolveScheduleEpisodeRelease({
    anime,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: afterBroadcast,
  });
  assert.equal(live.episodeNumber, 6);
  assert.equal(live.releaseState, 'live');
  assert.equal(live.isLiveNow, true);
  assert.equal(live.statusPillText, 'Live');

  // Time TBA on Today -> Today with NO fake Live status and no duplicate EP prefix
  const tba = resolveScheduleEpisodeRelease({
    anime,
    verifiedTime: null,
    targetDayName: 'Saturday',
    now: afterBroadcast,
  });
  assert.equal(tba.episodeNumber, 7);
  assert.equal(tba.releaseState, 'tba');
  assert.equal(tba.isLiveNow, false);
  assert.equal(tba.statusPillText, 'Today');

  // Time TBA on a non-today weekday -> TBA
  const tbaOtherDay = resolveScheduleEpisodeRelease({
    anime,
    verifiedTime: null,
    targetDayName: 'Sunday',
    now: afterBroadcast,
  });
  assert.equal(tbaOtherDay.releaseState, 'tba');
  assert.equal(tbaOtherDay.statusPillText, 'TBA');
});

test('authoritative D1 episodes_count (170) overrides stale cached episodesCount (181) on My Hero Academia', () => {
  const rawMha = {
    id: 42,
    title: 'My Hero Academia',
    status: 'Airing',
    episodes_count: 170,
    episodesCount: 181, // stale cached count
    broadcast_day: 'Saturday',
    broadcast_time: '05:30 PM IST',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
  };

  const normalized = normalizeAnimeRecord(rawMha);
  assert.equal(normalized.episodes_count, 170);
  assert.equal(normalized.episodesCount, 170);

  const schedule = buildVerifiedScheduleData([rawMha]);
  assert.equal(schedule.scheduledItems[0].totalEpisodes, 170);

  const release = resolveScheduleEpisodeRelease({
    anime: rawMha,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Saturday',
    now: new Date('2026-05-09T10:00:00Z'),
  });
  assert.equal(release.episodeNumber, null);
  assert.equal(release.totalEpisodes, 170);
  assert.equal(release.fallbackCountText, '170 EPS');
});

test('Daily cadence with currentEpisode projects exact offsets across past, today, and future days', () => {
  // Wednesday 2026-05-06 at 20:00 IST (14:30 UTC) — after 05:30 PM IST broadcast
  const wedAfterBroadcast = new Date('2026-05-06T14:30:00Z');
  const anime = {
    id: 55,
    title: 'Daily Current Ep Override',
    status: 'Airing',
    episodes_count: 50,
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: '05:30 PM IST',
        currentEpisode: 10,
      },
    ]),
  };
  const airingPlatform = getAiringPlatformEntries(anime)[0];

  const todayRel = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Wednesday',
    now: wedAfterBroadcast,
  });
  assert.equal(todayRel.episodeNumber, 10);
  assert.equal(todayRel.isLiveNow, true);

  const tomorrowRel = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Thursday',
    now: wedAfterBroadcast,
  });
  assert.equal(tomorrowRel.episodeNumber, 11);
  assert.equal(tomorrowRel.isLiveNow, false);

  const yesterdayRel = resolveScheduleEpisodeRelease({
    anime,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Tuesday',
    now: wedAfterBroadcast,
  });
  assert.equal(yesterdayRel.episodeNumber, 9);
});

test('startEpisode round-trips and calculates Daily/Weekly schedule episodes with airingStartDate and baseline fallback', () => {
  // 1. Round-trip through normalization & payload builder
  const rawPartners = [
    {
      name: 'Sony YAY!',
      url: '',
      languages: ['Hindi', 'Tamil'],
      status: 'Airing' as const,
      broadcastDay: 'Daily',
      broadcastTime: '05:30 PM IST',
      startEpisode: 391,
      airingStartDate: '2026-05-05',
      episodeOffset: 1,
    },
  ];
  const normalized = normalizeStreamingPartners(rawPartners);
  assert.equal(normalized[0].startEpisode, 391);
  const payload = buildStreamingPartnersPayload(rawPartners, ['Hindi', 'Tamil']);
  assert.equal(payload.serializedPartners[0].startEpisode, 391);

  // 2. Daily with startEpisode = 391, airingStartDate = May 5, today = May 9 (diff = 4), offset = 1 -> 391 + 4 - 1 = 394
  const satEveningIst = new Date('2026-05-09T13:00:00Z'); // 18:30 IST (after 05:30 PM IST)
  const shippuden = {
    id: 500,
    title: 'Naruto Shippuden',
    status: 'Airing',
    episodes_count: 500,
    platforms_data: JSON.stringify(payload.serializedPartners),
  };
  const airingPlatform = getAiringPlatformEntries(shippuden, satEveningIst)[0];
  assert.equal(airingPlatform.startEpisode, 391);

  const dailyRelease = resolveScheduleEpisodeRelease({
    anime: shippuden,
    primaryAiringPlatform: airingPlatform,
    isDaily: true,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst,
  });
  assert.equal(dailyRelease.episodeNumber, 394);
  assert.equal(dailyRelease.episodeBadgeText, 'EP 394 / 500');
  assert.equal(dailyRelease.isLiveNow, true);
  assert.equal(dailyRelease.statusPillText, 'Live');

  // 3. Weekly with startEpisode = 13 (S2), airingStartDate = 14 days earlier -> 13 + floor(14/7) = 15
  const s2Weekly = {
    id: 501,
    title: 'Seasonal S2 Continuous',
    status: 'Airing',
    episodes_count: 24,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        seasonLabel: 'S2',
        startEpisode: 13,
        airingStartDate: '2026-04-25',
      },
    ]),
  };
  const weeklyRelease = resolveScheduleEpisodeRelease({
    anime: s2Weekly,
    primaryAiringPlatform: getAiringPlatformEntries(s2Weekly, satEveningIst)[0],
    isDaily: false,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst, // 18:30 IST < 20:00 IST -> upcoming
  });
  assert.equal(weeklyRelease.episodeNumber, 15);
  assert.equal(weeklyRelease.episodeBadgeText, 'S2 • EP 15 / 24');
  assert.equal(weeklyRelease.releaseState, 'upcoming');

  // 4. Without airingStartDate and without currentEpisode -> startEpisode acts as baseline
  const baselineOnly = {
    id: 502,
    title: 'Baseline Start Episode Anime',
    status: 'Airing',
    episodes_count: 24,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '05:30 PM IST',
        startEpisode: 13,
      },
    ]),
  };
  const baselineLive = resolveScheduleEpisodeRelease({
    anime: baselineOnly,
    primaryAiringPlatform: getAiringPlatformEntries(baselineOnly)[0],
    isDaily: false,
    verifiedTime: '05:30 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst, // after 05:30 PM IST -> baseEp (13) Live
  });
  assert.equal(baselineLive.episodeNumber, 13);
  assert.equal(baselineLive.isLiveNow, true);

  const baselineUpcoming = resolveScheduleEpisodeRelease({
    anime: baselineOnly,
    primaryAiringPlatform: getAiringPlatformEntries(baselineOnly)[0],
    isDaily: false,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst, // before 08:00 PM IST -> baseEp + 1 (14)
  });
  assert.equal(baselineUpcoming.episodeNumber, 14);
  assert.equal(baselineUpcoming.releaseState, 'upcoming');
});

test('extractSeasonNumber parses bare 1-2 digit season numbers alongside S/Season prefixes', () => {
  assert.equal(extractSeasonNumber('3'), 3);
  assert.equal(extractSeasonNumber(' 5 '), 5);
  assert.equal(extractSeasonNumber('12'), 12);
  assert.equal(extractSeasonNumber('S3'), 3);
  assert.equal(extractSeasonNumber('Season 4'), 4);
  assert.equal(extractSeasonNumber('0'), null);
  assert.equal(extractSeasonNumber('Winter 2025'), null);
  assert.equal(extractSeasonNumber(''), null);
});

test('resolveScheduleEpisodeRelease treats bare "3" in anime.season, anime.current_season, and platform seasonLabel as Season 3', () => {
  const satEveningIst = new Date('2026-05-09T13:00:00Z'); // 18:30 IST
  const mixedEntries = JSON.stringify([
    { type: 'TV Season', name: 'Season 1', number: 1, episodes: 12 },
    { type: 'TV Season', name: 'Season 2', number: 2, episodes: 12 },
    { type: 'TV Season', name: 'Season 3', number: 3, episodes: 24 },
  ]);

  // 1. Bare "3" in anime.season
  const withBareAnimeSeason = {
    id: 601,
    title: 'Bare Anime Season',
    status: 'Airing',
    season: '3',
    episodes_count: 48,
    mixed_entries: mixedEntries,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        currentEpisode: 5,
      },
    ]),
  };
  const fromAnimeSeason = resolveScheduleEpisodeRelease({
    anime: withBareAnimeSeason,
    primaryAiringPlatform: getAiringPlatformEntries(withBareAnimeSeason, satEveningIst)[0],
    isDaily: false,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst,
  });
  assert.equal(fromAnimeSeason.seasonLabel, 'S3');
  assert.equal(fromAnimeSeason.totalEpisodes, 24);
  assert.equal(fromAnimeSeason.episodeBadgeText, 'S3 • EP 6 / 24');

  // 2. Bare "3" in anime.current_season
  const withBareCurrentSeason = {
    id: 602,
    title: 'Bare Current Season',
    status: 'Airing',
    current_season: '3',
    episodes_count: 48,
    mixed_entries: mixedEntries,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        currentEpisode: 7,
      },
    ]),
  };
  const fromCurrentSeason = resolveScheduleEpisodeRelease({
    anime: withBareCurrentSeason,
    primaryAiringPlatform: getAiringPlatformEntries(withBareCurrentSeason, satEveningIst)[0],
    isDaily: false,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst,
  });
  assert.equal(fromCurrentSeason.seasonLabel, 'S3');
  assert.equal(fromCurrentSeason.totalEpisodes, 24);
  assert.equal(fromCurrentSeason.episodeBadgeText, 'S3 • EP 8 / 24');

  // 3. Bare "3" in platform seasonLabel
  const withBarePlatformSeasonLabel = {
    id: 603,
    title: 'Bare Platform Season Label',
    status: 'Airing',
    episodes_count: 48,
    mixed_entries: mixedEntries,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        seasonLabel: '3',
        currentEpisode: 9,
      },
    ]),
  };
  const fromPlatformLabel = resolveScheduleEpisodeRelease({
    anime: withBarePlatformSeasonLabel,
    primaryAiringPlatform: getAiringPlatformEntries(withBarePlatformSeasonLabel, satEveningIst)[0],
    isDaily: false,
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: satEveningIst,
  });
  assert.equal(fromPlatformLabel.seasonLabel, 'S3');
  assert.equal(fromPlatformLabel.totalEpisodes, 24);
  assert.equal(fromPlatformLabel.episodeBadgeText, 'S3 • EP 10 / 24');
});

test('formatHeroSeasonYear formats Season N - YEAR, named seasons, and year-only without bare numbers', () => {
  assert.equal(formatHeroSeasonYear('3', 2023), 'Season 3 - 2023');
  assert.equal(formatHeroSeasonYear('S3', 2023), 'Season 3 - 2023');
  assert.equal(formatHeroSeasonYear('Season 3', 2023), 'Season 3 - 2023');
  assert.equal(formatHeroSeasonYear('Winter', 2025), 'Winter 2025');
  assert.equal(formatHeroSeasonYear('Spring', 2024), 'Spring 2024');
  assert.equal(formatHeroSeasonYear('Summer', 2024), 'Summer 2024');
  assert.equal(formatHeroSeasonYear('Fall', 2024), 'Fall 2024');
  assert.equal(formatHeroSeasonYear('', 2024), '2024');
  assert.equal(formatHeroSeasonYear(null, 2024), '2024');
  assert.equal(formatHeroSeasonYear('0', 2024), '2024');
});

test('normalizeBareSeasonNumber converts bare 1-2 digit strings to Season N and preserves named labels', () => {
  assert.equal(normalizeBareSeasonNumber('3'), 'Season 3');
  assert.equal(normalizeBareSeasonNumber(' 5 '), 'Season 5');
  assert.equal(normalizeBareSeasonNumber('12'), 'Season 12');
  assert.equal(normalizeBareSeasonNumber('Season 2'), 'Season 2');
  assert.equal(normalizeBareSeasonNumber('S3'), 'S3');
  assert.equal(normalizeBareSeasonNumber('Winter 2025'), 'Winter 2025');
  assert.equal(normalizeBareSeasonNumber('0'), '');
  assert.equal(normalizeBareSeasonNumber(''), '');
});

test('episodesPerAir=1 is omitted from serialized JSON while >1 and Mon-Fri/Sat-Sun round-trip cleanly', () => {
  const payload = buildStreamingPartnersPayload(
    [
      {
        name: 'Sony YAY!',
        url: 'https://www.sonyyay.com/shows/naruto-shippuden',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Upcoming',
        broadcastDay: 'Monday - Friday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-19',
        startEpisode: 391,
        episodesPerAir: 2,
      },
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/single',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Weekends',
        broadcastTime: '09:00 AM IST',
        episodesPerAir: 1,
      },
    ],
    ['Hindi'],
    'Crunchyroll',
    ['Hindi']
  );

  assert.equal(payload.serializedPartners[0].broadcastDay, 'Mon-Fri');
  assert.equal(payload.serializedPartners[0].episodesPerAir, 2);
  assert.equal(payload.serializedPartners[1].broadcastDay, 'Sat-Sun');
  assert.equal('episodesPerAir' in payload.serializedPartners[1], false);

  const verified = buildVerifiedScheduleData(
    [
      {
        id: 801,
        title: 'Weekday Multi-Ep Show',
        status: 'Airing',
        episodes_count: 500,
        broadcast_day: 'Mon-Fri',
        broadcast_time: '08:00 PM IST',
        platforms_data: JSON.stringify(payload.serializedPartners),
      },
    ],
    new Date('2026-12-21T15:00:00Z')
  );
  assert.equal(verified.scheduledItems[0].cadence, 'mon-fri');
  assert.equal(verified.scheduledItems[0].episodesPerAir, 2);
});

test('Multi-episode Daily cadence (2 eps/day from Ep 391) activates on Dec 19, displays ranges, and unlocks Watch Progress properly', () => {
  const shippuden = {
    id: 802,
    title: 'Naruto Shippuden',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 500,
    broadcast_day: 'Daily',
    broadcast_time: '08:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        languages: ['Hindi', 'Tamil', 'Telugu'],
        status: 'Upcoming',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-19',
        startEpisode: 391,
        episodesPerAir: 2,
      },
    ]),
  };

  // Before Dec 19 (Dec 18 IST): remains Upcoming, Watch Progress locked before startEpisode (390)
  const dec18 = new Date('2026-12-18T14:00:00Z'); // 19:30 IST
  assert.equal(getEffectiveStatus(shippuden, dec18), 'Upcoming');
  const wpDec18 = resolveSeasonReleasedEpisodes({
    anime: shippuden,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: dec18,
  });
  assert.equal(wpDec18.releasedEpisodes, 390);

  // Dec 19 before 8 PM IST (19:00 IST = 13:30 UTC) -> auto-flipped to Airing, upcoming Ep 391-392
  const dec19Before = new Date('2026-12-19T13:30:00Z');
  assert.equal(getEffectiveStatus(shippuden, dec19Before), 'Airing');
  const platDec19 = getAiringPlatformEntries(shippuden, dec19Before)[0];
  assert.equal(getEffectivePlatformStatus(platDec19, 'Upcoming', dec19Before, shippuden), 'Airing');

  const relDec19Before = resolveScheduleEpisodeRelease({
    anime: shippuden,
    primaryAiringPlatform: platDec19,
    isDaily: true,
    cadence: 'daily',
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: dec19Before,
  });
  assert.equal(relDec19Before.episodeNumber, 391);
  assert.equal(relDec19Before.episodeEnd, 392);
  assert.equal(relDec19Before.episodesPerAir, 2);
  assert.equal(relDec19Before.episodeBadgeText, 'EP 391–392 / 500');
  assert.equal(relDec19Before.releaseState, 'upcoming');

  const wpDec19Before = resolveSeasonReleasedEpisodes({
    anime: shippuden,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: dec19Before,
  });
  assert.equal(wpDec19Before.releasedEpisodes, 390);

  // Dec 19 after 8 PM IST (20:30 IST = 15:00 UTC) -> Live EP 391–392 / 500, unlocks up to 392
  const dec19After = new Date('2026-12-19T15:00:00Z');
  const relDec19After = resolveScheduleEpisodeRelease({
    anime: shippuden,
    primaryAiringPlatform: getAiringPlatformEntries(shippuden, dec19After)[0],
    isDaily: true,
    cadence: 'daily',
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Saturday',
    now: dec19After,
  });
  assert.equal(relDec19After.episodeBadgeText, 'EP 391–392 / 500');
  assert.equal(relDec19After.isLiveNow, true);

  const wpDec19After = resolveSeasonReleasedEpisodes({
    anime: shippuden,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: dec19After,
  });
  assert.equal(wpDec19After.releasedEpisodes, 392);

  // Dec 20 after 8 PM IST -> EP 393–394 / 500, unlocks up to 394
  const dec20After = new Date('2026-12-20T15:00:00Z');
  const relDec20After = resolveScheduleEpisodeRelease({
    anime: shippuden,
    primaryAiringPlatform: getAiringPlatformEntries(shippuden, dec20After)[0],
    isDaily: true,
    cadence: 'daily',
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Sunday',
    now: dec20After,
  });
  assert.equal(relDec20After.episodeNumber, 393);
  assert.equal(relDec20After.episodeEnd, 394);
  assert.equal(relDec20After.episodeBadgeText, 'EP 393–394 / 500');

  const wpDec20After = resolveSeasonReleasedEpisodes({
    anime: shippuden,
    seasonNumber: 1,
    totalEpisodes: 500,
    now: dec20After,
  });
  assert.equal(wpDec20After.releasedEpisodes, 394);
});

test('Odd total final day formats single episode EP 499 / 499 without overflowing', () => {
  const oddTotalAnime = {
    id: 803,
    title: 'Odd Finale Show',
    status: 'Airing',
    episodes_count: 499,
    broadcast_day: 'Daily',
    broadcast_time: '08:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-12-19',
        startEpisode: 391,
        episodesPerAir: 2,
      },
    ]),
  };

  // Slot 54 from 2026-12-19 is 2027-02-11 (Thursday): 391 + 54*2 = 499 -> epStart=499, epEnd=499
  const finaleBefore = new Date('2027-02-11T13:30:00Z'); // 19:00 IST
  const rel = resolveScheduleEpisodeRelease({
    anime: oddTotalAnime,
    primaryAiringPlatform: getAiringPlatformEntries(oddTotalAnime, finaleBefore)[0],
    isDaily: true,
    cadence: 'daily',
    verifiedTime: '08:00 PM IST',
    targetDayName: 'Thursday',
    now: finaleBefore,
  });
  assert.equal(rel.episodeNumber, 499);
  assert.equal(rel.episodeEnd, 499);
  assert.equal(rel.episodeBadgeText, 'EP 499 / 499');
  assert.equal(rel.isFinale, true);
});

test('Mon-Fri and Sat-Sun cadences skip non-matching days in schedule display and Watch Progress', () => {
  // 1. Mon-Fri starting Monday 2026-12-14, 2 eps/day
  const weekdayAnime = {
    id: 804,
    title: 'Weekday Action',
    status: 'Airing',
    episodes_count: 24,
    broadcast_day: 'Mon-Fri',
    broadcast_time: '06:00 PM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Sony YAY!',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Mon-Fri',
        broadcastTime: '06:00 PM IST',
        airingStartDate: '2026-12-14',
        episodesPerAir: 2,
      },
    ]),
  };

  // Friday Dec 18 after 6 PM IST (19:00 IST = 13:30 UTC): 5 weekday slots -> EP 9–10 / 24, next unlock skips Sat/Sun -> Monday!
  const friAfter = new Date('2026-12-18T13:30:00Z');
  const friRel = resolveScheduleEpisodeRelease({
    anime: weekdayAnime,
    primaryAiringPlatform: getAiringPlatformEntries(weekdayAnime, friAfter)[0],
    isDaily: false,
    cadence: 'mon-fri',
    verifiedTime: '06:00 PM IST',
    targetDayName: 'Friday',
    now: friAfter,
  });
  assert.equal(friRel.episodeBadgeText, 'EP 9–10 / 24');
  assert.equal(friRel.isLiveNow, true);

  const wpFri = resolveSeasonReleasedEpisodes({
    anime: weekdayAnime,
    seasonNumber: 1,
    totalEpisodes: 24,
    now: friAfter,
  });
  assert.equal(wpFri.releasedEpisodes, 10);
  assert.match(wpFri.nextUnlockLabel || '', /Monday/i);

  // Monday Dec 21 after 6 PM IST: 6th weekday slot -> EP 11–12 / 24
  const monAfter = new Date('2026-12-21T13:30:00Z');
  const monRel = resolveScheduleEpisodeRelease({
    anime: weekdayAnime,
    primaryAiringPlatform: getAiringPlatformEntries(weekdayAnime, monAfter)[0],
    isDaily: false,
    cadence: 'mon-fri',
    verifiedTime: '06:00 PM IST',
    targetDayName: 'Monday',
    now: monAfter,
  });
  assert.equal(monRel.episodeBadgeText, 'EP 11–12 / 24');
  const wpMon = resolveSeasonReleasedEpisodes({
    anime: weekdayAnime,
    seasonNumber: 1,
    totalEpisodes: 24,
    now: monAfter,
  });
  assert.equal(wpMon.releasedEpisodes, 12);

  // 2. Sat-Sun starting Saturday 2026-12-19, 1 ep/air
  const weekendAnime = {
    id: 805,
    title: 'Weekend Special',
    status: 'Airing',
    episodes_count: 10,
    broadcast_day: 'Sat-Sun',
    broadcast_time: '09:00 AM IST',
    platforms_data: JSON.stringify([
      {
        name: 'Cartoon Network India',
        languages: ['Hindi'],
        status: 'Airing',
        broadcastDay: 'Sat-Sun',
        broadcastTime: '09:00 AM IST',
        airingStartDate: '2026-12-19',
      },
    ]),
  };

  // Sunday Dec 20 after 9 AM IST (10:00 IST = 04:30 UTC) -> Ep 2
  const sunAfter = new Date('2026-12-20T04:30:00Z');
  assert.equal(
    resolveSeasonReleasedEpisodes({
      anime: weekendAnime,
      seasonNumber: 1,
      totalEpisodes: 10,
      now: sunAfter,
    }).releasedEpisodes,
    2
  );

  // Wednesday Dec 23 -> still Ep 2 (Mon-Fri skipped!)
  const wed = new Date('2026-12-23T06:00:00Z');
  const wpWed = resolveSeasonReleasedEpisodes({
    anime: weekendAnime,
    seasonNumber: 1,
    totalEpisodes: 10,
    now: wed,
  });
  assert.equal(wpWed.releasedEpisodes, 2);
  assert.match(wpWed.nextUnlockLabel || '', /Saturday/i);

  // Next Saturday Dec 26 after 9 AM IST -> Ep 3
  const nextSatAfter = new Date('2026-12-26T04:30:00Z');
  assert.equal(
    resolveSeasonReleasedEpisodes({
      anime: weekendAnime,
      seasonNumber: 1,
      totalEpisodes: 10,
      now: nextSatAfter,
    }).releasedEpisodes,
    3
  );
});

test('getAiringPlatformEntries & buildVerifiedScheduleData isolate airing entry languages and note from completed same-platform entry', () => {
  const now = new Date('2026-12-14T10:00:00Z'); // Monday 15:30 IST
  const dualMuseAnime = {
    id: 901,
    title: 'Dual Entry Muse Simulcast',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 148,
    languages: 'Hindi, Telugu, Tamil',
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/@MuseIndia',
        languages: ['Hindi'],
        status: 'Completed',
        note: 'Complete 148 eps in Hindi',
      },
      {
        name: 'YouTube (Muse India)',
        url: 'https://www.youtube.com/@MuseIndia',
        languages: ['Tamil', 'Telugu'],
        status: 'Airing',
        broadcastDay: 'Monday',
        broadcastTime: '07:00 PM IST',
        note: '',
      },
    ]),
  };

  // Both entries remain distinct in resolveAllPlatformWatchEntries with accurate entryIndex
  const allEntries = resolveAllPlatformWatchEntries(dualMuseAnime);
  assert.equal(allEntries.length, 2);
  assert.equal(allEntries[0].entryIndex, 0);
  assert.equal(allEntries[0].status, 'Completed');
  assert.deepEqual(allEntries[0].languages, ['Hindi']);
  assert.equal(allEntries[0].note, 'Complete 148 eps in Hindi');
  assert.equal(allEntries[1].entryIndex, 1);
  assert.equal(allEntries[1].status, 'Airing');
  assert.deepEqual(allEntries[1].languages, ['Tamil', 'Telugu']);
  assert.equal(allEntries[1].note, undefined);

  // Only the airing entry is returned by getAiringPlatformEntries
  const airingEntries = getAiringPlatformEntries(dualMuseAnime, now);
  assert.equal(airingEntries.length, 1);
  assert.equal(airingEntries[0].entryIndex, 1);
  assert.deepEqual(airingEntries[0].languages, ['Tamil', 'Telugu']);
  assert.equal(airingEntries[0].note, undefined);

  // Also works when neither entry has a URL
  const blankUrlDualMuseAnime = {
    ...dualMuseAnime,
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Muse India)',
        url: '',
        languages: ['Hindi'],
        status: 'Completed',
        note: 'Complete 148 eps in Hindi',
      },
      {
        name: 'YouTube (Muse India)',
        url: '',
        languages: ['Tamil', 'Telugu'],
        status: 'Airing',
        broadcastDay: 'Monday',
        broadcastTime: '07:00 PM IST',
        note: '',
      },
    ]),
  };
  const blankUrlAiring = getAiringPlatformEntries(blankUrlDualMuseAnime, now);
  assert.equal(blankUrlAiring.length, 1);
  assert.deepEqual(blankUrlAiring[0].languages, ['Tamil', 'Telugu']);
  assert.equal(blankUrlAiring[0].note, undefined);

  // Schedule builder carries exact entryLanguages, entryNote, and entryIndex
  const schedule = buildVerifiedScheduleData([dualMuseAnime], now);
  assert.equal(schedule.scheduledItems.length, 1);
  const item = schedule.scheduledItems[0];
  assert.equal(item.entryIndex, 1);
  assert.deepEqual(item.entryLanguages, ['Tamil', 'Telugu']);
  assert.equal(item.entryNote, '');

  // Language filter matches Tamil & Telugu, and excludes Hindi
  assert.equal(matchesScheduleLanguageFilter(item.entryLanguages || [], 'All'), true);
  assert.equal(matchesScheduleLanguageFilter(item.entryLanguages || [], 'Tamil'), true);
  assert.equal(matchesScheduleLanguageFilter(item.entryLanguages || [], 'Telugu'), true);
  assert.equal(matchesScheduleLanguageFilter(item.entryLanguages || [], 'Hindi'), false);
});

test('resolveScheduleEntryMeta falls back to anime.languages only when airing entry languages are empty', () => {
  const anime = {
    id: 902,
    title: 'Fallback Language Simulcast',
    status: 'Airing',
    languages: 'Hindi, Tamil',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        languages: [],
        note: 'Weekly Hindi/Tamil simuldub',
      },
    ]),
  };
  const airing = getAiringPlatformEntries(anime)[0];
  const meta = resolveScheduleEntryMeta(anime, airing);
  assert.deepEqual(meta.entryLanguages, ['Hindi', 'Tamil']);
  assert.equal(meta.entryNote, 'Weekly Hindi/Tamil simuldub');
  assert.equal(meta.entryIndex, 0);
});

test('getUpcomingPlatformEntries isolates upcoming entry languages and note from completed same-platform entry', () => {
  // Monday Dec 14 2026; upcoming entry starts Wednesday Dec 16 2026
  const mondayIst = new Date('2026-12-14T10:00:00Z');
  const anime = {
    id: 903,
    title: 'Upcoming Second Dub Run',
    status: 'Completed',
    languages: 'Hindi, Tamil, Telugu',
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Muse India)',
        url: '',
        status: 'Completed',
        languages: ['Hindi'],
        note: 'Complete 24 eps in Hindi',
      },
      {
        name: 'YouTube (Muse India)',
        url: '',
        status: 'Upcoming',
        airingStartDate: '2026-12-16',
        broadcastDay: 'Wednesday',
        broadcastTime: '07:00 PM IST',
        languages: ['Tamil', 'Telugu'],
        note: 'Tamil/Telugu premiere',
      },
    ]),
  };

  const upcoming = getUpcomingPlatformEntries(anime, mondayIst);
  assert.equal(upcoming.length, 1);
  assert.equal(upcoming[0].entryIndex, 1);
  assert.deepEqual(upcoming[0].languages, ['Tamil', 'Telugu']);
  assert.equal(upcoming[0].note, 'Tamil/Telugu premiere');

  const meta = resolveScheduleEntryMeta(anime, upcoming[0]);
  assert.deepEqual(meta.entryLanguages, ['Tamil', 'Telugu']);
  assert.equal(meta.entryNote, 'Tamil/Telugu premiere');
  assert.equal(matchesScheduleLanguageFilter(meta.entryLanguages, 'Hindi'), false);
  assert.equal(matchesScheduleLanguageFilter(meta.entryLanguages, 'Tamil'), true);
});

test('Where to Watch and Release Schedule keep distinct YouTube (Muse India) entries separate without borrowing URLs, notes, or languages', () => {
  const preStartIst = new Date('2026-12-10T10:00:00Z'); // Thursday Dec 10 2026 IST
  const onStartIst = new Date('2026-12-13T10:00:00Z'); // Sunday Dec 13 2026 IST
  const dualEntryAnime = {
    id: 904,
    title: 'Hunter x Hunter',
    status: 'Completed',
    airing_status: 'Completed',
    episodes_count: 148,
    platform: 'YouTube (Muse India) | Cartoon Network India',
    watch_url: 'https://youtube.com/playlist?list=PL_HINDI',
    languages: 'Hindi, Tamil, Telugu',
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Muse India)',
        status: 'Completed',
        languages: ['Hindi'],
        url: 'https://youtube.com/playlist?list=PL_HINDI',
        note: 'Complete 148 eps in Hindi',
      },
      {
        name: 'YouTube (Muse India)',
        status: 'Upcoming',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        languages: ['Tamil', 'Telugu'],
        url: '',
        note: '',
      },
    ]),
  };

  // Even when fallbackPlatformNames includes 'Muse India' / 'YouTube (Muse India)',
  // both structured entries remain separate cards and Entry 2 NEVER borrows Entry 1's URL or note.
  const cards = resolveAllPlatformWatchEntries(dualEntryAnime, ['Muse India']);
  assert.equal(cards.length, 2);

  const entry1 = cards[0];
  assert.equal(entry1.name, 'Muse India');
  assert.equal(entry1.status, 'Completed');
  assert.deepEqual(entry1.languages, ['Hindi']);
  assert.equal(entry1.hasValidUrl, true);
  assert.equal(entry1.directUrl, 'https://youtube.com/playlist?list=PL_HINDI');
  assert.equal(entry1.note, 'Complete 148 eps in Hindi');
  assert.equal(entry1.broadcastDay, undefined);

  const entry2 = cards[1];
  assert.equal(entry2.name, 'Muse India');
  assert.equal(entry2.status, 'Upcoming');
  assert.deepEqual(entry2.languages, ['Tamil', 'Telugu']);
  assert.equal(entry2.hasValidUrl, false);
  assert.equal(entry2.directUrl, null);
  assert.equal(entry2.note, undefined);
  assert.equal(entry2.broadcastDay, 'Daily');
  assert.equal(entry2.airingStartDate, '2026-12-13');

  // Before Dec 13: Entry 2 is Upcoming, Entry 1 is Completed
  assert.equal(getEffectivePlatformStatus(entry1, undefined, preStartIst, dualEntryAnime), 'Completed');
  assert.equal(getEffectivePlatformStatus(entry2, undefined, preStartIst, dualEntryAnime), 'Upcoming');

  // On Dec 13: Entry 2 flips to Airing, Entry 1 stays Completed
  assert.equal(getEffectivePlatformStatus(entry1, undefined, onStartIst, dualEntryAnime), 'Completed');
  assert.equal(getEffectivePlatformStatus(entry2, undefined, onStartIst, dualEntryAnime), 'Airing');

  // Release Schedule on Dec 13 shows only Entry 2 with Tamil & Telugu and no Hindi note
  const schedule = buildVerifiedScheduleData([dualEntryAnime], onStartIst);
  assert.equal(schedule.scheduledItems.length, 1);
  const schedItem = schedule.scheduledItems[0];
  assert.equal(schedItem.platform, 'Muse India');
  assert.deepEqual(schedItem.entryLanguages, ['Tamil', 'Telugu']);
  assert.equal(schedItem.entryNote, '');
  assert.equal(matchesScheduleLanguageFilter(schedItem.entryLanguages || [], 'Tamil'), true);
  assert.equal(matchesScheduleLanguageFilter(schedItem.entryLanguages || [], 'Telugu'), true);
  assert.equal(matchesScheduleLanguageFilter(schedItem.entryLanguages || [], 'Hindi'), false);
});

test('Same-platform entries only deduplicate when genuinely identical and flat platform summary stays deduplicated', () => {
  const { serializedPartners } = buildStreamingPartnersPayload(
    [
      {
        name: 'YouTube (Muse India)',
        status: 'Completed',
        languages: ['Hindi'],
        url: 'https://youtube.com/playlist?list=PL_HINDI',
        note: 'Complete 148 eps in Hindi',
      },
      {
        name: 'YouTube (Muse India)',
        status: 'Upcoming',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        languages: ['Tamil', 'Telugu'],
        url: '',
        note: '',
      },
      // Different label with same URL -> must remain distinct
      {
        name: 'YouTube (Muse India)',
        status: 'Completed',
        label: 'Re-upload Playlist',
        languages: ['Hindi'],
        url: 'https://youtube.com/playlist?list=PL_HINDI',
      },
      // Genuinely identical duplicate of Entry 1 (language order swapped) -> collapses cleanly
      {
        name: 'YouTube (Muse India)',
        status: 'Completed',
        languages: ['Hindi'],
        url: 'https://youtube.com/playlist?list=PL_HINDI',
      },
      {
        name: 'Cartoon Network India',
        status: 'Completed',
        languages: ['Hindi'],
        url: '',
      },
    ],
    ['Hindi', 'Tamil', 'Telugu']
  );

  assert.equal(serializedPartners.length, 4);
  assert.equal(serializedPartners[0].status, 'Completed');
  assert.equal(serializedPartners[1].status, 'Upcoming');
  assert.equal(serializedPartners[2].label, 'Re-upload Playlist');
  assert.equal(serializedPartners[3].name, 'Cartoon Network India');

  // Flat anime.platform summary string stays deduplicated
  const flatPlatform = normalizePlatformString(serializedPartners.map((p) => p.name));
  assert.equal(flatPlatform, 'Cartoon Network India|YouTube (Muse India)');

  // Same-platform entries differing by seasonLabel or broadcastDay also stay distinct in OTT Hub
  const distinctSeasonAndDay = resolveAllPlatformWatchEntries({
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/TEST123',
        status: 'Airing',
        seasonLabel: 'S1',
        broadcastDay: 'Saturday',
        languages: ['Hindi'],
      },
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/TEST123',
        status: 'Airing',
        seasonLabel: 'S2',
        broadcastDay: 'Sunday',
        languages: ['Hindi'],
      },
    ],
  });
  assert.equal(distinctSeasonAndDay.length, 2);
  assert.equal(distinctSeasonAndDay[0].seasonLabel, 'S1');
  assert.equal(distinctSeasonAndDay[1].seasonLabel, 'S2');
});




