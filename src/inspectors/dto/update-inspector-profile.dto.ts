import { PartialType } from '@nestjs/swagger';
import { CreateInspectorProfileDto } from './create-inspector-profile.dto.js';

/**
 * Edição parcial do perfil. Campo ausente não muda; campo null é erro de
 * validação (400): por padrão o PartialType deixaria o null passar, e ele
 * chegaria ao Prisma como 500.
 */
export class UpdateInspectorProfileDto extends PartialType(
  CreateInspectorProfileDto,
  { skipNullProperties: false },
) {}
