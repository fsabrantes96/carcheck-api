import { ListingResponseDto } from './listing-response.dto.js';
import { MyListingResponseDto } from './my-listing-response.dto.js';

const entity = {
  id: 'l1',
  sellerId: 'u1',
  title: 'Gol 1.0 2018 completo',
  description: 'Único dono, revisões em dia, pneus novos.',
  priceCents: 4500000,
  city: 'Boituva',
  state: 'SP',
  status: 'PAUSED' as const,
  createdAt: new Date('2026-11-10T12:00:00.000Z'),
  updatedAt: new Date('2026-11-10T12:00:00.000Z'),
  seller: {
    id: 'u1',
    name: 'Maria',
    email: 'maria@x.com',
    passwordHash: 'hash',
  },
  vehicle: {
    id: 'v1',
    listingId: 'l1',
    brand: 'Volkswagen',
    model: 'Gol',
    year: 2018,
    mileageKm: 68000,
    fuel: 'FLEX' as const,
    transmission: 'MANUAL' as const,
  },
  photos: [
    { id: 'p2', listingId: 'l1', position: 0, width: 1600, height: 1200 },
    { id: 'p1', listingId: 'l1', position: 1, width: 800, height: 1600 },
  ],
};

const BASE = 'http://api/photos';

const PUBLIC_KEYS = [
  'city',
  'createdAt',
  'description',
  'id',
  'photos',
  'priceCents',
  'sellerName',
  'state',
  'title',
  'vehicle',
];

describe('ListingResponseDto (resposta pública)', () => {
  it('traz as fotos na ordem recebida, com as URLs e sem position', () => {
    const dto = ListingResponseDto.from(entity, BASE);

    expect(dto).toHaveProperty('photos', [
      {
        id: 'p2',
        width: 1600,
        height: 1200,
        cardUrl: 'http://api/photos/p2/card',
        fullUrl: 'http://api/photos/p2/full',
      },
      {
        id: 'p1',
        width: 800,
        height: 1600,
        cardUrl: 'http://api/photos/p1/card',
        fullUrl: 'http://api/photos/p1/full',
      },
    ]);
  });

  it('traz photos vazio quando o anúncio não tem foto', () => {
    const dto = ListingResponseDto.from({ ...entity, photos: [] }, BASE);

    expect(dto).toHaveProperty('photos', []);
  });

  it('tem exatamente os campos públicos: sem sellerId e sem status', () => {
    const dto = ListingResponseDto.from(entity, BASE);

    expect(Object.keys(dto).sort()).toEqual(PUBLIC_KEYS);
  });

  it('não expõe dados do vendedor além do nome', () => {
    const json = JSON.stringify(ListingResponseDto.from(entity, BASE));

    expect(json).not.toContain('passwordHash');
    expect(json).not.toContain('maria@x.com');
    expect(json).not.toContain('"u1"');
  });

  it('copia o veículo campo a campo, sem id nem listingId', () => {
    const dto = ListingResponseDto.from(entity, BASE);

    expect(dto.vehicle).toEqual({
      brand: 'Volkswagen',
      model: 'Gol',
      year: 2018,
      mileageKm: 68000,
      fuel: 'FLEX',
      transmission: 'MANUAL',
    });
  });
});

describe('MyListingResponseDto (resposta do dono)', () => {
  it('tem os campos públicos mais status, e continua sem sellerId', () => {
    const dto = MyListingResponseDto.from(entity, BASE);

    expect(dto).toBeInstanceOf(MyListingResponseDto);
    expect(Object.keys(dto).sort()).toEqual([...PUBLIC_KEYS, 'status'].sort());
    expect(dto.status).toBe('PAUSED');
  });
});
