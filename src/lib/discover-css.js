// References in CSS: `@import` rules and `url()` values. Of the URLs in an
// `@font-face` rule’s (last) `src`, browsers fetch the first in a format
// they support, so the others are returned as alternatives.

import { transform, transformStyleAttribute } from 'lightningcss';

// For CSS Lightning CSS can’t parse even with error recovery
const RE_IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi;
const RE_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;

function discoverByPattern(text) {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const imports = [...stripped.matchAll(RE_IMPORT)].map(match => match[1]);
  const references = imports.map(url => ({ url, hint: 'css', via: '@import' }));
  for (const match of stripped.matchAll(RE_URL)) {
    const url = match[1] ?? match[2] ?? match[3];
    if (!imports.includes(url)) references.push({ url, via: 'url()' });
  }
  return references;
}

const RE_FORMAT = /format\(\s*["']?([\w-]+)/i;
const FONT_FORMATS_UNSUPPORTED = new Set(['embedded-opentype', 'svg']);

// Splits at `separator` outside parentheses and quotes
function splitList(value, separator = ',') {
  const items = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === separator && !depth) {
      items.push(value.slice(start, i));
      start = i + 1;
    }
  }
  items.push(value.slice(start));
  return items;
}

// URLs of `@font-face` sources a current browser won’t fetch
function fontFallbacks(text) {
  const used = new Set();
  const unused = new Set();
  for (const [, block] of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const sources = splitList(block, ';')
      .map(declaration => declaration.match(/^\s*src\s*:([\s\S]*)$/i)?.[1])
      .filter(Boolean);
    let chosen = false;
    sources.forEach((value, index) => {
      for (const entry of splitList(value)) {
        const match = entry.match(new RegExp(RE_URL.source, 'i'));
        const url = match && (match[1] ?? match[2] ?? match[3]);
        const format = entry.match(RE_FORMAT)?.[1].toLowerCase();
        // Only the last `src` applies, and in it the first supported source
        const pick = index === sources.length - 1 && !chosen && url && !FONT_FORMATS_UNSUPPORTED.has(format);
        if (pick) chosen = true;
        if (url) (pick ? used : unused).add(url);
      }
    });
  }
  return new Set([...unused].filter(url => !used.has(url)));
}

function usable({ url }) {
  return url && !url.startsWith('#') && !/^data:/i.test(url);
}

// `declarations` for the contents of a `style` attribute
export function discoverCSS(text, { declarations = false } = {}) {
  let references;
  try {
    const options = { code: Buffer.from(text), analyzeDependencies: true, errorRecovery: true };
    const { dependencies = [] } = declarations ? transformStyleAttribute(options) : transform({ filename: 'style.css', ...options });
    references = dependencies.map(({ type, url }) => type === 'import' ? { url, hint: 'css', via: '@import' } : { url, via: 'url()' });
  } catch {
    references = discoverByPattern(text);
  }
  const fallbacks = declarations ? new Set() : fontFallbacks(text);
  return references
    .filter(usable)
    .map(reference => fallbacks.has(reference.url) ? { ...reference, alternative: 'fallback font format' } : reference);
}