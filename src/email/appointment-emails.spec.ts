import { buildAppointmentEmail } from './appointment-emails.js';
import type {
  AppointmentEmailData,
  EmailContent,
} from './appointment-emails.js';

const DATA: AppointmentEmailData = {
  appointmentId: 'a1',
  recipient: 'SELLER',
  endedBy: null,
  sellerAcceptedAt: null,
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

describe('buildAppointmentEmail: aprovação, cancelamento e vencimento', () => {
  const WEB = 'http://localhost:5173';
  const DATE = 'Data: 24/12/2026 às 15:00 (horário de Brasília)';
  const PLACE = 'Local: Centro, Barretos';
  const DEADLINE = 'O avaliador tem até 23/12/2026 às 10:00 para responder.';
  const OFF = 'Esta avaliação não vai mais acontecer.';
  const APPROVED_AT = new Date('2026-12-22T13:00:00.000Z');

  const approved = {
    name: 'aprovação ao comprador',
    kind: 'REQUEST_APPROVED',
    recipient: 'BUYER',
    endedBy: null,
    sellerAcceptedAt: APPROVED_AT,
    subject: 'O vendedor aprovou o seu pedido de avaliação',
    intro: (title: string) =>
      `O vendedor aprovou o seu pedido de avaliação do carro "${title}". Agora falta só a confirmação do avaliador.`,
    body: [DATE, PLACE, '', DEADLINE],
    label: 'Ver o pedido',
    view: 'comprador',
  } as const;

  const cancelled = (
    who: string,
    endedBy: 'BUYER' | 'SELLER' | 'INSPECTOR',
    recipient: 'BUYER' | 'SELLER' | 'INSPECTOR',
    view: 'comprador' | 'vendedor' | 'avaliador',
  ) => ({
    name: `cancelamento por ${endedBy} a ${recipient}`,
    kind: 'APPOINTMENT_CANCELLED' as const,
    recipient,
    endedBy,
    sellerAcceptedAt: APPROVED_AT,
    subject: 'Avaliação cancelada',
    intro: (title: string) =>
      recipient === 'SELLER'
        ? `${who} cancelou a avaliação do seu anúncio "${title}".`
        : `${who} cancelou a avaliação do carro "${title}".`,
    body: [DATE, '', OFF],
    label: 'Ver o agendamento',
    view,
  });

  const expired = (
    name: string,
    recipient: 'BUYER' | 'SELLER',
    sellerAcceptedAt: Date | null,
    intro: (title: string) => string,
    note: string[],
  ) => ({
    name,
    kind: 'APPOINTMENT_EXPIRED' as const,
    recipient,
    endedBy: 'SYSTEM' as const,
    sellerAcceptedAt,
    subject: 'Pedido de avaliação sem resposta',
    intro,
    body: [DATE, ...note],
    label: 'Ver o pedido',
    view: recipient === 'BUYER' ? 'comprador' : 'vendedor',
  });

  const CASES = [
    approved,
    cancelled('O comprador', 'BUYER', 'SELLER', 'vendedor'),
    cancelled('O comprador', 'BUYER', 'INSPECTOR', 'avaliador'),
    cancelled('O vendedor', 'SELLER', 'BUYER', 'comprador'),
    cancelled('O vendedor', 'SELLER', 'INSPECTOR', 'avaliador'),
    cancelled('O avaliador', 'INSPECTOR', 'BUYER', 'comprador'),
    cancelled('O avaliador', 'INSPECTOR', 'SELLER', 'vendedor'),
    expired(
      'vencimento sem a resposta do vendedor, ao comprador',
      'BUYER',
      null,
      (title) =>
        `O vendedor não respondeu a tempo, e o seu pedido de avaliação do carro "${title}" venceu.`,
      ['', 'Se quiser, faça um novo pedido.'],
    ),
    expired(
      'vencimento sem a resposta do avaliador, ao comprador',
      'BUYER',
      APPROVED_AT,
      (title) =>
        `O avaliador não respondeu a tempo, e o seu pedido de avaliação do carro "${title}" venceu.`,
      ['', 'Você pode fazer um pedido a outro avaliador.'],
    ),
    expired(
      'vencimento ao vendedor',
      'SELLER',
      APPROVED_AT,
      (title) =>
        `O avaliador não respondeu a tempo, e o pedido de avaliação do seu anúncio "${title}" venceu.`,
      [],
    ),
  ];

  type Case = (typeof CASES)[number];

  const build = (
    { kind, recipient, endedBy, sellerAcceptedAt }: Case,
    overrides: Partial<AppointmentEmailData> = {},
  ): EmailContent => {
    let email: EmailContent | undefined;
    expect(() => {
      email = buildAppointmentEmail(kind, {
        ...DATA,
        recipient,
        endedBy,
        sellerAcceptedAt,
        ...overrides,
      });
    }).not.toThrow();
    return email!;
  };

  const link = ({ view }: Case) => `${WEB}/agendamentos?visao=${view}`;

  it.each(CASES)('$name: assunto e texto completos', (testCase) => {
    const email = build(testCase);

    expect(email.subject).toBe(testCase.subject);
    expect(email.text).toBe(
      [
        testCase.intro('Gol 1.0 2018'),
        '',
        ...testCase.body,
        '',
        `${testCase.label}: ${link(testCase)}`,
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
        `<a href="${link(testCase)}">${testCase.label}</a>`,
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
    'aprovação sem bairro ou cidade (%j) omite o local',
    (missing) => {
      const { text, html } = build(approved, missing);

      expect(text).not.toContain('Local:');
      expect(html).not.toContain('Local:');
      expect(text).toContain(DEADLINE);
    },
  );
});

describe('buildAppointmentEmail: lembrete', () => {
  const WEB = 'http://localhost:5173';
  const DATE = 'Data: 24/12/2026 às 15:00 (horário de Brasília)';
  const PLACE = 'Local: Centro, Barretos';
  const CANCEL_THERE =
    'O endereço completo está em Meus agendamentos. Se não puder ir, cancele por lá para avisar os outros participantes.';
  const CANCEL_INSPECTOR =
    'Se não puder atender, cancele em Meus agendamentos para avisar os outros participantes.';

  const CASES = [
    {
      name: 'lembrete ao comprador',
      recipient: 'BUYER',
      intro: (title: string) =>
        `A avaliação do carro "${title}" está chegando.`,
      note: CANCEL_THERE,
      path: '/agendamentos?visao=comprador',
    },
    {
      name: 'lembrete ao vendedor',
      recipient: 'SELLER',
      intro: (title: string) =>
        `A avaliação do seu anúncio "${title}" está chegando.`,
      note: CANCEL_THERE,
      path: '/agendamentos?visao=vendedor',
    },
    {
      name: 'lembrete ao avaliador',
      recipient: 'INSPECTOR',
      intro: (title: string) =>
        `A avaliação do carro "${title}" está chegando.`,
      note: CANCEL_INSPECTOR,
      path: '/agendamentos?visao=avaliador',
    },
  ] as const;

  type Case = (typeof CASES)[number];

  const build = (
    { recipient }: Case,
    overrides: Partial<AppointmentEmailData> = {},
  ) =>
    buildAppointmentEmail('APPOINTMENT_REMINDER', {
      ...DATA,
      expiresAt: null,
      sellerAcceptedAt: new Date('2026-12-22T13:00:00.000Z'),
      recipient,
      ...overrides,
    });

  it.each(CASES)('$name: assunto e texto completos', (testCase) => {
    const email = build(testCase);

    expect(email.subject).toBe('Lembrete da sua avaliação');
    expect(email.text).toBe(
      [
        testCase.intro('Gol 1.0 2018'),
        '',
        DATE,
        PLACE,
        '',
        testCase.note,
        '',
        `Ver o agendamento: ${WEB}${testCase.path}`,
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
        `<a href="${WEB}${testCase.path}">Ver o agendamento</a>`,
      );
      for (const line of [DATE, PLACE, testCase.note, FOOTER]) {
        expect(html).toContain(line);
      }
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
      expect(email.subject).toBe('Lembrete da sua avaliação');
    },
  );

  it.each([{ neighborhood: null }, { city: null }])(
    'sem bairro ou cidade (%j) omite o local',
    (missing) => {
      const { text, html } = build(CASES[0], missing);

      expect(text).not.toContain('Local:');
      expect(html).not.toContain('Local:');
      expect(text).toContain(CANCEL_THERE);
    },
  );

  it.each(CASES)('$name: o corpo não diz "amanhã"', (testCase) => {
    const { text, html } = build(testCase);

    expect(text).toContain('está chegando.');
    expect(`${text}\n${html}`).not.toMatch(/amanhã/i);
  });
});
