import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  extractCompactLanguageCodes,
  extractShortLanguageCodes,
} from '../src/components/AnimeCard';
import {
  buildDubCoverageSummary,
  formatSeasonRangeCompact,
  type IndianDubIntelligenceCard,
} from '../src/utils/animeDetailIntelligence';
import { partitionWhereToWatchCards, type WhereToWatchCardItem } from '../src/utils/ottHub';
import type { DubProgressResult } from '../src/utils/dubProgress';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('Explore AnimeCard uses 3 clean metadata lines, 2-letter codes, title tooltip, and active-OTT-first single-line footer', () => {
  // New 2-letter compact codes for Explore cards
  assert.deepEqual(
    extractShortLanguageCodes('Telugu, Hindi, Tamil, Malayalam, Kannada'),
    ['TA', 'HI', 'TE', 'ML', 'KN']
  );
  // Existing 3-letter helper stays backward compatible
  assert.deepEqual(extractCompactLanguageCodes('Tamil, Hindi, Telugu'), ['TAM', 'HIN', 'TEL']);

  const cardSrc = read('src/components/AnimeCard.tsx');
  assert.ok(
    cardSrc.includes('data-testid="anime-card-title"') && cardSrc.includes('title={anime.title}'),
    'AnimeCard title must include hover tooltip with full title'
  );
  assert.ok(
    cardSrc.includes('extractShortLanguageCodes(anime.languages)'),
    'AnimeCard must display compact 2-letter language codes'
  );
  assert.ok(
    cardSrc.includes('whitespace-nowrap truncate min-w-0') && !cardSrc.includes('break-words'),
    'AnimeCard OTT footer must prevent mid-word truncation'
  );
  assert.ok(
    !cardSrc.includes('data-testid="card-platform-airing-tag"') &&
      !cardSrc.includes('data-testid="card-upcoming-start-tag"'),
    'AnimeCard must stay at 3 clean metadata lines below the poster'
  );
  assert.ok(
    cardSrc.includes('priorityPlatforms'),
    'AnimeCard must accept priorityPlatforms for active-OTT-first ordering'
  );
  assert.ok(
    cardSrc.includes('data-testid="anime-card-free-badge"'),
    'AnimeCard must keep the subtle FREE badge'
  );

  const catalogSrc = read('src/components/CatalogView.tsx');
  assert.ok(
    catalogSrc.includes('priorityPlatform={') &&
      catalogSrc.includes('priorityPlatforms={activeSubscriptionPlatforms}'),
    'CatalogView must pass active OTT / My OTTs priority props to AnimeCard'
  );
});

test('Dub Coverage summary formatter produces compact honest per-language ranges', () => {
  assert.equal(formatSeasonRangeCompact([1, 2]), 'S1–S2');
  assert.equal(formatSeasonRangeCompact([1, 2, 3, 5]), 'S1–S3, S5');
  assert.equal(formatSeasonRangeCompact([1]), 'S1');

  const dubProgress: DubProgressResult = {
    hasMultipleSeasons: true,
    seasons: [
      {
        seasonKey: 's1',
        seasonNumber: 1,
        seasonLabel: 'Season 1',
        totalEpisodes: 24,
        languages: [
          { language: 'Hindi', status: 'complete', episodesDubbed: 24, totalEpisodes: 24, percent: 100, label: '24/24', badgeText: 'Complete' },
          { language: 'Tamil', status: 'complete', episodesDubbed: 24, totalEpisodes: 24, percent: 100, label: '24/24', badgeText: 'Complete' },
        ],
      },
      {
        seasonKey: 's2',
        seasonNumber: 2,
        seasonLabel: 'Season 2',
        totalEpisodes: 24,
        languages: [
          { language: 'Hindi', status: 'complete', episodesDubbed: 24, totalEpisodes: 24, percent: 100, label: '24/24', badgeText: 'Complete' },
          { language: 'Tamil', status: 'unavailable', episodesDubbed: 0, totalEpisodes: 24, percent: 0, label: '0/24', badgeText: 'Unavailable' },
        ],
      },
    ],
    overall: {
      seasonKey: 'overall',
      seasonLabel: 'Overall',
      totalEpisodes: 48,
      languages: [],
    },
  };

  const cards: IndianDubIntelligenceCard[] = [
    { language: 'Hindi', scriptBadge: 'हि', status: 'Complete', episodesDubbed: 48, totalEpisodes: 48, progressPercent: 100, platforms: ['Crunchyroll'] },
    { language: 'Tamil', scriptBadge: 'த', status: 'Complete', episodesDubbed: 24, totalEpisodes: 24, progressPercent: 100, platforms: ['Crunchyroll'] },
    { language: 'Telugu', scriptBadge: 'తె', status: 'Announced', episodesDubbed: null, totalEpisodes: null, progressPercent: null, platforms: [] },
  ];

  const summary = buildDubCoverageSummary(dubProgress, cards);
  assert.deepEqual(
    summary.map((item) => `${item.code}: ${item.detail}`),
    ['HI: S1–S2', 'TA: S1 · 24 ep', 'TE: Soon']
  );

  const movieSummary = buildDubCoverageSummary(null, [cards[0]], { isMovie: true });
  assert.equal(movieSummary[0].detail, 'Movie');
});

test('partitionWhereToWatchCards cleanly groups Watch Free (Official), Subscription OTTs, and TV Broadcasts', () => {
  const makeCard = (name: string, isTvBroadcast = false): WhereToWatchCardItem => ({
    kind: 'single',
    key: name,
    name,
    canonicalKey: name.toLowerCase(),
    isTvBroadcast,
    entry: {
      name,
      canonicalName: name,
      hasValidUrl: true,
      directUrl: 'https://example.com',
      isTvBroadcast,
      languages: ['Hindi'],
    } as any,
    entries: [],
    seasonLinks: [],
    languages: ['Hindi'],
    effectiveStatus: undefined,
    isAiring: false,
    isUpcoming: false,
    upcomingStartDate: null,
    scheduleMeta: '',
    notes: [],
  });

  const partitioned = partitionWhereToWatchCards([
    makeCard('Muse India'),
    makeCard('Amazon MX Player'),
    makeCard('Crunchyroll'),
    makeCard('Netflix'),
    makeCard('Sony LIV'),
    makeCard('Sony YAY!', true),
  ]);

  assert.deepEqual(
    partitioned.freeCards.map((c) => c.name),
    ['Muse India', 'Amazon MX Player']
  );
  assert.deepEqual(
    partitioned.subscriptionCards.map((c) => c.name),
    ['Crunchyroll', 'Netflix', 'Sony LIV']
  );
  assert.deepEqual(
    partitioned.tvBroadcastCards.map((c) => c.name),
    ['Sony YAY!']
  );
});

test('AnimeDetailPage renders Dub Coverage strip, grouped Where to Watch, custom StatusDropdownSelect, and merged empty Reviews (0) in Overview', () => {
  const detailSrc = read('src/components/AnimeDetailPage.tsx');
  assert.ok(detailSrc.includes('data-testid="hero-dub-coverage-strip"'));
  assert.ok(detailSrc.includes('Dub Coverage'));
  assert.ok(detailSrc.includes('Watch Free (Official)'));
  assert.ok(detailSrc.includes('Subscription OTTs'));
  assert.ok(detailSrc.includes('data-testid="watch-free-official-group"'));
  assert.ok(detailSrc.includes('data-testid="subscription-otts-group"'));
  assert.ok(
    !detailSrc.includes('<select\n            id="desktop-personal-status-select"') &&
      !detailSrc.includes('<select\n                          id="progress-personal-status-select"'),
    'Plan to Watch status selectors must not use native <select>'
  );
  assert.ok(
    detailSrc.includes('<StatusDropdownSelect') &&
      detailSrc.includes('id="desktop-personal-status-select"') &&
      detailSrc.includes('id="progress-personal-status-select"'),
    'AnimeDetailPage must use custom StatusDropdownSelect for Plan to Watch'
  );
  assert.ok(
    detailSrc.includes('totalReviewCount > 0') &&
      detailSrc.includes('data-testid="overview-empty-reviews-section"') &&
      detailSrc.includes('Write the first review'),
    'Empty Reviews (0) must merge into Overview bottom with a CTA to write the first review'
  );
});
