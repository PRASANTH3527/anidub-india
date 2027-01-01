import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyPlatformDubCut,
  summarizeAnimeDubCutTrust,
} from '../src/utils/dubCutTrust';
import {
  STARTER_COLLECTIONS,
  computeStarterCollectionCounts,
  filterCatalogByStarterCollection,
  matchesStarterCollection,
} from '../src/utils/starterCollections';
import {
  buildDubHubSeoMeta,
  filterCatalogForDubHub,
  parseDubHubPath,
} from '../src/utils/dubHubs';
import {
  buildDynamicSitemapTxt,
  buildDynamicSitemapXml,
} from '../src/utils/seoMeta';

describe('Trust Badges, Starter Collections & Programmatic SEO Hubs', () => {
  describe('1. Uncut OTT vs. TV Broadcast Edit Trust Badge', () => {
    it('classifies major Indian OTTs as Uncut OTT Dub with explanatory tooltip', () => {
      for (const name of [
        'Crunchyroll',
        'Netflix India',
        'Prime Video',
        'Anime Times',
        'Muse India',
        'Ani-One India',
      ]) {
        const badge = classifyPlatformDubCut(name);
        assert.ok(badge, `Expected badge for ${name}`);
        assert.equal(badge.kind, 'uncut-ott');
        assert.equal(badge.label, 'Uncut OTT Dub');
        assert.ok(badge.tooltip.toLowerCase().includes('uncut'));
      }
    });

    it('classifies Indian TV broadcast channels as TV Broadcast Edit with tooltip', () => {
      for (const name of ['Sony YAY!', 'Cartoon Network', 'Hungama']) {
        const badge = classifyPlatformDubCut(name);
        assert.ok(badge, `Expected badge for ${name}`);
        assert.equal(badge.kind, 'tv-edit');
        assert.equal(badge.label, 'TV Broadcast Edit');
        assert.ok(badge.tooltip.toLowerCase().includes('broadcast'));
      }
    });

    it('summarizes mixed Uncut OTT + TV Edit availability with Uncut OTT prioritized', () => {
      const summary = summarizeAnimeDubCutTrust(['Sony YAY!', 'Crunchyroll', 'Muse India']);
      assert.equal(summary.hasUncutOtt, true);
      assert.equal(summary.hasTvEdit, true);
      assert.equal(summary.primaryBadge?.kind, 'uncut-ott');
      assert.equal(summary.badges.length, 2);
      assert.deepEqual(summary.uncutPlatforms, ['Crunchyroll', 'Muse India']);
      assert.deepEqual(summary.tvEditPlatforms, ['Sony YAY!']);
    });
  });

  describe('2. Curated Pan-Indian Starter Collections Strip', () => {
    const mockCatalog = [
      {
        id: 1,
        title: 'Spy x Family',
        type: 'TV Series',
        status: 'Completed',
        episodes: 12,
        rating: 8.7,
        genres: ['Comedy', 'Action', 'Family'],
        languages: ['Hindi', 'Tamil', 'Telugu'],
        platforms: ['Muse India', 'Crunchyroll'],
        ageRating: 'PG-13',
      },
      {
        id: 2,
        title: 'Dark Gore Thriller',
        type: 'TV Series',
        status: 'Completed',
        episodes: 12,
        rating: 8.1,
        genres: ['Action', 'Horror', 'Gore'],
        languages: ['Hindi'],
        platforms: ['Crunchyroll'],
        ageRating: '18+',
      },
      {
        id: 3,
        title: 'Long Airing Shonen',
        type: 'TV Series',
        status: 'Airing',
        episodes: 48,
        rating: 8.9,
        genres: ['Action', 'Adventure'],
        languages: ['Tamil', 'Telugu'],
        platforms: ['Crunchyroll'],
      },
      {
        id: 4,
        title: 'Finished Shonen Classic',
        type: 'TV Series',
        status: 'Completed',
        episodes: 64,
        rating: 9.2,
        genres: ['Action', 'Adventure', 'Shonen'],
        languages: ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali'],
        platforms: ['Netflix'],
      },
      {
        id: 5,
        title: 'Ani-One Weekend Gem',
        type: 'TV Series',
        status: 'Completed',
        episodes: 12,
        rating: 7.9,
        genres: ['Comedy', 'Slice of Life'],
        languages: ['Bengali', 'Hindi'],
        platforms: ['Ani-One India'],
      },
    ];

    it('exposes the 4 requested Starter Collections', () => {
      const labels = STARTER_COLLECTIONS.map((c) => c.label);
      assert.deepEqual(labels, [
        'Best Free YouTube Dubs',
        '12-Episode Weekend Binges',
        'Top Completed Shonen Dubs',
        'Family-Safe Dubs',
      ]);
    });

    it('filters Free YouTube Dubs accurately', () => {
      const hits = filterCatalogByStarterCollection(mockCatalog, 'free-youtube', 'All');
      assert.deepEqual(
        hits.map((a) => a.title),
        ['Spy x Family', 'Ani-One Weekend Gem']
      );
    });

    it('filters 12-Episode Weekend Binges and excludes long shows', () => {
      const hits = filterCatalogByStarterCollection(mockCatalog, 'weekend-binge', 'Hindi');
      assert.equal(hits.length, 3);
      assert.ok(hits.every((a) => a.episodes <= 13));
    });

    it('excludes airing titles from Top Completed Shonen Dubs and ranks by rating', () => {
      const hits = filterCatalogByStarterCollection(mockCatalog, 'completed-shonen', 'All');
      assert.equal(hits[0].title, 'Finished Shonen Classic');
      assert.ok(hits.every((a) => a.status === 'Completed'));
    });

    it('excludes mature/gore/18+ titles from Family-Safe Dubs', () => {
      assert.equal(matchesStarterCollection(mockCatalog[1], 'family-safe'), false);
      assert.equal(matchesStarterCollection(mockCatalog[0], 'family-safe'), true);
      const counts = computeStarterCollectionCounts(mockCatalog, 'All');
      assert.equal(counts['family-safe'], 4);
      assert.equal(counts['free-youtube'], 2);
    });
  });

  describe('3. Programmatic SEO Hubs & Sitemap Inclusion', () => {
    const completedSlugs = [
      'hindi',
      'tamil',
      'telugu',
      'malayalam',
      'kannada',
      'bengali',
    ];

    it('parses all 6 /completed-<lang>-dubbed-anime routes and /ott-comparison-india', () => {
      for (const slug of completedSlugs) {
        const parsed = parseDubHubPath(`/completed-${slug}-dubbed-anime`);
        assert.ok(parsed, `Failed to parse completed hub for ${slug}`);
        assert.equal(parsed.kind, 'completed-language');
        assert.equal(parsed.languageSlug, slug);
        assert.equal(parsed.completedOnly, true);
        assert.equal(parsed.path, `/completed-${slug}-dubbed-anime`);
      }

      const cmp = parseDubHubPath('/ott-comparison-india');
      assert.ok(cmp);
      assert.equal(cmp.kind, 'ott-comparison');
      assert.equal(cmp.path, '/ott-comparison-india');

      assert.equal(parseDubHubPath('/completed-klingon-dubbed-anime'), null);
    });

    it('filters completed-language hubs to 100% completed dubs only', () => {
      const hub = parseDubHubPath('/completed-hindi-dubbed-anime')!;
      const catalog = [
        { id: 1, title: 'Complete Show', languages: ['Hindi'], status: 'Completed', dub_status: 'complete' },
        { id: 2, title: 'Partial Show', languages: ['Hindi'], status: 'Completed', dub_status: 'partial' },
        { id: 3, title: 'Airing Show', languages: ['Hindi'], status: 'Airing' },
        { id: 4, title: 'Complete Tamil Only', languages: ['Tamil'], status: 'Completed', dub_status: 'complete' },
      ];
      const matched = filterCatalogForDubHub(catalog, hub);
      assert.deepEqual(matched.map((a) => a.title), ['Complete Show']);
    });

    it('builds SEO meta with dynamic year 2027 and valid CollectionPage JSON-LD', () => {
      const expectedYear = String(new Date().getFullYear());
      const hindiHub = parseDubHubPath('/completed-hindi-dubbed-anime')!;
      const hindiMeta = buildDubHubSeoMeta(hindiHub, 'https://anidub.in');
      assert.ok(hindiMeta.title.includes(expectedYear));
      assert.ok(hindiMeta.title.includes('Completed Hindi Dubbed Anime'));
      assert.equal(hindiMeta.canonicalUrl, 'https://anidub.in/completed-hindi-dubbed-anime');
      assert.ok(hindiMeta.jsonLd?.includes('CollectionPage'));

      const cmpHub = parseDubHubPath('/ott-comparison-india')!;
      const cmpMeta = buildDubHubSeoMeta(cmpHub, 'https://anidub.in');
      assert.ok(cmpMeta.title.includes(expectedYear));
      assert.equal(cmpMeta.canonicalUrl, 'https://anidub.in/ott-comparison-india');
      assert.ok(cmpMeta.description.includes('Crunchyroll'));
    });

    it('includes /ott-comparison-india and all 6 completed hubs in both /sitemap.xml and /sitemap.txt', () => {
      const xml = buildDynamicSitemapXml([], 'https://anidub.in');
      const txt = buildDynamicSitemapTxt([], 'https://anidub.in');

      for (const route of [
        '/ott-comparison-india',
        ...completedSlugs.map((s) => `/completed-${s}-dubbed-anime`),
      ]) {
        assert.ok(xml.includes(`https://anidub.in${route}`), `Missing ${route} in sitemap.xml`);
        assert.ok(txt.includes(`https://anidub.in${route}`), `Missing ${route} in sitemap.txt`);
      }
    });
  });

  describe('4. Component Wiring & Heading Hierarchy Checks', () => {
    it('wires Uncut OTT vs TV Edit badges in AnimeDetailPage.tsx', () => {
      const src = fs.readFileSync(path.resolve('src/components/AnimeDetailPage.tsx'), 'utf-8');
      assert.ok(src.includes('data-testid="dub-coverage-cut-badge"'));
      assert.ok(src.includes('data-testid="platform-cut-trust-badge"'));
      assert.ok(src.includes('summarizeAnimeDubCutTrust'));
      assert.ok(src.includes('classifyPlatformDubCut'));
    });

    it('wires StarterCollectionsStrip into CatalogView.tsx', () => {
      const src = fs.readFileSync(path.resolve('src/components/CatalogView.tsx'), 'utf-8');
      assert.ok(src.includes('StarterCollectionsStrip'));
      assert.ok(src.includes('activeStarterCollection'));
      assert.ok(src.includes('filterCatalogByStarterCollection'));
    });

    it('renders H1 -> H2 -> H3 hierarchy and all 6 major OTTs in OttComparisonHubView.tsx', () => {
      const src = fs.readFileSync(path.resolve('src/components/OttComparisonHubView.tsx'), 'utf-8');
      for (const ott of ['Crunchyroll', 'Netflix', 'JioHotstar', 'Prime Video', 'Muse India', 'Sony LIV']) {
        assert.ok(src.includes(`'${ott}'`), `Missing ${ott} in OttComparisonHubView`);
      }
      assert.ok(src.includes('<h1'));
      assert.ok(src.includes('<h2'));
      assert.ok(src.includes('<h3'));
    });
  });
});
