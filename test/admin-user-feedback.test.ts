import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].ts';
import {
  normalizeFeedbackTicket,
  parseFeedbackSmartTags,
  normalizeFeedbackStatus,
  isLegacyReportFeedbackText,
  parseLegacyFeedbackReportRow,
} from '../src/utils/feedbackTicketUtils.ts';

function createAdminKeyPairAndSigner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  function signAdminJwt(sub = 'user_admin_123') {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', cat: 'cl_B7d4PD111AAA' })
    ).toString('base64url');
    const nowSec = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({
        sub,
        sid: `sess_${sub}`,
        azp: 'https://anidub.in',
        email: 'prasanth@anidub.in',
        public_metadata: { role: 'admin', isAdmin: true },
        exp: nowSec + 300,
        iat: nowSec - 10,
        nbf: nowSec - 10,
      })
    ).toString('base64url');
    const unsigned = `${header}.${payload}`;
    const signature = crypto
      .sign('RSA-SHA256', Buffer.from(unsigned), privateKey)
      .toString('base64url');
    return `${unsigned}.${signature}`;
  }

  return { publicPem: publicKey, signAdminJwt };
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  return {
    prepare(sql: string) {
      let bound: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          bound = args;
          return this;
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...(bound as any[]));
          return (row as T) ?? null;
        },
        async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
          const stmt = sqlite.prepare(sql);
          const rows = stmt.all(...(bound as any[]));
          return { results: (rows as T[]) ?? [] };
        },
        async run(): Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }> {
          const stmt = sqlite.prepare(sql);
          const res = stmt.run(...(bound as any[]));
          return {
            success: true,
            meta: {
              changes: Number(res.changes ?? 0),
              last_row_id: Number(res.lastInsertRowid ?? 0),
            },
          };
        },
      };
    },
  };
}

function createInitializedSqliteDb(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    try {
      sqlite.exec(sqlText);
    } catch {
      const statements = sqlText
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      for (const stmt of statements) {
        try {
          sqlite.exec(stmt);
        } catch {
          // ignore duplicate column in idempotent migration replay
        }
      }
    }
  }
  return sqlite;
}

test('normalizeFeedbackTicket reads exact D1 columns (id, name_or_insta, email, feedback_text, created_at, status)', () => {
  const rawD1Row = {
    id: 42,
    name_or_insta: '@animefan_tamil',
    email: 'fan@example.com',
    feedback_text: 'Gg [Category: Report a bug | Page: /feedback]',
    created_at: '2026-12-07 08:30:00',
    status: 'open',
  };

  const ticket = normalizeFeedbackTicket(rawD1Row);
  assert.equal(ticket.id, 42);
  assert.equal(ticket.name_or_insta, '@animefan_tamil');
  assert.equal(ticket.senderDisplayName, '@animefan_tamil');
  assert.equal(ticket.name, '@animefan_tamil');
  assert.equal(ticket.email, 'fan@example.com');
  assert.equal(ticket.feedback_text, 'Gg [Category: Report a bug | Page: /feedback]');
  assert.equal(ticket.message, 'Gg [Category: Report a bug | Page: /feedback]');
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.created_at, '2026-12-07 08:30:00');
  assert.ok(ticket.formattedCreatedAt.length > 0);
  assert.equal(ticket.smartTags.length, 2);
  assert.deepEqual(ticket.smartTags[0], {
    type: 'category',
    label: 'Category',
    value: 'Report a bug',
    raw: '[Category: Report a bug | Page: /feedback]',
  });
  assert.deepEqual(ticket.smartTags[1], {
    type: 'page',
    label: 'Page',
    value: '/feedback',
    raw: '[Category: Report a bug | Page: /feedback]',
  });
});

test('parseFeedbackSmartTags parses [REPORT: ...] and falls back to Anonymous User when name_or_insta is empty', () => {
  const rawReportRow = {
    id: 43,
    name_or_insta: '',
    email: '',
    feedback_text: '[REPORT: OTT Link] Hh - Bb',
    created_at: '2026-12-07 09:15:00',
    status: 'in_progress',
  };

  const ticket = normalizeFeedbackTicket(rawReportRow);
  assert.equal(ticket.senderDisplayName, 'Anonymous User');
  assert.equal(ticket.feedback_text, '[REPORT: OTT Link] Hh - Bb');
  assert.equal(ticket.status, 'in_progress');
  assert.equal(ticket.smartTags.length, 1);
  assert.equal(ticket.smartTags[0].type, 'report');
  assert.equal(ticket.smartTags[0].label, 'REPORT');
  assert.equal(ticket.smartTags[0].value, 'OTT Link');

  const parsed = parseFeedbackSmartTags('[REPORT: OTT Link] Hh - Bb');
  assert.equal(parsed.fullText, '[REPORT: OTT Link] Hh - Bb');
  assert.equal(parsed.cleanBody, 'Hh - Bb');
  assert.equal(normalizeFeedbackStatus('IN PROGRESS'), 'in_progress');
  assert.equal(normalizeFeedbackStatus('RESOLVED'), 'resolved');
});

test('parseFeedbackSmartTags strips [Category: ... | Page: ...] and [META ...] cleanly with safe fallback', () => {
  const withPrefix = parseFeedbackSmartTags('[Category: Report a bug | Page: /feedback]\nHi');
  assert.equal(withPrefix.cleanBody, 'Hi');
  assert.equal(withPrefix.tags.length, 2);
  assert.equal(withPrefix.tags[0].value, 'Report a bug');
  assert.equal(withPrefix.tags[1].value, '/feedback');

  const withMeta = parseFeedbackSmartTags(
    '[META Field: Wrong or missing dub language | Season: Season 2 | Language: Tamil]\nTamil dub is missing on Crunchyroll'
  );
  assert.equal(withMeta.cleanBody, 'Tamil dub is missing on Crunchyroll');
  assert.equal(withMeta.tags.length, 3);

  const onlyTag = parseFeedbackSmartTags('[Category: General]');
  assert.equal(onlyTag.cleanBody, '[Category: General]');

  assert.equal(isLegacyReportFeedbackText('[REPORT: OTT Link] Hh - Bb'), true);
  assert.equal(isLegacyReportFeedbackText('  [report: Dub Audio] Naruto — Missing Hindi'), true);
  assert.equal(isLegacyReportFeedbackText('[Category: Report a bug | Page: /feedback]\nHi'), false);

  const parsedLegacy = parseLegacyFeedbackReportRow({
    id: 7,
    name_or_insta: 'Prasanth',
    email: 'prasanth@example.com',
    feedback_text: '[REPORT: OTT Link] Solo Leveling — Link returns 404',
    created_at: '2026-12-07 10:00:00',
    status: 'in_progress',
  });
  assert.equal(parsedLegacy.id, 'fb-7');
  assert.equal(parsedLegacy.display_id, 7);
  assert.equal(parsedLegacy.source_table, 'feedback');
  assert.equal(parsedLegacy.anime_title, 'Solo Leveling');
  assert.equal(parsedLegacy.issue_type, 'OTT Link');
  assert.equal(parsedLegacy.description, 'Link returns 404');
  assert.equal(parsedLegacy.reporter_name, 'Prasanth');
  assert.equal(parsedLegacy.reporter_email, 'prasanth@example.com');
  assert.equal(parsedLegacy.status, 'in_progress');
});

test('GET /api/feedback excludes legacy [REPORT:] rows while GET/PATCH/DELETE /api/admin/reports handles both native and legacy reports cleanly', async () => {
  const sqlite = createInitializedSqliteDb();
  const db = createSqliteD1Adapter(sqlite);
  const { publicPem, signAdminJwt } = createAdminKeyPairAndSigner();
  const adminToken = signAdminJwt('admin_user_1');

  const env = {
    DB: db,
    CLERK_JWT_KEY: publicPem,
    ADMIN_USER_ID: 'admin_user_1',
    ADMIN_EMAIL: 'prasanth@anidub.in',
  };

  // Seed 2 general feedback rows + 1 legacy [REPORT:] row into feedback table, and 1 native report into reports table
  sqlite
    .prepare(
      'INSERT INTO feedback (name_or_insta, email, feedback_text, status) VALUES (?, ?, ?, ?)'
    )
    .run(
      'Karthik (@karthik_anime)',
      'karthik@example.com',
      '[Category: Report a bug | Page: /feedback]\nHi',
      'open'
    );

  sqlite
    .prepare(
      'INSERT INTO feedback (name_or_insta, email, feedback_text, status) VALUES (?, ?, ?, ?)'
    )
    .run('Ravi', 'ravi@example.com', '[REPORT: OTT Link] Hh - Bb', 'in_progress');

  sqlite
    .prepare(
      'INSERT INTO feedback (name_or_insta, email, feedback_text, status) VALUES (?, ?, ?, ?)'
    )
    .run('Meera', 'meera@example.com', 'Love the Tamil dub filter!', 'open');

  sqlite
    .prepare(
      'INSERT INTO reports (anime_id, anime_title, issue_type, description, status) VALUES (?, ?, ?, ?, ?)'
    )
    .run(
      10,
      'Demon Slayer',
      'Wrong or missing dub language',
      '[META Field: Wrong or missing dub language | Season: Season 3 | Language: Tamil]\nTamil dub added on Crunchyroll',
      'open'
    );

  // 1. GET /api/feedback returns ONLY general feedback (excludes legacy [REPORT:] row #2!)
  const getReq = new Request('https://anidub.in/api/feedback', {
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const getRes = await onRequest({ request: getReq, env } as any);
  assert.equal(getRes.status, 200);
  const data = (await getRes.json()) as { feedback: Array<Record<string, any>> };
  assert.ok(Array.isArray(data.feedback));
  assert.equal(data.feedback.length, 2);
  assert.equal(data.feedback[0].id, 3);
  assert.equal(data.feedback[0].name_or_insta, 'Meera');
  assert.equal(data.feedback[1].id, 1);
  assert.equal(data.feedback[1].name_or_insta, 'Karthik (@karthik_anime)');
  assert.equal(data.feedback[1].email, 'karthik@example.com');
  assert.equal(data.feedback[1].feedback_text, '[Category: Report a bug | Page: /feedback]\nHi');

  // 2. GET /api/admin/reports returns BOTH the native report AND the legacy [REPORT:] row from feedback
  const reportsRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports', {
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  } as any);
  assert.equal(reportsRes.status, 200);
  const reportsData = (await reportsRes.json()) as { reports: Array<Record<string, any>> };
  assert.equal(reportsData.reports.length, 2);

  const nativeReport = reportsData.reports.find((r) => r.source_table === 'reports');
  const legacyReport = reportsData.reports.find((r) => r.source_table === 'feedback');
  assert.ok(nativeReport, 'Native reports table row should be returned');
  assert.equal(nativeReport.anime_title, 'Demon Slayer');
  assert.ok(legacyReport, 'Legacy [REPORT:] feedback row should be routed to Reports');
  assert.equal(legacyReport.id, 'fb-2');
  assert.equal(legacyReport.display_id, 2);
  assert.equal(legacyReport.anime_title, 'Hh');
  assert.equal(legacyReport.issue_type, 'OTT Link');
  assert.equal(legacyReport.description, 'Bb');
  assert.equal(legacyReport.reporter_name, 'Ravi');
  assert.equal(legacyReport.reporter_email, 'ravi@example.com');
  assert.equal(legacyReport.status, 'in_progress');

  // 3. PATCH /api/admin/reports/fb-2 -> resolved updates legacy feedback row cleanly
  const patchLegacyRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports/fb-2', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'resolved' }),
    }),
    env,
  } as any);
  assert.equal(patchLegacyRes.status, 200);
  const patchLegacyJson = (await patchLegacyRes.json()) as { success: boolean; status: string };
  assert.equal(patchLegacyJson.success, true);
  assert.equal(patchLegacyJson.status, 'resolved');

  // 4. DELETE /api/admin/reports/fb-2 deletes legacy report row cleanly, and DELETE /api/admin/reports/:id deletes native report
  const unauthDelRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports/fb-2', { method: 'DELETE' }),
    env,
  } as any);
  assert.equal(unauthDelRes.status, 401);

  const delLegacyRes = await onRequest({
    request: new Request('https://anidub.in/api/admin/reports/fb-2', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  } as any);
  assert.equal(delLegacyRes.status, 200);

  const delNativeRes = await onRequest({
    request: new Request(`https://anidub.in/api/admin/reports/${nativeReport.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  } as any);
  assert.equal(delNativeRes.status, 200);

  // 5. PATCH & DELETE on regular feedback tickets still work cleanly
  const patchFbRes = await onRequest({
    request: new Request('https://anidub.in/api/feedback/1', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'resolved' }),
    }),
    env,
  } as any);
  assert.equal(patchFbRes.status, 200);

  const delFbRes = await onRequest({
    request: new Request('https://anidub.in/api/feedback/3', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env,
  } as any);
  assert.equal(delFbRes.status, 200);

  const remainingFeedback = sqlite.prepare('SELECT id, status FROM feedback').all() as Array<{
    id: number;
    status: string;
  }>;
  assert.equal(remainingFeedback.length, 1);
  assert.equal(remainingFeedback[0].id, 1);
  assert.equal(remainingFeedback[0].status, 'resolved');

  const remainingReports = sqlite.prepare('SELECT id FROM reports').all();
  assert.equal(remainingReports.length, 0);
});
