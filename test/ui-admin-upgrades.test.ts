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
  formatSeasonDubEpisodeBadge,
  dubMatrixLanguageCodeToName,
} from '../src/utils/dubProgress';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handleAnimeRoutes } from '../src/server/routes/animeRoutes';
import { handleAdminRoutes } from '../src/server/routes/adminRoutes';
import {
  type CloudflareEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type RouteContext,
  createJsonResponder,
} from '../src/server/routes/shared';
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
  mapIndianDubLanguageToCode,
  extractIndianDubLanguageCodes,
  buildAutoSyncDubMatrixRows,
  autoSyncAnimeDubMatrix,
  autoSyncAnimeDubMatrixBatch,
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
    assert.equal(urlLessEntry.isTvBroadcast, false);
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
    assert.equal(formatWhereToWatchCtaBadge([{ isTvBroadcast: false }]), '1 Platform');
    assert.equal(
      formatWhereToWatchCtaBadge([{ isTvBroadcast: false }, { isTvBroadcast: false }]),
      '2 Platforms'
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

describe('7. anime_dub_matrix End-to-End Wiring (Detail API, 1-Based mixed_entries Slot Mapping & Smart Filter SQL)', () => {
  it('converts lowercase language_code values (ta, hi, te, ml, kn, bn, mr, gu) to readable Indian language names', () => {
    assert.equal(dubMatrixLanguageCodeToName('ta'), 'Tamil');
    assert.equal(dubMatrixLanguageCodeToName('hi'), 'Hindi');
    assert.equal(dubMatrixLanguageCodeToName('te'), 'Telugu');
    assert.equal(dubMatrixLanguageCodeToName('ml'), 'Malayalam');
    assert.equal(dubMatrixLanguageCodeToName('kn'), 'Kannada');
    assert.equal(dubMatrixLanguageCodeToName('bn'), 'Bengali');
    assert.equal(dubMatrixLanguageCodeToName('mr'), 'Marathi');
    assert.equal(dubMatrixLanguageCodeToName('gu'), 'Gujarati');
  });

  it('maps anime.dub_matrix rows onto 5 mixed_entries custom arc slots using 1-based season_number === idx + 1 and formats verified badges', () => {
    const demonSlayerRecord = {
      id: 21,
      title: 'Demon Slayer: Kimetsu no Yaiba',
      type: 'TV Series',
      languages: 'Tamil, Hindi, Telugu',
      platforms: ['Crunchyroll', 'Netflix'],
      mixed_entries: [
        { title: 'Unwavering Resolve Arc', episodes: 26, releaseYear: 2019, entryType: 'TV Season' },
        { title: 'Mugen Train Arc', episodes: 7, releaseYear: 2021, entryType: 'TV Season' },
        { title: 'Entertainment District Arc', episodes: 11, releaseYear: 2021, entryType: 'TV Season' },
        { title: 'Swordsmith Village Arc', episodes: 11, releaseYear: 2023, entryType: 'TV Season' },
        { title: 'Hashira Training Arc', episodes: 8, releaseYear: 2024, entryType: 'TV Season' },
      ],
      dub_matrix: [
        {
          anime_id: '21',
          season_number: 1,
          language_code: 'hi',
          dubbed_episodes: 26,
          total_episodes: 26,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
        },
        {
          anime_id: '21',
          season_number: 1,
          language_code: 'ta',
          dubbed_episodes: 26,
          total_episodes: 26,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
        },
        {
          anime_id: '21',
          season_number: 1,
          language_code: 'te',
          dubbed_episodes: 18,
          total_episodes: 26,
          availability_status: 'partial',
          platform_name: 'Crunchyroll',
        },
        {
          anime_id: '21',
          season_number: 1,
          language_code: 'ml',
          dubbed_episodes: 0,
          total_episodes: 26,
          availability_status: 'announced',
          platform_name: 'Crunchyroll',
        },
        {
          anime_id: '21',
          season_number: 1,
          language_code: 'kn',
          dubbed_episodes: 0,
          total_episodes: 26,
          availability_status: 'unverified',
          platform_name: '',
        },
        {
          anime_id: '21',
          season_number: 5,
          language_code: 'ta',
          dubbed_episodes: 8,
          total_episodes: 8,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
        },
      ],
    };

    const seasons = normalizeDubSeasonBreakdowns(demonSlayerRecord);
    assert.equal(seasons.length, 5);
    assert.equal(seasons[0].seasonNumber, 1);
    assert.equal(seasons[0].displayTitle, 'Unwavering Resolve Arc');
    assert.equal(seasons[0].hasMatrixRows, true);

    const s1Tamil = seasons[0].languages.find((l) => l.language === 'Tamil');
    const s1Telugu = seasons[0].languages.find((l) => l.language === 'Telugu');
    const s1Malayalam = seasons[0].languages.find((l) => l.language === 'Malayalam');
    const s1Kannada = seasons[0].languages.find((l) => l.language === 'Kannada');

    assert.ok(s1Tamil);
    assert.equal(s1Tamil.isVerified, true);
    assert.deepEqual(formatSeasonDubEpisodeBadge(s1Tamil), {
      text: '26/26 eps · Complete',
      tone: 'complete',
    });

    assert.ok(s1Telugu);
    assert.equal(s1Telugu.isVerified, true);
    assert.deepEqual(formatSeasonDubEpisodeBadge(s1Telugu), {
      text: '18/26 eps · Partial',
      tone: 'partial',
    });

    assert.ok(s1Malayalam);
    assert.equal(s1Malayalam.isVerified, true);
    assert.deepEqual(formatSeasonDubEpisodeBadge(s1Malayalam), {
      text: 'Announced',
      tone: 'announced',
    });

    assert.ok(s1Kannada);
    assert.equal(s1Kannada.isVerified, false);
    assert.deepEqual(formatSeasonDubEpisodeBadge(s1Kannada), {
      text: 'Available',
      tone: 'available',
    });

    // Slot 5 (Hashira Training Arc) matched via season_number === 5
    assert.equal(seasons[4].seasonNumber, 5);
    assert.equal(seasons[4].displayTitle, 'Hashira Training Arc');
    assert.equal(seasons[4].hasMatrixRows, true);
    const s5Tamil = seasons[4].languages.find((l) => l.language === 'Tamil');
    assert.ok(s5Tamil);
    assert.equal(s5Tamil.isVerified, true);
    assert.deepEqual(formatSeasonDubEpisodeBadge(s5Tamil), {
      text: '8/8 eps · Complete',
      tone: 'complete',
    });

    // Slot 2 (Mugen Train Arc) has no matrix rows yet -> fallback language pills stay 'Available' and isVerified: false
    assert.equal(seasons[1].seasonNumber, 2);
    assert.equal(seasons[1].displayTitle, 'Mugen Train Arc');
    assert.equal(seasons[1].hasMatrixRows, false);
    for (const row of seasons[1].languages) {
      assert.equal(row.isVerified, false);
      assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
        text: 'Available',
        tone: 'available',
      });
    }
  });

  it('keeps fallback language pills labeled as Available without Verified indicator when anime has NO anime_dub_matrix rows', () => {
    const fallbackAnime = {
      id: 99,
      title: 'Fallback Series',
      type: 'TV Series',
      episodes_count: 12,
      languages: 'Tamil, Hindi, Bengali',
      platforms: ['Crunchyroll'],
    };

    const seasons = normalizeDubSeasonBreakdowns(fallbackAnime);
    assert.equal(seasons.length, 1);
    for (const row of seasons[0].languages) {
      assert.equal(row.isVerified, false);
      assert.deepEqual(formatSeasonDubEpisodeBadge(row), {
        text: 'Available',
        tone: 'available',
      });
    }

    // Client-side smartFilters also respect anime.dub_matrix when present
    const itemsWithMatrix = [
      {
        id: 1,
        title: 'Verified Complete Title',
        platform: 'Crunchyroll',
        languages: 'Tamil, Hindi',
        dub_matrix: [
          {
            anime_id: '1',
            season_number: 1,
            language_code: 'ta',
            dubbed_episodes: 12,
            total_episodes: 12,
            availability_status: 'complete',
          },
        ],
      },
      {
        id: 2,
        title: 'Partial Title',
        platform: 'Crunchyroll',
        languages: 'Tamil, Hindi',
        dub_matrix: [
          {
            anime_id: '2',
            season_number: 1,
            language_code: 'ta',
            dubbed_episodes: 8,
            total_episodes: 12,
            availability_status: 'partial',
          },
        ],
      },
      {
        id: 3,
        title: 'Unverified Matrix Title',
        platform: 'Crunchyroll',
        languages: 'Tamil',
        dub_matrix: [],
      },
    ];

    assert.deepEqual(
      applySmartFilters(itemsWithMatrix, { verifiedOnly: true }).map((i) => i.id),
      [1, 2]
    );
    assert.deepEqual(
      applySmartFilters(itemsWithMatrix, { fullyDubbedOnly: true }).map((i) => i.id),
      [1]
    );
    assert.deepEqual(
      applySmartFilters(itemsWithMatrix, {
        fullyDubbedOnly: true,
        selectedLanguage: 'Hindi',
      }).map((i) => i.id),
      []
    );
  });

  it('returns dub_matrix on GET /api/anime/:id and filters GET /api/anime with verifiedOnly and fullyDubbed SQL EXISTS subqueries on anime_dub_matrix', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        try {
          sqlite.exec(stmt);
        } catch {
          // ignore duplicate column/table in test bootstrap
        }
      }
    }

    const d1: D1DatabaseLike = {
      prepare(sql: string): D1PreparedStatementLike {
        let boundValues: unknown[] = [];
        const stmt: D1PreparedStatementLike = {
          bind(...values: unknown[]) {
            boundValues = values.map((v) => (v === undefined ? null : v));
            return stmt;
          },
          async first<T = Record<string, unknown>>() {
            const row = sqlite.prepare(sql).get(...(boundValues as any[])) as T | undefined;
            return row ?? null;
          },
          async all<T = Record<string, unknown>>() {
            const rows = sqlite.prepare(sql).all(...(boundValues as any[])) as T[];
            return { results: rows };
          },
          async run() {
            const info = sqlite.prepare(sql).run(...(boundValues as any[]));
            return {
              success: true,
              meta: {
                last_row_id: Number(info.lastInsertRowid || 0),
                changes: Number(info.changes || 0),
              },
            };
          },
        };
        return stmt;
      },
      async batch(statements: D1PreparedStatementLike[]) {
        const out = [];
        for (const s of statements) out.push(await s.run());
        return out;
      },
    };

    const callRoute = async (urlPath: string) => {
      const request = new Request(`https://anidub.in${urlPath}`, { method: 'GET' });
      const url = new URL(request.url);
      const env: CloudflareEnv = { DB: d1 };
      const ctx: RouteContext = {
        request,
        env,
        url,
        path: url.pathname,
        method: 'GET',
        jsonResponse: createJsonResponder(request, env),
      };
      const res = await handleAnimeRoutes(ctx);
      assert.ok(res);
      assert.equal(res.status, 200);
      return (await res.json()) as Record<string, any>;
    };

    sqlite.exec(`
      INSERT INTO anime (id, title, slug, cover_image, banner_image, year, rating, popularity, languages, platform, is_published, status, airing_status)
      VALUES
        (201, 'Solo Leveling', 'solo-leveling', 'https://example.com/sl.jpg', 'https://example.com/sl-b.jpg', 2024, 9.2, 500, 'Tamil, Hindi, Telugu', 'Crunchyroll', 1, 'Completed', 'Completed'),
        (202, 'Ongoing Partial Anime', 'ongoing-partial', 'https://example.com/op.jpg', 'https://example.com/op-b.jpg', 2024, 8.8, 420, 'Tamil, Hindi', 'Crunchyroll', 1, 'Ongoing', 'Ongoing'),
        (203, 'Unverified Platform Anime', 'unverified-platform', 'https://example.com/up.jpg', 'https://example.com/up-b.jpg', 2023, 8.5, 380, 'Tamil, Hindi', 'Netflix', 1, 'Completed', 'Completed');

      INSERT INTO anime_dub_matrix (anime_id, season_number, language_code, dubbed_episodes, total_episodes, availability_status, platform_name, source_url)
      VALUES
        ('201', 1, 'ta', 12, 12, 'complete', 'Crunchyroll', 'https://www.crunchyroll.com/series/solo-leveling'),
        ('201', 1, 'hi', 8, 12, 'partial', 'Crunchyroll', 'https://www.crunchyroll.com/series/solo-leveling'),
        ('202', 1, 'ta', 6, 12, 'partial', 'Crunchyroll', 'https://www.crunchyroll.com/series/ongoing-partial');
    `);

    // 1. Detail API returns dub_matrix ordered by season_number ASC, language_code ASC
    const detailPayload = await callRoute('/api/anime/201');
    assert.ok(Array.isArray(detailPayload.dub_matrix));
    assert.equal(detailPayload.dub_matrix.length, 2);
    assert.equal(detailPayload.dub_matrix[0].language_code, 'hi');
    assert.equal(detailPayload.dub_matrix[0].dubbed_episodes, 8);
    assert.equal(detailPayload.dub_matrix[0].availability_status, 'partial');
    assert.equal(detailPayload.dub_matrix[1].language_code, 'ta');
    assert.equal(detailPayload.dub_matrix[1].dubbed_episodes, 12);
    assert.equal(detailPayload.dub_matrix[1].availability_status, 'complete');

    // 2. verifiedOnly checks anime_dub_matrix instead of non-empty anime.platform
    const verifiedRes = await callRoute('/api/anime?verifiedOnly=true');
    const verifiedIds = (verifiedRes.data as any[]).map((a) => a.id).sort();
    assert.deepEqual(verifiedIds, [201, 202]); // 203 has platform='Netflix' but no anime_dub_matrix row

    // 3. fullyDubbed checks anime_dub_matrix complete + dubbed_episodes = total_episodes > 0
    const fullyDubbedRes = await callRoute('/api/anime?fullyDubbed=true');
    const fullyDubbedIds = (fullyDubbedRes.data as any[]).map((a) => a.id);
    assert.deepEqual(fullyDubbedIds, [201]);

    // 4. Combining fullyDubbed + language filter checks m.language_code in the EXISTS subquery
    const fullyDubbedTamil = await callRoute('/api/anime?fullyDubbed=true&language=Tamil');
    assert.deepEqual(
      (fullyDubbedTamil.data as any[]).map((a) => a.id),
      [201]
    );

    const fullyDubbedHindi = await callRoute('/api/anime?fullyDubbed=true&language=Hindi');
    assert.deepEqual(
      (fullyDubbedHindi.data as any[]).map((a) => a.id),
      [] // 201 is only partial (8/12) in Hindi!
    );
  });
});

describe('8. Non-Destructive anime_dub_matrix Auto-Sync Helper & Admin Write Paths', () => {
  it('maps only recognized Indian language names (case-insensitive) to lowercase 2-letter codes and ignores non-Indian tags', () => {
    assert.equal(mapIndianDubLanguageToCode('Tamil'), 'ta');
    assert.equal(mapIndianDubLanguageToCode('HINDI'), 'hi');
    assert.equal(mapIndianDubLanguageToCode('telugu'), 'te');
    assert.equal(mapIndianDubLanguageToCode('Malayalam'), 'ml');
    assert.equal(mapIndianDubLanguageToCode('Kannada'), 'kn');
    assert.equal(mapIndianDubLanguageToCode('Bengali'), 'bn');
    assert.equal(mapIndianDubLanguageToCode('Marathi'), 'mr');
    assert.equal(mapIndianDubLanguageToCode('Gujarati'), 'gu');
    assert.equal(mapIndianDubLanguageToCode('Japanese'), null);
    assert.equal(mapIndianDubLanguageToCode('English'), null);
    assert.equal(mapIndianDubLanguageToCode('Korean'), null);

    assert.deepEqual(
      extractIndianDubLanguageCodes('Tamil, Hindi | Japanese, English, Telugu, Bengali, Tamil'),
      ['ta', 'hi', 'te', 'bn']
    );
  });

  it('builds 1-based season dub matrix rows for Completed/Finished/Movie vs Ongoing/Airing/Upcoming records with fallback to season 1', () => {
    // 1. Completed multi-season anime with mixed_entries
    const completedRows = buildAutoSyncDubMatrixRows(
      {
        id: 501,
        type: 'TV Series',
        status: 'Completed',
        platform: 'Crunchyroll | Netflix',
        platforms_data: JSON.stringify([{ name: 'Crunchyroll', url: 'https://www.crunchyroll.com/series/G501' }]),
        mixed_entries: JSON.stringify([
          { name: 'Season 1', episodes: 24, languages: ['Tamil', 'Hindi', 'Japanese'] },
          { name: 'Mugen Train Arc', episodeCount: 7, languages: 'Tamil, Telugu, Malayalam' },
        ]),
      },
      { verifiedAt: '2026-12-05' }
    );

    assert.equal(completedRows.length, 5);
    assert.deepEqual(
      completedRows.map((r) => ({
        anime_id: r.anime_id,
        season_number: r.season_number,
        language_code: r.language_code,
        dubbed_episodes: r.dubbed_episodes,
        total_episodes: r.total_episodes,
        availability_status: r.availability_status,
        platform_name: r.platform_name,
        source_url: r.source_url,
        region: r.region,
        evidence_note: r.evidence_note,
        verified_at: r.verified_at,
        verified_by: r.verified_by,
      })),
      [
        {
          anime_id: '501',
          season_number: 1,
          language_code: 'ta',
          dubbed_episodes: 24,
          total_episodes: 24,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
          source_url: 'https://www.crunchyroll.com/series/G501',
          region: 'IN',
          evidence_note: 'Auto-synced from admin catalog entry',
          verified_at: '2026-12-05',
          verified_by: 'admin',
        },
        {
          anime_id: '501',
          season_number: 1,
          language_code: 'hi',
          dubbed_episodes: 24,
          total_episodes: 24,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
          source_url: 'https://www.crunchyroll.com/series/G501',
          region: 'IN',
          evidence_note: 'Auto-synced from admin catalog entry',
          verified_at: '2026-12-05',
          verified_by: 'admin',
        },
        {
          anime_id: '501',
          season_number: 2,
          language_code: 'ta',
          dubbed_episodes: 7,
          total_episodes: 7,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
          source_url: 'https://www.crunchyroll.com/series/G501',
          region: 'IN',
          evidence_note: 'Auto-synced from admin catalog entry',
          verified_at: '2026-12-05',
          verified_by: 'admin',
        },
        {
          anime_id: '501',
          season_number: 2,
          language_code: 'te',
          dubbed_episodes: 7,
          total_episodes: 7,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
          source_url: 'https://www.crunchyroll.com/series/G501',
          region: 'IN',
          evidence_note: 'Auto-synced from admin catalog entry',
          verified_at: '2026-12-05',
          verified_by: 'admin',
        },
        {
          anime_id: '501',
          season_number: 2,
          language_code: 'ml',
          dubbed_episodes: 7,
          total_episodes: 7,
          availability_status: 'complete',
          platform_name: 'Crunchyroll',
          source_url: 'https://www.crunchyroll.com/series/G501',
          region: 'IN',
          evidence_note: 'Auto-synced from admin catalog entry',
          verified_at: '2026-12-05',
          verified_by: 'admin',
        },
      ]
    );

    // 2. Ongoing anime without mixed_entries falls back to season 1 and sets partial + dubbed_episodes = null
    const ongoingRows = buildAutoSyncDubMatrixRows(
      {
        id: 502,
        type: 'TV Series',
        status: 'Ongoing',
        airing_status: 'Currently Airing',
        languages: 'Tamil, Kannada, Marathi, Gujarati',
        episodes_count: 12,
        platform: 'JioCinema',
        watch_url: 'https://www.jiocinema.com/tv-shows/502',
        mixed_entries: '[]',
      },
      { verifiedAt: '2026-12-05' }
    );
    assert.equal(ongoingRows.length, 4);
    for (const row of ongoingRows) {
      assert.equal(row.season_number, 1);
      assert.equal(row.availability_status, 'partial');
      assert.equal(row.dubbed_episodes, null);
      assert.equal(row.total_episodes, 12);
      assert.equal(row.platform_name, 'JioCinema');
      assert.equal(row.source_url, 'https://www.jiocinema.com/tv-shows/502');
    }

    // 3. Movie always defaults to complete with min 1 episode
    const movieRows = buildAutoSyncDubMatrixRows(
      {
        id: 503,
        type: 'Anime Movie',
        status: 'Ongoing',
        languages: 'Hindi, Tamil',
        episodes_count: 0,
        platform: 'Netflix',
      },
      { verifiedAt: '2026-12-05' }
    );
    assert.equal(movieRows.length, 2);
    assert.equal(movieRows[0].availability_status, 'complete');
    assert.equal(movieRows[0].total_episodes, 1);
    assert.equal(movieRows[0].dubbed_episodes, 1);
  });

  it('auto-syncs non-destructively via ON CONFLICT DO NOTHING across create, edit, approval, and bulk CSV import endpoints', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
      for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
        try {
          sqlite.exec(stmt);
        } catch {
          // ignore duplicate column/table in test bootstrap
        }
      }
    }

    const d1: D1DatabaseLike = {
      prepare(sql: string) {
        let boundValues: unknown[] = [];
        const stmt: D1PreparedStatementLike = {
          bind(...values: unknown[]) {
            boundValues = values.map((v) => (v === undefined ? null : v));
            return stmt;
          },
          async all<T = Record<string, unknown>>() {
            const rows = sqlite.prepare(sql).all(...(boundValues as any[])) as T[];
            return { results: rows, success: true };
          },
          async first<T = Record<string, unknown>>(colName?: string) {
            const row = sqlite.prepare(sql).get(...(boundValues as any[])) as Record<string, unknown> | undefined;
            if (!row) return null;
            if (colName) return (row[colName] as T) ?? null;
            return row as T;
          },
          async run() {
            const info = sqlite.prepare(sql).run(...(boundValues as any[]));
            return {
              success: true,
              meta: {
                last_row_id: Number(info.lastInsertRowid || 0),
                changes: Number(info.changes || 0),
              },
            };
          },
        };
        return stmt;
      },
      async batch(statements: D1PreparedStatementLike[]) {
        const out = [];
        for (const s of statements) out.push(await s.run());
        return out;
      },
    };

    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const nowSec = Math.floor(Date.now() / 1000);
    const jwtHeader = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
    ).toString('base64url');
    const jwtPayload = Buffer.from(
      JSON.stringify({
        sub: 'user_admin_sync_test',
        sid: 'sess_admin_sync_test',
        azp: 'https://anidub.in',
        email: 'admin@anidub.in',
        role: 'admin',
        exp: nowSec + 300,
        iat: nowSec - 10,
        nbf: nowSec - 10,
      })
    ).toString('base64url');
    const jwtUnsigned = `${jwtHeader}.${jwtPayload}`;
    const jwtSignature = crypto
      .sign('RSA-SHA256', Buffer.from(jwtUnsigned), privateKey)
      .toString('base64url');
    const adminToken = `${jwtUnsigned}.${jwtSignature}`;

    const env: CloudflareEnv = {
      DB: d1,
      ADMIN_EMAIL: 'admin@anidub.in',
      CLERK_JWT_KEY: publicKey,
    };

    const callEndpoint = async (
      handler: (ctx: RouteContext) => Promise<Response | null>,
      urlPath: string,
      method: string,
      body?: Record<string, unknown>
    ) => {
      const request = new Request(`https://anidub.in${urlPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const url = new URL(request.url);
      const ctx: RouteContext = {
        request,
        env,
        url,
        path: url.pathname,
        method,
        jsonResponse: createJsonResponder(request, env),
      };
      const res = await handler(ctx);
      assert.ok(res);
      return { status: res.status, data: (await res.json()) as Record<string, any> };
    };

    // A. POST /api/anime creates anime and auto-syncs anime_dub_matrix rows
    const createRes = await callEndpoint(handleAnimeRoutes, '/api/anime', 'POST', {
      title: 'Dandadan',
      type: 'TV Series',
      status: 'Completed',
      airing_status: 'Completed',
      languages: 'Tamil, Hindi, Telugu, Japanese',
      platform: 'Crunchyroll | Netflix',
      watch_url: 'https://www.crunchyroll.com/series/dandadan',
      episodes_count: 12,
      is_published: 1,
      submission_status: 'approved',
      mixed_entries: [
        { name: 'Season 1', episodes: 12, languages: ['Tamil', 'Hindi', 'Telugu'] },
      ],
    });
    assert.equal(createRes.status, 201);
    const createdId = String(createRes.data.id);

    const createdMatrix = sqlite
      .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY language_code ASC')
      .all(createdId) as Record<string, any>[];
    assert.equal(createdMatrix.length, 3);
    assert.deepEqual(
      createdMatrix.map((r) => [r.language_code, r.dubbed_episodes, r.total_episodes, r.availability_status, r.platform_name]),
      [
        ['hi', 12, 12, 'complete', 'Crunchyroll'],
        ['ta', 12, 12, 'complete', 'Crunchyroll'],
        ['te', 12, 12, 'complete', 'Crunchyroll'],
      ]
    );

    // B. Simulate a manual Admin Dub Matrix edit on 'hi' (changing dubbed_episodes to 9, partial, custom note)
    sqlite
      .prepare(
        `UPDATE anime_dub_matrix
         SET dubbed_episodes = 9, availability_status = 'partial', evidence_note = 'Manually verified by admin'
         WHERE anime_id = ? AND season_number = 1 AND language_code = 'hi' AND platform_name = 'Crunchyroll'`
      )
      .run(createdId);

    // C. PUT /api/anime/:id adds Malayalam ('ml') and Season 2 ('ta', 'hi') without overwriting manually edited Season 1 'hi'
    const updateRes = await callEndpoint(handleAnimeRoutes, `/api/anime/${createdId}`, 'PUT', {
      status: 'Completed',
      airing_status: 'Completed',
      languages: 'Tamil, Hindi, Telugu, Malayalam',
      platform: 'Crunchyroll | Netflix',
      mixed_entries: [
        { name: 'Season 1', episodes: 12, languages: ['Tamil', 'Hindi', 'Telugu', 'Malayalam'] },
        { name: 'Season 2', episodes: 10, languages: ['Tamil', 'Hindi'] },
      ],
    });
    assert.equal(updateRes.status, 200);

    const updatedMatrix = sqlite
      .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY season_number ASC, language_code ASC')
      .all(createdId) as Record<string, any>[];
    assert.equal(updatedMatrix.length, 6);

    const manualHiRow = updatedMatrix.find((r) => r.season_number === 1 && r.language_code === 'hi');
    assert.ok(manualHiRow);
    assert.equal(manualHiRow.dubbed_episodes, 9, 'Manual edit on Season 1 Hindi must NOT be overwritten');
    assert.equal(manualHiRow.availability_status, 'partial');
    assert.equal(manualHiRow.evidence_note, 'Manually verified by admin');

    const newMlRow = updatedMatrix.find((r) => r.season_number === 1 && r.language_code === 'ml');
    assert.ok(newMlRow);
    assert.equal(newMlRow.dubbed_episodes, 12);
    assert.equal(newMlRow.availability_status, 'complete');
    assert.equal(newMlRow.evidence_note, 'Auto-synced from admin catalog entry');

    const s2Rows = updatedMatrix.filter((r) => r.season_number === 2);
    assert.equal(s2Rows.length, 2);
    assert.equal(s2Rows[0].dubbed_episodes, 10);

    // D. POST /api/admin/approve/:id auto-syncs when a pending submission is approved
    sqlite.exec(`
      INSERT INTO anime (id, title, slug, cover_image, banner_image, genres, type, status, airing_status, languages, platform, watch_url, episodes_count, is_published, submissionStatus)
      VALUES (777, 'Pending Submission Anime', 'pending-sub-anime', 'https://example.com/p.jpg', 'https://example.com/pb.jpg', 'Action', 'TV Series', 'Ongoing', 'Ongoing', 'Tamil, Bengali', 'Muse India', 'https://youtube.com/muse', 24, 0, 'pending');
    `);
    const approveRes = await callEndpoint(handleAdminRoutes, '/api/admin/approve/777', 'POST', {
      status: 'Ongoing',
    });
    assert.equal(approveRes.status, 200);

    const approvedMatrix = sqlite
      .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY language_code ASC')
      .all('777') as Record<string, any>[];
    assert.equal(approvedMatrix.length, 2);
    assert.deepEqual(
      approvedMatrix.map((r) => [r.language_code, r.dubbed_episodes, r.total_episodes, r.availability_status, r.platform_name]),
      [
        ['bn', null, 24, 'partial', 'Muse India'],
        ['ta', null, 24, 'partial', 'Muse India'],
      ]
    );

    // E. POST /api/admin/import-csv auto-syncs all imported records in batch
    const csvRes = await callEndpoint(handleAdminRoutes, '/api/admin/import-csv', 'POST', {
      animeList: [
        {
          title: 'CSV Movie Import 1',
          type: 'Movie',
          status: 'Completed',
          languages: 'Tamil, Hindi, Kannada',
          platform: 'Netflix',
          watch_url: 'https://netflix.com/title/1',
          episodes_count: 1,
        },
        {
          title: 'CSV Ongoing Import 2',
          type: 'TV Series',
          status: 'Ongoing',
          languages: 'Telugu, Marathi, Gujarati',
          platform: 'Crunchyroll',
          watch_url: 'https://crunchyroll.com/series/2',
          episodes_count: 13,
        },
      ],
    });
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.data.imported, 2);

    const importedMovies = sqlite
      .prepare("SELECT id FROM anime WHERE title = 'CSV Movie Import 1'")
      .get() as { id: number };
    const importedSeries = sqlite
      .prepare("SELECT id FROM anime WHERE title = 'CSV Ongoing Import 2'")
      .get() as { id: number };

    const movieMatrix = sqlite
      .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY language_code ASC')
      .all(String(importedMovies.id)) as Record<string, any>[];
    assert.equal(movieMatrix.length, 3);
    assert.deepEqual(
      movieMatrix.map((r) => [r.language_code, r.dubbed_episodes, r.total_episodes, r.availability_status]),
      [
        ['hi', 1, 1, 'complete'],
        ['kn', 1, 1, 'complete'],
        ['ta', 1, 1, 'complete'],
      ]
    );

    const seriesMatrix = sqlite
      .prepare('SELECT * FROM anime_dub_matrix WHERE anime_id = ? ORDER BY language_code ASC')
      .all(String(importedSeries.id)) as Record<string, any>[];
    assert.equal(seriesMatrix.length, 3);
    assert.deepEqual(
      seriesMatrix.map((r) => [r.language_code, r.dubbed_episodes, r.total_episodes, r.availability_status]),
      [
        ['gu', null, 13, 'partial'],
        ['mr', null, 13, 'partial'],
        ['te', null, 13, 'partial'],
      ]
    );
  });
});



