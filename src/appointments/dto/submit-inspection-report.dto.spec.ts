import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ValidationError } from 'class-validator';
import { SubmitInspectionReportDto } from './submit-inspection-report.dto.js';

const ITEMS = ['ENGINE', 'BODYWORK_PAINT', 'SUSPENSION_BRAKES', 'DOCUMENTS'];
const CONCLUSION = 'Carro em bom estado geral, vale a compra.';

const okItems = () => ITEMS.map((item) => ({ item, result: 'OK' }));

/** Os 4 itens, com o segundo (lataria e pintura) trocado. */
function withSecond(second: unknown): unknown[] {
  const items: unknown[] = okItems();
  items[1] = second;
  return items;
}

const attentionItem = (note: unknown, result = 'ATTENTION') => ({
  item: 'BODYWORK_PAINT',
  result,
  note,
});

const valid = () => ({ items: okItems(), conclusion: CONCLUSION });

/** Caminho (ex.: items.1.note) de cada propriedade recusada. */
function paths(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => {
    const path = `${prefix}${error.property}`;
    const own = Object.keys(error.constraints ?? {}).length > 0 ? [path] : [];
    return [...own, ...paths(error.children ?? [], `${path}.`)];
  });
}

// Mesmas opções do ValidationPipe global (src/app.setup.ts).
async function errorsFor(body: Record<string, unknown>) {
  const errors = await validate(
    plainToInstance(SubmitInspectionReportDto, body),
    { whitelist: true, forbidNonWhitelisted: true },
  );
  return paths(errors).sort();
}

describe('SubmitInspectionReportDto', () => {
  it('aceita os 4 itens em OK, sem observação, e o parecer', async () => {
    expect(await errorsFor(valid())).toEqual([]);
  });

  it.each([
    ['nula', null],
    ['vazia', ''],
    ['só com espaços', '   '],
    ['preenchida', 'Pequeno vazamento'],
  ])('em OK, aceita a observação %s', async (_label, note) => {
    const items = withSecond(attentionItem(note, 'OK'));

    expect(await errorsFor({ ...valid(), items })).toEqual([]);
  });

  it.each(['ATTENTION', 'PROBLEM'])(
    'em %s, aceita a observação preenchida',
    async (result) => {
      const items = withSecond(attentionItem('Risco na porta', result));

      expect(await errorsFor({ ...valid(), items })).toEqual([]);
    },
  );

  describe.each(['ATTENTION', 'PROBLEM'])('em %s', (result) => {
    it.each([
      ['ausente', undefined],
      ['nula', null],
      ['vazia', ''],
      ['só com espaços', '   '],
    ])('recusa a observação %s', async (_label, note) => {
      const items = withSecond(attentionItem(note, result));

      expect(await errorsFor({ ...valid(), items })).toEqual(['items.1.note']);
    });
  });

  it.each([
    ['faltando um item', okItems().slice(0, 3)],
    ['com um item repetido', withSecond({ item: 'ENGINE', result: 'OK' })],
    [
      'com um item repetido e resultados diferentes',
      withSecond({ item: 'ENGINE', result: 'PROBLEM', note: 'Vazamento' }),
    ],
    ['com um item a mais', [...okItems(), { item: 'ENGINE', result: 'OK' }]],
    ['vazia', []],
  ])('recusa a lista %s', async (_label, items) => {
    expect(await errorsFor({ ...valid(), items })).toEqual(['items']);
  });

  it.each([
    ['ausente', undefined],
    ['nulo', null],
    ['um texto', 'ENGINE'],
    ['um objeto', { item: 'ENGINE', result: 'OK' }],
  ])('recusa items %s', async (_label, items) => {
    const errors = await errorsFor({ ...valid(), items });

    expect([...new Set(errors.map((path) => path.split('.')[0]))]).toEqual([
      'items',
    ]);
  });

  it.each([
    ['um texto', 'ENGINE'],
    ['um número', 1],
    ['nulo', null],
    ['uma lista', []],
  ])('recusa um item que é %s', async (_label, item) => {
    const errors = await errorsFor({ ...valid(), items: withSecond(item) });

    expect([...new Set(errors.map((path) => path.split('.')[0]))]).toEqual([
      'items',
    ]);
  });

  it.each([
    ['o item desconhecido', { item: 'TIRES', result: 'OK' }, 'items.1.item'],
    [
      'o resultado desconhecido',
      { item: 'BODYWORK_PAINT', result: 'GOOD' },
      'items.1.result',
    ],
    [
      'o resultado ausente',
      { item: 'BODYWORK_PAINT', note: 'x' },
      'items.1.result',
    ],
    [
      'a chave desconhecida dentro do item',
      { item: 'BODYWORK_PAINT', result: 'OK', score: 10 },
      'items.1.score',
    ],
  ])('recusa %s', async (_label, second, path) => {
    const items = withSecond(second);

    expect(await errorsFor({ ...valid(), items })).toEqual([path]);
  });

  it.each(['status', 'appointmentId', 'submittedAt'])(
    'recusa o campo %s na raiz',
    async (field) => {
      expect(await errorsFor({ ...valid(), [field]: 'x' })).toEqual([field]);
    },
  );

  it.each([
    ['com 20', 'a'.repeat(20)],
    ['com 2000', 'a'.repeat(2000)],
    ['com 20 contando o U+FE0F', `${'a'.repeat(18)}❤\uFE0F`],
    ['com 2000 contando o U+FE0F', `${'a'.repeat(1998)}❤\uFE0F`],
  ])('aceita o parecer %s', async (_label, conclusion) => {
    expect(await errorsFor({ ...valid(), conclusion })).toEqual([]);
  });

  it.each([
    ['ausente', undefined],
    ['com 19', 'a'.repeat(19)],
    ['com 2001', 'a'.repeat(2001)],
    ['com 2001 contando o U+FE0F', `${'a'.repeat(1999)}❤\uFE0F`],
    ['só com espaços', ' '.repeat(30)],
    ['com 19 e espaços nas pontas', `   ${'a'.repeat(19)}   `],
  ])('recusa o parecer %s', async (_label, conclusion) => {
    expect(await errorsFor({ ...valid(), conclusion })).toEqual(['conclusion']);
  });

  it.each([
    ['com 500', 'a'.repeat(500)],
    ['com 500 contando o U+FE0F', `${'a'.repeat(498)}❤\uFE0F`],
  ])('aceita a observação %s', async (_label, note) => {
    const items = withSecond(attentionItem(note));

    expect(await errorsFor({ ...valid(), items })).toEqual([]);
  });

  it.each([
    ['com 501', 'a'.repeat(501)],
    ['com 501 contando o U+FE0F', `${'a'.repeat(499)}❤\uFE0F`],
  ])('recusa a observação %s, mesmo em OK', async (_label, note) => {
    const items = withSecond(attentionItem(note, 'OK'));

    expect(await errorsFor({ ...valid(), items })).toEqual(['items.1.note']);
  });

  it('tira os espaços das pontas do parecer e da observação', () => {
    const dto = plainToInstance(SubmitInspectionReportDto, {
      items: withSecond(attentionItem('  Risco na porta  ')),
      conclusion: `  ${CONCLUSION}  `,
    });

    expect(dto).toMatchObject({
      conclusion: CONCLUSION,
      items: [{}, { note: 'Risco na porta' }, {}, {}],
    });
  });
});
