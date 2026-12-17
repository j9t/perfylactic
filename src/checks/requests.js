// Resources that fail to load, or load only after redirects

import { plural } from '../lib/format.js';
import { isConditional, isDefaultFavicon } from '../lib/references.js';

export default {
  id: 'requests',
  description: 'Referenced resources load, without redirects',
  resource(resource, { page }) {
    if (resource.inline) return;
    const findings = [];
    const via = resource.referrers[0]?.via;

    if (resource.error && isDefaultFavicon(resource)) {
      findings.push({
        severity: 'warning',
        message: `Failed to load: ${resource.error}; browsers request it when a page names no icon, which \`<link rel=icon href="data:,">\` prevents`,
      });
    } else if (resource.error) {
      // A CSS reference may belong to a rule no page uses
      const conditional = isConditional(resource);
      findings.push({
        severity: conditional ? 'warning' : 'error',
        message: `Failed to load: ${resource.error}${via ? ` (referenced via \`${via}\`${conditional ? ', so only requested where a rule using it applies' : ''})` : ''}`,
      });
    }

    if (resource.redirects?.length) {
      const hops = resource.redirects.length;
      findings.push({
        // A redirect to the page itself is often canonicalization, worth knowing but not fixing
        severity: resource === page ? 'notice' : 'warning',
        message: `Redirected ${plural(hops, 'time')} to ${resource.urlFinal}; each redirect costs a round trip`,
        details: { redirects: resource.redirects, urlFinal: resource.urlFinal },
      });
    }

    return findings;
  },
};