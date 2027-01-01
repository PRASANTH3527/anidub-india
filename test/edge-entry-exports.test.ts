import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import edgeEntry, { ChatRoom } from '../src/edge-entry';
import { onRequest as robotsOnRequest } from '../functions/robots.txt.ts';
import { onRequest as sitemapOnRequest } from '../functions/sitemap.xml.ts';
import { onRequest as sitemapIndexOnRequest } from '../functions/sitemap-index.xml.ts';
import { onRequest as sitemapTxtOnRequest } from '../functions/sitemap.txt.ts';

test('edge-entry.ts uses explicit .ts extensions for all ../functions/* imports so Wrangler never treats .txt handlers as raw Text modules', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/edge-entry.ts'), 'utf8');
  const importRegex = /from\s+['"](\.\.\/functions\/[^'"]+)['"]/g;
  const specifiers: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(source)) !== null) {
    specifiers.push(match[1]);
  }
  assert.ok(specifiers.length >= 4, `Expected >= 4 ../functions imports, got ${specifiers.length}`);
  for (const spec of specifiers) {
    assert.ok(
      spec.endsWith('.ts'),
      `Import "${spec}" in src/edge-entry.ts must include explicit .ts extension to avoid Wrangler Text/Data module rule collisions`
    );
  }
});

test('all Cloudflare route handlers export runtime onRequest functions and edge-entry exposes fetch + ChatRoom', async () => {
  assert.equal(typeof edgeEntry.fetch, 'function');
  assert.equal(typeof ChatRoom, 'function');
  assert.equal(typeof robotsOnRequest, 'function');
  assert.equal(typeof sitemapOnRequest, 'function');
  assert.equal(typeof sitemapIndexOnRequest, 'function');
  assert.equal(typeof sitemapTxtOnRequest, 'function');

  // Verify GET, HEAD, and 405 Method Not Allowed on /robots.txt via edge-entry
  const getRes = await edgeEntry.fetch(new Request('https://anidub.in/robots.txt', { method: 'GET' }), {
    DB: null,
  });
  assert.equal(getRes.status, 200);
  assert.ok((getRes.headers.get('content-type') || '').includes('text/plain'));
  const body = await getRes.text();
  assert.ok(body.includes('User-agent: *'));
  assert.ok(body.includes('Sitemap: https://anidub.in/sitemap.xml'));

  const headRes = await edgeEntry.fetch(new Request('https://anidub.in/robots.txt', { method: 'HEAD' }), {
    DB: null,
  });
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');

  const postRes = await edgeEntry.fetch(new Request('https://anidub.in/robots.txt', { method: 'POST' }), {
    DB: null,
  });
  assert.equal(postRes.status, 405);

  // Verify /sitemap-index.xml routes cleanly through edge-entry
  const indexRes = await edgeEntry.fetch(
    new Request('https://anidub.in/sitemap-index.xml', { method: 'GET' }),
    { DB: null }
  );
  assert.equal(indexRes.status, 200);
  assert.ok((indexRes.headers.get('content-type') || '').includes('application/xml'));

  // Verify robots.txt, sitemap.xml, sitemap-index.xml, and sitemap.txt direct onRequest 405 for non-GET/HEAD
  for (const [name, fn, url] of [
    ['robots.txt', robotsOnRequest, 'https://anidub.in/robots.txt'],
    ['sitemap.xml', sitemapOnRequest, 'https://anidub.in/sitemap.xml'],
    ['sitemap-index.xml', sitemapIndexOnRequest, 'https://anidub.in/sitemap-index.xml'],
    ['sitemap.txt', sitemapTxtOnRequest, 'https://anidub.in/sitemap.txt'],
  ] as const) {
    const res = await fn({ request: new Request(url, { method: 'DELETE' }), env: {} });
    assert.equal(res.status, 405, `${name} must return 405 for non-GET/HEAD requests`);
  }
});
