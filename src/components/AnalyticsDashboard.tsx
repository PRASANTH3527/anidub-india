import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Activity,
  Users,
  Eye,
  Clock,
  Globe,
  Smartphone,
  Monitor,
  Tablet,
  ExternalLink,
  RefreshCw,
  MapPin,
  TrendingUp,
  ArrowDownUp,
  MousePointerClick,
  Search,
  Languages,
  PlusCircle,
  BarChart3,
  Flame,
  Edit3,
  ShieldCheck,
  Share2,
  X,
  Film,
} from 'lucide-react';
import { cloudflareApi } from '../services/cloudflareApi';
import {
  calculateDevicePercentage,
  formatAnalyticsEventBadge,
  formatRelativeTimeAgo,
  normalizeCanonicalOttPlatform,
} from '../utils/analytics';

export type AnalyticsTimeframe = 'today' | '7d' | '30d' | '90d';

export interface AnalyticsDashboardProps {
  onNavigateHome?: () => void;
  onSelectAnimeSlug?: (slug: string) => void;
  onAddMissingAnimeTitle?: (missingTitle: string) => void;
  onPrefillAddAnime?: (prefilledTitle: string) => void;
  onJumpToDataHealth?: (filterKey?: string) => void;
  onJumpToDubsMatrix?: () => void;
  onNavigateTab?: (tab: 'health' | 'catalog' | 'franchises') => void;
  onOpenEditorForAnime?: (animeId: number, targetTab?: 'dubs' | 'identity') => void;
}

const TIMEFRAME_OPTIONS: Array<{ id: AnalyticsTimeframe; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
];

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  onSelectAnimeSlug,
  onAddMissingAnimeTitle,
  onPrefillAddAnime,
  onJumpToDubsMatrix,
  onOpenEditorForAnime,
}) => {
  const handleAddMissingAnime = onAddMissingAnimeTitle || onPrefillAddAnime;
  const [data, setData] = useState<any>(null);
  const [demandData, setDemandData] = useState<{
    tableReady: boolean;
    timeframe: string;
    missingSearches: Array<{
      queryText: string;
      searchCount: number;
      lastSearchedAt: string;
    }>;
    languageDemand: Array<{
      code: string;
      language: string;
      nativeName: string;
      eventCount: number;
      sharePercent: number;
    }>;
    totalLanguageDemandEvents: number;
    ottPerformance: Array<{
      platform: string;
      impressions: number;
      clicks: number;
      ctrPercent: number | null;
      ctrDisplay: string;
    }>;
    highDemandMissingDubs: Array<{
      anime_id: number;
      title: string;
      slug: string;
      poster_url: string | null;
      total_demand_events: number;
      detail_views: number;
      watchlist_adds: number;
      ott_clicks: number;
      translation_requests: number;
      verified_languages: string[];
      missing_languages: string[];
    }>;
  } | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [timeRange, setTimeRange] = useState<AnalyticsTimeframe>('30d');
  const [excludeBots, setExcludeBots] = useState<boolean>(true);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [dismissingQueries, setDismissingQueries] = useState<Record<string, boolean>>({});
  const [activeTrendIndex, setActiveTrendIndex] = useState<number | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const inFlightFilterKeyRef = useRef<string | null>(null);

  const fetchMetrics = useCallback(
    async (isBackground = false, force = false) => {
      const filterKey = `${timeRange}:${excludeBots ? '1' : '0'}`;
      if (!force && !isBackground && inFlightFilterKeyRef.current === filterKey) {
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      inFlightFilterKeyRef.current = filterKey;

      if (!isBackground) setLoading(true);
      else setRefreshing(true);

      try {
        const [result, demandRes] = await Promise.all([
          cloudflareApi.fetchAnalyticsDashboardDetailed(timeRange, excludeBots, {
            force,
            signal: controller.signal,
          }),
          cloudflareApi
            .fetchAdminDemandAnalytics(timeRange, excludeBots, {
              force,
              signal: controller.signal,
            })
            .catch(() => null),
        ]);

        if (controller.signal.aborted || result.aborted) {
          return;
        }

        if (demandRes) {
          setDemandData(demandRes);
        }

        if (result.ok && result.data) {
          setData(result.data);
          setErrorMessage(null);
          setLastRefreshedAt(new Date().toLocaleTimeString());
        } else {
          setErrorMessage(result.error || 'Failed to fetch Edge Analytics metrics.');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || controller.signal.aborted) {
          return;
        }
        setErrorMessage(err?.message || 'Unexpected error loading analytics.');
      } finally {
        if (abortControllerRef.current === controller) {
          inFlightFilterKeyRef.current = null;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [timeRange, excludeBots]
  );

  useEffect(() => {
    setActiveTrendIndex(null);
    void fetchMetrics(false, false);
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        inFlightFilterKeyRef.current = null;
      }
    };
  }, [fetchMetrics]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      void fetchMetrics(true, false);
    }, 60000);
    return () => clearInterval(interval);
  }, [autoRefresh, fetchMetrics]);

  const handleDismissMissingSearch = useCallback(
    async (queryText: string) => {
      const clean = String(queryText || '').trim();
      if (!clean) return;
      setDismissingQueries((prev) => ({ ...prev, [clean]: true }));
      // Optimistically remove from UI immediately
      setDemandData((prev) =>
        prev
          ? {
              ...prev,
              missingSearches: prev.missingSearches.filter((item) => item.queryText !== clean),
            }
          : prev
      );
      try {
        await cloudflareApi.dismissAdminMissingSearch(clean);
      } catch {
        // Reload if server call failed
        void fetchMetrics(true);
      } finally {
        setDismissingQueries((prev) => {
          const next = { ...prev };
          delete next[clean];
          return next;
        });
      }
    },
    [fetchMetrics]
  );

  const formatSeconds = (secs: number) => {
    if (!secs || secs <= 0) return '0s';
    const m = Math.floor(secs / 60);
    const s = Math.round(secs % 60);
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  const getDeviceIcon = (device: string) => {
    const d = (device || '').toLowerCase();
    if (d.includes('mobile')) return <Smartphone className="w-4 h-4 text-sky-400" />;
    if (d.includes('tablet')) return <Tablet className="w-4 h-4 text-purple-400" />;
    return <Monitor className="w-4 h-4 text-emerald-400" />;
  };

  const getProviderBadge = (provider: string, url?: string) => {
    const canonical = normalizeCanonicalOttPlatform(provider, url);
    const lower = canonical.toLowerCase();
    if (lower.includes('crunchyroll')) {
      return {
        name: canonical,
        color:
          'text-orange-600 dark:text-orange-400 bg-orange-500/15 border-orange-500/30',
      };
    }
    if (lower.includes('netflix')) {
      return {
        name: canonical,
        color: 'text-red-600 dark:text-red-400 bg-red-500/15 border-red-500/30',
      };
    }
    if (lower.includes('jiohotstar') || lower.includes('jiocinema') || lower.includes('hotstar')) {
      return {
        name: canonical,
        color: 'text-pink-600 dark:text-pink-400 bg-pink-500/15 border-pink-500/30',
      };
    }
    if (lower.includes('prime video') || lower.includes('anime times')) {
      return {
        name: canonical,
        color: 'text-sky-600 dark:text-sky-400 bg-sky-500/15 border-sky-500/30',
      };
    }
    if (lower.includes('youtube') || lower.includes('muse') || lower.includes('ani-one')) {
      return {
        name: canonical,
        color: 'text-rose-600 dark:text-rose-400 bg-rose-500/15 border-rose-500/30',
      };
    }
    if (lower.includes('bilibili')) {
      return {
        name: canonical,
        color: 'text-cyan-600 dark:text-cyan-400 bg-cyan-500/15 border-cyan-500/30',
      };
    }
    if (lower.includes('sony')) {
      return {
        name: canonical,
        color:
          'text-indigo-600 dark:text-indigo-400 bg-indigo-500/15 border-indigo-500/30',
      };
    }
    return {
      name: canonical,
      color: 'text-[var(--text-primary)] bg-[var(--bg-surface)] border-[var(--border-subtle)]',
    };
  };

  const getCountryFlag = (countryCode: string) => {
    const code = (countryCode || '').trim().toUpperCase();
    if (!code || code === 'UNKNOWN' || code === 'XX' || code.length !== 2) return '🌐';
    try {
      const codePoints = code
        .split('')
        .map((char) => 127397 + char.charCodeAt(0));
      return String.fromCodePoint(...codePoints);
    } catch {
      return '🌐';
    }
  };

  const formatShortUrl = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.replace(/^www\./, '');
      const pathAndQuery = `${parsed.pathname}${parsed.search}`;
      return `${host}${pathAndQuery.length > 48 ? `${pathAndQuery.slice(0, 48)}…` : pathAndQuery}`;
    } catch {
      return rawUrl;
    }
  };

  const topPagesList = Array.isArray(data?.topPages) ? data.topPages : [];
  const regionsList = Array.isArray(data?.regions) ? data.regions : [];
  const citiesList = Array.isArray(data?.cities) ? data.cities : [];
  const countriesList = Array.isArray(data?.countries) ? data.countries : [];
  const devicesList = Array.isArray(data?.devices) ? data.devices : [];
  const browsersList = Array.isArray(data?.browsers) ? data.browsers : [];
  const osList = Array.isArray(data?.os) ? data.os : [];
  const outboundList = Array.isArray(data?.outboundClicks) ? data.outboundClicks : [];
  const recentEventsList = Array.isArray(data?.recentEvents) ? data.recentEvents : [];
  const trendSeries: Array<{
    bucket: string;
    label: string;
    uniqueVisitors: number;
    pageviews: number;
  }> = Array.isArray(data?.trendSeries) ? data.trendSeries : [];
  const trendingAnimeList: Array<{
    animeId: number;
    title: string;
    slug: string;
    posterUrl: string | null;
    views: number;
    ottClicks: number;
    watchlistAdds: number;
  }> = Array.isArray(data?.trendingAnime) ? data.trendingAnime : [];
  const trafficSourcesList: Array<{
    source: string;
    count: number;
    sharePercent: number;
  }> = Array.isArray(data?.trafficSources) ? data.trafficSources : [];

  const totalDeviceVisitors = useMemo(() => {
    const sum = devicesList.reduce((acc: number, d: any) => acc + (Number(d.count) || 0), 0);
    return sum > 0 ? sum : Number(data?.uniqueVisitors) || 1;
  }, [devicesList, data?.uniqueVisitors]);

  const maxPageViews =
    topPagesList.length > 0
      ? Math.max(...topPagesList.map((p: any) => Number(p.views) || 1), 1)
      : 1;

  // Compute SVG geometry for Daily Visitors & Pageviews Trend Chart
  const trendChartGeometry = useMemo(() => {
    if (trendSeries.length === 0) return null;
    const width = 760;
    const height = 190;
    const padLeft = 36;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const maxValue = Math.max(
      4,
      ...trendSeries.map((pt) => Math.max(Number(pt.pageviews) || 0, Number(pt.uniqueVisitors) || 0))
    );

    const points = trendSeries.map((pt, idx) => {
      const x =
        trendSeries.length === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (trendSeries.length - 1)) * plotW;
      const pvY = padTop + plotH - ((Number(pt.pageviews) || 0) / maxValue) * plotH;
      const uvY = padTop + plotH - ((Number(pt.uniqueVisitors) || 0) / maxValue) * plotH;
      return {
        ...pt,
        idx,
        x,
        pvY,
        uvY,
      };
    });

    const pvLinePath = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.pvY.toFixed(1)}`)
      .join(' ');
    const pvAreaPath = `${pvLinePath} L${points[points.length - 1].x.toFixed(1)},${(
      padTop + plotH
    ).toFixed(1)} L${points[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;

    const uvLinePath = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.uvY.toFixed(1)}`)
      .join(' ');

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      maxValue,
      points,
      pvLinePath,
      pvAreaPath,
      uvLinePath,
    };
  }, [trendSeries]);

  const activeTrendPoint =
    trendChartGeometry &&
    activeTrendIndex !== null &&
    trendChartGeometry.points[activeTrendIndex]
      ? trendChartGeometry.points[activeTrendIndex]
      : trendChartGeometry?.points[trendChartGeometry.points.length - 1] || null;

  return (
    <div
      data-testid="edge-analytics-dashboard"
      className="space-y-6 pb-24 sm:pb-12 animate-fadeIn text-[var(--text-primary)]"
    >
      {/* 1. ANALYTICS HEADER & CONTROLS (Timeframe + Exclude Bots & Admin Toggle + Refresh) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-[var(--accent-primary)]" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg sm:text-xl font-black text-[var(--text-primary)] tracking-tight">
                Edge Analytics &amp; Content Demand
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                CLOUDFLARE D1 TELEMETRY
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
              Zero-PII visitor metrics, missing anime search demand, regional language affinity &amp; OTT CTR
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Time Range Selector (Today | 7D | 30D | 90D) */}
          <div
            data-testid="analytics-timeframe-selector"
            className="flex items-center bg-[var(--bg-elevated)] p-1 rounded-xl border border-[var(--border-subtle)]"
          >
            {TIMEFRAME_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                data-testid={`analytics-timeframe-${t.id}`}
                onClick={() => setTimeRange(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  timeRange === t.id
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Exclude Bots & Admin Toggle Pill (Default ON) */}
          <button
            type="button"
            data-testid="exclude-bots-admin-toggle"
            aria-pressed={excludeBots}
            onClick={() => setExcludeBots((prev) => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
              excludeBots
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
            }`}
            title="Exclude bot User-Agents, headless crawlers, and /admin session traffic across all metrics"
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Exclude Bots &amp; Admin: {excludeBots ? 'ON' : 'OFF'}</span>
          </button>

          {/* Auto-refresh toggle (default OFF, 60s interval) */}
          <button
            type="button"
            data-testid="analytics-auto-refresh-toggle"
            aria-pressed={autoRefresh}
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
              autoRefresh
                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
            }`}
            title="Auto-refresh every 60 seconds (default OFF to conserve D1 quota)"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                autoRefresh ? 'bg-sky-400 animate-ping' : 'bg-zinc-500'
              }`}
            />
            {autoRefresh ? 'Auto (60s)' : 'Paused'}
          </button>

          {/* Manual Refresh (bypasses 45s cache via ?force=1) */}
          <button
            type="button"
            data-testid="analytics-manual-refresh-btn"
            onClick={() => void fetchMetrics(true, true)}
            disabled={refreshing || loading}
            className="p-2 rounded-xl bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] transition-all disabled:opacity-50 cursor-pointer"
            title="Force Refresh Now"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-black uppercase tracking-wider text-rose-500">
              Edge Analytics Diagnostic Notice
            </p>
            <p className="text-sm text-[var(--text-primary)] font-medium">{errorMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => void fetchMetrics(false, true)}
            className="px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* 2. TOP 6 CORE KPI CARDS (Immediately below header) */}
      <div
        data-testid="core-kpi-cards-grid"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4"
      >
        {/* Live Users */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-emerald-500/25 relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Live Visitors
            </span>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {data?.liveUsersCount ?? 0}
          </div>
          <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-1">
            Active in last 3 mins
          </p>
        </div>

        {/* Unique Visitors */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Unique Visitors
            </span>
            <Users className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {(data?.uniqueVisitors ?? 0).toLocaleString()}
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            {(data?.totalSessions ?? 0).toLocaleString()} total sessions
          </p>
        </div>

        {/* Total Pageviews */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Total Pageviews
            </span>
            <Eye className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {(data?.totalPageviews ?? 0).toLocaleString()}
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            {data?.totalSessions > 0
              ? `${(data.totalPageviews / data.totalSessions).toFixed(1)} views / session`
              : '0 views / session'}
          </p>
        </div>

        {/* Avg Dwell Time */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Avg. Time on Page
            </span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {formatSeconds(data?.avgDurationSeconds ?? 0)}
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            Real engagement time
          </p>
        </div>

        {/* Avg Scroll Depth */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Avg. Scroll Depth
            </span>
            <ArrowDownUp className="w-4 h-4 text-purple-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {data?.avgScrollDepth ?? 0}%
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            Content consumption
          </p>
        </div>

        {/* Bounce Rate */}
        <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Bounce Rate
            </span>
            <MousePointerClick className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl sm:text-3xl font-black text-[var(--text-primary)]">
            {data?.bounceRatePercent ?? 0}%
          </div>
          <p className="text-[11px] text-[var(--text-secondary)] mt-1">
            Single-page sessions
          </p>
        </div>
      </div>

      {/* 3. DAILY VISITORS & PAGEVIEWS TREND CHART */}
      <div
        data-testid="visitors-pageviews-trend-card"
        className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[var(--accent-primary)]" />
              {timeRange === 'today'
                ? 'Hourly Visitors & Pageviews Trend (Today UTC)'
                : `Daily Visitors & Pageviews Trend (${timeRange.toUpperCase()})`}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Hover or tap any point to inspect Unique Visitors vs Pageviews over time
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-primary)]" />
              Pageviews
            </span>
            <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
              Unique Visitors
            </span>
            {activeTrendPoint && (
              <div className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-primary)]">
                <strong className="text-[var(--accent-primary)]">{activeTrendPoint.label}</strong>
                {' · '}
                <span>{activeTrendPoint.uniqueVisitors} visitors</span>
                {' · '}
                <span>{activeTrendPoint.pageviews} views</span>
              </div>
            )}
          </div>
        </div>

        {!trendChartGeometry ? (
          <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
            Loading traffic trend timeline...
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${trendChartGeometry.width} ${trendChartGeometry.height}`}
              className="w-full h-44 sm:h-52 select-none"
              role="img"
              aria-label="Visitors and Pageviews Trend Chart"
            >
              <defs>
                <linearGradient id="edgePvGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="var(--accent-primary)" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Horizontal Grid Lines */}
              {[0, 0.5, 1].map((ratio, idx) => {
                const y =
                  trendChartGeometry.padTop +
                  trendChartGeometry.plotH -
                  ratio * trendChartGeometry.plotH;
                const val = Math.round(ratio * trendChartGeometry.maxValue);
                return (
                  <g key={idx}>
                    <line
                      x1={trendChartGeometry.padLeft}
                      y1={y}
                      x2={trendChartGeometry.width - trendChartGeometry.padRight}
                      y2={y}
                      stroke="currentColor"
                      className="text-[var(--border-subtle)]"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    <text
                      x={trendChartGeometry.padLeft - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-[var(--text-secondary)] text-[10px] font-mono"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {/* Pageviews Shaded Area & Line */}
              <path d={trendChartGeometry.pvAreaPath} fill="url(#edgePvGradient)" />
              <path
                d={trendChartGeometry.pvLinePath}
                fill="none"
                stroke="var(--accent-primary)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Unique Visitors Line */}
              <path
                d={trendChartGeometry.uvLinePath}
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Interactive Points & X-Axis Labels */}
              {trendChartGeometry.points.map((pt, idx) => {
                const totalPts = trendChartGeometry.points.length;
                const labelStep = totalPts > 20 ? Math.ceil(totalPts / 8) : totalPts > 10 ? 2 : 1;
                const showLabel = idx % labelStep === 0 || idx === totalPts - 1;
                const isSelected = activeTrendPoint?.idx === idx;
                const sliceWidth =
                  totalPts > 1 ? trendChartGeometry.plotW / (totalPts - 1) : trendChartGeometry.plotW;

                return (
                  <g
                    key={pt.bucket}
                    onMouseEnter={() => setActiveTrendIndex(idx)}
                    onClick={() => setActiveTrendIndex(idx)}
                    className="cursor-pointer"
                  >
                    {isSelected && (
                      <line
                        x1={pt.x}
                        y1={trendChartGeometry.padTop}
                        x2={pt.x}
                        y2={trendChartGeometry.padTop + trendChartGeometry.plotH}
                        stroke="var(--accent-primary)"
                        strokeOpacity="0.4"
                        strokeWidth="1.5"
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.pvY}
                      r={isSelected ? 4.5 : 2.5}
                      fill="var(--accent-primary)"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.uvY}
                      r={isSelected ? 4.5 : 2.5}
                      fill="#38bdf8"
                    />
                    {showLabel && (
                      <text
                        x={pt.x}
                        y={trendChartGeometry.height - 8}
                        textAnchor="middle"
                        className="fill-[var(--text-secondary)] text-[10px] font-mono"
                      >
                        {pt.label}
                      </text>
                    )}
                    <rect
                      x={pt.x - sliceWidth / 2}
                      y={trendChartGeometry.padTop}
                      width={Math.max(12, sliceWidth)}
                      height={trendChartGeometry.plotH}
                      fill="transparent"
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* 4. TOP 10 TRENDING ANIME & TRAFFIC SOURCES / REFERRERS */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Top 10 Trending Anime */}
        <div
          data-testid="trending-anime-card"
          className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between space-y-4"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                <Film className="w-4 h-4 text-[var(--accent-primary)]" />
                Top 10 Trending Anime
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Most viewed &amp; engaged anime titles (detail views, library adds &amp; OTT clicks)
              </p>
            </div>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {timeRange.toUpperCase()}
            </span>
          </div>

          {trendingAnimeList.length === 0 ? (
            <div className="py-10 text-center px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                No anime detail views recorded in this window yet
              </p>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Views on <code className="font-mono">/anime/:slug</code> pages and OTT clicks appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
              {trendingAnimeList.map((anime, idx) => (
                <div
                  key={anime.animeId || anime.slug || idx}
                  className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 text-xs font-black text-[var(--text-secondary)] text-center shrink-0">
                      #{idx + 1}
                    </span>
                    {anime.posterUrl ? (
                      <img
                        src={anime.posterUrl}
                        alt={anime.title}
                        className="w-9 h-12 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0 bg-[var(--bg-surface)]"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-9 h-12 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 text-[10px] font-bold text-[var(--text-secondary)]">
                        TV
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
                        {anime.title}
                      </p>
                      <div className="flex items-center gap-2.5 text-[11px] text-[var(--text-secondary)] mt-0.5 flex-wrap">
                        <span>
                          <strong className="text-[var(--text-primary)]">{anime.views}</strong> views
                        </span>
                        <span>·</span>
                        <span>
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {anime.ottClicks}
                          </strong>{' '}
                          OTT clicks
                        </span>
                        {anime.watchlistAdds > 0 && (
                          <>
                            <span>·</span>
                            <span>
                              <strong className="text-sky-500">{anime.watchlistAdds}</strong> saves
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {(onOpenEditorForAnime || onSelectAnimeSlug) && (anime.animeId > 0 || anime.slug) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenEditorForAnime && anime.animeId > 0) {
                          onOpenEditorForAnime(anime.animeId, 'identity');
                        } else if (onSelectAnimeSlug) {
                          onSelectAnimeSlug(anime.slug || anime.title);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--accent-primary)]/15 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)] text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span className="hidden sm:inline">Inspect</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Traffic Sources / Referrers */}
        <div
          data-testid="traffic-sources-card"
          className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2 mb-1">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-sky-500" />
                  Traffic Sources &amp; Referrers
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Where visitors discover AniDub India (Direct, Google, Telegram, YouTube, Instagram)
                </p>
              </div>
            </div>

            {trafficSourcesList.length === 0 ? (
              <div className="py-10 text-center px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] mt-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  No referrer attribution data recorded yet
                </p>
              </div>
            ) : (
              <div className="space-y-3 mt-4">
                {trafficSourcesList.map((item) => (
                  <div key={item.source} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[var(--text-primary)]">{item.source}</span>
                      <span className="text-[var(--text-secondary)] font-mono">
                        {item.count.toLocaleString()} visits ({item.sharePercent.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-sky-500 transition-all duration-300"
                        style={{
                          width: `${Math.min(100, Math.max(item.count > 0 ? 4 : 0, item.sharePercent))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>Categorized from Referer &amp; UTM tags</span>
            <span className="font-bold text-[var(--text-primary)]">
              {(data?.uniqueVisitors ?? 0).toLocaleString()} total visitors
            </span>
          </div>
        </div>
      </div>

      {/* 5. HIGH-DEMAND MISSING DUBS (Real Catalog Languages Check) */}
      <div
        data-testid="high-demand-missing-dubs-card"
        className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <Flame className="w-4 h-4 text-rose-500" />
              High-Demand Missing Dubs (Tamil / Hindi / Telugu Priority)
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Popular catalog titles ranked by views, library saves &amp; OTT clicks that are still missing Tamil, Hindi, or Telugu in the live catalog
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 self-start sm:self-auto">
            {(demandData?.highDemandMissingDubs || []).length} Flagged Titles
          </span>
        </div>

        {!demandData?.highDemandMissingDubs || demandData.highDemandMissingDubs.length === 0 ? (
          <div className="py-6 text-center px-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              All high-demand titles currently have Tamil, Hindi &amp; Telugu dubs in the catalog
            </p>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              As users view anime pages and add titles to their watchlists, any title genuinely missing Tamil, Hindi, or Telugu in its catalog languages will surface here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {demandData.highDemandMissingDubs.slice(0, 6).map((item, idx) => (
              <div
                key={item.anime_id}
                data-testid={`high-demand-missing-dub-row-${item.anime_id}`}
                className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-black text-rose-500">#{idx + 1}</span>
                    <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate">
                      {item.title}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {item.missing_languages.map((lang) => (
                      <span
                        key={lang}
                        className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                      >
                        Missing {lang}
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    <strong className="text-[var(--text-primary)]">{item.total_demand_events}</strong>{' '}
                    demand signals ({item.detail_views} views · {item.watchlist_adds} saves ·{' '}
                    {item.ott_clicks} clicks)
                  </p>
                </div>

                {(onOpenEditorForAnime || onSelectAnimeSlug || onJumpToDubsMatrix) && (
                  <button
                    type="button"
                    data-testid={`edit-missing-dub-${item.anime_id}`}
                    onClick={() => {
                      if (onOpenEditorForAnime) {
                        onOpenEditorForAnime(item.anime_id, 'dubs');
                      } else if (onSelectAnimeSlug) {
                        onSelectAnimeSlug(item.slug || item.title);
                      } else if (onJumpToDubsMatrix) {
                        onJumpToDubsMatrix();
                      }
                    }}
                    className="px-2.5 py-2 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/30 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                    title={`Open ${item.title} in Dub Availability tab`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit Dubs</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 6. CONTENT DEMAND INTELLIGENCE GRID (Missing Searches, Language Demand, OTT CTR) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Card A: Most Searched Missing Anime (Zero-Result Search Queries) */}
        <div
          data-testid="demand-missing-searches-card"
          className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <Search className="w-4 h-4 text-amber-500" />
                  Most Searched Missing Anime
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Zero-result searches (≥4 chars, auto-hidden once added to catalog)
                </p>
              </div>
              <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                {timeRange.toUpperCase()}
              </span>
            </div>

            {!demandData?.missingSearches || demandData.missingSearches.length === 0 ? (
              <div className="py-8 text-center px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  No zero-result search queries recorded in this window
                </p>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  When users search for an anime not yet in D1, it appears here for 1-click addition.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pt-1.5 pr-1">
                {demandData.missingSearches.slice(0, 10).map((item, idx) => (
                  <div
                    key={`${item.queryText}-${idx}`}
                    className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate leading-snug">
                        &ldquo;{item.queryText}&rdquo;
                      </p>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {item.searchCount} {item.searchCount === 1 ? 'search' : 'searches'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid={`add-missing-anime-${idx}`}
                        onClick={() => handleAddMissingAnime?.(item.queryText)}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)] text-[var(--accent-primary)] hover:text-[var(--accent-on-primary)] border border-[var(--accent-primary)]/30 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                        title={`Pre-fill Add Anime form with "${item.queryText}"`}
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>+ Add to Catalog</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`dismiss-missing-anime-${idx}`}
                        disabled={Boolean(dismissingQueries[item.queryText])}
                        onClick={() => handleDismissMissingSearch(item.queryText)}
                        aria-label={`Dismiss missing search ${item.queryText}`}
                        title="Dismiss typo or irrelevant search term"
                        className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] hover:bg-rose-500/15 text-[var(--text-secondary)] hover:text-rose-500 border border-[var(--border-subtle)] hover:border-rose-500/30 inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card B: Regional Dub Language Demand */}
        <div
          data-testid="demand-language-card"
          className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <Languages className="w-4 h-4 text-[var(--accent-primary)]" />
                  Regional Dub Language Demand
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Share across Tamil, Hindi, Telugu, Malayalam, Kannada &amp; Bengali
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {(demandData?.languageDemand || []).map((lang) => (
                <div key={lang.code} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[var(--text-primary)]">
                      {lang.language}{' '}
                      <span className="text-[var(--text-secondary)] font-normal">
                        ({lang.nativeName})
                      </span>
                    </span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {lang.eventCount.toLocaleString()} ({lang.sharePercent.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(0, lang.sharePercent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
            <span>Total language filter &amp; view signals</span>
            <span className="font-bold text-[var(--text-primary)]">
              {(demandData?.totalLanguageDemandEvents || 0).toLocaleString()}
            </span>
          </div>
        </div>

        {/* Card C: OTT Performance & CTR */}
        <div
          data-testid="demand-ott-ctr-card"
          className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between space-y-4"
        >
          <div>
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-emerald-500" />
                  OTT Performance &amp; CTR
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Canonical platform outbound clicks vs. impressions
                </p>
              </div>
            </div>

            {!demandData?.ottPerformance || demandData.ottPerformance.length === 0 ? (
              <div className="py-8 text-center px-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  No OTT impression or click events in this window yet
                </p>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  CTR is computed automatically as <code className="font-mono">Clicks / Impressions × 100</code>.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {demandData.ottPerformance.map((ott) => (
                  <div
                    key={ott.platform}
                    className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[var(--text-primary)] truncate">
                        {ott.platform}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {ott.impressions.toLocaleString()} impressions · {ott.clicks.toLocaleString()} clicks
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-mono font-bold text-xs">
                        {ott.ctrDisplay}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 7. TOP PAGES & OTT PLATFORM OUTBOUND URLS */}
      {loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[...Array(2)].map((_, i) => (
            <div
              key={i}
              className="h-48 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-pulse"
            />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Top Pages with Dwell Time & Scroll Depth visible on all viewports */}
            <div className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-[var(--accent-primary)]" />
                    Top Pages &amp; Dwell Time
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Most visited public routes with average time on page and scroll depth
                  </p>
                </div>
              </div>

              {topPagesList.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)] py-8 text-center">
                  No pageviews recorded in this time window.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {topPagesList.map((page: any, idx: number) => {
                    const widthPct = Math.max(
                      6,
                      Math.round(((Number(page.views) || 0) / maxPageViews) * 100)
                    );
                    const isAnimeRoute = page.path?.startsWith('/anime/');

                    return (
                      <div
                        key={page.path || idx}
                        className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] relative overflow-hidden"
                      >
                        <div
                          className="absolute inset-y-0 left-0 bg-[var(--accent-primary)]/10 pointer-events-none transition-all duration-500"
                          style={{ width: `${widthPct}%` }}
                        />
                        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-black text-[var(--text-secondary)] flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate font-mono">
                                  {page.path}
                                </span>
                                {isAnimeRoute && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border border-[var(--accent-primary)]/30 shrink-0">
                                    Anime
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-end gap-3 sm:gap-4 shrink-0 text-right pl-8 sm:pl-0">
                            <div>
                              <span className="text-[10px] text-[var(--text-secondary)] block uppercase">
                                Avg Time
                              </span>
                              <span className="text-xs font-bold text-[var(--text-primary)]">
                                {formatSeconds(Number(page.avgTime) || 0)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] text-[var(--text-secondary)] block uppercase">
                                Scroll
                              </span>
                              <span className="text-xs font-bold text-[var(--text-primary)]">
                                {Number(page.avgScroll) || 0}%
                              </span>
                            </div>
                            <div className="min-w-[48px]">
                              <span className="text-[10px] text-[var(--text-secondary)] block uppercase">
                                Views
                              </span>
                              <span className="text-sm font-black text-[var(--text-primary)]">
                                {Number(page.views).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* OTT Platform Outbound URLs (Merged canonical URLs + Anime Title) */}
            <div className="lg:col-span-5 p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                    <ExternalLink className="w-4 h-4 text-emerald-500" />
                    OTT Platform Outbound URLs
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Canonicalized streaming links clicked by visitors
                  </p>
                </div>
              </div>

              {outboundList.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-10 text-center px-4">
                  <ExternalLink className="w-7 h-7 text-[var(--text-secondary)] opacity-50 mb-2" />
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    No outbound OTT clicks yet
                  </p>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Clicks on official streaming links in Anime Details are tracked automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {outboundList.map((item: any, idx: number) => {
                    const badge = getProviderBadge(item.provider, item.url);
                    return (
                      <div
                        key={`${item.url}-${idx}`}
                        className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.color}`}
                            >
                              {badge.name}
                            </span>
                            {item.animeTitle && (
                              <span className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                                {item.animeTitle}
                              </span>
                            )}
                          </div>
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={item.url}
                            className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] truncate block font-mono"
                          >
                            {formatShortUrl(item.url)}
                          </a>
                        </div>
                        <div className="text-right shrink-0 pl-2">
                          <span className="text-base font-black text-emerald-600 dark:text-emerald-400">
                            {item.clicks}
                          </span>
                          <span className="text-[10px] text-[var(--text-secondary)] block uppercase">
                            {Number(item.clicks) === 1 ? 'click' : 'clicks'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 8. GEOGRAPHY, DEVICES & REAL-TIME EVENT STREAM */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Regional Geography */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2 mb-1">
                  <MapPin className="w-4 h-4 text-rose-500" />
                  Regional Geography
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mb-4">
                  Cloudflare Edge region &amp; city attribution
                </p>

                {regionsList.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] py-8 text-center">
                    No regional session data yet
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {regionsList.slice(0, 7).map((item: any, idx: number) => {
                      const regionLabel = item.region || item.city || 'Unknown';
                      const countryLabel = item.country || 'Unknown';
                      return (
                        <div
                          key={`${countryLabel}-${regionLabel}-${idx}`}
                          className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-base shrink-0" title={countryLabel}>
                              {getCountryFlag(countryLabel)}
                            </span>
                            <div className="min-w-0">
                              <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate block">
                                {regionLabel}
                              </span>
                              <span className="text-[11px] text-[var(--text-secondary)] block">
                                {countryLabel === 'IN' ? 'India' : countryLabel}
                              </span>
                            </div>
                          </div>
                          <span className="text-xs font-black text-[var(--text-primary)] bg-[var(--bg-surface)] px-2.5 py-1 rounded-lg border border-[var(--border-subtle)]">
                            {item.count} {Number(item.count) === 1 ? 'visit' : 'visits'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {citiesList.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-[var(--border-subtle)]">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block mb-2">
                      Top Cities
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {citiesList.slice(0, 6).map((c: any, i: number) => (
                        <span
                          key={i}
                          className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] font-semibold"
                        >
                          {c.city || 'Unknown'}{' '}
                          <strong className="text-[var(--accent-primary)]">({c.count})</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {countriesList.length > 0 && (
                <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[11px] text-[var(--text-secondary)] uppercase font-bold flex items-center gap-1">
                    <Globe className="w-3.5 h-3.5" /> Top Countries:
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    {countriesList.slice(0, 4).map((c: any, i: number) => (
                      <span
                        key={i}
                        className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1"
                      >
                        {getCountryFlag(c.country)} {c.country || 'Unknown'} ({c.count})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Device & Platform Split */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
              <div>
                <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2 mb-1">
                  <Smartphone className="w-4 h-4 text-sky-500" />
                  Device &amp; Platform Split
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mb-3">
                  Unique visitors by form factor, browser, and OS
                </p>

                <div className="space-y-2">
                  {devicesList.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)] py-4 text-center">
                      No device telemetry yet
                    </p>
                  ) : (
                    devicesList.map((d: any, idx: number) => {
                      const pct = calculateDevicePercentage(
                        Number(d.count) || 0,
                        totalDeviceVisitors
                      );
                      return (
                        <div key={d.device || idx} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5 font-bold text-[var(--text-primary)] capitalize">
                              {getDeviceIcon(d.device)}
                              {d.device || 'Desktop'}
                            </span>
                            <span className="text-[var(--text-secondary)] font-mono">
                              {d.count} ({pct}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-[var(--bg-elevated)] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-sky-500 rounded-full transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--border-subtle)]">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block mb-2">
                    Browsers
                  </span>
                  <div className="space-y-1.5">
                    {browsersList.map((b: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-primary)] truncate">{b.browser}</span>
                        <span className="font-bold text-[var(--text-secondary)]">{b.count}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block mb-2">
                    Operating Systems
                  </span>
                  <div className="space-y-1.5">
                    {osList.map((o: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-primary)] truncate">{o.os}</span>
                        <span className="font-bold text-[var(--text-secondary)]">{o.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Live Action Feed (Human-readable badges, anime titles & relative timestamps) */}
            <div className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-500" />
                    Live Action Feed
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Real-time searches, filter changes &amp; OTT clicks
                  </p>
                </div>
                {lastRefreshedAt && (
                  <span className="text-[11px] text-[var(--text-secondary)] font-mono">
                    {lastRefreshedAt}
                  </span>
                )}
              </div>

              {recentEventsList.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-8 text-center">
                  <Activity className="w-6 h-6 text-[var(--text-secondary)] opacity-50 mb-2" />
                  <p className="text-xs text-[var(--text-secondary)]">
                    Waiting for custom interaction events...
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {recentEventsList.map((evt: any, idx: number) => {
                    const badge =
                      evt.badgeLabel && evt.badgeCategory
                        ? { label: evt.badgeLabel, category: evt.badgeCategory }
                        : formatAnalyticsEventBadge(evt.event_type, evt.target_id);
                    const relativeTime =
                      evt.relativeTime || formatRelativeTimeAgo(evt.created_at);

                    const badgeStyle =
                      badge.category === 'ott'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                        : badge.category === 'search'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                          : badge.category === 'filter'
                            ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30'
                            : 'bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border-[var(--accent-primary)]/30';

                    return (
                      <div
                        key={evt.id || idx}
                        className="p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeStyle}`}
                            >
                              {badge.label}
                            </span>
                            {evt.animeTitle && (
                              <span className="font-bold text-[var(--text-primary)] truncate">
                                {evt.animeTitle}
                              </span>
                            )}
                          </div>
                          {evt.target_id && (
                            <span className="text-[var(--text-secondary)] truncate block font-mono text-[11px]">
                              {evt.target_id.startsWith('http')
                                ? formatShortUrl(evt.target_id)
                                : evt.target_id}
                            </span>
                          )}
                        </div>
                        <div className="text-right shrink-0 space-y-0.5">
                          <span className="text-[11px] font-semibold text-[var(--text-primary)] block font-mono">
                            {relativeTime}
                          </span>
                          <span className="text-[10px] text-[var(--text-secondary)] block">
                            {evt.region && evt.region !== 'Unknown'
                              ? evt.region
                              : evt.city && evt.city !== 'Unknown'
                                ? evt.city
                                : evt.country || 'Unknown'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
