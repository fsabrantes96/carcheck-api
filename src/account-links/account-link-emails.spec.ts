import {
  buildEmailVerificationEmail,
  buildPasswordResetEmail,
} from './account-link-emails.js';

describe('e-mail de confirmação', () => {
  const email = () =>
    buildEmailVerificationEmail({
      webBaseUrl: 'https://web.test',
      token: 'codigo-de-teste_123',
    });
  const link = 'https://web.test/confirmar-email#codigo=codigo-de-teste_123';

  it('tem o assunto com o nome do produto', () => {
    expect(email().subject).toBe('Confirme o seu e-mail no CarCheck');
  });

  it('tem o texto completo, sem nome de pessoa e sem o rodapé dos avisos', () => {
    expect(email().text).toBe(
      [
        'Alguém criou uma conta no CarCheck com este e-mail. Se foi você, abra o link, entre na sua conta e confirme.',
        '',
        `Confirmar o meu e-mail: ${link}`,
        '',
        'O link vale por 24 horas e só pode ser usado uma vez.',
        '',
        'Se não foi você, ignore este e-mail.',
      ].join('\n'),
    );
  });

  it('tem o HTML completo, com as mesmas frases', () => {
    expect(email().html).toBe(
      [
        '<!DOCTYPE html>',
        '<html lang="pt-BR">',
        '<body>',
        '<p>Alguém criou uma conta no CarCheck com este e-mail. Se foi você, abra o link, entre na sua conta e confirme.</p>',
        `<p><a href="${link}">Confirmar o meu e-mail</a></p>`,
        '<p>O link vale por 24 horas e só pode ser usado uma vez.</p>',
        '<p>Se não foi você, ignore este e-mail.</p>',
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });
});

describe('e-mail da senha esquecida', () => {
  const email = () =>
    buildPasswordResetEmail({
      webBaseUrl: 'https://web.test',
      token: 'codigo-de-teste_123',
    });
  const link = 'https://web.test/nova-senha#codigo=codigo-de-teste_123';
  const validity =
    'O link vale por 1 hora e só pode ser usado uma vez. Depois da troca, todos os aparelhos saem da sua conta.';
  const ignore =
    'Se não foi você, ignore este e-mail. A sua senha continua a mesma.';

  it('tem o assunto com o nome do produto', () => {
    expect(email().subject).toBe('Troque a sua senha no CarCheck');
  });

  it('tem o texto completo, sem nome de pessoa e sem o rodapé dos avisos', () => {
    expect(email().text).toBe(
      [
        'Recebemos um pedido para trocar a senha da sua conta no CarCheck.',
        '',
        `Trocar a minha senha: ${link}`,
        '',
        validity,
        '',
        ignore,
      ].join('\n'),
    );
  });

  it('tem o HTML completo, com as mesmas frases', () => {
    expect(email().html).toBe(
      [
        '<!DOCTYPE html>',
        '<html lang="pt-BR">',
        '<body>',
        '<p>Recebemos um pedido para trocar a senha da sua conta no CarCheck.</p>',
        `<p><a href="${link}">Trocar a minha senha</a></p>`,
        `<p>${validity}</p>`,
        `<p>${ignore}</p>`,
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });
});
