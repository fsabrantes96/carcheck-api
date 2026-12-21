import { ApiProperty } from '@nestjs/swagger';
import {
  InspectionItem,
  InspectionResult,
} from '../../generated/prisma/client.js';

/** O que a resposta lê do laudo gravado (formato estrutural). */
export type StoredInspectionReport = {
  appointmentId: string;
  conclusion: string;
  createdAt: Date;
  items: readonly {
    item: InspectionItem;
    result: InspectionResult;
    note: string | null;
  }[];
};

const ITEM_ORDER = Object.values(InspectionItem);

export class InspectionReportItemResponseDto {
  @ApiProperty({ enum: InspectionItem, enumName: 'InspectionItem' })
  item: InspectionItem;
  @ApiProperty({ enum: InspectionResult, enumName: 'InspectionResult' })
  result: InspectionResult;
  @ApiProperty({ type: String, nullable: true })
  note: string | null;
}

/** O laudo, igual para os três participantes: sem ids de usuário e sem valores. */
export class InspectionReportResponseDto {
  @ApiProperty({ format: 'uuid' }) appointmentId: string;
  @ApiProperty({
    type: [InspectionReportItemResponseDto],
    description: 'Os itens avaliados, sempre na ordem do enum InspectionItem',
  })
  items: InspectionReportItemResponseDto[];
  @ApiProperty() conclusion: string;
  @ApiProperty() submittedAt: Date;

  static from(report: StoredInspectionReport): InspectionReportResponseDto {
    const dto = new InspectionReportResponseDto();
    dto.appointmentId = report.appointmentId;
    dto.items = [...report.items]
      .sort((a, b) => ITEM_ORDER.indexOf(a.item) - ITEM_ORDER.indexOf(b.item))
      .map(({ item, result, note }) =>
        Object.assign(new InspectionReportItemResponseDto(), {
          item,
          result,
          note,
        }),
      );
    dto.conclusion = report.conclusion;
    dto.submittedAt = report.createdAt;
    return dto;
  }
}
