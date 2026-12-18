// A local HTTP server serving fixed responses, test fixtures, and the CLI
// spawn helper the test files use

import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const scriptPath = path.join(__dirname, '..', 'bin', 'perfylactic.js');

const encoders = {
  // Quality 1 leaves room for a comparison with the reference levels
  br: body => zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 1 } }),
  gzip: body => zlib.gzipSync(body, { level: 1 }),
};

// Routes map paths to `{ body, type, encoding, status, headers }`; the
// server is reachable as `127.0.0.1` and `localhost`, two hosts for telling
// first from third party; `requests` lists what it received
export async function startServer(routes) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ host: req.headers.host.split(':')[0], path: req.url, headers: req.headers });
    const route = routes[req.url];
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    let body = Buffer.from(route.body ?? '');
    const headers = { ...(route.type && { 'content-type': route.type }), ...route.headers };
    if (route.encoding) {
      body = encoders[route.encoding](body);
      headers['content-encoding'] = route.encoding;
      headers.vary ??= 'Accept-Encoding';
    }
    res.writeHead(route.status ?? 200, headers);
    res.end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    origin: `http://127.0.0.1:${port}`,
    originOther: `http://localhost:${port}`,
    requests,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

// Async rather than `spawnSync()`, so the server in the same process keeps responding
export function run(args, { cwd } = {}) {
  // `FORCE_COLOR`, which `node --test` sets in terminals, would override `NO_COLOR`
  const env = { ...process.env, NO_COLOR: '1' };
  delete env.FORCE_COLOR;
  return new Promise(resolve => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => (stdout += chunk));
    child.stderr.on('data', chunk => (stderr += chunk));
    child.on('close', status => resolve({ stdout, stderr, status }));
  });
}

export const CACHE_LONG = { 'cache-control': 'max-age=31536000, immutable' };

// Deterministic pseudo-random words, so fixtures compress like real code
// rather than like repetitions
function words(seed) {
  let state = seed;
  const next = () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 2147483648;
  const word = () => Array.from({ length: 4 + Math.floor(next() * 8) }, () => 'abcdefghijklmnopqrstuvwxyz'[Math.floor(next() * 26)]).join('');
  const hex = () => Math.floor(next() * 0xffffff).toString(16).padStart(6, '0');
  const number = () => Math.floor(next() * 100);
  return { word, hex, number };
}

// Readable CSS that minifies well (comments, whitespace, long forms)
export function cssVerbose(seed = 1, rules = 150) {
  const { word, hex, number } = words(seed);
  return Array.from({ length: rules }, () => `/* ${word()} ${word()} ${word()} */
.${word()}-${word()} .${word()} {
  margin: ${number()}px 0px ${number()}px 0px;
  color: #${hex()};
  background-color: rgba(${number()}, ${number()}, ${number()}, 1.0);
  font-weight: bold;
}
`).join('\n');
}

// Readable JS that minifies well
export function jsVerbose(seed = 1, functions = 80) {
  const { word, number } = words(seed);
  return Array.from({ length: functions }, () => {
    const name = word();
    return `
// Handles the ${word()} ${word()} event
function ${name}Handler(${word()}Event) {
  const ${word()}Value = document.querySelector('.${word()}').getAttribute('data-${word()}');
  if (${name}Handler.counter > ${number()}) {
    console.log('${word()} ${word()} ${word()}');
  }
  return ${number()} + ${number()};
}
`;
  }).join('\n');
}

// A minimal JPEG: SOI, an APP1 (Exif) segment of `size` bytes, an APP2 (ICC)
// segment, then the start of scan—enough for the metadata reader
export function jpegWithMetadata(size) {
  const exif = Buffer.alloc(size + 4);
  exif.writeUInt16BE(0xffe1, 0);
  exif.writeUInt16BE(size + 2, 2);
  const icc = Buffer.from([0xff, 0xe2, 0x00, 0x04, 0x00, 0x00]);
  const scan = Buffer.from([0xff, 0xda, 0x00, 0x02, 0x12, 0x34, 0xff, 0xd9]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), exif, icc, scan]);
}