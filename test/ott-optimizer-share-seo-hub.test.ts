import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  INDIAN_OTT_MONTHLY_PRICES,
  computeBestValueOttRecommendation,
  getIndianOttPriceInfo,
} from '../src/utils/ottOptimizer';
import { buildCoverageStoryCardData } from '../src/utils/storyCardGenerator';
import { buildAnimeSharePayload, buildDynamicSitemapXml } from '../src/utils/seoMeta';
import {
  buildDubHubSeoMeta,
  filterCatalogForDubHub,
  isFreeOfficialPlatformAnime,
  parseDubHubPath,
} from '../src/utils/dubHubs';

describe('OTT Optimizer, Coverage Story Card, Creator Copy & /free-dubbed-anime-india Hub', () => {
  describe('1. Best Value for [Selected Language] Optimizer', () => {
    it('defines static Indian monthly pricing for all paid and free official OTTs', () => {
      assert.equal(getIndianOttPriceInfo('Crunchyroll')?.monthlyPriceInr, 79);
      assert.equal(getIndianOttPriceInfo('Crunchyroll')?.priceLabel, '₹79/mo');
      assert.equal(getIndianOttPriceInfo('Muse India')?.monthlyPriceInr, 0);
      assert.equal(getIndianOttPriceInfo('Amazon MX Player')?.isFree, true);
      assert.ok(INDIAN_OTT_MONTHLY_PRICES['Netflix'].monthlyPriceInr > 0);
    });

    it('recommends the highest-coverage paid OTT (lowest price on tie) paired with Free official platforms', () => {
      const catalog = [
        { id: 1, title: 'Free Show A', status: 'Completed', languages: 'Hindi, Tamil', platform: 'Muse India' },
        { id: 2, title: 'Free Show B', status: 'Completed', languages: 'Hindi, Telugu', platform: 'Ani-One India' },
        { id: 3, title: 'CR Show 1', status: 'Completed', languages: 'Hindi, Tamil', platform: 'Crunchyroll' },
        { id: 4, title: 'CR Show 2', status: 'Completed', languages: 'Hindi, Tamil', platform: 'Crunchyroll' },
        { id: 5, title: 'NF Show 1', status: 'Completed', languages: 'Hindi', platform: 'Netflix' },
      ];

      const recHindi = computeBestValueOttRecommendation(catalog, 'Hindi');
      assert.ok(recHindi);
      assert.equal(recHindi.bestPaidOtt.platformId, 'Crunchyroll');
      assert.equal(recHindi.bestPaidOtt.priceLabel, '₹79/mo');
      assert.equal(recHindi.bestPaidOtt.combinedCoveredCount, 4);
      assert.equal(recHindi.bestPaidOtt.combinedPercentage, 80);
      assert.ok(recHindi.summaryLine.includes('Crunchyroll (₹79/mo)'));
      assert.ok(recHindi.summaryLine.includes('80%'));
      assert.ok(recHindi.summaryLine.includes('Hindi'));

      const recTamil = computeBestValueOttRecommendation(catalog, 'Tamil');
      assert.ok(recTamil);
      assert.equal(recTamil.bestPaidOtt.platformId, 'Crunchyroll');
      assert.equal(recTamil.bestPaidOtt.combinedPercentage, 100);
    });

    it('handles free-only 100% coverage and empty catalogs gracefully', () => {
      assert.equal(computeBestValueOttRecommendation([], 'Hindi'), null);

      const freeOnlyCatalog = [
        { id: 1, title: 'Free Bengali Show', status: 'Completed', languages: 'Bengali', platform: 'Muse India' },
      ];
      const rec = computeBestValueOttRecommendation(freeOnlyCatalog, 'Bengali');
      assert.ok(rec);
      assert.ok(rec.summaryLine.includes('₹0/mo'));
    });

    it('wires optimizer recommendation into PlatformsPicker.tsx and OttHubSection.tsx', () => {
      const pickerSrc = fs.readFileSync(path.resolve('src/components/PlatformsPicker.tsx'), 'utf8');
      assert.ok(pickerSrc.includes('data-testid="platforms-best-value-optimizer"'));
      assert.ok(pickerSrc.includes('getIndianOttPriceInfo'));

      const hubSrc = fs.readFileSync(path.resolve('src/components/OttHubSection.tsx'), 'utf8');
      assert.ok(hubSrc.includes('data-testid="hub-best-value-optimizer"'));
      assert.ok(hubSrc.includes('computeBestValueOttRecommendation'));
    });
  });

  describe('2. Shareable 9:16 Coverage Story Card & Creator Description Copy', () => {
    it('normalizes coverage stats and groups Free vs Subscription OTTs for the 9:16 Story Card', () => {
      const data = buildCoverageStoryCardData({
        language: 'Tamil',
        selectedPlatforms: ['Crunchyroll', 'Muse India', 'Netflix'],
        coveredCount: 42,
        totalCount: 50,
        percentage: 84,
        bestValueLine: 'Crunchyroll (₹79/mo) + Free Muse India/Ani-One unlocks 90% of Tamil dubs',
        origin: 'https://anidub.in',
      });

      assert.equal(data.languageLabel, 'Tamil');
      assert.equal(data.percentage, 84);
      assert.equal(data.coveredCount, 42);
      assert.equal(data.totalCount, 50);
      assert.deepEqual(data.subscriptionPlatforms, ['Crunchyroll', 'Netflix']);
      assert.deepEqual(data.freePlatforms, ['Muse India']);
      assert.equal(data.filename, 'anidub-ott-coverage-tamil-84pct.png');
    });

    it('builds clean Telegram / YouTube creator description block with emojis, official links, and AniDub India credit', () => {
      const payload = buildAnimeSharePayload({
        title: 'Solo Leveling',
        slugOrId: 'solo-leveling',
        releaseYear: 2024,
        dubLanguages: ['Hindi', 'Tamil', 'Telugu'],
        platforms: ['Crunchyroll', 'Muse India'],
        score: 8.7,
        scoreCount: 250,
        origin: 'https://anidub.in',
        officialWatchLinks: [
          { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/solo-leveling', isFree: false },
          { name: 'Muse India', url: 'https://www.youtube.com/@MuseIndiaChannel', isFree: true },
        ],
      });

      assert.ok(payload.creatorDescriptionText.includes('🎬 Solo Leveling (2024)'));
      assert.ok(payload.creatorDescriptionText.includes('🎙️ Verified Indian Dubs: Hindi, Tamil, Telugu'));
      assert.ok(payload.creatorDescriptionText.includes('📺 Official Watch Links (India):'));
      assert.ok(payload.creatorDescriptionText.includes('https://www.crunchyroll.com/solo-leveling'));
      assert.ok(payload.creatorDescriptionText.includes('Muse India (FREE Official)'));
      assert.ok(payload.creatorDescriptionText.includes('https://anidub.in/anime/solo-leveling'));
      assert.ok(payload.creatorDescriptionText.includes('AniDub India'));
    });

    it('wires Coverage Card button in PlatformsPicker/CatalogView and Creator Copy button in AnimeShareSheetModal', () => {
      const pickerSrc = fs.readFileSync(path.resolve('src/components/PlatformsPicker.tsx'), 'utf8');
      assert.ok(pickerSrc.includes('data-testid="platforms-share-coverage-card-btn"'));
      assert.ok(pickerSrc.includes('Share My Coverage Card (9:16)'));

      const catalogSrc = fs.readFileSync(path.resolve('src/components/CatalogView.tsx'), 'utf8');
      assert.ok(catalogSrc.includes('downloadCoverageStoryCardPng'));
      assert.ok(catalogSrc.includes('computeBestValueOttRecommendation'));

      const shareSrc = fs.readFileSync(
        path.resolve('src/components/details/AnimeShareSheetModal.tsx'),
        'utf8'
      );
      assert.ok(shareSrc.includes('data-testid="share-copy-creator-block-btn"'));
      assert.ok(shareSrc.includes('Copy Telegram / YouTube Description Block'));
    });
  });

  describe('3. Dedicated /free-dubbed-anime-india SEO Hub', () => {
    it('parses /free-dubbed-anime-india and optional language sub-route cleanly', () => {
      const rootHub = parseDubHubPath('/free-dubbed-anime-india');
      assert.ok(rootHub);
      assert.equal(rootHub.kind, 'free');
      assert.equal(rootHub.path, '/free-dubbed-anime-india');
      assert.equal(rootHub.freeOnly, true);

      const hindiFreeHub = parseDubHubPath('/free-dubbed-anime-india/hindi');
      assert.ok(hindiFreeHub);
      assert.equal(hindiFreeHub.kind, 'free');
      assert.equal(hindiFreeHub.languageLabel, 'Hindi');
      assert.equal(hindiFreeHub.path, '/free-dubbed-anime-india/hindi');
    });

    it('filters Muse India, Ani-One India, Amazon MX Player, YouTube & free JioHotstar streams while excluding paid-only titles', () => {
      const catalog = [
        { id: 1, title: 'Muse Hit', status: 'Completed', languages: 'Hindi', platform: 'Muse India' },
        { id: 2, title: 'Ani-One Hit', status: 'Completed', languages: 'Tamil', platform: 'Ani-One India' },
        { id: 3, title: 'MX Hit', status: 'Completed', languages: 'Telugu', platform: 'Amazon MX Player' },
        { id: 4, title: 'YouTube Hit', status: 'Completed', languages: 'Hindi', platform: 'YouTube' },
        {
          id: 5,
          title: 'Free JioHotstar Hit',
          status: 'Completed',
          languages: 'Hindi',
          platform: 'JioHotstar',
          platforms_data: JSON.stringify([{ name: 'JioHotstar', is_free: true }]),
        },
        { id: 6, title: 'Paid JioHotstar Only', status: 'Completed', languages: 'Hindi', platform: 'JioHotstar' },
        { id: 7, title: 'Paid Crunchyroll Only', status: 'Completed', languages: 'Hindi', platform: 'Crunchyroll' },
      ];

      assert.equal(isFreeOfficialPlatformAnime(catalog[4]), true);
      assert.equal(isFreeOfficialPlatformAnime(catalog[5]), false);
      assert.equal(isFreeOfficialPlatformAnime(catalog[6]), false);

      const hub = parseDubHubPath('/free-dubbed-anime-india')!;
      const matches = filterCatalogForDubHub(catalog, hub);
      assert.deepEqual(
        matches.map((m) => m.id).sort((a, b) => a - b),
        [1, 2, 3, 4, 5]
      );
    });

    it('generates dynamic-year SEO meta, includes route in sitemap.xml, and renders H1 -> H2 -> H3 hierarchy', () => {
      const currentYear = String(new Date().getFullYear());
      const hub = parseDubHubPath('/free-dubbed-anime-india')!;
      const meta = buildDubHubSeoMeta(hub, 'https://anidub.in', undefined, [
        { id: 1, slug: 'spy-x-family', title: 'Spy x Family' },
      ]);
      assert.ok(meta.title.includes(currentYear));
      assert.ok(meta.canonicalUrl.endsWith('/free-dubbed-anime-india'));
      assert.ok(meta.description.includes('Muse India'));
      assert.ok(meta.description.includes('Ani-One India'));
      assert.ok(meta.description.includes('Amazon MX Player'));
      assert.ok(meta.description.includes('JioHotstar'));

      const xml = buildDynamicSitemapXml([], 'https://anidub.in');
      assert.ok(xml.includes('https://anidub.in/free-dubbed-anime-india'));

      const viewSrc = fs.readFileSync(path.resolve('src/components/SeoDubHubView.tsx'), 'utf8');
      assert.ok(viewSrc.includes('<h1'));
      assert.ok(viewSrc.includes('<h2'));
      assert.ok(viewSrc.includes('<h3'));
      assert.ok(viewSrc.includes('data-testid="free-hub-platform-breakdown"'));
    });
  });
});
