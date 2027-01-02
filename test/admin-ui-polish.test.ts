import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  splitPlatformTags,
  formatMetricUnit,
  parseModerationSubTabParam,
  buildAdminUrl,
  resolveAdminRouteState,
} from '../src/utils/adminUiHelpers.ts';

const readSource = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('splitPlatformTags splits pipe-delimited OTT strings and deduplicates labels', () => {
  assert.deepEqual(
    splitPlatformTags('Amazon MX Player|YouTube (Ani-One India)|amazon mx player'),
    ['Amazon MX Player', 'YouTube (Ani-One India)']
  );
  assert.deepEqual(
    splitPlatformTags('Crunchyroll · Netflix, Muse India'),
    ['Crunchyroll', 'Netflix', 'Muse India']
  );
  assert.deepEqual(
    splitPlatformTags('', [{ name: 'Muse India' }, { platform: 'Ani-One India' }]),
    ['Muse India', 'Ani-One India']
  );
  assert.deepEqual(splitPlatformTags(null), []);
});

test('formatMetricUnit formats singular and plural analytics units', () => {
  assert.equal(formatMetricUnit(1, 'view'), 'view');
  assert.equal(formatMetricUnit(0, 'view'), 'views');
  assert.equal(formatMetricUnit(14, 'view'), 'views');
  assert.equal(formatMetricUnit(1, 'OTT click'), 'OTT click');
  assert.equal(formatMetricUnit(2, 'OTT click'), 'OTT clicks');
  assert.equal(formatMetricUnit(1, 'save'), 'save');
  assert.equal(formatMetricUnit(3, 'save'), 'saves');
});

test('parseModerationSubTabParam, buildAdminUrl, and resolveAdminRouteState round-trip ?tab=moderation&sub= and legacy params', () => {
  assert.equal(parseModerationSubTabParam('reports', 'moderation'), 'reports');
  assert.equal(parseModerationSubTabParam('feedback', 'moderation'), 'feedback');
  assert.equal(parseModerationSubTabParam('pending', 'moderation'), 'pending');
  assert.equal(parseModerationSubTabParam(null, 'feedback'), 'feedback');
  assert.equal(parseModerationSubTabParam(null, 'reports'), 'reports');
  assert.equal(parseModerationSubTabParam(undefined, 'moderation'), 'pending');

  assert.equal(buildAdminUrl({ tab: 'moderation', sub: 'reports' }), '/admin?tab=moderation&sub=reports');
  assert.equal(buildAdminUrl({ tab: 'feedback', sub: 'feedback' }), '/admin?tab=moderation&sub=feedback');
  assert.equal(buildAdminUrl({ tab: 'overview' }), '/admin');
  assert.equal(
    buildAdminUrl({ tab: 'catalog', q: 'naruto', status: 'Airing', lang: 'Hindi', sort: 'title', page: 2 }),
    '/admin?tab=catalog&q=naruto&status=Airing&lang=Hindi&sort=title&page=2'
  );

  assert.deepEqual(resolveAdminRouteState('/admin', '?tab=moderation&sub=reports'), { tab: 'moderation', sub: 'reports' });
  assert.deepEqual(resolveAdminRouteState('/admin', '?tab=feedback'), { tab: 'moderation', sub: 'feedback' });
  assert.deepEqual(resolveAdminRouteState('/admin/analytics', ''), { tab: 'analytics' });
  assert.deepEqual(resolveAdminRouteState('/admin', ''), { tab: 'overview' });
  assert.equal(resolveAdminRouteState('/anime/naruto', ''), null);
});

test('Admin workspace uses <main> landmark, mobile clearance, Escape dialog close, and hides floating SYS_TERM on mobile', () => {
  const dashboard = readSource('src/components/AdminDashboard.tsx');
  assert.match(dashboard, /<main[\s\S]*pb-24 md:pb-8/);
  assert.match(dashboard, /data-testid="admin-floating-sys-term"[\s\S]*hidden lg:flex/);
  assert.match(dashboard, /setIsDiagnosticsOpen\(false\)/);
  assert.match(dashboard, /parseModerationSubTabParam\(params\.get\('sub'\), params\.get\('tab'\)\)/);
  assert.match(dashboard, /window\.addEventListener\('popstate'/);

  const dubModal = readSource('src/components/DubInfoModal.tsx');
  assert.match(dubModal, /role="dialog"/);
  assert.match(dubModal, /aria-modal="true"/);

  const terminalHud = readSource('src/components/admin/AdminTerminalHud.tsx');
  assert.match(terminalHud, /role="dialog"/);
  assert.match(terminalHud, /aria-modal="true"/);

  const mobileNav = readSource('src/components/admin/AdminMobileNav.tsx');
  assert.match(mobileNav, /role="dialog"/);
  assert.match(mobileNav, /aria-modal="true"/);

  const chrome = readSource('src/components/admin/AdminWorkspaceChrome.tsx');
  assert.match(chrome, /min-h-\[44px\]/);
  assert.match(chrome, /min-w-\[44px\]/);
});

test('Admin selects use appearance-none with ChevronDown, Starter Collections toggle has aria-label, and stale flashes use skeletons', () => {
  const catalog = readSource('src/components/admin/AdminCatalogTab.tsx');
  assert.match(catalog, /appearance-none/);
  assert.match(catalog, /splitPlatformTags\(anime\.platform, anime\.streaming_partners\)/);
  assert.match(catalog, /aria-label="Select bulk dub language"/);

  const imdb = readSource('src/components/admin/AdminImdbCheckerTab.tsx');
  assert.match(imdb, /data-testid="source-pill-omdb-skeleton"/);
  assert.match(imdb, /data-testid="omdb-key-info-skeleton"/);
  assert.match(imdb, /aria-label="Batch size"/);
  assert.match(imdb, /appearance-none/);

  const health = readSource('src/components/admin/AdminDataHealthTab.tsx');
  assert.match(health, /data-testid="data-health-counters-skeleton"/);
  assert.match(health, /data-testid="data-health-issues-skeleton"/);
  assert.match(health, /flex-col md:flex-row md:items-center/);

  const franchise = readSource('src/components/admin/AdminFranchiseBuilderTab.tsx');
  assert.match(franchise, /appearance-none/);
  assert.match(franchise, /ChevronDown/);
  assert.match(franchise, /break-words/);

  const starter = readSource('src/components/admin/AdminStarterCollectionsTab.tsx');
  assert.match(starter, /aria-label="Show Starter Collections on Explore"/);
  assert.match(starter, /appearance-none/);

  const analytics = readSource('src/components/AnalyticsDashboard.tsx');
  assert.match(analytics, /formatMetricUnit\(anime\.views, 'view'\)/);
  assert.match(analytics, /formatMetricUnit\(anime\.ottClicks, 'OTT click'\)/);
  assert.match(analytics, /formatMetricUnit\(anime\.watchlistAdds, 'save'\)/);
});
