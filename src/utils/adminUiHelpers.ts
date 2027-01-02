export type ModerationSubTabKey = 'all' | 'pending' | 'feedback' | 'reports';

/**
 * Splits raw pipe-delimited, comma-delimited, or dot-delimited OTT platform
 * strings (or streaming partner arrays) into clean, deduplicated pill labels.
 */
export function splitPlatformTags(
  raw: unknown,
  fallbackPartners?: Array<{ name?: string | null; platform?: string | null }> | null
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  const pushTag = (candidate: unknown) => {
    const cleaned = String(candidate ?? '').trim();
    if (!cleaned || cleaned === '[]' || cleaned === 'null') return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(cleaned);
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') {
        for (const part of item.split(/[|,]/)) pushTag(part);
      } else if (item && typeof item === 'object') {
        const obj = item as { name?: unknown; platform?: unknown };
        pushTag(obj.name ?? obj.platform);
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    for (const part of raw.split(/\s*(?:\||,|·)\s*/)) {
      pushTag(part);
    }
  }

  if (out.length === 0 && Array.isArray(fallbackPartners)) {
    for (const p of fallbackPartners) {
      if (p && typeof p === 'object') {
        pushTag(p.name ?? p.platform);
      }
    }
  }

  return out;
}

/**
 * Formats singular/plural metric units cleanly (e.g. "view" vs "views",
 * "OTT click" vs "OTT clicks", "save" vs "saves").
 */
export function formatMetricUnit(
  count: number,
  singular: string,
  plural: string = `${singular}s`
): string {
  return Number(count) === 1 ? singular : plural;
}

/**
 * Resolves the moderation sub-tab from URL query parameters (`?tab=moderation&sub=...`)
 * while preserving backward compatibility with legacy `?tab=pending` and `?tab=feedback`.
 */
export function parseModerationSubTabParam(
  subParam: string | null | undefined,
  tabParam?: string | null | undefined
): ModerationSubTabKey {
  const cleanSub = String(subParam || '').trim().toLowerCase();
  if (cleanSub === 'reports') return 'reports';
  if (cleanSub === 'feedback') return 'feedback';
  if (cleanSub === 'pending') return 'pending';
  if (cleanSub === 'all') return 'all';

  const cleanTab = String(tabParam || '').trim().toLowerCase();
  if (cleanTab === 'feedback') return 'feedback';
  if (cleanTab === 'reports') return 'reports';
  return 'pending';
}

export interface AdminUrlStateInput {
  tab: string;
  sub?: ModerationSubTabKey;
  q?: string;
  status?: string;
  lang?: string;
  sort?: string;
  page?: number;
}

export function buildAdminUrl(input: AdminUrlStateInput): string {
  const params = new URLSearchParams();
  const normalizedTab =
    input.tab === 'pending' || input.tab === 'feedback' ? 'moderation' : input.tab;
  if (normalizedTab && normalizedTab !== 'overview') params.set('tab', normalizedTab);
  if (normalizedTab === 'moderation' && input.sub && input.sub !== 'all') {
    params.set('sub', input.sub);
  }
  if (input.q) params.set('q', input.q);
  if (input.status && input.status !== 'All') params.set('status', input.status);
  if (input.lang && input.lang !== 'All') params.set('lang', input.lang);
  if (input.sort && input.sort !== 'id_desc') params.set('sort', input.sort);
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const qs = params.toString();
  return qs ? `/admin?${qs}` : '/admin';
}

export function resolveAdminRouteState(
  pathname: string,
  search: string
): { tab: string; sub?: ModerationSubTabKey } | null {
  if (pathname === '/admin/analytics') return { tab: 'analytics' };
  if (pathname !== '/admin') return null;
  const params = new URLSearchParams(search);
  const tabParam = params.get('tab');
  if (
    tabParam &&
    tabParam !== 'dubs' &&
    tabParam !== 'activity_log' &&
    tabParam !== 'recycle_bin' &&
    tabParam !== 'editor'
  ) {
    if (tabParam === 'pending' || tabParam === 'feedback' || tabParam === 'moderation') {
      return { tab: 'moderation', sub: parseModerationSubTabParam(params.get('sub'), tabParam) };
    }
    return { tab: tabParam };
  }
  return { tab: 'overview' };
}
