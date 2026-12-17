import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import { analyze } from '../src/index.js';
import { parseViewport } from '../src/lib/browser.js';
import { run, startServer } from './helpers.js';

// Browser tests need Chrome (or Playwright’s Chromium); without one, they’re skipped
async function hasBrowser() {
  try {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const reasonSkip = await hasBrowser() ? false : 'No browser available';

describe('`parseViewport()`', () => {
  test('Reads size and optional pixel ratio', () => {
    assert.deepStrictEqual(parseViewport('1350x940'), { width: 1350, height: 940, deviceScaleFactor: 1 });
    assert.deepStrictEqual(parseViewport('412x823@1.75'), { width: 412, height: 823, deviceScaleFactor: 1.75 });
    assert.strictEqual(parseViewport('wide'), null);
  });
});

describe('Browser mode', { skip: reasonSkip }, () => {
  let server, report;
  const image = { body: 'not really an image', type: 'image/png', headers: { 'cache-control': 'max-age=31536000' } };

  before(async () => {
    server = await startServer({
      '/': {
        type: 'text/html',
        body: `<!DOCTYPE html>
<title>Browser test</title>
<link rel=stylesheet href=/style.css>
<div class=used>Text</div>
<img src=/small.png srcset="/large.png 2x" alt="">
<script>
  const img = document.createElement('img');
  img.src = '/dynamic.png';
  document.body.append(img);
</script>
<script src=/module.js></script>`,
      },
      '/style.css': { type: 'text/css', body: '.used { background: url(/used.png) } .unused { background: url(/unused.png) }' },
      '/module.js': { type: 'text/javascript', body: 'export const a = 1;' },
      '/dynamic.png': image,
      '/used.png': image,
      '/unused.png': image,
      '/small.png': image,
      '/large.png': image,
    });
    report = await analyze(`${server.origin}/`, { browser: true, viewport: { width: 800, height: 600, deviceScaleFactor: 2 } });
  });

  after(() => server.close());

  const paths = () => report.resources.filter(resource => !resource.inline).map(resource => resource.url.replace(server.origin, ''));

  test('Includes what scripts load', () => {
    assert.ok(paths().includes('/dynamic.png'));
  });

  test('Includes only the CSS images in use', () => {
    assert.ok(paths().includes('/used.png'));
    assert.ok(!paths().includes('/unused.png'));
  });

  test('Includes the `srcset` candidate picked for the viewport', () => {
    assert.ok(paths().includes('/large.png'));
    assert.ok(!paths().includes('/small.png'));
  });

  test('Labels resources by how the browser requested them, and the report by mode', () => {
    const resource = report.resources.find(item => item.url.endsWith('/style.css'));
    assert.strictEqual(resource.referrers[0].via, 'browser (stylesheet)');
    assert.strictEqual(report.mode, 'browser');
    assert.deepStrictEqual(report.viewport, { width: 800, height: 600, deviceScaleFactor: 2 });
  });

  test('Minifies scripts found without their type as modules where needed', () => {
    const resource = report.resources.find(item => item.url.endsWith('/module.js'));
    assert.strictEqual(resource.bytes.minifyError, undefined);
  });

  test('Sends configured headers only to first-party hosts, also on redirects', async () => {
    const routes = {};
    const serverHeaders = await startServer(routes);
    Object.assign(routes, {
      '/': { type: 'text/html', body: `<img src=/own.png alt=""><img src=${serverHeaders.originOther}/other.png alt=""><img src=/bounce.png alt=""><img src=/same.png alt="">` },
      '/own.png': image,
      '/other.png': image,
      '/bounce.png': { status: 302, headers: { location: `${serverHeaders.originOther}/landed.png` } },
      '/landed.png': image,
      '/same.png': { status: 302, headers: { location: '/same-target.png' } },
      '/same-target.png': image,
    });
    try {
      await analyze(`${serverHeaders.origin}/`, { browser: true, headers: { Authorization: 'Bearer secret' } });
      // The browser’s own requests, not Perfylactic’s fetching after it
      const sent = serverHeaders.requests.filter(request => request.headers['sec-ch-ua']);
      const own = sent.filter(request => request.host === '127.0.0.1');
      const other = sent.filter(request => request.host === 'localhost');
      assert.ok(own.some(request => request.path === '/same-target.png'));
      assert.ok(own.every(request => request.headers.authorization === 'Bearer secret'));
      assert.deepStrictEqual(other.map(request => request.path).sort(), ['/landed.png', '/other.png']);
      assert.ok(other.every(request => !request.headers.authorization));
    } finally {
      await serverHeaders.close();
    }
  });

  test('Sends configured headers within cross-site frames of approved hosts', async () => {
    const routes = {};
    const serverFrames = await startServer(routes);
    Object.assign(routes, {
      '/': { type: 'text/html', body: `<iframe src=${serverFrames.originOther}/frame></iframe>` },
      '/frame': { type: 'text/html', body: '<link rel=stylesheet href=/frame.css><img src=/frame.png alt="">' },
      '/frame.css': { type: 'text/css', body: 'a { color: red }' },
      '/frame.png': image,
    });
    try {
      await analyze(`${serverFrames.origin}/`, { browser: true, headers: { Authorization: 'Bearer secret' }, firstPartyHosts: ['localhost'] });
      const sent = serverFrames.requests.filter(request => request.headers['sec-ch-ua'] && request.host === 'localhost');
      assert.deepStrictEqual(sent.map(request => request.path).sort(), ['/frame', '/frame.css', '/frame.png']);
      assert.ok(sent.every(request => request.headers.authorization === 'Bearer secret'));
    } finally {
      await serverFrames.close();
    }
  });

  test('Sends configured headers within sibling frames nested in a cross-site frame', async () => {
    const routes = {};
    const serverFrames = await startServer(routes);
    Object.assign(routes, {
      '/': { type: 'text/html', body: `<iframe src=${serverFrames.originOther}/outer></iframe>` },
      '/outer': { type: 'text/html', body: `<iframe src=${serverFrames.origin}/inner-a></iframe><iframe src=${serverFrames.origin}/inner-b></iframe>` },
      '/inner-a': { type: 'text/html', body: '<img src=/inner-a.png alt="">' },
      '/inner-b': { type: 'text/html', body: '<img src=/inner-b.png alt="">' },
      '/inner-a.png': image,
      '/inner-b.png': image,
    });
    try {
      await analyze(`${serverFrames.origin}/`, { browser: true, headers: { Authorization: 'Bearer secret' }, firstPartyHosts: ['localhost'], timeout: 10000 });
      const sent = serverFrames.requests.filter(request => request.headers['sec-ch-ua'] && request.path.startsWith('/inner'));
      assert.deepStrictEqual(sent.map(request => request.path).sort(), ['/inner-a', '/inner-a.png', '/inner-b', '/inner-b.png']);
      assert.ok(sent.every(request => request.headers.authorization === 'Bearer secret'));
    } finally {
      await serverFrames.close();
    }
  });

  test('Fails on headers Chrome refuses to send, rather than stalling', async () => {
    const started = Date.now();
    await assert.rejects(analyze(`${server.origin}/`, { browser: true, headers: { Host: 'example.net' } }), /Chrome refused to send the `host` header/);
    assert.ok(Date.now() - started < 10000);
  });

  test('Is turned on by `--viewport` on the command line', async () => {
    const { stdout } = await run([`${server.origin}/`, '--viewport', '412x823@1.75', '--fail-on', 'none']);
    assert.match(stdout, /loaded in a browser at 412×823 \(1\.75x\)/);
  });
});