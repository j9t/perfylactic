// Source maps: embedded ones weigh on every visitor, referenced ones are
// only loaded by developer tools (but expose the original source)

import { formatBytes } from '../lib/format.js';
import { isFirstParty, resolveURL } from '../lib/urls.js';

const RE_SOURCE_MAP = /[#@]\s*sourceMappingURL\s*=\s*([^\s*'"]+)/g;

export default {
  id: 'source-maps',
  description: 'No source maps are embedded, and referenced ones load',
  async resource(resource, context) {
    if (resource.error || !['css', 'js'].includes(resource.kind)) return;
    const text = context.text(resource) ?? '';
    const comment = [...text.matchAll(RE_SOURCE_MAP)].pop();
    const header = ['sourcemap', 'x-sourcemap'].find(name => resource.headers?.[name]);
    const reference = header ? resource.headers[header] : comment?.[1];
    if (!reference) return;

    if (/^data:/i.test(reference)) {
      const size = Buffer.byteLength(header ? reference : comment[0]);
      const where = header ? ` in the \`${header === 'sourcemap' ? 'SourceMap' : 'X-SourceMap'}\` header` : '';
      return {
        severity: 'warning',
        message: `Embeds its source map${where} (${formatBytes(size)} raw), which every visitor downloads; reference a separate file instead`,
        savings: resource.inline ? 0 : size,
      };
    }

    const { options, page } = context;
    // Inline code takes the page’s URL after redirects
    const url = resolveURL(reference, resource.inline ? page.urlFinal : resource.urlFinal);
    if (!url || (!options.thirdParty && !isFirstParty(url, page.urlFinal, options.firstPartyHosts))) return;
    const result = await context.fetch(url);
    if (result.error || result.status >= 400) {
      return {
        severity: 'notice',
        message: `References a source map that doesn’t load (${result.error ?? `HTTP ${result.status}`}): ${url}`,
        details: { sourceMap: url },
      };
    }
    return {
      severity: 'notice',
      message: `Source map is public (${formatBytes(result.body.length)}); only developer tools load it, but it exposes the original source: ${url}`,
      details: { sourceMap: url },
    };
  },
};