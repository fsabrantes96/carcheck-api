import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  ADDRESS_COMPLEMENT_MAX_LENGTH,
  ADDRESS_NEIGHBORHOOD_MAX_LENGTH,
  ADDRESS_NEIGHBORHOOD_MIN_LENGTH,
  ADDRESS_NUMBER_MAX_LENGTH,
  ADDRESS_NUMBER_MIN_LENGTH,
  ADDRESS_STREET_MAX_LENGTH,
  ADDRESS_STREET_MIN_LENGTH,
} from '../../common/limits.js';

/** Tira os espaços das pontas; valor que não é texto segue intacto. */
function Trim(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );
}

/** "14780-000" vira "14780000"; qualquer outro formato segue intacto. */
function StripZipCodeHyphen(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.replace(/^(\d{5})-(\d{3})$/, '$1$2')
      : value,
  );
}

/** Endereço do avaliador, sempre enviado inteiro (só complement é opcional). */
export class InspectorAddressDto {
  @ApiProperty({
    example: 'Rua das Oficinas',
    minLength: ADDRESS_STREET_MIN_LENGTH,
    maxLength: ADDRESS_STREET_MAX_LENGTH,
  })
  @Trim()
  @IsString()
  @MinLength(ADDRESS_STREET_MIN_LENGTH)
  @MaxLength(ADDRESS_STREET_MAX_LENGTH)
  street: string;

  @ApiProperty({
    example: '123',
    description: 'Número, ou "S/N"',
    minLength: ADDRESS_NUMBER_MIN_LENGTH,
    maxLength: ADDRESS_NUMBER_MAX_LENGTH,
  })
  @Trim()
  @IsString()
  @MinLength(ADDRESS_NUMBER_MIN_LENGTH)
  @MaxLength(ADDRESS_NUMBER_MAX_LENGTH)
  number: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Galpão 2',
    maxLength: ADDRESS_COMPLEMENT_MAX_LENGTH,
  })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_COMPLEMENT_MAX_LENGTH)
  complement?: string | null;

  @ApiProperty({
    example: 'Centro',
    minLength: ADDRESS_NEIGHBORHOOD_MIN_LENGTH,
    maxLength: ADDRESS_NEIGHBORHOOD_MAX_LENGTH,
  })
  @Trim()
  @IsString()
  @MinLength(ADDRESS_NEIGHBORHOOD_MIN_LENGTH)
  @MaxLength(ADDRESS_NEIGHBORHOOD_MAX_LENGTH)
  neighborhood: string;

  // O @Matches já fixa o tamanho: não precisa de @MaxLength.
  @ApiProperty({
    example: '14780-000',
    description: 'CEP com 8 dígitos, com ou sem hífen; gravado só com dígitos',
    pattern: String.raw`^\d{5}-?\d{3}$`,
  })
  @StripZipCodeHyphen()
  @IsString()
  @Matches(/^\d{8}$/)
  zipCode: string;
}
