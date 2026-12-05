import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  resolveAnimeContentMode,
  isMovieContent,
  formatMinutesToRuntime,
  extractMovieRuntimeLabel,
  normalizeSeasonEntryType,
  formatSeasonEntryDisplayTitle,
} from '../src/utils/animeContentType';
import {
  buildDubProgressBreakdown,
  normalizeDubSeasonBreakdowns,
} from '../src/utils/dubProgress';
import {
  isTvBroadcastOnly,
  isTvBroadcastPlatformName,
  hasValidExternalStreamUrl,
  resolvePlatformWatchEntry,
  formatWhereToWatchCtaBadge,
} from '../src/utils/ottHub';
import {
  applySmartFilters,
  buildActiveFilterChips,
} from '../src/utils/smartFilters';
import {
  runAdminEditorCrossFieldChecks,
  buildStructuredReportDescription,
  parseCorrectionReportMetadata,
} from '../src/utils/adminOpsPro';

describe('1. Content-Type Specific Details Layout Helpers', () => {
  it('resolves Movie, Special/OVA, and TV Series modes accurately', () => {
    assert.equal(resolveAnimeContentMode({ type: 'Movie' }), 'movie');
    assert.equal(resolveAnimeContentMode({ type: 'Anime Film' }), 'movie');
    assert.equal(isMovieContent({ type: 'Movie' }), true);
    assert.equal(resolveAnimeContentMode({ type: 'OVA' }), 'special');
    assert.equal(resolveAnimeContentMode({ type: 'OVA/Special' }), 'special');
    assert.equal(resolveAnimeContentMode({ type: 'TV Series' }), 'tv');
    assert.equal(isMovieContent({ type: 'TV Series' }), false);
  });

  it('extracts movie runtime cleanly and never returns Season 1 - 1 episode', () => {
    assert.equal(formatMinutesToRuntime(117), '1h 57m');
    assert.equal(formatMinutesToRuntime(60), '1h');
    assert.equal(formatMinutesToRuntime(45), '45 min');
    assert.equal(extractMovieRuntimeLabel({ runtime_minutes: 105 }), '1h 45m');
    assert.equal(extractMovieRuntimeLabel({ duration: '112 min' }), '1h 52m');
    assert.equal(
      extractMovieRuntimeLabel({ season_episode_count: 'Season 1 - 1 episode' }),
      null
    );
    assert.equal(
      extractMovieRuntimeLabel({ season_episode_count: '2h 1m' }),
      '2h 1m'
    );
  });
});

describe('2. Seasons, Arcs & Side Story Support', () => {
  it('normalizes entry types and formats custom display titles instead of raw Season N', () => {
    assert.equal(normalizeSeasonEntryType('Side Story'), 'Side Story');
    assert.equal(normalizeSeasonEntryType('OVA'), 'OVA');
    assert.equal(normalizeSeasonEntryType('Special'), 'Special');
    assert.equal(normalizeSeasonEntryType('Season'), 'TV Season');

    assert.equal(
      formatSeasonEntryDisplayTitle(
        { displayTitle: 'Unwavering Resolve Arc', entryType: 'TV Season', seasonNumber: 1 },
        1
      ),
      'Unwavering Resolve Arc'
    );
    assert.equal(
      formatSeasonEntryDisplayTitle(
        { entryType: 'Side Story', name: 'Season 1' },
        2
      ),
      'Side Story'
    );
  });

  it('preserves custom displayTitle, entryType, and releaseYear in dub breakdowns', () => {
    const anime = {
      title: 'Demon Slayer',
      type: 'TV Series',
      languages: 'Hindi, Tamil, Telugu',
      mixed_entries: [
        {
          type: 'TV Season',
          entryType: 'TV Season',
          name: 'Season 1',
          displayTitle: 'Unwavering Resolve Arc',
          releaseYear: 2019,
          episodes: 26,
          languages: ['Hindi', 'Tamil', 'Telugu'],
        },
        {
          type: 'Side Story',
          entryType: 'Side Story',
          name: 'Mugen Train TV',
          displayTitle: 'Mugen Train Arc',
          releaseYear: 2021,
          episodes: 7,
          languages: ['Hindi', 'Tamil'],
        },
      ],
    };

    const breakdown = buildDubProgressBreakdown(anime);
    assert.equal(breakdown.seasons.length, 2);
    assert.equal(breakdown.seasons[0].displayTitle, 'Unwavering Resolve Arc');
    assert.equal(breakdown.seasons[0].entryType, 'TV Season');
    assert.equal(breakdown.seasons[0].releaseYear, 2019);
    assert.equal(breakdown.seasons[1].displayTitle, 'Mugen Train Arc');
    assert.equal(breakdown.seasons[1].entryType, 'Side Story');
    assert.equal(breakdown.seasons[1].releaseYear, 2021);

    const normalized = normalizeDubSeasonBreakdowns(anime);
    assert.equal(normalized.length, 2);
    assert.equal(normalized[0].displayTitle, 'Unwavering Resolve Arc');
    assert.equal(normalized[1].entryType, 'Side Story');
    assert.equal(normalized[1].releaseYear, 2021);
  });
});

describe('3. Essential Catalog Filters (TV Series, Movies, Free Official Streaming, TV Broadcast Only)', () => {
  const sampleCatalog = [
    {
      id: 1,
      title: 'Jujutsu Kaisen',
      type: 'TV Series',
      platform: 'Crunchyroll | Netflix',
      languages: 'Hindi, Tamil',
    },
    {
      id: 2,
      title: 'Suzume',
      type: 'Movie',
      platform: 'Crunchyroll',
      languages: 'Hindi, Tamil, Telugu',
    },
    {
      id: 3,
      title: 'Spy x Family',
      type: 'TV Series',
      platform: 'Muse India (YouTube)',
      languages: 'Hindi',
    },
    {
      id: 4,
      title: 'Naruto Classic',
      type: 'TV Series',
      platform: 'Sony YAY!',
      languages: 'Hindi, Tamil, Telugu, Malayalam, Bengali',
    },
    {
      id: 5,
      title: 'Shinchan Classic',
      type: 'TV Series',
      platform: 'Hungama TV | Sony YAY!',
      languages: 'Hindi, Tamil',
    },
    {
      id: 6,
      title: 'Dragon Ball Super',
      type: 'TV Series',
      platform: 'Cartoon Network India | Crunchyroll',
      languages: 'Hindi, Tamil, Telugu',
    },
  ];

  it('detects TV Broadcast Only strictly when all platforms are TV channels', () => {
    assert.equal(isTvBroadcastOnly(sampleCatalog[3]), true);
    assert.equal(isTvBroadcastOnly(sampleCatalog[4]), true);
    assert.equal(isTvBroadcastOnly(sampleCatalog[5]), false); // Also on Crunchyroll OTT
    assert.equal(isTvBroadcastOnly(sampleCatalog[0]), false);
    assert.equal(isTvBroadcastOnly({ platform: '' }), false);
  });

  it('filters catalog accurately for TV Series, Movies, Free Official Streaming, and TV Broadcast Only', () => {
    const movies = applySmartFilters(sampleCatalog, { type: 'Movie' });
    assert.deepEqual(movies.map((a) => a.id), [2]);

    const freeStreaming = applySmartFilters(sampleCatalog, { freeLegalOnly: true });
    assert.deepEqual(freeStreaming.map((a) => a.id), [3]);

    const tvBroadcast = applySmartFilters(sampleCatalog, { tvBroadcastOnly: true });
    assert.deepEqual(tvBroadcast.map((a) => a.id), [4, 5]);
  });

  it('emits clean active filter chips for Free Official Streaming and TV Broadcast Only', () => {
    const chips = buildActiveFilterChips({
      freeLegalOnly: true,
      tvBroadcastOnly: true,
    });
    assert.equal(chips.some((c) => c.label === 'Free Official Streaming'), true);
    assert.equal(chips.some((c) => c.label === 'TV Broadcast Only'), true);
  });
});

describe('4. Admin Editor Cross-Field Auto-Checks', () => {
  it('flags platform name vs URL domain mismatch', () => {
    const warnings = runAdminEditorCrossFieldChecks({
      title: 'Solo Leveling',
      slug: 'solo-leveling',
      primaryPlatform: 'Crunchyroll',
      watchUrl: 'https://www.netflix.com/title/81749761',
    });
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].code, 'platform_url_mismatch');
    assert.equal(warnings[0].tab, 'dubs');
    assert.match(warnings[0].message, /Crunchyroll/i);
    assert.match(warnings[0].message, /netflix\.com/i);
  });

  it('does not flag when platform and URL domain match', () => {
    const warnings = runAdminEditorCrossFieldChecks({
      title: 'Solo Leveling',
      slug: 'solo-leveling',
      primaryPlatform: 'Crunchyroll',
      watchUrl: 'https://www.crunchyroll.com/series/GDKHZEJ0K/solo-leveling',
    });
    assert.equal(warnings.length, 0);
  });

  it('flags title vs URL slug mismatch', () => {
    const warnings = runAdminEditorCrossFieldChecks({
      title: 'Attack on Titan',
      slug: 'demon-slayer-kimetsu',
    });
    assert.equal(warnings.some((w) => w.code === 'title_slug_mismatch'), true);
    assert.equal(warnings[0].tab, 'identity');
  });

  it('detects duplicate season entries and duplicate catalog movies', () => {
    const warnings = runAdminEditorCrossFieldChecks({
      animeId: 999,
      title: 'Suzume',
      slug: 'suzume',
      type: 'Movie',
      seasonEntries: [
        { type: 'TV Season', displayTitle: 'Unwavering Resolve Arc' },
        { type: 'TV Season', displayTitle: 'Unwavering Resolve Arc' },
      ],
      existingCatalog: [
        { id: 42, title: 'Suzume', slug: 'suzume', type: 'Movie' },
      ],
    });
    const dupCodes = warnings.filter((w) => w.code === 'duplicate_entry');
    assert.equal(dupCodes.length, 2);
    assert.equal(dupCodes.some((w) => w.tab === 'seasons'), true);
    assert.equal(dupCodes.some((w) => w.tab === 'identity'), true);
  });
});

describe('5. Structured Correction Report Metadata (ReportModal -> Admin Moderation Inbox)', () => {
  it('serializes and parses affected field, season, language, and source URL cleanly', () => {
    const serialized = buildStructuredReportDescription({
      description: 'Tamil dub now has all 13 episodes on Crunchyroll India.',
      field: 'Dub Language',
      season: 'Unwavering Resolve Arc',
      language: 'Tamil',
      sourceUrl: 'https://www.crunchyroll.com/series/GY5P48XEY',
    });

    const parsed = parseCorrectionReportMetadata({
      issue_type: 'Dub Language',
      description: serialized,
    });

    assert.equal(parsed.field, 'Dub Language');
    assert.equal(parsed.season, 'Unwavering Resolve Arc');
    assert.equal(parsed.language, 'Tamil');
    assert.equal(parsed.sourceUrl, 'https://www.crunchyroll.com/series/GY5P48XEY');
    assert.equal(parsed.cleanDescription, 'Tamil dub now has all 13 episodes on Crunchyroll India.');
  });
});

describe('6. TV Broadcast Channel Handling (No Watch URL Required)', () => {
  it('detects all major Indian TV channels and explicit TV Broadcast markers', () => {
    for (const ch of [
      'Cartoon Network India',
      'Hungama TV',
      'Super Hungama',
      'Sony YAY!',
      'Pogo',
      'Disney Channel',
      'Sonic',
      'Marvel HQ',
      'ETV Bal Bharat',
      'Regional TV Broadcast',
    ]) {
      assert.equal(isTvBroadcastPlatformName(ch), true, `Expected ${ch} to be TV Broadcast`);
    }
    assert.equal(isTvBroadcastPlatformName('Crunchyroll'), false);
    assert.equal(isTvBroadcastPlatformName('Netflix'), false);
    assert.equal(isTvBroadcastPlatformName('Sony LIV'), false);
  });

  it('resolves TV channels and URL-less entries as non-clickable TV Broadcast entries while preserving valid OTT links', () => {
    assert.equal(hasValidExternalStreamUrl('https://www.crunchyroll.com/series/123'), true);
    assert.equal(hasValidExternalStreamUrl(''), false);
    assert.equal(hasValidExternalStreamUrl('not-a-url'), false);

    const cnEntry = resolvePlatformWatchEntry('Cartoon Network India', {
      platform: 'Cartoon Network India',
      watch_url: '',
      streamingLinks: {},
    });
    assert.equal(cnEntry.isTvBroadcast, true);
    assert.equal(cnEntry.directUrl, null);

    const urlLessEntry = resolvePlatformWatchEntry('Custom Regional Channel', {
      platform: 'Custom Regional Channel',
      watch_url: '',
      streamingLinks: {},
    });
    assert.equal(urlLessEntry.isTvBroadcast, true);
    assert.equal(urlLessEntry.directUrl, null);

    const crEntry = resolvePlatformWatchEntry('Crunchyroll', {
      platform: 'Crunchyroll',
      watch_url: 'https://www.crunchyroll.com/series/GY5P48XEY',
      streamingLinks: {},
    });
    assert.equal(crEntry.isTvBroadcast, false);
    assert.equal(crEntry.directUrl, 'https://www.crunchyroll.com/series/GY5P48XEY');

    const mixedAnime = {
      platform: 'Sony YAY! | Crunchyroll',
      platforms_data: [
        { name: 'Sony YAY!', url: '' },
        { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/GY9PJ5KWR' },
      ],
    };
    const sonyYay = resolvePlatformWatchEntry('Sony YAY!', mixedAnime, ['Sony YAY!', 'Crunchyroll']);
    const crMixed = resolvePlatformWatchEntry('Crunchyroll', mixedAnime, ['Sony YAY!', 'Crunchyroll']);
    assert.equal(sonyYay.isTvBroadcast, true);
    assert.equal(crMixed.isTvBroadcast, false);
    assert.equal(crMixed.directUrl, 'https://www.crunchyroll.com/series/GY9PJ5KWR');
  });

  it('formats hero Where to Watch CTA badge accurately for TV-only, OTT-only, and mixed platforms', () => {
    assert.equal(formatWhereToWatchCtaBadge([{ isTvBroadcast: true }]), '1 TV Channel');
    assert.equal(
      formatWhereToWatchCtaBadge([{ isTvBroadcast: true }, { isTvBroadcast: true }]),
      '2 TV Channels'
    );
    assert.equal(formatWhereToWatchCtaBadge([{ isTvBroadcast: false }]), '1 OTT');
    assert.equal(
      formatWhereToWatchCtaBadge([{ isTvBroadcast: false }, { isTvBroadcast: false }]),
      '2 OTT'
    );
    assert.equal(
      formatWhereToWatchCtaBadge([{ isTvBroadcast: true }, { isTvBroadcast: false }]),
      '2 Platforms'
    );
    assert.equal(formatWhereToWatchCtaBadge([]), null);
  });

  it('skips platform URL mismatch warnings for TV broadcast channels with blank URLs in Admin Editor', () => {
    const warnings = runAdminEditorCrossFieldChecks({
      title: 'Shinchan Classic',
      slug: 'shinchan-classic',
      primaryPlatform: 'Hungama TV',
      watchUrl: '',
      partners: [
        { name: 'Cartoon Network India', url: '' },
        { name: 'Sony YAY!', url: '' },
      ],
    });
    assert.equal(warnings.length, 0);
  });
});

