// The minifiers measuring what minification would save, per kind. Each takes
// the text and `{ module, url }`, and returns the minified text (or throws).

import { getPreset, minify as minifyHTML } from 'html-minifier';
import { transform, transformStyleAttribute } from 'lightningcss';
import { optimize } from 'svgo';
import { minify as minifyJS } from 'terser';

// HTML Minifier’s `comprehensive` preset is standard-conformant; it minifies
// inline CSS, JS, JSON, and SVG along with the markup
export const HTML_MINIFIER_OPTIONS = getPreset('comprehensive');

// Lightning CSS recovers from invalid CSS by dropping what browsers ignore anyway
export const defaultMinifiers = {
  html: text => minifyHTML(text, HTML_MINIFIER_OPTIONS),
  // Markup that is part of a page—an inline `svg` element
  'html-fragment': text => minifyHTML(text, HTML_MINIFIER_OPTIONS),
  css: (text, { url } = {}) => transform({ filename: url ?? 'style.css', code: Buffer.from(text), minify: true, errorRecovery: true }).code.toString(),
  // The contents of `style` attributes
  'css-declarations': text => transformStyleAttribute({ code: Buffer.from(text), minify: true, errorRecovery: true }).code.toString(),
  js: async (text, { module = false } = {}) => {
    try {
      return (await minifyJS(text, { module })).code ?? text;
    } catch (err) {
      // Scripts found without their `type` (in browser mode, say) may be modules
      if (module) throw err;
      return (await minifyJS(text, { module: true })).code ?? text;
    }
  },
  json: text => JSON.stringify(JSON.parse(text)),
  svg: text => optimize(text).data,
};

// Minified text, or `{ error }` when the minifier rejects the input (often
// because the input isn’t what its type claims)
export async function minifyText(text, minifier, context) {
  try {
    return { text: await minifier(text, context) };
  } catch (err) {
    return { error: (err.message ?? String(err)).split('\n')[0] };
  }
}