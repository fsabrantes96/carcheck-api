import { Transform } from 'class-transformer';

/** Tira os espaços das pontas; valor que não é texto segue intacto. */
export function Trim(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}
