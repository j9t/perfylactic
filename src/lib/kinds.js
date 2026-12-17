// What a resource is: judged by its content type, then by its URL’s
// extension, then by how it was referenced

export const TEXT_KINDS = new Set(['html', 'css', 'js', 'json', 'svg', 'xml', 'text']);

// Binary formats that still compress well over HTTP
const COMPRESSIBLE_FORMATS = new Set(['bmp', 'eot', 'ico', 'otf', 'ttf']);

// Formats whose bytes are already compressed, so HTTP compression only costs CPU
const PRECOMPRESSED_FORMATS = new Set(['avif', 'gif', 'jpeg', 'jxl', 'png', 'webp', 'woff', 'woff2', 'zip', 'gz', 'br', 'zst']);

const TYPES = new Map([
  ['application/atom+xml', ['xml']],
  ['application/ecmascript', ['js']],
  ['application/font-sfnt', ['font', 'ttf']],
  ['application/font-woff', ['font', 'woff']],
  ['application/font-woff2', ['font', 'woff2']],
  ['application/gzip', ['other', 'gz']],
  ['application/javascript', ['js']],
  ['application/json', ['json']],
  ['application/ld+json', ['json']],
  ['application/manifest+json', ['json']],
  ['application/rss+xml', ['xml']],
  ['application/vnd.ms-fontobject', ['font', 'eot']],
  ['application/wasm', ['other', 'wasm']],
  ['application/x-font-opentype', ['font', 'otf']],
  ['application/x-font-ttf', ['font', 'ttf']],
  ['application/x-font-woff', ['font', 'woff']],
  ['application/x-javascript', ['js']],
  ['application/xhtml+xml', ['html']],
  ['application/xml', ['xml']],
  ['application/zip', ['other', 'zip']],
  ['image/svg+xml', ['svg']],
  ['image/vnd.microsoft.icon', ['image', 'ico']],
  ['image/x-icon', ['image', 'ico']],
  ['text/css', ['css']],
  ['text/ecmascript', ['js']],
  ['text/html', ['html']],
  ['text/javascript', ['js']],
  ['text/xml', ['xml']],
]);

const EXTENSIONS = new Map([
  ['avif', ['image', 'avif']],
  ['bmp', ['image', 'bmp']],
  ['cjs', ['js']],
  ['css', ['css']],
  ['eot', ['font', 'eot']],
  ['gif', ['image', 'gif']],
  ['htm', ['html']],
  ['html', ['html']],
  ['ico', ['image', 'ico']],
  ['jpeg', ['image', 'jpeg']],
  ['jpg', ['image', 'jpeg']],
  ['js', ['js']],
  ['json', ['json']],
  ['jxl', ['image', 'jxl']],
  ['m4a', ['media']],
  ['map', ['json']],
  ['mjs', ['js']],
  ['mov', ['media']],
  ['mp3', ['media']],
  ['mp4', ['media']],
  ['ogg', ['media']],
  ['otf', ['font', 'otf']],
  ['png', ['image', 'png']],
  ['svg', ['svg']],
  ['ttf', ['font', 'ttf']],
  ['txt', ['text']],
  ['wasm', ['other', 'wasm']],
  ['wav', ['media']],
  ['webm', ['media']],
  ['webmanifest', ['json']],
  ['webp', ['image', 'webp']],
  ['woff', ['font', 'woff']],
  ['woff2', ['font', 'woff2']],
  ['xml', ['xml']],
]);

// Types servers send when they don’t know better, which shouldn’t outrank the extension
const GENERIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'text/plain']);

export function parseContentType(header = '') {
  const [type, ...params] = header.split(';');
  const charset = params.map(param => param.trim().match(/^charset\s*=\s*"?([^";]+)"?/i)).find(Boolean);
  return { mimeType: type.trim().toLowerCase(), charset: charset?.[1].toLowerCase() };
}

function fromType(mimeType) {
  if (TYPES.has(mimeType)) return TYPES.get(mimeType);
  const [main, sub = ''] = mimeType.split('/');
  if (sub.endsWith('+json')) return ['json'];
  if (sub.endsWith('+xml')) return ['xml'];
  if (main === 'font') return ['font', sub.replace(/^x-/, '')];
  if (main === 'image') return ['image', sub === 'jpg' || sub === 'pjpeg' ? 'jpeg' : sub];
  if (main === 'audio' || main === 'video') return ['media'];
  if (main === 'text') return ['text'];
  return null;
}

export function extensionOf(url) {
  try {
    return new URL(url).pathname.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? '';
  } catch {
    return '';
  }
}

// `hint` is the kind the reference implied (`<link rel=stylesheet>` → `css`)
export function classify({ contentType = '', url = '', hint } = {}) {
  const { mimeType, charset } = parseContentType(contentType);
  const extension = extensionOf(url);
  const match = (!GENERIC_TYPES.has(mimeType) && fromType(mimeType))
    || EXTENSIONS.get(extension)
    || (hint && [hint])
    || (mimeType === 'text/plain' && ['text'])
    || ['other'];
  const [kind, format = kind === 'image' || kind === 'font' ? extension : kind] = match;
  return { kind, format, mimeType, charset };
}

export function isText(kind) {
  return TEXT_KINDS.has(kind);
}

// Whether HTTP compression helps, independent of whether the server applied it
export function isCompressible({ kind, format }) {
  return isText(kind) || COMPRESSIBLE_FORMATS.has(format);
}

export function isPrecompressed({ kind, format }) {
  return kind === 'media' || PRECOMPRESSED_FORMATS.has(format);
}