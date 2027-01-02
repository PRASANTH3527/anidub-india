import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  COMMAND_PALETTE_LANGUAGE_HUBS,
  buildCommandPaletteResults,
  buildExploreFilterUrlForOtt,
  shouldIgnoreCommandShortcut,
} from '../src/utils/commandPalette.ts';
import { buildCardQuickPeekData } from '../src/utils/cardQuickPeek.ts';

const SAMPLE_CATALOG = [
  {
    id: 101,
    slug: 'jujutsu-kaisen',
    title: 'Jujutsu Kaisen',
    year: 2020,
    rating: 8.6,
    popularity: 99,
    episodes_count: 47,
    languages: ['Hindi', 'Tamil', 'Telugu'],
    platform: 'Crunchyroll, Netflix',
    genres: 'Action, Supernatural',
    dub_matrix: [
      { language_code: 'Hindi', season_number: 1, availability_status: 'available', dubbed_episodes: 24, total_episodes: 24 },
      { language_code: 'Hindi', season_number: 2, availability_status: 'available', dubbed_episodes: 23, total_episodes: 23 },
      { language_code: 'Tamil', season_number: 1, availability_status: 'available', dubbed_episodes: 24, total_episodes: 24 },
      { language_code: 'Telugu', season_number: 1, availability_status: 'partial', dubbed_episodes: 12, total_episodes: 24 },
    ],
  },
  {
    id: 102,
    slug: 'hunter-x-hunter',
    title: 'Hunter x Hunter',
    year: 2011,
    rating: 9.0,
    popularity: 95,
    episodes_count: 148,
    languages: ['Hindi', 'Tamil', 'Telugu'],
    platform: 'Muse India, Crunchyroll',
    genres: 'Adventure, Action',
    dub_matrix: [
      { language_code: 'TE', season_number: 1, availability_status: 'ongoing', dubbed_episodes: 50, total_episodes: 148 },
    ],
  },
  {
    id: 103,
    slug: 'shin-chan-movie',
    title: 'Crayon Shin-chan: The Movie',
    type: 'Movie',
    year: 2024,
    rating: 7.4,
    popularity: 70,
    languages: ['Hindi'],
    platform: 'Sony YAY!',
    genres: 'Comedy',
  },
];

test('Desktop Upgrade 1a: buildCommandPaletteResults returns nav routes, OTT toggles, all 6 language hubs, and top anime on empty query', () => {
  const results = buildCommandPaletteResults('', SAMPLE_CATALOG);

  assert.equal(COMMAND_PALETTE_LANGUAGE_HUBS.length, 6);
  const routePaths = results.filter((r) => r.category === 'navigate').map((r) => r.routePath);
  assert.ok(routePaths.includes('/schedule'));
  assert.ok(routePaths.includes('/watchlist'));
  assert.ok(routePaths.includes('/ott-comparison-india'));

  const ottTitles = results.filter((r) => r.category === 'ott-filter').map((r) => r.title);
  assert.ok(ottTitles.some((t) => t.includes('Crunchyroll')));
  assert.ok(ottTitles.some((t) => t.includes('Muse India')));
  assert.ok(ottTitles.some((t) => t.includes('Free')));

  const hubLangs = results.filter((r) => r.category === 'language-hub').map((r) => r.languageName);
  assert.deepEqual(hubLangs, ['Hindi', 'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Bengali']);

  const animeTitles = results.filter((r) => r.category === 'anime').map((r) => r.title);
  assert.equal(animeTitles[0], 'Jujutsu Kaisen');
  assert.ok(animeTitles.includes('Hunter x Hunter'));
});

test('Desktop Upgrade 1b: buildCommandPaletteResults ranks matching anime titles, hubs, OTTs, and routes', () => {
  const animeMatch = buildCommandPaletteResults('jujutsu', SAMPLE_CATALOG);
  assert.equal(animeMatch[0]?.category, 'anime');
  assert.equal(animeMatch[0]?.title, 'Jujutsu Kaisen');

  const ottMatch = buildCommandPaletteResults('muse', SAMPLE_CATALOG);
  assert.ok(ottMatch.some((r) => r.id === 'ott-muse-india'));
  assert.ok(ottMatch.some((r) => r.title === 'Hunter x Hunter'));

  const hubMatch = buildCommandPaletteResults('malayalam', SAMPLE_CATALOG);
  assert.ok(hubMatch.some((r) => r.routePath === '/malayalam-dubbed-anime'));

  const navMatch = buildCommandPaletteResults('comparison', SAMPLE_CATALOG);
  assert.ok(navMatch.some((r) => r.routePath === '/ott-comparison-india'));
});

test('Desktop Upgrade 1c: shouldIgnoreCommandShortcut handles Cmd/Ctrl+K, /, form inputs, and key repeat', () => {
  assert.equal(shouldIgnoreCommandShortcut({ key: 'k', metaKey: true }), 'toggle');
  assert.equal(shouldIgnoreCommandShortcut({ key: 'K', ctrlKey: true }), 'toggle');
  assert.equal(shouldIgnoreCommandShortcut({ key: 'k', ctrlKey: true, altKey: true }), null);
  assert.equal(shouldIgnoreCommandShortcut({ key: 'k', metaKey: true, repeat: true }), null);

  assert.equal(shouldIgnoreCommandShortcut({ key: '/' }, { tagName: 'BODY' }), 'open');
  assert.equal(shouldIgnoreCommandShortcut({ key: '/' }, { tagName: 'INPUT' }), null);
  assert.equal(shouldIgnoreCommandShortcut({ key: '/' }, { tagName: 'TEXTAREA' }), null);
  assert.equal(shouldIgnoreCommandShortcut({ key: '/' }, { tagName: 'SELECT' }), null);
  assert.equal(shouldIgnoreCommandShortcut({ key: '/' }, { tagName: 'DIV', isContentEditable: true }), null);
});

test('Desktop Upgrade 1d: buildExploreFilterUrlForOtt builds expected query strings', () => {
  assert.equal(buildExploreFilterUrlForOtt({ platform: 'Crunchyroll' }), '/?platform=Crunchyroll');
  assert.equal(buildExploreFilterUrlForOtt({ platform: 'Muse India' }), '/?platform=Muse+India');
  assert.equal(buildExploreFilterUrlForOtt({ freeLegal: true }), '/?freeLegal=true');
});

test('Desktop Upgrade 2a: buildCardQuickPeekData computes Hero Dub Coverage, partial episodes, Movie mode, cut trust, and free OTT tags', () => {
  const jjk = buildCardQuickPeekData(SAMPLE_CATALOG[0]);
  assert.equal(jjk.coverageLine, 'HI: S1–S2 · TA: S1 · TE: 12/24 ep');
  assert.equal(jjk.dubCutBadge?.kind, 'uncut-ott');
  assert.ok(jjk.platforms.some((p) => p.name === 'Crunchyroll' && p.isFree === false));
  assert.ok(jjk.platforms.some((p) => p.name === 'Netflix' && p.isFree === false));

  const hxh = buildCardQuickPeekData(SAMPLE_CATALOG[1]);
  assert.ok(hxh.coverageSummary.some((c) => c.code === 'TE' && c.label === 'TE: 50/148 ep'));
  assert.ok(hxh.platforms.some((p) => p.name === 'Muse India' && p.isFree === true));
  assert.equal(hxh.dubCutBadge?.kind, 'uncut-ott');

  const movie = buildCardQuickPeekData(SAMPLE_CATALOG[2]);
  assert.equal(movie.episodesLabel, 'Movie');
  assert.equal(movie.coverageLine, 'HI: Movie');
  assert.equal(movie.dubCutBadge?.kind, 'tv-edit');
});

test('Desktop Upgrades source wiring checks for CommandPaletteModal, AnimeCard, Navbar, and App', () => {
  const modalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CommandPaletteModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('ArrowDown'));
  assert.ok(modalSrc.includes('ArrowUp'));
  assert.ok(modalSrc.includes('Enter'));
  assert.ok(modalSrc.includes('Escape'));

  const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AnimeCard.tsx'), 'utf8');
  assert.ok(cardSrc.includes('350'));
  assert.ok(cardSrc.includes('data-testid="anime-card-quick-peek"'));
  assert.ok(cardSrc.includes('data-side='));
  assert.ok(cardSrc.includes('buildCardQuickPeekData'));

  const navSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
  assert.ok(navSrc.includes('data-testid="navbar-command-palette-trigger"'));

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('CommandPaletteModal'));
  assert.ok(appSrc.includes('onOpenCommandPalette'));
});
