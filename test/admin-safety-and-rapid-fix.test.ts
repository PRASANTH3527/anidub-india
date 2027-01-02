import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getUnifiedAdminTabLabel,
  isMaskedSecretPlaceholder,
  buildSafeTelegramCredentialsPayload,
  buildRapidFixQueueItems,
  buildCsvImportPreviewSummary,
} from '../src/utils/adminSafetyHelpers.ts';

const readSource = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

test('isMaskedSecretPlaceholder detects configured and masked Telegram placeholders', () => {
  assert.equal(isMaskedSecretPlaceholder('✓ CONFIGURED'), true);
  assert.equal(isMaskedSecretPlaceholder('configured'), true);
  assert.equal(isMaskedSecretPlaceholder('••••••••••'), true);
  assert.equal(isMaskedSecretPlaceholder('1234***789 (Saved)'), true);
  assert.equal(isMaskedSecretPlaceholder('1234***789', '1234***789'), true);
  assert.equal(isMaskedSecretPlaceholder(''), false);
  assert.equal(isMaskedSecretPlaceholder('789123456:AAH real_bot_token_example'), false);
  assert.equal(isMaskedSecretPlaceholder('-1001234567890'), false);
});

test('buildSafeTelegramCredentialsPayload never overwrites live secrets with blanks or masked placeholders', () => {
  const blocked = buildSafeTelegramCredentialsPayload({
    token: '✓ CONFIGURED',
    chatId: '••••••',
    status: { botTokenSet: true, chatIdSet: true, maskedToken: '1234***789', chatIdMasked: '-100***890' },
  });
  assert.equal(blocked.canSubmit, false);
  assert.deepEqual(blocked.skippedMaskedFields, ['token', 'chatId']);
  assert.equal('token' in blocked, false);
  assert.equal('chatId' in blocked, false);

  const partial = buildSafeTelegramCredentialsPayload({
    token: '✓ CONFIGURED',
    chatId: '-100999888777',
    status: { botTokenSet: true, chatIdSet: true },
  });
  assert.equal(partial.canSubmit, true);
  assert.equal(partial.token, undefined);
  assert.equal(partial.chatId, '-100999888777');
  assert.deepEqual(partial.skippedMaskedFields, ['token']);

  const empty = buildSafeTelegramCredentialsPayload({
    token: '   ',
    chatId: '',
    status: { botTokenSet: true, chatIdSet: true },
  });
  assert.equal(empty.canSubmit, false);
  assert.match(empty.reason || '', /preserved/i);
});

test('buildRapidFixQueueItems groups issues per anime ID, prioritizes critical/platform items, and respects active filter', () => {
  const catalogById = new Map<string, Record<string, any>>([
    ['10', { id: 10, title: 'Naruto', platform: '', cover_image: 'https://cdn.example/n.jpg' }],
    ['20', { id: 20, title: 'Bleach', platform: 'Crunchyroll', cover_image: 'https://cdn.example/b.jpg' }],
    ['30', { id: 30, title: 'One Piece', synopsis: '', cover_image: 'https://i.ibb.co/op.jpg' }],
  ]);

  const issues = [
    {
      animeId: 20,
      category: 'non_imgbb_images',
      label: 'Non-ImgBB Image',
      detail: 'Poster is hosted outside ImgBB.',
      severity: 'warning' as const,
    },
    {
      animeId: 10,
      category: 'non_imgbb_images',
      label: 'Non-ImgBB Image',
      detail: 'Banner is hosted outside ImgBB.',
      severity: 'warning' as const,
    },
    {
      animeId: 10,
      category: 'missing_platform_links',
      label: 'Missing Platform Link',
      detail: 'No official OTT platform link set.',
      severity: 'critical' as const,
    },
    {
      animeId: 30,
      category: 'missing_synopsis',
      label: 'Missing Synopsis',
      detail: 'Synopsis is blank.',
      severity: 'warning' as const,
    },
  ];

  const allQueue = buildRapidFixQueueItems(issues, catalogById, 'all');
  assert.equal(allQueue.length, 2);
  assert.equal(allQueue[0].animeId, 10);
  assert.equal(allQueue[0].needsPlatformLink, true);
  assert.equal(allQueue[0].needsBannerImage, true);
  assert.deepEqual(allQueue[0].categories.sort(), ['missing_platform_links', 'non_imgbb_images']);
  assert.equal(allQueue[1].animeId, 20);
  assert.equal(allQueue[1].needsCoverImage, true);

  const imageOnly = buildRapidFixQueueItems(issues, catalogById, 'non_imgbb_images');
  assert.equal(imageOnly.length, 2);

  const synopsisOnly = buildRapidFixQueueItems(issues, catalogById, 'missing_synopsis');
  assert.equal(synopsisOnly.length, 1);
  assert.equal(synopsisOnly[0].animeId, 30);
});

test('buildCsvImportPreviewSummary computes counts and caps sample valid titles at 5', () => {
  const summary = buildCsvImportPreviewSummary({
    totalRows: 8,
    validCount: 6,
    duplicateCount: 1,
    invalidCount: 1,
    rows: [
      { title: 'Title 1', status: 'valid' },
      { title: 'Dup Title', status: 'duplicate' },
      { title: 'Title 2', status: 'valid' },
      { title: 'Title 3', status: 'valid' },
      { title: 'Bad Title', status: 'invalid' },
      { title: 'Title 4', status: 'valid' },
      { title: 'Title 5', status: 'valid' },
      { title: 'Title 6', status: 'valid' },
    ],
  });

  assert.equal(summary.totalRows, 8);
  assert.equal(summary.validCount, 6);
  assert.equal(summary.duplicateCount, 1);
  assert.equal(summary.invalidCount, 1);
  assert.deepEqual(summary.sampleValidTitles, ['Title 1', 'Title 2', 'Title 3', 'Title 4', 'Title 5']);
});

test('getUnifiedAdminTabLabel enforces canonical admin tab names', () => {
  assert.equal(getUnifiedAdminTabLabel('overview'), 'Overview');
  assert.equal(getUnifiedAdminTabLabel('catalog'), 'Anime Catalog');
  assert.equal(getUnifiedAdminTabLabel('franchises'), 'Franchise Builder');
  assert.equal(getUnifiedAdminTabLabel('data_health'), 'Data Health');
  assert.equal(getUnifiedAdminTabLabel('imdb_checker'), 'IMDb & Diagnostics');
  assert.equal(getUnifiedAdminTabLabel('analytics'), 'Edge Analytics');
  assert.equal(getUnifiedAdminTabLabel('settings'), 'Telegram & Settings');
});

test('Admin panel safety confirmations, mobile declutter, and Rapid-Fix Queue contracts hold', () => {
  const community = readSource('src/components/admin/AdminCommunityCatalogTab.tsx');
  assert.match(community, /ConfirmDialog/);
  assert.match(community, /MoreVertical/);
  assert.match(community, /community-catalog-more-/);
  assert.match(community, /community-catalog-delete-/);

  const starter = readSource('src/components/admin/AdminStarterCollectionsTab.tsx');
  assert.match(starter, /ConfirmDialog/);
  assert.match(starter, /starter-collections-reset-btn/);

  const hud = readSource('src/components/admin/AdminTerminalHud.tsx');
  assert.match(hud, /ConfirmDialog/);
  assert.match(hud, /diagnostics-run-cleanup-btn/);

  const backup = readSource('src/components/admin/AdminBackupCenterTab.tsx');
  assert.match(backup, /ConfirmDialog/);
  assert.match(backup, /backup-sql-accordion-toggle/);
  assert.match(backup, /backup-toggle-paste-csv-btn/);
  assert.match(backup, /csv-import-confirm-summary/);

  const settings = readSource('src/components/admin/AdminSettingsTab.tsx');
  assert.match(settings, /buildSafeTelegramCredentialsPayload/);
  assert.match(settings, /telegram-secret-guard-notice/);

  const imdb = readSource('src/components/admin/AdminImdbCheckerTab.tsx');
  assert.doesNotMatch(imdb, />_ SYS_TERM STREAM/);

  const catalog = readSource('src/components/admin/AdminCatalogTab.tsx');
  assert.match(catalog, /hidden md:block relative/);

  const dataHealth = readSource('src/components/admin/AdminDataHealthTab.tsx');
  assert.match(dataHealth, /data-health-start-rapid-fix-btn/);
  assert.match(dataHealth, /AdminRapidFixDrawer/);

  const drawer = readSource('src/components/admin/AdminRapidFixDrawer.tsx');
  assert.match(drawer, /role="dialog"/);
  assert.match(drawer, /aria-modal="true"/);
  assert.match(drawer, /uploadToImgBB/);
  assert.match(drawer, /Save & Next/);
});
