import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeNextEpisodeIstCountdown,
  buildAnimeEpisodeIcsContent,
} from '../src/utils/scheduleRetention';
import { buildWeeklyScheduleCardData } from '../src/utils/storyCardGenerator';

function istDate(year: number, month: number, day: number, hour: number, minute: number): Date {
  // IST is UTC+05:30 (330 minutes ahead of UTC)
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - 330 * 60_000;
  return new Date(utcMs);
}

describe('Schedule Retention Upgrades (Zero D1 Cost)', () => {
  describe('1. Live Next-Episode IST Countdown Pills', () => {
    it('returns null when neither broadcastDay nor recurring cadence is verified', () => {
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: null,
        broadcastTime: '21:30',
        now: istDate(2027, 1, 6, 17, 10),
      });
      assert.equal(res, null);
    });

    it('computes "Drops in 4h 20m" for same-day future IST drop', () => {
      // 2027-01-06 is a Wednesday
      const now = istDate(2027, 1, 6, 17, 10);
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: 'Wednesday',
        broadcastTime: '9:30 PM',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'drops-today');
      assert.equal(res.label, 'Drops in 4h 20m');
      assert.equal(res.daysUntilNextDrop, 0);
      assert.equal(res.minutesUntilNextDrop, 260);
    });

    it('computes minutes-only countdown when under 1 hour away', () => {
      const now = istDate(2027, 1, 6, 21, 5);
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: 'Wednesday',
        broadcastTime: '21:30',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'drops-today');
      assert.equal(res.label, 'Drops in 25m');
    });

    it('returns "Aired Today" after today drop has passed and points nextFutureEventUtcMs forward', () => {
      const now = istDate(2027, 1, 6, 22, 15);
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: 'Wednesday',
        broadcastTime: '21:30',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'aired-today');
      assert.equal(res.label, 'Aired Today');
      assert.ok(res.nextFutureEventUtcMs > now.getTime());
    });

    it('formats tomorrow drops as "Airs Tomorrow • 9:30 PM IST"', () => {
      const now = istDate(2027, 1, 5, 14, 0); // Tuesday
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: 'Wednesday',
        broadcastTime: '9:30 PM',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'tomorrow');
      assert.equal(res.label, 'Airs Tomorrow • 9:30 PM IST');
      assert.equal(res.daysUntilNextDrop, 1);
    });

    it('formats later-this-week drops with short weekday and IST time', () => {
      const now = istDate(2027, 1, 4, 10, 0); // Monday
      const res = computeNextEpisodeIstCountdown({
        broadcastDay: 'Wednesday',
        broadcastTime: '9:30 PM',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'upcoming-week');
      assert.equal(res.label, 'Airs Wed • 9:30 PM IST');
      assert.equal(res.daysUntilNextDrop, 2);
    });

    it('supports daily cadence without requiring a single broadcastDay', () => {
      const now = istDate(2027, 1, 6, 18, 0);
      const res = computeNextEpisodeIstCountdown({
        broadcastTime: '20:00',
        isDaily: true,
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'drops-today');
      assert.equal(res.label, 'Drops in 2h');
    });

    it('skips weekend on mon-fri cadence', () => {
      // Friday 2027-01-08 after 6:00 PM IST -> next future event should be Monday 2027-01-11
      const now = istDate(2027, 1, 8, 19, 0);
      const res = computeNextEpisodeIstCountdown({
        broadcastTime: '18:00',
        cadence: 'mon-fri',
        now,
      });
      assert.ok(res);
      assert.equal(res.state, 'aired-today');
      const expectedMondayUtc = istDate(2027, 1, 11, 18, 0).getTime();
      assert.equal(res.nextFutureEventUtcMs, expectedMondayUtc);
    });
  });

  describe('2. 1-Tap "Add to Calendar (.ics)" Export', () => {
    it('generates RFC 5545 compliant .ics with CRLF, UTC timestamps, RRULE, VALARM, and AniDub metadata', () => {
      const now = istDate(2027, 1, 6, 17, 0); // Wednesday 5:00 PM IST
      const { icsContent, filename, startUtcMs } = buildAnimeEpisodeIcsContent({
        title: 'Solo Leveling: Arise',
        slugOrId: 'solo-leveling-arise',
        broadcastDay: 'Wednesday',
        broadcastTime: '9:30 PM',
        dubLanguages: ['Hindi', 'Tamil', 'Telugu'],
        platformName: 'Crunchyroll',
        episodeNumber: 5,
        origin: 'https://anidub.in',
        now,
      });

      assert.equal(filename, 'anidub-solo-leveling-arise-schedule.ics');
      assert.equal(startUtcMs, istDate(2027, 1, 6, 21, 30).getTime());
      assert.ok(icsContent.includes('\r\n'));
      assert.ok(icsContent.includes('BEGIN:VCALENDAR\r\n'));
      assert.ok(icsContent.includes('END:VCALENDAR\r\n'));
      assert.ok(icsContent.includes('BEGIN:VEVENT\r\n'));
      assert.ok(icsContent.includes('DTSTART:20270106T160000Z\r\n')); // 9:30 PM IST = 16:00 UTC
      assert.ok(icsContent.includes('DTEND:20270106T163000Z\r\n'));
      assert.ok(icsContent.includes('RRULE:FREQ=WEEKLY;BYDAY=WE\r\n'));
      assert.ok(icsContent.includes('SUMMARY:Solo Leveling: Arise (Ep 5) — Hindi\\, Tamil\\, Telugu Dub Drop\r\n'));
      assert.ok(icsContent.includes('LOCATION:Crunchyroll\r\n'));
      assert.ok(icsContent.includes('URL:https://anidub.in/anime/solo-leveling-arise\r\n'));
      assert.ok(icsContent.includes('BEGIN:VALARM\r\n'));
      assert.ok(icsContent.includes('TRIGGER:-PT15M\r\n'));
    });

    it('uses DAILY RRULE for daily shows and handles empty/special characters safely', () => {
      const now = istDate(2027, 1, 6, 12, 0);
      const { icsContent, filename } = buildAnimeEpisodeIcsContent({
        title: 'Shin-chan; Movie, Special!',
        slugOrId: 'shin-chan-special',
        isDaily: true,
        broadcastTime: '6:00 PM',
        now,
      });

      assert.equal(filename, 'anidub-shin-chan-movie-special-schedule.ics');
      assert.ok(icsContent.includes('RRULE:FREQ=DAILY\r\n'));
      assert.ok(icsContent.includes('Shin-chan\\; Movie\\, Special!'));
    });
  });

  describe('3. Weekly Dub Drop Graphic (9:16) Data Builder', () => {
    it('caps visible items at 10, computes overflowCount, formats lang codes and filename', () => {
      const items = Array.from({ length: 13 }, (_, idx) => ({
        title: `Anime Drop #${idx + 1}`,
        dayLabel: 'Wednesday',
        timeIst: '9:30 PM IST',
        languages: ['Hindi', 'Tamil', 'Telugu', 'Malayalam'],
        platform: 'Crunchyroll',
        episodeLabel: `Ep ${idx + 1}`,
      }));

      const data = buildWeeklyScheduleCardData({
        scopeLabel: 'Weekly Dub Drops',
        languageFilter: 'Hindi',
        items,
        origin: 'https://anidub.in',
      });

      assert.equal(data.scopeLabel, 'Weekly Dub Drops');
      assert.equal(data.languageLabel, 'Hindi');
      assert.equal(data.totalCount, 13);
      assert.equal(data.visibleItems.length, 10);
      assert.equal(data.overflowCount, 3);
      assert.equal(data.visibleItems[0].dayTimeLabel, 'WED • 9:30 PM IST');
      assert.equal(data.visibleItems[0].langCodes, 'HI · TA · TE · ML');
      assert.equal(data.shortUrl, 'anidub.in/schedule');
      assert.equal(data.filename, 'anidub-schedule-weekly-dub-drops-hindi.png');
    });

    it('handles empty schedule lists safely without crashing', () => {
      const data = buildWeeklyScheduleCardData({
        scopeLabel: 'Monday Drops',
        languageFilter: 'All',
        items: [],
      });
      assert.equal(data.totalCount, 0);
      assert.equal(data.visibleItems.length, 0);
      assert.equal(data.overflowCount, 0);
      assert.equal(data.languageLabel, 'All Languages');
    });
  });

  describe('4. Component Wiring Smoke Checks', () => {
    it('wires countdown pills, .ics export, and 9:16 card modal into ScheduleView.tsx', () => {
      const src = fs.readFileSync(
        path.resolve('src/components/ScheduleView.tsx'),
        'utf-8'
      );
      assert.ok(src.includes('data-testid="schedule-countdown-pill"'));
      assert.ok(src.includes('data-testid="schedule-add-calendar-btn"'));
      assert.ok(src.includes('data-testid="schedule-download-graphic-btn"'));
      assert.ok(src.includes('data-testid="schedule-export-png-confirm-btn"'));
      assert.ok(src.includes('downloadAnimeEpisodeIcs'));
      assert.ok(src.includes('downloadWeeklyScheduleCardPng'));
    });

    it('wires live IST countdown pill and .ics export into AnimeDetailPage.tsx', () => {
      const src = fs.readFileSync(
        path.resolve('src/components/AnimeDetailPage.tsx'),
        'utf-8'
      );
      assert.ok(src.includes('data-testid="detail-next-ep-countdown-pill"'));
      assert.ok(src.includes('data-testid="detail-add-calendar-btn"'));
      assert.ok(src.includes('computeNextEpisodeIstCountdown'));
      assert.ok(src.includes('downloadAnimeEpisodeIcs'));
    });
  });
});
