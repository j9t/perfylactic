// Everything that reaches the terminal for a report

import { styleText } from 'node:util';
import { ENCODING_NAMES, LEVELS } from '../lib/compress.js';
import { formatBytes, formatPercent, formatSaving, plural } from '../lib/format.js';
import { displayURL } from '../lib/urls.js';
import { SEVERITIES } from '../analyze.js';
import { findCommands } from './commands.js';

const KIND_LABELS = {
  html: 'HTML',
  css: 'CSS',
  js: 'JS',
  json: 'JSON',
  svg: 'SVG',
  xml: 'XML',
  text: 'Text',
  font: 'Fonts',
  image: 'Images',
  media: 'Media',
  other: 'Other',
};

// For a single resource
const KIND_NAMES = {
  html: 'HTML',
  css: 'CSS',
  js: 'JS',
  json: 'JSON',
  svg: 'SVG',
  xml: 'XML',
  text: 'text',
  font: 'font',
  image: 'image',
  media: 'media',
  other: 'other',
};

const SEVERITY_STYLES = { error: 'red', warning: 'yellow', notice: 'cyan' };

// Underlined to set sections apart from resource names, which are bold, too
function styleHeading(text) {
  return styleText(['bold', 'underline'], text);
}

function table(rows, { alignRight = [] } = {}) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)));
  return rows.map(row => row
    .map((cell, column) => alignRight.includes(column) ? cell.padStart(widths[column]) : cell.padEnd(widths[column]))
    .join('  ')
    .trimEnd());
}

function savingCell({ potential, transfer }) {
  return potential ? formatSaving(potential, transfer) : '–';
}

function renderSummaryTable(summary) {
  const rows = [['', 'Resources', 'Transferred', 'Decoded', 'Potential savings']];
  for (const [kind, totals] of Object.entries(summary.kinds)) {
    rows.push([KIND_LABELS[kind] ?? kind, String(totals.resources), formatBytes(totals.transfer), formatBytes(totals.decoded), savingCell(totals)]);
  }
  rows.push(['Total', String(summary.resources), formatBytes(summary.transfer), formatBytes(summary.decoded), savingCell(summary)]);

  const lines = table(rows, { alignRight: [1, 2, 3, 4] });
  lines[0] = styleText('dim', lines[0]);
  lines[lines.length - 1] = styleText('bold', lines[lines.length - 1]);
  return lines;
}

// Savings can remain without findings, as each finding has to clear both minimums
function noFindings({ summary, thresholds }) {
  const minimums = [
    thresholds.minSavings && formatBytes(thresholds.minSavings, { trim: true }),
    thresholds.minSavingsRatio && `${+(thresholds.minSavingsRatio * 100).toFixed(2)}%`,
  ].filter(Boolean);
  if (!summary.potential || !minimums.length) return 'no findings';
  return `no findings above ${minimums.join(' and ')} savings (adjust with \`--min-savings\`)`;
}

function findingCounts(findings, report) {
  const counts = SEVERITIES
    .map(severity => [severity, findings.filter(finding => finding.severity === severity).length])
    .filter(([, count]) => count);
  if (!counts.length) return report ? noFindings(report) : 'no findings';
  return counts.map(([severity, count]) => styleText(SEVERITY_STYLES[severity], plural(count, severity))).join(', ');
}

function groupFindings(findings) {
  const groups = new Map();
  for (const finding of findings) {
    const key = `${finding.url}\0${finding.label ?? ''}`;
    if (!groups.has(key)) groups.set(key, { url: finding.url, label: finding.label, firstParty: finding.firstParty, findings: [] });
    groups.get(key).findings.push(finding);
  }
  const rank = group => Math.min(...group.findings.map(finding => SEVERITIES.indexOf(finding.severity)));
  const savings = group => group.findings.reduce((total, finding) => total + (finding.savings ?? 0), 0);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || savings(b) - savings(a));
}

function renderGroups(groups, report, log) {
  const kinds = new Map(report.resources.map(resource => [`${resource.url}\0${resource.label ?? ''}`, resource.kind]));
  const width = Math.max(...SEVERITIES.map(severity => severity.length));
  const widthCheck = Math.max(...groups.flatMap(group => group.findings.map(finding => finding.check.length)));

  for (const group of groups) {
    const kind = kinds.get(`${group.url}\0${group.label ?? ''}`);
    const title = [displayURL(group.url, report.urlFinal), group.label].filter(Boolean).join(' ');
    log(`${styleText('bold', title)}${kind ? styleText('dim', ` (${KIND_NAMES[kind] ?? kind})`) : ''}`);
    for (const finding of group.findings) {
      const severity = styleText(SEVERITY_STYLES[finding.severity], finding.severity.padEnd(width));
      log(`  ${severity}  ${styleText('dim', finding.check.padEnd(widthCheck))}  ${finding.message}`);
    }
  }
  log('');
}

function renderResources(report, log) {
  const rows = [['Kind', 'Transferred', 'Decoded', 'Encoding', 'Potential', 'URL']];
  for (const resource of report.resources.filter(item => !item.inline)) {
    const { bytes } = resource;
    rows.push([
      KIND_LABELS[resource.kind] ?? resource.kind,
      bytes ? formatBytes(bytes.transfer) : '–',
      bytes ? formatBytes(bytes.decoded) : '–',
      resource.sameAs ? 'redirect' : resource.error ? 'failed' : resource.encoding ?? 'none',
      bytes?.potential ? formatBytes(bytes.potential) : '–',
      displayURL(resource.url, report.urlFinal),
    ]);
  }
  log(styleHeading('Resources'));
  const lines = table(rows, { alignRight: [1, 2, 4] });
  lines[0] = styleText('dim', lines[0]);
  lines.forEach(line => log(line));

  if (report.skipped.length) {
    log('');
    log(styleHeading('Skipped'));
    for (const entry of report.skipped) log(`${displayURL(entry.url, report.urlFinal)} ${styleText('dim', `(${entry.reason})`)}`);
  }
  log('');
}

function renderCommands(commands, log) {
  log(`${styleHeading('Commands')} ${styleText('dim', '(for first-party findings; run them on build output or a copy, as some overwrite files)')}`);
  const width = Math.max(...commands.map(({ label }) => label.length));
  // Notes go on their own lines, so that commands stand out without styling, too
  for (const { label, command, note } of commands) {
    log(`  ${label.padEnd(width)}  ${styleText('bold', command)}`);
    log(`  ${' '.repeat(width)}  ${styleText('dim', note)}`);
  }
  log('');
}

function describeSkipped(skipped) {
  const reasons = new Map();
  for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  return [...reasons].map(([reason, count]) => `${count} ${reason}${count !== 1 && !reason.startsWith('limit') ? 's' : ''}`).join(', ');
}

export function renderReport(report, { commands = false, resources = false, quiet = false } = {}, log = console.log) {
  const { summary } = report;
  const thirdParty = summary.thirdParty.resources;
  const redirected = report.urlFinal !== report.url ? styleText('dim', ` → ${report.urlFinal}`) : '';

  log(`${styleText('bold', report.url)}${redirected}`);

  const page = report.resources[0];
  if (page?.error) {
    const blocked = [401, 403, 429, 503].includes(page.status) ? '; servers sometimes refuse automated requests, which `--header` or `--user-agent` may help with where they allow it' : '';
    log(styleText('red', `Could not analyze the page: ${page.error}${blocked}`));
    return;
  }

  log(styleText('dim', [
    `${plural(summary.resources, 'resource')}${thirdParty ? ` (${thirdParty} third-party)` : ''}`,
    summary.failed && `${summary.failed} failed`,
    summary.skipped && `${summary.skipped} skipped (${describeSkipped(report.skipped)})`,
    report.mode === 'browser' && `loaded in a browser at ${report.viewport.width}×${report.viewport.height} (${report.viewport.deviceScaleFactor}x)`,
    `analyzed in ${(report.duration / 1000).toFixed(1)} s`,
  ].filter(Boolean).join(', ')));
  log('');
  renderSummaryTable(summary).forEach(line => log(line));
  log(styleText('dim', `Potential savings: transfer sizes when minified and compressed with ${ENCODING_NAMES[report.referenceEncoding]} at level ${LEVELS[report.referenceEncoding]}`));
  if (summary.conditional.resources) {
    log(styleText('dim', `Includes ${plural(summary.conditional.resources, 'resource')} (${formatBytes(summary.conditional.transfer)}) referenced only from CSS (loaded only where pages use them)`));
  }
  log('');

  if (resources && !quiet) renderResources(report, log);

  const firstParty = report.findings.filter(finding => finding.firstParty);
  const others = report.findings.filter(finding => !finding.firstParty);

  if (!quiet) {
    if (firstParty.length) {
      log(styleHeading('First-party resources'));
      renderGroups(groupFindings(firstParty), report, log);
    }
    if (others.length) {
      log(styleHeading('Third-party resources'));
      renderGroups(groupFindings(others), report, log);
    }
  }

  for (const { check, url, message } of report.checkErrors ?? []) {
    log(styleText('yellow', `Check \`${check}\` failed${url ? ` on ${displayURL(url, report.urlFinal)}` : ''}: ${message}`));
  }

  const commandsFound = quiet ? [] : findCommands(report);
  if (commands && commandsFound.length) renderCommands(commandsFound, log);

  const potential = summary.potential ? `, potential savings of ${formatBytes(summary.potential)} (${formatPercent(summary.potential, summary.transfer)} of ${formatBytes(summary.transfer)})` : '';
  log(`${styleText('bold', 'Summary:')} ${findingCounts(firstParty, report)}${others.length ? ` (plus ${findingCounts(others)} for third-party resources)` : ''}${potential}`);
  if (!commands && commandsFound.length) log(styleText('dim', 'Run with `--commands` for commands that address some of these findings'));
}