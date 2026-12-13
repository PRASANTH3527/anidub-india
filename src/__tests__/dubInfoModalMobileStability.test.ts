import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createEmptyStreamingPartnerRow,
  appendStreamingPartnerRow,
  toggleStreamingPartnerLanguage,
  stripPartnerRowIdForSave,
} from '../utils/dubInfoModalPartners';
import { buildStreamingPartnersPayload } from '../utils/dataNormalization';

test('DubInfoModal language toggles use accessible button role="checkbox" controls with no sr-only checkbox inputs and toggle duplicate platforms independently', () => {
  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/DubInfoModal.tsx'),
    'utf-8'
  );

  // 1. No hidden sr-only checkbox inputs anywhere in DubInfoModal (prevents Android Chrome focus-scroll bug)
  assert.equal(
    modalSrc.includes('sr-only'),
    false,
    'DubInfoModal must not contain sr-only hidden inputs that trigger mobile Chrome focus scrollIntoView'
  );
  assert.equal(
    /type=["']checkbox["']/.test(modalSrc),
    false,
    'DubInfoModal must not use native <input type="checkbox"> for language pill toggles'
  );

  // 2. Per-platform language toggles and Mixed Entries language toggles both use <button type="button" role="checkbox" aria-checked={...}>
  const perPlatformBlockMatch = modalSrc.match(
    /PLATFORM_LANGS\.map\(\(lang\)\s*=>\s*\{[\s\S]*?\}\)\}/
  );
  assert.ok(perPlatformBlockMatch, 'Expected PLATFORM_LANGS toggle block in DubInfoModal.tsx');
  const perPlatformBlock = perPlatformBlockMatch[0];
  assert.ok(perPlatformBlock.includes('<button'), 'Per-platform language toggle must render a <button>');
  assert.ok(perPlatformBlock.includes('type="button"'), 'Per-platform language button must have type="button"');
  assert.ok(perPlatformBlock.includes('role="checkbox"'), 'Per-platform language button must have role="checkbox"');
  assert.ok(perPlatformBlock.includes('aria-checked={isChecked}'), 'Per-platform language button must expose aria-checked');
  assert.ok(
    perPlatformBlock.includes('key={`${partner.rowId}_lang_${lang}`}'),
    'Per-platform language buttons must key off stable partner.rowId'
  );

  const mixedEntriesLangBlockMatch = modalSrc.match(
    /ALL_LANGS\.map\(sl\s*=>\s*\{[\s\S]*?\}\)\}/
  );
  assert.ok(mixedEntriesLangBlockMatch, 'Expected Mixed Entries ALL_LANGS toggle block in DubInfoModal.tsx');
  const mixedEntriesLangBlock = mixedEntriesLangBlockMatch[0];
  assert.ok(mixedEntriesLangBlock.includes('type="button"'));
  assert.ok(mixedEntriesLangBlock.includes('role="checkbox"'));
  assert.ok(mixedEntriesLangBlock.includes('aria-checked={isSel}'));

  // 3. Platform cards must use stable partner.rowId keys (never bare array index keys)
  assert.ok(
    modalSrc.includes('<div key={partner.rowId}'),
    'Platform cards must use stable partner.rowId keys'
  );
  assert.equal(
    modalSrc.includes('key={`stream_partner_${idx}`}'),
    false,
    'Platform cards must not use unstable index-only keys'
  );

  // 4. Independent language toggling across two added entries sharing the exact same platform name
  const firstRow = {
    ...createEmptyStreamingPartnerRow('YouTube (Muse India)'),
    url: 'https://www.youtube.com/playlist?list=hindi-complete',
    languages: ['Hindi'],
    status: 'Completed' as const,
    note: 'Complete 148 eps in Hindi',
  };
  let rows = appendStreamingPartnerRow([firstRow], ['Hindi']);
  assert.equal(rows.length, 2, 'Adding a platform must keep both rows without merging');
  assert.notEqual(rows[0].rowId, rows[1].rowId, 'Added platform must receive a distinct stable rowId');

  // Set row 2 to the SAME platform name as row 1 (e.g., YouTube (Muse India))
  rows = rows.map((row, i) =>
    i === 1 ? { ...row, name: 'YouTube (Muse India)', status: 'Airing' as const } : row
  );
  const originalRow0Id = rows[0].rowId;
  const originalRow1Id = rows[1].rowId;

  // Toggle Tamil and Telugu on Entry 2 ONLY
  rows = toggleStreamingPartnerLanguage(rows, 1, 'Tamil');
  rows = toggleStreamingPartnerLanguage(rows, 1, 'Telugu');

  assert.equal(rows.length, 2, 'Toggling languages must never merge duplicate platform rows');
  assert.equal(rows[0].rowId, originalRow0Id, 'Row 0 rowId must stay stable');
  assert.equal(rows[1].rowId, originalRow1Id, 'Row 1 rowId must stay stable');
  assert.deepEqual(rows[0].languages, ['Hindi'], 'Entry 1 languages must remain untouched');
  assert.deepEqual(rows[1].languages, ['Tamil', 'Telugu'], 'Entry 2 must independently hold Tamil & Telugu');

  // Toggle Tamil off on Entry 2
  rows = toggleStreamingPartnerLanguage(rows, 1, 'Tamil');
  assert.deepEqual(rows[0].languages, ['Hindi']);
  assert.deepEqual(rows[1].languages, ['Telugu']);

  // Strip rowId before saving and verify buildStreamingPartnersPayload preserves both entries cleanly without leaking rowId
  const stripped = rows.map(stripPartnerRowIdForSave);
  for (const item of stripped) {
    assert.equal('rowId' in item, false, 'Client-only rowId must be stripped before persistence');
  }
  const { serializedPartners } = buildStreamingPartnersPayload(stripped, ['Hindi', 'Telugu']);
  assert.equal(serializedPartners.length, 2);
  assert.deepEqual(serializedPartners[0].languages, ['Hindi']);
  assert.deepEqual(serializedPartners[1].languages, ['Telugu']);
  assert.equal('rowId' in serializedPartners[0], false);
  assert.equal('rowId' in serializedPartners[1], false);
});

test('DubInfoModal uses overflow-clip with strict 3-part flex layout (shrink-0 header/footer and flex-1 min-h-0 scrolling body)', () => {
  const modalSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/DubInfoModal.tsx'),
    'utf-8'
  );

  // 1. Fixed outer overlay uses overflow-hidden (not overflow-y-auto) so it does not compete with inner body scroll
  assert.ok(
    modalSrc.includes('className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 overflow-hidden font-sans"'),
    'Fixed backdrop wrapper must use overflow-hidden instead of overflow-y-auto'
  );

  // 2. Modal dialog container uses overflow-clip + max-h-[90dvh] + flex flex-col (never overflow-hidden)
  assert.ok(
    modalSrc.includes(
      'className="relative w-full max-w-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl shadow-2xl overflow-clip z-10 text-[var(--text-primary)] max-h-[90dvh] sm:max-h-[90vh] flex flex-col font-sans"'
    ),
    'Modal dialog must use overflow-clip, max-h-[90dvh], and flex flex-col'
  );

  // 3. Header is shrink-0
  assert.ok(
    modalSrc.includes(
      'className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex items-center justify-between bg-[var(--bg-elevated)] shrink-0"'
    ),
    'Modal header must have shrink-0'
  );

  // 4. Dedicated scrolling body has flex-1 min-h-0 overflow-y-auto overscroll-contain (and no pb-28 hack)
  assert.ok(
    modalSrc.includes('className="flex-1 min-h-0 overflow-y-auto overscroll-contain"'),
    'Modal scrolling body must use flex-1 min-h-0 overflow-y-auto overscroll-contain'
  );
  assert.equal(
    modalSrc.includes('flex-1 overflow-y-auto pb-28'),
    false,
    'Old pb-28 workaround for absolute footer must be removed'
  );

  // 5. Footer is a normal flex child with shrink-0 (no absolute bottom-0 overlay)
  assert.ok(
    modalSrc.includes(
      'className="shrink-0 p-4 sm:p-5 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)]"'
    ),
    'Modal footer must be a shrink-0 flex child'
  );
  assert.equal(
    modalSrc.includes('absolute bottom-0 left-0 right-0'),
    false,
    'Modal footer must not use absolute bottom-0 positioning'
  );
});
