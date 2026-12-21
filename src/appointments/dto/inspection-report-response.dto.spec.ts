import { InspectionReportResponseDto } from './inspection-report-response.dto.js';

/** O laudo como o Prisma devolve, com os itens fora de ordem e campos a mais. */
const report = {
  id: 'r1',
  appointmentId: 'a1',
  conclusion: 'Carro em bom estado geral, vale a compra.',
  createdAt: new Date('2030-01-03T12:01:00.000Z'),
  items: [
    { reportId: 'r1', item: 'DOCUMENTS', result: 'OK', note: null },
    { reportId: 'r1', item: 'SUSPENSION_BRAKES', result: 'PROBLEM', note: 'y' },
    { reportId: 'r1', item: 'ENGINE', result: 'OK', note: null },
    { reportId: 'r1', item: 'BODYWORK_PAINT', result: 'ATTENTION', note: 'x' },
  ],
} as const;

describe('InspectionReportResponseDto', () => {
  it('traz só o agendamento, os itens na ordem do enum, o parecer e a data do envio', () => {
    expect(InspectionReportResponseDto.from(report as never)).toEqual({
      appointmentId: 'a1',
      items: [
        { item: 'ENGINE', result: 'OK', note: null },
        { item: 'BODYWORK_PAINT', result: 'ATTENTION', note: 'x' },
        { item: 'SUSPENSION_BRAKES', result: 'PROBLEM', note: 'y' },
        { item: 'DOCUMENTS', result: 'OK', note: null },
      ],
      conclusion: 'Carro em bom estado geral, vale a compra.',
      submittedAt: new Date('2030-01-03T12:01:00.000Z'),
    });
  });
});
