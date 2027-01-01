/**
 * Pure client-side "Best Value for [Selected Language]" OTT Optimizer.
 * Computes the single paid Indian OTT + Free official platforms (Muse India,
 * Ani-One India, Amazon MX Player, YouTube) that unlocks the highest dub
 * coverage % for the user's selected language — zero D1 calls.
 */

import {
  FREE_OFFICIAL_OTT_IDS,
  SUBSCRIPTION_OTT_IDS,
  calculateSubscriptionCoverage,
  normalizeCanonicalOttName,
} from './ottHub';

export interface IndianOttMonthlyPrice {
  id: string;
  label: string;
  monthlyPriceInr: number;
  priceLabel: string;
  isFree: boolean;
}

/**
 * Static starting monthly subscription pricing in India (INR).
 * Updated purely on the client with zero backend dependency.
 */
export const INDIAN_OTT_MONTHLY_PRICES: Readonly<Record<string, IndianOttMonthlyPrice>> = {
  Crunchyroll: {
    id: 'Crunchyroll',
    label: 'Crunchyroll',
    monthlyPriceInr: 79,
    priceLabel: '₹79/mo',
    isFree: false,
  },
  'Anime Times': {
    id: 'Anime Times',
    label: 'Anime Times',
    monthlyPriceInr: 69,
    priceLabel: '₹69/mo',
    isFree: false,
  },
  JioHotstar: {
    id: 'JioHotstar',
    label: 'JioHotstar',
    monthlyPriceInr: 149,
    priceLabel: '₹149/mo',
    isFree: false,
  },
  Netflix: {
    id: 'Netflix',
    label: 'Netflix',
    monthlyPriceInr: 149,
    priceLabel: '₹149/mo',
    isFree: false,
  },
  'Prime Video': {
    id: 'Prime Video',
    label: 'Prime Video',
    monthlyPriceInr: 299,
    priceLabel: '₹299/mo',
    isFree: false,
  },
  'Sony LIV': {
    id: 'Sony LIV',
    label: 'Sony LIV',
    monthlyPriceInr: 299,
    priceLabel: '₹299/mo',
    isFree: false,
  },
  'Muse India': {
    id: 'Muse India',
    label: 'Muse India',
    monthlyPriceInr: 0,
    priceLabel: 'Free',
    isFree: true,
  },
  'Ani-One India': {
    id: 'Ani-One India',
    label: 'Ani-One India',
    monthlyPriceInr: 0,
    priceLabel: 'Free',
    isFree: true,
  },
  'Amazon MX Player': {
    id: 'Amazon MX Player',
    label: 'MX Player',
    monthlyPriceInr: 0,
    priceLabel: 'Free',
    isFree: true,
  },
  'Sony YAY!': {
    id: 'Sony YAY!',
    label: 'Sony YAY!',
    monthlyPriceInr: 0,
    priceLabel: 'Free',
    isFree: true,
  },
  YouTube: {
    id: 'YouTube',
    label: 'YouTube',
    monthlyPriceInr: 0,
    priceLabel: 'Free',
    isFree: true,
  },
};

export function getIndianOttPriceInfo(platformName: string): IndianOttMonthlyPrice | null {
  const canonical = normalizeCanonicalOttName(platformName) || platformName.trim();
  if (!canonical) return null;
  if (INDIAN_OTT_MONTHLY_PRICES[canonical]) {
    return INDIAN_OTT_MONTHLY_PRICES[canonical];
  }
  const lower = canonical.toLowerCase();
  const entry = Object.values(INDIAN_OTT_MONTHLY_PRICES).find(
    (p) => p.id.toLowerCase() === lower || p.label.toLowerCase() === lower
  );
  return entry || null;
}

export interface BestValueOttCandidate {
  platformId: string;
  platformName: string;
  monthlyPriceInr: number;
  priceLabel: string;
  paidOnlyCount: number;
  paidOnlyPercentage: number;
  combinedCoveredCount: number;
  combinedPercentage: number;
  incrementalOverFreeCount: number;
  incrementalOverFreePercentage: number;
  valueEfficiency: number;
}

export interface BestValueOttRecommendation {
  language: string;
  displayLanguage: string;
  totalCount: number;
  freeOnlyCoveredCount: number;
  freeOnlyPercentage: number;
  freeCompanionLabel: string;
  bestPaidOtt: BestValueOttCandidate;
  rankedCandidates: BestValueOttCandidate[];
  summaryLine: string;
}

export const FREE_OPTIMIZER_BASE_PLATFORMS: readonly string[] = [
  'Muse India',
  'Ani-One India',
  'Amazon MX Player',
  'YouTube',
];

/**
 * Formats a concise single-line recommendation copy for UI & Story Cards.
 */
export function formatBestValueRecommendationLine(
  rec: BestValueOttRecommendation | null | undefined
): string {
  if (!rec) return '';
  const { displayLanguage, bestPaidOtt, freeCompanionLabel, totalCount } = rec;
  if (bestPaidOtt.incrementalOverFreeCount <= 0 && rec.freeOnlyCoveredCount > 0) {
    return `Free ${freeCompanionLabel} already covers ${rec.freeOnlyPercentage}% (${rec.freeOnlyCoveredCount}/${totalCount}) of ${displayLanguage} dubs — ₹0/mo needed!`;
  }
  return `${bestPaidOtt.platformName} (${bestPaidOtt.priceLabel}) + Free ${freeCompanionLabel} unlocks ${bestPaidOtt.combinedPercentage}% (${bestPaidOtt.combinedCoveredCount}/${totalCount}) of ${displayLanguage} dubs`;
}

/**
 * Evaluates every paid Indian OTT paired with Free official platforms
 * (`Muse India`, `Ani-One India`, `Amazon MX Player`, `YouTube`) to identify
 * the highest-coverage best-value pick for `language`.
 */
export function computeBestValueOttRecommendation<
  T extends {
    languages?: unknown;
    status?: unknown;
    platform?: unknown;
    platforms?: unknown;
    platforms_data?: unknown;
    streaming_partners?: unknown;
  },
>(
  catalog: readonly T[] | null | undefined,
  language = 'All',
  options?: { excludePurelyUpcoming?: boolean }
): BestValueOttRecommendation | null {
  if (!Array.isArray(catalog) || catalog.length === 0) return null;

  const cleanLang = String(language || 'All').trim();
  const isAll = !cleanLang || cleanLang.toLowerCase() === 'all';
  const normalizedTargetLang = isAll ? 'All' : cleanLang;
  const displayLanguage = isAll ? 'All Indian' : cleanLang;

  const freeResult = calculateSubscriptionCoverage(
    catalog as T[],
    [...FREE_OFFICIAL_OTT_IDS],
    normalizedTargetLang,
    options
  );

  if (freeResult.totalCount <= 0) return null;

  const candidates: BestValueOttCandidate[] = [];

  for (const ottId of SUBSCRIPTION_OTT_IDS) {
    const priceInfo = INDIAN_OTT_MONTHLY_PRICES[ottId];
    if (!priceInfo || priceInfo.isFree) continue;

    const paidOnly = calculateSubscriptionCoverage(
      catalog as T[],
      [ottId],
      normalizedTargetLang,
      options
    );
    const combined = calculateSubscriptionCoverage(
      catalog as T[],
      [ottId, ...FREE_OFFICIAL_OTT_IDS],
      normalizedTargetLang,
      options
    );

    const incrementalCount = Math.max(0, combined.coveredCount - freeResult.coveredCount);
    const incrementalPct = Math.max(0, combined.percentage - freeResult.percentage);
    const valueEfficiency =
      priceInfo.monthlyPriceInr > 0
        ? Number((combined.percentage / priceInfo.monthlyPriceInr).toFixed(4))
        : 0;

    candidates.push({
      platformId: ottId,
      platformName: priceInfo.label,
      monthlyPriceInr: priceInfo.monthlyPriceInr,
      priceLabel: priceInfo.priceLabel,
      paidOnlyCount: paidOnly.coveredCount,
      paidOnlyPercentage: paidOnly.percentage,
      combinedCoveredCount: combined.coveredCount,
      combinedPercentage: combined.percentage,
      incrementalOverFreeCount: incrementalCount,
      incrementalOverFreePercentage: incrementalPct,
      valueEfficiency,
    });
  }

  if (candidates.length === 0) return null;

  // Sort primarily by highest combined coverage %, then lowest monthly price, then highest paid-only coverage
  const rankedCandidates = [...candidates].sort((a, b) => {
    if (b.combinedPercentage !== a.combinedPercentage) {
      return b.combinedPercentage - a.combinedPercentage;
    }
    if (a.monthlyPriceInr !== b.monthlyPriceInr) {
      return a.monthlyPriceInr - b.monthlyPriceInr;
    }
    if (b.combinedCoveredCount !== a.combinedCoveredCount) {
      return b.combinedCoveredCount - a.combinedCoveredCount;
    }
    return b.paidOnlyCount - a.paidOnlyCount;
  });

  const bestPaidOtt = rankedCandidates[0];
  const freeCompanionLabel = 'Muse India/Ani-One';

  const rec: BestValueOttRecommendation = {
    language: normalizedTargetLang,
    displayLanguage,
    totalCount: freeResult.totalCount,
    freeOnlyCoveredCount: freeResult.coveredCount,
    freeOnlyPercentage: freeResult.percentage,
    freeCompanionLabel,
    bestPaidOtt,
    rankedCandidates,
    summaryLine: '',
  };
  rec.summaryLine = formatBestValueRecommendationLine(rec);
  return rec;
}
