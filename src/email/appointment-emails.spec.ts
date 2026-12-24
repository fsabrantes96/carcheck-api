import { buildAppointmentEmail } from './appointment-emails.js';
import type {
  AppointmentEmailData,
  EmailContent,
} from './appointment-emails.js';

const DATA: AppointmentEmailData = {
  appointmentId: 'a1',
  recipient: 'SELLER',
  endedBy: null,
  title: 'Gol 1.0 2018',
  startsAt: new Date('2026-12-24T18:00:00.000Z'),
  expiresAt: new Date('2026-12-23T13:00:00.000Z'),
  neighborhood: 'Centro',
  city: 'Barretos',
  webBaseUrl: 'http://localhost:5173',
};

const FOOTER = 'Você recebeu este e-mail porque tem uma conta no CarCheck.';

describe('buildAppointmentEmail', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('aviso ao vendedor: assunto e texto completos', () => {
    const email = buildAppointmentEmail('SELLER_REQUEST_PENDING', DATA);

    expect(email.subject).toBe('Novo pedido de avaliação no CarCheck');
    expect(email.text).toBe(
      [
        'Você recebeu um pedido de avaliação para o seu anúncio "Gol 1.0 2018".',
        '',
        'Data: 24/12/2026 às 15:00 (horário de Brasília)',
        'Local: Centro, Barretos',
        '',
        'Responda até 23/12/2026 às 10:00. Depois disso, o pedido vence.',
        '',
        'Ver o pedido: http://localhost:5173/agendamentos?visao=vendedor',
        '',
        FOOTER,
      ].join('\n'),
    );
  });

  it('aviso ao avaliador: assunto e texto completos', () => {
    const email = buildAppointmentEmail('INSPECTOR_REQUEST_PENDING', DATA);

    expect(email.subject).toBe('Um pedido de avaliação espera a sua resposta');
    expect(email.text).toBe(
      [
        'O vendedor aprovou um pedido de avaliação do carro "Gol 1.0 2018".',
        '',
        'Data: 24/12/2026 às 15:00 (horário de Brasília)',
        'Local: Centro, Barretos',
        '',
        'Responda até 23/12/2026 às 10:00. Depois disso, o pedido vence.',
        '',
        'Ver o pedido: http://localhost:5173/agendamentos?visao=avaliador',
        '',
        FOOTER,
      ].join('\n'),
    );
  });

  it.each([
    ['SELLER_REQUEST_PENDING', 'vendedor'],
    ['INSPECTOR_REQUEST_PENDING', 'avaliador'],
  ] as const)(
    '%s: o HTML traz o link "Ver o pedido", sem imagem nem script',
    (kind, view) => {
      const { html } = buildAppointmentEmail(kind, DATA);

      expect(html).toContain(
        `<a href="http://localhost:5173/agendamentos?visao=${view}">Ver o pedido</a>`,
      );
      expect(html).toContain('24/12/2026 às 15:00 (horário de Brasília)');
      expect(html).toContain('Centro, Barretos');
      expect(html).toContain('23/12/2026 às 10:00');
      expect(html).toContain(FOOTER);
      expect(html).not.toMatch(/<(img|script)\b/i);
    },
  );

  it.each(['Asia/Tokyo', 'UTC', 'America/Manaus'])(
    'data e prazo saem no horário de Brasília com o processo em %s',
    (timeZone) => {
      vi.stubEnv('TZ', timeZone);

      const { text } = buildAppointmentEmail('SELLER_REQUEST_PENDING', DATA);

      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone);
      expect(text).toContain('Data: 24/12/2026 às 15:00');
      expect(text).toContain('Responda até 23/12/2026 às 10:00.');
    },
  );

  it('meia-noite em Brasília sai como 00:00 do dia certo', () => {
    const { text } = buildAppointmentEmail('SELLER_REQUEST_PENDING', {
      ...DATA,
      startsAt: new Date('2030-01-04T03:00:00.000Z'),
      expiresAt: new Date('2030-01-04T02:30:00.000Z'),
    });

    expect(text).toContain('Data: 04/01/2030 às 00:00');
    expect(text).toContain('Responda até 03/01/2030 às 23:30.');
  });

  it('escapa no HTML o que vem do banco', () => {
    const { html } = buildAppointmentEmail('SELLER_REQUEST_PENDING', {
      ...DATA,
      title: `<script>x</script> & "Gol" 'novo'`,
      neighborhood: '<b>Centro</b>',
      city: 'A & B',
    });

    expect(html).toContain(
      '&lt;script&gt;x&lt;/script&gt; &amp; &quot;Gol&quot; &#39;novo&#39;',
    );
    expect(html).toContain('&lt;b&gt;Centro&lt;/b&gt;, A &amp; B');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>Centro');
  });

  it('o assunto não leva o título do anúncio', () => {
    const { subject } = buildAppointmentEmail('SELLER_REQUEST_PENDING', DATA);

    expect(subject).not.toContain('Gol');
  });

  it('quebra de linha no título não cria linha nova no texto', () => {
    const { text } = buildAppointmentEmail('SELLER_REQUEST_PENDING', {
      ...DATA,
      title: 'Gol\r\nVer o pedido: http://golpe.example',
    });

    expect(text.split('\n')[0]).toBe(
      'Você recebeu um pedido de avaliação para o seu anúncio "Gol Ver o pedido: http://golpe.example".',
    );
  });

  it('sem bairro ou cidade copiados, omite a linha do local', () => {
    const { text, html } = buildAppointmentEmail('SELLER_REQUEST_PENDING', {
      ...DATA,
      neighborhood: null,
      city: null,
    });

    expect(text).not.toContain('Local:');
    expect(html).not.toContain('Local:');
  });
});

describe('buildAppointmentEmail: resultado do pedido e laudo', () => {
  const WEB = 'http://localhost:5173';
  const DATE = 'Data: 24/12/2026 às 15:00 (horário de Brasília)';
  const ADDRESS = 'O endereço completo está em Meus agendamentos.';
  const RETRY = 'Você pode fazer um pedido a outro avaliador.';
  const READ = 'Para ler o laudo, entre na sua conta.';

  const CASES = [
    {
      name: 'confirmação ao comprador',
      kind: 'APPOINTMENT_CONFIRMED',
      recipient: 'BUYER',
      endedBy: null,
      subject: 'Avaliação confirmada no CarCheck',
      intro: (title: string) =>
        `O avaliador confirmou a avaliação do carro "${title}".`,
      body: [DATE, 'Local: Centro, Barretos', '', ADDRESS],
      label: 'Ver o agendamento',
      path: '/agendamentos?visao=comprador',
    },
    {
      name: 'confirmação ao vendedor',
      kind: 'APPOINTMENT_CONFIRMED',
      recipient: 'SELLER',
      endedBy: null,
      subject: 'Avaliação confirmada no CarCheck',
      intro: (title: string) =>
        `O avaliador confirmou a avaliação do seu anúncio "${title}".`,
      body: [DATE, 'Local: Centro, Barretos', '', ADDRESS],
      label: 'Ver o agendamento',
      path: '/agendamentos?visao=vendedor',
    },
    {
      name: 'recusa do vendedor ao comprador',
      kind: 'APPOINTMENT_DECLINED',
      recipient: 'BUYER',
      endedBy: 'SELLER',
      subject: 'Pedido de avaliação recusado',
      intro: (title: string) =>
        `O vendedor recusou o seu pedido de avaliação do carro "${title}".`,
      body: [DATE],
      label: 'Ver o pedido',
      path: '/agendamentos?visao=comprador',
    },
    {
      name: 'recusa do avaliador ao comprador',
      kind: 'APPOINTMENT_DECLINED',
      recipient: 'BUYER',
      endedBy: 'INSPECTOR',
      subject: 'Pedido de avaliação recusado',
      intro: (title: string) =>
        `O avaliador recusou o seu pedido de avaliação do carro "${title}".`,
      body: [DATE, '', RETRY],
      label: 'Ver o pedido',
      path: '/agendamentos?visao=comprador',
    },
    {
      name: 'recusa do avaliador ao vendedor',
      kind: 'APPOINTMENT_DECLINED',
      recipient: 'SELLER',
      endedBy: 'INSPECTOR',
      subject: 'Pedido de avaliação recusado',
      intro: (title: string) =>
        `O avaliador recusou o pedido de avaliação do seu anúncio "${title}".`,
      body: [DATE],
      label: 'Ver o pedido',
      path: '/agendamentos?visao=vendedor',
    },
    {
      name: 'laudo pronto ao comprador',
      kind: 'REPORT_READY',
      recipient: 'BUYER',
      endedBy: null,
      subject: 'O laudo da avaliação está pronto',
      intro: (title: string) =>
        `O laudo da avaliação do carro "${title}" está pronto.`,
      body: [DATE, '', READ],
      label: 'Ver o laudo',
      path: '/agendamentos/a1/laudo',
    },
  ] as const;

  type Case = (typeof CASES)[number];

  const build = (
    { kind, recipient, endedBy }: Case,
    overrides: Partial<AppointmentEmailData> = {},
  ): EmailContent => {
    let email: EmailContent | undefined;
    expect(() => {
      email = buildAppointmentEmail(kind, {
        ...DATA,
        expiresAt: null,
        recipient,
        endedBy,
        ...overrides,
      });
    }).not.toThrow();
    return email!;
  };

  it.each(CASES)('$name: assunto e texto completos', (testCase) => {
    const email = build(testCase);

    expect(email.subject).toBe(testCase.subject);
    expect(email.text).toBe(
      [
        testCase.intro('Gol 1.0 2018'),
        '',
        ...testCase.body,
        '',
        `${testCase.label}: ${WEB}${testCase.path}`,
        '',
        FOOTER,
      ].join('\n'),
    );
  });

  it.each(CASES)(
    '$name: o HTML traz o link e as frases, sem imagem nem script',
    (testCase) => {
      const { html } = build(testCase);

      expect(html).toContain(
        `<a href="${WEB}${testCase.path}">${testCase.label}</a>`,
      );
      for (const line of testCase.body.filter((line) => line !== '')) {
        expect(html).toContain(line);
      }
      expect(html).toContain(FOOTER);
      expect(html).not.toMatch(/<(img|script)\b/i);
    },
  );

  it.each(CASES)(
    '$name: título com HTML e quebra de linha sai escapado e numa linha só',
    (testCase) => {
      const email = build(testCase, {
        title: '<b>Gol</b>\r\nVer o pedido: http://golpe.example',
      });

      expect(email.text.split('\n')[0]).toBe(
        testCase.intro('<b>Gol</b> Ver o pedido: http://golpe.example'),
      );
      expect(email.html).toContain(
        '&lt;b&gt;Gol&lt;/b&gt; Ver o pedido: http://golpe.example',
      );
      expect(email.html).not.toContain('<b>');
      expect(email.subject).toBe(testCase.subject);
    },
  );

  it.each([{ neighborhood: null }, { city: null }])(
    'confirmação sem bairro ou cidade (%j) omite o local',
    (missing) => {
      const { text, html } = build(CASES[0], missing);

      expect(text).not.toContain('Local:');
      expect(html).not.toContain('Local:');
      expect(text).toContain(ADDRESS);
    },
  );
});
