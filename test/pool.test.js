import { describe, test } from 'node:test';
import assert from 'node:assert';
import { defaultMinifiers, minifyText } from '../src/lib/minify.js';
import { createPool } from '../src/lib/pool.js';
import { cssVerbose, jsVerbose } from './helpers.js';

describe('`defaultMinifiers.js()`', () => {
  test('Retries code that doesn’t parse as a classic script as a module', async () => {
    assert.strictEqual(await defaultMinifiers.js('export const value = 1 + 2;'), 'export const value=3;');
  });
});

describe('`createPool()`', () => {
  test('Minifies in workers as on the main thread', async () => {
    const pool = createPool(2);
    try {
      const [css, js, broken] = await Promise.all([
        pool.run('css', cssVerbose()),
        pool.run('js', jsVerbose(), { module: false }),
        pool.run('json', '{ not json'),
      ]);
      assert.deepStrictEqual(css, await minifyText(cssVerbose(), defaultMinifiers.css));
      assert.deepStrictEqual(js, await minifyText(jsVerbose(), defaultMinifiers.js, { module: false }));
      assert.ok(broken.error);
    } finally {
      await pool.close();
    }
  });
});