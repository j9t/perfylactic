// HTTP caching of subresources: whether repeat visits can reuse them

import { formatDuration } from '../lib/format.js';
import { isVersioned } from '../lib/urls.js';

export function parseCacheControl(header = '') {
  const directives = {};
  for (const part of header.split(',')) {
    const [name, value] = part.trim().split('=');
    if (!name) continue;
    directives[name.toLowerCase()] = value == null ? true : value.replace(/^"|"$/g, '');
  }
  return directives;
}

// Freshness lifetime in seconds, from `max-age` or `Expires`; `null` if neither is set
export function maxAgeOf(headers) {
  const directives = parseCacheControl(headers['cache-control']);
  if (directives['max-age'] != null) {
    const seconds = Number.parseInt(directives['max-age'], 10);
    return Number.isNaN(seconds) ? 0 : seconds;
  }
  if (headers.expires) {
    const expires = Date.parse(headers.expires);
    const date = headers.date ? Date.parse(headers.date) : Date.now();
    return Number.isNaN(expires) ? 0 : Math.max(0, Math.round((expires - date) / 1000));
  }
  return null;
}

export default {
  id: 'caching',
  description: 'Subresources can be cached, fingerprinted ones for a long time',
  resource(resource, { page, thresholds }) {
    if (resource.inline || resource.error || resource.status !== 200 || !resource.headers) return;
    const { headers } = resource;
    const directives = parseCacheControl(headers['cache-control']);
    const maxAge = maxAgeOf(headers);
    const validators = Boolean(headers.etag || headers['last-modified']);
    const revalidates = directives['no-cache'] || maxAge === 0;

    const missingValidators = {
      severity: resource === page ? 'notice' : 'warning',
      message: 'Revalidated on every use, but without `ETag` or `Last-Modified`, so downloaded in full each time',
    };

    // How long to cache documents depends on how they change; only the missing validators matter
    if (resource === page) return revalidates && !directives['no-store'] && !validators ? missingValidators : undefined;

    if (directives['no-store']) {
      return { severity: 'warning', message: '`Cache-Control: no-store` makes browsers download it again on every visit' };
    }
    if (maxAge == null && !directives['no-cache']) {
      return {
        severity: 'warning',
        message: validators
          ? 'No `Cache-Control: max-age` or `Expires`—browsers guess how long to cache it'
          : 'No `Cache-Control: max-age`, `Expires`, or validators—browsers may not cache it at all',
      };
    }
    if (isVersioned(resource.urlFinal) && (maxAge ?? 0) < thresholds.versionedMaxAge) {
      return {
        severity: 'warning',
        message: `URL looks fingerprinted, but is cached for only ${formatDuration(maxAge ?? 0)}; consider \`Cache-Control: max-age=31536000, immutable\``,
        details: { maxAge, cacheControl: headers['cache-control'] },
      };
    }
    if (revalidates && !validators) return missingValidators;
  },
};