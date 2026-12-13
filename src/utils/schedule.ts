import {
  CANONICAL_BROADCAST_DAYS,
  type CanonicalBroadcastDay,
  extractPersistedCurrentSeason,
  extractPersistedLiveEpisode,
  normalizeBroadcastDay,
  normalizeBroadcastScheduleDay,
  normalizeBroadcastTime,
  normalizePlatformString,
} from './dataNormalization';
import {
  advanceIsoDateByCadenceSlots,
  countCadenceSlotsInclusive,
  doesIsoDateMatchCadence,
  extractEffectiveAiringStartDate,
  formatShortMonthDay,
  getEffectivePlatformStatus,
  getEffectiveStatus,
  isEffectivelyAiring,
  isFinaleDayOnSchedule,
  isOpenEndedOngoingSeries,
  normalizeCadenceToken,
  resolveScheduleCadence,
  sanitizeEpisodesPerAirCount,
  type EffectiveStatus,
  type ScheduleCadenceKind,
} from './animeStatus';
import {
  getAiringPlatformEntries,
  getUpcomingPlatformEntries,
  resolveAllPlatformWatchEntries,
  type ResolvedPlatformWatchEntry,
} from './ottHub';
import { filterIndianDubLanguages } from './languages';

export { CANONICAL_BROADCAST_DAYS as SCHEDULE_DAYS, type CanonicalBroadcastDay as DayName };

export interface NormalizedScheduleItem {
  id: number | string;
  title: string;
  status: string;
  airing_status?: string;
  broadcastDay: CanonicalBroadcastDay | null;
  isDaily?: boolean;
  cadence?: ScheduleCadenceKind;
  episodesPerAir?: number;
  airTime: string | null;
  displayAirTime: string;
  currentEpisode: number | null;
  totalEpisodes: number | null;
  platform: string;
  languages: string | string[];
  entryLanguages?: string[];
  entryNote?: string;
  entryIndex?: number;
  genres: string;
  cover_image: string;
  rating?: number | string | null;
  airingPlatforms?: ResolvedPlatformWatchEntry[];
  [key: string]: any;
}

export function resolvePrimarySchedulePlatform(
  platforms: ResolvedPlatformWatchEntry[]
): ResolvedPlatformWatchEntry | null {
  if (!Array.isArray(platforms) || platforms.length === 0) return null;
  return (
    platforms.find((p) => Boolean(p.airingStartDate && (p.broadcastDay || p.broadcastTime))) ||
    platforms.find((p) => Boolean(p.broadcastDay || p.broadcastTime)) ||
    platforms.find((p) => Boolean(p.airingStartDate)) ||
    platforms[0] ||
    null
  );
}

export function resolveScheduleEntryMeta(
  anime: Record<string, any> | null | undefined,
  primaryAiringPlatform?: ResolvedPlatformWatchEntry | null
): {
  entryLanguages: string[];
  entryNote: string;
  entryIndex?: number;
} {
  const platformLangRaw = Array.isArray(primaryAiringPlatform?.languages)
    ? primaryAiringPlatform.languages
    : [];
  const platformIndianLangs = filterIndianDubLanguages(platformLangRaw);
  const resolvedPlatformLangs =
    platformIndianLangs.length > 0
      ? platformIndianLangs
      : platformLangRaw.map((l) => String(l || '').trim()).filter(Boolean);

  const animeLangRaw = anime?.languages;
  const animeIndianLangs = filterIndianDubLanguages(animeLangRaw);
  const resolvedAnimeLangs =
    animeIndianLangs.length > 0
      ? animeIndianLangs
      : Array.isArray(animeLangRaw)
        ? animeLangRaw.map((l: unknown) => String(l || '').trim()).filter(Boolean)
        : typeof animeLangRaw === 'string'
          ? animeLangRaw
              .split(',')
              .map((l: string) => l.trim())
              .filter(Boolean)
          : [];

  const entryLanguages =
    resolvedPlatformLangs.length > 0 ? resolvedPlatformLangs : resolvedAnimeLangs;
  const entryNote = primaryAiringPlatform?.note?.trim() || '';
  const entryIndex =
    typeof primaryAiringPlatform?.entryIndex === 'number' &&
    Number.isFinite(primaryAiringPlatform.entryIndex)
      ? primaryAiringPlatform.entryIndex
      : undefined;

  return {
    entryLanguages,
    entryNote,
    ...(entryIndex !== undefined ? { entryIndex } : {}),
  };
}

export function matchesScheduleLanguageFilter(
  entryLanguages: string[],
  selectedLang: string
): boolean {
  const cleanSelected = String(selectedLang || '').trim();
  if (!cleanSelected || cleanSelected.toLowerCase() === 'all') return true;
  const target = cleanSelected.toLowerCase();
  return entryLanguages.some((l) => String(l || '').trim().toLowerCase() === target);
}

/**
 * Normalizes catalog/D1 anime records into verified Weekly Schedule entries.
 * - Includes anime whose main status is 'Airing' OR any platform inside `platforms_data` has `status === 'Airing'`.
 * - Preserves ONLY verified `broadcast_day`, `broadcast_time`, platform-specific schedule fields, and episode numbers.
 * - Never fabricates modulo weekdays, fake air times, or invented Episode 1 numbers.
 */
export function buildVerifiedScheduleData(
  rawItems: any[],
  now: Date = new Date()
): {
  allSimulcasts: NormalizedScheduleItem[];
  scheduledItems: NormalizedScheduleItem[];
  unscheduledItems: NormalizedScheduleItem[];
} {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { allSimulcasts: [], scheduledItems: [], unscheduledItems: [] };
  }

  const dedupedById = new Map<string, any>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const key = item.id !== undefined && item.id !== null ? String(item.id) : String(item.slug || item.title || Math.random());
    if (!dedupedById.has(key)) {
      dedupedById.set(key, item);
    }
  }

  const allSimulcasts: NormalizedScheduleItem[] = [];
  const scheduledItems: NormalizedScheduleItem[] = [];
  const unscheduledItems: NormalizedScheduleItem[] = [];

  for (const anime of dedupedById.values()) {
    const airingPlatforms = getAiringPlatformEntries(anime, now);
    const isOngoing = isEffectivelyAiring(anime, now);
    const isFinaleToday = isFinaleDayOnSchedule(anime, now);
    const effectiveMainStatus = getEffectiveStatus(anime, now);
    const finaleFallbackPlatforms =
      isFinaleToday && airingPlatforms.length === 0
        ? resolveAllPlatformWatchEntries(anime).filter(
            (p) => !p.status || p.status === 'Airing' || p.status === 'Upcoming'
          )
        : [];
    const activeSchedulePlatforms =
      airingPlatforms.length > 0 ? airingPlatforms : finaleFallbackPlatforms;
    const primaryAiringPlatform = resolvePrimarySchedulePlatform(activeSchedulePlatforms);

    const platformRawDay = primaryAiringPlatform?.broadcastDay?.trim() || '';
    const animeRawScheduleDay = normalizeBroadcastScheduleDay(anime);
    const effectiveRawDay = platformRawDay || animeRawScheduleDay || '';
    const cadenceToken = normalizeCadenceToken(effectiveRawDay);
    const isDaily = cadenceToken === 'Daily';
    const isMonFri = cadenceToken === 'Mon-Fri';
    const isSatSun = cadenceToken === 'Sat-Sun';
    const isMultiDayCadence = isDaily || isMonFri || isSatSun;
    const verifiedDay = isMultiDayCadence
      ? null
      : normalizeBroadcastDay({ broadcast_day: effectiveRawDay });
    const cadenceKind: ScheduleCadenceKind = isDaily
      ? 'daily'
      : isMonFri
        ? 'mon-fri'
        : isSatSun
          ? 'sat-sun'
          : verifiedDay
            ? 'weekly'
            : 'unknown';

    // Exclude auto-completed or completed titles once finished
    if (!isOngoing && !isFinaleToday) {
      continue;
    }

    const platformRawTime = primaryAiringPlatform?.broadcastTime?.trim() || '';
    const verifiedTime = platformRawTime || normalizeBroadcastTime(anime);
    const totalEpsRaw = anime.episodes_count ?? anime.episodes ?? anime.totalEpisodes ?? null;
    const totalEps =
      totalEpsRaw !== null && totalEpsRaw !== undefined && Number(totalEpsRaw) > 0
        ? Math.floor(Number(totalEpsRaw))
        : null;
    const currentEp =
      anime.currentEpisode !== undefined && anime.currentEpisode !== null && Number(anime.currentEpisode) > 0
        ? Math.floor(Number(anime.currentEpisode))
        : anime.latestEpisode !== undefined && anime.latestEpisode !== null && Number(anime.latestEpisode) > 0
          ? Math.floor(Number(anime.latestEpisode))
          : null;

    const cleanPlatform =
      (airingPlatforms.length > 0
        ? primaryAiringPlatform?.name || airingPlatforms[0].name
        : '') ||
      normalizePlatformString(anime.platform) ||
      (Array.isArray(anime.streaming_partners) && anime.streaming_partners.length > 0
        ? normalizePlatformString(anime.streaming_partners.map((p: any) => p?.name || p?.platform))
        : '') ||
      'OTT Simulcast';

    const canonicalStatus =
      effectiveMainStatus === 'Airing' || effectiveMainStatus === 'Upcoming'
        ? effectiveMainStatus
        : 'Completed';

    const epsPerAir = sanitizeEpisodesPerAirCount(primaryAiringPlatform?.episodesPerAir);
    const entryMeta = resolveScheduleEntryMeta(anime, primaryAiringPlatform);
    const item: NormalizedScheduleItem = {
      ...anime,
      status: canonicalStatus,
      airing_status: canonicalStatus,
      broadcastDay: verifiedDay,
      broadcast_day: isDaily
        ? 'Daily'
        : isMonFri
          ? 'Mon-Fri'
          : isSatSun
            ? 'Sat-Sun'
            : verifiedDay,
      isDaily,
      cadence: cadenceKind,
      ...(epsPerAir > 1 ? { episodesPerAir: epsPerAir } : {}),
      airTime: verifiedTime,
      broadcast_time: verifiedTime,
      displayAirTime: verifiedTime || 'Time TBA',
      currentEpisode: currentEp,
      totalEpisodes: totalEps,
      platform: cleanPlatform,
      entryLanguages: entryMeta.entryLanguages,
      entryNote: entryMeta.entryNote,
      ...(entryMeta.entryIndex !== undefined ? { entryIndex: entryMeta.entryIndex } : {}),
      ...(airingPlatforms.length > 0 ? { airingPlatforms } : {}),
    };

    allSimulcasts.push(item);
    if (verifiedDay || isMultiDayCadence) {
      scheduledItems.push(item);
    } else {
      unscheduledItems.push(item);
    }
  }

  return { allSimulcasts, scheduledItems, unscheduledItems };
}

export interface IstDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dayOfWeek: number; // 0=Sun..6=Sat
  weekdayIndex: number; // 0=Mon..6=Sun
  dayName: CanonicalBroadcastDay;
  isoDate: string; // YYYY-MM-DD
  minutesSinceMidnight: number;
}

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata is fixed UTC+05:30 (no DST)
const MS_PER_DAY = 86_400_000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Returns deterministic calendar & clock components in IST (Asia/Kolkata, UTC+05:30).
 */
export function getIstDateParts(now: Date = new Date()): IstDateParts {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const dayOfWeek = shifted.getUTCDay();
  const weekdayIndex = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const dayName = CANONICAL_BROADCAST_DAYS[weekdayIndex];
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  return {
    year,
    month,
    day,
    dayOfWeek,
    weekdayIndex,
    dayName,
    isoDate: `${year}-${pad2(month)}-${pad2(day)}`,
    minutesSinceMidnight: hours * 60 + minutes,
  };
}

/**
 * Computes exact whole calendar days between two YYYY-MM-DD dates (target - start).
 */
export function daysBetweenIsoDates(startIso: string, targetIso: string): number | null {
  const sMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startIso || '').trim());
  const tMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(targetIso || '').trim());
  if (!sMatch || !tMatch) return null;
  const startUtc = Date.UTC(Number(sMatch[1]), Number(sMatch[2]) - 1, Number(sMatch[3]));
  const targetUtc = Date.UTC(Number(tMatch[1]), Number(tMatch[2]) - 1, Number(tMatch[3]));
  if (!Number.isFinite(startUtc) || !Number.isFinite(targetUtc)) return null;
  return Math.round((targetUtc - startUtc) / MS_PER_DAY);
}

export interface ScheduleWeekdayDateInfo {
  dayName: CanonicalBroadcastDay;
  isoDate: string;
  dayOffset: number; // relative to today in the active Mon-Sun IST week
  isToday: boolean;
  isFuture: boolean;
  isPast: boolean;
}

/**
 * Maps a schedule weekday (Monday..Sunday) to its calendar date in the active Mon-Sun IST week.
 */
export function getScheduleDateForWeekday(
  dayName: CanonicalBroadcastDay,
  now: Date = new Date()
): ScheduleWeekdayDateInfo {
  const today = getIstDateParts(now);
  const targetIdx = CANONICAL_BROADCAST_DAYS.indexOf(dayName);
  const safeTargetIdx = targetIdx >= 0 ? targetIdx : today.weekdayIndex;
  const dayOffset = safeTargetIdx - today.weekdayIndex;
  const targetDate = new Date(Date.UTC(today.year, today.month - 1, today.day + dayOffset));
  const isoDate = `${targetDate.getUTCFullYear()}-${pad2(targetDate.getUTCMonth() + 1)}-${pad2(targetDate.getUTCDate())}`;
  return {
    dayName: CANONICAL_BROADCAST_DAYS[safeTargetIdx],
    isoDate,
    dayOffset,
    isToday: dayOffset === 0,
    isFuture: dayOffset > 0,
    isPast: dayOffset < 0,
  };
}

/**
 * Returns true if a schedule slot is eligible to appear on the given IST calendar date (`YYYY-MM-DD`).
 * Titles with an `airingStartDate` are excluded on days strictly before their premiere date
 * and automatically appear once `targetIsoDate >= airingStartDate`.
 */
export function isSlotVisibleOnScheduleDate(
  slot: { airingStartDate?: string | null; finaleDateIso?: string | null },
  targetIsoDate: string
): boolean {
  if (!targetIsoDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetIsoDate)) return true;
  const startDate = String(slot.airingStartDate || '').trim();
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && targetIsoDate < startDate) {
    return false;
  }
  const finaleDate = String(slot.finaleDateIso || '').trim();
  if (finaleDate && /^\d{4}-\d{2}-\d{2}$/.test(finaleDate) && targetIsoDate > finaleDate) {
    return false;
  }
  return true;
}

/**
 * Parses a verified broadcast time string (e.g. "07:00 PM IST", "5:30 PM", "19:00 IST")
 * into minutes since midnight (0..1439). Returns null for TBA/unverified/invalid values.
 */
export function parseBroadcastTimeMinutes(rawTime: string | null | undefined): number | null {
  const cleaned = String(rawTime || '')
    .replace(/\bist\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/\b(tba|tbd|unverified|not verified|unknown|n\/a)\b/i.test(cleaned)) return null;

  // 12-hour clock: "7:00 PM", "05:30pm", "9 PM"
  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(cleaned);
  if (m12) {
    let hours = Number(m12[1]);
    const minutes = m12[2] !== undefined ? Number(m12[2]) : 0;
    const meridiem = m12[3].toLowerCase();
    if (!Number.isFinite(hours) || hours < 1 || hours > 12 || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
      return null;
    }
    if (meridiem === 'am') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
    return hours * 60 + minutes;
  }

  // 24-hour clock: "19:00", "08:30"
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(cleaned);
  if (m24) {
    const hours = Number(m24[1]);
    const minutes = Number(m24[2]);
    if (!Number.isFinite(hours) || hours < 0 || hours > 23 || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
      return null;
    }
    return hours * 60 + minutes;
  }

  return null;
}

export function formatBroadcastTimeIst(rawTime: string | null | undefined): string | null {
  const trimmed = String(rawTime || '').trim();
  if (!trimmed) return null;
  if (/\b(tba|tbd|unverified|not verified|unknown|n\/a)\b/i.test(trimmed)) return null;
  return /\bist\b/i.test(trimmed) ? trimmed : `${trimmed} IST`;
}

export function extractSeasonNumber(raw: unknown): number | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const match = /\b(?:s|season)\s*(\d{1,2})\b/i.exec(text) || /^\s*(\d{1,2})\s*$/.exec(text);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num >= 1) return num;
  }
  return null;
}

function normalizeSeasonDisplayPrefix(
  rawSeasonLabel?: string | null,
  seasonNumber?: number | null
): string | null {
  const cleanLabel = String(rawSeasonLabel || '').trim();
  if (cleanLabel) {
    const parsedNum = extractSeasonNumber(cleanLabel);
    if (parsedNum !== null) {
      return parsedNum > 1 ? `S${parsedNum}` : null;
    }
    return cleanLabel;
  }
  if (seasonNumber !== undefined && seasonNumber !== null && seasonNumber > 1) {
    return `S${Math.floor(seasonNumber)}`;
  }
  return null;
}

interface DubMatrixEntryLike {
  season_number?: number | string | null;
  language_code?: string | null;
  total_episodes?: number | string | null;
  dubbed_episodes?: number | string | null;
  availability_status?: string | null;
  platform_name?: string | null;
}

function parseMixedEntriesSafe(raw: unknown): Array<{ type?: string; name?: string; number?: number; episodes?: number | null }> {
  let list: unknown = raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.filter((e) => e && typeof e === 'object') as Array<{
    type?: string;
    name?: string;
    number?: number;
    episodes?: number | null;
  }>;
}

function pickBestDubMatrixRow(
  rawMatrix: unknown,
  preferredSeasonNumber: number | null,
  platformName?: string | null,
  platformLanguages?: string[]
): DubMatrixEntryLike | null {
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) return null;
  const rows = rawMatrix.filter((r) => r && typeof r === 'object') as DubMatrixEntryLike[];
  if (rows.length === 0) return null;

  const platLower = String(platformName || '').trim().toLowerCase();
  const langSet = new Set(
    (platformLanguages || []).map((l) => String(l || '').trim().toLowerCase()).filter(Boolean)
  );

  const scoreRow = (row: DubMatrixEntryLike): number => {
    let score = 0;
    const seasonNum = Number(row.season_number) || 1;
    const status = String(row.availability_status || '').trim().toLowerCase();
    const rowPlat = String(row.platform_name || '').trim().toLowerCase();
    const rowLang = String(row.language_code || '').trim().toLowerCase();
    const dubbed = Number(row.dubbed_episodes) || 0;
    const total = Number(row.total_episodes) || 0;

    if (preferredSeasonNumber !== null && seasonNum === preferredSeasonNumber) score += 100;
    if (status === 'ongoing') score += 50;
    else if (status === 'partial') score += 40;
    else if (status === 'complete') score += 10;

    if (platLower && rowPlat && (rowPlat.includes(platLower) || platLower.includes(rowPlat))) {
      score += 30;
    }
    if (langSet.size > 0 && rowLang && langSet.has(rowLang)) {
      score += 25;
    }
    if (dubbed > 0) score += 15;
    if (total > 0) score += 5;
    score += Math.min(seasonNum, 20) * 0.5;
    return score;
  };

  let best: DubMatrixEntryLike | null = null;
  let bestScore = -Infinity;
  for (const row of rows) {
    const s = scoreRow(row);
    if (s > bestScore) {
      bestScore = s;
      best = row;
    }
  }
  return best;
}

export type ScheduleReleaseState = 'live' | 'upcoming' | 'future' | 'aired' | 'tba' | 'none';

export interface ScheduleEpisodeReleaseInfo {
  episodeNumber: number | null;
  episodeEnd: number | null;
  episodesPerAir: number;
  cadence: ScheduleCadenceKind;
  totalEpisodes: number | null;
  seasonLabel: string | null;
  episodeBadgeText: string | null;
  fallbackCountText: string;
  releaseState: ScheduleReleaseState;
  statusPillText: string;
  formattedTimeIst: string | null;
  isToday: boolean;
  isFuture: boolean;
  isLiveNow: boolean;
  isFinale: boolean;
  source: 'airingStartDate' | 'currentEpisode' | 'dubMatrix' | 'none';
}

/**
 * Calculates the exact episode (or episode range when `episodesPerAir > 1`) releasing on a given
 * schedule weekday in IST, along with its live/upcoming/TBA status pill and active season total.
 * Always prefers authoritative `episodes_count` or active season totals over stale cached values.
 */
export function resolveScheduleEpisodeRelease(params: {
  anime: Record<string, any>;
  primaryAiringPlatform?: ResolvedPlatformWatchEntry | null;
  isDaily?: boolean;
  cadence?: ScheduleCadenceKind;
  episodesPerAir?: number;
  verifiedTime?: string | null;
  targetDayName: CanonicalBroadcastDay;
  now?: Date;
}): ScheduleEpisodeReleaseInfo {
  const {
    anime,
    primaryAiringPlatform,
    isDaily = false,
    cadence: explicitCadence,
    episodesPerAir: explicitEpisodesPerAir,
    verifiedTime,
    targetDayName,
    now = new Date(),
  } = params;

  const dayInfo = getScheduleDateForWeekday(targetDayName, now);
  const istNow = getIstDateParts(now);
  const formattedTimeIst = formatBroadcastTimeIst(verifiedTime);
  const broadcastMinutes = parseBroadcastTimeMinutes(verifiedTime);
  const hasVerifiedTime = broadcastMinutes !== null && Boolean(formattedTimeIst);
  const hasTodayBroadcastPassed =
    hasVerifiedTime && istNow.minutesSinceMidnight >= (broadcastMinutes as number);
  const hasAiredToday = dayInfo.isToday && hasTodayBroadcastPassed;

  // 1. Determine active season label / number
  const persistedCurrentSeason = extractPersistedCurrentSeason(anime);
  const rawSeasonLabel =
    primaryAiringPlatform?.seasonLabel?.trim() ||
    primaryAiringPlatform?.currentSeason?.trim() ||
    (primaryAiringPlatform?.label && extractSeasonNumber(primaryAiringPlatform.label) !== null
      ? primaryAiringPlatform.label.trim()
      : '') ||
    (persistedCurrentSeason && extractSeasonNumber(persistedCurrentSeason) !== null
      ? persistedCurrentSeason.trim()
      : '') ||
    (anime.current_season && extractSeasonNumber(anime.current_season) !== null
      ? String(anime.current_season).trim()
      : '') ||
    (anime.season && extractSeasonNumber(anime.season) !== null
      ? String(anime.season).trim()
      : '') ||
    '';
  const explicitSeasonNumber = extractSeasonNumber(rawSeasonLabel);

  // 2. Inspect anime_dub_matrix rows (from /api/schedule or anime detail)
  const bestMatrixRow = pickBestDubMatrixRow(
    anime.dub_matrix ?? anime.dubMatrix,
    explicitSeasonNumber,
    primaryAiringPlatform?.name,
    primaryAiringPlatform?.languages
  );
  const matrixSeasonNum =
    bestMatrixRow && Number(bestMatrixRow.season_number) > 0
      ? Math.floor(Number(bestMatrixRow.season_number))
      : null;
  const activeSeasonNumber = explicitSeasonNumber ?? matrixSeasonNum;
  const seasonLabel = normalizeSeasonDisplayPrefix(rawSeasonLabel || null, activeSeasonNumber);

  // 3. Determine total episodes for active season (or authoritative episodes_count)
  const mixedEntries = parseMixedEntriesSafe(anime.mixed_entries ?? anime.mixedEntries);
  let matchedSeasonMixedEps: number | null = null;
  if (activeSeasonNumber !== null && mixedEntries.length > 0) {
    const seasonRows = mixedEntries.filter((entry) => {
      const t = String(entry.type || 'Season').toLowerCase();
      return !t.includes('movie') && !t.includes('ova') && !t.includes('special');
    });
    const matchedEntry =
      seasonRows.find((e) => Number(e.number) === activeSeasonNumber) ||
      seasonRows.find((e) => extractSeasonNumber(e.name) === activeSeasonNumber) ||
      seasonRows[activeSeasonNumber - 1];
    if (matchedEntry && Number(matchedEntry.episodes) > 0) {
      matchedSeasonMixedEps = Math.floor(Number(matchedEntry.episodes));
    }
  }

  const platformEpCount =
    primaryAiringPlatform?.episodeCount !== undefined &&
    primaryAiringPlatform?.episodeCount !== null &&
    Number(primaryAiringPlatform.episodeCount) > 0
      ? Math.floor(Number(primaryAiringPlatform.episodeCount))
      : null;

  const matrixTotalEps =
    bestMatrixRow && Number(bestMatrixRow.total_episodes) > 0
      ? Math.floor(Number(bestMatrixRow.total_episodes))
      : null;

  // Prefer authoritative D1 `episodes_count` before any potentially stale cached `episodesCount`
  const authoritativeEpisodesCountRaw =
    anime.episodes_count ?? anime.episodes ?? anime.episodesCount ?? anime.totalEpisodes ?? null;
  const authoritativeEpisodesCount =
    authoritativeEpisodesCountRaw !== null &&
    authoritativeEpisodesCountRaw !== undefined &&
    Number(authoritativeEpisodesCountRaw) > 0
      ? Math.floor(Number(authoritativeEpisodesCountRaw))
      : null;

  const totalEpisodes: number | null =
    platformEpCount ??
    matrixTotalEps ??
    matchedSeasonMixedEps ??
    authoritativeEpisodesCount;

  // Fallback count pill when no episode number is calculated yet:
  // prefer active platform season count if explicitly set, else authoritative D1 `episodes_count`
  const fallbackTotal =
    platformEpCount ??
    (explicitSeasonNumber !== null ? matrixTotalEps ?? matchedSeasonMixedEps : null) ??
    authoritativeEpisodesCount;
  const fallbackCountText = fallbackTotal ? `${fallbackTotal} EPS` : 'Airing';

  // 4. Calculate episode number releasing on targetDayName in IST
  const airingStartDate =
    primaryAiringPlatform?.airingStartDate ||
    (typeof anime.airing_start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(anime.airing_start_date)
      ? anime.airing_start_date
      : undefined) ||
    (typeof anime.airingStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(anime.airingStartDate)
      ? anime.airingStartDate
      : undefined);

  const episodeOffset =
    primaryAiringPlatform?.episodeOffset !== undefined && Number.isFinite(primaryAiringPlatform.episodeOffset)
      ? primaryAiringPlatform.episodeOffset
      : 0;

  const platformCurrentEpisode =
    primaryAiringPlatform?.currentEpisode !== undefined && primaryAiringPlatform.currentEpisode > 0
      ? primaryAiringPlatform.currentEpisode
      : primaryAiringPlatform?.liveEpisode !== undefined && primaryAiringPlatform.liveEpisode > 0
        ? primaryAiringPlatform.liveEpisode
        : null;

  const platformStartEpisode =
    primaryAiringPlatform?.startEpisode !== undefined && primaryAiringPlatform.startEpisode >= 1
      ? Math.floor(primaryAiringPlatform.startEpisode)
      : null;

  const matrixDubbedEpisodes =
    bestMatrixRow &&
    bestMatrixRow.dubbed_episodes !== undefined &&
    bestMatrixRow.dubbed_episodes !== null &&
    Number(bestMatrixRow.dubbed_episodes) > 0
      ? Math.floor(Number(bestMatrixRow.dubbed_episodes))
      : null;

  const persistedAnimeLiveEp = extractPersistedLiveEpisode(anime, rawSeasonLabel || null);
  const animeCurrentEpisodeRaw =
    persistedAnimeLiveEp ?? anime.live_episode ?? anime.currentEpisode ?? anime.latestEpisode ?? null;
  const animeCurrentEpisode =
    animeCurrentEpisodeRaw !== null &&
    animeCurrentEpisodeRaw !== undefined &&
    Number(animeCurrentEpisodeRaw) > 0
      ? Math.floor(Number(animeCurrentEpisodeRaw))
      : null;

  const epsPerAir = sanitizeEpisodesPerAirCount(
    explicitEpisodesPerAir ??
      primaryAiringPlatform?.episodesPerAir ??
      anime.episodesPerAir ??
      anime.episodes_per_air
  );

  const rawScheduleDay =
    primaryAiringPlatform?.broadcastDay?.trim() ||
    String(anime.broadcast_day ?? anime.broadcastDay ?? '').trim();
  const resolvedCadence = explicitCadence
    ? {
        kind: explicitCadence,
        weekday: explicitCadence === 'weekly' ? targetDayName : null,
      }
    : isDaily
      ? { kind: 'daily' as const, weekday: null }
      : resolveScheduleCadence(rawScheduleDay || targetDayName, airingStartDate);

  let calculatedEp: number | null = null;
  let calculatedEpEnd: number | null = null;
  let source: ScheduleEpisodeReleaseInfo['source'] = 'none';

  if (airingStartDate) {
    if (
      dayInfo.isoDate >= airingStartDate &&
      doesIsoDateMatchCadence(dayInfo.isoDate, resolvedCadence, airingStartDate)
    ) {
      const validSlots = countCadenceSlotsInclusive(airingStartDate, dayInfo.isoDate, resolvedCadence);
      const slotIndex = validSlots - 1 - episodeOffset;
      if (slotIndex >= 0) {
        const startEpBase = platformStartEpisode ?? 1;
        const epStart = startEpBase + slotIndex * epsPerAir;
        const epEnd = epStart + epsPerAir - 1;
        calculatedEp = epStart;
        calculatedEpEnd = epEnd;
        source = 'airingStartDate';
      }
    }
  } else if (
    platformCurrentEpisode !== null ||
    animeCurrentEpisode !== null ||
    platformStartEpisode !== null ||
    matrixDubbedEpisodes !== null
  ) {
    const baseEp =
      platformCurrentEpisode ??
      animeCurrentEpisode ??
      platformStartEpisode ??
      (matrixDubbedEpisodes as number);
    source =
      platformCurrentEpisode !== null ||
      animeCurrentEpisode !== null ||
      platformStartEpisode !== null
        ? 'currentEpisode'
        : 'dubMatrix';

    const minEpFloor = platformStartEpisode ?? 1;
    const isMultiDay =
      resolvedCadence.kind === 'daily' ||
      resolvedCadence.kind === 'mon-fri' ||
      resolvedCadence.kind === 'sat-sun';

    if (dayInfo.isToday) {
      if (hasAiredToday) {
        calculatedEpEnd = baseEp;
        calculatedEp =
          epsPerAir > 1 ? Math.max(minEpFloor, baseEp - epsPerAir + 1) : baseEp;
      } else {
        calculatedEp = baseEp + 1;
        calculatedEpEnd = baseEp + epsPerAir;
      }
    } else if (dayInfo.isFuture) {
      if (isMultiDay) {
        if (doesIsoDateMatchCadence(dayInfo.isoDate, resolvedCadence)) {
          const todayMatched = doesIsoDateMatchCadence(istNow.isoDate, resolvedCadence);
          const futureSlots =
            countCadenceSlotsInclusive(istNow.isoDate, dayInfo.isoDate, resolvedCadence) -
            (todayMatched ? 1 : 0);
          const stepsAhead = hasTodayBroadcastPassed
            ? futureSlots
            : futureSlots + (todayMatched ? 1 : 0);
          const effectiveSteps = Math.max(1, stepsAhead);
          calculatedEp = baseEp + (effectiveSteps - 1) * epsPerAir + 1;
          calculatedEpEnd = calculatedEp + epsPerAir - 1;
        }
      } else {
        calculatedEp = baseEp + 1;
        calculatedEpEnd = baseEp + epsPerAir;
      }
    } else {
      // Past day earlier in the same week
      if (isMultiDay) {
        if (doesIsoDateMatchCadence(dayInfo.isoDate, resolvedCadence)) {
          if (resolvedCadence.kind === 'daily' && epsPerAir === 1) {
            calculatedEp =
              baseEp + (hasTodayBroadcastPassed ? dayInfo.dayOffset : dayInfo.dayOffset + 1);
            calculatedEpEnd = calculatedEp;
          } else {
            const todayMatched = doesIsoDateMatchCadence(istNow.isoDate, resolvedCadence);
            const slotsElapsedAfterTarget = Math.max(
              0,
              countCadenceSlotsInclusive(dayInfo.isoDate, istNow.isoDate, resolvedCadence) -
                1 -
                (todayMatched && !hasTodayBroadcastPassed ? 1 : 0)
            );
            const endCandidate = Math.max(minEpFloor, baseEp - slotsElapsedAfterTarget * epsPerAir);
            calculatedEpEnd = endCandidate;
            calculatedEp = Math.max(minEpFloor, endCandidate - epsPerAir + 1);
          }
        }
      } else {
        calculatedEpEnd = baseEp;
        calculatedEp =
          epsPerAir > 1 ? Math.max(minEpFloor, baseEp - epsPerAir + 1) : baseEp;
      }
    }
  }

  const effectiveTotalEpisodes =
    totalEpisodes !== null &&
    totalEpisodes > 0 &&
    (platformStartEpisode === null || totalEpisodes >= platformStartEpisode)
      ? totalEpisodes
      : null;

  // Clamp episode start/end cleanly between 1 and effectiveTotalEpisodes
  if (calculatedEp !== null) {
    calculatedEp = Math.max(1, Math.floor(calculatedEp));
    if (effectiveTotalEpisodes !== null) {
      calculatedEp = Math.min(calculatedEp, effectiveTotalEpisodes);
    }
    if (calculatedEpEnd !== null) {
      calculatedEpEnd = Math.max(calculatedEp, Math.floor(calculatedEpEnd));
      if (effectiveTotalEpisodes !== null) {
        calculatedEpEnd = Math.min(calculatedEpEnd, effectiveTotalEpisodes);
      }
    } else {
      calculatedEpEnd = calculatedEp;
    }
  } else {
    calculatedEpEnd = null;
  }

  // 5. Build clean episode release badge (EP X / Y or EP X–Y / Y) and live/upcoming/TBA status pill
  const episodeRangeText =
    calculatedEp !== null
      ? calculatedEpEnd !== null && calculatedEpEnd > calculatedEp
        ? `${calculatedEp}–${calculatedEpEnd}`
        : `${calculatedEp}`
      : null;

  const episodeBadgeText =
    episodeRangeText !== null
      ? seasonLabel
        ? `${seasonLabel} • EP ${episodeRangeText}${effectiveTotalEpisodes ? ` / ${effectiveTotalEpisodes}` : ''}`
        : `EP ${episodeRangeText}${effectiveTotalEpisodes ? ` / ${effectiveTotalEpisodes}` : ''}`
      : null;

  let releaseState: ScheduleReleaseState = 'none';
  let statusPillText = formattedTimeIst || (dayInfo.isToday ? 'Today' : 'TBA');
  let isLiveNow = false;

  if (calculatedEp !== null) {
    if (!hasVerifiedTime) {
      releaseState = 'tba';
      statusPillText = dayInfo.isToday ? 'Today' : 'TBA';
    } else if (dayInfo.isToday) {
      if (hasAiredToday) {
        releaseState = 'live';
        isLiveNow = true;
        statusPillText = 'Live';
      } else {
        releaseState = 'upcoming';
        statusPillText = formattedTimeIst as string;
      }
    } else if (dayInfo.isFuture) {
      releaseState = 'future';
      statusPillText = formattedTimeIst as string;
    } else {
      releaseState = 'aired';
      statusPillText = formattedTimeIst as string;
    }
  } else if (!hasVerifiedTime) {
    releaseState = 'tba';
    statusPillText = dayInfo.isToday ? 'Today' : 'TBA';
  } else if (dayInfo.isToday) {
    if (hasAiredToday) {
      releaseState = 'live';
      isLiveNow = true;
      statusPillText = 'Live';
    } else {
      releaseState = 'upcoming';
      statusPillText = formattedTimeIst as string;
    }
  } else {
    releaseState = dayInfo.isFuture ? 'future' : 'aired';
    statusPillText = formattedTimeIst as string;
  }

  const isFinale =
    calculatedEp !== null &&
    calculatedEpEnd !== null &&
    effectiveTotalEpisodes !== null &&
    effectiveTotalEpisodes > 0 &&
    calculatedEp <= effectiveTotalEpisodes &&
    calculatedEpEnd >= effectiveTotalEpisodes;

  return {
    episodeNumber: calculatedEp,
    episodeEnd: calculatedEpEnd,
    episodesPerAir: epsPerAir,
    cadence: resolvedCadence.kind,
    totalEpisodes,
    seasonLabel,
    episodeBadgeText,
    fallbackCountText,
    releaseState,
    statusPillText,
    formattedTimeIst,
    isToday: dayInfo.isToday,
    isFuture: dayInfo.isFuture,
    isLiveNow,
    isFinale,
    source,
  };
}

/**
 * Dynamically calculates the accurate count of currently Airing/Ongoing/Simulcast animes
 * (including titles with platform-specific Airing status) across loaded catalog entries
 * and/or authoritative backend summary metadata.
 */
export function countAiringSimulcasts(
  rawItems: any[],
  apiReportedCount?: number | null,
  now: Date = new Date()
): number {
  let localCount = 0;
  if (Array.isArray(rawItems) && rawItems.length > 0) {
    const seenKeys = new Set<string>();
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const key =
        item.id !== undefined && item.id !== null
          ? `id:${String(item.id)}`
          : `title:${String(item.slug || item.title || '').trim().toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      if (isEffectivelyAiring(item, now)) {
        localCount++;
      }
    }
  }

  const normalizedApiCount =
    apiReportedCount !== undefined && apiReportedCount !== null && Number.isFinite(Number(apiReportedCount))
      ? Math.max(0, Math.floor(Number(apiReportedCount)))
      : 0;

  return Math.max(localCount, normalizedApiCount);
}

export interface SeasonReleasedEpisodesInfo {
  seasonNumber: number;
  isAiringSeason: boolean;
  releasedEpisodes: number | null;
  totalEpisodes: number | null;
  isRestricted: boolean;
  nextUnlockEpisode: number | null;
  nextUnlockLabel: string | null;
  helperText: string | null;
  source: 'completed' | 'upcoming' | 'airingStartDate' | 'dubMatrix' | 'currentEpisode' | 'unrestricted';
}

function getWeekdayNameFromIso(isoDate: string): CanonicalBroadcastDay | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return null;
  const utcDay = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  const idx = utcDay === 0 ? 6 : utcDay - 1;
  return CANONICAL_BROADCAST_DAYS[idx] ?? null;
}

function formatUnlockWhenLabel(
  daysUntil: number,
  targetDayName: CanonicalBroadcastDay | null,
  formattedTimeIst: string | null
): string | null {
  let dayLabel = '';
  if (daysUntil === 0) {
    dayLabel = 'Today';
  } else if (daysUntil === 1) {
    dayLabel = 'Tomorrow';
  } else if (targetDayName) {
    dayLabel = targetDayName;
  }
  if (!dayLabel && !formattedTimeIst) return null;
  if (dayLabel && formattedTimeIst) return `${dayLabel} ${formattedTimeIst}`;
  return dayLabel || formattedTimeIst;
}

function addDaysIsoLocal(isoDate: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function findNextValidCadenceOffset(
  fromIsoDate: string,
  cadence: ReturnType<typeof resolveScheduleCadence>,
  anchorIsoDate?: string | null
): { daysUntil: number; dayName: CanonicalBroadcastDay | null } | null {
  for (let offset = 1; offset <= 7; offset++) {
    const candidateIso = addDaysIsoLocal(fromIsoDate, offset);
    if (!candidateIso) continue;
    if (doesIsoDateMatchCadence(candidateIso, cadence, anchorIsoDate)) {
      return {
        daysUntil: offset,
        dayName: getWeekdayNameFromIso(candidateIso),
      };
    }
  }
  return null;
}

function extractMatrixSeasonStats(
  rawMatrix: unknown,
  seasonNumber: number
): {
  hasRows: boolean;
  hasOngoing: boolean;
  allComplete: boolean;
  anyComplete: boolean;
  maxDubbed: number | null;
} {
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) {
    return { hasRows: false, hasOngoing: false, allComplete: false, anyComplete: false, maxDubbed: null };
  }
  const matching = rawMatrix.filter(
    (r) => r && typeof r === 'object' && (Number((r as any).season_number ?? (r as any).season ?? 1) || 1) === seasonNumber
  ) as DubMatrixEntryLike[];
  if (matching.length === 0) {
    return { hasRows: false, hasOngoing: false, allComplete: false, anyComplete: false, maxDubbed: null };
  }
  let hasOngoing = false;
  let anyComplete = false;
  let allComplete = true;
  let maxDubbed: number | null = null;
  for (const row of matching) {
    const status = String(row.availability_status || '').trim().toLowerCase();
    if (status === 'ongoing' || status === 'partial' || status === 'announced') {
      hasOngoing = true;
    }
    if (status === 'complete') {
      anyComplete = true;
    } else {
      allComplete = false;
    }
    if (row.dubbed_episodes !== undefined && row.dubbed_episodes !== null && String(row.dubbed_episodes).trim() !== '') {
      const n = Math.floor(Number(row.dubbed_episodes));
      if (Number.isFinite(n) && n >= 0) {
        if (n > 0 || status === 'ongoing' || status === 'announced' || status === 'partial') {
          maxDubbed = maxDubbed === null ? n : Math.max(maxDubbed, n);
        }
      }
    }
  }
  return { hasRows: true, hasOngoing, allComplete, anyComplete, maxDubbed };
}

/**
 * Calculates how many episodes of a specific season have ALREADY officially released
 * as of the current IST (Asia/Kolkata) date and clock time.
 *
 * - ONLY locks unreleased episodes when the anime's main lifecycle status (`airing_status` / `status`)
 *   is `'Airing'`. If the main anime is `'Completed'` (even if a secondary platform in `platforms_data`
 *   has `status === 'Airing'`), returns `releasedEpisodes = totalEpisodes` (`isRestricted = false`).
 * - Airing seasons reuse the exact schedule formula (`airingStartDate`, `startEpisode`, `episodeOffset`,
 *   `broadcastDay`, `broadcastTime` in IST) so an episode releasing Today at 07:00 PM IST remains locked
 *   at 04:58 PM IST and unlocks automatically once 07:00 PM IST passes.
 * - Without `airingStartDate`, falls back to the highest `dubbed_episodes` in `anime_dub_matrix` for that
 *   season (or `currentEpisode` from `platforms_data`).
 */
export function resolveSeasonReleasedEpisodes(params: {
  anime: Record<string, any> | null | undefined;
  seasonNumber: number;
  totalEpisodes: number | null;
  seasonBreakdown?: {
    hasMatrixRows?: boolean;
    languages?: Array<{
      dubbedEpisodes: number | null;
      totalEpisodes: number | null;
      isComplete?: boolean;
      availabilityStatus?: string;
    }>;
  } | null;
  totalSeasons?: number;
  now?: Date;
}): SeasonReleasedEpisodesInfo {
  const {
    anime,
    seasonNumber: rawSeasonNum,
    totalEpisodes: rawTotalEps,
    seasonBreakdown,
    totalSeasons = 1,
    now = new Date(),
  } = params;

  const seasonNumber = Math.max(1, Math.floor(Number(rawSeasonNum) || 1));
  const totalEpisodes =
    rawTotalEps !== null && rawTotalEps !== undefined && Number(rawTotalEps) > 0
      ? Math.floor(Number(rawTotalEps))
      : null;

  const buildUnrestricted = (
    source: 'completed' | 'unrestricted',
    isAiringSeason = false
  ): SeasonReleasedEpisodesInfo => ({
    seasonNumber,
    isAiringSeason,
    releasedEpisodes: totalEpisodes,
    totalEpisodes,
    isRestricted: false,
    nextUnlockEpisode: null,
    nextUnlockLabel: null,
    helperText: null,
    source,
  });

  if (!anime || typeof anime !== 'object') {
    return buildUnrestricted('unrestricted', false);
  }

  // 1. Evaluate effective IST status:
  //    - If main effective status is 'Upcoming', lock all episodes (releasedEpisodes = 0) with a premiere helper note.
  //    - If main effective status is 'Completed' (even when a secondary platform in platforms_data is 'Airing'),
  //      keep all episodes unlocked so users can mark the full season as watched normally.
  //    - If main effective status is 'Airing' (including 'Upcoming' auto-flipped on/after airingStartDate),
  //      apply IST release gating.
  const effectiveMainStatus = getEffectiveStatus(anime, now);

  if (effectiveMainStatus === 'Upcoming') {
    const upcomingPlatforms = getUpcomingPlatformEntries(anime, now);
    const fallbackPlatforms =
      upcomingPlatforms.length > 0
        ? upcomingPlatforms
        : resolveAllPlatformWatchEntries(anime).filter(
            (p) => p.status !== 'Completed' && p.status !== 'Partial'
          );
    const premierePlatform =
      fallbackPlatforms.find((p) => Boolean(p.airingStartDate)) ||
      fallbackPlatforms.find((p) => Boolean(p.broadcastTime || p.broadcastDay)) ||
      fallbackPlatforms[0] ||
      null;

    const premiereStartDate =
      premierePlatform?.airingStartDate || extractEffectiveAiringStartDate(anime);
    const premiereRawTime =
      premierePlatform?.broadcastTime?.trim() || normalizeBroadcastTime(anime) || '';
    const premiereFormattedTime = formatBroadcastTimeIst(premiereRawTime);
    const premiereShortDate = formatShortMonthDay(premiereStartDate);
    const premiereStartEp =
      premierePlatform?.startEpisode !== undefined &&
      Number.isFinite(premierePlatform.startEpisode) &&
      premierePlatform.startEpisode >= 1
        ? Math.floor(premierePlatform.startEpisode)
        : 1;
    const hasEpisodes = totalEpisodes !== null && totalEpisodes > 0;
    const prePremiereReleased =
      premiereStartEp > 1
        ? hasEpisodes
          ? Math.min(totalEpisodes, premiereStartEp - 1)
          : premiereStartEp - 1
        : 0;
    const premiereLabel = premiereShortDate
      ? premiereFormattedTime
        ? `${premiereShortDate} at ${premiereFormattedTime}`
        : premiereShortDate
      : premiereFormattedTime;
    const helperText = premiereShortDate
      ? premiereFormattedTime
        ? `Premieres ${premiereShortDate} at ${premiereFormattedTime}`
        : `Premieres ${premiereShortDate}`
      : 'Upcoming • Episodes unlock on premiere';

    return {
      seasonNumber,
      isAiringSeason: false,
      releasedEpisodes: prePremiereReleased,
      totalEpisodes,
      isRestricted: hasEpisodes && prePremiereReleased < totalEpisodes,
      nextUnlockEpisode:
        hasEpisodes && prePremiereReleased < totalEpisodes ? prePremiereReleased + 1 : null,
      nextUnlockLabel: premiereLabel || null,
      helperText,
      source: premiereStartDate ? 'airingStartDate' : 'upcoming',
    };
  }

  if (effectiveMainStatus !== 'Airing') {
    return buildUnrestricted('completed', false);
  }

  const explicitAiringPlatforms = getAiringPlatformEntries(anime, now);
  const airingPlatforms =
    explicitAiringPlatforms.length > 0
      ? explicitAiringPlatforms
      : resolveAllPlatformWatchEntries(anime).filter(
          (p) => !p.status || p.status === 'Airing' || p.status === 'Upcoming'
        );
  const matrixStats = extractMatrixSeasonStats(anime.dub_matrix ?? anime.dubMatrix, seasonNumber);

  // Extract breakdown-level language dub stats as well
  let breakdownMaxDubbed: number | null = null;
  let breakdownHasOngoing = false;
  let breakdownAnyComplete = false;
  if (seasonBreakdown?.languages && seasonBreakdown.languages.length > 0) {
    for (const lang of seasonBreakdown.languages) {
      const st = String(lang.availabilityStatus || '').toLowerCase();
      if (st === 'ongoing' || st === 'partial' || st === 'announced') {
        breakdownHasOngoing = true;
      }
      if (lang.isComplete || st === 'complete') {
        breakdownAnyComplete = true;
      }
      if (typeof lang.dubbedEpisodes === 'number' && Number.isFinite(lang.dubbedEpisodes) && lang.dubbedEpisodes >= 0) {
        if (lang.dubbedEpisodes > 0 || st === 'ongoing' || st === 'announced' || st === 'partial') {
          breakdownMaxDubbed =
            breakdownMaxDubbed === null
              ? Math.floor(lang.dubbedEpisodes)
              : Math.max(breakdownMaxDubbed, Math.floor(lang.dubbedEpisodes));
        }
      }
    }
  }

  // 2. Match airing platforms to this specific season
  const taggedAiringPlatforms = airingPlatforms.filter(
    (p) => extractSeasonNumber(p.seasonLabel || p.label) !== null
  );
  const exactSeasonPlatforms = taggedAiringPlatforms.filter(
    (p) => extractSeasonNumber(p.seasonLabel || p.label) === seasonNumber
  );
  const untaggedAiringPlatforms = airingPlatforms.filter(
    (p) => extractSeasonNumber(p.seasonLabel || p.label) === null
  );

  const animeExplicitCurrentSeason = extractSeasonNumber(
    extractPersistedCurrentSeason(anime) ?? anime.current_season ?? anime.season
  );

  let isThisSeasonAiring = false;
  let matchedPlatforms: ResolvedPlatformWatchEntry[] = [];

  if (exactSeasonPlatforms.length > 0) {
    isThisSeasonAiring = true;
    matchedPlatforms = exactSeasonPlatforms;
  } else if (taggedAiringPlatforms.length > 0 && untaggedAiringPlatforms.length === 0) {
    // Airing platforms explicitly point to OTHER season(s), so this season is Completed unless matrix says ongoing
    isThisSeasonAiring = matrixStats.hasOngoing || breakdownHasOngoing;
    matchedPlatforms = [];
  } else if (totalSeasons > 1) {
    // Multi-season airing anime with untagged airing platforms
    if (animeExplicitCurrentSeason !== null) {
      isThisSeasonAiring = seasonNumber === animeExplicitCurrentSeason;
    } else if (matrixStats.hasOngoing || breakdownHasOngoing) {
      isThisSeasonAiring = true;
    } else if (matrixStats.anyComplete || breakdownAnyComplete) {
      isThisSeasonAiring = false;
    } else {
      // Default to latest season as the actively airing season
      isThisSeasonAiring = seasonNumber === totalSeasons;
    }
    matchedPlatforms = isThisSeasonAiring ? untaggedAiringPlatforms : [];
  } else {
    // Single-season airing anime
    isThisSeasonAiring = true;
    matchedPlatforms = airingPlatforms;
  }

  if (!isThisSeasonAiring) {
    return buildUnrestricted('completed', false);
  }

  // Pick the richest airing platform (prefer one with airingStartDate, then broadcastDay/Time, then currentEpisode)
  const primaryPlatform =
    matchedPlatforms.find((p) => Boolean(p.airingStartDate)) ||
    matchedPlatforms.find((p) => Boolean(p.broadcastDay || p.broadcastTime)) ||
    matchedPlatforms.find((p) => p.currentEpisode !== undefined && p.currentEpisode > 0) ||
    matchedPlatforms[0] ||
    null;

  const istNow = getIstDateParts(now);

  const rawDay =
    primaryPlatform?.broadcastDay?.trim() ||
    String(anime.broadcast_day ?? anime.broadcastDay ?? '').trim();
  const cadenceToken = normalizeCadenceToken(rawDay);
  const canonicalDay =
    cadenceToken &&
    cadenceToken !== 'Daily' &&
    cadenceToken !== 'Mon-Fri' &&
    cadenceToken !== 'Sat-Sun'
      ? normalizeBroadcastDay({ broadcast_day: cadenceToken })
      : null;

  const rawTime =
    primaryPlatform?.broadcastTime?.trim() ||
    normalizeBroadcastTime(anime) ||
    '';
  const broadcastMinutes = parseBroadcastTimeMinutes(rawTime);
  const formattedTimeIst = formatBroadcastTimeIst(rawTime);
  const hasVerifiedTime = broadcastMinutes !== null && Boolean(formattedTimeIst);

  const airingStartDate =
    primaryPlatform?.airingStartDate ||
    (typeof anime.airing_start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(anime.airing_start_date)
      ? anime.airing_start_date
      : undefined) ||
    (typeof anime.airingStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(anime.airingStartDate)
      ? anime.airingStartDate
      : undefined);

  const episodeOffset =
    primaryPlatform?.episodeOffset !== undefined && Number.isFinite(primaryPlatform.episodeOffset)
      ? primaryPlatform.episodeOffset
      : 0;

  const startEpisode =
    primaryPlatform?.startEpisode !== undefined && primaryPlatform.startEpisode >= 1
      ? Math.floor(primaryPlatform.startEpisode)
      : 1;

  const epsPerAir = sanitizeEpisodesPerAirCount(
    primaryPlatform?.episodesPerAir ?? anime.episodesPerAir ?? anime.episodes_per_air
  );
  const cadence = resolveScheduleCadence(rawDay, airingStartDate);

  let released: number | null = null;
  let source: SeasonReleasedEpisodesInfo['source'] = 'unrestricted';
  let nextUnlockLabel: string | null = null;

  if (airingStartDate) {
    const diffDays = daysBetweenIsoDates(airingStartDate, istNow.isoDate);
    if (diffDays !== null) {
      source = 'airingStartDate';
      const firstValidDate =
        advanceIsoDateByCadenceSlots(airingStartDate, Math.max(0, episodeOffset), cadence) ||
        airingStartDate;

      if (istNow.isoDate < firstValidDate) {
        released = Math.max(0, startEpisode - 1);
        const daysUntilFirst = Math.max(
          0,
          daysBetweenIsoDates(istNow.isoDate, firstValidDate) ?? Math.abs(diffDays)
        );
        const firstWeekday =
          canonicalDay || getWeekdayNameFromIso(firstValidDate) || istNow.dayName;
        nextUnlockLabel = formatUnlockWhenLabel(daysUntilFirst, firstWeekday, formattedTimeIst);
      } else {
        const validSlots = countCadenceSlotsInclusive(airingStartDate, istNow.isoDate, cadence);
        const slotIndex = validSlots - 1 - episodeOffset;
        const airsToday = doesIsoDateMatchCadence(istNow.isoDate, cadence, airingStartDate);

        if (slotIndex < 0) {
          released = Math.max(0, startEpisode - 1);
          const daysUntilFirst = Math.max(
            0,
            daysBetweenIsoDates(istNow.isoDate, firstValidDate) ?? 0
          );
          nextUnlockLabel = formatUnlockWhenLabel(
            daysUntilFirst,
            getWeekdayNameFromIso(firstValidDate),
            formattedTimeIst
          );
        } else if (
          airsToday &&
          hasVerifiedTime &&
          istNow.minutesSinceMidnight < (broadcastMinutes as number)
        ) {
          const epStart = startEpisode + slotIndex * epsPerAir;
          released = Math.max(0, epStart - 1);
          nextUnlockLabel = formatUnlockWhenLabel(0, istNow.dayName, formattedTimeIst);
        } else {
          const epEnd = startEpisode + (slotIndex + 1) * epsPerAir - 1;
          released = Math.max(0, epEnd);
          const nextSlot = findNextValidCadenceOffset(istNow.isoDate, cadence, airingStartDate);
          if (nextSlot) {
            nextUnlockLabel = formatUnlockWhenLabel(
              nextSlot.daysUntil,
              nextSlot.dayName,
              formattedTimeIst
            );
          }
        }
      }
    }
  }

  // Fallback when no airingStartDate is set: prefer explicit admin liveEpisode/currentEpisode, else highest dubbed_episodes in anime_dub_matrix
  if (released === null) {
    const matrixCandidate =
      matrixStats.maxDubbed !== null && breakdownMaxDubbed !== null
        ? Math.max(matrixStats.maxDubbed, breakdownMaxDubbed)
        : matrixStats.maxDubbed ?? breakdownMaxDubbed;

    let platformCurrentEp: number | null = null;
    for (const p of matchedPlatforms) {
      const rawEp = p.currentEpisode ?? p.liveEpisode;
      if (rawEp !== undefined && rawEp !== null && rawEp > 0) {
        const ep = Math.floor(rawEp);
        platformCurrentEp = platformCurrentEp === null ? ep : Math.max(platformCurrentEp, ep);
      }
    }

    const persistedAnimeLiveEp = extractPersistedLiveEpisode(anime, seasonNumber);
    const animeCurrentRaw =
      persistedAnimeLiveEp ?? anime.live_episode ?? anime.currentEpisode ?? anime.latestEpisode ?? null;
    const animeCurrentEp =
      animeCurrentRaw !== null && animeCurrentRaw !== undefined && Number(animeCurrentRaw) > 0
        ? Math.floor(Number(animeCurrentRaw))
        : null;

    const explicitLiveEp = platformCurrentEp ?? animeCurrentEp;
    if (explicitLiveEp !== null) {
      released = explicitLiveEp;
      source = 'currentEpisode';
    } else if (matrixCandidate !== null) {
      released = matrixCandidate;
      source = 'dubMatrix';
    }

    // Compute helpful next-unlock label if broadcast schedule is verified
    if (released !== null && cadence.kind !== 'unknown') {
      const airsToday = doesIsoDateMatchCadence(istNow.isoDate, cadence);
      if (airsToday && hasVerifiedTime && istNow.minutesSinceMidnight < (broadcastMinutes as number)) {
        nextUnlockLabel = formatUnlockWhenLabel(0, istNow.dayName, formattedTimeIst);
      } else if (cadence.kind === 'weekly' && canonicalDay) {
        const targetIdx = CANONICAL_BROADCAST_DAYS.indexOf(canonicalDay);
        if (targetIdx >= 0) {
          let daysUntil = (targetIdx - istNow.weekdayIndex + 7) % 7;
          if (daysUntil === 0 && hasVerifiedTime && istNow.minutesSinceMidnight >= (broadcastMinutes as number)) {
            daysUntil = 7;
          }
          nextUnlockLabel = formatUnlockWhenLabel(daysUntil, canonicalDay, formattedTimeIst);
        }
      } else {
        const nextSlot = findNextValidCadenceOffset(istNow.isoDate, cadence);
        if (nextSlot) {
          nextUnlockLabel = formatUnlockWhenLabel(
            nextSlot.daysUntil,
            nextSlot.dayName,
            formattedTimeIst
          );
        }
      }
    }
  }

  // If no release data is available at all, avoid locking episodes arbitrarily
  if (released === null) {
    return buildUnrestricted('unrestricted', true);
  }

  const clampedReleased =
    totalEpisodes !== null
      ? Math.max(0, Math.min(Math.floor(released), totalEpisodes))
      : Math.max(0, Math.floor(released));

  const isRestricted = totalEpisodes !== null && clampedReleased < totalEpisodes;
  const nextUnlockEpisode = isRestricted ? clampedReleased + 1 : null;

  let helperText: string | null = null;
  if (isRestricted && totalEpisodes !== null && nextUnlockEpisode !== null) {
    const baseText = `${clampedReleased} of ${totalEpisodes} episodes released`;
    helperText = nextUnlockLabel
      ? `${baseText} • Ep ${nextUnlockEpisode} unlocks ${nextUnlockLabel}`
      : baseText;
  }

  return {
    seasonNumber,
    isAiringSeason: true,
    releasedEpisodes: clampedReleased,
    totalEpisodes,
    isRestricted,
    nextUnlockEpisode,
    nextUnlockLabel: isRestricted ? nextUnlockLabel : null,
    helperText,
    source,
  };
}

function isDateOrIsoArg(value: unknown): value is Date | string {
  return value instanceof Date || typeof value === 'string';
}

function looksLikeAnimeRecord(obj: Record<string, unknown>): boolean {
  return (
    'platforms_data' in obj ||
    'streaming_partners' in obj ||
    'streamingPartners' in obj ||
    'airing_platforms' in obj ||
    'mixed_entries' in obj ||
    'mixedEntries' in obj ||
    'airing_status' in obj ||
    'episodes_count' in obj ||
    'title' in obj
  );
}

/**
 * Pure IST helper that computes whether an airing platform entry or anime-level airing
 * schedule has finished its final episode (respecting open-ended/unknown-total safety guards,
 * multi-season active season episode totals, broadcastTime / TBA Finale Day rules, and
 * manual liveEpisode / currentEpisode same-day broadcast rules).
 */
export function isAiringEntryFinished(
  entryOrAnime: Record<string, unknown> | null | undefined,
  nowOrAnimeContext?: Date | string | Record<string, unknown> | null,
  maybeNowOrContext?: Date | string | Record<string, unknown> | null
): boolean {
  if (!entryOrAnime || typeof entryOrAnime !== 'object') return false;

  const now: Date | string = isDateOrIsoArg(nowOrAnimeContext)
    ? nowOrAnimeContext
    : isDateOrIsoArg(maybeNowOrContext)
      ? maybeNowOrContext
      : new Date();

  const animeContext: Record<string, unknown> | null = !isDateOrIsoArg(nowOrAnimeContext)
    ? (nowOrAnimeContext ?? null)
    : !isDateOrIsoArg(maybeNowOrContext)
      ? (maybeNowOrContext ?? null)
      : null;

  if (animeContext === null && looksLikeAnimeRecord(entryOrAnime)) {
    if (isOpenEndedOngoingSeries(entryOrAnime)) return false;
    const effective = getEffectiveStatus(entryOrAnime, now);
    if (effective === 'Upcoming') return false;
    return !isEffectivelyAiring(entryOrAnime, now) && effective === 'Completed';
  }

  if (animeContext && isOpenEndedOngoingSeries(animeContext)) {
    return false;
  }

  const effectivePlatStatus = getEffectivePlatformStatus(
    {
      ...entryOrAnime,
      status: (entryOrAnime.status as string | null | undefined) ?? 'Airing',
    },
    undefined,
    now,
    animeContext
  );
  return effectivePlatStatus === 'Completed';
}

/**
 * Pure IST helper returning the effective lifecycle status of an anime record
 * (`'Airing' | 'Completed' | 'Upcoming' | 'Partial'`), accounting for scheduled
 * `airingStartDate` start and automatic `Airing` -> `Completed` finale transitions.
 */
export function resolveEffectiveAnimeStatus(
  anime: Record<string, unknown> | null | undefined,
  now: Date | string = new Date()
): EffectiveStatus {
  return getEffectiveStatus(anime, now);
}



