// Images: metadata that adds bytes without affecting display, and formats
// with more compact successors

import { formatBytes, formatSaving } from '../lib/format.js';

// APP1 (Exif, XMP), APP12 (Ducky), APP13 (IPTC), and comments; APP2 (ICC
// profiles) and APP14 (Adobe color transform) affect rendering, so they stay
const JPEG_METADATA = new Set([0xe1, 0xec, 0xed, 0xfe]);

function jpegMetadata(buffer) {
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) return 0;
  let bytes = 0;
  let position = 2;
  while (position + 4 <= buffer.length && buffer[position] === 0xff) {
    const marker = buffer[position + 1];
    // Start of scan: the image data follows
    if (marker === 0xda || marker === 0xd9) break;
    const length = buffer.readUInt16BE(position + 2);
    if (JPEG_METADATA.has(marker)) bytes += 2 + length;
    position += 2 + length;
  }
  return bytes;
}

const PNG_METADATA = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME', 'eXIf']);

function pngMetadata(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) return 0;
  let bytes = 0;
  let position = 8;
  while (position + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(position);
    const type = buffer.toString('latin1', position + 4, position + 8);
    if (PNG_METADATA.has(type)) bytes += 12 + length;
    if (type === 'IEND') break;
    position += 12 + length;
  }
  return bytes;
}

function webpMetadata(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'RIFF' || buffer.toString('latin1', 8, 12) !== 'WEBP') return 0;
  let bytes = 0;
  let position = 12;
  while (position + 8 <= buffer.length) {
    const type = buffer.toString('latin1', position, position + 4);
    const length = buffer.readUInt32LE(position + 4);
    const size = 8 + length + (length % 2);
    if (type === 'EXIF' || type === 'XMP ') bytes += size;
    position += size;
  }
  return bytes;
}

const METADATA_READERS = { jpeg: jpegMetadata, png: pngMetadata, webp: webpMetadata };

// Reading stops at the first malformed structure rather than guessing past it
function metadataBytes(format, buffer) {
  try {
    return METADATA_READERS[format]?.(buffer) ?? 0;
  } catch {
    return 0;
  }
}

const LEGACY_FORMATS = { gif: 'GIF', jpeg: 'JPEG', png: 'PNG' };

export default {
  id: 'images',
  description: 'Images carry no needless metadata, and use compact formats',
  resource(resource, { body, thresholds, isSignificant }) {
    if (resource.kind !== 'image' || resource.error || !resource.bytes) return;
    const findings = [];
    const buffer = body(resource);
    const { decoded } = resource.bytes;

    const metadata = buffer ? metadataBytes(resource.format, buffer) : 0;
    if (metadata && isSignificant(metadata, decoded)) {
      findings.push({
        severity: 'warning',
        message: `Carries ${formatSaving(metadata, decoded)} of metadata (Exif, XMP, comments, and the like); keep orientation and color profile when stripping it`,
        savings: metadata,
      });
    }

    if (LEGACY_FORMATS[resource.format] && decoded >= thresholds.modernImageMinSize) {
      findings.push({
        severity: 'notice',
        message: `Served as ${LEGACY_FORMATS[resource.format]} (${formatBytes(decoded)}) although the request accepted AVIF and WebP, which are typically 25–50% smaller${resource.format === 'gif' ? ' (or, if animated, a video)' : ''}`,
      });
    }

    return findings;
  },
};