import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Mobile Touch Polish 1a: /schedule Add to Calendar (.ics) button uses >=44px touch target', () => {
  const src = read('src/components/ScheduleView.tsx');
  assert.match(
    src,
    /data-testid="schedule-add-calendar-btn"[\s\S]*?min-h-\[44px\] min-w-\[44px\]/
  );
});

test('Mobile Touch Polish 1b: /chat header action icon buttons use >=44px touch targets', () => {
  const chatHeader = read('src/components/community/chat/ChatHeader.tsx');
  for (const testId of [
    'chat-mobile-back-btn',
    'chat-header-pinned-count',
    'chat-header-saved-btn',
    'chat-search-toggle',
    'chat-mute-room-toggle',
    'chat-spoiler-shield-toggle',
    'chat-room-info-toggle',
  ]) {
    const match = chatHeader.match(new RegExp(`data-testid="${testId}"[\\s\\S]{0,480}?className=[\\s\\S]*?min-h-\\[44px\\]`));
    assert.ok(match, `${testId} must have min-h-[44px]`);
  }
  assert.ok(chatHeader.includes('min-w-[44px] min-h-[44px]'));

  const community = read('src/components/CommunityChatView.tsx');
  assert.match(community, /data-testid=\{`hub-tab-\$\{tab\.id\}`\}[\s\S]*?min-h-\[44px\]/);
});

test('Mobile Touch Polish 1c: /anime/:slug action buttons, sticky bar, and hero pills use >=44px touch targets', () => {
  const src = read('src/components/AnimeDetailPage.tsx');
  assert.match(src, /'detail-share-btn'[\s\S]{0,240}?min-h-\[44px\]/);
  assert.match(src, /'detail-follow-btn'[\s\S]{0,420}?min-h-\[44px\]/);
  assert.match(src, /data-testid="hero-user-rating-pill"[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid="hero-dub-rating-pill"[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid="mobile-sticky-save-btn"[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid="mobile-sticky-plus-one-btn"[\s\S]*?min-h-\[44px\]/);
});

test('Mobile Touch Polish 1d: SEO Hub language & OTT filter pills use >=44px touch targets', () => {
  const src = read('src/components/SeoDubHubView.tsx');
  assert.match(src, /data-testid="dub-hub-back-btn"[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid=\{`hub-lang-pill-\$\{lang\.slug\}`\}[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid="hub-lang-pill-free"[\s\S]*?min-h-\[44px\]/);
  assert.match(src, /data-testid=\{`hub-ott-pill-\$\{ott\.slug \|\| 'all'\}`\}[\s\S]*?min-h-\[44px\]/);
});

test('Mobile Touch Polish 2: DUB COVERAGE card removes literal dangling | pipes and uses pill spacing', () => {
  const src = read('src/components/AnimeDetailPage.tsx');
  const start = src.indexOf('data-testid="hero-dub-coverage-strip"');
  const end = src.indexOf(')}', src.indexOf('dub-coverage-cut-badge', start));
  const block = src.slice(start, end);
  assert.ok(start > -1 && block.length > 0);
  assert.equal(block.includes('>|</span>'), false, 'DUB COVERAGE strip must not render literal | pipe separators');
  assert.ok(block.includes('gap-1.5'));
});

test('Mobile Touch Polish 3: Explore search placeholder shortens on <400px and Detail hero poster includes shimmer placeholder', () => {
  const catalogSrc = read('src/components/CatalogView.tsx');
  assert.ok(catalogSrc.includes("useMediaQuery('(max-width: 399px)')"));
  assert.ok(catalogSrc.includes("'Search anime...'"));

  const detailSrc = read('src/components/AnimeDetailPage.tsx');
  assert.ok(detailSrc.includes('data-testid="detail-hero-poster-shimmer"'));
  assert.ok(detailSrc.includes('data-testid="detail-hero-poster-shimmer-mobile"'));
  assert.ok(detailSrc.includes('animate-shimmer'));
  assert.ok(detailSrc.includes('setLoadedHeroPosterUrl'));
});
