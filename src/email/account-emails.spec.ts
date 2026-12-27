import { buildPasswordChangedEmail } from './account-emails.js';

const DATA = {
  changedAt: new Date('2026-12-24T18:00:00.000Z'),
  webBaseUrl: 'http://localhost:5173',
};

const INTRO =
  'A senha da sua conta no CarCheck foi trocada em 24/12/2026 às 15:00 (horário de Brasília). Todos os aparelhos saíram da conta.';
const WAS_YOU = 'Se foi você, não precisa fazer nada.';
const WAS_NOT_YOU =
  'Se não foi você, troque primeiro a senha do seu e-mail, porque a troca foi feita por um link enviado para ele. Depois, crie uma senha nova no CarCheck.';
const LINK = 'http://localhost:5173/esqueci-minha-senha';
const FOOTER = 'Você recebeu este e-mail porque tem uma conta no CarCheck.';

describe('buildPasswordChangedEmail', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('monta o assunto e o texto completos', () => {
    const email = buildPasswordChangedEmail(DATA);

    expect(email.subject).toBe('A senha da sua conta foi trocada');
    expect(email.text).toBe(
      [
        INTRO,
        '',
        WAS_YOU,
        '',
        WAS_NOT_YOU,
        '',
        `Criar uma senha nova: ${LINK}`,
        '',
        FOOTER,
      ].join('\n'),
    );
  });

  it('monta o HTML simples, com o link', () => {
    const { html } = buildPasswordChangedEmail(DATA);

    expect(html).toBe(
      [
        '<!DOCTYPE html>',
        '<html lang="pt-BR">',
        '<body>',
        `<p>${INTRO}</p>`,
        `<p>${WAS_YOU}</p>`,
        `<p>${WAS_NOT_YOU}</p>`,
        `<p><a href="${LINK}">Criar uma senha nova</a></p>`,
        `<p>${FOOTER}</p>`,
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });

  it.each(['Asia/Tokyo', 'UTC', 'America/Manaus'])(
    'a data sai no horário de Brasília com o processo em %s',
    (timeZone) => {
      vi.stubEnv('TZ', timeZone);
      // Garante que o processo mudou de fuso; senão o teste não diz nada.
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(timeZone);

      expect(buildPasswordChangedEmail(DATA).text).toContain(
        '24/12/2026 às 15:00 (horário de Brasília)',
      );
    },
  );
});
