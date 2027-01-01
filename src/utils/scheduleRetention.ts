/**
 * Pure client-side Schedule Retention utilities (zero D1/API cost):
 * 1. Live Next-Episode IST Countdown calculation (e.g., "Drops in 4h 20m",
 *    "Airs Tomorrow • 9:30 PM IST", or "Aired Today").
 * 2. Standards-compliant RFC 5545 `.ics` Calendar Export (works natively
 *    on Android, iOS, and Google Calendar via Blob download).
 */

import { CANONICAL_BROADCAST_DAYS, type CanonicalBroadcastDay } from './dataNormalization';
import {
  formatBroadcastTimeIst,
  getIstDateParts,
  parseBroadcastTimeMinutes,
} from './schedule';
import { SITE_ORIGIN } from './seoMeta';

const IST_OFFSET_MS = 330 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DEFAULT_EVENT_DURATION_MINUTES = 30;

const SHORT_DAY_LABEL: Readonly<Record<CanonicalBroadcastDay, string>> = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
  Sunday: 'Sun',
};

const ICS_BYDAY_CODE: Readonly<Record<CanonicalBroadcastDay, string>> = {
  Monday: 'MO',
  Tuesday: 'TU',
  Wednesday: 'WE',
  Thursday: 'TH',
  Friday: 'FR',
  Saturday: 'SA',
  Sunday: 'SU',
};

export type CountdownStateKind =
  | 'drops-today'
  | 'aired-today'
  | 'tomorrow'
  | 'upcoming-week';

export interface NextEpisodeCountdownInput {
  broadcastDay?: CanonicalBroadcastDay | string | null;
  broadcastTime?: string | null;
  isDaily?: boolean;
  cadence?: 'weekly' | 'daily' | 'mon-fri' | 'sat-sun' | string | null;
  now?: Date;
}

export interface NextEpisodeCountdownResult {
  state: CountdownStateKind;
  label: string;
  formattedTimeIst: string | null;
  minutesUntilNextDrop: number | null;
  daysUntilNextDrop: number;
  nextDropDayName: CanonicalBroadcastDay;
  nextDropUtcMs: number;
  /** Always points to the next upcoming slot (>= now) for .ics export. */
  nextFutureEventUtcMs: number;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function normalizeDayName(raw?: string | null): CanonicalBroadcastDay | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  const found = CANONICAL_BROADCAST_DAYS.find((d) => d.toLowerCase() === clean);
  if (found) return found;
  const prefix = CANONICAL_BROADCAST_DAYS.find((d) => d.toLowerCase().startsWith(clean.slice(0, 3)));
  return prefix || null;
}

function getAllowedWeekdays(
  broadcastDay: CanonicalBroadcastDay | null,
  cadence?: string | null,
  isDaily?: boolean
): CanonicalBroadcastDay[] {
  const c = String(cadence || '').trim().toLowerCase();
  if (c === 'daily' || isDaily) return [...CANONICAL_BROADCAST_DAYS];
  if (c === 'mon-fri') return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  if (c === 'sat-sun') return ['Saturday', 'Sunday'];
  if (broadcastDay) return [broadcastDay];
  return [];
}

function buildIstDropUtcMs(
  baseIstYear: number,
  baseIstMonth: number,
  baseIstDay: number,
  dayOffset: number,
  minutesSinceMidnight: number
): number {
  const hours = Math.floor(minutesSinceMidnight / 60);
  const mins = minutesSinceMidnight % 60;
  const shiftedUtc = Date.UTC(baseIstYear, baseIstMonth - 1, baseIstDay + dayOffset, hours, mins, 0, 0);
  return shiftedUtc - IST_OFFSET_MS;
}

/**
 * Computes a clean client-side IST countdown pill for a scheduled weekly/daily drop.
 * Returns null if the anime has no verified broadcast day or recurring cadence.
 */
export function computeNextEpisodeIstCountdown(
  input: NextEpisodeCountdownInput
): NextEpisodeCountdownResult | null {
  const now = input.now instanceof Date ? input.now : new Date();
  const normalizedDay = normalizeDayName(input.broadcastDay);
  const allowedDays = getAllowedWeekdays(normalizedDay, input.cadence, input.isDaily);
  if (allowedDays.length === 0) return null;

  const istNow = getIstDateParts(now);
  const parsedMinutes = parseBroadcastTimeMinutes(input.broadcastTime ?? null);
  const formattedTimeIst = formatBroadcastTimeIst(input.broadcastTime ?? null);
  const effectiveMinutes = parsedMinutes ?? 18 * 60; // fallback 6:00 PM IST for .ics slot only when time is TBA

  // Check day offsets 0..7 to find the next allowed slot
  const allowedSet = new Set(allowedDays);
  const airsToday = allowedSet.has(istNow.dayName);

  const findNextOffset = (startOffset: number): { offset: number; dayName: CanonicalBroadcastDay } => {
    for (let offset = startOffset; offset <= 7; offset += 1) {
      const idx = (istNow.weekdayIndex + offset) % 7;
      const candidate = CANONICAL_BROADCAST_DAYS[idx];
      if (allowedSet.has(candidate)) {
        return { offset, dayName: candidate };
      }
    }
    return { offset: 7, dayName: istNow.dayName };
  };

  if (airsToday) {
    const todayDropUtcMs = buildIstDropUtcMs(
      istNow.year,
      istNow.month,
      istNow.day,
      0,
      effectiveMinutes
    );

    if (parsedMinutes !== null) {
      const diffMinutes = Math.round((todayDropUtcMs - now.getTime()) / 60_000);
      if (diffMinutes > 0) {
        const hrs = Math.floor(diffMinutes / 60);
        const mins = diffMinutes % 60;
        const label =
          hrs > 0
            ? mins > 0
              ? `Drops in ${hrs}h ${mins}m`
              : `Drops in ${hrs}h`
            : `Drops in ${Math.max(1, mins)}m`;
        return {
          state: 'drops-today',
          label,
          formattedTimeIst,
          minutesUntilNextDrop: diffMinutes,
          daysUntilNextDrop: 0,
          nextDropDayName: istNow.dayName,
          nextDropUtcMs: todayDropUtcMs,
          nextFutureEventUtcMs: todayDropUtcMs,
        };
      }

      // Already dropped today in IST
      const nextFuture = findNextOffset(1);
      const nextFutureUtcMs = buildIstDropUtcMs(
        istNow.year,
        istNow.month,
        istNow.day,
        nextFuture.offset,
        effectiveMinutes
      );
      return {
        state: 'aired-today',
        label: 'Aired Today',
        formattedTimeIst,
        minutesUntilNextDrop: null,
        daysUntilNextDrop: 0,
        nextDropDayName: istNow.dayName,
        nextDropUtcMs: todayDropUtcMs,
        nextFutureEventUtcMs: nextFutureUtcMs,
      };
    }

    // Airs today, time unverified
    return {
      state: 'drops-today',
      label: 'Airs Today',
      formattedTimeIst: null,
      minutesUntilNextDrop: null,
      daysUntilNextDrop: 0,
      nextDropDayName: istNow.dayName,
      nextDropUtcMs: todayDropUtcMs,
      nextFutureEventUtcMs:
        todayDropUtcMs > now.getTime()
          ? todayDropUtcMs
          : buildIstDropUtcMs(istNow.year, istNow.month, istNow.day, findNextOffset(1).offset, effectiveMinutes),
    };
  }

  const nextSlot = findNextOffset(1);
  const nextDropUtcMs = buildIstDropUtcMs(
    istNow.year,
    istNow.month,
    istNow.day,
    nextSlot.offset,
    effectiveMinutes
  );

  if (nextSlot.offset === 1) {
    return {
      state: 'tomorrow',
      label: formattedTimeIst
        ? `Airs Tomorrow • ${formattedTimeIst}`
        : 'Airs Tomorrow',
      formattedTimeIst,
      minutesUntilNextDrop: Math.max(1, Math.round((nextDropUtcMs - now.getTime()) / 60_000)),
      daysUntilNextDrop: 1,
      nextDropDayName: nextSlot.dayName,
      nextDropUtcMs,
      nextFutureEventUtcMs: nextDropUtcMs,
    };
  }

  const dayShort = SHORT_DAY_LABEL[nextSlot.dayName];
  return {
    state: 'upcoming-week',
    label: formattedTimeIst
      ? `Airs ${dayShort} • ${formattedTimeIst}`
      : `Drops in ${nextSlot.offset}d`,
    formattedTimeIst,
    minutesUntilNextDrop: Math.max(1, Math.round((nextDropUtcMs - now.getTime()) / 60_000)),
    daysUntilNextDrop: nextSlot.offset,
    nextDropDayName: nextSlot.dayName,
    nextDropUtcMs,
    nextFutureEventUtcMs: nextDropUtcMs,
  };
}

export interface AnimeEpisodeIcsInput {
  title: string;
  slugOrId: string | number;
  broadcastDay?: CanonicalBroadcastDay | string | null;
  broadcastTime?: string | null;
  isDaily?: boolean;
  cadence?: 'weekly' | 'daily' | 'mon-fri' | 'sat-sun' | string | null;
  dubLanguages?: string[];
  platformName?: string | null;
  episodeNumber?: number | null;
  durationMinutes?: number;
  origin?: string;
  now?: Date;
}

function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsUtcStamp(utcMs: number): string {
  const d = new Date(utcMs);
  return (
    `${d.getUTCFullYear()}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}T` +
    `${pad2(d.getUTCHours())}` +
    `${pad2(d.getUTCMinutes())}` +
    `${pad2(d.getUTCSeconds())}Z`
  );
}

function sanitizeIcsFilename(title: string): string {
  const clean = String(title || 'anime')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `anidub-${clean || 'anime'}-schedule.ics`;
}

/**
 * Generates a standards-compliant RFC 5545 `.ics` file string for an anime dub release.
 */
export function buildAnimeEpisodeIcsContent(input: AnimeEpisodeIcsInput): {
  icsContent: string;
  filename: string;
  startUtcMs: number;
} {
  const now = input.now instanceof Date ? input.now : new Date();
  const countdown = computeNextEpisodeIstCountdown({
    broadcastDay: input.broadcastDay,
    broadcastTime: input.broadcastTime,
    isDaily: input.isDaily,
    cadence: input.cadence,
    now,
  });

  const fallbackStartMs =
    now.getTime() + MS_PER_DAY - (now.getTime() % (30 * 60_000));
  const startUtcMs = countdown ? countdown.nextFutureEventUtcMs : fallbackStartMs;
  const durationMin = Math.max(
    15,
    Math.floor(Number(input.durationMinutes) || DEFAULT_EVENT_DURATION_MINUTES)
  );
  const endUtcMs = startUtcMs + durationMin * 60_000;

  const cleanOrigin = (input.origin || SITE_ORIGIN).replace(/\/+$/, '');
  const slugPart = String(input.slugOrId || '').trim();
  const animeUrl = slugPart
    ? `${cleanOrigin}/anime/${encodeURIComponent(slugPart)}`
    : `${cleanOrigin}/schedule`;

  const langs = Array.isArray(input.dubLanguages)
    ? input.dubLanguages.map((l) => String(l || '').trim()).filter(Boolean)
    : [];
  const langSummary = langs.length > 0 ? langs.join(', ') : 'Indian Regional Dub';
  const platformName = String(input.platformName || 'Official OTT India').trim() || 'Official OTT India';
  const formattedTimeIst = formatBroadcastTimeIst(input.broadcastTime ?? null) || 'IST';
  const epSuffix =
    typeof input.episodeNumber === 'number' && Number.isFinite(input.episodeNumber) && input.episodeNumber > 0
      ? ` (Ep ${Math.floor(input.episodeNumber)})`
      : '';

  const summary = `${input.title}${epSuffix} — ${langSummary} Dub Drop`;
  const descriptionLines = [
    `Watch ${input.title} in ${langSummary} on ${platformName}.`,
    `Scheduled Time: ${formattedTimeIst} (Indian Standard Time)`,
    `Official OTT: ${platformName}`,
    `Full Dub Guide: ${animeUrl}`,
    `Tracked by AniDub India`,
  ];

  const cadenceLower = String(input.cadence || '').trim().toLowerCase();
  const normalizedDay = normalizeDayName(input.broadcastDay);
  let rrule: string | null = null;
  if (cadenceLower === 'daily' || input.isDaily) {
    rrule = 'RRULE:FREQ=DAILY';
  } else if (cadenceLower === 'mon-fri') {
    rrule = 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  } else if (cadenceLower === 'sat-sun') {
    rrule = 'RRULE:FREQ=WEEKLY;BYDAY=SA,SU';
  } else if (normalizedDay) {
    rrule = `RRULE:FREQ=WEEKLY;BYDAY=${ICS_BYDAY_CODE[normalizedDay]}`;
  }

  const uidSafe = String(input.slugOrId || input.title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AniDub India//Dub Release Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uidSafe}-${startUtcMs}@anidub.in`,
    `DTSTAMP:${formatIcsUtcStamp(now.getTime())}`,
    `DTSTART:${formatIcsUtcStamp(startUtcMs)}`,
    `DTEND:${formatIcsUtcStamp(endUtcMs)}`,
    ...(rrule ? [rrule] : []),
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join('\n'))}`,
    `LOCATION:${escapeIcsText(platformName)}`,
    `URL:${animeUrl}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`${input.title} dub drops in 15 minutes on ${platformName}`)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return {
    icsContent: `${lines.join('\r\n')}\r\n`,
    filename: sanitizeIcsFilename(input.title),
    startUtcMs,
  };
}

/**
 * Triggers a browser download of the generated `.ics` calendar file via a Blob.
 */
export function downloadAnimeEpisodeIcs(input: AnimeEpisodeIcsInput): {
  success: boolean;
  filename: string;
} {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('Calendar export requires a browser environment');
  }
  const { icsContent, filename } = buildAnimeEpisodeIcsContent(input);
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.download = filename;

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  } else {
    link.href = `data:text/calendar;charset=utf-8,${encodeURIComponent(icsContent)}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return { success: true, filename };
}
