// HTTP compression: whether resources are compressed, with which encoding,
// and how well

import { ENCODING_NAMES, LEVELS } from '../lib/compress.js';
import { formatBytes, formatSaving } from '../lib/format.js';
import { isCompressible, isPrecompressed } from '../lib/kinds.js';

function varies(headers) {
  return (headers.vary ?? '').split(',').some(field => ['accept-encoding', '*'].includes(field.trim().toLowerCase()));
}

export default {
  id: 'compression',
  description: 'Compressible resources are served compressed, with a strong encoding and level',
  resource(resource, { referenceEncoding: ref, thresholds, isSignificant }) {
    if (resource.inline || resource.error || !resource.bytes) return;
    const { bytes, encoding } = resource;
    const findings = [];

    if (isCompressible(resource) && bytes.compressed) {
      const original = bytes.compressed.original;
      const details = { encoding, transfer: bytes.transfer, compressed: original };

      if (!encoding) {
        const savings = bytes.transfer - original[ref];
        if (bytes.decoded >= thresholds.compressMinSize && isSignificant(savings, bytes.transfer)) {
          findings.push({
            severity: 'error',
            message: `Served uncompressed (${formatBytes(bytes.transfer)}); compressing with ${ENCODING_NAMES[ref]} would save ${formatSaving(savings, bytes.transfer)}`,
            savings,
            details,
          });
        }
      } else {
        const name = ENCODING_NAMES[encoding] ?? `\`${encoding}\``;
        // The same encoding at its default level may beat the reference encoding
        const same = original[encoding];
        const useSame = same != null && same < original[ref];
        const target = useSame ? same : original[ref];
        const savings = bytes.transfer - target;

        if (isSignificant(savings, bytes.transfer)) {
          const weaker = encoding !== ref && !useSame;
          findings.push({
            severity: weaker ? 'warning' : 'notice',
            message: weaker
              ? `Served with ${name} (${formatBytes(bytes.transfer)}); ${ENCODING_NAMES[ref]} would save ${formatSaving(savings, bytes.transfer)}`
              : `Served with ${name} at a lower level (${formatBytes(bytes.transfer)}); level ${LEVELS[useSame ? encoding : ref]}, a common default, would save ${formatSaving(savings, bytes.transfer)}`,
            savings,
            details,
          });
        }
      }
    }

    if (encoding && isPrecompressed(resource)) {
      findings.push({
        severity: 'notice',
        message: `Already-compressed ${resource.format.toUpperCase()} served with ${ENCODING_NAMES[encoding] ?? `\`${encoding}\``} encoding (${formatBytes(bytes.transfer)}, ${formatBytes(bytes.decoded)} decoded), which costs CPU for little or nothing`,
        savings: bytes.transfer - bytes.decoded,
      });
    }

    if (encoding && !varies(resource.headers)) {
      findings.push({
        severity: 'notice',
        message: 'Served compressed without `Vary: Accept-Encoding`—shared caches may hand the compressed variant to clients that can’t decode it',
      });
    }

    return findings;
  },
};