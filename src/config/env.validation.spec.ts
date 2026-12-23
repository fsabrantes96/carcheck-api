import { isDocsEnabled, isJobsEnabled, validateEnv } from './env.validation.js';

const valid = { PLATFORM_FEE_BPS: '1000', DATABASE_URL: 'postgresql://x' };

function messageOf(config: Record<string, unknown>): string {
  try {
    validateEnv(config);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('validateEnv deveria ter lançado');
}

describe('validateEnv: fotos', () => {
  it('aplica os padrões de PHOTOS_DIR e PHOTOS_BASE_URL', () => {
    expect(validateEnv(valid)).toMatchObject({
      PHOTOS_DIR: './uploads',
      PHOTOS_BASE_URL: 'http://localhost:3000/photos',
    });
  });

  it('usa os valores informados e tira a barra do fim da URL', () => {
    expect(
      validateEnv({
        ...valid,
        PHOTOS_DIR: '/dados/fotos',
        PHOTOS_BASE_URL: 'https://api.exemplo.com/photos/',
      }),
    ).toMatchObject({
      PHOTOS_DIR: '/dados/fotos',
      PHOTOS_BASE_URL: 'https://api.exemplo.com/photos',
    });
  });

  it.each([
    'fotos',
    '/photos',
    'ftp://exemplo.com/photos',
    'http:fotos',
    'https:/fotos',
    'https://exemplo.com/photos?v=1',
    'https://exemplo.com/photos#a',
  ])('recusa PHOTOS_BASE_URL "%s"', (url) => {
    expect(() => validateEnv({ ...valid, PHOTOS_BASE_URL: url })).toThrow(
      'PHOTOS_BASE_URL',
    );
  });
});

describe('validateEnv', () => {
  it('converte PLATFORM_FEE_BPS para número e aplica os padrões das outras variáveis', () => {
    const result = validateEnv(valid);

    expect(result).toMatchObject({
      PLATFORM_FEE_BPS: 1000,
      MIN_INSPECTION_PRICE_CENTS: 5000,
      APPOINTMENT_DURATION_MINUTES: 60,
      APPOINTMENT_MIN_NOTICE_HOURS: 48,
    });
  });

  it('mantém as outras variáveis recebidas (ex.: DATABASE_URL)', () => {
    expect(validateEnv(valid).DATABASE_URL).toBe('postgresql://x');
  });

  it('usa os valores informados no lugar dos padrões', () => {
    const result = validateEnv({
      ...valid,
      MIN_INSPECTION_PRICE_CENTS: '7500',
      APPOINTMENT_DURATION_MINUTES: '90',
      APPOINTMENT_MIN_NOTICE_HOURS: '0',
    });

    expect(result).toMatchObject({
      MIN_INSPECTION_PRICE_CENTS: 7500,
      APPOINTMENT_DURATION_MINUTES: 90,
      APPOINTMENT_MIN_NOTICE_HOURS: 0,
    });
  });

  it('aceita os limites de PLATFORM_FEE_BPS (0 e 10000)', () => {
    expect(validateEnv({ PLATFORM_FEE_BPS: '0' }).PLATFORM_FEE_BPS).toBe(0);
    expect(validateEnv({ PLATFORM_FEE_BPS: '10000' }).PLATFORM_FEE_BPS).toBe(
      10000,
    );
  });

  it('aceita espaços em volta do número', () => {
    expect(validateEnv({ PLATFORM_FEE_BPS: ' 250 ' }).PLATFORM_FEE_BPS).toBe(
      250,
    );
  });

  it('lança dizendo que PLATFORM_FEE_BPS é obrigatória quando ausente', () => {
    expect(messageOf({})).toContain(
      'PLATFORM_FEE_BPS é obrigatória: comissão da plataforma em pontos-base, inteiro entre 0 e 10000 (1000 = 10%).',
    );
  });

  it('trata PLATFORM_FEE_BPS vazia como ausente', () => {
    expect(messageOf({ PLATFORM_FEE_BPS: '  ' })).toContain(
      'PLATFORM_FEE_BPS é obrigatória',
    );
  });

  it.each(['10001', '-1', '10.5', 'abc', '1e3'])(
    'rejeita PLATFORM_FEE_BPS = %s mostrando o valor recebido',
    (raw) => {
      expect(messageOf({ PLATFORM_FEE_BPS: raw })).toContain(
        `PLATFORM_FEE_BPS inválida (recebido: "${raw}")`,
      );
    },
  );

  it.each([
    ['MIN_INSPECTION_PRICE_CENTS', '0'],
    ['APPOINTMENT_DURATION_MINUTES', '0'],
    ['APPOINTMENT_DURATION_MINUTES', '1441'],
    ['APPOINTMENT_MIN_NOTICE_HOURS', '-1'],
    ['APPOINTMENT_MIN_NOTICE_HOURS', '1440'],
  ])('rejeita %s = %s', (name, raw) => {
    expect(messageOf({ ...valid, [name]: raw })).toContain(
      `${name} inválida (recebido: "${raw}")`,
    );
  });

  it('aceita MIN_INSPECTION_PRICE_CENTS igual ao teto do preço da avaliação (500000)', () => {
    expect(
      validateEnv({ ...valid, MIN_INSPECTION_PRICE_CENTS: '500000' })
        .MIN_INSPECTION_PRICE_CENTS,
    ).toBe(500000);
  });

  it('rejeita MIN_INSPECTION_PRICE_CENTS acima do teto do preço da avaliação: nenhum avaliador seria agendável', () => {
    expect(
      messageOf({ ...valid, MIN_INSPECTION_PRICE_CENTS: '500001' }),
    ).toContain(
      'MIN_INSPECTION_PRICE_CENTS inválida (recebido: "500001"): preço mínimo da avaliação em centavos, inteiro entre 1 e 500000',
    );
  });

  it('lista todos os problemas de uma vez e aponta o .env.example', () => {
    const message = messageOf({ APPOINTMENT_DURATION_MINUTES: 'x' });

    expect(message).toContain(
      'Configuração inválida. Corrija as variáveis de ambiente (veja o .env.example):',
    );
    expect(message).toContain('PLATFORM_FEE_BPS é obrigatória');
    expect(message).toContain('APPOINTMENT_DURATION_MINUTES inválida');
  });
});

describe('JOBS_ENABLED', () => {
  it('ausente vale true', () => {
    expect(validateEnv(valid).JOBS_ENABLED).toBe(true);
  });

  it('vazia é tratada como ausente (true)', () => {
    expect(validateEnv({ ...valid, JOBS_ENABLED: '  ' }).JOBS_ENABLED).toBe(
      true,
    );
  });

  it.each([
    ['true', true],
    ['false', false],
    ['TRUE', true],
    [' False ', false],
  ])('aceita %j como %s', (raw, expected) => {
    expect(validateEnv({ ...valid, JOBS_ENABLED: raw }).JOBS_ENABLED).toBe(
      expected,
    );
  });

  it('aceita boolean já convertido', () => {
    expect(validateEnv({ ...valid, JOBS_ENABLED: false }).JOBS_ENABLED).toBe(
      false,
    );
  });

  it.each(['sim', 'yes', '1', '0', 'off'])(
    'rejeita JOBS_ENABLED = %s mostrando o valor recebido',
    (raw) => {
      expect(messageOf({ ...valid, JOBS_ENABLED: raw })).toContain(
        `JOBS_ENABLED inválida (recebido: "${raw}"): liga os jobs agendados, true ou false (padrão true).`,
      );
    },
  );
});

describe('isJobsEnabled (condição do módulo de jobs, lida do process.env)', () => {
  it('ausente vale true, como no validateEnv', () => {
    expect(isJobsEnabled({})).toBe(true);
  });

  it.each([
    ['true', true],
    ['false', false],
    [' FALSE ', false],
    ['', true],
  ])('%j vale %s, como no validateEnv', (raw, expected) => {
    expect(isJobsEnabled({ JOBS_ENABLED: raw })).toBe(expected);
    expect(validateEnv({ ...valid, JOBS_ENABLED: raw }).JOBS_ENABLED).toBe(
      expected,
    );
  });

  it('valor inválido não liga os jobs (o boot já falhou no validateEnv)', () => {
    expect(isJobsEnabled({ JOBS_ENABLED: 'sim' })).toBe(false);
  });
});

describe('DOCS_ENABLED', () => {
  const HINT =
    'liga o Swagger UI (/docs) e o JSON do OpenAPI (/docs-json), true ou false (padrão true; desligue em produção).';

  it('ausente vale true', () => {
    expect(validateEnv(valid).DOCS_ENABLED).toBe(true);
  });

  it('vazia é tratada como ausente (true)', () => {
    expect(validateEnv({ ...valid, DOCS_ENABLED: '  ' }).DOCS_ENABLED).toBe(
      true,
    );
  });

  it.each([
    ['true', true],
    ['false', false],
    ['TRUE', true],
    [' False ', false],
  ])('aceita %j como %s', (raw, expected) => {
    expect(validateEnv({ ...valid, DOCS_ENABLED: raw }).DOCS_ENABLED).toBe(
      expected,
    );
  });

  it('aceita boolean já convertido', () => {
    expect(validateEnv({ ...valid, DOCS_ENABLED: false }).DOCS_ENABLED).toBe(
      false,
    );
  });

  it.each(['sim', 'yes', '1', '0', 'off'])(
    'rejeita DOCS_ENABLED = %s mostrando o valor recebido',
    (raw) => {
      expect(messageOf({ ...valid, DOCS_ENABLED: raw })).toContain(
        `DOCS_ENABLED inválida (recebido: "${raw}"): ${HINT}`,
      );
    },
  );

  it('lista o problema junto com os das outras variáveis', () => {
    const message = messageOf({
      ...valid,
      DOCS_ENABLED: 'sim',
      JOBS_ENABLED: 'nao',
    });

    expect(message).toContain('DOCS_ENABLED inválida');
    expect(message).toContain('JOBS_ENABLED inválida');
  });
});

describe('COOKIE_SECURE', () => {
  const HINT =
    'cookie de sessão só por https, true ou false (padrão true; false só em desenvolvimento em http).';

  it('ausente vale true: esquecer a variável em produção é seguro', () => {
    expect(validateEnv(valid).COOKIE_SECURE).toBe(true);
  });

  it('vazia é tratada como ausente (true)', () => {
    expect(validateEnv({ ...valid, COOKIE_SECURE: '  ' }).COOKIE_SECURE).toBe(
      true,
    );
  });

  it.each([
    ['true', true],
    ['false', false],
    ['TRUE', true],
    [' False ', false],
  ])('aceita %j como %s', (raw, expected) => {
    expect(validateEnv({ ...valid, COOKIE_SECURE: raw }).COOKIE_SECURE).toBe(
      expected,
    );
  });

  it.each(['sim', 'yes', '1', '0', 'off'])(
    'rejeita COOKIE_SECURE = %s mostrando o valor recebido',
    (raw) => {
      expect(messageOf({ ...valid, COOKIE_SECURE: raw })).toContain(
        `COOKIE_SECURE inválida (recebido: "${raw}"): ${HINT}`,
      );
    },
  );
});

describe('validateEnv: e-mail', () => {
  const enabled = {
    ...valid,
    EMAIL_ENABLED: 'true',
    SMTP_URL: 'smtp://127.0.0.1:1025',
    EMAIL_FROM: 'CarCheck <nao-responda@carcheck.local>',
    WEB_BASE_URL: 'http://localhost:5173',
  };

  it('EMAIL_ENABLED ausente vale false, sem exigir as outras variáveis', () => {
    expect(validateEnv(valid).EMAIL_ENABLED).toBe(false);
  });

  it.each([
    ['true', true],
    ['false', false],
    [' TRUE ', true],
    ['', false],
  ])('EMAIL_ENABLED %j vale %s', (raw, expected) => {
    expect(validateEnv({ ...enabled, EMAIL_ENABLED: raw }).EMAIL_ENABLED).toBe(
      expected,
    );
  });

  it('rejeita EMAIL_ENABLED inválida mostrando o valor recebido', () => {
    expect(messageOf({ ...enabled, EMAIL_ENABLED: 'sim' })).toContain(
      'EMAIL_ENABLED inválida (recebido: "sim")',
    );
  });

  it('com o envio desligado, as outras variáveis não são validadas', () => {
    expect(() =>
      validateEnv({
        ...valid,
        EMAIL_ENABLED: 'false',
        SMTP_URL: 'nada',
        EMAIL_FROM: 'nada',
        WEB_BASE_URL: 'nada',
      }),
    ).not.toThrow();
  });

  it('com o envio ligado, aceita a configuração completa', () => {
    expect(validateEnv(enabled)).toMatchObject({
      EMAIL_ENABLED: true,
      SMTP_URL: 'smtp://127.0.0.1:1025',
      EMAIL_FROM: 'CarCheck <nao-responda@carcheck.local>',
      WEB_BASE_URL: 'http://localhost:5173',
    });
  });

  it.each(['SMTP_URL', 'EMAIL_FROM', 'WEB_BASE_URL'])(
    'com o envio ligado, %s ausente ou em branco impede o boot',
    (name) => {
      expect(messageOf({ ...enabled, [name]: undefined })).toContain(
        `${name} é obrigatória`,
      );
      expect(messageOf({ ...enabled, [name]: '  ' })).toContain(
        `${name} é obrigatória`,
      );
    },
  );

  it.each([
    'smtps://usuario:segredo@smtp.exemplo.com:465',
    'smtp://usuario:se%40gredo@smtp.exemplo.com',
  ])('aceita SMTP_URL %s', (url) => {
    expect(validateEnv({ ...enabled, SMTP_URL: url }).SMTP_URL).toBe(url);
  });

  it.each([
    'http://usuario:segredo@smtp.exemplo.com',
    'smtp:segredo',
    'smtp://',
    'segredo',
    'usuario:segredo@smtp.exemplo.com',
    'smtp://usuario:segredo@host com espaco',
  ])('recusa SMTP_URL %j sem mostrar o valor', (url) => {
    const message = messageOf({ ...enabled, SMTP_URL: url });

    expect(message).toContain('SMTP_URL inválida');
    expect(message).not.toContain('segredo');
  });

  it.each(['smtp://user:segredo@a%20b', 'smtp://user:segredo@1.2.3.999'])(
    'recusa SMTP_URL %j, que o nodemailer não lê, sem o valor',
    (url) => {
      const message = messageOf({ ...enabled, SMTP_URL: url });

      expect(message).toContain('SMTP_URL inválida');
      expect(message).not.toContain('segredo');
    },
  );

  it.each(['true', 'false'])('aceita SMTP_URL com requireTLS=%s', (value) => {
    const url = `smtp://usuario:segredo@smtp.exemplo.com?requireTLS=${value}`;

    expect(validateEnv({ ...enabled, SMTP_URL: url }).SMTP_URL).toBe(url);
  });

  it.each([
    '?logger=true',
    '?debug=true',
    '?connectionTimeout=600000',
    '?tls.rejectUnauthorized=false',
    '?requireTLS=1',
    '?requireTLS=true&logger=true',
    '?requireTLS=false&requireTLS=true',
    '#fragmento',
    '?requireTLS=true#fragmento',
  ])('recusa SMTP_URL terminada em %j, sem o valor', (suffix) => {
    const message = messageOf({
      ...enabled,
      SMTP_URL: `smtp://usuario:segredo@smtp.exemplo.com${suffix}`,
    });

    expect(message).toContain('SMTP_URL inválida');
    expect(message).not.toContain('segredo');
  });

  it.each(['EMAIL_FROM', 'WEB_BASE_URL'])(
    'uma URL com senha posta em %s não aparece na mensagem de erro',
    (name) => {
      const message = messageOf({
        ...enabled,
        [name]: 'smtp://usuario:segredo@smtp.exemplo.com',
      });

      expect(message).toContain(`${name} inválida`);
      expect(message).not.toContain('segredo');
    },
  );

  it.each([
    'http://usuario:segredo@app.exemplo.com',
    'https://segredo@app.exemplo.com',
    'https://:segredo@app.exemplo.com',
  ])('recusa WEB_BASE_URL com usuário ou senha (%j), sem o valor', (url) => {
    const message = messageOf({ ...enabled, WEB_BASE_URL: url });

    expect(message).toContain('WEB_BASE_URL inválida');
    expect(message).not.toContain('segredo');
  });

  it('a senha do SMTP_URL não aparece quando outra variável está errada', () => {
    const message = messageOf({
      ...enabled,
      SMTP_URL: 'smtp://usuario:segredo@smtp.exemplo.com',
      EMAIL_FROM: 'nada',
    });

    expect(message).toContain('EMAIL_FROM inválida (recebido: "nada")');
    expect(message).not.toContain('segredo');
  });

  it.each([
    'nao-responda@carcheck.local',
    'CarCheck <nao-responda@carcheck.local>',
  ])('aceita EMAIL_FROM %j', (from) => {
    expect(validateEnv({ ...enabled, EMAIL_FROM: from }).EMAIL_FROM).toBe(from);
  });

  it.each([
    'CarCheck',
    'a@x.com, b@x.com',
    'A <a@x.com> <b@x.com>',
    'CarCheck <a@x.com>\r\nBcc: b@x.com',
    'CarCheck <>',
  ])('recusa EMAIL_FROM %j', (from) => {
    expect(messageOf({ ...enabled, EMAIL_FROM: from })).toContain(
      'EMAIL_FROM inválida',
    );
  });

  it.each([
    ['http://localhost:5173/', 'http://localhost:5173'],
    ['https://exemplo.com/app//', 'https://exemplo.com/app'],
  ])('WEB_BASE_URL %s perde a barra do fim', (raw, expected) => {
    expect(validateEnv({ ...enabled, WEB_BASE_URL: raw }).WEB_BASE_URL).toBe(
      expected,
    );
  });

  it.each([
    'localhost:5173',
    '/agendamentos',
    'ftp://exemplo.com',
    'http:exemplo',
    'https://exemplo.com?v=1',
    'https://exemplo.com#a',
  ])('recusa WEB_BASE_URL %j', (url) => {
    expect(messageOf({ ...enabled, WEB_BASE_URL: url })).toContain(
      'WEB_BASE_URL inválida',
    );
  });
});

describe('isDocsEnabled (lida do process.env no configureApp)', () => {
  it('ausente vale true, como no validateEnv', () => {
    expect(isDocsEnabled({})).toBe(true);
  });

  it.each([
    ['true', true],
    ['false', false],
    [' FALSE ', false],
    ['', true],
  ])('%j vale %s, como no validateEnv', (raw, expected) => {
    expect(isDocsEnabled({ DOCS_ENABLED: raw })).toBe(expected);
    expect(validateEnv({ ...valid, DOCS_ENABLED: raw }).DOCS_ENABLED).toBe(
      expected,
    );
  });

  it('valor inválido não liga a documentação (o boot já falhou no validateEnv)', () => {
    expect(isDocsEnabled({ DOCS_ENABLED: 'sim' })).toBe(false);
  });
});
