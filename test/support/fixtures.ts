import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PersonalDataCrypto } from '../../src/personal-data/personal-data-crypto.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { sessionTokenFrom } from './session-token.js';

/** Chaves do formato único de erro (sem `errors`). */
export const ERROR_KEYS = [
  'code',
  'error',
  'message',
  'path',
  'statusCode',
  'timestamp',
].sort();

/** Chaves do formato de erro de validação (com `errors`). */
export const VALIDATION_ERROR_KEYS = [...ERROR_KEYS, 'errors'].sort();

export const DEFAULT_PASSWORD = 'senha12345';

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

/** Cada conta completa do arquivo de teste leva um CPF e um celular próprios. */
let completedAccounts = 0;

/**
 * Grava direto no banco o CPF, a data de nascimento e o celular confirmado da
 * conta, fictícios, cifrados com o PersonalDataCrypto da própria app.
 */
export async function completeAccount(
  app: INestApplication<App>,
  userId: string,
): Promise<void> {
  const n = ++completedAccounts;
  const cpf = String(90_000_000_000 + n);
  const phone = `55199${String(70_000_000 + n)}`;
  const crypto = app.get(PersonalDataCrypto);
  const prisma = app.get(PrismaService);
  await prisma.personalData.create({
    data: {
      userId,
      cpfEncrypted: crypto.encryptCpf(cpf, userId),
      cpfHash: crypto.hashCpf(cpf),
      birthDate: new Date('1990-01-01T00:00:00.000Z'),
    },
  });
  await prisma.accountPhone.create({
    data: {
      userId,
      phoneEncrypted: crypto.encryptPhone(phone, userId),
      phoneHash: crypto.hashPhone(phone),
      confirmedAt: new Date(),
    },
  });
}

/**
 * Cadastra e faz login, devolvendo o id e o token do usuário. A conta sai com
 * o e-mail confirmado e completa (CPF, data de nascimento e celular), direto no
 * banco. `emailVerified: false` deixa como o cadastro a criou;
 * `accountComplete: false` confirma só o e-mail.
 */
export async function registerAndLogin(
  app: INestApplication<App>,
  email: string,
  name = 'Usuário de Teste',
  {
    emailVerified = true,
    accountComplete = emailVerified,
  }: { emailVerified?: boolean; accountComplete?: boolean } = {},
): Promise<TestUser> {
  const server = app.getHttpServer();
  const registered = await request(server)
    .post('/auth/register')
    .send({ name, email, password: DEFAULT_PASSWORD })
    .expect(201);
  const { id } = registered.body as { id: string };
  if (emailVerified) {
    await app.get(PrismaService).user.update({
      where: { id },
      data: { emailVerifiedAt: new Date() },
    });
  }
  if (accountComplete) await completeAccount(app, id);
  const login = await request(server)
    .post('/auth/login')
    .send({ email, password: DEFAULT_PASSWORD })
    .expect(200);
  return { id, email, token: sessionTokenFrom(login) };
}

/** Endereço do avaliador como o cliente envia (CEP com hífen). */
export const inspectorAddressPayload = {
  street: 'Rua das Oficinas',
  number: '123',
  complement: 'Galpão 2',
  neighborhood: 'Centro',
  zipCode: '14780-000',
};

export const inspectorProfilePayload = {
  bio: 'Mecânico há 15 anos, especialista em câmbio automático.',
  specialties: ['ENGINE', 'TRANSMISSION'],
  city: 'Barretos',
  state: 'SP',
  address: inspectorAddressPayload,
  serviceRadiusKm: 30,
  basePriceCents: 15000,
};

export function listingPayload(
  overrides: {
    title?: string;
    priceCents?: number;
    city?: string;
    state?: string;
    brand?: string;
    year?: number;
  } = {},
) {
  return {
    title: overrides.title ?? 'Gol 1.0 2018 completo',
    description: 'Único dono, revisões em dia, pneus novos.',
    priceCents: overrides.priceCents ?? 4_500_000,
    city: overrides.city ?? 'Boituva',
    state: overrides.state ?? 'SP',
    vehicle: {
      brand: overrides.brand ?? 'Volkswagen',
      model: 'Gol',
      year: overrides.year ?? 2018,
      mileageKm: 68_000,
      fuel: 'FLEX',
      transmission: 'MANUAL',
    },
  };
}

/** Data ISO `hours` horas a partir de `from` (padrão: agora). */
export function hoursFromNow(hours: number, from: Date = new Date()): string {
  return new Date(from.getTime() + hours * 3_600_000).toISOString();
}

/**
 * O vendedor aprova o pedido (AWAITING_SELLER → REQUESTED) e a resposta tem
 * de ser 200: o agendamento fica aguardando o avaliador.
 */
export async function approveAsSeller(
  app: INestApplication<App>,
  seller: TestUser,
  appointmentId: string,
): Promise<request.Response> {
  return request(app.getHttpServer())
    .post(`/appointments/${appointmentId}/seller-accept`)
    .set('Authorization', `Bearer ${seller.token}`)
    .expect(200);
}

export interface TestInspector extends TestUser {
  profileId: string;
}

/**
 * Cadastra um avaliador com perfil e o marca como verificado direto no
 * banco (a verificação é manual por decisão de produto).
 */
export async function verifiedInspector(
  app: INestApplication<App>,
  email: string,
  name = 'Avaliador de Teste',
  profile: Partial<typeof inspectorProfilePayload> = {},
): Promise<TestInspector> {
  const user = await registerAndLogin(app, email, name);
  const res = await request(app.getHttpServer())
    .post('/inspectors/me')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ ...inspectorProfilePayload, ...profile })
    .expect(201);
  const profileId = (res.body as { id: string }).id;
  await app.get(PrismaService).inspectorProfile.update({
    where: { id: profileId },
    data: { verified: true },
  });
  return { ...user, profileId };
}
