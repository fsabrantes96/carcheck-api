import { ValidateBy } from 'class-validator';
import type { ValidationOptions } from 'class-validator';

export const CODE_POINT_LENGTH = 'codePointLength';

/** Provisório: recusa tudo, até o feat. */
export function CodePointLength(
  min: number,
  max: number,
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: CODE_POINT_LENGTH,
      constraints: [min, max],
      validator: { validate: () => false },
    },
    options,
  );
}
