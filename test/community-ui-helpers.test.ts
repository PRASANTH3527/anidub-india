import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPosterFallbackGradient,
  resolveCatalogAnimePoster,
  shouldGroupChatMessages,
  splitCountdownParts,
} from '../src/utils/communityPosterMatch';

test('resolveCatalogAnimePoster matches catalog items by id, slug, exact title, and fuzzy season title', () => {
  const mockCatalog = [
    {
      id: 101,
      slug: 'solo-leveling',
      title: 'Solo Leveling',
      cover_image: 'https://cdn.example.com/solo.jpg',
    },
    {
      id: 102,
      slug: 'demon-slayer',
      title: 'Demon Slayer: Kimetsu no Yaiba',
      poster_url: 'https://cdn.example.com/ds.jpg',
    },
    {
      id: 103,
      slug: 'bleach-tybw',
      title: 'Bleach: Thousand-Year Blood War',
      image: 'https://cdn.example.com/bleach.jpg',
    },
  ];

  // Explicit image takes priority
  assert.match(
    resolveCatalogAnimePoster(mockCatalog, {
      id: 101,
      title: 'Solo Leveling',
      image: 'https://cdn.example.com/custom.jpg',
    }) || '',
    /custom\.jpg/
  );

  // Match by ID
  assert.match(
    resolveCatalogAnimePoster(mockCatalog, { id: 101, title: 'Unknown' }) || '',
    /solo\.jpg/
  );

  // Match by slug
  assert.match(
    resolveCatalogAnimePoster(mockCatalog, { slug: 'demon-slayer', title: 'DS' }) || '',
    /ds\.jpg/
  );

  // Fuzzy title match ("Solo Leveling Season 2" -> "Solo Leveling")
  assert.match(
    resolveCatalogAnimePoster(mockCatalog, { title: 'Solo Leveling Season 2' }) || '',
    /solo\.jpg/
  );

  // Unmatched returns null
  assert.equal(
    resolveCatalogAnimePoster(mockCatalog, { title: 'Nonexistent Anime Title XYZ' }),
    null
  );
});

test('getPosterFallbackGradient produces deterministic monogram and gradient class', () => {
  const a = getPosterFallbackGradient('Solo Leveling');
  const b = getPosterFallbackGradient('Solo Leveling');
  assert.equal(a.monogram, 'SL');
  assert.equal(a.gradient, b.gradient);

  const single = getPosterFallbackGradient('Bleach');
  assert.equal(single.monogram, 'BL');
});

test('shouldGroupChatMessages groups consecutive messages from same author tightly', () => {
  assert.equal(
    shouldGroupChatMessages(
      { user: 'prasanth', isSelf: true, room: 'Global' },
      { user: '@prasanth', isSelf: true, room: 'Global' }
    ),
    true
  );
  assert.equal(
    shouldGroupChatMessages(
      { user: 'prasanth', isSelf: true, room: 'Global' },
      { user: 'arjun_otaku', isSelf: false, room: 'Global' }
    ),
    false
  );
  assert.equal(
    shouldGroupChatMessages(
      { user: 'prasanth', isSelf: true, room: 'Tamil' },
      { user: 'prasanth', isSelf: true, room: 'Hindi' }
    ),
    false
  );
  assert.equal(shouldGroupChatMessages(null, { user: 'prasanth', isSelf: true }), false);
});

test('splitCountdownParts formats hours, minutes, seconds with zero padding', () => {
  assert.deepEqual(splitCountdownParts(2 * 3600 + 14 * 60 + 6), {
    hours: '02',
    minutes: '14',
    seconds: '06',
  });
  assert.deepEqual(splitCountdownParts(-10), {
    hours: '00',
    minutes: '00',
    seconds: '00',
  });
});

test('Step 1 Chat 3.0: resolveCanonicalRoomConfig preserves existing D1 room IDs and maps slugs cleanly', async () => {
  const {
    resolveCanonicalRoomConfig,
    formatMessageDateSeparator,
    CHAT_DIRECTORY_ROOMS,
  } = await import('../src/components/community/chat/chatTypes');

  assert.equal(resolveCanonicalRoomConfig('general').id, 'Global');
  assert.equal(resolveCanonicalRoomConfig('Global').id, 'Global');
  assert.equal(resolveCanonicalRoomConfig('tamil').id, 'Tamil');
  assert.equal(resolveCanonicalRoomConfig('hindi').id, 'Hindi');
  assert.equal(resolveCanonicalRoomConfig('telugu').id, 'Telugu');
  assert.equal(resolveCanonicalRoomConfig('malayalam').id, 'Malayalam');
  assert.equal(resolveCanonicalRoomConfig('announcements').readOnlyForNonAdmin, true);
  assert.ok(CHAT_DIRECTORY_ROOMS.length >= 9);
  assert.equal(formatMessageDateSeparator(new Date().toISOString()), 'Today');
});

