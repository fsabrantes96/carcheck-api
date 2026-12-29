/**
 * Código legível por máquina de toda resposta de erro (campo `code` do
 * ErrorResponseDto, enum `ErrorCode` no OpenAPI). O front decide pelo code,
 * nunca pelo texto em pt-BR, que pode mudar.
 *
 * Como criar um code novo: acrescente aqui (SCREAMING_SNAKE_CASE, valor igual
 * ao nome), no fim do seu grupo, use no throw com `withCode` e rode
 * `npm run openapi`. Um code é contrato: depois da PR fix/error-contract,
 * nunca remover nem renomear (só adicionar); um code que deixar de sair fica
 * no enum. A ordem não faz parte do contrato. O front trata code
 * desconhecido pelo status HTTP.
 */
export const ErrorCode = {
  // Genéricos: nascem no filtro, no adapter, nos pipes e nos guards.
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  INVALID_ID: 'INVALID_ID',
  INVALID_URL_PARAM: 'INVALID_URL_PARAM',
  INVALID_BODY: 'INVALID_BODY',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',
  CONFLICT: 'CONFLICT',
  TRANSACTION_CONFLICT: 'TRANSACTION_CONFLICT',
  PRECONDITION_FAILED: 'PRECONDITION_FAILED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  RANGE_NOT_SATISFIABLE: 'RANGE_NOT_SATISFIABLE',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // De domínio: nascem nos services, quando o front precisa distinguir o caso.
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  EMAIL_ALREADY_REGISTERED: 'EMAIL_ALREADY_REGISTERED',
  LISTING_NOT_FOUND: 'LISTING_NOT_FOUND',
  INSPECTOR_NOT_FOUND: 'INSPECTOR_NOT_FOUND',
  INSPECTOR_PROFILE_NOT_FOUND: 'INSPECTOR_PROFILE_NOT_FOUND',
  APPOINTMENT_NOT_FOUND: 'APPOINTMENT_NOT_FOUND',
  INSPECTOR_PROFILE_EXISTS: 'INSPECTOR_PROFILE_EXISTS',
  /** Ação não permitida no estado atual (anúncio ou agendamento). */
  INVALID_STATE: 'INVALID_STATE',
  /** O prazo da ação no agendamento venceu (o agendamento virou EXPIRED). */
  APPOINTMENT_EXPIRED: 'APPOINTMENT_EXPIRED',
  /** Corrida: o estado mudou entre a leitura e a gravação; recarregar. */
  STATE_CHANGED: 'STATE_CHANGED',
  LISTING_HAS_PAID_APPOINTMENT: 'LISTING_HAS_PAID_APPOINTMENT',
  APPOINTMENT_DUPLICATE: 'APPOINTMENT_DUPLICATE',
  /** Horário do avaliador ocupado (checagem ou exclusion constraint). */
  SLOT_UNAVAILABLE: 'SLOT_UNAVAILABLE',
  INSPECTOR_UNAVAILABLE: 'INSPECTOR_UNAVAILABLE',
  INSPECTOR_NOT_VERIFIED: 'INSPECTOR_NOT_VERIFIED',
  PRICE_BELOW_MINIMUM: 'PRICE_BELOW_MINIMUM',
  /** startsAt inválido, sem a antecedência mínima ou além do horizonte. */
  INVALID_SCHEDULE: 'INVALID_SCHEDULE',
  /** O avaliador não tem endereço no perfil, então não recebe pedidos. */
  INSPECTOR_ADDRESS_MISSING: 'INSPECTOR_ADDRESS_MISSING',
  /** O laudo só é aceito a partir do startsAt. */
  REPORT_TOO_EARLY: 'REPORT_TOO_EARLY',
  /** O agendamento ainda não tem laudo. */
  REPORT_NOT_FOUND: 'REPORT_NOT_FOUND',
  /** O anúncio já tem o máximo de fotos. */
  PHOTO_LIMIT_REACHED: 'PHOTO_LIMIT_REACHED',
  /** Não é imagem aceita, está corrompida ou passa do limite de pixels. */
  INVALID_PHOTO: 'INVALID_PHOTO',
  PHOTO_NOT_FOUND: 'PHOTO_NOT_FOUND',
  /** Pedido de link de confirmação para um e-mail já confirmado. */
  EMAIL_ALREADY_VERIFIED: 'EMAIL_ALREADY_VERIFIED',
  /** Pedido de link logo depois de outro. */
  LINK_REQUEST_TOO_SOON: 'LINK_REQUEST_TOO_SOON',
  /** A conta já pediu o máximo de links do dia. */
  LINK_REQUEST_DAILY_LIMIT: 'LINK_REQUEST_DAILY_LIMIT',
  /** O link não existe, venceu, já foi usado ou foi trocado por outro. */
  LINK_INVALID: 'LINK_INVALID',
  /** O link de confirmação é de uma conta diferente da que está logada. */
  LINK_FROM_ANOTHER_ACCOUNT: 'LINK_FROM_ANOTHER_ACCOUNT',
  /** A ação exige o e-mail da conta confirmado. */
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  /** A conta já fez o máximo de pedidos de avaliação das últimas 24 horas. */
  APPOINTMENT_DAILY_LIMIT: 'APPOINTMENT_DAILY_LIMIT',
  /** Quem não fez 18 anos não salva os dados pessoais. */
  UNDERAGE: 'UNDERAGE',
  /** A conta já salvou o CPF e a data de nascimento. */
  PERSONAL_DATA_ALREADY_SAVED: 'PERSONAL_DATA_ALREADY_SAVED',
  /** O CPF já está em outra conta. */
  CPF_ALREADY_REGISTERED: 'CPF_ALREADY_REGISTERED',
  /** O celular já é o confirmado desta conta. */
  PHONE_ALREADY_CONFIRMED: 'PHONE_ALREADY_CONFIRMED',
  /** Menos de 1 minuto desde o último código da conta. */
  PHONE_CODE_TOO_SOON: 'PHONE_CODE_TOO_SOON',
  /** Códigos demais em 24 horas, da conta ou para o celular. */
  PHONE_CODE_DAILY_LIMIT: 'PHONE_CODE_DAILY_LIMIT',
  /** Sem código que valha: vencido, usado, trocado ou sem tentativas. */
  PHONE_CODE_EXPIRED: 'PHONE_CODE_EXPIRED',
  /** Código errado; ainda dá para tentar. */
  PHONE_CODE_INVALID: 'PHONE_CODE_INVALID',
  /** O celular já está confirmado em outra conta. */
  PHONE_ALREADY_REGISTERED: 'PHONE_ALREADY_REGISTERED',
  /** O SMS com o código não saiu. */
  SMS_SEND_FAILED: 'SMS_SEND_FAILED',
  /** A ação exige CPF, data de nascimento e celular confirmado. */
  ACCOUNT_INCOMPLETE: 'ACCOUNT_INCOMPLETE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Valores do enum, na ordem da declaração (enum do Swagger). */
export const ERROR_CODES: readonly ErrorCode[] = Object.values(ErrorCode);

const CODE_SET: ReadonlySet<string> = new Set(ERROR_CODES);

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && CODE_SET.has(value);
}

/** Corpo de uma HttpException com code: `new ConflictException(withCode(...))`. */
export interface CodedErrorBody {
  code: ErrorCode;
  message: string;
}

/**
 * Corpo da exceção com code e mensagem. O Nest copia a mensagem para
 * `exception.message`, e o AllExceptionsFilter lê o code.
 */
export function withCode(code: ErrorCode, message: string): CodedErrorBody {
  return { code, message };
}

/** Code de uma HttpException lançada sem code, pelo status. */
const DEFAULT_CODE_BY_STATUS: Readonly<Record<number, ErrorCode>> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  412: ErrorCode.PRECONDITION_FAILED,
  413: ErrorCode.PAYLOAD_TOO_LARGE,
  415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  416: ErrorCode.RANGE_NOT_SATISFIABLE,
  429: ErrorCode.TOO_MANY_REQUESTS,
};

/** Status fora do mapa: BAD_REQUEST se for 4xx, INTERNAL_ERROR nos demais. */
export function defaultCodeForStatus(status: number): ErrorCode {
  const mapped = DEFAULT_CODE_BY_STATUS[status];
  if (mapped) return mapped;
  return status >= 400 && status <= 499
    ? ErrorCode.BAD_REQUEST
    : ErrorCode.INTERNAL_ERROR;
}
