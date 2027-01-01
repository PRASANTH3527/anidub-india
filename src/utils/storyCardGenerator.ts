/**
 * Client-side 9:16 dark-mode Story Card PNG generator using HTML5 <canvas>.
 * Zero server/D1 calls — designed for instant WhatsApp Status, Instagram Story,
 * and Telegram sharing directly from /anime/:slug.
 */

import { isFreeLegalStreaming } from './ottHub';
import { orderIndianDubLanguages } from './newDubsThisWeek';
import { SITE_ORIGIN } from './seoMeta';

export const STORY_CARD_WIDTH = 1080;
export const STORY_CARD_HEIGHT = 1920;

export interface AnimeStoryCardInput {
  title: string;
  slugOrId: string | number;
  posterUrl?: string | null;
  releaseYear?: number | null;
  dubLanguages?: string[];
  platforms?: string[];
  score?: number | null;
  scoreCount?: number | null;
  origin?: string;
}

export interface AnimeStoryCardData {
  title: string;
  yearLabel: string | null;
  ratingValue: number | null;
  ratingLabel: string | null;
  ratingCountLabel: string | null;
  languages: string[];
  freePlatforms: string[];
  subscriptionPlatforms: string[];
  shortUrl: string;
  filename: string;
  initials: string;
}

export interface StoryCardExportResult {
  success: boolean;
  filename: string;
  usedPosterFallback: boolean;
  width: number;
  height: number;
}

export function sanitizeStoryCardFilename(slugOrTitle: string | number): string {
  const clean = String(slugOrTitle || 'anime')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `anidub-${clean || 'anime'}-story.png`;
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

function uniqueCleanList(values?: string[]): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Normalizes anime metadata into a deterministic layout payload for the 9:16 story canvas.
 */
export function buildStoryCardData(input: AnimeStoryCardInput): AnimeStoryCardData {
  const title = String(input.title || 'Anime').trim() || 'Anime';
  const yearLabel =
    typeof input.releaseYear === 'number' &&
    Number.isFinite(input.releaseYear) &&
    input.releaseYear > 1950
      ? String(Math.floor(input.releaseYear))
      : null;

  const numericScore = Number(input.score);
  const hasScore = Number.isFinite(numericScore) && numericScore > 0;
  const ratingValue = hasScore ? Math.min(10, Math.max(0, numericScore)) : null;
  const ratingLabel = ratingValue !== null ? `${ratingValue.toFixed(1)} / 10` : null;

  const numericCount = Number(input.scoreCount ?? 0);
  const ratingCountLabel =
    hasScore && Number.isFinite(numericCount) && numericCount > 0
      ? `${Math.floor(numericCount).toLocaleString('en-IN')} ${
          Math.floor(numericCount) === 1 ? 'rating' : 'ratings'
        }`
      : null;

  const orderedLangs = orderIndianDubLanguages(input.dubLanguages || []);
  const languages =
    orderedLangs.length > 0
      ? orderedLangs
      : uniqueCleanList(input.dubLanguages).length > 0
        ? uniqueCleanList(input.dubLanguages)
        : ['Indian Regional Dub'];

  const cleanPlatforms = uniqueCleanList(input.platforms);
  const freePlatforms: string[] = [];
  const subscriptionPlatforms: string[] = [];

  for (const p of cleanPlatforms) {
    if (isFreeLegalStreaming({ platform: p })) {
      freePlatforms.push(p);
    } else {
      subscriptionPlatforms.push(p);
    }
  }

  const originHost = (input.origin || SITE_ORIGIN)
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const slugPart = String(input.slugOrId || '').trim();
  const shortUrl = slugPart ? `${originHost}/anime/${encodeURIComponent(slugPart)}` : originHost;

  return {
    title,
    yearLabel,
    ratingValue,
    ratingLabel,
    ratingCountLabel,
    languages,
    freePlatforms,
    subscriptionPlatforms,
    shortUrl,
    filename: sanitizeStoryCardFilename(slugPart || title),
    initials: getTitleInitials(title),
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function truncateToWidth(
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
 * Pure word-wrapping helper using a minimal measureText interface for testability.
 */
export function wrapTextLines(
  text: string,
  measureWidth: (s: string) => number,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || maxLines <= 0) return [];

  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (measureWidth(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      if (lines.length === maxLines) {
        const remaining = [word, ...words.slice(i + 1)].join(' ');
        const last = lines[maxLines - 1];
        let truncated = `${last} ${remaining}`.trim();
        while (truncated.length > 1 && measureWidth(truncated + '…') > maxWidth) {
          truncated = truncated.slice(0, -1).trimEnd();
        }
        lines[maxLines - 1] = truncated + '…';
        return lines;
      }
      current = word;
    } else {
      let piece = word;
      while (piece.length > 1 && measureWidth(piece + '…') > maxWidth) {
        piece = piece.slice(0, -1);
      }
      lines.push(piece + '…');
      if (lines.length === maxLines) return lines;
      current = '';
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function drawPosterCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = width / Math.max(1, height);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;

  if (imgRatio > boxRatio) {
    sw = img.naturalHeight * boxRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / boxRatio;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, width, height);
}

/**
 * Loads an external poster image with CORS verification so the canvas never becomes tainted.
 * Resolves to null on timeout, network error, or missing CORS headers.
 */
export async function loadCorsSafePosterImage(
  url?: string | null,
  timeoutMs = 2600
): Promise<HTMLImageElement | null> {
  if (!url || typeof window === 'undefined' || typeof document === 'undefined') return null;
  const trimmed = String(url).trim();
  if (!trimmed || trimmed === '/logo.png' || trimmed.endsWith('/logo.png')) return null;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (img: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img);
    };

    const img = new Image();
    img.crossOrigin = 'anonymous';

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    img.onload = () => {
      try {
        const probe = document.createElement('canvas');
        probe.width = 4;
        probe.height = 4;
        const pCtx = probe.getContext('2d');
        if (!pCtx) {
          finish(null);
          return;
        }
        pCtx.drawImage(img, 0, 0, 4, 4);
        pCtx.getImageData(0, 0, 1, 1);
        finish(img);
      } catch {
        finish(null);
      }
    };

    img.onerror = () => finish(null);
    img.src = trimmed;
  });
}

function drawPillRow(
  ctx: CanvasRenderingContext2D,
  items: string[],
  startY: number,
  options: {
    centerX: number;
    maxRowWidth: number;
    pillHeight: number;
    paddingX: number;
    gapX: number;
    gapY: number;
    maxRows: number;
    bg: string;
    border: string;
    textColor: string;
    font: string;
    prefix?: string;
  }
): number {
  ctx.save();
  ctx.font = options.font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  type PillEntry = { label: string; width: number };
  const rows: PillEntry[][] = [[]];
  let currentRowWidth = 0;
  let overflowCount = 0;

  for (let i = 0; i < items.length; i += 1) {
    const label = options.prefix ? `${options.prefix}${items[i]}` : items[i];
    const width = Math.min(
      options.maxRowWidth,
      Math.ceil(ctx.measureText(label).width) + options.paddingX * 2
    );
    const activeRow = rows[rows.length - 1];
    const addedWidth = activeRow.length === 0 ? width : width + options.gapX;

    if (currentRowWidth + addedWidth <= options.maxRowWidth) {
      activeRow.push({ label, width });
      currentRowWidth += addedWidth;
    } else if (rows.length < options.maxRows) {
      rows.push([{ label, width }]);
      currentRowWidth = width;
    } else {
      overflowCount = items.length - i;
      break;
    }
  }

  if (overflowCount > 0) {
    const lastRow = rows[rows.length - 1];
    const moreLabel = `+${overflowCount}`;
    const moreWidth = Math.ceil(ctx.measureText(moreLabel).width) + options.paddingX * 2;
    while (
      lastRow.length > 0 &&
      lastRow.reduce((sum, p, idx) => sum + p.width + (idx > 0 ? options.gapX : 0), 0) +
        options.gapX +
        moreWidth >
        options.maxRowWidth
    ) {
      lastRow.pop();
    }
    lastRow.push({ label: moreLabel, width: moreWidth });
  }

  let y = startY;
  for (const row of rows) {
    if (row.length === 0) continue;
    const totalW = row.reduce((sum, p, idx) => sum + p.width + (idx > 0 ? options.gapX : 0), 0);
    let x = options.centerX - totalW / 2;

    for (const pill of row) {
      drawRoundedRect(ctx, x, y, pill.width, options.pillHeight, options.pillHeight / 2);
      ctx.fillStyle = options.bg;
      ctx.fill();
      ctx.strokeStyle = options.border;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = options.textColor;
      ctx.fillText(
        truncateToWidth(ctx, pill.label, pill.width - options.paddingX),
        x + pill.width / 2,
        y + options.pillHeight / 2 + 1
      );
      x += pill.width + options.gapX;
    }

    y += options.pillHeight + options.gapY;
  }

  ctx.restore();
  return y;
}

/**
 * Renders a crisp 1080×1920 (9:16) dark-mode AniDub India Story Card onto the provided canvas.
 */
export function renderAnimeStoryCardCanvas(
  canvas: HTMLCanvasElement,
  data: AnimeStoryCardData,
  posterImg: HTMLImageElement | null
): void {
  canvas.width = STORY_CARD_WIDTH;
  canvas.height = STORY_CARD_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D canvas context');
  }

  const W = STORY_CARD_WIDTH;
  const H = STORY_CARD_HEIGHT;
  const CX = W / 2;
  const fontFamily = '"Inter", "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';

  // 1. Deep Eclipse Dark gradient backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#07060D');
  bgGrad.addColorStop(0.45, '#120E24');
  bgGrad.addColorStop(1, '#08070E');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Subtle atmospheric poster wash behind top half (zero contrast loss)
  if (posterImg && posterImg.naturalWidth > 0 && posterImg.naturalHeight > 0) {
    ctx.save();
    ctx.globalAlpha = 0.2;
    drawPosterCover(ctx, posterImg, -40, -40, W + 80, H * 0.68);
    ctx.restore();

    const washGrad = ctx.createLinearGradient(0, 0, 0, H * 0.72);
    washGrad.addColorStop(0, 'rgba(7, 6, 13, 0.72)');
    washGrad.addColorStop(0.5, 'rgba(13, 10, 26, 0.88)');
    washGrad.addColorStop(1, 'rgba(8, 7, 14, 1)');
    ctx.fillStyle = washGrad;
    ctx.fillRect(0, 0, W, H * 0.72);
  }

  // 3. Ambient radial violet + emerald lighting orbs
  const violetGlow = ctx.createRadialGradient(CX, 460, 40, CX, 460, 560);
  violetGlow.addColorStop(0, 'rgba(124, 92, 255, 0.32)');
  violetGlow.addColorStop(1, 'rgba(124, 92, 255, 0)');
  ctx.fillStyle = violetGlow;
  ctx.fillRect(0, 0, W, 1100);

  const emeraldGlow = ctx.createRadialGradient(W * 0.82, H * 0.82, 30, W * 0.82, H * 0.82, 460);
  emeraldGlow.addColorStop(0, 'rgba(16, 185, 129, 0.14)');
  emeraldGlow.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = emeraldGlow;
  ctx.fillRect(0, 1000, W, 920);

  // Subtle inner story border frame
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 44);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 4. Top Brand Bar
  ctx.save();
  drawRoundedRect(ctx, 84, 88, 56, 56, 16);
  const logoGrad = ctx.createLinearGradient(84, 88, 140, 144);
  logoGrad.addColorStop(0, '#7C5CFF');
  logoGrad.addColorStop(1, '#4F46E5');
  ctx.fillStyle = logoGrad;
  ctx.fill();

  // Crisp play glyph inside brand emblem
  ctx.beginPath();
  ctx.moveTo(104, 103);
  ctx.lineTo(104, 129);
  ctx.lineTo(126, 116);
  ctx.closePath();
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  ctx.font = `800 32px ${fontFamily}`;
  ctx.fillStyle = '#F5F3FF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('AniDub India', 156, 117);

  // Right kicker pill
  drawRoundedRect(ctx, W - 306, 92, 222, 48, 24);
  ctx.fillStyle = 'rgba(124, 92, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = `700 20px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.textAlign = 'center';
  ctx.fillText('DUB GUIDE • 9:16', W - 195, 117);
  ctx.restore();

  // 5. Centered Framed 2:3 Poster Card
  const posterW = 500;
  const posterH = 750;
  const posterX = Math.round(CX - posterW / 2);
  const posterY = 186;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 64;
  ctx.shadowOffsetY = 28;
  drawRoundedRect(ctx, posterX, posterY, posterW, posterH, 32);
  ctx.fillStyle = '#141122';
  ctx.fill();
  ctx.restore();

  ctx.save();
  drawRoundedRect(ctx, posterX, posterY, posterW, posterH, 32);
  ctx.clip();
  if (posterImg && posterImg.naturalWidth > 0 && posterImg.naturalHeight > 0) {
    drawPosterCover(ctx, posterImg, posterX, posterY, posterW, posterH);
  } else {
    // Graceful stylized fallback if external poster lacks CORS headers
    const fallbackGrad = ctx.createLinearGradient(
      posterX,
      posterY,
      posterX + posterW,
      posterY + posterH
    );
    fallbackGrad.addColorStop(0, '#1E1B4B');
    fallbackGrad.addColorStop(0.55, '#312E81');
    fallbackGrad.addColorStop(1, '#0F172A');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(posterX, posterY, posterW, posterH);

    ctx.font = `800 132px ${fontFamily}`;
    ctx.fillStyle = 'rgba(224, 231, 255, 0.9)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.initials, CX, posterY + posterH / 2 - 20);

    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillStyle = 'rgba(196, 181, 253, 0.85)';
    ctx.fillText('OFFICIAL INDIAN DUB', CX, posterY + posterH / 2 + 86);
  }
  ctx.restore();

  drawRoundedRect(ctx, posterX, posterY, posterW, posterH, 32);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Optional Rating Pill overlapping bottom-right of poster
  if (data.ratingLabel) {
    const pillW = data.ratingCountLabel ? 236 : 190;
    const pillH = 68;
    const pillX = posterX + posterW - pillW + 26;
    const pillY = posterY + posterH - 44;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 34);
    ctx.fillStyle = '#181409';
    ctx.fill();
    ctx.restore();

    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 34);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = `800 30px ${fontFamily}`;
    ctx.fillStyle = '#FBBF24';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`★ ${data.ratingLabel}`, pillX + pillW / 2, pillY + pillH / 2 + 1);
  }

  // 6. Anime Title + Release Year
  let cursorY = posterY + posterH + 76;
  const maxTitleW = W - 168;
  const titleFontSize = data.title.length > 34 ? 46 : data.title.length > 22 ? 54 : 62;
  ctx.font = `800 ${titleFontSize}px ${fontFamily}`;
  const titleLines = wrapTextLines(
    data.title,
    (s) => ctx.measureText(s).width,
    maxTitleW,
    2
  );

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#FFFFFF';
  for (const line of titleLines) {
    ctx.fillText(line, CX, cursorY);
    cursorY += Math.round(titleFontSize * 1.16);
  }

  if (data.yearLabel || data.ratingCountLabel) {
    const metaParts = [
      ...(data.yearLabel ? [data.yearLabel] : []),
      ...(data.ratingCountLabel ? [data.ratingCountLabel] : []),
    ];
    cursorY += 8;
    ctx.font = `600 26px ${fontFamily}`;
    ctx.fillStyle = '#A1A1AA';
    ctx.fillText(metaParts.join('  •  '), CX, cursorY);
    cursorY += 46;
  } else {
    cursorY += 20;
  }

  // 7. Indian Dub Languages Section
  cursorY += 22;
  ctx.font = `700 20px ${fontFamily}`;
  ctx.fillStyle = '#A78BFA';
  ctx.textAlign = 'center';
  ctx.fillText('INDIAN DUB LANGUAGES', CX, cursorY);
  cursorY += 36;

  cursorY = drawPillRow(ctx, data.languages, cursorY, {
    centerX: CX,
    maxRowWidth: W - 160,
    pillHeight: 54,
    paddingX: 26,
    gapX: 16,
    gapY: 16,
    maxRows: 2,
    bg: 'rgba(124, 92, 255, 0.22)',
    border: 'rgba(167, 139, 250, 0.5)',
    textColor: '#F5F3FF',
    font: `700 26px ${fontFamily}`,
  });

  // 8. Official OTTs in India Section
  cursorY += 28;
  ctx.font = `700 20px ${fontFamily}`;
  ctx.fillStyle = '#34D399';
  ctx.textAlign = 'center';
  ctx.fillText('WHERE TO WATCH (OFFICIAL INDIA OTTs)', CX, cursorY);
  cursorY += 36;

  const hasFree = data.freePlatforms.length > 0;
  const hasPaid = data.subscriptionPlatforms.length > 0;

  if (hasFree) {
    cursorY = drawPillRow(ctx, data.freePlatforms, cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 52,
      paddingX: 24,
      gapX: 14,
      gapY: 14,
      maxRows: 1,
      bg: 'rgba(16, 185, 129, 0.2)',
      border: 'rgba(52, 211, 153, 0.55)',
      textColor: '#D1FAE5',
      font: `700 24px ${fontFamily}`,
      prefix: 'FREE • ',
    });
  }

  if (hasPaid) {
    cursorY = drawPillRow(ctx, data.subscriptionPlatforms, cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 52,
      paddingX: 24,
      gapX: 14,
      gapY: 14,
      maxRows: 2,
      bg: 'rgba(255, 255, 255, 0.08)',
      border: 'rgba(255, 255, 255, 0.18)',
      textColor: '#F4F4F5',
      font: `600 24px ${fontFamily}`,
    });
  }

  if (!hasFree && !hasPaid) {
    drawPillRow(ctx, ['Official India Guide'], cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 52,
      paddingX: 26,
      gapX: 14,
      gapY: 14,
      maxRows: 1,
      bg: 'rgba(255, 255, 255, 0.08)',
      border: 'rgba(255, 255, 255, 0.16)',
      textColor: '#E4E4E7',
      font: `600 24px ${fontFamily}`,
    });
  }

  // 9. Bottom Branding Footer
  const footerLineY = H - 188;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, footerLineY);
  ctx.lineTo(W - 96, footerLineY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `700 26px ${fontFamily}`;
  ctx.fillStyle = '#E4E4E7';
  ctx.fillText('Discover official Indian anime dubs', CX, footerLineY + 28);

  drawRoundedRect(ctx, CX - 340, footerLineY + 76, 680, 62, 31);
  ctx.fillStyle = 'rgba(124, 92, 255, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.42)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `600 24px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, data.shortUrl, 620), CX, footerLineY + 108);
}

/**
 * Generates and downloads a 9:16 dark-mode Story Card PNG using an offscreen HTML5 <canvas>.
 */
export async function downloadAnimeStoryCardPng(
  input: AnimeStoryCardInput
): Promise<StoryCardExportResult> {
  if (typeof document === 'undefined') {
    throw new Error('Story card generation requires a browser environment');
  }

  const data = buildStoryCardData(input);
  const posterImg = await loadCorsSafePosterImage(input.posterUrl);
  const canvas = document.createElement('canvas');
  renderAnimeStoryCardCanvas(canvas, data, posterImg);

  const blob: Blob | null = await new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png');
    } catch {
      resolve(null);
    }
  });

  const link = document.createElement('a');
  link.download = data.filename;

  if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  } else {
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return {
    success: true,
    filename: data.filename,
    usedPosterFallback: !posterImg,
    width: STORY_CARD_WIDTH,
    height: STORY_CARD_HEIGHT,
  };
}
