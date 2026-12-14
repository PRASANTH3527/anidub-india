import { getAdminAuth } from '../../utils/auth';
import {
  computeSourceHash,
  computeTranslationCoverage,
  isMissingTranslationsTableError,
  normalizeTranslationLocale,
  sanitizeTranslationStatus,
  TARGET_TRANSLATION_LOCALES,
  validateTranslationPayload,
  type AnimeTranslationRecord,
} from '../../utils/animeTranslations';
import { recordTranslationVersion } from './adminPhase35Routes';
import { getErrorMessage, type D1DatabaseLike, type RouteContext } from './shared';
import { invalidateAnimeKvCache, withCacheInvalidatedHeader } from '../utils/kvCache';
import {
  buildPublicLiveSqlClause,
  getAnimeModerationCapabilities,
} from '../../utils/moderationStatus';

/**
 * Safely fetches published translations for one or more anime IDs for a target locale.
 * Gracefully returns an empty map when the table is not migrated yet or has no published rows.
 */
export async function fetchPublishedTranslationsMap(
  db: D1DatabaseLike | null | undefined,
  animeIds: Array<string | number>,
  locale: string | null | undefined
): Promise<Map<string, AnimeTranslationRecord>> {
  const map = new Map<string, AnimeTranslationRecord>();
  const normLocale = normalizeTranslationLocale(locale);
  if (!db || !normLocale || normLocale === 'en' || animeIds.length === 0) {
    return map;
  }

  const cleanIds = Array.from(
    new Set(animeIds.map((id) => String(id).trim()).filter(Boolean))
  ).slice(0, 200);
  if (cleanIds.length === 0) return map;

  try {
    const placeholders = cleanIds.map(() => '?').join(', ');
    const res = await db
      .prepare(
        `SELECT id, anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_at
         FROM anime_translations
         WHERE locale = ? AND translation_status = 'published' AND anime_id IN (${placeholders})`
      )
      .bind(normLocale, ...cleanIds)
      .all();

    for (const row of res.results || []) {
      const aid = String(row.anime_id ?? '').trim();
      if (!aid) continue;
      map.set(aid, {
        id: Number(row.id) || undefined,
        anime_id: aid,
        locale: String(row.locale || normLocale),
        localized_title: row.localized_title ? String(row.localized_title) : null,
        synopsis: row.synopsis ? String(row.synopsis) : null,
        description: row.description ? String(row.description) : null,
        source_hash: row.source_hash ? String(row.source_hash) : null,
        translation_status: sanitizeTranslationStatus(row.translation_status, 'published'),
        updated_at: row.updated_at ? String(row.updated_at) : undefined,
      });
    }
  } catch (err) {
    // Graceful English fallback if anime_translations table is not yet migrated
    if (!isMissingTranslationsTableError(err)) {
      console.warn('[anime_translations lookup fallback]:', getErrorMessage(err));
    }
  }

  return map;
}

async function requireAdminSession(ctx: RouteContext) {
  const session = await getAdminAuth(ctx.request, ctx.env);
  if (!session.userId) {
    return {
      ok: false as const,
      response: ctx.jsonResponse(
        {
          success: false,
          error: session.error || 'Unauthorized: Valid Clerk Admin session required',
        },
        401,
        ctx.request,
        { 'Cache-Control': 'no-store' }
      ),
    };
  }
  if (!session.isAdmin) {
    return {
      ok: false as const,
      response: ctx.jsonResponse(
        {
          success: false,
          error: 'Forbidden: Only authorized administrators can manage anime translations',
        },
        403,
        ctx.request,
        { 'Cache-Control': 'no-store' }
      ),
    };
  }
  return { ok: true as const, session };
}

export interface SynopsisTranslationRecord {
  anime_id: string;
  lang: string;
  synopsis: string;
  source: 'manual' | 'auto';
  updated_at?: string;
}

/**
 * Safely upserts a localized synopsis into `anime_synopsis_translations`.
 * When `source === 'auto'`, existing rows with `source = 'manual'` are strictly preserved.
 */
export async function upsertSynopsisTranslationRow(
  db: D1DatabaseLike | null | undefined,
  animeId: string,
  lang: string,
  synopsis: string,
  source: 'manual' | 'auto'
): Promise<void> {
  if (!db || !animeId || !lang || !synopsis.trim()) return;
  try {
    if (source === 'manual') {
      await db
        .prepare(
          `INSERT INTO anime_synopsis_translations (anime_id, lang, synopsis, source, updated_at)
           VALUES (?, ?, ?, 'manual', datetime('now'))
           ON CONFLICT(anime_id, lang) DO UPDATE SET
             synopsis = excluded.synopsis,
             source = 'manual',
             updated_at = datetime('now')`
        )
        .bind(animeId, lang, synopsis.trim())
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO anime_synopsis_translations (anime_id, lang, synopsis, source, updated_at)
           VALUES (?, ?, ?, 'auto', datetime('now'))
           ON CONFLICT(anime_id, lang) DO UPDATE SET
             synopsis = excluded.synopsis,
             source = 'auto',
             updated_at = datetime('now')
           WHERE anime_synopsis_translations.source != 'manual'`
        )
        .bind(animeId, lang, synopsis.trim())
        .run();
    }
  } catch {
    // Gracefully ignore if anime_synopsis_translations table is not yet migrated on remote DB
  }
}

const EXPECTED_INDIAN_SCRIPT_REGEX: Record<string, RegExp> = {
  ta: /[\u0B80-\u0BFF]/, // Tamil
  hi: /[\u0900-\u097F]/, // Hindi (Devanagari)
  te: /[\u0C00-\u0C7F]/, // Telugu
  ml: /[\u0D00-\u0D7F]/, // Malayalam
  kn: /[\u0C80-\u0CFF]/, // Kannada
  bn: /[\u0980-\u09FF]/, // Bengali
};

/**
 * Strictly validates an auto-translated synopsis before caching to D1 or serving from auto-cache.
 * Rejects empty strings, strings identical to English, abnormal length ratios (< 35% or > 300%),
 * or outputs lacking characters from the target Indian language's Unicode script block.
 */
export function isValidLocalizedSynopsisTranslation(
  englishSynopsis: string,
  translatedText: string,
  targetLang: string
): boolean {
  const cleanEnglish = String(englishSynopsis || '').trim();
  const cleanTranslated = String(translatedText || '').trim();
  const normLang = String(targetLang || '').trim().toLowerCase();

  if (!cleanEnglish || !cleanTranslated || normLang === 'en') {
    return false;
  }

  if (cleanTranslated.toLowerCase() === cleanEnglish.toLowerCase()) {
    return false;
  }

  const lengthRatio = cleanTranslated.length / cleanEnglish.length;
  if (lengthRatio < 0.35 || lengthRatio > 3.0) {
    return false;
  }

  const scriptRegex = EXPECTED_INDIAN_SCRIPT_REGEX[normLang];
  if (scriptRegex && !scriptRegex.test(cleanTranslated)) {
    return false;
  }

  return true;
}

const TARGET_LANGUAGE_NAMES: Record<string, string> = {
  ta: 'Tamil',
  hi: 'Hindi',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
};

/**
 * Translates an English synopsis into a target Indian regional language (`ta`, `hi`, `te`, `ml`, `kn`, `bn`)
 * using Google Translate's official-quality GTX endpoint (`translate.googleapis.com/translate_a/single`),
 * or Gemini API if `GEMINI_API_KEY` is configured in `env`, enforcing strict sanity validation.
 */
export async function translateEnglishSynopsisServerSide(
  englishSynopsis: string,
  targetLang: string,
  env: RouteContext['env']
): Promise<string | null> {
  const cleanEnglish = String(englishSynopsis || '').trim();
  const normLang = String(targetLang || '').trim().toLowerCase();
  if (!cleanEnglish || !normLang || normLang === 'en') return null;

  // 1. Primary official-quality translation via Google Translate GTX endpoint (joining all sentence segments from data[0])
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
        normLang
      )}&dt=t&q=${encodeURIComponent(cleanEnglish.slice(0, 2500))}`;
      const res = await fetch(gtxUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (res.ok) {
        const data = (await res.json()) as unknown;
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const joined = (data[0] as unknown[])
            .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
            .join('')
            .trim();
          if (isValidLocalizedSynopsisTranslation(cleanEnglish, joined, normLang)) {
            return joined;
          }
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall through to Gemini API if configured
  }

  // 2. Secondary fallback via Gemini API if GEMINI_API_KEY is configured in env
  const envRecord = (env as unknown as Record<string, unknown>) || {};
  const geminiApiKey =
    typeof envRecord.GEMINI_API_KEY === 'string'
      ? String(envRecord.GEMINI_API_KEY).trim()
      : '';
  if (geminiApiKey) {
    try {
      const langName = TARGET_LANGUAGE_NAMES[normLang] || normLang;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
            geminiApiKey
          )}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `Translate the following anime synopsis accurately into natural ${langName} (${normLang}). Return ONLY the translated ${langName} paragraph with no commentary or quotes:\n\n${cleanEnglish.slice(
                        0,
                        2500
                      )}`,
                    },
                  ],
                },
              ],
            }),
          }
        );
        if (geminiRes.ok) {
          const geminiData = (await geminiRes.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const candidateText = String(
            geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || ''
          ).trim();
          if (isValidLocalizedSynopsisTranslation(cleanEnglish, candidateText, normLang)) {
            return candidateText;
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Graceful fallback
    }
  }

  return null;
}

export const ALLOWED_SYNOPSIS_TRANSLATION_LANGS = ['ta', 'hi', 'te', 'ml', 'kn', 'bn'] as const;
export type SynopsisTranslationLang = (typeof ALLOWED_SYNOPSIS_TRANSLATION_LANGS)[number];
export const DAILY_SYNOPSIS_TRANSLATION_CAP = 250;

export function isAllowedSynopsisTranslationLang(value: unknown): value is SynopsisTranslationLang {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return (ALLOWED_SYNOPSIS_TRANSLATION_LANGS as readonly string[]).includes(normalized);
}

export function sanitizeGeminiSynopsisOutput(raw: string): string {
  let text = String(raw || '').trim();
  if (!text) return '';
  // Strip accidental markdown code fences
  text = text.replace(/^```(?:[a-zA-Z0-9_-]+)?\s*/i, '').replace(/\s*```$/, '').trim();
  // Strip accidental leading labels such as "Translation:" or "Translated Synopsis:"
  text = text.replace(/^(?:translated\s+synopsis|translation|synopsis)\s*:\s*/i, '').trim();
  // Strip accidental markdown bold markers (**text**)
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  // Strip accidental surrounding double or single quotes
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('“') && text.endsWith('”')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  // Collapse excessive consecutive newlines into clean paragraph spacing
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return text;
}

async function readCachedSynopsisFromD1(
  db: D1DatabaseLike,
  canonicalId: string,
  lang: SynopsisTranslationLang
): Promise<{ text: string; source: 'manual' | 'auto' } | null> {
  // 1. Check live schema: (anime_id, lang, synopsis, source, updated_at)
  try {
    const row = await db
      .prepare(
        `SELECT synopsis, source
         FROM anime_synopsis_translations
         WHERE anime_id = ? AND lang = ?
         LIMIT 1`
      )
      .bind(canonicalId, lang)
      .first<{ synopsis?: string; source?: string }>();
    const text = String(row?.synopsis || '').trim();
    if (text) {
      return {
        text,
        source: String(row?.source || '').toLowerCase() === 'manual' ? 'manual' : 'auto',
      };
    }
  } catch {
    // 2. Fallback for alternative column naming: (anime_id, language_code, translated_synopsis, updated_at)
    try {
      const altRow = await db
        .prepare(
          `SELECT translated_synopsis
           FROM anime_synopsis_translations
           WHERE anime_id = ? AND language_code = ?
           LIMIT 1`
        )
        .bind(canonicalId, lang)
        .first<{ translated_synopsis?: string }>();
      const altText = String(altRow?.translated_synopsis || '').trim();
      if (altText) {
        return { text: altText, source: 'auto' };
      }
    } catch {
      // Table not yet created or schema differs
    }
  }

  // 3. Check published manual translation in `anime_translations`
  try {
    const pubRow = await db
      .prepare(
        `SELECT synopsis
         FROM anime_translations
         WHERE anime_id = ? AND locale = ? AND translation_status = 'published'
         LIMIT 1`
      )
      .bind(canonicalId, lang)
      .first<{ synopsis?: string | null }>();
    const pubText = String(pubRow?.synopsis || '').trim();
    if (pubText) {
      await upsertSynopsisTranslationRow(db, canonicalId, lang, pubText, 'manual');
      return { text: pubText, source: 'manual' };
    }
  } catch {
    // Ignore if anime_translations table is absent
  }

  return null;
}

async function saveTranslatedSynopsisToD1(
  db: D1DatabaseLike,
  canonicalId: string,
  lang: SynopsisTranslationLang,
  translatedText: string
): Promise<void> {
  const cleanText = translatedText.trim();
  if (!cleanText) return;
  try {
    await db
      .prepare(
        `INSERT INTO anime_synopsis_translations (anime_id, lang, synopsis, source, updated_at)
         VALUES (?, ?, ?, 'auto', datetime('now'))
         ON CONFLICT(anime_id, lang) DO UPDATE SET
           synopsis = excluded.synopsis,
           source = 'auto',
           updated_at = datetime('now')
         WHERE anime_synopsis_translations.source != 'manual'`
      )
      .bind(canonicalId, lang, cleanText)
      .run();
  } catch {
    try {
      await db
        .prepare(
          `INSERT INTO anime_synopsis_translations (anime_id, language_code, translated_synopsis, updated_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(anime_id, language_code) DO UPDATE SET
             translated_synopsis = excluded.translated_synopsis,
             updated_at = datetime('now')`
        )
        .bind(canonicalId, lang, cleanText)
        .run();
    } catch {
      // Ignore if neither schema variant is available
    }
  }
}

async function checkDailyTranslationQuota(
  db: D1DatabaseLike,
  defaultCap: number = DAILY_SYNOPSIS_TRANSLATION_CAP
): Promise<{ usageDate: string; usedToday: number; dailyCap: number; allowed: boolean }> {
  const usageDate = new Date().toISOString().slice(0, 10);
  try {
    const row = await db
      .prepare(`SELECT * FROM ai_usage_daily WHERE usage_date = ? LIMIT 1`)
      .bind(usageDate)
      .first<Record<string, unknown>>();
    const usedToday = Math.max(0, Number(row?.request_count ?? row?.translation_calls ?? 0) || 0);
    const configuredCap = Number(row?.daily_cap);
    const dailyCap = Number.isFinite(configuredCap) && configuredCap > 0 ? configuredCap : defaultCap;
    return {
      usageDate,
      usedToday,
      dailyCap,
      allowed: usedToday < dailyCap,
    };
  } catch {
    return {
      usageDate,
      usedToday: 0,
      dailyCap: defaultCap,
      allowed: true,
    };
  }
}

async function incrementDailyTranslationUsage(db: D1DatabaseLike): Promise<void> {
  const usageDate = new Date().toISOString().slice(0, 10);
  try {
    await db
      .prepare(
        `INSERT INTO ai_usage_daily (usage_date, request_count, updated_at)
         VALUES (?, 1, datetime('now'))
         ON CONFLICT(usage_date) DO UPDATE SET
           request_count = COALESCE(ai_usage_daily.request_count, 0) + 1,
           updated_at = datetime('now')`
      )
      .bind(usageDate)
      .run();
  } catch {
    try {
      await db
        .prepare(
          `INSERT INTO ai_usage_daily (usage_date, translation_calls, daily_cap, updated_at)
           VALUES (?, 1, ?, datetime('now'))
           ON CONFLICT(usage_date) DO UPDATE SET
             translation_calls = COALESCE(ai_usage_daily.translation_calls, 0) + 1,
             updated_at = datetime('now')`
        )
        .bind(usageDate, DAILY_SYNOPSIS_TRANSLATION_CAP)
        .run();
    } catch {
      // Ignore if ai_usage_daily is not migrated
    }
  }
}

export async function handleTranslationRoutes(ctx: RouteContext): Promise<Response | null> {
  const { request, env, url, path, method, jsonResponse } = ctx;

  // 0A. 1-TAP AI REGIONAL SYNOPSIS TRANSLATION (CACHE-FIRST D1 + GEMINI 2.5 FLASH):
  // POST /api/anime/:id/translate-synopsis
  const translateSynopsisMatch = path.match(/^\/api\/anime\/([0-9a-zA-Z_-]+)\/translate-synopsis\/?$/);
  if (translateSynopsisMatch && method === 'POST') {
    const idOrSlug = decodeURIComponent(translateSynopsisMatch[1]).trim();
    const body = (await request.json().catch(() => ({}))) as { lang?: unknown };
    const rawLang = typeof body?.lang === 'string' ? body.lang.trim().toLowerCase() : '';

    if (!isAllowedSynopsisTranslationLang(rawLang)) {
      return jsonResponse(
        {
          success: false,
          error: "Invalid language code. Allowed values: 'ta', 'hi', 'te', 'ml', 'kn', 'bn'.",
        },
        400,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    const normLang: SynopsisTranslationLang = rawLang;

    if (!env.DB) {
      return jsonResponse(
        { success: false, error: 'Cloudflare D1 database not configured.' },
        503,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const caps = await getAnimeModerationCapabilities(env.DB);
      const liveClause = buildPublicLiveSqlClause(caps);
      const animeRow = await env.DB.prepare(
        `SELECT id, title, slug, synopsis FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
      )
        .bind(idOrSlug, idOrSlug, idOrSlug)
        .first<{ id: string | number; title?: string; slug?: string; synopsis?: string }>();

      if (!animeRow) {
        return jsonResponse(
          { success: false, error: 'Anime not found.' },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const canonicalId = String(animeRow.id);
      const englishSynopsis = String(animeRow.synopsis || '').trim();

      if (!englishSynopsis) {
        return jsonResponse(
          { success: false, error: 'No English synopsis available to translate for this anime.' },
          400,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Step A (Cache Hit — 0 API Cost): Query anime_synopsis_translations in D1 for (anime_id, lang)
      const cached = await readCachedSynopsisFromD1(env.DB, canonicalId, normLang);
      if (cached && cached.text) {
        return jsonResponse(
          {
            success: true,
            anime_id: canonicalId,
            translatedText: cached.text,
            synopsis: cached.text,
            lang: normLang,
            cached: true,
            source: cached.source,
          },
          200,
          request,
          { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=600' }
        );
      }

      // Step B (Daily Quota Guard): Check ai_usage_daily for today's date before calling Gemini
      const quota = await checkDailyTranslationQuota(env.DB, DAILY_SYNOPSIS_TRANSLATION_CAP);
      if (!quota.allowed) {
        return jsonResponse(
          {
            success: false,
            error: 'Daily translation limit reached. Showing original synopsis.',
            message: 'Daily translation limit reached. Showing original synopsis.',
            lang: normLang,
            cached: false,
          },
          429,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Step C (Gemini API Call — Server-Side Only): Read env.GEMINI_API_KEY
      const envRecord = (env as unknown as Record<string, unknown>) || {};
      const geminiApiKey =
        typeof envRecord.GEMINI_API_KEY === 'string' && envRecord.GEMINI_API_KEY.trim()
          ? String(envRecord.GEMINI_API_KEY).trim()
          : '';

      if (!geminiApiKey) {
        return jsonResponse(
          {
            success: false,
            error: 'AI translation service is temporarily unavailable. Please try again later.',
          },
          503,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const langName = TARGET_LANGUAGE_NAMES[normLang] || normLang;
      const animeTitleContext = animeRow.title ? ` for the anime "${String(animeRow.title).trim()}"` : '';
      const prompt = `Translate the following anime synopsis${animeTitleContext} into natural, fluent, fan-friendly ${langName} (${normLang}). Preserve anime titles and character names accurately. Return ONLY the translated ${langName} synopsis paragraph with NO markdown formatting, NO quotes, and NO extra commentary:\n\n${englishSynopsis.slice(
        0,
        3000
      )}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10_000);
      let candidateText = '';
      let upstreamStatus = 0;

      try {
        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
            geminiApiKey
          )}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'aistudio-build',
            },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [
                {
                  parts: [{ text: prompt }],
                },
              ],
            }),
          }
        );

        upstreamStatus = geminiRes.status;
        if (!geminiRes.ok) {
          return jsonResponse(
            {
              success: false,
              error:
                upstreamStatus === 429
                  ? 'Daily translation limit reached. Showing original synopsis.'
                  : 'Translation service could not complete the request. Please try again.',
            },
            upstreamStatus === 429 ? 429 : 502,
            request,
            { 'Cache-Control': 'no-store' }
          );
        }

        const geminiData = (await geminiRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        candidateText = sanitizeGeminiSynopsisOutput(
          String(geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '')
        );
      } catch (fetchErr) {
        const isAbort =
          fetchErr instanceof Error &&
          (fetchErr.name === 'AbortError' || fetchErr.message.toLowerCase().includes('abort'));
        return jsonResponse(
          {
            success: false,
            error: isAbort
              ? 'Translation request timed out. Please tap Retry.'
              : 'Network error while translating synopsis. Please tap Retry.',
          },
          isAbort ? 504 : 502,
          request,
          { 'Cache-Control': 'no-store' }
        );
      } finally {
        clearTimeout(timeoutId);
      }

      if (!candidateText) {
        return jsonResponse(
          {
            success: false,
            error: 'Translation service returned an empty response. Please tap Retry.',
          },
          502,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Step D (Save & Return): Upsert into anime_synopsis_translations and increment ai_usage_daily
      await saveTranslatedSynopsisToD1(env.DB, canonicalId, normLang, candidateText);
      await incrementDailyTranslationUsage(env.DB);

      return jsonResponse(
        {
          success: true,
          anime_id: canonicalId,
          translatedText: candidateText,
          synopsis: candidateText,
          lang: normLang,
          cached: false,
          source: 'auto',
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse(
        { success: false, error: getErrorMessage(err) },
        500,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // 0C. ADMIN PURGE AUTO-TRANSLATIONS: DELETE /api/admin/synopses/auto
  if (path === '/api/admin/synopses/auto' && method === 'DELETE') {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Cloudflare D1 database not configured' }, 503, request);
    }

    try {
      const res = await env.DB.prepare(
        "DELETE FROM anime_synopsis_translations WHERE source = 'auto'"
      ).run();

      const kvInvalidated = await invalidateAnimeKvCache(env);

      return jsonResponse(
        {
          success: true,
          deletedCount: res.meta?.changes ?? 0,
          message: 'All auto-generated synopsis translations purged successfully. Manual overrides preserved.',
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request, {
        'Cache-Control': 'no-store',
      });
    }
  }

  // 0. DYNAMIC LOCALIZED SYNOPSIS WITH PERMANENT D1 CACHING: GET /api/anime/:id/synopsis?lang=ta
  const publicSynopsisMatch = path.match(/^\/api\/anime\/([0-9a-zA-Z_-]+)\/synopsis\/?$/);
  if (publicSynopsisMatch && method === 'GET') {
    const idOrSlug = decodeURIComponent(publicSynopsisMatch[1]).trim();
    const rawLang = url.searchParams.get('lang') || url.searchParams.get('locale') || 'en';
    const normLang = normalizeTranslationLocale(rawLang);

    if (!normLang) {
      return jsonResponse({ success: false, error: 'Unsupported language parameter.' }, 400, request);
    }

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          anime_id: idOrSlug,
          lang: normLang,
          synopsis: '',
          original_synopsis: '',
          source: 'original',
          is_translated: false,
        },
        200,
        request
      );
    }

    try {
      const caps = await getAnimeModerationCapabilities(env.DB);
      const liveClause = buildPublicLiveSqlClause(caps);
      const animeRow = await env.DB.prepare(
        `SELECT id, title, slug, synopsis FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
      )
        .bind(idOrSlug, idOrSlug, idOrSlug)
        .first<{ id: string | number; title?: string; slug?: string; synopsis?: string }>();

      if (!animeRow) {
        return jsonResponse(
          {
            success: false,
            error: 'Anime not found.',
          },
          404,
          request
        );
      }

      const canonicalId = String(animeRow.id);
      const englishSynopsis = String(animeRow.synopsis || '').trim();

      if (normLang === 'en' || !englishSynopsis) {
        return jsonResponse(
          {
            success: true,
            anime_id: canonicalId,
            lang: 'en',
            synopsis: englishSynopsis,
            original_synopsis: englishSynopsis,
            source: 'original',
            is_translated: false,
          },
          200,
          request,
          { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
        );
      }

      // Step 1: Check `anime_synopsis_translations` in D1 for manual override or cached auto-translation
      let cachedRow: SynopsisTranslationRecord | null = null;
      try {
        const row = await env.DB.prepare(
          `SELECT anime_id, lang, synopsis, source, updated_at
           FROM anime_synopsis_translations
           WHERE anime_id = ? AND lang = ?
           LIMIT 1`
        )
          .bind(canonicalId, normLang)
          .first<{ anime_id: string; lang: string; synopsis: string; source: string; updated_at?: string }>();
        if (row && String(row.synopsis || '').trim()) {
          cachedRow = {
            anime_id: String(row.anime_id),
            lang: String(row.lang),
            synopsis: String(row.synopsis).trim(),
            source: String(row.source).toLowerCase() === 'manual' ? 'manual' : 'auto',
            updated_at: row.updated_at ? String(row.updated_at) : undefined,
          };
        }
      } catch {
        // Table may not be migrated yet; proceed safely
      }

      // If a manual override exists in anime_synopsis_translations, it ALWAYS takes highest priority
      if (cachedRow && cachedRow.source === 'manual') {
        let localizedTitle: string | null = null;
        try {
          const titleRow = await env.DB.prepare(
            `SELECT localized_title FROM anime_translations WHERE anime_id = ? AND locale = ? AND translation_status = 'published' LIMIT 1`
          )
            .bind(canonicalId, normLang)
            .first<{ localized_title?: string | null }>();
          if (titleRow?.localized_title) {
            localizedTitle = String(titleRow.localized_title);
          }
        } catch {}

        return jsonResponse(
          {
            success: true,
            anime_id: canonicalId,
            lang: normLang,
            synopsis: cachedRow.synopsis,
            original_synopsis: englishSynopsis,
            localized_title: localizedTitle,
            source: 'manual',
            is_translated: true,
          },
          200,
          request,
          { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
        );
      }

      // Step 2: Check `anime_translations` for a published manual translation (syncs into anime_synopsis_translations as 'manual')
      try {
        const pubRow = await env.DB.prepare(
          `SELECT localized_title, synopsis
           FROM anime_translations
           WHERE anime_id = ? AND locale = ? AND translation_status = 'published'
           LIMIT 1`
        )
          .bind(canonicalId, normLang)
          .first<{ localized_title?: string | null; synopsis?: string | null }>();

        if (pubRow && String(pubRow.synopsis || '').trim()) {
          const manualSynopsis = String(pubRow.synopsis).trim();
          await upsertSynopsisTranslationRow(env.DB, canonicalId, normLang, manualSynopsis, 'manual');
          return jsonResponse(
            {
              success: true,
              anime_id: canonicalId,
              lang: normLang,
              synopsis: manualSynopsis,
              original_synopsis: englishSynopsis,
              localized_title: pubRow.localized_title ? String(pubRow.localized_title) : null,
              source: 'manual',
              is_translated: true,
            },
            200,
            request,
            { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
          );
        }
      } catch {
        // Proceed if anime_translations table is not migrated
      }

      // Step 3: If an auto-translated row is already cached in D1, validate it before serving.
      // If a stale/corrupted auto-translation fails sanity checks, purge that row and re-translate cleanly.
      if (cachedRow && cachedRow.synopsis) {
        if (isValidLocalizedSynopsisTranslation(englishSynopsis, cachedRow.synopsis, normLang)) {
          return jsonResponse(
            {
              success: true,
              anime_id: canonicalId,
              lang: normLang,
              synopsis: cachedRow.synopsis,
              original_synopsis: englishSynopsis,
              localized_title: null,
              source: 'auto',
              is_translated: true,
            },
            200,
            request,
            { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
          );
        } else {
          try {
            await env.DB.prepare(
              "DELETE FROM anime_synopsis_translations WHERE anime_id = ? AND lang = ? AND source = 'auto'"
            )
              .bind(canonicalId, normLang)
              .run();
          } catch {}
        }
      }

      // Step 4: Missing in D1 — translate English synopsis server-side, validate strictly, cache permanently with source='auto', and return
      const translatedText = await translateEnglishSynopsisServerSide(englishSynopsis, normLang, env);
      if (
        translatedText &&
        isValidLocalizedSynopsisTranslation(englishSynopsis, translatedText, normLang)
      ) {
        const cleanTranslated = translatedText.trim();
        await upsertSynopsisTranslationRow(env.DB, canonicalId, normLang, cleanTranslated, 'auto');
        return jsonResponse(
          {
            success: true,
            anime_id: canonicalId,
            lang: normLang,
            synopsis: cleanTranslated,
            original_synopsis: englishSynopsis,
            localized_title: null,
            source: 'auto',
            is_translated: true,
          },
          200,
          request,
          { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
        );
      }

      // Step 5: Graceful fallback to English synopsis if translation or validation fails (NEVER save invalid text to D1)
      return jsonResponse(
        {
          success: true,
          anime_id: canonicalId,
          lang: normLang,
          synopsis: englishSynopsis,
          original_synopsis: englishSynopsis,
          localized_title: null,
          source: 'fallback_en',
          is_translated: false,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  // 0B. ADMIN SYNOPSIS TRANSLATIONS READ/WRITE: GET & PUT /api/admin/anime/:id/synopsis
  const adminSynopsisMatch = path.match(/^\/api\/admin\/anime\/([0-9a-zA-Z_-]+)\/synopsis\/?$/);
  if (adminSynopsisMatch && (method === 'GET' || method === 'PUT' || method === 'POST')) {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Cloudflare D1 database not configured' }, 503, request);
    }

    const idOrSlug = decodeURIComponent(adminSynopsisMatch[1]).trim();
    const animeRow = await env.DB.prepare(
      'SELECT id, title, slug, synopsis FROM anime WHERE id = ? OR slug = ? LIMIT 1'
    )
      .bind(idOrSlug, idOrSlug)
      .first<{ id: string | number; title?: string; slug?: string; synopsis?: string }>();

    if (!animeRow) {
      return jsonResponse({ success: false, error: `Anime "${idOrSlug}" not found.` }, 404, request);
    }

    const canonicalId = String(animeRow.id);

    if (method === 'GET') {
      const itemsByLang: Record<
        string,
        { lang: string; synopsis: string; source: 'manual' | 'auto'; localized_title?: string | null; updated_at?: string }
      > = {};

      try {
        const pubRes = await env.DB.prepare(
          `SELECT locale, localized_title, synopsis, translation_status, updated_at
           FROM anime_translations
           WHERE anime_id = ?`
        )
          .bind(canonicalId)
          .all<{ locale: string; localized_title?: string | null; synopsis?: string | null; translation_status?: string; updated_at?: string }>();
        for (const r of pubRes.results || []) {
          const loc = normalizeTranslationLocale(r.locale);
          if (!loc || loc === 'en' || !String(r.synopsis || '').trim()) continue;
          itemsByLang[loc] = {
            lang: loc,
            synopsis: String(r.synopsis).trim(),
            source: 'manual',
            localized_title: r.localized_title ? String(r.localized_title) : null,
            updated_at: r.updated_at ? String(r.updated_at) : undefined,
          };
        }
      } catch {}

      try {
        const synRes = await env.DB.prepare(
          `SELECT lang, synopsis, source, updated_at
           FROM anime_synopsis_translations
           WHERE anime_id = ?`
        )
          .bind(canonicalId)
          .all<{ lang: string; synopsis: string; source: string; updated_at?: string }>();
        for (const r of synRes.results || []) {
          const loc = normalizeTranslationLocale(r.lang);
          if (!loc || loc === 'en' || !String(r.synopsis || '').trim()) continue;
          const src: 'manual' | 'auto' = String(r.source).toLowerCase() === 'manual' ? 'manual' : 'auto';
          if (src === 'manual' || !itemsByLang[loc]) {
            itemsByLang[loc] = {
              lang: loc,
              synopsis: String(r.synopsis).trim(),
              source: src,
              localized_title: itemsByLang[loc]?.localized_title ?? null,
              updated_at: r.updated_at ? String(r.updated_at) : itemsByLang[loc]?.updated_at,
            };
          }
        }
      } catch {}

      return jsonResponse(
        {
          success: true,
          anime_id: canonicalId,
          english_synopsis: String(animeRow.synopsis || ''),
          translations: Object.values(itemsByLang),
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    // PUT / POST: Save manual synopsis edit (`source = 'manual'`)
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    const normLang = normalizeTranslationLocale(String(body.lang || body.locale || ''));
    if (!normLang || normLang === 'en') {
      return jsonResponse({ success: false, error: 'A valid non-English target language (ta, hi, te, ml, kn, bn) is required.' }, 400, request);
    }

    const manualSynopsis = String(body.synopsis || '').trim();
    if (!manualSynopsis) {
      return jsonResponse({ success: false, error: 'Localized synopsis text cannot be empty.' }, 400, request);
    }

    const localizedTitle =
      typeof body.localized_title === 'string' && body.localized_title.trim()
        ? body.localized_title.trim()
        : null;

    await upsertSynopsisTranslationRow(env.DB, canonicalId, normLang, manualSynopsis, 'manual');

    // Also sync into anime_translations as 'published' so admin coverage & SEO stay consistent
    try {
      const sourceHash = computeSourceHash(animeRow.title, animeRow.synopsis);
      const actorTag = auth.session.email || auth.session.userId || 'admin';
      await env.DB.prepare(
        `INSERT INTO anime_translations (anime_id, locale, localized_title, synopsis, source_hash, translation_status, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, 'published', ?, datetime('now'))
         ON CONFLICT(anime_id, locale) DO UPDATE SET
           localized_title = COALESCE(excluded.localized_title, anime_translations.localized_title),
           synopsis = excluded.synopsis,
           source_hash = excluded.source_hash,
           translation_status = 'published',
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`
      )
        .bind(canonicalId, normLang, localizedTitle, manualSynopsis, sourceHash, actorTag)
        .run();
    } catch {}

    const kvInvalidated = await invalidateAnimeKvCache(env, { animeIds: [canonicalId] });

    return jsonResponse(
      {
        success: true,
        anime_id: canonicalId,
        lang: normLang,
        synopsis: manualSynopsis,
        source: 'manual',
      },
      200,
      request,
      withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
    );
  }

  // 1. PUBLIC READ: GET /api/anime/:id/translation(s)(?locale=ta)
  const publicMatch = path.match(/^\/api\/anime\/([0-9a-zA-Z_-]+)\/translations?\/?$/);
  if (publicMatch && method === 'GET') {
    const idOrSlug = decodeURIComponent(publicMatch[1]).trim();
    const localeParam = url.searchParams.get('locale');
    const normLocale = localeParam ? normalizeTranslationLocale(localeParam) : null;

    if (localeParam && !normLocale) {
      return jsonResponse({ success: false, error: 'Unsupported locale parameter.' }, 400, request);
    }

    if (!env.DB) {
      return jsonResponse(
        { success: true, anime_id: idOrSlug, translation: null, translations: [] },
        200,
        request
      );
    }

    try {
      // Resolve canonical anime ID (only live published anime)
      const caps = await getAnimeModerationCapabilities(env.DB);
      const liveClause = buildPublicLiveSqlClause(caps);
      const animeRow = await env.DB.prepare(
        `SELECT id, slug FROM anime WHERE (id = ? OR slug = ? OR LOWER(slug) = LOWER(?)) AND ${liveClause} LIMIT 1`
      )
        .bind(idOrSlug, idOrSlug, idOrSlug)
        .first();

      if (!animeRow) {
        return jsonResponse(
          { success: true, anime_id: idOrSlug, translation: null, translations: [] },
          200,
          request
        );
      }

      const canonicalId = String(animeRow.id);

      if (normLocale === 'en') {
        return jsonResponse(
          { success: true, anime_id: canonicalId, translation: null, translations: [] },
          200,
          request,
          { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
        );
      }

      try {
        if (normLocale) {
          const row = await env.DB.prepare(
            `SELECT id, anime_id, locale, localized_title, synopsis, description, translation_status, updated_at
             FROM anime_translations
             WHERE anime_id = ? AND locale = ? AND translation_status = 'published'
             LIMIT 1`
          )
            .bind(canonicalId, normLocale)
            .first();

          return jsonResponse(
            {
              success: true,
              anime_id: canonicalId,
              translation: row || null,
              translations: row ? [row] : [],
            },
            200,
            request,
            { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
          );
        }

        const allRes = await env.DB.prepare(
          `SELECT id, anime_id, locale, localized_title, synopsis, description, translation_status, updated_at
           FROM anime_translations
           WHERE anime_id = ? AND translation_status = 'published'
           ORDER BY locale ASC`
        )
          .bind(canonicalId)
          .all();

        return jsonResponse(
          {
            success: true,
            anime_id: canonicalId,
            translation: (allRes.results || [])[0] || null,
            translations: allRes.results || [],
          },
          200,
          request,
          { 'Cache-Control': 'public, max-age=120, stale-while-revalidate=300' }
        );
      } catch (tableErr) {
        if (isMissingTranslationsTableError(tableErr)) {
          return jsonResponse(
            { success: true, anime_id: canonicalId, translation: null, translations: [] },
            200,
            request
          );
        }
        throw tableErr;
      }
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  // 2. ADMIN LIST & COVERAGE: GET /api/admin/translations
  if (path === '/api/admin/translations' && method === 'GET') {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse(
        {
          success: true,
          tableReady: false,
          translations: [],
          coverage: [],
          totalAnime: 0,
          targetLocales: TARGET_TRANSLATION_LOCALES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    }

    try {
      const localeFilter = url.searchParams.get('locale');
      const statusFilter = url.searchParams.get('status');
      const animeIdFilter = url.searchParams.get('animeId');

      const animeRes = await env.DB.prepare(
        'SELECT id, title, slug, synopsis, cover_image, languages, year, status FROM anime ORDER BY popularity DESC, id DESC'
      ).all();
      const animeRows = (animeRes.results || []) as Array<{
        id: string | number;
        title?: string;
        slug?: string;
        synopsis?: string;
        cover_image?: string;
        languages?: string;
        year?: number;
        status?: string;
      }>;

      let allTranslations: AnimeTranslationRecord[] = [];
      let tableReady = true;
      try {
        let trRows: Record<string, unknown>[] = [];
        try {
          const trRes = await env.DB.prepare(
            'SELECT id, anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_by, updated_at FROM anime_translations ORDER BY updated_at DESC, id DESC'
          ).all();
          trRows = trRes.results || [];
        } catch {
          const trResFallback = await env.DB.prepare(
            'SELECT id, anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_at FROM anime_translations ORDER BY updated_at DESC, id DESC'
          ).all();
          trRows = trResFallback.results || [];
        }
        allTranslations = trRows.map((r) => {
          const updatedBy = r.updated_by ? String(r.updated_by) : null;
          const isLocked = Boolean(r.is_locked) || (updatedBy ? updatedBy.startsWith('LOCKED:') : false);
          return {
            id: Number(r.id) || undefined,
            anime_id: String(r.anime_id),
            locale: String(r.locale),
            localized_title: r.localized_title ? String(r.localized_title) : null,
            synopsis: r.synopsis ? String(r.synopsis) : null,
            description: r.description ? String(r.description) : null,
            source_hash: r.source_hash ? String(r.source_hash) : null,
            translation_status: sanitizeTranslationStatus(r.translation_status, 'draft'),
            updated_by: updatedBy,
            is_locked: isLocked,
            updated_at: r.updated_at ? String(r.updated_at) : undefined,
          };
        });
      } catch (trErr) {
        if (isMissingTranslationsTableError(trErr)) {
          tableReady = false;
          allTranslations = [];
        } else {
          throw trErr;
        }
      }

      const coverage = computeTranslationCoverage(animeRows, allTranslations);

      const filteredTranslations = allTranslations.filter((tr) => {
        if (localeFilter && localeFilter !== 'all') {
          const normLoc = normalizeTranslationLocale(localeFilter);
          if (!normLoc || tr.locale !== normLoc) return false;
        }
        if (statusFilter && statusFilter !== 'all') {
          if (tr.translation_status !== statusFilter.toLowerCase()) return false;
        }
        if (animeIdFilter && String(tr.anime_id) !== String(animeIdFilter).trim()) {
          return false;
        }
        return true;
      });

      const animeSourceHashes: Record<string, string> = {};
      for (const a of animeRows) {
        animeSourceHashes[String(a.id)] = computeSourceHash(a.title, a.synopsis);
      }

      return jsonResponse(
        {
          success: true,
          tableReady,
          translations: filteredTranslations,
          coverage,
          totalAnime: animeRows.length,
          animeSourceHashes,
          targetLocales: TARGET_TRANSLATION_LOCALES,
        },
        200,
        request,
        { 'Cache-Control': 'no-store' }
      );
    } catch (err) {
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request, {
        'Cache-Control': 'no-store',
      });
    }
  }

  // 3. ADMIN UPSERT: POST /api/admin/translations OR PUT /api/admin/translations/:animeId/:locale
  const adminItemMatch = path.match(
    /^\/api\/admin\/translations\/([0-9a-zA-Z_-]+)\/([a-zA-Z_-]+)\/?$/
  );
  if (
    (path === '/api/admin/translations' && method === 'POST') ||
    (adminItemMatch && (method === 'PUT' || method === 'POST'))
  ) {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Cloudflare D1 database not configured' }, 503, request);
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON request body.' }, 400, request);
    }

    const validated = validateTranslationPayload(
      body,
      adminItemMatch ? decodeURIComponent(adminItemMatch[1]) : undefined,
      adminItemMatch ? decodeURIComponent(adminItemMatch[2]) : undefined
    );
    if (!validated.ok) {
      return jsonResponse({ success: false, error: validated.error }, 400, request, {
        'Cache-Control': 'no-store',
      });
    }

    const { anime_id, locale, localized_title, synopsis, description, translation_status } =
      validated.data;
    const requestedLock = body.is_locked !== undefined ? Boolean(body.is_locked) : undefined;

    try {
      // Verify the target anime exists and compute canonical English source_hash without touching anime row
      const animeRow = await env.DB.prepare(
        'SELECT id, title, synopsis FROM anime WHERE id = ? OR slug = ? LIMIT 1'
      )
        .bind(anime_id, anime_id)
        .first();

      if (!animeRow) {
        return jsonResponse(
          { success: false, error: `Anime "${anime_id}" not found in catalog.` },
          404,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }

      const canonicalAnimeId = String(animeRow.id);
      const sourceHash = computeSourceHash(animeRow.title, animeRow.synopsis);
      const actorTag = requestedLock
        ? `LOCKED:${auth.session.email || auth.session.userId || 'admin'}`
        : auth.session.email || auth.session.userId || 'admin';

      // Save previous translation text into translation_versions before overwriting
      try {
        const existingTrans = await env.DB.prepare(
          'SELECT synopsis FROM anime_translations WHERE anime_id = ? AND locale = ? LIMIT 1'
        )
          .bind(canonicalAnimeId, locale)
          .first<{ synopsis?: string }>();
        if (existingTrans?.synopsis && existingTrans.synopsis.trim() && existingTrans.synopsis.trim() !== String(synopsis || '').trim()) {
          await recordTranslationVersion(env.DB, {
            anime_id: Number(canonicalAnimeId) || 0,
            language_code: locale,
            synopsis_text: existingTrans.synopsis,
            source_type: 'manual_backup',
            saved_by: auth.session.email || auth.session.userId || 'admin',
          });
        }
      } catch {
        // ignore if table not ready
      }

      try {
        await env.DB.prepare(
          `INSERT INTO anime_translations (anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(anime_id, locale) DO UPDATE SET
             localized_title = excluded.localized_title,
             synopsis = excluded.synopsis,
             description = excluded.description,
             source_hash = excluded.source_hash,
             translation_status = excluded.translation_status,
             updated_by = excluded.updated_by,
             updated_at = datetime('now')`
        )
          .bind(
            canonicalAnimeId,
            locale,
            localized_title,
            synopsis,
            description,
            sourceHash,
            translation_status,
            actorTag
          )
          .run();
      } catch {
        await env.DB.prepare(
          `INSERT INTO anime_translations (anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(anime_id, locale) DO UPDATE SET
             localized_title = excluded.localized_title,
             synopsis = excluded.synopsis,
             description = excluded.description,
             source_hash = excluded.source_hash,
             translation_status = excluded.translation_status,
             updated_at = datetime('now')`
        )
          .bind(
            canonicalAnimeId,
            locale,
            localized_title,
            synopsis,
            description,
            sourceHash,
            translation_status
          )
          .run();
      }

      if (synopsis && String(synopsis).trim()) {
        await upsertSynopsisTranslationRow(
          env.DB,
          canonicalAnimeId,
          locale,
          String(synopsis).trim(),
          'manual'
        );
      }

      const saved = await env.DB.prepare(
        'SELECT id, anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_at FROM anime_translations WHERE anime_id = ? AND locale = ? LIMIT 1'
      )
        .bind(canonicalAnimeId, locale)
        .first();

      const kvInvalidated = await invalidateAnimeKvCache(env, { animeIds: [canonicalAnimeId] });

      return jsonResponse(
        {
          success: true,
          translation: saved
            ? {
                ...saved,
                updated_by: actorTag,
                is_locked: actorTag.startsWith('LOCKED:'),
              }
            : null,
        },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      if (isMissingTranslationsTableError(err)) {
        return jsonResponse(
          {
            success: false,
            code: 'MIGRATION_REQUIRED',
            error:
              'The anime_translations table is not migrated yet. Apply migrations/002_anime_translations.sql first.',
          },
          503,
          request,
          { 'Cache-Control': 'no-store' }
        );
      }
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request, {
        'Cache-Control': 'no-store',
      });
    }
  }

  // 4. ADMIN QUICK STATUS UPDATE: PATCH /api/admin/translations/:animeId/:locale/status
  const statusPatchMatch = path.match(
    /^\/api\/admin\/translations\/([0-9a-zA-Z_-]+)\/([a-zA-Z_-]+)\/status\/?$/
  );
  if (statusPatchMatch && method === 'PATCH') {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Cloudflare D1 database not configured' }, 503, request);
    }

    const animeId = decodeURIComponent(statusPatchMatch[1]).trim();
    const locale = normalizeTranslationLocale(decodeURIComponent(statusPatchMatch[2]));
    if (!locale || locale === 'en') {
      return jsonResponse({ success: false, error: 'Invalid target locale.' }, 400, request);
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body.' }, 400, request);
    }

    const rawStatus = String(body.translation_status ?? body.status ?? '').trim().toLowerCase();
    if (rawStatus !== 'draft' && rawStatus !== 'reviewed' && rawStatus !== 'published') {
      return jsonResponse(
        { success: false, error: "translation_status must be 'draft', 'reviewed', or 'published'." },
        400,
        request
      );
    }

    try {
      const existing = await env.DB.prepare(
        'SELECT id, synopsis, description FROM anime_translations WHERE anime_id = ? AND locale = ? LIMIT 1'
      )
        .bind(animeId, locale)
        .first();

      if (!existing) {
        return jsonResponse({ success: false, error: 'Translation record not found.' }, 404, request);
      }

      if (rawStatus === 'published' && !existing.synopsis && !existing.description) {
        return jsonResponse(
          { success: false, error: 'Cannot publish a translation without a synopsis or description.' },
          400,
          request
        );
      }

      await env.DB.prepare(
        "UPDATE anime_translations SET translation_status = ?, updated_at = datetime('now') WHERE anime_id = ? AND locale = ?"
      )
        .bind(rawStatus, animeId, locale)
        .run();

      const updated = await env.DB.prepare(
        'SELECT id, anime_id, locale, localized_title, synopsis, description, source_hash, translation_status, updated_at FROM anime_translations WHERE anime_id = ? AND locale = ? LIMIT 1'
      )
        .bind(animeId, locale)
        .first();

      const kvInvalidated = await invalidateAnimeKvCache(env, { animeIds: [animeId] });

      return jsonResponse(
        { success: true, translation: updated },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      if (isMissingTranslationsTableError(err)) {
        return jsonResponse(
          {
            success: false,
            code: 'MIGRATION_REQUIRED',
            error: 'Apply migrations/002_anime_translations.sql before updating translation status.',
          },
          503,
          request
        );
      }
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  // 5. ADMIN DELETE TRANSLATION ONLY: DELETE /api/admin/translations/:animeId/:locale
  if (adminItemMatch && method === 'DELETE') {
    const auth = await requireAdminSession(ctx);
    if (!auth.ok) return auth.response;

    if (!env.DB) {
      return jsonResponse({ success: false, error: 'Cloudflare D1 database not configured' }, 503, request);
    }

    const animeId = decodeURIComponent(adminItemMatch[1]).trim();
    const locale = normalizeTranslationLocale(decodeURIComponent(adminItemMatch[2]));
    if (!locale || locale === 'en') {
      return jsonResponse({ success: false, error: 'Invalid target locale.' }, 400, request);
    }

    try {
      await env.DB.prepare(
        'DELETE FROM anime_translations WHERE anime_id = ? AND locale = ?'
      )
        .bind(animeId, locale)
        .run();

      try {
        await env.DB.prepare(
          'DELETE FROM anime_synopsis_translations WHERE anime_id = ? AND lang = ?'
        )
          .bind(animeId, locale)
          .run();
      } catch {}

      const kvInvalidated = await invalidateAnimeKvCache(env, { animeIds: [animeId] });

      return jsonResponse(
        { success: true, deleted: { anime_id: animeId, locale } },
        200,
        request,
        withCacheInvalidatedHeader(kvInvalidated, { 'Cache-Control': 'no-store' })
      );
    } catch (err) {
      if (isMissingTranslationsTableError(err)) {
        return jsonResponse({ success: true, deleted: { anime_id: animeId, locale } }, 200, request);
      }
      return jsonResponse({ success: false, error: getErrorMessage(err) }, 500, request);
    }
  }

  return null;
}
