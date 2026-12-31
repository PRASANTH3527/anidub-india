import { isApprovedOrigin } from '../../utils/auth';
import type { RateLimitKvLike } from '../../utils/rateLimiter';
import { redactErrorForServerLog } from '../../utils/securitySanitizer';

export interface D1MetaLike {
  last_row_id?: number;
  changes?: number;
}

export interface D1AllResultLike<T = Record<string, unknown>> {
  results?: T[];
  success?: boolean;
}

export interface D1PreparedStatementLike {
  bind: (...values: unknown[]) => D1PreparedStatementLike;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<D1AllResultLike<T>>;
  run: () => Promise<{ success?: boolean; meta?: D1MetaLike }>;
}

export interface D1DatabaseLike {
  prepare: (sql: string) => D1PreparedStatementLike;
  batch?: (statements: D1PreparedStatementLike[]) => Promise<unknown[]>;
}

export interface D1PreparedStatementInputLike {
  bind?: (...values: unknown[]) => D1PreparedStatementInputLike;
  first?: () => Promise<unknown>;
  all?: () => Promise<unknown>;
  run?: () => Promise<unknown>;
}

export interface D1DatabaseInputLike {
  prepare: (sql: string) => D1PreparedStatementInputLike;
  batch?: (statements: D1PreparedStatementInputLike[]) => Promise<unknown[]>;
}

export interface DurableObjectNamespaceLike {
  idFromName: (name: string) => unknown;
  get: (id: unknown) => { fetch: (request: Request) => Promise<Response> };
}

export interface KVNamespacePutOptions {
  expiration?: number;
  expirationTtl?: number;
  metadata?: unknown;
}

export interface KVNamespace {
  get<T = unknown>(key: string, type: 'json'): Promise<T | null>;
  get(key: string, type?: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: KVNamespacePutOptions): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface CloudflareEnv {
  DB: D1DatabaseLike | null;
  ANIDUB_CACHE?: KVNamespace | null;
  CHAT_ROOM?: DurableObjectNamespaceLike;
  ADMIN_EMAIL?: string;
  ADMIN_EMAILS?: string;
  ADMIN_USER_ID?: string;
  ADMIN_USER_IDS?: string;
  CLERK_SECRET_KEY?: string;
  CLERK_JWT_KEY?: string;
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
  VITE_CLERK_PUBLISHABLE_KEY?: string;
  CLERK_AUTHORIZED_PARTIES?: string;
  ALLOWED_ORIGINS?: string;
  IMGBB_API_KEY?: string;
  OMDB_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  ENVIRONMENT?: string;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  RATE_LIMIT_KV?: RateLimitKvLike | null;
  AI?: {
    run: (model: string, input: Record<string, unknown>) => Promise<any>;
  } | null;
}

export type CloudflareEnvInput = Omit<CloudflareEnv, 'DB'> & {
  DB?: D1DatabaseLike | D1DatabaseInputLike | null;
};

export type PagesFunction<T = CloudflareEnvInput> = (context: {
  request: Request;
  env: T;
  params?: Record<string, string>;
  waitUntil?: (promise: Promise<unknown>) => void;
}) => Promise<Response> | Response;

export type JsonResponder = (
  data: unknown,
  status?: number,
  reqArg?: Request,
  extraHeaders?: Record<string, string>
) => Response;

export interface RouteContext {
  request: Request;
  env: CloudflareEnv;
  url: URL;
  path: string;
  method: string;
  jsonResponse: JsonResponder;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export const D1_DATABASE_ID = '75f053ab-5b44-4d48-abf8-b3a357a89426';

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function isMissingColumnError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return msg.includes('no such column') || msg.includes('has no column named');
}

export function isSchemaMissingError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('no such table') ||
    msg.includes('no such column') ||
    msg.includes('has no column named')
  );
}

export function isD1QuotaError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('rows read') ||
    msg.includes('daily limit') ||
    msg.includes('exceeded') ||
    msg.includes('quota') ||
    msg.includes('free tier') ||
    msg.includes('resource exhausted') ||
    msg.includes('too many requests') ||
    msg.includes('7403') ||
    msg.includes('7429')
  );
}

interface WrappedLazyD1 extends D1DatabaseLike {
  __rawDb?: D1DatabaseLike;
}

interface WrappedLazyStmt extends D1PreparedStatementLike {
  __rawStmt?: D1PreparedStatementLike;
  __recreateRawStmt?: () => D1PreparedStatementLike;
}

export function unwrapRawD1(db: D1DatabaseLike): D1DatabaseLike {
  let current = db as WrappedLazyD1;
  while (current && current.__rawDb) {
    current = current.__rawDb as WrappedLazyD1;
  }
  return current;
}

/**
 * Wraps a D1 database binding so zero runtime DDL / PRAGMA statements execute
 * on normal migrated read/write requests, while transparently running `ensureSchemaFn`
 * and retrying once if an unmigrated test fixture throws `no such table` / `no such column`.
 */
export function withLazySchemaRecovery(
  db: D1DatabaseLike,
  ensureSchemaFn: (rawDb: D1DatabaseLike) => Promise<void>
): D1DatabaseLike {
  const rawDb = unwrapRawD1(db);

  const createWrappedStmt = (
    sql: string,
    rawStmt: D1PreparedStatementLike,
    boundValues: unknown[] | null
  ): WrappedLazyStmt => {
    const recreateRawStmt = (): D1PreparedStatementLike => {
      const fresh = rawDb.prepare(sql);
      return boundValues ? fresh.bind(...boundValues) : fresh;
    };

    const wrapper: WrappedLazyStmt = {
      __rawStmt: rawStmt,
      __recreateRawStmt: recreateRawStmt,
      bind(...values: unknown[]) {
        const nextRaw = rawStmt.bind(...values);
        return createWrappedStmt(sql, nextRaw, values);
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        try {
          return await rawStmt.first<T>();
        } catch (err) {
          if (!isSchemaMissingError(err)) throw err;
          await ensureSchemaFn(rawDb);
          return await recreateRawStmt().first<T>();
        }
      },
      async all<T = Record<string, unknown>>(): Promise<D1AllResultLike<T>> {
        try {
          return await rawStmt.all<T>();
        } catch (err) {
          if (!isSchemaMissingError(err)) throw err;
          await ensureSchemaFn(rawDb);
          return await recreateRawStmt().all<T>();
        }
      },
      async run(): Promise<{ success?: boolean; meta?: D1MetaLike }> {
        try {
          return await rawStmt.run();
        } catch (err) {
          if (!isSchemaMissingError(err)) throw err;
          await ensureSchemaFn(rawDb);
          return await recreateRawStmt().run();
        }
      },
    };
    return wrapper;
  };

  const wrappedDb: WrappedLazyD1 = {
    __rawDb: rawDb,
    prepare(sql: string): D1PreparedStatementLike {
      return createWrappedStmt(sql, rawDb.prepare(sql), null);
    },
    ...(typeof rawDb.batch === 'function'
      ? {
          async batch(statements: D1PreparedStatementLike[]): Promise<unknown[]> {
            const unwrapStmts = (recreate: boolean) =>
              statements.map((s) => {
                const ws = s as WrappedLazyStmt;
                if (recreate && typeof ws.__recreateRawStmt === 'function') {
                  return ws.__recreateRawStmt();
                }
                return ws.__rawStmt || s;
              });
            try {
              return await rawDb.batch!(unwrapStmts(false));
            } catch (err) {
              if (!isSchemaMissingError(err)) throw err;
              await ensureSchemaFn(rawDb);
              return await rawDb.batch!(unwrapStmts(true));
            }
          },
        }
      : {}),
  };

  return wrappedDb;
}

const ensuredAppSettingsDbs = new WeakSet<D1DatabaseLike>();

/**
 * Self-healing D1 initializer for `app_settings`.
 * Guarantees `no such table: app_settings` can never occur in production or preview
 * environments even if migrations have not yet been manually applied.
 */
export async function ensureAppSettingsTable(
  db: D1DatabaseLike | null | undefined
): Promise<void> {
  if (!db) return;
  if (ensuredAppSettingsDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS app_settings (
        setting_key TEXT PRIMARY KEY,
        setting_value TEXT NOT NULL,
        updated_by TEXT,
        updated_at TEXT DEFAULT (datetime('now'))
      )`
    )
    .run();
  ensuredAppSettingsDbs.add(db);
}

const ensuredAnimeReportsDbs = new WeakSet<D1DatabaseLike>();

const ANIME_REPORTS_EXTRA_COLUMNS: ReadonlyArray<{ name: string; definition: string }> = [
  { name: 'issue_types', definition: 'TEXT' },
  { name: 'affected_season', definition: 'TEXT' },
  { name: 'affected_language', definition: 'TEXT' },
  { name: 'description', definition: 'TEXT' },
  { name: 'official_source_url', definition: 'TEXT' },
  { name: 'reporter_user_id', definition: 'TEXT' },
  { name: 'resolved_at', definition: 'TEXT' },
];

/**
 * Self-healing D1 initializer for `anime_reports`.
 * Guarantees `no such table: anime_reports` (and missing structured columns on older
 * 0005-migrated instances) can never occur in production or preview environments.
 */
export async function ensureAnimeReportsTable(
  db: D1DatabaseLike | null | undefined
): Promise<void> {
  if (!db) return;
  if (ensuredAnimeReportsDbs.has(db)) return;

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS anime_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        anime_id TEXT NOT NULL,
        anime_title TEXT NOT NULL,
        issue_type TEXT NOT NULL,
        issue_types TEXT,
        affected_season TEXT,
        affected_language TEXT,
        description TEXT,
        details TEXT,
        official_source_url TEXT,
        reporter_user_id TEXT,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT DEFAULT (datetime('now')),
        resolved_at TEXT
      )`
    )
    .run();

  try {
    const info = await db.prepare('PRAGMA table_info(anime_reports)').all<{ name?: string }>();
    const existingCols = new Set(
      (info?.results || []).map((col) => String(col.name || '').toLowerCase())
    );
    for (const col of ANIME_REPORTS_EXTRA_COLUMNS) {
      if (!existingCols.has(col.name)) {
        try {
          await db
            .prepare(`ALTER TABLE anime_reports ADD COLUMN ${col.name} ${col.definition}`)
            .run();
        } catch {
          // Ignore duplicate column races across concurrent workers
        }
      }
    }
  } catch {
    // PRAGMA inspection is best-effort for minimal mock DBs
  }

  ensuredAnimeReportsDbs.add(db);
}

const upgradedDubMatrixConstraintDbs = new WeakSet<D1DatabaseLike>();

/**
 * Self-healing D1 schema upgrade for legacy `anime_dub_matrix` tables whose
 * original CHECK constraint predates migration `008_dub_matrix_statuses.sql`.
 * Copies all existing rows into `anime_dub_matrix_v2` before swapping tables.
 */
export async function upgradeLegacyDubMatrixStatusConstraint(
  db: D1DatabaseLike | null | undefined
): Promise<void> {
  if (!db) return;
  const rawDb = unwrapRawD1(db);
  if (upgradedDubMatrixConstraintDbs.has(rawDb)) return;

  await rawDb
    .prepare(
      `CREATE TABLE IF NOT EXISTS anime_dub_matrix_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        anime_id TEXT NOT NULL,
        season_number INTEGER NOT NULL DEFAULT 1,
        language_code TEXT NOT NULL,
        platform_name TEXT NOT NULL DEFAULT 'Crunchyroll',
        region TEXT NOT NULL DEFAULT 'IN',
        dubbed_episodes INTEGER DEFAULT 0,
        total_episodes INTEGER DEFAULT 0,
        availability_status TEXT NOT NULL DEFAULT 'available'
          CHECK (availability_status IN ('available', 'partial', 'ongoing', 'coming_soon', 'unverified', 'discontinued')),
        source_url TEXT,
        evidence_note TEXT,
        verified_at TEXT,
        verified_by TEXT,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now')),
        UNIQUE(anime_id, season_number, language_code, platform_name, region)
      )`
    )
    .run();

  await rawDb
    .prepare(
      `INSERT OR IGNORE INTO anime_dub_matrix_v2 (
        id, anime_id, season_number, language_code, platform_name, region,
        dubbed_episodes, total_episodes, availability_status, source_url,
        evidence_note, verified_at, verified_by, created_at, updated_at
      )
      SELECT
        id, anime_id, season_number, language_code, platform_name, region,
        dubbed_episodes, total_episodes, availability_status, source_url,
        evidence_note, verified_at, verified_by, created_at, updated_at
      FROM anime_dub_matrix`
    )
    .run();

  await rawDb.prepare('DROP TABLE anime_dub_matrix').run();
  await rawDb.prepare('ALTER TABLE anime_dub_matrix_v2 RENAME TO anime_dub_matrix').run();
  await rawDb
    .prepare(
      'CREATE INDEX IF NOT EXISTS idx_dub_matrix_anime ON anime_dub_matrix(anime_id, season_number)'
    )
    .run();
  await rawDb
    .prepare(
      'CREATE INDEX IF NOT EXISTS idx_dub_matrix_lang ON anime_dub_matrix(language_code, availability_status)'
    )
    .run();

  upgradedDubMatrixConstraintDbs.add(rawDb);
}

/**
 * Masks a Telegram Bot Token so the raw secret is never exposed in API responses or UI.
 */
export function maskTelegramToken(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

/**
 * Masks a Telegram Chat/Channel ID for safe status confirmation in the Admin UI.
 */
export function maskTelegramChatId(chatId: string): string {
  const clean = String(chatId || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `${clean.slice(0, 3)}••••${clean.slice(-2)}`;
}

/**
 * Converts Telegram Bot API error responses into clear, actionable human-readable messages
 * without leaking any bot token or sensitive URL segment.
 */
export function formatTelegramApiError(
  httpStatus: number,
  description?: string | null
): string {
  const rawDesc = String(description || '')
    .replace(/bot\d+:[A-Za-z0-9_-]{10,}/gi, 'bot[REDACTED]')
    .trim();
  const lower = rawDesc.toLowerCase();

  if (
    httpStatus === 401 ||
    lower.includes('unauthorized') ||
    (httpStatus === 404 && lower === 'not found')
  ) {
    return 'Invalid Telegram Bot Token (401 Unauthorized). Double-check the token from @BotFather and save again.';
  }

  if (
    lower.includes("bot can't initiate conversation") ||
    lower.includes('bot was blocked by the user') ||
    lower.includes('user is deactivated')
  ) {
    return 'Telegram rejected the message: open your bot in Telegram and tap /start first (or unblock the bot), then retry.';
  }

  if (lower.includes('chat not found')) {
    return 'Telegram Chat / Channel ID not found. Verify your numeric Chat ID (via @userinfobot), tap /start on your bot for personal chats, or add the bot as an Admin for channels/groups.';
  }

  if (
    lower.includes('bot is not a member') ||
    lower.includes('need administrator rights') ||
    lower.includes('not enough rights') ||
    lower.includes('have no rights to send a message')
  ) {
    return 'Your bot does not have permission to post in that chat or channel. Add the bot as an Administrator with message posting rights and retry.';
  }

  if (rawDesc) {
    return `Telegram API error: ${rawDesc}`;
  }

  return `Telegram API returned HTTP ${httpStatus}. Check your Bot Token and Chat ID and try again.`;
}

export async function resolveTelegramCredentials(
  env: CloudflareEnv
): Promise<{ token: string; chatId: string; source: 'env' | 'd1' | 'none' }> {
  const envToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const envChatId = String(env.TELEGRAM_CHAT_ID || '').trim();
  let d1Token = '';
  let d1ChatId = '';

  if (env.DB) {
    try {
      await ensureAppSettingsTable(env.DB);
      const res = await env.DB.prepare(
        "SELECT setting_key, setting_value FROM app_settings WHERE setting_key IN ('telegram_bot_token', 'telegram_chat_id')"
      ).all<{ setting_key?: string; setting_value?: string }>();
      for (const row of res?.results || []) {
        if (row.setting_key === 'telegram_bot_token' && row.setting_value) {
          d1Token = String(row.setting_value).trim();
        }
        if (row.setting_key === 'telegram_chat_id' && row.setting_value) {
          d1ChatId = String(row.setting_value).trim();
        }
      }
    } catch {
      // Fail safely back to env variables if D1 is transiently unavailable
    }
  }

  const token = d1Token || envToken;
  const chatId = d1ChatId || envChatId;
  const source: 'env' | 'd1' | 'none' =
    d1Token || d1ChatId ? 'd1' : envToken || envChatId ? 'env' : 'none';

  return { token, chatId, source };
}

export async function sendTelegramAlert(
  env: CloudflareEnv,
  text: string,
  photoUrl?: string
): Promise<void> {
  const { token, chatId } = await resolveTelegramCredentials(env);
  if (!token || !chatId) return;
  try {
    if (photoUrl && (photoUrl.startsWith('http://') || photoUrl.startsWith('https://'))) {
      const pRes = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          photo: photoUrl,
          caption: text.slice(0, 1024),
          parse_mode: 'HTML',
        }),
      });
      if (pRes.ok) return;
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4096),
        parse_mode: 'HTML',
      }),
    });

    if (!res.ok) {
      const plainText = text.replace(/<[^>]*>/g, '');
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: plainText.slice(0, 4096),
        }),
      });
    }
  } catch (err) {
    console.error('Telegram notification error:', err);
  }
}

export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export const PAGE_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self' 'sha256-yyFgEW1EhM+GaTsZEk+v3WdggPh0DesKKuE/nzowdEw=' https://cdn.jsdelivr.net https://*.clerk.accounts.dev https://clerk.anidub-india-a1y.pages.dev https://cdn.protect.clerk.com https://*.clerk.com https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; connect-src 'self' https: wss:; frame-src 'self' https://*.clerk.accounts.dev https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.youtube.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export function buildStandardSecurityHeaders(kind: 'api' | 'page' = 'api'): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy':
      kind === 'page' ? PAGE_CONTENT_SECURITY_POLICY : API_CONTENT_SECURITY_POLICY,
  };
}

export function withSecurityHeaders(response: Response, kind: 'api' | 'page' = 'page'): Response {
  const headers = new Headers(response.headers);
  const defaults = buildStandardSecurityHeaders(kind);
  for (const [key, value] of Object.entries(defaults)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function safeInternalErrorResponse(
  jsonResponse: JsonResponder,
  request: Request | undefined,
  err: unknown,
  contextLabel: string,
  extraBody?: Record<string, unknown>
): Response {
  console.error(`[${contextLabel}]`, redactErrorForServerLog(err));
  return jsonResponse(
    {
      success: false,
      error: 'Internal server error',
      ...(extraBody || {}),
    },
    500,
    request,
    { 'Cache-Control': 'no-store' }
  );
}

export function buildJsonResponse(
  data: unknown,
  status = 200,
  request?: Request,
  extraHeaders?: Record<string, string>,
  env?: CloudflareEnv
): Response {
  const origin = request ? request.headers.get('Origin') || request.headers.get('origin') || '' : '';
  const allowed = origin === '' || isApprovedOrigin(origin, env);

  const resolvedOrigin = allowed && origin ? origin : 'https://anidub.in';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Upgrade, Connection, x-device-id',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Origin': resolvedOrigin,
    ...buildStandardSecurityHeaders('api'),
    ...(extraHeaders || {}),
  };

  return new Response(JSON.stringify(data), {
    status,
    headers,
  });
}

export function createJsonResponder(
  defaultRequest?: Request | Record<string, string>,
  env?: CloudflareEnv
): JsonResponder {
  const reqObj = defaultRequest instanceof Request ? defaultRequest : undefined;
  return (data, status = 200, reqArg, extraHeaders) =>
    buildJsonResponse(data, status, reqArg ?? reqObj, extraHeaders, env);
}
