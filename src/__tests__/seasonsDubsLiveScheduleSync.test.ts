import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDubSeasonBreakdowns,
  formatSeasonDubEpisodeBadge,
} from '../utils/dubProgress';
import { resolveSeasonReleasedEpisodes } from '../utils/schedule';

function istDate(isoDate: string, hour24: number, minute: number): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour24, minute) - 330 * 60 * 1000;
  return new Date(utcMs);
}

test('Single-season airing anime (Firefly Wedding pattern) syncs Seasons & Dubs to live released count (8/12 Airing, NOT 12/12 Complete) across both auto-seeded Dub Matrix and catalog fallback rows while preserving lower manual partial counts', () => {
  // Fridays starting 2026-10-16 at 09:30 PM IST:
  // Ep1: Oct 16, Ep2: Oct 23, Ep3: Oct 30, Ep4: Nov 6, Ep5: Nov 13, Ep6: Nov 20, Ep7: Nov 27, Ep8: Dec 4
  // On Friday 2026-12-11 at 06:00 PM IST (before 09:30 PM IST), exactly 8 of 12 episodes have aired.
  const nowBeforeEp9 = istDate('2026-12-11', 18, 0);

  const fireflyWithSeededMatrix = {
    id: 701,
    title: 'Firefly Wedding',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 12,
    languages: 'Hindi, Tamil, Telugu, Malayalam',
    platform: 'Crunchyroll',
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G1/firefly-wedding',
        status: 'Airing',
        broadcastDay: 'Friday',
        broadcastTime: '09:30 PM IST',
        airingStartDate: '2026-10-16',
        languages: ['Hindi', 'Tamil', 'Telugu', 'Malayalam'],
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
        evidence_note: 'Auto-synced from admin catalog entry',
      },
      {
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
        evidence_note: 'Auto-synced from admin catalog entry',
      },
      {
        season_number: 1,
        language_code: 'te',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
        evidence_note: 'Auto-synced from admin catalog entry',
      },
      // Explicit lower manual partial count (e.g. Malayalam dub lagging behind at 4/12) must NOT be inflated
      {
        season_number: 1,
        language_code: 'ml',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 4,
        total_episodes: 12,
        availability_status: 'partial',
        evidence_note: 'Malayalam dub lagging 4 episodes behind',
      },
    ],
  };

  // Verify Watch Progress live count matches 8/12
  const watchProgressRelease = resolveSeasonReleasedEpisodes({
    anime: fireflyWithSeededMatrix,
    seasonNumber: 1,
    totalEpisodes: 12,
    totalSeasons: 1,
    now: nowBeforeEp9,
  });
  assert.equal(watchProgressRelease.releasedEpisodes, 8);
  assert.equal(watchProgressRelease.isRestricted, true);

  // Verify Seasons & Dubs syncs Hindi, Tamil, Telugu to 8/12 · Airing (NOT 12/12 · Complete)
  const seasons = normalizeDubSeasonBreakdowns(fireflyWithSeededMatrix, nowBeforeEp9);
  assert.equal(seasons.length, 1);

  for (const langName of ['Hindi', 'Tamil', 'Telugu']) {
    const row = seasons[0].languages.find((l) => l.language === langName);
    assert.ok(row, `Expected ${langName} row`);
    assert.equal(row.dubbedEpisodes, 8);
    assert.equal(row.totalEpisodes, 12);
    assert.equal(row.isComplete, false);
    assert.equal(row.liveScheduleStatus, 'airing');
    assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
      text: '8/12 eps · Airing',
      tone: 'ongoing',
    });
  }

  // Verify explicit lower manual partial row stays 4/12 · Partial (never inflated to 8/12)
  const mlRow = seasons[0].languages.find((l) => l.language === 'Malayalam');
  assert.ok(mlRow);
  assert.equal(mlRow.dubbedEpisodes, 4);
  assert.deepEqual(formatSeasonDubEpisodeBadge(mlRow), {
    text: '4/12 eps · Partial',
    tone: 'partial',
  });

  // Also verify catalog fallback (NO dub_matrix rows at all) shows 8/12 · Airing
  const fireflyFallbackOnly = {
    ...fireflyWithSeededMatrix,
    dub_matrix: undefined,
  };
  const fallbackSeasons = normalizeDubSeasonBreakdowns(fireflyFallbackOnly, nowBeforeEp9);
  const fallbackHindi = fallbackSeasons[0].languages.find((l) => l.language === 'Hindi');
  assert.ok(fallbackHindi);
  assert.equal(fallbackHindi.dubbedEpisodes, 8);
  assert.equal(fallbackHindi.totalEpisodes, 12);
  assert.equal(fallbackHindi.isComplete, false);
  assert.deepEqual(formatSeasonDubEpisodeBadge(fallbackHindi), {
    text: '8/12 eps · Airing',
    tone: 'ongoing',
  });
});

test('Multi-season anime (The Apothecary Diaries pattern) keeps S1 & S2 Complete and only marks S3 as 9/12 Airing for matching languages', () => {
  // Saturdays starting 2026-10-17 at 08:00 PM IST:
  // Ep1 Oct 17 .. Ep9 Dec 12 -> on Sunday 2026-12-13 at 10:00 AM IST, exactly 9 of 12 episodes of S3 have aired.
  const nowAfterS3Ep9 = istDate('2026-12-13', 10, 0);

  const apothecaryDiaries = {
    id: 702,
    title: 'The Apothecary Diaries',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 60,
    current_season: 'Season 3',
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll',
    mixed_entries: [
      { type: 'TV Season', seasonNumber: '1', episodes: 24, languages: ['Hindi', 'Tamil', 'Telugu'] },
      { type: 'TV Season', seasonNumber: '2', episodes: 24, languages: ['Hindi', 'Tamil', 'Telugu'] },
      { type: 'TV Season', seasonNumber: '3', episodes: 12, languages: ['Hindi', 'Tamil', 'Telugu'] },
    ],
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G3/apothecary-diaries',
        status: 'Airing',
        seasonLabel: 'S3',
        broadcastDay: 'Saturday',
        broadcastTime: '08:00 PM IST',
        airingStartDate: '2026-10-17',
        languages: ['Hindi', 'Tamil'],
      },
    ],
    dub_matrix: [
      { season_number: 1, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 24, total_episodes: 24, availability_status: 'complete' },
      { season_number: 1, language_code: 'ta', platform_name: 'Crunchyroll', dubbed_episodes: 24, total_episodes: 24, availability_status: 'complete' },
      { season_number: 2, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 24, total_episodes: 24, availability_status: 'complete' },
      { season_number: 2, language_code: 'ta', platform_name: 'Crunchyroll', dubbed_episodes: 24, total_episodes: 24, availability_status: 'complete' },
      { season_number: 3, language_code: 'hi', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
      { season_number: 3, language_code: 'ta', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
      { season_number: 3, language_code: 'te', platform_name: 'Crunchyroll', dubbed_episodes: 12, total_episodes: 12, availability_status: 'complete' },
    ],
  };

  const seasons = normalizeDubSeasonBreakdowns(apothecaryDiaries, nowAfterS3Ep9);
  assert.equal(seasons.length, 3);

  // S1 and S2 MUST stay Complete (24/24)
  for (const completedSeasonIdx of [0, 1]) {
    for (const langName of ['Hindi', 'Tamil']) {
      const row = seasons[completedSeasonIdx].languages.find((l) => l.language === langName);
      assert.ok(row);
      assert.equal(row.isComplete, true);
      assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
        text: '24/24 eps · Complete',
        tone: 'complete',
      });
    }
  }

  // S3 Hindi & Tamil MUST show 9/12 · Airing
  for (const langName of ['Hindi', 'Tamil']) {
    const row = seasons[2].languages.find((l) => l.language === langName);
    assert.ok(row);
    assert.equal(row.dubbedEpisodes, 9);
    assert.equal(row.totalEpisodes, 12);
    assert.equal(row.isComplete, false);
    assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
      text: '9/12 eps · Airing',
      tone: 'ongoing',
    });
  }

  // S3 Telugu was NOT included in the airing Crunchyroll entry's languages -> untouched
  const s3Telugu = seasons[2].languages.find((l) => l.language === 'Telugu');
  assert.ok(s3Telugu);
  assert.deepEqual(formatSeasonDubEpisodeBadge(s3Telugu), {
    text: '12/12 eps · Complete',
    tone: 'complete',
  });
});

test('Upcoming anime shows 0/12 Upcoming for startEpisode=1 and 390/500 Upcoming for continuing startEpisode=391', () => {
  const nowBeforePremiere = istDate('2026-12-13', 12, 0);

  // 1. Brand-new upcoming anime (startEpisode = 1)
  const freshUpcoming = {
    id: 703,
    title: 'Upcoming Simulcast',
    type: 'TV Series',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 12,
    languages: 'Hindi, Tamil',
    platform: 'Crunchyroll',
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G4/upcoming',
        status: 'Upcoming',
        airingStartDate: '2026-12-25',
        broadcastDay: 'Friday',
        broadcastTime: '08:30 PM IST',
        startEpisode: 1,
        languages: ['Hindi', 'Tamil'],
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
    ],
  };

  const upcomingSeasons = normalizeDubSeasonBreakdowns(freshUpcoming, nowBeforePremiere);
  const hiUpcoming = upcomingSeasons[0].languages.find((l) => l.language === 'Hindi');
  assert.ok(hiUpcoming);
  assert.equal(hiUpcoming.dubbedEpisodes, 0);
  assert.equal(hiUpcoming.totalEpisodes, 12);
  assert.equal(hiUpcoming.isComplete, false);
  assert.equal(hiUpcoming.liveScheduleStatus, 'upcoming');
  assert.deepEqual(formatSeasonDubEpisodeBadge(hiUpcoming), {
    text: '0/12 eps · Upcoming',
    tone: 'upcoming',
  });

  // 2. Continuing upcoming entry (startEpisode = 391 out of 500 -> 390/500 · Upcoming)
  const continuingUpcoming = {
    id: 704,
    title: 'Naruto Shippuden',
    type: 'TV Series',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    episodes_count: 500,
    languages: 'Hindi',
    platform: 'Sony YAY!',
    platforms_data: [
      {
        name: 'Sony YAY!',
        url: '',
        status: 'Upcoming',
        airingStartDate: '2026-12-19',
        broadcastDay: 'Daily',
        broadcastTime: '08:00 PM IST',
        startEpisode: 391,
        episodesPerAir: 2,
        languages: ['Hindi'],
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Sony YAY!',
        dubbed_episodes: 500,
        total_episodes: 500,
        availability_status: 'complete',
      },
    ],
  };

  const continuingSeasons = normalizeDubSeasonBreakdowns(continuingUpcoming, nowBeforePremiere);
  const hiContinuing = continuingSeasons[0].languages.find((l) => l.language === 'Hindi');
  assert.ok(hiContinuing);
  assert.equal(hiContinuing.dubbedEpisodes, 390);
  assert.equal(hiContinuing.totalEpisodes, 500);
  assert.equal(hiContinuing.isComplete, false);
  assert.equal(hiContinuing.liveScheduleStatus, 'upcoming');
  assert.deepEqual(formatSeasonDubEpisodeBadge(hiContinuing), {
    text: '390/500 eps · Upcoming',
    tone: 'upcoming',
  });
});

test('Completed anime (finale already aired after broadcast time in IST) stays 12/12 Complete', () => {
  // Finale (Ep 12) airs Friday 2027-01-01 at 09:30 PM IST.
  // Check at 10:00 PM IST after finale has finished airing.
  const nowAfterFinale = istDate('2027-01-01', 22, 0);

  const finishedAnime = {
    id: 705,
    title: 'Firefly Wedding',
    type: 'TV Series',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 12,
    languages: 'Hindi, Tamil',
    platform: 'Crunchyroll',
    platforms_data: [
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/G1/firefly-wedding',
        status: 'Airing',
        broadcastDay: 'Friday',
        broadcastTime: '09:30 PM IST',
        airingStartDate: '2026-10-16',
        languages: ['Hindi', 'Tamil'],
      },
    ],
    dub_matrix: [
      {
        season_number: 1,
        language_code: 'hi',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
      {
        season_number: 1,
        language_code: 'ta',
        platform_name: 'Crunchyroll',
        dubbed_episodes: 12,
        total_episodes: 12,
        availability_status: 'complete',
      },
    ],
  };

  const seasons = normalizeDubSeasonBreakdowns(finishedAnime, nowAfterFinale);
  assert.equal(seasons.length, 1);
  for (const langName of ['Hindi', 'Tamil']) {
    const row = seasons[0].languages.find((l) => l.language === langName);
    assert.ok(row);
    assert.equal(row.isComplete, true);
    assert.equal(row.liveScheduleStatus, undefined);
    assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
      text: '12/12 eps · Complete',
      tone: 'complete',
    });
  }
});
