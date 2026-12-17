import { analyze, builtInChecks, DEFAULT_THRESHOLDS, type Check, type Finding, type Report } from 'perfylactic';

const check: Check = {
  id: 'large-images',
  description: 'Images stay under 200 kB',
  resource(resource, { isSignificant }) {
    if (resource.kind !== 'image' || !resource.bytes?.transfer) return;
    if (resource.bytes.transfer > 200_000 && isSignificant(resource.bytes.transfer, resource.bytes.transfer)) {
      return { severity: 'warning', message: 'Large image' };
    }
  },
  async page({ resources, fetch }) {
    const result = await fetch('https://example.com/robots.txt');
    return result.error ? [] : [{ severity: 'notice', message: `${resources.length} resources`, url: result.urlFinal }];
  },
};

const report: Report = await analyze('https://example.com/', {
  checks: [check],
  only: builtInChecks.map(item => item.id),
  referenceEncoding: 'zstd',
  browser: true,
  viewport: { width: 412, height: 823, deviceScaleFactor: 1.75 },
  thresholds: { minSavings: DEFAULT_THRESHOLDS.minSavings * 2 },
  minifiers: { css: text => text.trim() },
});

const findings: Finding[] = report.findings.filter(finding => finding.firstParty);
const potential: number = report.summary.kinds.css?.potential ?? 0;
console.log(findings.length, potential, report.summary.findings.error);