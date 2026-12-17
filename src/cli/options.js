// Command-line and config-file handling: what the flags are, how they’re
// validated, and how the two sources combine into one run’s settings

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { builtInChecks } from '../checks/index.js';
import { parseViewport } from '../lib/browser.js';
import { ENCODINGS } from '../lib/compress.js';

export const FAIL_ON = ['error', 'warning', 'notice', 'none'];

const OPTIONS_CONFIG = {
  json: { type: 'boolean', short: 'j', default: false },
  resources: { type: 'boolean', short: 'r', default: false },
  quiet: { type: 'boolean', short: 'q', default: false },
  only: { type: 'string', short: 'o', multiple: true, default: [] },
  skip: { type: 'string', short: 's', multiple: true, default: [] },
  'fail-on': { type: 'string', short: 'f' },
  'min-savings': { type: 'string', short: 'm' },
  encoding: { type: 'string', short: 'e' },
  browser: { type: 'boolean', short: 'b', default: false },
  viewport: { type: 'string' },
  'skip-third-party': { type: 'boolean', short: 't', default: false },
  'first-party-host': { type: 'string', short: 'p', multiple: true, default: [] },
  header: { type: 'string', short: 'H', multiple: true, default: [] },
  'user-agent': { type: 'string', short: 'u' },
  concurrency: { type: 'string', short: 'n' },
  timeout: { type: 'string' },
  'max-resources': { type: 'string' },
  config: { type: 'string', short: 'c' },
  help: { type: 'boolean', short: 'h', default: false },
  version: { type: 'boolean', short: 'v', default: false },
};

export const HELP = `Usage: perfylactic [options] <url…>

Check a web page and everything it references for minification, compression, caching, and more, measuring what each improvement would save.

Arguments:
  url  One or more page URLs to analyze (\`https://\` is assumed when no scheme is given)

Output:
  -j, --json                     Print the report as JSON (an array for more than one URL)
  -r, --resources                Also list every resource, not only those with findings
  -q, --quiet                    Print only the summary table and finding counts

Checks:
  -o, --only <check>             Run only this check (repeatable)
  -s, --skip <check>             Skip this check (repeatable)
  -f, --fail-on <severity>       Exit with status 1 on first-party findings of this severity or worse: error (default), warning, notice, or none
  -m, --min-savings <bytes>      Ignore savings smaller than this (default: 1024)
  -e, --encoding <encoding>      Encoding to measure potential savings with: br (default), zstd, or gzip

Requests:
  -b, --browser                  Load the page in headless Chrome to see what it actually requests, including what scripts load (needs \`playwright-core\`)
      --viewport <size>          Browser viewport as \`<width>x<height>\`, optionally \`@<pixel ratio>\`, e.g., \`412x823@1.75\` (default: 1350x940@1; implies \`--browser\`)
  -t, --skip-third-party         Don’t fetch resources from other sites (they’re listed as skipped)
  -p, --first-party-host <host>  Treat this host as first-party, e.g., a CDN; \`.example.net\` includes subdomains (repeatable)
  -H, --header <header>          Send an additional request header, e.g., \`Cookie: consent=1\`, to the URL’s first-party hosts only (repeatable)
  -u, --user-agent <string>      Send this user agent instead of the default (Chrome’s, plus “Perfylactic”)
  -n, --concurrency <number>     Maximum parallel requests (default: 8)
      --timeout <seconds>        Time limit per request (default: 30)
      --max-resources <number>   Stop fetching after this many resources (default: 250)

General:
  -c, --config <path>            Path to a config file (defaults to \`perfylactic.config.js\` in the working directory, if present)
  -h, --help                     Show this help
  -v, --version                  Show the version

Checks (all run by default):
${builtInChecks.map(check => `  ${check.id.padEnd(14)} ${check.description}`).join('\n')}`;

// Marks a failure as the user’s to fix rather than a bug
export function setupError(message) {
  const err = new Error(message);
  err.setupFailed = true;
  return err;
}

// A single-dash spelling of a long option (`-json`) would otherwise parse as
// a bundle of short flags and run with settings nobody asked for
function findMisspelledLongOption(argv) {
  for (const arg of argv) {
    if (!arg.startsWith('-') || arg.startsWith('--')) continue;
    const name = arg.slice(1);
    if (Object.hasOwn(OPTIONS_CONFIG, name)) return { arg, name };
  }
  return null;
}

export function parseCliArgs(argv) {
  const misspelled = findMisspelledLongOption(argv);
  if (misspelled) throw setupError(`Unknown option \`${misspelled.arg}\`. Did you mean \`--${misspelled.name}\`?`);

  try {
    return parseArgs({ args: argv, options: OPTIONS_CONFIG, allowPositionals: true, strict: true });
  } catch (err) {
    throw setupError(err.message);
  }
}

export async function loadConfig(pathConfig) {
  const pathResolved = resolve(pathConfig ?? 'perfylactic.config.js');
  if (!pathConfig && !existsSync(pathResolved)) return {};

  try {
    const { default: config = {} } = await import(pathToFileURL(pathResolved).href);
    return config;
  } catch (err) {
    throw setupError(`Could not load config file ${pathResolved}: ${err.message}`);
  }
}

function parseNumber(value, flag, { min = 0, integer = false } = {}) {
  if (value == null) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || (integer && !Number.isInteger(number))) {
    throw setupError(`\`${flag}\` needs ${integer ? 'an integer' : 'a number'} of at least ${min}, not \`${value}\``);
  }
  return number;
}

function parseHeaders(values) {
  const headers = {};
  for (const value of values) {
    const separator = value.indexOf(':');
    if (separator < 1) throw setupError(`\`--header\` needs \`Name: value\`, not \`${value}\``);
    headers[value.slice(0, separator).trim()] = value.slice(separator + 1).trim();
  }
  return headers;
}

// Page URLs as typed: `example.com` means `https://example.com/`
export function normalizeTarget(target) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(target) ? target : `https://${target}`;
}

// Combines flags and config into the options for `analyze()` plus the
// CLI’s own settings. List flags add to the config’s lists; others override.
export function buildRunSettings(values, config) {
  const { failOn: failOnConfig, ...configOptions } = config;
  const failOn = values['fail-on'] ?? failOnConfig ?? 'error';
  if (!FAIL_ON.includes(failOn)) throw setupError(`\`--fail-on\` takes ${FAIL_ON.map(level => `\`${level}\``).join(', ')}, not \`${failOn}\``);

  const encoding = values.encoding ?? configOptions.referenceEncoding;
  if (encoding && !ENCODINGS.includes(encoding)) throw setupError(`\`--encoding\` takes ${ENCODINGS.map(name => `\`${name}\``).join(', ')}, not \`${encoding}\``);

  const timeout = parseNumber(values.timeout, '--timeout', { min: 1 });
  const viewport = values.viewport != null ? parseViewport(values.viewport) : undefined;
  if (viewport === null) throw setupError(`\`--viewport\` needs \`<width>x<height>\` or \`<width>x<height>@<pixel ratio>\`, not \`${values.viewport}\``);
  const minSavings = parseNumber(values['min-savings'], '--min-savings');

  const options = {
    ...configOptions,
    only: [...(configOptions.only ?? []), ...values.only],
    skip: [...(configOptions.skip ?? []), ...values.skip],
    firstPartyHosts: [...(configOptions.firstPartyHosts ?? []), ...values['first-party-host']],
    headers: { ...configOptions.headers, ...parseHeaders(values.header) },
    thresholds: { ...configOptions.thresholds, ...(minSavings != null && { minSavings }) },
    ...(encoding && { referenceEncoding: encoding }),
    ...((values.browser || viewport) && { browser: true }),
    ...(viewport && { viewport }),
    ...(values['skip-third-party'] && { thirdParty: false }),
    ...(values['user-agent'] && { userAgent: values['user-agent'] }),
    ...(values.concurrency && { concurrency: parseNumber(values.concurrency, '--concurrency', { min: 1, integer: true }) }),
    ...(timeout && { timeout: timeout * 1000 }),
    ...(values['max-resources'] && { maxResources: parseNumber(values['max-resources'], '--max-resources', { min: 1, integer: true }) }),
  };

  return {
    options,
    failOn,
    flags: { json: values.json, resources: values.resources, quiet: values.quiet },
  };
}