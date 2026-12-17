import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CITY_MAX_LENGTH } from '../../common/limits.js';
import { ListInspectorsQueryDto } from './list-inspectors-query.dto.js';

/** Mesmas opções do ValidationPipe global (src/app.setup.ts). */
async function check(query: Record<string, unknown>) {
  const dto = plainToInstance(ListInspectorsQueryDto, query);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return {
    dto,
    errors: errors.flatMap((e) =>
      Object.keys(e.constraints ?? {}).map((c) => `${e.property}:${c}`),
    ),
  };
}

describe('ListInspectorsQueryDto', () => {
  it('city: aceita o limite e rejeita um caractere a mais', async () => {
    const atLimit = await check({ city: 'a'.repeat(CITY_MAX_LENGTH) });
    const over = await check({ city: 'a'.repeat(CITY_MAX_LENGTH + 1) });

    expect([atLimit.errors, over.errors]).toEqual([[], ['city:maxLength']]);
  });

  it('city: tira os espaços das pontas antes de medir o tamanho', async () => {
    const { dto, errors } = await check({
      city: `  ${'a'.repeat(CITY_MAX_LENGTH)}  `,
    });

    expect(errors).toEqual([]);
    expect(dto.city).toBe('a'.repeat(CITY_MAX_LENGTH));
  });

  it('city: só espaços vira texto vazio', async () => {
    const { dto, errors } = await check({ city: '   ' });

    expect(errors).toEqual([]);
    expect(dto.city).toBe('');
  });

  it('state: fora das 27 siglas é rejeitado', async () => {
    const { errors } = await check({ state: 'XX' });

    expect(errors).toEqual(['state:isIn']);
  });

  it('state: tira os espaços e passa para maiúsculas', async () => {
    const { dto, errors } = await check({ state: ' sp ' });

    expect(errors).toEqual([]);
    expect(dto.state).toBe('SP');
  });

  it('sort: valor fora do enum é rejeitado', async () => {
    const { errors } = await check({ sort: 'PRICE_DESC' });

    expect(errors).toEqual(['sort:isEnum']);
  });

  it.each(['RECENT', 'PRICE_ASC'])('sort: aceita %s', async (sort) => {
    const { dto, errors } = await check({ sort });

    expect({ errors, sort: dto.sort }).toEqual({ errors: [], sort });
  });
});
