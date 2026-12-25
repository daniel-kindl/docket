// The image formats that a page may show, known by their content (SPEC.md, R-057).

export type Format = 'png' | 'jpeg' | 'gif' | 'webp';

const PNG_START = Buffer.from('89504e470d0a1a0a', 'hex');

/** The format that the first bytes say. The browser of the owner goes by them too. */
export function readFormat(start: Buffer): Format | undefined {
  if (start.subarray(0, 8).equals(PNG_START)) {
    return 'png';
  }
  if (start.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return 'jpeg';
  }
  const text = start.toString('latin1');
  if (/^GIF8[79]a/.test(text)) {
    return 'gif';
  }
  return /^RIFF[^]{4}WEBP/.test(text) ? 'webp' : undefined;
}

/**
 * Whether the file has all its parts up to the end that its format defines. It decodes no pixels,
 * so it also works for an image that is too large to decode.
 */
export function isComplete(bytes: Buffer, format: Format): boolean {
  switch (format) {
    case 'png':
      return isCompletePng(bytes);
    case 'jpeg':
      return isCompleteJpeg(bytes);
    case 'gif':
      return isCompleteGif(bytes);
    case 'webp':
      return bytes.length >= 12 && bytes.readUInt32LE(4) + 8 <= bytes.length;
  }
}

/** Chunks with a length, a type, the data and a checksum. */
function isCompletePng(bytes: Buffer): boolean {
  for (let at = PNG_START.length; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (bytes.toString('latin1', at + 4, at + 8) === 'IEND') {
      return end <= bytes.length;
    }
    at = end;
  }
  return false;
}

/** Segments with a length, then the pixels, in which the end marker cannot occur. */
function isCompleteJpeg(bytes: Buffer): boolean {
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1];
    if (marker === 0xda) {
      return bytes.includes(Buffer.from('ffd9', 'hex'), at);
    }
    // A marker can have more than one 0xff before it.
    at += marker === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2);
  }
  return false;
}

/** Blocks, each with parts of up to 255 bytes and an empty part at the end. */
function isCompleteGif(bytes: Buffer): boolean {
  const colors = (flags: number): number => ((flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 7) + 1));
  let at = 13 + colors(bytes[10] ?? 0);
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x3b) {
      return true;
    }
    if (block !== 0x21 && block !== 0x2c) {
      return false;
    }
    at += block === 0x21 ? 2 : 11 + colors(bytes[at + 9] ?? 0);
    for (let size = bytes[at] ?? 0; size > 0; size = bytes[at] ?? 0) {
      at += size + 1;
    }
    at++;
  }
  return false;
}
