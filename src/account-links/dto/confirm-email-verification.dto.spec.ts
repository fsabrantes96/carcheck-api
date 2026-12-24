import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfirmEmailVerificationDto } from './confirm-email-verification.dto.js';

const errorsOf = (body: object) =>
  validate(plainToInstance(ConfirmEmailVerificationDto, body));

describe('ConfirmEmailVerificationDto', () => {
  it.each([1, 43, 128])('aceita um código com %i caracteres', async (size) => {
    expect(await errorsOf({ token: 'a'.repeat(size) })).toHaveLength(0);
  });

  it.each([
    ['ausente', {}],
    ['vazio', { token: '' }],
    ['com 129 caracteres', { token: 'a'.repeat(129) }],
    ['numérico', { token: 123 }],
    ['nulo', { token: null }],
    ['uma lista', { token: ['a'] }],
  ])('rejeita o código %s', async (_case, body) => {
    const errors = await errorsOf(body);

    expect(errors.map((error) => error.property)).toEqual(['token']);
  });
});
