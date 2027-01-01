import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatMessageDateSeparator } from '../src/components/community/chat/chatTypes';
import { DUB_HUB_LANGUAGES } from '../src/utils/dubHubs';

const read = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');

test('1. Tamil UI localization on Tier List, PWA banner, language switch toast, and toast offset', () => {
  const taTools = JSON.parse(read('src/i18n/locales/ta/tools.json'));
  const enTools = JSON.parse(read('src/i18n/locales/en/tools.json'));
  const taCommon = JSON.parse(read('src/i18n/locales/ta/common.json'));
  const enCommon = JSON.parse(read('src/i18n/locales/en/common.json'));

  for (const key of [
    'interactiveRanking',
    'undo',
    'exportShare',
    'dropOrTapAssign',
    'unrankedPool',
  ]) {
    assert.ok(enTools.tierList[key], `en/tools.json missing tierList.${key}`);
    assert.ok(taTools.tierList[key], `ta/tools.json missing tierList.${key}`);
    assert.notEqual(
      taTools.tierList[key],
      enTools.tierList[key],
      `ta/tools.json tierList.${key} must be translated into Tamil`
    );
  }

  assert.ok(taCommon.pwa?.installTitle && enCommon.pwa?.installTitle);
  assert.notEqual(taCommon.pwa.installTitle, enCommon.pwa.installTitle);

  const tierListCode = read('src/components/AnimeTierListMaker.tsx');
  assert.ok(tierListCode.includes("t('tools:tierList.interactiveRanking'"));
  assert.ok(tierListCode.includes("t('tools:tierList.undo'"));
  assert.ok(tierListCode.includes("t('tools:tierList.exportShare'"));
  assert.ok(tierListCode.includes("t('tools:tierList.dropOrTapAssign'"));
  assert.ok(tierListCode.includes("t('tools:tierList.unrankedPool'"));

  const langSelectorCode = read('src/components/i18n/LanguageSelector.tsx');
  assert.ok(
    langSelectorCode.includes("i18n.getFixedT(resolvedCode, 'common')"),
    'LanguageSelector must resolve confirmation toast in the newly selected language'
  );

  const toastCode = read('src/components/DynamicIsland.tsx');
  assert.ok(
    toastCode.includes('lg:top-[4.6rem]'),
    'Toast container must be offset below the sticky top navbar'
  );
});

test('2. For You includes Kannada & Bengali, Reviews start unselected, and Catalog removes duplicate TV/Movie filters', () => {
  const recCode = read('src/components/RecommendationSystem.tsx');
  assert.ok(
    recCode.includes("'Kannada', 'Bengali'"),
    'For You must include Kannada and Bengali Dub Language filters in canonical order'
  );

  const pickerCode = read('src/components/details/HalfPointRatingPicker.tsx');
  assert.ok(pickerCode.includes('score: number | null;'));
  assert.ok(pickerCode.includes('Select a score'));

  const dubReviewsCode = read('src/components/details/RegionalDubReviewsPanel.tsx');
  assert.ok(dubReviewsCode.includes('const [hasSelectedScore, setHasSelectedScore] = useState<boolean>(false);'));
  assert.ok(dubReviewsCode.includes('score={hasSelectedScore ? liveOverallScore : null}'));

  const animeRatingsCode = read('src/components/details/AnimeUserRatingsSection.tsx');
  assert.ok(animeRatingsCode.includes('useState<number | null>(() =>'));
  assert.ok(animeRatingsCode.includes(': null'));

  const catalogCode = read('src/components/CatalogView.tsx');
  const essentialBlock = catalogCode.slice(
    catalogCode.indexOf('data-testid="essential-filters-section"'),
    catalogCode.indexOf('data-testid="essential-filters-section"') + 2000
  );
  assert.ok(!essentialBlock.includes("id: 'tv-series'"), 'Duplicate TV Series filter must be removed from Essential Filters');
  assert.ok(!essentialBlock.includes("id: 'movies'"), 'Duplicate Movies filter must be removed from Essential Filters');
});

test('3. Consistent Kannada -> Bengali ordering, active nav highlight on Hub/OTT pages, and priorityPlatform on OTT hubs', () => {
  const hubLangOrder = DUB_HUB_LANGUAGES.map((l) => l.label);
  assert.ok(
    hubLangOrder.indexOf('Kannada') < hubLangOrder.indexOf('Bengali'),
    'DUB_HUB_LANGUAGES must order Kannada before Bengali'
  );

  const feedbackCode = read('src/components/FeedbackSection.tsx');
  assert.ok(
    feedbackCode.indexOf("name: 'Kannada'") < feedbackCode.indexOf("name: 'Bengali'"),
    'REGIONAL_FOOTER_LANGUAGES must order Kannada before Bengali'
  );

  const navbarCode = read('src/components/Navbar.tsx');
  assert.ok(navbarCode.includes("activeTab === 'dubhub'"));
  assert.ok(navbarCode.includes("activeTab === 'language'"));

  const cardCode = read('src/components/AnimeCard.tsx');
  assert.ok(cardCode.includes('priorityPlatform?: string | null;'));

  const hubViewCode = read('src/components/SeoDubHubView.tsx');
  assert.ok(hubViewCode.includes('priorityPlatform={hubRoute.canonicalPlatform || null}'));
});

test('4. Legal article skeleton, /chat date divider year, PWA banner scoping, guest profile notifications, and dynamic footer year', () => {
  const skeletonCode = read('src/components/SkeletonGrid.tsx');
  assert.ok(skeletonCode.includes('export const LegalPageSkeleton'));
  assert.ok(skeletonCode.includes("case 'legal':"));

  const appCode = read('src/App.tsx');
  assert.ok(appCode.includes('<ViewLoadingFallback tab="legal" />'));
  assert.ok(!appCode.includes("{!isAdminRouteActive && activeTab !== 'chat' && <PwaInstallBanner />}"));

  const formatted = formatMessageDateSeparator('2026-11-15T10:00:00.000Z');
  assert.ok(formatted.includes('2026'), `Expected year 2026 in date divider, got "${formatted}"`);

  const profileCode = read('src/components/ProfileView.tsx');
  assert.ok(profileCode.includes('Sign in to manage notifications'));
  assert.ok(profileCode.includes("t('common:off', 'Off')"));

  const feedbackCode = read('src/components/FeedbackSection.tsx');
  assert.ok(feedbackCode.includes('© {new Date().getFullYear()} AniDub India. All rights reserved.'));
  assert.ok(!feedbackCode.includes('© 2026 AniDub India'));
});
