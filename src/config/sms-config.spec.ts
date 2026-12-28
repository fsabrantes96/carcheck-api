import { parseSmsConfig } from './sms-config.js';

const DEVELOPMENT = { emailEnabled: true, cookieSecure: false };
const PRODUCTION = { emailEnabled: true, cookieSecure: true };

describe('parseSmsConfig', () => {
  it.each([undefined, '', '  ', 'none', ' NONE '])(
    'não envia SMS quando SMS_PROVIDER é %j',
    (value) => {
      expect(parseSmsConfig(value, PRODUCTION)).toEqual({ provider: 'none' });
    },
  );

  it.each(['simulated', ' Simulated '])(
    'aceita %j com o e-mail ligado e o cookie sem Secure',
    (value) => {
      expect(parseSmsConfig(value, DEVELOPMENT)).toEqual({
        provider: 'simulated',
      });
    },
  );

  it.each(['twilio', 'true', 'simulado'])('recusa o valor %j', (value) => {
    expect(() => parseSmsConfig(value, DEVELOPMENT)).toThrow(
      'SMS_PROVIDER deve ser none ou simulated',
    );
  });

  it('recusa simulated com o e-mail desligado', () => {
    expect(() =>
      parseSmsConfig('simulated', {
        emailEnabled: false,
        cookieSecure: false,
      }),
    ).toThrow(
      'SMS_PROVIDER=simulated exige EMAIL_ENABLED=true: o SMS simulado sai por e-mail',
    );
  });

  it('recusa simulated com o cookie Secure, que é o de produção', () => {
    expect(() => parseSmsConfig('simulated', PRODUCTION)).toThrow(
      'SMS_PROVIDER=simulated exige COOKIE_SECURE=false: o SMS simulado é só para desenvolvimento',
    );
  });
});
