import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { Semaphore } from '../common/concurrency/semaphore.js';
import { ErrorCode, withCode } from '../common/errors/error-code.js';
import { INVALID_PHOTO_MESSAGE } from '../common/http/http-error-messages.js';
import {
  PHOTO_CARD_MAX_WIDTH,
  PHOTO_FULL_MAX_SIDE,
  PHOTO_MAX_INPUT_PIXELS,
  PHOTO_PROCESSING_CONCURRENCY,
} from '../common/limits.js';

// Sem o cache de operações do libvips: cada foto é processada uma vez só.
sharp.cache(false);

export interface ProcessedPhoto {
  full: Buffer;
  card: Buffer;
  /** Da versão full. */
  width: number;
  height: number;
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * JPEG, PNG ou WebP pelos primeiros bytes, antes de entregar ao sharp: o
 * libvips interpretaria um SVG só para dizer o formato.
 */
function hasAcceptedSignature(data: Buffer): boolean {
  return (
    data.subarray(0, 3).equals(JPEG_SIGNATURE) ||
    data.subarray(0, 8).equals(PNG_SIGNATURE) ||
    (data.toString('latin1', 0, 4) === 'RIFF' &&
      data.toString('latin1', 8, 12) === 'WEBP')
  );
}

function invalidPhoto(): BadRequestException {
  return new BadRequestException(
    withCode(ErrorCode.INVALID_PHOTO, INVALID_PHOTO_MESSAGE),
  );
}

/**
 * Recodifica a foto recebida em duas versões WebP. A saída nasce dos pixels:
 * nenhum metadado do original (EXIF, GPS, XMP, IPTC) vai junto.
 */
@Injectable()
export class PhotoProcessor {
  private readonly logger = new Logger(PhotoProcessor.name);
  private readonly semaphore = new Semaphore(PHOTO_PROCESSING_CONCURRENCY);

  async process(input: Buffer): Promise<ProcessedPhoto> {
    if (!hasAcceptedSignature(input)) throw invalidPhoto();
    return this.semaphore.run(() => this.encode(input));
  }

  private async encode(input: Buffer): Promise<ProcessedPhoto> {
    try {
      // O original é decodificado uma vez; as duas versões saem dos pixels.
      const { data, info } = await sharp(input, {
        limitInputPixels: PHOTO_MAX_INPUT_PIXELS,
        // 'error', não 'warning': há câmeras que gravam cabeçalhos que só geram
        // aviso no libjpeg. Arquivo cortado continua sendo erro.
        failOn: 'error',
      })
        .autoOrient()
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .resize({
          width: PHOTO_FULL_MAX_SIDE,
          height: PHOTO_FULL_MAX_SIDE,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const { width, height, channels } = info;
      const pixels = () => sharp(data, { raw: { width, height, channels } });
      const full = await pixels().webp().toBuffer();
      const card = await pixels()
        .resize({ width: PHOTO_CARD_MAX_WIDTH, withoutEnlargement: true })
        .webp()
        .toBuffer();
      return { full, card, width, height };
    } catch (error) {
      this.logger.warn(`Imagem recusada: ${String(error)}`);
      throw invalidPhoto();
    }
  }
}
