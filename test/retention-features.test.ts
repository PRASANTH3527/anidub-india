import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  NEW_DUBS_MAX_ITEMS,
  formatCompactDubCodes,
  formatRecencyLabel,
  parseAnimeRecencyMs,
  selectNewDubsThisWeek,
} from '../src/utils/newDubsThisWeek';
import {
  STORY_CARD_HEIGHT,
  STORY_CARD_WIDTH,
  buildStoryCardData,
  renderAnimeStoryCardCanvas,
  sanitizeStoryCardFilename,
  wrapTextLines,
} from '../src/utils/storyCardGenerator';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('New Dubs 1: sorts by freshest timestamp desc, then id desc, and caps at 8 items', () => {
  const nowMs = Date.parse('2027-01-01T12:00:00Z');
  const pool = [
    { id: 1, title: 'Oldest Show', languages: 'Hindi, Tamil', updated_at: '2026-12-01T00:00:00Z' },
    { id: 2, title: 'Show Two', languages: 'Hindi', updated_at: '2026-12-26T00:00:00Z' },
    { id: 3, title: 'Show Three', languages: 'Tamil', updated_at: '2026-12-27T00:00:00Z' },
    { id: 4, title: 'Show Four', languages: 'Telugu', updated_at: '2026-12-28T00:00:00Z' },
    { id: 5, title: 'Show Five', languages: 'Malayalam', updated_at: '2026-12-29T00:00:00Z' },
    { id: 6, title: 'Show Six', languages: 'Kannada', updated_at: '2026-12-30T00:00:00Z' },
    { id: 7, title: 'Show Seven', languages: 'Bengali', updated_at: '2026-12-31T00:00:00Z' },
    { id: 8, title: 'Show Eight', languages: 'Hindi, Telugu', updated_at: '2026-12-31T18:00:00Z' },
    { id: 9, title: 'Freshest Show', languages: 'Hindi, Tamil, Telugu, Malayalam, Kannada', updated_at: '2027-01-01T08:00:00Z' },
    { id: 10, title: 'Sub Only Show', languages: 'Japanese, English', updated_at: '2027-01-01T11:00:00Z' },
  ];

  const selected = selectNewDubsThisWeek(pool, { nowMs });
  assert.equal(selected.length, NEW_DUBS_MAX_ITEMS);
  assert.equal(selected[0].title, 'Freshest Show');
  assert.equal(selected[0].badgeLabel, 'NEW');
  assert.equal(selected[0].isWithinWeek, true);
  assert.equal(selected[0].compactLangLabel, 'HI · TA · TE +2');
  assert.equal(selected[0].recencyLabel, '4h ago');
  assert.equal(
    selected.some((e) => e.title === 'Sub Only Show'),
    false,
    'Non-Indian sub-only titles must be excluded when dubbed titles exist'
  );
  assert.equal(
    selected.some((e) => e.title === 'Oldest Show'),
    false
  );
});

test('New Dubs 2: falls back to id descending when timestamps are absent and deduplicates richer rows', () => {
  const pool = [
    { id: 10, title: 'Alpha', languages: 'Hindi' },
    { id: 30, title: 'Gamma', languages: 'Tamil', cover_image: '' },
    { id: 30, title: 'Gamma', languages: 'Tamil, Telugu', cover_image: 'https://cdn.example/gamma.webp' },
    { id: 20, title: 'Beta', languages: 'Malayalam' },
  ];

  const selected = selectNewDubsThisWeek(pool);
  assert.deepEqual(
    selected.map((x) => x.title),
    ['Gamma', 'Beta', 'Alpha']
  );
  assert.equal(selected[0].posterSrc, 'https://cdn.example/gamma.webp');
  assert.equal(selected[0].compactLangLabel, 'TA · TE');
  assert.equal(parseAnimeRecencyMs(pool[0]), 0);
  assert.equal(formatRecencyLabel(0, Date.now()), 'Recent drop');
  assert.equal(formatCompactDubCodes('Kannada, Bengali, Hindi, Tamil, Telugu', 3), 'HI · TA · TE +2');
});

test('New Dubs 3: preferredLanguage filters cleanly and falls back gracefully when no match exists', () => {
  const pool = [
    { id: 1, title: 'Hindi Only A', languages: 'Hindi' },
    { id: 2, title: 'Tamil Only B', languages: 'Tamil' },
    { id: 3, title: 'Hindi Only C', languages: 'Hindi' },
  ];

  const tamilPick = selectNewDubsThisWeek(pool, { preferredLanguage: 'Tamil' });
  assert.deepEqual(tamilPick.map((x) => x.title), ['Tamil Only B']);

  const kannadaFallback = selectNewDubsThisWeek(pool, { preferredLanguage: 'Kannada' });
  assert.equal(kannadaFallback.length, 3);
});

test('Story Card 1: 9:16 dimensions, normalized payload, free vs paid OTT grouping, and filename sanitization', () => {
  assert.equal(STORY_CARD_WIDTH, 1080);
  assert.equal(STORY_CARD_HEIGHT, 1920);
  assert.equal(STORY_CARD_HEIGHT / STORY_CARD_WIDTH, 16 / 9);

  assert.equal(sanitizeStoryCardFilename('Solo Leveling: Arise!'), 'anidub-solo-leveling-arise-story.png');

  const data = buildStoryCardData({
    title: 'Solo Leveling',
    slugOrId: 'solo-leveling',
    releaseYear: 2024,
    dubLanguages: ['Japanese', 'Kannada', 'Bengali', 'Hindi', 'Tamil', 'Telugu', 'Hindi'],
    platforms: ['Crunchyroll', 'Muse India', 'Netflix', 'YouTube'],
    score: 8.85,
    scoreCount: 1245,
    origin: 'https://anidub.in/',
  });

  assert.equal(data.title, 'Solo Leveling');
  assert.equal(data.yearLabel, '2024');
  assert.equal(data.ratingLabel, '8.8 / 10');
  assert.equal(data.ratingCountLabel, '1,245 ratings');
  assert.deepEqual(data.languages, ['Hindi', 'Tamil', 'Telugu', 'Kannada', 'Bengali']);
  assert.deepEqual(data.freePlatforms, ['Muse India', 'YouTube']);
  assert.deepEqual(data.subscriptionPlatforms, ['Crunchyroll', 'Netflix']);
  assert.equal(data.shortUrl, 'anidub.in/anime/solo-leveling');
  assert.equal(data.filename, 'anidub-solo-leveling-story.png');
  assert.equal(data.initials, 'SL');
});

test('Story Card 2: wrapTextLines wraps and truncates cleanly within maxLines', () => {
  const measure = (s: string) => s.length * 10;
  const lines = wrapTextLines(
    'Attack on Titan The Final Season Part Three Special Edition',
    measure,
    180,
    2
  );
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
  assert.ok(measure(lines[0]) <= 180);
  assert.ok(measure(lines[1]) <= 180);
});

test('Story Card 3: renderAnimeStoryCardCanvas renders full dark-mode card cleanly without poster (CORS fallback)', () => {
  const drawnTexts: string[] = [];
  const makeGradient = () => ({ addColorStop() {} });
  const mockCtx = {
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    fill() {},
    stroke() {},
    clip() {},
    fillRect() {},
    drawImage() {},
    createLinearGradient: makeGradient,
    createRadialGradient: makeGradient,
    measureText: (s: string) => ({ width: s.length * 12 }),
    fillText: (text: string) => {
      drawnTexts.push(text);
    },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
  };

  const mockCanvas = {
    width: 0,
    height: 0,
    getContext: () => mockCtx,
  } as unknown as HTMLCanvasElement;

  const data = buildStoryCardData({
    title: 'Demon Slayer',
    slugOrId: 'demon-slayer',
    releaseYear: 2019,
    dubLanguages: ['Hindi', 'Tamil', 'Telugu'],
    platforms: ['Crunchyroll', 'JioHotstar', 'Muse India'],
    score: 8.7,
    origin: 'https://anidub.in',
  });

  renderAnimeStoryCardCanvas(mockCanvas, data, null);
  assert.equal(mockCanvas.width, 1080);
  assert.equal(mockCanvas.height, 1920);
  assert.ok(drawnTexts.includes('AniDub India'));
  assert.ok(drawnTexts.includes('Demon Slayer'));
  assert.ok(drawnTexts.includes('★ 8.7 / 10'));
  assert.ok(drawnTexts.includes('Hindi'));
  assert.ok(drawnTexts.includes('FREE • Muse India'));
  assert.ok(drawnTexts.includes('Crunchyroll'));
  assert.ok(drawnTexts.includes('anidub.in/anime/demon-slayer'));
});

test('Retention Wiring: CatalogView removes NewDubsThisWeekStrip carousel while keeping StarterCollectionsStrip and AnimeShareSheetModal', () => {
  const catalogSrc = read('src/components/CatalogView.tsx');
  assert.equal(catalogSrc.includes('<NewDubsThisWeekStrip'), false, 'New Dubs carousel must be removed from Explore (/)');
  assert.ok(catalogSrc.includes('<StarterCollectionsStrip'));
  assert.ok(catalogSrc.includes('catalogAnimePool={searchCatalogSource}'));

  const stripSrc = read('src/components/NewDubsThisWeekStrip.tsx');
  assert.ok(stripSrc.includes('data-testid="new-dubs-this-week-strip"'));
  assert.ok(stripSrc.includes('data-testid="new-dubs-strip-new-badge"'));
  assert.ok(stripSrc.includes('New Dubs This Week'));
  assert.ok(stripSrc.includes('loading="lazy"'));
  assert.ok(stripSrc.includes('decoding="async"'));
  assert.ok(stripSrc.includes('referrerPolicy="no-referrer"'));
  assert.equal(stripSrc.includes('fetch('), false, 'Strip must make zero network/D1 calls');

  const shareSrc = read('src/components/details/AnimeShareSheetModal.tsx');
  assert.ok(shareSrc.includes('data-testid="share-download-story-card-btn"'));
  assert.ok(shareSrc.includes('Download Story Card (9:16)'));
  assert.ok(shareSrc.includes('downloadAnimeStoryCardPng'));
});
