import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { ValidationError } from 'class-validator';
import { CreateInspectorProfileDto } from './create-inspector-profile.dto.js';
import { UpdateInspectorProfileDto } from './update-inspector-profile.dto.js';

/** Endereço só com os campos obrigatórios (sem complement). */
const address = {
  street: 'Rua das Oficinas',
  number: '123',
  neighborhood: 'Centro',
  zipCode: '14780000',
};

const valid = {
  bio: 'Mecânico há 15 anos, especialista em câmbio.',
  specialties: ['ENGINE'],
  city: 'Barretos',
  state: 'SP',
  address,
  serviceRadiusKm: 30,
  basePriceCents: 15000,
};

// Mesmas opções do ValidationPipe global (src/app.setup.ts).
async function errorsFor(
  cls: typeof CreateInspectorProfileDto | typeof UpdateInspectorProfileDto,
  body: Record<string, unknown>,
): Promise<string[]> {
  const errors = await validate(plainToInstance(cls, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return flatten(errors);
}

/** "campo:regra" de cada erro; nos objetos aninhados, "objeto.campo:regra". */
function flatten(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((e) => [
    ...Object.keys(e.constraints ?? {}).map(
      (c) => `${prefix}${e.property}:${c}`,
    ),
    ...flatten(e.children ?? [], `${prefix}${e.property}.`),
  ]);
}

describe('CreateInspectorProfileDto (limites de entrada)', () => {
  it.each([
    ['bio', 2000],
    ['city', 100],
  ])('aceita %s com exatamente %i caracteres', async (field, max) => {
    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        [field]: 'a'.repeat(max),
      }),
    ).toEqual([]);
  });

  it.each([
    ['bio', 2001],
    ['city', 101],
  ])('rejeita %s com %i caracteres', async (field, length) => {
    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        [field]: 'a'.repeat(length),
      }),
    ).toEqual([`${field}:maxLength`]);
  });

  it('aceita basePriceCents = 500000 (R$ 5.000)', async () => {
    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        basePriceCents: 500_000,
      }),
    ).toEqual([]);
  });

  it('rejeita basePriceCents = 500001', async () => {
    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        basePriceCents: 500_001,
      }),
    ).toEqual(['basePriceCents:max']);
  });

  it('o DTO aceita basePriceCents = 0 (o mínimo de negócio fica no service)', async () => {
    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        basePriceCents: 0,
      }),
    ).toEqual([]);
  });

  it('aceita as 7 especialidades (todas as do enum)', async () => {
    const all = [
      'ENGINE',
      'TRANSMISSION',
      'SUSPENSION',
      'BRAKES',
      'ELECTRICAL',
      'BODYWORK',
      'AIR_CONDITIONING',
    ];

    expect(
      await errorsFor(CreateInspectorProfileDto, {
        ...valid,
        specialties: all,
      }),
    ).toEqual([]);
  });

  it('rejeita specialties com mais de 7 itens', async () => {
    const errors = await errorsFor(CreateInspectorProfileDto, {
      ...valid,
      specialties: Array.from({ length: 8 }, () => 'ENGINE'),
    });

    expect(errors).toContain('specialties:arrayMaxSize');
  });

  it('continua rejeitando especialidades repetidas', async () => {
    const errors = await errorsFor(CreateInspectorProfileDto, {
      ...valid,
      specialties: ['ENGINE', 'ENGINE'],
    });

    expect(errors).toEqual(['specialties:arrayUnique']);
  });
});

describe('CreateInspectorProfileDto.address', () => {
  function withAddress(changes: Record<string, unknown>) {
    return errorsFor(CreateInspectorProfileDto, {
      ...valid,
      address: { ...address, ...changes },
    });
  }

  /** O valor do campo depois da transformação (o que vai para o service). */
  function transformed(field: string, value: string): unknown {
    const dto = plainToInstance(CreateInspectorProfileDto, {
      ...valid,
      address: { ...address, [field]: value },
    }) as unknown as { address: Record<string, unknown> };
    return dto.address[field];
  }

  it.each([
    ['street', 3],
    ['street', 120],
    ['number', 1],
    ['number', 20],
    ['complement', 60],
    ['neighborhood', 2],
    ['neighborhood', 100],
  ])('aceita %s com exatamente %i caracteres', async (field, length) => {
    expect(await withAddress({ [field]: 'a'.repeat(length) })).toEqual([]);
  });

  it.each([
    ['street', 2, 'minLength'],
    ['street', 121, 'maxLength'],
    ['number', 0, 'minLength'],
    ['number', 21, 'maxLength'],
    ['complement', 61, 'maxLength'],
    ['neighborhood', 1, 'minLength'],
    ['neighborhood', 101, 'maxLength'],
  ])('rejeita %s com %i caracteres (%s)', async (field, length, rule) => {
    expect(await withAddress({ [field]: 'a'.repeat(length) })).toEqual([
      `address.${field}:${rule}`,
    ]);
  });

  it.each([
    ['street', 'ab', 'minLength'],
    ['number', '', 'minLength'],
    ['neighborhood', 'a', 'minLength'],
  ])(
    'espaços nas pontas não contam para o mínimo de %s',
    async (field, text, rule) => {
      expect(await withAddress({ [field]: `   ${text}   ` })).toEqual([
        `address.${field}:${rule}`,
      ]);
    },
  );

  it.each([
    ['street', 120],
    ['number', 20],
    ['complement', 60],
    ['neighborhood', 100],
  ])(
    'espaços nas pontas não contam para o máximo de %s',
    async (field, max) => {
      expect(await withAddress({ [field]: ` ${'a'.repeat(max)} ` })).toEqual(
        [],
      );
    },
  );

  it.each(['street', 'number', 'complement', 'neighborhood'])(
    'tira os espaços das pontas de %s',
    (field) => {
      expect(transformed(field, '  Texto 1  ')).toBe('Texto 1');
    },
  );

  it('aceita number "S/N"', async () => {
    expect(await withAddress({ number: 'S/N' })).toEqual([]);
  });

  it.each([undefined, null, ''])(
    'complement é opcional (%o)',
    async (complement) => {
      expect(await withAddress({ complement })).toEqual([]);
    },
  );

  it.each(['14780000', '14780-000'])('aceita o CEP %s', async (zipCode) => {
    expect(await withAddress({ zipCode })).toEqual([]);
  });

  it('o CEP com hífen fica só com os dígitos', () => {
    expect(transformed('zipCode', '14780-000')).toBe('14780000');
  });

  it.each([
    '1478000',
    '147800000',
    '1478-0000',
    '14780--000',
    '14780-00',
    '14780 000',
    '1478000a',
    '١٤٧٨٠٠٠٠',
    '',
  ])('rejeita o CEP %o', async (zipCode) => {
    expect(await withAddress({ zipCode })).toEqual(['address.zipCode:matches']);
  });

  it.each(['street', 'number', 'neighborhood', 'zipCode'])(
    'rejeita o endereço sem %s',
    async (field) => {
      const errors = await withAddress({ [field]: undefined });

      expect(errors).toContain(`address.${field}:isString`);
      expect(errors.every((e) => e.startsWith(`address.${field}:`))).toBe(true);
    },
  );

  it.each(['street', 'number', 'complement', 'neighborhood', 'zipCode'])(
    'rejeita %s que não é texto',
    async (field) => {
      expect(await withAddress({ [field]: 12345678 })).toContain(
        `address.${field}:isString`,
      );
    },
  );

  it('rejeita campo desconhecido dentro do endereço', async () => {
    expect(await withAddress({ country: 'Brasil' })).toEqual([
      'address.country:whitelistValidation',
    ]);
  });

  it.each([undefined, null])(
    'rejeita o perfil com address %o',
    async (value) => {
      expect(
        await errorsFor(CreateInspectorProfileDto, {
          ...valid,
          address: value,
        }),
      ).toContain('address:isDefined');
    },
  );

  it.each([[[]], [[address]], ['Rua das Oficinas, 123']])(
    'rejeita address que não é um objeto (%j)',
    async (value) => {
      expect(
        await errorsFor(CreateInspectorProfileDto, {
          ...valid,
          address: value,
        }),
      ).toContain('address:isObject');
    },
  );
});

describe('UpdateInspectorProfileDto.address', () => {
  it('aceita o endereço inteiro', async () => {
    expect(await errorsFor(UpdateInspectorProfileDto, { address })).toEqual([]);
  });

  it('aceita a edição sem address', async () => {
    expect(
      await errorsFor(UpdateInspectorProfileDto, { city: 'Barretos' }),
    ).toEqual([]);
  });

  it.each(['street', 'number', 'neighborhood', 'zipCode'])(
    'rejeita o endereço pela metade (sem %s)',
    async (field) => {
      expect(
        await errorsFor(UpdateInspectorProfileDto, {
          address: { ...address, [field]: undefined },
        }),
      ).toContain(`address.${field}:isString`);
    },
  );

  it('rejeita address null', async () => {
    expect(
      await errorsFor(UpdateInspectorProfileDto, { address: null }),
    ).toContain('address:isDefined');
  });
});

describe('UpdateInspectorProfileDto (herda os limites)', () => {
  it('rejeita bio com 2001 caracteres', async () => {
    expect(
      await errorsFor(UpdateInspectorProfileDto, { bio: 'a'.repeat(2001) }),
    ).toEqual(['bio:maxLength']);
  });

  it('rejeita basePriceCents = 500001', async () => {
    expect(
      await errorsFor(UpdateInspectorProfileDto, { basePriceCents: 500_001 }),
    ).toEqual(['basePriceCents:max']);
  });
});
