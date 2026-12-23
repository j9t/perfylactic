import { describe, test } from 'node:test';
import assert from 'node:assert';
import { maxAgeOf } from '../src/checks/caching.js';
import { classify, isCompressible, isPrecompressed } from '../src/lib/kinds.js';
import { isFirstParty, isVersioned, resolveURL } from '../src/lib/urls.js';

describe('`classify()`', () => {
  test('Goes by content type first', () => {
    assert.deepStrictEqual(classify({ contentType: 'text/css; charset=UTF-8', url: 'https://example.com/a.js' }), { kind: 'css', format: 'css', mimeType: 'text/css', charset: 'utf-8' });
    assert.strictEqual(classify({ contentType: 'image/svg+xml', url: 'https://example.com/logo' }).kind, 'svg');
    assert.deepStrictEqual(classify({ contentType: 'font/woff2' }), { kind: 'font', format: 'woff2', mimeType: 'font/woff2', charset: undefined });
  });

  test('Falls back on the extension for generic content types, then on the hint', () => {
    assert.strictEqual(classify({ contentType: 'application/octet-stream', url: 'https://example.com/a.woff2' }).format, 'woff2');
    assert.strictEqual(classify({ contentType: 'text/plain', url: 'https://example.com/app.mjs' }).kind, 'js');
    assert.strictEqual(classify({ url: 'https://example.com/style', hint: 'css' }).kind, 'css');
  });

  test('Tells compressible from already-compressed formats', () => {
    assert.ok(isCompressible(classify({ contentType: 'font/ttf' })));
    assert.ok(isCompressible(classify({ contentType: 'image/x-icon' })));
    assert.ok(!isCompressible(classify({ contentType: 'image/png' })));
    assert.ok(isPrecompressed(classify({ contentType: 'font/woff2' })));
    assert.ok(isPrecompressed(classify({ contentType: 'image/jpeg' })));
  });
});

describe('`isVersioned()`', () => {
  test('Recognizes content hashes and version parameters', () => {
    for (const name of ['main.3f2a1b9c.js', 'index-DxL4e8_Q.js', 'chunk.abc12345.min.css', '79413-a67c5ef08d1b343a.js', 'style.css?ver=6.4']) {
      assert.ok(isVersioned(`https://example.com/${name}`), name);
    }
  });

  test('Does not mistake dates, sizes, and words for hashes', () => {
    for (const name of ['photo-20241109-sketch.jpg', 'home-blue_480.png', 'card_720.png', 'my-component.js', 'logo.svg']) {
      assert.ok(!isVersioned(`https://example.com/${name}`), name);
    }
  });
});

describe('`isFirstParty()`', () => {
  test('Includes the page’s host and its subdomains, and configured hosts', () => {
    assert.ok(isFirstParty('https://static.example.com/a.css', 'https://www.example.com/'));
    assert.ok(isFirstParty('https://example.com/a.css', 'https://www.example.com/'));
    assert.ok(!isFirstParty('https://cdn.example.net/a.css', 'https://example.com/'));
    assert.ok(isFirstParty('https://d1.cloudfront.net/a.css', 'https://example.com/', ['d1.cloudfront.net']));
    assert.ok(isFirstParty('https://a.b.example.net/a.css', 'https://example.com/', ['.example.net']));
  });
});

describe('`resolveURL()`', () => {
  test('Resolves HTTP(S) URLs without fragments, and rejects others', () => {
    assert.strictEqual(resolveURL('../a.svg#icon', 'https://example.com/css/b.css'), 'https://example.com/a.svg');
    assert.strictEqual(resolveURL('data:image/png;base64,AAA', 'https://example.com/'), null);
    assert.strictEqual(resolveURL('#top', 'https://example.com/'), null);
  });
});

describe('`maxAgeOf()`', () => {
  test('Reads `max-age`, then `Expires` relative to `Date`', () => {
    assert.strictEqual(maxAgeOf({ 'cache-control': 'public, max-age=600' }), 600);
    assert.strictEqual(maxAgeOf({ expires: 'Thu, 01 Jan 2026 01:00:00 GMT', date: 'Thu, 01 Jan 2026 00:00:00 GMT' }), 3600);
    assert.strictEqual(maxAgeOf({ expires: '0' }), 0);
    assert.strictEqual(maxAgeOf({}), null);
  });
});