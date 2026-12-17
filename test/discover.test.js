import { describe, test } from 'node:test';
import assert from 'node:assert';
import { discoverCSS } from '../src/lib/discover-css.js';
import { discoverHTML } from '../src/lib/discover-html.js';
import { discoverModuleImports, mergeImportMaps, resolveSpecifier } from '../src/lib/discover-js.js';
import { parseSrcset } from '../src/lib/urls.js';

const urls = references => references.map(reference => reference.url);

describe('`discoverHTML()`', () => {
  test('Finds style sheets, scripts, preloads, icons, and images', () => {
    const { references } = discoverHTML(`<!DOCTYPE html>
<link rel=stylesheet href=a.css>
<link rel="preload" href="font.woff2" as="font" crossorigin>
<link rel=modulepreload href=m.js>
<link rel="shortcut icon" href=favicon.ico>
<link rel=preconnect href=https://cdn.example>
<script src=app.js defer></script>
<script type=module src=mod.js></script>
<img src=photo.jpg alt="">
<video poster=poster.jpg src=movie.mp4></video>`);

    assert.deepStrictEqual(references.map(({ url, hint }) => [url, hint]), [
      ['a.css', 'css'],
      ['font.woff2', 'font'],
      ['m.js', 'js'],
      ['favicon.ico', 'image'],
      ['app.js', 'js'],
      ['mod.js', 'js'],
      ['photo.jpg', 'image'],
      ['poster.jpg', 'image'],
      ['movie.mp4', 'media'],
    ]);
    assert.ok(references.find(reference => reference.url === 'mod.js').module);
  });

  test('Marks classic scripts for legacy browsers (`nomodule`) as alternatives', () => {
    const { references } = discoverHTML('<script nomodule src=legacy.js></script><script type=module nomodule src=mod.js></script>');
    assert.deepStrictEqual(references.map(({ url, alternative }) => [url, alternative]), [
      ['legacy.js', 'nomodule script'],
      ['mod.js', undefined],
    ]);
  });

  test('Tells whether the page names an icon', () => {
    assert.strictEqual(discoverHTML('<link rel="shortcut icon" href=favicon.png>').icon, true);
    assert.strictEqual(discoverHTML('<link rel=icon href="data:,">').icon, true);
    assert.strictEqual(discoverHTML('<link rel=apple-touch-icon href=touch.png><template><link rel=icon href=x.png></template>').icon, false);
  });

  test('Returns the first `base` element’s URL', () => {
    assert.strictEqual(discoverHTML('<base href="/static/"><base href="/other/">').base, '/static/');
  });

  test('Ignores template contents', () => {
    const { references, inline } = discoverHTML('<template><img src=hidden.png><style>.a{}</style></template><img src=shown.png>');
    assert.deepStrictEqual(urls(references), ['shown.png']);
    assert.strictEqual(inline.length, 0);
  });

  test('Marks all but the fallback image candidate as alternatives', () => {
    const { references } = discoverHTML('<img src=small.jpg srcset="medium.jpg 800w, large.jpg 1600w" sizes=100vw>');
    assert.deepStrictEqual(references.map(({ url, alternative }) => [url, Boolean(alternative)]), [
      ['small.jpg', false],
      ['medium.jpg', true],
      ['large.jpg', true],
    ]);
  });

  test('Fetches the fallback of a responsive image preload, marking candidates as alternatives', () => {
    const withHref = discoverHTML('<link rel=preload as=image href=fallback.jpg imagesrcset="one.jpg 1x, two.jpg 2x">');
    assert.deepStrictEqual(withHref.references.map(({ url, alternative }) => [url, Boolean(alternative)]), [
      ['fallback.jpg', false],
      ['one.jpg', true],
      ['two.jpg', true],
    ]);
    const withoutHref = discoverHTML('<link rel=preload as=image imagesrcset="one.jpg 1x, two.jpg 2x">');
    assert.deepStrictEqual(withoutHref.references.map(({ url, alternative }) => [url, Boolean(alternative)]), [
      ['one.jpg', false],
      ['two.jpg', true],
    ]);
  });

  test('Prefers the first `source` of a `picture` to its `img`', () => {
    const { references } = discoverHTML('<picture><source srcset="a.avif 1x, a2.avif 2x" type=image/avif><source srcset=a.webp type=image/webp><img src=a.jpg></picture><img srcset="b.jpg, b2.jpg 2x">');
    assert.deepStrictEqual(references.filter(reference => !reference.alternative).map(reference => reference.url), ['a.avif', 'b.jpg']);
    assert.strictEqual(references.length, 6);
  });

  test('Collects inline CSS, JS, JSON, and SVG with line numbers', () => {
    const { inline } = discoverHTML(`<!DOCTYPE html>
<style>.a { color: red }</style>
<script>let a = 1;</script>
<script type=module>import './x.js';</script>
<script type=application/ld+json>{ "@type": "WebSite" }</script>
<script type=text/template><p>Not code</p></script>
<svg viewBox="0 0 1 1"><svg><rect/></svg><style>.b{}</style></svg>`);

    assert.deepStrictEqual(inline.map(({ kind, line }) => [kind, line]), [
      ['css', 2],
      ['js', 3],
      ['js', 4],
      ['json', 5],
      ['svg', 7],
    ]);
    assert.ok(inline[2].module);
    assert.strictEqual(inline[4].text, '<svg viewBox="0 0 1 1"><svg><rect/></svg><style>.b{}</style></svg>');
  });

  test('Keeps `style` attributes apart, for minifying one by one', () => {
    const { inline } = discoverHTML('<p style="color: red">a</p><p style="color: blue; margin: 0px">b</p>');
    assert.deepStrictEqual(inline[0].parts, ['color: red', 'color: blue; margin: 0px']);
    assert.strictEqual(inline[0].label, 'style attributes (2)');
  });

  test('Reads every valid import map, in order', () => {
    const { importMaps } = discoverHTML('<script type=importmap>{"imports":{"app":"/app.js"}}</script><script type=importmap>[]</script><script type=importmap>{"imports":{"lib":"/lib.js"}}</script>');
    assert.deepStrictEqual(importMaps, [{ imports: { app: '/app.js' } }, { imports: { lib: '/lib.js' } }]);
  });

  test('Ignores an import map that isn’t a JSON object, or whose `imports` or `scopes` aren’t', () => {
    for (const text of ['["lib"]', '"lib"', 'null', '{lib}', '{"imports":[]}', '{"scopes":"x"}', '{"imports":{"a":"/a.js"},"scopes":{"/x/":"nope"}}']) {
      assert.deepStrictEqual(discoverHTML(`<script type=importmap>${text}</script>`).importMaps, [], text);
    }
  });
});

describe('`discoverCSS()`', () => {
  test('Finds `@import` rules and `url()` values, skipping data URLs and fragments', () => {
    const references = discoverCSS('@import "base.css"; .a { background: url(bg.png) } .b { background: url("data:image/png;base64,AAA") } .c { filter: url(#blur) }');
    assert.deepStrictEqual(references.map(({ url, hint }) => [url, hint]), [['base.css', 'css'], ['bg.png', undefined]]);
  });

  test('Finds references in `style` attribute declarations', () => {
    assert.deepStrictEqual(urls(discoverCSS('background: url(a.png)', { declarations: true })), ['a.png']);
  });

  test('Falls back on patterns for CSS Lightning CSS can’t read', () => {
    assert.deepStrictEqual(urls(discoverCSS('@import url(x.css); .a { background: url(\'y.png\') } }}} @media {')), ['x.css', 'y.png']);
  });

  test('Marks font sources browsers skip as alternatives', () => {
    const references = discoverCSS(`@font-face {
      font-family: Icons;
      src: url(icons.eot);
      src: url(icons.eot?#iefix) format("embedded-opentype"), url(data:font/woff;base64,AAA) format("woff"), url(icons.ttf) format("truetype");
    }
    @font-face {
      src: local("Font"), url(font.woff2) format("woff2"), url(font.woff) format("woff");
    }`);
    assert.deepStrictEqual(references.filter(reference => !reference.alternative).map(reference => reference.url), ['font.woff2']);
    assert.strictEqual(references.filter(reference => reference.alternative).length, 4);
  });
});

describe('`discoverModuleImports()`', () => {
  test('Returns static imports and re-exports, not dynamic imports', () => {
    const imports = discoverModuleImports(`import a from './a.js';
import './side-effect.js';
export { b } from '../b.js';
export * from 'lib';
const c = await import('./lazy.js');`);
    assert.deepStrictEqual(imports, ['./a.js', './side-effect.js', '../b.js', 'lib']);
  });

  test('Returns nothing for code that doesn’t parse as a module', () => {
    assert.deepStrictEqual(discoverModuleImports('with (a) {}'), []);
  });
});

describe('`resolveSpecifier()`', () => {
  const importMap = { imports: { lib: '/vendor/lib.js', 'pkg/': '/vendor/pkg/' }, urlBase: 'https://example.com/' };

  test('Resolves relative and absolute specifiers against the module', () => {
    assert.strictEqual(resolveSpecifier('./a.js', 'https://example.com/js/main.js', importMap), 'https://example.com/js/a.js');
    assert.strictEqual(resolveSpecifier('https://cdn.example/x.js', 'https://example.com/', importMap), 'https://cdn.example/x.js');
  });

  test('Resolves bare specifiers through the import map, including prefixes', () => {
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/js/main.js', importMap), 'https://example.com/vendor/lib.js');
    assert.strictEqual(resolveSpecifier('pkg/sub.js', 'https://example.com/js/main.js', importMap), 'https://example.com/vendor/pkg/sub.js');
  });

  test('Returns `null` for bare specifiers without a mapping', () => {
    assert.strictEqual(resolveSpecifier('unknown', 'https://example.com/', importMap), null);
  });

  test('Remaps URL-like specifiers', () => {
    const map = { imports: { '/js/a.js': '/js/a.v2.js' }, urlBase: 'https://example.com/' };
    assert.strictEqual(resolveSpecifier('./a.js', 'https://example.com/js/main.js', map), 'https://example.com/js/a.v2.js');
  });

  test('Applies the most specific matching scope, then falls back', () => {
    const map = {
      imports: { lib: '/vendor/lib.js', other: '/vendor/other.js' },
      scopes: { '/legacy/': { lib: '/vendor/lib-v1.js' }, '/legacy/old/': { lib: '/vendor/lib-v0.js' } },
      urlBase: 'https://example.com/',
    };
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/legacy/a.js', map), 'https://example.com/vendor/lib-v1.js');
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/legacy/old/a.js', map), 'https://example.com/vendor/lib-v0.js');
    assert.strictEqual(resolveSpecifier('other', 'https://example.com/legacy/a.js', map), 'https://example.com/vendor/other.js');
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/js/main.js', map), 'https://example.com/vendor/lib.js');
  });

  test('Merges import maps, keeping the first rule for a specifier', () => {
    const urlBase = 'https://example.com/';
    const merged = mergeImportMaps([
      { imports: { app: '/app.js', './a.js': '/a-v1.js' }, scopes: { '/legacy/': { lib: '/lib-v1.js' } } },
      { imports: { app: '/app-v2.js', '/a.js': '/a-v2.js', lib: '/lib.js' }, scopes: { 'legacy/': { lib: '/lib-v2.js', util: '/util-v1.js' } } },
    ], urlBase);
    const resolve = (specifier, referrer = urlBase) => resolveSpecifier(specifier, referrer, merged);
    assert.strictEqual(resolve('app'), 'https://example.com/app.js');
    assert.strictEqual(resolve('./a.js'), 'https://example.com/a-v1.js');
    assert.strictEqual(resolve('lib'), 'https://example.com/lib.js');
    assert.strictEqual(resolve('lib', 'https://example.com/legacy/x.js'), 'https://example.com/lib-v1.js');
    assert.strictEqual(resolve('util', 'https://example.com/legacy/x.js'), 'https://example.com/util-v1.js');
  });

  test('Lets a later scope replace an earlier one for the same URL', () => {
    const map = { scopes: { '/legacy/': { lib: '/v1.js' }, 'legacy/': { lib: '/v2.js' } }, urlBase: 'https://example.com/' };
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/legacy/a.js', map), 'https://example.com/v2.js');
  });

  test('Matches prefixes only for bare specifiers and special URLs', () => {
    const map = { imports: { 'data:text/': '/prefix/', 'data:text/javascript,1': '/one.js', 'https://cdn.example/': '/cdn/' }, urlBase: 'https://example.com/' };
    assert.strictEqual(resolveSpecifier('data:text/javascript,2', 'https://example.com/', map), 'data:text/javascript,2');
    assert.strictEqual(resolveSpecifier('data:text/javascript,1', 'https://example.com/', map), 'https://example.com/one.js');
    assert.strictEqual(resolveSpecifier('https://cdn.example/x.js', 'https://example.com/', map), 'https://example.com/cdn/x.js');
  });

  test('Returns `null` for invalid or blocked mappings, without throwing', () => {
    const urlBase = 'https://example.com/';
    assert.strictEqual(resolveSpecifier('lib', urlBase, { imports: { lib: null }, urlBase }), null);
    assert.strictEqual(resolveSpecifier('lib', urlBase, { imports: { lib: 42 }, urlBase }), null);
    assert.strictEqual(resolveSpecifier('lib', urlBase, { imports: { lib: 'bare-target' }, urlBase }), null);
    assert.strictEqual(resolveSpecifier('pkg/a.js', urlBase, { imports: { 'pkg/': '/vendor/pkg' }, urlBase }), null);
    assert.strictEqual(resolveSpecifier('pkg/../../x.js', urlBase, { imports: { 'pkg/': '/vendor/pkg/' }, urlBase }), null);
    for (const map of [{ imports: 'lib' }, { imports: [] }, { scopes: { '/': null } }, null, 'map']) {
      assert.strictEqual(resolveSpecifier('lib', urlBase, map && { ...map, urlBase }), null, JSON.stringify(map));
    }
    // An invalid scope invalidates the whole map, its valid `imports` included
    assert.strictEqual(resolveSpecifier('lib', urlBase, { imports: { lib: '/lib.js' }, scopes: { '/x/': 'nope' }, urlBase }), null);
    // A blocked mapping doesn’t fall back to a less specific one
    assert.strictEqual(resolveSpecifier('lib', 'https://example.com/a/b.js', { imports: { lib: '/lib.js' }, scopes: { '/a/': { lib: null } }, urlBase }), null);
  });
});

describe('`parseSrcset()`', () => {
  test('Returns candidate URLs, including ones with commas', () => {
    assert.deepStrictEqual(
      parseSrcset('https://cdn.example/c_fill,w_400/a.jpg 400w, https://cdn.example/c_fill,w_800/a.jpg 800w'),
      ['https://cdn.example/c_fill,w_400/a.jpg', 'https://cdn.example/c_fill,w_800/a.jpg'],
    );
    assert.deepStrictEqual(parseSrcset('a.jpg 1x,b.jpg 2x'), ['a.jpg', 'b.jpg']);
    // Per HTML, a comma only ends a URL when followed by whitespace or at its end
    assert.deepStrictEqual(parseSrcset('a.jpg,b.jpg 2x'), ['a.jpg,b.jpg']);
  });
});