import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import { analyze, builtInChecks } from '../src/index.js';
import { formatBytes, formatSaving } from '../src/lib/format.js';
import { CACHE_LONG, cssVerbose, jpegWithMetadata, jsVerbose, startServer } from './helpers.js';

const jsMinified = 'function a(b){return b*2}export{a};';
const sourceMap = Buffer.from(JSON.stringify({ version: 3, sources: ['app.js'], mappings: 'AAAA'.repeat(800) })).toString('base64');

// One page with something for every check to find
function siteRoutes(originOther) {
  const html = `<!DOCTYPE html>
<html lang=en>
<head>
  <title>Test page</title>
  <link rel=stylesheet href=/plain.css>
  <link rel=stylesheet href=/gzip.css>
  <link rel=preload as=font href=/font.ttf crossorigin>
  <style>
${cssVerbose(2, 30)}
  </style>
</head>
<body>
  <img src=/photo.jpg alt="">
  <img src=/missing.png alt="">
  <img src=/moved.jpg alt="">
  <img src=/small.jpg srcset="/large.jpg 2x" alt="">
  <video src=/movie.mp4></video>
  <script src=/app.min.js></script>
  <script src=/copy.js></script>
  <script src=/app.3f2a1b9c.js></script>
  <script src=/embedded-map.js></script>
  <script src=/linked-map.js></script>
  <script src=/header-map.js></script>
  <script type=module src=/mod.js></script>
  <script src=${originOther}/third.js></script>
</body>
</html>`;

  return {
    '/': { body: html, type: 'text/html; charset=utf-8', encoding: 'br', headers: { 'cache-control': 'no-cache', etag: '"1"' } },
    '/plain.css': { body: `${cssVerbose()}\n.missing { background: url(/missing-bg.png) }`, type: 'text/css' },
    '/gzip.css': { body: cssVerbose(3, 400), type: 'text/css', encoding: 'gzip', headers: CACHE_LONG },
    '/font.ttf': { body: Buffer.alloc(20000, 'glyphs '), type: 'font/ttf', headers: CACHE_LONG },
    '/photo.jpg': { body: jpegWithMetadata(4000), type: 'image/jpeg', headers: CACHE_LONG },
    '/moved.jpg': { status: 301, headers: { location: '/photo-new.jpg' } },
    '/photo-new.jpg': { body: jpegWithMetadata(10), type: 'image/jpeg', headers: CACHE_LONG },
    '/small.jpg': { body: jpegWithMetadata(20), type: 'image/jpeg', headers: CACHE_LONG },
    '/large.jpg': { body: jpegWithMetadata(30), type: 'image/jpeg', headers: CACHE_LONG },
    '/app.min.js': { body: jsMinified, type: 'text/javascript', encoding: 'br', headers: CACHE_LONG },
    '/copy.js': { body: jsMinified, type: 'text/javascript', encoding: 'br', headers: CACHE_LONG },
    '/app.3f2a1b9c.js': { body: 'console.log(1);', type: 'text/javascript', headers: { 'cache-control': 'max-age=60' } },
    '/embedded-map.js': { body: `console.log(2);\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`, type: 'text/javascript', headers: CACHE_LONG },
    '/linked-map.js': { body: 'console.log(3);\n//# sourceMappingURL=linked-map.js.map', type: 'text/javascript', headers: CACHE_LONG },
    '/linked-map.js.map': { body: '{"version":3}', type: 'application/json' },
    '/header-map.js': { body: 'console.log(4);', type: 'text/javascript', headers: { ...CACHE_LONG, sourcemap: `data:application/json;base64,${sourceMap}` } },
    '/mod.js': { body: 'import { a } from \'./dep.js\';\na();', type: 'text/javascript', headers: CACHE_LONG },
    '/dep.js': { body: jsVerbose(1, 200), type: 'text/javascript', encoding: 'br', headers: CACHE_LONG },
    '/third.js': { body: jsVerbose(4), type: 'text/javascript' },
  };
}

describe('`analyze()`', () => {
  let server, report;

  before(async () => {
    // Routes are read per request, so they can name the server’s second host once it listens
    const routes = {};
    server = await startServer(routes);
    Object.assign(routes, siteRoutes(server.originOther));
    report = await analyze(`${server.origin}/`);
  });

  after(() => server.close());

  const find = (check, path, label) => report.findings.filter(finding => finding.check === check && finding.url === `${server.origin}${path}` && (label === undefined || finding.label?.startsWith(label)));

  test('Fetches what the page references, following CSS and module imports', () => {
    const paths = report.resources.filter(resource => !resource.inline).map(resource => resource.url.replace(server.origin, ''));
    for (const path of ['/', '/plain.css', '/gzip.css', '/font.ttf', '/photo.jpg', '/app.min.js', '/mod.js', '/dep.js', '/missing-bg.png', '/small.jpg']) {
      assert.ok(paths.includes(path), path);
    }
    assert.ok(!paths.includes('/large.jpg'));
  });

  test('Lists alternatives and media files as skipped', () => {
    const reasons = Object.fromEntries(report.skipped.map(entry => [entry.url.replace(server.origin, ''), entry.reason]));
    assert.strictEqual(reasons['/large.jpg'], 'srcset candidate');
    assert.strictEqual(reasons['/movie.mp4'], 'media file');
  });

  test('Flags uncompressed text as an error, with the savings measured', () => {
    const [finding] = find('compression', '/plain.css');
    assert.strictEqual(finding.severity, 'error');
    const resource = report.resources.find(item => item.url === `${server.origin}/plain.css`);
    assert.strictEqual(finding.savings, resource.bytes.transfer - resource.bytes.compressed.original.br);
    assert.strictEqual(finding.message, `Served uncompressed (${formatBytes(resource.bytes.transfer)}); compressing with Brotli would save ${formatSaving(finding.savings, resource.bytes.transfer)}`);
  });

  test('Flags Gzip as weaker than Brotli, and Brotli at a low level as a notice', () => {
    const [gzip] = find('compression', '/gzip.css');
    const { bytes: bytesGzip } = report.resources.find(item => item.url === `${server.origin}/gzip.css`);
    assert.strictEqual(gzip.severity, 'warning');
    assert.strictEqual(gzip.message, `Served with Gzip (${formatBytes(bytesGzip.transfer)}); Brotli would save ${formatSaving(gzip.savings, bytesGzip.transfer)}`);
    const [brotli] = find('compression', '/dep.js');
    const { bytes: bytesBrotli } = report.resources.find(item => item.url === `${server.origin}/dep.js`);
    assert.strictEqual(brotli.severity, 'notice');
    assert.strictEqual(brotli.message, `Served with Brotli at a lower level (${formatBytes(bytesBrotli.transfer)}); level 5, a common default, would save ${formatSaving(brotli.savings, bytesBrotli.transfer)}`);
  });

  test('Flags uncompressed fonts in compressible formats, and the format', () => {
    assert.strictEqual(find('compression', '/font.ttf')[0].severity, 'error');
    assert.strictEqual(find('fonts', '/font.ttf')[0].severity, 'warning');
  });

  test('Flags unminified files, measuring savings after compression', () => {
    const [finding] = find('minification', '/dep.js');
    assert.strictEqual(finding.severity, 'warning');
    const resource = report.resources.find(item => item.url === `${server.origin}/dep.js`);
    assert.strictEqual(finding.savings, resource.bytes.compressed.original.br - resource.bytes.compressed.minified.br);
    assert.strictEqual(find('minification', '/app.min.js').length, 0);
  });

  test('States the uncompressed and the compressed savings in its message', () => {
    const [finding] = find('minification', '/dep.js');
    const { bytes } = report.resources.find(item => item.url === `${server.origin}/dep.js`);
    const raw = formatSaving(bytes.text - bytes.minified, bytes.text);
    const compressed = formatSaving(finding.savings, bytes.compressed.original.br);
    assert.strictEqual(finding.message, `Minifying would save ${raw} uncompressed, or ${compressed} with Brotli`);

    const [inline] = find('minification', '/', '<style>');
    const { bytes: bytesInline } = report.resources.find(item => item.inline && item.label.startsWith('<style>'));
    assert.strictEqual(inline.message, `Minifying would save ${formatSaving(bytesInline.text - bytesInline.minified, bytesInline.text)} uncompressed; part of the page’s figures`);
  });

  test('Points out unminified inline code without counting it twice', () => {
    const [finding] = find('minification', '/', '<style>');
    assert.strictEqual(finding.severity, 'notice');
    assert.strictEqual(finding.savings, undefined);

    const fetched = report.resources.filter(resource => !resource.inline && !resource.error);
    assert.strictEqual(report.summary.transfer, fetched.reduce((total, resource) => total + resource.bytes.transfer, 0));
    assert.strictEqual(report.summary.potential, fetched.reduce((total, resource) => total + resource.bytes.potential, 0));
  });

  test('Flags missing and short caching of subresources', () => {
    assert.match(find('caching', '/plain.css')[0].message, /No `Cache-Control: max-age`/);
    assert.match(find('caching', '/app.3f2a1b9c.js')[0].message, /fingerprinted/);
    assert.strictEqual(find('caching', '/').length, 0);
    assert.strictEqual(find('caching', '/app.min.js').length, 0);
  });

  test('Reports failed references by how likely browsers request them', () => {
    assert.strictEqual(find('requests', '/missing.png')[0].severity, 'error');
    assert.strictEqual(find('requests', '/missing-bg.png')[0].severity, 'warning');
    assert.match(find('requests', '/moved.jpg')[0].message, /Redirected 1 time/);
  });

  test('Measures image metadata', () => {
    const [finding] = find('images', '/photo.jpg');
    assert.strictEqual(finding.savings, 4004);
    assert.strictEqual(find('images', '/small.jpg').length, 0);
  });

  test('Flags content downloaded twice', () => {
    const [finding] = find('duplicates', '/copy.js');
    assert.strictEqual(finding.message, `Same content as /app.min.js, downloaded again (${formatBytes(finding.savings)}) under a different URL`);
    assert.strictEqual(find('duplicates', '/app.min.js').length, 0);
  });

  test('Flags embedded source maps, and notes public ones', () => {
    assert.strictEqual(find('source-maps', '/embedded-map.js')[0].severity, 'warning');
    assert.match(find('source-maps', '/linked-map.js')[0].message, /Source map is public/);
    assert.match(find('source-maps', '/header-map.js')[0].message, /Embeds its source map in the `SourceMap` header/);
    assert.strictEqual(report.checkErrors, undefined);
  });

  test('Marks third-party findings', () => {
    const [finding] = report.findings.filter(item => item.url === `${server.originOther}/third.js` && item.check === 'compression');
    assert.strictEqual(finding.firstParty, false);
    assert.strictEqual(report.summary.thirdParty.resources, 1);
  });

  test('Exempts local hosts from the protocol check', () => {
    assert.strictEqual(report.findings.filter(finding => finding.check === 'protocol').length, 0);
  });

  test('Sorts findings by severity, then savings', () => {
    const ranks = report.findings.map(finding => ['error', 'warning', 'notice'].indexOf(finding.severity));
    assert.deepStrictEqual(ranks, [...ranks].sort((a, b) => a - b));
  });

  test('Returns a report that survives JSON serialization', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(report)), report);
  });
});

describe('`analyze()` options', () => {
  let server;
  const routes = {
    '/': { body: '<link rel=icon href="data:,"><link rel=stylesheet href=/a.css><script src=/b.js></script><script src=/c.js></script>', type: 'text/html' },
    '/a.css': { body: cssVerbose(), type: 'text/css' },
    '/b.js': { body: 'console.log(1)', type: 'text/javascript' },
    '/c.js': { body: 'console.log(2)', type: 'text/javascript' },
  };

  before(async () => {
    server = await startServer(routes);
  });

  after(() => server.close());

  test('Runs custom checks alongside the built-in ones', async () => {
    const check = {
      id: 'no-css',
      resource: resource => resource.kind === 'css' && !resource.inline ? { severity: 'notice', message: 'CSS found' } : undefined,
      page: ({ resources }) => ({ severity: 'notice', message: `${resources.length} resources` }),
    };
    const report = await analyze(`${server.origin}/`, { checks: [check] });
    const findings = report.findings.filter(finding => finding.check === 'no-css');
    assert.deepStrictEqual(findings.map(finding => finding.message).sort(), ['4 resources', 'CSS found']);
    assert.strictEqual(findings.find(finding => finding.message === 'CSS found').url, `${server.origin}/a.css`);
  });

  test('Runs only the checks asked for', async () => {
    const report = await analyze(`${server.origin}/`, { only: ['minification'] });
    assert.ok(report.findings.length > 0);
    assert.ok(report.findings.every(finding => finding.check === 'minification'));
    const skipped = await analyze(`${server.origin}/`, { skip: ['compression', 'caching'] });
    assert.ok(skipped.findings.every(finding => !['compression', 'caching'].includes(finding.check)));
  });

  test('Fails on unknown and invalid checks', async () => {
    await assert.rejects(analyze(`${server.origin}/`, { only: ['nope'] }), /Unknown check `nope`/);
    await assert.rejects(analyze(`${server.origin}/`, { checks: [{ id: 'empty' }] }), /needs an `id` and a `resource\(\)` or `page\(\)`/);
    await assert.rejects(analyze(`${server.origin}/`, { checks: [builtInChecks[0]] }), /Duplicate check ID `requests`/);
  });

  test('Reports a failing check instead of failing the run', async () => {
    const check = { id: 'broken', page: () => { throw new Error('Oops'); } };
    const report = await analyze(`${server.origin}/`, { checks: [check] });
    assert.deepStrictEqual(report.checkErrors, [{ check: 'broken', message: 'Oops' }]);
  });

  test('Judges page-check findings naming a URL by that URL’s party', async () => {
    const check = {
      id: 'urls',
      page: () => [
        { message: 'Elsewhere', url: `${server.originOther}/x.js` },
        { message: 'Here', url: `${server.origin}/x.js` },
      ],
    };
    const report = await analyze(`${server.origin}/`, { checks: [check], only: ['urls'] });
    assert.deepStrictEqual(report.findings.map(finding => [finding.message, finding.firstParty]), [['Elsewhere', false], ['Here', true]]);
  });

  test('Reports checks that throw something other than an error', async () => {
    const checks = [
      { id: 'null', resource: resource => { if (resource.url.endsWith('/b.js')) throw null; } },
      { id: 'undefined', page: () => { throw undefined; } },
      { id: 'after', page: () => ({ message: 'Still runs' }) },
    ];
    const report = await analyze(`${server.origin}/`, { checks, only: ['null', 'undefined', 'after'] });
    assert.deepStrictEqual(report.checkErrors, [
      { check: 'null', url: `${server.origin}/b.js`, message: 'null' },
      { check: 'undefined', message: 'undefined' },
    ]);
    assert.deepStrictEqual(report.findings.map(finding => finding.message), ['Still runs']);
  });

  test('Keeps a check’s findings for other resources when it fails on one', async () => {
    const check = {
      id: 'picky',
      resource: resource => {
        if (resource.url.endsWith('/b.js')) throw new Error('Not this one');
        if (resource.url.endsWith('/c.js')) return { message: 'Fine' };
      },
    };
    const report = await analyze(`${server.origin}/`, { checks: [check], only: ['picky'] });
    assert.deepStrictEqual(report.findings.map(finding => finding.message), ['Fine']);
    assert.deepStrictEqual(report.checkErrors, [{ check: 'picky', url: `${server.origin}/b.js`, message: 'Not this one' }]);
  });

  test('Uses custom minifiers', async () => {
    const report = await analyze(`${server.origin}/`, { minifiers: { css: text => text }, only: ['minification'] });
    assert.strictEqual(report.findings.filter(finding => finding.url.endsWith('/a.css')).length, 0);
  });

  test('Honors the minimum savings', async () => {
    const report = await analyze(`${server.origin}/`, { only: ['minification', 'compression'], thresholds: { minSavings: 1e9 } });
    assert.strictEqual(report.findings.length, 0);
  });

  test('Counts no savings of zero as significant, even with zero thresholds', async () => {
    const check = { id: 'zero', page: ({ isSignificant }) => ({ message: `${isSignificant(0, 100)} ${isSignificant(1, 100)}` }) };
    const report = await analyze(`${server.origin}/`, { checks: [check], only: ['zero'], thresholds: { minSavings: 0, minSavingsRatio: 0 } });
    assert.strictEqual(report.findings[0].message, 'false true');
  });

  test('Fails on invalid numeric options', async () => {
    for (const options of [{ concurrency: 0 }, { concurrency: -1 }, { concurrency: 1.5 }, { maxResources: 0 }, { maxBytes: Number.NaN }]) {
      await assert.rejects(analyze(`${server.origin}/`, options), /needs a positive integer/, JSON.stringify(options));
    }
    await assert.rejects(analyze(`${server.origin}/`, { timeout: 0 }), /`timeout` needs a positive number/);
    for (const thresholds of [{ minSavings: -1 }, { minSavingsRatio: '0.1' }]) {
      await assert.rejects(analyze(`${server.origin}/`, { thresholds }), /needs a number of at least 0/, JSON.stringify(thresholds));
    }
  });

  test('Sends configured headers only to first-party hosts, also on redirects', async () => {
    Object.assign(routes, {
      '/headers': { body: `<script src=${server.originOther}/elsewhere.js></script><img src=/bounce.png>`, type: 'text/html' },
      '/bounce.png': { status: 302, headers: { location: `${server.originOther}/landed.png` } },
    });
    const headers = { Authorization: 'Bearer secret', Cookie: 'session=1', 'X-Custom': 'yes' };
    const sent = host => server.requests.filter(request => request.host === host && ['/headers', '/bounce.png', '/elsewhere.js', '/landed.png'].includes(request.path));

    server.requests.length = 0;
    await analyze(`${server.origin}/headers`, { headers });
    assert.ok(sent('127.0.0.1').length >= 2);
    assert.ok(sent('127.0.0.1').every(request => request.headers.authorization === 'Bearer secret' && request.headers.cookie === 'session=1'));
    assert.strictEqual(sent('localhost').length, 2);
    assert.ok(sent('localhost').every(request => !request.headers.authorization && !request.headers.cookie && !request.headers['x-custom']));

    server.requests.length = 0;
    await analyze(`${server.origin}/headers`, { headers, firstPartyHosts: ['localhost'] });
    assert.ok(sent('localhost').every(request => request.headers.authorization === 'Bearer secret'));
  });

  test('Stops fetching at the resource limit', async () => {
    const report = await analyze(`${server.origin}/`, { maxResources: 2 });
    assert.strictEqual(report.summary.resources, 2);
    assert.deepStrictEqual(report.skipped.map(entry => entry.reason), ['limit of 2 resources reached', 'limit of 2 resources reached']);
  });

  test('Measures with the reference encoding asked for', async () => {
    const report = await analyze(`${server.origin}/`, { referenceEncoding: 'zstd', only: ['compression'] });
    assert.match(report.findings.find(finding => finding.url.endsWith('/a.css')).message, /compressing with Zstandard would save/);
    await assert.rejects(analyze(`${server.origin}/`, { referenceEncoding: 'lzma' }), /Unknown reference encoding/);
  });

  test('Follows module imports through every import map', async () => {
    Object.assign(routes, {
      '/maps': {
        body: '<script type=importmap>{"imports":{"app":"/app.js"}}</script><script type=importmap>{"imports":{"lib":"/lib.js"}}</script><script type=module>import "app"; import "lib";</script>',
        type: 'text/html',
      },
      '/app.js': { body: 'export const app = 1;', type: 'text/javascript' },
      '/lib.js': { body: 'export const lib = 1;', type: 'text/javascript' },
    });
    const report = await analyze(`${server.origin}/maps`);
    const paths = report.resources.filter(resource => !resource.inline).map(resource => resource.url.replace(server.origin, ''));
    assert.ok(paths.includes('/app.js') && paths.includes('/lib.js'), paths.join(', '));
  });

  test('Resolves inline source maps against the page’s final URL', async () => {
    Object.assign(routes, {
      '/moved': { status: 301, headers: { location: '/en/' } },
      '/en/': { body: '<script>console.log(1);\n//# sourceMappingURL=inline.js.map\n</script>', type: 'text/html' },
      '/en/inline.js.map': { body: '{"version":3}', type: 'application/json' },
    });
    const report = await analyze(`${server.origin}/moved`, { only: ['source-maps'] });
    assert.deepStrictEqual(report.findings.map(finding => finding.details.sourceMap), [`${server.origin}/en/inline.js.map`]);
    assert.match(report.findings[0].message, /Source map is public/);
  });

  test('Counts a reference redirecting to a fetched URL as that resource, flagging only the redirect', async () => {
    Object.assign(routes, {
      '/aliased': { body: '<link rel=icon href=/new.png><img src=/old.png alt=""><img src=/new.png alt="">', type: 'text/html' },
      '/old.png': { status: 301, headers: { location: '/new.png' } },
      '/new.png': { body: Buffer.alloc(3000, 1), type: 'image/png' },
    });
    const report = await analyze(`${server.origin}/aliased`, { skip: ['protocol'] });
    const old = report.resources.find(resource => resource.url === `${server.origin}/old.png`);
    assert.strictEqual(old.sameAs, `${server.origin}/new.png`);
    assert.strictEqual(old.bytes, undefined);
    assert.deepStrictEqual(report.findings.filter(finding => finding.url === old.url).map(finding => finding.check), ['requests']);
    assert.strictEqual(report.findings.filter(finding => finding.check === 'duplicates').length, 0);
    assert.strictEqual(report.summary.kinds.image.resources, 1);
    assert.strictEqual(report.summary.kinds.image.transfer, 3000);
  });

  test('Reports a failed request even when another one for the same URL succeeds', async () => {
    let count = 0;
    Object.assign(routes, {
      '/flaky': { body: '<link rel=icon href="data:,"><img src=/flaky.png alt=""><img src=/to-flaky.png alt="">', type: 'text/html' },
      '/to-flaky.png': { status: 301, headers: { location: '/flaky.png' } },
    });
    // The second request fails, typically the one through the redirect
    Object.defineProperty(routes, '/flaky.png', {
      configurable: true,
      get: () => (++count === 2 ? { status: 500, body: 'Oops' } : { body: Buffer.alloc(3000, 1), type: 'image/png' }),
    });
    const report = await analyze(`${server.origin}/flaky`, { only: ['requests'] });
    assert.strictEqual(report.summary.failed, 1);
    assert.strictEqual(report.findings.filter(finding => finding.severity === 'error').length, 1);
    assert.ok(report.resources.every(resource => !resource.sameAs));
  });

  test('Keeps the findings of a first-party reference first-party when it ends up at a third-party URL', async () => {
    Object.assign(routes, {
      '/to-other': { body: `<link rel=icon href="data:,"><link rel=stylesheet href=/to-other.css><link rel=stylesheet href=${server.originOther}/other.css>`, type: 'text/html' },
      '/to-other.css': { status: 301, headers: { location: `${server.originOther}/other.css` } },
      '/other.css': { body: cssVerbose(), type: 'text/css' },
    });
    const report = await analyze(`${server.origin}/to-other`, { only: ['compression'] });
    const [finding] = report.findings;
    assert.strictEqual(finding.url, `${server.originOther}/other.css`);
    assert.strictEqual(finding.firstParty, true);
  });

  test('Fetches `/favicon.ico` for a page that names no icon, as browsers do', async () => {
    Object.assign(routes, {
      '/no-icon': { body: '<title>No icon</title>', type: 'text/html' },
    });
    const report = await analyze(`${server.origin}/no-icon`, { only: ['requests'] });
    const [finding] = report.findings;
    assert.strictEqual(finding.url, `${server.origin}/favicon.ico`);
    assert.strictEqual(finding.severity, 'warning');
    assert.match(finding.message, /browsers request it when a page names no icon/);
  });

  test('Fetches no source maps from other sites when skipping third-party resources', async () => {
    const serverOther = await startServer({ '/x.js.map': { body: '{}', type: 'application/json' } });
    Object.assign(routes, {
      '/mapped': { body: '<script src=/mapped.js></script>', type: 'text/html' },
      '/mapped.js': { body: `console.log(1);\n//# sourceMappingURL=${serverOther.originOther}/x.js.map`, type: 'text/javascript' },
    });
    try {
      const report = await analyze(`${server.origin}/mapped`, { only: ['source-maps'], thirdParty: false });
      assert.strictEqual(report.findings.length, 0);
      assert.strictEqual(serverOther.requests.length, 0);
    } finally {
      await serverOther.close();
    }
  });

  test('Skips third-party resources when asked to', async () => {
    const serverOther = await startServer({});
    Object.assign(routes, { '/third': { body: `<script src=${serverOther.originOther}/x.js></script>`, type: 'text/html' } });
    try {
      const report = await analyze(`${server.origin}/third`, { thirdParty: false });
      assert.strictEqual(report.skipped[0].reason, 'third-party resource');
      assert.strictEqual(report.summary.resources, 1);
    } finally {
      await serverOther.close();
    }
  });

  test('Rejects URLs it can’t fetch', async () => {
    await assert.rejects(analyze('ftp://example.com/'), /Not an HTTP\(S\) URL/);
    await assert.rejects(analyze('http://127.0.0.1:9/'), err => err.inputError && /Could not fetch/.test(err.message));
  });
});