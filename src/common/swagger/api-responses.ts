import { applyDecorators } from '@nestjs/common';
import {
  ApiInternalServerErrorResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTooManyRequestsResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../dto/error-response.dto.js';
import {
  PHOTO_TOO_LARGE_MESSAGE,
  UNSUPPORTED_MEDIA_TYPE_MESSAGE,
} from '../http/http-error-messages.js';
import { ACCEPTED_BODY_CONTENT_TYPES, BODY_SIZE_LIMIT } from '../limits.js';
import {
  GLOBAL_THROTTLE_LIMIT,
  THROTTLE_ERROR_MESSAGE,
} from '../throttler/throttler.config.js';

/**
 * Descrições reaproveitadas nas respostas de erro do Swagger. Os números vêm
 * das constantes da configuração: se o limite mudar, a documentação muda junto.
 */
/**
 * 401 de toda rota autenticada: o JwtAuthGuard lê a conta do token a cada
 * requisição.
 */
export const UNAUTHORIZED_DESCRIPTION =
  'Token ausente, inválido ou expirado, ou token válido de uma conta que não existe mais ou que trocou a senha';
/** 403 das rotas com o VerifiedEmailGuard. */
export const EMAIL_NOT_VERIFIED_DESCRIPTION =
  'E-mail da conta sem confirmação (EMAIL_NOT_VERIFIED)';
/** 403 das rotas com o CompleteAccountGuard. */
export const ACCOUNT_INCOMPLETE_DESCRIPTION =
  'conta sem CPF, data de nascimento ou celular confirmado (ACCOUNT_INCOMPLETE)';
export const INVALID_UUID_DESCRIPTION =
  'Identificador inválido: o id precisa ser uuid';
/**
 * Deadlock ou falha de serialização no banco (AllExceptionsFilter): o cliente
 * repete. Só nas rotas que abrem transação ($transaction).
 */
export const TRANSACTION_CONFLICT_DESCRIPTION =
  'ou "Conflito ao processar, tente novamente" (conflito de transação no banco; repita a requisição)';

/** Descrição do 429 de um limite por IP, por minuto. */
export function throttleDescription(limit: number): string {
  return `${THROTTLE_ERROR_MESSAGE} Limite: ${limit} requisições por minuto por IP.`;
}

/**
 * Erros que qualquer rota pode responder: 429 do limite global do throttler
 * e 500 genérico. Use na classe do controller; uma rota com limite próprio
 * declara o seu 429, que prevalece.
 */
export function ApiCommonErrorResponses(): ClassDecorator & MethodDecorator {
  return applyDecorators(
    ApiTooManyRequestsResponse({
      type: ErrorResponseDto,
      description: throttleDescription(GLOBAL_THROTTLE_LIMIT),
    }),
    ApiInternalServerErrorResponse({
      type: ErrorResponseDto,
      description: 'Erro interno do servidor',
    }),
  );
}

/**
 * Erros do corpo em rotas com corpo: 413 acima do limite do corpo e 415 com
 * Content-Type fora de ACCEPTED_BODY_CONTENT_TYPES, Content-Encoding ou
 * charset não suportado. O 400 (validação ou JSON malformado) fica em cada
 * rota, com a descrição dela.
 */
export function ApiBodyErrorResponses(): MethodDecorator {
  return applyDecorators(
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: `Corpo da requisição muito grande (acima de ${BODY_SIZE_LIMIT})`,
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: `${UNSUPPORTED_MEDIA_TYPE_MESSAGE}: Content-Type diferente de ${ACCEPTED_BODY_CONTENT_TYPES.join(' ou ')}, ou Content-Encoding/charset não suportado. Vem antes da autenticação`,
    }),
  );
}

/** 413 e 415 do envio de foto, que não é um corpo JSON. */
export function ApiPhotoUploadErrorResponses(): MethodDecorator {
  return applyDecorators(
    ApiPayloadTooLargeResponse({
      type: ErrorResponseDto,
      description: PHOTO_TOO_LARGE_MESSAGE,
    }),
    ApiUnsupportedMediaTypeResponse({
      type: ErrorResponseDto,
      description: `${UNSUPPORTED_MEDIA_TYPE_MESSAGE}: esta rota recebe multipart/form-data. Vem antes da autenticação`,
    }),
  );
}

/** Parâmetro de rota :id, validado pelo parseIdPipe (400 INVALID_ID se não for uuid). */
export function ApiUuidParam(): MethodDecorator {
  return ApiParam({ name: 'id', type: String, format: 'uuid' });
}

/**
 * operationId explícito da rota (verbo + recurso em camelCase, ex.:
 * listListings). É o nome da função nos tipos gerados pelo front: não muda
 * quando o método do controller é renomeado. Toda rota nova precisa de um
 * (o teste de contrato reprova o sentinela de buildOpenApiDocument).
 * `summary: undefined` evita o summary vazio que o ApiOperation põe por padrão.
 */
export function ApiOperationId(operationId: string): MethodDecorator {
  return ApiOperation({ operationId, summary: undefined });
}
