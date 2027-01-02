import { computeGenreDistributionFromCatalog } from './adminLegacyRestore';
import { findMissingPlatformLinksForRow } from './adminOpsPro';
import { isLiveCatalogEntry, isPendingSubmission, isPublicLiveRecord } from './moderationStatus';
import type { AdminFeedbackItem, AdminOverviewStats } from '../components/admin/types';

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '').replace(/"/g, '""');
  return `"${str}"`;
}

export function buildCatalogExportCsv(exportList: any[]): string {
  const headers = [
    'ID',
    'Title',
    'Slug',
    'Synopsis',
    'Poster URL',
    'Rating',
    'Release Year',
    'Status',
    'Type',
    'Studio',
    'Genres',
    'Languages',
    'Platforms',
    'Episodes',
    'Season',
    'Broadcast Day',
    'Broadcast Time',
    'season_episode_count',
    'official_source_url',
  ];

  const lines = [
    headers.join(','),
    ...(exportList || []).map((a) => {
      const langs = Array.isArray(a.languages)
        ? a.languages.filter(Boolean).join(' | ')
        : String(a.languages || '').replace(/,/g, ' | ');
      const genres = Array.isArray(a.genres)
        ? a.genres.filter(Boolean).join(' | ')
        : String(a.genres || '').replace(/,/g, ' | ');
      return [
        escapeCsvCell(a.id ?? ''),
        escapeCsvCell(a.title ?? ''),
        escapeCsvCell(a.slug ?? ''),
        escapeCsvCell(a.synopsis ?? a.description ?? ''),
        escapeCsvCell(a.cover_image ?? a.posterUrl ?? a.poster ?? a.image ?? ''),
        escapeCsvCell(a.rating ?? ''),
        escapeCsvCell(a.year ?? a.release_year ?? ''),
        escapeCsvCell(a.status ?? a.airing_status ?? 'Airing'),
        escapeCsvCell(a.type ?? 'TV Series'),
        escapeCsvCell(a.studio ?? ''),
        escapeCsvCell(genres),
        escapeCsvCell(langs),
        escapeCsvCell(a.platform ?? a.platforms ?? ''),
        escapeCsvCell(a.episodes_count ?? a.episodes ?? ''),
        escapeCsvCell(a.season ?? ''),
        escapeCsvCell(a.broadcast_day ?? ''),
        escapeCsvCell(a.broadcast_time ?? ''),
        escapeCsvCell(a.season_episode_count ?? ''),
        escapeCsvCell(a.official_source_url ?? a.watch_url ?? ''),
      ].join(',');
    }),
  ];

  return lines.join('\n');
}

function escapeSqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return `'${String(val).replace(/'/g, "''")}'`;
}

export function buildCatalogExportSql(exportList: any[]): string {
  const lines: string[] = [
    `-- AniDub India Cloudflare D1 SQL Catalog Dump (${new Date().toISOString()})`,
    'BEGIN TRANSACTION;',
  ];

  for (const a of exportList || []) {
    const langs = Array.isArray(a.languages)
      ? a.languages.filter(Boolean).join(', ')
      : String(a.languages || '');
    const genres = Array.isArray(a.genres)
      ? a.genres.filter(Boolean).join(', ')
      : String(a.genres || '');
    lines.push(
      `INSERT OR REPLACE INTO anime (id, title, slug, synopsis, cover_image, rating, year, status, type, studio, genres, languages, platform, episodes_count, is_published) VALUES (${escapeSqlLiteral(
        a.id
      )}, ${escapeSqlLiteral(a.title || '')}, ${escapeSqlLiteral(
        a.slug || ''
      )}, ${escapeSqlLiteral(a.synopsis || '')}, ${escapeSqlLiteral(
        a.cover_image || a.posterUrl || '/logo.png'
      )}, ${escapeSqlLiteral(Number(a.rating) || 8.5)}, ${escapeSqlLiteral(
        Number(a.year) || 2024
      )}, ${escapeSqlLiteral(a.status || 'Airing')}, ${escapeSqlLiteral(
        a.type || 'TV Series'
      )}, ${escapeSqlLiteral(a.studio || 'Unknown Studio')}, ${escapeSqlLiteral(
        genres
      )}, ${escapeSqlLiteral(langs)}, ${escapeSqlLiteral(
        a.platform || ''
      )}, ${escapeSqlLiteral(Number(a.episodes_count) || 12)}, ${
        a.is_published === 0 || a.is_published === false ? 0 : 1
      });`
    );
  }

  lines.push('COMMIT;');
  return lines.join('\n');
}

function hasAnyOttPlatformSignal(anime: any): boolean {
  if (!anime || typeof anime !== 'object') return false;
  if (typeof anime.platform === 'string' && anime.platform.trim() && anime.platform.trim() !== '[]') {
    return true;
  }
  if (Array.isArray(anime.platforms) && anime.platforms.some((p: any) => String(p || '').trim())) {
    return true;
  }
  const watchUrl = String(anime.watch_url ?? anime.watchUrl ?? anime.streamUrl ?? '').trim();
  if (watchUrl) return true;
  const rawPartners =
    anime.platforms_data ??
    anime.platformsData ??
    anime.streaming_partners ??
    anime.streamingPartners ??
    anime.watch_providers;
  if (Array.isArray(rawPartners) && rawPartners.length > 0) return true;
  if (typeof rawPartners === 'string') {
    const trimmed = rawPartners.trim();
    if (trimmed && trimmed !== '[]' && trimmed !== 'null') return true;
  }
  return false;
}

export interface OverviewDataHealthCounts {
  flaggedCount?: number;
  missingPlatformLinksCount?: number;
  unverifiedDubsCount?: number;
}

export function computeAdminOverviewStats(input: {
  cfStatus: any;
  fullAdminIndex: any[];
  catalogItems: any[];
  catalogTotalItems: number;
  pendingItems: any[];
  feedbackList: AdminFeedbackItem[];
  dataHealthCounts?: OverviewDataHealthCounts | null;
}): AdminOverviewStats {
  const {
    cfStatus,
    fullAdminIndex,
    catalogItems,
    catalogTotalItems,
    pendingItems,
    feedbackList,
    dataHealthCounts,
  } = input;
  const rawPool = fullAdminIndex.length > 0 ? fullAdminIndex : catalogItems;
  const sourcePool = (Array.isArray(rawPool) ? rawPool : []).filter(isLiveCatalogEntry);
  const filteredPending = (Array.isArray(pendingItems) ? pendingItems : []).filter(isPendingSubmission);

  const poolLanguageCounts: Record<string, number> = {
    Hindi: 0,
    Tamil: 0,
    Telugu: 0,
    Malayalam: 0,
    Kannada: 0,
    Bengali: 0,
    Unverified: 0,
  };

  let unverifiedCount = 0;
  let publishedCount = 0;
  let sourcePoolMissingOttCount = 0;

  for (const anime of sourcePool) {
    if (isPublicLiveRecord(anime)) {
      publishedCount++;
    }

    const langs = Array.isArray(anime?.languages)
      ? anime.languages.map((s: any) => String(s).trim()).filter(Boolean)
      : typeof anime?.languages === 'string' && anime.languages.trim()
        ? anime.languages
            .split(/[,|]/)
            .map((s: string) => s.trim())
            .filter(Boolean)
        : [];

    if (langs.length === 0) {
      unverifiedCount++;
      poolLanguageCounts.Unverified++;
    } else {
      for (const lang of langs) {
        const key = Object.keys(poolLanguageCounts).find(
          (k) => k.toLowerCase() === lang.toLowerCase()
        );
        if (key && key !== 'Unverified') {
          poolLanguageCounts[key] = (poolLanguageCounts[key] || 0) + 1;
        }
      }
    }

    if (!hasAnyOttPlatformSignal(anime) || findMissingPlatformLinksForRow(anime).length > 0) {
      sourcePoolMissingOttCount++;
    }
  }

  const d1Summary = cfStatus?.services?.d1;
  const serverPendingCount = Number(
    d1Summary?.pendingModerationCount ?? d1Summary?.pendingAnimeCount ?? 0
  );
  const resolvedPendingCount = Math.max(filteredPending.length, serverPendingCount);

  const serverPublishedCount = Number(
    d1Summary?.publishedAnimeCount ?? d1Summary?.activeAnimeCount ?? 0
  );
  const serverCatalogCount =
    d1Summary?.catalogAnimeCount !== undefined
      ? Number(d1Summary.catalogAnimeCount || 0)
      : serverPublishedCount > 0
        ? serverPublishedCount
        : Math.max(0, Number(d1Summary?.recordsCount || 0) - serverPendingCount);

  const totalCatalogRecords = Math.max(
    serverCatalogCount,
    Number(catalogTotalItems || 0),
    sourcePool.length
  );
  const resolvedPublished = Math.max(
    publishedCount,
    serverPublishedCount,
    totalCatalogRecords
  );

  const hasFullPoolLoaded =
    fullAdminIndex.length > 0 &&
    (totalCatalogRecords <= 0 || sourcePool.length >= Math.floor(totalCatalogRecords * 0.5));

  const serverLangCounts = d1Summary?.languageCounts;
  const serverLangSum =
    serverLangCounts && typeof serverLangCounts === 'object'
      ? Object.values(serverLangCounts).reduce<number>((sum, val) => sum + Math.max(0, Number(val) || 0), 0)
      : 0;
  const resolvedLanguageCounts: Record<string, number> =
    serverLangCounts && typeof serverLangCounts === 'object' && serverLangSum > 0
      ? {
          Hindi: Math.max(
            Math.max(0, Number(serverLangCounts.Hindi || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Hindi : 0
          ),
          Tamil: Math.max(
            Math.max(0, Number(serverLangCounts.Tamil || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Tamil : 0
          ),
          Telugu: Math.max(
            Math.max(0, Number(serverLangCounts.Telugu || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Telugu : 0
          ),
          Malayalam: Math.max(
            Math.max(0, Number(serverLangCounts.Malayalam || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Malayalam : 0
          ),
          Kannada: Math.max(
            Math.max(0, Number(serverLangCounts.Kannada || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Kannada : 0
          ),
          Bengali: Math.max(
            Math.max(0, Number(serverLangCounts.Bengali || 0)),
            hasFullPoolLoaded ? poolLanguageCounts.Bengali : 0
          ),
          ...(serverLangCounts.Marathi !== undefined ? { Marathi: Math.max(0, Number(serverLangCounts.Marathi || 0)) } : {}),
          ...(serverLangCounts.Gujarati !== undefined ? { Gujarati: Math.max(0, Number(serverLangCounts.Gujarati || 0)) } : {}),
          Unverified: Math.max(0, Number(serverLangCounts.Unverified ?? d1Summary?.unverifiedDubsCount ?? 0)),
        }
      : poolLanguageCounts;

  const openFeedbackCount = (feedbackList || []).filter(
    (f) => String(f.status || 'open').toLowerCase() !== 'resolved'
  ).length;

  const serverGenreCounts = d1Summary?.genreCounts;
  const hasServerGenreCounts =
    Boolean(serverGenreCounts) &&
    typeof serverGenreCounts === 'object' &&
    Object.values(serverGenreCounts).some((val) => Number(val) > 0);
  const resolvedGenreCounts = hasServerGenreCounts
    ? Object.fromEntries(
        Object.entries(serverGenreCounts as Record<string, unknown>).map(([k, v]) => [
          k,
          Math.max(0, Number(v) || 0),
        ])
      )
    : computeGenreDistributionFromCatalog(sourcePool, totalCatalogRecords || 1).genreCounts;

  const hasHealthUnverified =
    dataHealthCounts?.unverifiedDubsCount !== undefined &&
    Number.isFinite(Number(dataHealthCounts.unverifiedDubsCount));
  const hasServerUnverified =
    d1Summary?.unverifiedDubsCount !== undefined &&
    Number.isFinite(Number(d1Summary.unverifiedDubsCount));
  const resolvedUnverifiedDubs = hasHealthUnverified
    ? Math.max(0, Number(dataHealthCounts!.unverifiedDubsCount))
    : hasServerUnverified
      ? Math.max(0, Number(d1Summary.unverifiedDubsCount))
      : unverifiedCount;

  const hasHealthMissingOtt =
    dataHealthCounts?.missingPlatformLinksCount !== undefined &&
    Number.isFinite(Number(dataHealthCounts.missingPlatformLinksCount));
  const hasServerMissingOtt =
    d1Summary?.missingPlatformLinksCount !== undefined &&
    Number.isFinite(Number(d1Summary.missingPlatformLinksCount));

  const resolvedMissingPlatformLinks = hasHealthMissingOtt
    ? Math.max(0, Number(dataHealthCounts!.missingPlatformLinksCount))
    : hasFullPoolLoaded && hasServerMissingOtt
      ? Math.max(Number(d1Summary.missingPlatformLinksCount || 0), sourcePoolMissingOttCount)
      : hasFullPoolLoaded
        ? sourcePoolMissingOttCount
        : hasServerMissingOtt
          ? Math.max(0, Number(d1Summary.missingPlatformLinksCount))
          : sourcePool.length > 0
            ? sourcePoolMissingOttCount
            : 0;

  const resolvedVerifiedOttLinks = hasHealthMissingOtt || hasFullPoolLoaded
    ? Math.max(0, totalCatalogRecords - resolvedMissingPlatformLinks)
    : d1Summary?.verifiedOttLinksCount !== undefined &&
        Number.isFinite(Number(d1Summary.verifiedOttLinksCount))
      ? Math.max(0, Number(d1Summary.verifiedOttLinksCount))
      : Math.max(0, totalCatalogRecords - resolvedMissingPlatformLinks);

  const resolvedFlaggedHealthCount =
    dataHealthCounts?.flaggedCount !== undefined &&
    Number.isFinite(Number(dataHealthCounts.flaggedCount))
      ? Math.max(0, Number(dataHealthCounts.flaggedCount))
      : undefined;

  return {
    publishedAnimeCount: resolvedPublished,
    totalAnimeCount: totalCatalogRecords,
    pendingModerationCount: resolvedPendingCount,
    openFeedbackCount,
    totalFeedbackCount: Math.max(
      feedbackList.length,
      Number(d1Summary?.feedbackCount || 0)
    ),
    unverifiedDubsCount: resolvedUnverifiedDubs,
    verifiedOttLinksCount: resolvedVerifiedOttLinks,
    missingPlatformLinksCount: resolvedMissingPlatformLinks,
    flaggedHealthCount: resolvedFlaggedHealthCount,
    missingTranslationsCount: Number(d1Summary?.missingTranslationsCount ?? resolvedPublished),
    reviewsCount: Number(d1Summary?.reviewsCount || 0),
    reportsCount: Number(d1Summary?.reportsCount || 0),
    watchlistCount: Number(d1Summary?.watchlistCount || 0),
    d1Connected: Boolean(cfStatus?.services?.d1?.status === 'Connected' || cfStatus?.ok),
    d1LatencyMs: Number(d1Summary?.latencyMs || 12),
    languageCounts: resolvedLanguageCounts,
    genreCounts: resolvedGenreCounts,
  };
}

export function downloadTextBlob(content: string, filename: string, mimeType = 'text/csv;charset=utf-8;') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildFailedCsvRowsString(failed: Array<Record<string, string>>): string {
  if (!failed || failed.length === 0) return '';
  const headers = Array.from(new Set(failed.flatMap((r) => Object.keys(r))));
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [
    headers.join(','),
    ...failed.map((r) => headers.map((h) => esc(r[h])).join(',')),
  ].join('\n');
}

