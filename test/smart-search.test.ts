import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeSearchText,
  toSpacelessText,
  extractDynamicAcronyms,
  scoreWordAnchoredSubsequence,
  damerauLevenshteinDistance,
  scoreAnimeMatch,
  rankAnimeSearchResults,
  type SearchableAnimeRecord,
} from '../src/utils/smartSearch';

const SAMPLE_CATALOG: SearchableAnimeRecord[] = [
  {
    id: 1,
    title: 'Dan Da Dan',
    slug: 'dan-da-dan',
    studio: 'Science SARU',
    genres: 'Action, Supernatural, Comedy',
    platform: 'Crunchyroll | Netflix | Muse India',
    languages: 'Tamil, Hindi, Telugu, English, Japanese',
    rating: 8.6,
    popularity: 950,
  },
  {
    id: 2,
    title: 'One-Punch Man',
    slug: 'one-punch-man',
    studio: 'Madhouse',
    genres: 'Action, Comedy, Superhero',
    platform: 'Netflix | Muse India',
    languages: 'Hindi, English, Japanese',
    rating: 8.5,
    popularity: 920,
  },
  {
    id: 3,
    title: 'Kaiju No. 8',
    slug: 'kaiju-no-8',
    studio: 'Production I.G',
    genres: 'Action, Sci-Fi',
    platform: 'Crunchyroll',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.3,
    popularity: 890,
  },
  {
    id: 4,
    title: 'Spy x Family',
    slug: 'spy-x-family',
    studio: 'Wit Studio / CloverWorks',
    genres: 'Action, Comedy, Slice of Life',
    platform: 'Crunchyroll | Netflix | Muse India',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.6,
    popularity: 940,
  },
  {
    id: 5,
    title: 'Attack on Titan',
    slug: 'attack-on-titan',
    studio: 'Wit Studio / MAPPA',
    genres: 'Action, Dark Fantasy',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
    rating: 9.1,
    popularity: 990,
  },
  {
    id: 6,
    title: 'My Hero Academia',
    slug: 'my-hero-academia',
    studio: 'Bones',
    genres: 'Action, Superhero, Shonen',
    platform: 'Crunchyroll | Netflix',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.0,
    popularity: 910,
  },
  {
    id: 7,
    title: 'Ghost in the Shell: SAC_2045',
    slug: 'ghost-in-the-shell-sac-2045',
    studio: 'Production I.G',
    genres: 'Sci-Fi, Cyberpunk, Action',
    platform: 'Netflix',
    languages: 'Hindi, English, Japanese',
    rating: 7.4,
    popularity: 620,
  },
  {
    id: 8,
    title: 'Demon Slayer: Kimetsu no Yaiba',
    slug: 'demon-slayer-kimetsu-no-yaiba',
    studio: 'ufotable',
    genres: 'Action, Dark Fantasy, Shonen',
    platform: 'Crunchyroll | Netflix | JioCinema',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.9,
    popularity: 995,
  },
  {
    id: 9,
    title: 'Bleach: Thousand-Year Blood War',
    slug: 'bleach-thousand-year-blood-war',
    studio: 'Pierrot Films',
    genres: 'Action, Supernatural, Shonen',
    platform: 'JioHotstar | Netflix | Ani-One Asia',
    languages: 'Hindi, Tamil, Telugu',
    rating: 9.0,
    popularity: 960,
  },
  {
    id: 10,
    title: 'The Rising of the Shield Hero',
    slug: 'the-rising-of-the-shield-hero',
    studio: 'Kinema Citrus',
    genres: 'Isekai, Action, Fantasy',
    platform: 'Crunchyroll',
    languages: 'Hindi, Tamil, Telugu',
    rating: 8.0,
    popularity: 840,
  },
  {
    id: 11,
    title: 'That Time I Got Reincarnated as a Slime',
    slug: 'that-time-i-got-reincarnated-as-a-slime',
    studio: '8bit',
    genres: 'Isekai, Fantasy, Adventure',
    platform: 'Crunchyroll | Muse India',
    languages: 'Hindi, Tamil, Telugu',
    rating: 8.4,
    popularity: 880,
  },
  {
    id: 12,
    title: 'The Unaware Atelier Master: Heavy Knight Spin-Off',
    slug: 'the-unaware-atelier-master-heavy-knight-spin-off',
    studio: 'EMT Squared',
    genres: 'Fantasy, Adventure, Action',
    platform: 'Crunchyroll',
    languages: 'Tamil, Hindi, Telugu',
    rating: 7.8,
    popularity: 710,
  },
  {
    id: 13,
    title: 'Jujutsu Kaisen',
    slug: 'jujutsu-kaisen',
    studio: 'MAPPA',
    genres: 'Action, Supernatural, Shonen',
    platform: 'Crunchyroll | Netflix',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.8,
    popularity: 985,
  },
  {
    id: 14,
    title: 'Chainsaw Man',
    slug: 'chainsaw-man',
    studio: 'MAPPA',
    genres: 'Action, Dark Fantasy',
    platform: 'Crunchyroll | Prime Video',
    languages: 'Hindi, Tamil, Telugu',
    rating: 8.6,
    popularity: 945,
  },
  {
    id: 15,
    title: 'Dragon Ball Z Kai',
    slug: 'dragon-ball-z-kai',
    studio: 'Toei Animation',
    genres: 'Action, Martial Arts, Shonen',
    platform: 'Crunchyroll | Cartoon Network India',
    languages: 'Tamil, Hindi, Telugu',
    rating: 8.7,
    popularity: 955,
  },
  {
    id: 16,
    title: "Frieren: Beyond Journey's End",
    slug: 'frieren-beyond-journeys-end',
    studio: 'Madhouse',
    genres: 'Fantasy, Adventure, Drama',
    platform: 'Crunchyroll | Netflix | Muse India',
    languages: 'Hindi, Tamil, Telugu',
    rating: 9.3,
    popularity: 975,
  },
  {
    id: 17,
    title: 'Naruto Shippuden',
    slug: 'naruto-shippuden',
    studio: 'Pierrot',
    genres: 'Action, Martial Arts, Shonen',
    platform: 'Sony YAY! | Crunchyroll | Netflix',
    languages: 'Tamil, Hindi, Telugu, Malayalam, Bengali',
    rating: 8.7,
    popularity: 990,
  },
  {
    id: 18,
    title: 'The Apothecary Diaries',
    slug: 'the-apothecary-diaries',
    studio: 'TOHO animation STUDIO / OLM',
    genres: 'Mystery, Historical, Drama',
    platform: 'Crunchyroll | Netflix',
    languages: 'Hindi, Tamil, Telugu',
    rating: 8.9,
    popularity: 930,
  },
];

test('Smart Search Engine — Zero hardcoded anime alias lists in src/utils/smartSearch.ts', () => {
  const sourcePath = path.resolve(process.cwd(), 'src/utils/smartSearch.ts');
  const sourceCode = fs.readFileSync(sourcePath, 'utf8');

  assert.equal(
    sourceCode.includes('ANIME_TITLE_ALIAS_GROUPS'),
    false,
    'smartSearch.ts must not reference ANIME_TITLE_ALIAS_GROUPS'
  );
  // Ensure no hardcoded anime titles exist inside smartSearch.ts executable code (strip comments first)
  const codeWithoutComments = sourceCode
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .toLowerCase();

  for (const forbidden of [
    'jujutsu kaisen',
    'kimetsu no yaiba',
    'attack on titan',
    'shingeki no kyojin',
    'chainsaw man',
    'thousand-year blood war',
  ]) {
    assert.equal(
      codeWithoutComments.includes(forbidden),
      false,
      `Executable code in smartSearch.ts must not hardcode "${forbidden}"`
    );
  }
});

test('Layer A — Normalized Exact & Spaceless Match (dandadan, onepunchman, kaiju 8, spyxfamily)', () => {
  assert.equal(normalizeSearchText('One-Punch Man: Season 1!'), 'one punch man season 1');
  assert.equal(toSpacelessText('Dan Da Dan'), 'dandadan');

  const dandadanRanked = rankAnimeSearchResults(SAMPLE_CATALOG, 'dandadan');
  assert.equal(dandadanRanked[0]?.title, 'Dan Da Dan');

  const opmRanked = rankAnimeSearchResults(SAMPLE_CATALOG, 'onepunchman');
  assert.equal(opmRanked[0]?.title, 'One-Punch Man');

  const kaijuRanked = rankAnimeSearchResults(SAMPLE_CATALOG, 'kaiju 8');
  assert.equal(kaijuRanked[0]?.title, 'Kaiju No. 8');

  const spyxRanked = rankAnimeSearchResults(SAMPLE_CATALOG, 'spyxfamily');
  assert.equal(spyxRanked[0]?.title, 'Spy x Family');
});

test('Layer B — Automatic Dynamic Acronym Extraction (aot, mha, gits, ds, kny, dskny, tybw, rsh, trotsh)', () => {
  const aotAcronyms = extractDynamicAcronyms('Attack on Titan');
  assert.ok(aotAcronyms.includes('aot'));

  const mhaAcronyms = extractDynamicAcronyms('My Hero Academia');
  assert.ok(mhaAcronyms.includes('mha'));

  const gitsAcronyms = extractDynamicAcronyms('Ghost in the Shell: SAC_2045');
  assert.ok(gitsAcronyms.includes('gits'));

  const dsAcronyms = extractDynamicAcronyms('Demon Slayer: Kimetsu no Yaiba');
  assert.ok(dsAcronyms.includes('ds'), 'Should extract ds from main title before colon');
  assert.ok(dsAcronyms.includes('kny'), 'Should extract kny from subtitle after colon');
  assert.ok(dsAcronyms.includes('dskny'), 'Should extract dskny from full title');

  const tybwAcronyms = extractDynamicAcronyms('Bleach: Thousand-Year Blood War');
  assert.ok(tybwAcronyms.includes('tybw'), 'Should extract tybw from subtitle after colon');

  const shieldAcronyms = extractDynamicAcronyms('The Rising of the Shield Hero');
  assert.ok(shieldAcronyms.includes('trotsh'), 'Should extract full initials trotsh');
  assert.ok(shieldAcronyms.includes('rsh'), 'Should extract stop-word-free initials rsh');

  assert.equal(rankAnimeSearchResults(SAMPLE_CATALOG, 'aot')[0]?.title, 'Attack on Titan');
  assert.equal(rankAnimeSearchResults(SAMPLE_CATALOG, 'mha')[0]?.title, 'My Hero Academia');
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'gits')[0]?.title,
    'Ghost in the Shell: SAC_2045'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'ds')[0]?.title,
    'Demon Slayer: Kimetsu no Yaiba'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'kny')[0]?.title,
    'Demon Slayer: Kimetsu no Yaiba'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'dskny')[0]?.title,
    'Demon Slayer: Kimetsu no Yaiba'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'tybw')[0]?.title,
    'Bleach: Thousand-Year Blood War'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'rsh')[0]?.title,
    'The Rising of the Shield Hero'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'trotsh')[0]?.title,
    'The Rising of the Shield Hero'
  );
});

test('Layer C — Multi-Word Token & Any-Order Prefix Match (knight heavy, slime reincarnated, ufotable, shield hero)', () => {
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'knight heavy')[0]?.title,
    'The Unaware Atelier Master: Heavy Knight Spin-Off'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'slime reincarnated')[0]?.title,
    'That Time I Got Reincarnated as a Slime'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'ufotable')[0]?.title,
    'Demon Slayer: Kimetsu no Yaiba'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'shield hero')[0]?.title,
    'The Rising of the Shield Hero'
  );
});

test('Layer D — Word-Anchored Subsequence Match (jjk, csm, dbz without hardcoding)', () => {
  assert.ok(scoreWordAnchoredSubsequence('jujutsu kaisen', 'jjk') > 0);
  assert.ok(scoreWordAnchoredSubsequence('chainsaw man', 'csm') > 0);
  assert.ok(scoreWordAnchoredSubsequence('dragon ball z kai', 'dbz') > 0);

  assert.equal(rankAnimeSearchResults(SAMPLE_CATALOG, 'jjk')[0]?.title, 'Jujutsu Kaisen');
  assert.equal(rankAnimeSearchResults(SAMPLE_CATALOG, 'csm')[0]?.title, 'Chainsaw Man');
  assert.equal(rankAnimeSearchResults(SAMPLE_CATALOG, 'dbz')[0]?.title, 'Dragon Ball Z Kai');
});

test('Layer E — Automatic Typo Tolerance via Damerau-Levenshtein (frieran, narutoo, apothekary, demonslyer)', () => {
  assert.equal(damerauLevenshteinDistance('frieran', 'frieren'), 1);
  assert.equal(damerauLevenshteinDistance('narutoo', 'naruto'), 1);
  assert.equal(damerauLevenshteinDistance('apothekary', 'apothecary'), 1);
  assert.equal(damerauLevenshteinDistance('demonslyer', 'demonslayer'), 1);

  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'frieran')[0]?.title,
    "Frieren: Beyond Journey's End"
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'narutoo')[0]?.title,
    'Naruto Shippuden'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'apothekary')[0]?.title,
    'The Apothecary Diaries'
  );
  assert.equal(
    rankAnimeSearchResults(SAMPLE_CATALOG, 'demonslyer')[0]?.title,
    'Demon Slayer: Kimetsu no Yaiba'
  );
});

test('Any brand-new future anime added to D1 automatically gets acronym, spaceless, subsequence, and typo matching', () => {
  const futureAnime: SearchableAnimeRecord = {
    id: 9999,
    title: 'Chronicles of the Astral Vanguard: Starlight Rebellion',
    slug: 'chronicles-of-the-astral-vanguard-starlight-rebellion',
    studio: 'CloverWorks',
    genres: 'Sci-Fi, Mecha',
    platform: 'Crunchyroll',
    languages: 'Tamil, Hindi',
    rating: 8.8,
    popularity: 500,
  };

  // Stop-word-free acronym: Chronicles (of) (the) Astral Vanguard -> cav
  assert.ok(scoreAnimeMatch(futureAnime, 'cav') > 0, 'Should match stop-word-free acronym cav');
  // Subtitle acronym: Starlight Rebellion -> sr
  assert.ok(scoreAnimeMatch(futureAnime, 'sr') > 0, 'Should match subtitle acronym sr');
  // Any-order token prefix: rebellion astral
  assert.ok(scoreAnimeMatch(futureAnime, 'rebellion astral') > 0, 'Should match any-order tokens');
  // Typo tolerance: vangaurd (transposition)
  assert.ok(scoreAnimeMatch(futureAnime, 'vangaurd') > 0, 'Should match 1-edit transposition typo');
});
