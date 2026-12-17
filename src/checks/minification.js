// Minification: what minifying HTML, CSS, JS, JSON, and SVG would save—
// raw, and after compression with the reference encoding

import { ENCODING_NAMES } from '../lib/compress.js';
import { formatSaving } from '../lib/format.js';

export default {
  id: 'minification',
  description: 'HTML, CSS, JS, JSON, and SVG are minified, including code inline in the page',
  resource(resource, { referenceEncoding: ref, isSignificant }) {
    const { bytes } = resource;
    if (resource.error || !bytes?.compressed?.minified) return;

    if (bytes.minifyError) {
      return { severity: 'notice', message: `Could not be minified for measuring: ${bytes.minifyError}` };
    }

    const raw = bytes.text - bytes.minified;
    if (raw <= 0) return;
    const compressed = bytes.compressed.original[ref];
    const savings = compressed - bytes.compressed.minified[ref];
    const details = { text: bytes.text, minified: bytes.minified, compressed: bytes.compressed };

    // Inline code is part of the page’s figures, so it’s pointed out without counting twice
    if (resource.inline) {
      if (!isSignificant(raw, bytes.text)) return;
      return { severity: 'notice', message: `Minifying would save ${formatSaving(raw, bytes.text)} uncompressed; part of the page’s figures`, details };
    }

    if (!isSignificant(savings, compressed)) return;
    return {
      severity: 'warning',
      message: `Minifying would save ${formatSaving(raw, bytes.text)} uncompressed, or ${formatSaving(savings, compressed)} with ${ENCODING_NAMES[ref]}`,
      savings,
      details,
    };
  },
};