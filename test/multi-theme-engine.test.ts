import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CUSTOM_ACCENT_SWATCHES,
  CUSTOM_BG_PRESETS,
  DEFAULT_PERSISTED_THEME_STATE,
  THEME_BY_ID,
  THEME_REGISTRY,
} from '../src/themes/registry';
import {
  buildClerkAppearanceVariables,
  computeContrastRatio,
  getAccessibleOnPrimary,
  normalizeHexColor,
  pickRandomThemeId,
  resolveEffectiveThemeId,
  resolveThemeBundle,
  sanitizePersistedThemeState,
  serializeThemeExport,
} from '../src/themes/utils';

function read(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

test('Theme Engine 1: Registry defines the 3 designer-tuned themes with WCAG AA >= 4.5:1 contrast', () => {
  assert.equal(THEME_REGISTRY.length, 3);
  assert.deepEqual(
    THEME_REGISTRY.map((t) => t.id),
    ['eclipse', 'amoled-black', 'arctic-white']
  );

  for (const theme of THEME_REGISTRY) {
    const bodyOnCanvas = computeContrastRatio(theme.tokens.textPrimary, theme.tokens.bgCanvas);
    const bodyOnSurface = computeContrastRatio(theme.tokens.textPrimary, theme.tokens.bgSurface);
    const secondaryOnSurface = computeContrastRatio(
      theme.tokens.textSecondary,
      theme.tokens.bgSurface
    );
    const ctaContrast = computeContrastRatio(
      theme.tokens.accentOnPrimary,
      theme.tokens.accentPrimary
    );

    assert.ok(bodyOnCanvas >= 4.5, `${theme.id} textPrimary on bgCanvas >= 4.5`);
    assert.ok(bodyOnSurface >= 4.5, `${theme.id} textPrimary on bgSurface >= 4.5`);
    assert.ok(secondaryOnSurface >= 4.5, `${theme.id} textSecondary on bgSurface >= 4.5`);
    assert.ok(ctaContrast >= 4.5, `${theme.id} accentOnPrimary on accentPrimary >= 4.5`);
  }

  assert.equal(THEME_BY_ID['eclipse'].tokens.bgCanvas, '#0B0A10');
  assert.equal(THEME_BY_ID['eclipse'].tokens.accentPrimary, '#B49AF8');
  assert.equal(THEME_BY_ID['amoled-black'].tokens.bgCanvas, '#000000');
  assert.equal(THEME_BY_ID['arctic-white'].tokens.bgCanvas, '#F8FAFC');
  assert.equal(THEME_BY_ID['arctic-white'].tokens.accentPrimary, '#6D28D9');
  assert.equal(THEME_BY_ID['arctic-white'].mode, 'light');
});

test('Theme Engine 2: Contrast calculator picks readable on-primary ink for any accent hex', () => {
  assert.equal(normalizeHexColor('b49af8'), '#B49AF8');
  assert.equal(normalizeHexColor('#fff'), '#FFFFFF');
  assert.equal(normalizeHexColor('invalid'), null);
  assert.equal(getAccessibleOnPrimary('#B49AF8'), '#0B0A10');
  assert.equal(getAccessibleOnPrimary('#6D28D9'), '#FFFFFF');
  assert.equal(getAccessibleOnPrimary('#F4F4F5'), '#0B0A10');
});

test('Theme Engine 3: System mode resolution, legacy novelty migration, accessibility toggles, and export', () => {
  const sysState = {
    ...DEFAULT_PERSISTED_THEME_STATE,
    modePreference: 'system' as const,
    lastDarkThemeId: 'amoled-black' as const,
    lastLightThemeId: 'arctic-white' as const,
  };
  assert.equal(resolveEffectiveThemeId(sysState, true), 'amoled-black');
  assert.equal(resolveEffectiveThemeId(sysState, false), 'arctic-white');

  // Legacy retired themes migrate cleanly to designer-tuned themes; Custom Studio stays disabled
  const migratedDark = sanitizePersistedThemeState({
    themeId: 'shadow-monarch',
    custom: { enabled: true, highContrast: true, reduceMotion: true },
  });
  assert.equal(migratedDark.themeId, 'eclipse');
  assert.equal(migratedDark.custom.enabled, false);
  assert.equal(migratedDark.custom.highContrast, true);
  assert.equal(migratedDark.custom.reduceMotion, true);

  const migratedLight = sanitizePersistedThemeState({
    themeId: 'sakura-bloom',
    lastLightThemeId: 'sakura-bloom',
  });
  assert.equal(migratedLight.themeId, 'arctic-white');
  assert.equal(migratedLight.lastLightThemeId, 'arctic-white');

  const migratedAmoled = sanitizePersistedThemeState({
    themeId: 'black-grimoire',
  });
  assert.equal(migratedAmoled.themeId, 'amoled-black');

  const bundle = resolveThemeBundle(migratedLight, false);
  assert.equal(bundle.mode, 'light');
  assert.equal(bundle.tokens.bgCanvas, '#F8FAFC');

  const exported = JSON.parse(serializeThemeExport(migratedDark, true));
  assert.equal(exported.themeId, 'eclipse');
  assert.equal(exported.highContrast, true);
  assert.equal(exported.reduceMotion, true);

  const next = pickRandomThemeId('eclipse', () => 0);
  assert.notEqual(next, 'eclipse');

  const clerk = buildClerkAppearanceVariables(bundle.tokens, bundle.mode);
  assert.equal(clerk.variables.colorPrimary, '#6D28D9');
  assert.equal(clerk.variables.colorBackground, '#FFFFFF');
  assert.equal(clerk.variables.colorText, '#0F172A');

  assert.equal(CUSTOM_BG_PRESETS.length, 3);
  assert.equal(CUSTOM_ACCENT_SWATCHES.length, 3);
});

test('Theme Engine 4: Zero-flash boot script, tokens.css 3 theme blocks, Appearance modal, and ProfileView cleanup', () => {
  const tokensCss = read('src/styles/tokens.css');
  for (const theme of THEME_REGISTRY) {
    assert.ok(
      tokensCss.includes(`:root[data-theme="${theme.id}"]`),
      `tokens.css must define selector for ${theme.id}`
    );
  }
  assert.ok(!tokensCss.includes('sakura-bloom'));
  assert.ok(!tokensCss.includes('shadow-monarch'));
  assert.ok(tokensCss.includes(':root[data-high-contrast="true"]'));
  assert.ok(tokensCss.includes(':root[data-reduced-motion="true"]'));
  assert.ok(tokensCss.includes('.anidub-logo-wrap'));

  const indexCss = read('src/index.css');
  assert.ok(indexCss.includes('@custom-variant dark'));
  assert.ok(indexCss.includes('@import "./styles/tokens.css";'));

  const indexHtml = read('index.html');
  assert.ok(indexHtml.includes('<script src="/theme-init.js"></script>'));
  assert.equal(indexHtml.includes('anidub_theme_state_v1'), false);
  const themeInitJs = read('public/theme-init.js');
  assert.ok(themeInitJs.includes('anidub_theme_state_v1'));
  assert.ok(themeInitJs.includes('data-theme'));

  const switcher = read('src/components/appearance/ThemeSwitcher.tsx');
  assert.ok(!switcher.includes('CustomThemeStudio'));
  assert.ok(!switcher.includes('appearance-tab-studio'));
  assert.ok(!switcher.includes('Anime-Inspired Palettes'));
  assert.ok(switcher.includes('toggle-high-contrast'));
  assert.ok(switcher.includes('toggle-reduce-motion'));

  const profile = read('src/components/ProfileView.tsx');
  assert.ok(profile.includes('data-testid="profile-appearance-card"'));
  assert.ok(profile.includes('Eclipse Dark, AMOLED Black, Arctic White'));
  assert.ok(!profile.includes("profile:dmca"));
  assert.ok(!profile.includes("profile:terms"));
  assert.ok(!profile.includes("profile:privacy', 'Privacy'"));
});
