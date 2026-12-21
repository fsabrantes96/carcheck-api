/** Provisório: sem validadores, até o feat. */
export class InspectionReportItemDto {
  item: string;
  result: string;
  note?: string | null;
}

/** Provisório: sem validadores, até o feat. */
export class SubmitInspectionReportDto {
  items: InspectionReportItemDto[];
  conclusion: string;
}
