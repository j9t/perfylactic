// The engine: fetches a URL and everything it references, measures each
// resource, and runs the checks over the result

import { builtInChecks } from './checks/index.js';
import { VIEWPORT_DEFAULT, observePage } from './lib/browser.js';
import { ENCODINGS } from './lib/compress.js';
import { discoverCSS } from './lib/discover-css.js';
import { discoverHTML } from './lib/discover-html.js';
import { discoverModuleImports, mergeImportMaps, resolveSpecifier } from './lib/discover-js.js';
import { inputError } from './lib/errors.js';
import { USER_AGENT, createClient } from './lib/fetch.js';
import { classify, isCompressible, isText } from './lib/kinds.js';
import { bestSize, measureBinary, measureText } from './lib/measure.js';
import { VIA_FAVICON, isConditional } from './lib/references.js';
import { defaultMinifiers, minifyText } from './lib/minify.js';
import { POOL_MIN_SIZE, createPool } from './lib/pool.js';
import { decodeText } from './lib/text.js';
import { isFirstParty, resolveURL } from './lib/urls.js';
import pkg from '../package.json' with { type: 'json' };

export const SEVERITIES = ['error', 'warning', 'notice'];

const KIND_ORDER = ['html', 'css', 'js', 'json', 'svg', 'xml', 'text', 'font', 'image', 'media', 'other'];

export const DEFAULT_THRESHOLDS = {
  // Savings below either aren’t worth a finding
  minSavings: 1024,
  minSavingsRatio: 0.02,
  // Text smaller than this may not be worth compressing
  compressMinSize: 1024,
  // Fingerprinted URLs cached for less than this get flagged (seconds)
  versionedMaxAge: 30 * 86400,
  // JPEG, PNG, and GIF images from this size on get an AVIF/WebP notice
  modernImageMinSize: 10 * 1024,
};

export const DEFAULT_OPTIONS = {
  checks: [],
  only: [],
  skip: [],
  thirdParty: true,
  firstPartyHosts: [],
  headers: {},
  userAgent: USER_AGENT,
  timeout: 30000,
  concurrency: 8,
  maxResources: 250,
  maxBytes: 32 * 1024 * 1024,
  referenceEncoding: 'br',
  minifiers: {},
  thresholds: {},
  browser: false,
  viewport: VIEWPORT_DEFAULT,
};

function resolveOptions(options = {}) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  settings.thresholds = { ...DEFAULT_THRESHOLDS, ...options.thresholds };
  settings.minifiers = { ...defaultMinifiers, ...options.minifiers };
  settings.headers = Object.fromEntries(Object.entries(settings.headers).map(([name, value]) => [name.toLowerCase(), value]));

  // Zero or negative concurrency would leave every request waiting forever
  for (const name of ['concurrency', 'maxResources', 'maxBytes']) {
    if (!Number.isInteger(settings[name]) || settings[name] < 1) throw inputError(`\`${name}\` needs a positive integer, not \`${settings[name]}\``);
  }
  if (!Number.isFinite(settings.timeout) || settings.timeout <= 0) throw inputError(`\`timeout\` needs a positive number, not \`${settings.timeout}\``);
  for (const [name, value] of Object.entries(settings.thresholds)) {
    if (typeof value !== 'number' || !(value >= 0)) throw inputError(`\`thresholds.${name}\` needs a number of at least 0, not \`${value}\``);
  }

  const { width, height, deviceScaleFactor } = settings.viewport ?? {};
  if (![width, height, deviceScaleFactor].every(value => Number.isFinite(value) && value > 0)) {
    throw inputError('Invalid viewport: it needs a positive `width`, `height`, and `deviceScaleFactor`');
  }

  if (!ENCODINGS.includes(settings.referenceEncoding)) {
    throw inputError(`Unknown reference encoding \`${settings.referenceEncoding}\` (use ${ENCODINGS.map(encoding => `\`${encoding}\``).join(', ')})`);
  }

  const checks = [...builtInChecks, ...settings.checks];
  const ids = new Set();
  for (const check of checks) {
    if (!check?.id || (typeof check.resource !== 'function' && typeof check.page !== 'function')) {
      throw inputError(`Invalid check ${check?.id ? `\`${check.id}\`` : JSON.stringify(check)}: a check needs an \`id\` and a \`resource()\` or \`page()\` function`);
    }
    if (ids.has(check.id)) throw inputError(`Duplicate check ID \`${check.id}\``);
    ids.add(check.id);
  }
  for (const id of [...settings.only, ...settings.skip]) {
    if (!ids.has(id)) throw inputError(`Unknown check \`${id}\` (available: ${[...ids].join(', ')})`);
  }
  settings.checks = checks.filter(check => (!settings.only.length || settings.only.includes(check.id)) && !settings.skip.includes(check.id));

  return settings;
}

// Checks may throw anything, `null` included
function messageOf(err) {
  return err instanceof Error ? err.message : String(err);
}

function sumBytes(resources, key) {
  return resources.reduce((total, resource) => total + (resource.bytes?.[key] ?? 0), 0);
}

function tally(resources) {
  return {
    resources: resources.length,
    transfer: sumBytes(resources, 'transfer'),
    decoded: sumBytes(resources, 'decoded'),
    potential: sumBytes(resources, 'potential'),
  };
}

function summarize(resources, skipped, findings) {
  const fetched = resources.filter(resource => !resource.inline && !resource.sameAs);
  const measured = fetched.filter(resource => !resource.error);
  const kinds = {};
  for (const kind of KIND_ORDER) {
    const ofKind = measured.filter(resource => resource.kind === kind);
    if (ofKind.length) kinds[kind] = tally(ofKind);
  }
  return {
    ...tally(measured),
    failed: fetched.length - measured.length,
    skipped: skipped.length,
    firstParty: tally(measured.filter(resource => resource.firstParty)),
    thirdParty: tally(measured.filter(resource => !resource.firstParty)),
    conditional: tally(measured.filter(isConditional)),
    kinds,
    findings: Object.fromEntries(SEVERITIES.map(severity => [severity, findings.filter(finding => finding.severity === severity).length])),
  };
}

export async function analyze(url, options = {}) {
  const settings = resolveOptions(options);
  const urlPage = resolveURL(url);
  if (!urlPage) throw inputError(`Not an HTTP(S) URL: ${url}`);

  // Configured headers may carry credentials: first-party hosts only, and no downgrade to HTTP
  const sendsHeaders = target => isFirstParty(target, urlPage, settings.firstPartyHosts)
    && !(urlPage.startsWith('https:') && target.startsWith('http:'));

  const started = Date.now();
  const client = createClient({ ...settings, sendsHeaders });
  const resources = [];
  const byURL = new Map();
  const skipped = [];
  const skippedByURL = new Map();
  const bodies = new WeakMap();
  const texts = new WeakMap();
  const measurements = new Map();
  const pending = [];
  let importMap = null;
  let observed = null;
  // First-party means related to where the page ends up after redirects
  let urlSite = urlPage;

  const ref = settings.referenceEncoding;

  // Built-in minifiers run large texts on the pool; custom ones can’t travel there
  const pool = createPool();
  function minifierFor(key, context) {
    const minifier = settings.minifiers[key];
    if (!minifier) return undefined;
    const pooled = pool.size && minifier === defaultMinifiers[key];
    return text => pooled && text.length >= POOL_MIN_SIZE ? pool.run(key, text, context) : minifyText(text, minifier, context);
  }

  // The reference encoding, plus the served one to compare levels with
  const encodingsFor = encoding => ENCODINGS.includes(encoding) && encoding !== ref ? [ref, encoding] : [ref];

  // Identical text (the same library under two URLs) is measured once
  function measureCached(text, kind, extra = {}) {
    const encodings = encodingsFor(extra.encoding);
    const key = `${kind}\0${extra.module ? 'module' : ''}\0${encodings}\0${extra.parts ? extra.parts.join('\0') : text}`;
    if (!measurements.has(key)) {
      measurements.set(key, measureText(text, {
        minify: minifierFor(extra.minifier ?? kind, { module: extra.module, url: extra.url }),
        parts: extra.parts,
        encodings,
      }));
    }
    return measurements.get(key);
  }

  function enqueue(reference, base, from, via, { hint, module, alternative } = {}) {
    const target = resolveURL(reference, base);
    if (!target) return;
    const referrers = [{ url: from, via }];

    // An alternative gets fetched after all once something references it directly
    const skippedEarlier = skippedByURL.get(target);
    if (skippedEarlier?.alternative && !alternative) {
      skipped.splice(skipped.indexOf(skippedEarlier), 1);
      skippedByURL.delete(target);
      referrers.unshift(...skippedEarlier.referrers);
    }

    const known = byURL.get(target) ?? skippedByURL.get(target);
    if (known) {
      known.referrers.push(...referrers);
      return;
    }

    const firstParty = isFirstParty(target, urlSite, settings.firstPartyHosts);
    const reason = alternative ?? (hint === 'media' ? 'media file'
      : !firstParty && !settings.thirdParty ? 'third-party resource'
        : resources.filter(resource => !resource.inline).length >= settings.maxResources ? `limit of ${settings.maxResources} resources reached`
          : null);
    if (reason) {
      const entry = { url: target, reason, firstParty, referrers, ...(alternative && { alternative: true }) };
      skipped.push(entry);
      skippedByURL.set(target, entry);
      return;
    }

    const resource = { url: target, firstParty, referrers };
    byURL.set(target, resource);
    resources.push(resource);
    pending.push(load(resource, { hint, module }));
  }

  function addInline(page, item) {
    const resource = {
      url: page.url,
      inline: true,
      kind: item.kind,
      label: item.line ? `${item.label}, line ${item.line}` : item.label,
      firstParty: page.firstParty,
      ...(item.module && { module: true }),
    };
    resources.push(resource);
    texts.set(resource, item.parts ? item.parts.join('') : item.text);
    pending.push(measureCached(item.text, item.kind, { minifier: item.minifier, module: item.module, parts: item.parts }).then(bytes => {
      resource.bytes = bytes;
    }));
  }

  // In browser mode, the browser tells what the page loads; only inline code is found here
  function discover(resource, text, isPage) {
    const base = resource.urlFinal;
    const staticMode = !observed;

    if (resource.kind === 'html' && isPage) {
      const found = discoverHTML(text);
      const baseDocument = resolveURL(found.base, base) ?? base;
      if (found.importMaps.length) importMap = mergeImportMaps(found.importMaps, baseDocument);

      for (const item of found.inline) addInline(resource, item);
      // Browsers request it themselves, also in browser mode, where pages don’t report it
      if (!found.icon) enqueue('/favicon.ico', base, resource.url, VIA_FAVICON, { hint: 'image' });
      if (!staticMode) return;

      for (const reference of found.references) {
        enqueue(reference.url, baseDocument, resource.url, reference.via, reference);
      }
      for (const item of found.inline) {
        if (item.kind === 'css') {
          const via = item.parts ? 'style attribute' : '<style>';
          const sources = item.parts ?? [item.text];
          for (const source of sources) {
            for (const reference of discoverCSS(source, { declarations: Boolean(item.parts) })) {
              enqueue(reference.url, baseDocument, resource.url, `${via} ${reference.via}`, reference);
            }
          }
        }
        if (item.kind === 'js' && item.module) {
          for (const specifier of discoverModuleImports(item.text)) {
            enqueue(resolveSpecifier(specifier, baseDocument, importMap), baseDocument, resource.url, '<script type=module> import', { hint: 'js', module: true });
          }
        }
      }
    } else if (resource.kind === 'css' && staticMode) {
      for (const reference of discoverCSS(text)) {
        enqueue(reference.url, base, resource.url, reference.via, reference);
      }
    } else if (resource.kind === 'js' && resource.module && staticMode) {
      for (const specifier of discoverModuleImports(text)) {
        enqueue(resolveSpecifier(specifier, base, importMap), base, resource.url, 'import', { hint: 'js', module: true });
      }
    }
  }

  // Requests that succeed at the same URL are one download, kept as the page,
  // the reference to that URL, or else the first; the others stay only for
  // their redirects. Failed requests stay as they are.
  function mergeRedirects(page) {
    const kept = new Map(page.error ? [] : [[page.urlFinal, page]]);
    for (const resource of resources) {
      if (resource.inline || resource.error || kept.has(resource.urlFinal)) continue;
      const direct = byURL.get(resource.urlFinal);
      kept.set(resource.urlFinal, direct?.urlFinal === resource.urlFinal && !direct.error ? direct : resource);
    }
    for (const resource of resources) {
      const keeper = kept.get(resource.urlFinal);
      if (resource.inline || resource.error || resource === keeper) continue;
      keeper.referrers.push(...resource.referrers);
      // Findings for the download count as first-party if any request for it does
      keeper.firstParty ||= resource.firstParty;
      for (const key of ['status', 'format', 'mimeType', 'httpVersion', 'encoding', 'headers', 'duration', 'bytes']) delete resource[key];
      bodies.delete(resource);
      texts.delete(resource);
      resource.sameAs = keeper.url;
    }
  }

  async function load(resource, { hint, module, isPage = false }) {
    const result = await client.get(resource.url, { hint });
    resource.urlFinal = result.urlFinal;
    if (isPage) urlSite = result.urlFinal;
    if (result.redirects.length) resource.redirects = result.redirects;
    if (module) resource.module = true;

    if (result.error) {
      resource.kind = hint ?? 'other';
      resource.error = result.error;
      return;
    }

    const { kind, format, mimeType, charset } = classify({ contentType: result.headers['content-type'], url: result.urlFinal, hint });
    Object.assign(resource, {
      status: result.status,
      kind,
      format,
      mimeType,
      httpVersion: result.httpVersion,
      encoding: result.encoding,
      headers: result.headers,
      duration: result.duration,
      bytes: { transfer: result.wire.length, decoded: result.body.length },
    });
    bodies.set(resource, result.body);

    if (result.status >= 400) {
      resource.error = `HTTP ${result.status}`;
      return;
    }

    // References first, so their requests run while this resource is measured
    if (isText(kind)) {
      const text = decodeText(result.body, { charset, kind });
      texts.set(resource, text);
      discover(resource, text, isPage);
      Object.assign(resource.bytes, await measureCached(text, kind, { module, url: result.urlFinal, encoding: result.encoding }));
    } else if (isCompressible(resource)) {
      Object.assign(resource.bytes, await measureBinary(result.body, encodingsFor(result.encoding)));
    }
    resource.bytes.best = bestSize(resource.bytes, ref);
    resource.bytes.potential = Math.max(0, resource.bytes.transfer - resource.bytes.best);
  }

  try {
    if (settings.browser) {
      try {
        observed = await observePage(urlPage, { ...settings, sendsHeaders });
      } catch (err) {
        if (err.inputError) throw err;
        throw inputError(`Could not load ${urlPage} in the browser: ${err.message.split('\n')[0]}`);
      }
    }

    const page = { url: urlPage, firstParty: true, referrers: [] };
    byURL.set(urlPage, page);
    resources.push(page);
    await load(page, { hint: 'html', isPage: true });
    if (page.error && !page.status) throw inputError(`Could not fetch ${urlPage}: ${page.error}`);

    // The page itself, as requested and after redirects, is loaded already
    const urlsPage = new Set([urlPage, page.urlFinal, ...(page.redirects ?? []).map(redirect => redirect.url)]);
    for (const request of observed ?? []) {
      if (!urlsPage.has(request.url)) enqueue(request.url, undefined, urlPage, request.via, { hint: request.hint });
    }

    // Loading adds to `pending` while it runs
    for (let i = 0; i < pending.length; i++) await pending[i];
    mergeRedirects(page);

    const findings = [];
    const checkErrors = [];
    const context = {
      page,
      urlPage,
      resources,
      options: settings,
      thresholds: settings.thresholds,
      referenceEncoding: ref,
      body: resource => bodies.get(resource),
      text: resource => texts.get(resource),
      fetch: (target, fetchOptions) => client.get(target, fetchOptions),
      isSignificant: (savings, whole) => savings > 0 && savings >= settings.thresholds.minSavings && savings >= whole * settings.thresholds.minSavingsRatio,
    };

    const record = (check, raw, resource) => {
      for (const item of [raw].flat()) {
        if (!item) continue;
        const target = item.resource ?? resource;
        const severity = item.severity ?? 'warning';
        if (!SEVERITIES.includes(severity)) throw new Error(`Unknown severity \`${severity}\``);
        findings.push({
          check: check.id,
          severity,
          url: item.url ?? target?.url ?? urlPage,
          ...(target?.label && { label: target.label }),
          firstParty: target?.firstParty ?? item.firstParty ?? (item.url ? isFirstParty(item.url, urlSite, settings.firstPartyHosts) : true),
          message: item.message,
          ...(item.savings > 0 && { savings: Math.round(item.savings) }),
          ...(item.details && { details: item.details }),
        });
      }
    };

    for (const check of settings.checks) {
      try {
        if (check.resource) {
          // Settled one by one, so failing on one resource doesn’t cost the findings for the others
          const results = await Promise.allSettled(resources.map(async resource => check.resource(resource, context)));
          results.forEach((result, index) => {
            try {
              if (result.status === 'rejected') throw result.reason;
              record(check, result.value, resources[index]);
            } catch (err) {
              checkErrors.push({ check: check.id, url: resources[index].url, message: messageOf(err) });
            }
          });
        }
        if (check.page) record(check, await check.page(context));
      } catch (err) {
        checkErrors.push({ check: check.id, message: messageOf(err) });
      }
    }

    const rank = finding => SEVERITIES.indexOf(finding.severity);
    findings.sort((a, b) => rank(a) - rank(b) || (b.savings ?? 0) - (a.savings ?? 0));

    return {
      url: urlPage,
      urlFinal: page.urlFinal,
      date: new Date(started).toISOString(),
      duration: Date.now() - started,
      tool: { name: pkg.name, version: pkg.version },
      referenceEncoding: ref,
      mode: settings.browser ? 'browser' : 'static',
      ...(settings.browser && { viewport: settings.viewport }),
      thresholds: settings.thresholds,
      summary: summarize(resources, skipped, findings),
      findings,
      resources,
      skipped,
      ...(checkErrors.length && { checkErrors }),
    };
  } finally {
    client.close();
    await pool.close();
  }
}