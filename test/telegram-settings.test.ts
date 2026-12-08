import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  ensureAppSettingsTable,
  resolveTelegramCredentials,
  maskTelegramToken,
  maskTelegramChatId,
  formatTelegramApiError,
  type D1DatabaseLike,
} from '../src/server/routes/shared.ts';

type TelegramEnv = Parameters<typeof resolveTelegramCredentials>[0];

function createSqliteD1Adapter(sqlite: DatabaseSync): D1DatabaseLike {
  const bindStatement = (query: string, params: unknown[]) => ({
    bind(...nextParams: unknown[]) {
      return bindStatement(query, [...params, ...nextParams]);
    },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(query).get(...(params as any[]));
      return (row ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      const results = sqlite.prepare(query).all(...(params as any[]));
      return { results: results as T[] };
    },
    async run() {
      const info = sqlite.prepare(query).run(...(params as any[]));
      return {
        success: true,
        meta: {
          changes: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
        },
      };
    },
  });

  return {
    prepare(query: string) {
      return bindStatement(query, []);
    },
  };
}

test('resolveTelegramCredentials self-heals missing app_settings table on empty D1 without error', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Adapter(sqlite);

  const beforeTables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'")
    .all();
  assert.equal(beforeTables.length, 0);

  const env: TelegramEnv = { DB: db };
  const creds = await resolveTelegramCredentials(env);

  assert.deepEqual(creds, { token: '', chatId: '', source: 'none' });

  const afterTables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='app_settings'")
    .all();
  assert.equal(afterTables.length, 1);

  sqlite.close();
});

test('ensureAppSettingsTable persists Telegram credentials and prioritizes D1 over env fallback', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Adapter(sqlite);

  await ensureAppSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO app_settings (setting_key, setting_value, updated_by, updated_at)
       VALUES ('telegram_bot_token', ?, ?, datetime('now'))
       ON CONFLICT(setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    )
    .bind('123456789:ABCdefGHIjklMNOpqrSTUvwxYZ', 'admin@anidubindia.in')
    .run();

  await db
    .prepare(
      `INSERT INTO app_settings (setting_key, setting_value, updated_by, updated_at)
       VALUES ('telegram_chat_id', ?, ?, datetime('now'))
       ON CONFLICT(setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_by = excluded.updated_by,
         updated_at = datetime('now')`
    )
    .bind('-1009876543210', 'admin@anidubindia.in')
    .run();

  const env: TelegramEnv = {
    DB: db,
    TELEGRAM_BOT_TOKEN: '999999999:OLDenvTOKENvalue123456789',
    TELEGRAM_CHAT_ID: '111111111',
  };

  const creds = await resolveTelegramCredentials(env);
  assert.equal(creds.token, '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ');
  assert.equal(creds.chatId, '-1009876543210');
  assert.equal(creds.source, 'd1');

  sqlite.close();
});

test('maskTelegramToken and maskTelegramChatId never expose full credentials', () => {
  const rawToken = '123456789:ABCdefGHIjklMNOpqrSTUvwxYZ';
  const maskedToken = maskTelegramToken(rawToken);
  assert.ok(maskedToken.includes('•'));
  assert.equal(maskedToken.includes('ABCdefGHIjklMNOpqrSTU'), false);
  assert.equal(maskedToken.startsWith('1234'), true);
  assert.equal(maskedToken.endsWith('wxYZ'), true);

  const rawChatId = '-1009876543210';
  const maskedChat = maskTelegramChatId(rawChatId);
  assert.ok(maskedChat.includes('•'));
  assert.notEqual(maskedChat, rawChatId);
});

test('formatTelegramApiError produces clear actionable guidance for common Telegram Bot API rejections', () => {
  const unauth = formatTelegramApiError(401, 'Unauthorized');
  assert.match(unauth, /Invalid Telegram Bot Token/i);

  const startNeeded = formatTelegramApiError(
    403,
    "Forbidden: bot can't initiate conversation with a user"
  );
  assert.match(startNeeded, /\/start/i);

  const chatNotFound = formatTelegramApiError(400, 'Bad Request: chat not found');
  assert.match(chatNotFound, /Chat \/ Channel ID not found/i);

  const rights = formatTelegramApiError(400, 'Bad Request: not enough rights to send text messages');
  assert.match(rights, /Admin/i);
});
