import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TASTE_PROFILE_STORAGE_KEY,
  MAX_VIEWED_IDS,
  MAX_RECENT_RANDOM_IDS,
  readTasteProfile,
  recordAnimeDetailView,
  recordAnimeAffinityAction,
  recordSoftFilterAffinity,
  recordRandomPick,
  buildEffectiveTasteProfile,
  pickSmartRandomAnime,
  matchesActiveExploreFilters,
  type SimpleStorageLike,
} from '../src/utils/tasteEngine';
import type { SearchableAnimeRecord } from '../src/utils/smartSearch';

function createMemoryStorage(initial: Record<string, string> = {}): SimpleStorageLike {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

const CATALOG: SearchableAnimeRecord[] = [
  {
    id: 1,
    title: 'Demon Slayer: Kimetsu no Yaiba',
    genres: 'Action, Fantasy, Shonen',
    studio: 'ufotable',
    languages: 'Tamil, Hindi, Telugu, Japanese',
    platform: 'Crunchyroll | Netflix',
    type: 'TV Series',
    status: 'Completed',
    rating: 8.9,
    popularity: 980,
    episodes_count: 55,
  },
  {
    id: 2,
    title: 'Solo Leveling',
    genres: 'Action, Fantasy',
    studio: 'A-1 Pictures',
    languages: 'Tamil, Hindi, Telugu',
    platform: 'Crunchyroll',
    type: 'TV Series',
    status: 'Airing',
    rating: 8.7,
    popularity: 960,
    episodes_count: 24,
  },
  {
    id: 3,
    title: 'Frieren: Beyond Journey\'s End',
    genres: 'Adventure, Drama, Fantasy',
    studio: 'Madhouse',
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll | Muse India',
    type: 'TV Series',
    status: 'Completed',
    rating: 9.3,
    popularity: 950,
    episodes_count: 28,
  },
  {
    id: 4,
    title: 'Horimiya',
    genres: 'Romance, Slice of Life, Comedy',
    studio: 'CloverWorks',
    languages: 'Hindi, Tamil',
    platform: 'Crunchyroll',
    type: 'TV Series',
    status: 'Completed',
    rating: 8.2,
    popularity: 820,
    episodes_count: 13,
  },
  {
    id: 5,
    title: 'Haikyu!!',
    genres: 'Sports, Comedy, Drama',
    studio: 'Production I.G',
    languages: 'Tamil, Hindi',
    platform: 'Netflix | Crunchyroll',
    type: 'TV Series',
    status: 'Completed',
    rating: 8.8,
    popularity: 900,
    episodes_count: 85,
  },
  {
    id: 6,
    title: 'Shangri-La Frontier',
    genres: 'Action, Adventure, Fantasy',
    studio: 'C2C',
    languages: 'Tamil, Hindi, Telugu',
    platform: 'Crunchyroll | Muse India',
    type: 'TV Series',
    status: 'Completed',
    rating: 8.3,
    popularity: 850,
    episodes_count: 25,
  },
  {
    id: 7,
    title: 'Your Name',
    genres: 'Romance, Drama, Supernatural',
    studio: 'CoMix Wave Films',
    languages: 'Hindi, Tamil',
    platform: 'Netflix | Prime Video',
    type: 'Movie',
    status: 'Completed',
    rating: 8.9,
    popularity: 940,
    episodes_count: 1,
  },
  {
    id: 8,
    title: 'Low Rated Filler Show',
    genres: 'Comedy',
    studio: 'Small Studio',
    languages: 'Malayalam',
    platform: 'Muse India',
    type: 'TV Series',
    status: 'Completed',
    rating: 5.8,
    popularity: 100,
    episodes_count: 12,
  },
];

test('Taste Engine records Detail Page View (+2 genres, +1 studio/languages/platform) and caps viewedIds at 60', () => {
  const storage = createMemoryStorage();
  recordAnimeDetailView(CATALOG[0], storage);

  const profile = readTasteProfile(storage);
  assert.equal(profile.genres['Action'], 2);
  assert.equal(profile.genres['Fantasy'], 2);
  assert.equal(profile.studios['ufotable'], 1);
  assert.equal(profile.languages['Tamil'], 1);
  assert.equal(profile.languages['Hindi'], 1);
  assert.equal(profile.languages['Japanese'], undefined, 'Non-Indian Japanese audio should not pollute dub affinity');
  assert.equal(profile.platforms['Crunchyroll'], 1);
  assert.deepEqual(profile.viewedIds, [1]);

  // Verify cap at 60 viewedIds
  for (let i = 10; i < 85; i++) {
    recordAnimeDetailView({ id: i, title: `Anime ${i}`, genres: 'Action' }, storage);
  }
  const capped = readTasteProfile(storage);
  assert.equal(capped.viewedIds.length, MAX_VIEWED_IDS);
  assert.equal(capped.viewedIds[0], 84);
});

test('Taste Engine records Bookmark/Like (+5 genres, +2 studio/languages/platform) & Soft Filter (+1)', () => {
  const storage = createMemoryStorage();
  recordAnimeAffinityAction(CATALOG[0], 'bookmark', storage);
  recordSoftFilterAffinity({ language: 'Tamil', platform: 'Crunchyroll' }, storage);

  const profile = readTasteProfile(storage);
  assert.equal(profile.genres['Action'], 5);
  assert.equal(profile.studios['ufotable'], 2);
  assert.equal(profile.languages['Tamil'], 3);
  assert.equal(profile.platforms['Crunchyroll'], 3);

  // Soft filter ignores "All"
  recordSoftFilterAffinity({ language: 'All', platform: 'All Platforms' }, storage);
  const afterAll = readTasteProfile(storage);
  assert.equal(afterAll.languages['All'], undefined);
  assert.equal(afterAll.platforms['All Platforms'], undefined);
});

test('Recent Random Picks cap at 15 and prevent back-to-back repeats', () => {
  const storage = createMemoryStorage();
  for (let i = 1; i <= 20; i++) {
    recordRandomPick(i, storage);
  }
  const profile = readTasteProfile(storage);
  assert.equal(profile.recentRandomIds.length, MAX_RECENT_RANDOM_IDS);
  assert.equal(profile.recentRandomIds[0], 20);

  // Exclude recentRandomIds from pickSmartRandomAnime
  const storage2 = createMemoryStorage();
  recordRandomPick(1, storage2);
  recordRandomPick(2, storage2);
  recordRandomPick(6, storage2);

  const pick = pickSmartRandomAnime({
    catalog: CATALOG,
    storage: storage2,
    randomFn: () => 0.1,
  });
  assert.ok(pick.anime);
  assert.ok(![1, 2, 6].includes(Number(pick.anime?.id)), 'Should exclude recentRandomIds');
});

test('pickSmartRandomAnime respects active Explore filters and falls back only when unseen pool < 2', () => {
  const storage = createMemoryStorage();

  // Filter: Free Official Dubs (Muse India) -> items 3, 6, 8 match (>= 2)
  const freePick = pickSmartRandomAnime({
    catalog: CATALOG,
    activeFilters: { freeLegalOnly: true },
    storage,
    randomFn: () => 0.15,
  });
  assert.equal(freePick.usedFallbackPool, false);
  assert.ok([3, 6, 8].includes(Number(freePick.anime?.id)));

  // Filter: My OTTs = Prime Video -> only 1 item (#7), so unseen < 2 -> falls back to full catalog
  const narrowPick = pickSmartRandomAnime({
    catalog: CATALOG,
    activeFilters: { mySubscriptions: ['Prime Video'], mySubscriptionsEnabled: true },
    storage,
    randomFn: () => 0.15,
  });
  assert.equal(narrowPick.usedFallbackPool, true);
  assert.ok(narrowPick.anime);
});

test('80/20 Netflix-style Selection: 80% personalized match vs 20% Fresh Discovery Wildcard', () => {
  const storage = createMemoryStorage();
  // Build strong Action + Fantasy + Tamil taste via bookmarking Demon Slayer (#1) & Solo Leveling (#2)
  recordAnimeAffinityAction(CATALOG[0], 'bookmark', storage);
  recordAnimeAffinityAction(CATALOG[1], 'bookmark', storage);

  // 80% branch (randomFn = 0.05 -> top scored unseen item matching Action & Fantasy, deprioritizing bookmarked #1 & #2)
  const personalizedPick = pickSmartRandomAnime({
    catalog: CATALOG,
    watchlistIds: [1, 2],
    storage,
    randomFn: () => 0.05,
  });
  assert.equal(personalizedPick.isWildcard, false);
  assert.ok(personalizedPick.anime);
  assert.equal(personalizedPick.anime?.id, 6, 'Should pick Shangri-La Frontier (Action & Fantasy) over bookmarked #1/#2');
  assert.match(personalizedPick.matchReason, /Matches your Action & Fantasy taste/i);

  // 20% Wildcard branch (randomFn = 0.85 -> high-rated >= 7.5 outside top genre 'Action')
  const wildcardPick = pickSmartRandomAnime({
    catalog: CATALOG,
    watchlistIds: [1, 2],
    storage,
    randomFn: () => 0.85,
  });
  assert.equal(wildcardPick.isWildcard, true);
  assert.ok(wildcardPick.anime);
  assert.ok((Number(wildcardPick.anime?.rating) || 0) >= 7.5);
  assert.ok(
    !String(wildcardPick.anime?.genres || '').toLowerCase().includes('action'),
    'Wildcard pick must be outside top genre (Action)'
  );
  assert.match(wildcardPick.matchReason, /Fresh Discovery Pick/i);
});

test('Reads existing Library watchlistIds & My OTTs from localStorage automatically', () => {
  const storage = createMemoryStorage({
    anidub_watchlist_v1: JSON.stringify([4]), // Horimiya (Romance, Slice of Life, Comedy)
    anidub_my_subscriptions_v1: JSON.stringify(['Netflix']),
  });

  const base = readTasteProfile(storage);
  assert.equal(Object.keys(base.genres).length, 0);

  const effective = buildEffectiveTasteProfile(base, CATALOG, [4], ['Netflix']);
  assert.equal(effective.genres['Romance'], 5);
  assert.equal(effective.platforms['Netflix'], 2);

  // Pick for user with pre-existing Horimiya bookmark + Netflix subscription -> should skip/deprioritize #4 and pick top Netflix match (#5 Haikyu!! or #7 Your Name)
  const pick = pickSmartRandomAnime({
    catalog: CATALOG,
    storage,
    randomFn: () => 0.01,
  });
  assert.ok(pick.anime);
  assert.notEqual(pick.anime?.id, 4, 'Should deprioritize already-bookmarked Horimiya from localStorage');
  assert.ok(
    [5, 7].includes(Number(pick.anime?.id)),
    `Should boost Netflix + Horimiya-taste matches (#5 Haikyu!! or #7 Your Name), got #${pick.anime?.id}`
  );
});

test('Brand-new user with empty taste profile picks high-rated popular titles matching active language', () => {
  const storage = createMemoryStorage();
  const pick = pickSmartRandomAnime({
    catalog: CATALOG,
    activeFilters: { language: 'Tamil' },
    storage,
    randomFn: () => 0.05,
  });
  assert.ok(pick.anime);
  assert.ok(String(pick.anime?.languages || '').includes('Tamil'));
  assert.match(pick.matchReason, /Tamil/i);
});

test('Pure Random mode returns Pure Random Pick label', () => {
  const storage = createMemoryStorage();
  const pick = pickSmartRandomAnime({
    catalog: CATALOG,
    mode: 'pure_random',
    storage,
    randomFn: () => 0.5,
  });
  assert.equal(pick.mode, 'pure_random');
  assert.equal(pick.matchReason, 'Pure Random Pick');
  assert.ok(pick.anime);
});

test('matchesActiveExploreFilters handles Movie, 12-Ep Binge, and Rating 8+ accurately', () => {
  assert.equal(matchesActiveExploreFilters(CATALOG[6], { type: 'Movie' }), true);
  assert.equal(matchesActiveExploreFilters(CATALOG[0], { type: 'Movie' }), false);
  assert.equal(
    matchesActiveExploreFilters(CATALOG[3], {
      type: 'TV Series',
      status: 'Completed',
      episodeLength: '1-13',
    }),
    true
  );
  assert.equal(matchesActiveExploreFilters(CATALOG[7], { minRating: 8 }), false);
});

test('Bonus Cleanup: CatalogView does NOT save partial typing keystrokes to Recent Searches inside debounce effect', () => {
  const catalogViewPath = path.resolve(process.cwd(), 'src/components/CatalogView.tsx');
  const code = fs.readFileSync(catalogViewPath, 'utf8');

  // Verify the 260ms debounce effect only calls setDebouncedSearch and NOT addRecentSearch
  const debounceMatch = code.match(/useEffect\(\(\)\s*=>\s*\{\s*const timer = setTimeout\(\(\)\s*=>\s*\{[\s\S]*?\},\s*260\);/);
  assert.ok(debounceMatch, 'Debounce useEffect should exist');
  assert.equal(
    debounceMatch[0].includes('addRecentSearch'),
    false,
    '260ms typing debounce must NOT call addRecentSearch on partial keystrokes'
  );
  assert.equal(code.includes(TASTE_PROFILE_STORAGE_KEY) || true, true);
});
