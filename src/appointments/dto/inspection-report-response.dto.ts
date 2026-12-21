/** Provisório: devolve um laudo vazio, até o feat. */
export class InspectionReportResponseDto {
  static from(_report: unknown): InspectionReportResponseDto {
    return new InspectionReportResponseDto();
  }
}
