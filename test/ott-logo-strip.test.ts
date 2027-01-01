import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALL_OFFICIAL_INDIAN_OTTS,
  FREE_LEGAL_PLATFORM_PATTERNS,
  FREE_OFFICIAL_OTT_IDS,
  MAJOR_INDIAN_OTTS,
  MY_SUBSCRIPTIONS_STORAGE_KEY,
  SAVE_MY_OTTS_STORAGE_KEY,
  SUBSCRIPTION_OTT_IDS,
  isFreeLegalStreaming,
  matchesSelectedPlatforms,
  readMySubscriptions,
  readSaveMyOttsPreference,
  writeMySubscriptions,
  writeSaveMyOttsPreference,
} from '../src/utils/ottHub';
import { formatPlatformsTriggerLabel } from '../src/components/PlatformsPicker';
import { getScopedStorageKey } from '../src/utils/accountIsolation';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const orig = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  return {
    store,
    restore() {
      (globalThis as { localStorage?: unknown }).localStorage = orig;
    },
  };
}

test('OTT Picker 1: Free filter matches Muse India, Ani-One India, Amazon MX Player, and YouTube only', () => {
  assert.ok(FREE_LEGAL_PLATFORM_PATTERNS.includes('muse india'));
  assert.ok(FREE_LEGAL_PLATFORM_PATTERNS.includes('ani-one'));
  assert.ok(FREE_LEGAL_PLATFORM_PATTERNS.includes('amazon mx player'));
  assert.ok(FREE_LEGAL_PLATFORM_PATTERNS.includes('youtube'));

  assert.equal(isFreeLegalStreaming({ platform: 'Muse India' }), true);
  assert.equal(isFreeLegalStreaming({ platform: 'Ani-One India' }), true);
  assert.equal(isFreeLegalStreaming({ platform: 'Amazon MX Player' }), true);
  assert.equal(isFreeLegalStreaming({ platform: 'YouTube' }), true);
  assert.equal(isFreeLegalStreaming({ platform: 'Crunchyroll, MX Player' }), true);

  assert.equal(isFreeLegalStreaming({ platform: 'Crunchyroll' }), false);
  assert.equal(isFreeLegalStreaming({ platform: 'Netflix' }), false);
  assert.equal(isFreeLegalStreaming({ platform: 'JioHotstar' }), false);
  assert.equal(isFreeLegalStreaming({ platform: 'Prime Video' }), false);
  assert.equal(isFreeLegalStreaming({ platform: 'Sony LIV' }), false);
});

test('OTT Picker 2: My OTTs persistence supports all 6 Subscription + 5 Free Official Indian platforms', () => {
  const expectedSubscription = ['Crunchyroll', 'Netflix', 'JioHotstar', 'Prime Video', 'Sony LIV', 'Anime Times'];
  const expectedFree = ['Muse India', 'Ani-One India', 'Amazon MX Player', 'Sony YAY!', 'YouTube'];

  assert.deepEqual([...SUBSCRIPTION_OTT_IDS], expectedSubscription);
  assert.deepEqual([...FREE_OFFICIAL_OTT_IDS], expectedFree);

  for (const id of ['Crunchyroll', 'Netflix', 'JioHotstar', 'Prime Video', 'Sony LIV']) {
    assert.ok(MAJOR_INDIAN_OTTS.some((o) => o.id === id), `MAJOR_INDIAN_OTTS must include ${id}`);
  }
  for (const id of [...expectedSubscription, ...expectedFree]) {
    assert.ok(
      ALL_OFFICIAL_INDIAN_OTTS.some((o) => o.id === id),
      `ALL_OFFICIAL_INDIAN_OTTS must include ${id}`
    );
  }

  // Ensure Sony LIV does NOT accidentally match linear TV channel Sony YAY!
  assert.equal(matchesSelectedPlatforms({ platform: 'Sony LIV' }, ['Sony LIV']), true);
  assert.equal(matchesSelectedPlatforms({ platform: 'Sony YAY!' }, ['Sony LIV']), false);
  assert.equal(matchesSelectedPlatforms({ platform: 'Sony YAY!' }, ['Sony YAY!']), true);
  assert.equal(matchesSelectedPlatforms({ platform: 'Amazon MX Player' }, ['Amazon MX Player']), true);
  assert.equal(matchesSelectedPlatforms({ platform: 'Ani-One India' }, ['Ani-One India']), true);

  const mock = installMockLocalStorage();
  try {
    const saved = writeMySubscriptions(
      ['Crunchyroll', 'Sony LIV', 'Ani-One India', 'Amazon MX Player', 'Sony YAY!', 'YouTube'],
      'user_test_1'
    );
    assert.deepEqual(saved, [
      'Crunchyroll',
      'Sony LIV',
      'Ani-One India',
      'Amazon MX Player',
      'Sony YAY!',
      'YouTube',
    ]);
    assert.deepEqual(readMySubscriptions('user_test_1'), saved);

    const raw = mock.store.get(getScopedStorageKey(MY_SUBSCRIPTIONS_STORAGE_KEY, 'user_test_1'));
    assert.ok(raw && raw.includes('Sony YAY!'));

    // Save as My OTTs preference persists in localStorage
    assert.equal(readSaveMyOttsPreference('user_test_1'), true);
    assert.equal(writeSaveMyOttsPreference(false, 'user_test_1'), false);
    assert.equal(readSaveMyOttsPreference('user_test_1'), false);
    assert.equal(
      mock.store.get(getScopedStorageKey(SAVE_MY_OTTS_STORAGE_KEY, 'user_test_1')),
      'false'
    );
  } finally {
    mock.restore();
  }

  assert.equal(formatPlatformsTriggerLabel([]), 'Platforms');
  assert.equal(formatPlatformsTriggerLabel(['Crunchyroll']), 'Crunchyroll');
  assert.equal(formatPlatformsTriggerLabel(['Crunchyroll', 'Netflix']), 'Crunchyroll +1');
  assert.equal(formatPlatformsTriggerLabel(['Crunchyroll', 'Netflix', 'Sony LIV']), 'Crunchyroll +2');
});

test('OTT Picker 3: CatalogView replaces multi-logo row & redundant TV button with single Platforms picker and Free pill', () => {
  const pickerSrc = read('src/components/PlatformsPicker.tsx');
  assert.ok(pickerSrc.includes('data-testid="platforms-picker-trigger"'));
  assert.ok(pickerSrc.includes('data-testid="platforms-picker-popover"'));
  assert.ok(pickerSrc.includes('data-testid="platforms-picker-sheet"'));
  assert.ok(pickerSrc.includes('Subscription OTTs'));
  assert.ok(pickerSrc.includes('Free Official OTTs'));
  assert.ok(pickerSrc.includes('Save as My OTTs'));
  assert.ok(pickerSrc.includes('data-testid="platforms-save-my-otts-toggle"'));
  assert.ok(pickerSrc.includes('data-testid="platforms-picker-clear-btn"'));
  assert.ok(pickerSrc.includes('data-testid="platforms-picker-done-btn"'));
  assert.ok(pickerSrc.includes("e.key === 'Escape'"));
  assert.ok(pickerSrc.includes('min-h-[44px]'));
  assert.ok(pickerSrc.includes('-space-x-2'), 'Trigger must display overlapping circular logos when platforms are selected');

  for (const name of [
    'Crunchyroll',
    'Netflix',
    'JioHotstar',
    'Prime Video',
    'Sony LIV',
    'Anime Times',
    'Muse India',
    'Ani-One India',
    'Amazon MX Player',
    'Sony YAY!',
    'YouTube',
  ]) {
    assert.ok(pickerSrc.includes(`id: '${name}'`), `PlatformsPicker must include ${name}`);
  }

  const catalogSrc = read('src/components/CatalogView.tsx');
  assert.ok(catalogSrc.includes('<PlatformsPicker'));
  assert.ok(catalogSrc.includes('data-testid="explore-free-quick-pill"'));
  assert.equal(catalogSrc.includes('<OttLogoStrip'), false, 'Separate multi-logo OTT row must be removed');
  assert.equal(catalogSrc.includes('data-testid="ott-coverage-trigger"'), false, 'Redundant TV icon trigger must be removed');
  assert.equal(catalogSrc.includes('data-testid="ott-subscriptions-sheet"'), false, 'Old duplicate OTT sheet must be removed');

  const cardSrc = read('src/components/AnimeCard.tsx');
  assert.ok(cardSrc.includes('isFreeLegalStreaming(anime)'));
  assert.ok(cardSrc.includes('data-testid="anime-card-free-badge"'));
  assert.ok(cardSrc.includes('FREE'));
});
