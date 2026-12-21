import { validate } from 'class-validator';
import { CodePointLength } from './code-point-length.js';

class Sample {
  @CodePointLength(3, 5)
  text: unknown;
}

async function messagesFor(text: unknown): Promise<string[]> {
  const sample = new Sample();
  sample.text = text;
  const errors = await validate(sample);
  return errors.flatMap((error) => Object.values(error.constraints ?? {}));
}

describe('CodePointLength', () => {
  it.each([
    ['o mínimo', 'abc'],
    ['o máximo', 'abcde'],
    ['emojis, um code point cada', '😀😀😀😀😀'],
    ['o mínimo contando o U+FE0F', 'a❤\uFE0F'],
    ['o máximo contando o U+FE0F', 'abc❤\uFE0F'],
  ])('aceita %s', async (_label, text) => {
    expect(await messagesFor(text)).toEqual([]);
  });

  it.each([
    ['um a menos que o mínimo', 'ab'],
    ['um a mais que o máximo', 'abcdef'],
    ['o U+FE0F que passa do máximo', 'abcd❤\uFE0F'],
    ['o que não é texto', 1234],
    ['ausente', undefined],
  ])('recusa %s, com a mensagem em pt-BR', async (_label, text) => {
    expect(await messagesFor(text)).toEqual([
      'text deve ter de 3 a 5 caracteres',
    ]);
  });
});
