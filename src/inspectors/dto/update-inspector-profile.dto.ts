import { PartialType } from '@nestjs/swagger';
import { CreateInspectorProfileDto } from './create-inspector-profile.dto.js';

/**
 * Edição parcial do perfil. Campo ausente não muda. null em qualquer campo do
 * perfil dá 400; dentro do address, só complement aceita null. Por padrão, o
 * PartialType deixaria o null passar, e ele chegaria ao Prisma como 500.
 */
export class UpdateInspectorProfileDto extends PartialType(
  CreateInspectorProfileDto,
  { skipNullProperties: false },
) {}
