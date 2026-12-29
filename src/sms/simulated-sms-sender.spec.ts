import { FakeEmailSender } from '../../test/support/fake-email-sender.js';
import { SimulatedSmsSender } from './simulated-sms-sender.js';

const SMS = {
  id: '6b1f9d55-3a5a-4f39-9d57-7b3f7d6a2c11',
  to: '5515999991234',
  text: 'CarCheck: 123456 é o seu código.',
};

describe('SimulatedSmsSender', () => {
  it('manda o SMS como um e-mail para o endereço do número', async () => {
    const email = new FakeEmailSender();

    await new SimulatedSmsSender(email).send(SMS);

    expect(email.sent).toEqual([
      {
        id: SMS.id,
        to: '5515999991234@sms.invalid',
        subject: 'SMS simulado',
        text: SMS.text,
        html: '<p>CarCheck: 123456 é o seu código.</p>',
      },
    ]);
  });

  it('escapa o texto no HTML', async () => {
    const email = new FakeEmailSender();

    await new SimulatedSmsSender(email).send({ ...SMS, text: '<b> & "a"' });

    expect(email.sent[0]?.html).toBe('<p>&lt;b&gt; &amp; &quot;a&quot;</p>');
  });

  it('rejeita quando o e-mail não sai', async () => {
    const email = new FakeEmailSender();
    email.onSend = () => Promise.reject(new Error('sem servidor'));

    await expect(new SimulatedSmsSender(email).send(SMS)).rejects.toThrow(
      'sem servidor',
    );
  });
});
