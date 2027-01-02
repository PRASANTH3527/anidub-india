import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  computeStarterCollectionCounts,
  filterCatalogByStarterCollection,
} from '../src/utils/starterCollections.ts';

function read(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Explore Cleanup 1: NewDubsThisWeekStrip is completely removed from CatalogView (/)', () => {
  const catalogSrc = read('src/components/CatalogView.tsx');
  assert.equal(catalogSrc.includes('NewDubsThisWeekStrip'), false);
  assert.ok(catalogSrc.includes('<ContinueWatchingStrip'));
  assert.ok(catalogSrc.includes('<StarterCollectionsStrip'));
});

test('Explore Cleanup 2: Best Free YouTube Dubs matches Muse India, Ani-One India, and YouTube across all cached catalog shapes', () => {
  const catalog = [
    {
      id: 1,
      title: 'Muse With Empty Platforms Array',
      languages: 'Hindi, Tamil',
      platforms: [],
      platform: 'Muse India',
    },
    {
      id: 2,
      title: 'Ani-One In platforms_data Only',
      languages: 'Telugu',
      platforms: ['Crunchyroll'],
      platforms_data: [{ name: 'Ani-One India', url: 'https://example.com' }],
    },
    {
      id: 3,
      title: 'Muse In streaming_partners',
      languages: 'Hindi',
      streaming_partners: [{ platform_name: 'Muse India' }],
    },
    {
      id: 4,
      title: 'Ani-One In dub_matrix',
      languages: 'Malayalam',
      dub_matrix: [{ language_code: 'Malayalam', platform_name: 'Ani-One India' }],
    },
    {
      id: 5,
      title: 'Direct YouTube Playlist URL',
      languages: 'Hindi',
      platform: 'Official Channel',
      watch_url: 'https://www.youtube.com/playlist?list=PL123',
    },
    {
      id: 6,
      title: 'Nested youtu.be Link',
      languages: 'Kannada',
      platform_links: [{ name: 'Free Stream', link: 'https://youtu.be/abc123' }],
    },
    {
      id: 7,
      title: 'Paid Crunchyroll Only',
      languages: 'Hindi, Tamil',
      platforms: ['Crunchyroll'],
      platform: 'Crunchyroll',
    },
    {
      id: 8,
      title: 'Paid Netflix Only',
      languages: 'Hindi',
      platforms_data: [{ name: 'Netflix' }],
    },
  ];

  const hits = filterCatalogByStarterCollection(catalog, 'free-youtube', 'All');
  const hitIds = hits.map((h) => h.id).sort((a, b) => a - b);
  assert.deepEqual(hitIds, [1, 2, 3, 4, 5, 6]);

  const counts = computeStarterCollectionCounts(catalog, 'All');
  assert.equal(counts['free-youtube'], 6);
});
