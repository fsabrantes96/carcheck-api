import sharp from 'sharp';

/** Imagens dos testes, todas geradas por código. */
function solid(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 3, background: '#3366cc' },
  });
}

export const jpeg = (width: number, height: number) =>
  solid(width, height).jpeg().toBuffer();

export const png = (width: number, height: number) =>
  solid(width, height).png().toBuffer();

export const webp = (width: number, height: number) =>
  solid(width, height).webp().toBuffer();

export const gif = (width: number, height: number) =>
  solid(width, height).gif().toBuffer();

export const transparentPng = (width: number, height: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();

/** JPEG com marca da câmera, GPS e orientação 6 (girar 90° para a direita). */
export const jpegWithGps = (width: number, height: number) =>
  solid(width, height)
    .jpeg()
    .withExif({
      IFD0: { Make: 'CarCheckCam' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '23/1 30/1 0/1' },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();

/** O EXIF tem o ponteiro para o bloco de GPS (tag 0x8825 no IFD0)? */
export function hasGpsBlock(exif: Buffer): boolean {
  const start = exif.subarray(0, 4).toString('latin1') === 'Exif' ? 6 : 0;
  const tiff = exif.subarray(start);
  const little = tiff.subarray(0, 2).toString('latin1') === 'II';
  const u16 = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const ifd0 = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < u16(ifd0); i++) {
    if (u16(ifd0 + 2 + i * 12) === 0x8825) return true;
  }
  return false;
}
