import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SavePersonalDataDto } from './save-personal-data.dto.js';

const BODY = { cpf: '52998224725', birthDate: '1990-05-20' };

async function check(body: object) {
  const dto = plainToInstance(SavePersonalDataDto, body);
  const errors = await validate(dto);
  return {
    dto,
    messages: errors.flatMap((error) => Object.values(error.constraints ?? {})),
  };
}

describe('SavePersonalDataDto', () => {
  it('aceita o CPF com pontuação e espaços e guarda só os dígitos', async () => {
    const { dto, messages } = await check({
      ...BODY,
      cpf: ' 529.982.247-25 ',
    });

    expect(messages).toEqual([]);
    expect(dto.cpf).toBe('52998224725');
  });

  it.each([
    ['dígito verificador errado', '52998224724'],
    ['dígitos iguais', '11111111111'],
    ['10 dígitos', '5299822472'],
    ['12 dígitos', '529982247250'],
    ['letras', 'abcdefghijk'],
    ['número em vez de texto', 52998224725],
    ['ausente', undefined],
    ['null', null],
  ])('recusa o CPF com %s, com uma mensagem só', async (_case, cpf) => {
    const { messages } = await check({ ...BODY, cpf });

    expect(messages).toEqual(['CPF inválido']);
  });

  it.each([
    ['30 de fevereiro', '2000-02-30'],
    ['29 de fevereiro em ano comum', '2001-02-29'],
    ['antes de 1900', '1899-12-31'],
    ['com hora', '1990-05-20T10:00:00Z'],
    ['ausente', undefined],
    ['null', null],
  ])(
    'recusa a data de nascimento %s, com uma mensagem só',
    async (_case, birthDate) => {
      const { messages } = await check({ ...BODY, birthDate });

      expect(messages).toEqual(['Data de nascimento inválida']);
    },
  );
});
