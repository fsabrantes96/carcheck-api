import { ApiProperty } from '@nestjs/swagger';

/** As colunas do endereço no perfil: todas nulas num perfil sem endereço. */
export type InspectorAddressColumns = {
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressNeighborhood: string | null;
  addressZipCode: string | null;
};

/** Endereço completo do avaliador: só ele e os administradores o recebem. */
export class InspectorAddressResponseDto {
  @ApiProperty() street: string;
  @ApiProperty({ description: 'Número, ou "S/N"' }) number: string;
  @ApiProperty({ type: String, nullable: true }) complement: string | null;
  @ApiProperty() neighborhood: string;
  @ApiProperty({ example: '14780000', description: 'CEP, só os 8 dígitos' })
  zipCode: string;

  /** null quando o perfil não tem endereço. */
  static from(
    columns: InspectorAddressColumns,
  ): InspectorAddressResponseDto | null {
    const {
      addressStreet,
      addressNumber,
      addressNeighborhood,
      addressZipCode,
    } = columns;
    // O CHECK InspectorProfile_address_chk garante todos ou nenhum.
    if (
      addressStreet === null ||
      addressNumber === null ||
      addressNeighborhood === null ||
      addressZipCode === null
    )
      return null;

    const dto = new InspectorAddressResponseDto();
    dto.street = addressStreet;
    dto.number = addressNumber;
    dto.complement = columns.addressComplement;
    dto.neighborhood = addressNeighborhood;
    dto.zipCode = addressZipCode;
    return dto;
  }
}
