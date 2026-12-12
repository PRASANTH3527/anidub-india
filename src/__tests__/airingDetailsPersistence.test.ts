import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractPersistedCurrentSeason,
  extractPersistedLiveEpisode,
  stampAiringDetailsIntoJsonFields,
  type NormalizedStreamingPartner,
} from '../utils/dataNormalization';
import { normalizeAnimeRecord } from '../types';
import { getAiringPlatformEntries } from '../utils/ottHub';
import {
  resolveScheduleEpisodeRelease,
  resolveSeasonReleasedEpisodes,
} from '../utils/schedule';

function istDate(isoDate: string, hour24: number, minute: number): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hour24, minute) - 330 * 60 * 1000;
  return new Date(utcMs);
}

test('stampAiringDetailsIntoJsonFields persists currentSeason and liveEpisode across D1 rows without top-level live_episode/current_season columns', () => {
  const partners: NormalizedStreamingPartner[] = [
    {
      name: 'Crunchyroll',
      platform: 'Crunchyroll',
      url: 'https://www.crunchyroll.com/series/test',
      languages: ['Hindi', 'Tamil'],
      status: 'Airing',
      broadcastDay: 'Saturday',
      broadcastTime: '07:00 PM IST',
    },
    {
      name: 'Netflix',
      platform: 'Netflix',
      url: 'https://www.netflix.com/title/123',
      languages: ['Hindi'],
      status: 'Completed',
    },
  ];
  const mixedEntries = [
    {
      type: 'TV Season',
      seasonNumber: '1',
      name: 'Season 1',
      episodes: 12,
      episodeCount: 12,
      languages: ['Hindi', 'Tamil'],
    },
    {
      type: 'TV Season',
      seasonNumber: '2',
      name: 'Season 2',
      episodes: 12,
      episodeCount: 12,
      languages: ['Hindi', 'Tamil'],
    },
  ];

  const stamped = stampAiringDetailsIntoJsonFields({
    partners,
    mixedEntries,
    currentSeason: 'Season 2',
    liveEpisode: 8,
    isAiring: true,
  });

  // Active airing partner receives currentSeason, liveEpisode, and currentEpisode
  assert.equal(stamped.partners[0].currentSeason, 'Season 2');
  assert.equal(stamped.partners[0].liveEpisode, 8);
  assert.equal(stamped.partners[0].currentEpisode, 8);
  // Completed secondary partner is NOT polluted
  assert.equal(stamped.partners[1].liveEpisode, undefined);
  assert.equal(stamped.partners[1].currentEpisode, undefined);

  // Matching season entry inside mixed_entries receives isCurrentSeason & liveEpisode
  assert.equal((stamped.mixedEntries[0] as any).isCurrentSeason, undefined);
  assert.equal((stamped.mixedEntries[0] as any).liveEpisode, undefined);
  assert.equal((stamped.mixedEntries[1] as any).isCurrentSeason, true);
  assert.equal((stamped.mixedEntries[1] as any).currentSeason, 'Season 2');
  assert.equal((stamped.mixedEntries[1] as any).liveEpisode, 8);

  // Simulate Cloudflare D1 row returned AFTER save: NO top-level `live_episode` or `current_season` columns
  const d1RowWithoutExtraColumns = {
    id: 901,
    title: 'Solo Leveling',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    season: 'Season 2',
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    platforms_data: JSON.stringify(stamped.partners),
    streaming_partners: JSON.stringify(stamped.partners),
    mixed_entries: JSON.stringify(stamped.mixedEntries),
  };

  // Must recover "Season 2" and 8 (NEVER reset back to 12!)
  assert.equal(extractPersistedCurrentSeason(d1RowWithoutExtraColumns), 'Season 2');
  assert.equal(extractPersistedLiveEpisode(d1RowWithoutExtraColumns, 'Season 2'), 8);

  // normalizeAnimeRecord exposes current_season & live_episode cleanly for Edit Modal re-open
  const normalized = normalizeAnimeRecord(d1RowWithoutExtraColumns);
  assert.equal(normalized.current_season, 'Season 2');
  assert.equal(normalized.live_episode, 8);
  assert.equal(normalized.liveEpisode, 8);
});

test('extractPersistedLiveEpisode returns null when no liveEpisode/currentEpisode was saved (never falls back to total episodes)', () => {
  const d1RowWithOnlyTotals = {
    id: 902,
    title: 'Brand New Simulcast',
    status: 'Airing',
    episodes_count: 12,
    platforms_data: JSON.stringify([
      {
        name: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/new',
        languages: ['Hindi'],
        status: 'Airing',
      },
    ]),
    mixed_entries: JSON.stringify([
      { type: 'TV Season', seasonNumber: '1', name: 'Season 1', episodes: 12 },
    ]),
  };

  assert.equal(extractPersistedLiveEpisode(d1RowWithOnlyTotals), null);
});

test('Changing Live Episode to 8 syncs with Release Schedule and Watch Progress (locks Eps 9..12 even if dub_matrix has 12)', () => {
  const stamped = stampAiringDetailsIntoJsonFields({
    partners: [
      {
        name: 'Crunchyroll',
        platform: 'Crunchyroll',
        url: 'https://www.crunchyroll.com/series/solo',
        languages: ['Hindi', 'Tamil'],
        status: 'Airing',
        broadcastDay: 'Saturday',
        broadcastTime: '07:00 PM IST',
      },
    ],
    mixedEntries: [
      { type: 'TV Season', seasonNumber: '1', name: 'Season 1', episodes: 12, episodeCount: 12 },
      { type: 'TV Season', seasonNumber: '2', name: 'Season 2', episodes: 12, episodeCount: 12 },
    ],
    currentSeason: 'Season 2',
    liveEpisode: 8,
    isAiring: true,
  });

  // D1 row WITHOUT top-level live_episode/current_season AND with stale auto-synced dub_matrix=12
  const d1Row = {
    id: 903,
    title: 'Solo Leveling',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    season: 'Season 2',
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    platforms_data: JSON.stringify(stamped.partners),
    mixed_entries: JSON.stringify(stamped.mixedEntries),
    dub_matrix: [
      {
        season_number: 2,
        language_code: 'Hindi',
        total_episodes: 12,
        dubbed_episodes: 12,
        availability_status: 'ongoing',
      },
    ],
  };

  // 1. Release Schedule after 07:00 PM IST on Saturday shows S2 • EP 8 / 12 (Live)
  const airingPlatform = getAiringPlatformEntries(d1Row)[0];
  const scheduleAfterDrop = resolveScheduleEpisodeRelease({
    anime: d1Row,
    primaryAiringPlatform: airingPlatform,
    isDaily: false,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now: istDate('2026-12-12', 20, 0),
  });
  assert.equal(scheduleAfterDrop.seasonLabel, 'S2');
  assert.equal(scheduleAfterDrop.episodeNumber, 8);
  assert.equal(scheduleAfterDrop.totalEpisodes, 12);
  assert.equal(scheduleAfterDrop.episodeBadgeText, 'S2 • EP 8 / 12');
  assert.equal(scheduleAfterDrop.statusPillText, 'Live');

  // 2. Watch Progress: Season 1 is unlocked (all 12), Season 2 locks episodes 9..12 (releasedEpisodes = 8)
  const wpSeason1 = resolveSeasonReleasedEpisodes({
    anime: d1Row,
    seasonNumber: 1,
    totalEpisodes: 12,
    totalSeasons: 2,
    now: istDate('2026-12-12', 20, 0),
  });
  assert.equal(wpSeason1.isRestricted, false);
  assert.equal(wpSeason1.releasedEpisodes, 12);

  const wpSeason2 = resolveSeasonReleasedEpisodes({
    anime: d1Row,
    seasonNumber: 2,
    totalEpisodes: 12,
    totalSeasons: 2,
    now: istDate('2026-12-12', 20, 0),
  });
  assert.equal(wpSeason2.isRestricted, true);
  assert.equal(wpSeason2.releasedEpisodes, 8);
  assert.equal(wpSeason2.nextUnlockEpisode, 9);
  assert.equal(wpSeason2.source, 'currentEpisode');
});

test('mixed_entries-only persistence (no platforms_data) still restores liveEpisode and syncs Watch Progress & Schedule', () => {
  const stamped = stampAiringDetailsIntoJsonFields({
    partners: [],
    mixedEntries: [
      { type: 'TV Season', seasonNumber: '1', name: 'Season 1', episodes: 12, episodeCount: 12 },
      { type: 'TV Season', seasonNumber: '2', name: 'Season 2', episodes: 12, episodeCount: 12 },
    ],
    currentSeason: 'Season 2',
    liveEpisode: 6,
    isAiring: true,
  });

  const d1Row = {
    id: 904,
    title: 'Mixed Entries Only Airing',
    status: 'Airing',
    airing_status: 'Airing',
    episodes_count: 24,
    broadcast_day: 'Saturday',
    broadcast_time: '07:00 PM IST',
    mixed_entries: JSON.stringify(stamped.mixedEntries),
  };

  assert.equal(extractPersistedCurrentSeason(d1Row), 'Season 2');
  assert.equal(extractPersistedLiveEpisode(d1Row), 6);

  const wpSeason2 = resolveSeasonReleasedEpisodes({
    anime: d1Row,
    seasonNumber: 2,
    totalEpisodes: 12,
    totalSeasons: 2,
    now: istDate('2026-12-12', 20, 0),
  });
  assert.equal(wpSeason2.isRestricted, true);
  assert.equal(wpSeason2.releasedEpisodes, 6);

  const rel = resolveScheduleEpisodeRelease({
    anime: d1Row,
    verifiedTime: '07:00 PM IST',
    targetDayName: 'Saturday',
    now: istDate('2026-12-12', 20, 0),
  });
  assert.equal(rel.seasonLabel, 'S2');
  assert.equal(rel.episodeNumber, 6);
  assert.equal(rel.episodeBadgeText, 'S2 • EP 6 / 12');
});
