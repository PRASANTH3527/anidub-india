import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as handleApiRequest } from '../functions/api/[[route]]';
import {
  ALLOWED_SYNOPSIS_TRANSLATION_LANGS,
  DAILY_SYNOPSIS_TRANSLATION_CAP,
  isAllowedSynopsisTranslationLang,
  sanitizeGeminiSynopsisOutput,
} from '../src/server/routes/translationRoutes';
import {
  PREFERRED_DUB_LANGUAGE_OPTIONS,
  normalizePreferredDubLanguage,
  preferredDubLanguageToLocaleCode,
  readPreferredDubLanguage,
  writePreferredDubLanguage,
} from '../src/utils/languages';

const ROOT_DIR = process.cwd();

function createSqliteD1Adapter(db: DatabaseSync) {
  return {
    prepare(sql: string) {
      const bound: unknown[] = [];
      const stmt = db.prepare(sql);
      const runner = {
        bind(...values: unknown[]) {
          bound.length = 0;
          bound.push(...values);
          return runner;
        },
        async first<T = Record<string, unknown>>() {
          const row = stmt.get(...(bound as any[]));
          return (row ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          const rows = stmt.all(...(bound as any[]));
          return { results: rows as T[] };
        },
        async run() {
          const info = stmt.run(...(bound as any[]));
          return {
            success: true,
            meta: {
              changes: Number(info.changes ?? 0),
              last_row_id: Number(info.lastInsertRowid ?? 0),
            },
          };
        },
      };
      return runner;
    },
  };
}

function createMigratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  const migrationsDir = path.join(ROOT_DIR, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  db.prepare(
    `INSERT INTO anime (id, title, slug, synopsis, cover_image, banner_image, languages, platform, year, rating, type, status, is_published, popularity)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    201,
    'Jujutsu Kaisen',
    'jujutsu-kaisen',
    'Yuji Itadori swallows a cursed talisman—the finger of Ryomen Sukuna—and becomes the host of a powerful curse.',
    'https://cdn.anidub.in/jjk.jpg',
    'https://cdn.anidub.in/jjk-banner.jpg',
    'Hindi, Tamil, Telugu',
    'Crunchyroll',
    2020,
    8.9,
    'TV Series',
    'Ongoing',
    1,
    980
  );
  return db;
}

test('Preferred dub language defaults to English for new users/guests, preserves saved regional preferences, and supports all 7 options', () => {
  assert.deepEqual(
    PREFERRED_DUB_LANGUAGE_OPTIONS.map((o) => o.label),
    ['English (Default)', 'Tamil', 'Hindi', 'Telugu', 'Malayalam', 'Kannada', 'Bengali']
  );

  // Empty storage (new user or guest) MUST default to 'English' (never 'Tamil')
  const memoryStore = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => memoryStore.get(key) ?? null,
    setItem: (key: string, val: string) => {
      memoryStore.set(key, val);
    },
  };

  assert.equal(readPreferredDubLanguage(mockStorage), 'English');
  assert.equal(preferredDubLanguageToLocaleCode(readPreferredDubLanguage(mockStorage)), 'en');

  // Existing user who previously saved 'Tamil' or 'Hindi' keeps their preference
  writePreferredDubLanguage('Tamil', mockStorage);
  assert.equal(readPreferredDubLanguage(mockStorage), 'Tamil');
  assert.equal(preferredDubLanguageToLocaleCode(readPreferredDubLanguage(mockStorage)), 'ta');

  writePreferredDubLanguage('Hindi', mockStorage);
  assert.equal(readPreferredDubLanguage(mockStorage), 'Hindi');
  assert.equal(preferredDubLanguageToLocaleCode(readPreferredDubLanguage(mockStorage)), 'hi');

  // Selecting 'English (Default)' normalizes and stores 'English' -> 'en'
  writePreferredDubLanguage('English (Default)', mockStorage);
  assert.equal(readPreferredDubLanguage(mockStorage), 'English');
  assert.equal(normalizePreferredDubLanguage('English (Default)'), 'English');
  assert.equal(preferredDubLanguageToLocaleCode('English'), 'en');
});

test('Allowlist & output sanitizer helpers validate supported regional languages and strip quotes/markdown', () => {
  assert.deepEqual(ALLOWED_SYNOPSIS_TRANSLATION_LANGS, ['ta', 'hi', 'te', 'ml', 'kn', 'bn']);
  assert.equal(DAILY_SYNOPSIS_TRANSLATION_CAP, 250);

  for (const lang of ['ta', 'hi', 'te', 'ml', 'kn', 'bn', 'TA', ' hi ']) {
    assert.equal(isAllowedSynopsisTranslationLang(lang), true);
  }
  for (const invalid of ['en', 'fr', 'ja', '', 'malayalam']) {
    assert.equal(isAllowedSynopsisTranslationLang(invalid), false);
  }

  assert.equal(
    sanitizeGeminiSynopsisOutput('```text\n"யூஜி இடாடோரி ஒரு சபிக்கப்பட்ட விரலை விழுங்குகிறான்."\n```'),
    'யூஜி இடாடோரி ஒரு சபிக்கப்பட்ட விரலை விழுங்குகிறான்.'
  );
  assert.equal(
    sanitizeGeminiSynopsisOutput('Translation: **युजी इतादोरी** एक शापित उंगली निगल लेता है।'),
    'युजी इतादोरी एक शापित उंगली निगल लेता है।'
  );
});

test('POST /api/anime/:id/translate-synopsis enforces allowlist, serves D1 cache with 0 API cost, guards 250/day quota, and caches fresh Gemini translations', async () => {
  const db = createMigratedDb();
  const d1 = createSqliteD1Adapter(db);
  const today = new Date().toISOString().slice(0, 10);

  const originalFetch = globalThis.fetch;
  let geminiApiCallCount = 0;
  let lastGeminiPrompt = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.includes('generativelanguage.googleapis.com')) {
      geminiApiCallCount += 1;
      const bodyObj = init?.body ? JSON.parse(String(init.body)) : {};
      lastGeminiPrompt = bodyObj?.contents?.[0]?.parts?.[0]?.text || '';
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '"யூஜி இடாடோரி ரியோமென் சுகுனாவின் சபிக்கப்பட்ட விரலை விழுங்கி, ஒரு சக்திவாய்ந்த சாபத்தின் உறைவிடமாக மாறுகிறான்."',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return originalFetch(input as any, init);
  }) as typeof fetch;

  try {
    // 1. Invalid language code must return HTTP 400
    const badLangRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'fr' }),
      }),
      env: { DB: d1, GEMINI_API_KEY: 'test-server-key' },
    } as any);
    assert.equal(badLangRes.status, 400);
    assert.equal(geminiApiCallCount, 0);

    // 2. Missing GEMINI_API_KEY on cache miss returns HTTP 503 cleanly
    const missingKeyRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'ta' }),
      }),
      env: { DB: d1 },
    } as any);
    assert.equal(missingKeyRes.status, 503);
    assert.equal(geminiApiCallCount, 0);

    // 3. Cache miss with valid GEMINI_API_KEY calls Gemini, strips quotes, saves to D1, and increments ai_usage_daily
    const freshRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'ta' }),
      }),
      env: { DB: d1, GEMINI_API_KEY: 'test-server-key' },
    } as any);
    assert.equal(freshRes.status, 200);
    const freshJson = (await freshRes.json()) as any;
    assert.equal(freshJson.success, true);
    assert.equal(freshJson.cached, false);
    assert.equal(freshJson.lang, 'ta');
    assert.equal(
      freshJson.translatedText,
      'யூஜி இடாடோரி ரியோமென் சுகுனாவின் சபிக்கப்பட்ட விரலை விழுங்கி, ஒரு சக்திவாய்ந்த சாபத்தின் உறைவிடமாக மாறுகிறான்.'
    );
    assert.equal(geminiApiCallCount, 1);
    assert.match(lastGeminiPrompt, /Jujutsu Kaisen/);
    assert.match(lastGeminiPrompt, /Tamil/);

    // Verify D1 row and ai_usage_daily counter
    const usageRow = db
      .prepare('SELECT request_count FROM ai_usage_daily WHERE usage_date = ?')
      .get(today) as { request_count: number } | undefined;
    assert.equal(usageRow?.request_count, 1);

    // 4. Step A (Cache Hit — 0 API Cost): Calling again for 'ta' returns cached: true without calling Gemini or incrementing quota
    const cachedRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'ta' }),
      }),
      env: { DB: d1, GEMINI_API_KEY: 'test-server-key' },
    } as any);
    assert.equal(cachedRes.status, 200);
    const cachedJson = (await cachedRes.json()) as any;
    assert.equal(cachedJson.cached, true);
    assert.equal(cachedJson.translatedText, freshJson.translatedText);
    assert.equal(geminiApiCallCount, 1, 'Cache hit must not call Gemini');

    const usageAfterCacheHit = db
      .prepare('SELECT request_count FROM ai_usage_daily WHERE usage_date = ?')
      .get(today) as { request_count: number } | undefined;
    assert.equal(usageAfterCacheHit?.request_count, 1, 'Cache hit must not increment ai_usage_daily');

    // 5. Step B (Daily Quota Guard): When ai_usage_daily reaches 250, uncached language ('hi') returns HTTP 429
    db.prepare('UPDATE ai_usage_daily SET request_count = 250 WHERE usage_date = ?').run(today);

    const quotaRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'hi' }),
      }),
      env: { DB: d1, GEMINI_API_KEY: 'test-server-key' },
    } as any);
    assert.equal(quotaRes.status, 429);
    const quotaJson = (await quotaRes.json()) as any;
    assert.equal(quotaJson.error, 'Daily translation limit reached. Showing original synopsis.');
    assert.equal(geminiApiCallCount, 1, 'Quota guard must block Gemini call');

    // Even when daily quota is reached, already-cached 'ta' still succeeds with 0 cost!
    const cachedDuringQuotaRes = await handleApiRequest({
      request: new Request('https://anidub.in/api/anime/201/translate-synopsis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: 'ta' }),
      }),
      env: { DB: d1, GEMINI_API_KEY: 'test-server-key' },
    } as any);
    assert.equal(cachedDuringQuotaRes.status, 200);
    const cachedDuringQuotaJson = (await cachedDuringQuotaRes.json()) as any;
    assert.equal(cachedDuringQuotaJson.cached, true);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('ProfileView & AnimeDetailPage wire Preferred dub language auto-translation, 1-tap pills, inline Translating to {Language}..., and Show original badge', () => {
  const profileViewSource = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/ProfileView.tsx'),
    'utf8'
  );
  assert.ok(profileViewSource.includes('readPreferredDubLanguage'));
  assert.ok(profileViewSource.includes('writePreferredDubLanguage'));
  assert.ok(profileViewSource.includes('English (Default)'));
  assert.ok(profileViewSource.includes('auto-translate anime synopses'));

  const detailPageSource = fs.readFileSync(
    path.join(ROOT_DIR, 'src/components/AnimeDetailPage.tsx'),
    'utf8'
  );

  assert.ok(detailPageSource.includes('data-testid="synopsis-language-strip"'));
  for (const label of ['English', 'தமிழ்', 'हिन्दी', 'తెలుగు', 'മലയാളം', 'ಕನ್ನಡ', 'বাংলা']) {
    assert.ok(detailPageSource.includes(label), `Missing language pill label: ${label}`);
  }
  assert.ok(detailPageSource.includes('Translated ·'));
  assert.ok(detailPageSource.includes('Show original'));
  assert.ok(detailPageSource.includes('Translating to {targetLocalizedEnglishName}...'));
  assert.ok(detailPageSource.includes('data-testid="synopsis-translation-retry-btn"'));
  assert.ok(detailPageSource.includes('translateAnimeSynopsis'));
  assert.ok(detailPageSource.includes('readPreferredDubLanguage'));

  // Security check: GEMINI_API_KEY must never appear in client components or client services
  const clientApiSource = fs.readFileSync(
    path.join(ROOT_DIR, 'src/services/cloudflareApi.ts'),
    'utf8'
  );
  assert.equal(detailPageSource.includes('GEMINI_API_KEY'), false);
  assert.equal(clientApiSource.includes('GEMINI_API_KEY'), false);
});
