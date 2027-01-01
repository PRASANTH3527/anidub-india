/**
 * Pure client-side trust indicator classifying Indian anime sources into:
 * - Uncut OTT Dub (Crunchyroll, Netflix India, Prime Video, Anime Times, Muse India, Ani-One, etc.)
 * - TV Broadcast Edit (Sony YAY!, Cartoon Network, Hungama, etc.)
 * Zero D1 or API cost.
 */

export type DubCutType = 'uncut-ott' | 'tv-edit';

export interface DubCutBadgeMeta {
  kind: DubCutType;
  label: string;
  shortLabel: string;
  tooltip: string;
}

const TV_EDIT_PATTERNS: readonly string[] = [
  'sony yay',
  'cartoon network',
  'hungama',
  'super hungama',
  'disney xd',
  'disney channel',
  'nickelodeon',
  'pogo',
  'sonic',
  'etv bal bharat',
  'chutti tv',
  'kochutv',
  'kushi tv',
  'chintu tv',
];

const UNCUT_OTT_PATTERNS: readonly string[] = [
  'crunchyroll',
  'netflix',
  'prime video',
  'amazon prime',
  'anime times',
  'muse india',
  'muse',
  'ani-one',
  'anione',
  'jiohotstar',
  'hotstar',
  'sony liv',
  'sonyliv',
  'mx player',
  'amazon mx',
  'youtube',
  'hidive',
];

const UNCUT_OTT_BADGE: DubCutBadgeMeta = {
  kind: 'uncut-ott',
  label: 'Uncut OTT Dub',
  shortLabel: 'Uncut OTT',
  tooltip:
    'Uncut OTT Dub — Original Japanese broadcast cut with official Indian regional audio and minimal or no television censorship.',
};

const TV_BROADCAST_EDIT_BADGE: DubCutBadgeMeta = {
  kind: 'tv-edit',
  label: 'TV Broadcast Edit',
  shortLabel: 'TV Edit',
  tooltip:
    'TV Broadcast Edit — Televised Indian dub that may include regional censorship, scene trims, or edited dialogue for cable broadcast standards.',
};

export function isTvBroadcastEditPlatform(platformName: string): boolean {
  const lower = String(platformName || '').trim().toLowerCase();
  if (!lower) return false;
  return TV_EDIT_PATTERNS.some((pattern) => lower.includes(pattern));
}

export function isUncutOttPlatform(platformName: string): boolean {
  const lower = String(platformName || '').trim().toLowerCase();
  if (!lower) return false;
  if (isTvBroadcastEditPlatform(lower)) return false;
  return UNCUT_OTT_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Classifies a single streaming/TV platform name into Uncut OTT Dub or TV Broadcast Edit.
 */
export function classifyPlatformDubCut(
  platformName: string,
  options?: { isTvBroadcast?: boolean }
): DubCutBadgeMeta | null {
  const clean = String(platformName || '').trim();
  if (!clean && !options?.isTvBroadcast) return null;

  if (options?.isTvBroadcast || isTvBroadcastEditPlatform(clean)) {
    return TV_BROADCAST_EDIT_BADGE;
  }
  if (isUncutOttPlatform(clean)) {
    return UNCUT_OTT_BADGE;
  }
  return null;
}

export interface AnimeDubCutSummary {
  hasUncutOtt: boolean;
  hasTvEdit: boolean;
  uncutPlatforms: string[];
  tvEditPlatforms: string[];
  badges: DubCutBadgeMeta[];
  primaryBadge: DubCutBadgeMeta | null;
}

/**
 * Summarizes cut trust across all verified Indian platforms for an anime record.
 * When a title streams on BOTH an Uncut OTT and a TV channel, both badges are returned
 * with Uncut OTT prioritized as `primaryBadge`.
 */
export function summarizeAnimeDubCutTrust(
  platformNames: readonly string[]
): AnimeDubCutSummary {
  const uncutPlatforms: string[] = [];
  const tvEditPlatforms: string[] = [];
  const seenUncut = new Set<string>();
  const seenTv = new Set<string>();

  for (const raw of platformNames || []) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const classified = classifyPlatformDubCut(clean);
    if (!classified) continue;

    if (classified.kind === 'tv-edit') {
      if (!seenTv.has(lower)) {
        seenTv.add(lower);
        tvEditPlatforms.push(clean);
      }
    } else if (!seenUncut.has(lower)) {
      seenUncut.add(lower);
      uncutPlatforms.push(clean);
    }
  }

  const badges: DubCutBadgeMeta[] = [];
  if (uncutPlatforms.length > 0) {
    badges.push({
      ...UNCUT_OTT_BADGE,
      tooltip: `${UNCUT_OTT_BADGE.tooltip} Sources: ${uncutPlatforms.join(', ')}.`,
    });
  }
  if (tvEditPlatforms.length > 0) {
    badges.push({
      ...TV_BROADCAST_EDIT_BADGE,
      tooltip: `${TV_BROADCAST_EDIT_BADGE.tooltip} Channels: ${tvEditPlatforms.join(', ')}.`,
    });
  }

  return {
    hasUncutOtt: uncutPlatforms.length > 0,
    hasTvEdit: tvEditPlatforms.length > 0,
    uncutPlatforms,
    tvEditPlatforms,
    badges,
    primaryBadge: badges[0] || null,
  };
}
