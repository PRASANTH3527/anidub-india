import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { normalizeWatchlistProp } from '../src/types';
import { getOwnCommunityProfile } from '../src/utils/communityHubData';
import { LANGUAGE_BY_CODE } from '../src/i18n/languageRegistry';
import { CHAT_DIRECTORY_ROOMS } from '../src/components/community/chat/chatTypes';
import { filterCatalogForDubHub, parseDubHubPath } from '../src/utils/dubHubs';

const ROOT = process.cwd();

test('Bug 1: normalizeWatchlistProp never turns catalog Anime airing status ("Completed") into WatchlistStatus', () => {
  const localStorageBackup = globalThis.localStorage;
  const mockStore: Record<string, string> = {};
  (globalThis as any).localStorage = {
    getItem: (k: string) => mockStore[k] ?? null,
    setItem: (k: string, v: string) => {
      mockStore[k] = v;
    },
    removeItem: (k: string) => {
      delete mockStore[k];
    },
  };

  try {
    const completedAiringAnime = {
      id: 42,
      title: '365 Days to the Wedding',
      status: 'Completed', // airing status, NOT user watch status!
      episodes_count: 12,
      languages: 'Tamil, Hindi',
      cover_image: 'https://cdn.example.com/wedding.jpg',
    };

    const res = normalizeWatchlistProp([completedAiringAnime], [completedAiringAnime]);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].id, '42');
    assert.equal(res.items[0].status, 'Plan to Watch');

    // Respect explicit watchStatus when provided on an anime object
    const explicitWatching = { ...completedAiringAnime, id: 43, watchStatus: 'Watching' };
    const resExplicit = normalizeWatchlistProp([explicitWatching], [explicitWatching]);
    assert.equal(resExplicit.items[0].status, 'Watching');

    // Respect lightweight WatchlistItem objects
    const resLight = normalizeWatchlistProp([{ id: '44', status: 'Completed' }], []);
    assert.equal(resLight.items[0].status, 'Completed');

    // Respect status map override saved by user
    mockStore['anidub_watchlist_status_v2'] = JSON.stringify({ '42': 'On Hold' });
    const resMapped = normalizeWatchlistProp([completedAiringAnime], [completedAiringAnime]);
    assert.equal(resMapped.items[0].status, 'On Hold');
  } finally {
    (globalThis as any).localStorage = localStorageBackup;
  }
});

test('Bug 2: Guest session has empty profile handle and CommunityChatView gates creator @handle pills behind user?.id', () => {
  const guestProfile = getOwnCommunityProfile(null);
  assert.equal(guestProfile.handle, '');
  assert.equal(guestProfile.displayName, '');

  const chatSrc = fs.readFileSync(path.join(ROOT, 'src/components/CommunityChatView.tsx'), 'utf8');
  assert.match(
    chatSrc,
    /\{user\?\.id\s*&&\s*liveCreatorsList\.map\(/,
    'creator-circle @handle pills must be hidden for signed-out guests next to Sign in'
  );
  assert.doesNotMatch(
    chatSrc,
    /@prasanth/i,
    'CommunityChatView must never contain hardcoded @prasanth handle'
  );
});

test('Bug 3: Indic Noto Sans fonts load eagerly with display=swap and language selectors pair native scripts with English short codes', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const stylesheetMatch = indexHtml.match(/<link[^>]*id="google-fonts-stylesheet"[^>]*>/);
  assert.ok(stylesheetMatch, 'google-fonts-stylesheet link must exist');
  assert.ok(
    !stylesheetMatch[0].includes('media="print"'),
    'google-fonts-stylesheet must not be deferred with media="print"'
  );
  for (const family of [
    'Noto+Sans+Tamil',
    'Noto+Sans+Devanagari',
    'Noto+Sans+Telugu',
    'Noto+Sans+Malayalam',
    'Noto+Sans+Kannada',
    'Noto+Sans+Bengali',
    'display=swap',
  ]) {
    assert.ok(stylesheetMatch[0].includes(family), `index.html font link must include ${family}`);
  }
  assert.ok(
    indexHtml.includes('Noto_Sans_Tamil') && indexHtml.includes('Noto_Sans_Bengali'),
    'index.html body font stack must include Indic Noto Sans fallbacks'
  );

  const indexCss = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
  for (const name of [
    'Noto Sans Tamil',
    'Noto Sans Devanagari',
    'Noto Sans Telugu',
    'Noto Sans Malayalam',
    'Noto Sans Kannada',
    'Noto Sans Bengali',
  ]) {
    assert.ok(indexCss.includes(name), `src/index.css must include ${name} fallback`);
    assert.ok(
      LANGUAGE_BY_CODE.en.fontFamily.includes(name),
      `English fontFamily registry entry must include ${name} fallback`
    );
  }

  const detailSrc = fs.readFileSync(path.join(ROOT, 'src/components/AnimeDetailPage.tsx'), 'utf8');
  assert.ok(
    detailSrc.includes("shortCode: 'TA'") &&
      detailSrc.includes("shortCode: 'HI'") &&
      detailSrc.includes("shortCode: 'TE'") &&
      detailSrc.includes("shortCode: 'ML'") &&
      detailSrc.includes("shortCode: 'KN'") &&
      detailSrc.includes("shortCode: 'BN'"),
    'AnimeDetailPage synopsis language selector must expose TA/HI/TE/ML/KN/BN short codes'
  );

  const regional = CHAT_DIRECTORY_ROOMS.filter(
    (r) => r.section === 'regional' && r.id !== 'All' && r.badgeText !== 'IN'
  );
  assert.deepEqual(
    regional.map((r) => r.badgeText),
    ['TA', 'HI', 'TE', 'ML', 'KN', 'BN']
  );
  for (const room of regional) {
    assert.ok(
      room.shortTag.includes(room.badgeText),
      `Regional room ${room.id} shortTag should include code ${room.badgeText}`
    );
  }
});

test('Bug 4: ScheduleView renders eager no-referrer posters with multi-field fallback and clean title fallback card', () => {
  const scheduleSrc = fs.readFileSync(path.join(ROOT, 'src/components/ScheduleView.tsx'), 'utf8');
  assert.ok(scheduleSrc.includes('referrerPolicy="no-referrer"'));
  assert.ok(scheduleSrc.includes('loading="eager"'));
  assert.ok(scheduleSrc.includes('data-testid="schedule-poster-fallback"'));
  assert.ok(scheduleSrc.includes('collectSchedulePosterCandidates'));

  const optimizedImageSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/OptimizedImage.tsx'),
    'utf8'
  );
  assert.ok(optimizedImageSrc.includes("referrerPolicy={rest.referrerPolicy ?? 'no-referrer'}"));
});

test('Bug 5: Tamil dub hub excludes purely upcoming titles by default to match Explore catalogCount, and CatalogView eliminates search flash', () => {
  const tamilHub = parseDubHubPath('/dubs/tamil');
  assert.ok(tamilHub, 'parseDubHubPath should parse /dubs/tamil');

  const sampleCatalog = [
    { id: 1, title: 'Aired Tamil Show', languages: 'Tamil', status: 'Completed', episodes_count: 12 },
    { id: 2, title: 'Airing Tamil Show', languages: 'Tamil', status: 'Airing', episodes_count: 12 },
    {
      id: 3,
      title: 'Upcoming Only Tamil Show',
      languages: 'Tamil',
      status: 'Upcoming',
      airing_start_date: '2099-01-01',
    },
  ];

  const defaultAligned = filterCatalogForDubHub(sampleCatalog, tamilHub!, {
    excludePurelyUpcoming: true,
  });
  assert.deepEqual(
    defaultAligned.map((a) => a.id),
    [1, 2]
  );

  const upcomingIncluded = filterCatalogForDubHub(sampleCatalog, tamilHub!, {
    excludePurelyUpcoming: false,
  });
  assert.equal(upcomingIncluded.length, 3);

  const seoHubSrc = fs.readFileSync(path.join(ROOT, 'src/components/SeoDubHubView.tsx'), 'utf8');
  assert.ok(seoHubSrc.includes('excludePurelyUpcoming'));
  assert.ok(seoHubSrc.includes('hubDisplayCount'));

  const catalogSrc = fs.readFileSync(path.join(ROOT, 'src/components/CatalogView.tsx'), 'utf8');
  assert.ok(catalogSrc.includes('const isSearchPending ='));
  assert.ok(catalogSrc.includes('const isResetLoading = loading || isSearchPending;'));
  assert.ok(catalogSrc.includes('setRawAnimeList([]);'));
  assert.ok(catalogSrc.includes('{isResetLoading ? ('));
});
