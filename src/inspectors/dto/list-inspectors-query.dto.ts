import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../common/dto/page-query.dto.js';
import { CITY_MAX_LENGTH } from '../../common/limits.js';
import { BrazilianStateField } from '../../common/validation/brazilian-state.js';
import { Trim } from '../../common/validation/trim.js';
import { InspectorSort } from '../inspector-sort.js';

export class ListInspectorsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    example: 'Barretos',
    maxLength: CITY_MAX_LENGTH,
    description:
      'Cidade do avaliador. Compara o texto inteiro, sem diferenciar maiúsculas, e o acento conta ("Sao Paulo" não acha "São Paulo"). Os espaços das pontas são ignorados, e um valor só com espaços não filtra',
  })
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(CITY_MAX_LENGTH)
  city?: string;

  @BrazilianStateField({ optional: true })
  state?: string;

  @ApiPropertyOptional({
    enum: InspectorSort,
    enumName: 'InspectorSort',
    default: InspectorSort.RECENT,
    description:
      'Ordem da lista: RECENT traz os perfis mais recentes primeiro; PRICE_ASC, o menor preço base primeiro',
  })
  @IsOptional()
  @IsEnum(InspectorSort)
  sort?: InspectorSort = InspectorSort.RECENT;
}
