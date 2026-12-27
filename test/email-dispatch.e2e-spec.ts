import { Logger } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AccountLinkDispatchService } from '../src/account-links/account-link-dispatch.service.js';
import { AppointmentExpiryService } from '../src/appointments/appointment-expiry.service.js';
import { CLOCK } from '../src/common/clock/clock.js';
import { EMAIL_CONFIG } from '../src/config/email-config.js';
import { EmailDispatchService } from '../src/email/email-dispatch.service.js';
import { EMAIL_SENDER } from '../src/email/email-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeClock } from './support/fake-clock.js';
import { FakeEmailSender } from './support/fake-email-sender.js';
import {
  approveAsSeller,
  hoursFromNow,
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

/** O envio da fila contra o banco de teste, com o EmailSender falso. */
describe('Envio de e-mails (e2e)', () => {
  const clock = new FakeClock();
  const sender = new FakeEmailSender();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let dispatch: EmailDispatchService;
  let seller: TestUser;
  let buyer: TestUser;
  let inspector: TestInspector;

  beforeAll(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(EMAIL_SENDER)
          .useValue(sender)
          .overrideProvider(EMAIL_CONFIG)
          .useValue({
            enabled: true,
            smtpUrl: 'smtp://nao-usado.invalid',
            from: 'CarCheck <nao-responda@carcheck.local>',
            webBaseUrl: 'http://web.test',
          }),
    });
    prisma = app.get(PrismaService);
    dispatch = app.get(EmailDispatchService);
  });

  beforeEach(async () => {
    clock.set('2030-01-01T12:00:00.000Z');
    sender.reset();
    await resetDatabase(app);
    seller = await registerAndLogin(app, 'vendedor@x.com', 'Vera Vendedora');
    buyer = await registerAndLogin(app, 'comprador@x.com', 'Bruno Comprador');
    inspector = await verifiedInspector(
      app,
      'avaliador@x.com',
      'Ivo Avaliador',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeTestApp(app);
  });

  const auth = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

  async function createRequest(title = 'Gol 1.0 2018'): Promise<string> {
    const listing = await request(app.getHttpServer())
      .post('/listings')
      .set(auth(seller))
      .send(listingPayload({ title }))
      .expect(201);
    const res = await request(app.getHttpServer())
      .post('/appointments')
      .set(auth(buyer))
      .send({
        listingId: (listing.body as { id: string }).id,
        inspectorProfileId: inspector.profileId,
        startsAt: hoursFromNow(72, clock.now()),
      })
      .expect(201);
    return (res.body as { id: string }).id;
  }

  const run = () => dispatch.dispatchDue(clock.now());

  const messageOf = (
    appointmentId: string,
    kind:
      | 'SELLER_REQUEST_PENDING'
      | 'INSPECTOR_REQUEST_PENDING' = 'SELLER_REQUEST_PENDING',
  ) => prisma.emailMessage.findFirstOrThrow({ where: { appointmentId, kind } });

  const minutesFromNow = (minutes: number) =>
    new Date(clock.now().getTime() + minutes * 60_000);

  const failWith = (error: Error) => {
    sender.onSend = () => Promise.reject(error);
  };

  describe('envio', () => {
    it('envia o aviso ao vendedor e marca SENT', async () => {
      const id = await createRequest();

      await expect(run()).resolves.toBe(1);

      const message = await messageOf(id);
      expect(message).toMatchObject({
        status: 'SENT',
        sentAt: clock.now(),
        attempts: 1,
        lastError: null,
      });
      expect(sender.sent).toHaveLength(1);
      expect(sender.sent[0]).toMatchObject({
        id: message.id,
        to: 'vendedor@x.com',
        subject: 'Novo pedido de avaliação no CarCheck',
      });
      expect(sender.sent[0].text).toContain('"Gol 1.0 2018"');
      expect(sender.sent[0].text).toContain('Local: Centro, Barretos');
      expect(sender.sent[0].text).toContain(
        'http://web.test/agendamentos?visao=vendedor',
      );
    });

    it('envia o aviso ao avaliador depois da aprovação', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);

      await run();

      expect(sender.sent.map((email) => email.to).sort()).toEqual([
        'avaliador@x.com',
        'comprador@x.com',
      ]);
      expect(
        sender.sent.find((email) => email.to === 'avaliador@x.com')?.text,
      ).toContain('http://web.test/agendamentos?visao=avaliador');
    });

    it('nenhum dos dois e-mails traz nome de pessoa nem a rua', async () => {
      const id = await createRequest();
      await run();
      await approveAsSeller(app, seller, id);
      await run();

      expect(sender.sent).toHaveLength(3);
      for (const email of sender.sent) {
        const everything = `${email.subject}\n${email.text}\n${email.html}`;
        for (const secret of [
          'Vera',
          'Bruno',
          'Ivo',
          'Rua das Oficinas',
          'Galpão',
          '14780',
        ]) {
          expect(everything).not.toContain(secret);
        }
      }
    });

    it('não envia de novo o que já foi enviado', async () => {
      await createRequest();
      await run();
      clock.advanceHours(1);

      await expect(run()).resolves.toBe(0);

      expect(sender.sent).toHaveLength(1);
    });

    it('a reserva soma a tentativa e adia 5 minutos antes de enviar, fora de transação', async () => {
      const id = await createRequest();
      let during: unknown;
      sender.onSend = async () => {
        during = await messageOf(id);
      };

      await run();

      expect(during).toMatchObject({
        status: 'PENDING',
        attempts: 1,
        nextAttemptAt: minutesFromNow(5),
      });
    });

    it('pega no máximo 20 mensagens por execução', async () => {
      const id = await createRequest();
      const original = await prisma.appointment.findUniqueOrThrow({
        where: { id },
      });
      for (let i = 0; i < 20; i++) {
        const copy = await prisma.appointment.create({
          data: {
            ...original,
            id: undefined,
            status: 'CANCELLED',
            endedBy: 'BUYER',
          },
        });
        await prisma.emailMessage.create({
          data: {
            kind: 'SELLER_REQUEST_PENDING',
            userId: seller.id,
            appointmentId: copy.id,
            nextAttemptAt: clock.now(),
            createdAt: clock.now(),
          },
        });
      }

      await run();

      expect(await prisma.emailMessage.count({ where: { attempts: 0 } })).toBe(
        1,
      );
    });
  });

  describe('o aviso que não vale mais vira SKIPPED, sem envio', () => {
    async function expectSkipped(id: string) {
      await run();

      expect(await messageOf(id)).toMatchObject({
        status: 'SKIPPED',
        sentAt: null,
      });
      expect(sender.sent.map((email) => email.to)).not.toContain(
        'vendedor@x.com',
      );
    }

    it('quando o vendedor já respondeu', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);

      await expectSkipped(id);
    });

    it('quando o pedido foi cancelado', async () => {
      const id = await createRequest();
      await request(app.getHttpServer())
        .post(`/appointments/${id}/cancel`)
        .set(auth(buyer))
        .expect(200);

      await expectSkipped(id);
    });

    it('quando o prazo venceu e o job ainda não passou', async () => {
      const id = await createRequest();
      clock.advanceHours(24);

      await expectSkipped(id);
    });

    it('quando a mensagem foi criada há mais de 48 horas', async () => {
      const id = await createRequest();
      await prisma.emailMessage.updateMany({
        data: {
          createdAt: new Date(clock.now().getTime() - 48 * 3_600_000 - 1),
        },
      });

      await expectSkipped(id);
    });

    it('quando o destinatário não participa do agendamento', async () => {
      const outsider = await registerAndLogin(app, 'intruso@x.com', 'Ian');
      const id = await createRequest();
      await prisma.emailMessage.updateMany({ data: { userId: outsider.id } });

      await run();

      expect(await messageOf(id)).toMatchObject({
        status: 'SKIPPED',
        sentAt: null,
      });
      expect(sender.sent).toHaveLength(0);
    });

    it('com exatamente 48 horas ainda envia', async () => {
      await createRequest();
      await prisma.emailMessage.updateMany({
        data: { createdAt: new Date(clock.now().getTime() - 48 * 3_600_000) },
      });

      await expect(run()).resolves.toBe(1);
    });
  });

  describe('resultado do pedido e laudo', () => {
    const act = (user: TestUser, id: string, action: string, body?: object) =>
      request(app.getHttpServer())
        .post(`/appointments/${id}/${action}`)
        .set(auth(user))
        .send(body)
        .expect(200);

    const reportBody = {
      items: ['ENGINE', 'BODYWORK_PAINT', 'SUSPENSION_BRAKES', 'DOCUMENTS'].map(
        (item) => ({ item, result: 'OK', note: 'Observacao-sigilosa' }),
      ),
      conclusion: 'Conclusao-sigilosa do laudo, só na conta.',
    };

    type ResultKind =
      'APPOINTMENT_CONFIRMED' | 'APPOINTMENT_DECLINED' | 'REPORT_READY';

    const statusesOf = async (kind: ResultKind) =>
      (
        await prisma.emailMessage.findMany({
          where: { kind },
          select: { status: true },
        })
      )
        .map((message) => message.status)
        .sort();

    async function confirmed(): Promise<string> {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      await act(inspector, id, 'accept');
      return id;
    }

    async function setStartsAt(id: string, startsAt: Date): Promise<void> {
      await prisma.appointment.update({
        where: { id },
        data: { startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000) },
      });
    }

    async function completed(): Promise<string> {
      const id = await confirmed();
      await setStartsAt(id, clock.now());
      await act(inspector, id, 'report', reportBody);
      return id;
    }

    /** Destinatário, assunto, primeira linha e link de cada e-mail enviado. */
    const sentSummary = () =>
      sender.sent
        .map((email) => ({
          to: email.to,
          subject: email.subject,
          intro: email.text.split('\n')[0],
          link: /http:\/\/web\.test\S+/.exec(email.text)?.[0],
        }))
        .sort((a, b) => a.to.localeCompare(b.to));

    const link = (path: string) => `http://web.test${path}`;

    it('a recusa do vendedor chega só ao comprador', async () => {
      const id = await createRequest();
      await act(seller, id, 'seller-decline');

      await run();

      expect(sentSummary()).toEqual([
        {
          to: 'comprador@x.com',
          subject: 'Pedido de avaliação recusado',
          intro:
            'O vendedor recusou o seu pedido de avaliação do carro "Gol 1.0 2018".',
          link: link('/agendamentos?visao=comprador'),
        },
      ]);
    });

    it('a confirmação chega ao comprador e ao vendedor, cada um com o seu texto', async () => {
      await confirmed();

      await run();

      expect(sentSummary()).toEqual([
        {
          to: 'comprador@x.com',
          subject: 'Avaliação confirmada no CarCheck',
          intro: 'O avaliador confirmou a avaliação do carro "Gol 1.0 2018".',
          link: link('/agendamentos?visao=comprador'),
        },
        {
          to: 'vendedor@x.com',
          subject: 'Avaliação confirmada no CarCheck',
          intro:
            'O avaliador confirmou a avaliação do seu anúncio "Gol 1.0 2018".',
          link: link('/agendamentos?visao=vendedor'),
        },
      ]);
    });

    it('a recusa do avaliador chega ao comprador e ao vendedor, cada um com o seu texto', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      await act(inspector, id, 'decline');

      await run();

      expect(sentSummary()).toEqual([
        {
          to: 'comprador@x.com',
          subject: 'Pedido de avaliação recusado',
          intro:
            'O avaliador recusou o seu pedido de avaliação do carro "Gol 1.0 2018".',
          link: link('/agendamentos?visao=comprador'),
        },
        {
          to: 'vendedor@x.com',
          subject: 'Pedido de avaliação recusado',
          intro:
            'O avaliador recusou o pedido de avaliação do seu anúncio "Gol 1.0 2018".',
          link: link('/agendamentos?visao=vendedor'),
        },
      ]);
    });

    it('o aviso do laudo chega só ao comprador', async () => {
      const id = await completed();

      await run();

      expect(
        sentSummary().filter((email) => email.subject.startsWith('O laudo')),
      ).toEqual([
        {
          to: 'comprador@x.com',
          subject: 'O laudo da avaliação está pronto',
          intro: 'O laudo da avaliação do carro "Gol 1.0 2018" está pronto.',
          link: link(`/agendamentos/${id}/laudo`),
        },
      ]);
    });

    it('a confirmação de um agendamento cancelado antes do envio vira SKIPPED', async () => {
      const id = await confirmed();
      await act(buyer, id, 'cancel');

      await run();

      expect(await statusesOf('APPOINTMENT_CONFIRMED')).toEqual([
        'SKIPPED',
        'SKIPPED',
      ]);
      // Só saem os dois avisos do cancelamento.
      expect(sender.sent.map((email) => email.subject)).toEqual([
        'Avaliação cancelada',
        'Avaliação cancelada',
      ]);
    });

    it('a confirmação no instante do startsAt vira SKIPPED', async () => {
      const id = await confirmed();
      await setStartsAt(id, clock.now());

      await run();

      expect(await statusesOf('APPOINTMENT_CONFIRMED')).toEqual([
        'SKIPPED',
        'SKIPPED',
      ]);
      expect(sender.sent).toHaveLength(0);
    });

    it('a confirmação um milissegundo antes do startsAt ainda é enviada', async () => {
      const id = await confirmed();
      await setStartsAt(id, new Date(clock.now().getTime() + 1));

      await run();

      expect(await statusesOf('APPOINTMENT_CONFIRMED')).toEqual([
        'SENT',
        'SENT',
      ]);
    });

    it.each([
      ['exatamente 48 horas', 'SENT', 0],
      ['mais de 48 horas', 'SKIPPED', 1],
    ])('a recusa criada há %s vira %s', async (_case, expected, extraMs) => {
      const id = await createRequest();
      await act(seller, id, 'seller-decline');
      await prisma.emailMessage.updateMany({
        data: {
          createdAt: new Date(clock.now().getTime() - 48 * 3_600_000 - extraMs),
        },
      });

      await run();

      expect(await statusesOf('APPOINTMENT_DECLINED')).toEqual([expected]);
    });

    it.each(['APPOINTMENT_DECLINED', 'REPORT_READY'] as const)(
      '%s só é enviado com o agendamento no estado dele',
      async (kind) => {
        const other = await createRequest('Outro anúncio');
        if (kind === 'REPORT_READY') {
          await completed();
        } else {
          await act(seller, await createRequest(), 'seller-decline');
        }
        await prisma.emailMessage.create({
          data: {
            kind,
            userId: buyer.id,
            appointmentId: other,
            nextAttemptAt: clock.now(),
            createdAt: clock.now(),
          },
        });

        await run();

        expect(await statusesOf(kind)).toEqual(['SENT', 'SKIPPED']);
      },
    );

    it('nenhum aviso de resultado traz nome, rua, preço ou texto do laudo', async () => {
      const toConfirm = await createRequest('Primeiro anúncio');
      const toDecline = await createRequest('Segundo anúncio');
      const toRefuse = await createRequest('Terceiro anúncio');
      await approveAsSeller(app, seller, toConfirm);
      await act(inspector, toConfirm, 'accept');
      await approveAsSeller(app, seller, toDecline);
      await act(inspector, toDecline, 'decline');
      await act(seller, toRefuse, 'seller-decline');
      await run();
      await setStartsAt(toConfirm, clock.now());
      await act(inspector, toConfirm, 'report', reportBody);
      await run();

      // 2 confirmações, 3 recusas e 1 laudo.
      expect(sender.sent).toHaveLength(6);
      for (const email of sender.sent) {
        const everything = `${email.subject}\n${email.text}\n${email.html}`;
        for (const secret of [
          'Vera',
          'Bruno',
          'Ivo',
          'Rua das Oficinas',
          'Galpão',
          '14780',
          'R$',
          'sigilosa',
        ]) {
          expect(everything).not.toContain(secret);
        }
      }
    });
  });

  describe('aprovação, cancelamento e vencimento', () => {
    const act = (user: TestUser, id: string, action: string) =>
      request(app.getHttpServer())
        .post(`/appointments/${id}/${action}`)
        .set(auth(user))
        .expect(200);

    type NewKind =
      'REQUEST_APPROVED' | 'APPOINTMENT_CANCELLED' | 'APPOINTMENT_EXPIRED';

    const statusesOf = async (kind: NewKind) =>
      (await prisma.emailMessage.findMany({ where: { kind } }))
        .map((message) => message.status)
        .sort();

    /** Destinatário, assunto, primeira linha e link dos e-mails de um assunto. */
    const sentWith = (subject: string) =>
      sender.sent
        .filter((email) => email.subject === subject)
        .map((email) => ({
          to: email.to,
          intro: email.text.split('\n')[0],
          link: /http:\/\/web\.test\S+/.exec(email.text)?.[0],
        }))
        .sort((a, b) => a.to.localeCompare(b.to));

    const notice = (to: string, intro: string, view: string) => ({
      to,
      intro,
      link: `http://web.test/agendamentos?visao=${view}`,
    });

    const APPROVED = 'O vendedor aprovou o seu pedido de avaliação';
    const CANCELLED = 'Avaliação cancelada';
    const EXPIRED = 'Pedido de avaliação sem resposta';

    async function accepted(): Promise<string> {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      await act(inspector, id, 'accept');
      return id;
    }

    /** Passa o prazo de 24h da etapa atual e roda o job. */
    async function expire(): Promise<void> {
      clock.advanceHours(24);
      await app.get(AppointmentExpiryService).expireDue(clock.now());
    }

    it('a aprovação chega ao comprador', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);

      await run();

      expect(sentWith(APPROVED)).toEqual([
        notice(
          'comprador@x.com',
          'O vendedor aprovou o seu pedido de avaliação do carro "Gol 1.0 2018". Agora falta só a confirmação do avaliador.',
          'comprador',
        ),
      ]);
    });

    it('a aprovação vira SKIPPED quando o avaliador já respondeu', async () => {
      await accepted();

      await run();

      expect(await statusesOf('REQUEST_APPROVED')).toEqual(['SKIPPED']);
      expect(sentWith(APPROVED)).toEqual([]);
    });

    it('a aprovação vira SKIPPED com o prazo do avaliador vencido', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      clock.advanceHours(24);

      await run();

      expect(await statusesOf('REQUEST_APPROVED')).toEqual(['SKIPPED']);
    });

    it('o cancelamento do comprador chega ao vendedor e ao avaliador, cada um com o seu texto', async () => {
      const id = await accepted();
      await act(buyer, id, 'cancel');

      await run();

      expect(sentWith(CANCELLED)).toEqual([
        notice(
          'avaliador@x.com',
          'O comprador cancelou a avaliação do carro "Gol 1.0 2018".',
          'avaliador',
        ),
        notice(
          'vendedor@x.com',
          'O comprador cancelou a avaliação do seu anúncio "Gol 1.0 2018".',
          'vendedor',
        ),
      ]);
    });

    it('o cancelamento do avaliador chega ao comprador e ao vendedor', async () => {
      const id = await accepted();
      await act(inspector, id, 'cancel');

      await run();

      expect(sentWith(CANCELLED)).toEqual([
        notice(
          'comprador@x.com',
          'O avaliador cancelou a avaliação do carro "Gol 1.0 2018".',
          'comprador',
        ),
        notice(
          'vendedor@x.com',
          'O avaliador cancelou a avaliação do seu anúncio "Gol 1.0 2018".',
          'vendedor',
        ),
      ]);
    });

    it('o vencimento sem resposta do vendedor chega só ao comprador', async () => {
      await createRequest();
      await expire();

      await run();

      expect(sentWith(EXPIRED)).toEqual([
        notice(
          'comprador@x.com',
          'O vendedor não respondeu a tempo, e o seu pedido de avaliação do carro "Gol 1.0 2018" venceu.',
          'comprador',
        ),
      ]);
    });

    it('o vencimento sem resposta do avaliador chega ao comprador e ao vendedor', async () => {
      const id = await createRequest();
      await approveAsSeller(app, seller, id);
      await expire();

      await run();

      expect(sentWith(EXPIRED)).toEqual([
        notice(
          'comprador@x.com',
          'O avaliador não respondeu a tempo, e o seu pedido de avaliação do carro "Gol 1.0 2018" venceu.',
          'comprador',
        ),
        notice(
          'vendedor@x.com',
          'O avaliador não respondeu a tempo, e o pedido de avaliação do seu anúncio "Gol 1.0 2018" venceu.',
          'vendedor',
        ),
      ]);
    });

    it.each(['APPOINTMENT_CANCELLED', 'APPOINTMENT_EXPIRED'] as const)(
      '%s só é enviado com o agendamento no estado dele',
      async (kind) => {
        const id = await createRequest();
        await prisma.emailMessage.create({
          data: {
            kind,
            userId: buyer.id,
            appointmentId: id,
            nextAttemptAt: clock.now(),
            createdAt: clock.now(),
          },
        });

        await run();

        expect(await statusesOf(kind)).toEqual(['SKIPPED']);
      },
    );

    it('o cancelamento criado há mais de 48 horas vira SKIPPED', async () => {
      const id = await accepted();
      await act(buyer, id, 'cancel');
      await prisma.emailMessage.updateMany({
        data: {
          createdAt: new Date(clock.now().getTime() - 48 * 3_600_000 - 1),
        },
      });

      await run();

      expect(await statusesOf('APPOINTMENT_CANCELLED')).toEqual([
        'SKIPPED',
        'SKIPPED',
      ]);
    });

    it('nenhum dos avisos novos traz nome, rua ou preço', async () => {
      const toCancel = await createRequest('Primeiro anúncio');
      await approveAsSeller(app, seller, toCancel);
      await run();
      await act(inspector, toCancel, 'cancel');
      await createRequest('Segundo anúncio');
      await expire();
      await run();

      const fresh = sender.sent.filter((email) =>
        [APPROVED, CANCELLED, EXPIRED].includes(email.subject),
      );
      // 1 aprovação, 2 do cancelamento e 1 do vencimento.
      expect(fresh).toHaveLength(4);
      for (const email of fresh) {
        const everything = `${email.subject}\n${email.text}\n${email.html}`;
        for (const secret of [
          'Vera',
          'Bruno',
          'Ivo',
          'Rua das Oficinas',
          'Galpão',
          '14780',
          'R$',
        ]) {
          expect(everything).not.toContain(secret);
        }
      }
    });
  });

  describe('aviso de senha trocada', () => {
    const SUBJECT = 'A senha da sua conta foi trocada';
    const NEW_PASSWORD = 'senha-nova-98765';

    /**
     * Troca a senha do comprador pelo link, às 12:00 UTC (09:00 em Brasília), e
     * devolve o código usado. O sender fica limpo.
     */
    async function changePassword(): Promise<string> {
      await request(app.getHttpServer())
        .post('/auth/password-reset/request')
        .send({ email: 'comprador@x.com' })
        .expect(204);
      await app.get(AccountLinkDispatchService).dispatchDue(clock.now());
      const token = sender.sent
        .map((email) => /\/nova-senha#codigo=([A-Za-z0-9_-]+)/.exec(email.text))
        .find((match) => match !== null)?.[1];
      await request(app.getHttpServer())
        .post('/auth/password-reset/confirm')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);
      sender.reset();
      return token ?? '';
    }

    const notices = () =>
      prisma.emailMessage.findMany({ where: { kind: 'PASSWORD_CHANGED' } });

    it('sai para o endereço da conta, com o texto e a hora da troca, mesmo minutos depois', async () => {
      await changePassword();
      clock.advanceMinutes(7);

      await expect(run()).resolves.toBe(1);

      expect(await notices()).toMatchObject([
        { status: 'SENT', sentAt: clock.now(), attempts: 1, lastError: null },
      ]);
      expect(sender.sent).toMatchObject([
        { to: 'comprador@x.com', subject: SUBJECT },
      ]);
      expect(sender.sent[0].id).toBe((await notices())[0].id);
      expect(sender.sent[0].text).toContain(
        'foi trocada em 01/01/2030 às 09:00 (horário de Brasília)',
      );
      expect(sender.sent[0].text).toContain(
        'http://web.test/esqueci-minha-senha',
      );
    });

    it('não traz nome, senha nem código', async () => {
      const token = await changePassword();

      await run();

      expect(token).not.toBe('');
      expect(sender.sent).toHaveLength(1);
      const [email] = sender.sent;
      const everything = `${email.subject}\n${email.text}\n${email.html}`;
      for (const secret of ['Bruno', NEW_PASSWORD, token, 'codigo=']) {
        expect(everything).not.toContain(secret);
      }
    });

    it.each([
      ['exatamente 48 horas', 'SENT', 0, 1],
      ['mais de 48 horas', 'SKIPPED', 1, 0],
    ])(
      'com %s na fila vira %s',
      async (_case, expected, extraMs, delivered) => {
        await changePassword();
        clock.advanceMs(48 * 3_600_000 + extraMs);

        await expect(run()).resolves.toBe(delivered);

        expect(await notices()).toMatchObject([{ status: expected }]);
        expect(sender.sent).toHaveLength(delivered);
      },
    );

    it('uma falha tenta de novo, e o texto continua com a hora da troca', async () => {
      await changePassword();
      failWith(Object.assign(new Error('fora'), { code: 'ETIMEDOUT' }));

      await run();

      expect(await notices()).toMatchObject([
        {
          status: 'PENDING',
          attempts: 1,
          nextAttemptAt: minutesFromNow(1),
          lastError: 'ETIMEDOUT',
        },
      ]);
      sender.onSend = undefined;
      clock.advanceMinutes(1);

      await expect(run()).resolves.toBe(1);

      expect(sender.sent[0]?.text).toContain('01/01/2030 às 09:00');
    });

    it('um lote com esse aviso e um de agendamento envia os dois', async () => {
      await createRequest();
      await changePassword();

      await expect(run()).resolves.toBe(2);

      expect(sender.sent.map((email) => email.subject).sort()).toEqual([
        SUBJECT,
        'Novo pedido de avaliação no CarCheck',
      ]);
    });
  });

  describe('falhas', () => {
    const timeout = () =>
      Object.assign(new Error('tempo esgotado para vendedor@x.com'), {
        code: 'ETIMEDOUT',
      });

    it('tenta de novo em 1, 5, 15 e 60 minutos e desiste na quinta', async () => {
      const id = await createRequest();
      const errorSpy = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      failWith(timeout());

      for (const [index, delay] of [1, 5, 15, 60].entries()) {
        await run();
        expect(await messageOf(id)).toMatchObject({
          status: 'PENDING',
          attempts: index + 1,
          nextAttemptAt: minutesFromNow(delay),
          lastError: 'ETIMEDOUT',
        });
        // Um milissegundo antes do novo horário ainda não tenta.
        clock.advanceMs(delay * 60_000 - 1);
        await run();
        expect((await messageOf(id)).attempts).toBe(index + 1);
        clock.advanceMs(1);
      }
      expect(errorSpy).not.toHaveBeenCalled();

      await run();

      expect(await messageOf(id)).toMatchObject({
        status: 'FAILED',
        attempts: 5,
        lastError: 'ETIMEDOUT',
      });
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it('a falha de uma mensagem não impede as outras do lote', async () => {
      await createRequest('Primeiro anúncio');
      await createRequest('Segundo anúncio');
      let calls = 0;
      sender.onSend = () => {
        calls += 1;
        if (calls === 1) throw timeout();
      };

      await expect(run()).resolves.toBe(1);

      expect(sender.sent).toHaveLength(1);
      expect(
        (await prisma.emailMessage.findMany({ select: { status: true } }))
          .map((message) => message.status)
          .sort(),
      ).toEqual(['PENDING', 'SENT']);
    });

    it('nem o log nem o lastError trazem e-mail, nome ou conteúdo', async () => {
      const id = await createRequest();
      const logged: unknown[] = [];
      for (const level of ['log', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(Logger.prototype, level).mockImplementation(
          (...args: unknown[]) => {
            logged.push(...args);
          },
        );
      }
      failWith(
        Object.assign(
          new Error('550 vendedor@x.com: Vera Vendedora, Gol 1.0 2018'),
          { responseCode: 550 },
        ),
      );

      await run();

      const message = await messageOf(id);
      expect(message.lastError).toBe('SMTP_550');
      const text = logged.map(String).join('\n');
      expect(text).toContain(message.id);
      expect(text).toContain('SELLER_REQUEST_PENDING');
      for (const secret of ['vendedor@x.com', 'Vera', 'Gol', 'web.test']) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe('concorrência', () => {
    it('dois envios simultâneos não duplicam', async () => {
      await createRequest();
      sender.onSend = () => new Promise((resolve) => setTimeout(resolve, 100));

      await Promise.all([run(), run()]);

      expect(sender.sent).toHaveLength(1);
    });

    it('pula, sem esperar, a mensagem travada por outra instância', async () => {
      await createRequest();

      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "EmailMessage" FOR UPDATE`;

        await expect(run()).resolves.toBe(0);
      });

      expect(sender.sent).toHaveLength(0);
    });

    it('não envia a mensagem do lote que outra instância reservou de novo', async () => {
      await createRequest('Primeiro anúncio');
      await createRequest('Segundo anúncio');
      sender.onSend = async (email) => {
        // Enquanto a primeira é enviada, outra instância reserva a outra.
        await prisma.emailMessage.updateMany({
          where: { id: { not: email.id } },
          data: { attempts: { increment: 1 } },
        });
      };

      await expect(run()).resolves.toBe(1);

      expect(sender.sent).toHaveLength(1);
    });
  });
});
