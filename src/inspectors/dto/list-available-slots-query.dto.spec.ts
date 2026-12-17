import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAvailableSlotsQueryDto } from './list-available-slots-query.dto.js';

/** Mesmas opções do ValidationPipe global (src/app.setup.ts). */
async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListAvailableSlotsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    errors: errors.flatMap((e) => Object.values(e.constraints ?? {})).sort(),
  };
}

const FROM_FORMAT = 'from precisa estar no formato aaaa-mm-dd';
const FROM_EXISTS =
  'from precisa ser uma data que existe, no formato aaaa-mm-dd';
const DAYS_INTEGER = 'days precisa ser um número inteiro';
const DAYS_RANGE = 'days precisa estar entre 1 e 14';

describe('ListAvailableSlotsQueryDto', () => {
  it('sem parâmetros: from fica ausente e days vale 7', async () => {
    const { dto, errors } = await check({});

    expect({ errors, from: dto.from, days: dto.days }).toEqual({
      errors: [],
      from: undefined,
      days: 7,
    });
  });

  it('from: aceita uma data que existe, inclusive 29 de fevereiro de ano bissexto', async () => {
    const common = await check({ from: '2026-02-28' });
    const leap = await check({ from: '2028-02-29' });

    expect([common.errors, leap.errors, leap.dto.from]).toEqual([
      [],
      [],
      '2028-02-29',
    ]);
  });

  it('from: 30 de fevereiro tem o formato certo, mas não existe', async () => {
    const { errors } = await check({ from: '2026-02-30' });

    expect(errors).toEqual([FROM_EXISTS]);
  });

  it('from: 29 de fevereiro de ano que não é bissexto não existe', async () => {
    const { errors } = await check({ from: '2027-02-29' });

    expect(errors).toEqual([FROM_EXISTS]);
  });

  it.each([
    'hoje',
    '2026-1-05',
    '2026-02-28T10:00:00Z',
    '2026-W05-1',
    '2026-045',
  ])('from: "%s" fora do formato aaaa-mm-dd é rejeitado', async (from) => {
    const { errors } = await check({ from });

    expect(errors).toContain(FROM_FORMAT);
  });

  it('days: converte o texto da query em número', async () => {
    const { dto, errors } = await check({ days: '3' });

    expect({ errors, days: dto.days }).toEqual({ errors: [], days: 3 });
  });

  it.each(['1', '14'])('days: %s, um limite, é aceito', async (days) => {
    const { dto, errors } = await check({ days });

    expect({ errors, days: dto.days }).toEqual({
      errors: [],
      days: Number(days),
    });
  });

  it.each(['0', '15', '-1'])(
    'days: %s, fora de 1 a 14, é rejeitado',
    async (days) => {
      const { errors } = await check({ days });

      expect(errors).toEqual([DAYS_RANGE]);
    },
  );

  it('days: número com casa decimal é rejeitado', async () => {
    const { errors } = await check({ days: '1.5' });

    expect(errors).toEqual([DAYS_INTEGER]);
  });

  it('from: texto vazio é rejeitado com a mensagem de formato', async () => {
    const { errors } = await check({ from: '' });

    expect(errors).toContain(FROM_FORMAT);
  });

  it('from: repetido na query (lista com duas datas) é rejeitado com a mensagem de formato', async () => {
    const { errors } = await check({ from: ['2030-01-07', '2030-01-08'] });

    expect(errors).toContain(FROM_FORMAT);
  });
});
