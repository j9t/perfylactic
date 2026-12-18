import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cssVerbose, run, startServer } from './helpers.js';

describe('CLI', () => {
  let server;

  before(async () => {
    server = await startServer({
      '/': { body: '<!DOCTYPE html><title>Test</title><link rel=stylesheet href=/a.css>', type: 'text/html', encoding: 'br' },
      '/a.css': { body: cssVerbose(), type: 'text/css', headers: { 'cache-control': 'max-age=3600' } },
      '/clean': { body: '<!DOCTYPE html><title>Clean</title><link rel=icon href="data:,">', type: 'text/html' },
      '/down': { body: 'Unavailable', type: 'text/plain', status: 503 },
    });
  });

  after(() => server.close());

  test('Shows help with `--help`, listing the checks', async () => {
    const { stdout, status } = await run(['--help']);
    assert.ok(stdout.includes('Usage: perfylactic'));
    assert.ok(stdout.includes('source-maps'));
    assert.strictEqual(status, 0);
  });

  test('Shows the version with `--version`', async () => {
    const { stdout } = await run(['--version']);
    assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/);
  });

  test('Fails without a URL, and on unknown or misspelled options', async () => {
    assert.match((await run([])).stderr, /No URL given/);
    assert.match((await run(['--nope', 'example.com'])).stderr, /Unknown option/);
    const misspelled = await run(['-json', 'example.com']);
    assert.match(misspelled.stderr, /Did you mean `--json`\?/);
    assert.strictEqual(misspelled.status, 1);
  });

  test('Fails on invalid option values', async () => {
    assert.match((await run(['--fail-on', 'never', server.origin])).stderr, /`--fail-on` takes/);
    assert.match((await run(['--encoding', 'lzma', server.origin])).stderr, /`--encoding` takes/);
    assert.match((await run(['--timeout=0', server.origin])).stderr, /`--timeout` needs a number/);
    assert.match((await run(['--concurrency=1.5', server.origin])).stderr, /`--concurrency` needs an integer/);
    assert.match((await run(['--header', 'nocolon', server.origin])).stderr, /`--header` needs/);
    assert.match((await run(['--viewport', 'wide', server.origin])).stderr, /`--viewport` needs/);
    assert.match((await run(['--only', 'nope', server.origin])).stderr, /Unknown check `nope`/);
    assert.match((await run(['--min-savings', '1kB', server.origin])).stderr, /`--min-savings` takes bytes, a percentage, or both/);
    assert.match((await run(['--min-savings', '150%', server.origin])).stderr, /`--min-savings` takes/);
  });

  test('Reports findings grouped by resource, and exits 1 on errors', async () => {
    const { stdout, status } = await run([`${server.origin}/`]);
    assert.ok(stdout.includes('/a.css (CSS)'));
    // One group after the other, the indented findings setting them apart
    assert.match(stdout, /\n {2}\S.*\n\/(a\.css|favicon\.ico) \(/);
    assert.match(stdout, /error\s+compression\s+Served uncompressed \(.+\); compressing with Brotli would save .+ \(.+%\)\n/);
    assert.match(stdout, /Summary: 1 error/);
    assert.strictEqual(status, 1);
  });

  test('Exits 0 below the `--fail-on` severity', async () => {
    assert.strictEqual((await run([`${server.origin}/`, '--fail-on', 'none'])).status, 0);
    assert.strictEqual((await run([`${server.origin}/clean`])).status, 0);
    assert.strictEqual((await run([`${server.origin}/clean`, '--fail-on', 'notice'])).status, 0);
  });

  test('Exits 1 on a page that responds with an error status, whatever the `--fail-on` severity', async () => {
    const { stdout, status } = await run([`${server.origin}/down`, '--fail-on', 'none']);
    assert.match(stdout, /Could not analyze the page: HTTP 503/);
    assert.strictEqual(status, 1);
  });

  test('Takes bytes, a percentage, or both for `--min-savings`', async () => {
    const thresholds = async value => JSON.parse((await run([`${server.origin}/clean`, '--json', '--min-savings', value])).stdout).thresholds;
    const both = await thresholds('512,1%');
    assert.deepStrictEqual([both.minSavings, both.minSavingsRatio], [512, 0.01]);
    const ratioOnly = await thresholds('5%');
    assert.deepStrictEqual([ratioOnly.minSavings, ratioOnly.minSavingsRatio], [1024, 0.05]);
  });

  test('Names the thresholds when savings remain without findings', async () => {
    const { stdout } = await run([`${server.origin}/clean`]);
    assert.match(stdout, /Summary: no findings above 1 kB and 2% savings \(adjust with `--min-savings`\), potential savings of /);
  });

  test('Prints JSON, as an array for more than one URL', async () => {
    const single = JSON.parse((await run([`${server.origin}/`, '--json'])).stdout);
    assert.strictEqual(single.url, `${server.origin}/`);
    assert.ok(Array.isArray(single.findings));

    const multiple = JSON.parse((await run([`${server.origin}/`, `${server.origin}/clean`, '--json'])).stdout);
    assert.deepStrictEqual(multiple.map(report => report.url), [`${server.origin}/`, `${server.origin}/clean`]);
  });

  test('Reports a page it can’t fetch, and goes on with the next one', async () => {
    const { stdout, stderr, status } = await run(['http://127.0.0.1:9/', `${server.origin}/clean`]);
    assert.match(stderr, /Could not fetch http:\/\/127\.0\.0\.1:9\//);
    assert.ok(stdout.includes(`${server.origin}/clean`));
    assert.strictEqual(status, 1);
  });

  test('Lists resources with `--resources`, and only the summary with `--quiet`', async () => {
    const listed = await run([`${server.origin}/`, '--resources']);
    assert.match(listed.stdout, /Resources\nKind/);
    const quiet = await run([`${server.origin}/`, '--quiet']);
    assert.ok(!quiet.stdout.includes('Served uncompressed'));
    assert.ok(quiet.stdout.includes('Summary:'));
  });

  test('Reads a config file, with flags adding to its lists', async () => {
    const dirTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'perfylactic-config-'));
    const check = "{ id: 'custom', page: () => ({ severity: 'notice', message: 'Custom check ran' }) }";
    fs.writeFileSync(path.join(dirTemp, 'perfylactic.config.js'), `export default { failOn: 'none', only: ['custom'], checks: [${check}] };`);
    try {
      const { stdout, status } = await run([`${server.origin}/`, '--only', 'minification'], { cwd: dirTemp });
      assert.ok(stdout.includes('Custom check ran'));
      assert.match(stdout, /warning\s+minification\s+Minifying would save/);
      assert.ok(!stdout.includes('Served uncompressed'));
      assert.strictEqual(status, 0);
    } finally {
      fs.rmSync(dirTemp, { recursive: true, force: true });
    }
  });

  test('Fails on a config file it can’t load', async () => {
    const { stderr, status } = await run([server.origin, '--config', 'missing.config.js']);
    assert.match(stderr, /Could not load config file/);
    assert.strictEqual(status, 1);
  });
});