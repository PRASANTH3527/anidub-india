import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STORY_CARD_JPEG_FALLBACK_QUALITY,
  STORY_CARD_JPEG_MIME,
  STORY_CARD_JPEG_QUALITY,
  STORY_CARD_MAX_BYTES,
  exportCanvasAsJpegAndShare,
  toJpegFilename,
} from '../src/utils/storyCardGenerator.ts';

test('Mobile Upgrade 1: PlatformsPicker conditionally mounts only ONE dialog instance and supports swipe-down drag-handle dismissal', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PlatformsPicker.tsx'),
    'utf8'
  );

  // Single conditional mount based on viewport breakpoint media-query hook
  assert.match(src, /useMediaQuery\('\(max-width: 639px\)'\)/);
  assert.match(src, /\{isOpen\s*&&\s*\(isMobileViewport\s*\?/s);
  assert.ok(src.includes('data-testid="platforms-picker-sheet"'));
  assert.ok(src.includes('data-testid="platforms-picker-popover"'));
  // Drag handle pill + swipe-down threshold
  assert.ok(src.includes('data-testid="platforms-picker-drag-handle"'));
  assert.match(src, /onTouchStart=/);
  assert.match(src, /onTouchMove=/);
  assert.match(src, /onTouchEnd=/);
  assert.match(src, /if\s*\(delta\s*>=\s*80\)/);
  assert.match(src, /touch-none/);
});

test('Mobile Upgrade 2: 9:16 story card JPEG export constants & filename conversion', () => {
  assert.equal(STORY_CARD_JPEG_MIME, 'image/jpeg');
  assert.equal(STORY_CARD_JPEG_QUALITY, 0.86);
  assert.equal(STORY_CARD_JPEG_FALLBACK_QUALITY, 0.78);
  assert.equal(STORY_CARD_MAX_BYTES, 450 * 1024);

  assert.equal(toJpegFilename('anidub-solo-leveling-story.png'), 'anidub-solo-leveling-story.jpg');
  assert.equal(toJpegFilename('anidub-ott-coverage-hindi-80pct.png'), 'anidub-ott-coverage-hindi-80pct.jpg');
  assert.equal(toJpegFilename('already.jpg'), 'already.jpg');
  assert.equal(toJpegFilename('no-extension'), 'no-extension.jpg');
});

test('Mobile Upgrade 2b: exportCanvasAsJpegAndShare encodes JPEG 0.86, retries at 0.78 if >450KB, shares via navigator.share, and falls back to download', async () => {
  const prevNavigator = globalThis.navigator;
  const prevDocument = globalThis.document;
  const prevURL = globalThis.URL;
  const prevWindow = globalThis.window;

  const toBlobCalls: Array<{ mime: string; quality: number }> = [];
  let sharePayload: any = null;
  let downloadedHref = '';
  let downloadedName = '';

  const fakeCanvas = {
    toBlob(cb: (blob: Blob | null) => void, mime: string, quality: number) {
      toBlobCalls.push({ mime, quality });
      // First call simulates >450KB, second call returns compact <450KB JPEG
      const size = quality >= 0.86 ? 512 * 1024 : 210 * 1024;
      cb(new Blob([new Uint8Array(size)], { type: mime }));
    },
    toDataURL() {
      return 'data:image/jpeg;base64,AA==';
    },
  } as unknown as HTMLCanvasElement;

  const fakeAnchor = {
    download: '',
    href: '',
    click() {
      downloadedName = this.download;
      downloadedHref = this.href;
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => fakeAnchor,
      body: { appendChild: () => {}, removeChild: () => {} },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { setTimeout: () => 0 },
  });
  Object.defineProperty(globalThis, 'URL', {
    configurable: true,
    value: {
      createObjectURL: () => 'blob:mock-jpeg',
      revokeObjectURL: () => {},
    },
  });

  try {
    // Case 1: navigator.share supports files -> 1-tap native share
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        canShare: ({ files }: { files: File[] }) => files.length === 1 && files[0].type === 'image/jpeg',
        share: async (data: any) => {
          sharePayload = data;
        },
      },
    });

    const shareRes = await exportCanvasAsJpegAndShare(fakeCanvas, {
      filename: 'anidub-test-story.png',
      title: 'Test Anime',
      text: 'Watch in Hindi!',
    });

    assert.equal(shareRes.success, true);
    assert.equal(shareRes.shareMode, 'native-share');
    assert.equal(shareRes.mimeType, 'image/jpeg');
    assert.equal(shareRes.filename, 'anidub-test-story.jpg');
    assert.ok((shareRes.sizeBytes ?? 0) <= STORY_CARD_MAX_BYTES);
    assert.deepEqual(
      toBlobCalls.map((c) => c.quality),
      [0.86, 0.78]
    );
    assert.ok(sharePayload?.files?.[0] instanceof File);
    assert.equal(sharePayload.files[0].type, 'image/jpeg');
    assert.equal(downloadedName, '');

    // Case 2: navigator.share unavailable -> automatic JPEG download fallback
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });

    const dlRes = await exportCanvasAsJpegAndShare(fakeCanvas, {
      filename: 'anidub-coverage-story.png',
      title: 'Coverage',
      text: '82% coverage',
    });

    assert.equal(dlRes.success, true);
    assert.equal(dlRes.shareMode, 'download');
    assert.equal(downloadedName, 'anidub-coverage-story.jpg');
    assert.equal(downloadedHref, 'blob:mock-jpeg');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    Object.defineProperty(globalThis, 'URL', { configurable: true, value: prevURL });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
  }
});

test('Mobile Upgrade 3: AnimeDetailPage renders a sticky 52px mobile thumb-zone bar with Watch CTA, Save, and +1 Ep', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
    'utf8'
  );

  assert.ok(src.includes('data-testid="detail-mobile-sticky-bar"'));
  assert.ok(src.includes('data-testid="mobile-sticky-watch-cta"'));
  assert.ok(src.includes('data-testid="mobile-sticky-save-btn"'));
  assert.ok(src.includes('data-testid="mobile-sticky-plus-one-btn"'));
  assert.match(src, /h-\[52px\]/);
  assert.match(src, /bottom:\s*'calc\(58px \+ env\(safe-area-inset-bottom, 0px\)\)'/);
  assert.ok(src.includes("'Watch Free'"));
  assert.ok(src.includes('`Watch on ${primarySubCard.name}`'));
  assert.ok(src.includes('+1 Ep'));
  // Extra bottom clearance so FAQ scrolls cleanly above sticky bar + bottom nav
  assert.ok(src.includes('pb-36 lg:pb-24'));
});
