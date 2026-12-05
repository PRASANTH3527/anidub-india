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
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handleAnimeRoutes } from '../src/server/routes/animeRoutes';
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


