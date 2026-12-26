import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Download,
  Share2,
  Sparkles,
  X,
  Smartphone,
  Square,
  Check,
  Award,
  Loader2,
} from 'lucide-react';
import {
  CommunityProfile,
  getOwnCommunityProfile,
} from '../utils/communityHubData';
import {
  ApiLibraryStats,
  fetchMyProfile,
  mapApiProfileToCommunityProfile,
} from '../services/communityApi';

export type CardAspectRatio = '9:16' | '1:1';
export type CardPresetId = 'anidub-neon' | 'midnight-gold' | 'sakura-glass' | 'minimal-dark';

export interface CardPresetConfig {
  id: CardPresetId;
  label: string;
  bgStart: string;
  bgMid: string;
  bgEnd: string;
  surfaceBg: string;
  surfaceBorder: string;
  accentPrimary: string;
  accentSecondary: string;
  textPrimary: string;
  textSecondary: string;
  badgeBg: string;
  badgeText: string;
  glowColor: string;
}

export const CARD_STYLE_PRESETS: CardPresetConfig[] = [
  {
    id: 'anidub-neon',
    label: 'AniDub Neon',
    bgStart: '#0B0A10',
    bgMid: '#151226',
    bgEnd: '#0D0B14',
    surfaceBg: 'rgba(28, 24, 48, 0.88)',
    surfaceBorder: 'rgba(124, 92, 255, 0.45)',
    accentPrimary: '#7C5CFF',
    accentSecondary: '#B49AF8',
    textPrimary: '#F5F3FF',
    textSecondary: '#A8A2C6',
    badgeBg: 'rgba(124, 92, 255, 0.22)',
    badgeText: '#D7C9FF',
    glowColor: 'rgba(124, 92, 255, 0.35)',
  },
  {
    id: 'midnight-gold',
    label: 'Midnight Gold',
    bgStart: '#0C0A08',
    bgMid: '#1C160E',
    bgEnd: '#0F0C08',
    surfaceBg: 'rgba(34, 27, 17, 0.88)',
    surfaceBorder: 'rgba(245, 158, 11, 0.45)',
    accentPrimary: '#F59E0B',
    accentSecondary: '#FDE68A',
    textPrimary: '#FFFBEB',
    textSecondary: '#D6C7B2',
    badgeBg: 'rgba(245, 158, 11, 0.22)',
    badgeText: '#FDE68A',
    glowColor: 'rgba(245, 158, 11, 0.3)',
  },
  {
    id: 'sakura-glass',
    label: 'Sakura Glass',
    bgStart: '#140A14',
    bgMid: '#261124',
    bgEnd: '#120914',
    surfaceBg: 'rgba(45, 20, 43, 0.86)',
    surfaceBorder: 'rgba(244, 114, 182, 0.45)',
    accentPrimary: '#EC4899',
    accentSecondary: '#F9A8D4',
    textPrimary: '#FDF2F8',
    textSecondary: '#E2B8D2',
    badgeBg: 'rgba(236, 72, 153, 0.22)',
    badgeText: '#FBCFE8',
    glowColor: 'rgba(236, 72, 153, 0.32)',
  },
  {
    id: 'minimal-dark',
    label: 'Minimal Dark',
    bgStart: '#09090B',
    bgMid: '#121216',
    bgEnd: '#09090B',
    surfaceBg: 'rgba(24, 24, 29, 0.92)',
    surfaceBorder: 'rgba(255, 255, 255, 0.16)',
    accentPrimary: '#38BDF8',
    accentSecondary: '#94A3B8',
    textPrimary: '#FAFAFA',
    textSecondary: '#A1A1AA',
    badgeBg: 'rgba(56, 189, 248, 0.18)',
    badgeText: '#BAE6FD',
    glowColor: 'rgba(56, 189, 248, 0.22)',
  },
];

export interface FavoriteDubEntry {
  id: number | string;
  title: string;
  language: string;
  year?: number | string;
  coverUrl?: string;
}

export interface MyAnimeCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  user?: { id?: string; name?: string; email?: string; avatar?: string } | null;
  profileOverride?: CommunityProfile | null;
  watchlist?: any[];
  catalogList?: any[];
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function truncateCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const clean = String(text || '').trim();
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let low = 0;
  let high = clean.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = clean.slice(0, mid) + '…';
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return clean.slice(0, Math.max(1, low)) + '…';
}

/**
 * Attempts to load an external image with crossOrigin="anonymous" and verifies
 * that drawing it onto an offscreen canvas does not taint the canvas.
 * Resolves to null on timeout, network error, or CORS block.
 */
async function loadCorsSafeImage(url?: string, timeoutMs = 2400): Promise<HTMLImageElement | null> {
  if (!url || typeof window === 'undefined') return null;
  const trimmed = String(url).trim();
  if (!trimmed) return null;

  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      window.clearTimeout(timer);
      try {
        const testCanvas = document.createElement('canvas');
        testCanvas.width = 4;
        testCanvas.height = 4;
        const testCtx = testCanvas.getContext('2d');
        if (!testCtx) {
          settled = true;
          resolve(null);
          return;
        }
        testCtx.drawImage(img, 0, 0, 4, 4);
        // Verify canvas is not tainted
        testCtx.getImageData(0, 0, 1, 1);
        settled = true;
        resolve(img);
      } catch {
        settled = true;
        resolve(null);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = trimmed;
  });
}

function getTitleInitials(title: string): string {
  const words = String(title || 'AD')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'AD';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export const MyAnimeCardModal: React.FC<MyAnimeCardModalProps> = ({
  isOpen,
  onClose,
  user,
  profileOverride,
  watchlist = [],
  catalogList = [],
  onShowToast,
}) => {
  const [aspectRatio, setAspectRatio] = useState<CardAspectRatio>('9:16');
  const [presetId, setPresetId] = useState<CardPresetId>('anidub-neon');
  const [isExporting, setIsExporting] = useState(false);
  const [isPreviewReady, setIsPreviewReady] = useState(false);
  const [liveMeProfile, setLiveMeProfile] = useState<CommunityProfile | null>(null);
  const [liveLibraryStats, setLiveLibraryStats] = useState<ApiLibraryStats | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Hydrate live D1 profile + Library stats when modal opens for a signed-in user
  useEffect(() => {
    if (!isOpen || !user?.id) return;
    let active = true;
    fetchMyProfile()
      .then((res) => {
        if (!active || !res?.profile) return;
        const base = profileOverride || getOwnCommunityProfile(user);
        setLiveMeProfile(mapApiProfileToCommunityProfile(res.profile, base));
        if (res.libraryStats) {
          setLiveLibraryStats(res.libraryStats);
        }
      })
      .catch(() => {
        // Fallback smoothly to local profile/watchlist stats
      });
    return () => {
      active = false;
    };
  }, [isOpen, user?.id, profileOverride, user]);

  const profile = useMemo<CommunityProfile>(() => {
    if (liveMeProfile) return liveMeProfile;
    if (profileOverride) return profileOverride;
    return getOwnCommunityProfile(user);
  }, [liveMeProfile, profileOverride, user]);

  const preset = useMemo<CardPresetConfig>(() => {
    return CARD_STYLE_PRESETS.find((p) => p.id === presetId) || CARD_STYLE_PRESETS[0];
  }, [presetId]);

  const cardStats = useMemo(() => {
    let preferredLang = liveLibraryStats?.primaryLanguage || 'English';
    let episodesTracked =
      liveLibraryStats?.episodesTracked ?? (Number((profile as any).episodesTracked) || 0);
    try {
      const storedLang = localStorage.getItem('anidub_preferred_lang');
      if (storedLang && !liveLibraryStats?.primaryLanguage) preferredLang = storedLang;
      const progressMap = JSON.parse(localStorage.getItem('anime_progress') || '{}');
      const sum = Object.values(progressMap).reduce(
        (acc: number, val) => acc + (Number(val) || 0),
        0
      );
      if (sum > episodesTracked) episodesTracked = sum;
    } catch {
      // ignore
    }

    if (profile.languageFlair) {
      const match = profile.languageFlair.match(/(Tamil|Hindi|Telugu|Malayalam|Bengali|Kannada)/i);
      if (match) preferredLang = match[1];
    }

    const dubsWatched = Math.max(
      liveLibraryStats?.dubsWatched ?? 0,
      watchlist.length,
      Number((profile as any).dubsWatched) || 0,
      profile.favoriteDubs?.length || 3
    );

    return {
      dubsWatched,
      episodesTracked: Math.max(episodesTracked, dubsWatched * 12),
      primaryLanguage: preferredLang,
    };
  }, [profile, watchlist, liveLibraryStats]);

  const favoriteDubs = useMemo<FavoriteDubEntry[]>(() => {
    const entries: FavoriteDubEntry[] = [];
    const seenIds = new Set<string>();

    // 1. Pull from user's watchlist matched against catalogList
    if (Array.isArray(watchlist) && watchlist.length > 0 && Array.isArray(catalogList)) {
      for (const item of watchlist) {
        if (entries.length >= 4) break;
        const rawId = typeof item === 'object' && item !== null ? item.id ?? item.anime_id : item;
        const found = catalogList.find((a: any) => String(a?.id) === String(rawId));
        if (found && !seenIds.has(String(found.id))) {
          seenIds.add(String(found.id));
          const langs = Array.isArray(found.languages)
            ? found.languages[0]
            : String(found.languages || cardStats.primaryLanguage)
                .split(',')[0]
                .trim();
          entries.push({
            id: found.id,
            title: found.title || 'Featured Dub',
            language: `${langs || cardStats.primaryLanguage} Dub`,
            year: found.releaseYear || found.year || 2024,
            coverUrl: found.cover_image || found.poster,
          });
        }
      }
    }

    // 2. Supplement from profile.favoriteDubs
    if (Array.isArray(profile.favoriteDubs)) {
      for (const fav of profile.favoriteDubs) {
        if (entries.length >= 4) break;
        const key = String(fav.id || fav.title);
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        const catalogMatch = Array.isArray(catalogList)
          ? catalogList.find(
              (a: any) =>
                String(a?.id) === String(fav.id) ||
                String(a?.title || '').toLowerCase() === String(fav.title || '').toLowerCase()
            )
          : null;
        entries.push({
          id: fav.id,
          title: fav.title,
          language: fav.language || `${cardStats.primaryLanguage} Dub`,
          year: fav.year || catalogMatch?.releaseYear || catalogMatch?.year || 2024,
          coverUrl: catalogMatch?.cover_image || catalogMatch?.poster,
        });
      }
    }

    // 3. Fallback if still < 3
    const defaults: FavoriteDubEntry[] = [
      { id: 101, title: 'Solo Leveling', language: 'Tamil & Hindi Dub', year: 2024 },
      { id: 102, title: 'Demon Slayer: Kimetsu no Yaiba', language: 'Tamil, Telugu & Hindi', year: 2023 },
      { id: 103, title: 'Jujutsu Kaisen', language: 'Hindi & Tamil Dub', year: 2023 },
      { id: 104, title: 'One Piece', language: 'Regional TV Dub', year: 2024 },
    ];
    for (const def of defaults) {
      if (entries.length >= 4) break;
      if (!entries.some((e) => e.title.toLowerCase() === def.title.toLowerCase())) {
        entries.push(def);
      }
    }

    return entries.slice(0, 4);
  }, [watchlist, catalogList, profile.favoriteDubs, cardStats.primaryLanguage]);

  const renderCardToCanvas = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isStory = aspectRatio === '9:16';
    const width = 1080;
    const height = isStory ? 1920 : 1080;
    canvas.width = width;
    canvas.height = height;

    // Preload CORS-safe poster images in parallel (with instant fallback if blocked)
    const posterImages = await Promise.all(
      favoriteDubs.map((dub) => loadCorsSafeImage(dub.coverUrl, 1600))
    );

    // 1. Background Gradient
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, preset.bgStart);
    bgGrad.addColorStop(0.5, preset.bgMid);
    bgGrad.addColorStop(1, preset.bgEnd);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Ambient Accent Glows
    const topGlow = ctx.createRadialGradient(
      width * 0.82,
      height * 0.12,
      20,
      width * 0.82,
      height * 0.12,
      460
    );
    topGlow.addColorStop(0, preset.glowColor);
    topGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, width, height);

    const bottomGlow = ctx.createRadialGradient(
      width * 0.18,
      height * 0.88,
      20,
      width * 0.18,
      height * 0.88,
      480
    );
    bottomGlow.addColorStop(0, preset.glowColor);
    bottomGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = bottomGlow;
    ctx.fillRect(0, 0, width, height);

    const padX = isStory ? 72 : 56;
    let cursorY = isStory ? 88 : 48;

    // 2. Top Branding Header
    drawRoundedRect(ctx, padX, cursorY, 64, 64, 18);
    ctx.fillStyle = preset.accentPrimary;
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 30px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AD', padX + 32, cursorY + 33);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = preset.textPrimary;
    ctx.font = '800 32px system-ui, -apple-system, sans-serif';
    ctx.fillText('ANIDUB INDIA', padX + 84, cursorY + 4);

    ctx.fillStyle = preset.accentSecondary;
    ctx.font = '700 19px system-ui, -apple-system, sans-serif';
    ctx.fillText('OFFICIAL REGIONAL ANIME TRACKER', padX + 84, cursorY + 42);

    // Top-right preset badge
    const pillText = 'MY ANIME CARD';
    ctx.font = '800 20px system-ui, -apple-system, sans-serif';
    const pillW = ctx.measureText(pillText).width + 44;
    drawRoundedRect(ctx, width - padX - pillW, cursorY + 8, pillW, 48, 24);
    ctx.fillStyle = preset.badgeBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = preset.surfaceBorder;
    ctx.stroke();

    ctx.fillStyle = preset.badgeText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillText, width - padX - pillW / 2, cursorY + 32);

    cursorY += isStory ? 116 : 86;

    // 3. User Identity Hero Card
    const heroH = isStory ? 310 : 210;
    drawRoundedRect(ctx, padX, cursorY, width - padX * 2, heroH, 36);
    ctx.fillStyle = preset.surfaceBg;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = preset.surfaceBorder;
    ctx.stroke();

    // Avatar Circle
    const avatarSize = isStory ? 136 : 112;
    const avatarX = padX + (isStory ? 44 : 36);
    const avatarY = cursorY + (isStory ? 44 : 32);

    ctx.save();
    ctx.beginPath();
    ctx.arc(
      avatarX + avatarSize / 2,
      avatarY + avatarSize / 2,
      avatarSize / 2,
      0,
      Math.PI * 2
    );
    ctx.closePath();
    const avatarGrad = ctx.createLinearGradient(
      avatarX,
      avatarY,
      avatarX + avatarSize,
      avatarY + avatarSize
    );
    avatarGrad.addColorStop(0, preset.accentPrimary);
    avatarGrad.addColorStop(1, preset.bgMid);
    ctx.fillStyle = avatarGrad;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = preset.accentSecondary;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 48 : 40}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      getTitleInitials(profile.displayName || profile.handle),
      avatarX + avatarSize / 2,
      avatarY + avatarSize / 2 + 2
    );
    ctx.restore();

    // Display Name & @handle
    const infoX = avatarX + avatarSize + 32;
    const maxInfoW = width - padX - infoX - 36;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = preset.textPrimary;
    ctx.font = `900 ${isStory ? 46 : 38}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(
      truncateCanvasText(ctx, profile.displayName || 'Anime Fan', maxInfoW),
      infoX,
      avatarY + 4
    );

    ctx.fillStyle = preset.accentSecondary;
    ctx.font = `800 ${isStory ? 32 : 26}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(
      truncateCanvasText(ctx, profile.handle ? `@${profile.handle}` : '', maxInfoW),
      infoX,
      avatarY + (isStory ? 62 : 50)
    );

    // Rank Badge + Regional Squad Flair Pills
    const badgeY = isStory ? cursorY + 212 : avatarY + 94;
    const badgeStartX = isStory ? padX + 44 : infoX;
    const badges = [
      ...(profile.rankTier ? [`★ ${profile.rankTier}`] : []),
      ...(profile.squadName ? [profile.squadName] : []),
      `${cardStats.primaryLanguage} Dub Squad`,
    ];

    let bX = badgeStartX;
    ctx.font = `800 ${isStory ? 23 : 19}px system-ui, -apple-system, sans-serif`;
    for (let i = 0; i < badges.length; i++) {
      const label = badges[i];
      const bW = ctx.measureText(label).width + (isStory ? 40 : 30);
      const bH = isStory ? 54 : 42;
      if (bX + bW > width - padX - 28) break;

      drawRoundedRect(ctx, bX, badgeY, bW, bH, bH / 2);
      ctx.fillStyle = i === 0 ? preset.accentPrimary : preset.badgeBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = preset.surfaceBorder;
      ctx.stroke();

      ctx.fillStyle = i === 0 ? '#FFFFFF' : preset.badgeText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bX + bW / 2, badgeY + bH / 2 + 1);
      bX += bW + 16;
    }

    cursorY += heroH + (isStory ? 40 : 24);

    // 4. Clean 3-Stat Grid (Dubs Watched, Episodes Tracked, Primary Dub Language)
    const statGap = 22;
    const statW = (width - padX * 2 - statGap * 2) / 3;
    const statH = isStory ? 196 : 136;
    const statsList = [
      { label: 'DUBS WATCHED', value: String(cardStats.dubsWatched) },
      { label: 'EPISODES TRACKED', value: String(cardStats.episodesTracked) },
      { label: 'PRIMARY DUB', value: cardStats.primaryLanguage.toUpperCase() },
    ];

    statsList.forEach((st, idx) => {
      const sX = padX + idx * (statW + statGap);
      drawRoundedRect(ctx, sX, cursorY, statW, statH, 28);
      ctx.fillStyle = preset.surfaceBg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = preset.surfaceBorder;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = preset.textSecondary;
      ctx.font = `800 ${isStory ? 19 : 16}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(st.label, sX + statW / 2, cursorY + (isStory ? 34 : 22));

      ctx.fillStyle = idx === 2 ? preset.accentSecondary : preset.textPrimary;
      ctx.font = `900 ${isStory ? 48 : 36}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(
        truncateCanvasText(ctx, st.value, statW - 24),
        sX + statW / 2,
        cursorY + (isStory ? 84 : 58)
      );
    });

    cursorY += statH + (isStory ? 52 : 28);

    // 5. Top Favorite Dubs Showcase Header
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = preset.textSecondary;
    ctx.font = `800 ${isStory ? 24 : 20}px system-ui, -apple-system, sans-serif`;
    ctx.fillText('TOP FAVORITE REGIONAL DUBS', padX + 6, cursorY);

    cursorY += isStory ? 44 : 34;

    if (isStory) {
      // Story 9:16 -> 4 Stacked rich horizontal cards
      const itemH = 190;
      const itemGap = 24;
      favoriteDubs.slice(0, 4).forEach((dub, idx) => {
        const itemY = cursorY + idx * (itemH + itemGap);
        drawRoundedRect(ctx, padX, itemY, width - padX * 2, itemH, 28);
        ctx.fillStyle = preset.surfaceBg;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = preset.surfaceBorder;
        ctx.stroke();

        // Poster Thumbnail or Stylized Fallback
        const thumbW = 116;
        const thumbH = 150;
        const thumbX = padX + 22;
        const thumbY = itemY + 20;
        const loadedImg = posterImages[idx];

        ctx.save();
        drawRoundedRect(ctx, thumbX, thumbY, thumbW, thumbH, 18);
        ctx.clip();
        if (loadedImg) {
          ctx.drawImage(loadedImg, thumbX, thumbY, thumbW, thumbH);
        } else {
          const fallbackGrad = ctx.createLinearGradient(
            thumbX,
            thumbY,
            thumbX + thumbW,
            thumbY + thumbH
          );
          fallbackGrad.addColorStop(0, preset.accentPrimary);
          fallbackGrad.addColorStop(1, preset.bgStart);
          ctx.fillStyle = fallbackGrad;
          ctx.fillRect(thumbX, thumbY, thumbW, thumbH);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '900 34px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            getTitleInitials(dub.title),
            thumbX + thumbW / 2,
            thumbY + thumbH / 2
          );
        }
        ctx.restore();

        // Rank Index Pill
        const textX = thumbX + thumbW + 28;
        const maxTitleW = width - padX - textX - 36;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = preset.accentSecondary;
        ctx.font = '800 22px system-ui, -apple-system, sans-serif';
        ctx.fillText(`#${idx + 1} FAVORITE DUB · ${dub.year || 2024}`, textX, itemY + 28);

        ctx.fillStyle = preset.textPrimary;
        ctx.font = '900 36px system-ui, -apple-system, sans-serif';
        ctx.fillText(truncateCanvasText(ctx, dub.title, maxTitleW), textX, itemY + 64);

        // Language Pill
        const langLabel = dub.language;
        ctx.font = '800 22px system-ui, -apple-system, sans-serif';
        const langPillW = Math.min(maxTitleW, ctx.measureText(langLabel).width + 36);
        drawRoundedRect(ctx, textX, itemY + 118, langPillW, 44, 22);
        ctx.fillStyle = preset.badgeBg;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = preset.surfaceBorder;
        ctx.stroke();

        ctx.fillStyle = preset.badgeText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          truncateCanvasText(ctx, langLabel, langPillW - 24),
          textX + langPillW / 2,
          itemY + 140
        );
      });
    } else {
      // Square 1:1 -> 2x2 Grid of Favorite Dubs
      const gridGap = 20;
      const cardW = (width - padX * 2 - gridGap) / 2;
      const cardH = 172;
      favoriteDubs.slice(0, 4).forEach((dub, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const itemX = padX + col * (cardW + gridGap);
        const itemY = cursorY + row * (cardH + gridGap);

        drawRoundedRect(ctx, itemX, itemY, cardW, cardH, 24);
        ctx.fillStyle = preset.surfaceBg;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = preset.surfaceBorder;
        ctx.stroke();

        const thumbW = 96;
        const thumbH = 132;
        const thumbX = itemX + 18;
        const thumbY = itemY + 20;
        const loadedImg = posterImages[idx];

        ctx.save();
        drawRoundedRect(ctx, thumbX, thumbY, thumbW, thumbH, 14);
        ctx.clip();
        if (loadedImg) {
          ctx.drawImage(loadedImg, thumbX, thumbY, thumbW, thumbH);
        } else {
          const fallbackGrad = ctx.createLinearGradient(
            thumbX,
            thumbY,
            thumbX + thumbW,
            thumbY + thumbH
          );
          fallbackGrad.addColorStop(0, preset.accentPrimary);
          fallbackGrad.addColorStop(1, preset.bgStart);
          ctx.fillStyle = fallbackGrad;
          ctx.fillRect(thumbX, thumbY, thumbW, thumbH);

          ctx.fillStyle = '#FFFFFF';
          ctx.font = '900 28px system-ui, -apple-system, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            getTitleInitials(dub.title),
            thumbX + thumbW / 2,
            thumbY + thumbH / 2
          );
        }
        ctx.restore();

        const textX = thumbX + thumbW + 18;
        const maxTitleW = cardW - (textX - itemX) - 18;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = preset.accentSecondary;
        ctx.font = '800 17px system-ui, -apple-system, sans-serif';
        ctx.fillText(`#${idx + 1} · ${dub.year || 2024}`, textX, itemY + 24);

        ctx.fillStyle = preset.textPrimary;
        ctx.font = '900 25px system-ui, -apple-system, sans-serif';
        ctx.fillText(truncateCanvasText(ctx, dub.title, maxTitleW), textX, itemY + 54);

        const langLabel = dub.language;
        ctx.font = '800 17px system-ui, -apple-system, sans-serif';
        const langPillW = Math.min(maxTitleW, ctx.measureText(langLabel).width + 26);
        drawRoundedRect(ctx, textX, itemY + 102, langPillW, 38, 19);
        ctx.fillStyle = preset.badgeBg;
        ctx.fill();

        ctx.fillStyle = preset.badgeText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          truncateCanvasText(ctx, langLabel, langPillW - 16),
          textX + langPillW / 2,
          itemY + 121
        );
      });
    }

    // 6. Footer Watermark Bar (`anidub.in`)
    const footerY = height - (isStory ? 96 : 64);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = preset.textSecondary;
    ctx.font = `700 ${isStory ? 24 : 20}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(
      `Track Tamil, Hindi, Telugu & Malayalam Anime Dubs · anidub.in/@${profile.handle}`,
      width / 2,
      footerY
    );

    setIsPreviewReady(true);
  }, [aspectRatio, preset, profile, cardStats, favoriteDubs]);

  useEffect(() => {
    if (!isOpen) return;
    setIsPreviewReady(false);
    void renderCardToCanvas();
  }, [isOpen, renderCardToCanvas]);

  if (!isOpen) return null;

  const generatePngBlob = async (): Promise<Blob | null> => {
    await renderCardToCanvas();
    const canvas = canvasRef.current;
    if (!canvas) return null;

    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => {
          resolve(blob);
        }, 'image/png');
      } catch {
        resolve(null);
      }
    });
  };

  const triggerPngDownload = async () => {
    setIsExporting(true);
    try {
      await renderCardToCanvas();
      const canvas = canvasRef.current;
      if (!canvas) throw new Error('Canvas unavailable');
      const dataUrl = canvas.toDataURL('image/png');
      const filename = `anidub-${profile.handle}-${aspectRatio === '9:16' ? 'story' : 'square'}.png`;
      const link = document.createElement('a');
      link.download = filename;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      onShowToast?.('Downloaded high-res Anime Card PNG!', 'success');
    } catch {
      onShowToast?.('Could not export PNG. Please try again.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleNativeShare = async () => {
    setIsExporting(true);
    try {
      const blob = await generatePngBlob();
      const filename = `anidub-${profile.handle}-${aspectRatio === '9:16' ? 'story' : 'square'}.png`;
      if (
        blob &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function'
      ) {
        const file = new File([blob], filename, { type: 'image/png' });
        const shareData: ShareData = {
          title: `@${profile.handle} — AniDub India Card`,
          text: `Check out my regional dubbed anime profile (@${profile.handle}) on AniDub India!`,
          files: [file],
        };
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share(shareData);
          onShowToast?.('Shared your Anime Card!', 'success');
          setIsExporting(false);
          return;
        }
      }
      // Clean fallback to PNG download + toast notification
      await triggerPngDownload();
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        await triggerPngDownload();
      }
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share My Anime Card Studio"
      data-testid="my-anime-card-modal"
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md text-[var(--text-primary)]"
    >
      <div className="w-full sm:max-w-[780px] max-h-[92dvh] rounded-t-[20px] sm:rounded-[20px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[var(--accent-hover)]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] sm:text-[16px] font-extrabold text-[var(--text-primary)] truncate">
                My Anime Card Studio
              </h2>
              <p className="text-[11px] sm:text-[12px] text-[var(--text-secondary)] truncate">
                Export crisp PNG for Instagram Story, WhatsApp Status, or Feed
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Anime Card Studio"
            data-testid="close-anime-card-modal"
            className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Split Studio Preview + Controls */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
          {/* Left: High-Res HTML5 Canvas Preview */}
          <div className="md:col-span-6 flex flex-col items-center justify-center bg-[var(--bg-elevated)]/70 border border-[var(--border-subtle)] rounded-2xl p-3.5">
            <div
              className={`relative w-full flex items-center justify-center overflow-hidden rounded-xl shadow-xl border border-white/10 ${
                aspectRatio === '9:16' ? 'max-w-[230px] aspect-[9/16]' : 'max-w-[290px] aspect-square'
              }`}
            >
              <canvas
                ref={canvasRef}
                data-testid="anime-card-canvas"
                className="w-full h-full object-contain block"
              />
              {!isPreviewReady && (
                <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" />
                </div>
              )}
            </div>
            <span className="mt-2 text-[11px] font-semibold text-[var(--text-secondary)]">
              {aspectRatio === '9:16'
                ? 'Story / Status Format (1080 × 1920 PNG)'
                : 'Square Feed Format (1080 × 1080 PNG)'}
            </span>
          </div>

          {/* Right: Aspect Ratio, Style Presets & Live Summary */}
          <div className="md:col-span-6 space-y-4">
            {/* Aspect Ratio Toggle */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                1. Aspect Ratio
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="card-aspect-story"
                  onClick={() => setAspectRatio('9:16')}
                  className={`min-h-[42px] px-3 rounded-xl border text-[12px] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    aspectRatio === '9:16'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                  }`}
                >
                  <Smartphone className="w-4 h-4 shrink-0" />
                  <span>Story (9:16)</span>
                </button>
                <button
                  type="button"
                  data-testid="card-aspect-square"
                  onClick={() => setAspectRatio('1:1')}
                  className={`min-h-[42px] px-3 rounded-xl border text-[12px] font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    aspectRatio === '1:1'
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/40'
                  }`}
                >
                  <Square className="w-4 h-4 shrink-0" />
                  <span>Square (1:1)</span>
                </button>
              </div>
            </div>

            {/* 4 Card Style Presets */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                2. Card Theme Preset
              </label>
              <div className="grid grid-cols-2 gap-2">
                {CARD_STYLE_PRESETS.map((item) => {
                  const active = item.id === presetId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`card-preset-${item.id}`}
                      onClick={() => setPresetId(item.id)}
                      className={`min-h-[42px] px-3 rounded-xl border text-[12px] font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/25"
                          style={{ backgroundColor: item.accentPrimary }}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-[var(--accent-hover)] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Card Content Summary Box */}
            <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-extrabold text-[var(--text-primary)] truncate">
                  @{profile.handle}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] border border-[var(--accent-primary)]/30 text-[10px] font-bold inline-flex items-center gap-1">
                  <Award className="w-3 h-3" />
                  {profile.rankTier}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2">
                  <div className="text-[10px] text-[var(--text-secondary)] font-bold">Dubs</div>
                  <div className="text-[13px] font-extrabold text-[var(--text-primary)]">
                    {cardStats.dubsWatched}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2">
                  <div className="text-[10px] text-[var(--text-secondary)] font-bold">Episodes</div>
                  <div className="text-[13px] font-extrabold text-[var(--text-primary)]">
                    {cardStats.episodesTracked}
                  </div>
                </div>
                <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-2">
                  <div className="text-[10px] text-[var(--text-secondary)] font-bold">Primary</div>
                  <div className="text-[13px] font-extrabold text-[var(--accent-hover)] truncate">
                    {cardStats.primaryLanguage}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Export Footer Bar — Always visible above the fold on 390x844 mobile */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] grid grid-cols-2 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={triggerPngDownload}
            disabled={isExporting}
            data-testid="download-anime-card-png"
            className="min-h-[44px] px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-on-primary)] text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Download PNG</span>
          </button>

          <button
            type="button"
            onClick={handleNativeShare}
            disabled={isExporting}
            data-testid="share-anime-card-btn"
            className="min-h-[44px] px-4 rounded-xl bg-[var(--bg-elevated)] hover:border-[var(--accent-primary)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[13px] font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Share2 className="w-4 h-4 text-[var(--accent-hover)] shrink-0" />
            <span>Share</span>
          </button>
        </div>
      </div>
    </div>
  );
};
