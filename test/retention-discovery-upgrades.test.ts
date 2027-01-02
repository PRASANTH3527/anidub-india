import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selectNewDubsThisWeek } from '../src/utils/newDubsThisWeek';
import {
  DUB_RADAR_AUTO_FEED_LIMIT,
  buildDubRadarCatalogMessages,
  mergeDubRadarMessages,
} from '../src/utils/dubRadarAutoFeed';
import {
  evaluateAnimeDubCompleteness,
  filterCatalogByDiscoveryToggles,
  matchesAllSelectedLanguages,
} from '../src/utils/dubDiscoveryFilters';
import { OFFICIAL_BROADCAST_AUTHOR } from '../src/components/community/chat/chatTypes';

describe('Retention & Discovery Upgrades (Zero-D1-Cost)', () => {
  describe('1. New Dubs This Week Carousel', () => {
    it('returns at most 8 dubbed titles sorted by freshness with NEW DUB / AIRING pills and compact OTT badges', () => {
      const nowMs = Date.parse('2026-05-10T12:00:00Z');
      const items = Array.from({ length: 12 }, (_, idx) => ({
        id: idx + 1,
        title: `Show ${idx + 1}`,
        status: idx % 2 === 0 ? 'Airing' : 'Completed',
        languages: idx % 3 === 0 ? 'Hindi, Tamil, Telugu' : 'Hindi, Tamil',
        platform: idx === 11 ? 'Amazon MX Player, Crunchyroll' : idx === 10 ? 'Muse India' : 'Crunchyroll',
        cover_image: `https://example.com/poster-${idx + 1}.jpg`,
        updated_at: new Date(nowMs - (12 - idx) * 60 * 60 * 1000).toISOString(),
      }));

      const selected = selectNewDubsThisWeek(items, { nowMs });
      assert.equal(selected.length, 8);
      assert.equal(selected[0].title, 'Show 12');
      assert.equal(selected[0].pillLabel, 'NEW DUB');
      assert.equal(selected[0].primaryPlatformLabel, 'MX Player');
      assert.equal(selected[0].extraPlatformCount, 1);

      assert.equal(selected[1].title, 'Show 11');
      assert.equal(selected[1].pillLabel, 'AIRING');
      assert.equal(selected[1].primaryPlatformLabel, 'Muse India');
      assert.equal(selected[1].extraPlatformCount, 0);

      // Backwards compatibility with existing badgeLabel contract
      assert.equal(selected[0].badgeLabel, 'NEW');
    });

    it('confirms NewDubsThisWeekStrip.tsx is deleted and no longer rendered on Explore (/)', () => {
      assert.equal(
        fs.existsSync(path.resolve('src/components/NewDubsThisWeekStrip.tsx')),
        false
      );
      const catalogSrc = fs.readFileSync(
        path.resolve('src/components/CatalogView.tsx'),
        'utf8'
      );
      assert.equal(catalogSrc.includes('New Dubs This Week'), false);
      assert.equal(catalogSrc.includes('NewDubsThisWeekStrip'), false);
    });
  });

  describe('2. Auto-Populated #Dub Radar in /chat', () => {
    it('builds up to 15 official verified updates with zero personal handles and excludes pending items', () => {
      const nowMs = Date.parse('2026-05-10T12:00:00Z');
      const catalog = [
        {
          id: 999,
          title: 'Pending Unapproved Show',
          status: 'pending',
          languages: 'Hindi',
          platform: 'Crunchyroll',
          updated_at: new Date(nowMs).toISOString(),
        },
        ...Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          title: `Dubbed Hit ${i + 1}`,
          status: i % 2 === 0 ? 'Airing' : 'Completed',
          episodes_count: 12,
          live_episode: 5,
          languages: 'Hindi, Tamil',
          platform: 'Crunchyroll',
          cover_image: `https://example.com/${i + 1}.jpg`,
          updated_at: new Date(nowMs - (20 - i) * 3600 * 1000).toISOString(),
        })),
      ];

      const messages = buildDubRadarCatalogMessages(catalog, { nowMs });
      assert.equal(messages.length, DUB_RADAR_AUTO_FEED_LIMIT);
      assert.equal(messages.length, 15);
      for (const msg of messages) {
        assert.equal(msg.user, OFFICIAL_BROADCAST_AUTHOR);
        assert.equal(msg.cardPayload?.type, 'dub_radar_update');
        assert.equal(msg.room, 'DubRadar');
        assert.ok(!msg.text.toLowerCase().includes('@prasanth'));
        assert.ok(!msg.text.includes('Pending Unapproved Show'));
      }
      // Oldest at top, freshest at bottom
      assert.equal(messages[messages.length - 1].cardPayload?.animeTitle, 'Dubbed Hit 20');
    });

    it('merges persisted D1 messages with auto-populated catalog drops without duplicates', () => {
      const catalog = [
        { id: 1, title: 'One', status: 'Completed', languages: 'Hindi', platform: 'Crunchyroll' },
        { id: 2, title: 'Two', status: 'Completed', languages: 'Tamil', platform: 'Muse India' },
        { id: 3, title: 'Three', status: 'Completed', languages: 'Telugu', platform: 'Netflix' },
      ];
      const auto = buildDubRadarCatalogMessages(catalog);
      const persisted = [
        {
          id: 'd1-100',
          user: OFFICIAL_BROADCAST_AUTHOR,
          text: 'Manual announcement for Two',
          timestamp: '10:00',
          isSelf: false,
          cardPayload: {
            type: 'dub_radar_update' as const,
            animeId: '2',
            animeTitle: 'Two',
            language: 'Tamil',
            seasonLabel: 'Season 1',
            platform: 'Muse India',
            previousEps: 4,
            currentEps: 5,
            totalEps: 12,
          },
          room: 'DubRadar',
        },
      ];

      const merged = mergeDubRadarMessages(persisted, auto, 15);
      assert.equal(merged.length, 3);
      const twoMatches = merged.filter((m) => String(m.cardPayload?.animeId) === '2');
      assert.equal(twoMatches.length, 1);
      assert.equal(twoMatches[0].id, 'd1-100');
    });

    it('wires catalogList auto-population into LiveChat.tsx without referencing undefined props', () => {
      const src = fs.readFileSync(path.resolve('src/components/LiveChat.tsx'), 'utf8');
      assert.ok(src.includes('buildDubRadarCatalogMessages'));
      assert.ok(src.includes('mergeDubRadarMessages'));
      assert.ok(!src.includes('props.catalogList'));
    });
  });

  describe('3. Complete Dubs Only & Watch Together (AND) Filters', () => {
    it('evaluates complete vs partial dub status accurately from dub_matrix and season counts', () => {
      const completeShow = {
        id: 1,
        title: 'Complete Show',
        status: 'Completed',
        languages: 'Hindi, Tamil',
        dub_matrix: [
          { language_code: 'hi', availability_status: 'complete', dubbed_episodes: 12, total_episodes: 12 },
          { language_code: 'ta', availability_status: 'complete', dubbed_episodes: 12, total_episodes: 12 },
        ],
      };
      const partialShow = {
        id: 2,
        title: 'Partial Show',
        status: 'Completed',
        languages: 'Hindi, Tamil',
        dub_matrix: [
          { language_code: 'hi', availability_status: 'complete', dubbed_episodes: 24, total_episodes: 24 },
          { language_code: 'ta', availability_status: 'partial', dubbed_episodes: 12, total_episodes: 24 },
        ],
      };
      const partialSeasonsShow = {
        id: 3,
        title: 'Partial Seasons',
        status: 'Completed',
        languages: 'Telugu',
        total_seasons: 3,
        dubbed_seasons: 1,
      };

      assert.equal(evaluateAnimeDubCompleteness(completeShow, 'Tamil').status, 'complete');
      assert.equal(evaluateAnimeDubCompleteness(partialShow, 'Hindi').status, 'complete');
      assert.equal(evaluateAnimeDubCompleteness(partialShow, 'Tamil').status, 'partial');
      assert.equal(evaluateAnimeDubCompleteness(partialShow, 'Tamil').badgeText, 'Partial Dub');
      assert.equal(evaluateAnimeDubCompleteness(partialSeasonsShow, 'Telugu').isPartial, true);
    });

    it('enforces strict AND logic for Watch Together multi-language matching', () => {
      const catalog = [
        { id: 1, title: 'Hindi Only', status: 'Completed', languages: 'Hindi' },
        { id: 2, title: 'Hindi + Tamil', status: 'Completed', languages: 'Hindi, Tamil' },
        { id: 3, title: 'Telugu + Kannada', status: 'Completed', languages: 'Telugu, Kannada' },
        { id: 4, title: 'Pan-Indian All', status: 'Completed', languages: 'Hindi, Tamil, Telugu, Kannada, Malayalam' },
      ];

      assert.equal(matchesAllSelectedLanguages(catalog[0], ['Hindi', 'Tamil']), false);
      assert.equal(matchesAllSelectedLanguages(catalog[1], ['Hindi', 'Tamil']), true);

      const hiTa = filterCatalogByDiscoveryToggles(catalog, {
        watchTogetherLanguages: ['Hindi', 'Tamil'],
      });
      assert.deepEqual(hiTa.map((a) => a.title), ['Hindi + Tamil', 'Pan-Indian All']);

      const teKn = filterCatalogByDiscoveryToggles(catalog, {
        watchTogetherLanguages: ['Telugu', 'Kannada'],
      });
      assert.deepEqual(teKn.map((a) => a.title), ['Telugu + Kannada', 'Pan-Indian All']);
    });

    it('combines Complete Dubs Only with Watch Together (AND) cleanly', () => {
      const catalog = [
        {
          id: 1,
          title: 'Full Multi-Dub',
          status: 'Completed',
          languages: 'Hindi, Tamil',
          dub_matrix: [
            { language_code: 'hi', availability_status: 'complete', dubbed_episodes: 12, total_episodes: 12 },
            { language_code: 'ta', availability_status: 'complete', dubbed_episodes: 12, total_episodes: 12 },
          ],
        },
        {
          id: 2,
          title: 'Partial Multi-Dub',
          status: 'Completed',
          languages: 'Hindi, Tamil',
          dub_matrix: [
            { language_code: 'hi', availability_status: 'complete', dubbed_episodes: 24, total_episodes: 24 },
            { language_code: 'ta', availability_status: 'partial', dubbed_episodes: 6, total_episodes: 24 },
          ],
        },
      ];

      const filtered = filterCatalogByDiscoveryToggles(catalog, {
        completeDubsOnly: true,
        targetLanguage: 'Tamil',
        watchTogetherLanguages: ['Hindi', 'Tamil'],
      });
      assert.deepEqual(filtered.map((a) => a.title), ['Full Multi-Dub']);
    });

    it('wires UI controls in CatalogView.tsx and Partial Dub badge in AnimeCard.tsx', () => {
      const catalogSrc = fs.readFileSync(path.resolve('src/components/CatalogView.tsx'), 'utf8');
      assert.ok(catalogSrc.includes('data-testid="explore-complete-dubs-pill"'));
      assert.ok(catalogSrc.includes('data-testid="watch-together-and-toggle"'));
      assert.ok(catalogSrc.includes('data-testid="watch-together-active-pill"'));
      assert.ok(catalogSrc.includes('activeDubLanguage={'));

      const cardSrc = fs.readFileSync(path.resolve('src/components/AnimeCard.tsx'), 'utf8');
      assert.ok(cardSrc.includes('evaluateAnimeDubCompleteness'));
      assert.ok(cardSrc.includes('data-testid="anime-card-partial-dub-badge"'));
    });
  });
});
