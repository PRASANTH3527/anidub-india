import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { PAGE_CONTENT_SECURITY_POLICY } from '../src/server/routes/shared';
import {
  CHAT_DIRECTORY_ROOMS,
  OFFICIAL_BROADCAST_AUTHOR,
  isOfficialBroadcastRoom,
  resolveRoomPreviewAndTime,
} from '../src/components/community/chat/chatTypes';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('P0-1: CSP uses external /theme-init.js with no stale inline-script SHA-256 hash', () => {
  const indexHtml = read('index.html');
  assert.ok(
    indexHtml.includes('<script src="/theme-init.js"></script>'),
    'index.html must load /theme-init.js from same-origin'
  );
  assert.equal(
    indexHtml.includes('anidub_theme_state_v1'),
    false,
    'index.html must not contain the inline theme bootstrap script'
  );
  assert.equal(
    /<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/i.test(indexHtml),
    false,
    'index.html must not contain executable inline <script> tags that trigger CSP violations'
  );

  const themeInitJs = read('public/theme-init.js');
  assert.doesNotThrow(() => new Function(themeInitJs), 'public/theme-init.js must be valid JS');
  assert.ok(themeInitJs.includes('anidub_theme_state_v1'));
  assert.ok(themeInitJs.includes('data-theme'));
  assert.ok(themeInitJs.includes('meta[name="theme-color"]'));

  const headersFile = read('public/_headers');
  assert.equal(
    headersFile.includes('sha256-yyFgEW1EhM'),
    false,
    'public/_headers must not contain stale SHA-256 inline script hash'
  );
  assert.ok(headersFile.includes("script-src 'self'"));

  assert.equal(
    PAGE_CONTENT_SECURITY_POLICY.includes('sha256-yyFgEW1EhM'),
    false,
    'PAGE_CONTENT_SECURITY_POLICY must not contain stale SHA-256 inline script hash'
  );
  assert.ok(PAGE_CONTENT_SECURITY_POLICY.includes("script-src 'self'"));
});

test('P0-2: Official broadcast rooms suppress personal @handles and prevent card horizontal overflow', () => {
  const announcements = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'Announcements')!;
  const dubRadar = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'DubRadar')!;
  const tamilRoom = CHAT_DIRECTORY_ROOMS.find((r) => r.id === 'Tamil')!;

  assert.equal(isOfficialBroadcastRoom(announcements), true);
  assert.equal(isOfficialBroadcastRoom(dubRadar), true);
  assert.equal(isOfficialBroadcastRoom('announcements'), true);
  assert.equal(isOfficialBroadcastRoom('dub-radar'), true);
  assert.equal(isOfficialBroadcastRoom(tamilRoom), false);
  assert.equal(isOfficialBroadcastRoom('Global'), false);

  const nowMs = Date.parse('2026-12-07T10:00:00Z');
  const announcementPreview = resolveRoomPreviewAndTime(
    announcements,
    {
      id: '101',
      user: 'ownerhandle',
      text: 'New Tamil dub catalog update is live!',
      timestamp: '9:55 AM',
      createdAtIso: '2026-12-07T09:55:00Z',
    },
    nowMs
  );
  assert.equal(announcementPreview.preview, 'New Tamil dub catalog update is live!');
  assert.equal(announcementPreview.preview.includes('@ownerhandle'), false);

  const dubRadarPreview = resolveRoomPreviewAndTime(
    dubRadar,
    {
      id: '102',
      user: 'ownerhandle',
      text: 'Solo Leveling S2 Episode 4 Hindi & Tamil dropped',
      timestamp: '9:58 AM',
      createdAtIso: '2026-12-07T09:58:00Z',
    },
    nowMs
  );
  assert.equal(dubRadarPreview.preview, 'Solo Leveling S2 Episode 4 Hindi & Tamil dropped');
  assert.equal(dubRadarPreview.preview.includes('@ownerhandle'), false);

  // Regular regional rooms still attribute normal community senders
  const tamilPreview = resolveRoomPreviewAndTime(
    tamilRoom,
    {
      id: '103',
      user: 'arjun',
      text: 'Great voice cast this week!',
      timestamp: '9:59 AM',
      createdAtIso: '2026-12-07T09:59:00Z',
    },
    nowMs
  );
  assert.equal(tamilPreview.preview, '@arjun: Great voice cast this week!');

  const roomDirSrc = read('src/components/community/chat/RoomDirectory.tsx');
  assert.ok(roomDirSrc.includes('flex-wrap items-center justify-between'), 'official card header must wrap cleanly');
  assert.ok(roomDirSrc.includes('break-words'), 'official card badge/title must allow wrapping');
  assert.ok(roomDirSrc.includes('w-full min-w-0 text-[11.5px]'), 'official card preview must constrain width');
  assert.ok(roomDirSrc.includes('isOfficialBroadcastRoom(msg.room)'));
  assert.equal(OFFICIAL_BROADCAST_AUTHOR, 'AniDub India');

  const liveChatSrc = read('src/components/LiveChat.tsx');
  assert.ok(liveChatSrc.includes('OFFICIAL_BROADCAST_AUTHOR'));
  assert.ok(liveChatSrc.includes('isOfficialBroadcastRoom(messageRoomId)'));

  const msgListSrc = read('src/components/community/chat/MessageList.tsx');
  assert.ok(msgListSrc.includes('isOfficialBroadcast='));

  const msgBubbleSrc = read('src/components/community/chat/MessageBubble.tsx');
  assert.ok(msgBubbleSrc.includes('isOfficialBroadcast'));
});

test('P0-3: Service Worker precaches /theme-init.js + clean shell and serves SPA shell offline on all routes', async () => {
  const swSource = read('public/sw.js');
  const origin = 'https://anidub.in';
  const cacheStore = new Map<string, Map<string, Response>>();
  const listeners = new Map<string, Array<(event: any) => void>>();

  const makeCache = (name: string) => {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const map = cacheStore.get(name)!;
    return {
      async put(reqOrUrl: string | Request, res: Response) {
        const key = typeof reqOrUrl === 'string' ? reqOrUrl : new URL(reqOrUrl.url).pathname + new URL(reqOrUrl.url).search;
        map.set(key, res.clone());
      },
      async match(reqOrUrl: string | Request, opts?: { ignoreSearch?: boolean }) {
        const raw = typeof reqOrUrl === 'string' ? reqOrUrl : new URL(reqOrUrl.url).pathname + new URL(reqOrUrl.url).search;
        if (map.has(raw)) return map.get(raw)!.clone();
        if (opts?.ignoreSearch) {
          const base = raw.split('?')[0];
          for (const [k, v] of map.entries()) {
            if (k.split('?')[0] === base) return v.clone();
          }
        }
        return undefined;
      },
    };
  };

  let goOffline = false;
  const shellHtml = '<!doctype html><html><head><script src="/theme-init.js"></script></head><body><div id="root"></div></body></html>';

  const mockFetch = async (input: string | Request) => {
    const urlStr = typeof input === 'string' ? input : input.url;
    if (goOffline) {
      throw new TypeError('Failed to fetch');
    }
    if (urlStr === '/index.html' || urlStr === '/') {
      const res = new Response(shellHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
      Object.defineProperty(res, 'redirected', { value: urlStr === '/index.html' });
      Object.defineProperty(res, 'type', { value: 'basic' });
      return res;
    }
    if (urlStr === '/theme-init.js') {
      return new Response('console.log("theme");', {
        status: 200,
        headers: { 'Content-Type': 'application/javascript' },
      });
    }
    if (urlStr === '/favicon.ico') {
      throw new Error('simulated optional asset failure');
    }
    return new Response('ok', { status: 200 });
  };

  const sandbox: any = {
    URL,
    Headers,
    Response,
    Request,
    fetch: mockFetch,
    caches: {
      async open(name: string) {
        return makeCache(name);
      },
      async keys() {
        return Array.from(cacheStore.keys());
      },
      async delete(name: string) {
        return cacheStore.delete(name);
      },
      async match(reqOrUrl: string | Request, opts?: { ignoreSearch?: boolean }) {
        for (const name of cacheStore.keys()) {
          const hit = await makeCache(name).match(reqOrUrl, opts);
          if (hit) return hit;
        }
        return undefined;
      },
    },
    self: {
      location: { origin },
      addEventListener(type: string, fn: (event: any) => void) {
        const arr = listeners.get(type) || [];
        arr.push(fn);
        listeners.set(type, arr);
      },
      skipWaiting() {},
      clients: { claim() {} },
    },
  };

  vm.runInNewContext(swSource, sandbox, { filename: 'public/sw.js' });

  // Seed an older cache version to verify activate cleans it up
  cacheStore.set('anidub-static-v5', new Map([['/old', new Response('old')]]));

  // Trigger install
  let installPromise: Promise<unknown> | undefined;
  listeners.get('install')![0]({
    waitUntil(p: Promise<unknown>) {
      installPromise = p;
    },
  });
  await installPromise;

  const v7Cache = cacheStore.get('anidub-static-v7');
  assert.ok(v7Cache, 'SW must create anidub-static-v7 cache');
  assert.ok(v7Cache!.has('/theme-init.js'), 'SW must precache /theme-init.js');
  assert.ok(v7Cache!.has('/index.html'), 'SW must precache /index.html despite optional asset failure');
  assert.ok(v7Cache!.has('/'), 'SW must precache / alias');
  const cachedIndex = v7Cache!.get('/index.html')!;
  assert.equal(cachedIndex.redirected, false, 'cached shell must not carry redirected=true');

  // Trigger activate
  let activatePromise: Promise<unknown> | undefined;
  listeners.get('activate')![0]({
    waitUntil(p: Promise<unknown>) {
      activatePromise = p;
    },
  });
  await activatePromise;
  assert.equal(cacheStore.has('anidub-static-v5'), false, 'SW activate must purge old cache versions');
  assert.equal(cacheStore.has('anidub-static-v6'), false, 'SW activate must purge v6 cache version');
  assert.equal(cacheStore.has('anidub-static-v7'), true, 'SW activate must retain active cache');

  // Verify /api/* requests are bypassed
  let apiIntercepted = false;
  listeners.get('fetch')![0]({
    request: new Request(`${origin}/api/anime`),
    respondWith() {
      apiIntercepted = true;
    },
  });
  assert.equal(apiIntercepted, false, 'SW must bypass /api/* requests');

  // Go offline and verify SPA navigation routes receive cached app shell
  goOffline = true;
  for (const route of ['/watchlist', '/schedule', '/chat', '/profile']) {
    let responsePromise: Promise<Response> | undefined;
    const req = new Request(`${origin}${route}`);
    Object.defineProperty(req, 'mode', { value: 'navigate' });
    listeners.get('fetch')![0]({
      request: req,
      respondWith(p: Promise<Response>) {
        responsePromise = p;
      },
    });
    assert.ok(responsePromise, `SW must handle offline navigate for ${route}`);
    const res = await responsePromise!;
    assert.equal(res.status, 200);
    assert.equal(res.redirected, false);
    const html = await res.text();
    assert.ok(html.includes('<div id="root"></div>'), `offline ${route} must serve SPA shell`);
    assert.ok(html.includes('/theme-init.js'), `offline ${route} must include theme-init.js`);
  }
});
