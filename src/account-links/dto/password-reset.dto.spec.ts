import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RequestPasswordResetDto } from './request-password-reset.dto.js';
import { ResetPasswordDto } from './reset-password.dto.js';

async function invalidFields(dto: object): Promise<string[]> {
  return (await validate(dto)).map((error) => error.property);
}

describe('RequestPasswordResetDto', () => {
  const dto = (email: unknown) =>
    plainToInstance(RequestPasswordResetDto, { email });

  it('normaliza o e-mail com trim e minúsculas, como o login', async () => {
    const result = dto('  Maria@X.com ');

    expect(result.email).toBe('maria@x.com');
    expect(await invalidFields(result)).toEqual([]);
  });

  it.each([
    ['ausente', undefined],
    ['que não é texto', 123],
    ['sem formato de e-mail', 'maria@'],
    ['com 255 caracteres', `${'a'.repeat(64)}@${'b.'.repeat(93)}comm`],
  ])('recusa o e-mail %s', async (_case, email) => {
    expect(await invalidFields(dto(email))).toEqual(['email']);
  });
});

describe('ResetPasswordDto', () => {
  const dto = (fields: Record<string, unknown>) =>
    plainToInstance(ResetPasswordDto, {
      token: 'codigo',
      password: 'senha12345',
      ...fields,
    });

  it.each([
    ['o mínimo de 8 caracteres', { password: 'a'.repeat(8) }],
    ['72 caracteres', { password: 'a'.repeat(72) }],
    ['72 bytes com acentos', { password: 'é'.repeat(36) }],
    ['o código com 128 caracteres', { token: 'a'.repeat(128) }],
  ])('aceita %s', async (_case, fields) => {
    expect(await invalidFields(dto(fields))).toEqual([]);
  });

  it.each([
    ['sem o código', 'token', { token: undefined }],
    ['com o código vazio', 'token', { token: '' }],
    ['com o código de 129 caracteres', 'token', { token: 'a'.repeat(129) }],
    ['com o código que não é texto', 'token', { token: 123 }],
    ['sem a senha', 'password', { password: undefined }],
    ['com a senha de 7 caracteres', 'password', { password: 'a'.repeat(7) }],
    ['com a senha de 73 caracteres', 'password', { password: 'a'.repeat(73) }],
    ['com a senha de 74 bytes', 'password', { password: 'é'.repeat(37) }],
    ['com a senha que não é texto', 'password', { password: 12345678 }],
  ])('recusa %s', async (_case, field, fields) => {
    expect(await invalidFields(dto(fields))).toEqual([field]);
  });
});
