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
export const STORY_CARD_JPEG_MIME = 'image/jpeg';
export const STORY_CARD_JPEG_QUALITY = 0.86;
export const STORY_CARD_JPEG_FALLBACK_QUALITY = 0.78;
export const STORY_CARD_MAX_BYTES = 450 * 1024;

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
  mimeType?: 'image/jpeg' | 'image/png';
  sizeBytes?: number;
  shareMode?: 'native-share' | 'download';
  cancelled?: boolean;
}

export function toJpegFilename(filename: string): string {
  const clean = String(filename || 'anidub-story.jpg').trim();
  if (/\.jpe?g$/i.test(clean)) return clean;
  if (/\.[a-z0-9]+$/i.test(clean)) {
    return clean.replace(/\.[a-z0-9]+$/i, '.jpg');
  }
  return `${clean}.jpg`;
}

export function canNavigatorShareFiles(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  if (typeof navigator.canShare === 'function') {
    try {
      return Boolean(navigator.canShare({ files: [file] }));
    } catch {
      return false;
    }
  }
  return false;
}

async function encodeCanvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality = STORY_CARD_JPEG_QUALITY
): Promise<Blob | null> {
  return await new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), STORY_CARD_JPEG_MIME, quality);
    } catch {
      resolve(null);
    }
  });
}

function triggerBrowserDownload(
  blob: Blob | null,
  canvas: HTMLCanvasElement,
  filename: string
): void {
  const link = document.createElement('a');
  link.download = filename;

  if (blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  } else {
    link.href = canvas.toDataURL(STORY_CARD_JPEG_MIME, STORY_CARD_JPEG_QUALITY);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

/**
 * Exports a 9:16 HTML5 <canvas> as a crisp JPEG (quality 0.86, stepping down once to 0.78
 * if larger than 450 KB) and invokes 1-tap navigator.share({ files }) on supported mobile
 * browsers with automatic download fallback.
 */
export async function exportCanvasAsJpegAndShare(
  canvas: HTMLCanvasElement,
  options: {
    filename: string;
    title: string;
    text: string;
    usedPosterFallback?: boolean;
  }
): Promise<StoryCardExportResult> {
  const jpegFilename = toJpegFilename(options.filename);
  let blob = await encodeCanvasToJpegBlob(canvas, STORY_CARD_JPEG_QUALITY);

  if (blob && blob.size > STORY_CARD_MAX_BYTES) {
    const compactBlob = await encodeCanvasToJpegBlob(canvas, STORY_CARD_JPEG_FALLBACK_QUALITY);
    if (compactBlob && compactBlob.size < blob.size) {
      blob = compactBlob;
    }
  }

  let shareMode: 'native-share' | 'download' = 'download';
  let cancelled = false;
  let sharedSuccessfully = false;

  if (blob && typeof File !== 'undefined') {
    const file = new File([blob], jpegFilename, {
      type: STORY_CARD_JPEG_MIME,
      lastModified: Date.now(),
    });
    if (canNavigatorShareFiles(file)) {
      try {
        await navigator.share({
          files: [file],
          title: options.title,
          text: options.text,
        });
        shareMode = 'native-share';
        sharedSuccessfully = true;
      } catch (err: any) {
        if (err && err.name === 'AbortError') {
          shareMode = 'native-share';
          cancelled = true;
        }
      }
    }
  }

  if (!sharedSuccessfully && !cancelled) {
    triggerBrowserDownload(blob, canvas, jpegFilename);
    shareMode = 'download';
  }

  return {
    success: !cancelled,
    filename: jpegFilename,
    usedPosterFallback: Boolean(options.usedPosterFallback),
    width: STORY_CARD_WIDTH,
    height: STORY_CARD_HEIGHT,
    mimeType: STORY_CARD_JPEG_MIME,
    sizeBytes: blob?.size,
    shareMode,
    cancelled,
  };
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

  const shareText = `${data.title} — Indian Dub (${data.languages.slice(0, 4).join(', ')}) on AniDub India: https://${data.shortUrl}`;
  return exportCanvasAsJpegAndShare(canvas, {
    filename: data.filename,
    title: `${data.title} — AniDub India`,
    text: shareText,
    usedPosterFallback: !posterImg,
  });
}

export interface OttCoverageStoryCardInput {
  language: string;
  selectedPlatforms: string[];
  coveredCount: number;
  totalCount: number;
  percentage: number;
  bestValueLine?: string | null;
  origin?: string;
}

export interface OttCoverageStoryCardData {
  languageLabel: string;
  percentage: number;
  coveredCount: number;
  totalCount: number;
  freePlatforms: string[];
  subscriptionPlatforms: string[];
  bestValueLine: string | null;
  shortUrl: string;
  filename: string;
}

/**
 * Normalizes personalized OTT coverage stats into a deterministic payload
 * for the 1080×1920 (9:16) dark-mode Story Card canvas.
 */
export function buildCoverageStoryCardData(
  input: OttCoverageStoryCardInput
): OttCoverageStoryCardData {
  const cleanLang = String(input.language || 'All Indian').trim();
  const languageLabel =
    !cleanLang || cleanLang.toLowerCase() === 'all' ? 'All Indian' : cleanLang;
  const pct = Math.max(0, Math.min(100, Math.round(Number(input.percentage) || 0)));
  const totalCount = Math.max(0, Math.floor(Number(input.totalCount) || 0));
  const coveredCount = Math.max(
    0,
    totalCount > 0 ? Math.min(totalCount, Math.floor(Number(input.coveredCount) || 0)) : Math.floor(Number(input.coveredCount) || 0)
  );

  const cleanPlatforms = uniqueCleanList(input.selectedPlatforms);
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
  const slugLang = languageLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return {
    languageLabel,
    percentage: pct,
    coveredCount,
    totalCount,
    freePlatforms,
    subscriptionPlatforms,
    bestValueLine: input.bestValueLine ? String(input.bestValueLine).trim() || null : null,
    shortUrl: `${originHost}/`,
    filename: `anidub-ott-coverage-${slugLang || 'india'}-${pct}pct.png`,
  };
}

/**
 * Renders a crisp 1080×1920 (9:16) dark-mode "My OTT Coverage" Story Card PNG
 * for WhatsApp Status, Instagram Stories, and Telegram.
 */
export function renderCoverageStoryCardCanvas(
  canvas: HTMLCanvasElement,
  data: OttCoverageStoryCardData
): void {
  const W = STORY_CARD_WIDTH;
  const H = STORY_CARD_HEIGHT;
  const CX = W / 2;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const fontFamily =
    '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  // 1. Background (Eclipse Dark + Subtle Radial Accent Glow)
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#090910');
  bg.addColorStop(0.45, '#120F24');
  bg.addColorStop(1, '#070A12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(CX, 560, 60, CX, 560, 560);
  glow.addColorStop(0, 'rgba(139, 92, 246, 0.32)');
  glow.addColorStop(0.55, 'rgba(16, 185, 129, 0.14)');
  glow.addColorStop(1, 'rgba(9, 9, 16, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle decorative card frame
  drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 48);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Top Brand Pill
  drawRoundedRect(ctx, CX - 190, 128, 380, 58, 29);
  ctx.fillStyle = 'rgba(139, 92, 246, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 22px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.fillText('ANIDUB INDIA • OTT SCORECARD', CX, 158);

  // 3. Headline
  ctx.textBaseline = 'top';
  ctx.font = `800 54px ${fontFamily}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText('My Indian Anime', CX, 232);
  ctx.fillText('Dub Coverage', CX, 298);

  ctx.font = `600 30px ${fontFamily}`;
  ctx.fillStyle = '#A1A1AA';
  ctx.fillText(`${data.languageLabel} Dubbed Catalog`, CX, 382);

  // 4. Radial Progress Ring with Large Percentage
  const ringY = 660;
  const ringR = 195;
  ctx.beginPath();
  ctx.arc(CX, ringY, ringR, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 34;
  ctx.stroke();

  const sweep = (Math.max(0, Math.min(100, data.percentage)) / 100) * Math.PI * 2;
  if (sweep > 0) {
    const ringGrad = ctx.createLinearGradient(CX - ringR, ringY - ringR, CX + ringR, ringY + ringR);
    ringGrad.addColorStop(0, '#8B5CF6');
    ringGrad.addColorStop(1, '#10B981');
    ctx.beginPath();
    ctx.arc(CX, ringY, ringR, -Math.PI / 2, -Math.PI / 2 + sweep);
    ctx.strokeStyle = ringGrad;
    ctx.lineWidth = 34;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 118px ${fontFamily}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(`${data.percentage}%`, CX, ringY - 12);

  ctx.font = `700 28px ${fontFamily}`;
  ctx.fillStyle = '#34D399';
  ctx.fillText(`${data.coveredCount} of ${data.totalCount} titles`, CX, ringY + 72);

  // 5. Horizontal Coverage Bar
  const barX = 128;
  const barY = 918;
  const barW = W - 256;
  const barH = 22;
  drawRoundedRect(ctx, barX, barY, barW, barH, 11);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();

  const fillW = Math.max(data.percentage > 0 ? 22 : 0, Math.round((barW * data.percentage) / 100));
  if (fillW > 0) {
    const barGrad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
    barGrad.addColorStop(0, '#8B5CF6');
    barGrad.addColorStop(1, '#10B981');
    drawRoundedRect(ctx, barX, barY, fillW, barH, 11);
    ctx.fillStyle = barGrad;
    ctx.fill();
  }

  // 6. Selected OTT Platforms Grouped
  let cursorY = 996;
  const totalSelected = data.subscriptionPlatforms.length + data.freePlatforms.length;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `800 22px ${fontFamily}`;
  ctx.fillStyle = '#A1A1AA';
  ctx.fillText(
    `MY SELECTED PLATFORMS (${totalSelected})`,
    CX,
    cursorY
  );
  cursorY += 48;

  if (data.subscriptionPlatforms.length > 0) {
    cursorY = drawPillRow(ctx, data.subscriptionPlatforms, cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 54,
      paddingX: 26,
      gapX: 14,
      gapY: 14,
      maxRows: 2,
      bg: 'rgba(139, 92, 246, 0.2)',
      border: 'rgba(167, 139, 250, 0.45)',
      textColor: '#F5F3FF',
      font: `700 24px ${fontFamily}`,
    });
    cursorY += 8;
  }

  if (data.freePlatforms.length > 0) {
    cursorY = drawPillRow(ctx, data.freePlatforms, cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 54,
      paddingX: 26,
      gapX: 14,
      gapY: 14,
      maxRows: 2,
      bg: 'rgba(16, 185, 129, 0.18)',
      border: 'rgba(52, 211, 153, 0.5)',
      textColor: '#A7F3D0',
      font: `700 24px ${fontFamily}`,
      prefix: 'FREE • ',
    });
  }

  if (totalSelected === 0) {
    cursorY = drawPillRow(ctx, ['No OTTs selected yet'], cursorY, {
      centerX: CX,
      maxRowWidth: W - 160,
      pillHeight: 52,
      paddingX: 26,
      gapX: 14,
      gapY: 14,
      maxRows: 1,
      bg: 'rgba(255, 255, 255, 0.08)',
      border: 'rgba(255, 255, 255, 0.18)',
      textColor: '#E4E4E7',
      font: `600 24px ${fontFamily}`,
    });
  }

  // 7. Best Value Optimizer Callout
  if (data.bestValueLine) {
    const boxY = Math.max(cursorY + 34, 1360);
    const boxX = 104;
    const boxW = W - 208;
    const boxH = 176;
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 26);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `800 20px ${fontFamily}`;
    ctx.fillStyle = '#34D399';
    ctx.fillText(`BEST VALUE FOR ${data.languageLabel.toUpperCase()}`, CX, boxY + 26);

    ctx.font = `600 25px ${fontFamily}`;
    ctx.fillStyle = '#F4F4F5';
    const lines = wrapTextLines(
      data.bestValueLine,
      (s) => ctx.measureText(s).width,
      boxW - 64,
      3
    );
    lines.forEach((line, idx) => {
      ctx.fillText(line, CX, boxY + 64 + idx * 34);
    });
  }

  // 8. Bottom Branding Footer
  const footerLineY = H - 196;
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
  ctx.fillText('Check your Indian anime dub coverage', CX, footerLineY + 28);

  drawRoundedRect(ctx, CX - 300, footerLineY + 76, 600, 62, 31);
  ctx.fillStyle = 'rgba(124, 92, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `700 26px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, `${data.shortUrl} • AniDub India`, 540), CX, footerLineY + 108);
}

/**
 * Generates and downloads a 9:16 "My OTT Coverage" Story Card PNG using an offscreen HTML5 <canvas>.
 */
export async function downloadCoverageStoryCardPng(
  input: OttCoverageStoryCardInput
): Promise<StoryCardExportResult> {
  if (typeof document === 'undefined') {
    throw new Error('Coverage story card generation requires a browser environment');
  }

  const data = buildCoverageStoryCardData(input);
  const canvas = document.createElement('canvas');
  renderCoverageStoryCardCanvas(canvas, data);

  return exportCanvasAsJpegAndShare(canvas, {
    filename: data.filename,
    title: `My ${data.languageLabel} Anime Dub Coverage — ${data.percentage}%`,
    text: `My Indian OTT setup covers ${data.percentage}% (${data.coveredCount}/${data.totalCount}) of ${data.languageLabel} dubbed anime on AniDub India! https://${data.shortUrl}`,
  });
}

export interface WeeklyScheduleCardItem {
  title: string;
  dayLabel?: string;
  timeIst?: string | null;
  languages: string[];
  platform?: string | null;
  episodeLabel?: string | null;
}

export interface WeeklyScheduleCardInput {
  scopeLabel: string;
  languageFilter?: string;
  items: WeeklyScheduleCardItem[];
  origin?: string;
}

export interface WeeklyScheduleCardData {
  scopeLabel: string;
  languageLabel: string;
  totalCount: number;
  visibleItems: Array<{
    title: string;
    dayTimeLabel: string;
    langCodes: string;
    platform: string;
    episodeLabel: string | null;
  }>;
  overflowCount: number;
  shortUrl: string;
  filename: string;
}

const SCHEDULE_LANG_SHORT: Readonly<Record<string, string>> = {
  hindi: 'HI',
  tamil: 'TA',
  telugu: 'TE',
  malayalam: 'ML',
  kannada: 'KN',
  bengali: 'BN',
  marathi: 'MR',
  gujarati: 'GU',
  punjabi: 'PA',
};

const MAX_WEEKLY_CARD_ROWS = 10;

/**
 * Normalizes scheduled anime drops into a deterministic payload for the 9:16 vertical PNG card.
 */
export function buildWeeklyScheduleCardData(
  input: WeeklyScheduleCardInput
): WeeklyScheduleCardData {
  const scopeLabel = String(input.scopeLabel || 'Weekly Schedule').trim() || 'Weekly Schedule';
  const rawLang = String(input.languageFilter || 'All').trim();
  const languageLabel = !rawLang || rawLang.toLowerCase() === 'all' ? 'All Languages' : rawLang;

  const cleanItems = (Array.isArray(input.items) ? input.items : [])
    .filter((item) => item && String(item.title || '').trim())
    .map((item) => {
      const codes = uniqueCleanList(item.languages)
        .map((l) => SCHEDULE_LANG_SHORT[l.toLowerCase()] || l.slice(0, 2).toUpperCase())
        .slice(0, 4);
      const timePart = item.timeIst ? String(item.timeIst).trim() : 'TBA IST';
      const dayPart = item.dayLabel ? String(item.dayLabel).trim().slice(0, 3).toUpperCase() : '';
      return {
        title: String(item.title || '').trim(),
        dayTimeLabel: dayPart ? `${dayPart} • ${timePart}` : timePart,
        langCodes: codes.length > 0 ? codes.join(' · ') : 'DUB',
        platform: String(item.platform || 'Official OTT').trim() || 'Official OTT',
        episodeLabel: item.episodeLabel ? String(item.episodeLabel).trim() : null,
      };
    });

  const visibleItems = cleanItems.slice(0, MAX_WEEKLY_CARD_ROWS);
  const overflowCount = Math.max(0, cleanItems.length - visibleItems.length);

  const originHost = (input.origin || SITE_ORIGIN)
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const slugScope = scopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const slugLang = rawLang.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'all';

  return {
    scopeLabel,
    languageLabel,
    totalCount: cleanItems.length,
    visibleItems,
    overflowCount,
    shortUrl: `${originHost}/schedule`,
    filename: `anidub-schedule-${slugScope || 'weekly'}-${slugLang}.png`,
  };
}

/**
 * Renders a crisp 1080×1920 (9:16) dark-mode Weekly Dub Drop Graphic onto the provided canvas.
 */
export function renderWeeklyScheduleCardCanvas(
  canvas: HTMLCanvasElement,
  data: WeeklyScheduleCardData
): void {
  const W = STORY_CARD_WIDTH;
  const H = STORY_CARD_HEIGHT;
  const CX = W / 2;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const fontFamily =
    '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  // 1. Background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#090910');
  bg.addColorStop(0.5, '#120F24');
  bg.addColorStop(1, '#070A12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(CX, 280, 40, CX, 280, 560);
  glow.addColorStop(0, 'rgba(139, 92, 246, 0.32)');
  glow.addColorStop(0.6, 'rgba(16, 185, 129, 0.12)');
  glow.addColorStop(1, 'rgba(9, 9, 16, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 44);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Top Brand Pill
  drawRoundedRect(ctx, CX - 205, 96, 410, 52, 26);
  ctx.fillStyle = 'rgba(139, 92, 246, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 21px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.fillText('ANIDUB INDIA • DUB SCHEDULE', CX, 123);

  // 3. Header Title + Filter Pill
  ctx.textBaseline = 'top';
  ctx.font = `900 50px ${fontFamily}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(truncateToWidth(ctx, data.scopeLabel, W - 140), CX, 174);

  ctx.font = `700 26px ${fontFamily}`;
  ctx.fillStyle = '#34D399';
  ctx.fillText(
    `${data.languageLabel} • ${data.totalCount} ${data.totalCount === 1 ? 'Drop' : 'Drops'} (IST)`,
    CX,
    244
  );

  // 4. Structured Drop Rows
  const rowX = 84;
  const rowW = W - 168;
  const startY = 312;
  const rowH = 122;
  const rowGap = 16;

  if (data.visibleItems.length === 0) {
    drawRoundedRect(ctx, rowX, startY + 120, rowW, 180, 24);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 28px ${fontFamily}`;
    ctx.fillStyle = '#E4E4E7';
    ctx.fillText('No confirmed drops for this filter yet', CX, startY + 210);
  } else {
    data.visibleItems.forEach((item, idx) => {
      const y = startY + idx * (rowH + rowGap);
      drawRoundedRect(ctx, rowX, y, rowW, rowH, 20);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Left accent stripe
      drawRoundedRect(ctx, rowX, y + 16, 7, rowH - 32, 4);
      ctx.fillStyle = idx % 2 === 0 ? '#8B5CF6' : '#10B981';
      ctx.fill();

      // Anime Title
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = `800 27px ${fontFamily}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(truncateToWidth(ctx, item.title, rowW - 260), rowX + 28, y + 22);

      // Meta line: Lang codes • Platform • Episode
      const metaParts = [item.langCodes, item.platform];
      if (item.episodeLabel) metaParts.push(item.episodeLabel);
      ctx.font = `600 21px ${fontFamily}`;
      ctx.fillStyle = '#A1A1AA';
      ctx.fillText(truncateToWidth(ctx, metaParts.join('  •  '), rowW - 260), rowX + 28, y + 66);

      // Right time pill
      const pillW = 204;
      const pillH = 44;
      const pillX = rowX + rowW - pillW - 20;
      const pillY = y + (rowH - pillH) / 2;
      drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 12);
      ctx.fillStyle = 'rgba(139, 92, 246, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.42)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 18px ${fontFamily}`;
      ctx.fillStyle = '#DDD6FE';
      ctx.fillText(truncateToWidth(ctx, item.dayTimeLabel, pillW - 18), pillX + pillW / 2, pillY + pillH / 2 + 1);
    });
  }

  if (data.overflowCount > 0) {
    const ovY = startY + data.visibleItems.length * (rowH + rowGap) + 6;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `700 22px ${fontFamily}`;
    ctx.fillStyle = '#A1A1AA';
    ctx.fillText(
      `+ ${data.overflowCount} more scheduled drops on anidub.in`,
      CX,
      Math.min(ovY, H - 230)
    );
  }

  // 5. Bottom Branding Footer
  const footerLineY = H - 178;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(96, footerLineY);
  ctx.lineTo(W - 96, footerLineY);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = `700 24px ${fontFamily}`;
  ctx.fillStyle = '#E4E4E7';
  ctx.fillText('Live IST countdowns & official Indian OTT links', CX, footerLineY + 26);

  drawRoundedRect(ctx, CX - 260, footerLineY + 72, 520, 58, 29);
  ctx.fillStyle = 'rgba(124, 92, 255, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `700 24px ${fontFamily}`;
  ctx.fillStyle = '#DDD6FE';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateToWidth(ctx, data.shortUrl, 470), CX, footerLineY + 102);
}

/**
 * Generates and downloads a 9:16 Weekly Dub Drop Graphic PNG via offscreen HTML5 <canvas>.
 */
export async function downloadWeeklyScheduleCardPng(
  input: WeeklyScheduleCardInput
): Promise<StoryCardExportResult> {
  if (typeof document === 'undefined') {
    throw new Error('Weekly schedule card generation requires a browser environment');
  }

  const data = buildWeeklyScheduleCardData(input);
  const canvas = document.createElement('canvas');
  renderWeeklyScheduleCardCanvas(canvas, data);

  return exportCanvasAsJpegAndShare(canvas, {
    filename: data.filename,
    title: `${data.scopeLabel} — AniDub India Schedule`,
    text: `Check out this week's Indian anime dub drops (${data.scopeLabel}) on AniDub India: https://${data.shortUrl}`,
  });
}
