// The HTTP client: fetches over `node:http(s)` rather than `fetch()` to see
// the bytes as transferred, before content decoding

import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import pkg from '../../package.json' with { type: 'json' };

export const USER_AGENT = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Perfylactic/${pkg.version}`;

// What a current browser sends, so servers negotiate as they would for visitors
export const ACCEPT_ENCODING = 'gzip, deflate, br, zstd';

const ACCEPT = {
  html: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  css: 'text/css,*/*;q=0.1',
  image: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
};

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const decoders = {
  br: promisify(zlib.brotliDecompress),
  gzip: promisify(zlib.gunzip),
  zstd: promisify(zlib.zstdDecompress),
};
decoders['x-gzip'] = decoders.gzip;

const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);

// Servers disagree on whether `deflate` means zlib-wrapped or raw
async function decodeDeflate(buffer, options) {
  try {
    return await inflate(buffer, options);
  } catch {
    return inflateRaw(buffer, options);
  }
}

// Applies `Content-Encoding` codings in reverse, as listed
export async function decodeBody(buffer, encoding, maxBytes) {
  const codings = encoding.split(',').map(coding => coding.trim().toLowerCase()).filter(coding => coding && coding !== 'identity');
  let body = buffer;
  for (const coding of codings.reverse()) {
    const options = { maxOutputLength: maxBytes };
    if (coding === 'deflate') body = await decodeDeflate(body, options);
    else if (decoders[coding]) body = await decoders[coding](body, options);
    else throw new Error(`Unsupported content encoding \`${coding}\``);
  }
  return body;
}

function request(url, { agents, headers, timeout, maxBytes }) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.request(parsed, {
      agent: agents[parsed.protocol],
      headers,
      signal: AbortSignal.timeout(timeout),
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy(new Error(`Response larger than ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ res, wire: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', err => reject(err.name === 'TimeoutError' || err.name === 'AbortError' ? new Error(`Timed out after ${timeout / 1000} s`) : err));
    req.end();
  });
}

// One client per run, so connections get reused across requests to a host
export function createClient({ headers = {}, sendsHeaders = () => false, userAgent = USER_AGENT, timeout = 30000, maxBytes = 32 * 1024 * 1024, maxRedirects = 10, concurrency = 8 } = {}) {
  const agents = {
    'http:': new http.Agent({ keepAlive: true, maxSockets: 6 }),
    'https:': new https.Agent({ keepAlive: true, maxSockets: 6 }),
  };

  let active = 0;
  const waiting = [];
  async function limited(task) {
    if (active >= concurrency) await new Promise(resolve => waiting.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  }

  // Never rejects: failures come back as `error`, since one broken reference
  // shouldn’t end a page’s analysis
  async function get(url, { hint } = {}) {
    return limited(async () => {
      const redirects = [];
      const started = performance.now();
      let current = url;

      try {
        for (;;) {
          // Checked on every hop, so a redirect can’t carry them elsewhere
          const requestHeaders = {
            accept: ACCEPT[hint] ?? '*/*',
            'accept-encoding': ACCEPT_ENCODING,
            'user-agent': userAgent,
            ...(sendsHeaders(current) && headers),
          };
          const { res, wire } = await request(current, { agents, headers: requestHeaders, timeout, maxBytes });

          if (REDIRECT_STATUSES.has(res.statusCode) && res.headers.location) {
            if (redirects.length >= maxRedirects) throw new Error(`More than ${maxRedirects} redirects`);
            redirects.push({ url: current, status: res.statusCode });
            current = new URL(res.headers.location, current).href;
            continue;
          }

          const encoding = (res.headers['content-encoding'] ?? '').trim().toLowerCase();
          const body = await decodeBody(wire, encoding, maxBytes);
          return {
            url,
            urlFinal: current,
            status: res.statusCode,
            httpVersion: res.httpVersion,
            headers: res.headers,
            encoding: encoding && encoding !== 'identity' ? encoding : null,
            redirects,
            wire,
            body,
            duration: Math.round(performance.now() - started),
          };
        }
      } catch (err) {
        return { url, urlFinal: current, redirects, error: err.message };
      }
    });
  }

  function close() {
    for (const agent of Object.values(agents)) agent.destroy();
  }

  return { get, close };
}

// The protocols an HTTPS origin offers via ALPN; HTTP/1.1 only when it lists none
export function probeAlpn(origin, { timeout = 10000 } = {}) {
  const { hostname, port } = new URL(origin);
  return new Promise(resolve => {
    const socket = tls.connect({
      host: hostname,
      port: port || 443,
      servername: hostname,
      ALPNProtocols: ['h2', 'http/1.1'],
    }, () => {
      const protocol = socket.alpnProtocol || 'http/1.1';
      socket.end();
      resolve({ protocol });
    });
    socket.setTimeout(timeout, () => {
      socket.destroy();
      resolve({ error: 'Timed out' });
    });
    socket.on('error', err => resolve({ error: err.message }));
  });
}