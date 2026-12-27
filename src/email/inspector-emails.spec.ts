import {
  buildInspectorProfilePendingEmail,
  buildInspectorProfileVerifiedEmail,
} from './inspector-emails.js';

const DATA = { webBaseUrl: 'http://localhost:5173' };
const FOOTER = 'Você recebeu este e-mail porque tem uma conta no CarCheck.';

const EMAILS = [
  {
    name: 'o aviso de perfil novo',
    build: buildInspectorProfilePendingEmail,
    subject: 'Novo perfil de avaliador para conferir',
    body: 'Um perfil de avaliador novo está esperando a sua conferência no CarCheck.',
    label: 'Ver os perfis',
    link: 'http://localhost:5173/admin/avaliadores',
  },
  {
    name: 'o aviso de perfil verificado',
    build: buildInspectorProfileVerifiedEmail,
    subject: 'Seu perfil de avaliador foi verificado',
    body: 'Seu perfil de avaliador no CarCheck foi verificado. A partir de agora, você pode aparecer na busca e receber pedidos de avaliação.',
    label: 'Ver o meu perfil',
    link: 'http://localhost:5173/perfil-avaliador',
  },
];

describe.each(EMAILS)('$name', ({ build, subject, body, label, link }) => {
  it('monta o assunto e o texto completos', () => {
    const email = build(DATA);

    expect(email.subject).toBe(subject);
    expect(email.text).toBe(
      [body, '', `${label}: ${link}`, '', FOOTER].join('\n'),
    );
  });

  it('monta o HTML simples, com o link', () => {
    expect(build(DATA).html).toBe(
      [
        '<!DOCTYPE html>',
        '<html lang="pt-BR">',
        '<body>',
        `<p>${body}</p>`,
        `<p><a href="${link}">${label}</a></p>`,
        `<p>${FOOTER}</p>`,
        '</body>',
        '</html>',
      ].join('\n'),
    );
  });
});
