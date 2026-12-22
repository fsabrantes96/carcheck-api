import { BadRequestException } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { INVALID_PHOTO_VARIANT_MESSAGE } from '../common/http/http-error-messages.js';
import { PHOTO_VARIANTS } from './photo-variant.js';
import type { PhotoVariant } from './photo-variant.js';

/** Valida o parâmetro :variant (400 VALIDATION_FAILED). */
export const parsePhotoVariantPipe: PipeTransform<string, PhotoVariant> = {
  transform(value: string): PhotoVariant {
    const variant = PHOTO_VARIANTS.find((known) => known === value);
    if (!variant) {
      throw new BadRequestException([INVALID_PHOTO_VARIANT_MESSAGE]);
    }
    return variant;
  },
};
