// Sizes: as text, minified, and compressed, all measured as UTF-8

import { compressedSizes } from './compress.js';

async function minifyAll(text, parts, minify) {
  if (!parts) return minify(text);
  const results = await Promise.all(parts.map(part => minify(part)));
  const failed = results.find(result => result.error);
  return failed ?? { text: results.map(result => result.text).join('') };
}

// `minify(text)` resolves to `{ text }` or `{ error }`; `parts` for text
// minified piece by piece (`style` attributes). The original is compressed
// with all `encodings`, the minified text with the first.
export async function measureText(text, { minify, parts, encodings } = {}) {
  const original = Buffer.from(parts ? parts.join('') : text);
  const { text: minified, error } = minify ? await minifyAll(text, parts, minify) : {};

  // A minifier that grows the input has nothing to offer
  const minifiedBuffer = minified != null ? Buffer.from(minified) : null;
  const useful = minifiedBuffer && minifiedBuffer.length < original.length;

  const [compressedOriginal, compressedMinified] = await Promise.all([
    compressedSizes(original, encodings),
    useful ? compressedSizes(minifiedBuffer, encodings?.slice(0, 1)) : null,
  ]);

  return {
    text: original.length,
    minified: useful ? minifiedBuffer.length : original.length,
    compressed: { original: compressedOriginal, minified: compressedMinified ?? compressedOriginal },
    ...(error && { minifyError: error }),
  };
}

export async function measureBinary(buffer, encodings) {
  return { compressed: { original: await compressedSizes(buffer, encodings) } };
}

// The smallest transfer size measured for a resource, using `encoding` as the reference
export function bestSize(bytes, encoding) {
  const { compressed } = bytes;
  if (!compressed) return bytes.decoded;
  return Math.min(compressed.original[encoding], compressed.minified?.[encoding] ?? Infinity, bytes.decoded);
}