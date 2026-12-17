/**
 * Single Canonical Lifecycle Status utility for AniDub India.
 * Reconciles legacy D1 `status` and `airing_status` columns into one
 * authoritative lifecycle value: 'Airing' | 'Completed' | 'Upcoming',
 * and supports IST-based Scheduled Airing Start (`Upcoming` -> `Airing`).
 */

import {
  isPendingSubmission as isPendingModerationSubmission,
  type ModerationRecordLike,
} from './moderationStatus';

export type CanonicalAnimeStatus = 'Airing' | 'Completed' | 'Upcoming';
export type EffectiveStatus = CanonicalAnimeStatus | 'Partial';

export interface AnimeStatusInput extends ModerationRecordLike {
  status?: string | null;
  airing_status?: string | null;
  submissionStatus?: string | null;
  approval_status?: string | null;
  airingStartDate?: string | null;
  airing_start_date?: string | null;
  broadcastDay?: string | null;
  broadcast_day?: string | null;
  broadcastTime?: string | null;
  broadcast_time?: string | null;
  airTime?: string | null;
  title?: string | null;
  slug?: string | null;
  episodes_count?: unknown;
  episodesCount?: unknown;
  episodes?: unknown;
  totalEpisodes?: unknown;
  episode_count?: unknown;
  current_season?: unknown;
  currentSeason?: unknown;
  season?: unknown;
  live_episode?: unknown;
  liveEpisode?: unknown;
  currentEpisode?: unknown;
  latestEpisode?: unknown;
  mixed_entries?: unknown;
  mixedEntries?: unknown;
  platforms_data?: unknown;
  streaming_partners?: unknown;
  streamingPartners?: unknown;
  airing_platforms?: unknown;
  finale_date_ist?: string | null;
  dub_matrix?: unknown;
  dubMatrix?: unknown;
}

export interface FinaleCompletionStatus {
  isAutoCompleted: boolean;
  isFinaleDayToday: boolean;
  isPastFinaleDay: boolean;
  finaleDateIso: string | null;
  releasedEpisodes: number | null;
  totalEpisodes: number | null;
}

const IST_OFFSET_MS = 330 * 60 * 1000; // Asia/Kolkata fixed UTC+05:30 (no DST)
const MS_PER_DAY = 86_400_000;
const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const OPEN_ENDED_SERIES_PATTERNS: RegExp[] = [
  /\bone\s*piece\b/i,
  /\bdetective\s*conan\b/i,
  /\bcase\s*closed\b/i,
  /\bdoraemon\b/i,
  /\bcrayon\s*shin[\s-]*chan\b/i,
  /\bshin[\s-]*chan\b/i,
  /\bsazae[\s-]*san\b/i,
  /\bchibi\s*maruko[\s-]*chan\b/i,
  /\bnintama\s*rantarou\b/i,
  /\banpanman\b/i,
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Validates and normalizes an ISO date string (`YYYY-MM-DD`).
 */
export function normalizeIsoDateOnly(raw: unknown): string | null {
  const cleaned = String(raw ?? '').trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return cleaned;
}

interface IstClockParts {
  isoDate: string;
  minutesSinceMidnight: number;
  hasClockTime: boolean;
}

function getIstClockParts(nowIST?: Date | string | null): IstClockParts {
  if (typeof nowIST === 'string') {
    const trimmed = nowIST.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const valid = normalizeIsoDateOnly(trimmed);
      if (valid) {
        return { isoDate: valid, minutesSinceMidnight: 0, hasClockTime: false };
      }
    }
    const parsedDate = new Date(trimmed);
    if (Number.isFinite(parsedDate.getTime())) {
      const shifted = new Date(parsedDate.getTime() + IST_OFFSET_MS);
      return {
        isoDate: `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`,
        minutesSinceMidnight: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
        hasClockTime: true,
      };
    }
  }
  const ref = nowIST instanceof Date && Number.isFinite(nowIST.getTime()) ? nowIST : new Date();
  const shifted = new Date(ref.getTime() + IST_OFFSET_MS);
  return {
    isoDate: `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`,
    minutesSinceMidnight: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    hasClockTime: true,
  };
}

/**
 * Returns today's calendar date in IST (`Asia/Kolkata`) as `YYYY-MM-DD`.
 * Accepts either a `Date` object or an already-formatted `YYYY-MM-DD` string.
 */
export function getTodayIstIso(nowIST?: Date | string | null): string {
  return getIstClockParts(nowIST).isoDate;
}

function daysBetweenIsoDatesLocal(startIso: string, targetIso: string): number | null {
  const s = normalizeIsoDateOnly(startIso);
  const t = normalizeIsoDateOnly(targetIso);
  if (!s || !t) return null;
  const [sy, sm, sd] = s.split('-').map(Number);
  const [ty, tm, td] = t.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  if (!Number.isFinite(startUtc) || !Number.isFinite(targetUtc)) return null;
  return Math.round((targetUtc - startUtc) / MS_PER_DAY);
}

const IST_WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function getIstWeekdayName(isoDate: string): string | null {
  const valid = normalizeIsoDateOnly(isoDate);
  if (!valid) return null;
  const [y, m, d] = valid.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (!Number.isFinite(dt.getTime())) return null;
  return IST_WEEKDAY_NAMES[dt.getUTCDay()] ?? null;
}

function addDaysToIsoDate(isoDate: string, daysToAdd: number): string | null {
  const valid = normalizeIsoDateOnly(isoDate);
  if (!valid || !Number.isFinite(daysToAdd)) return null;
  const [y, m, d] = valid.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(daysToAdd)));
  if (!Number.isFinite(dt.getTime())) return null;
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function parseIstBroadcastTimeMinutes(rawTime: unknown): number | null {
  const cleaned = String(rawTime ?? '')
    .replace(/\bist\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (/\b(tba|tbd|unverified|not verified|unknown|n\/a)\b/i.test(cleaned)) return null;

  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(cleaned);
  if (m12) {
    let hours = Number(m12[1]);
    const minutes = m12[2] !== undefined ? Number(m12[2]) : 0;
    const meridiem = m12[3].toLowerCase();
    if (
      !Number.isFinite(hours) ||
      hours < 1 ||
      hours > 12 ||
      !Number.isFinite(minutes) ||
      minutes < 0 ||
      minutes > 59
    ) {
      return null;
    }
    if (meridiem === 'am') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
    return hours * 60 + minutes;
  }

  const m24 = /^(\d{1,2}):(\d{2})$/.exec(cleaned);
  if (m24) {
    const hours = Number(m24[1]);
    const minutes = Number(m24[2]);
    if (
      !Number.isFinite(hours) ||
      hours < 0 ||
      hours > 23 ||
      !Number.isFinite(minutes) ||
      minutes < 0 ||
      minutes > 59
    ) {
      return null;
    }
    return hours * 60 + minutes;
  }

  return null;
}

function parsePositiveInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || /[?+]|\b(tba|tbd|ongoing|unknown)\b/i.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  }
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

export type ScheduleCadenceKind = 'daily' | 'mon-fri' | 'sat-sun' | 'weekly' | 'unknown';

export interface ResolvedScheduleCadence {
  kind: ScheduleCadenceKind;
  weekday: string | null;
}

export function sanitizeEpisodesPerAirCount(raw: unknown): number {
  const n = parsePositiveInt(raw);
  if (n === null) return 1;
  return Math.max(1, Math.min(24, n));
}

export function normalizeCadenceToken(
  rawDay: unknown
): 'Daily' | 'Mon-Fri' | 'Sat-Sun' | string | null {
  const cleaned = String(rawDay ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase().replace(/\u2013|\u2014/g, '-');
  if (lower === 'daily' || lower === 'every day' || lower === 'everyday') return 'Daily';
  if (
    lower === 'mon-fri' ||
    lower === 'mon - fri' ||
    lower === 'mon to fri' ||
    lower === 'monday-friday' ||
    lower === 'monday - friday' ||
    lower === 'monday to friday' ||
    lower === 'weekday' ||
    lower === 'weekdays' ||
    lower === 'mon-fri (weekdays)'
  ) {
    return 'Mon-Fri';
  }
  if (
    lower === 'sat-sun' ||
    lower === 'sat - sun' ||
    lower === 'sat to sun' ||
    lower === 'saturday-sunday' ||
    lower === 'saturday - sunday' ||
    lower === 'saturday to sunday' ||
    lower === 'weekend' ||
    lower === 'weekends' ||
    lower === 'sat-sun (weekends)'
  ) {
    return 'Sat-Sun';
  }
  const dayAliases: Record<string, string> = {
    mon: 'Monday',
    monday: 'Monday',
    tue: 'Tuesday',
    tues: 'Tuesday',
    tuesday: 'Tuesday',
    wed: 'Wednesday',
    wednesday: 'Wednesday',
    thu: 'Thursday',
    thur: 'Thursday',
    thurs: 'Thursday',
    thursday: 'Thursday',
    fri: 'Friday',
    friday: 'Friday',
    sat: 'Saturday',
    saturday: 'Saturday',
    sun: 'Sunday',
    sunday: 'Sunday',
  };
  if (dayAliases[lower]) return dayAliases[lower];
  return cleaned;
}

export function resolveScheduleCadence(
  rawDay?: string | null,
  airingStartDate?: string | null
): ResolvedScheduleCadence {
  const token = normalizeCadenceToken(rawDay);
  if (token === 'Daily') return { kind: 'daily', weekday: null };
  if (token === 'Mon-Fri') return { kind: 'mon-fri', weekday: null };
  if (token === 'Sat-Sun') return { kind: 'sat-sun', weekday: null };
  if (token && IST_WEEKDAY_NAMES.includes(token as (typeof IST_WEEKDAY_NAMES)[number])) {
    return { kind: 'weekly', weekday: token };
  }
  const startWeekday = airingStartDate ? getIstWeekdayName(airingStartDate) : null;
  if (startWeekday) {
    return { kind: 'weekly', weekday: startWeekday };
  }
  return { kind: 'unknown', weekday: null };
}

function getIsoDayOfWeekUtc(isoDate: string): number | null {
  const valid = normalizeIsoDateOnly(isoDate);
  if (!valid) return null;
  const [y, m, d] = valid.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return Number.isFinite(dt.getTime()) ? dt.getUTCDay() : null;
}

function doesDayOfWeekMatchCadenceKind(
  dayOfWeek: number,
  kind: 'mon-fri' | 'sat-sun'
): boolean {
  if (kind === 'mon-fri') {
    return dayOfWeek >= 1 && dayOfWeek <= 5;
  }
  return dayOfWeek === 0 || dayOfWeek === 6;
}

export function doesIsoDateMatchCadence(
  isoDate: string,
  cadence: ResolvedScheduleCadence,
  anchorIsoDate?: string | null
): boolean {
  const dow = getIsoDayOfWeekUtc(isoDate);
  if (dow === null) return false;
  if (cadence.kind === 'daily') return true;
  if (cadence.kind === 'mon-fri' || cadence.kind === 'sat-sun') {
    return doesDayOfWeekMatchCadenceKind(dow, cadence.kind);
  }
  if (cadence.kind === 'weekly') {
    if (anchorIsoDate) {
      const diff = daysBetweenIsoDatesLocal(anchorIsoDate, isoDate);
      if (diff !== null) return ((diff % 7) + 7) % 7 === 0;
    }
    if (cadence.weekday) {
      return IST_WEEKDAY_NAMES[dow] === cadence.weekday;
    }
    return false;
  }
  return false;
}

/**
 * Counts valid airing slots between `startIso` and `endIso` (inclusive).
 * Returns 0 when `endIso < startIso` or dates are invalid.
 */
export function countCadenceSlotsInclusive(
  startIso: string,
  endIso: string,
  cadence: ResolvedScheduleCadence
): number {
  const diffDays = daysBetweenIsoDatesLocal(startIso, endIso);
  if (diffDays === null || diffDays < 0) return 0;

  if (cadence.kind === 'daily') {
    return diffDays + 1;
  }
  if (cadence.kind === 'mon-fri' || cadence.kind === 'sat-sun') {
    const startDow = getIsoDayOfWeekUtc(startIso);
    if (startDow === null) return 0;
    const totalDays = diffDays + 1;
    const fullWeeks = Math.floor(totalDays / 7);
    const remainder = totalDays % 7;
    const perWeek = cadence.kind === 'mon-fri' ? 5 : 2;
    let count = fullWeeks * perWeek;
    for (let i = 0; i < remainder; i++) {
      if (doesDayOfWeekMatchCadenceKind((startDow + i) % 7, cadence.kind)) {
        count++;
      }
    }
    return count;
  }
  // weekly / unknown: anchored weekly slots starting at startIso
  return Math.floor(diffDays / 7) + 1;
}

/**
 * Finds the ISO date of the 0-based `slotIndex` valid airing slot >= `startIso`.
 * Example: `slotIndex = 0` is `startIso` itself for Daily/Weekly, or the first Mon-Fri >= `startIso`.
 */
export function advanceIsoDateByCadenceSlots(
  startIso: string,
  slotIndex: number,
  cadence: ResolvedScheduleCadence
): string | null {
  const validStart = normalizeIsoDateOnly(startIso);
  if (!validStart || !Number.isFinite(slotIndex)) return null;
  const targetSlots = Math.max(0, Math.trunc(slotIndex));

  if (cadence.kind === 'daily') {
    return addDaysToIsoDate(validStart, targetSlots);
  }
  if (cadence.kind === 'mon-fri' || cadence.kind === 'sat-sun') {
    let cursor = validStart;
    for (let guard = 0; guard < 7; guard++) {
      const dow = getIsoDayOfWeekUtc(cursor);
      if (dow !== null && doesDayOfWeekMatchCadenceKind(dow, cadence.kind)) break;
      const next = addDaysToIsoDate(cursor, 1);
      if (!next) return null;
      cursor = next;
    }
    const perWeek = cadence.kind === 'mon-fri' ? 5 : 2;
    const fullWeeks = Math.floor(targetSlots / perWeek);
    let remaining = targetSlots % perWeek;
    if (fullWeeks > 0) {
      const jumped = addDaysToIsoDate(cursor, fullWeeks * 7);
      if (!jumped) return null;
      cursor = jumped;
    }
    while (remaining > 0) {
      const next = addDaysToIsoDate(cursor, 1);
      if (!next) return null;
      cursor = next;
      const dow = getIsoDayOfWeekUtc(cursor);
      if (dow !== null && doesDayOfWeekMatchCadenceKind(dow, cadence.kind)) {
        remaining--;
      }
    }
    return cursor;
  }
  return addDaysToIsoDate(validStart, targetSlots * 7);
}

function parseSeasonNumLocal(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  const str = String(raw).trim();
  if (!str) return null;
  const match = /(?:^|\b)(?:season\s*|s)(\d{1,2})(?:\b|$)/i.exec(str) || /^(\d{1,2})$/.exec(str);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

function hasOpenEndedEpisodeToken(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  return /\?|\+|\b(tba|tbd|ongoing|unknown|infinite)\b/i.test(trimmed);
}

/**
 * Safety guard: returns true if the anime is an open-ended / indefinite ongoing series
 * (e.g. One Piece, Detective Conan, Doraemon, Crayon Shin-chan) or has an explicitly
 * open-ended episode count token (`?`, `TBA`, `1000+`) so it is NEVER auto-completed.
 */
export function isOpenEndedOngoingSeries(item?: (AnimeStatusInput & Record<string, unknown>) | null): boolean {
  if (!item || typeof item !== 'object') return false;

  const title = String(item.title ?? '').trim();
  const slug = String(item.slug ?? '').trim();
  for (const rx of OPEN_ENDED_SERIES_PATTERNS) {
    if ((title && rx.test(title)) || (slug && rx.test(slug))) {
      return true;
    }
  }

  if (
    hasOpenEndedEpisodeToken(item.episodes_count) ||
    hasOpenEndedEpisodeToken(item.episodesCount) ||
    hasOpenEndedEpisodeToken(item.episodes) ||
    hasOpenEndedEpisodeToken(item.totalEpisodes) ||
    hasOpenEndedEpisodeToken(item.episode_count)
  ) {
    return true;
  }

  return false;
}

interface ParsedMixedSeasonEntry {
  seasonNum: number;
  episodes: number | null;
  hasOpenEndedEpisodes: boolean;
  isCurrentSeason: boolean;
  liveEpisode: number | null;
}

function parseMixedSeasonEntriesLocal(raw: unknown): ParsedMixedSeasonEntry[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const seasons: ParsedMixedSeasonEntry[] = [];
  let seq = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const typeToken = String(rec.type ?? 'season').trim().toLowerCase();
    if (typeToken === 'movie' || typeToken === 'film' || typeToken === 'ova' || typeToken === 'special') {
      continue;
    }
    seq += 1;
    const seasonNum =
      parseSeasonNumLocal(rec.number ?? rec.season_number ?? rec.seasonNumber ?? rec.name ?? rec.title) ?? seq;
    const rawEpVal = rec.episodes ?? rec.episodeCount ?? rec.total_episodes ?? rec.totalEpisodes;
    const hasOpenEnded = hasOpenEndedEpisodeToken(rawEpVal);
    const episodes = hasOpenEnded ? null : parsePositiveInt(rawEpVal);
    const isCurrentSeason = Boolean(rec.isCurrentSeason ?? rec.is_current_season);
    const liveEpisode = parsePositiveInt(rec.liveEpisode ?? rec.live_episode ?? rec.currentEpisode);
    seasons.push({
      seasonNum,
      episodes,
      hasOpenEndedEpisodes: hasOpenEnded,
      isCurrentSeason,
      liveEpisode,
    });
  }
  return seasons;
}

/**
 * Resolves the active season's finite `totalEpisodes` from `mixed_entries` (for multi-season
 * titles) or top-level `episodes_count` / `episodes` / `totalEpisodes` (for single-season titles).
 * Returns `null` when unknown, zero, or open-ended.
 */
export function resolveActiveSeasonTotalEpisodes(
  anime?: (AnimeStatusInput & Record<string, unknown>) | null,
  preferredSeasonNum?: number | null
): number | null {
  if (!anime || typeof anime !== 'object') return null;
  if (isOpenEndedOngoingSeries(anime)) return null;

  const explicitSeason =
    preferredSeasonNum ??
    parseSeasonNumLocal(anime.current_season ?? anime.currentSeason ?? anime.season);

  const mixedSeasons = parseMixedSeasonEntriesLocal(anime.mixed_entries ?? anime.mixedEntries);
  if (mixedSeasons.length > 0) {
    let matched: ParsedMixedSeasonEntry | undefined;
    if (explicitSeason !== null) {
      matched = mixedSeasons.find((s) => s.seasonNum === explicitSeason);
    }
    if (!matched) {
      matched = mixedSeasons.find((s) => s.isCurrentSeason);
    }
    if (!matched) {
      matched = mixedSeasons[mixedSeasons.length - 1];
    }

    if (matched) {
      if (matched.hasOpenEndedEpisodes) return null;
      if (matched.episodes !== null && matched.episodes > 0) {
        return matched.episodes;
      }
      // Multi-season title whose active season has 0 / missing episode count -> unknown total (do NOT use sum across all seasons)
      if (mixedSeasons.length > 1) {
        return null;
      }
    }
  }

  // Also check dub_matrix / dubMatrix for season-level total_episodes before cumulative episodes_count
  const rawMatrix = anime.dub_matrix ?? anime.dubMatrix;
  if (Array.isArray(rawMatrix) && rawMatrix.length > 0) {
    const matrixRows = rawMatrix.filter(
      (r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object'
    );
    const matchingSeasonRows =
      explicitSeason !== null
        ? matrixRows.filter((r) => (parseSeasonNumLocal(r.season_number ?? r.season) ?? 1) === explicitSeason)
        : matrixRows.filter(
            (r) => String(r.availability_status || '').trim().toLowerCase() === 'ongoing'
          );
    const candidateRows = matchingSeasonRows.length > 0 ? matchingSeasonRows : matrixRows;
    for (const row of candidateRows) {
      const matrixTotal = parsePositiveInt(row.total_episodes ?? row.totalEpisodes);
      if (matrixTotal !== null) {
        return matrixTotal;
      }
    }
  }

  return (
    parsePositiveInt(anime.episodes_count) ??
    parsePositiveInt(anime.episodesCount) ??
    parsePositiveInt(anime.totalEpisodes) ??
    parsePositiveInt(anime.episodes) ??
    parsePositiveInt(anime.episode_count) ??
    null
  );
}

function extractAnimeLiveEpisodeLocal(
  anime?: (AnimeStatusInput & Record<string, unknown>) | null,
  preferredSeasonNum?: number | null
): number | null {
  if (!anime || typeof anime !== 'object') return null;
  const direct =
    parsePositiveInt(anime.live_episode) ??
    parsePositiveInt(anime.liveEpisode) ??
    parsePositiveInt(anime.currentEpisode) ??
    parsePositiveInt(anime.latestEpisode);
  if (direct !== null) return direct;

  const mixedSeasons = parseMixedSeasonEntriesLocal(anime.mixed_entries ?? anime.mixedEntries);
  if (mixedSeasons.length > 0) {
    const explicitSeason =
      preferredSeasonNum ??
      parseSeasonNumLocal(anime.current_season ?? anime.currentSeason ?? anime.season);
    if (explicitSeason !== null) {
      const matched = mixedSeasons.find((s) => s.seasonNum === explicitSeason);
      if (matched?.liveEpisode) return matched.liveEpisode;
    }
    const flagged = mixedSeasons.find((s) => s.isCurrentSeason && s.liveEpisode);
    if (flagged?.liveEpisode) return flagged.liveEpisode;
    for (let i = mixedSeasons.length - 1; i >= 0; i--) {
      if (mixedSeasons[i].liveEpisode) return mixedSeasons[i].liveEpisode;
    }
  }
  return null;
}

/**
 * Formats an ISO date (`YYYY-MM-DD`) into short Month Day form, e.g. `'2026-12-20'` -> `'Dec 20'`.
 */
export function formatShortMonthDay(isoDate?: string | null): string | null {
  const valid = normalizeIsoDateOnly(isoDate);
  if (!valid) return null;
  const [, monthStr, dayStr] = valid.split('-');
  const monthIdx = Number(monthStr) - 1;
  const day = Number(dayStr);
  const monthLabel = SHORT_MONTH_NAMES[monthIdx];
  if (!monthLabel || !Number.isFinite(day)) return null;
  return `${monthLabel} ${day}`;
}

/**
 * Formats the Upcoming badge text: `'Upcoming • Starts Dec 20'` when start date is known, else `'Upcoming'`.
 */
export function formatUpcomingStartBadge(isoDate?: string | null): string {
  const shortDate = formatShortMonthDay(isoDate);
  return shortDate ? `Upcoming • Starts ${shortDate}` : 'Upcoming';
}

function classifyStatusToken(raw?: string | null): CanonicalAnimeStatus | null {
  const token = String(raw || '').trim().toLowerCase();
  if (!token || token === 'pending' || token === 'rejected') return null;

  if (
    token === 'airing' ||
    token === 'ongoing' ||
    token === 'simulcast' ||
    token.includes('airing') ||
    token.includes('ongoing') ||
    token.includes('simulcast') ||
    token.includes('releasing')
  ) {
    return 'Airing';
  }

  if (
    token === 'upcoming' ||
    token.includes('upcoming') ||
    token.includes('not yet aired') ||
    token.includes('announced') ||
    token === 'scheduled'
  ) {
    return 'Upcoming';
  }

  if (
    token === 'completed' ||
    token === 'finished' ||
    token.includes('complete') ||
    token.includes('finished') ||
    token.includes('ended')
  ) {
    return 'Completed';
  }

  return null;
}

function classifyPlatformStatusToken(raw?: string | null): EffectiveStatus | null {
  const token = String(raw || '').trim().toLowerCase();
  if (!token || token === 'default' || token === 'inherit') return null;
  if (token === 'partial' || token === 'incomplete') return 'Partial';
  return classifyStatusToken(token);
}

interface RawPlatformStatusEntry {
  rawStatus: EffectiveStatus | null;
  airingStartDate: string | null;
  startEpisode: number | null;
  episodeOffset: number;
  episodesPerAir: number;
  broadcastDay: string | null;
  broadcastTime: string | null;
  episodeCount: number | null;
  seasonLabel: string | null;
  label: string | null;
  currentSeason: number | string | null;
  currentEpisode: number | null;
  liveEpisode: number | null;
}

function parseRawPlatformObject(rec: Record<string, unknown>): RawPlatformStatusEntry {
  const rawStatus = classifyPlatformStatusToken(
    (rec.status ?? rec.airing_status ?? rec.airingStatus ?? rec.platformStatus) as
      | string
      | null
      | undefined
  );
  const airingStartDate = normalizeIsoDateOnly(
    rec.airingStartDate ?? rec.airing_start_date ?? rec.startDate
  );
  const startEpisode = parsePositiveInt(
    rec.startEpisode ?? rec.start_episode ?? rec.startingEpisode ?? rec.starting_episode
  );
  const rawOffset = rec.episodeOffset ?? rec.episode_offset;
  const parsedOffset =
    rawOffset !== null && rawOffset !== undefined && rawOffset !== '' && Number.isFinite(Number(rawOffset))
      ? Math.trunc(Number(rawOffset))
      : 0;
  const episodesPerAir = sanitizeEpisodesPerAirCount(
    rec.episodesPerAir ?? rec.episodes_per_air ?? rec.epsPerAir ?? rec.eps_per_air
  );
  const broadcastDay = String(rec.broadcastDay ?? rec.broadcast_day ?? '').trim() || null;
  const broadcastTime = String(rec.broadcastTime ?? rec.broadcast_time ?? '').trim() || null;
  const rawEpCount = rec.episodeCount ?? rec.episode_count ?? rec.totalEpisodes ?? rec.total_episodes;
  const episodeCount = hasOpenEndedEpisodeToken(rawEpCount) ? null : parsePositiveInt(rawEpCount);
  const seasonLabel = String(rec.seasonLabel ?? rec.season_label ?? '').trim() || null;
  const label = String(rec.label ?? '').trim() || null;
  const currentSeason =
    (rec.currentSeason ?? rec.current_season ?? null) as number | string | null;
  const currentEpisode = parsePositiveInt(rec.currentEpisode ?? rec.current_episode);
  const liveEpisode = parsePositiveInt(rec.liveEpisode ?? rec.live_episode);

  return {
    rawStatus,
    airingStartDate,
    startEpisode,
    episodeOffset: parsedOffset,
    episodesPerAir,
    broadcastDay,
    broadcastTime,
    episodeCount,
    seasonLabel,
    label,
    currentSeason,
    currentEpisode,
    liveEpisode,
  };
}

function extractRawPlatformEntries(anime?: AnimeStatusInput | null): RawPlatformStatusEntry[] {
  if (!anime || typeof anime !== 'object') return [];
  const results: RawPlatformStatusEntry[] = [];

  const inspectList = (raw: unknown): void => {
    if (!raw) return;
    let parsed: unknown = raw;
    if (typeof parsed === 'string') {
      const trimmed = parsed.trim();
      if (!trimmed || (!trimmed.startsWith('[') && !trimmed.startsWith('{'))) return;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? Object.values(parsed as Record<string, unknown>)
        : [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      results.push(parseRawPlatformObject(item as Record<string, unknown>));
    }
  };

  // Prefer richer full lists first; fall back to compact `airing_platforms` when full lists are absent
  inspectList(anime.platforms_data);
  if (results.length === 0) inspectList(anime.streaming_partners);
  if (results.length === 0) inspectList(anime.streamingPartners);
  if (results.length === 0) inspectList(anime.airing_platforms);

  return results;
}

const EMPTY_FINALE_STATUS: FinaleCompletionStatus = {
  isAutoCompleted: false,
  isFinaleDayToday: false,
  isPastFinaleDay: false,
  finaleDateIso: null,
  releasedEpisodes: null,
  totalEpisodes: null,
};

function evaluateEntryFinaleCompletion(
  entry: RawPlatformStatusEntry | null,
  animeContext: (AnimeStatusInput & Record<string, unknown>) | null,
  nowIST: Date | string | null | undefined,
  useAnimeScheduleFallback: boolean
): FinaleCompletionStatus {
  if (animeContext && isOpenEndedOngoingSeries(animeContext)) {
    return EMPTY_FINALE_STATUS;
  }

  const entrySeasonNum =
    parseSeasonNumLocal(entry?.seasonLabel ?? entry?.label ?? entry?.currentSeason) ?? null;

  const totalEpisodes =
    entry?.episodeCount ??
    (animeContext ? resolveActiveSeasonTotalEpisodes(animeContext, entrySeasonNum) : null);

  if (!totalEpisodes || totalEpisodes <= 0) {
    return EMPTY_FINALE_STATUS;
  }

  const startEpisode = entry?.startEpisode && entry.startEpisode >= 1 ? entry.startEpisode : 1;
  if (totalEpisodes < startEpisode) {
    // Mismatched / absolute episode numbering where totalEpisodes is smaller than startEpisode -> never prematurely complete
    return EMPTY_FINALE_STATUS;
  }

  const episodeOffset = entry?.episodeOffset ?? 0;

  const animeBroadcastDay =
    String(animeContext?.broadcastDay ?? animeContext?.broadcast_day ?? '').trim() || null;
  const animeBroadcastTime =
    String(animeContext?.broadcastTime ?? animeContext?.broadcast_time ?? animeContext?.airTime ?? '').trim() || null;
  const animeDirectStartDate = normalizeIsoDateOnly(
    animeContext?.airingStartDate ?? animeContext?.airing_start_date
  );

  const broadcastDay = entry?.broadcastDay || (useAnimeScheduleFallback ? animeBroadcastDay : null);
  const broadcastTime = entry?.broadcastTime || (useAnimeScheduleFallback ? animeBroadcastTime : null);
  const airingStartDate = entry?.airingStartDate || (useAnimeScheduleFallback ? animeDirectStartDate : null);
  const epsPerAir = sanitizeEpisodesPerAirCount(entry?.episodesPerAir);

  const cadence = resolveScheduleCadence(broadcastDay, airingStartDate);
  const broadcastMinutes = parseIstBroadcastTimeMinutes(broadcastTime);
  const clock = getIstClockParts(nowIST);

  if (airingStartDate) {
    const stepsToFinale = Math.max(
      0,
      Math.floor((totalEpisodes - startEpisode) / epsPerAir) + episodeOffset
    );
    const finaleDateIso = advanceIsoDateByCadenceSlots(airingStartDate, stepsToFinale, cadence);
    if (!finaleDateIso) return EMPTY_FINALE_STATUS;

    const validSlots = countCadenceSlotsInclusive(airingStartDate, clock.isoDate, cadence);
    let releasedEpisodes = Math.max(0, startEpisode - 1);

    if (validSlots > 0) {
      const slotIndex = validSlots - 1 - episodeOffset;
      const airsToday = doesIsoDateMatchCadence(clock.isoDate, cadence, airingStartDate);
      if (slotIndex >= 0) {
        const epStart = startEpisode + slotIndex * epsPerAir;
        const epEnd = epStart + epsPerAir - 1;
        if (
          airsToday &&
          ((broadcastMinutes !== null && clock.hasClockTime && clock.minutesSinceMidnight < broadcastMinutes) ||
            (broadcastMinutes === null && clock.isoDate === finaleDateIso))
        ) {
          releasedEpisodes = Math.max(0, epStart - 1);
        } else {
          releasedEpisodes = Math.max(0, epEnd);
        }
      }
    }

    if (clock.isoDate < finaleDateIso) {
      return {
        isAutoCompleted: false,
        isFinaleDayToday: false,
        isPastFinaleDay: false,
        finaleDateIso,
        releasedEpisodes: Math.min(releasedEpisodes, totalEpisodes),
        totalEpisodes,
      };
    }

    if (clock.isoDate > finaleDateIso) {
      return {
        isAutoCompleted: true,
        isFinaleDayToday: false,
        isPastFinaleDay: true,
        finaleDateIso,
        releasedEpisodes: totalEpisodes,
        totalEpisodes,
      };
    }

    // Exact Finale Day (`clock.isoDate === finaleDateIso`)
    const passedBroadcastTime =
      broadcastMinutes !== null &&
      clock.hasClockTime &&
      clock.minutesSinceMidnight >= broadcastMinutes;

    return {
      isAutoCompleted: passedBroadcastTime,
      // Once broadcastTime passes on Finale Day, immediately remove from Schedule;
      // only keep on Today's schedule if broadcastTime is TBA/empty or hasn't passed yet.
      isFinaleDayToday: !passedBroadcastTime,
      isPastFinaleDay: false,
      finaleDateIso,
      releasedEpisodes: passedBroadcastTime
        ? totalEpisodes
        : Math.min(releasedEpisodes, Math.max(0, totalEpisodes - 1)),
      totalEpisodes,
    };
  }

  // Fallback without `airingStartDate`: check persisted liveEpisode / currentEpisode
  const liveEp =
    entry?.liveEpisode ??
    entry?.currentEpisode ??
    (useAnimeScheduleFallback ? extractAnimeLiveEpisodeLocal(animeContext, entrySeasonNum) : null);

  if (liveEp !== null && liveEp >= totalEpisodes) {
    // Keep as Airing/on-Schedule if liveEp === totalEpisodes AND today in IST matches its broadcast cadence
    // AND a parseable broadcastTime in IST hasn't passed yet.
    const isScheduledToday =
      cadence.kind !== 'unknown' && doesIsoDateMatchCadence(clock.isoDate, cadence);
    const waitingForTodayBroadcast =
      liveEp === totalEpisodes &&
      isScheduledToday &&
      broadcastMinutes !== null &&
      clock.hasClockTime &&
      clock.minutesSinceMidnight < broadcastMinutes;

    if (waitingForTodayBroadcast) {
      return {
        isAutoCompleted: false,
        isFinaleDayToday: true,
        isPastFinaleDay: false,
        finaleDateIso: clock.isoDate,
        releasedEpisodes: Math.max(0, totalEpisodes - 1),
        totalEpisodes,
      };
    }

    return {
      isAutoCompleted: true,
      isFinaleDayToday: false,
      isPastFinaleDay: true,
      finaleDateIso: null,
      releasedEpisodes: totalEpisodes,
      totalEpisodes,
    };
  }

  return {
    isAutoCompleted: false,
    isFinaleDayToday: false,
    isPastFinaleDay: false,
    finaleDateIso: null,
    releasedEpisodes: liveEp,
    totalEpisodes,
  };
}

/**
 * Evaluates IST finale completion status for an anime record (or single platform entry).
 * Used both by `getEffectiveStatus` (auto-completing finished seasons) and by Release Schedule
 * (keeping a Finale Day show visible for the rest of its Finale Day in IST, then hiding it the next day).
 */
export function getFinaleAirStatus(
  item?: (AnimeStatusInput & Record<string, unknown>) | null,
  nowIST?: Date | string | null
): FinaleCompletionStatus {
  if (!item || typeof item !== 'object') return EMPTY_FINALE_STATUS;
  if (isOpenEndedOngoingSeries(item)) return EMPTY_FINALE_STATUS;

  const todayIST = getTodayIstIso(nowIST);

  // Check if a normalized API payload preserved `finale_date_ist` for Finale Day rendering
  const stampedFinaleDate = normalizeIsoDateOnly(item.finale_date_ist);

  const rawCanonical = resolveCanonicalAnimeStatus(item);
  const platformEntries = extractRawPlatformEntries(item);

  // 1. Evaluate platforms explicitly marked Airing or started Upcoming
  const activeExplicitPlatforms = platformEntries.filter((e) => {
    if (e.rawStatus === 'Airing') {
      return !e.airingStartDate || todayIST >= e.airingStartDate;
    }
    if (e.rawStatus === 'Upcoming') {
      return Boolean(e.airingStartDate && todayIST >= e.airingStartDate);
    }
    return false;
  });

  if (activeExplicitPlatforms.length > 0) {
    const evals = activeExplicitPlatforms.map((e) =>
      evaluateEntryFinaleCompletion(e, item, nowIST, rawCanonical === 'Airing')
    );
    const allCompleted = evals.every((ev) => ev.isAutoCompleted);
    const finaleTodayEval = evals.find((ev) => ev.isFinaleDayToday);
    const anyPastFinale = evals.some((ev) => ev.isPastFinaleDay);

    if (allCompleted) {
      const ref = finaleTodayEval || evals.find((ev) => Boolean(ev.finaleDateIso)) || evals[0];
      return {
        isAutoCompleted: true,
        isFinaleDayToday: Boolean(finaleTodayEval),
        isPastFinaleDay: !finaleTodayEval && anyPastFinale,
        finaleDateIso: ref?.finaleDateIso ?? null,
        releasedEpisodes: ref?.releasedEpisodes ?? null,
        totalEpisodes: ref?.totalEpisodes ?? null,
      };
    }

    if (finaleTodayEval) {
      return {
        isAutoCompleted: false,
        isFinaleDayToday: true,
        isPastFinaleDay: false,
        finaleDateIso: finaleTodayEval.finaleDateIso,
        releasedEpisodes: finaleTodayEval.releasedEpisodes,
        totalEpisodes: finaleTodayEval.totalEpisodes,
      };
    }

    // Even when still airing, expose the furthest known finaleDateIso so Weekly Overview hides days after finale
    const knownDates = evals
      .map((ev) => ev.finaleDateIso)
      .filter((d): d is string => Boolean(d))
      .sort();
    const latestFinaleDate =
      knownDates.length === evals.length && knownDates.length > 0
        ? knownDates[knownDates.length - 1]
        : null;
    return {
      isAutoCompleted: false,
      isFinaleDayToday: false,
      isPastFinaleDay: false,
      finaleDateIso: latestFinaleDate,
      releasedEpisodes: evals[0]?.releasedEpisodes ?? null,
      totalEpisodes: evals[0]?.totalEpisodes ?? null,
    };
  }

  // 2. If anime raw status is Airing/Upcoming (or has a stamped Finale Day marker), inspect inherited platforms or top-level fields
  const canEvaluateMain =
    rawCanonical === 'Airing' ||
    rawCanonical === 'Upcoming' ||
    Boolean(stampedFinaleDate && stampedFinaleDate === todayIST);

  if (!canEvaluateMain) {
    return EMPTY_FINALE_STATUS;
  }

  const inheritedScheduledPlatforms = platformEntries.filter(
    (e) =>
      e.rawStatus === null &&
      Boolean(e.airingStartDate || e.liveEpisode !== null || e.currentEpisode !== null || e.episodeCount !== null)
  );

  if (inheritedScheduledPlatforms.length > 0) {
    const evals = inheritedScheduledPlatforms.map((e) =>
      evaluateEntryFinaleCompletion(e, item, nowIST, true)
    );
    const allCompleted = evals.every((ev) => ev.isAutoCompleted);
    const finaleTodayEval = evals.find((ev) => ev.isFinaleDayToday);
    const anyPastFinale = evals.some((ev) => ev.isPastFinaleDay);

    if (allCompleted) {
      const ref = finaleTodayEval || evals.find((ev) => Boolean(ev.finaleDateIso)) || evals[0];
      return {
        isAutoCompleted: true,
        isFinaleDayToday: Boolean(finaleTodayEval),
        isPastFinaleDay: !finaleTodayEval && anyPastFinale,
        finaleDateIso: ref?.finaleDateIso ?? null,
        releasedEpisodes: ref?.releasedEpisodes ?? null,
        totalEpisodes: ref?.totalEpisodes ?? null,
      };
    }

    if (finaleTodayEval) {
      return {
        isAutoCompleted: false,
        isFinaleDayToday: true,
        isPastFinaleDay: false,
        finaleDateIso: finaleTodayEval.finaleDateIso,
        releasedEpisodes: finaleTodayEval.releasedEpisodes,
        totalEpisodes: finaleTodayEval.totalEpisodes,
      };
    }

    const knownDates = evals
      .map((ev) => ev.finaleDateIso)
      .filter((d): d is string => Boolean(d))
      .sort();
    const latestFinaleDate =
      knownDates.length === evals.length && knownDates.length > 0
        ? knownDates[knownDates.length - 1]
        : null;
    return {
      isAutoCompleted: false,
      isFinaleDayToday: false,
      isPastFinaleDay: false,
      finaleDateIso: latestFinaleDate,
      releasedEpisodes: evals[0]?.releasedEpisodes ?? null,
      totalEpisodes: evals[0]?.totalEpisodes ?? null,
    };
  }

  const topLevelEval = evaluateEntryFinaleCompletion(null, item, nowIST, true);
  if (
    stampedFinaleDate &&
    stampedFinaleDate === todayIST &&
    !topLevelEval.isFinaleDayToday &&
    !topLevelEval.isAutoCompleted &&
    (rawCanonical === 'Airing' || rawCanonical === 'Upcoming')
  ) {
    return {
      ...topLevelEval,
      isAutoCompleted: false,
      isFinaleDayToday: true,
      isPastFinaleDay: false,
      finaleDateIso: stampedFinaleDate,
    };
  }
  return topLevelEval;
}

/**
 * Returns true if the anime is on its IST Finale Day today and still awaiting release
 * (either before its parseable IST `broadcastTime` or with a `TBA`/empty `broadcastTime`).
 * Once its `broadcastTime` passes in IST (or starting the next IST day when TBA), this returns `false`
 * so the anime is removed from Release Schedule immediately upon completion.
 */
export function isFinaleDayOnSchedule(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  const finale = getFinaleAirStatus(anime as AnimeStatusInput & Record<string, unknown>, nowIST);
  return finale.isFinaleDayToday && !finale.isAutoCompleted;
}

export function isPendingSubmission(anime?: AnimeStatusInput | null): boolean {
  return isPendingModerationSubmission(anime);
}

/**
 * Resolves the single canonical lifecycle status stored on an anime record
 * (without time-based `airingStartDate` evaluation).
 * Precedence:
 * 1. Explicit `airing_status` when it indicates 'Airing' or 'Upcoming'
 *    (fixes legacy rows where `status='Completed'` but `airing_status='Airing'`).
 * 2. Explicit `status` when it indicates 'Airing' or 'Upcoming'.
 * 3. Explicit `airing_status` or `status` indicating 'Completed'.
 * 4. Default fallback: 'Completed'.
 */
export function resolveCanonicalAnimeStatus(anime?: AnimeStatusInput | null): CanonicalAnimeStatus {
  if (!anime) return 'Completed';

  const fromAiring = classifyStatusToken(anime.airing_status);
  const fromStatus = classifyStatusToken(anime.status);

  // If D1 `airing_status` explicitly marks the title as Airing or Upcoming, trust it first.
  if (fromAiring === 'Airing' || fromAiring === 'Upcoming') {
    return fromAiring;
  }

  // Otherwise check if `status` explicitly marks Airing or Upcoming (when airing_status is missing/empty).
  if (!fromAiring && (fromStatus === 'Airing' || fromStatus === 'Upcoming')) {
    return fromStatus;
  }

  if (fromAiring) return fromAiring;
  if (fromStatus) return fromStatus;

  return 'Completed';
}

/**
 * Extracts the governing `airingStartDate` (`YYYY-MM-DD`) for an anime record or platform entry.
 * - For platform entries or records with a direct `airingStartDate` / `airing_start_date`, returns it immediately.
 * - For anime records without a top-level start date, inspects `platforms_data` / `streaming_partners` / `airing_platforms`:
 *   - When anime raw status is `'Upcoming'`, returns the earliest `airingStartDate` across upcoming/airing/default platforms.
 *   - When anime raw status is `'Airing'`, considers only platforms whose raw status is `'Airing'` or default; if any such
 *     platform has NO `airingStartDate` (already actively airing without a future start date), returns `null` so a separate
 *     scheduled platform cannot demote an already-airing anime.
 */
export function extractEffectiveAiringStartDate(
  item?: (AnimeStatusInput & Record<string, unknown>) | null
): string | null {
  if (!item || typeof item !== 'object') return null;

  const direct = normalizeIsoDateOnly(item.airingStartDate ?? item.airing_start_date);
  if (direct) return direct;

  const rawCanonical = resolveCanonicalAnimeStatus(item);
  if (rawCanonical !== 'Upcoming' && rawCanonical !== 'Airing') {
    return null;
  }

  const platformEntries = extractRawPlatformEntries(item);
  if (platformEntries.length === 0) return null;

  const candidateDates: string[] = [];
  for (const entry of platformEntries) {
    if (rawCanonical === 'Airing') {
      // Ignore platforms explicitly marked Upcoming/Completed/Partial when checking main Airing start date
      if (entry.rawStatus === 'Upcoming' || entry.rawStatus === 'Completed' || entry.rawStatus === 'Partial') {
        continue;
      }
      if (!entry.airingStartDate) {
        // At least one actively airing platform has no future start date -> already airing
        return null;
      }
      candidateDates.push(entry.airingStartDate);
    } else {
      // rawCanonical === 'Upcoming'
      if (entry.rawStatus === 'Completed' || entry.rawStatus === 'Partial') {
        continue;
      }
      if (entry.airingStartDate) {
        candidateDates.push(entry.airingStartDate);
      }
    }
  }

  if (candidateDates.length === 0) return null;
  candidateDates.sort();
  return candidateDates[0];
}

/**
 * Central IST-based effective status resolver for both anime records and `platforms_data` entries.
 *
 * - If raw status is `'Upcoming'` (or `'Airing'`) AND `airingStartDate` (`YYYY-MM-DD`) is set:
 *   - Compare `todayIST` (`YYYY-MM-DD` in `Asia/Kolkata`) with `airingStartDate`:
 *   - If `todayIST < airingStartDate` -> `'Upcoming'`
 *   - If `todayIST >= airingStartDate` -> `'Airing'` (auto-flipped!)
 * - Once effectively `'Airing'`, evaluates finite season completion in IST:
 *   - If `totalEpisodes > 0` (and not an open-ended ongoing series like One Piece) and `releasedEpisodes >= totalEpisodes`
 *     (final episode's air date & `broadcastTime` in IST has passed — or strictly after finale date when `broadcastTime` is TBA),
 *     automatically flips to `'Completed'`.
 * - Otherwise returns the normalized raw status (`'Airing' | 'Completed' | 'Upcoming' | 'Partial'`).
 */
export function getEffectiveStatus(
  item?: (AnimeStatusInput & {
    fallbackStatus?: CanonicalAnimeStatus | null;
    platform?: unknown;
    url?: unknown;
  }) | null,
  nowIST?: Date | string | null
): EffectiveStatus {
  if (!item || typeof item !== 'object') return 'Completed';

  const hasAnimeRecordShape =
    !('fallbackStatus' in item) &&
    ('platforms_data' in item ||
      'streaming_partners' in item ||
      'streamingPartners' in item ||
      'airing_platforms' in item ||
      'mixed_entries' in item ||
      'mixedEntries' in item ||
      'id' in item ||
      'title' in item ||
      'slug' in item ||
      'genres' in item ||
      'episodes_count' in item ||
      'airing_status' in item ||
      'languages' in item ||
      'cover_image' in item ||
      'poster' in item);

  const isPlatformEntry =
    !hasAnimeRecordShape &&
    ('fallbackStatus' in item ||
      'platform' in item ||
      'url' in item ||
      'directUrl' in item);

  let rawStatus: EffectiveStatus;
  if (isPlatformEntry) {
    const explicit = classifyPlatformStatusToken(item.status ?? item.airing_status);
    rawStatus = explicit ?? item.fallbackStatus ?? 'Completed';
  } else {
    const explicitPartial = classifyPlatformStatusToken(item.status);
    rawStatus =
      explicitPartial === 'Partial' ? 'Partial' : resolveCanonicalAnimeStatus(item);
  }

  if (rawStatus !== 'Upcoming' && rawStatus !== 'Airing') {
    return rawStatus;
  }

  const startDate = isPlatformEntry
    ? normalizeIsoDateOnly(item.airingStartDate ?? item.airing_start_date)
    : extractEffectiveAiringStartDate(item as AnimeStatusInput & Record<string, unknown>);

  let resolvedStatus: EffectiveStatus = rawStatus;
  if (startDate) {
    const todayIST = getTodayIstIso(nowIST);
    resolvedStatus = todayIST < startDate ? 'Upcoming' : 'Airing';
  }

  if (resolvedStatus !== 'Airing') {
    return resolvedStatus;
  }

  // Auto-complete check once the final episode has finished airing in IST
  if (isPlatformEntry) {
    const parsedEntry = parseRawPlatformObject(item as Record<string, unknown>);
    const finale = evaluateEntryFinaleCompletion(parsedEntry, null, nowIST, false);
    if (finale.isAutoCompleted) {
      return 'Completed';
    }
    return 'Airing';
  }

  const finale = getFinaleAirStatus(item as AnimeStatusInput & Record<string, unknown>, nowIST);
  if (finale.isAutoCompleted) {
    return 'Completed';
  }

  return 'Airing';
}

/**
 * Resolves the effective IST status for a single platform entry inside `platforms_data`,
 * supporting both Scheduled Airing Start (`Upcoming` -> `Airing`) and Auto-Complete (`Airing` -> `Completed`).
 */
export function getEffectivePlatformStatus(
  entry?: {
    status?: string | null;
    airing_status?: string | null;
    airingStartDate?: string | null;
    airing_start_date?: string | null;
    startEpisode?: number | null;
    episodeOffset?: number | null;
    episodesPerAir?: number | null;
    broadcastDay?: string | null;
    broadcastTime?: string | null;
    episodeCount?: number | null;
    seasonLabel?: string | null;
    label?: string | null;
    currentSeason?: number | string | null;
    currentEpisode?: number | null;
    liveEpisode?: number | null;
  } | null,
  animeFallbackStatus?: CanonicalAnimeStatus | null,
  nowIST?: Date | string | null,
  animeContext?: (AnimeStatusInput & Record<string, unknown>) | null
): EffectiveStatus | undefined {
  if (!entry || typeof entry !== 'object') return undefined;
  const explicit = classifyPlatformStatusToken(entry.status ?? entry.airing_status);
  const rawStatus = explicit ?? animeFallbackStatus;
  if (!rawStatus) return undefined;
  if (rawStatus !== 'Upcoming' && rawStatus !== 'Airing') return rawStatus;

  const startDate = normalizeIsoDateOnly(entry.airingStartDate ?? entry.airing_start_date);
  let resolvedStatus: EffectiveStatus = rawStatus;
  if (startDate) {
    const todayIST = getTodayIstIso(nowIST);
    resolvedStatus = todayIST < startDate ? 'Upcoming' : 'Airing';
  }

  if (resolvedStatus !== 'Airing') {
    return resolvedStatus;
  }

  const parsedEntry = parseRawPlatformObject(entry as unknown as Record<string, unknown>);
  const useAnimeFallback =
    Boolean(animeContext) &&
    (!explicit || resolveCanonicalAnimeStatus(animeContext) === 'Airing');
  const finale = evaluateEntryFinaleCompletion(
    parsedEntry,
    animeContext ?? null,
    nowIST,
    useAnimeFallback
  );
  if (finale.isAutoCompleted) {
    return 'Completed';
  }

  return 'Airing';
}

/**
 * Returns true if any platform entry inside `platforms_data` / `streaming_partners` / `airing_platforms`
 * has an effective IST status of `'Airing'` (including `'Upcoming'` entries whose `airingStartDate <= todayIST`,
 * and excluding platforms whose final episode has already finished airing in IST).
 */
export function hasAnyPlatformAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const entries = extractRawPlatformEntries(anime);
  const animeRec = anime as AnimeStatusInput & Record<string, unknown>;

  for (const entry of entries) {
    if (!entry.rawStatus) continue;
    const effective = getEffectivePlatformStatus(
      {
        status: entry.rawStatus,
        airingStartDate: entry.airingStartDate,
        startEpisode: entry.startEpisode,
        episodeOffset: entry.episodeOffset,
        episodesPerAir: entry.episodesPerAir,
        broadcastDay: entry.broadcastDay,
        broadcastTime: entry.broadcastTime,
        episodeCount: entry.episodeCount,
        seasonLabel: entry.seasonLabel,
        label: entry.label,
        currentSeason: entry.currentSeason,
        currentEpisode: entry.currentEpisode,
        liveEpisode: entry.liveEpisode,
      },
      undefined,
      nowIST,
      animeRec
    );
    if (effective === 'Airing') {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if any platform entry inside `platforms_data` / `streaming_partners` / `airing_platforms`
 * has an effective IST status of `'Upcoming'` (either explicit `'Upcoming'` with no/future start date,
 * or `'Airing'` with a future `airingStartDate > todayIST`).
 */
export function hasAnyPlatformUpcoming(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  const entries = extractRawPlatformEntries(anime);
  const todayIST = getTodayIstIso(nowIST);

  for (const entry of entries) {
    if (!entry.rawStatus) continue;
    if (entry.rawStatus === 'Upcoming') {
      if (!entry.airingStartDate || todayIST < entry.airingStartDate) {
        return true;
      }
    } else if (entry.rawStatus === 'Airing') {
      if (entry.airingStartDate && todayIST < entry.airingStartDate) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true if the anime is a published (non-pending) title whose main effective IST status is Airing.
 */
export function isCanonicalAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return getEffectiveStatus(anime, nowIST) === 'Airing';
}

/**
 * Returns true if the anime should appear in the Airing filter and active Schedule view:
 * either its main effective IST status is `'Airing'` OR at least one platform inside
 * `platforms_data` has an effective IST status of `'Airing'`.
 */
export function isEffectivelyAiring(
  anime?: AnimeStatusInput | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || isPendingSubmission(anime)) return false;
  return getEffectiveStatus(anime, nowIST) === 'Airing' || hasAnyPlatformAiring(anime, nowIST);
}

/**
 * Returns a shallow copy of the anime record with `status` and `airing_status`
 * reconciled to the effective lifecycle status (preserving pending submissions).
 * When an anime auto-completes on its IST Finale Day, attaches `finale_date_ist`
 * so Release Schedule can continue displaying the Finale Day card until midnight IST.
 */
export function normalizeAnimeStatusFields<T extends Record<string, unknown>>(
  anime: T,
  nowIST?: Date | string | null
): T {
  if (!anime || typeof anime !== 'object') return anime;
  if (isPendingSubmission(anime as AnimeStatusInput)) {
    return anime;
  }
  const finale = getFinaleAirStatus(anime as AnimeStatusInput & Record<string, unknown>, nowIST);
  const effective = getEffectiveStatus(anime as AnimeStatusInput, nowIST);
  const canonical: CanonicalAnimeStatus =
    effective === 'Airing' || effective === 'Upcoming' ? effective : 'Completed';
  return {
    ...anime,
    status: canonical,
    airing_status: canonical,
    ...(finale.isFinaleDayToday && finale.finaleDateIso
      ? { finale_date_ist: finale.finaleDateIso }
      : {}),
  };
}

/**
 * Filters a catalog array by effective IST status ('Airing', 'Completed', 'Upcoming', or 'All'),
 * automatically transitioning `Upcoming` titles to `Airing` on/after `airingStartDate`
 * and `Airing` titles to `Completed` once their final episode has aired in IST.
 */
export function filterCatalogByStatus<T extends AnimeStatusInput>(
  catalog: T[],
  statusFilter?: string | null,
  nowIST?: Date | string | null
): T[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];

  const publishedOnly = catalog.filter((item) => item && !isPendingSubmission(item));
  const rawFilter = String(statusFilter || '').trim().toLowerCase();

  if (!rawFilter || rawFilter === 'all' || rawFilter === 'all status' || rawFilter === 'all statuses') {
    return publishedOnly;
  }

  const targetCanonical = classifyStatusToken(rawFilter);
  if (!targetCanonical) {
    return publishedOnly.filter((item) => {
      const effective = getEffectiveStatus(item, nowIST).toLowerCase();
      return effective === rawFilter;
    });
  }

  if (targetCanonical === 'Airing') {
    return publishedOnly.filter((item) => isEffectivelyAiring(item, nowIST));
  }

  return publishedOnly.filter(
    (item) => getEffectiveStatus(item, nowIST) === targetCanonical
  );
}

export interface DubMatrixAvailabilityLike {
  availability_status?: string | null;
  availabilityStatus?: string | null;
  dubbed_episodes?: unknown;
  dubbedEpisodes?: unknown;
}

function classifyMixedEntryReleaseToken(raw: unknown): 'released' | 'upcoming' | null {
  const token = String(raw ?? '').trim().toLowerCase();
  if (!token) return null;
  if (
    token === 'completed' ||
    token === 'complete' ||
    token === 'finished' ||
    token === 'ended' ||
    token === 'ongoing' ||
    token === 'airing' ||
    token === 'simulcast' ||
    token === 'releasing' ||
    token === 'released' ||
    token === 'partial' ||
    token.includes('complete') ||
    token.includes('finished') ||
    token.includes('ongoing') ||
    token.includes('airing') ||
    token.includes('simulcast') ||
    token.includes('released')
  ) {
    return 'released';
  }
  if (
    token === 'upcoming' ||
    token === 'announced' ||
    token === 'scheduled' ||
    token === 'tba' ||
    token === 'tbd' ||
    token.includes('upcoming') ||
    token.includes('not yet aired') ||
    token.includes('announced')
  ) {
    return 'upcoming';
  }
  return null;
}

function parseMixedEntryPositiveReleasedCount(rec: Record<string, unknown>): boolean {
  const releasedFields = [
    rec.releasedEpisodes,
    rec.released_episodes,
    rec.dubbedEpisodes,
    rec.dubbed_episodes,
    rec.liveEpisode,
    rec.live_episode,
    rec.currentEpisode,
    rec.current_episode,
    rec.airedEpisodes,
    rec.aired_episodes,
  ];
  return releasedFields.some((val) => {
    const parsed = parsePositiveInt(val);
    return parsed !== null && parsed > 0;
  });
}

/**
 * Returns true if `mixedEntries` / `mixed_entries` contains at least one already-released
 * season, movie, OVA, special, or story part (status Completed/Ongoing/Airing/Partial/Released,
 * or explicit released/dubbed/live episodes > 0, or an earlier multi-season entry with episodes > 0
 * alongside an explicitly upcoming later season).
 */
export function hasReleasedMixedEntry(rawMixedEntries: unknown): boolean {
  if (!rawMixedEntries) return false;
  let parsed: unknown = rawMixedEntries;
  if (typeof parsed === 'string') {
    const trimmed = parsed.trim();
    if (!trimmed.startsWith('[')) return false;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return false;
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return false;

  const entries = parsed.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
  );
  if (entries.length === 0) return false;

  let hasExplicitUpcomingEntry = false;
  let hasUnmarkedPositiveEpisodeEntry = false;

  for (const entry of entries) {
    const statusClass = classifyMixedEntryReleaseToken(
      entry.status ??
        entry.airing_status ??
        entry.airingStatus ??
        entry.release_status ??
        entry.releaseStatus
    );

    if (statusClass === 'released') {
      return true;
    }
    if (parseMixedEntryPositiveReleasedCount(entry)) {
      return true;
    }

    if (Array.isArray(entry.parts)) {
      for (const part of entry.parts) {
        if (!part || typeof part !== 'object') continue;
        const partRec = part as Record<string, unknown>;
        const partStatus = classifyMixedEntryReleaseToken(
          partRec.status ?? partRec.airing_status ?? partRec.release_status
        );
        if (partStatus === 'released' || parseMixedEntryPositiveReleasedCount(partRec)) {
          return true;
        }
      }
    }

    if (statusClass === 'upcoming') {
      hasExplicitUpcomingEntry = true;
    } else if (statusClass === null) {
      const plannedEps = parsePositiveInt(
        entry.episodes ?? entry.episodeCount ?? entry.total_episodes ?? entry.totalEpisodes
      );
      if (plannedEps !== null && plannedEps > 0) {
        hasUnmarkedPositiveEpisodeEntry = true;
      }
    }
  }

  // Multi-season legacy rows where an earlier season has episodes > 0 (without an explicit status tag)
  // while a newer season entry is explicitly tagged Upcoming -> earlier season is already released.
  if (entries.length > 1 && hasExplicitUpcomingEntry && hasUnmarkedPositiveEpisodeEntry) {
    return true;
  }

  return false;
}

/**
 * Returns true if `anime_dub_matrix` contains at least one row with
 * `availability_status IN ('complete', 'partial')` and `dubbed_episodes > 0`.
 */
export function hasReleasedDubMatrixRow(rawDubMatrix: unknown): boolean {
  if (!Array.isArray(rawDubMatrix) || rawDubMatrix.length === 0) return false;
  for (const row of rawDubMatrix) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as DubMatrixAvailabilityLike & Record<string, unknown>;
    const availability = String(rec.availability_status ?? rec.availabilityStatus ?? '')
      .trim()
      .toLowerCase();
    if (availability !== 'complete' && availability !== 'partial' && availability !== 'completed') {
      continue;
    }
    const dubbedEps = Number(rec.dubbed_episodes ?? rec.dubbedEpisodes ?? 0);
    if (Number.isFinite(dubbedEps) && dubbedEps > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether an anime title is **purely Upcoming** and therefore excluded from
 * the default main catalog listing & total count.
 *
 * A title is purely Upcoming ONLY when:
 * 1. Its effective/canonical status is `'Upcoming'` (and no platform is actively airing), AND
 * 2. `mixedEntries` / `mixed_entries` has NO already-released/completed/ongoing season or entry
 *    (and no released episodes > 0), AND
 * 3. `anime_dub_matrix` has NO row with `availability_status IN ('complete', 'partial')`
 *    and `dubbed_episodes > 0`.
 */
export function isPurelyUpcomingAnime(
  anime?: (AnimeStatusInput & Record<string, unknown>) | null,
  dubMatrixRows?: DubMatrixAvailabilityLike[] | null,
  nowIST?: Date | string | null
): boolean {
  if (!anime || typeof anime !== 'object') return false;
  if (isPendingSubmission(anime)) return false;

  if (getEffectiveStatus(anime, nowIST) !== 'Upcoming') {
    return false;
  }
  if (hasAnyPlatformAiring(anime, nowIST)) {
    return false;
  }
  if (hasReleasedMixedEntry(anime.mixed_entries ?? anime.mixedEntries)) {
    return false;
  }
  const matrixToCheck =
    dubMatrixRows !== undefined ? dubMatrixRows : (anime.dub_matrix ?? anime.dubMatrix);
  if (hasReleasedDubMatrixRow(matrixToCheck)) {
    return false;
  }

  return true;
}

/**
 * Returns true when the catalog status filter is the default "all" view where purely
 * Upcoming titles should be excluded from both items and total count.
 * Returns false when the user explicitly filters by `Upcoming` (or another specific status).
 */
export function shouldExcludePurelyUpcomingForStatusFilter(statusFilter?: string | null): boolean {
  const token = String(statusFilter ?? '').trim().toLowerCase();
  return !token || token === 'all' || token === 'all status' || token === 'all statuses';
}

export interface ExploreDisplayCountsInput {
  loadedCount: number;
  paginationTotal?: number | null;
  catalogCount?: number | null;
  summaryCatalogCount?: number | null;
  hasActiveSearch?: boolean;
  selectedStatus?: string | null;
  isUnfilteredDefaultCatalog?: boolean;
}

export interface ExploreDisplayCountsResult {
  displayedShownCount: number;
  displayedTotalCount: number;
  paginationTotal: number;
  usedCatalogCount: boolean;
}

/**
 * Computes the Explore page display counts (`Showing X of Y titles` / `N matches`)
 * while keeping `paginationTotal` separate for pagination / Load More.
 *
 * - Default Explore view (no active search AND `Upcoming` status filter NOT selected):
 *   displays `catalogCount` (excluding purely Upcoming titles) as the total, clamping X <= Y.
 * - Active search OR explicit `Upcoming` status filter:
 *   displays `paginationTotal` (the actual matching count including purely Upcoming titles)
 *   so searching an upcoming anime never shows `0 matches`.
 */
export function resolveExploreDisplayCounts(
  input: ExploreDisplayCountsInput
): ExploreDisplayCountsResult {
  const loaded = Math.max(0, Math.floor(Number(input.loadedCount) || 0));
  const rawPaginationTotal = Number(input.paginationTotal);
  const paginationTotal =
    Number.isFinite(rawPaginationTotal) && rawPaginationTotal >= 0
      ? Math.max(Math.floor(rawPaginationTotal), loaded)
      : loaded;

  const isExplicitUpcoming =
    String(input.selectedStatus ?? '').trim().toLowerCase() === 'upcoming';
  const usePaginationTotal = Boolean(input.hasActiveSearch) || isExplicitUpcoming;

  if (usePaginationTotal) {
    return {
      displayedShownCount: loaded,
      displayedTotalCount: paginationTotal,
      paginationTotal,
      usedCatalogCount: false,
    };
  }

  const rawCatalogCount =
    input.catalogCount !== undefined && input.catalogCount !== null
      ? Number(input.catalogCount)
      : input.isUnfilteredDefaultCatalog &&
          input.summaryCatalogCount !== undefined &&
          input.summaryCatalogCount !== null
        ? Number(input.summaryCatalogCount)
        : NaN;

  if (Number.isFinite(rawCatalogCount) && rawCatalogCount > 0) {
    const cleanCatalogCount = Math.floor(rawCatalogCount);
    return {
      displayedShownCount: Math.min(loaded, cleanCatalogCount),
      displayedTotalCount: cleanCatalogCount,
      paginationTotal,
      usedCatalogCount: true,
    };
  }

  // Fallback when all matching items for a narrow filter are purely upcoming (`catalogCount === 0` with `loaded > 0`)
  return {
    displayedShownCount: loaded,
    displayedTotalCount: paginationTotal,
    paginationTotal,
    usedCatalogCount: false,
  };
}


