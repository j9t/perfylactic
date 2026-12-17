// URL resolution and classification

// Resolves a reference to an absolute HTTP(S) URL without its fragment, or
// returns `null` for anything a page can’t fetch that way (`data:`, `mailto:`)
export function resolveURL(reference, base) {
  if (typeof reference !== 'string') return null;
  const trimmed = reference.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  try {
    const url = new URL(trimmed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

// Candidate URLs of a `srcset`, following the HTML parsing algorithm closely
// enough for URLs containing commas (common with image CDNs)
export function parseSrcset(value = '') {
  const urls = [];
  let position = 0;

  while (position < value.length) {
    while (position < value.length && /[\s,]/.test(value[position])) position++;
    if (position >= value.length) break;

    const start = position;
    while (position < value.length && !/\s/.test(value[position])) position++;
    let url = value.slice(start, position);

    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      // Skip descriptors up to the next comma outside parentheses
      let depth = 0;
      while (position < value.length) {
        const char = value[position];
        if (char === '(') depth++;
        else if (char === ')') depth = Math.max(0, depth - 1);
        else if (char === ',' && !depth) break;
        position++;
      }
      position++;
    }
    if (url) urls.push(url);
  }

  return urls;
}

// The host without a leading `www.`, so `www.example.com` and `static.example.com` relate
function baseHost(hostname) {
  return hostname.replace(/^www\./, '');
}

// Same host, a subdomain of the page’s host, or one of `firstPartyHosts`
// (exact hosts, or `.example.net` for a domain and its subdomains)
export function isFirstParty(url, urlPage, firstPartyHosts = []) {
  let host, pageHost;
  try {
    host = new URL(url).hostname;
    pageHost = baseHost(new URL(urlPage).hostname);
  } catch {
    return false;
  }
  const matches = pattern => pattern.startsWith('.')
    ? host === pattern.slice(1) || host.endsWith(pattern)
    : host === pattern;
  return host === pageHost || host.endsWith(`.${pageHost}`) || firstPartyHosts.some(matches);
}

// Hex (webpack and most others) or mixed-case base64url (Rollup, Vite);
// lowercase words with digits, like `blue_480`, aren’t hashes
function isHash(segment) {
  if (segment.length < 8 || !/\d/.test(segment)) return false;
  return (/^[a-f0-9]+$/i.test(segment) && /[a-f]/i.test(segment))
    || (/^[\w-]+$/.test(segment) && /[a-z]/.test(segment) && /[A-Z]/.test(segment));
}

// Whether the URL changes with its content (a hash in the file name, or a
// version parameter), so it can be cached for a long time
export function isVersioned(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // Every dot-separated part of the name, and what follows each `-`, `_`, or `~` in it
  const parts = parsed.pathname.split('/').pop().split('.').slice(0, -1);
  const hashed = parts.some(part => [part, ...[...part.matchAll(/[-_~]/g)].map(match => part.slice(match.index + 1))].some(isHash));
  const parameter = [...parsed.searchParams.keys()].some(key => /^(v|ver|version|hash|h|rev|cb|t|ts|build)$/i.test(key));
  return hashed || parameter;
}

export function isLocalHost(url) {
  try {
    const { hostname } = new URL(url);
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

// What a report shows for a URL: its path for the page’s own origin, the
// full URL for anything else
export function displayURL(url, urlPage) {
  try {
    const parsed = new URL(url);
    if (urlPage && parsed.origin === new URL(urlPage).origin) return `${parsed.pathname}${parsed.search}`;
  } catch {
    // Fall through to the URL as given
  }
  return url;
}