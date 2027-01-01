import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PWA_VISIT_COUNT_STORAGE_KEY,
  readPwaVisitCount,
  incrementPwaVisitCount,
  shouldDisplayPwaBottomSheet,
} from '../src/hooks/usePWAInstall';
import {
  readPreferredLanguage,
  writePreferredLanguage,
  PREFERRED_LANGUAGE_STORAGE_KEY,
} from '../src/utils/searchFilterState';
import { getScopedStorageKey } from '../src/utils/accountIsolation';
import { NATIVE_LANGUAGE_SCRIPT } from '../src/components/CatalogView';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

test('Explore Redesign 1: PWA install prompt removed from below header, kept in /profile, bottom sheet only on visit #2+', () => {
  const storage = createMemoryStorage();
  assert.equal(readPwaVisitCount(storage), 0);

  // Visit #1 -> must NOT show bottom-sheet prompt
  const v1 = incrementPwaVisitCount(storage);
  assert.equal(v1, 1);
  assert.equal(storage.getItem(PWA_VISIT_COUNT_STORAGE_KEY), '1');
  assert.equal(
    shouldDisplayPwaBottomSheet({ isStandalone: false, isDismissed: false, visitCount: v1 }),
    false
  );

  // Visit #2 -> shows dismissible bottom-sheet prompt when not standalone & not dismissed
  const v2 = incrementPwaVisitCount(storage);
  assert.equal(v2, 2);
  assert.equal(
    shouldDisplayPwaBottomSheet({ isStandalone: false, isDismissed: false, visitCount: v2 }),
    true
  );

  // Dismissed or standalone -> hidden
  assert.equal(
    shouldDisplayPwaBottomSheet({ isStandalone: false, isDismissed: true, visitCount: v2 }),
    false
  );
  assert.equal(
    shouldDisplayPwaBottomSheet({ isStandalone: true, isDismissed: false, visitCount: v2 }),
    false
  );

  const bannerCode = read('src/components/PwaInstallBanner.tsx');
  assert.equal(bannerCode.includes('data-testid="pwa-install-banner"'), false);
  assert.ok(bannerCode.includes('data-testid="pwa-install-bottom-sheet"'));
  assert.ok(bannerCode.includes('fixed inset-x-0'));
  assert.ok(bannerCode.includes('shouldShowBottomSheetPrompt'));
  assert.ok(bannerCode.includes('data-testid="pwa-sheet-later-btn"'));

  const profileCode = read('src/components/ProfileView.tsx');
  assert.ok(profileCode.includes('data-testid="profile-install-app-btn"'));
  assert.ok(profileCode.includes('Install App'));
});

test('Explore Redesign 2: Compare, Matchmaker, and Random Anime moved into Tools menu so posters sit above the fold', () => {
  const catalogCode = read('src/components/CatalogView.tsx');
  assert.equal(catalogCode.includes('data-testid="explore-random-btn-mobile"'), false);
  assert.equal(catalogCode.includes('data-testid="explore-random-btn-desktop"'), false);
  assert.equal(catalogCode.includes('aria-label="Compare Anime"'), false);
  assert.equal(catalogCode.includes('aria-label="Find Your Next Anime"'), false);
  assert.ok(catalogCode.includes('<h1 className="sr-only">'));
  assert.ok(catalogCode.includes('data-testid="catalog-count-indicator-desktop"'));

  const navbarCode = read('src/components/Navbar.tsx');
  assert.ok(navbarCode.includes("id: 'foryou'"));
  assert.ok(navbarCode.includes('Find Your Next Anime'));
  assert.ok(navbarCode.includes("id: 'compare'"));
  assert.ok(navbarCode.includes('Compare Anime'));
  assert.ok(navbarCode.includes("id: 'random'"));
  assert.ok(navbarCode.includes("t('explore:randomAnime', 'Random Anime')"));
  assert.ok(navbarCode.includes('onOpenRoulette'));
  assert.ok(navbarCode.includes('onOpenRecommendations'));

  const appCode = read('src/App.tsx');
  assert.ok(appCode.includes('onOpenRoulette={() => {'));
  assert.ok(appCode.includes("onOpenRecommendations={() => handleNavigateTab('recommendations')}"));
  assert.ok(appCode.includes('onOpenCompare={() => handleOpenCompare(null)}'));
});

test('Explore Redesign 3: Neutral All default with single scrollable Pan-Indian pill rail persisted in localStorage', () => {
  const storage = createMemoryStorage();
  assert.equal(readPreferredLanguage(null, storage), 'All');

  const saved = writePreferredLanguage('Hindi', null, storage);
  assert.equal(saved, 'Hindi');
  assert.equal(storage.getItem(getScopedStorageKey(PREFERRED_LANGUAGE_STORAGE_KEY, null)), 'Hindi');
  assert.equal(readPreferredLanguage(null, storage), 'Hindi');

  assert.equal(writePreferredLanguage('All', null, storage), 'All');
  assert.equal(readPreferredLanguage(null, storage), 'All');

  const expectedOrder = [
    ['all', 'All'],
    ['hindi', 'हिन्दी'],
    ['tamil', 'தமிழ்'],
    ['telugu', 'తెలుగు'],
    ['malayalam', 'മലയാളം'],
    ['kannada', 'ಕನ್ನಡ'],
    ['bengali', 'বাংলা'],
  ] as const;

  for (const [key, nativeLabel] of expectedOrder.slice(1)) {
    assert.equal(NATIVE_LANGUAGE_SCRIPT[key], nativeLabel);
  }

  const catalogCode = read('src/components/CatalogView.tsx');
  assert.ok(
    catalogCode.includes("const coreOrder = ['all', 'hindi', 'tamil', 'telugu', 'malayalam', 'kannada', 'bengali'];")
  );
  assert.ok(catalogCode.includes('data-testid="explore-language-rail"'));
  assert.ok(catalogCode.includes('overflow-x-auto'));
});
