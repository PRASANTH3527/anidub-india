/**
 * Client-side AniList public GraphQL search + mobile gallery image compression
 * helpers for the private Personal Anime Tracker modal.
 *
 * Runs 100% in the browser — zero Cloudflare D1 reads or writes during search.
 */

import type { PersonalMediaType } from './personalAnimeTracker';
import { uploadToImgBB } from './imgbb';

export const ANILIST_GRAPHQL_ENDPOINT = 'https://graphql.anilist.co';

export const ANILIST_POSTER_SEARCH_QUERY = `query ($search: String) {
  Page(perPage: 6) {
    media(search: $search, type: ANIME) {
      id
      title {
        english
        romaji
      }
      format
      episodes
      coverImage {
        large
        medium
      }
    }
  }
}`;

export interface AniListRawMedia {
  id?: number | null;
  title?: {
    english?: string | null;
    romaji?: string | null;
  } | null;
  format?: string | null;
  episodes?: number | null;
  coverImage?: {
    large?: string | null;
    medium?: string | null;
  } | null;
}

export interface AniListSearchSuggestion {
  anilistId: number;
  title: string;
  secondaryTitle: string | null;
  format: string;
  mediaType: PersonalMediaType;
  episodes: number | null;
  posterLarge: string;
  posterMedium: string;
}

export const POSTER_MAX_WIDTH = 240;
export const POSTER_MAX_HEIGHT = 360;
export const POSTER_DEFAULT_QUALITY = 0.72;
export const POSTER_TARGET_MAX_BYTES = 45 * 1024; // ~45 KB binary ceiling

/**
 * Maps an AniList media format enum to the Personal Tracker's media type.
 * - TV / TV_SHORT -> TV Series
 * - MOVIE -> Movie
 * - OVA -> OVA
 * - SPECIAL / ONA -> Special
 */
export function mapAniListFormatToPersonalMediaType(format?: string | null): PersonalMediaType {
  const normalized = typeof format === 'string' ? format.trim().toUpperCase() : '';
  if (normalized === 'MOVIE') return 'Movie';
  if (normalized === 'OVA') return 'OVA';
  if (normalized === 'SPECIAL' || normalized === 'ONA') return 'Special';
  return 'TV Series';
}

/**
 * Maps a raw AniList media entry into a clean suggestion for the tracker modal.
 * Prefers English title, falling back to Romaji.
 */
export function mapAniListMediaToSuggestion(raw: AniListRawMedia | null | undefined): AniListSearchSuggestion | null {
  if (!raw || typeof raw !== 'object') return null;

  const english = typeof raw.title?.english === 'string' ? raw.title.english.trim() : '';
  const romaji = typeof raw.title?.romaji === 'string' ? raw.title.romaji.trim() : '';
  const preferredTitle = english || romaji;
  if (!preferredTitle) return null;

  const secondaryTitle = english && romaji && english.toLowerCase() !== romaji.toLowerCase() ? romaji : null;
  const posterLarge =
    (typeof raw.coverImage?.large === 'string' ? raw.coverImage.large.trim() : '') ||
    (typeof raw.coverImage?.medium === 'string' ? raw.coverImage.medium.trim() : '');
  const posterMedium =
    (typeof raw.coverImage?.medium === 'string' ? raw.coverImage.medium.trim() : '') || posterLarge;

  const rawFormat = typeof raw.format === 'string' ? raw.format.trim().toUpperCase() : 'TV';
  const mediaType = mapAniListFormatToPersonalMediaType(rawFormat);

  const rawEpisodes = Number(raw.episodes);
  const episodes =
    Number.isFinite(rawEpisodes) && rawEpisodes >= 1 ? Math.min(5000, Math.floor(rawEpisodes)) : null;

  const anilistId =
    Number.isFinite(Number(raw.id)) && Number(raw.id) > 0 ? Math.floor(Number(raw.id)) : 0;

  return {
    anilistId,
    title: preferredTitle,
    secondaryTitle,
    format: rawFormat || 'TV',
    mediaType,
    episodes,
    posterLarge,
    posterMedium,
  };
}

/**
 * Parses a GraphQL response body from AniList into clean suggestion objects.
 */
export function parseAniListSearchResponse(json: unknown): AniListSearchSuggestion[] {
  if (!json || typeof json !== 'object') return [];
  const data = (json as { data?: { Page?: { media?: unknown } } }).data;
  const mediaList = data?.Page?.media;
  if (!Array.isArray(mediaList)) return [];

  const results: AniListSearchSuggestion[] = [];
  const seen = new Set<string>();
  for (const item of mediaList) {
    const mapped = mapAniListMediaToSuggestion(item as AniListRawMedia);
    if (!mapped) continue;
    const dedupeKey = mapped.anilistId > 0 ? String(mapped.anilistId) : mapped.title.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push(mapped);
  }
  return results;
}

/**
 * Queries AniList's free public GraphQL API directly from the browser.
 * Never touches Cloudflare D1. Throws a user-friendly error on rate-limit or network failure.
 */
export async function searchAniListAnime(
  query: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<AniListSearchSuggestion[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const fetchFn = options?.fetchImpl ?? fetch;
  const res = await fetchFn(ANILIST_GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query: ANILIST_POSTER_SEARCH_QUERY,
      variables: { search: trimmed },
    }),
    signal: options?.signal,
  });

  if (res.status === 429) {
    throw new Error('AniList is rate-limiting right now. Wait a moment or upload a poster from your gallery.');
  }
  if (!res.ok) {
    throw new Error('Could not reach AniList right now. You can still type details manually or upload a poster.');
  }

  const json = await res.json().catch(() => null);
  return parseAniListSearchResponse(json);
}

/**
 * Computes scaled dimensions that fit inside maxWidth × maxHeight without upscaling,
 * preserving the original aspect ratio.
 */
export function calculateContainedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth: number = POSTER_MAX_WIDTH,
  maxHeight: number = POSTER_MAX_HEIGHT
): { width: number; height: number } {
  const safeW = Math.max(1, Math.floor(Number(srcWidth) || 1));
  const safeH = Math.max(1, Math.floor(Number(srcHeight) || 1));
  const scale = Math.min(1, maxWidth / safeW, maxHeight / safeH);
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Estimates the decoded binary byte size of a base64 data URL.
 */
export function estimateDataUrlByteSize(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Loads an image File/Blob into an HTMLImageElement using an object URL (with FileReader fallback).
 */
function loadImageElementFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let objectUrl: string | null = null;

    const cleanup = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('Unable to read the selected image file.'));
    };

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      objectUrl = URL.createObjectURL(file);
      img.src = objectUrl;
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        img.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('Unable to read the selected image file.'));
      reader.readAsDataURL(file);
    }
  });
}

function encodeCanvasPoster(
  canvas: HTMLCanvasElement,
  quality: number
): { dataUrl: string; mimeType: 'image/webp' | 'image/jpeg' } {
  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp;base64,')) {
    return { dataUrl: webp, mimeType: 'image/webp' };
  }
  const jpeg = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl: jpeg, mimeType: 'image/jpeg' };
}

export interface CompressedPosterResult {
  dataUrl: string;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  byteSize: number;
}

/**
 * Client-side resizes and compresses a gallery image using `<canvas>`:
 * - Max 240×360 preserving aspect ratio
 * - WebP with automatic JPEG fallback, starting at quality 0.72
 * - Keeps the resulting data URL compact under ~45 KB for safe D1 / localStorage storage
 */
export async function compressPosterImageFile(
  file: File,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    maxBytes?: number;
  }
): Promise<CompressedPosterResult> {
  if (!file || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }

  const maxWidth = options?.maxWidth ?? POSTER_MAX_WIDTH;
  const maxHeight = options?.maxHeight ?? POSTER_MAX_HEIGHT;
  const initialQuality = options?.quality ?? POSTER_DEFAULT_QUALITY;
  const maxBytes = options?.maxBytes ?? POSTER_TARGET_MAX_BYTES;

  const img = await loadImageElementFromFile(file);
  const srcWidth = img.naturalWidth || img.width || maxWidth;
  const srcHeight = img.naturalHeight || img.height || maxHeight;

  let dims = calculateContainedDimensions(srcWidth, srcHeight, maxWidth, maxHeight);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image compression is not supported in this browser.');
  }

  const drawAt = (w: number, h: number) => {
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
  };

  drawAt(dims.width, dims.height);

  const qualities = [initialQuality, 0.62, 0.52, 0.42];
  let best = encodeCanvasPoster(canvas, qualities[0]);
  let byteSize = estimateDataUrlByteSize(best.dataUrl);

  for (let i = 1; i < qualities.length && byteSize > maxBytes; i++) {
    best = encodeCanvasPoster(canvas, qualities[i]);
    byteSize = estimateDataUrlByteSize(best.dataUrl);
  }

  // Final safety downscale if image is still above target ceiling (e.g., high-entropy noise)
  if (byteSize > maxBytes) {
    dims = calculateContainedDimensions(dims.width, dims.height, 180, 270);
    drawAt(dims.width, dims.height);
    best = encodeCanvasPoster(canvas, 0.5);
    byteSize = estimateDataUrlByteSize(best.dataUrl);
  }

  return {
    dataUrl: best.dataUrl,
    mimeType: best.mimeType,
    width: dims.width,
    height: dims.height,
    byteSize,
  };
}

export const MAX_PERSONAL_POSTER_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Uploads a Personal Tracker gallery poster using the app's existing ImgBB upload
 * helper (`uploadToImgBB` -> `POST /api/upload`), enforcing <= 2 MB size and
 * returning a hosted HTTPS URL (e.g. `https://i.ibb.co/...`) without Base64 fallback.
 */
export async function uploadPersonalTrackerPoster(
  file: File,
  options?: {
    isAuthenticated?: boolean;
    uploadFn?: (file: File) => Promise<string>;
  }
): Promise<string> {
  if (options?.isAuthenticated === false) {
    throw new Error(
      'Please sign in to upload a poster from your gallery, or use Search Catalog / Paste image URL instead.'
    );
  }

  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    throw new Error('Please choose a valid JPG, PNG, or WebP image file.');
  }
  if (file.size > MAX_PERSONAL_POSTER_UPLOAD_BYTES) {
    throw new Error('Poster image must be 2 MB or smaller. Please choose a smaller JPG, PNG, or WebP image.');
  }

  const uploader = options?.uploadFn ?? uploadToImgBB;
  const uploadedUrl = (await uploader(file))?.trim() ?? '';

  if (!uploadedUrl || !/^https?:\/\//i.test(uploadedUrl) || uploadedUrl.toLowerCase().startsWith('data:')) {
    throw new Error('Poster upload did not return a valid hosted image URL.');
  }

  return uploadedUrl;
}
