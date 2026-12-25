// Invented pictures for the tests.
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { crc32, createDeflate } from 'node:zlib';
import sharp from 'sharp';

type Format = 'png' | 'jpeg' | 'gif' | 'webp';

export async function picture(
  width: number,
  height: number,
  format: Format = 'png',
): Promise<Buffer> {
  const background = { r: 30, g: 90, b: 160 };
  return sharp({ create: { width, height, channels: 3, background }, limitInputPixels: false })
    .toFormat(format)
    .toBuffer();
}

/** A valid picture of exactly this size. The programs that read it ignore what follows its end. */
export async function pictureOf(size: number): Promise<Buffer> {
  const start = await picture(10, 10);
  return Buffer.concat([start, Buffer.alloc(size - start.length, 7)]);
}

export async function sizeOf(bytes: Buffer): Promise<{ width: number; height: number }> {
  const { width, height } = await sharp(bytes).metadata();
  return { width, height };
}

/** A camera stores a photo lying down, with a note how to turn it. */
export async function turned(width: number, height: number): Promise<Buffer> {
  return sharp(await picture(width, height))
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/** A black interlaced PNG with 16 bits for each of the four colors. */
export async function interlaced(width: number, height: number): Promise<Buffer> {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([16, 6, 0, 0, 1], 8);
  // The seven passes: the first pixel and the step, in both directions.
  const passes = [
    [0, 8, 0, 8],
    [4, 8, 0, 8],
    [0, 4, 4, 8],
    [2, 4, 0, 4],
    [0, 2, 2, 4],
    [1, 2, 0, 2],
    [0, 1, 1, 2],
  ] as const;
  const size = passes.reduce(
    (sum, [x, stepX, y, stepY]) =>
      sum + Math.ceil((height - y) / stepY) * (1 + 8 * Math.ceil((width - x) / stepX)),
    0,
  );
  const zeros = function* (): Generator<Buffer> {
    for (let left = size; left > 0; left -= 1_000_000) {
      yield Buffer.alloc(Math.min(left, 1_000_000));
    }
  };
  const data = await buffer(Readable.from(zeros()).pipe(createDeflate({ level: 1 })));
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    chunk('IDAT', data),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
