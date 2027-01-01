import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatWhereToWatchCtaBadge,
  groupWhereToWatchCards,
  resolveAllPlatformWatchEntries,
} from '../utils/ottHub';
import { resolveAnimeScheduleSlots } from '../utils/schedule';

describe('Where to Watch (India) — Same-Platform Same-Language Season Playlist Grouping', () => {
  it('groups 4 YouTube (Ani-One) Hindi season entries (S1-S4) into 1 card with 4 sorted season playlist buttons', () => {
    const mhaRecord = {
      id: 101,
      title: 'My Hero Academia',
      platforms_data: [
        {
          name: 'YouTube (Ani-One)',
          label: 'S3',
          url: 'https://www.youtube.com/playlist?list=PL-MHA-S3',
          languages: ['Hindi', 'Japanese'],
        },
        {
          name: 'Ani-One India',
          seasonLabel: 'Season 1',
          url: 'https://www.youtube.com/playlist?list=PL-MHA-S1',
          languages: ['Hindi'],
        },
        {
          name: 'Crunchyroll',
          url: 'https://www.crunchyroll.com/series/G6NQ5DWZ6/my-hero-academia',
          languages: ['Hindi', 'Tamil', 'Telugu'],
        },
        {
          name: 'YouTube (Ani-One)',
          label: 'S4',
          url: 'https://www.youtube.com/playlist?list=PL-MHA-S4',
          languages: ['Hindi'],
        },
        {
          name: 'YouTube (Ani-One)',
          label: 'S2',
          url: 'https://www.youtube.com/playlist?list=PL-MHA-S2',
          languages: ['Hindi'],
        },
      ],
    };

    // Storage / base resolution remains ungrouped for Schedule, Dubs, and backward compatibility
    const resolved = resolveAllPlatformWatchEntries(mhaRecord);
    assert.equal(resolved.length, 5);

    const grouped = groupWhereToWatchCards(resolved);
    // 4 Ani-One Hindi entries collapse into 1 grouped card + 1 Crunchyroll single card = 2 cards total
    assert.equal(grouped.length, 2);

    const aniOneGroup = grouped.find((c) => c.canonicalKey === 'ani-one india');
    assert.ok(aniOneGroup, 'Expected grouped Ani-One India card');
    assert.equal(aniOneGroup.kind, 'season-group');
    assert.deepEqual(aniOneGroup.languages, ['Hindi']);
    assert.equal(aniOneGroup.seasonLinks.length, 4);

    assert.deepEqual(
      aniOneGroup.seasonLinks.map((l) => l.shortLabel),
      ['S1', 'S2', 'S3', 'S4']
    );
    assert.deepEqual(
      aniOneGroup.seasonLinks.map((l) => l.url),
      [
        'https://www.youtube.com/playlist?list=PL-MHA-S1',
        'https://www.youtube.com/playlist?list=PL-MHA-S2',
        'https://www.youtube.com/playlist?list=PL-MHA-S3',
        'https://www.youtube.com/playlist?list=PL-MHA-S4',
      ]
    );

    const crunchySingle = grouped.find((c) => c.canonicalKey === 'crunchyroll');
    assert.ok(crunchySingle);
    assert.equal(crunchySingle.kind, 'single');

    assert.equal(formatWhereToWatchCtaBadge(grouped), '2 Platforms');
  });

  it('does NOT group same-platform entries when language sets differ (e.g. Muse India Hindi vs Tamil/Telugu)', () => {
    const museRecord = {
      id: 202,
      title: 'Frieren',
      platforms_data: [
        {
          name: 'YouTube (Muse India)',
          label: 'S1',
          url: 'https://www.youtube.com/playlist?list=PL-MUSE-HI',
          languages: ['Hindi'],
        },
        {
          name: 'Muse India',
          label: 'S2',
          url: 'https://www.youtube.com/playlist?list=PL-MUSE-TA-TE',
          languages: ['Tamil', 'Telugu'],
        },
      ],
    };

    const resolved = resolveAllPlatformWatchEntries(museRecord);
    assert.equal(resolved.length, 2);

    const grouped = groupWhereToWatchCards(resolved);
    assert.equal(grouped.length, 2, 'Different language sets must stay 2 separate cards');
    assert.equal(grouped[0].kind, 'single');
    assert.equal(grouped[1].kind, 'single');
    assert.deepEqual(grouped[0].languages, ['Hindi']);
    assert.deepEqual(grouped[1].languages, ['Tamil', 'Telugu']);
    assert.equal(formatWhereToWatchCtaBadge(grouped), '2 Platforms');
  });

  it('combines 1 airing season (S4) + 3 completed seasons (S1-S3) into 1 Airing card without affecting Release Schedule', () => {
    const now = new Date('2026-04-10T10:00:00+05:30');
    const animeRecord = {
      id: 303,
      title: 'Dr. Stone',
      status: 'Airing',
      platforms_data: [
        {
          name: 'YouTube (Ani-One)',
          label: 'S1',
          url: 'https://www.youtube.com/playlist?list=PL-DR-S1',
          languages: ['Hindi'],
          status: 'Completed',
        },
        {
          name: 'YouTube (Ani-One)',
          label: 'S2',
          url: 'https://www.youtube.com/playlist?list=PL-DR-S2',
          languages: ['Hindi'],
          status: 'Completed',
        },
        {
          name: 'YouTube (Ani-One)',
          label: 'S3',
          url: 'https://www.youtube.com/playlist?list=PL-DR-S3',
          languages: ['Hindi'],
          status: 'Completed',
        },
        {
          name: 'YouTube (Ani-One)',
          label: 'S4',
          url: 'https://www.youtube.com/playlist?list=PL-DR-S4',
          languages: ['Hindi'],
          status: 'Airing',
          broadcastDay: 'Friday',
          broadcastTime: '08:00 PM',
          note: 'New Hindi dub episodes every Friday',
        },
      ],
    };

    const resolved = resolveAllPlatformWatchEntries(animeRecord);
    const grouped = groupWhereToWatchCards(resolved, {
      now,
      animeContext: animeRecord,
    });

    assert.equal(grouped.length, 1);
    const card = grouped[0];
    assert.equal(card.kind, 'season-group');
    assert.equal(card.effectiveStatus, 'Airing');
    assert.equal(card.isAiring, true);
    assert.equal(card.isUpcoming, false);
    assert.ok(card.scheduleMeta.includes('Friday'));
    assert.ok(card.scheduleMeta.includes('08:00 PM'));
    assert.deepEqual(card.notes, [{ text: 'New Hindi dub episodes every Friday' }]);

    assert.deepEqual(
      card.seasonLinks.map((l) => ({ shortLabel: l.shortLabel, isAiring: l.isAiring })),
      [
        { shortLabel: 'S1', isAiring: false },
        { shortLabel: 'S2', isAiring: false },
        { shortLabel: 'S3', isAiring: false },
        { shortLabel: 'S4', isAiring: true },
      ]
    );

    // Release Schedule continues to resolve the airing S4 slot independently
    const scheduleSlots = resolveAnimeScheduleSlots(animeRecord as any, now);
    assert.equal(scheduleSlots.length, 1);
    assert.equal(scheduleSlots[0].broadcastDay, 'Friday');
    assert.equal(scheduleSlots[0].verifiedTime, '08:00 PM');
  });

  it('does NOT group entries without valid URLs, without distinct season labels, or TV broadcast channels, and wires AnimeDetailPage cleanly', () => {
    const mixedRecord = {
      platforms_data: [
        // Missing URLs -> do not group
        {
          name: 'JioHotstar',
          label: 'S1',
          url: '',
          languages: ['Hindi'],
        },
        {
          name: 'JioHotstar',
          label: 'S2',
          url: '',
          languages: ['Hindi'],
        },
        // Duplicate season labels -> do not group
        {
          name: 'Crunchyroll',
          label: 'S1',
          url: 'https://www.crunchyroll.com/series/A',
          languages: ['Hindi'],
        },
        {
          name: 'Crunchyroll',
          label: 'Season 1',
          url: 'https://www.crunchyroll.com/series/B',
          languages: ['Hindi'],
        },
        // TV broadcasts -> do not group
        {
          name: 'Cartoon Network India',
          label: 'S1',
          url: '',
          languages: ['Hindi'],
        },
        {
          name: 'Cartoon Network India',
          label: 'S2',
          url: '',
          languages: ['Hindi'],
        },
      ],
    };

    const resolved = resolveAllPlatformWatchEntries(mixedRecord);
    const grouped = groupWhereToWatchCards(resolved);
    assert.equal(grouped.length, 6);
    assert.ok(grouped.every((c) => c.kind === 'single'));

    // Verify AnimeDetailPage wires groupWhereToWatchCards and avoids duplicate generic Watch button on grouped cards
    const detailSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/components/AnimeDetailPage.tsx'),
      'utf-8'
    );
    assert.ok(detailSrc.includes('groupWhereToWatchCards(resolvedWatchPlatforms'));
    assert.ok(detailSrc.includes('data-testid="platform-ott-season-group-card"'));
    assert.ok(detailSrc.includes('data-testid="platform-season-link-btn"'));
    assert.ok(detailSrc.includes('const whereToWatchCtaBadge = formatWhereToWatchCtaBadge(groupedWatchCards);'));
  });
});
