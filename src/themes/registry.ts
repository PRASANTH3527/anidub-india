import type {
  CustomAccentSwatch,
  CustomBackgroundPreset,
  CustomThemeConfig,
  PersistedThemeState,
  ThemeDefinition,
  ThemeId,
} from './types';

export const DEFAULT_THEME_ID: ThemeId = 'arctic-white';
export const DEFAULT_LIGHT_THEME_ID: ThemeId = 'arctic-white';
export const DEFAULT_DARK_THEME_ID: ThemeId = 'eclipse';
export const THEME_STORAGE_KEY = 'anidub_theme_state_v1';

/**
 * Maps retired novelty theme IDs persisted in returning users' localStorage
 * to their closest designer-tuned theme.
 */
export const LEGACY_THEME_MIGRATION_MAP: Record<string, ThemeId> = {
  'shadow-monarch': 'eclipse',
  'crimson-flame': 'eclipse',
  'infinity-void': 'eclipse',
  'ocean-king': 'eclipse',
  'black-grimoire': 'amoled-black',
  'shinobi-ember': 'eclipse',
  'sakura-bloom': 'arctic-white',
  'emerald-spirit': 'eclipse',
  'cyber-tokyo': 'eclipse',
};

export const THEME_REGISTRY: readonly ThemeDefinition[] = [
  {
    id: 'eclipse',
    name: 'Eclipse Dark',
    category: 'Core & Minimal',
    subtitle: 'Flagship obsidian slate with soft lavender',
    mode: 'dark',
    swatches: ['#0B0A10', '#12141E', '#B49AF8'],
    tokens: {
      bgCanvas: '#0B0A10',
      bgSurface: '#12141E',
      bgElevated: '#191C29',
      bgHover: '#222637',
      accentPrimary: '#B49AF8',
      accentSoft: 'rgba(180, 154, 248, 0.14)',
      accentHover: '#CBB6FF',
      accentOnPrimary: '#0B0A10',
      textPrimary: '#F4F3FA',
      textSecondary: '#A1A5B5',
      textMuted: '#8B90A3',
      borderSubtle: '#292B39',
      borderStrong: '#3B3F54',
      radiusCard: '12px',
      radiusControl: '12px',
      shadowElevated: '0 16px 36px rgba(0, 0, 0, 0.45)',
    },
  },
  {
    id: 'amoled-black',
    name: 'AMOLED Black',
    category: 'Core & Minimal',
    subtitle: 'True pitch-black OLED contrast & crisp silver',
    mode: 'dark',
    swatches: ['#000000', '#0A0A0D', '#F4F4F5'],
    tokens: {
      bgCanvas: '#000000',
      bgSurface: '#0A0A0D',
      bgElevated: '#141419',
      bgHover: '#1D1D24',
      accentPrimary: '#F4F4F5',
      accentSoft: 'rgba(244, 244, 245, 0.14)',
      accentHover: '#FFFFFF',
      accentOnPrimary: '#000000',
      textPrimary: '#FAFAFA',
      textSecondary: '#A1A1AA',
      textMuted: '#8B8B96',
      borderSubtle: '#24242C',
      borderStrong: '#383844',
      radiusCard: '12px',
      radiusControl: '12px',
      shadowElevated: '0 16px 36px rgba(0, 0, 0, 0.72)',
    },
  },
  {
    id: 'arctic-white',
    name: 'Arctic White',
    category: 'Core & Minimal',
    subtitle: 'Crisp daylight clarity with deep royal violet',
    mode: 'light',
    swatches: ['#F8FAFC', '#FFFFFF', '#6D28D9'],
    tokens: {
      bgCanvas: '#F8FAFC',
      bgSurface: '#FFFFFF',
      bgElevated: '#F1F5F9',
      bgHover: '#E2E8F0',
      accentPrimary: '#6D28D9',
      accentSoft: 'rgba(109, 40, 217, 0.10)',
      accentHover: '#5B21B6',
      accentOnPrimary: '#FFFFFF',
      textPrimary: '#0F172A',
      textSecondary: '#475569',
      textMuted: '#64748B',
      borderSubtle: '#E2E8F0',
      borderStrong: '#CBD5E1',
      radiusCard: '12px',
      radiusControl: '12px',
      shadowElevated: '0 12px 30px rgba(15, 23, 42, 0.08)',
    },
  },
];

export const THEME_BY_ID: Record<ThemeId, ThemeDefinition> = THEME_REGISTRY.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ThemeId, ThemeDefinition>
);

export const CUSTOM_BG_PRESETS: readonly CustomBackgroundPreset[] = [
  {
    id: 'eclipse-dark',
    name: 'Eclipse Dark',
    mode: 'dark',
    bgCanvas: '#0B0A10',
    bgSurface: '#12141E',
    bgElevated: '#191C29',
    bgHover: '#222637',
    textPrimary: '#F4F3FA',
    textSecondary: '#A1A5B5',
    textMuted: '#8B90A3',
    borderSubtle: '#292B39',
    borderStrong: '#3B3F54',
  },
  {
    id: 'true-black',
    name: 'AMOLED Black',
    mode: 'dark',
    bgCanvas: '#000000',
    bgSurface: '#0A0A0D',
    bgElevated: '#141419',
    bgHover: '#1D1D24',
    textPrimary: '#FAFAFA',
    textSecondary: '#A1A1AA',
    textMuted: '#8B8B96',
    borderSubtle: '#24242C',
    borderStrong: '#383844',
  },
  {
    id: 'clean-light',
    name: 'Arctic White',
    mode: 'light',
    bgCanvas: '#F8FAFC',
    bgSurface: '#FFFFFF',
    bgElevated: '#F1F5F9',
    bgHover: '#E2E8F0',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#64748B',
    borderSubtle: '#E2E8F0',
    borderStrong: '#CBD5E1',
  },
];

export const CUSTOM_ACCENT_SWATCHES: readonly CustomAccentSwatch[] = [
  { id: 'purple', name: 'Purple', hex: '#B49AF8' },
  { id: 'violet', name: 'Royal Violet', hex: '#6D28D9' },
  { id: 'silver', name: 'Silver', hex: '#F4F4F5' },
];

export const DEFAULT_CUSTOM_CONFIG: CustomThemeConfig = {
  enabled: false,
  bgPresetId: 'clean-light',
  accentColor: '#6D28D9',
  radiusPx: 12,
  reduceMotion: false,
  highContrast: false,
};

export const DEFAULT_PERSISTED_THEME_STATE: PersistedThemeState = {
  version: 1,
  themeId: DEFAULT_THEME_ID,
  modePreference: 'light',
  lastDarkThemeId: DEFAULT_DARK_THEME_ID,
  lastLightThemeId: DEFAULT_LIGHT_THEME_ID,
  custom: { ...DEFAULT_CUSTOM_CONFIG },
};
