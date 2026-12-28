import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ConfirmPhoneDto } from './dto/confirm-phone.dto.js';
import { RequestPhoneCodeDto } from './dto/request-phone-code.dto.js';
import { generatePhoneCode, phoneCodeSms } from './phone-code.js';
import { maskPhone, normalizePhone } from './phone.js';

const DDDS = [
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35,
  37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64,
  65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88,
  89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
];

async function messagesOf(
  dto: new () => object,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(dto, body));
  return errors.flatMap((error) => Object.values(error.constraints ?? {}));
}

describe('normalizePhone', () => {
  it.each([
    '(15) 99999-1234',
    '15999991234',
    '+55 15 99999-1234',
    '+5515999991234',
    '+55 (15) 99999-1234',
    '15 99999 1234',
    '  15999991234  ',
  ])('aceita %j e guarda no formato com 55', (value) => {
    expect(normalizePhone(value)).toBe('5515999991234');
  });

  it('aceita os 67 DDDs que existem e recusa os outros 33', () => {
    expect(DDDS).toHaveLength(67);
    for (let ddd = 0; ddd <= 99; ddd++) {
      const two = String(ddd).padStart(2, '0');
      expect([two, normalizePhone(`${two}999991234`)]).toEqual([
        two,
        DDDS.includes(ddd) ? `55${two}999991234` : null,
      ]);
    }
  });

  it('lê o DDD 55 sem confundir com o código do país', () => {
    expect(normalizePhone('55999991234')).toBe('5555999991234');
  });

  it.each([
    ['telefone fixo', '1533331234'],
    ['fixo com 11 dígitos', '15333331234'],
    ['10 dígitos', '1599999123'],
    ['12 dígitos', '159999912345'],
    ['55 sem o +', '5515999991234'],
    ['outro país', '+1 15 99999-1234'],
    ['outro país, número americano', '+1 202 555 0147'],
    ['letras', '15 9999a-1234'],
    ['pontos', '15.99999.1234'],
    ['texto vazio', ''],
  ])('recusa %s', (_case, value) => {
    expect(normalizePhone(value)).toBeNull();
  });

  it.each([15999991234, null, undefined, {}, ['15999991234']])(
    'recusa o que não é texto (%j)',
    (value) => {
      expect(normalizePhone(value)).toBeNull();
    },
  );
});

describe('maskPhone', () => {
  it('mostra só o DDD e os quatro últimos dígitos', () => {
    expect(maskPhone('5515999991234')).toBe('(15) *****-1234');
  });
});

describe('RequestPhoneCodeDto', () => {
  it('entrega o celular normalizado', () => {
    const dto = plainToInstance(RequestPhoneCodeDto, {
      phone: '(15) 99999-1234',
    });

    expect(dto.phone).toBe('5515999991234');
  });

  it('aceita um celular válido sem erro', async () => {
    expect(
      await messagesOf(RequestPhoneCodeDto, { phone: '15999991234' }),
    ).toEqual([]);
  });

  it.each([
    ['celular inválido', { phone: '1533331234' }],
    ['55 sem o +', { phone: '5515999991234' }],
    ['número em vez de texto', { phone: 15999991234 }],
    ['ausente', {}],
    ['null', { phone: null }],
  ])('recusa %s com uma mensagem só', async (_case, body) => {
    expect(await messagesOf(RequestPhoneCodeDto, body)).toEqual([
      'Celular inválido',
    ]);
  });
});

describe('ConfirmPhoneDto', () => {
  it.each([
    ['123456', '123456'],
    ['000042', '000042'],
    ['  123456 \n', '123456'],
  ])('aceita %j', async (code, expected) => {
    expect(await messagesOf(ConfirmPhoneDto, { code })).toEqual([]);
    expect(plainToInstance(ConfirmPhoneDto, { code }).code).toBe(expected);
  });

  it.each([
    ['5 dígitos', { code: '12345' }],
    ['7 dígitos', { code: '1234567' }],
    ['letras', { code: '12345a' }],
    ['espaço no meio', { code: '123 456' }],
    ['dígitos de outro alfabeto', { code: '١٢٣٤٥٦' }],
    ['número em vez de texto', { code: 123456 }],
    ['ausente', {}],
    ['null', { code: null }],
  ])('recusa %s com uma mensagem só', async (_case, body) => {
    expect(await messagesOf(ConfirmPhoneDto, body)).toEqual([
      'Código inválido',
    ]);
  });
});

describe('generatePhoneCode', () => {
  it('completa com zeros à esquerda', () => {
    expect(generatePhoneCode(() => 42)).toBe('000042');
  });

  it('sorteia entre um milhão de valores', () => {
    const random = vi.fn(() => 999999);

    expect(generatePhoneCode(random)).toBe('999999');
    expect(random).toHaveBeenCalledWith(1_000_000);
  });

  it('sempre devolve 6 dígitos com o sorteio do node:crypto', () => {
    expect(generatePhoneCode()).toMatch(/^\d{6}$/);
  });
});

describe('phoneCodeSms', () => {
  it('monta o texto do SMS', () => {
    expect(phoneCodeSms('123456')).toBe(
      'CarCheck: 123456 é o seu código. Vale por 10 minutos. Não passe para ninguém.',
    );
  });
});
