import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateSubscriptionCoverage,
  computeOttHubStats,
  formatWhereToWatchCtaBadge,
} from '../src/utils/ottHub.ts';
import {
  resolveScheduleEpisodeRelease,
  sortScheduleSlotsChronologically,
} from '../src/utils/schedule.ts';
import { reconcileWatchlistCardStatus } from '../src/utils/libraryStatus.ts';
import { readPreferredLanguage } from '../src/utils/searchFilterState.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
  };
}

test('1. Pan-Indian neutral first visit: empty storage resolves to All and OttHubSection defaults to All', () => {
  const storage = createMemoryStorage();
  assert.equal(readPreferredLanguage(null, storage), 'All');

  const ottHubSrc = read('src/components/OttHubSection.tsx');
  assert.ok(
    ottHubSrc.includes("COVERAGE_LANGUAGES.includes(activeLanguage as any) ? activeLanguage : 'All'"),
    'OttHubSection coverageLanguage must default to All instead of Tamil'
  );
  assert.ok(
    !read('src/components/details/RegionalDubReviewsPanel.tsx').includes("return 'Tamil';"),
    'RegionalDubReviewsPanel must not hardcode Tamil when selectableLanguages is empty'
  );
});

test('2. Single source of truth for counts: coverage calculator & OTT hub stats exclude purely upcoming titles by default and SeoDubHubView uses matchingAnime.length', () => {
  const sampleCatalog = [
    { id: 1, title: 'Aired Show', languages: 'Hindi, Tamil', status: 'Airing', platform: 'Crunchyroll' },
    { id: 2, title: 'Completed Show', languages: 'Hindi', status: 'Completed', platform: 'Muse India' },
    {
      id: 3,
      title: 'Upcoming Only Show',
      languages: 'Hindi, Tamil',
      status: 'Upcoming',
      platform: 'Crunchyroll',
    },
  ];

  const allCov = calculateSubscriptionCoverage(sampleCatalog, ['Crunchyroll'], 'All');
  assert.equal(allCov.totalCount, 2, 'Should exclude purely upcoming title from denominator');
  assert.equal(allCov.coveredCount, 1);
  assert.equal(allCov.percentage, 50);

  const hindiCov = calculateSubscriptionCoverage(sampleCatalog, ['Muse India'], 'Hindi');
  assert.equal(hindiCov.totalCount, 2);
  assert.equal(hindiCov.coveredCount, 1);

  const hubStats = computeOttHubStats(sampleCatalog);
  const crStat = hubStats.find((s) => s.platform.id === 'Crunchyroll');
  assert.equal(crStat?.count, 1, 'Crunchyroll stat must exclude purely upcoming title');

  const seoHubSrc = read('src/components/SeoDubHubView.tsx');
  assert.ok(
    seoHubSrc.includes('const hubDisplayCount = matchingAnime.length;'),
    'SeoDubHubView Hero pill and Catalog heading must share matchingAnime.length'
  );
});

test('3. Copy, badge & checkbox polish: MUSE INDIA HUB, singular OTT grammar, Platforms badge, MX Player footer, normalized checkbox fill', () => {
  const seoHubSrc = read('src/components/SeoDubHubView.tsx');
  assert.ok(
    seoHubSrc.includes('/\\bINDIA\\b/.test(upperPlatform) ? `${upperPlatform} HUB` : `${upperPlatform} INDIA HUB`'),
    'SeoDubHubView must avoid duplicating INDIA in hub badge (e.g. MUSE INDIA HUB)'
  );

  const ottHubSrc = read('src/components/OttHubSection.tsx');
  assert.ok(
    ottHubSrc.includes("mySubscriptions.length === 1 ? 'covers' : 'cover'"),
    'OttHubSection must use singular grammar "Your 1 selected OTT covers"'
  );
  assert.ok(
    ottHubSrc.includes('normalizeCanonicalOttName(id)'),
    'OttHubSection must normalize OTT IDs when checking checkbox selection state'
  );

  const pickerSrc = read('src/components/PlatformsPicker.tsx');
  assert.ok(
    pickerSrc.includes('normalizeCanonicalOttName(id)'),
    'PlatformsPicker must normalize OTT IDs when checking checkbox selection state'
  );

  assert.equal(formatWhereToWatchCtaBadge([{ isTvBroadcast: false }]), '1 Platform');
  assert.equal(
    formatWhereToWatchCtaBadge([{ isTvBroadcast: false }, { isTvBroadcast: false }]),
    '2 Platforms'
  );
  assert.equal(formatWhereToWatchCtaBadge([{ isTvBroadcast: true }]), '1 TV Channel');

  const cardSrc = read('src/components/AnimeCard.tsx');
  assert.ok(
    cardSrc.includes("if (lower === 'amazon mx player' || lower === 'mx player') return 'MX Player';"),
    'AnimeCard must render compact MX Player label alongside FREE badge'
  );
});

test('4. Schedule sorting & episode sync: chronological IST ordering with unscheduled at bottom, and verified dubbed/live episodes override stale startEpisode/airingStartDate', () => {
  const unsorted = [
    { anime: { title: 'Unscheduled Zeta' }, verifiedTime: null },
    { anime: { title: 'Late Show' }, verifiedTime: '10:00 PM IST' },
    { anime: { title: 'Early Show' }, verifiedTime: '07:00 PM IST' },
    { anime: { title: 'Unscheduled Alpha' }, verifiedTime: 'TBA' },
    { anime: { title: 'Mid Show' }, verifiedTime: '09:30 PM IST' },
    { anime: { title: 'Prime Show' }, verifiedTime: '09:00 PM IST' },
  ];

  const sorted = sortScheduleSlotsChronologically(unsorted);
  assert.deepEqual(
    sorted.map((s) => s.anime.title),
    [
      'Early Show',
      'Prime Show',
      'Mid Show',
      'Late Show',
      'Unscheduled Alpha',
      'Unscheduled Zeta',
    ]
  );

  // Episode sync: Hunter x Hunter verified dubbed_episodes = 50 must not fall back to startEpisode = 20
  const release = resolveScheduleEpisodeRelease({
    anime: {
      id: 999,
      title: 'Hunter x Hunter',
      episodes_count: 148,
      dub_matrix: [{ season_number: 1, total_episodes: 148, dubbed_episodes: 50 }],
    },
    primaryAiringPlatform: {
      name: 'Muse India',
      directUrl: null,
      isTvBroadcast: false,
      isExplicitTvChannel: false,
      hasValidUrl: false,
      startEpisode: 20,
      broadcastDay: 'Monday',
      broadcastTime: '09:00 PM IST',
    },
    isDaily: false,
    cadence: 'weekly',
    verifiedTime: '09:00 PM IST',
    targetDayName: 'Monday',
    now: new Date('2026-04-06T22:00:00+05:30'), // Monday after 9 PM IST
  });
  assert.equal(release.episodeNumber, 50);
  assert.equal(release.totalEpisodes, 148);
  assert.equal(release.episodeBadgeText, 'EP 50 / 148');
});

test('5. Custom dropdowns, watchlist status reconciliation, route skeletons, and single-dismiss PWA toast', () => {
  assert.equal(reconcileWatchlistCardStatus('Completed', 12, 24), 'Watching');
  assert.equal(reconcileWatchlistCardStatus('Completed', 0, 24), 'Plan to Watch');
  assert.equal(reconcileWatchlistCardStatus('Completed', 24, 24), 'Completed');
  assert.equal(reconcileWatchlistCardStatus('Completed', 5, null), 'Completed');
  assert.equal(reconcileWatchlistCardStatus('Watching', 12, 24), 'Watching');

  const watchlistSrc = read('src/components/WatchlistView.tsx');
  assert.ok(!watchlistSrc.includes('<select'), 'WatchlistView must have zero native <select> elements');
  assert.ok(watchlistSrc.includes('reconcileWatchlistCardStatus'));

  const detailSrc = read('src/components/AnimeDetailPage.tsx');
  assert.ok(
    !detailSrc.includes('<select\n                                id="progress-personal-status-select"'),
    'AnimeDetailPage must not render a native <select> for progress-personal-status-select'
  );
  assert.ok(
    detailSrc.includes('<StatusDropdownSelect') && detailSrc.includes('id="progress-personal-status-select"'),
    'AnimeDetailPage must use StatusDropdownSelect for progress-personal-status-select'
  );

  const trackerSrc = read('src/components/PersonalAnimeTrackerView.tsx');
  assert.ok(!trackerSrc.includes('<select'), 'PersonalAnimeTrackerView must have zero native <select> elements');

  const appSrc = read('src/App.tsx');
  assert.ok(appSrc.includes('<ViewLoadingFallback tab="profile" />'));
  assert.ok(appSrc.includes('<ViewLoadingFallback tab="chat" />'));
  assert.ok(appSrc.includes('<ViewLoadingFallback tab="watchlist" />'));
  assert.ok(appSrc.includes('<ViewLoadingFallback tab="schedule" />'));

  const pwaSrc = read('src/components/PwaInstallBanner.tsx');
  assert.ok(
    !pwaSrc.includes('pwa-banner-dismiss-btn'),
    'PwaInstallBanner must remove redundant X dismiss button'
  );
  assert.ok(
    pwaSrc.includes('pwa-sheet-later-btn'),
    'PwaInstallBanner must keep Not now as the single dismiss button'
  );
});
