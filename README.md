# Perfylactic, a Web Performance Checker

[![npm version](https://img.shields.io/npm/v/perfylactic.svg)](https://www.npmjs.com/package/perfylactic) [![Test status](https://github.com/j9t/perfylactic/workflows/Tests/badge.svg)](https://github.com/j9t/perfylactic/actions) [![Socket](https://badge.socket.dev/npm/package/perfylactic)](https://socket.dev/npm/package/perfylactic) <!-- [![GitHub Sponsors](https://badgen.net/static/Support/Open%20Source/cyan)](https://github.com/sponsors/j9t) --> [![Releases limited in December—consider supporting the maintainer](https://badgen.net/static/Releases%20limited%20in%20December/Maintainer%20is%20underfunded/red)](https://github.com/sponsors/j9t)

Perfylactic is a web performance tool that takes a URL, fetches the page and everything it references—style sheets, scripts, fonts, images, icons, and what those reference in turn—and checks how well all of it is minified, compressed, and cached. It minifies every HTML, CSS, JS, JSON, and SVG resource (inline code included), compresses it with Brotli at a common default level, and reports the bytes that would actually be saved over the network.

That matters, as compression changes the picture: Minification that saves 40% of a file’s raw size may save far less once the file is compressed—and a server using Gzip, or Brotli at a low level, may leave more on the table than a minifier.

By default, Perfylactic finds references by reading the page’s code, which is fast and needs nothing but Node.js. For pages that load resources through JavaScript, [browser mode](#browser-mode) loads the page in headless Chrome to see what it actually requests.

## Example Report

```shell
$ npx perfylactic example.com
https://example.com/
6 resources, analyzed in 0.7 s

        Resources  Transferred   Decoded  Potential savings
HTML            1       1.5 kB    7.3 kB      723 B (47.8%)
CSS             1      11.7 kB   34.9 kB     6.0 kB (51.6%)
JS              1      18.0 kB   82.9 kB     8.7 kB (48.5%)
Images          3      27.1 kB   27.1 kB    15.0 kB (55.3%)
Total           6      58.3 kB  152.3 kB    30.5 kB (52.3%)
Potential savings: transfer sizes when minified and compressed with Brotli at level 5
Includes 1 resource (50 B) referenced only from CSS (loaded only where pages use them)

First-party resources
/favicon.ico (image)
  error    compression   Served uncompressed (15.0 kB); compressing with Brotli would save 15.0 kB (99.9%)
  warning  caching       No `Cache-Control: max-age`, `Expires`, or validators—browsers may not cache it at all
/media/team.jpg (image)
  warning  images        Carries 12.0 kB (99.9%) of metadata (Exif, XMP, comments, and the like); keep orientation and color profile when stripping it
  notice   images        Served as JPEG (12.0 kB) although the request accepted AVIF and WebP, which are typically 25–50% smaller
/js/app.4f9c2a1e.js (JS)
  warning  minification  Minifying would save 31.9 kB (38.4%) uncompressed, or 5.7 kB (38.3%) with Brotli
  warning  caching       URL looks fingerprinted, but is cached for only 10 minutes; consider `Cache-Control: max-age=31536000, immutable`
  notice   compression   Served with Brotli at a lower level (18.0 kB); level 5, a common default, would save 3.0 kB (16.7%)
/css/default.css (CSS)
  warning  minification  Minifying would save 14.7 kB (42.0%) uncompressed, or 3.9 kB (40.6%) with Brotli
  notice   compression   Served with Brotli at a lower level (11.7 kB); level 5, a common default, would save 2.2 kB (18.8%)
/ <style>, line 6 (CSS)
  notice   minification  Minifying would save 4.6 kB (65.4%) uncompressed; part of the page’s figures

Summary: 1 error, 5 warnings, 4 notices, potential savings of 30.5 kB (52.3% of 58.3 kB)
Run with `--commands` for commands that address some of these findings
```

Findings are grouped by resource, the most severe and most rewarding first, with first- and third-party resources in sections of their own. Where measurable, a finding states what fixing it would save.

## Usage

### CLI

```shell
npx perfylactic [options] <url…>
```

Pass one or more URLs; `https://` is assumed where no scheme is given. Each page gets its own report.

| Option | Description |
| --- | --- |
| `--json`, `-j` | Print the report as JSON (an array for more than one URL) |
| `--resources`, `-r` | Also list every resource, not only those with findings, and what was skipped |
| `--commands` | Also list commands that address findings (see [“Commands”](#commands)) |
| `--quiet`, `-q` | Print only the summary table and finding counts |
| `--only <check>`, `-o` | Run only this check (repeatable) |
| `--skip <check>`, `-s` | Skip this check (repeatable) |
| `--fail-on <severity>`, `-f` | Exit with status 1 on first-party findings of this severity or worse: `error` (default), `warning`, `notice`, or `none` |
| `--min-savings <minimum>`, `-m` | Ignore savings per resource below this many bytes, this percentage, or both, e.g., `512`, `1%`, or `512,1%` (default: `1024,2%`) |
| `--encoding <encoding>`, `-e` | Encoding to measure potential savings with: `br` (default), `zstd`, or `gzip` |
| `--browser`, `-b` | Load the page in headless Chrome to see what it actually requests (see [browser mode](#browser-mode)) |
| `--viewport <size>` | Browser viewport as `<width>x<height>`, optionally `@<pixel ratio>`, e.g., `412x823@1.75` (default: `1350x940@1`; implies `--browser`) |
| `--skip-third-party`, `-t` | Don’t fetch resources from other sites (they’re listed as skipped) |
| `--first-party-host <host>`, `-p` | Treat this host as first-party, e.g., a CDN; `.example.net` includes subdomains (repeatable) |
| `--header <header>`, `-H` | Send an additional request header, e.g., `Cookie: consent=1`, to the URL’s first-party hosts only (repeatable; see [“Limitations”](#limitations)) |
| `--user-agent <string>`, `-u` | Send this user agent instead of the default (Chrome’s, plus “Perfylactic”) |
| `--concurrency <number>`, `-n` | Maximum parallel requests (default: 8) |
| `--timeout <seconds>` | Time limit per request (default: 30) |
| `--max-resources <number>` | Stop fetching after this many resources (default: 250) |
| `--config <path>`, `-c` | Path to a config file (defaults to `perfylactic.config.js` in the working directory, if present) |
| `--help`, `-h` | Show usage information |
| `--version`, `-v` | Show the version |

The exit code is `1` if a page couldn’t be fetched or responds with an error status, or if it has first-party findings at or above the `--fail-on` severity—errors, by default. Third-party findings never fail a run, as they’re usually outside the site’s control. That makes Perfylactic usable as a gate in CI, e.g., against a staging deployment: `npx perfylactic --fail-on warning staging.example.com`.

Resources on the page’s host and its subdomains count as first-party (`www.` aside, so `static.example.com` belongs to `www.example.com`). A CDN on another domain doesn’t—name it with `--first-party-host` to have its findings count.

Large texts are minified on worker threads. `PERFYLACTIC_WORKERS` overrides their number (`0` or `1` minifies on the main thread).

### Commands

```shell
npx perfylactic --commands example.com
```

With `--commands`, the report ends with commands that address first-party findings, one per kind of resource:

| Findings | Command |
| --- | --- |
| Unminified HTML, inline code included | `npx html-minifier --zero` |
| Unminified CSS | `npx lightningcss-cli --minify in.css -o out.css` |
| Unminified JS | `npx terser in.js -c -m -o out.js` (with `--module` for modules) |
| Unminified SVG | `npx image-guard --svg` (which also compresses other images) |
| TrueType and OpenType fonts | `woff2_compress in.ttf` (from [Google’s WOFF2 tools](https://github.com/google/woff2), not on npm) |
| Image metadata | `npx image-guard` (which keeps files that wouldn’t get smaller) |

Perfylactic only knows URLs, not your files, so treat the commands as starting points. HTML Minifier and Image Guard work in place, on the current directory and its subdirectories: Run them on build output or a copy, and preview changes with `--dry`. If your site has a build process, minifying there is usually the better fix.

`--commands` has no effect with `--json` or `--quiet`. Findings that need server configuration, like compression and caching, get no command; neither do WOFF and EOT fonts, which are best converted from their TrueType or OpenType originals.

### Browser Mode

```shell
npm i -D playwright-core
npx perfylactic --browser example.com
```

With `--browser` (or `browser: true` in the API and the config file), Perfylactic loads the page in headless Chrome and records the GET requests it makes until the network goes quiet. It then fetches and measures those resources as without the browser, so figures mean the same in both modes. If the network doesn’t go quiet within the timeout, only the requests made by then are included. Compared to reading the code, this…

* …includes what scripts load (client-side rendered content, embeds, dynamic imports);
* …includes only the CSS fonts and images the page uses (rather than every `url()` and `unicode-range` subset);
* …includes the `srcset` candidates the browser picks for the viewport (rather than the fallback).

Browser mode needs [Playwright](https://playwright.dev/)’s `playwright-core` (or `playwright`) installed alongside Perfylactic. It uses the installed Chrome, else Playwright’s own Chromium (`npx playwright install chromium`).

The viewport defaults to 1350 × 940 pixels at a pixel ratio of 1, like Lighthouse’s desktop setting. To see what a phone loads, pass a phone’s viewport and pixel ratio, e.g., `--viewport 412x823@1.75`. Inline code is still taken from the HTML as served, before scripts run.

### Config File

For settings that should apply on every run, add a `perfylactic.config.js` to the working directory (or point `--config` at one elsewhere, under any name). It takes the [programmatic options](#programmatic-use), plus `failOn`:

```js
// perfylactic.config.js
export default {
  failOn: 'warning',
  firstPartyHosts: ['d1234.cloudfront.net'],
  skip: ['protocol'],
  thresholds: { minSavings: 2048 },
  checks: [] // custom checks, see below
};
```

List flags (`--only`, `--skip`, `--first-party-host`, `--header`) add to the config file’s lists; all other flags override its values.

### Programmatic Use

Install Perfylactic in your project, e.g., via `npm i -D perfylactic`, then:

```js
import { analyze } from 'perfylactic';

const report = await analyze('https://example.com/', { skip: ['protocol'] });
console.log(report.summary.potential, report.findings);
```

`analyze()` takes these options, all optional, shown with their defaults:

```js
{
  checks: [],               // custom checks to run along with the built-in ones
  only: [],                 // IDs of the checks to run (all, if empty)
  skip: [],                 // IDs of the checks to skip
  thirdParty: true,         // set to `false` to not fetch resources from other sites
  firstPartyHosts: [],      // hosts to treat as first-party; `.example.net` includes subdomains
  headers: {},              // additional request headers, sent to first-party hosts only
  userAgent: '…',           // Chrome’s user agent, plus “Perfylactic/<version>”
  timeout: 30000,           // per request, in milliseconds
  concurrency: 8,           // parallel requests
  maxResources: 250,        // resources to fetch at most
  maxBytes: 33554432,       // largest response to accept (32 MiB)
  referenceEncoding: 'br',  // `br`, `zstd`, or `gzip`, to measure savings with
  minifiers: {},            // replacements for built-in minifiers, by kind (see below)
  browser: false,           // set to `true` for browser mode (needs `playwright-core`)
  viewport: { width: 1350, height: 940, deviceScaleFactor: 1 },  // browser mode only
  thresholds: {
    minSavings: 1024,             // bytes; smaller savings aren’t reported
    minSavingsRatio: 0.02,        // smaller relative savings aren’t reported either
    compressMinSize: 1024,        // smaller text isn’t flagged for being uncompressed
    versionedMaxAge: 2592000,     // fingerprinted URLs cached shorter get flagged (30 days, in seconds)
    modernImageMinSize: 10240     // JPEG, PNG, and GIF images from this size on get a format notice
  }
}
```

`analyze()` resolves to a report:

```js
{
  url,                // the URL as requested
  urlFinal,           // the URL after redirects
  date,               // when the analysis started (ISO 8601)
  duration,           // how long it took (milliseconds)
  tool,               // `{ name, version }`
  referenceEncoding,
  mode,               // `static` or `browser`
  viewport,           // in browser mode
  thresholds,         // the thresholds used, defaults included
  summary,            // totals: `resources`, `transfer`, `decoded`, `potential`, `failed`, `skipped`,
                      // `firstParty`, `thirdParty`, `conditional`, `kinds`, and finding counts
  findings,           // [{ check, severity, url, label, firstParty, message, savings, details }, …]
  resources,          // every resource with its headers and `bytes`, inline code included;
                      // one ending up at the same URL as another names that one as `sameAs`
  skipped,            // [{ url, reason, firstParty, referrers }, …]
  checkErrors         // present if a check threw: [{ check, url, message }, …], `url` for resource checks
}
```

`analyze()` rejects with an error whose `inputError` is `true` if the URL isn’t HTTP(S) or the page can’t be fetched at all, or if an option is invalid. A page that responds with an error status is still reported, with a `requests` finding. TypeScript declarations are included.

### Custom Checks

A check is an object with an `id` and a `resource()` function, called for each resource (inline code included), a `page()` function, called once, or both. Each returns nothing, a finding, or an array of findings, synchronously or as a promise:

```js
// perfylactic.config.js
export default {
  checks: [
    {
      id: 'heavy-images',
      description: 'Images stay below 200 kB',
      resource(resource) {
        if (resource.kind === 'image' && resource.bytes?.transfer > 200_000) {
          return { severity: 'warning', message: 'Heavier than 200 kB', savings: resource.bytes.transfer - 200_000 };
        }
      }
    },
    {
      id: 'request-count',
      page({ resources }) {
        const count = resources.filter(resource => !resource.inline).length;
        if (count > 100) return { severity: 'notice', message: `${count} requests` };
      }
    }
  ]
};
```

A finding takes a `message` and optionally a `severity` (`error`, `warning`—the default—or `notice`), `savings` in bytes, and `details`. A page check’s finding is about the page unless it names a `resource` (or a `url`). Both functions receive a context as their last argument:

| Property | Description |
| --- | --- |
| `page`, `urlPage` | The page’s resource, and its URL |
| `resources` | All resources, in discovery order |
| `options`, `thresholds`, `referenceEncoding` | The run’s settings |
| `body(resource)` | The decoded response body, as a `Buffer` |
| `text(resource)` | The body as text (for text resources and inline code) |
| `fetch(url)` | Fetches a URL with the run’s client; resolves to `{ status, headers, body, … }` or `{ error }` |
| `isSignificant(savings, whole)` | Whether savings are positive and clear both minimum thresholds |

The built-in checks follow the same contract—see `src/checks/` for examples. A check that throws doesn’t end the run; its error is reported under `checkErrors`.

#### Custom Minifiers

The `minifiers` option replaces the minifier for a kind—`html`, `html-fragment` (inline SVG), `css`, `css-declarations` (`style` attributes), `js`, `json`, or `svg`—with a function that takes the text and `{ module, url }`, and returns the minified text (or a promise of it). This way you can measure with the minifier your build uses:

```js
import { transform } from 'esbuild';

const report = await analyze('https://example.com/', {
  minifiers: {
    js: async (text, { module }) => (await transform(text, { minify: true, format: module ? 'esm' : undefined })).code
  }
});
```

Custom minifiers run on the main thread, as functions can’t be passed to worker threads.

## Checks

| Check | Flags |
| --- | --- |
| `requests` | References that fail to load (a warning rather than an error for CSS `url()` references, which browsers only request where a rule applies, and for the default `/favicon.ico`), and redirects |
| `compression` | Compressible resources served uncompressed, with a weaker encoding (Gzip rather than Brotli), or at a level below a common default; already-compressed formats (WOFF2, JPEG, …) served with HTTP compression anyway; compressed responses without `Vary: Accept-Encoding` |
| `minification` | HTML, CSS, JS, JSON, and SVG that minification would make significantly smaller after compression; inline code (`style` and `script` elements, `style` attributes, `svg` elements) is pointed out, too |
| `caching` | Subresources without `Cache-Control: max-age` or `Expires`, with `no-store`, revalidated without validators, or fingerprinted but cached for less than 30 days |
| `fonts` | Fonts in WOFF, TrueType, OpenType, or EOT format rather than WOFF2 |
| `images` | Metadata (Exif, XMP, IPTC, comments) in JPEG, PNG, and WebP images, measured; JPEG, PNG, and GIF images from 10 kB on, which AVIF or WebP would likely make smaller |
| `duplicates` | The same content downloaded under more than one URL |
| `source-maps` | Source maps embedded in CSS or JS (which every visitor downloads), and referenced ones that are public or missing |
| `protocol` | Origins that serve over plain HTTP, or over HTTP/1.1 only (checked via TLS ALPN) |

Findings are meant to be worth acting on. Savings from compression, minification, and image metadata are flagged when they reach 1 kB and 2% of the resource (adjustable with `--min-savings`); that keeps already-optimized files quiet, as tools never agree on them exactly. What costs every visit—missing caching, redirects, failed requests, legacy font formats—is flagged at any size. The summary’s potential savings count everything, as small savings can add up.

Severities: An **error** is something to fix (like uncompressed text), a **warning** something likely worth fixing, a **notice** something to know or consider (like a compression level below a common default, which may be a deliberate trade for CPU).

## How It Works

Perfylactic:

1. …**fetches** the page the way a current browser would, sending its `Accept` and `Accept-Encoding` headers (Gzip, Deflate, Brotli, and Zstandard) along with a Chrome user agent that names Perfylactic. Responses are read before content decoding, so the transfer size is the number of bytes actually sent (excluding headers).

2. …**discovers** what the page references without running scripts: style sheets, scripts, preloads, icons, images, video posters, and the `@import` rules and `url()` values in CSS (including inline CSS and `style` attributes). Static imports of JavaScript modules are followed, through import maps. `base` elements are honored; `template` contents and `nomodule` scripts are ignored. For a page that names no icon, `/favicon.ico` is fetched, as browsers do (in browser mode, too). References that redirect to the same URL count as one resource. Of a responsive image, only the candidate browsers fall back to is fetched—a `picture` element’s first `source`, or an `img` element’s `src`—and of an `@font-face` rule, only the first source in a supported format. In [browser mode](#browser-mode), the requests the page makes in headless Chrome take the place of all this.

3. …**measures** every text resource: its size as text, minified, and compressed at a common default level of the reference encoding—Brotli at level 5 (Apache’s default), Zstandard at level 3 (the library’s), Gzip at level 6 (zlib’s and Apache’s). Precompressing static files at higher levels (like Brotli at level 11) can save another 5–15%, which Perfylactic doesn’t count. Minification uses [HTML Minifier](https://github.com/j9t/html-minifier) (`comprehensive` preset) for HTML, [Lightning CSS](https://lightningcss.dev/) for CSS, [Terser](https://terser.org/) for JavaScript, and [SVGO](https://svgo.dev/) for SVG. Identical content is measured once.

4. …**computes** each resource’s potential savings as its transfer size minus the smallest size measured—minified and compressed, compressed only, or, where compression doesn’t help, uncompressed. Findings need savings that clear both minimums per resource (see `--min-savings`); the summary adds up all savings. What other checks find (image metadata, duplicate downloads) overlaps with these figures, so it’s stated with those findings only.

5. …**runs the checks** on the measured resources.

Page totals don’t count inline code separately, as it’s part of the page: HTML Minifier minifies inline CSS, JS, JSON, and SVG along with the markup.

### Limitations

By default, Perfylactic analyzes what a page references, not what a browser ends up loading:

* **Script-loaded resources aren’t seen.** What a page only requests by running JavaScript (beyond static module imports)—lazy-loaded images, client-side rendered content, third-party embeds—doesn’t show up. For pages built in the browser, that can be most of it.
* **CSS references are conditional.** A font is only requested where text uses it (and, with `unicode-range`, needs it), and an image in a `url()` only where a rule using it applies. Perfylactic fetches and checks them all; the report states how much of the total they make up.
* **Responsive images are represented by one candidate.** Which `srcset` candidate a browser picks depends on the viewport and pixel density; Perfylactic checks the fallback.
* **Embedded documents aren’t followed.** What `iframe`, `object`, and `embed` elements load—the documents themselves and what those reference—doesn’t show up.

[Browser mode](#browser-mode) addresses all four. It has limitations of its own, though:

* **Only what loads without interaction is seen.** The page isn’t scrolled or clicked, so images lazy-loaded further down, and whatever loads on interaction, don’t show up—as in Lighthouse.
* **Resources are fetched twice.** Perfylactic measures its own requests, not the browser’s, so what a server sends only to that browser session (after setting cookies, say) may differ. Requests other than GET are left out.

Either way:

* **Servers may treat Perfylactic differently.** Some block automated requests, or vary what they serve by user agent or cookie; `--header` and `--user-agent` help where allowed. As headers may carry credentials, they go only to hosts first-party to the URL as given (checked on every request, redirects included), and never from HTTPS to plain HTTP; name other hosts, like the one a page redirects to, with `--first-party-host`. In browser mode, Chrome refuses some headers, like `Host`; a run with one of them fails.
* **Measuring takes time.** Most pages take a few seconds at most; pages with megabytes of JavaScript take longer.

## Working on Perfylactic

Note: This section assumes working with dependencies installed (`npm i`).

### Tests

```shell
npm test
```

Runs the type tests (`tsc`, against `test/types.test.ts`) and then the suites in `test/`: `discover.test.js` (finding references and inline code in HTML, CSS, and JS), `classify.test.js` (resource kinds, URLs, cache lifetimes), `analyze.test.js` (the checks, end to end against a local server, and the options), `pool.test.js` (the minifiers and their workers), `browser.test.js` (browser mode, skipped where no browser is available), and `cli.test.js` (the command line, its output, and exit codes). The local test server and fixtures live in `test/helpers.js`.

`npm run lint` (or `lint:fix`) covers the rest.

### Layout

```text
bin/
  perfylactic.js       Executable entry point—wiring only

src/
  index.js             Public API (re-exports only)
  analyze.js           The engine: fetching, measuring, running checks, summarizing

  checks/              The built-in checks, one per file, registered in `index.js`

  lib/                 Engine internals
    fetch.js           The HTTP client (wire bytes, decoding, redirects, ALPN)
    browser.js         Browser mode: the requests a page makes in headless Chrome
    discover-html.js   References and inline code in HTML (step 2)
    discover-css.js    References in CSS
    discover-js.js     Static module imports
    kinds.js           What a resource is
    measure.js         Minified and compressed sizes (steps 3 and 4)
    minify.js          The built-in minifiers
    compress.js        The encodings and their levels
    errors.js          Errors that are the user’s to fix
    pool.js            Worker threads for minification
    references.js      How resources were referenced
    text.js            Decoding bodies to text
    urls.js            Resolving and classifying URLs
    format.js          Byte figures and plurals

  cli/                 CLI internals
    options.js         Flags, config file, run settings
    commands.js        Commands that address findings
    render.js          Everything that reaches the terminal
```

***

You might like some of my other work:

* Optimization tools: [hihtml](https://github.com/j9t/hihtml) · [HTML Minifier](https://github.com/j9t/html-minifier) · [CSS Dedup](https://github.com/j9t/css-dedup) · [Image Guard](https://github.com/j9t/image-guard) · [more](https://github.com/j9t?tab=repositories)
* Defense tools: [AWAGAM TLD, Domain, and URL Blocker](https://iadefensa.com/solutions/awagam-chromium/) · [Middleman Alerter](https://iadefensa.com/solutions/middleman-alerter-chromium/) · [New Tab Traffic Randomizer](https://iadefensa.com/solutions/new-tab-traffic-randomizer-chromium/) · [Searcher](https://iadefensa.com/solutions/searcher-chromium/) · [more](https://iadefensa.com/solutions/)
* Resources for quality web development: [Articles](https://meiert.com/topics/development/) · [Books](https://meiert.com/topics/books/) · [News](https://dxsrc.org/) · [Terminology](https://webglossary.info/)