import { InspectorResponseDto } from './inspector-response.dto.js';
import { MyInspectorProfileResponseDto } from './my-inspector-profile-response.dto.js';

const profile = {
  id: 'p1',
  userId: 'u1',
  bio: 'Mecânico há 15 anos, especialista em câmbio.',
  specialties: ['ENGINE' as const],
  city: 'Barretos',
  state: 'SP',
  addressStreet: 'Rua das Oficinas',
  addressNumber: '123',
  addressComplement: 'Galpão 2',
  addressNeighborhood: 'Centro',
  addressZipCode: '14780000',
  serviceRadiusKm: 30,
  basePriceCents: 15000,
  verified: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  user: { id: 'u1', name: 'João', email: 'joao@x.com', passwordHash: 'hash' },
};

/** Perfil anterior ao endereço: todas as colunas nulas. */
const withoutAddress = {
  ...profile,
  addressStreet: null,
  addressNumber: null,
  addressComplement: null,
  addressNeighborhood: null,
  addressZipCode: null,
};

const PUBLIC_KEYS = [
  'basePriceCents',
  'bio',
  'city',
  'id',
  'name',
  'neighborhood',
  'serviceRadiusKm',
  'specialties',
  'state',
  'verified',
];

describe('InspectorResponseDto (lista pública)', () => {
  it('tem exatamente os campos públicos, sem comissão nem repasse', () => {
    expect(Object.keys(InspectorResponseDto.from(profile)).sort()).toEqual(
      PUBLIC_KEYS,
    );
  });

  it('do endereço, traz só o bairro', () => {
    const dto = InspectorResponseDto.from(profile);

    expect(dto).toMatchObject({ neighborhood: 'Centro' });
    const json = JSON.stringify(dto);
    for (const hidden of ['Rua das Oficinas', '"123"', 'Galpão 2', '14780000'])
      expect(json).not.toContain(hidden);
  });

  it('perfil sem endereço: neighborhood null', () => {
    expect(InspectorResponseDto.from(withoutAddress)).toMatchObject({
      neighborhood: null,
    });
  });
});

describe('MyInspectorProfileResponseDto (GET /inspectors/me)', () => {
  it('traz o endereço completo do próprio avaliador', () => {
    const dto = MyInspectorProfileResponseDto.fromOwnProfile(profile, 1000);

    expect(dto).toMatchObject({
      neighborhood: 'Centro',
      address: {
        street: 'Rua das Oficinas',
        number: '123',
        complement: 'Galpão 2',
        neighborhood: 'Centro',
        zipCode: '14780000',
      },
    });
  });

  it('endereço sem complemento: complement null', () => {
    const dto = MyInspectorProfileResponseDto.fromOwnProfile(
      { ...profile, addressComplement: null },
      1000,
    );

    expect(dto).toMatchObject({ address: { complement: null } });
  });

  it('perfil sem endereço: address null e neighborhood null', () => {
    const dto = MyInspectorProfileResponseDto.fromOwnProfile(
      withoutAddress,
      1000,
    );

    expect(dto).toMatchObject({ address: null, neighborhood: null });
  });

  it('tem os campos públicos mais address, platformFeeBps e estimatedPayoutCents', () => {
    const dto = MyInspectorProfileResponseDto.fromOwnProfile(profile, 1000);

    expect(dto).toBeInstanceOf(MyInspectorProfileResponseDto);
    expect(Object.keys(dto).sort()).toEqual(
      [
        ...PUBLIC_KEYS,
        'address',
        'estimatedPayoutCents',
        'platformFeeBps',
      ].sort(),
    );
  });

  it('calcula o repasse estimado com splitPlatformFee (15000 com 1000 bps = 13500)', () => {
    const dto = MyInspectorProfileResponseDto.fromOwnProfile(profile, 1000);

    expect(dto.platformFeeBps).toBe(1000);
    expect(dto.estimatedPayoutCents).toBe(13500);
  });

  it('não expõe userId nem dados sensíveis do usuário', () => {
    const json = JSON.stringify(
      MyInspectorProfileResponseDto.fromOwnProfile(profile, 1000),
    );

    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('joao@x.com');
    expect(json).not.toContain('"u1"');
  });
});
