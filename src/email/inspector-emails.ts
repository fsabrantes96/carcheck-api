import type { EmailContent } from './email-content.js';

export interface InspectorEmailData {
  /** Sem barra no fim. */
  webBaseUrl: string;
}

export function buildInspectorProfilePendingEmail(
  _data: InspectorEmailData,
): EmailContent {
  return { subject: '', text: '', html: '' };
}

export function buildInspectorProfileVerifiedEmail(
  _data: InspectorEmailData,
): EmailContent {
  return { subject: '', text: '', html: '' };
}
