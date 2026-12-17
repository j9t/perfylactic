// Turning response bodies into text

// HTML declares its charset in the first 1,024 bytes, if at all
function sniffHTMLCharset(buffer) {
  const head = buffer.subarray(0, 1024).toString('latin1');
  return head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1];
}

export function decodeText(buffer, { charset, kind } = {}) {
  const label = charset ?? (kind === 'html' ? sniffHTMLCharset(buffer) : undefined) ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}