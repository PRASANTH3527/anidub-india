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

test('GET /api/feedback returns exact D1 feedback columns and aliases ordered by id DESC, and supports PATCH/DELETE', async () => {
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

  // Seed two feedback tickets directly into D1 feedback table using exact D1 columns
  sqlite
    .prepare(
      'INSERT INTO feedback (name_or_insta, email, feedback_text, status) VALUES (?, ?, ?, ?)'
    )
    .run(
      'Karthik (@karthik_anime)',
      'karthik@example.com',
      'Gg [Category: Report a bug | Page: /feedback]',
      'open'
    );

  sqlite
    .prepare(
      'INSERT INTO feedback (name_or_insta, email, feedback_text, status) VALUES (?, ?, ?, ?)'
    )
    .run('Ravi', 'ravi@example.com', '[REPORT: OTT Link] Hh - Bb', 'in_progress');

  // 1. GET /api/feedback
  const getReq = new Request('https://anidub.in/api/feedback', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const getRes = await onRequest({ request: getReq, env } as any);
  assert.equal(getRes.status, 200);
  const data = (await getRes.json()) as { feedback: Array<Record<string, any>> };
  assert.ok(Array.isArray(data.feedback));
  assert.equal(data.feedback.length, 2);

  // Ordered by id DESC -> Ravi (#2) first, Karthik (#1) second
  const first = data.feedback[0];
  const second = data.feedback[1];

  assert.equal(first.id, 2);
  assert.equal(first.name_or_insta, 'Ravi');
  assert.equal(first.name, 'Ravi');
  assert.equal(first.email, 'ravi@example.com');
  assert.equal(first.feedback_text, '[REPORT: OTT Link] Hh - Bb');
  assert.equal(first.message, '[REPORT: OTT Link] Hh - Bb');
  assert.equal(first.status, 'in_progress');
  assert.ok(typeof first.created_at === 'string' && first.created_at.length > 0);

  assert.equal(second.id, 1);
  assert.equal(second.name_or_insta, 'Karthik (@karthik_anime)');
  assert.equal(second.name, 'Karthik (@karthik_anime)');
  assert.equal(second.email, 'karthik@example.com');
  assert.equal(second.feedback_text, 'Gg [Category: Report a bug | Page: /feedback]');
  assert.equal(second.message, 'Gg [Category: Report a bug | Page: /feedback]');
  assert.equal(second.status, 'open');

  // 2. PATCH /api/feedback/1 -> resolved
  const patchReq = new Request('https://anidub.in/api/feedback/1', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ status: 'resolved' }),
  });
  const patchRes = await onRequest({ request: patchReq, env } as any);
  assert.equal(patchRes.status, 200);
  const patchJson = (await patchRes.json()) as { success: boolean; status: string };
  assert.equal(patchJson.success, true);
  assert.equal(patchJson.status, 'resolved');

  // 3. DELETE /api/feedback/2
  const delReq = new Request('https://anidub.in/api/feedback/2', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const delRes = await onRequest({ request: delReq, env } as any);
  assert.equal(delRes.status, 200);
  const delJson = (await delRes.json()) as { success: boolean; id: number };
  assert.equal(delJson.success, true);
  assert.equal(delJson.id, 2);

  // Verify remaining row in D1
  const remaining = sqlite.prepare('SELECT id, status FROM feedback').all() as Array<{
    id: number;
    status: string;
  }>;
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 1);
  assert.equal(remaining[0].status, 'resolved');
});
