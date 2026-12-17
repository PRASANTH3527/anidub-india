import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { applySmartFilters } from '../utils/smartFilters';
import { filterCatalogForDubHub, parseDubHubPath } from '../utils/dubHubs';
import { filterAndSortCatalog } from '../utils/pagination';
import { matchesActiveExploreFilters } from '../utils/tasteEngine';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const SAMPLE_CATALOG = [
  {
    id: 1,
    title: 'Solo Leveling',
    slug: 'solo-leveling',
    synopsis: 'Action fantasy',
    genres: 'Action, Fantasy',
    status: 'Completed',
    airing_status: 'Completed',
    rating: 8.6,
    popularity: 99,
    year: 2024,
    episodes_count: 12,
    languages: 'Hindi, Tamil, Telugu',
    platform: 'Crunchyroll',
    type: 'TV Series',
  },
  {
    id: 2,
    title: 'Bride of the Barrier Master',
    slug: 'bride-of-the-barrier-master',
    synopsis: 'Upcoming romance fantasy',
    genres: 'Fantasy, Romance',
    status: 'Upcoming',
    airing_status: 'Upcoming',
    rating: 0,
    popularity: 70,
    year: 2027,
    episodes_count: 0,
    languages: 'Tamil, Telugu',
    platform: 'Crunchyroll',
    type: 'TV Series',
  },
  {
    id: 3,
    title: 'Steel Ball Run',
    slug: 'steel-ball-run',
    synopsis: 'Upcoming adventure movie',
    genres: 'Action, Adventure',
    status: 'Completed',
    airing_status: 'Upcoming',
    rating: 0,
    popularity: 88,
    year: 2027,
    episodes_count: 0,
    languages: 'Hindi, Tamil',
    platform: 'Netflix',
    type: 'Movie',
  },
  {
    id: 4,
    title: 'Dandadan Simulcast',
    slug: 'dandadan-simulcast',
    synopsis: 'Airing comedy sci-fi',
    genres: 'Action, Comedy',
    status: 'Airing',
    airing_status: 'Airing',
    rating: 8.5,
    popularity: 95,
    year: 2026,
    episodes_count: 12,
    languages: 'Tamil, Hindi',
    platform: 'Muse India',
    type: 'TV Series',
  },
];

test('applySmartFilters filters accurately by Upcoming, Airing, and Completed status', () => {
  const upcomingOnly = applySmartFilters(SAMPLE_CATALOG, { status: 'Upcoming' });
  assert.deepEqual(
    upcomingOnly.map((a) => a.id),
    [2, 3]
  );

  const upcomingTamilTv = applySmartFilters(SAMPLE_CATALOG, {
    status: 'Upcoming',
    type: 'TV Series',
    selectedLanguage: 'Tamil',
  });
  assert.deepEqual(
    upcomingTamilTv.map((a) => a.id),
    [2]
  );

  const airingOnly = applySmartFilters(SAMPLE_CATALOG, { status: 'Airing' });
  assert.deepEqual(
    airingOnly.map((a) => a.id),
    [4]
  );

  const completedOnly = applySmartFilters(SAMPLE_CATALOG, { status: 'Completed' });
  assert.deepEqual(
    completedOnly.map((a) => a.id),
    [1]
  );

  const allStatus = applySmartFilters(SAMPLE_CATALOG, { status: 'All Status' });
  assert.equal(allStatus.length, 4);
});

test('filterCatalogForDubHub filters Upcoming titles cleanly across Language, OTT, and Free hubs', () => {
  const tamilHub = parseDubHubPath('/dubs/tamil')!;
  const tamilUpcoming = filterCatalogForDubHub(SAMPLE_CATALOG, tamilHub, {
    upcomingOnly: true,
  });
  assert.deepEqual(
    tamilUpcoming.map((a) => a.id).sort((a, b) => a - b),
    [2, 3]
  );

  const crHub = parseDubHubPath('/ott/crunchyroll')!;
  const crUpcoming = filterCatalogForDubHub(SAMPLE_CATALOG, crHub, {
    upcomingOnly: true,
  });
  assert.deepEqual(
    crUpcoming.map((a) => a.id),
    [2]
  );

  const freeHub = parseDubHubPath('/free-dubbed-anime')!;
  const freeUpcoming = filterCatalogForDubHub(SAMPLE_CATALOG, freeHub, {
    upcomingOnly: true,
  });
  assert.deepEqual(freeUpcoming, []);
});

test('filterAndSortCatalog supports status=Upcoming for LanguageLandingView', () => {
  const hindiUpcoming = filterAndSortCatalog(SAMPLE_CATALOG, {
    language: 'Hindi',
    status: 'Upcoming',
    sort: 'title',
  });
  assert.deepEqual(
    hindiUpcoming.map((a) => a.id),
    [3]
  );
});

test('matchesActiveExploreFilters honors Upcoming, Airing, and Completed canonical status', () => {
  const upcomingMatches = SAMPLE_CATALOG.filter((item) =>
    matchesActiveExploreFilters(item as any, { status: 'Upcoming' })
  );
  assert.deepEqual(
    upcomingMatches.map((a) => a.id),
    [2, 3]
  );

  const completedMatches = SAMPLE_CATALOG.filter((item) =>
    matchesActiveExploreFilters(item as any, { status: 'Completed' })
  );
  assert.deepEqual(
    completedMatches.map((a) => a.id),
    [1]
  );

  const airingMatches = SAMPLE_CATALOG.filter((item) =>
    matchesActiveExploreFilters(item as any, { status: 'Airing' })
  );
  assert.deepEqual(
    airingMatches.map((a) => a.id),
    [4]
  );
});

test('All filter areas expose Upcoming filter controls', () => {
  const catalogView = read('src/components/CatalogView.tsx');
  assert.ok(
    catalogView.includes('data-testid={`essential-filter-${opt.id}`}') &&
      catalogView.includes("id: 'upcoming'"),
    'CatalogView Essential Filters must include Upcoming toggle'
  );
  assert.ok(
    catalogView.includes("const STATUSES = ['All Status', 'Airing', 'Completed', 'Upcoming']"),
    'CatalogView Release Status pills must include Upcoming'
  );

  const seoHubView = read('src/components/SeoDubHubView.tsx');
  assert.ok(
    seoHubView.includes('data-testid="hub-filter-upcoming"'),
    'SeoDubHubView filter bar must include Upcoming toggle'
  );

  const langLandingView = read('src/components/LanguageLandingView.tsx');
  assert.ok(
    langLandingView.includes('data-testid="language-landing-status-filter"') &&
      langLandingView.includes('<option value="Upcoming">Upcoming</option>'),
    'LanguageLandingView filter bar must include Upcoming option'
  );

  const matchmakerView = read('src/components/RecommendationSystem.tsx');
  assert.ok(
    matchmakerView.includes('matchmaker-status-pill-') &&
      matchmakerView.includes("'Upcoming'"),
    'RecommendationSystem filter card must include Upcoming pill'
  );

  const adminCatalogTab = read('src/components/admin/AdminCatalogTab.tsx');
  assert.ok(
    adminCatalogTab.includes('<option value="Upcoming">Upcoming</option>'),
    'AdminCatalogTab status filter must include Upcoming option'
  );
});
