import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LINEAR_TV_BROADCAST_CHANNELS,
  isLinearTvBroadcastChannel,
  resolvePlatformWatchEntry,
  resolveAllPlatformWatchEntries,
  formatWhereToWatchCtaBadge,
  isLanguageOnlyPlatformSubLabel,
  resolveWhereToWatchHeaderSubLabel,
} from '../utils/ottHub';
import {
  buildDubProgressBreakdown,
  normalizeDubSeasonBreakdowns,
  formatSeasonDubEpisodeBadge,
  getDubAvailabilityStatusPriority,
} from '../utils/dubProgress';
import { filterIndianDubLanguages, isNonIndianDubLanguage } from '../utils/languages';
import { buildIndianDubIntelligenceCards } from '../utils/animeDetailIntelligence';

describe('Anime Detail — Where to Watch & Seasons & Dubs Bug Fixes', () => {
  it('1. Only marks explicit linear TV channel allowlist as TV Broadcast (never OTT/YouTube with empty url)', () => {
    const allowedTvChannels = [
      'Cartoon Network India',
      'Sony YAY!',
      'Sony YAY',
      'Sony Aath',
      'Hungama TV',
      'Pogo',
      'ETV Bal Bharat',
      'Tata Play Anime Local',
      'Indian Theatrical',
      'CARTOON NETWORK INDIA',
      'tata play anime local',
    ];
    for (const ch of allowedTvChannels) {
      assert.equal(
        isLinearTvBroadcastChannel(ch),
        true,
        `Expected "${ch}" to be classified as a linear TV broadcast channel`
      );
      const entry = resolvePlatformWatchEntry(ch, {
        platforms_data: [{ name: ch, url: '', languages: ['Hindi'] }],
      });
      assert.equal(entry.isTvBroadcast, true, `Expected "${ch}" watch entry isTvBroadcast=true`);
      assert.equal(entry.hasValidUrl, false);
      assert.equal(entry.directUrl, null);
    }

    assert.equal(LINEAR_TV_BROADCAST_CHANNELS.length, 8);

    const ottPlatformsWithoutUrl = [
      'Anime Times',
      'JioHotstar',
      'Netflix',
      'Zee5',
      'Amazon MX Player',
      'Ani-One India',
      'YouTube (Ani-One)',
      'Muse India',
      'Crunchyroll',
      'Prime Video',
      'Sony LIV',
    ];
    for (const ott of ottPlatformsWithoutUrl) {
      assert.equal(
        isLinearTvBroadcastChannel(ott),
        false,
        `Expected OTT platform "${ott}" NOT to be classified as TV Broadcast`
      );
      const entry = resolvePlatformWatchEntry(ott, {
        platforms_data: [{ name: ott, url: '', languages: ['Hindi'] }],
      });
      assert.equal(
        entry.isTvBroadcast,
        false,
        `Expected empty-URL OTT "${ott}" to have isTvBroadcast=false`
      );
      assert.equal(entry.hasValidUrl, false);
      assert.equal(entry.directUrl, null);
    }

    // Even if stale data mistakenly set isTvBroadcast: true on Netflix, allowlist wins
    const staleNetflix = resolveAllPlatformWatchEntries({
      platforms_data: [
        { name: 'Netflix', url: '', languages: ['Hindi'], isTvBroadcast: true },
        { name: 'Anime Times', url: '', languages: ['Hindi'] },
        { name: 'Cartoon Network India', url: '', languages: ['Hindi'] },
      ],
    });
    const nf = staleNetflix.find((e) => e.name === 'Netflix');
    const at = staleNetflix.find((e) => e.name === 'Anime Times');
    const cn = staleNetflix.find((e) => e.name === 'Cartoon Network India');
    assert.ok(nf && at && cn);
    assert.equal(nf.isTvBroadcast, false);
    assert.equal(nf.hasValidUrl, false);
    assert.equal(at.isTvBroadcast, false);
    assert.equal(at.hasValidUrl, false);
    assert.equal(cn.isTvBroadcast, true);
    assert.equal(formatWhereToWatchCtaBadge(staleNetflix), '3 Platforms');
  });

  it('2. Deduplicates fallback platform aliases and genuinely identical entries while preserving distinct same-platform entries', () => {
    const mhaRecord = {
      title: 'My Hero Academia',
      platform: 'Crunchyroll, JioHotstar, YouTube (Ani-One), Ani-One India, Anime Times',
      platforms: ['Crunchyroll', 'JioHotstar', 'YouTube (Ani-One)', 'Ani-One India', 'Anime Times'],
      platforms_data: [
        {
          name: 'Ani-One India',
          url: 'https://www.youtube.com/playlist?list=PLxSscENEp7Jis-mha-hi',
          languages: ['Hindi', 'Tamil', 'Japanese'],
        },
        {
          name: 'Crunchyroll',
          url: 'https://www.crunchyroll.com/series/G6NQ5DWZ6/my-hero-academia',
          languages: ['Hindi', 'Tamil', 'Telugu', 'Japanese'],
        },
        {
          name: 'JioHotstar',
          url: '',
          languages: ['Hindi'],
        },
        {
          name: 'Anime Times',
          url: '',
          languages: ['Hindi'],
        },
      ],
    };

    const resolved = resolveAllPlatformWatchEntries(mhaRecord, mhaRecord.platforms);
    const aniOneCards = resolved.filter((e) => e.name === 'Ani-One India');
    assert.equal(aniOneCards.length, 1, 'Expected fallback YouTube (Ani-One) string alias not to duplicate Ani-One India structured entry');
    assert.equal(
      aniOneCards[0].directUrl,
      'https://www.youtube.com/playlist?list=PLxSscENEp7Jis-mha-hi'
    );
    assert.equal(aniOneCards[0].hasValidUrl, true);
    assert.deepEqual(aniOneCards[0].languages, ['Hindi', 'Tamil']);

    // Distinct non-empty playlist URLs for the same platform (e.g. Hindi vs Tamil YouTube playlists) are preserved
    const multiPlaylistResolved = resolveAllPlatformWatchEntries({
      platforms_data: [
        {
          name: 'YouTube (Muse India)',
          url: 'https://www.youtube.com/playlist?list=PL-HINDI',
          languages: ['Hindi', 'Japanese'],
        },
        {
          name: 'Muse India',
          url: 'https://www.youtube.com/playlist?list=PL-TAMIL',
          languages: ['Tamil'],
        },
      ],
    });
    assert.equal(multiPlaylistResolved.length, 2);
    assert.equal(multiPlaylistResolved[0].name, 'Muse India');
    assert.equal(multiPlaylistResolved[1].name, 'Muse India');
    assert.deepEqual(multiPlaylistResolved[0].languages, ['Hindi']);
    assert.deepEqual(multiPlaylistResolved[1].languages, ['Tamil']);
  });

  it('3. Prioritizes complete dub rows over partial rows in Seasons & Dubs and lists all deduplicated platforms', () => {
    assert.ok(
      getDubAvailabilityStatusPriority('complete') > getDubAvailabilityStatusPriority('partial')
    );
    assert.ok(
      getDubAvailabilityStatusPriority('complete') > getDubAvailabilityStatusPriority('ongoing')
    );

    // Put Partial row AFTER Complete rows (the exact bug where later Partial overwrote Complete!)
    const mhaAnime = {
      id: 42,
      title: 'My Hero Academia',
      episodes_count: 170,
      languages: ['Hindi', 'Tamil', 'Telugu', 'Japanese'],
      platforms: ['JioHotstar', 'Crunchyroll', 'YouTube (Ani-One)'],
      dub_matrix: [
        {
          season_number: 1,
          language_code: 'hi',
          platform_name: 'JioHotstar',
          dubbed_episodes: 170,
          total_episodes: 170,
          availability_status: 'complete',
          evidence_note: 'Manually verified in Admin Dub Matrix',
        },
        {
          season_number: 1,
          language_code: 'hi',
          platform_name: 'Crunchyroll',
          dubbed_episodes: 170,
          total_episodes: 170,
          availability_status: 'complete',
          evidence_note: 'Auto-synced from admin catalog entry',
        },
        {
          season_number: 1,
          language_code: 'hi',
          platform_name: 'YouTube (Ani-One)',
          dubbed_episodes: 63,
          total_episodes: 170,
          availability_status: 'partial',
          evidence_note: 'Only S1-S3 available on YouTube',
        },
        // Also test duplicate alias row for Ani-One India so platforms don't duplicate
        {
          season_number: 1,
          language_code: 'hi',
          platform_name: 'Ani-One India',
          dubbed_episodes: 63,
          total_episodes: 170,
          availability_status: 'partial',
        },
        // Tie-breaker test: two partial rows for Tamil -> higher dubbed_episodes wins
        {
          season_number: 1,
          language_code: 'ta',
          platform_name: 'YouTube (Ani-One)',
          dubbed_episodes: 25,
          total_episodes: 170,
          availability_status: 'partial',
        },
        {
          season_number: 1,
          language_code: 'ta',
          platform_name: 'Crunchyroll',
          dubbed_episodes: 113,
          total_episodes: 170,
          availability_status: 'partial',
        },
      ],
    };

    const seasons = normalizeDubSeasonBreakdowns(mhaAnime);
    assert.equal(seasons.length, 1);

    const hindiRow = seasons[0].languages.find((l) => l.language === 'Hindi');
    assert.ok(hindiRow, 'Expected Hindi row in Season 1');
    assert.equal(hindiRow.availabilityStatus, 'complete');
    assert.equal(hindiRow.isComplete, true);
    assert.equal(hindiRow.dubbedEpisodes, 170);
    assert.equal(hindiRow.totalEpisodes, 170);
    assert.deepEqual(hindiRow.platforms, ['JioHotstar', 'Crunchyroll', 'Ani-One India']);
    assert.equal(hindiRow.platformName, 'JioHotstar, Crunchyroll, Ani-One India');

    const hindiBadge = formatSeasonDubEpisodeBadge(hindiRow);
    assert.equal(hindiBadge.tone, 'complete');
    assert.equal(hindiBadge.text, '170/170 eps · Complete');

    // Verify tie-breaking by dubbed_episodes descending when both are partial
    const tamilRow = seasons[0].languages.find((l) => l.language === 'Tamil');
    assert.ok(tamilRow, 'Expected Tamil row in Season 1');
    assert.equal(tamilRow.availabilityStatus, 'partial');
    assert.equal(tamilRow.dubbedEpisodes, 113);
    assert.deepEqual(tamilRow.platforms, ['Crunchyroll', 'Ani-One India']);

    // Verify overall summary didn't double-count multi-platform rows in Season 1
    const breakdown = buildDubProgressBreakdown(mhaAnime);
    const overallHindi = breakdown.overall.languages.find((l) => l.language === 'Hindi');
    assert.ok(overallHindi);
    assert.equal(overallHindi.episodesDubbed, 170);
    assert.equal(overallHindi.totalEpisodes, 170);
    assert.equal(overallHindi.availabilityStatus, 'complete');
  });

  it('4. Always filters out Japanese (case-insensitive) and other non-Indian language pills', () => {
    assert.equal(isNonIndianDubLanguage('Japanese'), true);
    assert.equal(isNonIndianDubLanguage('japanese'), true);
    assert.equal(isNonIndianDubLanguage('JAPANESE'), true);
    assert.equal(isNonIndianDubLanguage('Japanese Sub'), true);
    assert.equal(isNonIndianDubLanguage('jpn'), true);
    assert.equal(isNonIndianDubLanguage('Hindi'), false);
    assert.equal(isNonIndianDubLanguage('Tamil'), false);

    assert.deepEqual(
      filterIndianDubLanguages(['Hindi', 'Japanese', 'Tamil', 'japanese', 'Telugu', 'English', 'Malayalam']),
      ['Hindi', 'Tamil', 'Telugu', 'Malayalam']
    );

    const watchEntries = resolveAllPlatformWatchEntries({
      platforms_data: [
        {
          name: 'Crunchyroll',
          url: 'https://www.crunchyroll.com/series/test',
          languages: ['Japanese', 'Hindi', 'Tamil', 'JAPANESE'],
        },
        {
          name: 'Netflix',
          url: '',
          languages: ['japanese'],
        },
      ],
    });
    assert.deepEqual(watchEntries[0].languages, ['Hindi', 'Tamil']);
    assert.equal(watchEntries[1].languages, undefined);

    const dubCards = buildIndianDubIntelligenceCards(
      {
        languages: ['Hindi', 'Japanese', 'Tamil', 'japanese'],
        platforms: ['YouTube (Ani-One)', 'Ani-One India', 'Crunchyroll'],
      },
      null
    );
    assert.deepEqual(
      dubCards.map((c) => c.language),
      ['Hindi', 'Tamil']
    );
    assert.deepEqual(dubCards[0].platforms, ['Ani-One India', 'Crunchyroll']);
  });

  it('5. Does not render duplicate colored language text next to platform names in Where to Watch (India) cards', () => {
    // Two separate Crunchyroll cards (Hindi & Tamil) must stay separate and never auto-append "• Hindi" / "• Tamil"
    const separateCrunchyroll = resolveAllPlatformWatchEntries({
      platforms_data: [
        {
          name: 'Crunchyroll',
          url: 'https://www.crunchyroll.com/series/G1/anime-hi',
          languages: ['Hindi'],
          label: '',
        },
        {
          name: 'Crunchyroll',
          url: 'https://www.crunchyroll.com/series/G1/anime-ta',
          languages: ['Tamil'],
          label: 'Tamil',
        },
      ],
    });
    assert.equal(separateCrunchyroll.length, 2, 'Distinct Crunchyroll entries must remain separate');
    assert.deepEqual(separateCrunchyroll[0].languages, ['Hindi']);
    assert.deepEqual(separateCrunchyroll[1].languages, ['Tamil']);

    // Empty label on multi-link Crunchyroll with languages: ["Hindi"] -> NO "• Hindi" header suffix
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(separateCrunchyroll[0], {
        isMultiLinkPlatform: true,
        displayedLanguages: separateCrunchyroll[0].languages,
      }),
      ''
    );

    // Explicit language label (label: "Hindi" or "Tamil") -> suppressed so language only appears in pill badge
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(
        { label: 'Hindi', languages: ['Hindi'] },
        { isMultiLinkPlatform: false, displayedLanguages: ['Hindi'] }
      ),
      ''
    );
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(separateCrunchyroll[1], {
        isMultiLinkPlatform: true,
        displayedLanguages: separateCrunchyroll[1].languages,
      }),
      ''
    );

    // Multi-language combinations (case-insensitive) are also suppressed
    for (const langOnly of [
      'hindi',
      'Tamil',
      'Telugu',
      'Tamil & Telugu',
      'Hindi, Tamil',
      'Hindi / Tamil / Telugu',
      'Tamil + Telugu',
      'Hindi Dub',
    ]) {
      assert.equal(
        isLanguageOnlyPlatformSubLabel(langOnly, ['Hindi', 'Tamil', 'Telugu']),
        true,
        `Expected "${langOnly}" to be recognized as language-only`
      );
      assert.equal(
        resolveWhereToWatchHeaderSubLabel(
          { label: langOnly, languages: ['Hindi', 'Tamil', 'Telugu'] },
          { isMultiLinkPlatform: true, displayedLanguages: ['Hindi', 'Tamil', 'Telugu'] }
        ),
        ''
      );
    }

    // Non-language labels like "S3" or "Season 3" still display cleanly
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(
        { label: 'S3', languages: ['Hindi'] },
        { isMultiLinkPlatform: true, displayedLanguages: ['Hindi'] }
      ),
      'S3'
    );
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(
        { label: 'Season 3', languages: ['Tamil'] },
        { isMultiLinkPlatform: false, displayedLanguages: ['Tamil'] }
      ),
      'Season 3'
    );
    assert.equal(
      resolveWhereToWatchHeaderSubLabel(
        { label: '', seasonLabel: 'Season 2', languages: ['Hindi'] },
        { isMultiLinkPlatform: true, displayedLanguages: ['Hindi'] }
      ),
      'Season 2'
    );

    // Verify AnimeDetailPage uses resolveWhereToWatchHeaderSubLabel and never auto-appends entrySpecificLanguages
    const detailSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
      'utf-8'
    );
    assert.ok(detailSrc.includes('resolveWhereToWatchHeaderSubLabel(entry,'));
    assert.equal(
      detailSrc.includes("isMultiLinkPlatform && entrySpecificLanguages.length > 0"),
      false,
      'AnimeDetailPage must not auto-append entrySpecificLanguages next to the platform name'
    );
  });
});
