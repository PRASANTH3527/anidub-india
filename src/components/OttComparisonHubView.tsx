import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  calculateSubscriptionCoverage,
} from '../utils/ottHub';
import {
  computeBestValueOttRecommendation,
  getIndianOttPriceInfo,
} from '../utils/ottOptimizer';
import { classifyPlatformDubCut } from '../utils/dubCutTrust';
import { DUB_HUB_LANGUAGES } from '../utils/dubHubs';

export interface OttComparisonHubViewProps {
  catalogList: any[];
  onNavigateHub: (path: string) => void;
  onBackToCatalog: () => void;
}

const COMPARISON_PLATFORMS = [
  {
    id: 'Crunchyroll',
    slug: 'crunchyroll',
    hubPath: '/ott/crunchyroll',
    tagline: 'Largest simulcast & catalog Indian regional dub library.',
  },
  {
    id: 'Netflix',
    slug: 'netflix',
    hubPath: '/ott/netflix',
    tagline: 'High-profile anime originals & movies with Hindi/Tamil/Telugu tracks.',
  },
  {
    id: 'JioHotstar',
    slug: 'jiohotstar',
    hubPath: '/ott/jiohotstar',
    tagline: 'Blockbuster shonen & select free-tier dubbed anime streams.',
  },
  {
    id: 'Prime Video',
    slug: 'prime-video',
    hubPath: '/ott/prime-video',
    tagline: 'Movies, exclusives & popular Hindi/Tamil/Telugu catalog dubs.',
  },
  {
    id: 'Muse India',
    slug: 'muse-india',
    hubPath: '/ott/muse-india',
    tagline: 'Free official YouTube simulcasts in Hindi, Tamil & Telugu.',
  },
  {
    id: 'Sony LIV',
    slug: 'sonyliv',
    hubPath: '/ott/sonyliv',
    tagline: 'Curated dubbed anime series & family favorites in India.',
  },
] as const;

export const OttComparisonHubView: React.FC<OttComparisonHubViewProps> = ({
  catalogList,
  onNavigateHub,
  onBackToCatalog,
}) => {
  const seoYear = String(new Date().getFullYear());
  const [selectedLang, setSelectedLang] = useState<string>('All');
  const [selectedBundle, setSelectedBundle] = useState<string[]>(['Crunchyroll', 'Muse India']);

  const toggleBundleOtt = (id: string) => {
    setSelectedBundle((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const bestValueRec = useMemo(
    () =>
      computeBestValueOttRecommendation(catalogList, selectedLang, {
        excludePurelyUpcoming: true,
      }),
    [catalogList, selectedLang]
  );

  const bundleCoverage = useMemo(
    () =>
      calculateSubscriptionCoverage(catalogList, selectedBundle, selectedLang, {
        excludePurelyUpcoming: true,
      }),
    [catalogList, selectedBundle, selectedLang]
  );

  const bundleMonthlyTotal = useMemo(() => {
    return selectedBundle.reduce((sum, id) => {
      const info = getIndianOttPriceInfo(id);
      return sum + (info ? info.monthlyPriceInr : 0);
    }, 0);
  }, [selectedBundle]);

  const platformRows = useMemo(() => {
    return COMPARISON_PLATFORMS.map((meta) => {
      const priceInfo = getIndianOttPriceInfo(meta.id);
      const coverage = calculateSubscriptionCoverage(catalogList, [meta.id], selectedLang, {
        excludePurelyUpcoming: true,
      });
      const cutBadge = classifyPlatformDubCut(meta.id);
      const monthlyPriceInr = priceInfo?.monthlyPriceInr ?? 0;
      const costPerPct =
        monthlyPriceInr > 0 && coverage.percentage > 0
          ? Number((monthlyPriceInr / coverage.percentage).toFixed(2))
          : 0;
      return {
        ...meta,
        priceLabel: priceInfo?.priceLabel || 'Varies',
        monthlyPriceInr,
        isFree: Boolean(priceInfo?.isFree),
        coveredCount: coverage.coveredCount,
        totalCount: coverage.totalCount,
        percentage: coverage.percentage,
        costPerPct,
        cutBadge,
      };
    }).sort((a, b) => {
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      return a.monthlyPriceInr - b.monthlyPriceInr;
    });
  }, [catalogList, selectedLang]);

  const activeLangLabel =
    selectedLang === 'All' ? 'All Indian Languages' : `${selectedLang} Dubs`;

  return (
    <section
      data-testid="ott-comparison-hub-view"
      className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-3 pb-24 text-[var(--text-primary)] space-y-5"
    >
      {/* Breadcrumb + Back */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBackToCatalog}
          className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] font-bold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          <span>Explore All Dubs</span>
        </button>

        <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
          AniDub India <span className="mx-1">/</span>
          <span className="text-[var(--accent-hover)] font-bold">OTT Comparison India ({seoYear})</span>
        </div>
      </div>

      {/* H1 Hero */}
      <header className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-6 space-y-3">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/35 text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--accent-hover)]">
          <TrendingUp className="w-3.5 h-3.5" />
          Live OTT Coverage Calculator · {seoYear}
        </span>

        <div>
          <h1
            data-testid="ott-comparison-heading"
            className="text-[22px] sm:text-[30px] font-extrabold text-[var(--text-primary)] tracking-tight leading-tight"
          >
            Best OTT for Dubbed Anime in India ({seoYear})
          </h1>
          <p className="text-[12.5px] sm:text-[14px] text-[var(--text-secondary)] mt-1 max-w-3xl leading-relaxed">
            Compare Crunchyroll, Netflix, JioHotstar, Prime Video, Muse India, and Sony LIV side by side using verified catalog coverage and monthly INR pricing.
          </p>
        </div>

        {/* Pan-Indian Language Switcher */}
        <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)] shrink-0 mr-1">
            Language:
          </span>
          <button
            type="button"
            data-testid="ott-compare-lang-all"
            onClick={() => setSelectedLang('All')}
            className={`min-h-[34px] px-3 rounded-full text-[11.5px] font-bold border shrink-0 transition-colors cursor-pointer ${
              selectedLang === 'All'
                ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
            }`}
          >
            All Languages
          </button>
          {DUB_HUB_LANGUAGES.map((lang) => {
            const active = selectedLang === lang.label;
            return (
              <button
                key={lang.slug}
                type="button"
                data-testid={`ott-compare-lang-${lang.slug}`}
                onClick={() => setSelectedLang(lang.label)}
                className={`min-h-[34px] px-3 rounded-full text-[11.5px] font-bold border shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50'
                }`}
              >
                <span>{lang.label}</span>
                <span className={`hidden sm:inline text-[10px] ${active ? 'opacity-85' : 'text-[var(--accent-hover)]'}`}>
                  {lang.native}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Dynamic Best Value & Custom Bundle Summary */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" aria-label="Best Value Summary">
        <div
          data-testid="ott-comparison-best-value-card"
          className="rounded-2xl bg-[var(--bg-surface)] border border-emerald-500/35 p-4 sm:p-5 space-y-2"
        >
          <h2 className="text-[14px] sm:text-[15px] font-extrabold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 shrink-0" />
            Best Value Pick for {activeLangLabel}
          </h2>
          <p className="text-[13px] text-[var(--text-primary)] font-semibold leading-relaxed">
            {bestValueRec
              ? bestValueRec.summaryLine
              : 'Loading verified catalog coverage for comparison...'}
          </p>
          {bestValueRec && (
            <p className="text-[11.5px] text-[var(--text-secondary)]">
              Free official platforms alone cover{' '}
              <strong className="text-[var(--text-primary)] tabular-nums">
                {bestValueRec.freeOnlyPercentage}% ({bestValueRec.freeOnlyCoveredCount}/{bestValueRec.totalCount})
              </strong>{' '}
              of verified titles.
            </p>
          )}
        </div>

        <div
          data-testid="ott-comparison-bundle-card"
          className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--accent-primary)]/35 p-4 sm:p-5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14px] sm:text-[15px] font-extrabold text-[var(--text-primary)]">
              Your Selected Bundle ({selectedBundle.length})
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--accent-primary)]/15 text-[var(--accent-hover)] text-[11.5px] font-extrabold tabular-nums">
              {bundleMonthlyTotal === 0 ? '₹0/mo' : `₹${bundleMonthlyTotal}/mo`}
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-[28px] font-black text-[var(--text-primary)] tabular-nums">
              {bundleCoverage.percentage}%
            </span>
            <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
              ({bundleCoverage.coveredCount} of {bundleCoverage.totalCount} verified {activeLangLabel.toLowerCase()})
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, bundleCoverage.percentage))}%` }}
            />
          </div>
        </div>
      </section>

      {/* Interactive Side-by-Side OTT Comparison Grid */}
      <section aria-labelledby="ott-platform-breakdown-heading" className="space-y-3">
        <h2
          id="ott-platform-breakdown-heading"
          className="text-[16px] sm:text-[18px] font-extrabold text-[var(--text-primary)] tracking-tight"
        >
          Platform-by-Platform Coverage ({activeLangLabel})
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {platformRows.map((row) => {
            const isSelected = selectedBundle.includes(row.id);
            return (
              <article
                key={row.id}
                data-testid={`ott-compare-card-${row.slug}`}
                className={`rounded-2xl bg-[var(--bg-surface)] border p-4 space-y-3 transition-colors ${
                  isSelected
                    ? 'border-[var(--accent-primary)]/60 ring-1 ring-[var(--accent-primary)]/20'
                    : 'border-[var(--border-subtle)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-[15px] font-extrabold text-[var(--text-primary)] flex items-center gap-1.5 flex-wrap">
                      <span>{row.id}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                          row.isFree
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
                        }`}
                      >
                        {row.priceLabel}
                      </span>
                    </h3>
                    {row.cutBadge && (
                      <span
                        title={row.cutBadge.tooltip}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] bg-emerald-500/10 border border-emerald-500/25 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                      >
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                        {row.cutBadge.label}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    data-testid={`ott-compare-toggle-${row.slug}`}
                    aria-pressed={isSelected}
                    onClick={() => toggleBundleOtt(row.id)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-on-primary)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                    <span>{isSelected ? 'In Bundle' : 'Compare'}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="font-bold text-[var(--text-primary)] tabular-nums">
                      {row.percentage}% coverage
                    </span>
                    <span className="text-[var(--text-secondary)] tabular-nums">
                      {row.coveredCount} / {row.totalCount} titles
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        row.isFree ? 'bg-emerald-500' : 'bg-[var(--accent-primary)]'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, row.percentage))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {row.isFree
                      ? 'Official free stream — ₹0 per title.'
                      : row.costPerPct > 0
                        ? `Approx. ₹${row.costPerPct} per 1% dub coverage.`
                        : row.tagline}
                  </p>
                </div>

                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {row.tagline}
                </p>

                <button
                  type="button"
                  onClick={() => onNavigateHub(row.hubPath)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[var(--accent-hover)] hover:underline cursor-pointer"
                >
                  <span>Browse {row.id} Dubs</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* SEO Guide Section (H2 -> H3) */}
      <section
        aria-labelledby="ott-guide-faq-heading"
        className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-6 space-y-3"
      >
        <h2
          id="ott-guide-faq-heading"
          className="text-[16px] font-extrabold text-[var(--text-primary)]"
        >
          How to Choose an Anime OTT in India ({seoYear})
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 space-y-1">
            <h3 className="text-[13px] font-bold text-[var(--text-primary)]">
              Lowest Monthly Cost
            </h3>
            <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
              Pair free official platforms like Muse India and Ani-One India with Crunchyroll (₹79/mo) for the widest uncut simulcast coverage.
            </p>
          </article>
          <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 space-y-1">
            <h3 className="text-[13px] font-bold text-[var(--text-primary)]">
              Uncut OTT vs TV Broadcast Edits
            </h3>
            <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
              Crunchyroll, Netflix, Prime Video, and Muse India carry uncut Japanese video with regional audio, whereas TV channels like Sony YAY! or Hungama air edited broadcast cuts.
            </p>
          </article>
          <article className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-3.5 space-y-1">
            <h3 className="text-[13px] font-bold text-[var(--text-primary)]">
              Regional Language Depth
            </h3>
            <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
              Switch between Hindi, Tamil, Telugu, Malayalam, Kannada, and Bengali above to verify which single OTT covers the most completed dubs in your language.
            </p>
          </article>
        </div>
      </section>
    </section>
  );
};
