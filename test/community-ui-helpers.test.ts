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

test('Community Hub streamlined 2-tab pill navigation (Dub Radar | Community Feed) and language filter chips', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    COMMUNITY_FEED_LANGUAGE_CHIPS,
    matchesFeedLanguageFilter,
    resolveCommunityHubTab,
  } = await import('../src/utils/communityHubData');

  // Valid tabs resolve directly
  assert.equal(resolveCommunityHubTab('dub_radar'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('feed'), 'feed');
  assert.equal(resolveCommunityHubTab('community_feed'), 'feed');
  assert.equal(resolveCommunityHubTab(' FEED '), 'feed');

  // Legacy/removed tabs cleanly fall back to 'dub_radar'
  assert.equal(resolveCommunityHubTab('rooms'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('watch_parties'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('watch-parties'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('parties'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('pulse'), 'dub_radar');
  assert.equal(resolveCommunityHubTab('arena'), 'dub_radar');
  assert.equal(resolveCommunityHubTab(null), 'dub_radar');
  assert.equal(resolveCommunityHubTab(undefined), 'dub_radar');

  // Language filter chips in required order
  assert.deepEqual(
    COMMUNITY_FEED_LANGUAGE_CHIPS.map((c) => c.label),
    ['All', 'HI', 'TA', 'TE', 'ML', 'KN', 'BN']
  );
  const tamilPost = {
    title: 'Solo Leveling Tamil dub is live!',
    body: 'Great voice acting.',
    authorSquad: 'Tamil Shinobi',
    attachedAnime: { language: 'Tamil' },
  };
  assert.equal(matchesFeedLanguageFilter(tamilPost, 'All'), true);
  assert.equal(matchesFeedLanguageFilter(tamilPost, 'Tamil'), true);
  assert.equal(matchesFeedLanguageFilter(tamilPost, 'Hindi'), false);

  const viewSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CommunityChatView.tsx'),
    'utf8'
  );

  // Clean 2-tab segmented pill bar (Dub Radar | Community Feed)
  assert.match(viewSource, /grid-cols-2 gap-1 p-1 rounded-2xl/);
  assert.match(viewSource, /id:\s*['"]dub_radar['"]/);
  assert.match(viewSource, /label:\s*['"]Dub Radar['"]/);
  assert.match(viewSource, /id:\s*['"]feed['"]/);
  assert.match(viewSource, /label:\s*['"]Community Feed['"]/);
  assert.doesNotMatch(viewSource, /label:\s*['"]Watch Parties['"]/);
  assert.match(viewSource, /data-testid="hub-feed-language-chips"/);
  assert.match(viewSource, /hideDirectory=\{!initialUrlRoom\}/);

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
  const expectedBadges = ['IN', 'TA', 'HI', 'TE', 'ML', 'KN', 'BN'];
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

test('Premium Native Mobile App polish: parseLeadingReviewTag and chat/directory UI invariants', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { parseLeadingReviewTag, CHAT_DIRECTORY_ROOMS } = await import(
    '../src/components/community/chat/chatTypes'
  );

  // Leading review tag with star + score + language
  const parsedHindi = parseLeadingReviewTag('[⭐ 9/10 • Hindi Dub] Solo Leveling episode 6 voice acting was fire!');
  assert.equal(parsedHindi.hasReviewTag, true);
  assert.equal(parsedHindi.scoreLabel, '9/10');
  assert.equal(parsedHindi.languageLabel, 'Hindi Dub');
  assert.equal(parsedHindi.cleanText, 'Solo Leveling episode 6 voice acting was fire!');

  // Leading review tag with solid star and decimal rating
  const parsedTamil = parseLeadingReviewTag('[★ 8.5/10 • Tamil] Great dub mix');
  assert.equal(parsedTamil.hasReviewTag, true);
  assert.equal(parsedTamil.scoreLabel, '8.5/10');
  assert.equal(parsedTamil.languageLabel, 'Tamil');
  assert.equal(parsedTamil.cleanText, 'Great dub mix');

  // Normal messages remain untouched
  const normalMsg = parseLeadingReviewTag('Hi everyone!');
  assert.equal(normalMsg.hasReviewTag, false);
  assert.equal(normalMsg.cleanText, 'Hi everyone!');

  // Concise Pinned & Official subtitles that never cut off mid-word
  const announcements = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'Announcements')!;
  const dubRadar = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'DubRadar')!;
  assert.equal(announcements.subtitle, 'Official news & updates');
  assert.equal(dubRadar.subtitle, 'Live OTT dub drop alerts');

  // Verify MessageBubble high-contrast purple gradient & inline review badge
  const bubbleSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/community/chat/MessageBubble.tsx'),
    'utf8'
  );
  assert.match(bubbleSource, /linear-gradient\(135deg, #7C3AED 0%, #6D28D9 100%\)/);
  assert.match(bubbleSource, /chat-inline-review-badge/);
  assert.doesNotMatch(bubbleSource, /MoreHorizontal/);

  // Verify MessageList loading skeletons and DiscoverPeopleView shimmer skeletons
  const messageListSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/community/chat/MessageList.tsx'),
    'utf8'
  );
  assert.match(messageListSource, /chat-loading-skeletons/);

  const discoverSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/community/social/DiscoverPeopleView.tsx'),
    'utf8'
  );
  assert.match(discoverSource, /discover-people-skeletons/);
});

test('Enterprise Footer & Legal Center (/privacy, /terms, /dmca): December 2026 effective date, zero JioCinema or raw backtick bugs, and full India-focused sections', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { LEGAL_EFFECTIVE_DATE, normalizeLegalTab } = await import(
    '../src/components/LegalPage'
  );

  assert.equal(LEGAL_EFFECTIVE_DATE, 'December 2026');
  assert.equal(normalizeLegalTab('privacy'), 'privacy');
  assert.equal(normalizeLegalTab('terms'), 'terms');
  assert.equal(normalizeLegalTab('dmca'), 'dmca');
  assert.equal(normalizeLegalTab('copyright'), 'dmca');
  assert.equal(normalizeLegalTab('takedown'), 'dmca');

  const legalSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LegalPage.tsx'),
    'utf8'
  );

  // Specific bugs fixed: no raw backticks around localStorage, no outdated JioCinema, updated December 2026 date
  assert.doesNotMatch(legalSource, /\(`localStorage`\)/);
  assert.doesNotMatch(legalSource, /JioCinema/);
  assert.match(legalSource, /December 2026/);
  assert.match(legalSource, /JioHotstar/);
  assert.match(legalSource, /Crunchyroll/);
  assert.match(legalSource, /Netflix India/);
  assert.match(legalSource, /Prime Video/);
  assert.match(legalSource, /Muse India/);
  assert.match(legalSource, /Anime Times/);
  assert.match(legalSource, /Sony YAY!/);

  // Unified Legal Center layout hooks & compliance card
  assert.match(legalSource, /legal-doc-switcher/);
  assert.match(legalSource, /legal-executive-summary/);
  assert.match(legalSource, /legal-toc/);
  assert.match(legalSource, /legal-compliance-card/);
  assert.match(legalSource, /24–48 hours/);
  assert.match(legalSource, /Contact Legal &amp; Compliance Team/);
  assert.match(legalSource, /linear-gradient\(135deg, #7C3AED 0%, #6D28D9 100%\)/);

  // Required comprehensive section coverage (Privacy 7 sections, Terms 7 sections, DMCA 5 sections)
  assert.match(legalSource, /Private Personal Anime Tracker/);
  assert.match(legalSource, /Digital Personal Data Protection Act/);
  assert.match(legalSource, /Zero Video Hosting & Strict Anti-Piracy Policy/);
  assert.match(legalSource, /Information Technology Act, 2000/);
  assert.match(legalSource, /Indian Copyright Act, 1957/);
  assert.match(legalSource, /Expedited 24–48 Hour Resolution SLA/);

  // Footer redesign & overlap clearance
  const footerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FeedbackSection.tsx'),
    'utf8'
  );
  assert.match(footerSource, /footer-brand-column/);
  assert.match(footerSource, /footer-trust-pill/);
  assert.match(footerSource, /footer-popular-dub-hubs/);
  assert.match(footerSource, /footer-legal-bar/);
  assert.match(footerSource, /footer-link-privacy/);
  assert.match(footerSource, /footer-link-terms/);
  assert.match(footerSource, /footer-link-dmca/);
  assert.match(footerSource, /footer-link-feedback/);
  assert.match(footerSource, /pr-14 sm:pr-16/);
  assert.match(footerSource, /footer-directory-section/);
  assert.match(footerSource, /data-footer-variant/);

  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(
    appSource,
    /showDirectory=\{!isDetailRouteActive && \(activeTab === 'explore' \|\| activeTab === 'catalog'\)\}/
  );
});

test('shouldShowFullFooterDirectory enables full directory ONLY on Explore / Home and hides it on Anime Detail & inner pages', async () => {
  const { shouldShowFullFooterDirectory } = await import('../src/components/FeedbackSection');

  // Explore / Home routes show full directory
  assert.equal(shouldShowFullFooterDirectory({ activeTab: 'explore', isDetailRouteActive: false }), true);
  assert.equal(shouldShowFullFooterDirectory({ activeTab: 'catalog', isDetailRouteActive: false }), true);
  assert.equal(shouldShowFullFooterDirectory({ pathname: '/' }), true);
  assert.equal(shouldShowFullFooterDirectory({ pathname: '/explore' }), true);

  // Anime Detail routes NEVER show full directory (even if activeTab is explore behind it)
  assert.equal(shouldShowFullFooterDirectory({ activeTab: 'explore', isDetailRouteActive: true }), false);
  assert.equal(shouldShowFullFooterDirectory({ pathname: '/anime/demon-slayer' }), false);
  assert.equal(shouldShowFullFooterDirectory({ pathname: '/anime/101' }), false);

  // Inner pages NEVER show full directory
  for (const tab of ['schedule', 'watchlist', 'library', 'profile', 'privacy', 'terms', 'copyright', 'dubhub', 'language', 'chat']) {
    assert.equal(
      shouldShowFullFooterDirectory({ activeTab: tab, isDetailRouteActive: false }),
      false,
      `Expected compact footer for tab=${tab}`
    );
  }
  for (const route of ['/schedule', '/watchlist', '/profile', '/privacy', '/terms', '/dmca', '/hub']) {
    assert.equal(
      shouldShowFullFooterDirectory({ pathname: route }),
      false,
      `Expected compact footer for pathname=${route}`
    );
  }
});




