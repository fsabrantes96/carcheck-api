import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { ErrorCode } from '../src/common/errors/error-code.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SMS_SENDER } from '../src/sms/sms-sender.js';
import { FakeSmsSender } from './support/fake-sms-sender.js';
import {
  approveAsSeller,
  ERROR_KEYS,
  hoursFromNow,
  inspectorProfilePayload,
  listingPayload,
  registerAndLogin,
  verifiedInspector,
} from './support/fixtures.js';
import type { TestInspector, TestUser } from './support/fixtures.js';
import {
  closeTestApp,
  createTestApp,
  resetDatabase,
} from './support/test-app.js';

/**
 * Codes de domínio (ErrorCode) que o front precisa distinguir: um caso por
 * code, conferindo status, code, mensagem e o formato global. STATE_CHANGED
 * (corrida entre a leitura e a gravação) fica nos unitários dos services.
 */
describe('Codes de domínio (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;
  const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno Comprador');
    inspector = await verifiedInspector(
      app,
      'avaliador@x.com',
      'Ivo Avaliador',
    );
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const server = () => request(app.getHttpServer());
  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  function expectCoded(
    res: request.Response,
    statusCode: number,
    code: ErrorCode,
    message: string,
  ) {
    expect(res.status).toBe(statusCode);
    expect(res.body.code).toBe(code);
    expect(res.body.message).toBe(message);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
  }

  async function createListing(owner: TestUser = seller): Promise<string> {
    const res = await server()
      .post('/listings')
      .set(auth(owner))
      .send(listingPayload())
      .expect(201);
    return res.body.id as string;
  }

  function requestAppointment(
    listingId: string,
    who: TestUser = buyer,
    startsAt = hoursFromNow(72),
    inspectorProfileId = inspector.profileId,
  ) {
    return server()
      .post('/appointments')
      .set(auth(who))
      .send({ listingId, inspectorProfileId, startsAt });
  }

  const act = (user: TestUser, id: string, action: string) =>
    server().post(`/appointments/${id}/${action}`).set(auth(user));

  describe('auth', () => {
    it('INVALID_CREDENTIALS: senha errada', async () => {
      const res = await server()
        .post('/auth/login')
        .send({ email: buyer.email, password: 'senha-errada-123' });

      expectCoded(res, 401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos');
    });

    it('EMAIL_ALREADY_REGISTERED: cadastro repetido', async () => {
      const res = await server()
        .post('/auth/register')
        .send({ name: 'Outro', email: buyer.email, password: 'senha12345' });

      expectCoded(res, 409, 'EMAIL_ALREADY_REGISTERED', 'E-mail já cadastrado');
    });

    it('UNAUTHENTICATED: /auth/me com token válido de uma conta que não existe mais (como o RolesGuard)', async () => {
      const token = app
        .get(JwtService)
        .sign({ sub: UNKNOWN_ID, email: 'fantasma@x.com' });

      const res = await server()
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expectCoded(res, 401, 'UNAUTHENTICATED', 'Token inválido ou expirado');
    });
  });

  describe('links da conta', () => {
    const request_ = () =>
      server().post('/auth/email-verification/request').set(auth(buyer));
    const confirm = (token: string) =>
      server()
        .post('/auth/email-verification/confirm')
        .set(auth(buyer))
        .send({ token });
    const ago = (ms: number) => new Date(Date.now() - ms);

    // Os links de confirmação precisam de uma conta sem o e-mail confirmado.
    beforeEach(async () => {
      buyer = await registerAndLogin(app, 'pendente@x.com', 'Paula', {
        emailVerified: false,
      });
    });

    it('EMAIL_ALREADY_VERIFIED: pedir link com o e-mail confirmado', async () => {
      await prisma.user.update({
        where: { id: buyer.id },
        data: { emailVerifiedAt: new Date() },
      });

      const res = await request_();

      expectCoded(
        res,
        409,
        'EMAIL_ALREADY_VERIFIED',
        'Seu e-mail já está confirmado',
      );
    });

    it('LINK_REQUEST_TOO_SOON: pedir logo depois do link do cadastro', async () => {
      const res = await request_();

      expectCoded(
        res,
        429,
        'LINK_REQUEST_TOO_SOON',
        'Você acabou de pedir um link. Espere um minuto e tente de novo.',
      );
    });

    it('LINK_REQUEST_DAILY_LIMIT: o sexto link em 24 horas', async () => {
      await prisma.accountLink.updateMany({
        where: { userId: buyer.id },
        data: { createdAt: ago(3_600_000) },
      });
      await prisma.accountLink.createMany({
        data: Array.from({ length: 4 }, () => ({
          kind: 'EMAIL_VERIFICATION' as const,
          userId: buyer.id,
          createdAt: ago(3_600_000),
          nextAttemptAt: new Date(),
        })),
      });

      const res = await request_();

      expectCoded(
        res,
        429,
        'LINK_REQUEST_DAILY_LIMIT',
        'Você já pediu links demais. Tente de novo mais tarde.',
      );
    });

    it('LINK_INVALID: código que não existe', async () => {
      const res = await confirm('codigo-inventado');

      expectCoded(
        res,
        400,
        'LINK_INVALID',
        'Este link não vale mais. Peça um novo.',
      );
    });

    it('LINK_FROM_ANOTHER_ACCOUNT: confirmar o link de outra conta', async () => {
      await prisma.accountLink.updateMany({
        where: { userId: seller.id },
        data: {
          tokenHash: createHash('sha256').update('codigo-alheio').digest('hex'),
          expiresAt: new Date(Date.now() + 3_600_000),
        },
      });

      const res = await confirm('codigo-alheio');

      expectCoded(
        res,
        403,
        'LINK_FROM_ANOTHER_ACCOUNT',
        'Este link é de outra conta. Entre com ela para confirmar.',
      );
    });
  });

  describe('dados pessoais', () => {
    const save = (who: TestUser, birthDate = '1990-05-20') =>
      server()
        .post('/auth/personal-data')
        .set(auth(who))
        .send({ cpf: '52998224725', birthDate });

    // As contas dos fixtures já saem com os dados salvos.
    beforeEach(async () => {
      await prisma.personalData.deleteMany();
    });

    it('UNDERAGE: menor de 18 anos', async () => {
      // Dez anos atrás: menor em qualquer fuso, também na virada do ano.
      const res = await save(
        buyer,
        `${new Date().getUTCFullYear() - 10}-01-01`,
      );

      expectCoded(res, 400, 'UNDERAGE', 'É preciso ter 18 anos ou mais.');
    });

    it('PERSONAL_DATA_ALREADY_SAVED: segundo envio', async () => {
      await save(buyer).expect(201);

      const res = await save(buyer);

      expectCoded(
        res,
        409,
        'PERSONAL_DATA_ALREADY_SAVED',
        'O CPF e a data de nascimento já foram salvos.',
      );
    });

    it('CPF_ALREADY_REGISTERED: CPF de outra conta', async () => {
      await save(buyer).expect(201);

      const res = await save(seller);

      expectCoded(
        res,
        409,
        'CPF_ALREADY_REGISTERED',
        'Este CPF já está em uso em outra conta.',
      );
    });
  });

  describe('celular', () => {
    const sms = new FakeSmsSender();
    let phoneApp: INestApplication<App>;

    beforeAll(async () => {
      phoneApp = await createTestApp({
        configure: (builder) =>
          builder.overrideProvider(SMS_SENDER).useValue(sms),
      });
    });

    beforeEach(() => sms.reset());

    afterAll(async () => {
      await closeTestApp(phoneApp);
    });

    const post = (path: string, who: TestUser, body: object) =>
      request(phoneApp.getHttpServer())
        .post(`/auth/phone/${path}`)
        .set(auth(who))
        .send(body);
    const ask = (who: TestUser) =>
      post('request', who, { phone: '15999991234' });
    const confirm = (who: TestUser, code: string) =>
      post('confirm', who, { code });
    const sentCode = () => /\d{6}/.exec(sms.sent.at(-1)?.text ?? '')?.[0] ?? '';

    async function confirmedPhone(who: TestUser): Promise<void> {
      await ask(who).expect(204);
      await confirm(who, sentCode()).expect(200);
    }

    // Recebe o code como texto, para o caso não depender do tipo ErrorCode.
    const coded = (
      res: request.Response,
      status: number,
      code: string,
      message: string,
    ) => expectCoded(res, status, code as ErrorCode, message);

    it('PHONE_ALREADY_CONFIRMED: o celular já confirmado', async () => {
      await confirmedPhone(buyer);

      coded(
        await ask(buyer),
        409,
        'PHONE_ALREADY_CONFIRMED',
        'Este celular já está confirmado.',
      );
    });

    it('PHONE_CODE_TOO_SOON: segundo pedido em menos de 1 minuto', async () => {
      await ask(buyer).expect(204);

      coded(
        await ask(buyer),
        429,
        'PHONE_CODE_TOO_SOON',
        'Você acabou de pedir um código. Espere um minuto e tente de novo.',
      );
    });

    it('PHONE_CODE_DAILY_LIMIT: 6º código do mesmo celular', async () => {
      // Um código por conta, em cinco contas: o limite é o do celular.
      for (let n = 1; n <= 5; n++) {
        await ask(await registerAndLogin(app, `c${n}@x.com`, 'Conta')).expect(
          204,
        );
      }

      coded(
        await ask(buyer),
        429,
        'PHONE_CODE_DAILY_LIMIT',
        'Você já pediu códigos demais. Tente de novo mais tarde.',
      );
    });

    it('PHONE_CODE_EXPIRED: confirmação sem pedido', async () => {
      coded(
        await confirm(buyer, '123456'),
        400,
        'PHONE_CODE_EXPIRED',
        'Este código não vale mais. Peça um novo.',
      );
    });

    it('PHONE_CODE_INVALID: código errado', async () => {
      await ask(buyer).expect(204);
      const wrong = String((Number(sentCode()) + 1) % 1_000_000);

      coded(
        await confirm(buyer, wrong.padStart(6, '0')),
        400,
        'PHONE_CODE_INVALID',
        'Código errado. Confira e tente de novo.',
      );
    });

    it('PHONE_ALREADY_REGISTERED: celular de outra conta', async () => {
      await confirmedPhone(buyer);
      await ask(seller).expect(204);

      coded(
        await confirm(seller, sentCode()),
        409,
        'PHONE_ALREADY_REGISTERED',
        'Este celular já está em uso em outra conta.',
      );
    });

    it('SMS_SEND_FAILED: sem provedor de SMS', async () => {
      const res = await server()
        .post('/auth/phone/request')
        .set(auth(buyer))
        .send({ phone: '15999991234' });

      coded(
        res,
        503,
        'SMS_SEND_FAILED',
        'Não foi possível enviar o SMS agora. Tente de novo em instantes.',
      );
    });
  });

  describe('anúncios', () => {
    it('ACCOUNT_INCOMPLETE: publicar sem os dados da conta', async () => {
      const user = await registerAndLogin(app, 'semdados@x.com', 'Nina', {
        accountComplete: false,
      });
      // O code como texto, para o caso não depender do tipo ErrorCode.
      const code: string = 'ACCOUNT_INCOMPLETE';

      const res = await server()
        .post('/listings')
        .set(auth(user))
        .send(listingPayload());

      expectCoded(
        res,
        403,
        code as ErrorCode,
        'Complete os seus dados para continuar.',
      );
    });

    it('LISTING_NOT_FOUND: anúncio inexistente', async () => {
      const res = await server().get(`/listings/${UNKNOWN_ID}`);

      expectCoded(res, 404, 'LISTING_NOT_FOUND', 'Anúncio não encontrado');
    });

    it('INVALID_STATE: transição não permitida no status atual', async () => {
      const listingId = await createListing();

      const res = await server()
        .post(`/listings/${listingId}/activate`)
        .set(auth(seller));

      expectCoded(
        res,
        409,
        'INVALID_STATE',
        'Ação não permitida no status atual do anúncio',
      );
    });

    it('INVALID_STATE: PATCH em anúncio arquivado', async () => {
      const listingId = await createListing();
      await server()
        .delete(`/listings/${listingId}`)
        .set(auth(seller))
        .expect(204);

      const res = await server()
        .patch(`/listings/${listingId}`)
        .set(auth(seller))
        .send({ title: 'Novo título do anúncio' });

      expectCoded(
        res,
        409,
        'INVALID_STATE',
        'Anúncio arquivado não pode ser alterado',
      );
    });

    it('LISTING_HAS_PAID_APPOINTMENT: pausar com avaliação paga', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      await prisma.appointment.update({
        where: { id: created.body.id },
        data: { status: 'PAID', meetingAddress: 'Rua A, 10', expiresAt: null },
      });

      const res = await server()
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller));

      expectCoded(
        res,
        409,
        'LISTING_HAS_PAID_APPOINTMENT',
        'O anúncio tem avaliação paga em andamento; não é possível pausar, vender ou arquivar',
      );
    });

    it('FORBIDDEN: transição no anúncio de outro usuário', async () => {
      const listingId = await createListing();

      const res = await server()
        .post(`/listings/${listingId}/pause`)
        .set(auth(buyer));

      expectCoded(res, 403, 'FORBIDDEN', 'Este anúncio não pertence a você');
    });
  });

  describe('fotos do anúncio', () => {
    const upload = (listingId: string, file: Buffer) =>
      server()
        .post(`/listings/${listingId}/photos`)
        .set(auth(seller))
        .attach('file', file, 'foto.jpg');

    it('INVALID_PHOTO: arquivo que não é imagem aceita', async () => {
      const listingId = await createListing();

      const res = await upload(listingId, Buffer.from('não é imagem'));

      expectCoded(
        res,
        400,
        'INVALID_PHOTO',
        'Envie uma imagem JPEG, PNG ou WebP válida, com no máximo 50 milhões de pixels',
      );
    });

    it('PHOTO_LIMIT_REACHED: a 11ª foto', async () => {
      const listingId = await createListing();
      await prisma.listingPhoto.createMany({
        data: Array.from({ length: 10 }, (_, position) => ({
          listingId,
          position,
          width: 64,
          height: 48,
        })),
      });

      // A quantidade é conferida antes de a imagem ser processada.
      const res = await upload(listingId, Buffer.from('x'));

      expectCoded(
        res,
        409,
        'PHOTO_LIMIT_REACHED',
        'O anúncio já tem o máximo de 10 fotos',
      );
    });

    it('PHOTO_NOT_FOUND: foto inexistente', async () => {
      const res = await server().get(`/photos/${UNKNOWN_ID}/card`);

      expectCoded(res, 404, 'PHOTO_NOT_FOUND', 'Foto não encontrada');
    });
  });

  describe('laudo', () => {
    /** Confirmado para daqui a 72h: o início ainda não chegou. */
    async function acceptedAppointment(): Promise<string> {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      const id = created.body.id as string;
      await approveAsSeller(app, seller, id);
      await act(inspector, id, 'accept').expect(200);
      return id;
    }

    it('REPORT_TOO_EARLY: envio antes do início da avaliação', async () => {
      const id = await acceptedAppointment();

      const res = await server()
        .post(`/appointments/${id}/report`)
        .set(auth(inspector))
        .send({
          items: [
            'ENGINE',
            'BODYWORK_PAINT',
            'SUSPENSION_BRAKES',
            'DOCUMENTS',
          ].map((item) => ({ item, result: 'OK' })),
          conclusion: 'Carro em bom estado geral, vale a compra.',
        });

      expectCoded(
        res,
        409,
        'REPORT_TOO_EARLY',
        'O laudo só pode ser enviado a partir do horário de início da avaliação',
      );
    });

    it('REPORT_NOT_FOUND: participante lê um agendamento sem laudo', async () => {
      const id = await acceptedAppointment();

      const res = await server()
        .get(`/appointments/${id}/report`)
        .set(auth(buyer));

      expectCoded(res, 404, 'REPORT_NOT_FOUND', 'Laudo não encontrado');
    });
  });

  describe('avaliadores', () => {
    it('INSPECTOR_PROFILE_EXISTS: segundo perfil', async () => {
      const res = await server()
        .post('/inspectors/me')
        .set(auth(inspector))
        .send(inspectorProfilePayload);

      expectCoded(
        res,
        409,
        'INSPECTOR_PROFILE_EXISTS',
        'Você já possui perfil de avaliador',
      );
    });

    it('INSPECTOR_PROFILE_NOT_FOUND: role INSPECTOR sem perfil', async () => {
      await prisma.user.update({
        where: { id: buyer.id },
        data: { roles: ['USER', 'INSPECTOR'] },
      });

      const res = await server().get('/inspectors/me').set(auth(buyer));

      expectCoded(
        res,
        404,
        'INSPECTOR_PROFILE_NOT_FOUND',
        'Perfil de avaliador não encontrado',
      );
    });

    it('PRICE_BELOW_MINIMUM: preço base abaixo do mínimo da plataforma', async () => {
      const res = await server()
        .post('/inspectors/me')
        .set(auth(buyer))
        .send({ ...inspectorProfilePayload, basePriceCents: 100 });

      expectCoded(
        res,
        400,
        'PRICE_BELOW_MINIMUM',
        'O preço base precisa ser de pelo menos 5000 centavos (R$ 50,00)',
      );
    });
  });

  describe('agendamentos', () => {
    it('INSPECTOR_NOT_FOUND: avaliador inexistente', async () => {
      const listingId = await createListing();

      const res = await requestAppointment(
        listingId,
        buyer,
        hoursFromNow(72),
        UNKNOWN_ID,
      );

      expectCoded(res, 404, 'INSPECTOR_NOT_FOUND', 'Avaliador não encontrado');
    });

    it('LISTING_NOT_FOUND: agendar em anúncio que não está ativo', async () => {
      const listingId = await createListing();
      await server()
        .post(`/listings/${listingId}/pause`)
        .set(auth(seller))
        .expect(200);

      const res = await requestAppointment(listingId);

      expectCoded(res, 404, 'LISTING_NOT_FOUND', 'Anúncio não encontrado');
    });

    it('APPOINTMENT_NOT_FOUND: agendamento inexistente', async () => {
      const res = await server()
        .get(`/appointments/${UNKNOWN_ID}`)
        .set(auth(buyer));

      expectCoded(
        res,
        404,
        'APPOINTMENT_NOT_FOUND',
        'Agendamento não encontrado',
      );
    });

    it('INVALID_SCHEDULE: horário sem a antecedência mínima', async () => {
      const listingId = await createListing();

      const res = await requestAppointment(listingId, buyer, hoursFromNow(47));

      expectCoded(
        res,
        400,
        'INVALID_SCHEDULE',
        'O agendamento precisa de pelo menos 48 horas de antecedência',
      );
    });

    it('INSPECTOR_UNAVAILABLE: avaliador é o vendedor do anúncio', async () => {
      const listingId = await createListing(inspector);

      const res = await requestAppointment(listingId);

      expectCoded(
        res,
        409,
        'INSPECTOR_UNAVAILABLE',
        'Este avaliador não está disponível para este anúncio',
      );
    });

    it('INSPECTOR_ADDRESS_MISSING: avaliador sem endereço no perfil', async () => {
      const listingId = await createListing();
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: {
          addressStreet: null,
          addressNumber: null,
          addressComplement: null,
          addressNeighborhood: null,
          addressZipCode: null,
        },
      });

      const res = await requestAppointment(listingId);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSPECTOR_ADDRESS_MISSING');
      expect(res.body.message).toBe(
        'Este avaliador ainda não cadastrou o endereço da avaliação',
      );
      expect(Object.keys(res.body).sort()).toEqual(ERROR_KEYS);
      expect(await prisma.appointment.count()).toBe(0);
    });

    it('APPOINTMENT_DUPLICATE: segundo pedido em aberto para o mesmo anúncio e avaliador', async () => {
      const listingId = await createListing();
      await requestAppointment(listingId).expect(201);

      const res = await requestAppointment(listingId, buyer, hoursFromNow(96));

      expectCoded(
        res,
        409,
        'APPOINTMENT_DUPLICATE',
        'Você já tem um agendamento em andamento para este anúncio com este avaliador',
      );
    });

    it('SLOT_UNAVAILABLE: horário do avaliador já ocupado (checagem na criação)', async () => {
      const listingId = await createListing();
      const first = await requestAppointment(listingId).expect(201);
      await approveAsSeller(app, seller, first.body.id);
      await act(inspector, first.body.id, 'accept').expect(200);
      const otherBuyer = await registerAndLogin(app, 'outro@x.com', 'Olga');

      const res = await requestAppointment(listingId, otherBuyer);

      expectCoded(
        res,
        409,
        'SLOT_UNAVAILABLE',
        'O avaliador não está disponível nesse horário',
      );
    });

    it('SLOT_UNAVAILABLE: reserva dupla barrada no aceite', async () => {
      const listingId = await createListing();
      const otherBuyer = await registerAndLogin(app, 'outro@x.com', 'Olga');
      const first = await requestAppointment(listingId).expect(201);
      const second = await requestAppointment(listingId, otherBuyer).expect(
        201,
      );
      await approveAsSeller(app, seller, first.body.id);
      await approveAsSeller(app, seller, second.body.id);
      await act(inspector, first.body.id, 'accept').expect(200);

      const res = await act(inspector, second.body.id, 'accept');

      expectCoded(
        res,
        409,
        'SLOT_UNAVAILABLE',
        'O agendamento mudou ou o horário não está mais disponível',
      );
    });

    it('INSPECTOR_NOT_VERIFIED: aceitar com o perfil não verificado', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      await approveAsSeller(app, seller, created.body.id);
      await prisma.inspectorProfile.update({
        where: { id: inspector.profileId },
        data: { verified: false },
      });

      const res = await act(inspector, created.body.id, 'accept');

      expectCoded(
        res,
        409,
        'INSPECTOR_NOT_VERIFIED',
        'Seu perfil de avaliador precisa estar verificado para aceitar',
      );
    });

    describe('os dois 409 de ação têm codes diferentes', () => {
      it('INVALID_STATE: "Ação não permitida no estado atual"', async () => {
        const listingId = await createListing();
        const created = await requestAppointment(listingId).expect(201);
        await act(buyer, created.body.id, 'cancel').expect(200);

        const res = await act(buyer, created.body.id, 'cancel');

        expectCoded(
          res,
          409,
          'INVALID_STATE',
          'Ação não permitida no estado atual',
        );
      });

      it('APPOINTMENT_EXPIRED: "O prazo para esta ação expirou"', async () => {
        const listingId = await createListing();
        const created = await requestAppointment(listingId).expect(201);
        await approveAsSeller(app, seller, created.body.id);
        await prisma.appointment.update({
          where: { id: created.body.id },
          data: { expiresAt: new Date(Date.now() - 60_000) },
        });

        const res = await act(inspector, created.body.id, 'accept');

        expectCoded(
          res,
          409,
          'APPOINTMENT_EXPIRED',
          'O prazo para esta ação expirou',
        );
      });
    });

    it('APPOINTMENT_DAILY_LIMIT: o décimo primeiro pedido em 24 horas', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);
      await act(buyer, created.body.id, 'cancel').expect(200);
      const stored = await prisma.appointment.findUniqueOrThrow({
        where: { id: created.body.id },
      });
      const { id: _id, updatedAt: _updatedAt, ...copy } = stored;
      await prisma.appointment.createMany({
        data: Array.from({ length: 9 }, () => copy),
      });

      const res = await requestAppointment(listingId);

      expectCoded(
        res,
        429,
        'APPOINTMENT_DAILY_LIMIT',
        'Você já fez 10 pedidos de avaliação nas últimas 24 horas. Tente de novo mais tarde.',
      );
    });

    it('EMAIL_NOT_VERIFIED: publicar sem o e-mail confirmado', async () => {
      const unconfirmed = await registerAndLogin(app, 'novo@x.com', 'Nina', {
        emailVerified: false,
      });

      const res = await server()
        .post('/listings')
        .set(auth(unconfirmed))
        .send(listingPayload());

      expectCoded(
        res,
        403,
        'EMAIL_NOT_VERIFIED',
        'Confirme o seu e-mail para continuar.',
      );
    });

    it('FORBIDDEN: participante cujo papel não pode agir', async () => {
      const listingId = await createListing();
      const created = await requestAppointment(listingId).expect(201);

      const res = await act(buyer, created.body.id, 'accept');

      expectCoded(
        res,
        403,
        'FORBIDDEN',
        'Você não pode aceitar este agendamento',
      );
    });
  });
});
