/**
 * Zero-Dependency In-Memory Request Deduplicator & Stale-While-Revalidate Client Cache
 *
 * Ensures:
 * 1. Concurrent requests for the same key share a single in-flight Promise.
 * 2. Tab switches (Explore <-> Schedule <-> Hub) within TTL cost 0 D1 reads and 0 Pages Functions calls.
 * 3. Instant cache invalidation when user or admin mutations occur.
 */

export const CACHE_TTLS = {
  EXPLORE_MS: 60_000,         // 60s
  SCHEDULE_MS: 300_000,       // 5m
  PULSE_MS: 30_000,          // 30s
  ARENA_MS: 45_000,          // 45s
  PUBLIC_PROFILE_MS: 30_000, // 30s
  FEED_MS: 30_000,           // 30s
  CATALOG_INDEX_MS: 300_000, // 5m
  CATALOG_SUMMARY_MS: 300_000, // 5m
  ANIME_DETAIL_MS: 180_000,  // 3m
} as const;

export interface QueryCacheOptions {
  ttlMs?: number;
  swrMs?: number;
  forceRefresh?: boolean;
}

interface CacheRecord<T = unknown> {
  data: T;
  freshUntil: number;
  staleUntil: number;
  updatedAt: number;
}

export class QueryCacheService {
  private entries = new Map<string, CacheRecord<any>>();
  private inFlight = new Map<string, Promise<any>>();

  /**
   * Executes `fetcher` with automatic in-flight Promise deduplication and TTL + SWR caching.
   */
  public async fetchDeduped<T>(
    key: string,
    fetcher: () => Promise<T>,
    options: QueryCacheOptions = {}
  ): Promise<T> {
    const ttlMs = options.ttlMs ?? CACHE_TTLS.EXPLORE_MS;
    const swrMs = options.swrMs ?? ttlMs;
    const forceRefresh = Boolean(options.forceRefresh);
    const now = Date.now();

    if (!forceRefresh) {
      const existing = this.entries.get(key);
      if (existing) {
        if (now <= existing.freshUntil) {
          return existing.data as T;
        }
        if (now <= existing.staleUntil) {
          // Stale-while-revalidate: trigger background refresh if not already running
          if (!this.inFlight.has(key)) {
            void this.runAndStore(key, fetcher, ttlMs, swrMs).catch(() => {});
          }
          return existing.data as T;
        }
      }

      const pending = this.inFlight.get(key);
      if (pending) {
        return pending as Promise<T>;
      }
    } else {
      // When forceRefresh is requested, still share an already in-flight refresh if one exists
      const pending = this.inFlight.get(key);
      if (pending) {
        return pending as Promise<T>;
      }
    }

    return this.runAndStore(key, fetcher, ttlMs, swrMs);
  }

  private runAndStore<T>(
    key: string,
    fetcher: () => Promise<T>,
    ttlMs: number,
    swrMs: number
  ): Promise<T> {
    const promise = (async () => {
      try {
        const result = await fetcher();
        if (ttlMs > 0) {
          const completedAt = Date.now();
          this.entries.set(key, {
            data: result,
            freshUntil: completedAt + ttlMs,
            staleUntil: completedAt + ttlMs + Math.max(0, swrMs),
            updatedAt: completedAt,
          });
        }
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  public get<T>(key: string): T | undefined {
    const existing = this.entries.get(key);
    if (!existing) return undefined;
    if (Date.now() > existing.staleUntil) {
      this.entries.delete(key);
      return undefined;
    }
    return existing.data as T;
  }

  public set<T>(key: string, data: T, ttlMs: number = CACHE_TTLS.EXPLORE_MS, swrMs?: number): void {
    const now = Date.now();
    const effectiveSwr = swrMs ?? ttlMs;
    this.entries.set(key, {
      data,
      freshUntil: now + ttlMs,
      staleUntil: now + ttlMs + Math.max(0, effectiveSwr),
      updatedAt: now,
    });
  }

  public invalidate(key: string): void {
    this.entries.delete(key);
    this.inFlight.delete(key);
  }

  public invalidatePrefix(prefixes: string | string[]): void {
    const list = Array.isArray(prefixes) ? prefixes : [prefixes];
    for (const key of Array.from(this.entries.keys())) {
      if (list.some((prefix) => key.startsWith(prefix))) {
        this.entries.delete(key);
      }
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (list.some((prefix) => key.startsWith(prefix))) {
        this.inFlight.delete(key);
      }
    }
  }

  public invalidateAll(): void {
    this.entries.clear();
    this.inFlight.clear();
  }

  public getStats(): { entryCount: number; inFlightCount: number } {
    return {
      entryCount: this.entries.size,
      inFlightCount: this.inFlight.size,
    };
  }
}

export const queryCache = new QueryCacheService();
