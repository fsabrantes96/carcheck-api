export type SmsProvider = 'none' | 'simulated';

export interface SmsConfig {
  provider: SmsProvider;
}

/** Esqueleto. */
export function parseSmsConfig(
  _value: unknown,
  _environment: { emailEnabled: boolean; cookieSecure: boolean },
): SmsConfig {
  return { provider: 'none' };
}
