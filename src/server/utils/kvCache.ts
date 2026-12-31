/**
 * Cloudflare Workers KV Cache utilities for AniDub India public read endpoints.
 *
 * Uses the `ANIDUB_CACHE` KV namespace binding to serve hot public reads
 * (catalog list, airing schedule, and individual anime detail pages) directly
 * from KV with a 1-hour TTL (`expirationTtl: 3600`), dramatically reducing
 * Cloudflare D1 read volume while auto-invalidating on every Admin mutation.
 *
 * Every KV operation is guarded with optional chaining and try/catch so missing
 * bindings or transient KV errors silently fall back to D1 without breaking any route.
 */

import type { CloudflareEnv } from '../routes/shared';

export const KV_CACHE_TTL_SECONDS = 3600;

export const KV_KEY_CATALOG = 'cache:catalog';
export const KV_KEY_CATALOG_INDEX = 'cache:catalog:index';
export const KV_KEY_CATALOG_SUMMARY = 'cache:catalog:summary';
export const KV_KEY_SCHEDULE = 'cache:schedule';
export const KV_KEY_CATALOG_QUERY_VERSION = 'cache:catalog:qver';
export const KV_KEY_HOME_PREVIEW = 'cache:seo:home_preview';
export const KV_SEO_TTL_SECONDS = 21600; // 6 hours

export const KV_CATALOG_VARIANT_KEYS = [
  KV_KEY_CATALOG,
  KV_KEY_CATALOG_INDEX,
  KV_KEY_CATALOG_SUMMARY,
  'cache:catalog:p1:l12:summary',
  'cache:catalog:p1:l24',
  'cache:catalog:p1:l24:summary',
] as const;

export async function getCatalogQueryVersion(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE'> | null | undefined
): Promise<string> {
  if (!env?.ANIDUB_CACHE) return '0';
  try {
    const raw = await env.ANIDUB_CACHE.get(KV_KEY_CATALOG_QUERY_VERSION, 'text');
    const clean = typeof raw === 'string' ? raw.trim() : '';
    return clean || '0';
  } catch {
    return '0';
  }
}

export async function bumpCatalogQueryVersion(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE'> | null | undefined
): Promise<void> {
  if (!env?.ANIDUB_CACHE) return;
  try {
    await env.ANIDUB_CACHE.put(KV_KEY_CATALOG_QUERY_VERSION, String(Date.now()), {
      expirationTtl: 86400 * 7,
    });
  } catch {
    // Silent fallback
  }
}

export function withCacheInvalidatedHeader(
  invalidated: boolean,
  headers?: Record<string, string>
): Record<string, string> {
  if (!invalidated) {
    return headers ? { ...headers } : {};
  }
  return {
    ...(headers || {}),
    'X-Cache-Invalidated': 'true',
  };
}

export function getCatalogKvKey(
  page: number,
  limit: number,
  wantsSummary: boolean
): string | null {
  if (page === 1 && limit === 12 && !wantsSummary) {
    return KV_KEY_CATALOG;
  }
  if (page === 1 && limit === 12 && wantsSummary) {
    return 'cache:catalog:p1:l12:summary';
  }
  if (page === 1 && limit === 24 && !wantsSummary) {
    return 'cache:catalog:p1:l24';
  }
  if (page === 1 && limit === 24 && wantsSummary) {
    return 'cache:catalog:p1:l24:summary';
  }
  return null;
}

export function getAnimeDetailKvKey(idOrSlug: string | number): string {
  return `cache:anime:${String(idOrSlug).trim().toLowerCase()}`;
}

export async function kvGetJson<T>(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE'> | null | undefined,
  key: string
): Promise<T | null> {
  if (!key) return null;
  try {
    const value = await env?.ANIDUB_CACHE?.get<T>(key, 'json');
    return value ?? null;
  } catch {
    return null;
  }
}

export async function kvPutJson(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE'> | null | undefined,
  key: string,
  value: unknown,
  expirationTtl: number = KV_CACHE_TTL_SECONDS
): Promise<void> {
  if (!key || !env?.ANIDUB_CACHE) return;
  try {
    await env.ANIDUB_CACHE.put(key, JSON.stringify(value), { expirationTtl });
  } catch {
    // Silent fallback — never break requests if KV write fails
  }
}

export async function kvDeleteKeys(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE'> | null | undefined,
  keys: ReadonlyArray<string | null | undefined>
): Promise<boolean> {
  if (!env?.ANIDUB_CACHE) return false;
  const uniqueKeys = Array.from(
    new Set(
      keys
        .map((k) => (typeof k === 'string' ? k.trim() : ''))
        .filter(Boolean)
    )
  );
  if (uniqueKeys.length === 0) return false;

  let deletedCount = 0;
  try {
    await Promise.all(
      uniqueKeys.map(async (key) => {
        try {
          await env.ANIDUB_CACHE?.delete(key);
          deletedCount += 1;
        } catch {
          // Ignore individual key delete errors
        }
      })
    );
  } catch {
    // Silent fallback
  }
  return deletedCount > 0;
}

export interface InvalidateAnimeKvOptions {
  animeIds?: ReadonlyArray<string | number | null | undefined>;
  slugs?: ReadonlyArray<string | null | undefined>;
  resolveFromDb?: boolean;
}

/**
 * Deletes catalog, schedule, and specific anime detail keys from `ANIDUB_CACHE`.
 * When `animeIds` are provided and `env.DB` is available, also resolves the corresponding
 * canonical numeric IDs and slugs (in chunks of 40) so both `cache:anime:<id>` and
 * `cache:anime:<slug>` are purged together.
 *
 * Returns `true` when at least one KV key was deleted, `false` when `ANIDUB_CACHE` is
 * unavailable or every delete failed.
 */
export async function invalidateAnimeKvCache(
  env: Pick<CloudflareEnv, 'ANIDUB_CACHE' | 'DB'> | null | undefined,
  options?: InvalidateAnimeKvOptions
): Promise<boolean> {
  if (!env?.ANIDUB_CACHE) return false;

  const keysToDelete = new Set<string>([
    ...KV_CATALOG_VARIANT_KEYS,
    KV_KEY_SCHEDULE,
    KV_KEY_HOME_PREVIEW,
  ]);

  const rawIdentifiers: string[] = [];
  for (const idVal of options?.animeIds || []) {
    if (idVal === null || idVal === undefined) continue;
    const clean = String(idVal).trim();
    if (!clean) continue;
    keysToDelete.add(getAnimeDetailKvKey(clean));
    rawIdentifiers.push(clean);
  }

  for (const slugVal of options?.slugs || []) {
    if (!slugVal) continue;
    const clean = String(slugVal).trim();
    if (!clean) continue;
    keysToDelete.add(getAnimeDetailKvKey(clean));
    rawIdentifiers.push(clean);
  }

  // Best-effort indexed lookup in D1 to resolve paired id <-> slug keys
  if (options?.resolveFromDb !== false && env.DB && rawIdentifiers.length > 0) {
    const uniqueLookups = Array.from(new Set(rawIdentifiers));
    const numericIds = uniqueLookups
      .filter((v) => /^\d+$/.test(v))
      .map((v) => Number(v))
      .filter((n) => Number.isSafeInteger(n) && n > 0);
    const slugLookups = uniqueLookups
      .filter((v) => !/^\d+$/.test(v))
      .map((v) => v.toLowerCase());
    const CHUNK_SIZE = 40;

    for (let offset = 0; offset < numericIds.length; offset += CHUNK_SIZE) {
      const chunk = numericIds.slice(offset, offset + CHUNK_SIZE);
      try {
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = await env.DB.prepare(
          `SELECT id, slug FROM anime WHERE id IN (${placeholders})`
        )
          .bind(...chunk)
          .all<{ id?: string | number | null; slug?: string | null }>();
        for (const row of rows?.results || []) {
          if (row.id !== null && row.id !== undefined && String(row.id).trim()) {
            keysToDelete.add(getAnimeDetailKvKey(row.id));
          }
          if (typeof row.slug === 'string' && row.slug.trim()) {
            keysToDelete.add(getAnimeDetailKvKey(row.slug));
          }
        }
      } catch {
        // Safe no-op if D1 lookup fails
      }
    }

    for (let offset = 0; offset < slugLookups.length; offset += CHUNK_SIZE) {
      const chunk = slugLookups.slice(offset, offset + CHUNK_SIZE);
      try {
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = await env.DB.prepare(
          `SELECT id, slug FROM anime WHERE LOWER(slug) IN (${placeholders})`
        )
          .bind(...chunk)
          .all<{ id?: string | number | null; slug?: string | null }>();
        for (const row of rows?.results || []) {
          if (row.id !== null && row.id !== undefined && String(row.id).trim()) {
            keysToDelete.add(getAnimeDetailKvKey(row.id));
          }
          if (typeof row.slug === 'string' && row.slug.trim()) {
            keysToDelete.add(getAnimeDetailKvKey(row.slug));
          }
        }
      } catch {
        // Safe no-op if D1 lookup fails
      }
    }
  }

  await bumpCatalogQueryVersion(env);
  return kvDeleteKeys(env, Array.from(keysToDelete));
}
