// The same content downloaded under more than one URL

import { createHash } from 'node:crypto';
import { formatBytes } from '../lib/format.js';
import { isConditional } from '../lib/references.js';
import { displayURL } from '../lib/urls.js';

export default {
  id: 'duplicates',
  description: 'No content is downloaded twice under different URLs',
  page({ resources, body, urlPage }) {
    const groups = new Map();
    for (const resource of resources) {
      const buffer = resource.inline || resource.error ? null : body(resource);
      if (!buffer?.length) continue;
      const hash = createHash('sha256').update(buffer).digest('hex');
      if (!groups.has(hash)) groups.set(hash, []);
      groups.get(hash).push(resource);
    }

    const findings = [];
    for (const [first, ...copies] of groups.values()) {
      for (const copy of copies) {
        findings.push({
          resource: copy,
          // Fonts split by `unicode-range` often repeat, but are rarely all used
          severity: isConditional(copy) ? 'notice' : 'warning',
          message: `Same content as ${displayURL(first.url, urlPage)}, downloaded again (${formatBytes(copy.bytes.transfer)}) under a different URL`,
          savings: copy.bytes.transfer,
          details: { original: first.url },
        });
      }
    }
    return findings;
  },
};