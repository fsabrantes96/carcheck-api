import { endedNoticeRecipients } from './appointment-ended-recipients.js';

const WHEN = new Date('2030-01-01T12:00:00.000Z');
const SIM = WHEN;
const NAO = null;

describe('endedNoticeRecipients', () => {
  // [quem encerrou, sellerAcceptedAt, acceptedAt, quem é avisado]
  it.each([
    ['BUYER', NAO, NAO, []],
    ['BUYER', SIM, NAO, ['SELLER']],
    ['BUYER', NAO, SIM, ['INSPECTOR']],
    ['BUYER', SIM, SIM, ['SELLER', 'INSPECTOR']],
    ['SELLER', NAO, NAO, ['BUYER']],
    ['SELLER', SIM, NAO, ['BUYER']],
    ['SELLER', NAO, SIM, ['BUYER', 'INSPECTOR']],
    ['SELLER', SIM, SIM, ['BUYER', 'INSPECTOR']],
    ['INSPECTOR', NAO, NAO, ['BUYER']],
    ['INSPECTOR', SIM, NAO, ['BUYER', 'SELLER']],
    ['INSPECTOR', NAO, SIM, ['BUYER']],
    ['INSPECTOR', SIM, SIM, ['BUYER', 'SELLER']],
    // Vencimento (SYSTEM): com acceptedAt, ninguém; o avaliador, nunca.
    ['SYSTEM', NAO, NAO, ['BUYER']],
    ['SYSTEM', SIM, NAO, ['BUYER', 'SELLER']],
    ['SYSTEM', NAO, SIM, []],
    ['SYSTEM', SIM, SIM, []],
  ] as const)(
    'encerrado por %s, sellerAcceptedAt %s, acceptedAt %s: avisa %j',
    (endedBy, sellerAcceptedAt, acceptedAt, expected) => {
      expect(
        endedNoticeRecipients({ endedBy, sellerAcceptedAt, acceptedAt }),
      ).toEqual(expected);
    },
  );
});
