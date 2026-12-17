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

  test('Is turned on by `--viewport` on the command line', async () => {
    const { stdout } = await run([`${server.origin}/`, '--viewport', '412x823@1.75', '--fail-on', 'none']);
    assert.match(stdout, /loaded in a browser at 412×823 \(1\.75x\)/);
  });
});