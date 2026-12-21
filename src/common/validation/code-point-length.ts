import { ValidateBy } from 'class-validator';
import type { ValidationOptions } from 'class-validator';

export const CODE_POINT_LENGTH = 'codePointLength';

/**
 * Tamanho do texto em code points, como o char_length do Postgres. O
 * @MinLength/@MaxLength do class-validator desconta os seletores de variação
 * (U+FE0F): um texto aceito por eles estouraria o CHECK do banco (500).
 */
export function CodePointLength(
  min: number,
  max: number,
  options?: ValidationOptions,
): PropertyDecorator {
  return ValidateBy(
    {
      name: CODE_POINT_LENGTH,
      constraints: [min, max],
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return false;
          const length = Array.from(value).length;
          return length >= min && length <= max;
        },
        defaultMessage: () =>
          '$property deve ter de $constraint1 a $constraint2 caracteres',
      },
    },
    options,
  );
}
