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

test('Community Hub modernized 3-tab pill navigation (Rooms | Feed | Watch Parties) and legacy tab fallback', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { resolveCommunityHubTab } = await import('../src/utils/communityHubData');

  // Valid tabs resolve directly
  assert.equal(resolveCommunityHubTab('rooms'), 'rooms');
  assert.equal(resolveCommunityHubTab('feed'), 'feed');
  assert.equal(resolveCommunityHubTab('watch_parties'), 'watch_parties');
  assert.equal(resolveCommunityHubTab('watch-parties'), 'watch_parties');
  assert.equal(resolveCommunityHubTab('parties'), 'watch_parties');
  assert.equal(resolveCommunityHubTab(' FEED '), 'feed');

  // Removed or unknown tabs safely fall back to 'rooms' (default active tab)
  assert.equal(resolveCommunityHubTab('pulse'), 'rooms');
  assert.equal(resolveCommunityHubTab('arena'), 'rooms');
  assert.equal(resolveCommunityHubTab('ARENA'), 'rooms');
  assert.equal(resolveCommunityHubTab('requests'), 'rooms');
  assert.equal(resolveCommunityHubTab('dub-requests'), 'rooms');
  assert.equal(resolveCommunityHubTab(null), 'rooms');
  assert.equal(resolveCommunityHubTab(undefined), 'rooms');

  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CommunityChatView.tsx'),
    'utf8'
  );

  // Sleek 3-tab segmented pill bar (Rooms | Feed | Watch Parties)
  assert.match(viewSource, /grid-cols-3 gap-1 p-1 rounded-2xl/);
  assert.match(viewSource, /id:\s*['"]rooms['"]/);
  assert.match(viewSource, /id:\s*['"]feed['"]/);
  assert.match(viewSource, /id:\s*['"]watch_parties['"]/);
  assert.doesNotMatch(viewSource, /id:\s*['"]pulse['"]/);
  assert.doesNotMatch(viewSource, /id:\s*['"]arena['"]/);
  assert.doesNotMatch(viewSource, /hub-arena-view/);
  assert.doesNotMatch(viewSource, /hub-tab-arena/);

  // Compact header + starter prompts + floating compose FAB
  assert.match(viewSource, /community-sticky-header/);
  assert.match(viewSource, /hub-search-toggle-btn/);
  assert.match(viewSource, /feed-starter-prompts/);
  assert.match(viewSource, /feed-floating-compose-fab/);

  // Zero Arena-only API fetches on Community Hub mount
  assert.doesNotMatch(viewSource, /fetchCommunityPolls/);
  assert.doesNotMatch(viewSource, /fetchCommunityDialogues/);
  assert.doesNotMatch(viewSource, /fetchSquadLeaderboard/);
  assert.doesNotMatch(viewSource, /voteCommunityPoll/);
  assert.doesNotMatch(viewSource, /createAdminCommunityPoll/);
  assert.doesNotMatch(viewSource, /createCommunityDialogue/);
});

test('Telegram / Discord-style Rooms metadata: vibrant tinted badges, relative timestamps, and 1-line preview resolution', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    CHAT_DIRECTORY_ROOMS,
    formatRelativeRoomTimestamp,
    resolveRoomPreviewAndTime,
    getSenderNameColorClass,
  } = await import('../src/components/community/chat/chatTypes');

  const regionalLounges = CHAT_DIRECTORY_ROOMS.filter((r) => r.section === 'regional');
  const expectedBadges = ['IN', 'த', 'हि', 'తె', 'മ', 'ಕ', 'বা'];
  assert.deepEqual(
    regionalLounges.map((r) => r.badgeText),
    expectedBadges
  );
  for (const room of regionalLounges) {
    assert.ok(room.iconTintClass && room.iconTintClass.length > 10);
    assert.ok(room.subtitle && room.subtitle.length > 5);
  }

  const nowMs = Date.parse('2026-12-07T10:00:00Z');
  assert.equal(formatRelativeRoomTimestamp('2026-12-07T09:58:00Z', nowMs), '2m');
  assert.equal(formatRelativeRoomTimestamp('2026-12-07T08:00:00Z', nowMs), '2h');
  assert.equal(formatRelativeRoomTimestamp('2026-12-05T10:00:00Z', nowMs), '2d');

  const tamilRoom = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'Tamil')!;
  const fallbackMeta = resolveRoomPreviewAndTime(tamilRoom, undefined, nowMs);
  assert.equal(fallbackMeta.preview, tamilRoom.subtitle);
  assert.equal(fallbackMeta.timeLabel, '');

  const liveMeta = resolveRoomPreviewAndTime(
    tamilRoom,
    {
      id: '99',
      user: 'arjun',
      text: 'Solo Leveling Tamil episode 6 just dropped!',
      timestamp: '10:00 AM',
      createdAtIso: '2026-12-07T09:55:00Z',
    },
    nowMs
  );
  assert.equal(liveMeta.preview, '@arjun: Solo Leveling Tamil episode 6 just dropped!');
  assert.equal(liveMeta.timeLabel, '5m');

  assert.equal(getSenderNameColorClass('arjun'), getSenderNameColorClass('@arjun'));

  const dirSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/community/chat/RoomDirectory.tsx'),
    'utf8'
  );
  assert.match(dirSource, /room-directory-official-strip/);
  assert.match(dirSource, /room-directory-saved-toggle/);
  assert.doesNotMatch(dirSource, /room\.roleLabel/);
});

