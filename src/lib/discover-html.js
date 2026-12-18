// References and inline code in HTML: what a browser fetches for the page
// without running scripts, plus the CSS, JS, JSON, and SVG written into it;
// of responsive images, only the candidate a browser falls back to is
// fetched—the first `source` of a `picture`, the `img`’s `src`, or a
// preload’s `href`—while the others are returned as alternatives, as are
// classic scripts only legacy browsers run (`nomodule`)

import { Parser } from 'htmlparser2';
import { isValidImportMap } from './discover-js.js';
import { parseSrcset } from './urls.js';

const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript', 'module']);
const JSON_TYPES = new Set(['application/json', 'application/ld+json', 'importmap', 'speculationrules']);

const PRELOAD_HINTS = { font: 'font', image: 'image', script: 'js', style: 'css' };
const ICON_RELS = ['icon', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon'];

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function discoverHTML(html) {
  const references = [];
  const inline = [];
  const styleAttributes = [];
  let base = null;
  const importMaps = [];
  let templateDepth = 0;
  let svgDepth = 0;
  let svgStart = 0;
  let raw = null;
  let picture = null;
  let icon = false;

  const add = (url, hint, via, extra) => {
    if (!templateDepth && url) references.push({ url, hint, via, ...extra });
  };
  const ALTERNATIVE = { alternative: 'srcset candidate' };

  // Adds candidates, all but the first as alternatives unless one was found already
  const addCandidates = (urls, via, found) => {
    urls.forEach((url, index) => add(url, 'image', via, found || index ? ALTERNATIVE : undefined));
    return found || urls.length > 0;
  };

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'template') templateDepth++;
      if (templateDepth) return;
      if (name === 'picture') picture = { found: false };

      if (name === 'svg') {
        if (!svgDepth) svgStart = parser.startIndex;
        svgDepth++;
      }
      if (attributes.style != null && !svgDepth) styleAttributes.push(attributes.style);
      if (svgDepth) return;

      const rels = (attributes.rel ?? '').toLowerCase().split(/\s+/);
      switch (name) {
        case 'base':
          base ??= attributes.href ?? null;
          break;
        case 'link':
          if (rels.includes('stylesheet')) add(attributes.href, 'css', 'link[rel=stylesheet]');
          else if (rels.includes('modulepreload')) add(attributes.href, 'js', 'link[rel=modulepreload]', { module: true });
          else if (rels.includes('preload')) {
            const as = (attributes.as ?? '').toLowerCase();
            // Like an `img`: `href` is the fallback, `imagesrcset` holds the candidates
            if (attributes.imagesrcset) {
              const found = attributes.href ? addCandidates([attributes.href], 'link[rel=preload]', false) : false;
              addCandidates(parseSrcset(attributes.imagesrcset), 'link[rel=preload]', found);
            } else add(attributes.href, PRELOAD_HINTS[as], 'link[rel=preload]');
          } else if (rels.some(rel => ICON_RELS.includes(rel))) {
            if (rels.includes('icon')) icon = true;
            add(attributes.href, 'image', `link[rel=${attributes.rel.toLowerCase()}]`);
          } else if (rels.includes('manifest')) add(attributes.href, 'json', 'link[rel=manifest]');
          break;
        case 'script':
          raw = { name, attributes, start: parser.endIndex + 1, text: '' };
          break;
        case 'style':
          raw = { name, attributes, start: parser.endIndex + 1, text: '' };
          break;
        case 'img': {
          let found = picture?.found ?? false;
          if (attributes.src) found = addCandidates([attributes.src], 'img[src]', found);
          addCandidates(parseSrcset(attributes.srcset), 'img[srcset]', found);
          break;
        }
        case 'source':
          if (picture) picture.found = addCandidates(parseSrcset(attributes.srcset), 'source[srcset]', picture.found);
          if (attributes.src) add(attributes.src, 'media', 'source[src]');
          break;
        case 'input':
          if ((attributes.type ?? '').toLowerCase() === 'image') add(attributes.src, 'image', 'input[type=image]');
          break;
        case 'video':
          add(attributes.poster, 'image', 'video[poster]');
          add(attributes.src, 'media', 'video[src]');
          break;
        case 'audio':
          add(attributes.src, 'media', 'audio[src]');
          break;
      }
    },
    ontext(text) {
      if (raw) raw.text += text;
    },
    onclosetag(name) {
      if (name === 'template' && templateDepth) {
        templateDepth--;
        return;
      }
      if (templateDepth) return;
      if (name === 'picture') picture = null;

      if (name === 'svg' && svgDepth) {
        svgDepth--;
        if (!svgDepth) {
          inline.push({ kind: 'svg', minifier: 'html-fragment', label: '<svg>', line: lineAt(html, svgStart), text: html.slice(svgStart, parser.endIndex + 1) });
        }
        return;
      }
      if (!raw || raw.name !== name) return;

      const { attributes, text, start } = raw;
      raw = null;
      const type = (attributes.type ?? '').trim().toLowerCase();
      const line = lineAt(html, start);

      if (name === 'style') {
        inline.push({ kind: 'css', label: '<style>', line, text });
      } else if (attributes.src != null) {
        const extra = type === 'module' ? { module: true } : attributes.nomodule != null ? { alternative: 'nomodule script' } : undefined;
        add(attributes.src, 'js', 'script[src]', extra);
      } else if (JS_TYPES.has(type)) {
        inline.push({ kind: 'js', label: type === 'module' ? '<script type=module>' : '<script>', line, text, module: type === 'module' });
      } else if (JSON_TYPES.has(type)) {
        inline.push({ kind: 'json', label: `<script type=${type}>`, line, text });
        if (type === 'importmap') {
          try {
            const parsed = JSON.parse(text);
            if (isValidImportMap(parsed)) importMaps.push(parsed);
          } catch {
            // Browsers ignore an invalid import map, too
          }
        }
      }
    },
  }, { decodeEntities: true, recognizeSelfClosing: false });

  parser.end(html);

  if (styleAttributes.length) {
    inline.push({
      kind: 'css',
      minifier: 'css-declarations',
      label: `style attributes (${styleAttributes.length})`,
      // Minified one by one, since each attribute stands alone
      parts: styleAttributes,
    });
  }

  return { references, inline, base, importMaps, icon };
}