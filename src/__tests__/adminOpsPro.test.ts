import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDubMatrixEntry,
  parseNullableEpisodeCount,
  normalizeAniListCandidate,
  normalizeJikanCandidate,
  computeMetadataFieldDiffs,
  scanCatalogDataHealth,
  validateCsvDryRunRows,
} from '../utils/adminOpsPro';
import { handleAdminOpsProRoutes } from '../server/routes/adminOpsProRoutes';
import { TEMP_BYPASS_ADMIN_AUTH } from '../utils/auth';

describe('AniDub India — Admin Dashboard 2.0 (Phase 2: Content Operations Pro)', () => {
  it('1. Keeps strict Clerk Admin authentication active (TEMP_BYPASS_ADMIN_AUTH === false)', () => {
    assert.equal(TEMP_BYPASS_ADMIN_AUTH, false);
  });

  it('2. Distinguishes 0 episodes from NULL (unknown) and blocks Complete status without episode counts', () => {
    assert.equal(parseNullableEpisodeCount('').value, null);
    assert.equal(parseNullableEpisodeCount(null).value, null);
    assert.equal(parseNullableEpisodeCount(0).value, 0);
    assert.equal(parseNullableEpisodeCount('12').value, 12);

    // Complete without dubbed_episodes must fail
    const badComplete = validateDubMatrixEntry({
      anime_id: '101',
      season_number: 1,
      language_code: 'ta',
      availability_status: 'complete',
      dubbed_episodes: null,
      total_episodes: 12,
    });
    assert.equal(badComplete.ok, false);
    if (!badComplete.ok) {
      assert.match(badComplete.error || '', /Cannot mark dub status as "Complete"/i);
    }

    // Complete with dubbed_episodes < total_episodes must fail
    const partialMarkedComplete = validateDubMatrixEntry({
      anime_id: '101',
      season_number: 1,
      language_code: 'hi',
      availability_status: 'complete',
      dubbed_episodes: 6,
      total_episodes: 12,
    });
    assert.equal(partialMarkedComplete.ok, false);

    // Valid Complete row
    const validComplete = validateDubMatrixEntry({
      anime_id: '101',
      season_number: 1,
      language_code: 'ta',
      platform_name: 'Crunchyroll',
      availability_status: 'complete',
      dubbed_episodes: 12,
      total_episodes: 12,
      source_url: 'https://www.crunchyroll.com/series/GT000',
    });
    assert.equal(validComplete.ok, true);
    if (validComplete.ok) {
      assert.equal(validComplete.data.dubbed_episodes, 12);
      assert.equal(validComplete.data.total_episodes, 12);
    }
  });

  it('3. Normalizes AniList and Jikan candidates and computes Field-Level Diffs without overwriting manually edited fields by default', () => {
    const anilistCand = normalizeAniListCandidate({
      id: 151807,
      title: { english: 'Solo Leveling', romaji: 'Ore dake Level Up na Ken', native: '나 혼자만 레벨업' },
      coverImage: { extraLarge: 'https://s4.anilist.co/poster.jpg' },
      bannerImage: 'https://s4.anilist.co/banner.jpg',
      seasonYear: 2024,
      format: 'TV',
      episodes: 12,
      genres: ['Action', 'Fantasy'],
      studios: { nodes: [{ name: 'A-1 Pictures' }] },
      description: '<i>Sung Jinwoo</i> awakens.',
    });

    assert.ok(anilistCand);
    assert.equal(anilistCand.title, 'Solo Leveling');
    assert.equal(anilistCand.studio, 'A-1 Pictures');
    assert.equal(anilistCand.episodes, 12);
    assert.equal(anilistCand.synopsis, 'Sung Jinwoo awakens.');

    const jikanCand = normalizeJikanCandidate({
      mal_id: 52299,
      title_english: 'Solo Leveling',
      title: 'Ore dake Level Up na Ken',
      images: { jpg: { large_image_url: 'https://cdn.myanimelist.net/poster.jpg' } },
      year: 2024,
      type: 'TV',
      episodes: 12,
      studios: [{ name: 'A-1 Pictures' }],
      genres: [{ name: 'Action' }],
      synopsis: 'Hunters battle monsters. [Written by MAL Rewrite]',
    });
    assert.ok(jikanCand);
    assert.equal(jikanCand.synopsis, 'Hunters battle monsters.');

    // Diff computation: existing synopsis is protected (defaultSelected: false), empty banner is selected (defaultSelected: true)
    const diffs = computeMetadataFieldDiffs(
      {
        title: 'Solo Leveling',
        synopsis: 'Custom manual Indian editorial synopsis.',
        banner_image: '',
      },
      anilistCand
    );

    const synopsisDiff = diffs.find((d) => d.field === 'synopsis');
    assert.ok(synopsisDiff);
    assert.equal(synopsisDiff.hasCurrentValue, true);
    assert.equal(synopsisDiff.defaultSelected, false);

    const bannerDiff = diffs.find((d) => d.field === 'banner_image');
    assert.ok(bannerDiff);
    assert.equal(bannerDiff.hasCurrentValue, false);
    assert.equal(bannerDiff.defaultSelected, true);
  });

  it('4. Catalog Data Health & QA Scanner detects duplicates, missing artwork, unverified dubs, and stale verification without flagging missing translations', () => {
    const sampleCatalog = [
      {
        id: 1,
        title: 'Dandadan',
        cover_image: '/logo.png',
        banner_image: '',
        synopsis: 'Short',
        languages: 'Hindi, Tamil',
        platform: '',
        episodes_count: 12,
        last_verified_at: '2023-01-01',
      },
      {
        id: 2,
        title: 'Dandadan!',
        cover_image: 'https://s4.anilist.co/dandadan.jpg',
        banner_image: 'https://s4.anilist.co/dandadan-banner.jpg',
        synopsis: 'A complete verified synopsis with more than twenty five characters.',
        languages: 'Hindi',
        platform: 'Crunchyroll',
        official_source_url: 'https://www.crunchyroll.com/dandadan',
        episodes_count: 12,
        last_verified_at: new Date().toISOString().slice(0, 10),
      },
      {
        id: 3,
        title: 'Solo Leveling',
        cover_image: 'https://s4.anilist.co/solo-leveling.jpg',
        banner_image: 'https://s4.anilist.co/solo-leveling-banner.jpg',
        synopsis: 'A complete verified synopsis for a completely healthy anime entry.',
        languages: 'Hindi, Tamil, Telugu',
        platform: 'Crunchyroll',
        official_source_url: 'https://www.crunchyroll.com/solo-leveling',
        episodes_count: 12,
        last_verified_at: new Date().toISOString().slice(0, 10),
      },
    ];

    const report = scanCatalogDataHealth(sampleCatalog, {
      nowMs: Date.now(),
    });

    assert.equal(report.totalScanned, 3);
    assert.equal(report.healthyCount, 1);
    assert.equal(report.flaggedCount, 2);
    assert.ok(report.countsByCategory.duplicate_titles >= 2);
    assert.ok(report.countsByCategory.missing_artwork >= 1);
    assert.ok(report.countsByCategory.missing_synopsis >= 1);
    assert.ok(report.countsByCategory.unverified_dubs >= 1);
    assert.ok(report.countsByCategory.stale_verification >= 1);
    assert.equal('missing_translations' in report.countsByCategory, false);
    assert.equal(
      report.issues.some((iss) => (iss.category as string) === 'missing_translations'),
      false
    );
  });

  it('4b. Catalog Data Health & QA Scanner detects missing_platform_links across platforms_data and platform text column, and respects last_verified_date', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const sampleCatalog = [
      {
        id: 101,
        title: 'Shinchan India TV Broadcast',
        slug: 'shinchan-india-tv',
        cover_image: 'https://s4.anilist.co/shinchan.jpg',
        banner_image: 'https://s4.anilist.co/shinchan-banner.jpg',
        synopsis: 'A full verified synopsis for Shinchan airing across Indian TV channels.',
        languages: 'Hindi, Tamil, Telugu',
        platform: 'Sony YAY! | Hungama TV | Crunchyroll',
        watch_url: '',
        platforms_data: JSON.stringify([
          { name: 'Sony YAY!', url: '' },
          { name: 'Hungama TV', url: '   ' },
          { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/shinchan' },
        ]),
        episodes_count: 50,
        last_verified_date: todayIso,
      },
      {
        id: 102,
        title: 'Healthy Verified Entry',
        slug: 'healthy-verified-entry',
        cover_image: 'https://s4.anilist.co/healthy.jpg',
        banner_image: 'https://s4.anilist.co/healthy-banner.jpg',
        synopsis: 'A full verified synopsis with all valid artwork, links, and recent verification date.',
        languages: 'Hindi',
        platform: 'Crunchyroll, Netflix',
        watch_url: '',
        platforms_data: JSON.stringify([
          { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/healthy' },
          { name: 'Netflix', url: 'https://www.netflix.com/title/12345' },
        ]),
        episodes_count: 24,
        last_verified_date: todayIso,
      },
      {
        id: 103,
        title: 'Multi-Platform Partial Link Entry',
        slug: 'multi-platform-partial',
        cover_image: 'https://s4.anilist.co/partial.jpg',
        banner_image: 'https://s4.anilist.co/partial-banner.jpg',
        synopsis: 'A full verified synopsis where Crunchyroll has a link in platforms_data and watch_url, but Cartoon Network has no entry in platforms_data.',
        languages: 'Hindi, Tamil',
        platform: 'Crunchyroll | Cartoon Network',
        watch_url: 'https://www.crunchyroll.com/partial',
        platforms_data: JSON.stringify([
          { name: 'Crunchyroll', url: 'https://www.crunchyroll.com/partial' },
        ]),
        episodes_count: 12,
        last_verified_date: todayIso,
      },
    ];

    const report = scanCatalogDataHealth(sampleCatalog, { nowMs: Date.now() });
    assert.equal(report.totalScanned, 3);
    assert.equal(report.healthyCount, 1);
    assert.equal(report.flaggedCount, 2);
    assert.equal(report.countsByCategory.missing_platform_links, 2);
    assert.equal(report.countsByCategory.stale_verification, 0);

    const missingLinkIssues = report.issues.filter(
      (iss) => iss.category === 'missing_platform_links'
    );
    assert.equal(missingLinkIssues.length, 2);
    assert.equal(missingLinkIssues[0].label, 'MISSING PLATFORM LINK');
    assert.equal(
      missingLinkIssues[0].detail,
      'Platform link is empty for: Sony YAY!, Hungama TV'
    );
    assert.equal(
      missingLinkIssues[1].detail,
      'Platform link is empty for: Cartoon Network'
    );
  });

  it('5. Safe CSV Import Dry-Run detects duplicates, missing titles, and never auto-populates false dub language defaults', () => {
    const existing = [{ id: 10, title: 'Naruto', slug: 'naruto' }];
    const summary = validateCsvDryRunRows(
      [
        { title: 'Bleach: Thousand-Year Blood War', releaseYear: '2022', rating: '9.0' },
        { title: 'Naruto', releaseYear: '2002' },
        { title: '', releaseYear: 'invalid-year' },
      ],
      existing
    );

    assert.equal(summary.totalRows, 3);
    assert.equal(summary.validCount, 1);
    assert.equal(summary.duplicateCount, 1);
    assert.equal(summary.invalidCount, 1);
    // Verify valid row did NOT get false Tamil/Hindi/Telugu defaults when languages was omitted
    assert.equal(summary.rows[0].languages, '');
  });

  it('6. Enforces strict 401 Clerk Admin authentication on all new Phase 2 /api/admin/* endpoints', async () => {
    const protectedEndpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/admin/metadata-search?q=naruto' },
      { method: 'GET', path: '/api/admin/dub-matrix' },
      { method: 'PUT', path: '/api/admin/dub-matrix/bulk' },
      { method: 'GET', path: '/api/admin/data-health' },
      { method: 'GET', path: '/api/admin/moderation-inbox' },
      { method: 'PATCH', path: '/api/admin/dub-reviews/1' },
      { method: 'POST', path: '/api/admin/import-csv/dry-run' },
      { method: 'GET', path: '/api/admin/activity-logs' },
    ];

    for (const ep of protectedEndpoints) {
      const reqUrl = `http://localhost:3000${ep.path}`;
      const request = new Request(reqUrl, { method: ep.method });
      const url = new URL(reqUrl);
      const res = await handleAdminOpsProRoutes({
        request,
        env: { DB: undefined } as any,
        url,
        path: url.pathname,
        method: ep.method,
        jsonResponse: (data, status = 200) =>
          new Response(JSON.stringify(data), {
            status,
            headers: { 'Content-Type': 'application/json' },
          }),
      });

      assert.ok(res, `Expected response for ${ep.method} ${ep.path}`);
      assert.equal(res.status, 401, `Expected 401 Unauthorized for unauthenticated ${ep.method} ${ep.path}`);
    }
  });
});
