#!/usr/bin/env node

import { availableParallelism } from 'node:os';
import { styleText } from 'node:util';
import { analyze, SEVERITIES } from '../src/index.js';
import { HELP, buildRunSettings, loadConfig, normalizeTarget, parseCliArgs } from '../src/cli/options.js';
import { renderReport } from '../src/cli/render.js';
import pkg from '../package.json' with { type: 'json' };

// Compression runs on libuv’s thread pool, which defaults to four threads;
// it’s created on first use, so this takes effect when set before any work
process.env.UV_THREADPOOL_SIZE ??= String(Math.max(4, availableParallelism()));

function fail(message) {
  console.error(styleText('red', message));
  process.exit(1);
}

// A page responding with an error always fails; of the findings, only
// first-party ones count, as third-party ones are outside the site’s control
function failsOn(report, failOn) {
  if (report.resources[0].error) return true;
  if (failOn === 'none') return false;
  const limit = SEVERITIES.indexOf(failOn);
  return report.findings.some(finding => finding.firstParty && SEVERITIES.indexOf(finding.severity) <= limit);
}

async function main() {
  const { values, positionals } = parseCliArgs(process.argv.slice(2));
  if (values.help) {
    console.log(HELP);
    return;
  }
  if (values.version) {
    console.log(pkg.version);
    return;
  }
  if (!positionals.length) fail('No URL given. Run `perfylactic --help` for usage.');

  const config = await loadConfig(values.config);
  const { options, failOn, flags } = buildRunSettings(values, config);
  const reports = [];
  let failed = false;

  for (const [index, target] of positionals.entries()) {
    const url = normalizeTarget(target);
    let report;
    try {
      report = await analyze(url, options);
    } catch (err) {
      if (!err.inputError) throw err;
      failed = true;
      if (flags.json) reports.push({ url, error: err.message });
      else console.error(styleText('red', err.message));
      continue;
    }

    reports.push(report);
    if (failsOn(report, failOn)) failed = true;
    if (!flags.json) {
      if (index > 0) console.log('');
      renderReport(report, flags);
    }
  }

  if (flags.json) console.log(JSON.stringify(positionals.length === 1 ? reports[0] : reports, null, 2));
  if (failed) process.exitCode = 1;
}

main().catch(err => {
  if (err.inputError) fail(err.message);
  console.error(err);
  process.exit(1);
});