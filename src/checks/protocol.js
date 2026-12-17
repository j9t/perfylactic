// HTTP versions per origin: HTTP/1.1 limits browsers to a few parallel
// connections, and plain HTTP rules out HTTP/2 altogether

import { probeAlpn } from '../lib/fetch.js';
import { plural } from '../lib/format.js';
import { isLocalHost } from '../lib/urls.js';

export default {
  id: 'protocol',
  description: 'Origins are served over HTTPS with HTTP/2 or newer',
  async page({ resources, options }) {
    const origins = new Map();
    for (const resource of resources) {
      if (resource.inline || !resource.status) continue;
      const { origin } = new URL(resource.urlFinal);
      if (isLocalHost(origin)) continue;
      if (!origins.has(origin)) origins.set(origin, []);
      origins.get(origin).push(resource);
    }

    const findings = await Promise.all([...origins].map(async ([origin, served]) => {
      const base = { url: origin, firstParty: served.some(resource => resource.firstParty) };
      const count = plural(served.length, 'resource');

      if (origin.startsWith('http:')) {
        return { ...base, severity: 'warning', message: `Serves ${count} over unencrypted HTTP, which limits browsers to HTTP/1.1` };
      }
      const { protocol, error } = await probeAlpn(origin, { timeout: options.timeout });
      if (error) return { ...base, severity: 'notice', message: `Could not determine the HTTP version (${error})` };
      if (protocol !== 'h2') {
        return { ...base, severity: 'warning', message: `Serves ${count} over HTTP/1.1 only; HTTP/2 multiplexes requests over one connection` };
      }
    }));
    return findings.filter(Boolean);
  },
};