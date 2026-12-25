// Invented pictures for the tests.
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
