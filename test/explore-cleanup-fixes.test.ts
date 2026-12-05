import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deduplicateDubUpdates } from '../src/utils/dubUpdates';
import {
  OTT_COVERAGE_LANGUAGES,
  calculateSubscriptionCoverage,
  hasExplicitPlatformVerification,
} from '../src/utils/ottHub';

const root = process.cwd();

test('deduplicateDubUpdates removes consecutive and non-consecutive duplicate anime entries while keeping the newest first', () => {
  const rows = [
    { id: 10, anime_id: 42, anime_title: 'Solo Leveling', update_summary: 'Season 2 Ep 8 Tamil' },
    { id: 9, anime_id: 42, anime_title: 'Solo Leveling', update_summary: 'Season 2 Ep 7 Tamil' },
    { id: 8, anime_id: 101, anime_title: 'Jujutsu Kaisen', update_summary: 'Hindi dub added' },
    { id: 7, anime_id: 42, anime_title: 'Solo Leveling', update_summary: 'Season 2 Ep 6 Tamil' },
    { id: 6, anime_id: null, anime_title: '  Demon   Slayer ', update_summary: 'Bengali dub added' },
    { id: 5, anime_id: null, anime_title: 'demon slayer', update_summary: 'Telugu dub added' },
    { id: 4, anime_id: 77, anime_title: 'One Piece', update_summary: 'Egghead Hindi dub' },
  ];

  const deduped = deduplicateDubUpdates(rows);
  assert.equal(deduped.length, 4);
  assert.deepEqual(
    deduped.map((r) => r.id),
    [10, 8, 6, 4]
  );

  const limited = deduplicateDubUpdates(rows, 2);
  assert.equal(limited.length, 2);
  assert.deepEqual(
    limited.map((r) => r.id),
    [10, 8]
  );
});

test('OTT_COVERAGE_LANGUAGES includes Bengali alongside all existing Indian dub languages and calculates Bengali coverage', () => {
  assert.ok(OTT_COVERAGE_LANGUAGES.includes('Bengali'));
  for (const lang of ['All', 'Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Kannada', 'Bengali'] as const) {
    assert.ok(OTT_COVERAGE_LANGUAGES.includes(lang), `Expected ${lang} in OTT_COVERAGE_LANGUAGES`);
  }

  const catalog = [
    { id: 1, title: 'Anime A', languages: ['Hindi', 'Bengali'], platforms: ['Crunchyroll'] },
    { id: 2, title: 'Anime B', languages: ['Bengali'], platforms: ['Netflix'] },
    { id: 3, title: 'Anime C', languages: ['Tamil'], platforms: ['Crunchyroll'] },
  ];

  const coverage = calculateSubscriptionCoverage(catalog, ['Crunchyroll'], 'Bengali');
  assert.equal(coverage.language, 'Bengali');
  assert.equal(coverage.totalCount, 2);
  assert.equal(coverage.coveredCount, 1);
  assert.equal(coverage.percentage, 50);
});

test('hasExplicitPlatformVerification returns false for plain platform entries and true only when explicit verification metadata exists', () => {
  assert.equal(
    hasExplicitPlatformVerification({ platform: 'Crunchyroll', platforms: ['Crunchyroll', 'Netflix'] }),
    false
  );
  assert.equal(
    hasExplicitPlatformVerification(
      { platform: 'Crunchyroll', platforms: ['Crunchyroll', 'Netflix'] },
      'Crunchyroll'
    ),
    false
  );
  assert.equal(
    hasExplicitPlatformVerification(
      { platforms_data: [{ name: 'Crunchyroll', verified: false }] },
      'Crunchyroll'
    ),
    false
  );
  assert.equal(
    hasExplicitPlatformVerification(
      { platforms_data: [{ name: 'Crunchyroll', verified: true }] },
      'Crunchyroll'
    ),
    true
  );
  assert.equal(
    hasExplicitPlatformVerification(
      { platforms_data: [{ name: 'Crunchyroll', verified: true }] },
      'Netflix'
    ),
    false
  );
  assert.equal(
    hasExplicitPlatformVerification(
      { platforms_data: JSON.stringify([{ name: 'Netflix', is_verified: true }]) },
      'Netflix'
    ),
    true
  );
  assert.equal(
    hasExplicitPlatformVerification({ platforms: ['JioHotstar'], ott_verified: true }, 'JioHotstar'),
    true
  );
});

test('Explore cards, catalog counters, OTT loading guard, and AnimeDetailPage verification badge regressions', () => {
  const animeCardSrc = fs.readFileSync(path.join(root, 'src/components/AnimeCard.tsx'), 'utf8');
  const catalogViewSrc = fs.readFileSync(path.join(root, 'src/components/CatalogView.tsx'), 'utf8');
  const ottHubSrc = fs.readFileSync(path.join(root, 'src/components/OttHubSection.tsx'), 'utf8');
  const detailSrc = fs.readFileSync(path.join(root, 'src/components/AnimeDetailPage.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');

  // 1. Rating appears only once in AnimeCard
  const ratingMatches = animeCardSrc.match(/numericRating\.toFixed\(1\)/g) || [];
  assert.equal(ratingMatches.length, 1, 'Expected numericRating.toFixed(1) to render only once per AnimeCard');

  // 2. Single clean catalog counter in CatalogView (no redundant Batch / Page counters)
  assert.ok(
    catalogViewSrc.includes('data-testid="catalog-count-indicator"'),
    'Expected single catalog-count-indicator in CatalogView'
  );
  assert.ok(!catalogViewSrc.includes('Batch {'), 'Redundant Batch counter should be removed');
  assert.ok(!catalogViewSrc.includes('Page {currentPage}'), 'Redundant Page counter should be removed');

  // 3. No partial statsSourceList fallback for OTT coverage in CatalogView / App
  assert.ok(!catalogViewSrc.includes('statsSourceList'), 'CatalogView must not fall back to partial statsSourceList');
  assert.ok(
    appSrc.includes('fullCatalogIndex={fullCatalogIndex}'),
    'App must pass raw fullCatalogIndex (not effectiveFullCatalog) to CatalogView'
  );
  assert.ok(
    ottHubSrc.includes('Calculating coverage...') && ottHubSrc.includes('OTT_COVERAGE_LANGUAGES'),
    'OttHubSection must render loading state and use OTT_COVERAGE_LANGUAGES including Bengali'
  );

  // 4. AnimeDetailPage gates Verified India badges behind hasExplicitPlatformVerification
  assert.ok(
    detailSrc.includes('hasExplicitPlatformVerification(anime)'),
    'AnimeDetailPage must gate header Verified India badge with hasExplicitPlatformVerification'
  );
  assert.match(
    detailSrc,
    /hasExplicitPlatformVerification\(\s*anime,\s*platform\s*\)/,
    'AnimeDetailPage must gate per-platform Verified India badge with hasExplicitPlatformVerification'
  );
});
