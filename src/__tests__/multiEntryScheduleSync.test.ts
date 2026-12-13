import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildVerifiedScheduleData,
  countAiringSimulcasts,
  matchesScheduleLanguageFilter,
  resolveAnimeScheduleSlots,
  resolveScheduleEpisodeRelease,
} from '../utils/schedule';
import { resolveAllPlatformWatchEntries } from '../utils/ottHub';
import {
  formatSeasonDubEpisodeBadge,
  normalizeDubSeasonBreakdowns,
} from '../utils/dubProgress';

function istDate(isoDate: string, hour24: number, minute: number): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour24, minute) - 330 * 60 * 1000;
  return new Date(utcMs);
}

test('Same anime (Blue Lock pattern) with two YouTube (Ani-One) airing entries on the exact same slot merges languages into 1 Schedule card while keeping Where to Watch playlists separate', () => {
  const onDec13Ist = istDate('2026-12-13', 14, 0); // Sunday 02:00 PM IST

  const blueLock = {
    id: 951,
    title: 'Blue Lock',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll, YouTube (Ani-One)',
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G4PH0WEKE/bluelock',
        status: 'Completed',
        languages: ['Hindi'],
      },
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_BLUELOCK_TAMIL',
        status: 'Airing',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        seasonLabel: 'S1',
        episodesPerAir: 21,
        languages: ['Tamil'],
        note: '',
      },
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_BLUELOCK_TELUGU',
        status: 'Airing',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        seasonLabel: 'S1',
        episodesPerAir: 21,
        languages: ['Telugu'],
        note: '',
      },
    ]),
  };

  // 1. "Where to Watch (India)" MUST keep both separate YouTube playlist entries (never merged)
  const watchEntries = resolveAllPlatformWatchEntries(blueLock);
  const aniOneWatchEntries = watchEntries.filter((e) => e.name === 'Ani-One India');
  assert.equal(watchEntries.length, 3);
  assert.equal(aniOneWatchEntries.length, 2);
  assert.deepEqual(aniOneWatchEntries[0].languages, ['Tamil']);
  assert.equal(
    aniOneWatchEntries[0].directUrl,
    'https://www.youtube.com/playlist?list=PL_BLUELOCK_TAMIL'
  );
  assert.deepEqual(aniOneWatchEntries[1].languages, ['Telugu']);
  assert.equal(
    aniOneWatchEntries[1].directUrl,
    'https://www.youtube.com/playlist?list=PL_BLUELOCK_TELUGU'
  );

  // 2. Release Schedule smart same-slot grouping merges ONLY Tamil + Telugu into 1 clean card
  const slots = resolveAnimeScheduleSlots(blueLock, onDec13Ist);
  assert.equal(slots.length, 1);
  assert.equal(slots[0].platformName, 'Ani-One India');
  assert.equal(slots[0].isDaily, true);
  assert.equal(slots[0].episodesPerAir, 21);
  assert.deepEqual(slots[0].entryLanguages, ['Tamil', 'Telugu']);
  assert.deepEqual(slots[0].displayLanguages, ['Tamil', 'Telugu']);
  assert.deepEqual(slots[0].primaryAiringPlatform?.languages, ['Tamil', 'Telugu']);
  assert.equal(slots[0].entryNote, '');

  const release = resolveScheduleEpisodeRelease({
    anime: blueLock,
    primaryAiringPlatform: slots[0].primaryAiringPlatform,
    isDaily: slots[0].isDaily,
    cadence: slots[0].cadence,
    episodesPerAir: slots[0].episodesPerAir,
    verifiedTime: slots[0].verifiedTime,
    targetDayName: 'Sunday',
    now: onDec13Ist,
  });
  assert.equal(release.episodeNumber, 1);
  assert.equal(release.episodeEnd, 21);
  assert.equal(release.episodeBadgeText, 'EP 1–21 / 24');

  // 3. Language filters match BOTH Tamil and Telugu, and exclude Completed Hindi
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'All'), true);
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'Tamil'), true);
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'Telugu'), true);
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'Hindi'), false);

  // 4. buildVerifiedScheduleData produces the same merged 1-card schedule item
  const verified = buildVerifiedScheduleData([blueLock], onDec13Ist);
  assert.equal(verified.scheduledItems.length, 1);
  assert.deepEqual(verified.scheduledItems[0].entryLanguages, ['Tamil', 'Telugu']);
  assert.equal(verified.scheduledItems[0].episodesPerAir, 21);
  assert.equal(countAiringSimulcasts([blueLock], undefined, onDec13Ist), 1);
});

test('Same anime with two airing entries on different days/times or platforms emits 2 separate Schedule cards with unique keys', () => {
  const satAfternoonIst = istDate('2026-12-12', 15, 0); // Saturday 03:00 PM IST

  const dualSlotAnime = {
    id: 952,
    title: 'Dual Schedule Simulcast',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    languages: 'Tamil, Telugu',
    platform: 'YouTube (Ani-One)',
    platforms_data: JSON.stringify([
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_TAMIL_SAT',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-11-28',
        languages: ['Tamil'],
        note: 'Tamil Saturday dub',
      },
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_TELUGU_SUN',
        status: 'Airing',
        broadcastDay: 'Sunday',
        broadcastTime: '09:00 PM IST',
        airingStartDate: '2026-11-29',
        languages: ['Telugu'],
        note: 'Telugu Sunday dub',
      },
    ]),
  };

  // Both resolveAnimeScheduleSlots and buildVerifiedScheduleData emit 2 separate cards
  const slots = resolveAnimeScheduleSlots(dualSlotAnime, satAfternoonIst);
  assert.equal(slots.length, 2);
  assert.notEqual(slots[0].slotKey, slots[1].slotKey);

  // Card 1: Saturday 08:00 PM IST, Tamil only
  assert.deepEqual(slots[0].matchedDays, ['Saturday']);
  assert.equal(slots[0].broadcastDay, 'Saturday');
  assert.equal(slots[0].verifiedTime, '08:00 PM IST');
  assert.deepEqual(slots[0].entryLanguages, ['Tamil']);
  assert.equal(slots[0].entryNote, 'Tamil Saturday dub');
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'Tamil'), true);
  assert.equal(matchesScheduleLanguageFilter(slots[0].entryLanguages, 'Telugu'), false);

  // Card 2: Sunday 09:00 PM IST, Telugu only
  assert.deepEqual(slots[1].matchedDays, ['Sunday']);
  assert.equal(slots[1].broadcastDay, 'Sunday');
  assert.equal(slots[1].verifiedTime, '09:00 PM IST');
  assert.deepEqual(slots[1].entryLanguages, ['Telugu']);
  assert.equal(slots[1].entryNote, 'Telugu Sunday dub');
  assert.equal(matchesScheduleLanguageFilter(slots[1].entryLanguages, 'Tamil'), false);
  assert.equal(matchesScheduleLanguageFilter(slots[1].entryLanguages, 'Telugu'), true);

  const verified = buildVerifiedScheduleData([dualSlotAnime], satAfternoonIst);
  assert.equal(verified.scheduledItems.length, 2);
  assert.notEqual(verified.scheduledItems[0].slotKey, verified.scheduledItems[1].slotKey);
  assert.equal(verified.scheduledItems[0].broadcastDay, 'Saturday');
  assert.equal(verified.scheduledItems[1].broadcastDay, 'Sunday');

  // Top "X Airing" header badge still counts 1 distinct airing anime (not inflated to 2)
  assert.equal(countAiringSimulcasts([dualSlotAnime], undefined, satAfternoonIst), 1);

  // Also verify same-day different platform / different time entries stay separate with unique keys
  const sameDayDifferentPlatform = {
    ...dualSlotAnime,
    id: 953,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-11-28',
        languages: ['Tamil'],
      },
      {
        name: 'YouTube (Ani-One)',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-11-28',
        languages: ['Telugu'],
      },
    ]),
  };
  const sameDaySlots = resolveAnimeScheduleSlots(sameDayDifferentPlatform, satAfternoonIst);
  assert.equal(sameDaySlots.length, 2);
  assert.notEqual(sameDaySlots[0].slotKey, sameDaySlots[1].slotKey);
  assert.equal(sameDaySlots[0].platformName, 'Crunchyroll');
  assert.equal(sameDaySlots[1].platformName, 'Ani-One India');
});

test('Seasons & Dubs live sync evaluates ALL active airing entries and updates both Tamil and Telugu rows', () => {
  // 1. Blue Lock pattern: two separate YouTube (Ani-One) airing entries (Entry 1 Tamil, Entry 2 Telugu)
  const onDec13Ist = istDate('2026-12-13', 14, 0);
  const blueLock = {
    id: 954,
    title: 'Blue Lock',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll, YouTube (Ani-One)',
    platforms_data: [
      {
        name: 'Crunchyroll',
        status: 'Completed',
        languages: ['Hindi'],
      },
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_TAMIL',
        status: 'Airing',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        seasonLabel: 'S1',
        episodesPerAir: 21,
        languages: ['Tamil'],
      },
      {
        name: 'YouTube (Ani-One)',
        url: 'https://www.youtube.com/playlist?list=PL_TELUGU',
        status: 'Airing',
        broadcastDay: 'Daily',
        airingStartDate: '2026-12-13',
        seasonLabel: 'S1',
        episodesPerAir: 21,
        languages: ['Telugu'],
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 24,
        total_episodes: 24,
        availability_status: 'complete',
      },
      {
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Ani-One India',
        dubbed_episodes: 24,
        total_episodes: 24,
        availability_status: 'complete',
      },
      {
        season_number: 1,
        language_code: 'te',
        // Even if auto-synced matrix defaulted platform_name to Crunchyroll (which only has Hindi),
        // Telugu MUST still sync against its active Ani-One India airing entry!
        platform_name: 'Crunchyroll',
        dubbed_episodes: 24,
        total_episodes: 24,
        availability_status: 'complete',
      },
    ],
  };

  const seasons = normalizeDubSeasonBreakdowns(blueLock, onDec13Ist);
  assert.equal(seasons.length, 1);

  const hiRow = seasons[0].languages.find((l) => l.language === 'Hindi');
  const taRow = seasons[0].languages.find((l) => l.language === 'Tamil');
  const teRow = seasons[0].languages.find((l) => l.language === 'Telugu');
  assert.ok(hiRow && taRow && teRow);

  // Hindi completed on Crunchyroll -> stays 24/24 Complete
  assert.equal(hiRow.isComplete, true);
  assert.deepEqual(formatSeasonDubEpisodeBadge(hiRow), {
    text: '24/24 eps · Complete',
    tone: 'complete',
  });

  // BOTH Tamil AND Telugu sync to 21/24 · Airing (not just the first airing entry!)
  for (const row of [taRow, teRow]) {
    assert.equal(row.dubbedEpisodes, 21);
    assert.equal(row.totalEpisodes, 24);
    assert.equal(row.isComplete, false);
    assert.equal(row.liveScheduleStatus, 'airing');
    assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
      text: '21/24 eps · Airing',
      tone: 'ongoing',
    });
  }

  // 2. Two airing entries with DIFFERENT schedules produce independent per-language episode counts
  const sunNoonIst = istDate('2026-12-13', 12, 0);
  const staggeredDubs = {
    id: 955,
    title: 'Staggered Dub Simulcast',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 12,
    languages: 'Tamil, Telugu',
    platform: 'YouTube (Ani-One)',
    platforms_data: [
      {
        // Saturdays from Oct 24 -> Oct 24..Dec 12 = 8 episodes aired by Sun Dec 13
        name: 'YouTube (Ani-One)',
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-10-24',
        languages: ['Tamil'],
      },
      {
        // Sundays from Nov 8 at 09:00 PM IST -> Nov 8, 15, 22, 29, Dec 6 = 5 aired (Ep 6 tonight at 9 PM)
        name: 'YouTube (Ani-One)',
        status: 'Airing',
        broadcastDay: 'Sunday',
        broadcastTime: '09:00 PM IST',
        airingStartDate: '2026-11-08',
        languages: ['Telugu'],
      },
    ],
  };

  const staggeredSeasons = normalizeDubSeasonBreakdowns(staggeredDubs, sunNoonIst);
  const staggeredTa = staggeredSeasons[0].languages.find((l) => l.language === 'Tamil');
  const staggeredTe = staggeredSeasons[0].languages.find((l) => l.language === 'Telugu');
  assert.ok(staggeredTa && staggeredTe);
  assert.deepEqual(formatSeasonDubEpisodeBadge(staggeredTa), {
    text: '8/12 eps · Airing',
    tone: 'ongoing',
  });
  assert.deepEqual(formatSeasonDubEpisodeBadge(staggeredTe), {
    text: '5/12 eps · Airing',
    tone: 'ongoing',
  });
});
