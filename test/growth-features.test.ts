import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseDubHubPath,
  buildDubHubPath,
  buildDubHubSeoMeta,
  filterCatalogForDubHub,
} from '../src/utils/dubHubs';

test('parseDubHubPath parses /free-dubbed-anime, /dubs/:language, /dubbed-anime/:language, and /ott/:platform/:language', () => {
  const freeRoute = parseDubHubPath('/free-dubbed-anime');
  assert.ok(freeRoute);
  assert.equal(freeRoute.kind, 'free');
  assert.equal(freeRoute.freeOnly, true);
  assert.equal(freeRoute.path, '/free-dubbed-anime');

  const tamilRoute = parseDubHubPath('/dubs/tamil');
  assert.ok(tamilRoute);
  assert.equal(tamilRoute.kind, 'language');
  assert.equal(tamilRoute.languageSlug, 'tamil');
  assert.equal(tamilRoute.languageLabel, 'Tamil');
  assert.equal(tamilRoute.path, '/dubs/tamil');

  const legacyHindiRoute = parseDubHubPath('/dubbed-anime/hindi');
  assert.ok(legacyHindiRoute);
  assert.equal(legacyHindiRoute.kind, 'language');
  assert.equal(legacyHindiRoute.languageLabel, 'Hindi');

  const crTamilRoute = parseDubHubPath('/ott/crunchyroll/tamil');
  assert.ok(crTamilRoute);
  assert.equal(crTamilRoute.kind, 'ott');
  assert.equal(crTamilRoute.platformSlug, 'crunchyroll');
  assert.equal(crTamilRoute.platformLabel, 'Crunchyroll');
  assert.equal(crTamilRoute.languageSlug, 'tamil');
  assert.equal(crTamilRoute.languageLabel, 'Tamil');

  const jhHindiRoute = parseDubHubPath('/ott/jiohotstar/hindi');
  assert.ok(jhHindiRoute);
  assert.equal(jhHindiRoute.platformLabel, 'JioHotstar');
  assert.equal(jhHindiRoute.languageLabel, 'Hindi');

  assert.equal(parseDubHubPath('/anime/solo-leveling'), null);
  assert.equal(parseDubHubPath('/ott/unknown-ott/tamil'), null);
  assert.equal(parseDubHubPath('/dubs/japanese'), null);
});

test('buildDubHubSeoMeta and buildDubHubPath generate clean SEO titles and canonical paths', () => {
  assert.equal(
    buildDubHubPath({ platformSlug: 'crunchyroll', languageSlug: 'tamil' }),
    '/ott/crunchyroll/tamil'
  );
  assert.equal(buildDubHubPath({ languageSlug: 'malayalam' }), '/dubs/malayalam');
  assert.equal(buildDubHubPath({ freeOnly: true }), '/free-dubbed-anime');

  const crTamil = parseDubHubPath('/ott/crunchyroll/tamil')!;
  const meta = buildDubHubSeoMeta(crTamil, 'https://anidub.in');
  assert.equal(meta.title, `Crunchyroll Tamil Dubbed Anime List (${new Date().getFullYear()}) — Official OTT Guide | AniDub India`);
  assert.equal(meta.canonicalUrl, 'https://anidub.in/ott/crunchyroll/tamil');
  assert.ok(meta.description.includes('Tamil'));
  assert.ok(meta.description.includes('Crunchyroll'));
});

test('filterCatalogForDubHub accurately filters catalog by Free OTTs, Platform, Language, and Media Type', () => {
  const sampleCatalog = [
    {
      id: 1,
      title: 'Solo Leveling',
      languages: 'Tamil, Hindi, Telugu',
      platform: 'Crunchyroll',
      type: 'TV Series',
      rating: 8.9,
      year: 2024,
    },
    {
      id: 2,
      title: 'Spy x Family',
      languages: 'Hindi, Tamil',
      platform: 'Muse India',
      type: 'TV Series',
      rating: 8.6,
      year: 2023,
    },
    {
      id: 3,
      title: 'Suzume',
      languages: 'Hindi',
      platform: 'Netflix',
      type: 'Movie',
      rating: 8.3,
      year: 2023,
    },
  ];

  const crTamil = parseDubHubPath('/ott/crunchyroll/tamil')!;
  const crResults = filterCatalogForDubHub(sampleCatalog, crTamil);
  assert.equal(crResults.length, 1);
  assert.equal(crResults[0].title, 'Solo Leveling');

  const freeHub = parseDubHubPath('/free-dubbed-anime')!;
  const freeResults = filterCatalogForDubHub(sampleCatalog, freeHub);
  assert.equal(freeResults.length, 1);
  assert.equal(freeResults[0].title, 'Spy x Family');

  const hindiHub = parseDubHubPath('/dubs/hindi')!;
  const hindiMovies = filterCatalogForDubHub(sampleCatalog, hindiHub, { mediaType: 'MOVIE' });
  assert.equal(hindiMovies.length, 1);
  assert.equal(hindiMovies[0].title, 'Suzume');
});

test('PWA manifest.webmanifest and sw.js enforce standalone display and strict API/Clerk cache bypass', () => {
  const manifestRaw = fs.readFileSync(
    path.join(process.cwd(), 'public/manifest.webmanifest'),
    'utf8'
  );
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, 'AniDub India');
  assert.equal(manifest.short_name, 'AniDub');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  const swCode = fs.readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');
  assert.ok(swCode.includes("url.pathname.startsWith('/api/')"), 'sw.js must bypass /api/*');
  assert.ok(swCode.includes("url.hostname.includes('clerk')"), 'sw.js must bypass Clerk auth hosts');
  assert.ok(swCode.includes("request.method !== 'GET'"), 'sw.js must bypass non-GET requests');

  const mainCode = fs.readFileSync(path.join(process.cwd(), 'src/main.tsx'), 'utf8');
  assert.ok(
    mainCode.includes('import.meta.env.PROD'),
    'src/main.tsx must register service worker in production ONLY'
  );
});
