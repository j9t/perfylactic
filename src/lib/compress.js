// Compressed sizes at a common default level of each encoding—what a resource
// would weigh if compressed on the fly as many servers do

import zlib from 'node:zlib';
import { promisify } from 'node:util';

export const ENCODINGS = ['gzip', 'br', 'zstd'];

export const ENCODING_NAMES = { br: 'Brotli', deflate: 'Deflate', gzip: 'Gzip', 'x-gzip': 'Gzip', zstd: 'Zstandard' };

export const LEVELS = { gzip: 6, br: 5, zstd: 3 };

const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);
const zstd = promisify(zlib.zstdCompress);

const compressors = {
  gzip: buffer => gzip(buffer, { level: LEVELS.gzip }),
  br: buffer => brotli(buffer, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: LEVELS.br,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
    },
  }),
  zstd: buffer => zstd(buffer, {
    params: {
      [zlib.constants.ZSTD_c_compressionLevel]: LEVELS.zstd,
      [zlib.constants.ZSTD_c_checksumFlag]: 0,
    },
  }),
};

// Only the encodings asked for, to save compressing what isn’t compared
export async function compressedSizes(buffer, encodings = ENCODINGS) {
  const sizes = await Promise.all(encodings.map(encoding => compressors[encoding](buffer)));
  return Object.fromEntries(encodings.map((encoding, index) => [encoding, sizes[index].length]));
}