import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { DEFAULT_DARK_THEME_ID } from '../src/themes/registry';
import { resolveEffectiveThemeId } from '../src/themes/utils';

const ROOT = process.cwd();

test('1. Truncation fixes across Anime Detail, RoomDirectory, ScheduleView, AnimeCard, LegalPage, and DubInfoModal', () => {
  const detailSrc = fs.readFileSync(path.join(ROOT, 'src/components/AnimeDetailPage.tsx'), 'utf8');
  assert.ok(
    detailSrc.includes("isDesktopSidebar ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'"),
    'AnimeDetailPage 4 action buttons must use a 2x2 grid on desktop sidebar'
  );
  assert.ok(
    !detailSrc.includes('<span className="truncate">\n            {isInWatchlist'),
    'AnimeDetailPage Save button label must not be truncated'
  );

  const roomDirSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/community/chat/RoomDirectory.tsx'),
    'utf8'
  );
  assert.ok(
    roomDirSrc.includes('placeholder="Search rooms & anime..."'),
    'RoomDirectory search placeholder must be concise so it never cuts off'
  );
  assert.ok(
    roomDirSrc.includes('<div className="grid grid-cols-1 gap-2">\n                  {officialRooms.map(renderOfficialCard)}'),
    'Official channel cards must stack full-width so Announcements and badges never clip'
  );
  assert.ok(
    roomDirSrc.includes('whitespace-nowrap shrink-0">\n              {room.shortTag}'),
    'Official channel shortTag badges must not truncate'
  );

  const scheduleSrc = fs.readFileSync(path.join(ROOT, 'src/components/ScheduleView.tsx'), 'utf8');
  assert.ok(
    scheduleSrc.includes('whitespace-normal break-words leading-snug">{airingPlatformTagText}'),
    'Schedule airing platform tags must wrap cleanly instead of truncating'
  );

  const cardSrc = fs.readFileSync(path.join(ROOT, 'src/components/AnimeCard.tsx'), 'utf8');
  assert.ok(
    cardSrc.includes('data-testid="anime-card-platform"') &&
      cardSrc.includes('whitespace-nowrap truncate'),
    'AnimeCard OTT footer must stay on one clean line with zero mid-word truncation'
  );

  const legalSrc = fs.readFileSync(path.join(ROOT, 'src/components/LegalPage.tsx'), 'utf8');
  assert.ok(
    legalSrc.includes('<span className="leading-snug break-words">{section.title}</span>'),
    'LegalPage Table of Contents titles must wrap cleanly without truncation'
  );
  assert.ok(legalSrc.includes('title={section.title}'));

  const dubModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/DubInfoModal.tsx'), 'utf8');
  assert.ok(
    !dubModalSrc.includes('lg:grid-cols-4'),
    'DubInfoModal Broadcast Day select grid must not squeeze into 4 narrow columns'
  );
});

test('2. Dark Mode toggle always switches immediately to Eclipse Dark, and contrast fixes apply in Light & Dark modes', () => {
  assert.equal(DEFAULT_DARK_THEME_ID, 'eclipse');

  const resolvedDark = resolveEffectiveThemeId(
    {
      version: 1,
      themeId: 'arctic-white',
      modePreference: 'system',
      lastDarkThemeId: 'invalid-theme' as any,
      lastLightThemeId: 'arctic-white',
      custom: {
        enabled: false,
        bgPresetId: 'clean-light',
        accentColor: '#6D28D9',
        radiusPx: 12,
        highContrast: false,
        reduceMotion: false,
      },
    },
    true
  );
  assert.equal(resolvedDark, 'eclipse', 'Dark system fallback must resolve to Eclipse Dark');

  const themeCtxSrc = fs.readFileSync(path.join(ROOT, 'src/context/ThemeContext.tsx'), 'utf8');
  assert.ok(
    themeCtxSrc.includes('const nextDark = DEFAULT_DARK_THEME_ID;'),
    'Clicking the top Dark toggle button must immediately switch to Eclipse Dark'
  );

  const cardSrc = fs.readFileSync(path.join(ROOT, 'src/components/AnimeCard.tsx'), 'utf8');
  assert.ok(
    cardSrc.includes("fill={isBookmarked ? '#FFFFFF' : 'none'}") &&
      cardSrc.includes("stroke={isBookmarked ? '#FFFFFF' : 'currentColor'}") &&
      cardSrc.includes('bg-[#5B21B6]'),
    'Bookmarked Explore card icon must be crisp white on dark purple background'
  );

  const dubModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/DubInfoModal.tsx'), 'utf8');
  assert.ok(
    dubModalSrc.includes('bg-black/60 backdrop-blur-sm'),
    'Submit Anime modal backdrop must be darkened with blur so background does not bleed through'
  );
  assert.ok(
    dubModalSrc.includes('text-amber-700 dark:text-[#F9C876]'),
    'Submit Anime modal helper text must have strong Light & Dark mode contrast'
  );
  assert.ok(
    dubModalSrc.includes('from-purple-700 via-violet-600 to-indigo-600'),
    'Submit for Review button must use high-contrast gradient for white text'
  );

  const tierSrc = fs.readFileSync(path.join(ROOT, 'src/components/AnimeTierListMaker.tsx'), 'utf8');
  assert.ok(
    tierSrc.includes('disabled:opacity-65') && tierSrc.includes('border-[var(--border-strong)]'),
    'Tier list disabled Undo/Reset buttons must maintain readable contrast in Eclipse Dark'
  );
});

test('3. Modal Escape key handling and ReportModal dropdown alignment', () => {
  const dubModalSrc = fs.readFileSync(path.join(ROOT, 'src/components/DubInfoModal.tsx'), 'utf8');
  assert.ok(
    dubModalSrc.includes("if (e.key === 'Escape')") &&
      dubModalSrc.includes("window.addEventListener('keydown', handleKeyDown);"),
    'DubInfoModal must close cleanly when pressing Escape'
  );

  const reportSrc = fs.readFileSync(path.join(ROOT, 'src/components/ReportModal.tsx'), 'utf8');
  assert.ok(
    reportSrc.includes("if (e.key === 'Escape')") &&
      reportSrc.includes("window.addEventListener('keydown', handleKeyDown);"),
    'ReportModal must close cleanly when pressing Escape'
  );
  assert.ok(
    reportSrc.includes('Dub Language (Optional)') &&
      reportSrc.includes('items-end') &&
      reportSrc.includes('mt-auto w-full min-h-[40px]'),
    'ReportModal optional Season and Dub Language selects must align on the same horizontal baseline'
  );
});
