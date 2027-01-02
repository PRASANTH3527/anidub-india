import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  PWA_MIN_VIEWPORT_HEIGHT,
  isAnimeDetailPathname,
  shouldSuppressPwaInstallBanner,
} from '../src/components/PwaInstallBanner.tsx';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Mobile Overlap Fix 1a: OfflineIndicator is a slim sticky top bar directly beneath the header (z-30)', () => {
  const src = read('src/components/PWAInstallButton.tsx');
  assert.ok(src.includes('data-testid="offline-mode-bar"'));
  assert.ok(src.includes('sticky'));
  assert.ok(src.includes('top-[56px] lg:top-[64px]'));
  assert.ok(src.includes('z-30'));
  assert.ok(src.includes('Offline Mode — Showing cached data'));
  assert.equal(src.includes('fixed bottom-20'), false, 'OfflineIndicator must not float at the bottom');
  assert.equal(src.includes('z-[90]'), false, 'OfflineIndicator must stay below bottom sheets (z-50+)');

  const appSrc = read('src/App.tsx');
  const navIdx = appSrc.indexOf('<Navbar');
  const offlineIdx = appSrc.indexOf('<OfflineIndicator');
  assert.ok(navIdx > -1 && offlineIdx > navIdx, 'OfflineIndicator must render immediately after Navbar');
  assert.ok(appSrc.includes('isAnimeDetailRoute={isDetailRouteActive}'));
});

test('Mobile Overlap Fix 1b: PwaInstallBanner suppresses on /anime/:slug routes and viewport height < 500px', () => {
  assert.equal(PWA_MIN_VIEWPORT_HEIGHT, 500);
  assert.equal(isAnimeDetailPathname('/anime/jujutsu-kaisen'), true);
  assert.equal(isAnimeDetailPathname('/anime/solo-leveling/'), true);
  assert.equal(isAnimeDetailPathname('/'), false);
  assert.equal(isAnimeDetailPathname('/schedule'), false);
  assert.equal(isAnimeDetailPathname('/hindi-dubbed-anime'), false);

  assert.equal(
    shouldSuppressPwaInstallBanner({ isStandalone: false, isDetailRoute: false, isShortViewport: false }),
    false
  );
  assert.equal(
    shouldSuppressPwaInstallBanner({ isStandalone: true, isDetailRoute: false, isShortViewport: false }),
    true
  );
  assert.equal(
    shouldSuppressPwaInstallBanner({ isStandalone: false, isDetailRoute: true, isShortViewport: false }),
    true
  );
  assert.equal(
    shouldSuppressPwaInstallBanner({ isStandalone: false, isDetailRoute: false, isShortViewport: true }),
    true
  );

  const bannerSrc = read('src/components/PwaInstallBanner.tsx');
  assert.ok(bannerSrc.includes('data-testid="pwa-install-bottom-sheet"'));
  assert.ok(bannerSrc.includes('useMediaQuery(`(max-height: ${PWA_MIN_VIEWPORT_HEIGHT - 1}px)`)'));
  assert.ok(bannerSrc.includes('window.innerHeight < PWA_MIN_VIEWPORT_HEIGHT'));
});

test('Mobile Overlap Fix 2: useMediaQuery hook backs single [role="dialog"] mount in PlatformsPicker', () => {
  const hookSrc = read('src/hooks/useMediaQuery.ts');
  assert.ok(hookSrc.includes('export function useMediaQuery'));
  assert.ok(hookSrc.includes('window.matchMedia(query)'));
  assert.ok(hookSrc.includes("addEventListener('change'"));

  const pickerSrc = read('src/components/PlatformsPicker.tsx');
  assert.ok(pickerSrc.includes("useMediaQuery('(max-width: 639px)')"));
  assert.match(pickerSrc, /\{isOpen\s*&&\s*\(isMobileViewport\s*\?/s);
  assert.equal((pickerSrc.match(/role="dialog"/g) || []).length, 2, 'Source defines two branches inside a mutually exclusive ternary');
});

test('Mobile Overlap Fix 3: FREE OFFICIAL OTTS uses compact Ani-One and MX Player labels for 360px 2-column grid', () => {
  const pickerSrc = read('src/components/PlatformsPicker.tsx');
  assert.match(pickerSrc, /id:\s*'Ani-One India'[\s\S]*?displayLabel:\s*'Ani-One'/);
  assert.match(pickerSrc, /id:\s*'Amazon MX Player'[\s\S]*?displayLabel:\s*'MX Player'/);
  assert.ok(pickerSrc.includes('{platform.displayLabel || platform.name}'));
  assert.ok(pickerSrc.includes('aria-label={platform.name}'));
  assert.ok(pickerSrc.includes('title={platform.name}'));
});
