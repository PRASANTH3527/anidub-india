import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ANILIST_GRAPHQL_ENDPOINT,
  ANILIST_POSTER_SEARCH_QUERY,
  calculateContainedDimensions,
  estimateDataUrlByteSize,
  mapAniListFormatToPersonalMediaType,
  mapAniListMediaToSuggestion,
  parseAniListSearchResponse,
  searchAniListAnime,
  uploadPersonalTrackerPoster,
} from '../utils/personalPosterHelper';
import {
  MAX_PERSONAL_POSTER_DATA_URL_CHARS,
  sanitizePersonalPosterUrl,
  validatePersonalAnimeInput,
} from '../utils/personalAnimeTracker';

describe('AniList Personal Tracker Poster Search & Mapping', () => {
  it('maps AniList formats to Personal Tracker media types accurately', () => {
    assert.equal(mapAniListFormatToPersonalMediaType('TV'), 'TV Series');
    assert.equal(mapAniListFormatToPersonalMediaType('TV_SHORT'), 'TV Series');
    assert.equal(mapAniListFormatToPersonalMediaType('MOVIE'), 'Movie');
    assert.equal(mapAniListFormatToPersonalMediaType('OVA'), 'OVA');
    assert.equal(mapAniListFormatToPersonalMediaType('SPECIAL'), 'Special');
    assert.equal(mapAniListFormatToPersonalMediaType('ONA'), 'Special');
    assert.equal(mapAniListFormatToPersonalMediaType(null), 'TV Series');
  });

  it('prefers English title and falls back to Romaji with large poster and episodes', () => {
    const withEnglish = mapAniListMediaToSuggestion({
      id: 130003,
      title: { english: 'Bocchi the Rock!', romaji: 'Bocchi the Rock!' },
      format: 'TV',
      episodes: 12,
      coverImage: {
        large: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/b130003-large.png',
        medium: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/small/b130003-med.png',
      },
    });
    assert.ok(withEnglish);
    assert.equal(withEnglish.title, 'Bocchi the Rock!');
    assert.equal(withEnglish.secondaryTitle, null);
    assert.equal(withEnglish.mediaType, 'TV Series');
    assert.equal(withEnglish.episodes, 12);
    assert.equal(
      withEnglish.posterLarge,
      'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/b130003-large.png'
    );

    const romajiOnly = mapAniListMediaToSuggestion({
      id: 21519,
      title: { english: null, romaji: 'Kimi no Na wa.' },
      format: 'MOVIE',
      episodes: 1,
      coverImage: {
        large: 'https://s4.anilist.co/cover-large.jpg',
        medium: 'https://s4.anilist.co/cover-med.jpg',
      },
    });
    assert.ok(romajiOnly);
    assert.equal(romajiOnly.title, 'Kimi no Na wa.');
    assert.equal(romajiOnly.mediaType, 'Movie');
    assert.equal(romajiOnly.episodes, 1);

    const englishWithDifferentRomaji = mapAniListMediaToSuggestion({
      id: 154587,
      title: { english: 'Frieren: Beyond Journey’s End', romaji: 'Sousou no Frieren' },
      format: 'ONA',
      episodes: 28,
      coverImage: { large: 'https://s4.anilist.co/frieren.jpg', medium: null },
    });
    assert.ok(englishWithDifferentRomaji);
    assert.equal(englishWithDifferentRomaji.title, 'Frieren: Beyond Journey’s End');
    assert.equal(englishWithDifferentRomaji.secondaryTitle, 'Sousou no Frieren');
    assert.equal(englishWithDifferentRomaji.mediaType, 'Special');
    assert.equal(englishWithDifferentRomaji.posterMedium, 'https://s4.anilist.co/frieren.jpg');
  });

  it('parses AniList GraphQL Page.media response and deduplicates entries', () => {
    const results = parseAniListSearchResponse({
      data: {
        Page: {
          media: [
            {
              id: 1,
              title: { english: 'Cowboy Bebop', romaji: 'Cowboy Bebop' },
              format: 'TV',
              episodes: 26,
              coverImage: { large: 'https://example.com/cb.jpg', medium: 'https://example.com/cb-s.jpg' },
            },
            {
              id: 1,
              title: { english: 'Cowboy Bebop', romaji: 'Cowboy Bebop' },
              format: 'TV',
              episodes: 26,
              coverImage: { large: 'https://example.com/cb.jpg', medium: 'https://example.com/cb-s.jpg' },
            },
          ],
        },
      },
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].title, 'Cowboy Bebop');
  });

  it('sends POST GraphQL request to AniList and handles rate-limit/errors gracefully', async () => {
    let capturedUrl = '';
    let capturedBody = '';
    const mockFetch: typeof fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = String(init?.body ?? '');
      return new Response(
        JSON.stringify({
          data: {
            Page: {
              media: [
                {
                  id: 1535,
                  title: { english: 'Death Note', romaji: 'DEATH NOTE' },
                  format: 'TV',
                  episodes: 37,
                  coverImage: { large: 'https://s4.anilist.co/dn-l.jpg', medium: 'https://s4.anilist.co/dn-m.jpg' },
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const results = await searchAniListAnime('Death Note', { fetchImpl: mockFetch });
    assert.equal(capturedUrl, ANILIST_GRAPHQL_ENDPOINT);
    const parsed = JSON.parse(capturedBody);
    assert.equal(parsed.query, ANILIST_POSTER_SEARCH_QUERY);
    assert.equal(parsed.variables.search, 'Death Note');
    assert.equal(results.length, 1);
    assert.equal(results[0].episodes, 37);

    // Rate-limit 429 throws user-friendly message
    const rateLimitedFetch: typeof fetch = (async () =>
      new Response('', { status: 429 })) as typeof fetch;
    await assert.rejects(
      () => searchAniListAnime('Naruto', { fetchImpl: rateLimitedFetch }),
      /rate-limiting/i
    );

    // Queries shorter than 2 chars skip network call
    let called = false;
    const emptyRes = await searchAniListAnime('a', {
      fetchImpl: (async () => {
        called = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(called, false);
    assert.deepEqual(emptyRes, []);
  });
});

describe('Mobile Gallery Poster Sizing & Sanitization', () => {
  it('scales dimensions into 240x360 while preserving aspect ratio and never upscaling', () => {
    assert.deepEqual(calculateContainedDimensions(1200, 1800, 240, 360), { width: 240, height: 360 });
    assert.deepEqual(calculateContainedDimensions(1600, 900, 240, 360), { width: 240, height: 135 });
    assert.deepEqual(calculateContainedDimensions(400, 1200, 240, 360), { width: 120, height: 360 });
    assert.deepEqual(calculateContainedDimensions(150, 200, 240, 360), { width: 150, height: 200 });
  });

  it('accurately estimates base64 data URL byte size', () => {
    // "Hello" in base64 is "SGVsbG8=" (5 bytes)
    assert.equal(estimateDataUrlByteSize('data:image/webp;base64,SGVsbG8='), 5);
  });

  it('accepts https URLs and compact WebP/JPEG data URLs while rejecting unsafe/oversized posters', () => {
    const validWebp = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    assert.equal(sanitizePersonalPosterUrl(validWebp), validWebp);

    const validHttps = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/poster.jpg';
    assert.equal(sanitizePersonalPosterUrl(validHttps), validHttps);

    // Reject SVG data URL (XSS risk) and javascript: URLs
    assert.equal(sanitizePersonalPosterUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), '');
    assert.equal(sanitizePersonalPosterUrl('javascript:alert(1)'), '');

    // Reject oversized data URL above cap
    const oversized = `data:image/jpeg;base64,${'A'.repeat(MAX_PERSONAL_POSTER_DATA_URL_CHARS + 100)}`;
    assert.equal(sanitizePersonalPosterUrl(oversized), '');

    // Verify full validatePersonalAnimeInput preserves compact compressed data URL
    const validated = validatePersonalAnimeInput({
      title: 'Bocchi the Rock!',
      poster_url: validWebp,
      media_type: 'TV Series',
      watch_language: 'Japanese Sub',
      status: 'Watching',
      total_episodes: 12,
    });
    assert.equal(validated.ok, true);
    if (validated.ok) {
      assert.equal(validated.sanitized.poster_url, validWebp);
    }
  });
});

describe('Personal Tracker ImgBB Gallery Upload', () => {
  it('reuses ImgBB uploader and returns hosted https://i.ibb.co URL for D1 persistence', async () => {
    const fakeFile = { name: 'poster.png', type: 'image/png', size: 2048 } as File;
    let receivedFile: File | null = null;

    const hostedUrl = await uploadPersonalTrackerPoster(fakeFile, {
      isAuthenticated: true,
      uploadFn: async (file) => {
        receivedFile = file;
        return 'https://i.ibb.co/98W13PY/personal-poster.png';
      },
    });

    assert.equal(receivedFile, fakeFile);
    assert.equal(hostedUrl, 'https://i.ibb.co/98W13PY/personal-poster.png');
    assert.equal(hostedUrl.startsWith('data:'), false);

    const validated = validatePersonalAnimeInput({
      title: 'Frieren',
      poster_url: hostedUrl,
      media_type: 'TV Series',
      watch_language: 'Japanese Sub',
      status: 'Watching',
      total_episodes: 28,
    });
    assert.equal(validated.ok, true);
    if (validated.ok) {
      assert.equal(validated.sanitized.poster_url, 'https://i.ibb.co/98W13PY/personal-poster.png');
    }
  });

  it('requires authentication and surfaces ImgBB errors without Base64 fallback', async () => {
    const fakeFile = { name: 'poster.jpg', type: 'image/jpeg', size: 4096 } as File;
    let called = false;

    await assert.rejects(
      () =>
        uploadPersonalTrackerPoster(fakeFile, {
          isAuthenticated: false,
          uploadFn: async () => {
            called = true;
            return 'https://i.ibb.co/should-not-run/poster.jpg';
          },
        }),
      /sign in/i
    );
    assert.equal(called, false);

    // Rejects any Base64 data URL returned instead of hosted URL
    await assert.rejects(
      () =>
        uploadPersonalTrackerPoster(fakeFile, {
          isAuthenticated: true,
          uploadFn: async () => 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        }),
      /hosted image URL/i
    );

    // Propagates ImgBB upload errors cleanly
    await assert.rejects(
      () =>
        uploadPersonalTrackerPoster(fakeFile, {
          isAuthenticated: true,
          uploadFn: async () => {
            throw new Error('ImgBB upload failed (HTTP 502)');
          },
        }),
      /ImgBB upload failed/i
    );
  });

  it('wires PersonalAnimeTrackerView gallery upload to ImgBB with Uploading state and Save disabled', () => {
    const source = readFileSync(
      new URL('../components/PersonalAnimeTrackerView.tsx', import.meta.url),
      'utf8'
    );
    assert.ok(source.includes('uploadPersonalTrackerPoster'));
    assert.ok(source.includes('Uploading poster...'));
    assert.ok(source.includes('disabled={isSavingForm || isUploadingPoster}'));
    assert.equal(source.includes('compressPosterImageFile'), false);
    assert.equal(source.includes('Uploaded & compressed'), false);
  });
});
