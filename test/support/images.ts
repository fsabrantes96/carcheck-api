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

const XMP =
  '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
  '<dc:creator>CarCheckCam</dc:creator>' +
  '</rdf:Description></rdf:RDF></x:xmpmeta>';

/** JPEG com marca da câmera, GPS, XMP e orientação 6 (90° para a direita). */
export const jpegWithGps = (width: number, height: number) =>
  solid(width, height)
    .jpeg()
    .withExif({
      IFD0: { Make: 'CarCheckCam' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '23/1 30/1 0/1' },
    })
    .withMetadata({ orientation: 6 })
    .withXmp(XMP)
    .toBuffer();

/**
 * JPEG baseline que decodifica normalmente, mas gera o aviso "Invalid SOS
 * parameters" no libjpeg: o campo Se do cabeçalho SOS vale 0 em vez de 63.
 */
export async function jpegWithSosWarning(
  width: number,
  height: number,
): Promise<Buffer> {
  const data = await jpeg(width, height);
  const sos = data.indexOf(Buffer.from([0xff, 0xda]));
  // Depois do marcador vem o tamanho do segmento; Se é o penúltimo byte dele.
  const se = sos + 2 + data.readUInt16BE(sos + 2) - 2;
  if (sos < 0 || data[se] !== 63) {
    throw new Error('cabeçalho SOS inesperado: a imagem não é baseline');
  }
  data[se] = 0;
  return data;
}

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
