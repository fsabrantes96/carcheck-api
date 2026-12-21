import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsObject,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  REPORT_CONCLUSION_MAX_LENGTH,
  REPORT_CONCLUSION_MIN_LENGTH,
  REPORT_ITEMS_COUNT,
  REPORT_NOTE_MAX_LENGTH,
} from '../../common/limits.js';
import { CodePointLength } from '../../common/validation/code-point-length.js';
import { Trim } from '../../common/validation/trim.js';
import {
  InspectionItem,
  InspectionResult,
} from '../../generated/prisma/client.js';

/** Cada item avaliado aparece uma vez só, qualquer que seja o resultado. */
function UniqueInspectionItems(): PropertyDecorator {
  return ValidateBy({
    name: 'uniqueInspectionItems',
    validator: {
      validate: (value: unknown) =>
        Array.isArray(value) &&
        new Set(
          value.map((entry: unknown) => (entry as { item?: unknown })?.item),
        ).size === value.length,
      defaultMessage: () => '$property não pode repetir o mesmo item',
    },
  });
}

export class InspectionReportItemDto {
  @ApiProperty({ enum: InspectionItem, enumName: 'InspectionItem' })
  @IsEnum(InspectionItem)
  item: InspectionItem;

  @ApiProperty({ enum: InspectionResult, enumName: 'InspectionResult' })
  @IsEnum(InspectionResult)
  result: InspectionResult;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: REPORT_NOTE_MAX_LENGTH,
    description:
      'Observação do item: obrigatória em ATTENTION e PROBLEM; em OK é opcional, e ausente, null ou vazia vira null',
  })
  @Trim()
  // Obrigatória em ATTENTION e PROBLEM; preenchida, o tamanho vale para
  // qualquer resultado. Resultado inválido é erro só do result.
  @ValidateIf(
    ({ result, note }: InspectionReportItemDto) =>
      result === InspectionResult.ATTENTION ||
      result === InspectionResult.PROBLEM ||
      (note !== undefined && note !== null && note !== ''),
  )
  @CodePointLength(1, REPORT_NOTE_MAX_LENGTH)
  note?: string | null;
}

export class SubmitInspectionReportDto {
  @ApiProperty({
    type: [InspectionReportItemDto],
    minItems: REPORT_ITEMS_COUNT,
    maxItems: REPORT_ITEMS_COUNT,
    description: 'Um de cada item avaliado, em qualquer ordem, sem repetir',
  })
  @IsArray()
  @ArrayMinSize(REPORT_ITEMS_COUNT)
  @ArrayMaxSize(REPORT_ITEMS_COUNT)
  @UniqueInspectionItems()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => InspectionReportItemDto)
  items: InspectionReportItemDto[];

  @ApiProperty({
    minLength: REPORT_CONCLUSION_MIN_LENGTH,
    maxLength: REPORT_CONCLUSION_MAX_LENGTH,
    description: 'Parecer final do avaliador',
  })
  @Trim()
  @CodePointLength(REPORT_CONCLUSION_MIN_LENGTH, REPORT_CONCLUSION_MAX_LENGTH)
  conclusion: string;
}
