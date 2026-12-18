// Commands that address findings, one per kind of resource

const COMMANDS = [
  { id: 'html', label: 'HTML', command: 'npx html-minifier --zero', note: 'In place, inline code included; asks first, preview with `--dry`' },
  { id: 'css', label: 'CSS', command: 'npx lightningcss-cli --minify in.css -o out.css', note: 'Per file' },
  { id: 'js', label: 'JS', command: 'npx terser in.js -c -m -o out.js', note: 'Per file; add `--module` for modules' },
  { id: 'svg', label: 'SVG', command: 'npx image-guard --svg', note: 'In place, other images included; preview with `--dry`' },
  { id: 'font', label: 'Fonts', command: 'woff2_compress in.ttf', note: 'Per TrueType or OpenType file; not on npm, see https://github.com/google/woff2' },
  { id: 'image', label: 'Images', command: 'npx image-guard', note: 'In place, removes metadata where that makes files smaller; preview with `--dry`' },
];

function commandId({ check, savings }, resource) {
  // `woff2_compress` doesn’t read WOFF and EOT
  if (check === 'fonts') return ['otf', 'ttf'].includes(resource?.format) ? 'font' : null;
  // Without savings, it’s the format notice, which Image Guard doesn’t resolve
  if (check === 'images') return savings ? 'image' : null;
  if (check !== 'minification' || !resource || resource.bytes?.minifyError) return null;
  return resource.inline ? 'html' : resource.kind;
}

// First-party findings only, as third-party files are outside the site’s control
export function findCommands({ findings, resources }) {
  const ids = new Set(findings
    .filter(finding => finding.firstParty)
    .map(finding => commandId(finding, resources.find(({ url, label }) => url === finding.url && label === finding.label))));
  return COMMANDS.filter(({ id }) => ids.has(id));
}